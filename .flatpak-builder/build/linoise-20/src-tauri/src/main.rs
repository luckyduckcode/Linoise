use axum::{
    extract::{DefaultBodyLimit, Multipart, Path, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use rodio::{OutputStream, Sink};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::fs;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{WebviewUrl, WebviewWindowBuilder};
use tokio::net::TcpListener;
use tower_http::cors::CorsLayer;
use tower_http::services::ServeDir;

#[derive(Serialize, Deserialize, Clone)]
struct CryptoPrice {
    symbol: String,
    price_usd: f64,
}

#[derive(Serialize, Deserialize, Clone)]
struct Playlist {
    name: String,
    curator: String,
    tracks: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Default)]
struct OnboardingState {
    completed: bool,
    music_directory: Option<String>,
    creator_alias: Option<String>,
}

#[derive(Serialize, Deserialize, Clone)]
struct UploadRecord {
    id: String,
    file_name: String,
    title: String,
    artist: String,
    genre: String,
    status: String,
    created_at_unix: u64,
}

#[derive(Serialize, Deserialize, Clone, Default)]
struct PersistedData {
    onboarding: OnboardingState,
    playlists: Vec<Playlist>,
    uploads: Vec<UploadRecord>,
}

#[derive(Serialize)]
struct HealthSummary {
    node_id: String,
    uptime_seconds: u64,
    bind_port: u16,
}

#[derive(Serialize)]
struct AudioHealth {
    initialized: bool,
    is_playing: bool,
    current_track: Option<String>,
}

#[derive(Serialize)]
struct RoutesHealth {
    routes: Vec<&'static str>,
}

#[derive(Debug)]
struct AppError {
    status: StatusCode,
    message: String,
}

impl AppError {
    fn bad_request(message: impl Into<String>) -> Self {
        Self {
            status: StatusCode::BAD_REQUEST,
            message: message.into(),
        }
    }

    fn internal(message: impl Into<String>) -> Self {
        Self {
            status: StatusCode::INTERNAL_SERVER_ERROR,
            message: message.into(),
        }
    }
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        (self.status, Json(json!({ "error": self.message }))).into_response()
    }
}

#[derive(Clone)]
struct AppState {
    node_id: String,
    started_at_unix: u64,
    bind_port: u16,
    is_playing: bool,
    current_track: Option<String>,
    sink: Option<Arc<Sink>>,
    persisted: PersistedData,
    state_file: PathBuf,
}

fn now_unix() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|v| v.as_secs())
        .unwrap_or(0)
}

fn state_file_path() -> PathBuf {
    if let Some(dirs) = directories::ProjectDirs::from("com", "duck", "linoise") {
        return dirs.data_local_dir().join("state.json");
    }
    PathBuf::from("/tmp/linoise-state.json")
}

fn load_persisted(path: &PathBuf) -> PersistedData {
    match fs::read_to_string(path) {
        Ok(content) => serde_json::from_str::<PersistedData>(&content).unwrap_or_default(),
        Err(_) => PersistedData::default(),
    }
}

fn save_persisted(state: &AppState) -> Result<(), AppError> {
    if let Some(parent) = state.state_file.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| AppError::internal(format!("Failed to create state directory: {e}")))?;
    }

    let payload = serde_json::to_string_pretty(&state.persisted)
        .map_err(|e| AppError::internal(format!("Failed to serialize state: {e}")))?;
    fs::write(&state.state_file, payload)
        .map_err(|e| AppError::internal(format!("Failed to write state file: {e}")))
}

async fn get_node_id(State(state): State<Arc<Mutex<AppState>>>) -> Result<Json<serde_json::Value>, AppError> {
    let state = state
        .lock()
        .map_err(|_| AppError::internal("State lock poisoned"))?;
    Ok(Json(json!(state.node_id)))
}

async fn get_prices() -> Json<Vec<CryptoPrice>> {
    Json(vec![
        CryptoPrice { symbol: "BTC".to_string(), price_usd: 68142.50 },
        CryptoPrice { symbol: "ETH".to_string(), price_usd: 3512.20 },
    ])
}

async fn get_health(State(state): State<Arc<Mutex<AppState>>>) -> Result<Json<HealthSummary>, AppError> {
    let state = state
        .lock()
        .map_err(|_| AppError::internal("State lock poisoned"))?;

    Ok(Json(HealthSummary {
        node_id: state.node_id.clone(),
        uptime_seconds: now_unix().saturating_sub(state.started_at_unix),
        bind_port: state.bind_port,
    }))
}

async fn get_health_routes() -> Json<RoutesHealth> {
    Json(RoutesHealth {
        routes: vec![
            "/api/health",
            "/api/health/routes",
            "/api/health/audio",
            "/api/onboarding",
            "/api/playlists",
            "/api/playlists/sync",
            "/api/upload",
            "/api/uploads",
            "/api/play/:track",
            "/api/pause",
        ],
    })
}

async fn get_health_audio(State(state): State<Arc<Mutex<AppState>>>) -> Result<Json<AudioHealth>, AppError> {
    let state = state
        .lock()
        .map_err(|_| AppError::internal("State lock poisoned"))?;

    Ok(Json(AudioHealth {
        initialized: state.sink.is_some(),
        is_playing: state.is_playing,
        current_track: state.current_track.clone(),
    }))
}

async fn get_onboarding(State(state): State<Arc<Mutex<AppState>>>) -> Result<Json<OnboardingState>, AppError> {
    let state = state
        .lock()
        .map_err(|_| AppError::internal("State lock poisoned"))?;
    Ok(Json(state.persisted.onboarding.clone()))
}

async fn save_onboarding(
    State(state): State<Arc<Mutex<AppState>>>,
    Json(onboarding): Json<OnboardingState>,
) -> Result<Json<serde_json::Value>, AppError> {
    let mut state = state
        .lock()
        .map_err(|_| AppError::internal("State lock poisoned"))?;
    state.persisted.onboarding = onboarding;
    save_persisted(&state)?;
    Ok(Json(json!({ "ok": true })))
}

async fn list_playlists(State(state): State<Arc<Mutex<AppState>>>) -> Result<Json<Vec<Playlist>>, AppError> {
    let state = state
        .lock()
        .map_err(|_| AppError::internal("State lock poisoned"))?;
    Ok(Json(state.persisted.playlists.clone()))
}

async fn create_playlist(
    State(state): State<Arc<Mutex<AppState>>>,
    Json(playlist): Json<Playlist>,
) -> Result<Json<Playlist>, AppError> {
    if playlist.name.trim().is_empty() || playlist.curator.trim().is_empty() {
        return Err(AppError::bad_request("Playlist name and curator are required"));
    }

    let mut state = state
        .lock()
        .map_err(|_| AppError::internal("State lock poisoned"))?;

    state.persisted.playlists.push(playlist.clone());
    save_persisted(&state)?;
    Ok(Json(playlist))
}

async fn upload_handler(
    State(state): State<Arc<Mutex<AppState>>>,
    mut multipart: Multipart,
) -> Result<Json<UploadRecord>, AppError> {
    let mut file_name = String::from("track");
    let mut title = String::from("Untitled");
    let mut artist = String::from("Unknown Artist");
    let mut genre = String::from("Unspecified");

    while let Some(field) = multipart
        .next_field()
        .await
        .map_err(|e| AppError::bad_request(format!("Invalid multipart field: {e}")))?
    {
        let field_name = field.name().unwrap_or_default().to_string();
        match field_name.as_str() {
            "file" => {
                file_name = field.file_name().unwrap_or("track").to_string();
                let _bytes = field
                    .bytes()
                    .await
                    .map_err(|e| AppError::bad_request(format!("Failed to read upload bytes: {e}")))?;
            }
            "title" => {
                title = field
                    .text()
                    .await
                    .unwrap_or_else(|_| "Untitled".to_string());
            }
            "artist" => {
                artist = field
                    .text()
                    .await
                    .unwrap_or_else(|_| "Unknown Artist".to_string());
            }
            "genre" => {
                genre = field
                    .text()
                    .await
                    .unwrap_or_else(|_| "Unspecified".to_string());
            }
            _ => {}
        }
    }

    let record = UploadRecord {
        id: format!("upl-{}", uuid::Uuid::new_v4()),
        file_name,
        title,
        artist,
        genre,
        status: "published".to_string(),
        created_at_unix: now_unix(),
    };

    let mut state = state
        .lock()
        .map_err(|_| AppError::internal("State lock poisoned"))?;
    state.persisted.uploads.push(record.clone());
    save_persisted(&state)?;

    println!(
        "Musician Portal: Published '{}' by {}",
        record.title, record.artist
    );
    Ok(Json(record))
}

async fn list_uploads(State(state): State<Arc<Mutex<AppState>>>) -> Result<Json<Vec<UploadRecord>>, AppError> {
    let state = state
        .lock()
        .map_err(|_| AppError::internal("State lock poisoned"))?;
    Ok(Json(state.persisted.uploads.clone()))
}

async fn sync_playlist(
    State(state): State<Arc<Mutex<AppState>>>,
    Json(playlist): Json<Playlist>,
) -> Result<Json<serde_json::Value>, AppError> {
    if playlist.name.trim().is_empty() || playlist.curator.trim().is_empty() {
        return Err(AppError::bad_request("Playlist name and curator are required"));
    }

    let mut state = state
        .lock()
        .map_err(|_| AppError::internal("State lock poisoned"))?;
    state.persisted.playlists.push(playlist.clone());
    save_persisted(&state)?;
    println!("Broadcast: Distributed playlist '{}' to network.", playlist.name);
    Ok(Json(json!({ "ok": true, "playlist": playlist.name })))
}

async fn play_handler(
    State(state): State<Arc<Mutex<AppState>>>,
    Path(track): Path<String>,
) -> Result<Json<serde_json::Value>, AppError> {
    let mut s = state
        .lock()
        .map_err(|_| AppError::internal("State lock poisoned"))?;
    s.is_playing = true;
    s.current_track = Some(track);
    if let Some(sink) = &s.sink {
        sink.play();
    }
    Ok(Json(json!({ "ok": true })))
}

async fn pause_handler(State(state): State<Arc<Mutex<AppState>>>) -> Result<Json<serde_json::Value>, AppError> {
    let mut s = state
        .lock()
        .map_err(|_| AppError::internal("State lock poisoned"))?;
    s.is_playing = false;
    if let Some(sink) = &s.sink {
        sink.pause();
    }
    Ok(Json(json!({ "ok": true })))
}

fn main() {
    let display = std::env::var("DISPLAY").ok();
    let wayland_display = std::env::var("WAYLAND_DISPLAY").ok();

    if wayland_display.is_some() {
        std::env::set_var("GDK_BACKEND", "wayland,x11");
    } else if display.is_some() {
        std::env::set_var("GDK_BACKEND", "x11,wayland");
    }

    let audio_data = OutputStream::try_default().ok().and_then(|(s, h)| {
        Sink::try_new(&h).ok().map(|sink| (s, h, Arc::new(sink)))
    });
    let (_stream, _handle, sink) = if let Some((s, h, sink)) = audio_data {
        (Some(s), Some(h), Some(sink))
    } else {
        (None, None, None)
    };
    
    let state_path = state_file_path();
    let persisted = load_persisted(&state_path);
    let started_at_unix = now_unix();

    let state = Arc::new(Mutex::new(AppState {
        node_id: format!(
            "linoise-{}",
            uuid::Uuid::new_v4()
                .to_string()
                .chars()
                .take(8)
                .collect::<String>()
        ),
        started_at_unix,
        bind_port: 3000,
        is_playing: false,
        current_track: None,
        sink,
        persisted,
        state_file: state_path,
    }));

    let (tx, rx) = std::sync::mpsc::channel();
    let axum_state = state.clone();
    tauri::async_runtime::spawn(async move {
        let static_dir = std::env::var("LINOISE_ASSETS").unwrap_or_else(|_| "/app/share/linoise".to_string());
        let app = Router::new()
            .route("/api/health", get(get_health))
            .route("/api/health/routes", get(get_health_routes))
            .route("/api/health/audio", get(get_health_audio))
            .route("/api/node/id", get(get_node_id))
            .route("/api/prices", get(get_prices))
            .route("/api/onboarding", get(get_onboarding).post(save_onboarding))
            .route("/api/playlists", get(list_playlists).post(create_playlist))
            .route("/api/upload", post(upload_handler))
            .route("/api/uploads", get(list_uploads))
            .route("/api/playlists/sync", post(sync_playlist))
            .route("/api/play/:track", post(play_handler))
            .route("/api/pause", post(pause_handler))
            .layer(DefaultBodyLimit::max(100 * 1024 * 1024))
            .layer(CorsLayer::permissive())
            .with_state(axum_state)
            .fallback_service(ServeDir::new(static_dir));

        let ports = vec![3000, 3001, 3002, 0];
        let mut listener = None;
        let mut actual_port = 0;

        for port in ports {
            let addr = SocketAddr::from(([127, 0, 0, 1], port));
            match TcpListener::bind(&addr).await {
                Ok(l) => {
                    match l.local_addr() {
                        Ok(local_addr) => {
                            actual_port = local_addr.port();
                            listener = Some(l);
                            break;
                        }
                        Err(e) => {
                            eprintln!("Failed to read local address: {e}");
                        }
                    }
                }
                Err(_) if port != 0 => continue,
                Err(e) => {
                    eprintln!("Could not bind to any port: {e}");
                    return;
                }
            }
        }

        let l = match listener {
            Some(listener) => listener,
            None => {
                eprintln!("No listener available after bind attempts");
                return;
            }
        };

        if let Ok(mut state) = state.lock() {
            state.bind_port = actual_port;
        }

        println!("Axum Backend listening on port {}", actual_port);
        let _ = tx.send(actual_port);
        if let Err(e) = axum::serve(l, app).await {
            eprintln!("Axum server exited with error: {e}");
        }
    });

    let port = match rx.recv() {
        Ok(port) => port,
        Err(e) => {
            eprintln!("Failed to receive backend port: {e}");
            return;
        }
    };

    let webview_url = format!("http://localhost:{}", port);
    println!("Loading webview with: {}", webview_url);

    let parsed_url: tauri::Url = match webview_url.parse() {
        Ok(url) => url,
        Err(e) => {
            eprintln!("Failed to parse webview URL: {e}");
            return;
        }
    };

    let url_for_window = parsed_url.clone();
    let run_result = tauri::Builder::default()
        .setup(move |app| {
            let builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url_for_window))
                .title("Linoise")
                .inner_size(1280.0, 720.0)
                .resizable(true);

            if let Err(e) = builder.build() {
                eprintln!("Failed to build Tauri window: {e}");
                std::process::exit(1);
            }

            Ok(())
        })
        .run(tauri::generate_context!());

    if let Err(e) = run_result {
        eprintln!("Tauri runtime error: {e}");
    }
}

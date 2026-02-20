use axum::{
    extract::{DefaultBodyLimit, Multipart, Path, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use rodio::{Decoder, OutputStream, Sink};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::fs;
use std::fs::File;
use std::io::BufReader;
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
    file_path: String,
    title: String,
    artist: String,
    genre: String,
    status: String,
    created_at_unix: u64,
}

#[derive(Serialize, Deserialize, Clone)]
struct PurchaseRecord {
    id: String,
    item_id: String,
    title: String,
    artist: String,
    file_path: String,
    purchased_at_unix: u64,
}

#[derive(Serialize, Clone)]
struct StoreItem {
    id: String,
    title: String,
    artist: String,
    file_name: String,
    format: String,
    price_usd: f64,
}

#[derive(Deserialize)]
struct PurchaseRequest {
    item_id: String,
}

#[derive(Serialize, Deserialize, Clone, Default)]
struct PersistedData {
    onboarding: OnboardingState,
    playlists: Vec<Playlist>,
    uploads: Vec<UploadRecord>,
    purchases: Vec<PurchaseRecord>,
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

fn uploads_dir_path(state_path: &PathBuf) -> PathBuf {
    state_path
        .parent()
        .map(|p| p.join("uploads"))
        .unwrap_or_else(|| PathBuf::from("/tmp/linoise-uploads"))
}

fn sanitize_file_name(name: &str) -> String {
    name.chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || ch == '.' || ch == '_' || ch == '-' {
                ch
            } else {
                '_'
            }
        })
        .collect()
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
            "/api/store/catalog",
            "/api/store/purchase",
            "/api/store/purchases",
            "/api/play/:track",
            "/api/pause",
        ],
    })
}

fn detect_audio_format(file_name: &str) -> String {
    std::path::Path::new(file_name)
        .extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.to_lowercase())
        .unwrap_or_else(|| "unknown".to_string())
}

fn is_supported_audio(file_name: &str) -> bool {
    matches!(
        detect_audio_format(file_name).as_str(),
        "mp3" | "wav" | "flac" | "ogg" | "opus" | "m4a"
    )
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
    let upload_id = format!("upl-{}", uuid::Uuid::new_v4());
    let mut file_name = String::from("track");
    let mut file_bytes: Vec<u8> = Vec::new();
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
                file_bytes = field
                    .bytes()
                    .await
                    .map(|bytes| bytes.to_vec())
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

    if file_bytes.is_empty() {
        return Err(AppError::bad_request("No upload file data received"));
    }

    if !is_supported_audio(&file_name) {
        return Err(AppError::bad_request(
            "Unsupported audio format. Use MP3, WAV, FLAC, OGG, OPUS, or M4A.",
        ));
    }

    let mut state = state
        .lock()
        .map_err(|_| AppError::internal("State lock poisoned"))?;

    let uploads_dir = uploads_dir_path(&state.state_file);
    fs::create_dir_all(&uploads_dir)
        .map_err(|e| AppError::internal(format!("Failed to create uploads directory: {e}")))?;

    let safe_name = sanitize_file_name(&file_name);
    let file_path = uploads_dir.join(format!("{}-{}", upload_id, safe_name));
    fs::write(&file_path, file_bytes)
        .map_err(|e| AppError::internal(format!("Failed to save upload file: {e}")))?;

    let record = UploadRecord {
        id: upload_id,
        file_name,
        file_path: file_path.to_string_lossy().to_string(),
        title,
        artist,
        genre,
        status: "published".to_string(),
        created_at_unix: now_unix(),
    };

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

async fn store_catalog(State(state): State<Arc<Mutex<AppState>>>) -> Result<Json<Vec<StoreItem>>, AppError> {
    let state = state
        .lock()
        .map_err(|_| AppError::internal("State lock poisoned"))?;

    let catalog = state
        .persisted
        .uploads
        .iter()
        .map(|upload| {
            let format = detect_audio_format(&upload.file_name);
            let price = if format == "flac" { 2.99 } else { 1.49 };
            StoreItem {
                id: upload.id.clone(),
                title: upload.title.clone(),
                artist: upload.artist.clone(),
                file_name: upload.file_name.clone(),
                format,
                price_usd: price,
            }
        })
        .collect::<Vec<_>>();

    Ok(Json(catalog))
}

async fn store_purchase(
    State(state): State<Arc<Mutex<AppState>>>,
    Json(request): Json<PurchaseRequest>,
) -> Result<Json<serde_json::Value>, AppError> {
    let mut state = state
        .lock()
        .map_err(|_| AppError::internal("State lock poisoned"))?;

    let item = state
        .persisted
        .uploads
        .iter()
        .find(|upload| upload.id == request.item_id)
        .cloned()
        .ok_or_else(|| AppError::bad_request("Store item not found"))?;

    let already_owned = state
        .persisted
        .purchases
        .iter()
        .any(|purchase| purchase.item_id == request.item_id);

    if already_owned {
        return Ok(Json(json!({ "ok": true, "already_owned": true })));
    }

    let purchase = PurchaseRecord {
        id: format!("pur-{}", uuid::Uuid::new_v4()),
        item_id: item.id,
        title: item.title,
        artist: item.artist,
        file_path: item.file_path,
        purchased_at_unix: now_unix(),
    };

    state.persisted.purchases.push(purchase.clone());
    save_persisted(&state)?;

    Ok(Json(json!({ "ok": true, "purchase_id": purchase.id })))
}

async fn store_purchases(State(state): State<Arc<Mutex<AppState>>>) -> Result<Json<Vec<PurchaseRecord>>, AppError> {
    let state = state
        .lock()
        .map_err(|_| AppError::internal("State lock poisoned"))?;
    Ok(Json(state.persisted.purchases.clone()))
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
    Path(track_id): Path<String>,
) -> Result<Json<serde_json::Value>, AppError> {
    let mut s = state
        .lock()
        .map_err(|_| AppError::internal("State lock poisoned"))?;

    let upload = s
        .persisted
        .uploads
        .iter()
        .find(|record| record.id == track_id)
        .cloned()
        .or_else(|| {
            s.persisted
                .uploads
                .iter()
                .find(|record| record.title == track_id || record.file_name == track_id)
                .cloned()
        });

    let playback = if let Some(upload) = upload {
        (upload.file_path, upload.title)
    } else {
        let purchase = s
            .persisted
            .purchases
            .iter()
            .find(|record| record.id == track_id || record.item_id == track_id || record.title == track_id)
            .cloned()
            .ok_or_else(|| AppError::bad_request("Track not found"))?;
        (purchase.file_path, purchase.title)
    };

    if !std::path::Path::new(&playback.0).exists() {
        return Err(AppError::bad_request(
            "Track file is missing. Re-upload or re-purchase the song.",
        ));
    }

    let file = File::open(&playback.0)
        .map_err(|e| AppError::internal(format!("Failed to open track file: {e}")))?;
    let source = Decoder::new(BufReader::new(file))
        .map_err(|e| AppError::bad_request(format!("Unsupported or invalid audio file: {e}")))?;

    let sink = s
        .sink
        .as_ref()
        .ok_or_else(|| AppError::internal("Audio engine is unavailable"))?;

    sink.stop();
    sink.append(source);
    sink.play();

    s.is_playing = true;
    s.current_track = Some(playback.1);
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
            .route("/api/store/catalog", get(store_catalog))
            .route("/api/store/purchase", post(store_purchase))
            .route("/api/store/purchases", get(store_purchases))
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

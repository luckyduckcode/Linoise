use axum::{
    extract::{Path, State, Multipart},
    http::StatusCode,
    routing::{get, post},
    Json, Router,
};
use rodio::{OutputStream, Sink};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};
use tokio::net::TcpListener;
use tower_http::cors::CorsLayer;
use tower_http::services::ServeDir;
use tao::{
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoop},
    window::WindowBuilder,
    platform::unix::WindowExtUnix,
};
use wry::WebViewBuilder;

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

#[derive(Clone)]
struct AppState {
    node_id: String,
    is_playing: bool,
    current_track: Option<String>,
    sink: Option<Arc<Sink>>,
    uploads: Arc<Mutex<Vec<String>>>,
    global_playlists: Arc<Mutex<Vec<Playlist>>>,
}

// Axum Handlers
async fn get_node_id(State(state): State<Arc<Mutex<AppState>>>) -> Json<serde_json::Value> {
    let state = state.lock().unwrap();
    Json(json!(state.node_id))
}

async fn get_prices() -> Json<Vec<CryptoPrice>> {
    Json(vec![
        CryptoPrice { symbol: "BTC".to_string(), price_usd: 68142.50 },
        CryptoPrice { symbol: "ETH".to_string(), price_usd: 3512.20 },
    ])
}

async fn upload_handler(
    State(state): State<Arc<Mutex<AppState>>>,
    mut multipart: Multipart,
) -> Result<StatusCode, (StatusCode, String)> {
    while let Some(field) = multipart.next_field().await.unwrap() {
        let name = field.file_name().unwrap_or("track").to_string();
        let _data = field.bytes().await.unwrap();
        state.lock().unwrap().uploads.lock().unwrap().push(name.clone());
        println!("Musician Portal: Received network upload: {}", name);
    }
    Ok(StatusCode::OK)
}

async fn sync_playlist(
    State(state): State<Arc<Mutex<AppState>>>,
    Json(playlist): Json<Playlist>,
) -> StatusCode {
    state.lock().unwrap().global_playlists.lock().unwrap().push(playlist.clone());
    println!("Broadcast: Distributed playlist '{}' to network.", playlist.name);
    StatusCode::OK
}

async fn play_handler(State(state): State<Arc<Mutex<AppState>>>, Path(track): Path<String>) -> StatusCode {
    let mut s = state.lock().unwrap();
    s.is_playing = true;
    s.current_track = Some(track);
    if let Some(sink) = &s.sink {
        sink.play();
    }
    StatusCode::OK
}

async fn pause_handler(State(state): State<Arc<Mutex<AppState>>>) -> StatusCode {
    let mut s = state.lock().unwrap();
    s.is_playing = false;
    if let Some(sink) = &s.sink {
        sink.pause();
    }
    StatusCode::OK
}

#[tokio::main]
async fn main() {
    let audio_data = OutputStream::try_default().ok().and_then(|(s, h)| {
        Sink::try_new(&h).ok().map(|sink| (s, h, Arc::new(sink)))
    });
    let (_stream, _handle, sink) = if let Some((s, h, sink)) = audio_data {
        (Some(s), Some(h), Some(sink))
    } else {
        (None, None, None)
    };
    
    let state = Arc::new(Mutex::new(AppState {
        node_id: format!("linoise-{}", uuid::Uuid::new_v4().to_string().chars().take(8).collect::<String>()),
        is_playing: false,
        current_track: None,
        sink,
        uploads: Arc::new(Mutex::new(Vec::new())),
        global_playlists: Arc::new(Mutex::new(Vec::new())),
    }));

    // Start Axum on dynamic port
    let (tx, rx) = std::sync::mpsc::channel();
    let axum_state = state.clone();
    tokio::spawn(async move {
        let static_dir = std::env::var("LINOISE_ASSETS").unwrap_or_else(|_| "/app/share/linoise".to_string());
        let app = Router::new()
            .route("/api/node/id", get(get_node_id))
            .route("/api/prices", get(get_prices))
            .route("/api/upload", post(upload_handler))
            .route("/api/playlists/sync", post(sync_playlist))
            .route("/api/play/:track", post(play_handler))
            .route("/api/pause", post(pause_handler))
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
                    actual_port = l.local_addr().unwrap().port();
                    listener = Some(l);
                    break;
                }
                Err(_) if port != 0 => continue,
                Err(e) => panic!("Could not bind to any port: {}", e),
            }
        }

        let l = listener.expect("Listener should be initialized");
        println!("Axum Backend listening on port {}", actual_port);
        let _ = tx.send(actual_port);
        axum::serve(l, app).await.unwrap();
    });

    let port = rx.recv().expect("Failed to get port from axum thread");

    // Start Window
    let event_loop = EventLoop::new();
    let window = WindowBuilder::new()
        .with_title("Linoise")
        .with_inner_size(tao::dpi::LogicalSize::new(1280.0, 720.0))
        .build(&event_loop)
        .expect("Failed to build window");

    let webview_url = format!("http://localhost:{}", port);
    println!("Loading webview with: {}", webview_url);

    // Explicitly use the GTK window for Linux to avoid UnsupportedWindowHandle
    #[cfg(target_os = "linux")]
    let window_ref = window.gtk_window();
    #[cfg(not(target_os = "linux"))]
    let window_ref = &window;

    let _webview = WebViewBuilder::new(window_ref)
        .with_url(&webview_url)
        .build()
        .expect("Failed to build webview. If you are on Linux/Flatpak, make sure webkit2gtk-4.1 is installed.");

    event_loop.run(move |event, _, control_flow| {
        *control_flow = ControlFlow::Wait;
        if let Event::WindowEvent { event: WindowEvent::CloseRequested, .. } = event {
            *control_flow = ControlFlow::Exit;
        }
    });
}

#![allow(dead_code)]

use axum::{
    extract::{Path, State},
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

#[derive(Serialize, Deserialize, Clone)]
struct CryptoPrice {
    symbol: String,
    price_usd: f64,
}

#[derive(Serialize, Deserialize)]
struct CheckoutParams {
    asset: String,
    xpub: String,
    index: u32,
    price_usd: f64,
}

#[derive(Serialize)]
struct CheckoutInfo {
    address: String,
    amount: f64,
}

struct AppState {
    node_id: String,
    is_playing: bool,
    current_track: Option<String>,
    sink: Option<Arc<Sink>>,
}

// Handlers
async fn get_node_id(State(state): State<Arc<Mutex<AppState>>>) -> Json<serde_json::Value> {
    let state = state.lock().unwrap();
    Json(json!(state.node_id))
}

async fn get_prices() -> Json<Vec<CryptoPrice>> {
    Json(vec![
        CryptoPrice { symbol: "BTC".to_string(), price_usd: 68142.50 },
        CryptoPrice { symbol: "ETH".to_string(), price_usd: 3512.20 },
        CryptoPrice { symbol: "SOL".to_string(), price_usd: 146.85 },
    ])
}

async fn create_sync_ticket() -> Json<serde_json::Value> {
    let ticket = format!("linoise-ticket-{}", uuid::Uuid::new_v4());
    Json(json!(ticket))
}

async fn generate_checkout(Json(params): Json<CheckoutParams>) -> Json<CheckoutInfo> {
    let address = if params.asset == "BTC" {
        format!("bc1q{}", uuid::Uuid::new_v4().to_string().replace("-", "").chars().take(32).collect::<String>())
    } else {
        format!("0x{}", uuid::Uuid::new_v4().to_string().replace("-", "").chars().take(40).collect::<String>())
    };
    
    let amount = params.price_usd / 68000.0;
    Json(CheckoutInfo { address, amount })
}

async fn play_handler(
    State(state): State<Arc<Mutex<AppState>>>,
    Path(track_id): Path<String>
) -> (StatusCode, Json<serde_json::Value>) {
    let mut s = state.lock().unwrap();
    s.is_playing = true;
    s.current_track = Some(track_id.clone());
    
    if let Some(sink) = &s.sink {
        sink.play();
    }
    
    (StatusCode::OK, Json(json!({"message": format!("Playing {}", track_id)})))
}

async fn pause_handler(State(state): State<Arc<Mutex<AppState>>>) -> Json<serde_json::Value> {
    let mut s = state.lock().unwrap();
    s.is_playing = false;
    if let Some(sink) = &s.sink {
        sink.pause();
    }
    Json(json!({"message": "Paused"}))
}

async fn resume_handler(State(state): State<Arc<Mutex<AppState>>>) -> Json<serde_json::Value> {
    let mut s = state.lock().unwrap();
    s.is_playing = true;
    if let Some(sink) = &s.sink {
        sink.play();
    }
    Json(json!({"message": "Resumed"}))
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
    }));

    let static_dir = std::env::var("LINOISE_ASSETS")
        .unwrap_or_else(|_| "/app/share/linoise".to_string());

    let app = Router::new()
        .route("/api/node/id", get(get_node_id))
        .route("/api/prices", get(get_prices))
        .route("/api/sync/ticket", post(create_sync_ticket))
        .route("/api/crypto/checkout", post(generate_checkout))
        .route("/api/play/:track", post(play_handler))
        .route("/api/pause", post(pause_handler))
        .route("/api/resume", post(resume_handler))
        .layer(CorsLayer::permissive())
        .with_state(state)
        .fallback_service(ServeDir::new(static_dir));

    let addr = SocketAddr::from(([127, 0, 0, 1], 3000));
    let _ = std::process::Command::new("xdg-open")
        .arg(format!("http://{}", addr))
        .spawn();

    let listener = TcpListener::bind(&addr).await.unwrap();
    println!("Linoise backend listening on {}", addr);
    
    axum::serve(listener, app).await.unwrap();
}

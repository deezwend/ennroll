#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod models;
mod net;
mod storage;

use models::{ClientMsg, DiscoveredRoom, NetworkInfo, RoomState, SavedList};
use net::{AppNetState, DEFAULT_WS_PORT};
use serde::Serialize;
use tauri::{AppHandle, State};

#[derive(Serialize)]
struct HostStartedPayload {
    state: RoomState,
    user_id: String,
}

#[derive(Serialize)]
struct JoinPayload {
    user_id: String,
}

#[tauri::command]
fn get_network_ips() -> NetworkInfo {
    net::detect_network_ips()
}

#[tauri::command]
async fn scan_rooms(
    app: AppHandle,
    net_state: State<'_, AppNetState>,
) -> Result<Vec<DiscoveredRoom>, String> {
    Ok(net_state.scan_rooms(app).await)
}

#[tauri::command]
async fn start_host(
    app: AppHandle,
    net_state: State<'_, AppNetState>,
    room_name: String,
    port: Option<u16>,
    user_name: String,
    user_color: String,
) -> Result<HostStartedPayload, String> {
    let p = port.unwrap_or(DEFAULT_WS_PORT);
    let (state, user_id) = net_state
        .start_host(app, room_name, p, user_name, user_color)
        .await?;
    Ok(HostStartedPayload { state, user_id })
}

#[tauri::command]
async fn join_room(
    app: AppHandle,
    net_state: State<'_, AppNetState>,
    host_ip: String,
    port: Option<u16>,
    user_name: String,
    user_color: String,
) -> Result<JoinPayload, String> {
    let p = port.unwrap_or(DEFAULT_WS_PORT);
    let user_id = net_state
        .join_room(app, host_ip, p, user_name, user_color)
        .await?;
    Ok(JoinPayload { user_id })
}

#[tauri::command]
async fn leave_room(net_state: State<'_, AppNetState>) -> Result<(), String> {
    net_state.leave_room().await;
    Ok(())
}

#[tauri::command]
async fn send_action(
    app: AppHandle,
    net_state: State<'_, AppNetState>,
    action: ClientMsg,
) -> Result<(), String> {
    net_state.send_action(app, action).await
}

#[tauri::command]
fn load_saved_lists() -> Vec<SavedList> {
    storage::load_lists()
}

#[tauri::command]
fn save_list(name: String, items: Vec<String>) -> Result<Vec<SavedList>, String> {
    storage::upsert_list(name, items)
}

#[tauri::command]
fn delete_saved_list(id: String) -> Result<Vec<SavedList>, String> {
    storage::delete_list(&id)
}

fn main() {
    tauri::Builder::default()
        .manage(AppNetState::new())
        .invoke_handler(tauri::generate_handler![
            get_network_ips,
            scan_rooms,
            start_host,
            join_room,
            leave_room,
            send_action,
            load_saved_lists,
            save_list,
            delete_saved_list,
        ])
        .run(tauri::generate_context!())
        .expect("Ennroll başlatılamadı");
}

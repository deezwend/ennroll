#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod engine;
mod models;
mod music;
mod media;
mod net;
mod notifications;
mod storage;
mod updater;
mod ytdlp;

use models::{ClientMsg, DiscoveredRoom, NetworkInfo, PersistedSession, RoomState, SavedList};
use net::{AppNetState, DEFAULT_WS_PORT};
use serde::Serialize;
use std::path::Path;
use tauri::{AppHandle, Emitter, State};
use updater::{DownloadResult, UpdateCheckResult};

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
    user_bio: Option<String>,
    user_avatar: Option<String>,
    user_banner: Option<String>,
    user_status: Option<models::Presence>,
) -> Result<HostStartedPayload, String> {
    let p = port.unwrap_or(DEFAULT_WS_PORT);
    let (state, user_id) = net_state
        .start_host(
            app,
            room_name,
            p,
            user_name,
            user_color,
            user_bio.unwrap_or_default(),
            user_avatar.unwrap_or_default(),
            user_banner.unwrap_or_default(),
            user_status.unwrap_or_default(),
        )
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
    user_bio: Option<String>,
    user_avatar: Option<String>,
    user_banner: Option<String>,
    user_status: Option<models::Presence>,
    user_id: Option<String>,
) -> Result<JoinPayload, String> {
    let p = port.unwrap_or(DEFAULT_WS_PORT);
    let user_id = net_state
        .join_room(
            app,
            host_ip,
            p,
            user_name,
            user_color,
            user_bio.unwrap_or_default(),
            user_avatar.unwrap_or_default(),
            user_banner.unwrap_or_default(),
            user_status.unwrap_or_default(),
            user_id,
        )
        .await?;
    Ok(JoinPayload { user_id })
}

#[tauri::command]
fn get_persisted_session() -> Option<PersistedSession> {
    let mut session = storage::load_session();
    // Other members' hidden suggestions and keys never reach the webview.
    if let Some(PersistedSession::Host(host)) = session.as_mut() {
        host.vault = Default::default();
    }
    session
}

#[tauri::command]
async fn restore_host_session(
    user_status: Option<models::Presence>,
    app: AppHandle,
    net_state: State<'_, AppNetState>,
) -> Result<Option<HostStartedPayload>, String> {
    let Some(PersistedSession::Host(mut saved)) = storage::load_session() else {
        return Ok(None);
    };
    saved.host_user.status = user_status.unwrap_or_default();
    let (state, user_id) = net_state.restore_host_session(app, saved).await?;
    Ok(Some(HostStartedPayload { state, user_id }))
}

#[tauri::command]
async fn promote_to_host(
    app: AppHandle,
    net_state: State<'_, AppNetState>,
    state: RoomState,
    new_host_id: String,
) -> Result<HostStartedPayload, String> {
    let (new_state, user_id) = net_state.promote_to_host(app, state, new_host_id).await?;
    Ok(HostStartedPayload {
        state: new_state,
        user_id,
    })
}

#[tauri::command]
fn clear_persisted_session() -> Result<(), String> {
    storage::clear_session()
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

#[tauri::command]
fn get_app_version() -> String {
    updater::display_version(updater::current_app_version())
}

#[tauri::command]
async fn show_notification(title: String, body: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || notifications::send_native_notification(&title, &body))
        .await
        .map_err(|e| format!("Bildirim görevi başarısız oldu: {}", e))?
}

#[tauri::command]
async fn check_for_updates() -> Result<UpdateCheckResult, String> {
    let result = updater::check_for_updates_from(
        updater::DEFAULT_RELEASE_API_URL,
        updater::current_app_version(),
    )
    .await?;
    updater::record_checked_update(&result);
    Ok(result)
}

#[tauri::command]
async fn download_and_install_update(
    app: AppHandle,
    download_url: String,
    asset_name: String,
    #[allow(unused_variables)] sha256: Option<String>,
) -> Result<DownloadResult, String> {
    let checked = updater::get_checked_update()
        .ok_or_else(|| "Önce güncelleme kontrolü yapılmalıdır.".to_string())?;
    let expected_url = checked
        .download_url
        .as_deref()
        .ok_or_else(|| "Bu sürüm için indirilebilir kurulum dosyası bulunamadı.".to_string())?;
    let expected_asset = checked
        .asset_name
        .as_deref()
        .ok_or_else(|| "Bu sürüm için kurulum dosyası adı bulunamadı.".to_string())?;
    if !checked.has_update || download_url.trim() != expected_url || asset_name.trim() != expected_asset {
        return Err("İstenen güncelleme bilgisi son sürüm kontrolü ile eşleşmiyor.".to_string());
    }
    let expected_sha256 = checked.sha256.as_deref().ok_or_else(|| {
        "Bu sürüm için SHA-256 doğrulama özeti bulunamadı; otomatik kurulum güvenlik nedeniyle engellendi.".to_string()
    })?;
    updater::validate_release_download_url(expected_url)?;
    if !updater::is_supported_installer_name(expected_asset) {
        return Err("Desteklenmeyen kurulum dosyası türü.".to_string());
    }
    let dest_dir = std::env::temp_dir().join("ennroll-updates");
    let app_for_progress = app.clone();
    let result = updater::download_update_to_dir(
        expected_url,
        expected_asset,
        Some(expected_sha256),
        &dest_dir,
        move |progress| {
            let _ = app_for_progress.emit("update_progress", progress);
        },
    )
    .await?;

    if !result.verified {
        let _ = tokio::fs::remove_file(Path::new(&result.file_path)).await;
        return Err("Güncelleme dosyası doğrulanamadı.".to_string());
    }

    updater::launch_installer(Path::new(&result.file_path))?;
    app.exit(0);
    Ok(result)
}

#[cfg(windows)]
fn session_idle_ms() -> Option<u32> {
    use windows_sys::Win32::{
        System::SystemInformation::GetTickCount,
        UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO},
    };
    let mut input = LASTINPUTINFO {
        cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32,
        dwTime: 0,
    };
    // The API writes only the last input tick into this initialized structure.
    if unsafe { GetLastInputInfo(&mut input) } == 0 {
        return None;
    }
    let now = unsafe { GetTickCount() };
    Some(now.wrapping_sub(input.dwTime))
}

#[cfg(all(test, windows))]
#[test]
fn windows_reports_session_idle_time() {
    assert!(session_idle_ms().is_some());
}

#[cfg(windows)]
async fn monitor_activity(app: AppHandle) {
    let mut previous = false;
    loop {
        tokio::time::sleep(std::time::Duration::from_secs(2)).await;
        if let Some(elapsed) = session_idle_ms() {
            let idle = elapsed >= 5 * 60 * 1000;
            if idle != previous && app.emit("session_idle", idle).is_ok() {
                previous = idle;
            }
        }
    }
}

fn main() {
    tauri::Builder::default()
        .setup(|_app| {
            #[cfg(windows)]
            tauri::async_runtime::spawn(monitor_activity(_app.handle().clone()));
            Ok(())
        })
        .manage(AppNetState::new())
        .invoke_handler(tauri::generate_handler![
            get_network_ips,
            net::transfer::cache_audio,
            net::transfer::audio_bytes,
            net::transfer::prepare_audio,
            net::transfer::prepare_tools,
            net::transfer::music_cache,
            net::transfer::download_audio,
            net::transfer::music_clock,
            ytdlp::youtube_info,
            net::transfer::share_audio,
            scan_rooms,
            start_host,
            join_room,
            leave_room,
            get_persisted_session,
            restore_host_session,
            promote_to_host,
            clear_persisted_session,
            send_action,
            load_saved_lists,
            save_list,
            delete_saved_list,
            get_app_version,
            show_notification,
            check_for_updates,
            download_and_install_update,
        ])
        .run(tauri::generate_context!())
        .expect("Ennroll başlatılamadı");
}

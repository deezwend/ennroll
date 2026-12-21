//! Separate short-lived media sockets keep file transfers off the room event queue.
use super::*;
use serde_json::Value;
use tauri::{
    ipc::{InvokeBody, Request, Response},
    State,
};
use tokio::io::{AsyncRead, AsyncWrite};
use tokio_tungstenite::WebSocketStream;

#[derive(Clone)]
pub(super) struct Remote {
    pub url: String,
    pub token: String,
    pub room: String,
}

#[derive(Serialize, Deserialize)]
struct Query {
    token: String,
    op: String,
    id: String,
}

const CHUNK: usize = 256 * 1024;
const LOST: &str = "Müzik aktarımı kesildi.";
const MISSING: &str = "Parça oda önbelleğinde yok. Dosyayı tekrar ekleyin.";

async fn send_bytes<S: AsyncRead + AsyncWrite + Unpin>(
    ws: &mut WebSocketStream<S>,
    data: &[u8],
) -> Result<(), String> {
    for part in data.chunks(CHUNK) {
        ws.send(Message::Binary(part.to_vec().into()))
            .await
            .map_err(|_| LOST)?;
    }
    ws.send(Message::Binary(Default::default()))
        .await
        .map_err(|_| LOST.into())
}

async fn receive<S: AsyncRead + AsyncWrite + Unpin>(
    ws: &mut WebSocketStream<S>,
    id: &str,
    room: &str,
    host: bool,
) -> Result<Vec<u8>, String> {
    let mut data = Vec::new();
    loop {
        match ws.next().await {
            Some(Ok(Message::Binary(part))) => {
                if part.is_empty() {
                    break;
                }
                if part.len() > CHUNK || data.len() + part.len() > media::MAX_BYTES {
                    return Err("Dosya çok büyük.".into());
                }
                data.extend_from_slice(&part);
            }
            Some(Ok(Message::Ping(payload))) => {
                let _ = ws.send(Message::Pong(payload)).await;
            }
            Some(Ok(Message::Pong(_))) => continue,
            _ => return Err(LOST.into()),
        }
    }
    let id = id.to_owned();
    let room = room.to_owned();
    tokio::task::spawn_blocking(move || {
        if media::sha256_hex(&data) != id {
            return Err("Dosya bütünlüğü doğrulanamadı.".to_string());
        }
        media::put(&data, host)?;
        media::share(&room, &id)?;
        Ok(data)
    })
    .await
    .map_err(|e| e.to_string())?
}

pub(super) async fn serve(
    hub: &Hub,
    mut ws: WebSocketStream<tokio::net::TcpStream>,
) -> Result<(), String> {
    let text = loop {
        match ws.next().await {
            Some(Ok(Message::Text(t))) => break t,
            Some(Ok(Message::Ping(payload))) => {
                let _ = ws.send(Message::Pong(payload)).await;
            }
            Some(Ok(Message::Pong(_))) => continue,
            _ => return Err(LOST.into()),
        }
    };
    let q: Query = serde_json::from_str(&text).map_err(|_| LOST)?;
    let Some(actor_id) = hub.tokens.lock().await.get(&q.token).cloned() else {
        return Err(LOST.into());
    };
    if q.op == "clock" {
        return ws
            .send(Message::Text(now_ms().to_string().into()))
            .await
            .map_err(|_| LOST.into());
    }
    if !media::valid_id(&q.id) {
        return Err(LOST.into());
    }
    let _permit = hub.transfers.acquire().await.map_err(|_| LOST)?;
    let room_id_check = hub.room_id.clone();
    let media_id_check = q.id.clone();
    let shared = tokio::task::spawn_blocking(move || {
        media::shared(&room_id_check, &media_id_check) && media::has(&media_id_check)
    })
    .await
    .map_err(|e| e.to_string())?;
    if q.op == "get" {
        let available = shared
            && hub
                .room
                .lock()
                .await
                .state
                .music
                .library
                .iter()
                .any(|t| t.id == q.id);
        if !available {
            return ws
                .send(Message::Text("missing".into()))
                .await
                .map_err(|_| LOST.into());
        }
        let data = read_local(q.id).await?;
        send_bytes(&mut ws, &data).await?;
    } else if q.op == "put" {
        let allowed = {
            let room = hub.room.lock().await;
            let music = &room.state.music;
            actor_id == hub.host_id
                || music.open_controls
                || music.djs.iter().any(|id| id == &actor_id)
                || music
                    .channels
                    .iter()
                    .any(|c| c.members.iter().any(|m| m == &actor_id))
        };
        if !allowed {
            return ws
                .send(Message::Text("forbidden".into()))
                .await
                .map_err(|_| LOST.into());
        }
        if !shared {
            ws.send(Message::Text("send".into()))
                .await
                .map_err(|_| LOST)?;
            receive(&mut ws, &q.id, &hub.room_id, true).await?;
        }
        ws.send(Message::Text("ok".into()))
            .await
            .map_err(|_| LOST)?;
    }
    Ok(())
}

async fn read_local(id: String) -> Result<Vec<u8>, String> {
    tokio::task::spawn_blocking(move || media::read(&id))
        .await
        .map_err(|e| e.to_string())?
}

async fn remote(state: &AppNetState) -> Result<Option<Remote>, String> {
    let session = state.session.lock().await;
    match &*session {
        ActiveSession::Host(_) => Ok(None),
        ActiveSession::Client(client) => {
            client.remote.lock().await.clone().map(Some).ok_or_else(|| {
                "Oda müzik bağlantısı hazır değil. Her iki uygulamayı güncelleyin.".into()
            })
        }
        ActiveSession::None => Err("Önce odaya katılın.".into()),
    }
}

type Socket = WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;
async fn connect(r: &Remote, op: &str, id: &str) -> Result<Socket, String> {
    let (mut ws, _) = tokio_tungstenite::connect_async(&r.url)
        .await
        .map_err(|_| LOST)?;
    let query = Query {
        token: r.token.clone(),
        op: op.into(),
        id: id.into(),
    };
    ws.send(Message::Text(
        serde_json::to_string(&query).map_err(|_| LOST)?.into(),
    ))
    .await
    .map_err(|_| LOST)?;
    Ok(ws)
}

async fn reply(ws: &mut Socket) -> Result<String, String> {
    loop {
        match ws.next().await {
            Some(Ok(Message::Text(t))) => return Ok(t.to_string()),
            Some(Ok(Message::Ping(payload))) => {
                let _ = ws.send(Message::Pong(payload)).await;
            }
            Some(Ok(Message::Pong(_))) => continue,
            _ => return Err(LOST.into()),
        }
    }
}

#[tauri::command]
pub async fn music_clock(state: State<'_, AppNetState>) -> Result<u64, String> {
    let Some(r) = remote(&state).await? else {
        return Ok(now_ms());
    };
    tokio::time::timeout(Duration::from_secs(5), async {
        reply(&mut connect(&r, "clock", "").await?)
            .await?
            .parse()
            .map_err(|_| LOST.to_string())
    })
    .await
    .map_err(|_| LOST)?
}

#[tauri::command]
pub async fn cache_audio(
    state: State<'_, AppNetState>,
    request: Request<'_>,
) -> Result<String, String> {
    let InvokeBody::Raw(data) = request.body() else {
        return Err("Ses dosyası bekleniyor.".into());
    };
    if data.len() > media::MAX_BYTES {
        return Err("Dosya 32 MB sınırını aşıyor.".into());
    }
    let data = data.clone();
    let host = matches!(*state.session.lock().await, ActiveSession::Host(_));
    tokio::task::spawn_blocking(move || media::put(&data, host))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn download_audio(state: State<'_, AppNetState>, url: String) -> Result<String, String> {
    let host = matches!(*state.session.lock().await, ActiveSession::Host(_));
    media::download(url, host)
        .await
        .map_err(|e| format!("Bağlantıdan ses alınamadı. {e}"))
}

#[tauri::command]
pub async fn music_cache(op: String, id: String) -> Result<Value, String> {
    tokio::task::spawn_blocking(move || media::manage(&op, &id))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn share_audio(
    state: State<'_, AppNetState>,
    id: String,
    room: String,
    restore: bool,
) -> Result<(), String> {
    let Some(r) = remote(&state).await? else {
        return Ok(());
    };
    if r.room != room || !media::valid_id(&id) {
        return Err(LOST.into());
    }
    if restore {
        let room_check = room.clone();
        let id_check = id.clone();
        let is_shared = tokio::task::spawn_blocking(move || media::shared(&room_check, &id_check))
            .await
            .map_err(|e| e.to_string())?;
        if !is_shared {
            return Ok(());
        }
    }
    tokio::time::timeout(Duration::from_secs(90), async {
        let mut ws = connect(&r, "put", &id).await?;
        let mut answer = reply(&mut ws).await?;
        if answer == "send" {
            let data = read_local(id.clone()).await.map_err(|_| MISSING)?;
            send_bytes(&mut ws, &data).await?;
            answer = reply(&mut ws).await?;
        }
        if answer == "forbidden" {
            return Err("Bu odada müzik yükleme yetkin yok.".into());
        }
        if answer != "ok" {
            return Err(LOST.into());
        }
        let room_share = room.clone();
        let id_share = id.clone();
        tokio::task::spawn_blocking(move || media::share(&room_share, &id_share))
            .await
            .map_err(|e| e.to_string())?
    })
    .await
    .map_err(|_| LOST)?
}

#[tauri::command]
pub async fn prepare_audio(
    app: AppHandle,
    state: State<'_, AppNetState>,
    id: String,
    early: bool,
) -> Result<bool, String> {
    let host = matches!(*state.session.lock().await, ActiveSession::Host(_));
    crate::ytdlp::prepare(&app, &id, host, early).await
}

#[tauri::command]
pub async fn prepare_tools(app: AppHandle) -> Result<(), String> {
    crate::ytdlp::prepare_tools(&app).await
}

#[tauri::command]
pub async fn audio_bytes(
    app: AppHandle,
    state: State<'_, AppNetState>,
    id: String,
) -> Result<Response, String> {
    if id.starts_with("yt:") {
        let host = matches!(*state.session.lock().await, ActiveSession::Host(_));
        return crate::ytdlp::audio(&app, &id, host)
            .await
            .map(Response::new);
    }
    if !media::valid_id(&id) {
        return Err("Geçersiz parça.".into());
    }
    if let Ok(data) = read_local(id.clone()).await {
        return Ok(Response::new(data));
    }
    let Some(r) = remote(&state).await? else {
        return Err(MISSING.into());
    };
    tokio::time::timeout(Duration::from_secs(90), async {
        let mut ws = connect(&r, "get", &id).await?;
        receive(&mut ws, &id, &r.room, false)
            .await
            .map(Response::new)
            .map_err(|_| MISSING.to_string())
    })
    .await
    .map_err(|_| LOST)?
}

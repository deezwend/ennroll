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
        let Some(Ok(Message::Binary(part))) = ws.next().await else {
            return Err(LOST.into());
        };
        if part.is_empty() {
            break;
        }
        if part.len() > CHUNK || data.len() + part.len() > media::MAX_BYTES {
            return Err("Dosya çok büyük.".into());
        }
        data.extend_from_slice(&part);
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
    let Some(Ok(Message::Text(text))) = ws.next().await else {
        return Err(LOST.into());
    };
    let q: Query = serde_json::from_str(&text).map_err(|_| LOST)?;
    if !hub.tokens.lock().await.contains_key(&q.token) {
        return Err(LOST.into());
    }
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
    let shared = media::shared(&hub.room_id, &q.id) && media::has(&q.id);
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
    match ws.next().await {
        Some(Ok(Message::Text(t))) => Ok(t.to_string()),
        _ => Err(LOST.into()),
    }
}

// Give the official player its own web origin. Only this single static document
// is served. The page gets neither filesystem access nor a Tauri command bridge.
#[tauri::command]
pub async fn youtube_player() -> Result<String, String> {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
        .await
        .map_err(|e| e.to_string())?;
    let addr = listener.local_addr().map_err(|e| e.to_string())?;
    let path = format!("/{}", Uuid::new_v4());
    let url = format!("http://{addr}{path}");
    tokio::spawn(async move {
        let _ = tokio::time::timeout(Duration::from_secs(12),async {
            let mut header = [0u8;8192];
            let (mut stream,_) = listener.accept().await.ok()?;
            let mut len = 0;
            while !header[..len].windows(4).any(|w| w==b"\r\n\r\n") {
                let n = stream.read(&mut header[len..]).await.ok()?;
                if n==0 {return None;}
                len+=n;
            }
            let req = std::str::from_utf8(&header[..len]).ok()?;
            if !req.starts_with(&format!("GET {path} HTTP/1.1\r\n")) ||
               !req.lines().any(|h|h.eq_ignore_ascii_case(&format!("Host: {addr}"))) {return None;}
            let body = include_str!("../music-embed.html");
            let response = format!("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{body}",body.len());
            stream.write_all(response.as_bytes()).await.ok()
        }).await;
    });
    Ok(url)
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
    if restore && !media::shared(&room, &id) {
        return Ok(());
    }
    tokio::time::timeout(Duration::from_secs(90), async {
        let mut ws = connect(&r, "put", &id).await?;
        let mut answer = reply(&mut ws).await?;
        if answer == "send" {
            let data = read_local(id.clone()).await.map_err(|_| MISSING)?;
            send_bytes(&mut ws, &data).await?;
            answer = reply(&mut ws).await?;
        }
        if answer != "ok" {
            return Err(LOST.into());
        }
        media::share(&room, &id)
    })
    .await
    .map_err(|_| LOST)?
}

#[tauri::command]
pub async fn audio_bytes(state: State<'_, AppNetState>, id: String) -> Result<Response, String> {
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

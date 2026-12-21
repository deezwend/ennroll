use futures_util::StreamExt;
use reqwest::header::{CONTENT_LENGTH, CONTENT_TYPE, LOCATION};
use reqwest::redirect::Policy;
use reqwest::{Client, StatusCode, Url};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub const MAX_BYTES: usize = 32 * 1024 * 1024;
/// YouTube audio stays on this computer, so it may exceed the room transfer limit.
const MAX_YOUTUBE_BYTES: usize = 100 * 1024 * 1024;

const DEFAULT_QUOTA_BYTES: u64 = 2 * 1024 * 1024 * 1024;
const HOST_QUOTA_BYTES: u64 = 5 * 1024 * 1024 * 1024;
const MAX_URL_LEN: usize = 4096;
const MAX_REDIRECTS: usize = 5;
const DNS_TIMEOUT: Duration = Duration::from_secs(5);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
const READ_TIMEOUT: Duration = Duration::from_secs(20);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(60);

static TMP_COUNTER: AtomicU64 = AtomicU64::new(0);
static DEFAULT_CACHE: OnceLock<Mutex<CacheState>> = OnceLock::new();

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum AudioFormat {
    Mp3,
    Ogg,
    Wav,
    M4a,
    Webm,
}

impl AudioFormat {
    fn canonical_mime(self) -> &'static str {
        match self {
            AudioFormat::Mp3 => "audio/mpeg",
            AudioFormat::Ogg => "audio/ogg",
            AudioFormat::Wav => "audio/wav",
            AudioFormat::M4a => "audio/mp4",
            AudioFormat::Webm => "audio/webm",
        }
    }
}

struct CacheState {
    blobs_dir: PathBuf,
    conn: Connection,
}

pub fn valid_id(id: &str) -> bool {
    id.len() == 64
        && id
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

pub fn put(data: &[u8], host: bool) -> Result<String, String> {
    with_default_cache(|cache| cache.put_bytes(data, quota_for(host)))
}

pub fn read(id: &str) -> Result<Vec<u8>, String> {
    if !valid_id(id) {
        return Err("invalid media id".to_string());
    }
    with_default_cache(|cache| cache.read_verified(id))
}

fn youtube_key(video: &str) -> String {
    format!("youtube:{video}")
}

pub fn read_youtube(video: &str) -> Option<Vec<u8>> {
    with_default_cache(|cache| {
        cache
            .lookup_source(&youtube_key(video))?
            .map(|id| cache.read_verified(&id))
            .transpose()
    })
    .ok()
    .flatten()
}

pub fn has_youtube(video: &str) -> bool {
    with_default_cache(|cache| Ok(cache.lookup_source(&youtube_key(video))?.is_some()))
        .unwrap_or(false)
}

pub fn put_youtube(video: &str, data: &[u8], host: bool) -> Result<(), String> {
    with_default_cache(|cache| cache.put_youtube(video, data, quota_for(host)))
}

pub fn tools_dir() -> Result<PathBuf, String> {
    Ok(default_media_dir()?.with_file_name("tools"))
}

pub fn has(id: &str) -> bool {
    if !valid_id(id) {
        return false;
    }
    with_default_cache(|cache| Ok(cache.has_blob(id))).unwrap_or(false)
}

pub fn manage(op: &str, id: &str) -> Result<Value, String> {
    with_default_cache(|cache| cache.manage(op, id))
}

pub async fn download(url: String, host: bool) -> Result<String, String> {
    let normalized = validate_and_normalize_url(&url)?;
    let source_key = normalized.as_str().to_string();

    let lookup_key = source_key.clone();
    if let Ok(Some(cached_id)) = tokio::task::spawn_blocking(move || {
        with_default_cache(|cache| cache.lookup_source(&lookup_key))
    })
    .await
    .map_err(|e| e.to_string())?
    {
        return Ok(cached_id);
    }

    let fetched = fetch_safe_audio(normalized).await?;
    let id = tokio::task::spawn_blocking(move || {
        with_default_cache(|cache| {
            let id = cache.put_bytes(&fetched.bytes, quota_for(host))?;
            cache.record_source(&source_key, &id)?;
            Ok(id)
        })
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(id)
}

fn quota_for(host: bool) -> u64 {
    if host {
        HOST_QUOTA_BYTES
    } else {
        DEFAULT_QUOTA_BYTES
    }
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

// A remote library entry alone must never grant access to a local file.
pub fn shared(room: &str, id: &str) -> bool {
    with_default_cache(|c| {
        c.conn
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM shares WHERE room=?1 AND blob_id=?2)",
                params![room, id],
                |row| row.get(0),
            )
            .map_err(|e| e.to_string())
    })
    .unwrap_or(false)
}

pub fn share(room: &str, id: &str) -> Result<(), String> {
    with_default_cache(|c| {
        c.conn
            .execute(
                "INSERT OR IGNORE INTO shares(room,blob_id) VALUES(?1,?2)",
                params![room, id],
            )
            .map(|_| ())
            .map_err(|e| e.to_string())
    })
}

pub fn sha256_hex(data: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(data);
    let digest = hasher.finalize();
    let mut out = String::with_capacity(64);
    for b in digest {
        use std::fmt::Write;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

fn default_media_dir() -> Result<PathBuf, String> {
    #[cfg(target_os = "windows")]
    let base = std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("APPDATA").map(PathBuf::from))
        .ok_or_else(|| "LOCALAPPDATA is not set".to_string())?;

    #[cfg(not(target_os = "windows"))]
    let base = std::env::var_os("XDG_DATA_HOME")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".local/share")))
        .ok_or_else(|| "HOME / XDG_DATA_HOME is not set".to_string())?;

    #[cfg(target_os = "windows")]
    let dir = base.join("Ennroll").join("media");
    #[cfg(not(target_os = "windows"))]
    let dir = base.join("ennroll").join("media");

    Ok(dir)
}

fn ensure_private_dir(path: &Path) -> Result<(), String> {
    fs::create_dir_all(path).map_err(|e| format!("failed to create cache dir: {e}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o700))
            .map_err(|e| format!("failed to set cache dir permissions: {e}"))?;
    }
    Ok(())
}

fn set_private_file(path: &Path) -> Result<(), String> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o600))
            .map_err(|e| format!("failed to set cache file permissions: {e}"))?;
    }
    #[cfg(not(unix))]
    {
        let _ = path;
    }
    Ok(())
}

fn with_default_cache<T>(
    f: impl FnOnce(&mut CacheState) -> Result<T, String>,
) -> Result<T, String> {
    let mutex = match DEFAULT_CACHE.get() {
        Some(m) => m,
        None => {
            let dir = default_media_dir()?;
            let opened = CacheState::open(&dir)?;
            let _ = DEFAULT_CACHE.set(Mutex::new(opened));
            DEFAULT_CACHE
                .get()
                .ok_or_else(|| "cache initialization failed".to_string())?
        }
    };
    let mut guard = mutex
        .lock()
        .map_err(|_| "media cache lock poisoned".to_string())?;
    f(&mut guard)
}

impl CacheState {
    fn open(root: &Path) -> Result<Self, String> {
        ensure_private_dir(root)?;
        let blobs_dir = root.join("blobs");
        ensure_private_dir(&blobs_dir)?;

        let db_path = root.join("index.sqlite");
        let conn = Connection::open(&db_path).map_err(|e| format!("sqlite open failed: {e}"))?;
        let _ = set_private_file(&db_path);
        conn.busy_timeout(Duration::from_secs(5))
            .map_err(|e| format!("sqlite busy_timeout failed: {e}"))?;
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             PRAGMA foreign_keys = ON;
             CREATE TABLE IF NOT EXISTS blobs (
                 id TEXT PRIMARY KEY NOT NULL,
                 mime TEXT NOT NULL,
                 size INTEGER NOT NULL,
                 pinned INTEGER NOT NULL DEFAULT 0,
                 last_access INTEGER NOT NULL,
                 created_at INTEGER NOT NULL
             );
             CREATE INDEX IF NOT EXISTS idx_blobs_lru ON blobs(pinned, last_access);
             CREATE TABLE IF NOT EXISTS shares (
                 room TEXT NOT NULL,
                 blob_id TEXT NOT NULL REFERENCES blobs(id) ON DELETE CASCADE,
                 PRIMARY KEY(room, blob_id)
             );
             CREATE TABLE IF NOT EXISTS sources (
                 url TEXT PRIMARY KEY NOT NULL,
                 blob_id TEXT NOT NULL,
                 updated_at INTEGER NOT NULL,
                 FOREIGN KEY (blob_id) REFERENCES blobs(id) ON DELETE CASCADE
             );",
        )
        .map_err(|e| format!("sqlite schema init failed: {e}"))?;

        Ok(Self { blobs_dir, conn })
    }

    fn blob_path(&self, id: &str) -> Result<PathBuf, String> {
        if !valid_id(id) {
            return Err("invalid media id".to_string());
        }
        Ok(self.blobs_dir.join(id))
    }

    fn next_access_stamp(&self) -> Result<i64, String> {
        let wall = now_ms();
        let max_existing: i64 = self
            .conn
            .query_row("SELECT COALESCE(MAX(last_access), 0) FROM blobs", [], |r| {
                r.get(0)
            })
            .map_err(|e| format!("sqlite query failed: {e}"))?;
        Ok(wall.max(max_existing.saturating_add(1)))
    }

    fn touch_blob(&self, id: &str) -> Result<(), String> {
        let stamp = self.next_access_stamp()?;
        self.conn
            .execute(
                "UPDATE blobs SET last_access = ?1 WHERE id = ?2",
                params![stamp, id],
            )
            .map_err(|e| format!("sqlite touch failed: {e}"))?;
        Ok(())
    }

    fn total_bytes(&self) -> Result<u64, String> {
        let total: i64 = self
            .conn
            .query_row("SELECT COALESCE(SUM(size), 0) FROM blobs", [], |r| r.get(0))
            .map_err(|e| format!("sqlite sum failed: {e}"))?;
        Ok(total.max(0) as u64)
    }

    fn remove_blob(&self, id: &str) -> Result<(), String> {
        self.conn
            .execute("DELETE FROM blobs WHERE id = ?1", params![id])
            .map_err(|e| format!("sqlite delete failed: {e}"))?;
        if valid_id(id) {
            let path = self.blobs_dir.join(id);
            match fs::remove_file(&path) {
                Ok(()) => {}
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => return Err(format!("failed to remove blob file: {e}")),
            }
        }
        Ok(())
    }

    fn evict_for(
        &self,
        incoming_size: u64,
        quota: u64,
        protect_id: Option<&str>,
    ) -> Result<(), String> {
        let mut total = self.total_bytes()?;
        while total.saturating_add(incoming_size) > quota {
            let candidate: Option<(String, i64)> = match protect_id {
                Some(skip) => self
                    .conn
                    .query_row(
                        "SELECT id, size FROM blobs WHERE pinned = 0 AND id != ?1
                         ORDER BY last_access ASC, created_at ASC LIMIT 1",
                        params![skip],
                        |r| Ok((r.get(0)?, r.get(1)?)),
                    )
                    .optional()
                    .map_err(|e| format!("sqlite eviction query failed: {e}"))?,
                None => self
                    .conn
                    .query_row(
                        "SELECT id, size FROM blobs WHERE pinned = 0
                         ORDER BY last_access ASC, created_at ASC LIMIT 1",
                        [],
                        |r| Ok((r.get(0)?, r.get(1)?)),
                    )
                    .optional()
                    .map_err(|e| format!("sqlite eviction query failed: {e}"))?,
            };

            let Some((evict_id, evict_size)) = candidate else {
                return Err("media cache quota exceeded by pinned items".to_string());
            };
            self.remove_blob(&evict_id)?;
            total = total.saturating_sub(evict_size.max(0) as u64);
        }
        Ok(())
    }

    fn write_blob_atomic(&self, id: &str, data: &[u8]) -> Result<(), String> {
        let target = self.blob_path(id)?;
        let seq = TMP_COUNTER.fetch_add(1, Ordering::Relaxed);
        let tmp = self
            .blobs_dir
            .join(format!(".{id}.{}.{seq}.tmp", std::process::id()));

        let write_result = (|| -> Result<(), String> {
            let mut opts = OpenOptions::new();
            opts.write(true).create_new(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                opts.mode(0o600);
            }
            let mut file: File = opts
                .open(&tmp)
                .map_err(|e| format!("failed to create temp blob file: {e}"))?;
            file.write_all(data)
                .map_err(|e| format!("failed to write blob file: {e}"))?;
            file.sync_all()
                .map_err(|e| format!("failed to sync blob file: {e}"))?;
            drop(file);
            fs::rename(&tmp, &target).map_err(|e| format!("failed to commit blob file: {e}"))?;
            let _ = set_private_file(&target);
            Ok(())
        })();

        if write_result.is_err() {
            let _ = fs::remove_file(&tmp);
        }
        write_result
    }

    fn put_bytes(&self, data: &[u8], quota: u64) -> Result<String, String> {
        let format = detect_audio_format(data)
            .ok_or_else(|| "unsupported audio format (expected MP3, Ogg, or WAV)".to_string())?;
        self.store(data, format, MAX_BYTES, quota)
    }

    fn put_youtube(&self, video: &str, data: &[u8], quota: u64) -> Result<(), String> {
        let format = detect_youtube_format(data).ok_or("YouTube ses biçimi desteklenmiyor.")?;
        let id = self.store(data, format, MAX_YOUTUBE_BYTES, quota)?;
        self.record_source(&youtube_key(video), &id)
    }

    /// Cache ids as the library knows them: `yt:ID` for videos, the content hash otherwise.
    fn blob_for(&self, id: &str) -> Result<String, String> {
        match id.strip_prefix("yt:") {
            Some(video) => self
                .lookup_source(&youtube_key(video))?
                .ok_or_else(|| "media not found".to_string()),
            None if valid_id(id) => Ok(id.to_string()),
            None => Err("invalid media id".to_string()),
        }
    }

    fn store(
        &self,
        data: &[u8],
        format: AudioFormat,
        limit: usize,
        quota: u64,
    ) -> Result<String, String> {
        if data.is_empty() {
            return Err("media data is empty".to_string());
        }
        if data.len() > limit {
            return Err(format!("media exceeds maximum size of {limit} bytes"));
        }
        let id = sha256_hex(data);
        let path = self.blob_path(&id)?;
        let size = data.len() as u64;

        let existing_in_db: Option<i64> = self
            .conn
            .query_row("SELECT size FROM blobs WHERE id = ?1", params![id], |r| {
                r.get(0)
            })
            .optional()
            .map_err(|e| format!("sqlite lookup failed: {e}"))?;

        if existing_in_db.is_some() && path.is_file() {
            self.touch_blob(&id)?;
            return Ok(id);
        }

        // If DB has no record (or file was missing), enforce quota and write atomically.
        let extra = if existing_in_db.is_some() { 0 } else { size };
        self.evict_for(extra, quota, Some(&id))?;
        self.write_blob_atomic(&id, data)?;

        let stamp = self.next_access_stamp()?;
        let created = now_ms();
        self.conn
            .execute(
                "INSERT INTO blobs (id, mime, size, pinned, last_access, created_at)
                 VALUES (?1, ?2, ?3, 0, ?4, ?5)
                 ON CONFLICT(id) DO UPDATE SET
                     mime = excluded.mime,
                     size = excluded.size,
                     last_access = excluded.last_access",
                params![id, format.canonical_mime(), size as i64, stamp, created],
            )
            .map_err(|e| {
                if existing_in_db.is_none() {
                    let _ = fs::remove_file(&path);
                }
                format!("sqlite insert failed: {e}")
            })?;

        Ok(id)
    }

    fn has_blob(&self, id: &str) -> bool {
        let Ok(path) = self.blob_path(id) else {
            return false;
        };
        let in_db: Option<i32> = self
            .conn
            .query_row("SELECT 1 FROM blobs WHERE id = ?1", params![id], |r| {
                r.get(0)
            })
            .optional()
            .ok()
            .flatten();
        in_db.is_some() && path.is_file()
    }

    fn read_verified(&self, id: &str) -> Result<Vec<u8>, String> {
        let path = self.blob_path(id)?;
        let exists: Option<i32> = self
            .conn
            .query_row("SELECT 1 FROM blobs WHERE id = ?1", params![id], |r| {
                r.get(0)
            })
            .optional()
            .map_err(|e| format!("sqlite lookup failed: {e}"))?;
        if exists.is_none() {
            return Err("media not found".to_string());
        }

        let meta = match fs::metadata(&path) {
            Ok(m) => m,
            Err(e) => {
                let _ = self.remove_blob(id);
                return Err(format!("media file missing: {e}"));
            }
        };
        if meta.len() > MAX_YOUTUBE_BYTES as u64 {
            let _ = self.remove_blob(id);
            return Err("media file exceeds maximum size".to_string());
        }

        let bytes = fs::read(&path).map_err(|e| format!("failed to read media file: {e}"))?;
        let actual = sha256_hex(&bytes);
        if actual != id {
            let _ = self.remove_blob(id);
            return Err("media integrity check failed".to_string());
        }

        self.touch_blob(id)?;
        Ok(bytes)
    }

    fn lookup_source(&self, url: &str) -> Result<Option<String>, String> {
        let mapped: Option<String> = self
            .conn
            .query_row(
                "SELECT blob_id FROM sources WHERE url = ?1",
                params![url],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| format!("sqlite source lookup failed: {e}"))?;

        let Some(blob_id) = mapped else {
            return Ok(None);
        };

        if self.has_blob(&blob_id) {
            self.touch_blob(&blob_id)?;
            Ok(Some(blob_id))
        } else {
            let _ = self
                .conn
                .execute("DELETE FROM sources WHERE url = ?1", params![url]);
            Ok(None)
        }
    }

    fn record_source(&self, url: &str, blob_id: &str) -> Result<(), String> {
        self.conn
            .execute(
                "INSERT INTO sources (url, blob_id, updated_at)
                 VALUES (?1, ?2, ?3)
                 ON CONFLICT(url) DO UPDATE SET
                     blob_id = excluded.blob_id,
                     updated_at = excluded.updated_at",
                params![url, blob_id, now_ms()],
            )
            .map_err(|e| format!("sqlite source upsert failed: {e}"))?;
        Ok(())
    }

    fn stats(&self) -> Result<Value, String> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT COALESCE('yt:' || (SELECT substr(url, 9) FROM sources
                     WHERE blob_id = blobs.id AND url LIKE 'youtube:%' LIMIT 1), id),
                     size, pinned FROM blobs ORDER BY id ASC",
            )
            .map_err(|e| format!("sqlite stats prepare failed: {e}"))?;
        let rows = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, i64>(1)?,
                    r.get::<_, i64>(2)?,
                ))
            })
            .map_err(|e| format!("sqlite stats query failed: {e}"))?;

        let mut bytes: u64 = 0;
        let mut ids: Vec<String> = Vec::new();
        let mut pinned: Vec<String> = Vec::new();
        for row in rows {
            let (id, size, is_pinned) = row.map_err(|e| format!("sqlite stats row failed: {e}"))?;
            bytes = bytes.saturating_add(size.max(0) as u64);
            if is_pinned != 0 {
                pinned.push(id.clone());
            }
            ids.push(id);
        }

        Ok(json!({
            "bytes": bytes,
            "ids": ids,
            "pinned": pinned,
        }))
    }

    fn manage(&self, op: &str, id: &str) -> Result<Value, String> {
        match op {
            "stats" => self.stats(),
            "clear" => {
                let mut stmt = self
                    .conn
                    .prepare("SELECT id FROM blobs WHERE pinned = 0")
                    .map_err(|e| format!("sqlite clear prepare failed: {e}"))?;
                let unpinned: Vec<String> = stmt
                    .query_map([], |r| r.get(0))
                    .map_err(|e| format!("sqlite clear query failed: {e}"))?
                    .collect::<Result<Vec<_>, _>>()
                    .map_err(|e| format!("sqlite clear row failed: {e}"))?;
                drop(stmt);

                for blob_id in unpinned {
                    self.remove_blob(&blob_id)?;
                }
                self.stats()
            }
            "pin" | "unpin" => {
                let id = self.blob_for(id)?;
                let flag = if op == "pin" { 1 } else { 0 };
                let changed = self
                    .conn
                    .execute(
                        "UPDATE blobs SET pinned = ?1 WHERE id = ?2",
                        params![flag, id],
                    )
                    .map_err(|e| format!("sqlite {op} failed: {e}"))?;
                if changed == 0 {
                    return Err("media not found".to_string());
                }
                self.stats()
            }
            _ => Err(format!("unsupported media manage op: {op}")),
        }
    }
}

/// Containers accepted only from yt-dlp, not from room members or links.
fn detect_youtube_format(data: &[u8]) -> Option<AudioFormat> {
    if data.len() >= 12 && &data[4..8] == b"ftyp" {
        return Some(AudioFormat::M4a);
    }
    data.starts_with(&[0x1A, 0x45, 0xDF, 0xA3])
        .then_some(AudioFormat::Webm)
}

fn detect_audio_format(data: &[u8]) -> Option<AudioFormat> {
    if data.len() >= 12 && &data[0..4] == b"RIFF" && &data[8..12] == b"WAVE" {
        return Some(AudioFormat::Wav);
    }
    if data.len() >= 4 && &data[0..4] == b"OggS" {
        return Some(AudioFormat::Ogg);
    }
    if data.len() >= 10 && &data[0..3] == b"ID3" && data[6..10].iter().all(|b| b & 0x80 == 0) {
        return Some(AudioFormat::Mp3);
    }
    if is_mpeg_audio_frame(data) {
        return Some(AudioFormat::Mp3);
    }
    None
}

fn is_mpeg_audio_frame(data: &[u8]) -> bool {
    if data.len() < 4 {
        return false;
    }
    if data[0] != 0xFF || (data[1] & 0xE0) != 0xE0 {
        return false;
    }
    let version_bits = (data[1] >> 3) & 0x03;
    let layer_bits = (data[1] >> 1) & 0x03;
    let bitrate_idx = (data[2] >> 4) & 0x0F;
    let sample_rate_idx = (data[2] >> 2) & 0x03;
    version_bits != 0x01 && layer_bits != 0x00 && bitrate_idx != 0x0F && sample_rate_idx != 0x03
}

fn parse_allowed_mime(raw: &str) -> Result<Option<AudioFormat>, String> {
    let media_type = raw
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    match media_type.as_str() {
        "audio/mpeg" | "audio/mp3" | "audio/x-mpeg" | "audio/x-mp3" => Ok(Some(AudioFormat::Mp3)),
        "audio/ogg" | "application/ogg" | "audio/x-ogg" => Ok(Some(AudioFormat::Ogg)),
        "audio/wav" | "audio/x-wav" | "audio/wave" | "audio/vnd.wave" => Ok(Some(AudioFormat::Wav)),
        "application/octet-stream" => Ok(None),
        "" => Err("missing Content-Type header".to_string()),
        other => Err(format!("disallowed Content-Type: {other}")),
    }
}

fn validate_and_normalize_url(raw: &str) -> Result<Url, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("empty URL".to_string());
    }
    if trimmed.len() > MAX_URL_LEN {
        return Err("URL exceeds maximum length".to_string());
    }
    let mut url = Url::parse(trimmed).map_err(|e| format!("invalid URL: {e}"))?;
    if url.scheme() != "https" {
        return Err("only https URLs are allowed".to_string());
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("URL credentials are not allowed".to_string());
    }
    let host = url
        .host_str()
        .ok_or_else(|| "URL host is missing".to_string())?;
    if is_blocked_hostname(host) {
        return Err("blocked local or private host".to_string());
    }
    url.set_fragment(None);
    Ok(url)
}

fn normalize_host(host: &str) -> &str {
    let h = host.trim().trim_end_matches('.');
    h.strip_prefix('[')
        .and_then(|s| s.strip_suffix(']'))
        .unwrap_or(h)
}

fn is_blocked_hostname(raw_host: &str) -> bool {
    let host = normalize_host(raw_host).to_ascii_lowercase();
    if host.is_empty() {
        return true;
    }
    if host == "localhost"
        || host.ends_with(".localhost")
        || host.ends_with(".local")
        || host.ends_with(".internal")
        || host.ends_with(".home.arpa")
    {
        return true;
    }
    if let Ok(ip) = host.parse::<IpAddr>() {
        return is_blocked_ip(ip);
    }
    false
}

fn is_blocked_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_blocked_ipv4(v4),
        IpAddr::V6(v6) => is_blocked_ipv6(v6),
    }
}

fn is_blocked_ipv4(ip: Ipv4Addr) -> bool {
    let o = ip.octets();
    ip.is_private()
        || ip.is_loopback()
        || ip.is_link_local()
        || ip.is_broadcast()
        || ip.is_multicast()
        || ip.is_documentation()
        || ip.is_unspecified()
        || o[0] == 0
        || (o[0] == 100 && (o[1] & 0xC0) == 64) // 100.64.0.0/10 CGNAT
        || (o[0] == 192 && o[1] == 0 && o[2] == 0) // 192.0.0.0/24 IETF protocol
        || (o[0] == 198 && (o[1] == 18 || o[1] == 19)) // 198.18.0.0/15 benchmarking
        || o[0] >= 240 // 240.0.0.0/4 reserved
}

fn is_blocked_ipv6(ip: Ipv6Addr) -> bool {
    if let Some(v4) = ip.to_ipv4_mapped() {
        return is_blocked_ipv4(v4);
    }
    let s = ip.segments();
    let is_v4_compat = s[0] == 0 && s[1] == 0 && s[2] == 0 && s[3] == 0 && s[4] == 0 && s[5] == 0;
    if is_v4_compat {
        let v4 = Ipv4Addr::new(
            (s[6] >> 8) as u8,
            (s[6] & 0xFF) as u8,
            (s[7] >> 8) as u8,
            (s[7] & 0xFF) as u8,
        );
        return is_blocked_ipv4(v4);
    }
    ip.is_loopback()
        || ip.is_unspecified()
        || ip.is_multicast()
        || (s[0] & 0xFE00) == 0xFC00 // fc00::/7 ULA
        || (s[0] & 0xFFC0) == 0xFE80 // fe80::/10 link-local
        || (s[0] & 0xFFC0) == 0xFEC0 // fec0::/10 deprecated site-local
        || (s[0] == 0x2001 && s[1] == 0x0DB8) // 2001:db8::/32 documentation
        || (s[0] == 0x2001 && s[1] == 0x0000) // Teredo
        || s[0] == 0x2002 // 6to4
        || (s[0] == 0x0064 && s[1] == 0xFF9B) // NAT64
}

async fn resolve_and_validate(url: &Url) -> Result<(String, Vec<SocketAddr>), String> {
    let raw_host = url
        .host_str()
        .ok_or_else(|| "URL host is missing".to_string())?;
    let host = normalize_host(raw_host).to_string();
    let port = url
        .port_or_known_default()
        .ok_or_else(|| "URL port is invalid".to_string())?;

    if is_blocked_hostname(&host) {
        return Err("blocked local or private host".to_string());
    }

    if let Ok(ip) = host.parse::<IpAddr>() {
        if is_blocked_ip(ip) {
            return Err("blocked local or private IP".to_string());
        }
        return Ok((host, vec![SocketAddr::new(ip, port)]));
    }

    let resolved: Vec<SocketAddr> =
        tokio::time::timeout(DNS_TIMEOUT, tokio::net::lookup_host((host.as_str(), port)))
            .await
            .map_err(|_| "DNS lookup timed out".to_string())?
            .map_err(|e| format!("DNS lookup failed: {e}"))?
            .collect();

    if resolved.is_empty() {
        return Err("DNS lookup returned no addresses".to_string());
    }
    for addr in &resolved {
        if is_blocked_ip(addr.ip()) {
            return Err("destination resolved to a blocked local or private IP".to_string());
        }
    }
    Ok((host, resolved))
}

fn build_pinned_client(host: &str, addrs: &[SocketAddr]) -> Result<Client, String> {
    let mut builder = Client::builder()
        .https_only(true)
        .no_proxy()
        .redirect(Policy::none())
        .connect_timeout(CONNECT_TIMEOUT)
        .read_timeout(READ_TIMEOUT)
        .timeout(REQUEST_TIMEOUT)
        .user_agent(format!("Ennroll/{}", env!("CARGO_PKG_VERSION")));

    if host.parse::<IpAddr>().is_err() {
        builder = builder.resolve_to_addrs(host, addrs);
    }

    builder
        .build()
        .map_err(|e| format!("failed to build HTTP client: {e}"))
}

struct FetchedAudio {
    bytes: Vec<u8>,
}

async fn fetch_safe_audio(initial_url: Url) -> Result<FetchedAudio, String> {
    let mut current_url = initial_url;

    for hop in 0..=MAX_REDIRECTS {
        let (host, addrs) = resolve_and_validate(&current_url).await?;
        let client = build_pinned_client(&host, &addrs)?;

        let resp = client
            .get(current_url.clone())
            .send()
            .await
            .map_err(|e| format!("audio request failed: {e}"))?;

        let status = resp.status();
        if is_redirect_status(status) {
            if hop == MAX_REDIRECTS {
                return Err("too many redirects".to_string());
            }
            let location = resp
                .headers()
                .get(LOCATION)
                .ok_or_else(|| "redirect missing Location header".to_string())?
                .to_str()
                .map_err(|_| "redirect Location header is invalid".to_string())?;
            let next_raw = current_url
                .join(location)
                .map_err(|e| format!("invalid redirect URL: {e}"))?;
            current_url = validate_and_normalize_url(next_raw.as_str())?;
            continue;
        }

        if !status.is_success() {
            return Err(format!("audio download returned HTTP {status}"));
        }

        if let Some(cl) = resp.headers().get(CONTENT_LENGTH) {
            let cl_str = cl
                .to_str()
                .map_err(|_| "invalid Content-Length header".to_string())?;
            let declared: u64 = cl_str
                .trim()
                .parse()
                .map_err(|_| "invalid Content-Length value".to_string())?;
            if declared > MAX_BYTES as u64 {
                return Err(format!("audio exceeds maximum size of {MAX_BYTES} bytes"));
            }
        }

        let mime_header = resp
            .headers()
            .get(CONTENT_TYPE)
            .ok_or_else(|| "missing Content-Type header".to_string())?
            .to_str()
            .map_err(|_| "invalid Content-Type header".to_string())?;
        let declared_format = parse_allowed_mime(mime_header)?;

        let mut body = Vec::new();
        let mut stream = resp.bytes_stream();
        while let Some(chunk_res) = stream.next().await {
            let chunk = chunk_res.map_err(|e| format!("failed to read audio stream: {e}"))?;
            if body.len().saturating_add(chunk.len()) > MAX_BYTES {
                return Err(format!("audio exceeds maximum size of {MAX_BYTES} bytes"));
            }
            body.extend_from_slice(&chunk);
        }

        if body.is_empty() {
            return Err("downloaded audio is empty".to_string());
        }
        let sniffed = detect_audio_format(&body)
            .ok_or_else(|| "downloaded content is not valid MP3, Ogg, or WAV".to_string())?;
        if let Some(expected) = declared_format {
            if expected != sniffed {
                return Err("audio Content-Type does not match file signature".to_string());
            }
        }

        return Ok(FetchedAudio { bytes: body });
    }

    Err("too many redirects".to_string())
}

fn is_redirect_status(status: StatusCode) -> bool {
    matches!(
        status,
        StatusCode::MOVED_PERMANENTLY
            | StatusCode::FOUND
            | StatusCode::SEE_OTHER
            | StatusCode::TEMPORARY_REDIRECT
            | StatusCode::PERMANENT_REDIRECT
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicU64;

    struct TempDir(PathBuf);

    impl TempDir {
        fn new(label: &str) -> Self {
            static COUNTER: AtomicU64 = AtomicU64::new(0);
            let n = COUNTER.fetch_add(1, Ordering::Relaxed);
            let dir = std::env::temp_dir().join(format!(
                "ennroll-media-test-{label}-{}-{n}",
                std::process::id()
            ));
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(&dir).expect("create temp test dir");
            Self(dir)
        }

        fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn sample_wav(extra: &[u8]) -> Vec<u8> {
        let mut out = Vec::with_capacity(44 + extra.len());
        out.extend_from_slice(b"RIFF");
        out.extend_from_slice(&((36 + extra.len()) as u32).to_le_bytes());
        out.extend_from_slice(b"WAVEfmt ");
        out.extend_from_slice(&16u32.to_le_bytes());
        out.extend_from_slice(&1u16.to_le_bytes()); // PCM
        out.extend_from_slice(&1u16.to_le_bytes()); // mono
        out.extend_from_slice(&44100u32.to_le_bytes());
        out.extend_from_slice(&88200u32.to_le_bytes());
        out.extend_from_slice(&2u16.to_le_bytes());
        out.extend_from_slice(&16u16.to_le_bytes());
        out.extend_from_slice(b"data");
        out.extend_from_slice(&(extra.len() as u32).to_le_bytes());
        out.extend_from_slice(extra);
        out
    }

    fn sample_ogg(payload: &[u8]) -> Vec<u8> {
        let mut out = Vec::with_capacity(28 + payload.len());
        out.extend_from_slice(b"OggS");
        out.push(0); // version
        out.push(2); // BOS
        out.extend_from_slice(&0u64.to_le_bytes());
        out.extend_from_slice(&1u32.to_le_bytes());
        out.extend_from_slice(&0u32.to_le_bytes());
        out.extend_from_slice(&0u32.to_le_bytes());
        out.push(1);
        out.push(payload.len() as u8);
        out.extend_from_slice(payload);
        out
    }

    fn sample_mp3_id3(payload: &[u8]) -> Vec<u8> {
        let mut out = vec![b'I', b'D', b'3', 3, 0, 0, 0, 0, 0, 0];
        out.extend_from_slice(payload);
        out
    }

    #[test]
    fn valid_id_rejects_traversal_and_bad_hex() {
        let ok = "a".repeat(64);
        assert!(valid_id(&ok));
        assert!(valid_id("0123456789abcdef".repeat(4).as_str()));
        assert!(!valid_id(&"A".repeat(64)));
        assert!(!valid_id(&"a".repeat(63)));
        assert!(!valid_id(&"a".repeat(65)));
        assert!(!valid_id(&format!("../{}", "a".repeat(61))));
        assert!(!valid_id(&"g".repeat(64)));
    }

    #[test]
    fn put_dedup_read_and_integrity_check() {
        let tmp = TempDir::new("dedup");
        let cache = CacheState::open(tmp.path()).expect("open cache");

        let wav = sample_wav(b"hello-audio");
        let id1 = cache.put_bytes(&wav, DEFAULT_QUOTA_BYTES).expect("put wav");
        let id2 = cache
            .put_bytes(&wav, DEFAULT_QUOTA_BYTES)
            .expect("put duplicate wav");
        assert_eq!(id1, id2);
        assert!(cache.has_blob(&id1));
        assert_eq!(cache.read_verified(&id1).expect("read"), wav);

        // Corrupt blob on disk and ensure read rejects and cleans it up.
        let blob_path = cache.blob_path(&id1).unwrap();
        let mut corrupted = wav.clone();
        corrupted[44] ^= 0xFF;
        fs::write(&blob_path, &corrupted).unwrap();
        assert!(cache.read_verified(&id1).is_err());
        assert!(!cache.has_blob(&id1));
    }

    #[test]
    fn detects_mp3_ogg_wav_and_rejects_junk() {
        let tmp = TempDir::new("formats");
        let cache = CacheState::open(tmp.path()).expect("open cache");

        assert!(cache
            .put_bytes(&sample_wav(b"1234"), DEFAULT_QUOTA_BYTES)
            .is_ok());
        assert!(cache
            .put_bytes(&sample_ogg(b"vorbis"), DEFAULT_QUOTA_BYTES)
            .is_ok());
        assert!(cache
            .put_bytes(&sample_mp3_id3(b"\xff\xfb\x90\x00"), DEFAULT_QUOTA_BYTES)
            .is_ok());
        // Raw MPEG-1 Layer III frame header (no ID3).
        assert!(cache
            .put_bytes(&[0xFF, 0xFB, 0x90, 0x00, 0x01, 0x02], DEFAULT_QUOTA_BYTES)
            .is_ok());

        assert!(cache
            .put_bytes(b"<!doctype html><html></html>", DEFAULT_QUOTA_BYTES)
            .is_err());
        assert!(cache.put_bytes(&[], DEFAULT_QUOTA_BYTES).is_err());
        assert!(cache.put_bytes(&[0xFF; 8], DEFAULT_QUOTA_BYTES).is_err());
    }

    #[test]
    fn youtube_audio_is_cached_by_video_id() {
        let tmp = TempDir::new("youtube");
        let cache = CacheState::open(tmp.path()).unwrap();
        let data = b"\0\0\0\x1cftypisom....".to_vec();
        assert!(cache.put_bytes(&data, 1000).is_err());
        assert!(cache.put_youtube("dQw4w9WgXcQ", b"<html>", 1000).is_err());
        cache.put_youtube("dQw4w9WgXcQ", &data, 1000).unwrap();
        let stats = cache.manage("pin", "yt:dQw4w9WgXcQ").unwrap();
        assert_eq!(stats["ids"], json!(["yt:dQw4w9WgXcQ"]));
        assert_eq!(stats["pinned"], json!(["yt:dQw4w9WgXcQ"]));
        assert_eq!(cache.manage("clear", "").unwrap()["bytes"], json!(data.len()));
        cache.manage("unpin", "yt:dQw4w9WgXcQ").unwrap();
        assert_eq!(cache.manage("clear", "").unwrap()["ids"], json!([]));
        assert!(cache.manage("pin", "yt:dQw4w9WgXcQ").is_err());
        assert!(cache.manage("pin", "yt:unknown").is_err());
    }

    #[test]
    fn lru_eviction_respects_pin_and_order() {
        let tmp = TempDir::new("lru");
        let cache = CacheState::open(tmp.path()).expect("open cache");

        let a = sample_wav(b"aaaa");
        let b = sample_wav(b"bbbb");
        let c = sample_wav(b"cccc");
        assert_eq!(a.len(), b.len());
        let quota = (a.len() * 2) as u64;

        let id_a = cache.put_bytes(&a, quota).unwrap();
        let id_b = cache.put_bytes(&b, quota).unwrap();
        // Touch A so B becomes least recently used.
        assert_eq!(cache.read_verified(&id_a).unwrap(), a);

        let id_c = cache.put_bytes(&c, quota).unwrap();
        assert!(cache.has_blob(&id_a));
        assert!(!cache.has_blob(&id_b));
        assert!(cache.has_blob(&id_c));

        // Pin A, insert D -> C must be evicted even if C is newer than pinned A.
        cache.manage("pin", &id_a).unwrap();
        let d = sample_wav(b"dddd");
        let id_d = cache.put_bytes(&d, quota).unwrap();
        assert!(cache.has_blob(&id_a));
        assert!(!cache.has_blob(&id_c));
        assert!(cache.has_blob(&id_d));

        // Clear removes only unpinned blobs.
        let cleared = cache.manage("clear", "").unwrap();
        assert_eq!(cleared["ids"], json!([id_a]));
        assert_eq!(cleared["pinned"], json!([id_a]));
        assert_eq!(cleared["bytes"], json!(a.len() as u64));

        // Unpin then clear removes all.
        cache.manage("unpin", &id_a).unwrap();
        let empty = cache.manage("clear", "").unwrap();
        assert_eq!(empty["ids"], json!([]));
        assert_eq!(empty["pinned"], json!([]));
        assert_eq!(empty["bytes"], json!(0));
    }

    #[test]
    fn quota_errors_when_pinned_items_leave_no_room() {
        let tmp = TempDir::new("pinned-full");
        let cache = CacheState::open(tmp.path()).expect("open cache");

        let a = sample_wav(b"1111");
        let b = sample_wav(b"2222");
        let quota = a.len() as u64;

        let id_a = cache.put_bytes(&a, quota).unwrap();
        cache.manage("pin", &id_a).unwrap();
        assert!(cache.put_bytes(&b, quota).is_err());
        assert!(cache.has_blob(&id_a));
    }

    #[test]
    fn source_mapping_reuses_and_drops_stale_entries() {
        let tmp = TempDir::new("sources");
        let cache = CacheState::open(tmp.path()).expect("open cache");

        let url = "https://cdn.example.com/track.wav";
        let wav = sample_wav(b"track");
        let id = cache.put_bytes(&wav, DEFAULT_QUOTA_BYTES).unwrap();
        cache.record_source(url, &id).unwrap();
        assert_eq!(
            cache.lookup_source(url).unwrap().as_deref(),
            Some(id.as_str())
        );

        cache.remove_blob(&id).unwrap();
        assert_eq!(cache.lookup_source(url).unwrap(), None);
    }

    #[test]
    fn url_and_ip_security_checks() {
        assert!(
            validate_and_normalize_url("https://cdn.example.com/a.mp3#frag")
                .unwrap()
                .fragment()
                .is_none()
        );
        assert!(validate_and_normalize_url("http://cdn.example.com/a.mp3").is_err());
        assert!(validate_and_normalize_url("file:///etc/passwd").is_err());
        assert!(validate_and_normalize_url("C:\\Windows\\Media\\chimes.wav").is_err());
        assert!(validate_and_normalize_url("https://user:pass@cdn.example.com/a.mp3").is_err());
        assert!(validate_and_normalize_url("https://localhost/a.mp3").is_err());
        assert!(validate_and_normalize_url("https://127.0.0.1/a.mp3").is_err());
        assert!(validate_and_normalize_url("https://[::1]/a.mp3").is_err());
        assert!(validate_and_normalize_url("https://10.0.0.1/a.mp3").is_err());
        assert!(validate_and_normalize_url("https://192.168.1.5/a.mp3").is_err());
        assert!(validate_and_normalize_url("https://169.254.169.254/latest").is_err());
        assert!(validate_and_normalize_url("https://100.64.0.1/a.mp3").is_err());
        assert!(validate_and_normalize_url("https://printer.local/a.mp3").is_err());

        assert!(is_blocked_ip("127.0.0.1".parse().unwrap()));
        assert!(is_blocked_ip("::ffff:127.0.0.1".parse().unwrap()));
        assert!(is_blocked_ip("::ffff:10.0.0.1".parse().unwrap()));
        assert!(is_blocked_ip("fc00::1".parse().unwrap()));
        assert!(is_blocked_ip("fe80::1".parse().unwrap()));
        assert!(is_blocked_ip("64:ff9b::127.0.0.1".parse().unwrap()));
        assert!(!is_blocked_ip("93.184.216.34".parse().unwrap()));
        assert!(!is_blocked_ip(
            "2606:2800:220:1:248:1893:25c8:1946".parse().unwrap()
        ));
    }

    #[test]
    fn mime_validation() {
        assert_eq!(
            parse_allowed_mime("audio/mpeg; charset=utf-8").unwrap(),
            Some(AudioFormat::Mp3)
        );
        assert_eq!(
            parse_allowed_mime("application/ogg").unwrap(),
            Some(AudioFormat::Ogg)
        );
        assert_eq!(
            parse_allowed_mime("audio/x-wav").unwrap(),
            Some(AudioFormat::Wav)
        );
        assert_eq!(
            parse_allowed_mime("application/octet-stream").unwrap(),
            None
        );
        assert!(parse_allowed_mime("text/html").is_err());
        assert!(parse_allowed_mime("application/json").is_err());
        assert!(parse_allowed_mime("").is_err());
    }

    #[tokio::test]
    async fn download_rejects_local_and_non_https_urls() {
        assert!(
            download("file:///C:/Windows/Media/chimes.wav".to_string(), false)
                .await
                .is_err()
        );
        assert!(download("http://example.com/a.mp3".to_string(), false)
            .await
            .is_err());
        assert!(download("https://127.0.0.1/a.mp3".to_string(), false)
            .await
            .is_err());
        assert!(download("https://localhost/a.wav".to_string(), false)
            .await
            .is_err());
    }
}

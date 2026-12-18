pub const APP_ID: &str = "com.ennroll.app";
const MAX_TITLE_CHARS: usize = 64;
const MAX_BODY_CHARS: usize = 200;

pub fn sanitize_notification_text(input: &str, max_chars: usize) -> String {
    input
        .replace(['\r', '\n', '\t'], " ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(max_chars)
        .collect()
}

pub fn build_notification_payload(title: &str, body: &str) -> Result<(String, String), String> {
    let clean_body = sanitize_notification_text(body, MAX_BODY_CHARS);
    if clean_body.is_empty() {
        return Err("Bildirim içeriği boş olamaz.".to_string());
    }
    let raw_title = sanitize_notification_text(title, MAX_TITLE_CHARS);
    let clean_title = if raw_title.is_empty() {
        "Ennroll".to_string()
    } else {
        raw_title
    };
    Ok((clean_title, clean_body))
}

#[cfg(windows)]
pub fn send_native_notification(title: &str, body: &str) -> Result<(), String> {
    use winrt_notification::{Duration, Sound, Toast};

    let (clean_title, clean_body) = build_notification_payload(title, body)?;

    let show_with = |app_id: &str| {
        Toast::new(app_id)
            .title(&clean_title)
            .text1(&clean_body)
            .sound(Some(Sound::Default))
            .duration(Duration::Short)
            .show()
    };

    if show_with(APP_ID).is_ok() {
        return Ok(());
    }

    show_with(Toast::POWERSHELL_APP_ID)
        .map_err(|e| format!("Windows bildirimi gösterilemedi: {}", e))
}

#[cfg(not(windows))]
pub fn send_native_notification(title: &str, body: &str) -> Result<(), String> {
    let _ = build_notification_payload(title, body)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitize_collapses_whitespace_and_truncates() {
        assert_eq!(
            sanitize_notification_text("  Ali\n  odaya\tkatıldı  ", 50),
            "Ali odaya katıldı"
        );
        assert_eq!(sanitize_notification_text("1234567890", 5), "12345");
    }

    #[test]
    fn build_payload_defaults_title_and_rejects_empty_body() {
        let (title, body) = build_notification_payload("   ", "Mehmet çevrimiçi oldu.").unwrap();
        assert_eq!(title, "Ennroll");
        assert_eq!(body, "Mehmet çevrimiçi oldu.");

        let err = build_notification_payload("Başlık", "   \n\t  ").unwrap_err();
        assert!(!err.is_empty());
    }

    #[test]
    fn build_payload_preserves_custom_title_and_turkish_chars() {
        let (title, body) =
            build_notification_payload("Çevrimdışı", "Çağrı çevrimdışı oldu.").unwrap();
        assert_eq!(title, "Çevrimdışı");
        assert_eq!(body, "Çağrı çevrimdışı oldu.");
    }
}

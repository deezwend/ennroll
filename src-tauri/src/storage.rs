use crate::models::SavedList;
use chrono::Local;
use std::fs;
use std::path::PathBuf;
use uuid::Uuid;

fn storage_path() -> PathBuf {
    let base = std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config")))
        .unwrap_or_else(|| PathBuf::from("."));
    let dir = base.join("Ennroll");
    let _ = fs::create_dir_all(&dir);
    dir.join("lists.json")
}

pub fn load_lists() -> Vec<SavedList> {
    let path = storage_path();
    if let Ok(content) = fs::read_to_string(&path) {
        if let Ok(lists) = serde_json::from_str::<Vec<SavedList>>(&content) {
            return lists;
        }
    }
    let defaults = vec![
        SavedList {
            id: Uuid::new_v4().to_string(),
            name: "Bu akşam ne oynasak?".to_string(),
            items: vec![
                "Valorant".to_string(),
                "CS2".to_string(),
                "Minecraft".to_string(),
                "Lethal Company".to_string(),
                "Among Us".to_string(),
            ],
            updated_at: Local::now().format("%d.%m.%Y").to_string(),
        },
        SavedList {
            id: Uuid::new_v4().to_string(),
            name: "Ne yesek?".to_string(),
            items: vec![
                "Döner".to_string(),
                "Lahmacun".to_string(),
                "Burger".to_string(),
                "Pizza".to_string(),
                "Pide".to_string(),
            ],
            updated_at: Local::now().format("%d.%m.%Y").to_string(),
        },
    ];
    let _ = save_all(&defaults);
    defaults
}

fn save_all(lists: &[SavedList]) -> Result<(), String> {
    let path = storage_path();
    let json = serde_json::to_string_pretty(lists).map_err(|e| e.to_string())?;
    fs::write(&path, json).map_err(|e| e.to_string())
}

pub fn upsert_list(name: String, items: Vec<String>) -> Result<Vec<SavedList>, String> {
    let clean_name = name.trim().to_string();
    if clean_name.is_empty() {
        return Err("Liste adı boş olamaz.".to_string());
    }
    let clean_items: Vec<String> = items
        .into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    if clean_items.is_empty() {
        return Err("Listeye en az bir seçenek ekleyin.".to_string());
    }
    let mut lists = load_lists();
    let now = Local::now().format("%d.%m.%Y %H:%M").to_string();
    if let Some(existing) = lists
        .iter_mut()
        .find(|l| l.name.eq_ignore_ascii_case(&clean_name))
    {
        existing.items = clean_items;
        existing.updated_at = now;
    } else {
        lists.insert(
            0,
            SavedList {
                id: Uuid::new_v4().to_string(),
                name: clean_name,
                items: clean_items,
                updated_at: now,
            },
        );
    }
    save_all(&lists)?;
    Ok(lists)
}

pub fn delete_list(id: &str) -> Result<Vec<SavedList>, String> {
    let mut lists = load_lists();
    lists.retain(|l| l.id != id);
    save_all(&lists)?;
    Ok(lists)
}

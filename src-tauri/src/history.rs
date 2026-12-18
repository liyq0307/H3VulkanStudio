use crate::types::HistoryItem;
use std::fs;
use std::path::Path;

pub fn load(path: &Path) -> Vec<HistoryItem> {
    match fs::read_to_string(path) {
        Ok(text) => serde_json::from_str::<Vec<HistoryItem>>(&text).unwrap_or_default(),
        Err(_) => Vec::new(),
    }
}

pub fn save(path: &Path, items: &[HistoryItem]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let text = serde_json::to_string_pretty(items).map_err(|e| e.to_string())?;
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, text).map_err(|e| e.to_string())?;
    fs::rename(&tmp, path).map_err(|e| format!("写入历史失败: {e}"))
}
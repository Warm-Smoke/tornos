//! Робота з файлами для редактора: список папки, читання, запис.

use ignore::WalkBuilder;
use serde::Serialize;
use std::path::Path;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    name: String,
    path: String,
    is_dir: bool,
}

/// Вміст однієї папки (без вкладених), папки спершу.
/// Пропускає те, що в .gitignore, і саму папку .git.
#[tauri::command]
pub async fn read_dir(path: String) -> Result<Vec<Entry>, String> {
    let root = Path::new(&path);
    let mut entries: Vec<Entry> = WalkBuilder::new(root)
        .max_depth(Some(1))
        .hidden(false) // показувати .env, .vscode тощо
        .require_git(false) // .gitignore працює й без git init
        .filter_entry(|e| e.file_name() != ".git")
        .build()
        .filter_map(Result::ok)
        .filter(|e| e.depth() == 1)
        .map(|e| Entry {
            name: e.file_name().to_string_lossy().into_owned(),
            path: e.path().to_string_lossy().into_owned(),
            is_dir: e.file_type().is_some_and(|t| t.is_dir()),
        })
        .collect();

    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(entries)
}

#[tauri::command]
pub async fn read_file(path: String) -> Result<String, String> {
    std::fs::read_to_string(&path).map_err(|e| format!("{path}: {e}"))
}

#[tauri::command]
pub async fn write_file(path: String, contents: String) -> Result<(), String> {
    std::fs::write(&path, contents).map_err(|e| format!("{path}: {e}"))
}

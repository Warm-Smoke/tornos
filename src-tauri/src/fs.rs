//! File operations for the editor: listing a folder, reading, writing.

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

/// Contents of one folder (not recursive), folders first.
/// Skips what's in .gitignore and the .git folder itself.
#[tauri::command]
pub async fn read_dir(path: String) -> Result<Vec<Entry>, String> {
    let root = Path::new(&path);
    let mut entries: Vec<Entry> = WalkBuilder::new(root)
        .max_depth(Some(1))
        .hidden(false) // show .env, .vscode etc.
        .require_git(false) // .gitignore works even without git init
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

/// Creates a file or folder `name` inside `dir`. `name` may be a nested path
/// ("src/utils/a.ts"): intermediate folders are created. Returns the full path.
#[tauri::command]
pub async fn create_entry(dir: String, name: String, is_dir: bool) -> Result<String, String> {
    use std::path::Component;

    let name = name.trim().trim_matches('/');
    let rel = Path::new(name);
    if name.is_empty() || !rel.components().all(|c| matches!(c, Component::Normal(_))) {
        return Err(format!("invalid name: \"{name}\""));
    }
    let path = Path::new(&dir).join(rel);
    if path.exists() {
        return Err(format!("\"{name}\" already exists"));
    }
    let shown = path.to_string_lossy().into_owned();
    if is_dir {
        std::fs::create_dir_all(&path).map_err(|e| format!("{shown}: {e}"))?;
    } else {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| format!("{shown}: {e}"))?;
        }
        std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
            .map_err(|e| format!("{shown}: {e}"))?;
    }
    Ok(shown)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn create_entry_rules() {
        let root = std::env::temp_dir().join(format!("tornos-fs-test-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let dir = root.to_string_lossy().to_string();
        let run = |name: &str, is_dir| tauri::async_runtime::block_on(create_entry(dir.clone(), name.into(), is_dir));

        assert!(run("a/b/c.ts", false).unwrap().ends_with("a/b/c.ts"));
        assert!(root.join("a/b/c.ts").is_file());
        assert!(run("a/b/c.ts", false).is_err(), "an existing file is not overwritten");
        assert!(run("new-dir", true).is_ok());
        assert!(root.join("new-dir").is_dir());
        for bad in ["", "../x", "a/../../x", "./x"] {
            assert!(run(bad, false).is_err(), "{bad}");
        }
        // a leading "/" doesn't make the path absolute: the file is still inside the folder
        assert!(run("/etc/x", false).unwrap().starts_with(&dir));
        std::fs::remove_dir_all(root).unwrap();
    }
}

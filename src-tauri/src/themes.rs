//! Themes from Zed extensions (themes/*.json).
//! UI colors are passed as is (the UI decides what goes where), while syntax colors are
//! mapped to our token legend right here, because this is where the `token_id` logic lives.

use crate::syntax::tokens::{token_id, LEGEND};
use crate::syntax::Syntax;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;
use std::sync::Arc;
use tauri::State;

#[derive(Serialize, Clone, Default, PartialEq, Debug)]
pub struct TokenStyle {
    #[serde(skip_serializing_if = "Option::is_none")]
    color: Option<String>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    italic: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    bold: bool,
}

#[derive(Serialize)]
pub struct ThemeInfo {
    /// "<extension id>/<theme name>"
    id: String,
    name: String,
    /// "dark" | "light"
    appearance: String,
    source: String,
    /// flat Zed colors: "editor.background" → "#282c33ff"
    colors: BTreeMap<String, String>,
    /// the first player's cursor and selection
    cursor: Option<String>,
    selection: Option<String>,
    /// token type from our legend → style
    tokens: BTreeMap<String, TokenStyle>,
}

#[derive(Deserialize)]
struct ThemeFamily {
    themes: Vec<ThemeEntry>,
}

#[derive(Deserialize)]
struct ThemeEntry {
    name: String,
    #[serde(default = "dark")]
    appearance: String,
    style: serde_json::Map<String, Value>,
}

fn dark() -> String {
    "dark".into()
}

fn style_of(v: &Value) -> TokenStyle {
    TokenStyle {
        color: v.get("color").and_then(Value::as_str).map(str::to_string),
        italic: v.get("font_style").and_then(Value::as_str) == Some("italic"),
        bold: v.get("font_weight").and_then(Value::as_f64).is_some_and(|w| w >= 600.0),
    }
}

/// For each of our token types, take the most general theme key that maps to it:
/// "function" beats "function.method.call".
fn map_syntax(syntax: &serde_json::Map<String, Value>) -> BTreeMap<String, TokenStyle> {
    let mut best: BTreeMap<&str, (usize, TokenStyle)> = BTreeMap::new();
    for (key, value) in syntax {
        let id = token_id(key);
        if id == 0 {
            continue;
        }
        let ty = LEGEND[id as usize - 1];
        let depth = key.split('.').count();
        // the exact name of our type always wins
        let rank = if key == ty { 0 } else { depth };
        let style = style_of(value);
        if style.color.is_none() && !style.italic && !style.bold {
            continue;
        }
        if best.get(ty).is_none_or(|(r, _)| rank < *r) {
            best.insert(ty, (rank, style));
        }
    }
    best.into_iter().map(|(k, (_, s))| (k.to_string(), s)).collect()
}

fn parse_file(path: &Path, source: &str) -> Result<Vec<ThemeInfo>, String> {
    let text = fs::read_to_string(path).map_err(|e| format!("{}: {e}", path.display()))?;
    let family: ThemeFamily = serde_json::from_str(&text).map_err(|e| format!("{}: {e}", path.display()))?;
    Ok(family
        .themes
        .into_iter()
        .map(|t| {
            let colors = t
                .style
                .iter()
                .filter_map(|(k, v)| v.as_str().map(|s| (k.clone(), s.to_string())))
                .collect();
            let player = t.style.get("players").and_then(|p| p.get(0));
            let get = |k: &str| player.and_then(|p| p.get(k)).and_then(Value::as_str).map(str::to_string);
            let tokens = t
                .style
                .get("syntax")
                .and_then(Value::as_object)
                .map(map_syntax)
                .unwrap_or_default();
            ThemeInfo {
                id: format!("{source}/{}", t.name),
                name: t.name,
                appearance: t.appearance,
                source: source.to_string(),
                colors,
                cursor: get("cursor"),
                selection: get("selection"),
                tokens,
            }
        })
        .collect())
}

/// Themes of all installed extensions + errors along the way.
pub fn load_all(extensions_dir: &Path) -> (Vec<ThemeInfo>, Vec<String>) {
    let mut themes = Vec::new();
    let mut errors = Vec::new();
    let Ok(read) = fs::read_dir(extensions_dir) else { return (themes, errors) };
    let mut dirs: Vec<_> = read.flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect();
    dirs.sort();
    for dir in dirs {
        let source = dir.file_name().unwrap_or_default().to_string_lossy().into_owned();
        if source.starts_with('.') {
            continue;
        }
        let Ok(files) = fs::read_dir(dir.join("themes")) else { continue };
        let mut files: Vec<_> = files.flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|x| x == "json")).collect();
        files.sort();
        for file in files {
            match parse_file(&file, &source) {
                Ok(t) => themes.extend(t),
                Err(e) => errors.push(e),
            }
        }
    }
    (themes, errors)
}

#[derive(Serialize)]
pub struct ThemesResult {
    themes: Vec<ThemeInfo>,
    errors: Vec<String>,
}

#[tauri::command]
pub async fn themes_list(syntax: State<'_, Arc<Syntax>>) -> Result<ThemesResult, String> {
    let dir = syntax.extensions_dir().to_path_buf();
    tauri::async_runtime::spawn_blocking(move || {
        let (themes, errors) = load_all(&dir);
        ThemesResult { themes, errors }
    })
    .await
    .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn picks_most_general_key() {
        let syntax = json!({
            "function.method.call": { "color": "#111111" },
            "function": { "color": "#222222", "font_style": "italic" },
            "keyword.import": { "color": "#333333" },
            "string.escape": { "color": "#444444" },
            "embedded": { "color": "#555555" },
            "type.builtin": { "color": "#666666", "font_weight": 700 }
        });
        let m = map_syntax(syntax.as_object().unwrap());
        assert_eq!(m["function"], TokenStyle { color: Some("#222222".into()), italic: true, bold: false });
        assert_eq!(m["keyword"].color.as_deref(), Some("#333333"));
        assert_eq!(m["escape"].color.as_deref(), Some("#444444"));
        assert!(m["builtin"].bold);
        assert!(!m.contains_key("embedded"));
    }

    /// TORNOS_TEST_EXT=<folder with unpacked extensions> cargo test -- --ignored
    #[test]
    #[ignore]
    fn loads_real_theme_extension() {
        let dir = std::env::var("TORNOS_TEST_EXT").unwrap();
        let (themes, errors) = load_all(Path::new(&dir));
        assert!(errors.is_empty(), "{errors:#?}");
        let t = themes.iter().find(|t| t.name.contains("Mocha")).expect("no Mocha theme");
        assert_eq!(t.appearance, "dark");
        assert!(t.colors.contains_key("editor.background"));
        assert!(t.tokens.contains_key("keyword") && t.tokens.contains_key("string"));
        assert!(t.cursor.is_some());
    }
}

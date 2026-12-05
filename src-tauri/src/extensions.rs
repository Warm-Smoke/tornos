//! Zed extensions: registry, install, uninstall, list of installed ones.
//!
//! An extension archive (api.zed.dev/extensions/<id>/download):
//!   extension.toml
//!   extension.wasm            — extension code (run by ext_host: language servers)
//!   grammars/<grammar>.wasm   — a tree-sitter grammar, already built
//!   languages/<lang>/…        — config.toml, highlights.scm, injections.scm
//!   themes/*.json, icon_themes/*.json, snippets/*.json

use crate::ext_host::ExtensionHost;
use crate::syntax::{Syntax, SyntaxInfo};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::State;

const REGISTRY: &str = "https://api.zed.dev/extensions";
/// Without it the registry returns only ~20 old schema-0 extensions
const MAX_SCHEMA: &str = "1";
const MAX_ARCHIVE: u64 = 100 * 1024 * 1024;

/// An extension as the UI sees it: from the registry or from disk.
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all(serialize = "camelCase"))]
pub struct ExtensionInfo {
    pub id: String,
    pub name: String,
    pub version: String,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub authors: Vec<String>,
    #[serde(default)]
    pub repository: Option<String>,
    /// languages, grammars, themes, icon-themes, language-servers, snippets, …
    #[serde(default)]
    pub provides: Vec<String>,
    #[serde(default)]
    pub download_count: Option<u64>,
    #[serde(default)]
    pub published_at: Option<String>,
}

fn check_id(id: &str) -> Result<(), String> {
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err(format!("invalid extension id: \"{id}\""));
    }
    Ok(())
}

// ───── registry ─────

pub fn search(query: &str, provides: Option<&str>) -> Result<Vec<ExtensionInfo>, String> {
    #[derive(Deserialize)]
    struct Page {
        data: Vec<ExtensionInfo>,
    }
    let mut req = ureq::get(REGISTRY).query("max_schema_version", MAX_SCHEMA);
    if !query.trim().is_empty() {
        req = req.query("filter", query.trim());
    }
    if let Some(p) = provides.filter(|p| !p.is_empty()) {
        req = req.query("provides", p);
    }
    let page: Page = req
        .call()
        .map_err(|e| e.to_string())?
        .body_mut()
        .read_json()
        .map_err(|e| e.to_string())?;
    Ok(page.data)
}

/// Downloads an extension from the registry and unpacks it into `root/<id>`.
pub fn install(root: &Path, id: &str) -> Result<PathBuf, String> {
    check_id(id)?;
    let mut response = ureq::get(&format!("{REGISTRY}/{id}/download"))
        .call()
        .map_err(|e| format!("{id}: {e}"))?;
    let archive = response
        .body_mut()
        .with_config()
        .limit(MAX_ARCHIVE)
        .read_to_vec()
        .map_err(|e| format!("{id}: {e}"))?;

    fs::create_dir_all(root).map_err(|e| e.to_string())?;
    let target = root.join(id);
    let staging = root.join(format!(".{id}.part"));
    let _ = fs::remove_dir_all(&staging);

    // tar itself rejects paths with ".." and absolute paths
    let mut tar = tar::Archive::new(flate2::read::GzDecoder::new(archive.as_slice()));
    tar.unpack(&staging).map_err(|e| format!("{id}: unpacking failed: {e}"))?;
    if !staging.join("extension.toml").is_file() {
        let _ = fs::remove_dir_all(&staging);
        return Err(format!("{id}: archive has no extension.toml"));
    }

    let _ = fs::remove_dir_all(&target);
    fs::rename(&staging, &target).map_err(|e| e.to_string())?;
    Ok(target)
}

pub fn uninstall(root: &Path, id: &str) -> Result<(), String> {
    check_id(id)?;
    let dir = root.join(id);
    if !dir.is_dir() {
        return Err(format!("{id}: not installed"));
    }
    fs::remove_dir_all(dir).map_err(|e| format!("{id}: {e}"))
}

/// README from the extension's GitHub repository (the archive doesn't have it).
pub fn readme(repository: &str) -> Result<Option<String>, String> {
    let Some(path) = repository
        .trim_end_matches('/')
        .trim_end_matches(".git")
        .strip_prefix("https://github.com/")
    else {
        return Ok(None);
    };
    for name in ["README.md", "readme.md", "README.markdown", "README"] {
        let url = format!("https://raw.githubusercontent.com/{path}/HEAD/{name}");
        match ureq::get(&url).call() {
            Ok(mut r) => {
                let text = r
                    .body_mut()
                    .with_config()
                    .limit(2 * 1024 * 1024)
                    .read_to_string()
                    .map_err(|e| e.to_string())?;
                return Ok(Some(text));
            }
            Err(ureq::Error::StatusCode(404)) => continue,
            Err(e) => return Err(e.to_string()),
        }
    }
    Ok(None)
}

// ───── installed ─────

/// Only the extension.toml fields the list needs.
#[derive(Deserialize)]
struct Manifest {
    id: String,
    name: String,
    version: String,
    description: Option<String>,
    #[serde(default)]
    authors: Vec<String>,
    repository: Option<String>,
    #[serde(default)]
    languages: Vec<PathBuf>,
    #[serde(default)]
    themes: Vec<PathBuf>,
    #[serde(default)]
    icon_themes: Vec<PathBuf>,
    #[serde(default)]
    grammars: BTreeMap<String, toml::Value>,
    #[serde(default)]
    language_servers: BTreeMap<String, toml::Value>,
    #[serde(default)]
    context_servers: BTreeMap<String, toml::Value>,
    #[serde(default)]
    debug_adapters: BTreeMap<String, toml::Value>,
    #[serde(default)]
    slash_commands: BTreeMap<String, toml::Value>,
    #[serde(default)]
    agent_servers: BTreeMap<String, toml::Value>,
    snippets: Option<toml::Value>,
}

fn has_files(dir: &Path) -> bool {
    fs::read_dir(dir).is_ok_and(|mut r| r.next().is_some())
}

pub fn read_installed(dir: &Path) -> Result<ExtensionInfo, String> {
    let text = fs::read_to_string(dir.join("extension.toml")).map_err(|e| e.to_string())?;
    let m: Manifest = toml::from_str(&text).map_err(|e| format!("{}: {e}", dir.display()))?;

    // old extensions don't list their contents in the manifest: look at the folders
    let mut provides = Vec::new();
    let mut add = |yes: bool, what: &str| {
        if yes {
            provides.push(what.to_string());
        }
    };
    add(!m.languages.is_empty() || has_files(&dir.join("languages")), "languages");
    add(!m.grammars.is_empty() || has_files(&dir.join("grammars")), "grammars");
    add(!m.themes.is_empty() || has_files(&dir.join("themes")), "themes");
    add(!m.icon_themes.is_empty() || has_files(&dir.join("icon_themes")), "icon-themes");
    add(!m.language_servers.is_empty(), "language-servers");
    add(m.snippets.is_some() || has_files(&dir.join("snippets")), "snippets");
    add(!m.debug_adapters.is_empty(), "debug-adapters");
    add(!m.context_servers.is_empty(), "context-servers");
    add(!m.slash_commands.is_empty(), "slash-commands");
    add(!m.agent_servers.is_empty(), "agent-servers");

    Ok(ExtensionInfo {
        id: m.id,
        name: m.name,
        version: m.version,
        description: m.description,
        authors: m.authors,
        repository: m.repository,
        provides,
        download_count: None,
        published_at: None,
    })
}

pub fn installed(root: &Path) -> Vec<ExtensionInfo> {
    let Ok(read) = fs::read_dir(root) else { return Vec::new() };
    let mut out: Vec<ExtensionInfo> = read
        .flatten()
        .filter(|e| e.path().is_dir() && !e.file_name().to_string_lossy().starts_with('.'))
        .filter_map(|e| read_installed(&e.path()).ok())
        .collect();
    out.sort_by_key(|e| e.name.to_lowercase());
    out
}

// ───── commands ─────

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn extension_search(query: String, provides: Option<String>) -> Result<Vec<ExtensionInfo>, String> {
    blocking(move || search(&query, provides.as_deref())).await
}

#[tauri::command]
pub fn extension_installed(syntax: State<'_, Arc<Syntax>>) -> Vec<ExtensionInfo> {
    installed(syntax.extensions_dir())
}

#[tauri::command]
pub async fn extension_install(
    syntax: State<'_, Arc<Syntax>>,
    host: State<'_, Arc<ExtensionHost>>,
    id: String,
) -> Result<SyntaxInfo, String> {
    let s = syntax.inner().clone();
    host.forget(&id);
    blocking(move || {
        install(s.extensions_dir(), &id)?;
        s.reload();
        Ok(s.info())
    })
    .await
}

#[tauri::command]
pub async fn extension_uninstall(
    syntax: State<'_, Arc<Syntax>>,
    host: State<'_, Arc<ExtensionHost>>,
    id: String,
) -> Result<SyntaxInfo, String> {
    let s = syntax.inner().clone();
    host.forget(&id);
    blocking(move || {
        uninstall(s.extensions_dir(), &id)?;
        s.reload();
        Ok(s.info())
    })
    .await
}

#[tauri::command]
pub async fn extension_readme(repository: String) -> Result<Option<String>, String> {
    blocking(move || readme(&repository)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Needs the internet: cargo test -- --ignored
    #[test]
    #[ignore]
    fn registry_roundtrip() {
        let all = search("", None).unwrap();
        assert!(all.len() > 100, "the registry returned only {}", all.len());
        let themes = search("", Some("themes")).unwrap();
        assert!(themes.iter().all(|e| e.provides.iter().any(|p| p == "themes")));

        let root = std::env::temp_dir().join(format!("tornos-ext-test-{}", std::process::id()));
        let dir = install(&root, "svelte").unwrap();
        let info = read_installed(&dir).unwrap();
        assert_eq!(info.name, "Svelte");
        assert!(info.provides.contains(&"languages".to_string()));

        let mut store = tree_sitter::WasmStore::new(&tree_sitter::wasmtime::Engine::default()).unwrap();
        let langs = crate::syntax::zed::load_extension(&mut store, &dir).unwrap();
        assert!(!langs.is_empty());

        assert_eq!(installed(&root).len(), 1);
        uninstall(&root, "svelte").unwrap();
        assert!(installed(&root).is_empty());
        assert!(install(&root, "../evil").is_err());
        assert!(readme("https://github.com/zed-extensions/vue").unwrap().is_some());
        std::fs::remove_dir_all(root).unwrap();
    }
}

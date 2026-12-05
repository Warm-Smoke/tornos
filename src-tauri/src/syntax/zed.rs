//! Languages from an unpacked Zed extension: grammars/<grammar>.wasm + languages/<lang>/*.scm.
//! Install and registry live in crate::extensions.

use super::language::LanguageDef;
use serde::Deserialize;
use std::fs;
use std::path::{Path, PathBuf};
use tree_sitter::WasmStore;

#[derive(Deserialize)]
struct ExtensionToml {
    id: String,
    #[serde(default)]
    languages: Vec<PathBuf>,
}

#[derive(Deserialize)]
struct LanguageToml {
    name: String,
    grammar: Option<String>,
    #[serde(default)]
    path_suffixes: Vec<String>,
    code_fence_block_name: Option<String>,
}

/// All languages from one unpacked extension folder.
pub fn load_extension(store: &mut WasmStore, dir: &Path) -> Result<Vec<LanguageDef>, String> {
    let manifest = fs::read_to_string(dir.join("extension.toml")).map_err(|e| format!("extension.toml: {e}"))?;
    let manifest: ExtensionToml = toml::from_str(&manifest).map_err(|e| format!("extension.toml: {e}"))?;

    // old extensions (schema 0) don't list their languages: look for them ourselves
    let mut lang_dirs = manifest.languages.clone();
    if lang_dirs.is_empty()
        && let Ok(read) = fs::read_dir(dir.join("languages")) {
            lang_dirs = read.flatten().map(|e| Path::new("languages").join(e.file_name())).collect();
        }

    let mut out = Vec::new();
    for rel in lang_dirs {
        let lang_dir = dir.join(&rel);
        let Ok(config) = fs::read_to_string(lang_dir.join("config.toml")) else { continue };
        let config: LanguageToml =
            toml::from_str(&config).map_err(|e| format!("{}: {e}", rel.display()))?;
        let Some(grammar) = config.grammar.clone() else { continue };

        let wasm = fs::read(dir.join("grammars").join(format!("{grammar}.wasm")))
            .map_err(|e| format!("{}: grammar {grammar}.wasm: {e}", manifest.id))?;
        let language = store
            .load_language(&grammar, &wasm)
            .map_err(|e| format!("{}: grammar {grammar}: {}", manifest.id, e.message))?;

        let read = |f: &str| fs::read_to_string(lang_dir.join(f)).unwrap_or_default();
        let mut aliases = vec![grammar.as_str()];
        if let Some(fence) = &config.code_fence_block_name {
            aliases.push(fence);
        }
        let suffixes: Vec<&str> = config.path_suffixes.iter().map(String::as_str).collect();

        out.push(LanguageDef::new(
            &config.name,
            &aliases,
            &suffixes,
            language,
            &read("highlights.scm"),
            &read("injections.scm"),
            true,
            &manifest.id,
        )?);
    }
    Ok(out)
}

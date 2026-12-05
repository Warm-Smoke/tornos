//! Syntax highlighting on tree-sitter: bundled languages + languages from Zed extensions.

mod builtin;
mod highlight;
mod language;
pub(crate) mod tokens;
pub mod zed;

use language::LanguageDef;
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, RwLock};
use tauri::ipc::Response;
use tauri::State;
use tree_sitter::{wasmtime::Engine, Parser, WasmStore};

/// Files larger than this aren't highlighted: Monaco keeps its simple highlighting.
const MAX_FILE: usize = 4 * 1024 * 1024;

#[derive(Default)]
pub struct Registry {
    languages: RwLock<Vec<Arc<LanguageDef>>>,
}

impl Registry {
    pub fn by_name(&self, name: &str) -> Option<Arc<LanguageDef>> {
        let langs = self.languages.read().unwrap();
        // extensions may override a bundled language, so search from the end
        langs.iter().rev().find(|l| l.answers_to(name)).cloned()
    }

    pub fn for_path(&self, path: &str) -> Option<Arc<LanguageDef>> {
        let file = Path::new(path).file_name()?.to_str()?;
        let langs = self.languages.read().unwrap();
        langs
            .iter()
            .rev()
            .map(|l| (l.match_file(file), l))
            .filter(|(score, _)| *score > 0)
            .max_by_key(|(score, _)| *score)
            .map(|(_, l)| l.clone())
    }
}

pub struct Syntax {
    registry: Registry,
    /// wasm stores refer to the engine: keep it alive together with them
    _engine: Engine,
    /// a parser with its own wasm store, to parse both bundled and wasm grammars
    parser: Mutex<Parser>,
    /// the store used to load extension grammars
    loader: Mutex<WasmStore>,
    extensions_dir: PathBuf,
    errors: Mutex<Vec<String>>,
}

impl Syntax {
    pub fn new(extensions_dir: PathBuf) -> Result<Self, String> {
        let engine = Engine::default();
        let store = |e: &Engine| WasmStore::new(e).map_err(|e| e.message);
        let mut parser = Parser::new();
        parser.set_wasm_store(store(&engine)?).map_err(|e| e.to_string())?;
        let syntax = Self {
            registry: Registry::default(),
            loader: Mutex::new(store(&engine)?),
            _engine: engine,
            parser: Mutex::new(parser),
            extensions_dir,
            errors: Mutex::new(Vec::new()),
        };
        syntax.reload();
        Ok(syntax)
    }

    /// Rereads the bundled languages and all extensions from disk.
    pub fn reload(&self) {
        let mut langs = Vec::new();
        let mut errors = Vec::new();

        for l in builtin::languages() {
            match l {
                Ok(l) => langs.push(Arc::new(l)),
                Err(e) => errors.push(e),
            }
        }

        if let Ok(read) = fs::read_dir(&self.extensions_dir) {
            let mut dirs: Vec<_> = read
                .flatten()
                .filter(|e| e.path().is_dir() && !e.file_name().to_string_lossy().starts_with('.'))
                .map(|e| e.path())
                .collect();
            dirs.sort();
            let mut store = self.loader.lock().unwrap();
            for dir in dirs {
                match zed::load_extension(&mut store, &dir) {
                    Ok(ls) => langs.extend(ls.into_iter().map(Arc::new)),
                    Err(e) => errors.push(e),
                }
            }
        }

        for e in &errors {
            eprintln!("[syntax] {e}");
        }
        *self.registry.languages.write().unwrap() = langs;
        *self.errors.lock().unwrap() = errors;
    }

    /// Monaco semantic tokens for a file, or None if the language is unknown.
    pub fn highlight(&self, path: &str, text: &str) -> Option<Vec<u32>> {
        if text.len() > MAX_FILE {
            return None;
        }
        let lang = self.registry.for_path(path)?;
        let mut parser = self.parser.lock().unwrap();
        let paint = highlight::paint(&self.registry, &mut parser, &lang, text);
        Some(tokens::encode(text, &paint))
    }

    pub fn extensions_dir(&self) -> &Path {
        &self.extensions_dir
    }

    pub fn info(&self) -> SyntaxInfo {
        let languages = self
            .registry
            .languages
            .read()
            .unwrap()
            .iter()
            .filter(|l| !l.suffixes.is_empty())
            .map(|l| LanguageInfo { name: l.name.clone(), source: l.source.clone(), suffixes: l.suffixes.clone() })
            .collect();
        SyntaxInfo { legend: tokens::LEGEND, languages, errors: self.errors.lock().unwrap().clone() }
    }
}

// ───── commands for the frontend ─────

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LanguageInfo {
    name: String,
    source: String,
    suffixes: Vec<String>,
}

#[derive(Serialize)]
pub struct SyntaxInfo {
    legend: &'static [&'static str],
    languages: Vec<LanguageInfo>,
    errors: Vec<String>,
}

#[tauri::command]
pub fn syntax_info(syntax: State<'_, Arc<Syntax>>) -> SyntaxInfo {
    syntax.info()
}

/// The response is raw bytes (u32 little-endian), to avoid pushing big arrays through JSON.
/// An empty response = unknown language.
#[tauri::command]
pub async fn highlight(syntax: State<'_, Arc<Syntax>>, path: String, text: String) -> Result<Response, String> {
    let syntax = syntax.inner().clone();
    let data = tauri::async_runtime::spawn_blocking(move || syntax.highlight(&path, &text))
        .await
        .map_err(|e| e.to_string())?;
    let bytes = data.unwrap_or_default().iter().flat_map(|n| n.to_le_bytes()).collect::<Vec<u8>>();
    Ok(Response::new(bytes))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn syntax() -> Syntax {
        // extensions folder for tests: TORNOS_TEST_EXT or an empty one
        let dir = std::env::var("TORNOS_TEST_EXT").map(PathBuf::from).unwrap_or_default();
        Syntax::new(dir).unwrap()
    }

    #[test]
    fn builtin_queries_compile() {
        let s = syntax();
        let errors = s.errors.lock().unwrap();
        assert!(errors.is_empty(), "{errors:#?}");
    }

    #[test]
    fn highlights_rust() {
        let s = syntax();
        let t = s.highlight("main.rs", "fn main() { let x = 1; }").unwrap();
        assert!(t.len() >= 5 * 3, "{t:?}");
        assert_eq!(t[3], tokens::LEGEND.iter().position(|l| *l == "keyword").unwrap() as u32);
    }

    #[test]
    fn markdown_injects_code() {
        let s = syntax();
        let t = s.highlight("a.md", "# Hi\n\n```rust\nfn x() {}\n```\n").unwrap();
        let kw = tokens::LEGEND.iter().position(|l| *l == "keyword").unwrap() as u32;
        assert!(t.chunks(5).any(|c| c[3] == kw), "{t:?}");
    }

    #[test]
    fn unknown_file_is_none() {
        assert!(syntax().highlight("a.unknownext", "x").is_none());
    }

    /// cargo test -- --ignored with TORNOS_TEST_EXT=<folder with unpacked vue>
    #[test]
    #[ignore]
    fn vue_from_zed_extension() {
        let s = syntax();
        assert!(s.errors.lock().unwrap().is_empty(), "{:#?}", s.errors.lock().unwrap());
        let src = "<template><div :a=\"b\">{{ msg }}</div></template>\n<script setup lang=\"ts\">\nconst msg: string = 'hi'\n</script>\n";
        let t = s.highlight("App.vue", src).unwrap();
        let ty = |n: &str| tokens::LEGEND.iter().position(|l| *l == n).unwrap() as u32;
        let types: Vec<u32> = t.chunks(5).map(|c| c[3]).collect();
        assert!(types.contains(&ty("tag")), "{types:?}");
        assert!(types.contains(&ty("keyword")), "no keywords from the TS injection: {types:?}");
        assert!(types.contains(&ty("builtin")) || types.contains(&ty("type")), "{types:?}");
    }
}

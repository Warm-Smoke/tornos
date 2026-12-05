//! Running `extension.wasm` from Zed extensions: a WebAssembly component + WASI on wasmtime.
//!
//! For now only what language servers need: the extension says how to install and start the
//! server (`language-server-command`) and provides its initialization options and settings.
//! Supports the zed:extension API 0.6–0.7 (the WIT is in `wit/zed-0.6.0`).
//!
//! Each extension works in its own folder `<data>/extension-work/<id>`: that is its "current
//! directory" in WASI, where it downloads files and installs npm packages. Nothing else on disk is visible to it.

mod api;

use crate::node::Node;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use wasmtime::component::{Component, Linker, Resource};
use wasmtime::{Engine, Store};

pub use api::Command;

/// Server installation updates: (server, state) → frontend
pub type StatusFn = Arc<dyn Fn(&str, &str) + Send + Sync>;

// ───── extension.toml ─────

#[derive(Deserialize, Default, Clone)]
pub struct Manifest {
    #[serde(default)]
    pub lib: Option<Lib>,
    #[serde(default)]
    pub language_servers: BTreeMap<String, ServerEntry>,
    /// extension permissions, e.g. `{ kind = "process:exec", command = "cargo", args = ["*"] }`
    #[serde(default)]
    pub capabilities: Vec<toml::Value>,
}

#[derive(Deserialize, Default, Clone)]
pub struct Lib {
    #[serde(default)]
    pub version: Option<String>,
}

#[derive(Deserialize, Default, Clone)]
pub struct ServerEntry {
    #[serde(default)]
    pub name: Option<String>,
    /// the old form: a single language
    #[serde(default)]
    pub language: Option<String>,
    #[serde(default)]
    pub languages: Vec<String>,
    /// Zed language name → LSP languageId ("Vue.js" → "vue")
    #[serde(default)]
    pub language_ids: HashMap<String, String>,
}

pub fn read_manifest(dir: &Path) -> Result<Manifest, String> {
    let text = fs::read_to_string(dir.join("extension.toml")).map_err(|e| format!("{}: {e}", dir.display()))?;
    toml::from_str(&text).map_err(|e| format!("{}: {e}", dir.display()))
}

/// Whether we can run an extension.wasm built for this API version
fn supported(version: &str) -> bool {
    let mut it = version.split('.').map(|x| x.parse::<u32>().unwrap_or(0));
    matches!((it.next(), it.next()), (Some(0), Some(6..=7)))
}

/// A language server from an extension, as the rest of the app sees it
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionServer {
    pub extension: String,
    /// server id within the extension, e.g. `vue-language-server`
    pub server: String,
    pub name: String,
    /// Zed language names ("Vue.js")
    pub languages: Vec<String>,
    pub language_ids: HashMap<String, String>,
    /// None — can be started; otherwise — why not
    pub unsupported: Option<String>,
}

// ───── host ─────

pub struct ExtensionHost {
    engine: Engine,
    linker: Linker<api::State>,
    extensions_dir: PathBuf,
    work_dir: PathBuf,
    node: Arc<Node>,
    status: StatusFn,
    loaded: Mutex<HashMap<String, Arc<Mutex<Loaded>>>>,
}

struct Loaded {
    store: Store<api::State>,
    bindings: api::Extension,
}

impl ExtensionHost {
    pub fn new(extensions_dir: PathBuf, data_dir: &Path, node: Arc<Node>, status: StatusFn) -> Result<Self, String> {
        let engine = Engine::default();
        let mut linker = Linker::new(&engine);
        api::add_to_linker(&mut linker).map_err(|e| format!("{e:#}"))?;
        Ok(Self {
            engine,
            linker,
            extensions_dir,
            work_dir: data_dir.join("extension-work"),
            node,
            status,
            loaded: Mutex::new(HashMap::new()),
        })
    }

    /// All language servers from installed extensions
    pub fn servers(&self) -> Vec<ExtensionServer> {
        let mut out = Vec::new();
        let Ok(read) = fs::read_dir(&self.extensions_dir) else { return out };
        let mut dirs: Vec<_> = read.flatten().map(|e| e.path()).filter(|p| p.join("extension.toml").is_file()).collect();
        dirs.sort();
        for dir in dirs {
            let Some(id) = dir.file_name().map(|n| n.to_string_lossy().into_owned()) else { continue };
            let Ok(m) = read_manifest(&dir) else { continue };
            let version = m.lib.as_ref().and_then(|l| l.version.clone());
            let unsupported = if !dir.join("extension.wasm").is_file() {
                Some("extension has no extension.wasm".to_string())
            } else {
                match &version {
                    Some(v) if supported(v) => None,
                    Some(v) => Some(format!("extension API {v} is not supported yet (0.6–0.7 only)")),
                    None => Some("extension API version is unknown".to_string()),
                }
            };
            for (server, entry) in &m.language_servers {
                let mut languages = entry.languages.clone();
                if let Some(l) = &entry.language
                    && !languages.contains(l)
                {
                    languages.push(l.clone());
                }
                out.push(ExtensionServer {
                    extension: id.clone(),
                    server: server.clone(),
                    name: entry.name.clone().unwrap_or_else(|| server.clone()),
                    languages,
                    language_ids: entry.language_ids.clone(),
                    unsupported: unsupported.clone(),
                });
            }
        }
        out
    }

    /// The extension was reinstalled or removed — load it again when needed
    pub fn forget(&self, extension: &str) {
        self.loaded.lock().unwrap().remove(extension);
    }

    fn load(&self, extension: &str) -> Result<Arc<Mutex<Loaded>>, String> {
        if let Some(l) = self.loaded.lock().unwrap().get(extension) {
            return Ok(l.clone());
        }
        let dir = self.extensions_dir.join(extension);
        let manifest = read_manifest(&dir)?;
        let version = manifest.lib.as_ref().and_then(|l| l.version.clone()).unwrap_or_default();
        if !supported(&version) {
            return Err(format!("{extension}: extension API {version} is not supported yet"));
        }
        let work = self.work_dir.join(extension);
        fs::create_dir_all(&work).map_err(|e| e.to_string())?;

        let component = Component::from_file(&self.engine, dir.join("extension.wasm"))
            .map_err(|e| format!("{extension}: {e:#}"))?;
        let state = api::State::new(extension, work, manifest, self.node.clone(), self.status.clone())?;
        let mut store = Store::new(&self.engine, state);
        let bindings = api::Extension::instantiate(&mut store, &component, &self.linker)
            .map_err(|e| format!("{extension}: {e:#}"))?;
        bindings.call_init_extension(&mut store).map_err(|e| format!("{extension}: {e:#}"))?;

        let loaded = Arc::new(Mutex::new(Loaded { store, bindings }));
        self.loaded.lock().unwrap().insert(extension.to_string(), loaded.clone());
        Ok(loaded)
    }

    /// Call an extension function with the project's worktree
    fn with_worktree<T>(
        &self,
        extension: &str,
        root: &str,
        f: impl FnOnce(&api::Extension, &mut Store<api::State>, Resource<api::Worktree>) -> wasmtime::Result<Result<T, String>>,
    ) -> Result<T, String> {
        let loaded = self.load(extension)?;
        let mut l = loaded.lock().unwrap();
        let Loaded { store, bindings } = &mut *l;
        let wt = store.data_mut().push_worktree(root);
        let result = f(bindings, store, wt);
        store.data_mut().pop_worktree();
        match result {
            Ok(r) => r.map_err(|e| format!("{extension}: {e}")),
            Err(trap) => {
                // after a panic inside wasm the instance is unusable — create a new one next time
                drop(l);
                self.forget(extension);
                Err(format!("{extension}: {trap:#}"))
            }
        }
    }

    pub fn language_server_command(&self, extension: &str, server: &str, root: &str) -> Result<Command, String> {
        self.with_worktree(extension, root, |b, s, wt| b.call_language_server_command(s, server, wt))
    }

    pub fn initialization_options(&self, extension: &str, server: &str, root: &str) -> Result<Option<String>, String> {
        self.with_worktree(extension, root, |b, s, wt| b.call_language_server_initialization_options(s, server, wt))
    }

    pub fn workspace_configuration(&self, extension: &str, server: &str, root: &str) -> Result<Option<String>, String> {
        self.with_worktree(extension, root, |b, s, wt| b.call_language_server_workspace_configuration(s, server, wt))
    }

    /// Settings an extension adds to ANOTHER server (Vue → TypeScript: the @vue/typescript-plugin plugin).
    /// Returns (initialization options, settings) from all extensions that have servers.
    pub fn additional_for(&self, target: &str, root: &str) -> (Vec<serde_json::Value>, Vec<serde_json::Value>) {
        let mut init = Vec::new();
        let mut config = Vec::new();
        let mut seen = std::collections::HashSet::new();
        for s in self.servers() {
            if s.unsupported.is_some() || !seen.insert((s.extension.clone(), s.server.clone())) {
                continue;
            }
            let parse = |r: Result<Option<String>, String>| match r {
                Ok(Some(json)) => serde_json::from_str::<serde_json::Value>(&json).ok(),
                Ok(None) => None,
                Err(e) => {
                    eprintln!("[ext] {e}");
                    None
                }
            };
            let (ext, server) = (s.extension.as_str(), s.server.as_str());
            init.extend(parse(self.with_worktree(ext, root, |b, st, wt| {
                b.call_language_server_additional_initialization_options(st, server, target, wt)
            })));
            config.extend(parse(self.with_worktree(ext, root, |b, st, wt| {
                b.call_language_server_additional_workspace_configuration(st, server, target, wt)
            })));
        }
        (init, config)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn api_versions() {
        assert!(supported("0.7.0"));
        assert!(supported("0.6.0"));
        assert!(!supported("0.1.0"));
        assert!(!supported("1.0.0"));
    }

    /// The real Vue extension: TORNOS_TEST_EXT=<extensions folder> cargo test --lib -- --ignored vue_command
    #[test]
    #[ignore]
    fn vue_command() {
        let ext = PathBuf::from(std::env::var("TORNOS_TEST_EXT").expect("TORNOS_TEST_EXT"));
        let data = std::env::temp_dir().join("tornos-ext-host-test");
        let node = Arc::new(Node::new(data.join("node")));
        let host = ExtensionHost::new(ext, &data, node, Arc::new(|s, st| eprintln!("status {s}: {st}"))).unwrap();
        let servers = host.servers();
        assert!(servers.iter().any(|s| s.server == "vue-language-server" && s.unsupported.is_none()));
        let root = std::env::temp_dir().to_string_lossy().into_owned();
        let cmd = host.language_server_command("vue", "vue-language-server", &root).unwrap();
        eprintln!("{} {:?}", cmd.command, cmd.args);
        assert!(cmd.args.iter().any(|a| a.ends_with("vue-language-server.js")));
        assert!(Path::new(&cmd.args[0]).is_file());
        let (init, config) = host.additional_for("vtsls", &root);
        eprintln!("init {init:?}\nconfig {config:?}");
        assert!(config.iter().any(|c| c.to_string().contains("@vue/typescript-plugin")));
    }
}

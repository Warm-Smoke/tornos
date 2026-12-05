//! Language servers (LSP): starting them and the stdio ↔ frontend bridge.
//! The LSP features themselves (completion, navigation, diagnostics) come from the client in Monaco.
//!
//! Where servers come from:
//!   • the `SERVERS` table — known servers from PATH; the ones available on npm are installed
//!     on demand into `<data>/servers/<id>` (like Zed does);
//!   • Zed extensions — `extension.wasm` says how to install and start the server (see ext_host).
//!
//! The frontend can't ask to run an arbitrary program — only a server by id from these two sources.

use crate::ext_host::ExtensionHost;
use crate::node::{self, Node};
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use tauri::ipc::Channel;
use tauri::State;

pub struct ServerDef {
    pub id: &'static str,
    pub name: &'static str,
    pub command: &'static str,
    pub args: &'static [&'static str],
    /// Monaco language ids whose files the server receives
    pub languages: &'static [&'static str],
    /// how to install it if it's not in PATH
    pub install: &'static str,
    /// (package, bin) — if not in PATH, we install it from npm ourselves
    pub npm: Option<(&'static str, &'static str)>,
}

pub const SERVERS: &[ServerDef] = &[
    ServerDef {
        id: "rust-analyzer",
        name: "rust-analyzer",
        command: "rust-analyzer",
        args: &[],
        languages: &["rust"],
        install: "rustup component add rust-analyzer",
        npm: None,
    },
    // id "vtsls" — as in Zed: extensions (Vue…) add settings for exactly this id
    ServerDef {
        id: "vtsls",
        name: "TypeScript (vtsls)",
        command: "vtsls",
        args: &["--stdio"],
        languages: &["typescript", "javascript"],
        install: "npm i -g @vtsls/language-server",
        npm: Some(("@vtsls/language-server", "vtsls")),
    },
    ServerDef {
        id: "pyright",
        name: "Pyright",
        command: "pyright-langserver",
        args: &["--stdio"],
        languages: &["python"],
        install: "npm i -g pyright",
        npm: Some(("pyright", "pyright-langserver")),
    },
    ServerDef {
        id: "bash",
        name: "Bash",
        command: "bash-language-server",
        args: &["start"],
        languages: &["shell"],
        install: "npm i -g bash-language-server",
        npm: Some(("bash-language-server", "bash-language-server")),
    },
    ServerDef {
        id: "taplo",
        name: "Taplo (TOML)",
        command: "taplo",
        args: &["lsp", "stdio"],
        languages: &["toml"],
        install: "cargo install taplo-cli --features lsp",
        npm: None,
    },
    ServerDef {
        id: "gopls",
        name: "gopls",
        command: "gopls",
        args: &[],
        languages: &["go"],
        install: "go install golang.org/x/tools/gopls@latest",
        npm: None,
    },
    ServerDef {
        id: "clangd",
        name: "clangd",
        command: "clangd",
        args: &[],
        languages: &["c", "cpp"],
        install: "install clangd (usually part of the clang package)",
        npm: None,
    },
];

/// Looks a program up in PATH ourselves: no extra dependencies and no shell.
pub(crate) fn which(cmd: &str) -> Option<String> {
    let path = std::env::var_os("PATH")?;
    // cargo and rustup put binaries into ~/.cargo/bin, and an app started from the menu may not have it in PATH
    let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" });
    let extra = home.map(|h| std::path::Path::new(&h).join(".cargo").join("bin"));
    // on Windows programs have extensions: rust-analyzer.exe, npm.cmd
    let exts: &[&str] = if cfg!(windows) { &[".exe", ".cmd", ".bat", ""] } else { &[""] };
    std::env::split_paths(&path)
        .chain(extra)
        .flat_map(|dir| exts.iter().map(move |e| dir.join(format!("{cmd}{e}"))))
        .find(|p| p.is_file())
        .map(|p| p.to_string_lossy().into_owned())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerInfo {
    id: String,
    name: String,
    /// for the table — Monaco language ids; for extensions — Zed language names ("Vue.js"), mapped by the frontend
    languages: Vec<String>,
    /// language name → LSP languageId (from extensions)
    language_ids: HashMap<String, String>,
    install: String,
    /// where it comes from: full path, "npm" (we install it) or "extension"; None — unavailable
    path: Option<String>,
    /// extension id, if the server comes from one
    extension: Option<String>,
    /// languages extensions added to this server (vtsls + the Vue plugin → "vue.js"); both the name and the languageId
    extra_languages: Vec<String>,
}

/// Folders servers work with
pub struct ServerDirs {
    /// `<data>/servers` — servers from npm
    pub servers: PathBuf,
}

#[tauri::command]
pub async fn lsp_servers(host: State<'_, Arc<ExtensionHost>>, dirs: State<'_, ServerDirs>) -> Result<Vec<ServerInfo>, String> {
    let (host, dirs) = (host.inner().clone(), dirs.servers.clone());
    tauri::async_runtime::spawn_blocking(move || list_servers(&host, &dirs)).await.map_err(|e| e.to_string())
}

fn list_servers(host: &ExtensionHost, servers_dir: &Path) -> Vec<ServerInfo> {
    let mut out: Vec<ServerInfo> = SERVERS
        .iter()
        .map(|s| ServerInfo {
            id: s.id.into(),
            name: s.name.into(),
            languages: s.languages.iter().map(|l| l.to_string()).collect(),
            language_ids: HashMap::new(),
            install: s.install.into(),
            path: which(s.command)
                .or_else(|| {
                    s.npm
                        .and_then(|(package, bin)| node::bin_script(&servers_dir.join(s.id), package, bin))
                        .map(|p| p.to_string_lossy().into_owned())
                })
                .or_else(|| s.npm.map(|_| "npm".into())),
            extension: None,
            extra_languages: if s.id == "vtsls" { ts_plugin_languages(&host.additional_for("vtsls", "").1) } else { vec![] },
        })
        .collect();
    for e in host.servers() {
        out.push(ServerInfo {
            id: format!("ext:{}:{}", e.extension, e.server),
            name: e.name,
            languages: e.languages,
            language_ids: e.language_ids,
            install: e.unsupported.clone().unwrap_or_default(),
            path: e.unsupported.is_none().then(|| "extension".into()),
            extension: Some(e.extension),
            extra_languages: vec![],
        });
    }
    out
}

/// Languages from tsserver plugins that extensions add to vtsls (`vtsls.tsserver.globalPlugins[].languages`).
/// Files in these languages must be opened in vtsls too: it is vtsls that computes types in .vue, through the plugin.
fn ts_plugin_languages(configs: &[Value]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for c in configs {
        let plugins = c.pointer("/vtsls/tsserver/globalPlugins").and_then(|p| p.as_array());
        for p in plugins.into_iter().flatten() {
            for l in p["languages"].as_array().into_iter().flatten().filter_map(|l| l.as_str()) {
                if !out.iter().any(|x| x == l) {
                    out.push(l.to_string());
                }
            }
        }
    }
    out
}


/// What to start and with which settings
struct Launch {
    program: PathBuf,
    args: Vec<String>,
    env: Vec<(String, String)>,
    init: Option<Value>,
    config: Option<Value>,
}

/// Find (and install if needed) a server. May take long: downloads, npm.
fn resolve(server: &str, root: &str, host: &ExtensionHost, node: &Node, dirs: &Path, status: &dyn Fn(&str)) -> Result<Launch, String> {
    let parse = |r: Result<Option<String>, String>| -> Result<Option<Value>, String> {
        Ok(match r? {
            Some(json) => Some(serde_json::from_str(&json).map_err(|e| format!("{server}: bad JSON from extension: {e}"))?),
            None => None,
        })
    };

    let (mut launch, target) = if let Some(rest) = server.strip_prefix("ext:") {
        let (ext, id) = rest.split_once(':').ok_or_else(|| format!("unknown language server: {server}"))?;
        if !host.servers().iter().any(|s| s.extension == ext && s.server == id && s.unsupported.is_none()) {
            return Err(format!("unknown language server: {server}"));
        }
        let cmd = host.language_server_command(ext, id, root)?;
        let launch = Launch {
            program: cmd.command.into(),
            args: cmd.args,
            env: cmd.env,
            init: parse(host.initialization_options(ext, id, root))?,
            config: parse(host.workspace_configuration(ext, id, root))?,
        };
        (launch, id.to_string())
    } else {
        let def = SERVERS.iter().find(|s| s.id == server).ok_or(format!("unknown language server: {server}"))?;
        let (program, mut args) = match (which(def.command), def.npm) {
            (Some(path), _) => (PathBuf::from(path), vec![]),
            (None, Some((package, bin))) => {
                let runtime = node.runtime()?;
                let prefix = dirs.join(def.id);
                if runtime.bin_command(&prefix, package, bin).is_none() {
                    status("downloading");
                    let version = node::npm_latest_version(package)?;
                    runtime.npm_install(&prefix, package, &version)?;
                }
                runtime
                    .bin_command(&prefix, package, bin)
                    .ok_or_else(|| format!("{package} has no \"{bin}\" after install"))?
            }
            (None, None) => return Err(format!("{} not found. Install it: {}", def.command, def.install)),
        };
        args.extend(def.args.iter().map(|a| a.to_string()));
        let launch = Launch { program, args, env: vec![], init: None, config: None };
        (launch, def.id.to_string())
    };

    // what other extensions add to this server (Vue → vtsls: the @vue/typescript-plugin plugin)
    let (init, config) = host.additional_for(&target, root);
    for v in init {
        merge(launch.init.get_or_insert_with(|| Value::Object(Default::default())), v);
    }
    for v in config {
        merge(launch.config.get_or_insert_with(|| Value::Object(Default::default())), v);
    }
    Ok(launch)
}

/// Merge JSON: objects recursively, arrays concatenated, everything else overwritten
fn merge(into: &mut Value, from: Value) {
    match (into, from) {
        (Value::Object(a), Value::Object(b)) => {
            for (k, v) in b {
                match a.get_mut(&k) {
                    Some(old) => merge(old, v),
                    None => {
                        a.insert(k, v);
                    }
                }
            }
        }
        (Value::Array(a), Value::Array(b)) => a.extend(b),
        (a, b) => *a = b,
    }
}

// ───── protocol: headers + JSON ─────

/// Reads one LSP message: `Content-Length: N\r\n\r\n<N bytes of JSON>`.
/// None — the stream is closed.
pub fn read_message(reader: &mut impl BufRead) -> std::io::Result<Option<String>> {
    let mut len: Option<usize> = None;
    let mut line = String::new();
    loop {
        line.clear();
        if reader.read_line(&mut line)? == 0 {
            return Ok(None);
        }
        let l = line.trim_end();
        if l.is_empty() {
            if len.is_some() {
                break;
            }
            continue; // stray empty lines between messages
        }
        if let Some((k, v)) = l.split_once(':')
            && k.eq_ignore_ascii_case("content-length") {
                len = v.trim().parse().ok();
            }
    }
    let mut body = vec![0u8; len.unwrap_or(0)];
    reader.read_exact(&mut body)?;
    Ok(Some(String::from_utf8_lossy(&body).into_owned()))
}

pub fn frame(message: &str) -> Vec<u8> {
    let mut out = format!("Content-Length: {}\r\n\r\n", message.len()).into_bytes();
    out.extend_from_slice(message.as_bytes());
    out
}

// ───── processes ─────

struct Running {
    stdin: ChildStdin,
    child: Child,
}

#[derive(Default)]
pub struct LanguageServers {
    next: AtomicU32,
    running: Mutex<HashMap<u32, Running>>,
}

impl Drop for LanguageServers {
    fn drop(&mut self) {
        if let Ok(mut r) = self.running.lock() {
            for (_, mut s) in r.drain() {
                let _ = s.child.kill();
            }
        }
    }
}

#[derive(Serialize, Clone)]
pub struct Exited {
    /// the last stderr lines — to show why the server died
    stderr: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Started {
    id: u32,
    /// initializationOptions and settings (workspace/configuration) from extensions
    initialization_options: Option<Value>,
    workspace_configuration: Option<Value>,
}

/// Server installation state for the status bar: the `lsp-status` event {server, status}
#[derive(Serialize, Clone)]
pub struct InstallStatus {
    pub server: String,
    pub status: String,
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn lsp_start(
    app: tauri::AppHandle,
    servers: State<'_, LanguageServers>,
    host: State<'_, Arc<ExtensionHost>>,
    node: State<'_, Arc<Node>>,
    dirs: State<'_, ServerDirs>,
    server: String,
    root: String,
    on_message: Channel<String>,
    on_exit: Channel<Exited>,
) -> Result<Started, String> {
    use tauri::Emitter;
    let launch = {
        let (host, node, dirs) = (host.inner().clone(), node.inner().clone(), dirs.servers.clone());
        let (server, root) = (server.clone(), root.clone());
        tauri::async_runtime::spawn_blocking(move || {
            let status = |s: &str| {
                let _ = app.emit("lsp-status", InstallStatus { server: server.clone(), status: s.into() });
            };
            resolve(&server, &root, &host, &node, &dirs, &status)
        })
        .await
        .map_err(|e| e.to_string())??
    };

    let mut child = crate::process::command(&launch.program)
        .args(&launch.args)
        .envs(launch.env.iter().map(|(k, v)| (k, v)))
        .current_dir(&root)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("{}: {e}", launch.program.display()))?;

    let stdin = child.stdin.take().ok_or("no stdin")?;
    let stdout = child.stdout.take().ok_or("no stdout")?;
    let stderr = child.stderr.take().ok_or("no stderr")?;

    let tail = Arc::new(Mutex::new(String::new()));
    {
        let tail = tail.clone();
        let name = server.clone();
        std::thread::spawn(move || {
            for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                eprintln!("[lsp {name}] {line}");
                let mut t = tail.lock().unwrap();
                t.push_str(&line);
                t.push('\n');
                if t.len() > 4000 {
                    let cut = t.len() - 4000;
                    let cut = (cut..t.len()).find(|i| t.is_char_boundary(*i)).unwrap_or(t.len());
                    t.drain(..cut);
                }
            }
        });
    }
    std::thread::spawn(move || {
        let mut reader = BufReader::new(stdout);
        while let Ok(Some(msg)) = read_message(&mut reader) {
            if on_message.send(msg).is_err() {
                break;
            }
        }
        let stderr = tail.lock().map(|t| t.clone()).unwrap_or_default();
        let _ = on_exit.send(Exited { stderr });
    });

    let id = servers.next.fetch_add(1, Ordering::Relaxed) + 1;
    servers.running.lock().unwrap().insert(id, Running { stdin, child });
    Ok(Started { id, initialization_options: launch.init, workspace_configuration: launch.config })
}

#[tauri::command]
pub fn lsp_send(servers: State<'_, LanguageServers>, id: u32, message: String) -> Result<(), String> {
    let mut running = servers.running.lock().unwrap();
    let s = running.get_mut(&id).ok_or("language server is stopped")?;
    s.stdin.write_all(&frame(&message)).map_err(|e| e.to_string())?;
    s.stdin.flush().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn lsp_stop(servers: State<'_, LanguageServers>, id: u32) {
    if let Some(mut s) = servers.running.lock().unwrap().remove(&id) {
        let _ = s.child.kill();
        let _ = s.child.wait();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frames_roundtrip() {
        let a = r#"{"jsonrpc":"2.0","id":1,"result":"привіт"}"#;
        let b = r#"{"jsonrpc":"2.0","method":"x"}"#;
        let mut wire = frame(a);
        wire.extend(b"Content-Type: application/vscode-jsonrpc; charset=utf-8\r\n");
        wire.extend(frame(b));
        let mut r = BufReader::new(wire.as_slice());
        assert_eq!(read_message(&mut r).unwrap().as_deref(), Some(a));
        assert_eq!(read_message(&mut r).unwrap().as_deref(), Some(b));
        assert_eq!(read_message(&mut r).unwrap(), None);
    }

    #[test]
    fn content_length_is_bytes_not_chars() {
        assert!(String::from_utf8(frame("ї")).unwrap().starts_with("Content-Length: 2\r\n"));
    }

    #[test]
    fn only_known_servers() {
        assert!(SERVERS.iter().all(|s| !s.command.contains('/')));
    }

    #[test]
    fn plugin_languages() {
        let c = serde_json::json!({"vtsls": {"tsserver": {"globalPlugins": [{"languages": ["vue.js"]}, {"languages": ["vue.js", "svelte"]}]}}});
        assert_eq!(ts_plugin_languages(&[c]), vec!["vue.js", "svelte"]);
    }

    #[test]
    fn merges_json() {
        let mut a = serde_json::json!({"x": {"y": 1, "l": [1]}, "k": 1});
        merge(&mut a, serde_json::json!({"x": {"z": 2, "l": [2]}, "k": 3}));
        assert_eq!(a, serde_json::json!({"x": {"y": 1, "z": 2, "l": [1, 2]}, "k": 3}));
    }
}

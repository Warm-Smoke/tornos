//! Мовні сервери (LSP): запуск відомих серверів з PATH і міст stdio ↔ фронтенд.
//! Самі LSP-фічі (підказки, переходи, діагностика) робить клієнт у Monaco.
//!
//! Які сервери можна запускати — вирішує лише ця таблиця, а не фронтенд:
//! з вебв'ю не можна попросити запустити довільну програму.

use serde::Serialize;
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use tauri::ipc::Channel;
use tauri::State;

pub struct ServerDef {
    pub id: &'static str,
    pub name: &'static str,
    pub command: &'static str,
    pub args: &'static [&'static str],
    /// id мов Monaco, файли яких отримує сервер
    pub languages: &'static [&'static str],
    /// як поставити, якщо нема в PATH
    pub install: &'static str,
}

pub const SERVERS: &[ServerDef] = &[
    ServerDef {
        id: "rust-analyzer",
        name: "rust-analyzer",
        command: "rust-analyzer",
        args: &[],
        languages: &["rust"],
        install: "rustup component add rust-analyzer",
    },
    ServerDef {
        id: "typescript",
        name: "TypeScript",
        command: "typescript-language-server",
        args: &["--stdio"],
        languages: &["typescript", "javascript"],
        install: "pnpm add -g typescript typescript-language-server",
    },
    ServerDef {
        id: "pyright",
        name: "Pyright",
        command: "pyright-langserver",
        args: &["--stdio"],
        languages: &["python"],
        install: "pnpm add -g pyright",
    },
    ServerDef {
        id: "bash",
        name: "Bash",
        command: "bash-language-server",
        args: &["start"],
        languages: &["shell"],
        install: "pnpm add -g bash-language-server",
    },
    ServerDef {
        id: "taplo",
        name: "Taplo (TOML)",
        command: "taplo",
        args: &["lsp", "stdio"],
        languages: &["toml"],
        install: "cargo install taplo-cli --features lsp",
    },
    ServerDef {
        id: "gopls",
        name: "gopls",
        command: "gopls",
        args: &[],
        languages: &["go"],
        install: "go install golang.org/x/tools/gopls@latest",
    },
    ServerDef {
        id: "clangd",
        name: "clangd",
        command: "clangd",
        args: &[],
        languages: &["c", "cpp"],
        install: "pacman -S clang",
    },
];

/// Шукаємо програму в PATH самі: без зовнішніх залежностей і без запуску шелу.
fn which(cmd: &str) -> Option<String> {
    let path = std::env::var_os("PATH")?;
    // cargo і rustup кладуть бінарники в ~/.cargo/bin, а програма з меню може не мати його в PATH
    let extra = std::env::var_os("HOME").map(|h| std::path::Path::new(&h).join(".cargo/bin"));
    std::env::split_paths(&path)
        .chain(extra)
        .map(|dir| dir.join(cmd))
        .find(|p| p.is_file())
        .map(|p| p.to_string_lossy().into_owned())
}

#[derive(Serialize)]
pub struct ServerInfo {
    id: &'static str,
    name: &'static str,
    languages: &'static [&'static str],
    install: &'static str,
    /// повний шлях, якщо знайдено
    path: Option<String>,
}

#[tauri::command]
pub fn lsp_servers() -> Vec<ServerInfo> {
    SERVERS
        .iter()
        .map(|s| ServerInfo {
            id: s.id,
            name: s.name,
            languages: s.languages,
            install: s.install,
            path: which(s.command),
        })
        .collect()
}

// ───── протокол: заголовки + JSON ─────

/// Читає одне повідомлення LSP: `Content-Length: N\r\n\r\n<N байт JSON>`.
/// None — потік закрився.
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
            continue; // зайві порожні рядки між повідомленнями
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

// ───── процеси ─────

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
    /// останні рядки stderr — щоб було видно, чому сервер впав
    stderr: String,
}

#[tauri::command]
pub fn lsp_start(
    servers: State<'_, LanguageServers>,
    server: String,
    root: String,
    on_message: Channel<String>,
    on_exit: Channel<Exited>,
) -> Result<u32, String> {
    let def = SERVERS.iter().find(|s| s.id == server).ok_or(format!("unknown language server: {server}"))?;
    let path = which(def.command).ok_or(format!("{} not found. Install it: {}", def.command, def.install))?;

    let mut child = Command::new(&path)
        .args(def.args)
        .current_dir(&root)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("{}: {e}", def.command))?;

    let stdin = child.stdin.take().ok_or("no stdin")?;
    let stdout = child.stdout.take().ok_or("no stdout")?;
    let stderr = child.stderr.take().ok_or("no stderr")?;

    let tail = Arc::new(Mutex::new(String::new()));
    {
        let tail = tail.clone();
        let name = def.id;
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
    Ok(id)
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
        assert!(lsp_servers().iter().any(|s| s.id == "rust-analyzer"));
    }
}

//! Вбудований термінал: справжній PTY (portable-pty) + вивід у фронтенд через канал.

use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Mutex;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::State;

struct Session {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn Child + Send + Sync>,
}

#[derive(Default)]
pub struct Terminals {
    next: AtomicU32,
    sessions: Mutex<HashMap<u32, Session>>,
}

impl Drop for Terminals {
    fn drop(&mut self) {
        // закрили програму — не лишаємо шелів-сиріт
        if let Ok(mut s) = self.sessions.lock() {
            for (_, mut session) in s.drain() {
                let _ = session.child.kill();
            }
        }
    }
}

/// Шел завершився (exit, Ctrl+D): фронтенд закриває вкладку.
#[derive(serde::Serialize, Clone)]
pub struct Exit {}

#[tauri::command]
pub fn term_spawn(
    terminals: State<'_, Terminals>,
    cwd: Option<String>,
    cols: u16,
    rows: u16,
    on_data: Channel<InvokeResponseBody>,
    on_exit: Channel<Exit>,
) -> Result<u32, String> {
    let pair = native_pty_system()
        .openpty(PtySize { rows, cols, pixel_width: 0, pixel_height: 0 })
        .map_err(|e| e.to_string())?;

    // шел користувача з $SHELL, як у звичайному терміналі
    let mut cmd = CommandBuilder::new_default_prog();
    if let Some(dir) = cwd.filter(|d| std::path::Path::new(d).is_dir()) {
        cmd.cwd(dir);
    }
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    cmd.env("TERM_PROGRAM", "tornos");

    let child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
    drop(pair.slave);

    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let writer = pair.master.take_writer().map_err(|e| e.to_string())?;
    let id = terminals.next.fetch_add(1, Ordering::Relaxed) + 1;

    // читаємо в окремому потоці; xterm.js сам склеює UTF-8, тож шлемо сирі байти
    std::thread::spawn(move || {
        let mut buf = [0u8; 16 * 1024];
        loop {
            match reader.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    if on_data.send(InvokeResponseBody::Raw(buf[..n].to_vec())).is_err() {
                        break;
                    }
                }
            }
        }
        let _ = on_exit.send(Exit {});
    });

    terminals
        .sessions
        .lock()
        .unwrap()
        .insert(id, Session { master: pair.master, writer, child });
    Ok(id)
}

#[tauri::command]
pub fn term_write(terminals: State<'_, Terminals>, id: u32, data: String) -> Result<(), String> {
    let mut sessions = terminals.sessions.lock().unwrap();
    let s = sessions.get_mut(&id).ok_or("terminal is closed")?;
    s.writer.write_all(data.as_bytes()).map_err(|e| e.to_string())?;
    s.writer.flush().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn term_resize(terminals: State<'_, Terminals>, id: u32, cols: u16, rows: u16) -> Result<(), String> {
    let sessions = terminals.sessions.lock().unwrap();
    let s = sessions.get(&id).ok_or("terminal is closed")?;
    s.master
        .resize(PtySize { rows, cols, pixel_width: 0, pixel_height: 0 })
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn term_kill(terminals: State<'_, Terminals>, id: u32) {
    if let Some(mut s) = terminals.sessions.lock().unwrap().remove(&id) {
        let _ = s.child.kill();
        let _ = s.child.wait();
    }
}

/// Шел вільний, тобто зараз не запущено vim, cargo run тощо: на передньому плані сам шел.
#[cfg(unix)]
fn shell_is_idle(s: &Session) -> bool {
    match (s.master.process_group_leader(), s.child.process_id()) {
        (Some(fg), Some(pid)) => fg as u32 == pid,
        // не вдалося дізнатися — краще нічого не вводити
        _ => false,
    }
}

/// На Windows (ConPTY) групи процесів не дізнатись — нічого не вводимо, термінал і так стартує в теці проєкту
#[cfg(not(unix))]
fn shell_is_idle(_s: &Session) -> bool {
    false
}

/// `cd` для шелу в одинарних лапках: ' усередині → '\''
fn cd_command(dir: &str) -> String {
    format!(" cd -- '{}'\r", dir.replace('\'', r"'\''"))
}

/// Відкрили іншу теку: перевести туди терміналі, де шел нічим не зайнятий.
/// Ctrl+U спершу стирає недонабраний рядок; пробіл на початку — щоб zsh/bash з
/// HIST_IGNORE_SPACE не пхали команду в історію. Повертає, скільки терміналів перейшло.
#[tauri::command]
pub fn term_cd(terminals: State<'_, Terminals>, dir: String) -> Result<u32, String> {
    if !std::path::Path::new(&dir).is_dir() {
        return Err(format!("not a folder: {dir}"));
    }
    let mut moved = 0;
    for s in terminals.sessions.lock().unwrap().values_mut() {
        if !shell_is_idle(s) {
            continue;
        }
        let line = format!("\x15{}", cd_command(&dir));
        if s.writer.write_all(line.as_bytes()).and_then(|_| s.writer.flush()).is_ok() {
            moved += 1;
        }
    }
    Ok(moved)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Справжній PTY з bash: вільний шел — так, під час `sleep` — ні.
    #[test]
    fn detects_busy_shell() {
        let pair = native_pty_system().openpty(PtySize { rows: 24, cols: 80, pixel_width: 0, pixel_height: 0 }).unwrap();
        let mut cmd = CommandBuilder::new("bash");
        cmd.args(["--norc", "--noprofile", "-i"]);
        let child = pair.slave.spawn_command(cmd).unwrap();
        drop(pair.slave);
        let mut reader = pair.master.try_clone_reader().unwrap();
        std::thread::spawn(move || {
            let mut buf = [0u8; 4096];
            while matches!(reader.read(&mut buf), Ok(n) if n > 0) {}
        });
        let writer = pair.master.take_writer().unwrap();
        let mut s = Session { master: pair.master, writer, child };
        let wait = || std::thread::sleep(std::time::Duration::from_millis(400));

        wait();
        assert!(shell_is_idle(&s), "щойно запущений шел має бути вільним");
        s.writer.write_all(b"sleep 3\r").unwrap();
        s.writer.flush().unwrap();
        wait();
        assert!(!shell_is_idle(&s), "під час sleep шел зайнятий");
        let _ = s.child.kill();
    }

    #[test]
    fn cd_quotes_path() {
        assert_eq!(cd_command("/a b/c"), " cd -- '/a b/c'\r");
        assert_eq!(cd_command("/it's"), r" cd -- '/it'\''s'" .to_string() + "\r");
    }
}

//! Built-in terminal: a real PTY (portable-pty) + output to the frontend through a channel.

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
        // the app was closed — don't leave orphan shells
        if let Ok(mut s) = self.sessions.lock() {
            for (_, mut session) in s.drain() {
                let _ = session.child.kill();
            }
        }
    }
}

/// The shell exited (exit, Ctrl+D): the frontend closes the tab.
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

    // the user's shell from $SHELL, as in a regular terminal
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

    // read in a separate thread; xterm.js reassembles UTF-8 itself, so send raw bytes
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

/// The shell is idle, i.e. no vim, cargo run etc. is running: the shell itself is in the foreground.
#[cfg(unix)]
fn shell_is_idle(s: &Session) -> bool {
    match (s.master.process_group_leader(), s.child.process_id()) {
        (Some(fg), Some(pid)) => fg as u32 == pid,
        // couldn't tell — better not to type anything
        _ => false,
    }
}

/// On Windows (ConPTY) the process group can't be queried — type nothing; the terminal starts in the project folder anyway
#[cfg(not(unix))]
fn shell_is_idle(_s: &Session) -> bool {
    false
}

/// `cd` for the shell in single quotes: ' inside → '\''
fn cd_command(dir: &str) -> String {
    format!(" cd -- '{}'\r", dir.replace('\'', r"'\''"))
}

/// Another folder was opened: move idle terminals there.
/// Ctrl+U first clears a half-typed line; the leading space keeps zsh/bash with
/// HIST_IGNORE_SPACE from putting the command into history. Returns how many terminals moved.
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

    /// A real PTY with bash: an idle shell — yes, during `sleep` — no.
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
        assert!(shell_is_idle(&s), "a freshly started shell must be idle");
        s.writer.write_all(b"sleep 3\r").unwrap();
        s.writer.flush().unwrap();
        wait();
        assert!(!shell_is_idle(&s), "the shell is busy during sleep");
        let _ = s.child.kill();
    }

    #[test]
    fn cd_quotes_path() {
        assert_eq!(cd_command("/a b/c"), " cd -- '/a b/c'\r");
        assert_eq!(cd_command("/it's"), r" cd -- '/it'\''s'" .to_string() + "\r");
    }
}

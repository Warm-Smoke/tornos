//! Git through the regular `git` from PATH: status, staging, commit, pull/push, file contents from HEAD.
//! It behaves exactly like git in the terminal: hooks, config, ssh keys — all its own.

use serde::Serialize;
use std::path::Path;
use std::process::Output;

fn git(root: &str, args: &[&str]) -> Result<Output, String> {
    crate::process::command("git")
        .arg("-C")
        .arg(root)
        .args(args)
        // no interactive password prompts: otherwise the command would hang
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("LC_ALL", "C")
        .output()
        .map_err(|e| format!("git: {e}"))
}

fn git_ok(root: &str, args: &[&str]) -> Result<String, String> {
    let out = git(root, args)?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    } else {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        Err(if err.is_empty() { format!("git {} failed", args.join(" ")) } else { err })
    }
}

#[derive(Serialize, Debug, PartialEq)]
pub struct FileStatus {
    /// relative to the repository root
    path: String,
    /// state in the index (staged): ' ', M, A, D, R, C, U, ?
    index: char,
    /// state in the working tree: ' ', M, D, ?, U
    worktree: char,
    /// for renames — where from
    #[serde(skip_serializing_if = "Option::is_none")]
    from: Option<String>,
}

#[derive(Serialize, Debug)]
pub struct GitStatus {
    /// false — the folder is not in git
    repo: bool,
    /// repository root (may be above the opened folder)
    root: Option<String>,
    branch: Option<String>,
    upstream: Option<String>,
    ahead: u32,
    behind: u32,
    files: Vec<FileStatus>,
}

/// Parses `git status --porcelain=v1 -z -b`.
fn parse_status(raw: &str) -> (Option<String>, Option<String>, u32, u32, Vec<FileStatus>) {
    let mut parts = raw.split('\0').filter(|s| !s.is_empty());
    let (mut branch, mut upstream, mut ahead, mut behind) = (None, None, 0, 0);
    let mut files = Vec::new();

    while let Some(entry) = parts.next() {
        if let Some(head) = entry.strip_prefix("## ") {
            // "main...origin/main [ahead 1, behind 2]" or "No commits yet on main"
            let (names, counts) = head.split_once(" [").unwrap_or((head, ""));
            let names = names.strip_prefix("No commits yet on ").unwrap_or(names);
            let (b, u) = names.split_once("...").map_or((names, None), |(b, u)| (b, Some(u)));
            branch = Some(b.to_string());
            upstream = u.map(str::to_string);
            for c in counts.trim_end_matches(']').split(", ") {
                if let Some(n) = c.strip_prefix("ahead ") {
                    ahead = n.parse().unwrap_or(0);
                } else if let Some(n) = c.strip_prefix("behind ") {
                    behind = n.parse().unwrap_or(0);
                }
            }
            continue;
        }
        if entry.len() < 4 {
            continue;
        }
        let mut chars = entry.chars();
        let index = chars.next().unwrap_or(' ');
        let worktree = chars.next().unwrap_or(' ');
        let path = entry[3..].to_string();
        // for renames the next chunk is the old path
        let from = if index == 'R' || index == 'C' { parts.next().map(str::to_string) } else { None };
        files.push(FileStatus { path, index, worktree, from });
    }
    (branch, upstream, ahead, behind, files)
}

pub fn status(root: &str) -> Result<GitStatus, String> {
    let top = match git(root, &["rev-parse", "--show-toplevel"]) {
        Ok(o) if o.status.success() => String::from_utf8_lossy(&o.stdout).trim().to_string(),
        _ => {
            return Ok(GitStatus { repo: false, root: None, branch: None, upstream: None, ahead: 0, behind: 0, files: vec![] })
        }
    };
    let raw = git_ok(&top, &["status", "--porcelain=v1", "-z", "-b", "--untracked-files=all"])?;
    let (branch, upstream, ahead, behind, files) = parse_status(&raw);
    Ok(GitStatus { repo: true, root: Some(top), branch, upstream, ahead, behind, files })
}

#[tauri::command]
pub async fn git_status(root: String) -> Result<GitStatus, String> {
    tauri::async_runtime::spawn_blocking(move || status(&root)).await.map_err(|e| e.to_string())?
}

/// File contents in HEAD (`staged = false`) or in the index (`staged = true`). Empty if the file isn't there.
#[tauri::command]
pub async fn git_show(root: String, path: String, staged: bool) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let spec = if staged { format!(":{path}") } else { format!("HEAD:{path}") };
        Ok(git_ok(&root, &["show", &spec]).unwrap_or_default())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The file as it is in the index — what the editor compares against for change marks.
/// None if git doesn't track the file (untracked, ignored).
#[tauri::command]
pub async fn git_base(root: String, path: String) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || git_ok(&root, &["show", &format!(":{path}")]).ok())
        .await
        .map_err(|e| e.to_string())
}

/// stage / unstage / discard / commit / pull / push / init — everything that changes the repository.
#[tauri::command]
pub async fn git_run(root: String, action: String, paths: Vec<String>, message: Option<String>) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        // paths always go after "--" so a file name can't become an option
        let with_paths = |base: &[&str]| -> Vec<String> {
            let mut v: Vec<String> = base.iter().map(|s| s.to_string()).collect();
            v.push("--".into());
            v.extend(paths.iter().cloned());
            v
        };
        let args: Vec<String> = match action.as_str() {
            "stage" => with_paths(&["add", "-A"]),
            "unstage" => with_paths(&["restore", "--staged"]),
            // discards working tree changes — the UI asks for confirmation
            "discard" => with_paths(&["restore", "--worktree"]),
            "commit" => {
                let msg = message.filter(|m| !m.trim().is_empty()).ok_or("empty commit message")?;
                vec!["commit".into(), "-m".into(), msg]
            }
            "pull" => vec!["pull".into(), "--ff-only".into()],
            "push" => vec!["push".into()],
            "init" => vec!["init".into()],
            other => return Err(format!("unknown git action: {other}")),
        };
        if matches!(action.as_str(), "stage" | "unstage" | "discard") && paths.is_empty() {
            return Err("no files selected".into());
        }
        let refs: Vec<&str> = args.iter().map(String::as_str).collect();
        git_ok(&root, &refs)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Delete new (untracked) files — for "discard" on a file that isn't in git yet.
#[tauri::command]
pub async fn git_delete_untracked(root: String, paths: Vec<String>) -> Result<(), String> {
    for p in &paths {
        let full = Path::new(&root).join(p);
        // only inside the repository
        if !full.starts_with(&root) || p.split('/').any(|c| c == "..") {
            return Err(format!("invalid path: {p}"));
        }
        std::fs::remove_file(&full).map_err(|e| format!("{p}: {e}"))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_porcelain() {
        let raw = "## main...origin/main [ahead 2, behind 1]\0 M src/a.rs\0A  new.txt\0R  b.rs\0old b.rs\0?? x y.txt\0";
        let (b, u, ahead, behind, files) = parse_status(raw);
        assert_eq!(b.as_deref(), Some("main"));
        assert_eq!(u.as_deref(), Some("origin/main"));
        assert_eq!((ahead, behind), (2, 1));
        assert_eq!(files.len(), 4);
        assert_eq!((files[0].index, files[0].worktree), (' ', 'M'));
        assert_eq!(files[2].from.as_deref(), Some("old b.rs"));
        assert_eq!(files[3].path, "x y.txt");
        assert_eq!(files[3].index, '?');
    }

    #[test]
    fn fresh_repo_branch() {
        let (b, u, ..) = parse_status("## No commits yet on main\0");
        assert_eq!((b.as_deref(), u), (Some("main"), None));
    }

    #[test]
    fn real_repo_roundtrip() {
        let dir = std::env::temp_dir().join(format!("tornos-git-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("sub")).unwrap();
        let root = dir.to_string_lossy().to_string();

        assert!(!status(&root).unwrap().repo);
        git_ok(&root, &["init", "-q", "-b", "main"]).unwrap();
        git_ok(&root, &["config", "user.email", "t@t"]).unwrap();
        git_ok(&root, &["config", "user.name", "t"]).unwrap();
        std::fs::write(dir.join("sub/a.txt"), "1\n").unwrap();

        // status from a subfolder sees the repository root
        let s = status(&dir.join("sub").to_string_lossy()).unwrap();
        assert!(s.repo);
        assert_eq!(s.files[0].path, "sub/a.txt");

        let run = |a: &str, p: Vec<String>, m: Option<String>| {
            tauri::async_runtime::block_on(git_run(root.clone(), a.into(), p, m))
        };
        run("stage", vec!["sub/a.txt".into()], None).unwrap();
        assert_eq!(status(&root).unwrap().files[0].index, 'A');
        assert!(run("commit", vec![], Some(" ".into())).is_err());
        run("commit", vec![], Some("first".into())).unwrap();
        assert!(status(&root).unwrap().files.is_empty());

        std::fs::write(dir.join("sub/a.txt"), "2\n").unwrap();
        let head = tauri::async_runtime::block_on(git_show(root.clone(), "sub/a.txt".into(), false)).unwrap();
        assert_eq!(head, "1\n");
        run("discard", vec!["sub/a.txt".into()], None).unwrap();
        assert_eq!(std::fs::read_to_string(dir.join("sub/a.txt")).unwrap(), "1\n");
        assert!(run("rm -rf", vec![], None).is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }
}

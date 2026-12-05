//! Node.js і npm для мовних серверів (і для розширень Zed, яким вони потрібні).
//!
//! Беремо системні node + npm, якщо є обидва. Інакше, як Zed, завантажуємо свій Node.js
//! у теку даних програми (з перевіркою SHA-256) і користуємося ним.
//!
//! Скрипти з `node_modules/.bin` починаються з `#!/usr/bin/env node`, а наш node може не бути
//! в PATH, тому їх завжди запускаємо явно: `node <скрипт>`.

use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;

const VERSION: &str = "v26.14.0";
/// SHA256SUMS з nodejs.org/dist/<VERSION>/: архів → сума
const SHA256: &[(&str, &str)] = &[
    ("linux-x64.tar.gz", "a7fa9204c3f21869de0e3e6658ad8fbd119ade99de373d5791c3b72a7f34341c"),
    ("linux-arm64.tar.gz", "206121672327663b8b41d73a3a72bd412f4e5d336aad55cbdb3abe4af06787c7"),
    ("win-x64.zip", "3a86e25cddbf8d669289f91130c59ba6b0d4a0f4726a5a1d85f26ea50806920c"),
    ("win-arm64.zip", "0ac064b041fe012ca8f95ee97f021f1d9538bb01b891d069a26a1874d1a17c20"),
];
const MAX_DOWNLOAD: u64 = 200 * 1024 * 1024;

#[derive(Clone, Debug)]
pub struct NodeRuntime {
    pub node: PathBuf,
    /// як запустити npm: програма + перші аргументи
    npm: (PathBuf, Vec<String>),
}

pub struct Node {
    dir: PathBuf,
    ready: Mutex<Option<NodeRuntime>>,
}

impl Node {
    /// `dir` — тека для власного Node.js (`<дані>/node`)
    pub fn new(dir: PathBuf) -> Self {
        Self { dir, ready: Mutex::new(None) }
    }

    /// Знайти або завантажити Node.js. Довго лише перший раз.
    pub fn runtime(&self) -> Result<NodeRuntime, String> {
        let mut ready = self.ready.lock().unwrap();
        if let Some(r) = ready.as_ref() {
            return Ok(r.clone());
        }
        let r = match (crate::lsp::which("node"), crate::lsp::which("npm")) {
            (Some(node), Some(npm)) => NodeRuntime { node: node.into(), npm: (npm.into(), vec![]) },
            _ => self.own()?,
        };
        *ready = Some(r.clone());
        Ok(r)
    }

    fn own(&self) -> Result<NodeRuntime, String> {
        let arch = match std::env::consts::ARCH {
            "x86_64" => "x64",
            "aarch64" => "arm64",
            a => return Err(format!("no Node.js build for {a}")),
        };
        // Linux: bin/node + lib/node_modules/npm; Windows: node.exe + node_modules/npm поруч
        let (os, ext, node, npm_cli) = if cfg!(windows) {
            ("win", "zip", "node.exe", "node_modules/npm/bin/npm-cli.js")
        } else {
            ("linux", "tar.gz", "bin/node", "lib/node_modules/npm/bin/npm-cli.js")
        };
        let name = format!("node-{VERSION}-{os}-{arch}");
        let home = self.dir.join(&name);
        let runtime = NodeRuntime {
            node: home.join(node),
            npm: (home.join(node), vec![home.join(npm_cli).to_string_lossy().into()]),
        };
        if runtime.node.is_file() {
            return Ok(runtime);
        }

        eprintln!("[node] downloading {name}");
        let url = format!("https://nodejs.org/dist/{VERSION}/{name}.{ext}");
        let mut bytes = Vec::new();
        ureq::get(&url)
            .call()
            .map_err(|e| format!("{url}: {e}"))?
            .body_mut()
            .as_reader()
            .take(MAX_DOWNLOAD)
            .read_to_end(&mut bytes)
            .map_err(|e| e.to_string())?;
        let key = format!("{os}-{arch}.{ext}");
        let want = SHA256.iter().find(|(a, _)| *a == key).map(|(_, h)| *h).unwrap_or_default();
        let got = Sha256::digest(&bytes).iter().map(|b| format!("{b:02x}")).collect::<String>();
        if got != want {
            return Err(format!("Node.js download is corrupted (sha256 {got})"));
        }

        // розпаковуємо поруч і перейменовуємо: обірване розпакування не виглядатиме готовим
        fs::create_dir_all(&self.dir).map_err(|e| e.to_string())?;
        let tmp = self.dir.join(format!(".{name}.partial"));
        let _ = fs::remove_dir_all(&tmp);
        if ext == "zip" {
            zip::ZipArchive::new(std::io::Cursor::new(bytes))
                .and_then(|mut z| z.extract(&tmp))
                .map_err(|e| format!("unpack Node.js: {e}"))?;
        } else {
            tar::Archive::new(flate2::read::GzDecoder::new(bytes.as_slice()))
                .unpack(&tmp)
                .map_err(|e| format!("unpack Node.js: {e}"))?;
        }
        let _ = fs::remove_dir_all(&home);
        fs::rename(tmp.join(&name), &home).map_err(|e| e.to_string())?;
        let _ = fs::remove_dir_all(&tmp);
        Ok(runtime)
    }
}

impl NodeRuntime {
    /// PATH з текою node на початку — щоб скрипти встановлення пакетів знаходили node
    fn path_env(&self) -> std::ffi::OsString {
        let mut dirs = vec![self.node.parent().unwrap_or(Path::new("/")).to_path_buf()];
        if let Some(p) = std::env::var_os("PATH") {
            dirs.extend(std::env::split_paths(&p));
        }
        std::env::join_paths(dirs).unwrap_or_default()
    }

    /// `npm install --prefix <prefix> <пакет>@<версія>`
    pub fn npm_install(&self, prefix: &Path, package: &str, version: &str) -> Result<(), String> {
        check_package(package)?;
        fs::create_dir_all(prefix).map_err(|e| e.to_string())?;
        let out = Command::new(&self.npm.0)
            .args(&self.npm.1)
            .args(["install", "--save-exact", "--no-audit", "--no-fund", "--fetch-retry-mintimeout", "2000"])
            .args(["--fetch-retry-maxtimeout", "5000", "--fetch-timeout", "5000", "--prefix"])
            .arg(prefix)
            .arg(format!("{package}@{version}"))
            .current_dir(prefix)
            .env("PATH", self.path_env())
            .output()
            .map_err(|e| format!("npm: {e}"))?;
        if out.status.success() {
            Ok(())
        } else {
            let err = String::from_utf8_lossy(&out.stderr);
            Err(format!("npm install {package}@{version} failed: {}", tail(&err, 6)))
        }
    }

    /// Як запустити bin пакета: node + скрипт з поля `bin` у його package.json.
    /// (Не через `node_modules/.bin`: там симлінки на Linux і шими .cmd на Windows.)
    pub fn bin_command(&self, prefix: &Path, package: &str, bin: &str) -> Option<(PathBuf, Vec<String>)> {
        let script = bin_script(prefix, package, bin)?;
        Some((self.node.clone(), vec![script.to_string_lossy().into()]))
    }
}

/// Шлях до скрипта `bin` пакета, якщо пакет встановлено
pub fn bin_script(prefix: &Path, package: &str, bin: &str) -> Option<PathBuf> {
    check_package(package).ok()?;
    let dir = prefix.join("node_modules").join(package);
    let pkg: serde_json::Value = serde_json::from_str(&fs::read_to_string(dir.join("package.json")).ok()?).ok()?;
    let rel = match &pkg["bin"] {
        serde_json::Value::String(s) => s.as_str(),
        serde_json::Value::Object(m) => m.get(bin)?.as_str()?,
        _ => return None,
    };
    let script = dir.join(rel);
    script.is_file().then_some(script)
}

/// Остання версія пакета з реєстру npm
pub fn npm_latest_version(package: &str) -> Result<String, String> {
    check_package(package)?;
    #[derive(Deserialize)]
    struct Latest {
        version: String,
    }
    let latest: Latest = ureq::get(&format!("https://registry.npmjs.org/{package}/latest"))
        .call()
        .map_err(|e| format!("npm registry, {package}: {e}"))?
        .body_mut()
        .read_json()
        .map_err(|e| e.to_string())?;
    Ok(latest.version)
}

/// Встановлена версія: `<prefix>/node_modules/<пакет>/package.json`
pub fn npm_installed_version(prefix: &Path, package: &str) -> Result<Option<String>, String> {
    check_package(package)?;
    let path = prefix.join("node_modules").join(package).join("package.json");
    let Ok(text) = fs::read_to_string(path) else { return Ok(None) };
    #[derive(Deserialize)]
    struct Pkg {
        version: Option<String>,
    }
    Ok(serde_json::from_str::<Pkg>(&text).ok().and_then(|p| p.version))
}

/// Ім'я пакета npm: `name` або `@scope/name`, без `..` і дивних символів
fn check_package(name: &str) -> Result<(), String> {
    let ok_part = |s: &str| !s.is_empty() && s != "." && s != ".." && s.chars().all(|c| c.is_ascii_alphanumeric() || "-._~".contains(c));
    let ok = match name.strip_prefix('@') {
        Some(rest) => rest.split_once('/').is_some_and(|(a, b)| ok_part(a) && ok_part(b)),
        None => ok_part(name),
    };
    if ok { Ok(()) } else { Err(format!("invalid npm package name: \"{name}\"")) }
}

fn tail(s: &str, lines: usize) -> String {
    let v: Vec<_> = s.trim().lines().collect();
    v[v.len().saturating_sub(lines)..].join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn package_names() {
        assert!(check_package("typescript").is_ok());
        assert!(check_package("@vue/language-server").is_ok());
        assert!(check_package("../x").is_err());
        assert!(check_package("@vue/../x").is_err());
        assert!(check_package("a b").is_err());
        assert!(check_package("@x").is_err());
    }
}

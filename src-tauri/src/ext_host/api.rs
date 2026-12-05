//! Functions Tornos gives to an extension (imports of the `zed:extension` world) and the state of one instance.

use super::{Manifest, StatusFn};
use crate::node::{self, Node};
use std::collections::HashMap;
use std::fs;
use std::io::Read;
use std::path::{Component as PathComponent, Path, PathBuf};
use std::sync::Arc;
use wasmtime::component::{HasSelf, Linker, Resource, ResourceTable};
use wasmtime_wasi::{FsPerms, WasiCtx, WasiCtxView, WasiView};

wasmtime::component::bindgen!({
    path: "wit/zed-0.6.0",
    world: "extension",
});

use zed::extension::{common, context_server, dap, github, http_client, lsp, nodejs, platform, process, slash_command};

const MAX_DOWNLOAD: u64 = 512 * 1024 * 1024;
const MAX_READ: u64 = 16 * 1024 * 1024;

pub fn add_to_linker(linker: &mut Linker<State>) -> wasmtime::Result<()> {
    wasmtime_wasi::p2::add_to_linker_sync(linker)?;
    Extension::add_to_linker::<State, HasSelf<State>>(linker, |s| s)?;
    Ok(())
}

pub struct State {
    wasi: WasiCtx,
    table: ResourceTable,
    extension: String,
    work: PathBuf,
    manifest: Manifest,
    node: Arc<Node>,
    status: StatusFn,
    /// project roots available during the current call; resource id = index
    worktrees: Vec<PathBuf>,
    streams: HashMap<u32, std::collections::VecDeque<Vec<u8>>>,
    next_stream: u32,
}

impl WasiView for State {
    fn ctx(&mut self) -> WasiCtxView<'_> {
        WasiCtxView { ctx: &mut self.wasi, table: &mut self.table }
    }
}

impl State {
    pub fn new(extension: &str, work: PathBuf, manifest: Manifest, node: Arc<Node>, status: StatusFn) -> Result<Self, String> {
        let dir = work.to_string_lossy().into_owned();
        let mut wasi = WasiCtx::builder();
        wasi.inherit_stdout().inherit_stderr().env("PWD", &dir).env("RUST_BACKTRACE", "full");
        // relative paths ("node_modules/…") resolve from ".", absolute ones from the folder's real path
        wasi.preopened_dir(&work, ".", FsPerms::ReadWrite).map_err(|e| format!("{e:#}"))?;
        wasi.preopened_dir(&work, &dir, FsPerms::ReadWrite).map_err(|e| format!("{e:#}"))?;
        let wasi = wasi.build();
        Ok(Self {
            wasi,
            table: ResourceTable::new(),
            extension: extension.to_string(),
            work,
            manifest,
            node,
            status,
            worktrees: Vec::new(),
            streams: HashMap::new(),
            next_stream: 0,
        })
    }

    pub fn push_worktree(&mut self, root: &str) -> Resource<Worktree> {
        self.worktrees.push(PathBuf::from(root));
        Resource::new_borrow(self.worktrees.len() as u32 - 1)
    }

    pub fn pop_worktree(&mut self) {
        self.worktrees.pop();
    }

    fn worktree(&self, r: &Resource<Worktree>) -> Result<&Path, String> {
        self.worktrees.get(r.rep() as usize).map(|p| p.as_path()).ok_or_else(|| "worktree is gone".to_string())
    }

    /// A path inside the extension's working folder (no escaping through `..` or absolute paths)
    fn in_work(&self, rel: &str) -> Result<PathBuf, String> {
        let rel = Path::new(rel);
        let rel = rel.strip_prefix(&self.work).unwrap_or(rel);
        if rel.components().any(|c| !matches!(c, PathComponent::Normal(_) | PathComponent::CurDir)) {
            return Err(format!("path is outside of the extension directory: {}", rel.display()));
        }
        Ok(self.work.join(rel))
    }

    fn node(&self) -> Result<node::NodeRuntime, String> {
        self.node.runtime()
    }

    /// Whether the extension may run this program (`capabilities` in extension.toml)
    fn may_exec(&self, cmd: &Command) -> bool {
        self.manifest.capabilities.iter().any(|c| {
            let get = |k: &str| c.get(k);
            if get("kind").and_then(|v| v.as_str()) != Some("process:exec") {
                return false;
            }
            let command_ok = get("command").and_then(|v| v.as_str()).is_some_and(|p| p == "*" || p == cmd.command);
            let args: Vec<&str> = get("args").and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|x| x.as_str()).collect()).unwrap_or_default();
            command_ok && args_match(&args, &cmd.args)
        })
    }
}

/// `*` — any single argument, `**` — the rest (any number)
fn args_match(pattern: &[&str], args: &[String]) -> bool {
    match (pattern.first(), args.first()) {
        (Some(&"**"), _) => true,
        (None, None) => true,
        (Some(p), Some(a)) => (*p == "*" || p == a) && args_match(&pattern[1..], &args[1..]),
        _ => false,
    }
}

fn http_get(url: &str) -> Result<Vec<u8>, String> {
    let mut bytes = Vec::new();
    ureq::get(url)
        .header("User-Agent", "Warm-Smoke-Tornos")
        .call()
        .map_err(|e| format!("{url}: {e}"))?
        .body_mut()
        .as_reader()
        .take(MAX_DOWNLOAD)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    Ok(bytes)
}

// ───── top-level world functions ─────

impl ExtensionImports for State {
    fn get_settings(&mut self, _path: Option<SettingsLocation>, category: String, _key: Option<String>) -> Result<String, String> {
        // Tornos has no per-server settings yet — return empty ones, like Zed's defaults
        Ok(match category.as_str() {
            "language" => r#"{"tab_size":4}"#,
            "lsp" => r#"{"binary":null,"initialization_options":null,"settings":null}"#,
            "context_servers" => r#"{"command":null,"settings":null}"#,
            _ => return Err(format!("unknown settings category: {category}")),
        }
        .to_string())
    }

    fn download_file(&mut self, url: String, file_path: String, file_type: DownloadedFileType) -> Result<(), String> {
        let dest = self.in_work(&file_path)?;
        let bytes = http_get(&url)?;
        let err = |e: std::io::Error| format!("{}: {e}", dest.display());
        match file_type {
            DownloadedFileType::Uncompressed => {
                if let Some(p) = dest.parent() {
                    fs::create_dir_all(p).map_err(err)?;
                }
                fs::write(&dest, bytes).map_err(err)
            }
            DownloadedFileType::Gzip => {
                if let Some(p) = dest.parent() {
                    fs::create_dir_all(p).map_err(err)?;
                }
                let mut out = Vec::new();
                flate2::read::GzDecoder::new(bytes.as_slice()).take(MAX_DOWNLOAD).read_to_end(&mut out).map_err(err)?;
                fs::write(&dest, out).map_err(err)
            }
            DownloadedFileType::GzipTar => {
                fs::create_dir_all(&dest).map_err(err)?;
                tar::Archive::new(flate2::read::GzDecoder::new(bytes.as_slice())).unpack(&dest).map_err(err)
            }
            DownloadedFileType::Zip => {
                fs::create_dir_all(&dest).map_err(err)?;
                let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes)).map_err(|e| e.to_string())?;
                zip.extract(&dest).map_err(|e| e.to_string())
            }
        }
    }

    fn make_file_executable(&mut self, filepath: String) -> Result<(), String> {
        let path = self.in_work(&filepath)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).map_err(|e| format!("{}: {e}", path.display()))
        }
        // on Windows "executable" is a matter of the file extension
        #[cfg(not(unix))]
        path.is_file().then_some(()).ok_or_else(|| format!("{}: not found", path.display()))
    }

    fn set_language_server_installation_status(&mut self, server: String, status: LanguageServerInstallationStatus) {
        let s = match status {
            LanguageServerInstallationStatus::None => "none".to_string(),
            LanguageServerInstallationStatus::Downloading => "downloading".to_string(),
            LanguageServerInstallationStatus::CheckingForUpdate => "checking-for-update".to_string(),
            LanguageServerInstallationStatus::Failed(e) => format!("failed: {e}"),
        };
        (self.status)(&format!("ext:{}:{server}", self.extension), &s);
    }
}

// ───── resources ─────

impl HostWorktree for State {
    fn id(&mut self, r: Resource<Worktree>) -> u64 {
        r.rep() as u64
    }

    fn root_path(&mut self, r: Resource<Worktree>) -> String {
        self.worktree(&r).map(|p| p.to_string_lossy().into_owned()).unwrap_or_default()
    }

    fn read_text_file(&mut self, r: Resource<Worktree>, path: String) -> Result<String, String> {
        let root = self.worktree(&r)?.to_path_buf();
        let rel = Path::new(&path);
        if rel.components().any(|c| !matches!(c, PathComponent::Normal(_) | PathComponent::CurDir)) {
            return Err(format!("path is outside of the project: {path}"));
        }
        let mut text = String::new();
        fs::File::open(root.join(rel))
            .and_then(|f| f.take(MAX_READ).read_to_string(&mut text))
            .map_err(|e| format!("{path}: {e}"))?;
        Ok(text)
    }

    fn which(&mut self, _r: Resource<Worktree>, binary_name: String) -> Option<String> {
        crate::lsp::which(&binary_name)
    }

    fn shell_env(&mut self, _r: Resource<Worktree>) -> common::EnvVars {
        std::env::vars().collect()
    }

    fn drop(&mut self, _r: Resource<Worktree>) -> wasmtime::Result<()> {
        Ok(())
    }
}

impl HostProject for State {
    fn worktree_ids(&mut self, _r: Resource<Project>) -> Vec<u64> {
        (0..self.worktrees.len() as u64).collect()
    }

    fn drop(&mut self, _r: Resource<Project>) -> wasmtime::Result<()> {
        Ok(())
    }
}

impl HostKeyValueStore for State {
    fn insert(&mut self, _r: Resource<KeyValueStore>, _key: String, _value: String) -> Result<(), String> {
        Err("key-value store is not supported in Tornos".into())
    }

    fn drop(&mut self, _r: Resource<KeyValueStore>) -> wasmtime::Result<()> {
        Ok(())
    }
}

// ───── interfaces ─────

impl common::Host for State {}
impl lsp::Host for State {}
impl slash_command::Host for State {}
impl context_server::Host for State {}
impl dap::Host for State {
    fn resolve_tcp_template(&mut self, _template: dap::TcpArgumentsTemplate) -> Result<dap::TcpArguments, String> {
        Err("debug adapters are not supported in Tornos".into())
    }
}

impl platform::Host for State {
    fn current_platform(&mut self) -> (platform::Os, platform::Architecture) {
        let arch = match std::env::consts::ARCH {
            "aarch64" => platform::Architecture::Aarch64,
            "x86" => platform::Architecture::X86,
            _ => platform::Architecture::X8664,
        };
        let os = if cfg!(windows) { platform::Os::Windows } else if cfg!(target_os = "macos") { platform::Os::Mac } else { platform::Os::Linux };
        (os, arch)
    }
}

impl nodejs::Host for State {
    fn node_binary_path(&mut self) -> Result<String, String> {
        Ok(self.node()?.node.to_string_lossy().into_owned())
    }

    fn npm_package_latest_version(&mut self, package_name: String) -> Result<String, String> {
        node::npm_latest_version(&package_name)
    }

    fn npm_package_installed_version(&mut self, package_name: String) -> Result<Option<String>, String> {
        node::npm_installed_version(&self.work, &package_name)
    }

    fn npm_install_package(&mut self, package_name: String, version: String) -> Result<(), String> {
        self.node()?.npm_install(&self.work, &package_name, &version)
    }
}

impl github::Host for State {
    fn latest_github_release(&mut self, repo: String, options: github::GithubReleaseOptions) -> Result<github::GithubRelease, String> {
        let releases: Vec<serde_json::Value> =
            serde_json::from_slice(&http_get(&format!("https://api.github.com/repos/{repo}/releases"))?).map_err(|e| e.to_string())?;
        releases
            .iter()
            .filter(|r| r["draft"].as_bool() != Some(true))
            .filter(|r| options.pre_release || r["prerelease"].as_bool() != Some(true))
            .map(to_release)
            .find(|r| !options.require_assets || !r.assets.is_empty())
            .ok_or_else(|| format!("no release found in {repo}"))
    }

    fn github_release_by_tag_name(&mut self, repo: String, tag: String) -> Result<github::GithubRelease, String> {
        let r: serde_json::Value =
            serde_json::from_slice(&http_get(&format!("https://api.github.com/repos/{repo}/releases/tags/{tag}"))?).map_err(|e| e.to_string())?;
        Ok(to_release(&r))
    }
}

fn to_release(r: &serde_json::Value) -> github::GithubRelease {
    github::GithubRelease {
        version: r["tag_name"].as_str().unwrap_or_default().to_string(),
        assets: r["assets"]
            .as_array()
            .map(|a| {
                a.iter()
                    .map(|x| github::GithubReleaseAsset {
                        name: x["name"].as_str().unwrap_or_default().to_string(),
                        download_url: x["browser_download_url"].as_str().unwrap_or_default().to_string(),
                    })
                    .collect()
            })
            .unwrap_or_default(),
    }
}

impl http_client::Host for State {
    fn fetch(&mut self, req: http_client::HttpRequest) -> Result<http_client::HttpResponse, String> {
        fetch(req)
    }

    fn fetch_stream(&mut self, req: http_client::HttpRequest) -> Result<Resource<http_client::HttpResponseStream>, String> {
        // hand out the already downloaded body in chunks — the extension can't tell the difference
        let body = fetch(req)?.body;
        let chunks = body.chunks(64 * 1024).map(|c| c.to_vec()).collect();
        self.next_stream += 1;
        self.streams.insert(self.next_stream, chunks);
        Ok(Resource::new_own(self.next_stream))
    }
}

impl http_client::HostHttpResponseStream for State {
    fn next_chunk(&mut self, r: Resource<http_client::HttpResponseStream>) -> Result<Option<Vec<u8>>, String> {
        Ok(self.streams.get_mut(&r.rep()).and_then(|q| q.pop_front()))
    }

    fn drop(&mut self, r: Resource<http_client::HttpResponseStream>) -> wasmtime::Result<()> {
        self.streams.remove(&r.rep());
        Ok(())
    }
}

fn fetch(req: http_client::HttpRequest) -> Result<http_client::HttpResponse, String> {
    use http_client::{HttpMethod as M, RedirectPolicy as R};
    let method = match req.method {
        M::Get => "GET",
        M::Head => "HEAD",
        M::Post => "POST",
        M::Put => "PUT",
        M::Delete => "DELETE",
        M::Options => "OPTIONS",
        M::Patch => "PATCH",
    };
    let redirects = match req.redirect_policy {
        R::NoFollow => 0,
        R::FollowLimit(n) => n,
        R::FollowAll => 20,
    };
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .max_redirects(redirects)
        .http_status_as_error(false)
        .allow_non_standard_methods(true)
        .build()
        .into();
    let mut builder = ureq::http::Request::builder().method(method).uri(&req.url);
    for (k, v) in &req.headers {
        builder = builder.header(k, v);
    }
    let request = builder.body(req.body.unwrap_or_default()).map_err(|e| e.to_string())?;
    let mut res = agent.run(request).map_err(|e| format!("{}: {e}", req.url))?;
    let headers = res
        .headers()
        .iter()
        .map(|(k, v)| (k.to_string(), v.to_str().unwrap_or_default().to_string()))
        .collect();
    let mut body = Vec::new();
    res.body_mut().as_reader().take(MAX_DOWNLOAD).read_to_end(&mut body).map_err(|e| e.to_string())?;
    Ok(http_client::HttpResponse { headers, body })
}

impl process::Host for State {
    fn run_command(&mut self, command: Command) -> Result<process::Output, String> {
        if !self.may_exec(&command) {
            return Err(format!("{} is not allowed to run \"{}\"", self.extension, command.command));
        }
        let out = crate::process::command(&command.command)
            .args(&command.args)
            .envs(command.env.iter().map(|(k, v)| (k, v)))
            .output()
            .map_err(|e| format!("{}: {e}", command.command))?;
        Ok(process::Output { status: out.status.code(), stdout: out.stdout, stderr: out.stderr })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exec_patterns() {
        let a = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert!(args_match(&["**"], &a(&["x", "y"])));
        assert!(args_match(&["build", "*"], &a(&["build", "x"])));
        assert!(!args_match(&["build", "*"], &a(&["build"])));
        assert!(!args_match(&["build"], &a(&["test"])));
        assert!(args_match(&[], &a(&[])));
    }
}

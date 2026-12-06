mod about;
mod ext_host;
mod extensions;
mod fs;
mod git;
mod lsp;
mod node;
mod process;
mod search;
mod syntax;
mod terminal;
mod themes;

use std::sync::Arc;
use tauri::{Emitter, Manager};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(terminal::Terminals::default())
        .manage(lsp::LanguageServers::default())
        .setup(|app| {
            // ~/.local/share/org.warmsmoke.tornos/extensions on Linux
            let data = app.path().app_data_dir()?;
            let extensions = data.join("extensions");
            let syntax = syntax::Syntax::new(extensions.clone())?;
            app.manage(Arc::new(syntax));

            // Node.js for npm-based servers and for Zed extensions
            let node = Arc::new(node::Node::new(data.join("node")));
            let handle = app.handle().clone();
            let status: ext_host::StatusFn = Arc::new(move |server, status| {
                let _ = handle.emit("lsp-status", lsp::InstallStatus { server: server.into(), status: status.into() });
            });
            let host = ext_host::ExtensionHost::new(extensions, &data, node.clone(), status)?;
            app.manage(Arc::new(host));
            app.manage(node);
            app.manage(lsp::ServerDirs { servers: data.join("servers") });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            fs::read_dir,
            fs::read_file,
            fs::write_file,
            fs::create_entry,
            search::list_files_cmd,
            search::search_text_cmd,
            syntax::syntax_info,
            syntax::highlight,
            extensions::extension_search,
            extensions::extension_installed,
            extensions::extension_install,
            extensions::extension_uninstall,
            extensions::extension_readme,
            themes::themes_list,
            about::app_info,
            terminal::term_spawn,
            terminal::term_write,
            terminal::term_resize,
            terminal::term_kill,
            terminal::term_cd,
            git::git_status,
            git::git_show,
            git::git_base,
            git::git_run,
            git::git_delete_untracked,
            lsp::lsp_servers,
            lsp::lsp_start,
            lsp::lsp_send,
            lsp::lsp_stop,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    /// The app version (Tauri) comes from ../meta.json and updates together with it
    #[test]
    fn version_from_meta_json() {
        let meta: serde_json::Value = serde_json::from_str(include_str!("../../meta.json")).unwrap();
        let context: tauri::Context<tauri::Wry> = tauri::generate_context!();
        assert_eq!(context.config().version.as_deref(), meta["version"].as_str());
        assert_eq!(env!("TORNOS_VERSION"), meta["version"].as_str().unwrap());
    }
}

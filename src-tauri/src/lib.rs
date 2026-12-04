mod about;
mod extensions;
mod fs;
mod git;
mod lsp;
mod search;
mod syntax;
mod terminal;
mod themes;

use std::sync::Arc;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(terminal::Terminals::default())
        .manage(lsp::LanguageServers::default())
        .setup(|app| {
            // ~/.local/share/org.warmsmoke.tornos/extensions на Linux
            let extensions = app.path().app_data_dir()?.join("extensions");
            let syntax = syntax::Syntax::new(extensions)?;
            app.manage(Arc::new(syntax));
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

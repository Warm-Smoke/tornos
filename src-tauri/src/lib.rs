mod extensions;
mod fs;
mod syntax;

use std::sync::Arc;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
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
            syntax::syntax_info,
            syntax::highlight,
            extensions::extension_search,
            extensions::extension_installed,
            extensions::extension_install,
            extensions::extension_uninstall,
            extensions::extension_readme,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

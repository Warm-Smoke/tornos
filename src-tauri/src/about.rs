//! Data for the About section: system, paths, component versions.

use crate::syntax::Syntax;
use serde::Serialize;
use std::sync::Arc;
use tauri::{Manager, State};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    os: &'static str,
    arch: &'static str,
    /// where Zed extensions are installed
    extensions_dir: String,
    /// the app data folder (the webview with its localStorage — settings — lives there too)
    data_dir: String,
    /// the tree-sitter version highlighting is built with
    tree_sitter_abi: usize,
}

#[tauri::command]
pub fn app_info(app: tauri::AppHandle, syntax: State<'_, Arc<Syntax>>) -> AppInfo {
    AppInfo {
        os: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        extensions_dir: syntax.extensions_dir().to_string_lossy().into_owned(),
        data_dir: app.path().app_data_dir().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default(),
        tree_sitter_abi: tree_sitter::LANGUAGE_VERSION,
    }
}

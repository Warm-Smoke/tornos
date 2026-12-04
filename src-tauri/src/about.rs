//! Дані для розділу «Про програму»: система, шляхи, версії компонентів.

use crate::syntax::Syntax;
use serde::Serialize;
use std::sync::Arc;
use tauri::{Manager, State};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    os: &'static str,
    arch: &'static str,
    /// куди ставляться розширення Zed
    extensions_dir: String,
    /// тека даних програми (там і вебв'ю зі своїм localStorage — налаштування)
    data_dir: String,
    /// версія tree-sitter, з якою зібрано підсвітку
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

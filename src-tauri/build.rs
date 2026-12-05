fn main() {
    // The version is in ../meta.json (tauri.conf.json points to it). Cargo doesn't know about that file,
    // so we tell it to watch it and pass the version as a variable: when it changes, the crate is
    // rebuilt and generate_context! embeds the new one.
    println!("cargo:rerun-if-changed=../meta.json");
    let meta = std::fs::read_to_string("../meta.json").expect("read ../meta.json");
    let meta: serde_json::Value = serde_json::from_str(&meta).expect("parse ../meta.json");
    let version = meta["version"].as_str().expect("meta.json: \"version\" must be a string");
    println!("cargo:rustc-env=TORNOS_VERSION={version}");

    tauri_build::build()
}

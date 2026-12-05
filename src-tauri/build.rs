fn main() {
    // Версія — у ../meta.json (tauri.conf.json посилається на нього). Cargo про цей файл не знає,
    // тож кажемо стежити за ним, а версію передаємо змінною: змінилася — крейт перезбирається
    // і generate_context! вшиває нову.
    println!("cargo:rerun-if-changed=../meta.json");
    let meta = std::fs::read_to_string("../meta.json").expect("read ../meta.json");
    let meta: serde_json::Value = serde_json::from_str(&meta).expect("parse ../meta.json");
    let version = meta["version"].as_str().expect("meta.json: \"version\" must be a string");
    println!("cargo:rustc-env=TORNOS_VERSION={version}");

    tauri_build::build()
}

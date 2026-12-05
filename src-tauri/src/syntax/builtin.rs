//! Languages bundled into the app. Zed doesn't keep them in extensions either (TS, Rust, CSS…),
//! and extensions like Vue expect them to be there.

use super::language::LanguageDef;
use tree_sitter::Language;

pub fn languages() -> Vec<Result<LanguageDef, String>> {
    let js_hl = tree_sitter_javascript::HIGHLIGHT_QUERY;
    let jsx_hl = tree_sitter_javascript::JSX_HIGHLIGHT_QUERY;
    let ts_hl = tree_sitter_typescript::HIGHLIGHTS_QUERY;

    // TypeScript queries extend the JavaScript ones (as in tree-sitter-typescript itself):
    // TS-specific patterns go first, because here the first pattern wins.
    let ts = format!("{ts_hl}\n{js_hl}");
    let tsx = format!("{ts_hl}\n{jsx_hl}\n{js_hl}");
    let jsx = format!("{jsx_hl}\n{js_hl}");

    let def = |name: &str, aliases: &[&str], suffixes: &[&str], lang: Language, hl: &str, inj: &str| {
        LanguageDef::new(name, aliases, suffixes, lang, hl, inj, false, "built-in")
    };

    vec![
        def(
            "Rust",
            &["rust", "rs"],
            &["rs"],
            tree_sitter_rust::LANGUAGE.into(),
            tree_sitter_rust::HIGHLIGHTS_QUERY,
            tree_sitter_rust::INJECTIONS_QUERY,
        ),
        def(
            "TypeScript",
            &["typescript", "ts", "mts", "cts"],
            &["ts", "mts", "cts"],
            tree_sitter_typescript::LANGUAGE_TYPESCRIPT.into(),
            &ts,
            "",
        ),
        def(
            "TSX",
            &["tsx"],
            &["tsx"],
            tree_sitter_typescript::LANGUAGE_TSX.into(),
            &tsx,
            "",
        ),
        def(
            "JavaScript",
            &["javascript", "js", "mjs", "cjs", "jsx"],
            &["js", "mjs", "cjs", "jsx"],
            tree_sitter_javascript::LANGUAGE.into(),
            &jsx,
            tree_sitter_javascript::INJECTIONS_QUERY,
        ),
        def(
            "CSS",
            &["css"],
            &["css"],
            tree_sitter_css::LANGUAGE.into(),
            tree_sitter_css::HIGHLIGHTS_QUERY,
            "",
        ),
        def(
            "JSON",
            &["json", "jsonc"],
            &["json", "jsonc", "json5", "lock"],
            tree_sitter_json::LANGUAGE.into(),
            tree_sitter_json::HIGHLIGHTS_QUERY,
            "",
        ),
        def(
            "HTML",
            &["html", "htm"],
            &["html", "htm"],
            tree_sitter_html::LANGUAGE.into(),
            tree_sitter_html::HIGHLIGHTS_QUERY,
            tree_sitter_html::INJECTIONS_QUERY,
        ),
        def(
            "TOML",
            &["toml"],
            &["toml", "Cargo.lock"],
            tree_sitter_toml_ng::LANGUAGE.into(),
            tree_sitter_toml_ng::HIGHLIGHTS_QUERY,
            "",
        ),
        def(
            "Markdown",
            &["markdown", "md"],
            &["md", "markdown"],
            tree_sitter_md::LANGUAGE.into(),
            tree_sitter_md::HIGHLIGHT_QUERY_BLOCK,
            tree_sitter_md::INJECTION_QUERY_BLOCK,
        ),
        // inline Markdown: bold, italic, links. Not assigned to files.
        def(
            "markdown_inline",
            &[],
            &[],
            tree_sitter_md::INLINE_LANGUAGE.into(),
            tree_sitter_md::HIGHLIGHT_QUERY_INLINE,
            tree_sitter_md::INJECTION_QUERY_INLINE,
        ),
        def(
            "Python",
            &["python", "py"],
            &["py", "pyi"],
            tree_sitter_python::LANGUAGE.into(),
            tree_sitter_python::HIGHLIGHTS_QUERY,
            "",
        ),
        def(
            "Shell",
            &["bash", "sh", "shell", "zsh"],
            &["sh", "bash", "zsh", ".bashrc", ".zshrc", "PKGBUILD"],
            tree_sitter_bash::LANGUAGE.into(),
            tree_sitter_bash::HIGHLIGHT_QUERY,
            "",
        ),
    ]
}

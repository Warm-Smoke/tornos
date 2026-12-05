//! Quick open (file list) and project text search — on the ripgrep core.

use grep_matcher::Matcher;
use grep_regex::RegexMatcherBuilder;
use grep_searcher::{BinaryDetection, SearcherBuilder, Sink, SinkMatch};
use ignore::WalkBuilder;
use serde::{Deserialize, Serialize};
use std::path::Path;

const MAX_FILES: usize = 100_000;
const MAX_MATCHES: usize = 5_000;
/// Long lines (minified JS) are cut in the preview
const MAX_PREVIEW: usize = 300;

fn walker(root: &Path) -> WalkBuilder {
    let mut w = WalkBuilder::new(root);
    w.hidden(false)
        .require_git(false)
        .filter_entry(|e| e.file_name() != ".git");
    w
}

/// All project files relative to root, minus what's in .gitignore.
pub fn list_files(root: &Path) -> Vec<String> {
    walker(root)
        .build()
        .filter_map(Result::ok)
        .filter(|e| e.file_type().is_some_and(|t| t.is_file()))
        .filter_map(|e| e.path().strip_prefix(root).ok().map(|p| p.to_string_lossy().into_owned()))
        .take(MAX_FILES)
        .collect()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchOptions {
    query: String,
    #[serde(default)]
    case_sensitive: bool,
    #[serde(default)]
    regex: bool,
    #[serde(default)]
    whole_word: bool,
}

#[derive(Serialize)]
pub struct LineMatch {
    /// 1-based, as in Monaco
    line: u64,
    /// columns in UTF-16 (1-based) so Monaco highlights exactly
    col: u32,
    len: u32,
    preview: String,
    /// what to highlight in the preview (UTF-16)
    #[serde(rename = "previewStart")]
    preview_start: u32,
}

#[derive(Serialize)]
pub struct FileMatches {
    path: String,
    rel: String,
    matches: Vec<LineMatch>,
}

#[derive(Serialize)]
pub struct SearchResult {
    files: Vec<FileMatches>,
    total: usize,
    truncated: bool,
}

fn utf16_len(s: &str) -> u32 {
    s.encode_utf16().count() as u32
}

struct Collector<'a, M: Matcher> {
    matcher: &'a M,
    out: &'a mut Vec<LineMatch>,
    budget: &'a mut usize,
}

impl<M: Matcher> Sink for Collector<'_, M> {
    type Error = std::io::Error;

    fn matched(&mut self, _: &grep_searcher::Searcher, m: &SinkMatch<'_>) -> Result<bool, Self::Error> {
        let line_no = m.line_number().unwrap_or(0);
        let bytes = m.bytes();
        let text = String::from_utf8_lossy(bytes);
        let text = text.trim_end_matches(['\n', '\r']);
        let _ = self.matcher.find_iter(text.as_bytes(), |hit| {
            if *self.budget == 0 {
                return false;
            }
            *self.budget -= 1;
            let (start, end) = (hit.start(), hit.end());
            if !text.is_char_boundary(start) || !text.is_char_boundary(end) {
                return true;
            }
            // preview: a bit of context on the left, the rest of the line cut
            let mut from = start.saturating_sub(40);
            while !text.is_char_boundary(from) {
                from -= 1;
            }
            let mut to = (from + MAX_PREVIEW).min(text.len()).max(end);
            while !text.is_char_boundary(to) {
                to += 1;
            }
            let lead = if from > 0 { "…" } else { "" };
            self.out.push(LineMatch {
                line: line_no,
                col: utf16_len(&text[..start]) + 1,
                len: utf16_len(&text[start..end]),
                preview: format!("{lead}{}", text[from..to].trim_start()),
                preview_start: utf16_len(lead) + utf16_len(text[from..start].trim_start()),
            });
            true
        });
        Ok(*self.budget > 0)
    }
}

pub fn search_text(root: &Path, opts: &SearchOptions) -> Result<SearchResult, String> {
    if opts.query.is_empty() {
        return Ok(SearchResult { files: vec![], total: 0, truncated: false });
    }
    let pattern = if opts.regex { opts.query.clone() } else { regex_syntax_escape(&opts.query) };
    let matcher = RegexMatcherBuilder::new()
        .case_insensitive(!opts.case_sensitive)
        .word(opts.whole_word)
        .build(&pattern)
        .map_err(|e| format!("regular expression: {e}"))?;
    let mut searcher = SearcherBuilder::new()
        .line_number(true)
        .binary_detection(BinaryDetection::quit(0))
        .build();

    let mut budget = MAX_MATCHES;
    let mut files = Vec::new();
    for entry in walker(root).build().filter_map(Result::ok) {
        if budget == 0 {
            break;
        }
        if !entry.file_type().is_some_and(|t| t.is_file()) {
            continue;
        }
        let mut matches = Vec::new();
        let sink = Collector { matcher: &matcher, out: &mut matches, budget: &mut budget };
        // unreadable files are simply skipped
        let _ = searcher.search_path(&matcher, entry.path(), sink);
        if !matches.is_empty() {
            files.push(FileMatches {
                path: entry.path().to_string_lossy().into_owned(),
                rel: entry.path().strip_prefix(root).unwrap_or(entry.path()).to_string_lossy().into_owned(),
                matches,
            });
        }
    }
    files.sort_by(|a, b| a.rel.cmp(&b.rel));
    let total = files.iter().map(|f| f.matches.len()).sum();
    Ok(SearchResult { files, total, truncated: budget == 0 })
}

/// Escaping for plain (non-regex) search.
fn regex_syntax_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        if "\\.+*?()|[]{}^$#&-~".contains(c) {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

#[tauri::command]
pub async fn list_files_cmd(root: String) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || list_files(Path::new(&root)))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn search_text_cmd(root: String, options: SearchOptions) -> Result<SearchResult, String> {
    tauri::async_runtime::spawn_blocking(move || search_text(Path::new(&root), &options))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn project(name: &str) -> std::path::PathBuf {
        let root = std::env::temp_dir().join(format!("tornos-search-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("src")).unwrap();
        std::fs::create_dir_all(root.join("node_modules/x")).unwrap();
        std::fs::write(root.join(".gitignore"), "node_modules\n").unwrap();
        std::fs::write(root.join("src/a.ts"), "const hello = 1;\n// Привіт hello(x)\n").unwrap();
        std::fs::write(root.join("node_modules/x/b.ts"), "hello").unwrap();
        root
    }

    fn opts(q: &str) -> SearchOptions {
        SearchOptions { query: q.into(), case_sensitive: false, regex: false, whole_word: false }
    }

    #[test]
    fn lists_without_ignored() {
        let root = project("list");
        let mut files = list_files(&root);
        files.sort();
        assert_eq!(files, vec![".gitignore", "src/a.ts"]);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn finds_with_utf16_columns() {
        let root = project("find");
        let r = search_text(&root, &opts("hello(")).unwrap();
        assert_eq!(r.total, 1, "a bracket must not break plain search");
        let m = &r.files[0].matches[0];
        assert_eq!((m.line, m.col, m.len), (2, 11, 6)); // "// Привіт " = 10 UTF-16 units
        assert_eq!(r.files[0].rel, "src/a.ts");

        assert_eq!(search_text(&root, &opts("HELLO")).unwrap().total, 2);
        let cs = SearchOptions { case_sensitive: true, ..opts("HELLO") };
        assert_eq!(search_text(&root, &cs).unwrap().total, 0);
        let re = SearchOptions { regex: true, ..opts(r"hel+o\(") };
        assert_eq!(search_text(&root, &re).unwrap().total, 1);
        let bad = SearchOptions { regex: true, ..opts("(") };
        assert!(search_text(&root, &bad).is_err());
        std::fs::remove_dir_all(root).unwrap();
    }
}

//! A language for highlighting: a tree-sitter grammar + highlights/injections queries.

use super::tokens::token_id;
use tree_sitter::{Language, Query};

pub struct LanguageDef {
    /// Name for people and for injections: "Vue.js", "TypeScript"
    pub name: String,
    /// Other lowercase names: grammar name, language in a ```fence, "ts"…
    pub aliases: Vec<String>,
    /// Extensions without the dot ("vue") or full file names ("Dockerfile")
    pub suffixes: Vec<String>,
    pub language: Language,
    pub highlights: Option<Query>,
    pub injections: Option<Query>,
    /// capture index in highlights → token id (0 = don't paint)
    pub capture_tokens: Vec<u8>,
    /// Who wins when two patterns match the same node.
    /// Zed queries: the later pattern. Queries from tree-sitter crates: the first.
    pub later_pattern_wins: bool,
    /// Where the language comes from: "built-in" or a Zed extension id
    pub source: String,
}

impl LanguageDef {
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        name: &str,
        aliases: &[&str],
        suffixes: &[&str],
        language: Language,
        highlights: &str,
        injections: &str,
        later_pattern_wins: bool,
        source: &str,
    ) -> Result<Self, String> {
        let query = |kind: &str, src: &str| -> Result<Option<Query>, String> {
            if src.trim().is_empty() {
                return Ok(None);
            }
            Query::new(&language, src)
                .map(Some)
                .map_err(|e| format!("{name} {kind}.scm, line {}: {}", e.row + 1, e.message))
        };
        let highlights = query("highlights", highlights)?;
        let injections = query("injections", injections)?;
        let capture_tokens = highlights
            .as_ref()
            .map(|q| q.capture_names().iter().map(|n| token_id(n)).collect())
            .unwrap_or_default();

        Ok(Self {
            name: name.to_string(),
            aliases: aliases.iter().map(|a| a.to_lowercase()).collect(),
            suffixes: suffixes.iter().map(|s| s.to_string()).collect(),
            language,
            highlights,
            injections,
            capture_tokens,
            later_pattern_wins,
            source: source.to_string(),
        })
    }

    pub fn answers_to(&self, name: &str) -> bool {
        let name = name.to_lowercase();
        self.name.to_lowercase() == name || self.aliases.contains(&name)
    }

    /// How well the language matches a file: match length, 0 — no match.
    pub fn match_file(&self, file_name: &str) -> usize {
        self.suffixes
            .iter()
            .filter(|s| {
                file_name == s.as_str()
                    || (file_name.len() > s.len()
                        && file_name.ends_with(s.as_str())
                        && file_name.as_bytes()[file_name.len() - s.len() - 1] == b'.')
            })
            .map(|s| s.len() + 1)
            .max()
            .unwrap_or(0)
    }
}

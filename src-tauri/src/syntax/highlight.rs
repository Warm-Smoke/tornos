//! Highlighting: parse the file, "paint" bytes with captures from highlights.scm,
//! then paint injections of other languages the same way (JS in Vue, CSS in HTML…).

use super::language::LanguageDef;
use super::Registry;
use std::sync::Arc;
use tree_sitter::{Parser, QueryCursor, Range, StreamingIterator};

/// Injection nesting depth (Markdown → HTML → JS → …), to avoid loops.
const MAX_DEPTH: usize = 4;

pub fn paint(registry: &Registry, parser: &mut Parser, lang: &LanguageDef, text: &str) -> Vec<u8> {
    let mut paint = vec![0u8; text.len()];
    paint_layer(registry, parser, lang, text, &[], &mut paint, 0);
    paint
}

fn paint_layer(
    registry: &Registry,
    parser: &mut Parser,
    lang: &LanguageDef,
    text: &str,
    ranges: &[Range],
    paint: &mut [u8],
    depth: usize,
) {
    if parser.set_language(&lang.language).is_err() || parser.set_included_ranges(ranges).is_err() {
        return;
    }
    let Some(tree) = parser.parse(text, None) else { return };
    let root = tree.root_node();
    let bytes = text.as_bytes();

    if let Some(query) = &lang.highlights {
        // (start, end, token, pattern index)
        let mut spans: Vec<(usize, usize, u8, usize)> = Vec::new();
        let mut cursor = QueryCursor::new();
        let mut matches = cursor.matches(query, root, bytes);
        while let Some(m) = matches.next() {
            for c in m.captures() {
                let token = lang.capture_tokens[c.index as usize];
                if token != 0 {
                    spans.push((c.node.start_byte(), c.node.end_byte(), token, m.pattern_index));
                }
            }
        }
        // Wider nodes first, then narrower: an inner node is painted on top.
        // At equal width the winning pattern is painted last.
        spans.sort_by(|a, b| {
            let by_width = (b.1 - b.0).cmp(&(a.1 - a.0));
            let by_pattern = if lang.later_pattern_wins { a.3.cmp(&b.3) } else { b.3.cmp(&a.3) };
            by_width.then(by_pattern)
        });
        for (start, end, token, _) in spans {
            paint[start..end].fill(token);
        }
    }

    if depth >= MAX_DEPTH {
        return;
    }
    let Some(query) = &lang.injections else { return };

    let mut found: Vec<(Arc<LanguageDef>, Range)> = Vec::new();
    let names = query.capture_names();
    let mut cursor = QueryCursor::new();
    let mut matches = cursor.matches(query, root, bytes);
    while let Some(m) = matches.next() {
        // language from #set! "language" (Zed) or #set! injection.language (tree-sitter)
        let mut lang_name: Option<String> = query
            .property_settings(m.pattern_index)
            .iter()
            .find(|p| matches!(&*p.key, "language" | "injection.language"))
            .and_then(|p| p.value.as_deref().map(str::to_string));
        let mut content = None;
        for c in m.captures() {
            match names[c.index as usize] {
                "content" | "injection.content" => content = Some(c.node),
                "language" | "injection.language" => {
                    lang_name = c.node.utf8_text(bytes).ok().map(|s| s.trim().to_string())
                }
                _ => {}
            }
        }
        if let (Some(node), Some(name)) = (content, lang_name)
            && let Some(inner) = registry.by_name(&name) {
                found.push((inner, node.range()));
            }
    }
    drop(matches);

    for (inner, range) in found {
        // an injection fully replaces the host's paint (e.g. the "string" around a Vue expression)
        paint[range.start_byte..range.end_byte].fill(0);
        paint_layer(registry, parser, &inner, text, &[range], paint, depth + 1);
    }
}

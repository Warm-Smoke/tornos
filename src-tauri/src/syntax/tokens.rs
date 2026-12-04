//! Назви захоплень tree-sitter (`@keyword`, `@function.method`…) → невеликий набір
//! типів токенів, які розуміє тема Monaco.

/// Легенда для Monaco. Індекс у цьому списку + 1 = id токена (0 = без підсвітки).
pub const LEGEND: &[&str] = &[
    "comment",
    "string",
    "regexp",
    "escape",
    "keyword",
    "number",
    "constant",
    "builtin",
    "function",
    "macro",
    "type",
    "variable",
    "parameter",
    "property",
    "tag",
    "attribute",
    "operator",
    "punctuation",
    "label",
    "namespace",
    "heading",
    "link",
    "emphasis",
    "strong",
];

/// Префікс захоплення → тип з LEGEND. Перемагає найдовший префікс.
/// Порожній тип означає «не фарбувати».
const RULES: &[(&str, &str)] = &[
    ("comment", "comment"),
    ("string", "string"),
    ("string.regex", "regexp"),
    ("string.regexp", "regexp"),
    ("string.escape", "escape"),
    ("string.special.url", "link"),
    ("string.special.symbol", "constant"),
    ("character", "string"),
    ("escape", "escape"),
    ("keyword", "keyword"),
    ("conditional", "keyword"),
    ("repeat", "keyword"),
    ("include", "keyword"),
    ("exception", "keyword"),
    ("storageclass", "keyword"),
    ("preproc", "keyword"),
    ("number", "number"),
    ("float", "number"),
    ("boolean", "constant"),
    ("constant", "constant"),
    ("constant.builtin", "builtin"),
    ("function", "function"),
    ("function.builtin", "builtin"),
    ("function.macro", "macro"),
    ("method", "function"),
    ("constructor", "type"),
    ("type", "type"),
    ("type.builtin", "builtin"),
    ("variable", "variable"),
    ("variable.builtin", "builtin"),
    ("variable.special", "builtin"),
    ("variable.parameter", "parameter"),
    ("variable.member", "property"),
    ("parameter", "parameter"),
    ("property", "property"),
    ("field", "property"),
    ("tag", "tag"),
    ("tag.attribute", "attribute"),
    ("tag.delimiter", "punctuation"),
    ("attribute", "attribute"),
    ("operator", "operator"),
    ("punctuation", "punctuation"),
    ("label", "label"),
    ("lifetime", "label"),
    ("namespace", "namespace"),
    ("module", "namespace"),
    ("title", "heading"),
    ("text.title", "heading"),
    ("markup.heading", "heading"),
    ("link", "link"),
    ("link_uri", "link"),
    ("link_text", "string"),
    ("text.uri", "link"),
    ("text.reference", "string"),
    ("text.literal", "string"),
    ("markup.link", "link"),
    ("markup.raw", "string"),
    ("emphasis", "emphasis"),
    ("emphasis.strong", "strong"),
    ("text.emphasis", "emphasis"),
    ("text.strong", "strong"),
    ("markup.italic", "emphasis"),
    ("markup.bold", "strong"),
    ("embedded", ""),
    ("none", ""),
    ("spell", ""),
    ("nospell", ""),
];

/// id токена для назви захоплення, 0 — не фарбувати.
pub fn token_id(capture: &str) -> u8 {
    if capture.starts_with('_') {
        return 0;
    }
    let best = RULES
        .iter()
        .filter(|(prefix, _)| {
            capture == *prefix
                || (capture.starts_with(prefix) && capture.as_bytes().get(prefix.len()) == Some(&b'.'))
        })
        .max_by_key(|(prefix, _)| prefix.len());
    match best {
        Some((_, ty)) if !ty.is_empty() => LEGEND.iter().position(|l| l == ty).map_or(0, |i| i as u8 + 1),
        _ => 0,
    }
}

/// Перетворює «фарбу» по байтах у формат семантичних токенів Monaco:
/// по 5 чисел на токен (Δрядок, Δстовпчик, довжина, тип, модифікатори), стовпчики в UTF-16.
pub fn encode(text: &str, paint: &[u8]) -> Vec<u32> {
    let mut out = Vec::new();
    let (mut line, mut col) = (0u32, 0u32);
    let (mut prev_line, mut prev_start) = (0u32, 0u32);
    // поточний відрізок: (тип, стовпчик початку)
    let mut run: Option<(u8, u32)> = None;

    let mut flush = |run: &mut Option<(u8, u32)>, line: u32, end_col: u32, out: &mut Vec<u32>| {
        if let Some((ty, start)) = run.take()
            && end_col > start {
                let d_line = line - prev_line;
                let d_start = if d_line == 0 { start - prev_start } else { start };
                out.extend_from_slice(&[d_line, d_start, end_col - start, ty as u32 - 1, 0]);
                prev_line = line;
                prev_start = start;
            }
    };

    for (i, ch) in text.char_indices() {
        let ty = if ch == '\n' || ch == '\r' { 0 } else { paint[i] };
        if run.map(|r| r.0) != Some(ty).filter(|t| *t != 0) {
            flush(&mut run, line, col, &mut out);
            if ty != 0 {
                run = Some((ty, col));
            }
        }
        if ch == '\n' {
            line += 1;
            col = 0;
        } else {
            col += ch.len_utf16() as u32;
        }
    }
    flush(&mut run, line, col, &mut out);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn longest_prefix_wins() {
        let id = |s| LEGEND[token_id(s) as usize - 1];
        assert_eq!(id("keyword.directive"), "keyword");
        assert_eq!(id("function.method.call"), "function");
        assert_eq!(id("function.macro"), "macro");
        assert_eq!(id("tag.component.type.constructor"), "tag");
        assert_eq!(id("string.escape"), "escape");
        assert_eq!(token_id("_lang"), 0);
        assert_eq!(token_id("embedded"), 0);
        assert_eq!(token_id("keywordish"), 0);
    }

    #[test]
    fn encodes_utf16_and_lines() {
        let text = "aé b\ncc";
        let kw = token_id("keyword");
        let mut paint = vec![0; text.len()];
        paint[0..3].fill(kw); // "aé" (é = 2 байти)
        paint[6..8].fill(kw); // "cc"
        let k = kw as u32 - 1;
        assert_eq!(encode(text, &paint), vec![0, 0, 2, k, 0, 1, 0, 2, k, 0]);
    }
}

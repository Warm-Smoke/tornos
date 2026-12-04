// Нечіткий пошук для палітри: літери запиту мають іти в тому ж порядку, не обов'язково поспіль.
// Бали за збіги поспіль, на початку слова і в назві файлу (а не в шляху).

export interface FuzzyHit {
  score: number;
  /** індекси збіглих символів, для підсвітки */
  indices: number[];
}

const isBoundary = (prev: string) => prev === "/" || prev === "\\" || prev === "." || prev === "-" || prev === "_" || prev === " ";

export function fuzzy(query: string, text: string): FuzzyHit | null {
  if (!query) return { score: 0, indices: [] };
  const q = query.toLowerCase().replace(/\s+/g, "");
  const t = text.toLowerCase();
  const nameStart = Math.max(text.lastIndexOf("/"), text.lastIndexOf("\\")) + 1;

  // жадібно з кінця: так збіги частіше потрапляють у назву файлу
  const indices: number[] = new Array(q.length);
  let ti = t.length - 1;
  for (let qi = q.length - 1; qi >= 0; qi--) {
    while (ti >= 0 && t[ti] !== q[qi]) ti--;
    if (ti < 0) return null;
    indices[qi] = ti--;
  }

  let score = 0;
  for (let k = 0; k < indices.length; k++) {
    const i = indices[k];
    score += 1;
    if (k > 0 && indices[k - 1] === i - 1) score += 5;
    if (i === 0 || isBoundary(text[i - 1])) score += 8;
    if (i >= nameStart) score += 3;
    if (text[i] !== t[i] && text[i] === query[k]) score += 1; // збіг регістру
  }
  score -= text.length * 0.02; // коротші шляхи трохи вище
  return { score, indices };
}

/** Розбити рядок на шматки для підсвітки збігів. */
export function highlightParts(text: string, indices: number[], offset = 0) {
  const set = new Set(indices.map((i) => i - offset));
  const parts: { text: string; hit: boolean }[] = [];
  for (let i = 0; i < text.length; i++) {
    const hit = set.has(i);
    const last = parts[parts.length - 1];
    if (last && last.hit === hit) last.text += text[i];
    else parts.push({ text: text[i], hit });
  }
  return parts;
}

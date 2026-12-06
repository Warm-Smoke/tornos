// Git change marks in the editor, like in VS Code: added / modified / deleted lines
// compared with the index — a bar next to the line numbers, in the minimap and in the scrollbar.
// The base (the file in the index) is reread when git status changes; the diff is recomputed as you type.
import { computed, watch } from "vue";
import { invoke } from "@tauri-apps/api/core";
import { monaco } from "./monaco";
import { useGit } from "../stores/git";

interface Tracked {
  /** lines of the file in the index; null — git doesn't track it, no marks */
  base: string[] | null;
  decorations: string[];
  timer?: number;
  /** to drop a base that arrived after a newer request */
  request: number;
}

const tracked = new Map<monaco.editor.ITextModel, Tracked>();
let repoRoot: string | null = null;

// ───── line diff ─────

interface Hunk {
  /** removed lines of the base: [a0, a1) */
  a0: number;
  a1: number;
  /** their replacement in the current text: [b0, b1) */
  b0: number;
  b1: number;
}

/** Bigger differences aren't worth the time: the whole changed middle becomes one hunk */
const MAX_EDITS = 2000;

/** Myers diff of two line arrays (lines as numbers) → hunks */
function diff(a: number[], b: number[]): Hunk[] {
  // common start and end don't take part
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const x0 = a.slice(start, endA);
  const y0 = b.slice(start, endB);
  const shift = (h: Hunk): Hunk => ({ a0: h.a0 + start, a1: h.a1 + start, b0: h.b0 + start, b1: h.b1 + start });
  if (!x0.length && !y0.length) return [];
  if (!x0.length || !y0.length) return [shift({ a0: 0, a1: x0.length, b0: 0, b1: y0.length })];

  const n = x0.length;
  const m = y0.length;
  const max = Math.min(n + m, MAX_EDITS);
  const off = max + 1;
  const v = new Int32Array(2 * max + 3);
  /** v before step d, indices k = -d-1 … d+1 */
  const trace: Int32Array[] = [];
  let found = -1;
  outer: for (let d = 0; d <= max; d++) {
    trace.push(v.slice(off - d - 1, off + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && x0[x] === y0[y]) {
        x++;
        y++;
      }
      v[off + k] = x;
      if (x >= n && y >= m) {
        found = d;
        break outer;
      }
    }
  }
  if (found < 0) return [shift({ a0: 0, a1: n, b0: 0, b1: m })];

  // walk back: every step is one removed line of a or one added line of b
  const edits: { del: boolean; x: number; y: number }[] = [];
  let x = n;
  let y = m;
  for (let d = found; d > 0; d--) {
    const s = trace[d];
    const at = (k: number) => s[k + d + 1];
    const k = x - y;
    const down = k === -d || (k !== d && at(k - 1) < at(k + 1));
    const prevK = down ? k + 1 : k - 1;
    const px = at(prevK);
    const py = px - prevK;
    edits.push(down ? { del: false, x: px, y: py } : { del: true, x: px, y: py });
    x = px;
    y = py;
  }
  edits.reverse();

  const hunks: Hunk[] = [];
  for (const e of edits) {
    let h = hunks[hunks.length - 1];
    if (!h || h.a1 !== e.x || h.b1 !== e.y) {
      h = { a0: e.x, a1: e.x, b0: e.y, b1: e.y };
      hunks.push(h);
    }
    if (e.del) h.a1++;
    else h.b1++;
  }
  return hunks.map(shift);
}

// ───── decorations ─────

const LEFT = monaco.editor.OverviewRulerLane.Left;
const GUTTER = monaco.editor.MinimapPosition.Gutter;

const mark = (kind: "added" | "modified" | "deleted"): monaco.editor.IModelDecorationOptions => ({
  isWholeLine: kind !== "deleted",
  linesDecorationsClassName: `git-gutter git-gutter-${kind}`,
  minimap: { color: { id: `tornosGit.${kind}` }, position: GUTTER },
  overviewRuler: { color: { id: `tornosGit.${kind}` }, position: LEFT },
});
const ADDED = mark("added");
const MODIFIED = mark("modified");
const DELETED = mark("deleted");
const DELETED_TOP = { ...DELETED, linesDecorationsClassName: "git-gutter git-gutter-deleted top" };

function render(model: monaco.editor.ITextModel, t: Tracked) {
  if (model.isDisposed()) return;
  const next: monaco.editor.IModelDeltaDecoration[] = [];
  if (t.base) {
    const ids = new Map<string, number>();
    const id = (line: string) => {
      let v = ids.get(line);
      if (v === undefined) ids.set(line, (v = ids.size));
      return v;
    };
    const a = t.base.map(id);
    const b = model.getLinesContent().map(id);
    for (const h of diff(a, b)) {
      if (h.b0 === h.b1) {
        // lines removed: a mark between lines — under the line before, or on top of the first one
        const line = h.b0 === 0 ? 1 : h.b0;
        next.push({ range: new monaco.Range(line, 1, line, 1), options: h.b0 === 0 ? DELETED_TOP : DELETED });
      } else {
        next.push({ range: new monaco.Range(h.b0 + 1, 1, h.b1, 1), options: h.a0 === h.a1 ? ADDED : MODIFIED });
      }
    }
  }
  t.decorations = model.deltaDecorations(t.decorations, next);
}

function schedule(model: monaco.editor.ITextModel, t: Tracked) {
  clearTimeout(t.timer);
  t.timer = window.setTimeout(() => render(model, t), 150);
}

/** File path relative to the repository, or null if the file is outside it */
function relPath(model: monaco.editor.ITextModel): string | null {
  if (!repoRoot) return null;
  const norm = (p: string) => p.replace(/\\/g, "/").replace(/^\/([a-zA-Z]:)/, "$1");
  const file = norm(model.uri.path);
  const root = norm(repoRoot).replace(/\/$/, "");
  const windows = /^[a-zA-Z]:/.test(root);
  const inside = windows ? file.toLowerCase().startsWith(root.toLowerCase() + "/") : file.startsWith(root + "/");
  return inside ? file.slice(root.length + 1) : null;
}

async function loadBase(model: monaco.editor.ITextModel, t: Tracked) {
  const request = ++t.request;
  const rel = relPath(model);
  let base: string | null = null;
  if (rel && repoRoot) {
    base = await invoke<string | null>("git_base", { root: repoRoot, path: rel }).catch(() => null);
  }
  if (request !== t.request || model.isDisposed()) return;
  // same line splitting as Monaco's: \r\n, \n and \r
  t.base = base === null ? null : base.split(/\r\n|\r|\n/);
  render(model, t);
}

function track(model: monaco.editor.ITextModel) {
  if (model.uri.scheme !== "file" || tracked.has(model)) return;
  const t: Tracked = { base: null, decorations: [], request: 0 };
  tracked.set(model, t);
  model.onDidChangeContent(() => schedule(model, t));
  model.onWillDispose(() => {
    clearTimeout(t.timer);
    tracked.delete(model);
  });
  loadBase(model, t);
}

export function initGitGutter() {
  const git = useGit();
  monaco.editor.getModels().forEach(track);
  monaco.editor.onDidCreateModel(track);

  // git status is refreshed every few seconds: reread the bases only when it actually changed
  // (stage, commit, checkout, a save that changed the file list…)
  const signature = computed(() => JSON.stringify([git.repoRoot, git.status?.files ?? null]));
  watch(
    signature,
    () => {
      repoRoot = git.repoRoot;
      for (const [model, t] of tracked) loadBase(model, t);
    },
    { immediate: true },
  );
}

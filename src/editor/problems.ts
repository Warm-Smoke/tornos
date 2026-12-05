// Problems (errors, warnings) from all open files.
// The source is Monaco markers: set by language servers (LSP) and the built-in TS/CSS/JSON checks.
import { computed, shallowRef } from "vue";
import { monaco } from "./monaco";

export type Severity = "error" | "warning" | "info" | "hint";

export interface Problem {
  path: string;
  line: number;
  col: number;
  message: string;
  severity: Severity;
  /** who found it: rust-analyzer, ts… */
  source?: string;
  code?: string;
}

const S = monaco.MarkerSeverity;
const severityOf = (s: monaco.MarkerSeverity): Severity =>
  s === S.Error ? "error" : s === S.Warning ? "warning" : s === S.Info ? "info" : "hint";
const ORDER: Record<Severity, number> = { error: 0, warning: 1, info: 2, hint: 3 };

export const problems = shallowRef<Problem[]>([]);

export const problemCounts = computed(() => {
  const c = { error: 0, warning: 0, info: 0, hint: 0 };
  for (const p of problems.value) c[p.severity]++;
  return c;
});

function collect() {
  problems.value = monaco.editor
    .getModelMarkers({})
    // only files from disk: in git diffs (the git: scheme) the same errors would be duplicated
    .filter((m) => m.resource.scheme === "file")
    .map((m) => ({
      path: m.resource.path,
      line: m.startLineNumber,
      col: m.startColumn,
      message: m.message,
      severity: severityOf(m.severity),
      source: m.source,
      code: typeof m.code === "string" ? m.code : m.code?.value,
    }))
    .sort((a, b) => a.path.localeCompare(b.path) || ORDER[a.severity] - ORDER[b.severity] || a.line - b.line || a.col - b.col);
}

// markers change in bursts on every keystroke — collect no more often than every 150 ms
let timer: number | undefined;
monaco.editor.onDidChangeMarkers(() => {
  clearTimeout(timer);
  timer = window.setTimeout(collect, 150);
});

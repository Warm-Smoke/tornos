// Проблеми (помилки, попередження) з усіх відкритих файлів.
// Джерело — маркери Monaco: їх ставлять мовні сервери (LSP) і вбудовані перевірки TS/CSS/JSON.
import { computed, shallowRef } from "vue";
import { monaco } from "./monaco";

export type Severity = "error" | "warning" | "info" | "hint";

export interface Problem {
  path: string;
  line: number;
  col: number;
  message: string;
  severity: Severity;
  /** хто знайшов: rust-analyzer, ts… */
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
    // лише файли з диска: у git-диффах (схема git:) ті самі помилки дублювались би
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

// маркери змінюються пачками при кожному натисканні — збираємо не частіше ніж раз на 150 мс
let timer: number | undefined;
monaco.editor.onDidChangeMarkers(() => {
  clearTimeout(timer);
  timer = window.setTimeout(collect, 150);
});

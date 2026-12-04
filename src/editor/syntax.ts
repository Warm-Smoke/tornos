// Підсвітка від tree-sitter (Rust) → семантичні токени Monaco.
import { invoke } from "@tauri-apps/api/core";
import { reactive } from "vue";
import { monaco } from "./monaco";
import { clearIconCache } from "./icons";

export interface LanguageInfo {
  name: string;
  source: string;
  suffixes: string[];
}

export interface SyntaxInfo {
  legend: string[];
  languages: LanguageInfo[];
  errors: string[];
}

/** Що зараз уміє підсвічувати Rust. */
export const syntaxState = reactive({
  languages: [] as LanguageInfo[],
  errors: [] as string[],
});

const changed = new monaco.Emitter<void>();

/** Мови, яких Monaco не знає (Vue…), реєструємо, щоб файл не був «plaintext». */
function registerMissingLanguages(languages: LanguageInfo[]) {
  const known = new Set(
    monaco.languages.getLanguages().flatMap((l) => [...(l.extensions ?? []), ...(l.filenames ?? [])]),
  );
  for (const lang of languages) {
    const exts = lang.suffixes.filter((s) => !known.has(`.${s}`) && !known.has(s));
    if (!exts.length) continue;
    const id = lang.name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    monaco.languages.register({ id, aliases: [lang.name], extensions: exts.map((s) => `.${s}`) });
  }
  // відкриті файли з тепер уже відомою мовою
  for (const model of monaco.editor.getModels()) {
    if (model.getLanguageId() !== "plaintext") continue;
    const id = monaco.languages.getLanguages().find((l) =>
      l.extensions?.some((e) => model.uri.path.endsWith(e)),
    )?.id;
    if (id) monaco.editor.setModelLanguage(model, id);
  }
}

/** Оновити все після зміни набору мов (встановили чи видалили розширення). */
export function applySyntaxInfo(info: SyntaxInfo) {
  syntaxState.languages = info.languages;
  syntaxState.errors = info.errors;
  registerMissingLanguages(info.languages);
  clearIconCache();
  changed.fire();
}

export async function initSyntax() {
  const info = await invoke<SyntaxInfo>("syntax_info");

  monaco.languages.registerDocumentSemanticTokensProvider("*", {
    onDidChange: changed.event,
    getLegend: () => ({ tokenTypes: info.legend, tokenModifiers: [] }),
    async provideDocumentSemanticTokens(model) {
      const buf = await invoke<ArrayBuffer>("highlight", { path: model.uri.path, text: model.getValue() });
      // порожньо = мова невідома, лишається проста підсвітка Monaco
      return buf.byteLength ? { data: new Uint32Array(buf) } : null;
    },
    releaseDocumentSemanticTokens() {},
  });

  applySyntaxInfo(info);
}

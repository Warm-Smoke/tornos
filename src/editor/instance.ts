// Єдиний екземпляр Monaco, щоб команди з палітри могли до нього достукатись.
import { shallowRef } from "vue";
import type { monaco } from "./monaco";

export const editorRef = shallowRef<monaco.editor.IStandaloneCodeEditor | null>(null);

/** Запустити вбудовану дію Monaco: форматування, перехід до рядка… */
export function runEditorAction(id: string) {
  const ed = editorRef.value;
  if (!ed?.getModel()) return;
  ed.focus();
  ed.getAction(id)?.run();
}

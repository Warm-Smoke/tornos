// The single Monaco instance, so palette commands can reach it.
import { shallowRef } from "vue";
import type { monaco } from "./monaco";

export const editorRef = shallowRef<monaco.editor.IStandaloneCodeEditor | null>(null);

/** Run a built-in Monaco action: formatting, go to line… */
export function runEditorAction(id: string) {
  const ed = editorRef.value;
  if (!ed?.getModel()) return;
  ed.focus();
  ed.getAction(id)?.run();
}

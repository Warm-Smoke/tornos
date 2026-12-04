// Підключення Monaco: воркери для мов і тема Warm Smoke.
import * as monaco from "monaco-editor";
import EditorWorker from "monaco-editor/editor/editor.worker?worker";
import JsonWorker from "monaco-editor/language/json/json.worker?worker";
import CssWorker from "monaco-editor/language/css/css.worker?worker";
import HtmlWorker from "monaco-editor/language/html/html.worker?worker";
import TsWorker from "monaco-editor/language/typescript/ts.worker?worker";

self.MonacoEnvironment = {
  getWorker(_id, label) {
    switch (label) {
      case "json":
        return new JsonWorker();
      case "css":
      case "scss":
      case "less":
        return new CssWorker();
      case "html":
      case "handlebars":
      case "razor":
        return new HtmlWorker();
      case "typescript":
      case "javascript":
        return new TsWorker();
      default:
        return new EditorWorker();
    }
  },
};

// Кольори редактора для вбудованої теми Warm Smoke (редактор лежить на плаваючій панелі #2c2c2c).
// Кольори коду живуть окремо — editor/codeSchemes.ts; повну тему збирає stores/themes.ts.
export const WARM_SMOKE_EDITOR_COLORS: Record<string, string> = {
  "editor.background": "#2c2c2c",
  "editor.foreground": "#e6e6e6",
  "editor.lineHighlightBackground": "#ffffff0a",
  "editor.lineHighlightBorder": "#00000000",
  "editor.selectionBackground": "#ffffff26",
  "editor.inactiveSelectionBackground": "#ffffff14",
  "editorCursor.foreground": "#f5f5f5",
  "editorLineNumber.foreground": "#5c5c5c",
  "editorLineNumber.activeForeground": "#a3a3a3",
  "editorIndentGuide.background1": "#ffffff0d",
  "editorIndentGuide.activeBackground1": "#ffffff26",
  "editorWidget.background": "#2c2c2c",
  "editorWidget.border": "#4c4c4c",
  "editorSuggestWidget.background": "#2c2c2c",
  "editorSuggestWidget.border": "#4c4c4c",
  "editorSuggestWidget.selectedBackground": "#ffffff1a",
  "scrollbarSlider.background": "#4c4c4c80",
  "scrollbarSlider.hoverBackground": "#4c4c4c",
  "scrollbarSlider.activeBackground": "#5c5c5c",
  "minimap.background": "#2c2c2c",
};

export { monaco };

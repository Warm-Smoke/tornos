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

// Кольори взято з токенів Floating Material: редактор лежить на плаваючій панелі (#2c2c2c).
// Назви токенів = легенда з src-tauri/src/syntax/tokens.rs (і заодно токени Monarch).
monaco.editor.defineTheme("warm-smoke", {
  base: "vs-dark",
  inherit: true,
  rules: [
    { token: "comment", foreground: "7a7a7a", fontStyle: "italic" },
    { token: "keyword", foreground: "d4a88c" },
    { token: "string", foreground: "b5c99a" },
    { token: "regexp", foreground: "d9a0b0" },
    { token: "escape", foreground: "d9a0b0" },
    { token: "number", foreground: "d9a0b0" },
    { token: "constant", foreground: "d9a0b0" },
    { token: "builtin", foreground: "c4b1d4" },
    { token: "function", foreground: "e6d3a3" },
    { token: "macro", foreground: "c4b1d4" },
    { token: "type", foreground: "a9c4d6" },
    { token: "variable", foreground: "e6e6e6" },
    { token: "parameter", foreground: "efe3d3" },
    { token: "property", foreground: "c9d4dc" },
    { token: "tag", foreground: "d4a88c" },
    { token: "attribute", foreground: "e6d3a3" },
    { token: "operator", foreground: "b8b8b8" },
    { token: "punctuation", foreground: "8f8f8f" },
    { token: "label", foreground: "c4b1d4" },
    { token: "namespace", foreground: "a9c4d6" },
    { token: "heading", foreground: "e6d3a3", fontStyle: "bold" },
    { token: "link", foreground: "a9c4d6", fontStyle: "underline" },
    { token: "emphasis", fontStyle: "italic" },
    { token: "strong", fontStyle: "bold" },
  ],
  colors: {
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
  },
});

export { monaco };

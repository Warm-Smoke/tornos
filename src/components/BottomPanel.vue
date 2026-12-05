<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import { Channel, invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Terminal, type ITheme } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import "@xterm/xterm/css/xterm.css";
import { useWorkspace } from "../stores/workspace";
import { useUi } from "../stores/ui";
import { useThemes } from "../stores/themes";
import { settings } from "../settings";
import { t as tr } from "../i18n";
import { isAppShortcut } from "../editor/terminalKeys";
import { writeText } from "../editor/clipboard";
import { problemCounts } from "../editor/problems";
import ProblemsPanel from "./ProblemsPanel.vue";

// Bottom panel: the Problems and Terminal tabs (with several terminals inside).

interface Term {
  key: number;
  id: number | null; // id on the Rust side, null while starting
  title: string;
  term: Terminal;
  fit: FitAddon;
  el?: HTMLElement;
  resizeObs?: ResizeObserver;
}

const ws = useWorkspace();
const ui = useUi();
const themes = useThemes();

const terms = shallowRef<Term[]>([]);
const active = ref<number | null>(null);
let counter = 0;

// ───── colors: from the Zed theme (terminal.*), otherwise a calm palette matching Warm Smoke ─────
const WARM: ITheme = {
  background: "#2c2c2c",
  foreground: "#e6e6e6",
  cursor: "#f5f5f5",
  cursorAccent: "#2c2c2c",
  selectionBackground: "#ffffff33",
  black: "#1f1f1f",
  red: "#d98a7e",
  green: "#b5c99a",
  yellow: "#e6d3a3",
  blue: "#a9c4d6",
  magenta: "#c4b1d4",
  cyan: "#9fc9c4",
  white: "#d6d6d6",
  brightBlack: "#6b6b6b",
  brightRed: "#eba59a",
  brightGreen: "#c9dbb1",
  brightYellow: "#f0e2bd",
  brightBlue: "#c0d6e4",
  brightMagenta: "#d6c7e2",
  brightCyan: "#b8dbd6",
  brightWhite: "#f5f5f5",
};

const xtermTheme = computed<ITheme>(() => {
  const t = themes.shown;
  const c = t.colors;
  // the terminal lives on the same panel as the editor: use the same background
  if (!c["terminal.background"] && !c["editor.background"]) return { ...WARM, background: themes.editorBackground };
  const a = (n: string) => c[`terminal.ansi.${n}`];
  return {
    background: settings.appearance.editorBackground ?? c["terminal.background"] ?? c["editor.background"],
    foreground: c["terminal.foreground"] ?? c["text"],
    cursor: t.cursor ?? c["text"],
    selectionBackground: t.selection ?? undefined,
    black: a("black"),
    red: a("red"),
    green: a("green"),
    yellow: a("yellow"),
    blue: a("blue"),
    magenta: a("magenta"),
    cyan: a("cyan"),
    white: a("white"),
    brightBlack: a("bright_black"),
    brightRed: a("bright_red"),
    brightGreen: a("bright_green"),
    brightYellow: a("bright_yellow"),
    brightBlue: a("bright_blue"),
    brightMagenta: a("bright_magenta"),
    brightCyan: a("bright_cyan"),
    brightWhite: a("bright_white"),
  };
});
watch(xtermTheme, (theme) => terms.value.forEach((t) => (t.term.options.theme = theme)));

const fontFamily = () => getComputedStyle(document.documentElement).getPropertyValue("--font-mono").trim();

async function create() {
  const key = ++counter;
  const term = new Terminal({
    fontFamily: fontFamily(),
    fontSize: settings.terminal.fontSize,
    lineHeight: 1.2,
    cursorBlink: settings.terminal.cursorBlink,
    cursorStyle: settings.terminal.cursorStyle,
    allowProposedApi: true,
    scrollback: 10_000,
    theme: xtermTheme.value,
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.loadAddon(new WebLinksAddon((_e, uri) => openUrl(uri)));

  // Ctrl+Shift+C / Ctrl+Shift+V — copy and paste; app keybindings don't go to the shell
  term.attachCustomKeyEventHandler((e) => {
    if (e.type !== "keydown") return true;
    if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "c") {
      if (term.hasSelection()) writeText(term.getSelection());
      return false;
    }
    if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "v") {
      navigator.clipboard.readText().then((t) => term.paste(t)).catch(() => {});
      return false;
    }
    return !isAppShortcut(e);
  });

  const t: Term = { key, id: null, title: `${tr("термінал")} ${key}`, term, fit };
  terms.value = [...terms.value, t];
  active.value = key;
  await nextTick();

  term.open(t.el!);
  fit.fit();
  t.resizeObs = new ResizeObserver(() => {
    if (!t.el?.offsetParent) return; // hidden
    fit.fit();
  });
  t.resizeObs.observe(t.el!);

  const onData = new Channel<ArrayBuffer | number[]>();
  onData.onmessage = (data) => term.write(data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data));
  const onExit = new Channel<unknown>();
  onExit.onmessage = () => close(key);

  try {
    t.id = await invoke<number>("term_spawn", {
      cwd: ws.root,
      cols: term.cols,
      rows: term.rows,
      onData,
      onExit,
    });
  } catch (e) {
    term.write(`\r\n\x1b[31m${tr("Не вдалося запустити шел:")} ${e}\x1b[0m\r\n`);
    return;
  }
  term.onData((data) => t.id != null && invoke("term_write", { id: t.id, data }).catch(() => {}));
  term.onResize(({ cols, rows }) => t.id != null && invoke("term_resize", { id: t.id, cols, rows }).catch(() => {}));
  term.onTitleChange((title) => {
    t.title = title || t.title;
    terms.value = [...terms.value];
  });
  term.focus();
}

function close(key: number) {
  const i = terms.value.findIndex((t) => t.key === key);
  if (i < 0) return;
  const t = terms.value[i];
  if (t.id != null) invoke("term_kill", { id: t.id }).catch(() => {});
  t.resizeObs?.disconnect();
  t.term.dispose();
  const rest = terms.value.filter((x) => x.key !== key);
  terms.value = rest;
  if (active.value === key) active.value = (rest[i] ?? rest[i - 1])?.key ?? null;
  // the last terminal was closed — hide the panel, but only if it is showing the terminal
  if (!rest.length && ui.panelView === "terminal") ui.panelOpen = false;
}

function select(key: number) {
  active.value = key;
  nextTick(() => {
    const t = terms.value.find((x) => x.key === key);
    t?.fit.fit();
    t?.term.focus();
  });
}

// The panel was opened — create the first terminal or focus the current one.
// "New terminal" (ui.newTerminal) opens the panel too: if it was empty,
// the first terminal is the new one, no second one needed.
watch(
  [() => ui.panelOpen, () => ui.newTerminal, () => ui.panelView],
  ([open, wanted, view], [, wantedBefore] = [false, ui.newTerminal, ui.panelView]) => {
    if (!open || view !== "terminal") return;
    const askedForNew = wanted !== wantedBefore;
    if (!terms.value.length || askedForNew) create();
    else if (active.value != null) select(active.value);
  },
  { immediate: true },
);

// another folder was opened — idle shells move there (busy ones running vim or a server are left alone)
watch(
  () => ws.root,
  (root) => {
    if (root && terms.value.some((x) => x.id != null)) invoke("term_cd", { dir: root }).catch(() => {});
  },
);

// terminal settings apply to all open terminals at once
watch(
  () => ({ ...settings.terminal }),
  (o) => {
    for (const x of terms.value) {
      x.term.options.fontSize = o.fontSize;
      x.term.options.cursorStyle = o.cursorStyle;
      x.term.options.cursorBlink = o.cursorBlink;
      x.fit.fit();
    }
  },
);

onBeforeUnmount(() => terms.value.forEach((t) => close(t.key)));
</script>

<template>
  <section class="panel floating">
    <header>
      <div class="views">
        <button class="view" :class="{ on: ui.panelView === 'problems' }" @click="ui.panelView = 'problems'">
          {{ tr("Проблеми") }}
          <span v-if="problemCounts.error" class="badge err num">{{ problemCounts.error }}</span>
          <span v-if="problemCounts.warning" class="badge warn num">{{ problemCounts.warning }}</span>
        </button>
        <button class="view" :class="{ on: ui.panelView === 'terminal' }" @click="ui.panelView = 'terminal'">
          {{ tr("Термінал") }}
        </button>
      </div>
      <span class="sep" />
      <div v-show="ui.panelView === 'terminal'" class="tabs">
        <button
          v-for="t in terms"
          :key="t.key"
          class="tab"
          :class="{ on: t.key === active }"
          :title="t.title"
          @click="select(t.key)"
          @auxclick="(e) => e.button === 1 && close(t.key)"
        >
          <svg viewBox="0 0 16 16"><path d="M3 4.5l3.5 3.5L3 11.5M8 12h5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" /></svg>
          <span>{{ t.title }}</span>
          <span class="x" :title="tr('Закрити')" @click.stop="close(t.key)">×</span>
        </button>
      </div>
      <span v-show="ui.panelView !== 'terminal'" class="grow" />
      <button v-show="ui.panelView === 'terminal'" class="btn ghost icon tiny" :title="tr('Новий термінал')" @click="create">
        <svg viewBox="0 0 16 16"><path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" /></svg>
      </button>
      <button class="btn ghost icon tiny" :title="tr('Сховати')" @click="ui.panelOpen = false">
        <svg viewBox="0 0 16 16"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" /></svg>
      </button>
    </header>
    <div v-if="ui.panelView === 'problems'" class="body problems-body">
      <ProblemsPanel />
    </div>
    <div v-show="ui.panelView === 'terminal'" class="body" :style="{ background: xtermTheme.background }">
      <div
        v-for="t in terms"
        v-show="t.key === active"
        :key="t.key"
        :ref="(el) => el && (t.el = el as HTMLElement)"
        class="xterm-host"
      />
    </div>
  </section>
</template>

<style scoped>
.panel {
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
}

header {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 2px;
  padding: 6px 6px 4px 8px;
}

.views {
  display: flex;
  flex: 0 0 auto;
  gap: 2px;
}

.view {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  height: 1.75rem;
  padding: 0 0.7rem;
  border: none;
  border-radius: 8px;
  background: none;
  color: var(--gray);
  font: inherit;
  font-size: 0.72rem;
  font-weight: 650;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  cursor: pointer;
}

.view:hover {
  color: var(--gray-light);
}

.view.on {
  color: var(--gray-light);
  box-shadow: inset 0 -2px 0 var(--gray-light);
  border-radius: 0;
}

.badge {
  min-width: 16px;
  padding: 0 5px;
  border-radius: var(--radius-pill);
  color: var(--color-bg-deep);
  font-size: 0.65rem;
  line-height: 16px;
  text-align: center;
  letter-spacing: 0;
}

.badge.err {
  background: var(--error-text);
}

.badge.warn {
  background: var(--git-modified);
}

.sep {
  flex: 0 0 1px;
  height: 1rem;
  margin: 0 6px;
  background: var(--glass-border);
}

.grow {
  flex: 1;
}

.tabs {
  display: flex;
  flex: 1;
  gap: 2px;
  min-width: 0;
  overflow-x: auto;
}

.tabs::-webkit-scrollbar {
  height: 0;
}

.tab {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 0.35rem;
  max-width: 220px;
  height: 1.75rem;
  padding: 0 0.3rem 0 0.6rem;
  border: none;
  border-radius: 8px;
  background: none;
  color: var(--gray);
  font: inherit;
  font-size: 0.8rem;
  cursor: pointer;
}

.tab span:not(.x) {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.tab svg {
  flex: 0 0 13px;
  width: 13px;
  height: 13px;
}

.tab:hover {
  background: var(--hover);
  color: var(--gray-light);
}

.tab.on {
  background: var(--thumb);
  box-shadow: var(--thumb-shadow);
  color: var(--gray-light);
}

.x {
  display: grid;
  place-items: center;
  width: 1.1rem;
  height: 1.1rem;
  border-radius: 5px;
  opacity: 0;
}

.tab:hover .x,
.tab.on .x {
  opacity: 0.8;
}

.x:hover {
  background: var(--hover-strong);
}

.btn.tiny {
  width: 1.75rem;
  height: 1.75rem;
}

.btn.tiny svg {
  width: 14px;
  height: 14px;
}

.body {
  position: relative;
  flex: 1;
  min-height: 0;
  margin: 0 6px 6px;
  border-radius: 10px;
  overflow: hidden;
}

.problems-body {
  margin: 0 0 4px;
}

.xterm-host {
  position: absolute;
  inset: 6px 4px 4px 10px;
}

.xterm-host :deep(.xterm-viewport) {
  background: transparent !important;
}
</style>

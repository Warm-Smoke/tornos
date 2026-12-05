<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { invoke } from "@tauri-apps/api/core";
import { getTauriVersion, getVersion } from "@tauri-apps/api/app";
import { openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import pkg from "../../../package.json";
import meta from "../../../meta.json";
import { t } from "../../i18n";
import { writeText } from "../../editor/clipboard";
import { lspState } from "../../editor/lsp";

interface AppInfo {
  os: string;
  arch: string;
  extensionsDir: string;
  dataDir: string;
  treeSitterAbi: number;
}

const version = ref(meta.version);
// THIRD_PARTY_LICENSES.md (~0.5 MB) is bundled into the app but loaded only when asked for
const licenses = ref<string | null>(null);
const licensesOpen = ref(false);
async function toggleLicenses() {
  licensesOpen.value = !licensesOpen.value;
  if (licensesOpen.value && licenses.value == null) {
    licenses.value = (await import("../../../THIRD_PARTY_LICENSES.md?raw")).default;
  }
}
const tauri = ref("—");
const info = ref<AppInfo | null>(null);
const copied = ref(false);

// dependency versions from package.json, without ^ and ~
const dep = (name: keyof typeof pkg.dependencies) => pkg.dependencies[name].replace(/^[\^~]/, "");

const rows = computed(() => [
  { label: t("Версія"), value: version.value },
  { label: "Tauri", value: tauri.value },
  { label: "Vue", value: dep("vue") },
  { label: "Monaco", value: dep("monaco-editor") },
  { label: "tree-sitter ABI", value: info.value ? String(info.value.treeSitterAbi) : "—" },
  { label: t("Система"), value: info.value ? `${info.value.os} · ${info.value.arch}` : "—" },
  {
    label: t("Мовні сервери"),
    value: lspState.servers.filter((s) => s.path).map((s) => s.name).join(", ") || t("не знайдено"),
  },
]);

const CREDITS: { name: string; what: string; url: string }[] = [
  { name: "Tauri", what: "вікно й міст до Rust", url: "https://tauri.app" },
  { name: "Vue", what: "інтерфейс", url: "https://vuejs.org" },
  { name: "Monaco Editor", what: "редактор коду з VS Code", url: "https://microsoft.github.io/monaco-editor/" },
  { name: "tree-sitter", what: "розбір і підсвітка коду", url: "https://tree-sitter.github.io" },
  { name: "Zed extensions", what: "граматики й теми", url: "https://zed.dev/extensions" },
  { name: "wasmtime", what: "запуск граматик у WebAssembly", url: "https://wasmtime.dev" },
  { name: "ripgrep", what: "пошук по проєкту", url: "https://github.com/BurntSushi/ripgrep" },
  { name: "xterm.js", what: "термінал", url: "https://xtermjs.org" },
  { name: "Material Icon Theme", what: "іконки файлів", url: "https://github.com/material-extensions/vscode-material-icon-theme" },
  { name: "Ubuntu Sans", what: "шрифт інтерфейсу", url: "https://design.ubuntu.com/font" },
];

async function copyInfo() {
  const text = [`Warm Smoke Tornos ${version.value}`, ...rows.value.slice(1).map((r) => `${r.label}: ${r.value}`)].join("\n");
  await writeText(text);
  copied.value = true;
  setTimeout(() => (copied.value = false), 1500);
}

onMounted(async () => {
  // outside Tauri (dev/mock.html) part of the data simply won't be there
  try {
    version.value = await getVersion();
    tauri.value = await getTauriVersion();
  } catch {
    /* mock */
  }
  try {
    info.value = await invoke<AppInfo>("app_info");
  } catch {
    /* mock */
  }
});
</script>

<template>
  <div class="about">
    <div class="hero">
      <svg class="logo" viewBox="0 0 24 24" aria-hidden="true">
        <rect x="3" y="15" width="18" height="4" rx="1.5" fill="currentColor" opacity="0.35" />
        <path d="M6 15V9.5a3 3 0 0 1 3-3h6a3 3 0 0 1 3 3V15" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
        <circle cx="12" cy="11" r="2" fill="currentColor" />
        <path d="M14.5 4c.8-.9 2.2-1 3-.2" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" opacity="0.55" />
      </svg>
      <div>
        <h2>Warm Smoke Tornos <span class="ver num">{{ version }}</span></h2>
        <p class="muted">{{ t("Власне IDE: як VSCode, але трохи інакше. Tornos (τόρνος) — грецькою «верстат».") }}</p>
      </div>
    </div>

    <dl class="glass table">
      <template v-for="r in rows" :key="r.label">
        <dt class="muted">{{ r.label }}</dt>
        <dd class="selectable">{{ r.value }}</dd>
      </template>
    </dl>
    <div class="actions">
      <button class="btn" @click="copyInfo">{{ copied ? t("Скопійовано") : t("Копіювати інформацію") }}</button>
      <button v-if="info" class="btn ghost" @click="revealItemInDir(info.extensionsDir)">{{ t("Тека розширень") }}</button>
    </div>
    <p v-if="info" class="paths muted">
      {{ t("Розширення:") }} <span class="mono selectable">{{ info.extensionsDir }}</span><br />
      {{ t("Дані програми:") }} <span class="mono selectable">{{ info.dataDir }}</span>
    </p>

    <h4>{{ t("Зроблено на") }}</h4>
    <ul class="credits">
      <li v-for="c in CREDITS" :key="c.name">
        <a href="#" @click.prevent="openUrl(c.url)">{{ c.name }}</a>
        <span class="muted"> — {{ t(c.what) }}</span>
      </li>
    </ul>

    <div class="actions">
      <button class="btn ghost" @click="toggleLicenses">
        {{ licensesOpen ? t("Сховати ліцензії") : t("Ліцензії сторонніх компонентів") }}
      </button>
    </div>
    <pre v-if="licensesOpen" class="licenses glass selectable">{{ licenses ?? "…" }}</pre>

    <p class="copy muted">© 2026 Warm Smoke · {{ t("Ліцензія") }}: Mozilla Public License 2.0</p>
  </div>
</template>

<style scoped>
.about {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  padding-top: 0.4rem;
}

.hero {
  display: flex;
  align-items: center;
  gap: 1rem;
}

.logo {
  flex: 0 0 64px;
  width: 64px;
  height: 64px;
  padding: 10px;
  border: 1px solid var(--glass-border);
  border-radius: 18px;
  background: var(--glass);
  color: var(--gray-light);
}

h2 {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  font-size: 1.4rem;
}

.ver {
  padding: 0.1rem 0.55rem;
  border: 1px solid var(--glass-border);
  border-radius: var(--radius-pill);
  background: var(--hover);
  font-size: 0.8rem;
  font-weight: 600;
}

.hero p {
  margin: 0.3rem 0 0;
  font-size: 0.88rem;
}

.table {
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: 0.45rem 1.5rem;
  margin: 0;
  padding: 0.9rem 1.1rem;
  font-size: 0.88rem;
}

dd {
  margin: 0;
  word-break: break-word;
}

.actions {
  display: flex;
  gap: 0.5rem;
}

.paths {
  margin: 0;
  font-size: 0.8rem;
  line-height: 1.7;
}

h4 {
  margin-top: 0.6rem;
  font-size: 0.8rem;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}

.credits {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 0.35rem 1.5rem;
  margin: 0;
  padding: 0;
  font-size: 0.86rem;
  list-style: none;
}

.credits a {
  color: var(--link);
  text-decoration: none;
}

.credits a:hover {
  text-decoration: underline;
}

.licenses {
  max-height: 60vh;
  margin: 0;
  padding: 0.9rem 1.1rem;
  overflow: auto;
  font-size: 0.74rem;
  line-height: 1.5;
  white-space: pre-wrap;
}

.copy {
  margin: 0.8rem 0 0;
  font-size: 0.78rem;
}
</style>

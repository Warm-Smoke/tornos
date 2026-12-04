<script setup lang="ts">
import { computed } from "vue";
import { DEFAULTS, resetSettings, settings, type Language } from "../../settings";
import { t } from "../../i18n";
import { useWorkspace, type SettingsSection } from "../../stores/workspace";
import { useThemes } from "../../stores/themes";
import { useUi } from "../../stores/ui";
import { useExtensions } from "../../stores/extensions";
import { CODE_SCHEMES, schemeById } from "../../editor/codeSchemes";
import SettingRow from "./SettingRow.vue";
import ToggleSwitch from "./ToggleSwitch.vue";
import SelectBox, { type SelectOption } from "../SelectBox.vue";
import KeybindingsEditor from "./KeybindingsEditor.vue";
import AboutSection from "./AboutSection.vue";

const ws = useWorkspace();
const themes = useThemes();
const ui = useUi();
const ext = useExtensions();

const sections: { id: SettingsSection; label: string; icon: string }[] = [
  { id: "general", label: "Загальні", icon: "M8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4" },
  { id: "appearance", label: "Вигляд", icon: "M8 14A6 6 0 1 1 8 2c3.3 0 6 2.2 6 5 0 1.7-1.3 3-3 3H9.5a1.5 1.5 0 0 0-1 2.6c.6.6.2 1.4-.5 1.4ZM4.5 8.5h.01M6 5.5h.01M10 5.5h.01" },
  { id: "editor", label: "Редактор", icon: "M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5M9 3l-2 10" },
  { id: "terminal", label: "Термінал", icon: "M3 4.5l3.5 3.5L3 11.5M8 12h5" },
  { id: "keys", label: "Гарячі клавіші", icon: "M2 4.5h12v7H2zM4.5 7h.01M7 7h.01M9.5 7h.01M5 9.5h6" },
  { id: "about", label: "Про програму", icon: "M8 14.5a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13ZM8 7.5v4M8 5h.01" },
];

const section = computed({
  get: () => ws.settingsSection,
  set: (v) => (ws.settingsSection = v),
});

// ───── скидання окремих полів ─────
type Group = "appearance" | "editor" | "terminal" | "files";
const isModified = (g: Group, k: string) =>
  JSON.stringify((settings[g] as Record<string, unknown>)[k]) !== JSON.stringify((DEFAULTS[g] as Record<string, unknown>)[k]);
const reset = (g: Group, k: string) => ((settings[g] as Record<string, unknown>)[k] = structuredClone((DEFAULTS[g] as Record<string, unknown>)[k]));

// ───── кольори фону: показуємо реальний колір, навіть якщо він від теми ─────
const cssVar = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
function toHex(color: string) {
  // <input type=color> розуміє лише #rrggbb
  const m = color.match(/^#([0-9a-f]{6})/i) ?? color.match(/^#([0-9a-f]{3})$/i);
  if (!m) return "#2c2c2c";
  return m[1].length === 3 ? `#${[...m[1]].map((c) => c + c).join("")}` : `#${m[1]}`;
}
const backgrounds = computed(() => {
  // залежність від теми, щоб перерахувати після її зміни
  void themes.shown;
  const a = settings.appearance;
  return [
    { key: "appBackground" as const, label: t("Фон програми"), hint: t("Під панелями"), value: a.appBackground ?? cssVar("--color-bg-deep") },
    { key: "sidebarBackground" as const, label: t("Фон лівої панелі"), hint: t("Файли, пошук, git, розширення"), value: a.sidebarBackground ?? cssVar("--color-bg-nav") },
    { key: "editorBackground" as const, label: t("Фон редактора"), hint: t("Код, вкладки, термінал"), value: a.editorBackground ?? themes.editorBackground },
  ];
});

// ───── прев'ю кольорів коду ─────
const previewScheme = computed(() => {
  const s = schemeById(settings.appearance.codeColors);
  return { tokens: s?.tokens ?? themes.shown.tokens, foreground: s?.foreground };
});
const SAMPLE: [string, string][][] = [
  [["keyword", "fn "], ["function", "greet"], ["punctuation", "("], ["parameter", "name"], ["punctuation", ": "], ["type", "&str"], ["punctuation", ") {"]],
  [["comment", "    // привітання"]],
  [["keyword", "    let "], ["variable", "n"], ["operator", " = "], ["number", "42"], ["punctuation", ";"]],
  [["macro", "    println!"], ["punctuation", "("], ["string", '"Hello, {}!'], ["escape", "\\n"], ["string", '"'], ["punctuation", ", "], ["variable", "name"], ["punctuation", ");"]],
  [["punctuation", "}"]],
];
const styleOf = (token: string) => {
  const s = previewScheme.value.tokens[token];
  return {
    color: s?.color ?? previewScheme.value.foreground,
    fontStyle: s?.italic ? "italic" : undefined,
    fontWeight: s?.bold ? 700 : undefined,
  };
};

// ───── варіанти для випадних списків ─────
const themeOptions = computed<SelectOption<string>[]>(() =>
  themes.all.map((th) => ({ value: th.id, label: th.name, detail: th.source === "built-in" ? t("вбудована") : th.source })),
);
const codeColorOptions = computed<SelectOption<string>[]>(() => [
  { value: "theme", label: t("Як у теми") },
  ...CODE_SCHEMES.map((s) => ({ value: s.id, label: s.name })),
]);
const scaleOptions = [80, 90, 100, 110, 125, 150].map((p) => ({ value: p, label: `${p}%` }));
const tabSizeOptions = [2, 4, 8].map((n) => ({ value: n, label: String(n) }));

const languages: { id: Language; label: string }[] = [
  { id: "uk", label: "Українська" },
  { id: "en", label: "English" },
];

function moreThemes() {
  ext.provides = "themes";
  ui.showView("extensions");
}
</script>

<template>
  <div class="settings">
    <nav class="nav">
      <h2>{{ t("Налаштування") }}</h2>
      <button
        v-for="s in sections"
        :key="s.id"
        class="nav-item"
        :class="{ on: section === s.id }"
        @click="section = s.id"
      >
        <svg viewBox="0 0 16 16"><path :d="s.icon" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" /></svg>
        {{ t(s.label) }}
      </button>
    </nav>

    <div class="content">
      <!-- ───── Загальні ───── -->
      <section v-if="section === 'general'">
        <h3>{{ t("Загальні") }}</h3>
        <SettingRow :label="t('Мова інтерфейсу')" hint="Language">
          <div class="segmented lang" role="tablist">
            <span class="segmented-thumb" :style="{ width: 'calc(50% - 4px)', transform: settings.language === 'en' ? 'translateX(100%)' : 'none' }" />
            <button
              v-for="l in languages"
              :key="l.id"
              class="segmented-btn"
              :aria-selected="settings.language === l.id"
              @click="settings.language = l.id"
            >
              {{ l.label }}
            </button>
          </div>
        </SettingRow>
        <SettingRow :label="t('Відкривати останню теку')" :hint="t('Під час запуску відкрити теку, з якою працював минулого разу')">
          <ToggleSwitch v-model="settings.restoreFolder" />
        </SettingRow>
        <SettingRow
          :label="t('Показувати приховані файли')"
          :hint="t('Файли й теки, що починаються з крапки (.env, .vscode)')"
          :modified="isModified('files', 'showHidden')"
          @reset="reset('files', 'showHidden')"
        >
          <ToggleSwitch v-model="settings.files.showHidden" />
        </SettingRow>
        <SettingRow :label="t('Скинути всі налаштування')" :hint="t('Мова, вигляд, редактор, термінал і гарячі клавіші — як після встановлення')">
          <button class="btn danger" @click="resetSettings()">{{ t("Скинути") }}</button>
        </SettingRow>
      </section>

      <!-- ───── Вигляд ───── -->
      <section v-else-if="section === 'appearance'">
        <h3>{{ t("Вигляд") }}</h3>
        <SettingRow :label="t('Тема інтерфейсу')" :hint="t('Кольори панелей і редактора. Більше тем — у розширеннях Zed')" :modified="isModified('appearance', 'theme')" @reset="reset('appearance', 'theme')">
          <SelectBox v-model="settings.appearance.theme" :options="themeOptions" />
          <button class="btn ghost" @click="moreThemes">{{ t("Більше тем") }}</button>
        </SettingRow>

        <SettingRow :label="t('Кольори коду')" :hint="t('Підсвітка синтаксису окремо від теми інтерфейсу')" :modified="isModified('appearance', 'codeColors')" @reset="reset('appearance', 'codeColors')">
          <SelectBox v-model="settings.appearance.codeColors" :options="codeColorOptions" />
        </SettingRow>
        <pre class="sample" :style="{ background: themes.editorBackground }"><code><template v-for="(line, i) in SAMPLE" :key="i"><span v-for="([tok, text], j) in line" :key="j" :style="styleOf(tok)">{{ text }}</span>
</template></code></pre>

        <SettingRow
          :label="t('Системна рамка вікна')"
          :hint="t('Рамка й кнопки вікна від системи замість своєї верхньої панелі')"
          :modified="isModified('appearance', 'nativeTitlebar')"
          @reset="reset('appearance', 'nativeTitlebar')"
        >
          <ToggleSwitch v-model="settings.appearance.nativeTitlebar" />
        </SettingRow>

        <SettingRow :label="t('Тінь панелей')" :hint="t('Світіння навколо плаваючих панелей')" :modified="isModified('appearance', 'panelShadow')" @reset="reset('appearance', 'panelShadow')">
          <ToggleSwitch v-model="settings.appearance.panelShadow" />
        </SettingRow>

        <SettingRow
          v-for="b in backgrounds"
          :key="b.key"
          :label="b.label"
          :hint="b.hint"
          :modified="settings.appearance[b.key] !== null"
          @reset="settings.appearance[b.key] = null"
        >
          <span class="mono muted small">{{ settings.appearance[b.key] ?? t("як у теми") }}</span>
          <input
            type="color"
            class="color"
            :value="toHex(b.value)"
            @input="settings.appearance[b.key] = ($event.target as HTMLInputElement).value"
          />
        </SettingRow>

        <SettingRow :label="t('Масштаб інтерфейсу')" :modified="isModified('appearance', 'uiScale')" @reset="reset('appearance', 'uiScale')">
          <SelectBox v-model="settings.appearance.uiScale" :options="scaleOptions" />
        </SettingRow>

        <SettingRow :label="t('Анімації')" :hint="t('Плавна поява панелей, повзунки, переходи')" :modified="isModified('appearance', 'animations')" @reset="reset('appearance', 'animations')">
          <ToggleSwitch v-model="settings.appearance.animations" />
        </SettingRow>
      </section>

      <!-- ───── Редактор ───── -->
      <section v-else-if="section === 'editor'">
        <h3>{{ t("Редактор") }}</h3>
        <SettingRow :label="t('Шрифт')" :hint="t('Назви через кому, як у CSS. Порожньо — шрифт з кіта')" :modified="isModified('editor', 'fontFamily')" @reset="reset('editor', 'fontFamily')">
          <input v-model.lazy="settings.editor.fontFamily" class="input wide" placeholder="JetBrains Mono, Fira Code" spellcheck="false" />
        </SettingRow>
        <SettingRow :label="t('Розмір шрифту')" :modified="isModified('editor', 'fontSize')" @reset="reset('editor', 'fontSize')">
          <input v-model.number="settings.editor.fontSize" type="number" min="8" max="40" class="input" />
        </SettingRow>
        <SettingRow :label="t('Висота рядка')" :hint="t('У пікселях')" :modified="isModified('editor', 'lineHeight')" @reset="reset('editor', 'lineHeight')">
          <input v-model.number="settings.editor.lineHeight" type="number" min="12" max="60" class="input" />
        </SettingRow>
        <SettingRow :label="t('Лігатури')" :hint="t('=> != === як один знак, якщо шрифт уміє')" :modified="isModified('editor', 'ligatures')" @reset="reset('editor', 'ligatures')">
          <ToggleSwitch v-model="settings.editor.ligatures" />
        </SettingRow>
        <SettingRow :label="t('Ширина табуляції')" :modified="isModified('editor', 'tabSize')" @reset="reset('editor', 'tabSize')">
          <SelectBox v-model="settings.editor.tabSize" :options="tabSizeOptions" />
        </SettingRow>
        <SettingRow :label="t('Пробіли замість табуляції')" :modified="isModified('editor', 'insertSpaces')" @reset="reset('editor', 'insertSpaces')">
          <ToggleSwitch v-model="settings.editor.insertSpaces" />
        </SettingRow>
        <SettingRow :label="t('Перенесення рядків')" :hint="t('Довгі рядки переносяться, а не прокручуються вбік')" :modified="isModified('editor', 'wordWrap')" @reset="reset('editor', 'wordWrap')">
          <ToggleSwitch v-model="settings.editor.wordWrap" />
        </SettingRow>
        <SettingRow :label="t('Номери рядків')" :modified="isModified('editor', 'lineNumbers')" @reset="reset('editor', 'lineNumbers')">
          <SelectBox v-model="settings.editor.lineNumbers" :options="[{ value: 'on', label: t('Звичайні') }, { value: 'relative', label: t('Відносні') }, { value: 'off', label: t('Сховати') }]" />
        </SettingRow>
        <SettingRow :label="t('Показувати пробіли')" :modified="isModified('editor', 'renderWhitespace')" @reset="reset('editor', 'renderWhitespace')">
          <SelectBox v-model="settings.editor.renderWhitespace" :options="[{ value: 'none', label: t('Ні') }, { value: 'boundary', label: t('Лише по краях і подвійні') }, { value: 'all', label: t('Усі') }]" />
        </SettingRow>
        <SettingRow :label="t('Мінікарта')" :hint="t('Зменшена копія файлу праворуч')" :modified="isModified('editor', 'minimap')" @reset="reset('editor', 'minimap')">
          <ToggleSwitch v-model="settings.editor.minimap" />
        </SettingRow>
        <SettingRow :label="t('Липкі заголовки')" :hint="t('Назва функції чи класу лишається вгорі, поки гортаєш його тіло')" :modified="isModified('editor', 'stickyScroll')" @reset="reset('editor', 'stickyScroll')">
          <ToggleSwitch v-model="settings.editor.stickyScroll" />
        </SettingRow>
        <SettingRow :label="t('Кольорові дужки')" :modified="isModified('editor', 'bracketPairs')" @reset="reset('editor', 'bracketPairs')">
          <ToggleSwitch v-model="settings.editor.bracketPairs" />
        </SettingRow>
        <SettingRow :label="t('Курсор')" :modified="isModified('editor', 'cursorStyle')" @reset="reset('editor', 'cursorStyle')">
          <SelectBox v-model="settings.editor.cursorStyle" :options="[{ value: 'line', label: t('Риска') }, { value: 'block', label: t('Блок') }, { value: 'underline', label: t('Підкреслення') }]" />
        </SettingRow>
        <SettingRow :label="t('Блимання курсора')" :modified="isModified('editor', 'cursorBlinking')" @reset="reset('editor', 'cursorBlinking')">
          <SelectBox v-model="settings.editor.cursorBlinking" :options="[{ value: 'smooth', label: t('Плавне') }, { value: 'blink', label: t('Звичайне') }, { value: 'phase', label: t('Згасання') }, { value: 'solid', label: t('Без блимання') }]" />
        </SettingRow>
        <SettingRow :label="t('Плавна прокрутка')" :modified="isModified('editor', 'smoothScrolling')" @reset="reset('editor', 'smoothScrolling')">
          <ToggleSwitch v-model="settings.editor.smoothScrolling" />
        </SettingRow>
        <SettingRow :label="t('Автозбереження')" :modified="isModified('editor', 'autoSave')" @reset="reset('editor', 'autoSave')">
          <SelectBox v-model="settings.editor.autoSave" :options="[{ value: 'off', label: t('Вимкнено') }, { value: 'afterDelay', label: t('Через секунду після зміни') }, { value: 'onFocusChange', label: t('При переході на іншу вкладку чи вікно') }]" />
        </SettingRow>
        <SettingRow :label="t('Форматувати при збереженні')" :hint="t('Через мовний сервер або вбудований форматер. Лише при Ctrl+S, не при автозбереженні')" :modified="isModified('editor', 'formatOnSave')" @reset="reset('editor', 'formatOnSave')">
          <ToggleSwitch v-model="settings.editor.formatOnSave" />
        </SettingRow>
      </section>

      <!-- ───── Термінал ───── -->
      <section v-else-if="section === 'terminal'">
        <h3>{{ t("Термінал") }}</h3>
        <SettingRow :label="t('Шел')" :hint="t('Береться зі змінної $SHELL, як у звичайному терміналі')">
          <span class="muted small">$SHELL</span>
        </SettingRow>
        <SettingRow :label="t('Розмір шрифту')" :modified="isModified('terminal', 'fontSize')" @reset="reset('terminal', 'fontSize')">
          <input v-model.number="settings.terminal.fontSize" type="number" min="8" max="32" class="input" />
        </SettingRow>
        <SettingRow :label="t('Курсор')" :modified="isModified('terminal', 'cursorStyle')" @reset="reset('terminal', 'cursorStyle')">
          <SelectBox v-model="settings.terminal.cursorStyle" :options="[{ value: 'bar', label: t('Риска') }, { value: 'block', label: t('Блок') }, { value: 'underline', label: t('Підкреслення') }]" />
        </SettingRow>
        <SettingRow :label="t('Блимання курсора')" :modified="isModified('terminal', 'cursorBlink')" @reset="reset('terminal', 'cursorBlink')">
          <ToggleSwitch v-model="settings.terminal.cursorBlink" />
        </SettingRow>
      </section>

      <!-- ───── Гарячі клавіші ───── -->
      <section v-else-if="section === 'keys'">
        <h3>{{ t("Гарячі клавіші") }}</h3>
        <p class="muted intro">
          {{ t("Наведи на рядок: «+» — додати комбінацію, «×» на клавіші — прибрати, «↺» — повернути як було. Акорди (Ctrl+K, потім Ctrl+T) теж можна: натисни дві комбінації поспіль.") }}
        </p>
        <KeybindingsEditor />
      </section>

      <!-- ───── Про програму ───── -->
      <section v-else-if="section === 'about'">
        <h3>{{ t("Про програму") }}</h3>
        <AboutSection />
      </section>
    </div>
  </div>
</template>

<style scoped>
.settings {
  display: flex;
  flex: 1;
  min-height: 0;
}

.nav {
  display: flex;
  flex: 0 0 200px;
  flex-direction: column;
  gap: 2px;
  padding: 1.2rem 0.6rem;
  border-right: 1px solid var(--glass-border);
}

.nav h2 {
  margin: 0 0 0.8rem 0.6rem;
  font-size: 1.1rem;
}

.nav-item {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  height: 2.2rem;
  padding: 0 0.7rem;
  border: none;
  border-radius: var(--radius-sm);
  background: none;
  color: var(--gray);
  font: inherit;
  font-size: 0.9rem;
  text-align: left;
  cursor: pointer;
  transition:
    background-color 0.15s ease,
    color 0.15s ease;
}

.nav-item svg {
  flex: 0 0 16px;
  width: 16px;
  height: 16px;
}

.nav-item:hover {
  background: var(--hover);
  color: var(--gray-light);
}

.nav-item.on {
  background: var(--thumb);
  box-shadow: var(--thumb-shadow);
  color: var(--gray-light);
}

.content {
  flex: 1;
  min-width: 0;
  padding: 1.2rem 2rem 2rem;
  overflow: auto;
}

section {
  max-width: 760px;
}

h3 {
  margin-bottom: 0.4rem;
  font-size: 1.25rem;
}

.intro {
  margin: 0.2rem 0 1rem;
  font-size: 0.85rem;
  line-height: 1.5;
}

.lang .segmented-btn {
  min-width: 110px;
  padding: 0.4rem 1rem;
}

.wide {
  width: 16rem;
}

.small {
  font-size: 0.78rem;
}

.color {
  width: 2.4rem;
  height: 2rem;
  padding: 2px;
  border: 1px solid var(--glass-border);
  border-radius: 8px;
  background: transparent;
  cursor: pointer;
}

.sample {
  margin: 0.2rem 0 0.4rem;
  padding: 0.9rem 1.1rem;
  border: 1px solid var(--glass-border);
  border-radius: var(--radius-sm);
  font-family: var(--font-mono);
  font-size: 0.85rem;
  line-height: 1.55;
  overflow-x: auto;
}
</style>

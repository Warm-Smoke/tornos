// Іконки файлів і папок з Material Icon Theme (MIT): та сама логіка вибору, що й у VSCode.
import manifest from "material-icon-theme/dist/material-icons.json";
import { monaco } from "./monaco";

// усі svg як URL; Vite копіює їх у збірку
const svgs = import.meta.glob("../../node_modules/material-icon-theme/icons/*.svg", {
  query: "?url",
  import: "default",
  eager: true,
}) as Record<string, string>;

const urlByIcon = new Map<string, string>();
for (const [path, url] of Object.entries(svgs)) {
  urlByIcon.set(path.slice(path.lastIndexOf("/") + 1, -4), url);
}

type Dict = Record<string, string>;
const m = manifest as unknown as {
  file: string;
  folder: string;
  folderExpanded: string;
  fileExtensions: Dict;
  fileNames: Dict;
  folderNames: Dict;
  folderNamesExpanded: Dict;
  languageIds: Dict;
  iconDefinitions: Record<string, { iconPath: string }>;
};

/** id іконки з маніфесту → URL svg */
function url(iconId: string | undefined) {
  if (!iconId) return undefined;
  const file = m.iconDefinitions[iconId]?.iconPath;
  return file ? urlByIcon.get(file.slice(file.lastIndexOf("/") + 1, -4)) : undefined;
}

/** мова Monaco за розширенням — для файлів, які маніфест знає лише через languageIds (ts, rs…) */
function languageIdFor(name: string) {
  const lower = name.toLowerCase();
  return monaco.languages
    .getLanguages()
    .find((l) => l.extensions?.some((e) => lower.endsWith(e.toLowerCase())) || l.filenames?.includes(name))?.id;
}

const cache = new Map<string, string>();

export function fileIcon(name: string): string {
  const hit = cache.get(name);
  if (hit) return hit;

  const lower = name.toLowerCase();
  let icon = url(m.fileNames[lower]);

  // "a.test.ts" → пробуємо "test.ts", потім "ts"
  for (let i = lower.indexOf("."); !icon && i >= 0; i = lower.indexOf(".", i + 1)) {
    icon = url(m.fileExtensions[lower.slice(i + 1)]);
  }
  if (!icon) {
    const lang = languageIdFor(name);
    icon = url(lang ? m.languageIds[lang] : undefined);
  }
  icon ??= url(m.file)!;
  cache.set(name, icon);
  return icon;
}

export function folderIcon(name: string, open: boolean): string {
  const lower = name.toLowerCase();
  return (
    (open ? url(m.folderNamesExpanded[lower]) : url(m.folderNames[lower])) ??
    url(open ? m.folderExpanded : m.folder)!
  );
}

/** Після встановлення мови з розширення файли можуть отримати кращу іконку. */
export function clearIconCache() {
  cache.clear();
}

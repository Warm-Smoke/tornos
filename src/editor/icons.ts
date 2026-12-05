// File and folder icons from Material Icon Theme (MIT): the same matching logic as in VS Code.
import manifest from "material-icon-theme/dist/material-icons.json";
import { monaco } from "./monaco";

// all svgs as URLs; Vite copies them into the build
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

/** icon id from the manifest → svg URL */
function url(iconId: string | undefined) {
  if (!iconId) return undefined;
  const file = m.iconDefinitions[iconId]?.iconPath;
  return file ? urlByIcon.get(file.slice(file.lastIndexOf("/") + 1, -4)) : undefined;
}

/** Monaco language by extension — for files the manifest knows only through languageIds (ts, rs…) */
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

  // "a.test.ts" → try "test.ts", then "ts"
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

/** After a language is installed from an extension, files may get a better icon. */
export function clearIconCache() {
  cache.clear();
}

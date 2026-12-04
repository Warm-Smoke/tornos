// Переклад інтерфейсу. Ключ — сам український текст (як gettext): код лишається читабельним,
// а для англійської є словник EN. Немає перекладу — показуємо українське.
// t() читає reactive settings.language, тож шаблони перемальовуються при зміні мови.
import { settings } from "./settings";
import { EN } from "./i18n.en";

export function t(text: string, params?: Record<string, string | number>): string {
  let out = settings.language === "en" ? (EN[text] ?? text) : text;
  if (params) for (const [k, v] of Object.entries(params)) out = out.split(`{${k}}`).join(String(v));
  return out;
}

/**
 * Множина: plural(n, ["файл", "файли", "файлів"], ["file", "files"]).
 * Українська має три форми (1 файл, 2 файли, 5 файлів), англійська — дві.
 */
export function plural(n: number, uk: [string, string, string], en: [string, string]): string {
  if (settings.language === "en") return n === 1 ? en[0] : en[1];
  const d = n % 10;
  const dd = n % 100;
  if (d === 1 && dd !== 11) return uk[0];
  if (d >= 2 && d <= 4 && (dd < 12 || dd > 14)) return uk[1];
  return uk[2];
}

export const locale = () => (settings.language === "en" ? "en-US" : "uk-UA");

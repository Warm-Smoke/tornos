// Які гарячі клавіші програма забирає собі, навіть коли фокус у терміналі.
// Список команд — IN_TERMINAL у keybindings.ts; решту (Ctrl+W, Ctrl+B…) отримує шел.
import { match } from "./keybindings";

export function isAppShortcut(e: KeyboardEvent): boolean {
  return match(e, null, true).result.kind === "command";
}

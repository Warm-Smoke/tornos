// Which keybindings the app keeps for itself even when the terminal has focus.
// The command list is IN_TERMINAL in keybindings.ts; the shell gets the rest (Ctrl+W, Ctrl+B…).
import { match } from "./keybindings";

export function isAppShortcut(e: KeyboardEvent): boolean {
  return match(e, null, true).result.kind === "command";
}

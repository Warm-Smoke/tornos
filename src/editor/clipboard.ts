// Clipboard. navigator.clipboard works in the Tauri webview (localhost and tauri:// are secure origins).
export async function writeText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch (e) {
    console.error("[clipboard]", e);
  }
}

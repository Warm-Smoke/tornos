// Буфер обміну. navigator.clipboard у вебв'ю Tauri працює (localhost і tauri:// — безпечні адреси).
export async function writeText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch (e) {
    console.error("[clipboard]", e);
  }
}

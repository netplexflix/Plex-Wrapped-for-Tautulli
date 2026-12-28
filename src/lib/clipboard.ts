/**
 * Copies text to the clipboard; resolves to false when the browser refuses. Browsers only offer
 * navigator.clipboard on HTTPS and localhost, and the admin panel is often opened on http://<LAN IP>:2025.
 */
export const copyText = async (text: string): Promise<boolean> => {
  if (navigator.clipboard) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // not allowed: try the old way
    }
  }

  const previousFocus = document.activeElement as HTMLElement | null;
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.readOnly = true;
  Object.assign(textarea.style, { position: "fixed", top: "0", left: "0", opacity: "0", fontSize: "16px" });
  // Inside the open dialog: it takes the focus back from anything outside it, and then nothing is selected
  const dialogs = document.querySelectorAll('[role="dialog"]');
  (dialogs[dialogs.length - 1] ?? document.body).appendChild(textarea);
  try {
    textarea.focus({ preventScroll: true });
    textarea.setSelectionRange(0, text.length);
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    previousFocus?.focus?.({ preventScroll: true });
    textarea.remove();
  }
};

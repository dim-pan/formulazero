import { notice } from './notice';

/** Copies text; if the clipboard is unavailable, shows it in a selected read-only field after `btn` to copy by hand. */
export async function copyLink(text: string, btn: HTMLElement, label: HTMLElement, done = 'Link copied'): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    label.textContent = done;
    return true;
  } catch {
    let field = btn.nextElementSibling as HTMLInputElement | null;
    if (!field?.classList.contains('copy-fallback')) {
      field = document.createElement('input');
      field.className = 'copy-fallback';
      field.readOnly = true;
      btn.after(field);
    }
    field.value = text;
    field.focus();
    field.select();
    field.setSelectionRange(0, text.length); // iOS ignores select() on read-only fields
    label.textContent = 'Copy it below';
    return false;
  }
}

/** Copies text; if the clipboard is unavailable, shows it in a message to copy by hand. For screens that redraw. */
export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { notice('Copy it below', text); return false; }
}

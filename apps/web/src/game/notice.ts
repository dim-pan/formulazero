// A short message over any screen, gone after a few seconds. With `text`, it shows that text selected, to copy by hand.
let box: HTMLElement | null = null, timer = 0;

export function notice(msg: string, text?: string): void {
  if (!box) {
    box = document.createElement('div');
    box.className = 'notice';
    box.setAttribute('role', 'status');
    // Typing in the field must not drive the car or move the menu.
    box.addEventListener('keydown', (e) => { if (e.key !== 'Escape') e.stopPropagation(); });
    document.body.appendChild(box);
  }
  box.textContent = msg;
  box.hidden = false;
  if (text !== undefined) {
    const field = document.createElement('input');
    field.className = 'copy-fallback';
    field.readOnly = true;
    field.value = text;
    box.append(field);
    field.focus();
    field.setSelectionRange(0, text.length);
  }
  clearTimeout(timer);
  timer = window.setTimeout(() => { box!.hidden = true; }, text === undefined ? 6000 : 15_000);
}

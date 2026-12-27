// A dropdown in the game's style: a pill that opens a list of options (a bottom sheet on phones, see .sheet in style.css).
// Markup from `dropdown`, behaviour from `bindDropdowns`.

/** `short`: what the closed button shows instead of the label ("EN" for "English"). */
export interface DropOption { value: string; label: string; icon?: string; short?: string }

const optionHtml = (o: DropOption) => `${o.icon ?? ''}<span>${o.label}</span>`;
const buttonHtml = (o: DropOption, lead = '') => `${lead ? `<i class="dd-lead">${lead}</i>` : ''}${o.icon ?? ''}<span>${o.short ?? o.label}</span><i class="dd-caret"></i>`;

/** A closed dropdown named `name` showing `value`. */
export const dropdown = (name: string, aria: string, options: DropOption[], value: string, lead = ''): string => {
  const cur = options.find((o) => o.value === value) ?? options[0];
  return `<div class="dd" data-dd="${name}">
    <button type="button" class="dd-btn" aria-haspopup="listbox" aria-expanded="false" aria-label="${aria}">${buttonHtml(cur, lead)}</button>
    <div class="dd-menu sheet" role="listbox" aria-label="${aria}"><b class="sheet-title" aria-hidden="true">${aria}</b>${options.map((o) =>
      `<button type="button" class="dd-opt${o.value === cur.value ? ' on' : ''}" role="option" aria-selected="${o.value === cur.value}" data-value="${o.value}"${o.short ? ` data-short="${o.short}"` : ''}>${optionHtml(o)}</button>`).join('')}</div>
  </div>`;
};

/** Shows `value` in the dropdown `name` under `root`, without firing a pick. */
export const setDropdown = (root: ParentNode, name: string, value: string) => {
  const dd = root.querySelector<HTMLElement>(`.dd[data-dd="${name}"]`);
  if (!dd) return;
  let shown: HTMLElement | null = null;
  for (const o of dd.querySelectorAll<HTMLElement>('.dd-opt')) {
    const on = o.dataset.value === value;
    o.classList.toggle('on', on);
    o.setAttribute('aria-selected', String(on));
    if (on) shown = o;
  }
  const s = shown as HTMLElement | null;
  const lead = dd.querySelector('.dd-lead')?.outerHTML ?? '';
  if (s) dd.querySelector('.dd-btn')!.innerHTML = `${lead}${s.innerHTML.replace(/<span>.*<\/span>/, `<span>${s.dataset.short ?? s.querySelector('span')!.innerHTML}</span>`)}<i class="dd-caret"></i>`;
};

/** True while any dropdown is open (it takes the arrow keys and Escape). */
export const dropdownOpen = () => !!document.querySelector('.dd.open');

/** Wires every dropdown under `root`: click to open, pick or click outside to close, arrows and Escape while open. */
export function bindDropdowns(root: HTMLElement, onPick: (name: string, value: string) => void): () => void {
  const close = (dd: Element | null, focus = false) => {
    if (!dd) return;
    dd.classList.remove('open');
    const btn = dd.querySelector<HTMLElement>('.dd-btn')!;
    btn.setAttribute('aria-expanded', 'false');
    if (focus) btn.focus();
  };
  const open = (dd: HTMLElement) => {
    for (const o of root.querySelectorAll('.dd.open')) if (o !== dd) close(o);
    dd.classList.add('open');
    dd.querySelector('.dd-btn')!.setAttribute('aria-expanded', 'true');
    (dd.querySelector<HTMLElement>('.dd-opt.on') ?? dd.querySelector<HTMLElement>('.dd-opt'))?.focus();
  };
  const onClick = (e: MouseEvent) => {
    const t = e.target as HTMLElement, dd = t.closest<HTMLElement>('.dd');
    for (const o of root.querySelectorAll('.dd.open')) if (o !== dd) close(o);
    if (!dd || !root.contains(dd)) return;
    e.stopPropagation();
    const opt = t.closest<HTMLElement>('.dd-opt');
    if (opt) {
      close(dd, true);
      if (!opt.classList.contains('on')) { setDropdown(root, dd.dataset.dd!, opt.dataset.value!); onPick(dd.dataset.dd!, opt.dataset.value!); }
    } else if (t.closest('.dd-btn')) {
      if (dd.classList.contains('open')) close(dd); else open(dd);
    } else if (!t.closest('.dd-menu')) close(dd); // the phone sheet's backdrop
  };
  const onKey = (e: KeyboardEvent) => {
    const dd = root.querySelector<HTMLElement>('.dd.open');
    if (!dd) return;
    const opts = [...dd.querySelectorAll<HTMLElement>('.dd-opt')], i = opts.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'Escape' || e.key === 'Backspace' || e.key === 'Tab') close(dd, e.key !== 'Tab');
    else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') opts[(i + 1) % opts.length].focus();
    else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') opts[(i - 1 + opts.length) % opts.length].focus();
    else return; // Enter and Space press the focused option natively
    if (e.key !== 'Tab') e.preventDefault();
    e.stopImmediatePropagation();
  };
  const onDocClick = (e: MouseEvent) => { if (!root.contains(e.target as Node)) for (const o of root.querySelectorAll('.dd.open')) close(o); };
  root.addEventListener('click', onClick, true);
  addEventListener('keydown', onKey, true);
  document.addEventListener('click', onDocClick);
  return () => { root.removeEventListener('click', onClick, true); removeEventListener('keydown', onKey, true); document.removeEventListener('click', onDocClick); };
}

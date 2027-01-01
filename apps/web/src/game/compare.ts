// The Compare button at the top of a time trial: it sends out a see-through copy of your best lap (bestGhost.ts), with a line under it
// saying which lap that is.
import { ICONS } from './icons';

export class CompareButton {
  readonly el = document.createElement('div');
  private button: HTMLButtonElement;
  private line: HTMLElement;

  /** `key`: the key that does the same, shown in the button ('' for none). */
  constructor(onClick: () => void, key: string) {
    this.el.className = 'compare';
    this.el.innerHTML = `<button type="button" aria-label="Compare" aria-pressed="false" title="Race a see-through copy of your best lap">${ICONS.ghost}<span>Compare</span><kbd></kbd></button>
      <div class="compare-note" role="status" hidden></div>`;
    this.button = this.el.querySelector('button')!;
    this.line = this.el.querySelector('.compare-note')!;
    this.button.addEventListener('click', () => { this.button.blur(); onClick(); }); // blur: Space and Enter keep driving
    this.key = key;
  }

  set key(label: string) { this.el.querySelector('kbd')!.textContent = label; }

  /** `note`: the line under the button (null: none). */
  show(on: boolean, note: string | null) {
    this.button.setAttribute('aria-pressed', String(on));
    this.line.hidden = !note;
    if (note) this.line.textContent = note;
  }
}

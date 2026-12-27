// UI language. Chinese players get the menus and game screens in Simplified Chinese: the page's English text is swapped
// as it renders (text nodes and a few attributes), from the dictionary in i18n.zh.ts. English pages are left alone.
import { ZH, ZH_PATTERNS } from './i18n.zh';

export type Lang = 'en' | 'zh';
const STORE_KEY = 'fz.lang';
const ATTRS = ['title', 'aria-label', 'placeholder', 'data-tip'] as const; // data-tip: CSS tooltips

/** ?lang= wins, then the player's choice, then the browser's first language. */
export function pickLang(q: URLSearchParams, saved: string | null, langs: readonly string[]): Lang {
  const want = q.get('lang') ?? saved;
  if (want === 'en' || want === 'zh') return want;
  return /^zh\b/i.test(langs[0] ?? '') ? 'zh' : 'en';
}

const saved = (): string | null => { try { return localStorage.getItem(STORE_KEY); } catch { return null; } };
const save = (l: Lang): void => { try { localStorage.setItem(STORE_KEY, l); } catch { /* private mode */ } };
const browser = typeof location !== 'undefined'; // tests run without a page
export const lang: Lang = browser ? pickLang(new URLSearchParams(location.search), saved(), navigator.languages ?? [navigator.language]) : 'en';
// A ?lang= link is kept, so links inside the game (home, rooms) stay in that language.
if (browser) { const q = new URLSearchParams(location.search).get('lang'); if (q === lang) save(lang); }

/** Saves the choice and reloads, so every screen is drawn in the new language. */
export function setLang(l: Lang): void {
  save(l);
  const u = new URL(location.href);
  u.searchParams.delete('lang');
  location.replace(u);
}

/** English to Chinese: exact text, then patterns, then each part of "a · b" on its own. Unknown text comes back as is. */
export function toZh(s: string): string {
  const exact = ZH.get(s);
  if (exact !== undefined) return exact;
  for (const [re, to] of ZH_PATTERNS) {
    const m = s.match(re);
    if (m) return typeof to === 'string' ? s.replace(re, to) : to(...m.slice(1).map(toZh));
  }
  if (s.includes(' · ')) return s.split(' · ').map(toZh).join(' · ');
  return s;
}

/** One string in the current language (English if there is no translation). */
export const tr = (s: string): string => (lang === 'en' ? s : toZh(s));

/** Strings seen with no translation (?i18n=missing), to fill in the dictionary. */
const missing = browser && new URLSearchParams(location.search).get('i18n') === 'missing' ? new Set<string>() : null;
if (missing) (window as unknown as { i18nMissing: Set<string> }).i18nMissing = missing;

const LETTERS = /[A-Za-z]{2}/;
const HAN = /[\u4e00-\u9fff]/; // already translated
/** Cheap first look: text worth translating at all. */
const wordy = (s: string): boolean => LETTERS.test(s) && !HAN.test(s);
function swap(s: string): string | null {
  const core = s.trim();
  if (!core || !wordy(core)) return null;
  const to = tr(core);
  if (to === core) { missing?.add(core); return null; }
  return s.replace(core, () => to); // a function, so $ in names is kept as is
}

function attrs(el: Element): void {
  for (const a of ATTRS) {
    const v = el.getAttribute(a);
    const to = v && swap(v);
    if (to) el.setAttribute(a, to);
  }
}

// Player names (<bdi>, .nm) stay as typed.
const SKIP = 'script, style, noscript, canvas, svg, code, kbd, bdi, [data-no-i18n], .nm';
function translate(node: Node, checked = false): void {
  if (node.nodeType === Node.TEXT_NODE) {
    const v = node.nodeValue ?? '';
    if (!wordy(v)) return; // most HUD writes are numbers: done before the DOM walk
    const p = node.parentElement;
    if (!p || p.closest(SKIP)) return;
    const to = swap(v);
    if (to !== null) node.nodeValue = to;
    return;
  }
  if (!(node instanceof Element) || (checked ? node.matches(SKIP) : node.closest(SKIP))) return;
  attrs(node);
  if (node instanceof HTMLInputElement && (node.type === 'button' || node.type === 'submit')) {
    const to = swap(node.value);
    if (to) node.value = to;
  }
  for (let c = node.firstChild; c; c = c.nextSibling) translate(c, true); // the parent was checked
}

/** Starts translating the page (Chinese only): what is there now and everything drawn later. */
export function startI18n(): void {
  document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
  if (lang === 'en') return;
  translate(document.body);
  const title = swap(document.title);
  if (title) document.title = title;
  new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === 'characterData') translate(r.target);
      else if (r.type === 'attributes') { if (r.target instanceof Element && !r.target.closest(SKIP)) attrs(r.target); }
      else r.addedNodes.forEach((n) => translate(n));
    }
  }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: [...ATTRS] });
}

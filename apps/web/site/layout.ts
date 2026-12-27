// Shared page shell for the info pages: head, header, footer and structured data. No imports from the game,
// so vite.config.ts can load this to list the pages.
export const SITE = 'https://playformula0.com';

export type Lang = 'en' | 'zh';
export const HTML_LANG: Record<Lang, string> = { en: 'en', zh: 'zh-CN' };
/** URL prefix per language ('' for English). */
export const PREFIX: Record<Lang, string> = { en: '', zh: '/zh' };
/** The game, opened in the page's language. */
export const GAME: Record<Lang, string> = { en: '/', zh: '/?lang=zh' };

export interface Page {
  /** URL path with a trailing slash, e.g. /tracks/brianza-park/. */
  path: string;
  lang: Lang;
  title: string;
  description: string;
  /** Main content, inside <main>. */
  body: string;
  /** Social preview image path. */
  image?: string;
  /** Breadcrumb trail after the home page: [name, path]. */
  crumbs: [string, string][];
  /** Extra JSON-LD nodes. */
  graph?: object[];
  /** Same page in other languages: lang -> path. */
  alternates?: Partial<Record<Lang, string>>;
  /** Client scripts to load (paths under /src/site/). */
  scripts?: string[];
}

interface Ui { tracks: string; howTo: string; board: string; guides: string; play: string; foot: string; privacy: string; terms: string;
  press: string; updates: string; rankings: string; fairPlay: string; home: string; languages: string }
export const UI: Record<Lang, Ui> = {
  en: { tracks: 'Tracks', howTo: 'How to play', board: 'Leaderboard', guides: 'Guides', play: 'Play free', privacy: 'Privacy', terms: 'Terms',
    press: 'Press kit', updates: 'Updates', rankings: 'Rankings', fairPlay: 'Fair play', home: 'Home', languages: 'Language',
    foot: 'FormulaZero is a free browser racing game by <a href="https://x.com/builtbydimi" rel="noopener">@builtbydimi</a>. Not affiliated with any racing series, team or circuit.' },
  zh: { tracks: '赛道', howTo: '玩法', board: '排行榜', guides: '攻略', play: '免费开玩', privacy: '隐私', terms: '条款',
    press: '媒体资料', updates: '更新', rankings: '排名', fairPlay: '公平竞赛', home: '首页', languages: '语言',
    foot: 'FormulaZero 是一款免费的浏览器赛车游戏，由 <a href="https://x.com/builtbydimi" rel="noopener">@builtbydimi</a> 制作。与任何赛事、车队或赛道均无关联。' },
};
const LANG_NAME: Record<Lang, string> = { en: 'English', zh: '中文' };

export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function nav(lang: Lang): string {
  const u = UI[lang], p = PREFIX[lang];
  if (lang !== 'en') return `<a href="${p}/tracks/">${u.tracks}</a><a href="${p}/how-to-play/">${u.howTo}</a><a href="/leaderboard/">${u.board}</a>`;
  return `<a href="/tracks/">${u.tracks}</a><a href="/how-to-play/">${u.howTo}</a><a href="/guides/">${u.guides}</a><a href="/leaderboard/">${u.board}</a>`;
}

function footer(page: Page): string {
  const u = UI.en, l = UI[page.lang];
  const langs = page.alternates
    ? `<p class="langs">${l.languages}: ${(Object.keys(LANG_NAME) as Lang[]).map((k) => {
      const href = k === page.lang ? page.path : page.alternates?.[k];
      return href ? (k === page.lang ? `<b>${LANG_NAME[k]}</b>` : `<a href="${href}" hreflang="${HTML_LANG[k]}">${LANG_NAME[k]}</a>`) : '';
    }).filter(Boolean).join(' &middot; ')}</p>` : '';
  return `<footer class="foot">
  <nav><a href="${GAME[page.lang]}">${l.play}</a><a href="${PREFIX[page.lang]}/tracks/">${l.tracks}</a><a href="${PREFIX[page.lang]}/how-to-play/">${l.howTo}</a><a href="/guides/">${u.guides}</a><a href="/leaderboard/">${l.board}</a><a href="/rankings/">${u.rankings}</a><a href="/updates/">${u.updates}</a><a href="/press/">${u.press}</a><a href="/fair-play/">${u.fairPlay}</a><a href="/terms/">${u.terms}</a><a href="/privacy.html">${u.privacy}</a></nav>
  ${langs}
  <p>${l.foot}</p>
</footer>`;
}

export function render(page: Page): string {
  const url = SITE + page.path;
  const image = SITE + (page.image ?? '/og-image.jpg');
  const home = UI[page.lang].home;
  const crumbs = [[home, `${PREFIX[page.lang]}/`], ...page.crumbs].map(([name, p], i) =>
    ({ '@type': 'ListItem', position: i + 1, name, item: SITE + p }));
  const ld = { '@context': 'https://schema.org', '@graph': [
    { '@type': 'WebPage', '@id': `${url}#page`, url, name: page.title, description: page.description, inLanguage: HTML_LANG[page.lang],
      isPartOf: { '@id': `${SITE}/#website` }, about: { '@id': `${SITE}/#game` } },
    { '@type': 'BreadcrumbList', itemListElement: crumbs },
    ...(page.graph ?? []),
  ] };
  const alts = page.alternates ? Object.entries({ ...page.alternates, [page.lang]: page.path }).map(([l, p]) =>
    `<link rel="alternate" hreflang="${HTML_LANG[l as Lang]}" href="${SITE}${p}" />`).join('\n') +
    (page.alternates.en || page.lang === 'en' ? `\n<link rel="alternate" hreflang="x-default" href="${SITE}${page.lang === 'en' ? page.path : page.alternates.en}" />` : '') : '';
  const scripts = (page.scripts ?? []).map((s) => `<script type="module" src="/src/site/${s}"></script>\n`).join('') +
    (page.body.includes('twitter-tweet') ? X_WIDGETS : '');
  return `<!doctype html>
<html lang="${HTML_LANG[page.lang]}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${esc(page.title)}</title>
<meta name="description" content="${esc(page.description)}" />
<meta name="theme-color" content="#0a0d12" />
<link rel="canonical" href="${url}" />
${alts ? `${alts}\n` : ''}<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png" />
<link rel="apple-touch-icon" href="/apple-touch-icon.png" />
<meta property="og:type" content="website" />
<meta property="og:site_name" content="FormulaZero" />
<meta property="og:url" content="${url}" />
<meta property="og:title" content="${esc(page.title)}" />
<meta property="og:description" content="${esc(page.description)}" />
<meta property="og:image" content="${image}" />
<meta name="twitter:card" content="summary_large_image" />
<link rel="stylesheet" href="/fonts/saira.css" />
<link rel="stylesheet" href="/src/site/site.css" />
<script type="application/ld+json">
${JSON.stringify(ld, null, 2)}
</script>
</head>
<body>
<header class="top">
  <a class="brand" href="/"><img src="/logo.svg" width="79" height="36" alt="FormulaZero" /></a>
  <nav>${nav(page.lang)}</nav>
  <a class="cta small" href="${GAME[page.lang]}">${UI[page.lang].play}</a>
</header>
<main class="wrap">
${page.body.trim()}
</main>
${footer(page)}
${scripts}</body>
</html>
`;
}

/** A live top-10 box for one track, filled in by board.ts. */
export function boardBox(id: string, heading: string, loading: string, cta: string, headingHref?: string, lang: Lang = 'en'): string {
  return `<section class="board" data-board="${id}" data-count="10" aria-live="polite">
    <h2>${headingHref ? `<a href="${headingHref}">${heading}</a>` : heading}</h2>
    <ol class="rows"><li class="muted">${loading}</li></ol>
    <a class="more" href="/?map=${id}&amp;mode=trial${lang === 'zh' ? '&amp;lang=zh' : ''}">${cta}</a>
  </section>`;
}

export const list = (items: string[], cls = 'points') => `<ul class="${cls}">${items.map((x) => `<li>${x}</li>`).join('')}</ul>`;
export const faqLd = (faq: [string, string][]) => ({ '@type': 'FAQPage', mainEntity: faq.map(([q, a]) =>
  ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a.replace(/<[^>]+>/g, '') } })) });
export const faqHtml = (faq: [string, string][]) => faq.map(([q, a]) => `<details><summary>${q}</summary><p>${a}</p></details>`).join('\n    ');

export interface Video { file: string; name: string; post?: string }
/** Trailers as X posts, with a poster frame each in public/press/ for the no-script fallback. */
export const VIDEOS: Record<string, Video> = {
  trailer: { file: 'trailer', name: 'FormulaZero launch trailer', post: 'https://x.com/builtbydimi/status/2118790754327781749' },
  multiplayer: { file: 'multiplayer', name: 'FormulaZero multiplayer trailer', post: 'https://x.com/builtbydimi/status/2120321086231613707' },
  'dois-lagos': { file: 'dois-lagos', name: 'Dois Lagos trailer' },
  'pearl-marina': { file: 'pearl-marina', name: 'Pearl Marina trailer' },
};
/** An embedded X post for a trailer ('' if it has no post); widgets.js upgrades it on pages that use one. */
export const xEmbed = (v: Video) => v.post ? `<figure class="video">
  <blockquote class="twitter-tweet" data-theme="dark" data-dnt="true"><a href="${v.post}" rel="noopener"><img src="/press/${v.file}.jpg" width="960" height="540" alt="${v.name}" loading="lazy" />${v.name} on X</a></blockquote>
</figure>` : '';
const X_WIDGETS = '<script async src="https://platform.twitter.com/widgets.js" charset="utf-8"></script>\n';

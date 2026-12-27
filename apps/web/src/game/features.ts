// Build-time feature flags, set per Vercel environment (see .env.example).
const off = (v: unknown) => v === '0' || v === 'false';

/** New players land on the home screen (on unless VITE_HOME_SCREEN is 0 or false). ?home forces it on. */
export const HOME_SCREEN = !off(import.meta.env.VITE_HOME_SCREEN) || new URLSearchParams(location.search).has('home');

/** Multiplayer races: the home screen's Multiplayer mode and ?room= invite links. Off: shown as coming soon. */
export const MULTIPLAYER = !!import.meta.env.VITE_GAME_SERVER_URL && (import.meta.env.VITE_MULTIPLAYER === '1' || import.meta.env.VITE_MULTIPLAYER === 'true');

/** The patch.gg build: inside patch's sandboxed frame, with patch's own sign-in (see patch.ts, patchAccount.ts). */
export const PATCH = import.meta.env.VITE_PATCH === '1';

/** The game's id on patch.gg. */
export const PATCH_GAME_ID = '01a2b7b2-43ea-7748-b38d-47d5988ad157';

/** "Link patch account" on the Profile: off until the game is public on patch. ?patchlink shows it for one visit. */
export const PATCH_LINK = !PATCH && (import.meta.env.VITE_PATCH_LINK === '1' || (typeof location !== 'undefined' && new URLSearchParams(location.search).has('patchlink')));

/** On patch, the Profile says where to link: only once our site shows the button (set VITE_PATCH_LINK for both builds). */
export const PATCH_LINK_HINT = PATCH && import.meta.env.VITE_PATCH_LINK === '1';

export const SITE_ORIGIN = 'https://playformula0.com';

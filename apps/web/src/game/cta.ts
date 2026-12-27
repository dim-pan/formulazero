// Announcement buttons: a link or an in-game action (game:<name>[/<arg>]); no DOM, so the announce script uses it too.

export const SETTINGS_SECTIONS = ['graphics'] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

export type Cta =
  | { kind: 'link'; url: string; local: boolean }
  | { kind: 'settings'; section: SettingsSection | null }
  | { kind: 'leaderboard' }
  | { kind: 'multiplayer' }
  | { kind: 'track'; id: string };

/** The game actions, as written after `game:` (for help text). */
export const GAME_ACTIONS = ['settings', ...SETTINGS_SECTIONS.map((s) => `settings/${s}`), 'leaderboard', 'multiplayer', 'track/<id>'];

/** Parses a button target; null when it is not one we know. */
export function parseCta(target: string): Cta | null {
  const t = target.trim();
  if (/^https:\/\/\S+$/.test(t)) return { kind: 'link', url: t, local: false };
  if (/^\/(?!\/)\S*$/.test(t)) return { kind: 'link', url: t, local: true };
  const m = /^game:([a-z]+)(?:\/([a-z0-9-]+))?$/.exec(t);
  if (!m) return null;
  const [, name, arg] = m;
  if (name === 'settings') return !arg ? { kind: 'settings', section: null }
    : (SETTINGS_SECTIONS as readonly string[]).includes(arg) ? { kind: 'settings', section: arg as SettingsSection } : null;
  if (name === 'leaderboard' && !arg) return { kind: 'leaderboard' };
  if (name === 'multiplayer' && !arg) return { kind: 'multiplayer' };
  if (name === 'track' && arg) return { kind: 'track', id: arg };
  return null;
}


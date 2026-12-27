/// <reference types="vite/client" />
// Pushes an in-game announcement live (Supabase `announcements`), lists the live ones, or ends one early.
// Runs SQL through the Supabase CLI on the linked project (`supabase link` once in this checkout).
//   npm run announce -- --title "Season 1 is live" --summary "Fresh boards with track limits" \
//     --body-file notes.txt --image https://... --cta "Open the leaderboard" --target game:leaderboard --days 7 --platforms desktop,mobile
//   targeting (all optional): --tracks brianza-park --devices wheel,gamepad --audience new --signed-in no
//   npm run announce -- --list
//   npm run announce -- --end 3
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { GAME_ACTIONS, parseCta } from '../apps/web/src/game/cta';
import { AUDIENCES, DEVICES } from '../apps/web/src/game/segments';
import { ACTIVE_TRACKS } from '../apps/web/src/track/registry';

const { values: a } = parseArgs({
  options: {
    title: { type: 'string' }, summary: { type: 'string' }, body: { type: 'string' }, 'body-file': { type: 'string' },
    image: { type: 'string' }, cta: { type: 'string' }, target: { type: 'string' }, platforms: { type: 'string', default: 'desktop,mobile' },
    days: { type: 'string', default: '7' }, starts: { type: 'string' }, list: { type: 'boolean' }, end: { type: 'string' },
    tracks: { type: 'string' }, devices: { type: 'string' }, audience: { type: 'string' }, 'signed-in': { type: 'string' },
    'dry-run': { type: 'boolean' },
  },
});

/** A SQL string literal (or null). */
const lit = (v: string | undefined | null) => (v == null || v === '' ? 'null' : `'${v.replace(/'/g, "''")}'`);

let sql: string;
if (a.list) {
  sql = `select id, title, platforms, tracks, devices, audience, signed_in, starts_at, ends_at from public.announcements where ends_at > now() order by starts_at desc;`;
} else if (a.end) {
  if (!/^\d+$/.test(a.end)) throw new Error('--end takes an announcement id');
  sql = `update public.announcements set ends_at = now(), starts_at = least(starts_at, now() - interval '1 second')
  where id = ${a.end} and ends_at > now() returning id, title, ends_at;`;
} else {
  if (!a.title) throw new Error('--title is required (or --list, --end <id>)');
  if (!!a.cta !== !!a.target) throw new Error('--cta and --target go together');
  const cta = a.target ? parseCta(a.target) : null;
  if (a.target && !cta) throw new Error(`--target: an https:// link, a /path, or game:${GAME_ACTIONS.join(' | game:')}`);
  if (cta?.kind === 'track' && !ACTIVE_TRACKS.some((t) => t.id === cta.id)) throw new Error(`--target game:track/<id>: ${ACTIVE_TRACKS.map((t) => t.id).join(', ')}`);
  const platforms = a.platforms!.trim() === 'both' ? ['desktop', 'mobile'] : a.platforms!.split(',').map((p) => p.trim());
  if (!platforms.every((p) => p === 'desktop' || p === 'mobile')) throw new Error('--platforms: desktop, mobile, desktop,mobile or both');
  const days = Number(a.days);
  if (!(days > 0 && days <= 60)) throw new Error('--days: more than 0, at most 60');
  const list = (v: string | undefined, ok: readonly string[], flag: string) => {
    if (!v) return 'null';
    const items = v.split(',').map((x) => x.trim());
    if (!items.length || !items.every((x) => ok.includes(x))) throw new Error(`--${flag}: comma-separated, from ${ok.join(', ')}`);
    return `'{${items.join(',')}}'`;
  };
  const tracks = list(a.tracks, ACTIVE_TRACKS.map((t) => t.id), 'tracks');
  const devices = list(a.devices, DEVICES, 'devices');
  if (a.audience && !(AUDIENCES as readonly string[]).includes(a.audience)) throw new Error(`--audience: ${AUDIENCES.join(' or ')}`);
  const signedIn = a['signed-in'] === undefined ? 'null' : a['signed-in'] === 'yes' ? 'true' : a['signed-in'] === 'no' ? 'false' : null;
  if (!signedIn) throw new Error('--signed-in: yes or no');
  const body = a['body-file'] ? readFileSync(a['body-file'], 'utf8') : a.body;
  const starts = a.starts ? `${lit(a.starts)}::timestamptz` : 'now()';
  sql = `insert into public.announcements (title, summary, body, image_url, cta_label, cta_target, platforms, tracks, devices, audience, signed_in, starts_at, ends_at)
values (${lit(a.title)}, ${lit(a.summary)}, ${lit(body)}, ${lit(a.image)}, ${lit(a.cta)}, ${lit(a.target)},
  '{${platforms.join(',')}}', ${tracks}, ${devices}, ${lit(a.audience)}, ${signedIn}, ${starts}, ${starts} + interval '${days} days')
returning id, title, platforms, tracks, devices, audience, signed_in, starts_at, ends_at;`;
}

if (a['dry-run']) console.log(sql);
else console.log(execFileSync('supabase', ['db', 'query', '--linked', sql], { encoding: 'utf8' }));

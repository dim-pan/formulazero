// Moderates player-made tracks on the linked Supabase project (`supabase link` once in this checkout).
//   npm run tracks -- list [text]                       newest 100 (of the total shown), or those whose name, link or maker has the text
//   npm run tracks -- rename <link> "New Name" [new-link]   laps and old links stay; the maker can't change it again
//   npm run tracks -- remove <link>                     every link to it stops working; laps stay in the database
//   npm run tracks -- admin "Driver Name"               lets that signed-in player approve community tracks in the game
// --local: the local database instead. --dry-run: print the SQL.
import { execFileSync } from 'node:child_process';
import { TRACKS, TRACK_ALIASES } from '@fz/sim/rules';
import { LINK_RE, checkName, linkOf } from '@fz/sim/trackSpec';

const flags = process.argv.slice(2).filter((a) => a.startsWith('--')), [cmd, given = '', name, wanted] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const link = given.replace(/^.*\/t\//, '').replace(/\/$/, '');
const lit = (v: string) => `'${v.replace(/'/g, "''")}'`;
if (cmd !== 'list' && cmd !== 'admin' && !LINK_RE.test(link)) throw new Error('usage: list [text] | rename <link> "New Name" [new-link] | remove <link> | admin "Driver Name"');

let sql: string;
if (cmd === 'list') {
  const like = given && lit(`%${given.replace(/[%_\\]/g, '\\$&')}%`);
  sql = `select count(*) over () as total, t.link, t.name, p.display_name as maker, t.status, t.latest as version, t.updated_at::date as updated,
  (select count(*) from public.laps l where l.track like 'c-' || t.id || '-v%') as laps
from public.community_tracks t join public.profiles p on p.id = t.owner${like && ` where t.name ilike ${like} or t.link ilike ${like} or p.display_name ilike ${like}`} order by t.updated_at desc limit 100;`;
} else if (cmd === 'rename') {
  const n = checkName(name);
  if ('error' in n) throw new Error(n.error);
  const to = wanted ?? linkOf(n.name);
  if (!to || !LINK_RE.test(to)) throw new Error('that name has too few Latin letters for a link: add one after it, e.g. north-ridge');
  if (to in TRACKS || to in TRACK_ALIASES) throw new Error('that is a built-in circuit');
  sql = `select public.rename_community_track(${lit(link)}, ${lit(n.name)}, ${lit(to)}) as link;`;
} else if (cmd === 'remove') {
  sql = `update public.community_tracks set status = 'removed', name_locked = true
  where id = (select track from public.community_track_links where link = ${lit(link)}) returning link, name, status;`;
} else if (cmd === 'admin') {
  // Only when exactly one signed-in player has the name.
  const who = `select p.id from public.profiles p join auth.users u on u.id = p.id where p.display_name = ${lit(given)} and not u.is_anonymous`;
  sql = `insert into public.admins (user_id) select id from (${who}) w where (select count(*) from (${who}) n) = 1
  on conflict (user_id) do update set user_id = excluded.user_id returning user_id;`;
} else throw new Error('list, rename, remove or admin');

if (flags.includes('--dry-run')) console.log(sql);
else console.log(execFileSync('supabase', ['db', 'query', flags.includes('--local') ? '--local' : '--linked', sql], { encoding: 'utf8' }));

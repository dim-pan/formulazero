// The creator kit's command line. Bundled into ../fz.mjs (npm run kit), which needs only Node.
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';
import { checkSpec, linkOf } from '../../supabase/functions/_shared/trackSpec';

const SITE = (process.env.FZ_SITE ?? 'https://playformula0.com').replace(/\/$/, '');
const API = process.env.FZ_API ?? `${SITE}/api/creator`;
const KIT = dirname(fileURLToPath(import.meta.url));
const TOKEN = process.env.FZ_TOKEN_FILE ?? join(homedir(), '.formulazero', 'creator.json');
const PUBLISHED = join(KIT, 'published.json'); // file, from this folder -> the track's link

const HELP = `FormulaZero creator kit

  node fz.mjs check <track.json>      find problems, show length and lap time
  node fz.mjs fix <track.json>        write the straights that close the loop into the file
  node fz.mjs preview <track.json>    drive it in the browser (private: the track is in the link)
  node fz.mjs login                   connect this computer to your FormulaZero account
  node fz.mjs name "Harbour Hook"     see if a name is free, and the link it gets
  node fz.mjs publish <track.json>    get a link anyone can open; again = a new version
  node fz.mjs publish <track.json> --update   a new version of your track with this name, from another folder or computer
  node fz.mjs rename <link> "Name"    change a track's name and link; lap times stay
  node fz.mjs get <link> [file]       download a published track to build on
  node fz.mjs remove <link>           take one of your tracks down
  node fz.mjs logout [--all]          disconnect this computer, or every computer you connected

Name without Latin letters? Add --link north-ridge to name, publish or rename.`;

class Stop extends Error { constructor(m: string, readonly status = 0, readonly yours = false) { super(m); } }
const stop = (m: string): never => { throw new Stop(m); };
const readJson = <T>(p: string, none: T): T => { try { return JSON.parse(readFileSync(p, 'utf8')) as T; } catch { return none; } };

function load(file: string | undefined) {
  if (!file) stop('Name a track file, e.g. tracks/harbour-hook.json');
  if (!existsSync(file!)) stop(`No file at ${file}`);
  let raw: unknown;
  try { raw = JSON.parse(readFileSync(file!, 'utf8')); } catch (e) { stop(`${file} is not valid JSON: ${(e as Error).message}`); }
  const r = checkSpec(raw);
  if (!r.ok) return stop(`${file} has problems:\n${r.errors.map((e) => `  - ${e}`).join('\n')}`);
  const L = r.layout, climb = Math.max(...L.h) - Math.min(...L.h);
  console.log(`${r.spec.name}: ${(L.length / 1000).toFixed(2)} km, ${L.corners.length} corners, ${climb.toFixed(0)} m of height, about ${Math.floor(L.lapS / 60)}:${(L.lapS % 60).toFixed(1).padStart(4, '0')} a lap`);
  for (const n of r.notes) console.log(`  note: ${n}`);
  return r;
}

async function call(body: Record<string, unknown>, token?: string): Promise<Record<string, unknown>> {
  const res = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) })
    .catch(() => { throw new Stop('Could not reach FormulaZero. Check the internet connection.', 503); });
  const out = await res.json().catch(() => ({ error: `the server answered ${res.status}` })) as Record<string, unknown>;
  if (!res.ok) throw new Stop([`Failed: ${out.error}`, ...((out.problems as string[] | undefined) ?? []).map((p) => `  - ${p}`)].join('\n'), res.status, out.yours === true);
  return out;
}

const token = (): string => readJson<{ token?: string }>(TOKEN, {}).token ?? stop('Not connected yet. Run: node fz.mjs login');
const linkFrom = (link: string | undefined): string => {
  const m = (link ?? '').match(/(?:\/t\/|[?&]map=t-|^)([a-z0-9]+(?:-[a-z0-9]+)*)\/?(?:[?&#].*)?$/);
  return m ? m[1] : stop('Give the track link, e.g. https://playformula0.com/t/harbour-hook');
};

function open(url: string) {
  console.log(url);
  if (process.env.FZ_NO_OPEN) return;
  // No shell on Windows either: the link's & would split the command.
  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]] : ['xdg-open', [url]];
  spawn(cmd as string, args as string[], { stdio: 'ignore', detached: true }).on('error', () => console.log('Open that link in a browser.')).unref();
}

const commands: Record<string, (...a: (string | undefined)[]) => Promise<void> | void> = {
  check(file) { load(file); console.log(`Valid. Drive it with: node fz.mjs preview ${file}`); },

  fix(file) {
    const r = load(file);
    const lengths = r.closed.segments.filter((g) => g.straight !== undefined).map((g) => g.straight);
    // Only the numbers change, so the file keeps its layout.
    let i = 0;
    writeFileSync(file!, readFileSync(file!, 'utf8').replace(/("straight"\s*:\s*)[\d.eE+]+/g, (_, k: string) => `${k}${lengths[i++]}`));
    console.log('Straights written to the file.');
  },

  preview(file) {
    const { spec } = load(file);
    open(`${SITE}/?map=draft&mode=trial#t=${deflateRawSync(JSON.stringify(spec), { level: 9 }).toString('base64url')}`);
  },

  async login() {
    const { code, secret, expiresInS } = await call({ action: 'connect' }) as { code: string; secret: string; expiresInS: number };
    console.log(`Your code is ${code}. Sign in on the page that opens, check the code matches and choose Allow.`);
    open(`${SITE}/?connect=${code}`);
    for (const end = Date.now() + expiresInS * 1000; Date.now() < end;) {
      await new Promise((r) => setTimeout(r, 3000));
      // A hiccup on the way is not an answer: keep asking until the code runs out.
      const r = await call({ action: 'poll', secret }).catch((e) => { if (e instanceof Stop && (e.status >= 500 || e.status === 429)) return { waiting: true }; throw e; }) as Record<string, unknown>;
      if (r.waiting) continue;
      mkdirSync(dirname(TOKEN), { recursive: true });
      writeFileSync(TOKEN, JSON.stringify({ token: r.token }), { mode: 0o600 });
      chmodSync(TOKEN, 0o600);
      console.log(`Connected${r.name ? ` as ${r.name}` : ''}.`);
      return;
    }
    stop('Nobody approved the code in time. Run the login again.');
  },

  async name(name) {
    if (!name) stop('Give a name, e.g. node fz.mjs name "Harbour Hook"');
    const r = await call({ action: 'name', name, link: linkFlag }, readJson<{ token?: string }>(TOKEN, {}).token);
    if (r.yours) stop(`${r.why} ${UPDATE_HOW}`);
    if (!r.free) stop(String(r.why));
    console.log(`"${name}" is free: ${SITE}/t/${r.link}`);
  },

  async publish(file) {
    const { spec } = load(file), t = token(), all = readJson<Record<string, string>>(PUBLISHED, {}), key = relative(KIT, resolve(file!)).replace(/\\/g, '/');
    const update = all[key] ?? (updateFlag ? linkOf(spec.name) ?? linkFlag : undefined);
    const r = await call({ action: 'publish', track: spec, ...(update ? { update } : { link: linkFlag }) }, t)
      .catch((e) => { if ((e as Stop).yours) stop(`${(e as Error).message} ${UPDATE_HOW}`); if (update && /not yours/.test((e as Error).message)) stop(`${(e as Error).message}\nTo publish it as a new track, copy the file to a new name.`); throw e; }) as { link: string; name: string; version: number };
    save({ ...all, [key]: r.link });
    if (r.name !== spec.name) console.log(`  note: the track keeps its name, ${r.name}. To change it: node fz.mjs rename ${r.link} "${spec.name}"`);
    console.log(`Published${r.version > 1 ? ` version ${r.version} (with a fresh leaderboard)` : ''}: ${SITE}/t/${r.link}`);
  },

  async logout() {
    const t = readJson<{ token?: string }>(TOKEN, {}).token;
    if (t || allFlag) {
      await call({ action: 'logout', all: allFlag }, t).catch((e) => {
        if (allFlag && e instanceof Stop && e.status === 401) stop('Nothing was disconnected: this computer is not connected itself. Run login first, then logout --all again.');
        throw e;
      });
    }
    rmSync(TOKEN, { force: true });
    console.log(allFlag ? 'Every computer is disconnected.' : 'This computer is disconnected.');
  },

  async rename(link, name) {
    const track = linkFrom(link);
    if (!name) stop('Give the new name, e.g. node fz.mjs rename harbour-hook "Coastal Sprint"');
    const r = await call({ action: 'rename', track, name, link: linkFlag }, token());
    save(Object.fromEntries(Object.entries(readJson<Record<string, string>>(PUBLISHED, {})).map(([k, v]) => [k, v === track ? String(r.link) : v])));
    console.log(`Now called ${r.name}: ${SITE}/t/${r.link}\nLap times are kept, and the old link still works.`);
  },

  async get(link, file) {
    const r = await call({ action: 'get', track: linkFrom(link) });
    const to = file ?? join(KIT, 'tracks', `${r.link}.json`);
    if (existsSync(to)) stop(`${to} already exists. Name another file.`);
    const s = r.track as { segments: unknown[] };
    const text = JSON.stringify({ ...s, segments: '@' }, null, 2).replace('"@"', () => `[\n${s.segments.map((g) => `    ${JSON.stringify(g)}`).join(',\n')}\n  ]`);
    writeFileSync(to, `${text}\n`);
    console.log(`Saved to ${to}${r.by ? `. Made by ${r.by}: give your version its own name.` : ''}`);
  },

  async remove(link) {
    const track = linkFrom(link);
    await call({ action: 'remove', track }, token());
    save(Object.fromEntries(Object.entries(readJson<Record<string, string>>(PUBLISHED, {})).filter(([, v]) => v !== track)));
    console.log('Removed. Its link no longer works.');
  },
};
const UPDATE_HOW = 'To make a file its next version (with a fresh leaderboard), publish it with --update.';
const save = (all: Record<string, string>) => writeFileSync(PUBLISHED, `${JSON.stringify(all, null, 2)}\n`);

const argv = process.argv.slice(2), at = argv.indexOf('--link');
const linkFlag = at >= 0 ? argv.splice(at, 2)[1] : undefined;
const take = (flag: string) => { const i = argv.indexOf(flag); return i >= 0 && !!argv.splice(i, 1); };
const updateFlag = take('--update'), allFlag = take('--all');
const [name = '', ...args] = argv;
const run = Object.hasOwn(commands, name) ? commands[name] : null;
if (!run) { console.log(HELP); process.exitCode = name && name !== 'help' ? 1 : 0; } else {
  try { await run(...args); } catch (e) { if (!(e instanceof Stop)) throw e; console.error(e.message); process.exitCode = 1; }
}

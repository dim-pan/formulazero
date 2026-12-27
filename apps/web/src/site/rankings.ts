// Fills the rankings page with this season's top drivers (public mp_rankings function).
import { SEASONS } from '@fz/sim/rules';
import { esc } from '../game/html';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

const box = document.querySelector<HTMLElement>('[data-rankings]');
const body = box?.querySelector('tbody');
if (box && body) {
  const show = (html: string) => { body.innerHTML = html; };
  (async () => {
    if (!url || !key) throw new Error('no rankings configured');
    const r = await fetch(`${url}/rest/v1/rpc/mp_rankings`, {
      method: 'POST', headers: { apikey: key, 'content-type': 'application/json' },
      body: JSON.stringify({ p_season: SEASONS[0].version, p_from: 0, p_count: Number(box.dataset.rankings) || 25 }),
    });
    if (!r.ok) throw new Error(`rankings ${r.status}`);
    const rows = await r.json() as { display_name: string; rating: number; races: number; wins: number; rank: number }[];
    show(rows.length ? rows.map((d) => `<tr><td>${d.rank}</td><td>${esc(d.display_name)}</td><td>${d.rating}</td><td>${d.races}</td><td>${d.wins}</td></tr>`).join('')
      : '<tr><td colspan="5" class="muted">No ranked drivers yet this season. Race a few public races to be the first.</td></tr>');
  })().catch(() => show('<tr><td colspan="5" class="muted">The rankings could not load. They are in the game too, on the Profile tab.</td></tr>'));
}

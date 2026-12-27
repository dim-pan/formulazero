// Fills each [data-board] list on the info pages with that track's fastest laps (public leaderboard view).
import { SIM_VERSION } from '@fz/sim/rules';
import { formatLap } from '../game/laptimer';
import { esc } from '../game/html';
import { realPoleMs } from '../game/leaderboard';
import { trackInfo } from '../track/registry';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

async function topLaps(track: string, count: number): Promise<{ display_name: string; time_ms: number }[]> {
  if (!url || !key) throw new Error('no leaderboard configured');
  const q = new URLSearchParams({ select: 'display_name,time_ms', track: `eq.${track}`, sim_version: `eq.${SIM_VERSION}`, order: 'time_ms,created_at', limit: String(count) });
  const r = await fetch(`${url}/rest/v1/leaderboard?${q}`, { headers: { apikey: key } });
  if (!r.ok) throw new Error(`leaderboard ${r.status}`);
  return r.json();
}

const zh = document.documentElement.lang.startsWith('zh');
const T = zh
  ? { pole: '2026 年真实杆位（参考）', empty: (n: string) => `${n} 还没有圈速。来做第一个吧。`, failed: '排行榜加载失败。游戏内也可以查看。' }
  : { pole: 'Real 2026 pole (reference)', empty: (n: string) => `No laps yet on ${n}. Be the first.`, failed: 'The leaderboard could not load. It is in the game too.' };

for (const el of document.querySelectorAll<HTMLElement>('[data-board]')) {
  const track = el.dataset.board!;
  const list = el.querySelector('.rows')!;
  const count = Number(el.dataset.count) || 10;
  topLaps(track, count).then((rows) => {
    const line = (cls: string, name: string, ms: number) => `<li class="${cls}"><span class="name">${name}</span><span class="time">${formatLap(ms / 1000)}</span></li>`;
    const items = rows.map((r) => ({ ms: r.time_ms, html: line('lap', esc(r.display_name), r.time_ms) }));
    // The real pole as a reference row, in time order (when it falls within the top `count`).
    const pole = realPoleMs(track);
    if (pole !== null && rows.length && (rows.length < count || pole <= rows[rows.length - 1].time_ms)) {
      items.push({ ms: pole, html: line('ref', T.pole, pole) });
      items.sort((a, b) => a.ms - b.ms);
    }
    list.innerHTML = items.length ? items.map((i) => i.html).join('')
      : `<li class="muted">${T.empty(esc(trackInfo(track)?.name ?? track))}</li>`;
  }).catch(() => { list.innerHTML = `<li class="muted">${T.failed}</li>`; });
}

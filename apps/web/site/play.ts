// How to play (English and Chinese), the Chinese landing page, the leaderboard and the rankings.
import { boardBox, faqHtml, faqLd, GAME, list, PREFIX, UI, type Lang, type Page } from './layout';
import { TRACK_PAGES } from './tracks';

const LANGS: Lang[] = ['en', 'zh'];
const alts = (f: (l: Lang) => string, lang: Lang) => Object.fromEntries(LANGS.filter((l) => l !== lang).map((l) => [l, f(l)]));

interface HowTo { title: string; description: string; h1: string; lead: string; startH: string; start: string[]; controlsH: string;
  cols: [string, string, string]; keys: [string, string, string][]; controlsNote: string; energyH: string; energyIntro: string;
  modes: string[]; energyOutro: string; tipsH: string; tips: string[]; faqH: string; faq: [string, string][] }

const KEYS_EN: [string, string, string][] = [
  ['Throttle', 'W / ↑', 'RT'], ['Brake (hold when stopped to reverse)', 'S / ↓', 'LT'], ['Steer', 'A D / ← →', 'Left stick'],
  ['Shift up / down', 'Space / Shift', 'RB / LB'], ['Overtake boost', 'M or E', 'A'], ['Hold the slipstream, on straights (races against the computer)', 'Q', 'B'], ['Aero mode: auto, straight, corner', 'F', 'X'],
  ['Change camera', 'C', 'Y'], ['Look back', 'B', 'R3'], ['Rewind 3 s (invalidates the lap)', 'X', 'View'], ['Restart from the grid', 'R', 'Start'],
  ['Leaderboard', 'L', ''], ['Compare: race your own best lap (time trial)', 'V', ''], ['Setup panel: car, assists, energy strategy', 'G', ''], ['All controls', 'H', ''],
];
const labels = (names: string[]) => KEYS_EN.map(([, k, p], i) => [names[i], k, p === 'Left stick' ? names[KEYS_EN.length] : p] as [string, string, string]);

export const HOW_TO: Record<Lang, HowTo> = {
  en: {
    title: 'How to play - Controls, energy strategy and tips | FormulaZero',
    description: 'How to play FormulaZero, the free browser racing game: keyboard and controller controls, energy strategy, phone steering, multiplayer and tips for a faster lap.',
    h1: 'How to play FormulaZero',
    lead: 'FormulaZero is a free racing game in your browser. Drive a hybrid-era race car, manage its battery, and set the fastest lap you can. Here is everything you need to get started.',
    startH: 'Getting started',
    start: [
      'Open <a href="/">playformula0.com</a> and pick <b>Time trial</b>, then a <a href="/tracks/">track</a>.',
      'Hold throttle to launch. The gearbox is automatic by default; turn it off in the setup panel (G) to shift yourself.',
      'Cross the line to start a timed lap. Your best valid lap goes on the <a href="/leaderboard/">leaderboard</a>.',
      'Pick a ghost from the leaderboard to race against another driver\'s lap.',
      'Your own best lap drives with you as a see-through car. Turn it off and on with <b>Compare</b> (V).',
    ],
    controlsH: 'Controls', cols: ['Action', 'Keyboard', 'Controller'], keys: KEYS_EN,
    controlsNote: 'Defaults shown. You can rebind everything in the game. Mouse steering, racing wheels and touch controls are supported too.',
    energyH: 'Energy strategy',
    energyIntro: 'The car\'s electric motor adds a lot of power, but the battery is small. You charge it under braking and spend it on the straights. Choose a strategy in the setup panel (G):',
    modes: [
      '<b>Qualifying lap</b>: spends the battery where it gains the most time over one lap. Best for time trial.',
      '<b>Race (sustainable)</b>: ends each lap with as much charge as it started, so you can keep it up for a whole race. Used in multiplayer.',
      '<b>Deploy whenever charged</b>: full power whenever there is charge. Simple, but slower over a lap.',
    ],
    energyOutro: 'On the straights the car switches to a low-drag straight mode automatically, or you can pick the aero mode yourself. Overtake boost gives a short burst of extra power when you need it. The <a href="/guides/energy-strategy/">energy strategy guide</a> goes deeper.',
    tipsH: 'Tips for a faster lap',
    tips: [
      'Brake in a straight line, then ease off the brake as you turn in.',
      'Get on the throttle smoothly at the exit: too much too early spins the rear wheels.',
      'Turn on the racing line in the game to learn braking points, then turn it off.',
      'Race the ghost of a faster driver to see where they gain time.',
      'Rewinding helps you practise a corner, but a rewound lap does not count.',
    ],
    faqH: 'Questions',
    faq: [
      ['Is FormulaZero free?', 'Yes. It runs in your browser with no download, no sign-up and no payment. An anonymous account is made for you so your laps can go on the leaderboard.'],
      ['What do I need to play?', 'A recent browser with WebGL 2 (Chrome, Edge, Firefox or Safari) on a laptop or desktop. A dedicated graphics card helps but is not required: the game picks graphics settings to suit your computer. Phones can play with touch controls.'],
      ['Can I use a controller or a wheel?', 'Yes. Xbox and PlayStation style controllers and most USB racing wheels work in the browser. You can rebind keys and buttons in the controls menu.'],
      ['Can I use my phone as a steering wheel?', 'Yes. Scan the QR code in the game with your phone and tilt it to steer, with the pedals on screen. The phone connects straight to your computer.'],
      ['Is there multiplayer?', 'Yes. Race up to seven other players online in quick play or a private room, with ranked races and global driver <a href="/rankings/">rankings</a>.'],
    ],
  },
  zh: {
    title: '玩法 - 操作、能量策略和技巧 | FormulaZero',
    description: 'FormulaZero 免费浏览器赛车游戏玩法：键盘和手柄操作、能量策略、用手机当方向盘、多人联机，以及跑出更快圈速的技巧。',
    h1: 'FormulaZero 玩法',
    lead: 'FormulaZero 是一款在浏览器中免费游玩的赛车游戏。驾驶混合动力赛车，管理电池电量，跑出你的最快圈速。下面是入门所需的一切。',
    startH: '快速上手',
    start: [
      '打开 <a href="/?lang=zh">playformula0.com</a>，选择 <b>Time trial</b>（计时赛），再选一条<a href="/zh/tracks/">赛道</a>。',
      '按住油门起步。默认是自动变速箱；在设置面板（G）中关闭后可手动换挡。',
      '冲过起终点线开始计时圈。你的最佳有效圈速会进入<a href="/leaderboard/">排行榜</a>。',
      '在排行榜中选择一个幽灵车，与其他车手的圈速同场竞技。',
      '你自己的最佳单圈会以半透明赛车与你同场。用 <b>Compare</b>（对比，V 键）开关。',
    ],
    controlsH: '操作', cols: ['动作', '键盘', '手柄'],
    keys: labels(['油门', '刹车（停车时按住可倒车）', '转向', '升挡 / 降挡', '超车加速', '直道上保持尾流（与电脑比赛时）', '空气动力模式：自动、直道、弯道',
      '切换视角', '向后看', '倒回 3 秒（本圈作废）', '从发车格重新开始', '排行榜', '对比：与自己的最佳单圈比赛（计时赛）', '设置面板：赛车、辅助、能量策略', '全部操作', '左摇杆']),
    controlsNote: '以上为默认按键，所有按键都可在游戏中重新设置。也支持鼠标转向、赛车方向盘和触屏操作。',
    energyH: '能量策略',
    energyIntro: '赛车的电机能提供大量动力，但电池容量很小。刹车时充电，在直道上放电。在设置面板（G）中选择策略：',
    modes: [
      '<b>Qualifying lap</b>（排位圈）：把电量用在单圈收益最大的地方，最适合计时赛。',
      '<b>Race (sustainable)</b>（正赛）：每圈结束时电量与开始时相同，可坚持整场比赛。多人模式默认使用。',
      '<b>Deploy whenever charged</b>（有电就放）：有电就全功率输出，简单但单圈更慢。',
    ],
    energyOutro: '在直道上，赛车会自动切换到低阻直道模式，你也可以手动选择空气动力模式。超车加速可在需要时提供短时额外动力。',
    tipsH: '跑得更快的技巧',
    tips: [
      '直线刹车，入弯时逐渐松开刹车。',
      '出弯时平稳给油：过早给太多油会让后轮打滑。',
      '先打开游戏中的赛车线学习刹车点，熟悉后再关掉。',
      '挑战更快车手的幽灵车，看看他们在哪里更快。',
      '倒回功能适合练习弯道，但倒回过的圈速不计成绩。',
    ],
    faqH: '常见问题',
    faq: [
      ['FormulaZero 免费吗？', '免费。直接在浏览器中运行，无需下载、注册或付费。游戏会为你创建一个匿名账号，让你的圈速进入排行榜。'],
      ['玩游戏需要什么？', '笔记本或台式电脑上支持 WebGL 2 的新版浏览器（Chrome、Edge、Firefox 或 Safari）。独立显卡有帮助但不是必须：游戏会根据你的电脑自动选择画质。手机可以用触屏操作游玩。'],
      ['可以用手柄或方向盘吗？', '可以。Xbox 和 PlayStation 风格的手柄以及大多数 USB 赛车方向盘都能在浏览器中使用。可在操作菜单中重新设置按键。'],
      ['可以把手机当方向盘吗？', '可以。用手机扫描游戏中的二维码，倾斜手机即可转向，踏板显示在屏幕上。手机会直接连接到你的电脑。'],
      ['有多人模式吗？', '有。可通过 Quick play 或私人房间与最多七名玩家在线比赛，还有排位赛和全球车手<a href="/rankings/">排名</a>。'],
    ],
  },
};

const LANDING: Record<'zh', { title: string; description: string; h1: string; lead: string; points: string[]; tracksH: string }> = {
  zh: {
    title: 'FormulaZero - 免费浏览器赛车游戏',
    description: '在浏览器中免费驾驶混合动力赛车，无需下载。真实物理、能量策略、八条真实赛道、全球排行榜和在线多人比赛。',
    h1: '免费浏览器赛车游戏',
    lead: '在浏览器中驾驶混合动力开轮赛车，驰骋真实赛道。无需下载，无需注册，完全免费。',
    points: [
      '真实物理：轮胎、刹车、空气动力，以及需要管理电量的 350 千瓦电机。',
      '八条依据地图和高程数据重建的真实赛道。',
      '全球计时赛排行榜，可挑战最快车手的幽灵车。',
      '最多八辆车同场的在线多人比赛，含排位赛。',
      '支持键盘、手柄、方向盘，也可以把手机当方向盘。',
    ],
    tracksH: '选择赛道',
  },
};

export function playPages(): Page[] {
  const pages: Page[] = [];
  for (const lang of LANGS) {
    const h = HOW_TO[lang], u = UI[lang];
    const rows = h.keys.map(([a, k, p]) => `<tr><td>${a}</td><td><kbd>${k}</kbd></td><td>${p ? `<kbd>${p}</kbd>` : ''}</td></tr>`).join('');
    pages.push({
      path: `${PREFIX[lang]}/how-to-play/`, lang, title: h.title, description: h.description, crumbs: [[u.howTo, `${PREFIX[lang]}/how-to-play/`]],
      alternates: alts((l) => `${PREFIX[l]}/how-to-play/`, lang), graph: [faqLd(h.faq)],
      body: `<h1>${h.h1}</h1>
<p class="lead">${h.lead}</p>
<a class="cta" href="${GAME[lang]}">${u.play}</a>
<section>
  <h2>${h.startH}</h2>
  <ol class="points">${h.start.map((s) => `<li>${s}</li>`).join('')}</ol>
</section>
<section>
  <h2>${h.controlsH}</h2>
  <div class="table"><table>
    <thead><tr>${h.cols.map((c) => `<th>${c}</th>`).join('')}</tr></thead>
    <tbody>${rows}</tbody>
  </table></div>
  <p class="muted">${h.controlsNote}</p>
</section>
<section>
  <h2>${h.energyH}</h2>
  <p>${h.energyIntro}</p>
  ${list(h.modes)}
  <p>${h.energyOutro}</p>
</section>
<section>
  <h2>${h.tipsH}</h2>
  ${list(h.tips)}
</section>
<section>
  <h2>${h.faqH}</h2>
  ${faqHtml(h.faq)}
</section>`,
    });
  }
  for (const lang of ['zh'] as const) {
    const l = LANDING[lang], u = UI[lang];
    const cards = TRACK_PAGES.map((tr) => `
  <li class="card" style="--tile:${tr.color}">
    <a href="${PREFIX[lang]}/tracks/${tr.id}/"><img src="/home/${tr.id}.webp" width="1280" height="714" alt="${tr.name}" loading="lazy" />
    <b>${tr.name}</b><span>${tr.copy[lang].country} &middot; ${tr.lengthKm} km</span></a>
  </li>`).join('');
    pages.push({
      path: `${PREFIX[lang]}/`, lang, title: l.title, description: l.description, crumbs: [], alternates: { en: '/' },
      body: `<section class="hero">
  <img src="/og-image.jpg" width="1200" height="630" alt="FormulaZero" fetchpriority="high" />
  <div class="hero-text">
    <h1>${l.h1}</h1>
    <p class="lead">${l.lead}</p>
    <a class="cta" href="${GAME[lang]}">${u.play}</a>
  </div>
</section>
<section>
  ${list(l.points)}
  <p><a href="${PREFIX[lang]}/how-to-play/">${u.howTo}</a></p>
</section>
<section>
  <h2>${l.tracksH}</h2>
  <ul class="cards">${cards}
  </ul>
</section>`,
    });
  }
  pages.push({
    path: '/leaderboard/', lang: 'en', title: 'Leaderboard - Fastest laps | FormulaZero',
    description: 'The fastest time trial laps in FormulaZero on Brianza Park, Dois Lagos and Pearl Marina. Race any lap as a ghost, then set your own time free in your browser.',
    crumbs: [['Leaderboard', '/leaderboard/']], scripts: ['board.ts'],
    body: `<h1>Leaderboard</h1>
<p class="lead">The fastest time trial laps in FormulaZero, on every track. Laps are checked before they go on the board (see <a href="/fair-play/">fair play</a>), and each one keeps a replay of the driver's inputs, so you can race it as a ghost.</p>
<div class="boards">
  ${TRACK_PAGES.map((t) => boardBox(t.id, t.name, 'Loading the fastest laps...', 'Set your own time', `/tracks/${t.id}/`)).join('\n  ')}
</div>
<p class="muted">The full board, filtered by keyboard, controller, wheel or phone, is in the game. Race any driver's ghost from there. Multiplayer driver ratings are on the <a href="/rankings/">rankings</a>.</p>
<a class="cta" href="/">Play free</a>`,
  });
  pages.push({
    path: '/rankings/', lang: 'en', title: 'Driver rankings - Multiplayer ratings | FormulaZero',
    description: 'Global driver rankings for FormulaZero multiplayer: Elo-style ratings from public online races, updated after every race. Race free in your browser and climb the table.',
    crumbs: [['Rankings', '/rankings/']], scripts: ['rankings.ts'],
    body: `<h1>Driver rankings</h1>
<p class="lead">The top drivers in FormulaZero multiplayer this season. Every public online race moves your rating: finish ahead of other drivers to gain points, and gain more for beating higher-rated drivers.</p>
<section class="board wide" data-rankings="25" aria-live="polite">
  <h2>This season</h2>
  <div class="table"><table class="rank-table">
    <thead><tr><th>#</th><th>Driver</th><th>Rating</th><th>Races</th><th>Wins</th></tr></thead>
    <tbody><tr><td colspan="5" class="muted">Loading the rankings...</td></tr></tbody>
  </table></div>
</section>
<section>
  <h2>How ratings work</h2>
  ${list([
    'Only public races count. Private rooms never change your rating.',
    'Everyone starts at 1500. Each race compares you with every other driver in it: finishing ahead gains points, behind loses them.',
    'Beating a higher-rated driver is worth more than beating a lower-rated one.',
    'Quitting a race counts as finishing last.',
    'Sign in to keep your rating. Drivers appear here after a few rated races.',
  ])}
  <a class="cta" href="/">Race online</a>
</section>`,
  });
  return pages;
}

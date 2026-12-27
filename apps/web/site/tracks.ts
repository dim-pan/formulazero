// Track facts and copy for the info pages. pages.test.ts checks ids and lengths against the game's registry.
import { boardBox, GAME, list, PREFIX, UI, VIDEOS, xEmbed, type Lang, type Page } from './layout';

export interface TrackCopy { country: string; tag: string; description: string; intro: string; points: string[] }
export interface TrackPage { id: string; name: string; color: string; lengthKm: string; elevationM: number; copy: Record<Lang, TrackCopy> }

export const TRACK_PAGES: TrackPage[] = [
  {
    id: 'brianza-park', name: 'Brianza Park', color: '#2ecc71', lengthKm: '5.792', elevationM: 13,
    copy: {
      en: {
        country: 'Italy', tag: 'A high-speed parkland lap in northern Italy',
        description: 'Race Brianza Park free in your browser: a 5.8 km high-speed parkland circuit in northern Italy, built from real map and elevation data. Set a lap and chase the real 2026 pole time.',
        intro: 'Brianza Park is the fastest lap in FormulaZero: long flat-out straights through the trees, broken up by tight chicanes where a late, straight-line stop is everything. It is laid out from real map data and survey elevation, so every kerb and crest is where it should be.',
        points: [
          'Long straights where energy deployment and low-drag straight mode decide your top speed.',
          'Heavy stops into slow chicanes: brake in a straight line and get the power down early.',
          'Fast right-handers through the woods that reward a smooth, committed line.',
          'A long, sweeping last corner onto the start straight, where a good exit sets up the next lap.',
          'The real 2026 qualifying pole sits on the leaderboard as a reference row. Can you beat 1:21.786?',
        ],
      },
      zh: {
        country: '意大利', tag: '意大利北部公园中的高速赛道',
        description: '在浏览器中免费驾驶 Brianza Park：一条位于意大利北部公园内、长 5.8 公里的高速赛道，根据真实地图和高程数据打造。挑战 2026 年真实杆位成绩。',
        intro: 'Brianza Park 是 FormulaZero 中速度最快的赛道：林间的长直道可以全油门冲刺，中间穿插着急弯减速弯，晚刹车并保持直线刹车是关键。赛道依据真实地图和测绘高程数据打造，每一处路肩和坡顶都在正确的位置。',
        points: [
          '长直道上，电能释放和低阻直道模式决定你的最高速度。',
          '重刹进入慢速减速弯：直线刹车，出弯尽早给油。',
          '林间的高速右弯，需要流畅而果断的走线。',
          '一条长长的最后弯道接入发车直道，出弯好坏决定下一圈。',
          '2026 年真实排位赛杆位成绩作为参考显示在排行榜上。你能跑进 1:21.786 吗？',
        ],
      },
    },
  },
  {
    id: 'dois-lagos', name: 'Dois Lagos', color: '#ffd60a', lengthKm: '4.286', elevationM: 43,
    copy: {
      en: {
        country: 'Brazil', tag: 'A short, hilly lap in Brazil',
        description: 'Race Dois Lagos free in your browser: a short, hilly 4.3 km circuit in Brazil with over 40 m of elevation change, built from real map and elevation data.',
        intro: 'Dois Lagos is a short, hilly lap, with more than 40 metres between its highest and lowest points. The road climbs and drops all lap, so braking points and traction change from corner to corner.',
        points: [
          'More than 40 m of elevation change, with uphill and downhill braking zones.',
          'One of the shortest laps in the game, so every tenth counts on the leaderboard.',
          'Small, packed grandstands close to the track.',
          'Built from real map data and city survey elevation and imagery.',
        ],
      },
      zh: {
        country: '巴西', tag: '巴西一条短而起伏的赛道',
        description: '在浏览器中免费驾驶 Dois Lagos：位于巴西、长 4.3 公里的短赛道，高低落差超过 40 米，根据真实地图和高程数据打造。',
        intro: 'Dois Lagos 是一条短而起伏的赛道，最高点与最低点相差 40 多米。整圈路面上上下下，每个弯的刹车点和牵引力都不一样。',
        points: [
          '超过 40 米的高低落差，有上坡刹车也有下坡刹车。',
          '游戏中圈长最短的赛道之一，排行榜上每十分之一秒都很关键。',
          '紧贴赛道的小型看台，座无虚席。',
          '根据真实地图数据以及城市测绘的高程和影像打造。',
        ],
      },
    },
  },
  {
    id: 'pearl-marina', name: 'Pearl Marina', color: '#4aa3ff', lengthKm: '5.296', elevationM: 10,
    copy: {
      en: {
        country: 'United Arab Emirates', tag: 'A marina circuit in the Gulf, built for late-day racing',
        description: 'Race Pearl Marina free in your browser: a 5.3 km marina circuit in the United Arab Emirates, with five big grandstands and racing from morning to dusk.',
        intro: 'Pearl Marina is a modern, flat circuit by the water in the United Arab Emirates. Five big grandstands line the lap and two footbridges cross over it. Pick a time of day from morning to dusk and watch the light change across the marina.',
        points: [
          'A flat, 5.3 km lap where braking and traction out of slow corners matter most.',
          'Five big grandstands and two footbridges over the track.',
          'Race at any time of day, from morning to golden hour, sunset and dusk.',
          'Flat and fast by the water, at its best in the evening light.',
        ],
      },
      zh: {
        country: '阿联酋', tag: '海湾地区的游艇港赛道，适合傍晚竞速',
        description: '在浏览器中免费驾驶 Pearl Marina：位于阿联酋、长 5.3 公里的游艇港赛道，拥有五座大型看台，可在清晨到黄昏的任意时段比赛。',
        intro: 'Pearl Marina 是一条位于阿联酋水边的现代平坦赛道。五座大型看台环绕赛道，两座人行天桥横跨其上。选择从清晨到黄昏的任意时段，欣赏港湾光线的变化。',
        points: [
          '平坦的 5.3 公里赛道，慢弯的刹车和出弯牵引最为关键。',
          '五座大型看台和两座横跨赛道的人行天桥。',
          '任意时段都能比赛：清晨、黄金时刻、日落和黄昏。',
          '海湾地区的平坦赛道，傍晚光线最美。',
        ],
      },
    },
  },
  {
    id: 'goldstone', name: 'Goldstone', color: '#e0b33a', lengthKm: '5.888', elevationM: 11,
    copy: {
      en: {
        country: 'United Kingdom', tag: 'A fast, flowing lap on an old English airfield',
        description: 'Race Goldstone free in your browser: a 5.9 km high-speed circuit on a former airfield in England, built from real map data, LiDAR elevation and satellite imagery.',
        intro: 'Goldstone is a flat, wide and very fast lap laid out on an old wartime airfield in the English countryside. Its signature is a run of quick left-right changes of direction where a tidy line through the first bend sets up the whole sequence.',
        points: [
          'A sequence of high-speed esses where commitment and a clean line beat late braking.',
          'Wide, flat track with long kerbs you can use, and gravel waiting if you run too far.',
          'A long back straight where energy deployment pays off before a heavy stop.',
          'Built from OpenStreetMap layouts, 1 m LiDAR terrain and satellite imagery.',
        ],
      },
      zh: {
        country: '英国', tag: '英格兰旧机场上一条流畅的高速赛道',
        description: '在浏览器中免费驾驶 Goldstone：一条建在英格兰旧机场上、长 5.9 公里的高速赛道，依据真实地图、激光雷达高程和卫星影像打造。',
        intro: 'Goldstone 是一条平坦、宽阔、速度极快的赛道，建在英格兰乡间的一座旧机场上。它最有名的是一连串快速的左右变向，第一个弯的走线决定了整组弯道的节奏。',
        points: [
          '一组高速连续弯，果断和干净的走线比晚刹车更重要。',
          '赛道平坦宽阔，长路肩可以利用，跑得太宽就会冲进砂石区。',
          '长长的后直道上，电能释放的效果最明显，随后是一次重刹。',
          '依据 OpenStreetMap 布局、1 米精度激光雷达地形和卫星影像打造。',
        ],
      },
    },
  },
  {
    id: 'eau-bleue', name: 'Eau Bleue', color: '#2f6fe4', lengthKm: '6.990', elevationM: 102,
    copy: {
      en: {
        country: 'Belgium', tag: 'The longest lap, through the hills and forests of the Ardennes',
        description: 'Race Eau Bleue free in your browser: a 7 km circuit through the forests of the Belgian Ardennes with over 100 m of elevation change, built from real map data and LiDAR elevation.',
        intro: 'Eau Bleue is the longest and hilliest lap in FormulaZero: 7 km through the Ardennes forest with more than 100 metres between its lowest and highest points. It drops from a tight first hairpin into a valley, then climbs straight back out through a famous uphill kink onto a long straight.',
        points: [
          'More than 100 m of elevation change, with a steep climb taken flat out.',
          'A tight hairpin straight after the start, then long, fast sections through the trees.',
          'The longest lap in the game, so energy use over a lap matters more than anywhere else.',
          'Built from OpenStreetMap layouts, 1 m LiDAR terrain and satellite imagery.',
        ],
      },
      zh: {
        country: '比利时', tag: '最长的一圈，穿越阿登地区的山丘和森林',
        description: '在浏览器中免费驾驶 Eau Bleue：一条穿越比利时阿登森林、长 7 公里的赛道，高低落差超过 100 米，依据真实地图和激光雷达高程打造。',
        intro: 'Eau Bleue 是 FormulaZero 中最长、起伏最大的赛道：全长 7 公里，穿过阿登森林，最低点与最高点相差 100 多米。赛道从发车后的急弯下到谷底，随即沿着著名的上坡弯道一路爬升，接入长直道。',
        points: [
          '超过 100 米的高低落差，还有一段全油门冲上的陡坡。',
          '发车后紧接一个急弯，随后是林间长长的高速路段。',
          '游戏中最长的一圈，整圈的电量分配比任何赛道都重要。',
          '依据 OpenStreetMap 布局、1 米精度激光雷达地形和卫星影像打造。',
        ],
      },
    },
  },
  {
    id: 'sandia-park', name: 'Sandía Park', color: '#ff5a7a', lengthKm: '4.657', elevationM: 29,
    copy: {
      en: {
        country: 'Spain', tag: 'A complete all-round test in the hills of Catalonia',
        description: 'Race Sandía Park free in your browser: a 4.7 km all-round circuit in the hills of Catalonia, Spain, with fast sweepers, slow corners and big gravel traps.',
        intro: 'Sandía Park is the all-rounder: a long main straight, fast sweeping corners, slow technical sections and a long final corner onto the line. Big gravel traps punish a mistake, so it rewards consistency as much as speed.',
        points: [
          'A long main straight into a heavy stop for the first corner.',
          'Fast, sweeping corners where the car has to be balanced at speed.',
          'Gravel traps on the outside of most corners: run wide and you lose the lap.',
          'Built from OpenStreetMap layouts, regional survey elevation and satellite imagery.',
        ],
      },
      zh: {
        country: '西班牙', tag: '加泰罗尼亚山丘上的一次全面考验',
        description: '在浏览器中免费驾驶 Sandía Park：位于西班牙加泰罗尼亚山丘、长 4.7 公里的综合型赛道，有高速弯、慢速弯和大片砂石缓冲区。',
        intro: 'Sandía Park 是一条全能型赛道：长长的主直道、高速大弯、慢速技术路段，以及接入终点线的长长最后一弯。大片砂石区会惩罚每一个失误，稳定性和速度一样重要。',
        points: [
          '长主直道末端重刹进入第一个弯。',
          '高速大弯要求赛车在高速下保持平衡。',
          '大多数弯道外侧都有砂石区：跑宽了，这一圈就废了。',
          '依据 OpenStreetMap 布局、地区测绘高程和卫星影像打造。',
        ],
      },
    },
  },
  {
    id: 'bergspiel', name: 'Bergspiel', color: '#9b6cf0', lengthKm: '4.308', elevationM: 63,
    copy: {
      en: {
        country: 'Austria', tag: 'A short, steep lap in the Styrian mountains',
        description: 'Race Bergspiel free in your browser: a short 4.3 km circuit climbing through the green hills of Styria, Austria, with over 60 m of elevation change.',
        intro: 'Bergspiel is a short, punchy lap set into a hillside in the Austrian mountains. Three long straights climb and fall between a handful of heavy braking zones, so the lap rewards late braking and a good exit more than anywhere else.',
        points: [
          'An uphill drag to a tight hairpin at the top of the circuit.',
          'Heavy braking zones and short straights: close racing and plenty of overtaking.',
          'More than 60 m of elevation change in a 4.3 km lap.',
          'Built from OpenStreetMap layouts, 1 m LiDAR terrain and satellite imagery.',
        ],
      },
      zh: {
        country: '奥地利', tag: '施蒂利亚山区一条短而陡的赛道',
        description: '在浏览器中免费驾驶 Bergspiel：一条在奥地利施蒂利亚绿色山丘间爬升、长 4.3 公里的短赛道，高低落差超过 60 米。',
        intro: 'Bergspiel 是一条建在奥地利山坡上的短而紧凑的赛道。三条长直道在几个重刹区之间上下起伏，这里比任何地方都更奖励晚刹车和好的出弯。',
        points: [
          '一段上坡长直道，通向赛道最高处的急弯。',
          '重刹区多、直道短：缠斗激烈，超车机会多。',
          '4.3 公里的一圈里高低落差超过 60 米。',
          '依据 OpenStreetMap 布局、1 米精度激光雷达地形和卫星影像打造。',
        ],
      },
    },
  },
  {
    id: 'port-azur', name: 'Port Azur', color: '#ff8a5c', lengthKm: '3.288', elevationM: 41,
    copy: {
      en: {
        country: 'Monaco', tag: 'A tight street lap round a Riviera harbour',
        description: 'Race Port Azur free in your browser: a 3.3 km street circuit on the French Riviera coast, with barriers at the road edge, a tunnel and a harbour full of boats.',
        intro: 'Port Azur is the shortest and tightest lap in FormulaZero: 3.3 km of city streets with the barriers right beside the road. It climbs from the harbour to the square, drops through the slowest hairpin in the game, then runs through a tunnel and back along the water.',
        points: [
          'Barriers at the road edge all lap: there is no run-off to save a mistake.',
          'The slowest hairpin in the game, on a steep downhill.',
          'A tunnel along the sea, then a heavy stop into the harbour chicane.',
          'Built from OpenStreetMap streets and buildings, laser-scan heights and aerial photos.',
        ],
      },
      zh: {
        country: '摩纳哥', tag: '环绕里维埃拉海港的狭窄街道赛道',
        description: '在浏览器中免费驾驶 Port Azur：一条位于里维埃拉海岸、长 3.3 公里的街道赛道，护栏紧贴路边，有隧道和停满船只的海港。',
        intro: 'Port Azur 是 FormulaZero 中最短、最窄的赛道：3.3 公里的城市街道，护栏就在路边。赛道从海港爬升到广场，下坡通过游戏中最慢的发夹弯，再穿过隧道，沿着水边返回。',
        points: [
          '整圈护栏紧贴路边，没有缓冲区可以挽救失误。',
          '游戏中最慢的发夹弯，位于陡峭的下坡上。',
          '沿海的隧道，随后重刹进入海港减速弯。',
          '依据 OpenStreetMap 街道与建筑、激光扫描高程和航拍影像打造。',
        ],
      },
    },
  },
];

const T: Record<Lang, { length: string; elevation: string; country: string; about: string; car: string; carText: (howTo: string) => string;
  more: string; drive: (n: string) => string; free: string; boardTitle: (n: string) => string; loading: string; setTime: string;
  hubTitle: string; hubDesc: string; hubH1: string; hubLead: string; madeH: string; madeText: string }> = {
  en: {
    length: 'Length', elevation: 'Elevation change', country: 'Country', about: 'About the circuit', car: 'The car',
    carText: (h) => `You drive a hybrid-era open-wheel race car built to 2026-style rules: a turbo engine plus a big electric motor, a battery you charge under braking, and movable aero with a low-drag straight mode. How you spend the battery over a lap matters as much as your braking points. See <a href="${h}">how to play</a> for the controls and energy strategy.`,
    more: 'More tracks', drive: (n) => `Drive ${n}`, free: 'Free to play in your browser, no download.',
    boardTitle: (n) => `${n} leaderboard`, loading: 'Loading the fastest laps...', setTime: 'Set your own time',
    hubTitle: 'Racing tracks - Free browser racing game | FormulaZero',
    hubDesc: 'Eight real-world circuits rebuilt from map and elevation data, from Brianza Park and Eau Bleue to Pearl Marina. Race them free in your browser.',
    hubH1: 'Racing tracks',
    hubLead: 'Eight real-world circuits, rebuilt from map and elevation data, to race free in your browser. Set a time trial lap on the global leaderboard, race a ghost, or line up against up to seven other players online.',
    madeH: 'How the tracks are made',
    madeText: 'Each layout comes from OpenStreetMap data, with survey elevation and satellite imagery for the ground, kerbs, trees and buildings. Names are our own: FormulaZero is not affiliated with any circuit or racing series.',
  },
  zh: {
    length: '长度', elevation: '高低落差', country: '国家', about: '赛道介绍', car: '赛车',
    carText: (h) => `你驾驶的是一辆按 2026 年式规则打造的混合动力开轮赛车：涡轮发动机加强大的电机，刹车时充电的电池，以及带低阻直道模式的可变空气动力套件。一圈中如何分配电量，和刹车点一样重要。操作和能量策略请看<a href="${h}">玩法</a>。`,
    more: '更多赛道', drive: (n) => `驾驶 ${n}`, free: '在浏览器中免费游玩，无需下载。',
    boardTitle: (n) => `${n} 排行榜`, loading: '正在加载最快圈速...', setTime: '跑出你的成绩',
    hubTitle: '赛道 - 免费浏览器赛车游戏 | FormulaZero',
    hubDesc: '八条依据地图和高程数据重建的真实赛道，从 Brianza Park、Eau Bleue 到 Pearl Marina。在浏览器中免费驾驶。',
    hubH1: '赛道',
    hubLead: '八条依据地图和高程数据重建的真实赛道，在浏览器中免费驾驶。在全球计时赛排行榜上刷圈速、挑战幽灵车，或与最多七名玩家在线比赛。',
    madeH: '赛道是如何制作的',
    madeText: '每条赛道的布局都来自 OpenStreetMap 数据，并使用测绘高程和卫星影像还原地面、路肩、树木和建筑。赛道名称为我们自拟：FormulaZero 与任何赛道或赛事均无关联。',
  },
};

const LANGS: Lang[] = ['en', 'zh'];
const trackPath = (lang: Lang, id: string) => `${PREFIX[lang]}/tracks/${id}/`;
const trailerOf = (id: string) => VIDEOS[id] ?? (id === 'brianza-park' ? VIDEOS.trailer : undefined);
const alts = (f: (l: Lang) => string, lang: Lang) => Object.fromEntries(LANGS.filter((l) => l !== lang).map((l) => [l, f(l)]));

export function trackPages(): Page[] {
  const pages: Page[] = [];
  for (const lang of LANGS) {
    const t = T[lang], u = UI[lang];
    for (const tr of TRACK_PAGES) {
      const c = tr.copy[lang];
      const trailer = trailerOf(tr.id);
      const others = TRACK_PAGES.filter((o) => o !== tr).map((o) =>
        `<li><a href="${trackPath(lang, o.id)}">${o.name}</a> <span>${o.copy[lang].country} &middot; ${o.lengthKm} km</span></li>`).join('');
      pages.push({
        path: trackPath(lang, tr.id), lang, title: `${tr.name} - ${lang === 'en' ? 'Race it free in your browser' : '在浏览器中免费驾驶'} | FormulaZero`,
        description: c.description, image: `/press/${trailer?.file ?? 'trailer'}.jpg`, crumbs: [[u.tracks, `${PREFIX[lang]}/tracks/`], [tr.name, trackPath(lang, tr.id)]],
        alternates: alts((l) => trackPath(l, tr.id), lang), scripts: ['board.ts'],
        body: `<p class="crumbs"><a href="${PREFIX[lang]}/tracks/">${u.tracks}</a> / ${tr.name}</p>
<section class="hero" style="--tile:${tr.color}">
  <img src="/home/${tr.id}.webp" width="1280" height="714" alt="${tr.name}" fetchpriority="high" />
  <div class="hero-text">
    <h1>${tr.name}</h1>
    <p class="lead">${c.tag}${lang === 'zh' ? '。' : '. '}${t.free}</p>
    <a class="cta" href="/?map=${tr.id}&amp;mode=trial${lang === 'zh' ? '&amp;lang=zh' : ''}">${t.drive(tr.name)}</a>
  </div>
</section>
<dl class="stats">
  <div><dt>${t.length}</dt><dd>${tr.lengthKm} km</dd></div>
  <div><dt>${t.elevation}</dt><dd>~${tr.elevationM} m</dd></div>
  <div><dt>${t.country}</dt><dd>${c.country}</dd></div>
</dl>
<section>
  <h2>${t.about}</h2>
  <p>${c.intro}</p>
  ${list(c.points)}
</section>
${trailer ? xEmbed(trailer) : ''}
<section>
  <h2>${t.car}</h2>
  <p>${t.carText(`${PREFIX[lang]}/how-to-play/`)}</p>
</section>
${boardBox(tr.id, t.boardTitle(tr.name), t.loading, t.setTime, undefined, lang)}
<section>
  <h2>${t.more}</h2>
  <ul class="links">${others}</ul>
</section>`,
      });
    }
    const cards = TRACK_PAGES.map((tr) => `
  <li class="card" style="--tile:${tr.color}">
    <a href="${trackPath(lang, tr.id)}"><img src="/home/${tr.id}.webp" width="1280" height="714" alt="${tr.name}" loading="lazy" />
    <b>${tr.name}</b><span>${tr.copy[lang].country} &middot; ${tr.lengthKm} km &middot; ${tr.copy[lang].tag}</span></a>
  </li>`).join('');
    pages.push({
      path: `${PREFIX[lang]}/tracks/`, lang, title: t.hubTitle, description: t.hubDesc, crumbs: [[u.tracks, `${PREFIX[lang]}/tracks/`]],
      alternates: alts((l) => `${PREFIX[l]}/tracks/`, lang),
      graph: [{ '@type': 'ItemList', itemListElement: TRACK_PAGES.map((tr, i) =>
        ({ '@type': 'ListItem', position: i + 1, url: `https://playformula0.com${trackPath(lang, tr.id)}`, name: tr.name })) }],
      body: `<h1>${t.hubH1}</h1>
<p class="lead">${t.hubLead}</p>
<ul class="cards">${cards}
</ul>
<section>
  <h2>${t.madeH}</h2>
  <p>${t.madeText}</p>
  <a class="cta" href="${GAME[lang]}">${u.play}</a>
</section>`,
    });
  }
  return pages;
}

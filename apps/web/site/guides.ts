// Guides: how the car works and how to drive it faster. Figures come from packages/sim/src/params.ts and strategy.ts.
import { list, type Page } from './layout';

interface Guide { slug: string; title: string; short: string; description: string; h1: string; lead: string; body: string }

const GUIDES: Guide[] = [
  {
    slug: 'hybrid-race-car', title: 'The 2026 hybrid race car explained', short: 'Engine, electric motor, battery and active aero: what the car in FormulaZero is and why it drives the way it does.',
    description: 'How a 2026-spec hybrid race car works: a turbo engine plus a 350 kW electric motor, a 4 MJ battery, active aero with a straight mode, and what it means for your lap in FormulaZero.',
    h1: 'The 2026 hybrid race car explained',
    lead: 'The car in FormulaZero is built to the published 2026 technical regulations for top-level open-wheel racing. Half of its power is electric, its battery is tiny, and its wings move. Here is what that means for driving it.',
    body: `<section>
  <h2>Two power sources</h2>
  <p>A turbocharged engine makes about 400 kW (around 540 hp), limited by how much fuel it may burn per hour. Next to it sits an electric motor (the MGU-K) that adds up to 350 kW more, so with a charged battery the car has close to 750 kW (about 1,000 hp) in a car of about 780 kg.</p>
  <p>The electric power does not last to top speed. It is full up to 290 km/h, then tapers off and reaches zero at 345 km/h. Overtake boost keeps it at full power up to 337.5 km/h, at the cost of draining the battery faster.</p>
</section>
<section>
  <h2>A small battery</h2>
  <p>The battery can swing through only 4 MJ of energy, which the electric motor uses up in about 11 seconds at full power. A lap at Brianza Park has long stretches at full throttle, so you cannot deploy everywhere. The battery is recharged two ways:</p>
  ${list([
    '<b>Braking</b>: the electric motor works as a generator and turns braking into charge.',
    '<b>Superclipping</b>: at the end of long straights, at full throttle, the motor harvests up to 350 kW from the engine instead of driving the wheels. You lose a little top speed and gain charge for the next straight.',
  ])}
  <p>How much can be recharged per lap is capped too. Where to spend and where to harvest is the <a href="/guides/energy-strategy/">energy strategy</a>.</p>
</section>
<section>
  <h2>Active aero: corner mode and straight mode</h2>
  <p>The front and rear wings have two positions. In <b>corner mode</b> they make full downforce for grip in the turns. In <b>straight mode</b> the flaps open: downforce drops by about two thirds and drag by about a tenth, so the car is faster on the straights but has far less grip. By default the car switches to straight mode on its own on the straights, above 160 km/h, and back to corner mode before the braking zones. You can also pick the mode yourself (F on the keyboard).</p>
</section>
<section>
  <h2>The rest of the car</h2>
  ${list([
    'Eight forward gears, with upshifts at about 12,000 rpm. The gearbox is automatic unless you switch it off.',
    'Brakes strong enough for about 3.8 g at the end of the longest straights, with 57% of the braking on the front axle by default.',
    'Tyres that grip best around 95 °C and lose grip when they overheat from sliding.',
    'A 3.4 m wheelbase, the longest the rules allow.',
  ])}
  <p>Every number in the car is either a regulation figure or an estimate tuned against real lap data. See <a href="/guides/car-setup/">car setup</a> for what you can change.</p>
</section>`,
  },
  {
    slug: 'energy-strategy', title: 'Energy strategy guide', short: 'Qualifying, race or deploy-whenever-charged: where the battery goes and how to use overtake boost.',
    description: 'FormulaZero energy strategy guide: how the qualifying and race plans spend the battery, straight mode zones, superclipping, overtake boost and when to use each.',
    h1: 'Energy strategy guide',
    lead: 'With only 4 MJ in the battery, where you spend electric power decides your lap time as much as your braking does. FormulaZero plans it for you; this guide explains what the plans do and when to pick each.',
    body: `<section>
  <h2>How the plan works</h2>
  <p>When a track loads, the game splits the lap into straights and corners and simulates the lap to find where electric power gains the most time. It then:</p>
  ${list([
    'Marks straight-mode zones on the straights, where the wings open.',
    'Deploys the electric motor where each joule buys the most time, usually out of slow corners and up to the speed where the motor\'s power tapers off.',
    'Superclips at the end of the longest straights, harvesting at full throttle once the car is near top speed.',
    'Harvests under braking everywhere.',
  ])}
  <p>All of this happens as you drive: you press the throttle, and the car decides whether the electric motor adds power at that spot.</p>
</section>
<section>
  <h2>Pick a strategy</h2>
  <p>Open the setup panel (G) and choose <b>Energy strategy</b>:</p>
  ${list([
    '<b>Qualifying lap</b>: starts the lap with a full battery and spends it plus everything the lap harvests, leaving a small reserve at the line. The fastest choice for a single lap and the default in time trial.',
    '<b>Race (sustainable)</b>: spends only what the lap harvests back, so the battery ends each lap where it started. Slower per lap, but you can keep it up for a whole race. The default in multiplayer.',
    '<b>Deploy whenever charged</b>: full electric power whenever there is charge. It feels punchy, but the battery runs flat on the first long straight. On Brianza Park the planner\'s model lap is about 1.9 seconds slower this way than with the qualifying plan.',
  ])}
  <p>In time trial, once a lap is deleted for track limits the car saves the battery for your next lap: it deploys only what the rest of the lap can charge back. The pill under the battery shows <b>SAVE</b>; overtake boost still works. Rewound laps and Practice deploy as normal.</p>
</section>
<section>
  <h2>Overtake boost</h2>
  <p>Hold M or E (A on a controller) for overtake boost. It always deploys, whatever the plan says, and keeps full electric power up to 337.5 km/h. It is the tool for passing or defending in a race, and for the end of a straight where the plan would have stopped deploying. Use it with care: everything it spends is missing from the next straight.</p>
</section>
<section>
  <h2>Tips</h2>
  ${list([
    'Watch the battery gauge on the left of the dashboard in the HUD: if it is empty before a long straight, you used boost too early.',
    'In races, save boost for the straight after a corner where you are close behind someone.',
    'Leave the aero on auto until you know the track: switching to straight mode too early in a corner costs a lot of grip.',
  ])}
  <p>New to the car? Start with <a href="/guides/hybrid-race-car/">the hybrid race car explained</a>.</p>
</section>`,
  },
  {
    slug: 'braking-and-racing-line', title: 'Braking and the racing line', short: 'Where to brake, how to turn in and how to get on the power early: the basics of a fast lap.',
    description: 'How to brake later and take faster corners in FormulaZero: the racing line, braking points, trail braking, exits, kerbs and track limits.',
    h1: 'Braking and the racing line',
    lead: 'Most lap time is found in the braking zones and on corner exits. These are the basics every fast driver uses, and how the game helps you learn them.',
    body: `<section>
  <h2>The racing line</h2>
  <p>The fastest way through a corner is the widest arc: start from the outside edge, clip the inside at the apex, and let the car run out to the outside edge on the exit. A wider arc means more speed for the same grip. For slow corners before long straights, turn in a little later and take a later apex, so the car is straight sooner and you can get on the power earlier. The exit speed carries all the way down the straight.</p>
  <p>Turn on the <b>racing line</b> in the game to see the line and its braking zones drawn on the road. Learn the track with it, then turn it off.</p>
</section>
<section>
  <h2>Braking</h2>
  ${list([
    'Brake hard and in a straight line. The car stops in a remarkably short distance from top speed, so most players brake far too early at first.',
    'Use the distance boards (150, 100 and 50 m) before the slow corners as reference points, and move your braking point a few metres later each lap.',
    'Ease off the brake as you turn in (trail braking). Holding full brake while turning asks too much of the front tyres and the car runs wide.',
    'ABS is on by default and stops the wheels locking. Experienced drivers can switch it off in the setup panel for a little more braking control.',
  ])}
</section>
<section>
  <h2>Exits</h2>
  ${list([
    'Get the car pointed straight before you go to full throttle. Too much throttle with steering on spins the rear tyres.',
    'Traction control (level 3 of 5 by default) catches wheelspin. Lower levels let the rear slide more, which is faster in the right hands.',
    'The electric motor adds a big kick of torque out of slow corners, so be gentle with the throttle in first and second gear.',
  ])}
</section>
<section>
  <h2>Kerbs and track limits</h2>
  <p>You can use the kerbs, but a lap is deleted when all four tyres go past the white line, or when you hit a barrier (a light brush is fine). Grass and gravel slow the car and can spin it. Rewinding (X) helps you practise a corner, but it makes that lap invalid.</p>
</section>
<section>
  <h2>Learn from faster drivers</h2>
  <p>Pick a lap from the <a href="/leaderboard/">leaderboard</a> and race its ghost. Watching where a faster car brakes and how early it gets on the power is the quickest way to find time.</p>
</section>`,
  },
  {
    slug: 'car-setup', title: 'Car setup guide', short: 'Driving aids, steering feel, aero, brakes and differential: what each setting does and which ones count for the leaderboard.',
    description: 'FormulaZero car setup guide: traction control, ABS, gearbox, steering, aero balance, brake bias, differential and anti-roll bars, and which changes keep your laps ranked.',
    h1: 'Car setup guide',
    lead: 'The setup panel (G in the game) has driving aids, steering feel, and the car\'s full physical setup. Some settings are free to change for ranked laps; others put you in Practice.',
    body: `<section>
  <h2>Free to change: driving aids and steering</h2>
  <p>These never affect whether your lap posts to the leaderboard.</p>
  ${list([
    '<b>Traction control</b>: off, or 1 (least) to 5 (most). Default 3. Less traction control lets the rear tyres slip more on the exits.',
    '<b>ABS</b>: on by default. Off gives you full control of brake pressure, and the risk of locked wheels.',
    '<b>Auto gearbox</b>: on by default. Switch it off to shift with Space and Shift (RB and LB on a controller).',
    '<b>Energy strategy</b>: qualifying, race or deploy whenever charged. See the <a href="/guides/energy-strategy/">energy strategy guide</a>.',
    '<b>Steering</b>: presets, steering lock, how fast keys steer and return, controller stick curve and sensitivity, and mouse steering travel.',
  ])}
</section>
<section>
  <h2>Practice only: the car's physical setup</h2>
  <p>Ranked laps are set on the stock car, so everyone on the leaderboard drives the same machine. Change any of these and the game switches to <b>Practice</b>: laps still time, but do not post. The leaderboard offers a one-click way back to the stock car.</p>
  ${list([
    '<b>Aero</b>: downforce, drag and front-to-rear balance, separately for corner mode and straight mode. More downforce means more grip in corners and less top speed; more front balance makes the car turn in harder.',
    '<b>Tyres</b>: peak grip and how grip falls with load, front and rear.',
    '<b>Brakes</b>: brake bias (57% front by default) and maximum brake torque. More rear bias helps the car rotate on entry but makes it nervous.',
    '<b>Differential</b>: how much the rear wheels lock together on power and off it. More lock gives better traction out of slow corners, less lock lets the car turn more freely.',
    '<b>Anti-roll bars</b>: a stiffer front bar makes the car understeer, a stiffer rear bar makes it oversteer.',
    '<b>Engine braking</b>: how hard the car slows when you lift off.',
  ])}
  <p>Practice is a good place to feel what each part of the setup does. Then go back to stock and put a lap on the board.</p>
</section>`,
  },
];

export function guidePages(): Page[] {
  const pages: Page[] = GUIDES.map((g) => ({
    path: `/guides/${g.slug}/`, lang: 'en', title: `${g.title} | FormulaZero`, description: g.description,
    crumbs: [['Guides', '/guides/'], [g.title, `/guides/${g.slug}/`]],
    graph: [{ '@type': 'Article', headline: g.h1, description: g.description, author: { '@type': 'Person', name: 'Dimi', url: 'https://x.com/builtbydimi' },
      datePublished: '2026-11-26', mainEntityOfPage: `https://playformula0.com/guides/${g.slug}/` }],
    body: `<p class="crumbs"><a href="/guides/">Guides</a> / ${g.title}</p>
<h1>${g.h1}</h1>
<p class="lead">${g.lead}</p>
${g.body}
<section>
  <h2>More guides</h2>
  <ul class="links">${GUIDES.filter((o) => o !== g).map((o) => `<li><a href="/guides/${o.slug}/">${o.title}</a></li>`).join('')}</ul>
  <a class="cta" href="/">Play free</a>
</section>`,
  }));
  pages.unshift({
    path: '/guides/', lang: 'en', title: 'Guides - Drive faster in FormulaZero',
    description: 'Guides for FormulaZero, the free browser racing game: the 2026 hybrid race car explained, energy strategy, braking and the racing line, and car setup.',
    crumbs: [['Guides', '/guides/']],
    body: `<h1>Guides</h1>
<p class="lead">How the car works and how to drive it faster. New to FormulaZero? Start with <a href="/how-to-play/">how to play</a>.</p>
<ul class="guides">${GUIDES.map((g) => `<li><a href="/guides/${g.slug}/"><b>${g.title}</b><span>${g.short}</span></a></li>`).join('')}</ul>`,
  });
  return pages;
}

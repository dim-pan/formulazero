// Press kit, updates, fair play and terms.
import { list, VIDEOS, xEmbed, type Page } from './layout';

const DISCORD = 'https://discord.gg/EcjSQCQSw';
const CONTACT = 'hello@builtbydimi.com';

const press: Page = {
  path: '/press/', lang: 'en', title: 'Press kit - Trailers, screenshots and facts | FormulaZero',
  description: 'FormulaZero press kit: a free browser racing game with a 2026-spec hybrid race car. Fact sheet, trailers, screenshots, logo and contact.',
  crumbs: [['Press kit', '/press/']],
  body: `<h1>Press kit</h1>
<p class="lead">FormulaZero is a free racing game that runs in your browser. You drive a hybrid-era open-wheel race car built to 2026-style rules on real-world circuits rebuilt from map and elevation data. Everything here is free to use in coverage of the game.</p>
<a class="cta" href="/">Play free</a>
<section>
  <h2>Fact sheet</h2>
  <dl class="facts">
    <dt>Game</dt><dd>FormulaZero</dd>
    <dt>Developer</dt><dd>Dimi (<a href="https://x.com/builtbydimi" rel="noopener">@builtbydimi</a>)</dd>
    <dt>Released</dt><dd>November 2026, with updates every week since (see <a href="/updates/">updates</a>)</dd>
    <dt>Platform</dt><dd>Web browser on Windows, macOS and Linux; phones with touch controls</dd>
    <dt>Price</dt><dd>Free, no download, no sign-up</dd>
    <dt>Website</dt><dd><a href="https://playformula0.com/">playformula0.com</a></dd>
    <dt>Players</dt><dd>Single player time trial; online multiplayer for up to 8 cars</dd>
    <dt>Controls</dt><dd>Keyboard, mouse, controller, racing wheel, touch, or a phone as the steering wheel</dd>
  </dl>
</section>
<section>
  <h2>About the game</h2>
  <p>FormulaZero puts a 2026-spec hybrid race car in your browser. The car follows the published 2026 technical rules: a turbo engine and a 350 kW electric motor, a small battery charged under braking, and movable aerodynamics with a low-drag straight mode. Tyres heat up and lose grip when they overheat, and every lap is a puzzle of where to spend the battery.</p>
  <p>The eight circuits, from <a href="/tracks/brianza-park/">Brianza Park</a> in Italy and <a href="/tracks/eau-bleue/">Eau Bleue</a> in Belgium to <a href="/tracks/pearl-marina/">Pearl Marina</a> in the United Arab Emirates (<a href="/tracks/">all tracks</a>), are rebuilt from OpenStreetMap layouts, survey elevation and satellite imagery. Players set laps on a global <a href="/leaderboard/">leaderboard</a>, race the ghosts of faster drivers, and race each other online with Elo-style <a href="/rankings/">driver rankings</a>.</p>
  <p>On X: the <a href="${VIDEOS.trailer.post}" rel="noopener">launch video</a> (over 215,000 views) and the <a href="${VIDEOS.multiplayer.post}" rel="noopener">multiplayer launch video</a>.</p>
</section>
<section>
  <h2>Features</h2>
  ${list([
    'A 2026-spec hybrid race car: turbo engine plus 350 kW electric motor, energy strategy and active aero.',
    'Eight real-world circuits rebuilt from map, elevation and satellite data.',
    'Time trial with a global leaderboard, verified laps and ghost cars.',
    'Online multiplayer for up to eight cars, with public quick play, private rooms and ranked driver ratings.',
    'Keyboard, controller, racing wheel and touch controls, or use a phone as the steering wheel.',
    'Time of day from morning to dusk, with a physically based sky.',
    'Runs in the browser with WebGL 2, and picks graphics settings to suit the computer.',
  ])}
</section>
<section>
  <h2>Trailers</h2>
  <div class="videos">
    ${Object.values(VIDEOS).map(xEmbed).filter(Boolean).join('\n    ')}
  </div>
  <p class="muted">Ask for the full 1080p video files at <a href="mailto:${CONTACT}">${CONTACT}</a>.</p>
</section>
<section>
  <h2>Screenshots and logo</h2>
  <ul class="assets">
    <li><a href="/og-image.jpg" download><img src="/og-image.jpg" alt="FormulaZero key art" loading="lazy" />Key art (1200x630)</a></li>
    <li><a href="/home/brianza-park.webp" download><img src="/home/brianza-park.webp" alt="Brianza Park" loading="lazy" />Brianza Park (1280x714)</a></li>
    <li><a href="/home/dois-lagos.webp" download><img src="/home/dois-lagos.webp" alt="Dois Lagos" loading="lazy" />Dois Lagos (1280x714)</a></li>
    <li><a href="/home/pearl-marina.webp" download><img src="/home/pearl-marina.webp" alt="Pearl Marina" loading="lazy" />Pearl Marina (1280x714)</a></li>
    <li><a href="/home/goldstone.webp" download><img src="/home/goldstone.webp" alt="Goldstone" loading="lazy" />Goldstone (1280x714)</a></li>
    <li><a href="/home/eau-bleue.webp" download><img src="/home/eau-bleue.webp" alt="Eau Bleue" loading="lazy" />Eau Bleue (1280x714)</a></li>
    <li><a href="/home/sandia-park.webp" download><img src="/home/sandia-park.webp" alt="Sandía Park" loading="lazy" />Sandía Park (1280x714)</a></li>
    <li><a href="/home/bergspiel.webp" download><img src="/home/bergspiel.webp" alt="Bergspiel" loading="lazy" />Bergspiel (1280x714)</a></li>
    <li><a href="/home/port-azur.webp" download><img src="/home/port-azur.webp" alt="Port Azur" loading="lazy" />Port Azur (1280x714)</a></li>
    <li><a href="/home/multiplayer.webp" download><img src="/home/multiplayer.webp" alt="Multiplayer" loading="lazy" />Multiplayer (960x549)</a></li>
    <li><a href="/announce/ghosts.jpg" download><img src="/announce/ghosts.jpg" alt="Ghost cars" loading="lazy" />Ghost cars</a></li>
    <li><a href="/icon-512.png" download><img src="/icon-512.png" alt="FormulaZero icon" loading="lazy" style="object-fit:contain;background:#0a0d12" />Icon (512x512)</a></li>
  </ul>
</section>
<section>
  <h2>Contact</h2>
  <p>Email <a href="mailto:${CONTACT}">${CONTACT}</a>, message <a href="https://x.com/builtbydimi" rel="noopener">@builtbydimi</a> on X, or join the <a href="${DISCORD}" rel="noopener">Discord</a>.</p>
  <p class="muted">FormulaZero is an independent game. It is not affiliated with, endorsed by or connected to any racing series, team, driver or circuit. Circuit names are our own.</p>
</section>`,
};

const UPDATES: { date: string; title: string; items: string[]; video?: string }[] = [
  { date: '2026-11-26', title: 'Four new circuits', items: [
    'New circuits: <a href="/tracks/goldstone/">Goldstone</a> in the United Kingdom, <a href="/tracks/eau-bleue/">Eau Bleue</a> in Belgium, <a href="/tracks/sandia-park/">Sandía Park</a> in Spain and <a href="/tracks/bergspiel/">Bergspiel</a> in Austria.',
    'Cleaner run-off: grass, gravel and tarmac now meet in smooth lines, and the racing line guide is re-planned on four tracks.',
  ] },
  { date: '2026-11-26', title: 'Smoother loading', items: [
    'The game stays responsive to clicks and key presses while a track loads.',
    'Downloads retry on a bad connection, and optional parts that fail no longer stop the game from starting.',
  ] },
  { date: '2026-11-19', title: 'Driver rankings and ghost cars', items: [
    'Public multiplayer races now give every driver an Elo-style rating, with global <a href="/rankings/">rankings</a> and a Profile tab.',
    'Race any leaderboard lap as a ghost car in time trial.',
    'Announcements in the game now queue up, so you never miss one.',
  ] },
  { date: '2026-11-18', title: 'Your controls, your way', items: [
    'Rebind every keyboard key and controller button.',
    'Steer with the mouse, switched on in Controls.',
    'Fixed rare crashes that could launch the car into the sky.',
  ] },
  { date: '2026-11-15', title: 'Season 1', items: [
    'Fresh leaderboards for Season 1. Season 0 times stay viewable on the home screen.',
    'Ranked laps are set on the stock car. Change the setup and you are in Practice, where laps still time but do not post.',
    'Track limits only apply once all four tyres are past the white line.',
  ] },
  { date: '2026-11-14', title: 'Racing wheels and track limits', items: [
    'Racing wheel support, with Logitech presets and a setup wizard.',
    'Leaderboard filters for keyboard, controller, wheel and phone, with an icon for the input each lap was set with.',
    'Track limits: laps that cut the track are deleted, and races hand out penalties.',
    'Multiplayer rooms default to the race energy strategy.',
  ] },
  { date: '2026-11-12', title: 'Public multiplayer', items: [
    'Quick play drops you into a public race. Vote for the next track, spectate a race in progress and race again with one click.',
    'Time trial invites you to join a public race when one is open.',
  ] },
  { date: '2026-11-10', title: 'Multiplayer races', video: 'multiplayer', items: [
    'Race up to eight cars online, with a livery for every grid slot and race rooms you can name.',
  ] },
  { date: '2026-11-09', title: 'Pearl Marina and a new home screen', video: 'pearl-marina', items: [
    'New circuit: <a href="/tracks/pearl-marina/">Pearl Marina</a>, a marina circuit in the United Arab Emirates.',
    'A home screen to pick a mode and a track.',
    'Volumetric mist, sun rays and a hazier sky.',
  ] },
  { date: '2026-11-07', title: 'Dois Lagos and phone steering', video: 'dois-lagos', items: [
    'New circuit: <a href="/tracks/dois-lagos/">Dois Lagos</a>, a short and hilly lap in Brazil.',
    'Use your phone as the steering wheel: scan a QR code and tilt to steer.',
    'Change track from the track name in the game.',
  ] },
  { date: '2026-11-06', title: 'Launch week', video: 'trailer', items: [
    'Save your player to a Google account and sign back in on any computer.',
    'Realistic brakes, five levels of traction control and tyre temperatures.',
    'A racing line guide with braking zones, and quality presets for slower computers.',
    'The launch video on X passed 215,000 views.',
  ] },
  { date: '2026-11-05', title: 'FormulaZero is out', items: [
    'A 2026-spec hybrid race car on <a href="/tracks/brianza-park/">Brianza Park</a>, with a global time trial leaderboard.',
    'Touch controls for phones.',
  ] },
];

const fmtDate = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

const updates: Page = {
  path: '/updates/', lang: 'en', title: 'Updates - What is new in FormulaZero',
  description: 'Every FormulaZero update: new tracks, multiplayer, driver rankings, ghost cars, racing wheel support and more, newest first.',
  crumbs: [['Updates', '/updates/']],
  graph: [{ '@type': 'Blog', name: 'FormulaZero updates', blogPost: UPDATES.map((u) =>
    ({ '@type': 'BlogPosting', headline: u.title, datePublished: u.date, url: `https://playformula0.com/updates/#${u.date}` })) }],
  body: `<h1>Updates</h1>
<p class="lead">What is new in FormulaZero, newest first. Follow <a href="https://x.com/builtbydimi" rel="noopener">@builtbydimi</a> or join the <a href="${DISCORD}" rel="noopener">Discord</a> to hear about updates as they land.</p>
<div class="log">
${UPDATES.map((u) => `<article id="${u.date}">
  <time datetime="${u.date}">${fmtDate(u.date)}</time>
  <h2>${u.title}</h2>
  ${list(u.items)}
  ${u.video ? xEmbed(VIDEOS[u.video]) : ''}
</article>`).join('\n')}
</div>
<a class="cta" href="/">Play free</a>`,
};

const fairPlay: Page = {
  path: '/fair-play/', lang: 'en', title: 'Fair play - How laps and races are checked | FormulaZero',
  description: 'How FormulaZero keeps the leaderboard fair: lap checks, the stock car rule, track limits, input replays and multiplayer rules.',
  crumbs: [['Fair play', '/fair-play/']],
  body: `<h1>Fair play</h1>
<p class="lead">The leaderboard only means something if every time on it was driven fairly. Here is how laps and races are checked.</p>
<section>
  <h2>Time trial laps</h2>
  ${list([
    'Every lap is sent with its sector times and a replay of the driver\'s inputs. The server checks the lap time is possible on that track, the sectors add up, and the game version is current.',
    'Ranked laps use the stock car. Driving aids (traction control, ABS, the automatic gearbox) and steering feel are yours to choose, but changing the car\'s physical setup puts you in Practice, where laps still time but do not post. The replay records the setup, so the server can check.',
    'Track limits: a lap is deleted when all four tyres go past the white line.',
    'Barriers: a light brush is fine, but a lap is deleted when the car hits or leans on one.',
    'Rewinding during a lap makes that lap invalid.',
    'Each player can post a limited number of laps per minute.',
  ])}
  <p>Replays are stored with every posted lap, so any time on the board can be looked at again. They also power the ghost cars you can race.</p>
</section>
<section>
  <h2>Multiplayer</h2>
  ${list([
    'Each player\'s game runs their own car, and the game server sanity-checks every car\'s movement.',
    'Cutting the track or leaning on the barriers in a race brings warnings, then time penalties. Being pushed into a barrier does not count.',
    'Only public races count for driver ratings, and quitting a race counts as finishing last.',
  ])}
</section>
<section>
  <h2>Names and behaviour</h2>
  ${list([
    'Display names must be 3 to 16 letters, numbers, spaces, dots, dashes or underscores.',
    'No offensive names, impersonation or harassment. We remove names and laps that break these rules.',
  ])}
</section>
<section>
  <h2>Report a problem</h2>
  <p>Seen a time that looks wrong, or a name that should not be there? Email <a href="mailto:${CONTACT}">${CONTACT}</a> or tell us on <a href="${DISCORD}" rel="noopener">Discord</a> with the track and the name.</p>
</section>`,
};

const terms: Page = {
  path: '/terms/', lang: 'en', title: 'Terms of use | FormulaZero',
  description: 'The terms for playing FormulaZero, the free browser racing game.',
  crumbs: [['Terms', '/terms/']],
  body: `<div class="legal">
<h1>Terms of use</h1>
<p class="muted">FormulaZero, playformula0.com. Last updated 27 December 2026.</p>
<h2>The game</h2>
<p>FormulaZero is a free game you play in your browser. By playing it you agree to these terms. If you do not agree, please do not play.</p>
<h2>Your account</h2>
<p>An anonymous player account is made when you play, so your laps can go on the leaderboard. You can choose to save it to a Google account. You are responsible for what happens under your account. How we handle your data is in the <a href="/privacy.html">privacy notice</a>.</p>
<h2>Fair play</h2>
<p>Do not cheat, tamper with the game or its servers, post laps or race results that were not driven in the game as released, or use automated tools to play. Do not choose offensive or misleading names or harass other players. We may remove laps, names, ratings or accounts that break these rules, as described on the <a href="/fair-play/">fair play</a> page.</p>
<h2>What we own</h2>
<p>The FormulaZero name, logo and videos belong to FormulaZero. The game's code is open source under the GNU AGPL, version 3 or later, and its artwork and sounds are under CC BY-SA 4.0, except third-party material under its own licence (such as map, elevation and imagery data, credited in the game). You may share screenshots and videos of your play, and press may use the <a href="/press/">press kit</a>. Circuit names are our own; FormulaZero is not affiliated with any racing series, team, driver or circuit.</p>
<h2>No guarantees</h2>
<p>The game is provided as it is, for free. We work to keep it running and fair, but we do not promise it will always be available, error free, or that leaderboards, ratings or saved data will never be reset or lost. We may change or end features at any time.</p>
<h2>Liability</h2>
<p>To the extent the law allows, FormulaZero is not liable for any loss arising from playing the game. Nothing in these terms limits rights you have that cannot be limited by law.</p>
<h2>Changes</h2>
<p>We may update these terms. The date at the top shows the latest version; continuing to play means you accept it.</p>
<h2>Contact</h2>
<p>Email <a href="mailto:${CONTACT}">${CONTACT}</a>.</p>
</div>`,
};

export const infoPages = (): Page[] => [press, updates, fairPlay, terms];

import './idleTimeout'; // must run before the atmosphere library loads
import * as THREE from 'three';
import { Car, type AeroMode, type CarState } from '@fz/sim/car';
import { InputShaper } from '@fz/sim/input';
import { car2026 } from '@fz/sim/params';
import { v3 } from '@fz/sim/math';
import { CameraRig } from './camera';
import { createCarMesh } from './carMesh';
import { botRaceFrom, botRaceTo } from './bots/config';
import type { BotSession } from './bots/session';
import { LIVERIES, liveryForSlot, slotColor } from './car/liveries';
import { ICONS } from './icons';
import { Controls } from './controls';
import { Hud } from './hud';
import { createWorld } from './scene';
import { addGraphics, createTuning, settingsOnTop } from './tuning';
import { TIERS, fullScale, gpu, graphics, graphicsTier, type AAMode } from './graphics';
import { showSlowTips } from './slowTips';
import { Banners } from './banners';
import { WheelSetup } from './wheelSetup';
import { CrashHint } from './crashHint';
import { BUILD_ID, frameStage, guarded, onGuardedError } from './frameStage';
import { Announcements, announcementsOn } from './announcements';
import { DEVICES, type Device } from './segments';
import { OnlineToast } from './onlineToast';
import { qFromAxisAngle, qRotate } from '@fz/sim/math';
import { createAutoGraphics } from './autoGraphics';
import { SurfaceSpray } from './particles';
import { DebugOverlay } from './debug';
import { DEFAULT_TIME, TIMES_OF_DAY, loadTimeOfDay, saveTimeOfDay, timeOfDayDate } from './timeOfDay';
import { setOrigin } from './atmosphere';
import { FLAGS, trackHref, trackLinks, trackPicker, type TrackPicker } from './flags';
import { ACTIVE_TRACKS, DEFAULT_TRACK, activeTrack, trackInfo } from '../track/registry';
import { SUPERCLIP_KW, centrelinePath, Deployer, deployWhileSaving, inZones, planEnergy, type EnergyMode, type EnergyPlan } from '@fz/sim/strategy';
import { ENERGY_CHOICES, ENERGY_MODES, defaultEnergy, type EnergyChoice } from './energyModes';
import { CommunityError, DRAFT_ID, community, communityUrl, isCommunityMap, loadCommunity, mapParam, racelineOf } from '../track/community';
import { startBefore } from '@fz/sim/track/load';
import { Telemetry } from './telemetry';
import { CarAudio } from './audio';
import { Minimap } from './minimap';
import { formatLap, LapTimer, loadBest, saveBest } from './laptimer';
import type { TimingView } from './hud';
import { LeaderboardView } from './leaderboard';
import { INPUT_LABEL, inputOf } from './inputs';
import { IntroOverlay, introSeen } from './intro';
import { createRacingLine, lineChosen, lineOpts, saveLine } from './racingLine';
import { racingLine } from '@fz/sim/track/racingLine';
import { loading } from './loading';
import { failStartup, loadErrorProps, probeWebGL, watchStartup } from './startupFailure';
import { MobileShell } from './mobile';
import { phoneLanding, playingOnPhone, skipPhoneLanding } from './phoneLanding';
import { blockInAppBrowser, detectInAppBrowser } from './inAppBrowser';
import { TouchControls, isTouchDevice } from './touch';
import { TILT_FAIL_TEXT, touchSteer } from './touchSteer';
import { viewHeight, viewWidth } from './viewSize';
import { mouseSteer, mouseSteerHud } from './mouseSteer';
import { PhonePair } from './phonePair';
import { signallingAvailable } from '../pad/link';
import { lang, startI18n, tr } from './i18n';
import { identify, initAnalytics, setSuper, track as trackEvent, trackExit } from './analytics';
import { Online, fetchGhost, inputsPath, takeAuthError, type BoardRow } from './online';
import { Social } from './feedback';
import { ReplayFlag, ReplayRecorder, asStored, toBase64 } from './replay';
import { GhostPlayer, GhostRecorder, attachInputs, decodeGhost, encodeGhost, encodeInputs, gunzip, type Ghost } from './ghostTrace';
import { GhostCar } from './ghostCar';
import { BestGhost, compareOn, isBest } from './bestGhost';
import { CompareButton } from './compare';
import { HudLayout } from './hudLayout';
import { SIM_VERSION, dailyChallenge } from '@fz/sim/rules';
import { parseCommunityId } from '@fz/sim/trackSpec';
import { setupChanged } from '@fz/sim/setup';
import { collideWalls, loadTrack } from '../track';
import { createTrackMesh } from '../track/mesh';
import type { GroundScatter } from '../track/scatter';
import { createDressing } from '../track/dressing';
import { createCity, type City } from '../track/city';
import type { Seat } from '../track/dressing/stands';
import { CrowdField } from './crowdAudio';
import { createBarrierKit } from '../track/dressing/barrierKit';
import { createBrakeMarkers } from '../track/dressing/markers';
import { createTrees } from '../track/dressing/trees';
import { ART, TRACK_ART } from './homeArt';
import { addDiscordButton } from './discord';
import { HOME_SCREEN, MULTIPLAYER, PATCH } from './features';
import { startPatch } from './patch';
import { LeaveConfirm } from './leaveConfirm';
import { endsIn, homeScreen, homeVisit, inviteRoom, linkSkipsHome, type HomeRoom } from './home';
import { laptopNoteFirst } from './laptopNote';
import { justMoved } from './multiplayer/client';
import { Lobby, MpSession } from './multiplayer/session';
import { ROOM_CODE_RE } from '@fz/net/messages';
import { gridPose } from '@fz/sim/track/grid';
import { binds } from './bindings';
import { esc } from './html';
import { openSignIn } from './signin';
import { connectScreen } from './connect';
import { collideCars } from '@fz/sim/contact';
import { LIMITS_CUT_MS, LIMITS_NEXT_LAP_M, LIMITS_WARNINGS, PUSHED_S, BarrierTouch, TrackLimits, limitsPenaltyMs, planTimes, tyresOff, type BarrierEvent, type LimitsEvents } from '@fz/sim/track/limits';

const PHYSICS_HZ = 2000;
const DT = 1 / PHYSICS_HZ;
const AERO_MODES: AeroMode[] = ['auto', 'straight', 'corner']; // F: first press opens straight mode
let aeroMode: AeroMode = 'auto'; // kept across resets, so the replay header says what each stint starts in

// ?trailer=1 (dev builds only): autopilot on the racing line plus cinematic cameras for recording a trailer.
const trailerMode = import.meta.env.DEV && new URLSearchParams(location.search).has('trailer');
startPatch();
initAnalytics();
startI18n();
setSuper({ ui_lang: lang });
watchStartup();
// ?connect=CODE: approving the creator kit on this player's computer; nothing else loads.
{
  const code = new URLSearchParams(location.search).get('connect');
  if (code !== null) { loading.active = false; await connectScreen(code.trim().toUpperCase()); }
}
// A player-made track in the link is fetched and built first, so everything below finds it like any other track.
{
  const q = new URLSearchParams(location.search), map = q.get('map');
  // A draft from an in-app browser carries its track in the query: back to the hash, which never reaches a server.
  if (map === DRAFT_ID && q.has('t')) {
    const t = q.get('t');
    q.delete('t');
    history.replaceState(null, '', `${location.pathname}?${q}#t=${t}`);
  }
  if (map === DRAFT_ID) window.addEventListener('hashchange', () => location.reload()); // another draft pasted into this tab
  if (isCommunityMap(map) && !q.has('room') && (q.get('mode') === 'trial' || !HOME_SCREEN)) {
    try {
      const c = await loadCommunity(map, location.hash);
      document.querySelector('#loader .ld-sub')!.textContent = c.link ? 'PLAYER TRACK' : 'TRACK DRAFT';
      trackEvent('community_track_opened', { map: c.link ? c.id : DRAFT_ID, theme: c.theme });
    } catch (e) {
      if (!(e instanceof CommunityError)) throw e;
      trackEvent('community_track_failed', { map: map.slice(0, 60), reason: e.message.slice(0, 200) });
      loading.showError(e.message);
      const home = document.createElement('a');
      home.href = '/';
      home.className = 'ld-home';
      home.textContent = 'Play FormulaZero';
      document.querySelector('#loader .ld-status')!.after(home);
      loading.active = false;
      await new Promise(() => {}); // nothing to play: the message stays up
    }
  }
}
const urlTrack = (activeTrack(new URLSearchParams(location.search).get('map')) ?? DEFAULT_TRACK).id;
// Home screen (VITE_HOME_SCREEN): pick a mode and track first. A link with a mode and all it needs skips it:
// an invite (?room=CODE, with VITE_MULTIPLAYER) or ?mode=trial with a track (kept when switching track in game).
const homeFirst = (() => {
  const q = new URLSearchParams(location.search);
  return HOME_SCREEN && !trailerMode && !linkSkipsHome(q) && q.get('map') !== 'pad';
})();
// Phones: with the home screen on, a note says it plays best on a laptop, once they pick a track or at once on a
// direct link; without it, the old "play this on your computer" landing. The game only loads if they play anyway.
const linkNote = HOME_SCREEN && !homeFirst && !trailerMode && new URLSearchParams(location.search).get('map') !== 'pad';
if (isTouchDevice()) void touchSteer().resume(); // early, so an iOS prompt comes from a menu tap, not mid-drive
if (isTouchDevice() && (homeFirst || linkNote)) {
  skipPhoneLanding();
  if (linkNote && !playingOnPhone()) await laptopNoteFirst(urlTrack);
} else if (isTouchDevice()) await phoneLanding(urlTrack);
let mpFromMenu: { created: boolean; contact: boolean; online: boolean } | null = null; // how a race was entered from the menu
const invitedTo = inviteRoom(new URLSearchParams(location.search)); // an invite link (analytics: how players reach a room)
let homeRoom: HomeRoom | null = null; // the race room inside the menu, until the race starts
if (homeFirst) {
  const choice = await homeScreen(urlTrack, invitedTo);
  touchSteer().onFail = null; // shown once the game is ready
  if (choice.mode === 'multiplayer') { mpFromMenu = { created: choice.created, contact: choice.contact, online: !!choice.online }; homeRoom = choice.lobby ?? null; }
  const u = new URL(location.href);
  u.searchParams.set('map', choice.track);
  if (choice.mode === 'trial') { u.searchParams.set('mode', 'trial'); u.searchParams.delete('room'); } else if (choice.mode === 'race') {
    botRaceTo(u.searchParams, choice.race);
    u.searchParams.delete('room');
  } else if (choice.mode === 'daily') {
    u.searchParams.set('mode', 'daily');
    u.searchParams.set('day', choice.day);
    u.searchParams.delete('room');
  } else {
    u.searchParams.delete('mode');
    u.searchParams.set('room', choice.room);
    if (!choice.contact) u.searchParams.set('contact', 'off'); // only read when this player creates the room
    if (choice.public) u.searchParams.set('public', '1'); else u.searchParams.delete('public');
  }
  u.searchParams.delete('home');
  history.replaceState(null, '', u);
}
// In-app browsers (Instagram etc.) are portrait-locked: playing needs a real browser. A blocked page is not a failed load.
if (!PATCH && detectInAppBrowser(navigator.userAgent)) loading.active = false;
if (!PATCH) await blockInAppBrowser();
// Session start: into the sim (the menu is gone, the track starts loading), with how the player got here.
if (!trailerMode) {
  const q = new URLSearchParams(location.search), touch = isTouchDevice(), full = fullScale();
  const room = q.get('room')?.toUpperCase() ?? '';
  const race = MULTIPLAYER && ROOM_CODE_RE.test(room);
  trackEvent('session_started', {
    entry: justMoved(race ? room : null) ? 'track_vote' : homeVisit ? 'home' : 'link', mode: race ? 'multiplayer' : q.get('mode') ?? 'trial',
    ...(race ? { room, created: mpFromMenu?.created ?? null, contact: mpFromMenu?.contact ?? null } : {}),
    track: q.get('map') === 'pad' ? 'pad' : (activeTrack(q.get('map')) ?? DEFAULT_TRACK).id,
    device: touch ? 'touch' : 'desktop', phone_play_anyway: touch ? playingOnPhone() : null,
    width: innerWidth, height: innerHeight, dpr: devicePixelRatio,
    graphics: graphics.auto ? 'auto' : TIERS[graphicsTier(graphics, graphics.scale ?? full, full)],
    time_of_day: race ? DEFAULT_TIME : q.get('mode') === 'daily' ? dailyChallenge(q.get('day') ?? '')?.time ?? null : loadTimeOfDay(), // races are always in the afternoon
    ...(q.get('mode') === 'daily' ? { day: q.get('day') } : {}),
    ...homeVisit,
  });
}
// The track to load (registry.ts); an unknown or disabled id loads the default track. 'pad' is the dev test pad.
const requestedMap = new URLSearchParams(location.search).get('map');
const trackMeta = activeTrack(requestedMap) ?? DEFAULT_TRACK;
const mapId = requestedMap === 'pad' ? 'pad' : trackMeta.id;
// The loading screen: this track's name and photo.
document.querySelector('#loader .ld-title')!.textContent = mapId === 'pad' ? 'Test pad' : trackMeta.name;
document.documentElement.style.setProperty('--ld-bg', `url(${TRACK_ART.has(mapId) ? `${ART}${mapId}.webp` : `${import.meta.env.BASE_URL}loader-bg.webp`})`);
// ?mode=daily&day=YYYY-MM-DD: that day's challenge, when this is its track (the home screen sends only today's).
const dailyCh = (() => {
  const q = new URLSearchParams(location.search), c = q.get('mode') === 'daily' ? dailyChallenge(q.get('day') ?? '') : null;
  return c && c.track === mapId ? c : null;
})();
if (dailyCh) document.querySelector('#loader .ld-sub')!.textContent = 'DAILY CHALLENGE';
// An old track id in ?map= becomes the current one in the address bar.
if (requestedMap && requestedMap !== 'pad' && requestedMap !== mapParam(mapId) && activeTrack(requestedMap)) history.replaceState(null, '', trackHref(mapParam(mapId)));
// ?room=CODE: a multiplayer race on this track (from the home screen or an invite link).
const roomParam = new URLSearchParams(location.search).get('room')?.toUpperCase() ?? null;
const roomLink = MULTIPLAYER && roomParam && ROOM_CODE_RE.test(roomParam) ? roomParam : null;
if (roomLink) document.querySelector('#loader .ld-sub')!.textContent = 'MULTIPLAYER';
// ?mode=race: against the computer, on this track (bots/).
const botRace = roomLink || mapId === 'pad' || trailerMode ? null : botRaceFrom(new URLSearchParams(location.search));
if (botRace) document.querySelector('#loader .ld-sub')!.textContent = 'RACE';
// The room opens at once, over the loading screen: players gather and invite while the game loads behind.
// While it is in the menu the game stays silent; the race start closes the menu and turns the sound on.
// Made before the room can open or close it, which may happen while the track is still loading.
const audio = new CarAudio();
audio.held = !!homeRoom; // silent behind the race room in the menu, until the race starts
const menuRoom = homeRoom && {
  mount: homeRoom.mount,
  close: () => { homeRoom!.close(); audio.held = false; },
  open: () => { homeRoom!.open(); audio.held = true; },
};
const earlyOnline = roomLink && mapId !== 'pad' && !trailerMode ? Online.connect(mapId) : null;
const lobby = roomLink && earlyOnline ? new Lobby(roomLink, mapId, async () => (await earlyOnline)?.accessToken() ?? null,
  new URLSearchParams(location.search).get('contact') !== 'off', trackMeta.name,
  () => { const u = new URL(location.href); u.searchParams.delete('room'); location.href = u.toString(); },
  () => (loading.active ? loading.progress : null), menuRoom, mpFromMenu?.created ?? false, renameDriver,
  justMoved(roomLink) ? 'track_vote' : invitedTo ? 'invite' : mpFromMenu?.online ? 'online' : mpFromMenu?.created ? 'create' : mpFromMenu ? 'join' : 'invite',
  new URLSearchParams(location.search).get('public') === '1',
  () => openSignIn({ online: () => earlyOnline, from: 'mp_room' })) : null;
/** The race room's name change: the same display name as the leaderboard. */
async function renameDriver(name: string): Promise<string | null> {
  const o = await earlyOnline;
  if (!o) return 'Not signed in';
  const err = await o.setName(name);
  if (!err) { trackEvent('name_set', { where: 'race_room' }); identify(o.userId!, o.name!); }
  return err;
}
// three needs WebGL2. Check before downloading anything, so a browser that cannot draw gets told at once.
const webgl = probeWebGL();
if (!webgl.webgl2) {
  failStartup('webgl_failed', webgl.reason || 'WebGL2 context unavailable', { ...webgl });
  throw new Error('WebGL2 unavailable'); // stop here: nothing below can run without a GPU context
}
const params = car2026();
// Start the car's textures and models first: they load in parallel with the track instead of after it.
// A race car waits for its grid slot to pick its livery (no download of art it will not wear).
const raceCar = !!lobby && mapId !== 'pad';
const view = createCarMesh(params, raceCar ? null : undefined);
loading.step('Loading the circuit');
const track = mapId === 'pad' ? null : await loading.track(loadTrack(mapId), 'track');

const car = new Car(params, track?.ground);
const shaper = new InputShaper();
const controls = new Controls();
// Phones and tablets: touch controls, landscape only, lighter rendering.
const phone = isTouchDevice();
const mobile = phone ? new MobileShell() : null;
if (phone) controls.touch = new TouchControls(document.body);
const telemetry = new Telemetry();
// Browsers only allow audio after a user gesture; on phones that is a finger lifting, not touching down.
const unlockAudio = () => { audio.start().catch((e: unknown) => console.error(e)); };
for (const ev of ['keydown', 'pointerdown', 'pointerup', 'touchend', 'click']) window.addEventListener(ev, unlockAudio);
// The home screen click that picked the track came before these listeners, and a controller sends no DOM events: start now.
if (navigator.userActivation?.hasBeenActive) unlockAudio();
// Phones: holding the throttle never lifts a finger, so say when sound is off; a tap here turns it on.
const soundTap = document.createElement('button');
soundTap.type = 'button';
soundTap.className = 'sound-tap hidden';
soundTap.textContent = 'Tap for sound';
if (phone) document.body.appendChild(soundTap);

const rig = new CameraRig();
if (track?.ground.data.geo) setOrigin(track.ground.data.geo); // sky and sun for this circuit, before the world exists
const world = (() => {
  try {
    return createWorld(document.getElementById('view') as HTMLCanvasElement, rig.camera, { testPad: !track, phone });
  } catch (e) {
    // The probe passed but three still could not get a context (e.g. 'Error creating WebGL context').
    failStartup('webgl_failed', e, { ...webgl });
    throw e; // stops the game here; already reported, so the error watcher ignores it
  }
})();
loading.uploadWith(world.renderer);
const trackMesh = track ? createTrackMesh(track.ground, world.renderer) : null;
if (track) world.atmosphere.haze.base = track.ground.data.h.reduce((a, b) => Math.min(a, b), Infinity); // mist pools at the lowest point
const scatter = trackMesh?.userData.scatter as GroundScatter | undefined;
if (trackMesh && scatter) {
  world.scene.add(trackMesh);
  (trackMesh.userData.setGroundDetail as (on: boolean) => void)(graphics.groundDetail);
  // Refill the near grass and stones for the main camera before the render list is built.
  const prevBefore = world.scene.onBeforeRender;
  world.scene.onBeforeRender = (...args) => {
    prevBefore.apply(world.scene, args);
    const camera = args[2];
    if ((camera as THREE.PerspectiveCamera).isPerspectiveCamera) guarded('render:ground_scatter', () => scatter.update(camera, performance.now() / 1000));
  };
}
/** An optional part failed to download even with retries: report it and carry on without it. */
const skipPart = (part: string) => (e: unknown) => { console.error(e); trackEvent('load_part_skipped', { part, stage: loading.label, ...loadErrorProps(e) }); };
// A street circuit's city: buildings, tunnel, harbour and mountains.
const city: City | null = track?.ground.data.street ? await loading.track(createCity(track.ground, world.renderer, skipPart('hills')), 'city').catch((e: unknown) => {
  skipPart('city')(e);
  (trackMesh?.userData.addTerrain as (() => void) | undefined)?.(); // plain ground in its place
  return null;
}) : null;
if (city) world.scene.add(city.group);
// Trees download alongside the grandstands and crowd; the loading screen waits for both.
const trees = track ? loading.track(createTrees(track.ground, world), 'trees').catch(skipPart('trees')) : null;
// Grandstands and crowd are a graphics option: built at load when on, otherwise only once switched on.
let stands: Promise<{ group: THREE.Group; crowd: CrowdField | null }> | null = null;
const buildStands = (ground: NonNullable<typeof track>['ground']) => stands ??= createDressing(ground, world.renderer, world.scene).then((group) => {
  world.scene.add(group);
  const spectators = group.userData.spectators as Seat[] | undefined;
  return { group, crowd: spectators?.length ? new CrowdField(spectators) : null };
}, (e: unknown) => { stands = null; throw e; }); // switching them on later tries again
const showStands = (on: boolean) => {
  if (!track || (!on && !stands)) return;
  buildStands(track.ground).then((s) => { s.group.visible = graphics.stands; audio.setCrowd(graphics.stands ? s.crowd : null); }, (e: unknown) => console.error(e));
};
// Desktop auto graphics builds them even when starting low, so a later step up doesn't load models mid-drive.
if (track && (graphics.stands || (graphics.auto && !phone))) {
  loading.step('Building grandstands');
  await loading.track(buildStands(track.ground), 'dressing').then(() => showStands(true), skipPart('stands'));
}
if (track) world.scene.add(createBarrierKit(track.ground, world.renderer));
if (track) world.scene.add(createBrakeMarkers(track.ground));
// Racing line guide, built off the loading path from the measured line (about 50 ms of lap simulation).
let lineMesh: THREE.Mesh | null = null;
let planS: ReturnType<typeof planTimes> | null = null; // planned lap, for spotting cuts
if (track) {
  const g = track.ground;
  setTimeout(() => {
    racelineOf(g.data.id).catch(() => null)
      .then((j) => {
        const line = racingLine(g.data, params, j && j.offsets.length === g.n ? j.offsets : undefined);
        planS = planTimes(line.speed, g.data.step);
        lineMesh = createRacingLine(g, line);
        world.scene.add(lineMesh);
        if (trailerMode) startTrailer(line).catch((e: unknown) => console.error(e));
      });
  }, 200);
}
rig.cockpitEye.copy(view.eye);
world.scene.add(view.group);
const spray = new SurfaceSpray(params);
world.scene.add(spray.group);
// Settings modal, centred like a game menu. The game pauses while it is open.
const modal = document.createElement('div');
modal.className = 'modal-backdrop settings-modal hidden';
modal.innerHTML = `
  <div class="modal" role="dialog" aria-modal="true" aria-label="Settings">
    <div class="modal-head"><span>SETTINGS</span><button class="modal-close" type="button" aria-label="Close settings">✕</button></div>
    <div class="modal-body"></div>
    <div class="modal-foot">G or Esc to close · game paused</div>
  </div>`;
document.body.appendChild(modal);
const settingsFoot = () => { modal.querySelector('.modal-foot')!.innerHTML = `${[...binds.keyLabels('tuning'), 'Esc'].map((k) => `<kbd>${esc(k)}</kbd>`).join('')} close · game paused`; };
settingsFoot();
binds.onChange(settingsFoot);
let settingsOpen = false;
let slowTipsOpen = false;
const toggleSettings = () => {
  settingsOpen = !settingsOpen;
  if (settingsOpen) trackEvent('settings_opened');
  modal.classList.toggle('hidden', !settingsOpen);
  if (!settingsOpen) graphicsFolder?.domElement.classList.remove('gfx-flash');
};
modal.addEventListener('click', (e) => { if (e.target === modal) toggleSettings(); });
modal.querySelector('.modal-close')!.addEventListener('click', () => toggleSettings());
// "Lagging?" jumps straight to the graphics options; the folder exists once the settings panel is built below.
let graphicsFolder: { open(): unknown; domElement: HTMLElement } | null = null;
let gfxFlashT = 0;
const openGraphics = () => {
  if (!settingsOpen) toggleSettings();
  graphicsFolder?.open();
  const el = graphicsFolder?.domElement;
  if (el) {
    el.scrollIntoView({ block: 'start' });
    el.classList.remove('gfx-flash');
    void el.offsetWidth; // restart the animation on repeat clicks
    el.classList.add('gfx-flash');
    clearTimeout(gfxFlashT);
    gfxFlashT = window.setTimeout(() => el.classList.remove('gfx-flash'), 2800); // three pulses; left on, it would replay on every open
  }
  trackEvent('lagging_opened', { fps: Math.round(fps) });
};
const hud = new Hud(document.getElementById('hud')!, params, track ? track.ground.data.name : null, () => toggleSettings(), openGraphics);
const banners = new Banners(document.getElementById('hud')!);
// Racing wheels: a setup screen that learns the layout; offered once per wheel when one is first used.
const wheelSetup = new WheelSetup((id, m) => { controls.setWheel(id, m); banners.hide('wheel'); trackEvent('wheel_setup_saved', { wheel: id.slice(0, 120), rotation: m.rotation }); });
const openWheelSetup = () => { const w = controls.wheel; wheelSetup.show(w, w?.rotation); trackEvent('wheel_setup_opened', { wheel: w?.id.slice(0, 120) ?? null }); };
const wheelsOffered = new Set<string>();
function offerWheelSetup() {
  const w = controls.wheel;
  if (!w || wheelsOffered.has(w.id) || wheelSetup.open) return;
  wheelsOffered.add(w.id);
  trackEvent('wheel_detected', { wheel: w.id.slice(0, 120), ready: w.ready });
  banners.show(w.ready
    ? { id: 'wheel', title: 'Wheel detected', detail: 'Preset loaded', actions: [{ label: 'Set up', run: openWheelSetup }], ms: 8000 }
    : { id: 'wheel', tone: 'warn', title: 'Wheel detected', detail: 'Set it up to use the pedals', actions: [{ label: 'Set up', run: openWheelSetup }], close: () => {} });
}
// Track limits: all four wheels past the white line. Time trial deletes the lap; races count strikes toward time penalties.
const limits = new TrackLimits((from, to) => planS?.(from, to) ?? 0);
// Leaning on a barrier is quicker than braking: time trial deletes the lap, races count a strike.
const barrier = new BarrierTouch();
let barrierStrike = false; // a race strike is pending for the barrier touch in progress
let carHitAt = -Infinity; // sim time of the last touch with another car
if (controls.touch) controls.touch.onSteerMode = (mode) => trackEvent('touch_steer_mode', { mode, from: 'game' });
const crashHint = new CrashHint(banners, (a) => controls.press(a));
// Time trial: open public races under the session panel, and a note when a driver waits alone.
const onlineToast = MULTIPLAYER && !roomLink && !trailerMode && mapId !== 'pad'
  ? new OnlineToast(banners, () => !mp && !paused && !loading.active && !pilot && !!track,
    (id) => ACTIVE_TRACKS.some((t) => t.id === id), () => mapId, !community() && !trackInfo(mapId)?.preview)
  : null;
// What's new: unread live announcements, newest first, where VITE_ANNOUNCEMENTS enables it (desktop, mobile or both).
const announcements = announcementsOn(import.meta.env.VITE_ANNOUNCEMENTS, phone ? 'mobile' : 'desktop') && !trailerMode && mapId !== 'pad'
  ? new Announcements(banners, phone ? 'mobile' : 'desktop', () => !!track && !paused && !loading.active && !pilot && !settingsOpen
    && !(mp && (mp.phase === 'countdown' || mp.phase === 'racing')))
  : null;
if (announcements && lobby) announcements.room = () => lobby.race; // the room and results cover the banners
if (track) document.querySelector<HTMLElement>('#hud .track-name')!.insertAdjacentHTML('afterbegin', FLAGS[trackMeta.country]);
// Track switcher, only with more than one active track: the track name is the dropdown; the list floats over the game.
let trackMenu: TrackPicker | null = null;
if (track && ACTIVE_TRACKS.length > 1) {
  const name = document.querySelector<HTMLElement>('#hud .track-name')!;
  name.classList.add('picker');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'track-pick';
  btn.append(...name.childNodes); // flag and name
  btn.insertAdjacentHTML('beforeend', '<em>Change <i aria-hidden="true">▾</i></em>');
  name.append(btn);
  const menu = document.createElement('nav');
  menu.className = 'track-menu hidden';
  menu.id = 'track-menu';
  menu.setAttribute('aria-label', 'Change track');
  menu.innerHTML = `<div class="track-menu-head" aria-hidden="true">Change track</div>${trackLinks(mapId)}`;
  btn.setAttribute('aria-controls', menu.id);
  name.append(menu);
  trackMenu = trackPicker(btn, menu, name, mapId);
}
// Phone as the controller (desktop only): a session button opens the pairing screen with a QR code.
const phonePair = !phone && signallingAvailable() ? new PhonePair() : null;
if (phonePair) {
  controls.remote = phonePair.pad;
  hud.phoneActive = () => controls.device === 'phone';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'settings-btn phone-btn';
  const label = (text: string) => { btn.innerHTML = `${ICONS.phone}<span>${text}</span>`; };
  label('Phone as Controller');
  document.querySelector<HTMLElement>('#hud .session-btns')!.append(btn);
  btn.addEventListener('click', (e) => { e.stopPropagation(); phonePair.toggle(); btn.blur(); });
  phonePair.onChange = (s) => {
    btn.classList.toggle('on', s === 'connected');
    label(s === 'connected' ? 'Phone connected' : 'Phone as Controller');
  };
  // The phone went quiet mid-drive (locked, backgrounded, out of range): pause rather than coast into a wall.
  phonePair.pad.onLost = () => { if (!paused) { paused = true; pauseEl.classList.remove('hidden'); } };
}
const debug = new DebugOverlay(params, document.getElementById('hud')!); // after the HUD, which fills #hud
world.scene.add(debug.group);
// Licence credits for the circuit data (ODbL and CC BY / BY-SA require visible attribution).
if (track) {
  const credits = document.createElement('div');
  credits.className = 'credits';
  credits.textContent = trackMeta.credits;
  const privacy = document.createElement('a');
  privacy.href = '/privacy.html';
  privacy.textContent = 'Privacy';
  credits.append(' · ', privacy);
  // Player-made tracks: anyone can flag one.
  const made = community();
  if (made?.link) {
    const flag = document.createElement('button');
    flag.type = 'button';
    flag.className = 'credits-report';
    flag.textContent = 'Report track';
    flag.addEventListener('click', () => {
      flag.blur(); // so Space and Enter keep driving the car
      flag.disabled = true;
      void (online ? online.sendFeedback(`Reported track: https://playformula0.com/t/${made.link}`, 'bug', { report_track: made.id }) : Promise.resolve('Offline, try again later'))
        .then((m) => { flag.textContent = m ?? 'Reported, thanks'; if (m) flag.disabled = false; });
    });
    credits.append(' · ', flag);
  }
  credits.title = track.ground.data.attribution.join('\n');
  document.getElementById('hud')!.appendChild(credits);
}
// Lap timing: sectors split the lap into thirds by distance. Best lap persists per track.
const LAPPED_KEY = 'fs.lapped'; // has finished a valid lap online, where no personal best is saved
const bestKey = `fs.best.${community()?.key ?? mapId}.v${SIM_VERSION}`; // each season starts a fresh personal best
const timer = track ? new LapTimer(track.ground.length, undefined, loadBest(bestKey)) : null;
let lapsHandled = 0;
// Drop-off analytics: lap_progress at every 10% of the first lap until one is finished, session_end on leaving.
const progress = { best: 0, sent: 0, resets: 0, driveS: 0, ended: false };
// Sent each time the page is hidden or closed (phones often skip pagehide); the last one per session is where they left.
const sendSessionEnd = () => {
  if (progress.ended || trailerMode) return;
  progress.ended = true;
  const where = loading.active ? 'loading' : paused ? 'paused' : settingsOpen ? 'settings' : announcements?.open ? 'announcement' : social.open ? 'feedback' : hud.helpOpen ? 'controls'
    : board?.promptOpen ? 'naming' : slowTipsOpen ? 'slow_tips' : 'driving';
  trackExit('session_end', {
    furthest_pct: Math.round(progress.best * 100), laps_completed: timer?.lapsDone ?? 0, drive_s: Math.round(progress.driveS),
    resets: progress.resets, state: where, device: controls.device, session_s: Math.round(performance.now() / 1000),
  });
};
addEventListener('pagehide', sendSessionEnd);
document.addEventListener('visibilitychange', () => { if (document.hidden) sendSessionEnd(); else progress.ended = false; });
const noteProgress = (pct: number, lapS: number) => {
  progress.best = Math.max(progress.best, pct);
  while (progress.sent < 9 && progress.best >= (progress.sent + 1) / 10) {
    progress.sent++;
    trackEvent('lap_progress', { pct: progress.sent * 10, lap_s: Math.round(lapS), drive_s: Math.round(progress.driveS), resets: progress.resets, device: controls.device });
  }
};
// Where the car is when the player resets or rewinds, read before either moves it: shows which corners beat people.
const whereOnTrack = () => {
  const st = car.state;
  // Null on the out lap: the grid is behind the line, so it would read as the last corner.
  const loc = track && timer && timer.lap > 0 ? track.ground.locate(st.pos.x, st.pos.z) : null;
  const lapS = timer?.current(st.time) ?? null;
  return {
    pct: loc && timer ? Math.round((loc.s / timer.length) * 1000) / 10 : null, // as noteProgress, 0-100
    s_m: loc ? Math.round(loc.s) : null,
    speed_kmh: Math.round(Math.hypot(st.vel.x, st.vel.y, st.vel.z) * 3.6),
    gear: st.gear,
    device: controls.device,
    lap_s: lapS === null ? null : Math.round(lapS * 10) / 10,
    first_lap: (timer?.lapsDone ?? 0) === 0,
  };
};
const SECTOR_COLORS = { personal: '#b14cff', session: '#2ee86b', slower: '#ffd23f', none: null } as const;
// Online time trial: every stint since a reset is recorded so a submitted lap can be re-simulated.
const recorder = new ReplayRecorder();
const board = track ? new LeaderboardView(document.getElementById('hud')!, mapId) : null;
// Ghosts: every lap's driven line is kept for posting; a picked leaderboard lap drives alongside yours.
const ghostRec = new GhostRecorder();
const ghostCar = board ? new GhostCar(world.scene, params, document.getElementById('hud')!, track?.ground, (shown) => trackEvent('ghost_details', { shown })) : null;
let online: Online | null = null;
let onlineReady: Promise<Online | null> = Promise.resolve(null);
let mp: MpSession | BotSession | null = null;
let bots: BotSession | null = null; // `mp` too, when the race is against the computer
let heldLast: number | null = null; // where the slipstream hold steered last, rad
/** Engine sound while revving on the grid: idle and a limiter-ish ceiling (by ear), and the rpm it has reached. */
const GRID_IDLE_RPM = 4000, GRID_MAX_RPM = 11_500;
let gridRpm = GRID_IDLE_RPM;
/** Last frame followed another racer (watching): switching in or out resets the camera to the chase view. */
let watchingBefore = false;
let modeBeforeWatch: typeof rig.mode = 'chase';
// Feedback and Share buttons above the minimap. Feedback carries enough context to make bug reports useful.
let draftOnline: Online | null = null;
const social = new Social(document.getElementById('hud')!, {
  track: track ? track.ground.data.name : 'the test pad',
  link: communityUrl() ?? undefined,
  touch: phone,
  best: () => online?.best ?? null,
  event: trackEvent,
  send: async (message, mood) => {
    // Drafts connect only for this, and never as `online`: that would post their laps.
    const o = online ?? (mapId === DRAFT_ID ? (draftOnline ??= await Online.connect(mapId, null).catch(() => null)) : null);
    if (!o) return Promise.resolve('Not connected yet, try again in a moment');
    const full = fullScale();
    return o.sendFeedback(message, mood, {
      device: controls.device, phone, fps: Math.round(fps), gfx: TIERS[graphicsTier(graphics, graphics.scale ?? full, full, gpu.msaaBroken)],
      gpu: gpu.name.slice(0, 120), track: mapId, sim: SIM_VERSION, best_ms: o.best, name: o.name, lap: timer?.lap ?? null,
      laps: timer?.lapsDone ?? 0, ua: navigator.userAgent.slice(0, 300), screen: `${innerWidth}x${innerHeight}@${devicePixelRatio}`,
    });
  },
});
addDiscordButton(document.getElementById('hud')!, phone);
// Physics setup must be stock for the whole run for a lap to be ranked; assists and steering feel are free to change.
const stockParams = structuredClone(params);
let runTuned = false; // setup touched since the last reset: the replay header no longer describes this run
const canPost = () => !runTuned && !setupChanged(params, SIM_VERSION);
// Practice: laps still time, but don't post; the board offers a way back to the stock car.
let practice = false;
const updatePractice = () => {
  const on = !canPost();
  if (on === practice) return;
  practice = on;
  board?.setPractice(on && !mp);
  if (on) trackEvent('practice_started');
};
/** Back to the stock car in place (the car and the tuning panel hold references into params), then restart the run. */
const resetToStock = () => {
  const copy = (dst: Record<string, unknown>, src: Record<string, unknown>) => {
    for (const [k, v] of Object.entries(src)) {
      if (v && typeof v === 'object' && !Array.isArray(v)) copy(dst[k] as Record<string, unknown>, v as Record<string, unknown>);
      else dst[k] = structuredClone(v);
    }
  };
  const { assists: _keep, ...stock } = stockParams;
  copy(params as unknown as Record<string, unknown>, stock as unknown as Record<string, unknown>);
  gui.controllersRecursive().forEach((c) => c.updateDisplay());
  reset();
  trackEvent('practice_reset');
};
// Leaderboard refresh: one request every 25-35 s while the tab is visible (spread so players don't sync up), after
// your own lap and when the tab comes back. Each request also checks you in as online. Fetches never overlap.
const BOARD_TOP = 10;
let boardBusy = false;
let boardAgain = false;
const refreshBoard = async (): Promise<void> => {
  if (!online || !board) return;
  if (boardBusy) { boardAgain = true; return; }
  boardBusy = true;
  board.setRefreshing(true);
  try {
    const input = board.filter;
    const s = await online.state(BOARD_TOP, !document.hidden, input);
    if (input !== board.filter) { boardAgain = true; return; } // the filter changed while this was loading
    if (s.best !== null) {
      if (input) online.seenBest(input, s.best);
      else if (online.best === null || s.best < online.best) online.best = s.best;
    }
    board.render(s.top, online.userId, input ? s.best : online.best, online.name, s.near, s.near_from, s.total);
    board.setOnline(s.online);
    // The picked ghost follows that player's best as it improves (another input's board can show a slower lap of theirs).
    const g = board.ghostOf ? [...s.top, ...s.near].find((r) => r.user_id === board.ghostOf) : undefined;
    if (g?.ghost_path && g.lap_id !== ghostLap && (ghostMs === null || g.time_ms < ghostMs)) void pickGhost(g, ghostLap === null ? 'restored' : 'followed');
    else if (!g?.ghost_path) rivalMissing();
  } catch (e) { console.warn('leaderboard refresh failed', e); rivalMissing(); }
  finally {
    setTimeout(() => board?.setRefreshing(false), 400); // keep the pulse visible long enough to notice
    boardBusy = false;
    if (boardAgain) { boardAgain = false; void refreshBoard(); }
  }
};
// Ghost picked on the board, remembered per track in this browser.
const GHOST_KEY = `fz.ghost.${mapId}`;
let ghostLap: number | null = null;
let ghostMs: number | null = null; // the shown ghost's lap time
let lastGhost: Ghost | null = null; // your last full lap, for racing it from the console (sim.raceLastLap())
let ghostLoads = 0;
/** The ghost out now, for analytics: when it came out, laps raced against it from the line and how many beaten. */
let ghostRun: { at: number; own: boolean; rank: number | null; laps: number; beaten: number } | null = null;
const endGhostRun = (why: 'board' | 'failed' | 'replaced' | 'console' | 'compare') => {
  if (!ghostRun) return;
  trackEvent('ghost_off', { why, on_s: Math.round((performance.now() - ghostRun.at) / 1000), laps: ghostRun.laps, beaten: ghostRun.beaten, own: ghostRun.own, rank: ghostRun.rank });
  ghostRun = null;
};
if (board && ghostCar) { try { board.ghostOf = localStorage.getItem(GHOST_KEY); } catch { /* private mode */ } }
type GhostSource = 'board' | 'restored' | 'followed';
async function pickGhost(row: BoardRow | null, source: GhostSource = 'board', off: 'board' | 'failed' | 'console' | 'compare' = 'board'): Promise<void> {
  if (!ghostCar || !board) return;
  rivalAway = false;
  if (row && comparing) setCompare(false); // one ghost at a time
  try { if (row) localStorage.setItem(GHOST_KEY, row.user_id); else localStorage.removeItem(GHOST_KEY); } catch { /* private mode */ }
  board.setGhost(row?.user_id ?? null);
  const load = ++ghostLoads;
  if (!row?.lap_id || !row.ghost_path) {
    ghostCar.clear();
    ghostLap = ghostMs = null;
    endGhostRun(off);
    if (off === 'board' || off === 'failed') resumeCompare(); // the rival is away: your own best is back
    return;
  }
  if (row.lap_id === ghostLap) return;
  const t0 = performance.now();
  const fetchFile = async (path: string, timeoutMs?: number) => { const f = await fetchGhost(path, timeoutMs); return { gz: f, raw: f ? await gunzip(f).catch(() => null) : null }; };
  const { gz, raw } = await fetchFile(row.ghost_path);
  let g = raw ? decodeGhost(raw) : null;
  if (g?.header.inputs) g = attachInputs(g, (await fetchFile(inputsPath(row.ghost_path), 5000)).raw); // the ghost runs without them
  if (load !== ghostLoads) return; // picked another meanwhile
  if (!g || g.header.track !== mapId) {
    trackEvent('ghost_load_failed', { reason: !gz ? 'fetch' : !g ? 'decode' : 'track', source, lap_id: row.lap_id });
    board.setStatus('That ghost could not be loaded');
    void pickGhost(null, 'board', 'failed'); // put away whatever ghost was out, and forget the pick
    return;
  }
  const replaced = ghostCar.active;
  const own = row.user_id === online?.userId;
  const rank = board.ranks.get(row.user_id) ?? null;
  const mine = online?.best ?? null;
  const queued = replaced && (timer?.lap ?? 0) > 0; // swaps in at the next lap start
  if (source !== 'followed') endGhostRun('replaced');
  ghostLap = row.lap_id;
  ghostMs = row.time_ms;
  ghostCar.set(new GhostPlayer(g, timer!.length), row.display_name);
  ghostRun ??= { at: performance.now(), own, rank, laps: 0, beaten: 0 };
  trackEvent('ghost_picked', {
    source, lap_ms: row.time_ms, own, rank, has_inputs: !!g.inputs, board: board.filter ?? 'all', ghost_input: inputOf(row.device ?? null) ?? null,
    my_best_ms: mine, gap_to_my_best_ms: mine === null ? null : mine - row.time_ms, load_ms: Math.round(performance.now() - t0),
    kb: gz ? Math.round(gz.byteLength / 1024) : null, replaced, queued, on_lap: timer?.lap ?? null,
  });
}
if (board) board.onGhost = (row) => void pickGhost(row);
// Compare: a see-through copy of your own best lap on this track drives with you. On until switched off, for every track.
const COMPARE_KEY = 'fz.compare';
const bestGhost = track && !trailerMode && !lobby && !botRace ? new BestGhost(bestKey, mapId) : null; // races have no ghost
let comparing = false;
let rivalAway = false; // the remembered rival's ghost is not to be had
/** Sends out the best lap: at once if no ghost is out, else from the next lap. */
const shadowBest = () => {
  const lap = comparing ? bestGhost?.lap : null;
  const best = !!lap && isBest(lap, timer!.allTimeBest?.time ?? null);
  if (lap) ghostCar!.set(new GhostPlayer(lap, timer!.length), tr(best ? 'Your best' : 'Your lap'), true);
  compareButton?.show(comparing, !comparing ? null : lap ? `Racing your ${best ? 'best' : 'fastest recorded lap'}, ${formatLap(lap.header.lapMs / 1000)}` : 'Finish a clean lap: it becomes your ghost');
};
function setCompare(on: boolean, keepRival = false) {
  if (!bestGhost || on === comparing) return;
  comparing = on;
  if (on && !keepRival) void pickGhost(null, 'board', 'compare');
  ghostCar!.clear();
  shadowBest();
}
const toggleCompare = () => {
  if (!bestGhost || trailer) return;
  setCompare(!comparing);
  try { localStorage.setItem(COMPARE_KEY, comparing ? '1' : '0'); } catch { /* private mode: for this visit */ }
  trackEvent('compare_toggled', { on: comparing, has_lap: !!bestGhost.lap });
};
const compareKey = () => (phone ? '' : binds.keyLabels('compare')[0] ?? '');
const compareButton = bestGhost ? new CompareButton(toggleCompare, compareKey()) : null;
if (compareButton) { document.getElementById('hud')!.appendChild(compareButton.el); binds.onChange(() => { compareButton.key = compareKey(); }); }
const compareWanted = () => { let saved: string | null = null; try { saved = localStorage.getItem(COMPARE_KEY); } catch { /* private mode */ } return compareOn(saved, rivalAway ? null : board?.ghostOf ?? null); };
/** Turns Compare on where it belongs: at the start, and once a rival's ghost has been put away. */
function resumeCompare() { if (compareWanted()) setCompare(true, rivalAway); }
/** The remembered rival cannot be raced now: your own best drives until they are back on the board. */
function rivalMissing() {
  if (!board?.ghostOf || ghostLap !== null) return;
  rivalAway = true;
  void bestGhost?.ready.then(resumeCompare);
}
if (bestGhost && compareWanted()) ghostCar!.prepare(); // its model loads and compiles behind the loading screen
void bestGhost?.ready.then(resumeCompare);
let boardTimer = 0;
const queueBoardRefresh = () => { clearTimeout(boardTimer); boardTimer = window.setTimeout(() => void refreshBoard(), 300); };
if (board) board.onInput = () => void refreshBoard();
let hudLayout: HudLayout | null = null; // set once every block is up
// The board stops above the G-meter while that is below it; on phones it is a scrolling modal instead.
if (board) board.onClose = () => document.body.classList.remove('board-open');
if (board) board.floor = () => { if (mobile) return Infinity; const [b, g] = ['.board:not(.race-board)', '.gpanel'].map((s) => document.querySelector(s)?.getBoundingClientRect()); return b && g?.height && g.top > b.top && g.left < b.right && b.left < g.right ? g.top : innerHeight; };
// Account row: anonymous players can tie their name and laps to an account, or sign back in to a saved player.
const updateAccount = () => {
  if (!online || !board) return;
  const o = online;
  const signIn = () => {
    const save = o.anonymous && !!o.name;
    openSignIn({ online: async () => o, from: 'game', link: save, lead: save ? undefined : 'Sign in to the player you saved on another device.',
      onStart: (how) => trackEvent(save ? 'account_save_started' : 'account_signin_started', { how }) });
  };
  const signOut = () => void o.signOut().then(() => location.reload());
  board.setAccount(!o.anonymous ? (PATCH ? 'none' : 'saved') : o.name ? 'save' : 'restore', o.email, { signIn, signOut });
};
const authError = takeAuthError();
if (board && mapId === DRAFT_ID) board.setStatus('Private draft: publish it to get a leaderboard');
else if (track && board && !trailerMode) {
  board.setStatus('Connecting...');
  onlineReady = earlyOnline ?? Online.connect(mapId, dailyCh?.day ?? null);
  if (dailyCh) {
    const about = () => `${trackMeta.name} &middot; ${dailyCh.time} &middot; ends in ${endsIn(dailyCh.day)}`;
    const title = document.querySelector('.mode-title');
    if (title) title.textContent = 'DAILY CHALLENGE';
    board.setDaily(about());
    setInterval(() => board.setDaily(about()), 60_000);
  }
  onlineReady.then((o) => {
    // The account picked in "Save my account" already has a player: sign in to that one instead.
    if (o && authError === 'identity_already_exists') {
      board.setStatus('That account already has a player, signing in to it...');
      void o.signInToExisting('identity_exists').then((err) => { if (err) board.setStatus(err); });
      return;
    }
    online = o;
    if (o?.userId) identify(o.userId, o.name);
    (window as unknown as { sim: Record<string, unknown> }).sim.online = o;
    board.setStatus(o ? (authError ? 'Sign-in did not finish' : dailyCh && o.anonymous ? 'Sign in to enter the daily challenge'
      : o.name ? `Driving as ${o.name}` : 'Set a time to join') : 'Offline');
    updateAccount();
    if (!o) rivalMissing();
    if (o) {
      const poll = () => window.setTimeout(() => { if (!document.hidden) void refreshBoard(); poll(); }, 25_000 + Math.random() * 10_000);
      poll();
      document.addEventListener('visibilitychange', () => { if (!document.hidden) queueBoardRefresh(); });
    }
    return refreshBoard();
  }).catch((e: unknown) => { console.error(e); board.setStatus('Offline'); rivalMissing(); });
}
/** A player's track counts as played once the car crosses the line to start a lap. */
let played = false;
function countPlay() {
  const made = community();
  if (played || pilot || trailerMode || !made?.link) return;
  played = true;
  trackEvent('community_track_played', { map: made.id });
  void onlineReady.then((o) => o?.communityPlay(parseCommunityId(made.id)!.id)).catch((e) => console.warn('play not counted', e));
}
async function submitLap(timeMs: number, sectorsMs: number[], lapDevice = controls.device, ghost: Ghost | null = null) {
  if (!online || !board) return;
  const prevBest = online.best; // a daily lap: your time today before this one
  const replay = await recorder.encode();
  const ghostB64 = ghost ? toBase64(await encodeGhost(ghost)) : undefined;
  const inputs = ghost ? await encodeInputs(ghost) : null;
  const files = ghostB64 ? { ghost: ghostB64, ...(inputs ? { ghostInputs: toBase64(inputs) } : {}) } : undefined;
  const send = async () => {
    board.setStatus('Submitting lap...');
    const res = await online!.submit(timeMs, sectorsMs, replay, lapDevice, (n, of) => board.setStatus(`Connection problem, retrying (${n}/${of})...`), files);
    board.setStatus('error' in res ? `Lap not posted: ${res.error}`
      : res.dailyError ? `Posted to time trial (P${res.rank}), not the daily challenge: ${res.dailyError}`
      : online!.daily ? `Lap posted: P${res.rank} today` : `Lap posted: P${res.rank}${res.input ? ` (${INPUT_LABEL[res.input].toLowerCase()})` : ''}`);
    if ('error' in res) console.warn('lap submission failed', res.detail);
    const day = online!.daily;
    trackEvent('error' in res ? 'lap_rejected' : 'lap_posted', {
      lap_ms: timeMs, detail: res.detail, ghost_sent: !!ghostB64, ghost_kb: ghostB64 ? Math.round((ghostB64.length * 3) / 4 / 1024) : null,
      ...('error' in res ? { reason: res.error } : { rank: res.rank, board: day && !res.dailyError ? 'daily' : res.input ?? 'overall', recovered: !!res.recovered }), ...(day ? { day } : {}),
    });
    if (day) trackEvent('daily_lap', { day, track: mapId, lap_ms: timeMs, prev_best_ms: prevBest, accepted: !('error' in res) && !res.dailyError,
      reason: 'error' in res ? res.error : res.dailyError ?? null, rank: 'error' in res ? null : res.rank, improved: prevBest !== null });
    await refreshBoard();
  };
  if (online.name) return send();
  board.askName(async (name) => {
    const err = await online!.setName(name);
    if (!err) { trackEvent('name_set'); identify(online!.userId!, name); updateAccount(); }
    if (!err) send().catch((e: unknown) => console.error(e));
    return err;
  });
}
// Multiplayer: our seat (its box until a race draws one); the car starts in the box and R returns there.
let gridSlot: number | null = null;
const reset = () => {
  const box = mp?.gridBox ?? gridSlot; // in a race: the box drawn for it
  const sp = track && box !== null ? gridPose(track.ground, box, params.front.x + 0.9) : track?.spawn ?? { x: 0, z: 0, heading: 0 };
  car.reset(v3(sp.x, 0, sp.z), sp.heading);
  audio.cutSurfaces();
  spray.clear();
  shaper.reset(); heldLast = null;
  timer?.reset();
  limits.reset();
  barrier.reset();
  ghostRec.reset();
  if (track) recorder.start({ format: 1, simVersion: SIM_VERSION, track: mapId, start: startBefore(mapId), aero: aeroMode, params: structuredClone(params), shaping: structuredClone(shaper.p) });
  runTuned = false;
  updatePractice();
};
const strategy: { energy: EnergyChoice } = { energy: defaultEnergy(false) }; // startMultiplayer switches it to race
const ENERGY_PILLS: Record<EnergyMode | 'max', string> = { qualifying: 'QUALI', race: 'RACE', max: 'MAX' };
const plans = new Map<EnergyMode, EnergyPlan>();
const gui = createTuning(params, shaper.p, audio.levels, reset, modal.querySelector('.modal-body') as HTMLElement, () => {
  runTuned = true;
  updatePractice();
});
board?.onStock(resetToStock);
const gfxApply = {
  aa: (aa: AAMode) => world.atmosphere.setAA(aa),
  groundDetail: (on: boolean) => { (trackMesh?.userData.setGroundDetail as ((on: boolean) => void) | undefined)?.(on); },
  scale: (r: number) => { world.renderer.setPixelRatio(r); world.renderer.setSize(viewWidth(), viewHeight()); world.atmosphere.resize(viewWidth(), viewHeight()); },
  effects: (on: boolean) => world.atmosphere.setEffects(on),
  shadowRes: (px: number) => world.atmosphere.setShadowRes(px),
  stands: showStands,
};
graphicsFolder = addGraphics(gui, gfxApply, () => 1000 / fps);
// Announcement buttons that act in game: solo only, so a button never takes a player out of a race room.
const trialHref = (map: string) => {
  const q = new URLSearchParams(location.search);
  q.set('map', map);
  q.set('mode', 'trial');
  return `${location.pathname}?${q}`;
};
// Targeting: the device counts once the player has driven with it; returning means a lap finished on any track before.
let drovenWith: Device | null = null;
const finishedBefore = (() => {
  try { return Object.keys(localStorage).some((k) => k === LAPPED_KEY || k.startsWith('fs.best.')); } catch { return false; }
})();
if (announcements) announcements.player = () => {
  if (controls.active && (DEVICES as readonly string[]).includes(controls.device)) drovenWith = controls.device as Device;
  return {
    track: track ? mapId : null, device: drovenWith,
    audience: finishedBefore || (timer?.lapsDone ?? 0) > 0 ? 'returning' : 'new',
    signedIn: online ? !online.anonymous : null,
  };
};
if (announcements) announcements.actions = {
  available: (c) => !lobby && !!track && (c.kind !== 'track' || (c.id !== mapId && ACTIVE_TRACKS.some((t) => t.id === c.id))) && (c.kind !== 'multiplayer' || MULTIPLAYER),
  run: (c) => {
    if (c.kind === 'settings') { if (c.section === 'graphics') openGraphics(); else if (!settingsOpen) toggleSettings(); }
    else if (c.kind === 'leaderboard') { if (mobile) document.body.classList.add('board-open'); else if (board && !board.shown) board.toggle(); }
    else if (c.kind === 'track') location.href = trialHref(c.id);
    else if (c.kind === 'multiplayer') { const u = new URL(homeHref()); u.searchParams.set('home', 'mp'); location.href = u.toString(); } // open races and Quick play
  },
};
// Time of day: real sun position for the hour, plus exposure and glare to match. Races: the same for everyone (Afternoon for now).
const sharedTime = !!roomLink || !!dailyCh; // a race, or the daily challenge's time of day
const baseFlare = world.atmosphere.flare.intensity;
const applyTime = (name: string) => {
  const t = TIMES_OF_DAY[name];
  world.atmosphere.setDate(timeOfDayDate(name, trackMeta));
  world.renderer.toneMappingExposure = t.exposure;
  world.atmosphere.bloom.intensity = t.bloom;
  world.atmosphere.flare.intensity = baseFlare * t.flare;
  world.atmosphere.haze.strength = t.haze;
  if (!sharedTime) saveTimeOfDay(name);
};
const timeState = { time: dailyCh?.time ?? (sharedTime ? DEFAULT_TIME : loadTimeOfDay()) };
const timeCtl = gui.add(timeState, 'time', Object.keys(TIMES_OF_DAY)).name(dailyCh ? 'Time of day (daily challenge)' : sharedTime ? 'Time of day (same for all racers)' : 'Time of day').onChange(applyTime);
if (sharedTime) timeCtl.disable();
timeCtl.domElement.parentElement?.prepend(timeCtl.domElement);
applyTime(timeState.time);
const lappedOnline = (() => { try { return localStorage.getItem(LAPPED_KEY) !== null; } catch { return false; } })();
// Racing line, off by default; a new desktop player's button pulses once they start driving.
const lineNewPlayer = !!track && !phone && !lineChosen && !timer?.allTimeBest && !lappedOnline && !trailerMode;
let lineHintArmed = false; // set when the game appears, fired on first movement
const maybeLineHint = () => {
  lineHintArmed = false;
  if (lineOpts.show || online?.best != null) return; // a server best means a returning player
  hud.flashLineHint();
  trackEvent('racing_line_hint_shown');
};
const setLine = (on: boolean) => {
  lineHintArmed = false;
  lineOpts.show = on;
  saveLine();
  if (lineMesh) lineMesh.visible = on;
  lineCtl.updateDisplay();
  hud.setLineHint(on);
  trackEvent('racing_line_toggled', { on });
};
const lineCtl = gui.add(lineOpts, 'show').name('Optimal racing line').onChange(setLine);
timeCtl.domElement.after(lineCtl.domElement); // under Time of day, at the top
hud.onLineHint = () => setLine(!lineOpts.show);
hud.onWheelSetup = openWheelSetup;
// The HUD's FormulaZero button: back to the home screen. Races ask first, then leave the room as the Leave button does.
const homeHref = () => { const u = new URL(location.href); u.search = u.hash = ''; if (mapId !== 'pad' && !community()) u.searchParams.set('map', mapId); u.searchParams.set('home', dailyCh ? 'daily' : botRace ? 'race' : community() ? 'community' : ''); return u.toString(); };
const leaveConfirm = new LeaveConfirm(() => {
  trackExit('home_leave_confirmed', { phase: mp?.phase ?? null });
  lobby?.tracker.left('home');
  lobby?.client.close();
  location.href = homeHref();
}, () => trackEvent('home_leave_cancelled', { phase: mp?.phase ?? null }));
// A lap still posting finishes first (up to 8 s), so a PB set just before the click reaches the board.
let lapPosting: Promise<unknown> | null = null;
let goingHome = false;
hud.onHome = () => {
  if (lobby) { trackEvent('home_clicked', { mode: 'multiplayer', lap: timer?.lap ?? null }); leaveConfirm.show(); return; }
  if (goingHome) return;
  goingHome = true;
  trackExit('home_clicked', { mode: dailyCh ? 'daily' : botRace ? 'race' : 'trial', lap: timer?.lap ?? null, lap_posting: !!lapPosting });
  if (dailyCh) trackExit('daily_leave', { day: dailyCh.day, laps: timer?.lap ?? null, best_ms: online?.best ?? null });
  const go = () => { location.href = homeHref(); };
  if (!lapPosting) return go();
  board?.setStatus('Posting lap, then home...');
  void Promise.race([lapPosting, new Promise((r) => setTimeout(r, 8000))]).then(go);
};
if (controls.touch) controls.touch.onHome = () => hud.onHome();
hud.setLineHint(lineOpts.show);
const energyCtl = gui.add(strategy, 'energy', ENERGY_CHOICES).name('Energy strategy').onChange(() => setTimeout(choosePlan, 0));
if (!phone && !trailerMode) gui.add({ edit: () => { toggleSettings(); hudLayout?.edit(); } }, 'edit').name('Edit HUD layout');
settingsOnTop(gui);
const minimap = track && timer
  ? new Minimap(document.querySelector<HTMLElement>('#hud .map-slot')!, track.ground.data, timer.sectorEnds.map((e) => Math.round(e / track.ground.data.step)))
  : null;
// The player's own HUD layout (desktop: on phones the controls take the room).
if (!phone && !trailerMode) hudLayout = new HudLayout(document.getElementById('hud')!, () => board?.fit(), trackEvent);
reset();

// Trailer mode: the racing driver drives and the trailer cameras film it (both loaded on demand).
let pilot: import('@fz/sim/track/raceDriver').RaceDriver | null = null;
let trailer: import('./trailer').TrailerCams | null = null;
async function startTrailer(line: import('@fz/sim/track/racingLine').RacingLine) {
  if (!track) return;
  const [{ RaceDriver }, { TrailerCams }] = await Promise.all([import('@fz/sim/track/raceDriver'), import('./trailer')]);
  pilot = new RaceDriver(track.ground, line, params);
  // Static trailer cameras are placed to see past these (trees are too slow to raycast).
  const occluders: THREE.Object3D[] = [];
  world.scene.traverse((o) => { if ((o as THREE.Mesh).isMesh && /^(walls|ads|fence|tyres|metal|structures)$/.test(o.name)) occluders.push(o); });
  const cams = new TrailerCams(track.ground, pilot, occluders);
  cams.cockpitEye.copy(view.eye);
  await cams.prepare();
  trailer = cams;
  flyingStart();
}
// Trailer laps start rolling, 600 m before the line at the planned speed.
function flyingStart() {
  if (!track || !pilot) return;
  const s0 = track.ground.length - 600;
  const p = track.ground.poseAt(s0);
  reset();
  car.reset(v3(p.x, 0, p.z), p.heading, pilot.target(s0));
  prev = structuredClone(car.state);
}

// Lap strategy: FIA-style straight-mode zones and an optimised MGU-K deployment plan (about a second of lap
// simulation), computed while the track loads.
let plan: EnergyPlan | null = null;
// Plans are worked out in a worker so input stays responsive; inline (one mode per task) without workers.
const PLAN_MODES: EnergyMode[] = ['qualifying', 'race'];
let planWorker: Worker | null | undefined;
let planReq = 0;
const planning = new Map<EnergyMode, Promise<void>>();
const deployer = new Deployer();
const currentMode = (): EnergyMode => ENERGY_MODES[strategy.energy] ?? 'qualifying';
function planInline(mode: EnergyMode) {
  const { x, z } = track!.ground.data;
  plans.set(mode, planEnergy(params, centrelinePath(x, z), mode));
}
function requestPlan(mode: EnergyMode): Promise<void> {
  const pending = planning.get(mode);
  if (pending) return pending;
  const p = new Promise<void>((resolve) => {
    const inline = () => setTimeout(() => { planInline(mode); resolve(); }, 0);
    if (planWorker === undefined) {
      try { planWorker = new Worker(new URL('./planWorker.ts', import.meta.url), { type: 'module' }); } catch { planWorker = null; }
    }
    const w = planWorker;
    if (!w) return inline();
    const id = ++planReq;
    const off = () => { w.removeEventListener('message', onMsg); w.removeEventListener('error', onErr); };
    const onMsg = (e: MessageEvent<{ id: number; plan?: EnergyPlan }>) => {
      if (e.data.id !== id) return;
      off();
      if (e.data.plan) { plans.set(mode, e.data.plan); resolve(); } else inline();
    };
    const onErr = () => {
      off();
      if (planWorker === w) { w.terminate(); planWorker = null; }
      inline();
    };
    w.addEventListener('message', onMsg);
    w.addEventListener('error', onErr);
    const { x, z } = track!.ground.data;
    w.postMessage({ id, params: structuredClone(params), x, z, mode });
  }).then(() => {
    planning.delete(mode);
    // Every mode planned: the worker has nothing left to do.
    if (planWorker && PLAN_MODES.every((m) => plans.has(m))) { planWorker.terminate(); planWorker = null; }
  });
  planning.set(mode, p);
  return p;
}
/** Plans the other modes in the background (worker only), so a later strategy switch is instant. */
function prefetchPlans() {
  if (track && planWorker !== null) for (const m of PLAN_MODES) if (!plans.has(m)) void requestPlan(m);
}
const choosePlan = () => {
  if (!track) return;
  const mode = currentMode();
  const ready = plans.get(mode);
  if (!ready) {
    plan = null; // no plan until this mode's arrives, so the car, HUD and replay recorder agree
    const p = requestPlan(mode).then(() => { if (currentMode() === mode) choosePlan(); });
    if (loading.active) void loading.track(p, `plan-${mode}`); // the game is revealed with its plan in place
    return;
  }
  plan = ready;
  (window as unknown as { sim: Record<string, unknown> }).sim.plan = plan;
  console.info(`energy plan (${mode}): ${plan.lapTime.toFixed(2)} s (deploy-when-charged ${plan.greedyLapTime.toFixed(2)} s), ` +
    `${(plan.deployed / 1e6).toFixed(2)} MJ deployed, ${(plan.harvested / 1e6).toFixed(2)} MJ harvested, superclip above ${plan.clipKmh.toFixed(0)} km/h`);
};
if (track && !raceCar) choosePlan(); // races pick theirs once joined (startMultiplayer)
let acc = 0;
let lastSimMs = 0;
let last = performance.now();
let fps = 60;
let prev: CarState = structuredClone(car.state);
let paused = false;
// Rewind buffer: a snapshot every 0.25 s of sim time, 12 s deep. X jumps back about 3 s.
type Snap = { t: number; car: CarState; timer: ReturnType<LapTimer['snapshot']> | null };
const snaps: Snap[] = [];
const pauseEl = document.createElement('div');
pauseEl.className = 'panel paused hidden';
pauseEl.textContent = 'PAUSED · Esc to resume';
document.getElementById('hud')!.appendChild(pauseEl);
const msHud = mouseSteerHud(document.querySelector<HTMLElement>('#hud .cluster') ?? document.getElementById('hud')!);
function rewind() {
  const target = car.state.time - 3;
  let i = snaps.length - 1;
  while (i > 0 && snaps[i].t > target) i--;
  const snap = snaps[i];
  if (!snap) return;
  snaps.length = i + 1;
  car.state = structuredClone(snap.car);
  prev = structuredClone(snap.car);
  audio.cutSurfaces();
  spray.clear();
  if (timer && snap.timer) {
    const wasLap = timer.lap > 0 && snap.timer.lap > 0;
    timer.restore(snap.timer);
    timer.invalidate();
    if (wasLap && !mp) banners.show({ id: 'lap', tone: 'warn', title: 'Lap invalidated', detail: 'Rewind used', ms: 3000 });
  }
  limits.reset();
  barrier.reset();
  shaper.reset(); heldLast = null;
}

/** Race recovery speed, m/s: slow enough for any corner. */
const RECOVER_SPEED = 60 / 3.6;
// Races: back on the track centreline nearest the car (or its last spot on the lap), facing the lap, at low speed. Against the
// computer: where the accident happened, never further on.
function recover() {
  if (!track) return rewind();
  const g = track.ground, old = car.state, from = bots?.back();
  let loc = from ? g.locate(from.x, from.z) : g.locate(old.pos.x, old.pos.z);
  for (let i = snaps.length - 1; !loc && i >= 0; i--) loc = g.locate(snaps[i].car.pos.x, snaps[i].car.pos.z);
  if (!loc) return rewind();
  const p = from ?? g.poseAt(loc.s);
  car.reset(v3(p.x, 0, p.z), p.heading, RECOVER_SPEED);
  const s = car.state;
  Object.assign(s, { time: old.time, soc: old.soc, lapRecharge: old.lapRecharge, lapDistance: old.lapDistance });
  // Cold tyres stay cold; overheated ones come back at their working temperature.
  const T = params.thermal.optimum;
  s.wheels.forEach((w, i) => { w.tempSurface = Math.min(T, old.wheels[i].tempSurface); w.tempBulk = Math.min(T, old.wheels[i].tempBulk); });
  prev = structuredClone(s);
  const cut = !!mp?.chargesCuts && limits.isCut(loc.s);
  onBarrier(barrier.reset());
  const left = limits.reset();
  if (left === 'kept' || (left && cut)) limitsBanner(mp?.limitsStand(cut) ?? 0, cut); // a reset mid-cut keeps the strike
  else if (left) mp?.limitsCancel(); // a spin cost enough, as when driving back on
  audio.cutSurfaces();
  spray.clear();
  shaper.reset(); heldLast = null;
}

// Cosine between the car's nose and the lap direction here (1: right way, -1: backwards), and whether it sits on grass or gravel.
function lapPose(): { facing: number; off: boolean } {
  const loc = track?.ground.locate(car.state.pos.x, car.state.pos.z);
  if (!track || !loc) return { facing: 1, off: !!track };
  const f = qRotate(car.state.rot, v3(1, 0, 0)), t = qRotate(qFromAxisAngle(v3(0, 1, 0), track.ground.poseAt(loc.s).heading), v3(1, 0, 0));
  const surface = track.ground.surfaceOf(loc);
  return { facing: (f.x * t.x + f.z * t.z) / (Math.hypot(f.x, f.z) * Math.hypot(t.x, t.z) || 1), off: surface === 'grass' || surface === 'gravel' };
}

// Shown only while the player drives: not paused, in a menu, on autopilot or a spectator.
function updateCrashHint(dt: number, driving: boolean) {
  const race = !!mp && mp.phase === 'racing' && mp.racing;
  const on = driving && !!track && !pilot && !trailer && benchS === null && (!mp || race);
  const pose = on ? lapPose() : { facing: 1, off: false };
  crashHint.update(dt, on, Math.hypot(car.state.vel.x, car.state.vel.z), pose.facing, pose.off, controls.device, race);
  onlineToast?.update();
  announcements?.update();
}

// Loading test camera: flies the racing line at race speed past the main grandstands, so frames cost what driving does.
let benchS: number | null = null;
function flyBench(dt: number) {
  if (!track || benchS === null) return;
  const g = track.ground, D = g.data;
  benchS += 70 * Math.min(dt, 0.1);
  const at = (s: number) => { const i = Math.floor((((s % g.length) + g.length) % g.length) / D.step) % g.n; return new THREE.Vector3(D.x[i], g.sectionHeight(i, 0, 0), D.z[i]); };
  rig.camera.position.copy(at(benchS)).y += 1.6;
  rig.camera.lookAt(at(benchS + 40).add(new THREE.Vector3(0, 1, 0)));
}

// Next frame scheduled first, so a throwing frame can't stop the game; each new error and a stuck loop are reported.
const frameErrorsSeen = new Set<string>();
let failingFrames = 0;
/** Where an error left the game: the stage, a trimmed stack, the car's place on the lap, camera, mode and build. */
function frameErrorContext(e: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = { stage: frameStage.now, map: mapId, sim_version: SIM_VERSION, build: BUILD_ID };
  try {
    out.stack = e instanceof Error && e.stack ? e.stack.split('\n').slice(0, 8).map((l) => l.trim()).join(' | ').slice(0, 1000) : null;
    const loc = track?.ground.locate(car.state.pos.x, car.state.pos.z);
    Object.assign(out, {
      s_m: loc ? Math.round(loc.s) : null, pct: loc && track ? Math.round((loc.s / track.ground.length) * 1000) / 10 : null,
      off_m: loc ? Math.round(loc.d * 10) / 10 : null, lap: timer?.lap ?? null, speed_kmh: Math.round(Math.hypot(car.state.vel.x, car.state.vel.z) * 3.6),
      camera: rig.mode, mode: bots ? 'race' : mp ? (mp.watching ? 'spectating' : 'multiplayer') : trailerMode ? 'trailer' : pilot ? 'autopilot' : 'trial',
      device: controls.device, pos_finite: Number.isFinite(car.state.pos.x + car.state.pos.y + car.state.pos.z),
    });
  } catch { /* the report must not throw */ }
  return out;
}
/** Reports a frame error once per stage and message (at most five a session each for guarded and frame-breaking ones). */
function reportFrameError(e: unknown, isGuarded: boolean) {
  const message = String(e).slice(0, 200), seen = isGuarded ? guardedErrorsSeen : frameErrorsSeen, key = `${frameStage.now}|${message}`;
  if (seen.size >= 5 || seen.has(key)) return;
  seen.add(key);
  console.error(e);
  trackEvent('frame_error', { message, guarded: isGuarded, ...frameErrorContext(e) });
}
const guardedErrorsSeen = new Set<string>();
onGuardedError((e) => reportFrameError(e, true));
function frame(now: number) {
  requestAnimationFrame(frame);
  try { frameStage.now = 'start'; tick(now); failingFrames = 0; } catch (e) {
    const message = String(e).slice(0, 200);
    reportFrameError(e, false);
    if (++failingFrames === 120) trackEvent('frame_error_stuck', { message, ...frameErrorContext(e) }); // ~2 s of nothing but errors
  }
}

const carFinite = () => [car.state.pos, car.state.vel, car.state.angVel].every((v) => Number.isFinite(v.x + v.y + v.z))
  && Number.isFinite(car.state.rot.x + car.state.rot.y + car.state.rot.z + car.state.rot.w);
function tick(now: number) {
  const realDt = Math.min((now - last) / 1000, 0.1);
  last = now;
  fps += (1 / Math.max(realDt, 1e-3) - fps) * 0.05;

  if (mobile?.level()) onResize();
  const input = controls.poll();
  input.raw = asStored(input.raw); // drive with exactly what the replay keeps
  if (controls.wheel) offerWheelSetup();
  // Wheel setup open: buttons and keys pressed while learning the wheel do nothing but Esc (close).
  if (wheelSetup.open) for (const a of input.actions) if (a !== 'pause') input.actions.delete(a);
  if (hudLayout?.open) { if (input.actions.has('pause')) hudLayout.close(); input.actions.clear(); } // the editor has the keyboard and controller
  if (leaveConfirm.open) input.actions.clear(); // the leave modal has the keyboard and controller
  // A car whose state went non-finite breaks every later frame: put it back on the track as the reset key does.
  if (!carFinite()) input.actions.add('reset');
  for (const a of input.actions) {
    if (a === 'camera' && mp?.watching) mp.watchNext(1); // watching: the camera button follows the next racer
    else if (a === 'camera') { rig.next(); trackEvent('camera_changed', { mode: rig.mode }); }
    else if (a === 'reset') { crashHint.clear(); const where = whereOnTrack(); if (mp?.phase === 'racing' && mp.racing) recover(); /* races: back on track, slow, ghosted */ else if (pilot) flyingStart(); else { reset(); prev = structuredClone(car.state); } mp?.noteRespawn(); snaps.length = 0; progress.resets++; trackEvent('car_reset', { lap: timer?.lap ?? null, ...where }); }
    else if (a === 'help') hud.toggleHelp();
    else if (a === 'tuning') toggleSettings();
    else if (a === 'aero') aeroMode = AERO_MODES[(AERO_MODES.indexOf(aeroMode) + 1) % AERO_MODES.length];
    else if (a === 'telemetry') telemetry.download();
    else if (a === 'mute') audio.toggleMute();
    else if (a === 'pause') {
      if (trackMenu?.open) trackMenu.close(); // Esc closes the open menu first
      else if (announcements?.open) announcements.close();
      else if (social.open) social.close();
      else if (settingsOpen) toggleSettings(); // Esc closes the menu first
      else if (hud.helpOpen) hud.toggleHelp();
      else if (wheelSetup.open) wheelSetup.close();
      else if (phonePair?.isOpen) phonePair.toggle();
      else { paused = !paused; pauseEl.classList.toggle('hidden', !paused); }
    }
    else if (a === 'rewind') { crashHint.clear(); const where = whereOnTrack(); if (mp?.phase === 'racing' && mp.racing) recover(); else rewind(); mp?.noteRespawn(); trackEvent('rewind_used', where); }
    else if (a === 'hud') { if (!trailerMode) { trackMenu?.close(); const off = document.body.classList.toggle('hud-off'); trackEvent('hud_toggled', { hidden: off }); board?.fit(); } } // trailer mode has its own U
    else if (a === 'board') { if (mobile) document.body.classList.toggle('board-open'); else board?.toggle(); trackEvent('leaderboard_toggled'); }
    else if (a === 'compare') toggleCompare();
    else if (a === 'slipstream') bots?.toggleHold(input.raw);
  }
  rig.lookAround = input.look;
  rig.orbitInput = input.orbit;
  if (params.assists.autoShift) { input.actions.delete('shiftUp'); input.actions.delete('shiftDown'); }

  frameStage.now = 'strategy';
  // Strategy zones at the car's lap distance (checked once a frame; zones are tens of metres long).
  const zone: { aero?: boolean; deploy?: boolean; clip?: number } = {};
  // Time trial: a lap deleted for track limits saves its battery for the next one (boost still deploys).
  const saving = !mp && !practice && !!timer?.deletedByLimits;
  if (saving) zone.deploy = false; // until there is a plan and a place on the lap
  if (plan && track) {
    const here = track.ground.locate(car.state.pos.x, car.state.pos.z);
    if (here) {
      zone.aero = inZones(plan.straightZones, here.s, plan.length);
      const always = ENERGY_MODES[strategy.energy] === null;
      const outLap = !timer || timer.lap === 0;
      const harvestLeft = params.powertrain.rechargePerLap - car.state.lapRecharge;
      zone.deploy = saving ? deployWhileSaving(plan, here.s, car.state.soc, harvestLeft, params.powertrain.esCapacity)
        : always || deployer.now(plan, here.s, car.state.soc, harvestLeft, outLap, mp?.lastLap);
      zone.clip = !always && !mp?.fighting && inZones(plan.clipZones, here.s, plan.length) && car.forwardSpeed * 3.6 > plan.clipKmh ? SUPERCLIP_KW : 0;
    }
  }
  frameStage.now = 'physics';
  // Fixed-step physics; shaping runs per step so ramps are frame-rate independent.
  // The leave modal is not a pause: in a race the car keeps rolling (no pedals or steering) while the race runs on.
  const pausing = paused || announcements?.open || social.open || settingsOpen || phonePair?.isOpen || slowTipsOpen || hud.helpOpen || wheelSetup.open || hudLayout?.open || board?.promptOpen;
  const menu = pausing || leaveConfirm.open;
  if (leaveConfirm.open) { input.raw = { ...input.raw, steer: 0, throttle: 0, brake: 0 }; input.boost = false; }
  controls.cursorNeeded = !!menu || !!bots?.resultUp; // menus need the cursor
  if (controls.cursorNeeded || !mouseSteer.on) controls.releaseMouse();
  const refused = performance.now() - controls.lockRefusedAt < 2000;
  msHud.update(controls.mouseSteering, mouseSteer.on && !controls.mouseLocked && !controls.cursorNeeded && !mobile && !loading.active, refused);
  const stopped = !!(pausing || loading.active || mobile?.portrait);
  mp?.clock(realDt, !stopped); // the lights against the computer, the slipstream meter
  acc = mp?.holdCar || stopped ? 0 : acc + realDt;
  let steps = 0;
  let shiftUp = input.actions.has('shiftUp');
  let shiftDown = input.actions.has('shiftDown');
  const t0 = performance.now();
  // Other cars we can hit this frame (contact rooms), moved along with their velocity at each physics step.
  const others = mp?.contactCars() ?? null;
  while (acc >= DT) {
    if (acc < 2 * DT) prev = structuredClone(car.state);
    if (bots?.takes(DT)) { // after the flag nobody is driving it
      bots.step(DT, 0);
      watchLimits(0); // settles a strike still open at the flag
      acc -= DT;
      steps++;
      continue;
    }
    const held = bots?.follow(DT, input.raw) ?? null; // the slipstream hold steers, the pedals stay the player's (bots/session.ts)
    if (!held && heldLast !== null) shaper.adopt(heldLast, Math.max(0, car.forwardSpeed)); // theirs again, from just where it was
    heldLast = held?.steer ?? null;
    const auto = pilot?.drive(car);
    const own = auto ?? shaper.update(input.raw, car.forwardSpeed, DT, car);
    const cmd = held ? { ...own, steer: held.steer } : own;
    if (auto) { shiftUp ||= auto.shiftUp; shiftDown ||= auto.shiftDown; }
    car.step(DT, { ...cmd, boost: input.boost, aeroMode, shiftUp, shiftDown, aeroZone: zone.aero, deploy: zone.deploy, superclipKw: zone.clip });
    const before = car.forwardSpeed;
    const hit = track ? collideWalls(car, track.ground) : 0;
    watchLimits(hit);
    if (others?.length) {
      if (collideCars(car, others) > 0) carHitAt = car.state.time;
      for (const o of others) { o.pos.x += o.vel.x * DT; o.pos.y += o.vel.y * DT; o.pos.z += o.vel.z * DT; }
    }
    mp?.step(DT, hit, Math.max(0, before - car.forwardSpeed)); // speed lost to walls and cars
    shiftUp = shiftDown = false;
    telemetry.sample(car.state, DT);
    const lastSnap = snaps[snaps.length - 1];
    if (!lastSnap || car.state.time - lastSnap.t >= 0.25) {
      snaps.push({ t: car.state.time, car: structuredClone(car.state), timer: timer?.snapshot() ?? null });
      if (snaps.length > 48) snaps.shift();
    }
    acc -= DT;
    steps++;
  }
  frameStage.now = 'replay';
  const simMs = performance.now() - t0;
  lastSimMs = simMs;
  if (track) {
    const flags = (input.boost ? ReplayFlag.Boost : 0) | (input.actions.has('shiftUp') ? ReplayFlag.ShiftUp : 0) |
      (input.actions.has('shiftDown') ? ReplayFlag.ShiftDown : 0) | (input.actions.has('aero') ? ReplayFlag.Aero : 0) |
      (input.actions.has('rewind') ? ReplayFlag.Rewind : 0) | (plan ? ReplayFlag.PlanReady : 0) |
      (saving ? ReplayFlag.Saving : 0);
    recorder.frame(steps, input.raw, flags, ENERGY_CHOICES.indexOf(strategy.energy));
  }

  frameStage.now = 'car_model';
  // Camera and model share the interpolated state, or the car slides against the cockpit camera.
  const shown = interpolate(prev, car.state, acc / DT);
  view.update(shown);
  // Watching (joined late, or finished while others run): our car is off the track and the chase camera follows the racer we picked.
  const watched = mp?.watchState() ?? null;
  view.group.visible = !watched && !mp?.doneRacing; // done: parked off everyone's track, even with nobody to follow
  if (!!watched !== watchingBefore) {
    watchingBefore = !!watched;
    if (watched) { modeBeforeWatch = rig.mode; rig.mode = 'chase'; } else rig.mode = modeBeforeWatch; // back to their own view
  }
  frameStage.now = 'camera';
  rig.update(watched ?? shown, realDt);
  if (benchS !== null) flyBench(realDt);
  if (trailer) { trailer.update(shown, realDt); trailer.apply(rig.camera); }
  view.setCockpitView(trailer ? trailer.kind === 'cockpit' : rig.mode === 'cockpit');
  guarded('minimap', () => minimap?.update(car.state));
  guarded('crash_hint', () => updateCrashHint(realDt, steps > 0));
  if (phone) soundTap.classList.toggle('hidden', audio.held || audio.muted || !audio.blocked || loading.active);
  frameStage.now = 'timing';
  let timing: TimingView | null = null;
  if (track && timer) {
    const loc = track.ground.locate(car.state.pos.x, car.state.pos.z);
    const t = car.state.time;
    const lapBefore = timer.lap;
    if (!pilot && !trailer) ghostRec.push(car.state, loc?.s ?? null);
    if (loc && !bots?.repeats) timer.update(loc.s, t);
    if (loc && timer.lap >= 1 && !timer.lapsDone && !trailerMode) noteProgress(loc.s / timer.length, timer.current(t) ?? 0);
    if (timer.lap !== lapBefore) countPlay();
    if (timer.lap !== lapBefore && !mp) barrier.reset(); // still leaning over the line counts against the new lap too
    if (timer.lap !== lapBefore) car.newLap(); // per-lap harvest allowance resets at the line
    if (timer.lapsDone > lapsHandled) {
      if (!trailerMode && !mp) saveBest(bestKey, timer.allTimeBest); // autopilot laps are not personal bests, nor are races: they have a slipstream
      if (!trailerMode && mp && timer.lastLapValid) try { localStorage.setItem(LAPPED_KEY, '1'); } catch { /* storage unavailable */ }
      lapsHandled = timer.lapsDone;
      const lapGhost = ghostRec.cut(timer.lastCompleted - timer.lastLap!, timer.lastCompleted, timer.length,
        { track: mapId, simVersion: SIM_VERSION, lapMs: Math.round(timer.lastLap! * 1000) });
      lastGhost = lapGhost ?? lastGhost;
      if (lapGhost && timer.lastLapValid && canPost() && bestGhost?.offer(lapGhost)) shadowBest();
      onLapFinished(timer.lastLap!, timer.lastLapValid, timer.lastSectors, lapGhost);
    }
    let ghostGap: number | null = null;
    const ghostOn = !!ghostCar?.active && !mp && !trailer && !pilot && !watched;
    guarded('ghost', () => {
      ghostGap = ghostCar?.update(timer.lap, ghostOn && timer.lap > 0 ? timer.current(t) : null, loc?.s ?? null, car.state.brakeApplied, car.forwardSpeed, view.group.position, rig.camera, viewWidth(), viewHeight()) ?? null;
    });
    minimap?.setGhost(ghostCar?.place ?? null);
    timing = {
      lap: timer.lap, current: timer.current(t), best: timer.allTimeBest?.time ?? null, last: timer.lastLap,
      delta: loc ? timer.delta(loc.s, t) : null, sector: timer.sector, sectorStatus: timer.sectorStatus,
      lapJustFinished: t - timer.lastCompleted < 3, valid: timer.valid, practice: practice && !mp,
      ghost: ghostOn ? { name: ghostCar!.name, gap: ghostGap, braked: ghostCar!.braked } : null,
    };
    minimap?.setSectors(timer.sectorStatus.map((st, k) => SECTOR_COLORS[st] ?? (k === timer.sector && timer.lap > 0 ? 'rgba(255,255,255,0.95)' : null)));
  }
  // The timing box grows by the ghost row: what is under it moves down.
  if (document.body.classList.contains('with-ghost') !== !!timing?.ghost) { document.body.classList.toggle('with-ghost', !!timing?.ghost); if (hudLayout) hudLayout.apply(); else board?.fit(); }
  frameStage.now = 'audio';
  // Held on the grid before lights out: the throttle revs the engine in place (physics is paused, so rpm would not move).
  const onGrid = !!mp?.holdCar && mp.racing && !mp.watching && (mp.phase === 'countdown' || mp.phase === 'racing') && !paused;
  const gridThr = onGrid ? input.raw.throttle : 0;
  const revTo = GRID_IDLE_RPM + gridThr * (GRID_MAX_RPM - GRID_IDLE_RPM);
  gridRpm = onGrid ? gridRpm + (revTo - gridRpm) * Math.min(1, realDt * (revTo > gridRpm ? 7 : 3)) : GRID_IDLE_RPM;
  guarded('audio', () => audio.update(onGrid ? { ...car.state, rpm: Math.max(car.state.rpm, gridRpm), throttleApplied: gridThr } : watched ?? car.state,
    trailer ? (trailer.kind === 'cockpit' ? 'cockpit' : trailer.onboard ? 'tcam' : 'chase') : rig.mode));
  if (car.forwardSpeed > 2) progress.driveS += steps * DT;
  if (lineHintArmed && car.forwardSpeed > 5 && !paused) maybeLineHint();
  guarded('spray', () => spray.update(car.state, steps * DT));
  guarded('debug', () => debug.update(shown));
  frameStage.now = 'multiplayer';
  if (mp && track) {
    const here = track.ground.locate(car.state.pos.x, car.state.pos.z);
    // Wrong way: moving against the lap direction at speed.
    const lane = here ? track.ground.poseAt(here.s).heading : 0;
    const wrongWay = !!here && car.forwardSpeed > 5 && Math.cos(lane) * car.state.vel.x - Math.sin(lane) * car.state.vel.z < -3;
    // Frame time for drawing others (our car is drawn at it too); physics time for stamping our state.
    mp.update(car.state, here?.s ?? 0, timer?.lap ?? 0, rig.camera, wrongWay, now, now - acc * 1000, acc - DT);
    if (watched) rig.update(watched, 0); // the followed car moved just now: lock the camera to where it is drawn
    minimap?.setOthers(mp.minimapCars());
  }
  frameStage.now = 'sky';
  city?.update(now / 1000, rig.camera, world.scene);
  world.atmosphere.follow();
  guarded('hud', () => hud.update(car.state, {
    camera: rig.mode, device: controls.device, aeroMode, fps, simMs, stepsPerFrame: steps, boost: input.boost,
    sound: audio.running ? (audio.muted ? 'muted (M)' : 'on') : 'off - press any key',
    energy: saving ? 'SAVE' : ENERGY_PILLS[ENERGY_MODES[strategy.energy] ?? 'max'],
  }, timing));
  frameStage.now = 'render';
  world.atmosphere.render(realDt);
}

const lapHere = () => (track ? track.ground.locate(car.state.pos.x, car.state.pos.z)?.s ?? 0 : 0);

/** Time trial: delete the lap for leaving the track or hitting a barrier at lap distance s. */
function deleteLap(why: 'limits' | 'barrier', s: number) {
  if (!timer) return;
  // Physics runs ahead of the timer within a frame: a wrap since the last frame means this lap has not started yet.
  const crossing = timer.prevS !== null && s < timer.prevS - timer.length / 2;
  const wasValid = !crossing && timer.valid && timer.lap > 0;
  if (!crossing) timer.invalidate(why);
  const next = (crossing || s > timer.length - LIMITS_NEXT_LAP_M) && !timer.nextInvalid;
  if (next) { timer.nextInvalid = true; timer.nextWhy = why; }
  if (wasValid || next) {
    banners.show({ id: 'lap', tone: 'bad', title: why === 'barrier' ? 'Barrier hit' : 'Track limits', detail: wasValid && next ? 'Lap deleted, and the next one' : next ? 'Next lap deleted' : 'Lap deleted', ms: 3500 });
    trackEvent(why === 'barrier' ? 'barrier_hit' : 'track_limits', { mode: 'time_trial', lap: timer.lap, s: Math.round(s), next });
  }
}

/** A barrier hit: time trial deletes the lap at once; a race strikes it unless another car pushed us or it was a crash. */
function onBarrier(e: BarrierEvent) {
  if (!e) return;
  if (!mp) { if (e === 'leaned') deleteLap('barrier', lapHere()); return; }
  const since = car.state.time - carHitAt; // below 0: the clock restarted since
  if (e === 'leaned') { barrierStrike = (since < 0 || since > PUSHED_S) && mp.limitsBreach(); return; }
  if (!barrierStrike) return;
  barrierStrike = false;
  if (e === 'kept') limitsBanner(mp.limitsStand(), false, 'Barrier hit'); else mp.limitsCancel();
}

/** One physics step of the track limits and the barriers. `hit`: impact speed on a wall, m/s. */
function watchLimits(hit: number) {
  if (!track || pilot || trailer) return;
  const speed = Math.hypot(car.state.vel.x, car.state.vel.z);
  onBarrier(barrier.update(hit, speed, DT));
  onLimits(limits.update(tyresOff(car.state, params, track.ground), speed, DT, lapHere));
}

function onLimits(e: LimitsEvents) {
  if (e.left !== undefined && !mp) deleteLap('limits', e.left);
  if (!mp) return;
  if (e.breach) mp.limitsBreach();
  const cut = !!e.end?.cut && mp.chargesCuts;
  if (e.end) limitsBanner(e.end.gained ? mp.limitsStand(cut) : (mp.limitsCancel(), 0), cut);
}

/** Race strike n (0: none) stood: warnings, the final warning, then the time penalty; a cut is charged at once. */
function limitsBanner(n: number, cut = false, title: 'Track limits' | 'Barrier hit' = 'Track limits') {
  if (!n) return;
  if (cut) {
    banners.show({ id: 'limits', tone: 'bad', title: `+${LIMITS_CUT_MS / 1000} s time penalty`, detail: 'Corner cut', ms: 4500 });
    trackEvent('track_limits', { mode: 'race', strikes: n, cut });
    return;
  }
  const pen = limitsPenaltyMs(n) / 1000;
  banners.show(n < LIMITS_WARNINGS ? { id: 'limits', tone: 'warn', title, detail: `Warning ${n} of ${LIMITS_WARNINGS}`, ms: 3500 }
    : n === LIMITS_WARNINGS ? { id: 'limits', tone: 'warn', title, detail: 'Final warning, next one is a time penalty', ms: 4500 }
    : { id: 'limits', tone: 'bad', title: `+${pen} s time penalty`, detail: `${title}, ${n} strikes`, ms: 4500 });
  trackEvent(title === 'Barrier hit' ? 'barrier_hit' : 'track_limits', { mode: 'race', strikes: n });
}

/** Posts a valid, stock-setup personal best to the online leaderboard. */
function onLapFinished(time: number, valid: boolean, sectors: number[], ghost: Ghost | null) {
  // A lap raced against a ghost from the line: how it went against it.
  const vs = !mp && !trailer && !pilot ? ghostCar?.racedLap ?? null : null;
  trackEvent('lap_completed', {
    lap_ms: Math.round(time * 1000), valid, stock_setup: canPost(), lap_number: timer?.lap,
    device: controls.device, camera: rig.mode, energy_mode: strategy.energy, auto_shift: params.assists.autoShift,
    tc: params.assists.tc, abs: params.assists.abs, ghost: vs !== null && !comparing, compare: vs !== null && comparing,
  });
  if (vs !== null && ghostRun) {
    const delta = Math.round((time - vs) * 1000);
    ghostRun.laps++;
    if (delta < 0 && valid) ghostRun.beaten++;
    trackEvent('ghost_lap', {
      lap_ms: Math.round(time * 1000), ghost_ms: Math.round(vs * 1000), delta_ms: delta, beat: delta < 0, valid,
      own: ghostRun.own, rank: ghostRun.rank, laps_vs_ghost: ghostRun.laps, device: controls.device,
    });
  }
  if (!online || !board || mp) return; // multiplayer laps stay off the hot-lap board
  const ms = Math.round(time * 1000);
  // Guests aren't on the daily board: the lap still posts to time trial and the server says why (the status shows it).
  if (online.daily && online.anonymous && valid) trackEvent('daily_lap_guest', { day: online.daily, lap_ms: ms });
  if (!online.beats(ms, controls.device)) return;
  if (!valid) return board.setStatus(`Lap not posted: ${timer?.lastLapWhy === 'limits' ? 'track limits' : timer?.lastLapWhy === 'barrier' ? 'barrier hit' : 'rewind used'}`);
  if (!canPost()) return board.setStatus('Lap not posted: car setup changed (reset to stock)');
  if (recorder.overflow) return board.setStatus('Lap not posted: stint too long, press R');
  // Sectors are rounded on their own; the last one absorbs the rounding so they add up to the lap.
  const s = sectors.map((x) => Math.round(x * 1000));
  s[2] = ms - s[0] - s[1];
  const post = submitLap(ms, s, controls.device, ghost).catch((e: unknown) => { console.error(e); board.setStatus('Lap not posted: offline'); });
  lapPosting = post;
  void post.finally(() => { if (lapPosting === post) lapPosting = null; });
}

const qa = new THREE.Quaternion();
const qb = new THREE.Quaternion();
function interpolate(a: CarState, b: CarState, t: number): CarState {
  qa.set(a.rot.x, a.rot.y, a.rot.z, a.rot.w);
  qb.set(b.rot.x, b.rot.y, b.rot.z, b.rot.w);
  qa.slerp(qb, t);
  return {
    ...b,
    pos: v3(a.pos.x + (b.pos.x - a.pos.x) * t, a.pos.y + (b.pos.y - a.pos.y) * t, a.pos.z + (b.pos.z - a.pos.z) * t),
    rot: { x: qa.x, y: qa.y, z: qa.z, w: qa.w },
  };
}

// Phones start at full native resolution and trade it for frame rate: if the game runs under 45 fps for a few
// seconds, step down a notch. Only ever downward, so it never flickers between levels.
if (phone) {
  const levels = [3, 2.5, 2, 1.75, 1.5, 1.25].filter((r) => r <= Math.min(window.devicePixelRatio, 3));
  let level = 0;
  let slow = 0;
  setInterval(() => {
    if (loading.active || document.hidden || mobile?.portrait || level >= levels.length - 1) return;
    slow = fps < 45 ? slow + 1 : 0;
    if (slow < 2) return;
    slow = 0;
    level++;
    world.renderer.setPixelRatio(levels[level]);
    world.renderer.setSize(viewWidth(), viewHeight());
    world.atmosphere.resize(viewWidth(), viewHeight());
    trackEvent('resolution_lowered', { ratio: levels[level], fps: Math.round(fps) });
  }, 2000);
}

// Desktop auto graphics (see autoGraphics); null when the player picked their settings by hand.
let slowTipsShown = false;
const openSlowTips = (f: number, reason: 'hopeless' | 'software') => {
  if (slowTipsShown) return;
  slowTipsShown = slowTipsOpen = true;
  showSlowTips(f, () => { slowTipsOpen = false; });
  trackEvent('slow_tips_shown', { fps: Math.round(f), renderer: rendererName(), reason, gpu_class: gpu.cls });
};
const autoGfx = phone ? null : createAutoGraphics({
  fps: () => fps,
  idle: () => loading.active || document.hidden || paused || settingsOpen || slowTipsOpen || car.forwardSpeed < 5,
  apply: (p) => {
    if (p.aa) gfxApply.aa(p.aa);
    if (p.groundDetail !== undefined) gfxApply.groundDetail(p.groundDetail);
    if (p.effects !== undefined) gfxApply.effects(p.effects);
    if (p.shadowRes) gfxApply.shadowRes(p.shadowRes);
    if (p.stands !== undefined) gfxApply.stands(p.stands);
    if (p.scale) gfxApply.scale(p.scale);
  },
  camera: (on) => { benchS = on && track ? track.ground.length - 300 : null; },
  onStep: (move, f, phase) => trackEvent(move.tier > move.from ? 'graphics_raised' : 'graphics_lowered', {
    tier: move.tier, tier_name: TIERS[move.tier], from_tier: move.from, fps: Math.round(f), phase, gpu_class: gpu.cls,
  }),
  onHopeless: (f) => openSlowTips(f, 'hopeless'),
});

// One frame-rate summary after a minute of driving, to check the tier each machine ends up on.
const fpsSamples: number[] = [];
const fpsTimer = setInterval(() => {
  if (loading.active || document.hidden || paused || settingsOpen || car.forwardSpeed < 5) return;
  if (fpsSamples.push(fps) < 60) return;
  clearInterval(fpsTimer);
  const sorted = fpsSamples.sort((x, y) => x - y), full = fullScale();
  trackEvent('fps_summary', {
    median: Math.round(sorted[30]), p10: Math.round(sorted[6]), phone, gpu_class: gpu.cls, tier_source: gpu.source,
    tier: graphicsTier(graphics, graphics.scale ?? full, full, gpu.msaaBroken), auto_graphics: graphics.auto,
  });
}, 1000);

// Graphics tier chip in the session panel; cheap to recompute, the DOM is only touched on change.
let tierShown = -1;
const showTier = () => {
  const full = fullScale();
  const t = graphicsTier(graphics, graphics.scale ?? full, full, gpu.msaaBroken);
  if (t !== tierShown) { tierShown = t; hud.setGfxTier(TIERS[t], t); }
};
showTier();
setInterval(showTier, 1000);

const onResize = () => {
  mobile?.level();
  world.renderer.setSize(viewWidth(), viewHeight());
  world.atmosphere.resize(viewWidth(), viewHeight());
  rig.resize();
};
window.addEventListener('resize', onResize);
onResize(); // the window may have changed size while loading, before this listener existed

trackEvent('game_loaded', { map: mapId, width: innerWidth, height: innerHeight, dpr: devicePixelRatio, time_of_day: timeState.time });
// One performance sample after the scene has settled, to see what hardware people play on.
setTimeout(() => trackEvent('perf_sample', { fps: Math.round(fps), sim_ms: lastSimMs, device: controls.device, renderer: rendererName() }), 30_000);
let lastDevice = '';
setInterval(() => { if (controls.device !== lastDevice) { lastDevice = controls.device; trackEvent('input_device', { device: lastDevice }); } }, 2000);
function rendererName(): string {
  const gl = world.renderer.getContext();
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  return ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'unknown';
}

// Self-check: a frame with nothing lit across a 5x5 grid means broken render buffers (seen under Direct3D).
// Rebuild them, look again, and report either way so we can see it in analytics.
function frameIsBlack(): boolean {
  const gl = world.renderer.getContext();
  world.atmosphere.render(0);
  const px = new Uint8Array(4);
  for (let i = 1; i <= 5; i++) for (let j = 1; j <= 5; j++) {
    gl.readPixels(Math.floor((gl.drawingBufferWidth * i) / 6), Math.floor((gl.drawingBufferHeight * j) / 6), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    if (px[0] + px[1] + px[2] > 6) return false;
  }
  return true;
}
function checkBlackFrame() {
  if (document.hidden || !frameIsBlack()) return;
  world.atmosphere.rebuildBuffers();
  requestAnimationFrame(() => trackEvent('black_frame', { renderer: rendererName(), aa: graphics.aa, time: timeState.time, fixed: !frameIsBlack() }));
}

// Debug handle for scripted test drives (Playwright, console).
Object.assign(window, { sim: { car, params, controls, telemetry, rig, track, world, audio, timer, recorder, submitLap, view, banners, ghostCar, raceLastLap: () => { if (lastGhost && ghostCar) { void pickGhost(null, 'board', 'console'); ghostCar.set(new GhostPlayer(lastGhost, timer!.length), 'Last lap'); } }, announcements, get trailer() { return trailer; }, get pilot() { return pilot; }, get gfx() { return autoGfx; } } });

requestAnimationFrame(frame);
// Reveal the game once every texture, model and tree has loaded and the shaders are compiled.
// The scene renders black until the sky tables exist, so the loading screen always waits for them. They cannot
// hang: a slow GPU build falls back to the pre-baked tables after 15 s (see atmosphere.ts).
const atmosphereReady = loading.track(world.atmosphere.ready, 'atmosphere');
// Multiplayer joins while the track loads, and the loading screen waits for our grid box, so the first frame
// already shows the car in it (never at the default spawn first).
const joined = lobby && track ? loading.track(startMultiplayer(lobby), 'race') : botRace && track ? loading.track(startBotRace(botRace).catch((e: unknown) => { failStartup('load_failed', e); throw e; }), 'race') : Promise.resolve();
Promise.all([trees, atmosphereReady, joined])
  .then(() => loading.finish(world.renderer, world.scene, rig.camera, () => { const draw = () => world.atmosphere.render(0); if (ghostCar) ghostCar.warm(draw, view.group.position); else draw(); }, () => scatter?.prime(rig.camera),
    autoGfx?.needsTest ? () => autoGfx.test() : undefined))
  .then(() => {
    trackEvent('game_ready', {
      ms: Math.round(performance.now()), phone, sky_tables: world.atmosphere.lutSource(), renderer: rendererName(), gpu_class: gpu.cls,
      start_tier: gpu.startTier, tier: autoGfx?.tier ?? null, auto_graphics: !!autoGfx, tier_source: gpu.source,
      gfx_test: autoGfx?.results.map((r) => `${r.tier}:${Math.round(r.fps)}/${Math.round(r.dips * 100)}%`).join(' ') || null,
    });
    autoGfx?.start();
    prefetchPlans();
    if (!phone && gpu.cls === 'software') openSlowTips(fps, 'software'); // no GPU acceleration: say so up front
    setTimeout(checkBlackFrame, 1500);
    // Phones get the touch layout and a desktop notice instead of the keyboard controls overlay.
    // The controls overlay only on a player's first drive; prompts (announcements, invitations) wait until it has gone.
    if (mobile) {
      mobile.ready();
      touchSteer().onFail = (why) => {
        banners.show({ id: 'tilt', tone: 'warn', title: TILT_FAIL_TEXT[why], ms: 5000 });
        trackEvent('touch_tilt_failed', { why, from: 'game' });
      };
    }
    else if (!introSeen()) {
      banners.pause(true);
      new IntroOverlay(document.getElementById('hud')!, () => controls.active,
        phonePair ? () => { if (!phonePair.isOpen) phonePair.toggle(); trackEvent('phone_intro_clicked'); } : undefined, () => banners.pause(false));
    }
    lineHintArmed = lineNewPlayer;
  })
  .catch((e: unknown) => console.error(e));

/** Puts the rivals on the grid with the player: a race against the computer (bots/session.ts). */
async function startBotRace(config: NonNullable<typeof botRace>): Promise<void> {
  const ground = track!.ground;
  const [{ BotSession }, j] = await Promise.all([import('./bots/session'), racelineOf(ground.data.id).catch(() => null)]);
  const line = racingLine(ground.data, stockParams, j && j.offsets.length === ground.n ? j.offsets : undefined);
  const toGrid = () => { reset(); prev = structuredClone(car.state); mp?.noteGridPlacement(); snaps.length = 0; };
  mp = bots = new BotSession({
    config, scene: world.scene, hud: document.getElementById('hud')!, banners, ground, line, practice: j?.practice, params: stockParams, car, toGrid,
    tone: (kind) => audio.startTone(kind), bus: () => audio.bus, onHome: () => hud.onHome?.(), device: () => controls.device, event: trackEvent,
  });
  toGrid();
  (window as unknown as { sim: Record<string, unknown> }).sim.mp = mp;
  strategy.energy = defaultEnergy(true);
  energyCtl.updateDisplay();
  choosePlan();
  void loading.track((plans.has('race') ? Promise.resolve() : requestPlan('race')).then(() => bots?.planned(plans.get('race') ?? null)), 'plan-rivals'); // the rivals use their batteries by this track's plan
  const title = document.querySelector('.mode-title');
  if (title) title.textContent = 'RACE';
  document.body.classList.add('mp-mode'); // its own standings: no hot-lap board
  hudLayout?.apply();
}

/** Joins a multiplayer room on this track (its code goes in the address bar, so the page link is the invite).
 * Resolves once we have a grid box, or after JOIN_WAIT_MS so a dead server cannot hold the loading screen forever. */
const JOIN_WAIT_MS = 10_000;
async function startMultiplayer(lobby: Lobby): Promise<void> {
  const room = lobby.room;
  const o = await onlineReady;
  if (!o) { board?.setStatus('Multiplayer needs a connection'); view.setLivery(LIVERIES[0]); choosePlan(); return; }
  let placed = () => {};
  const inBox = new Promise<void>((resolve) => { placed = resolve; setTimeout(resolve, JOIN_WAIT_MS); })
    .then(() => { if (gridSlot === null) view.setLivery(LIVERIES[0]); }); // no slot yet: never a bare graphite car
  const u = new URL(location.href);
  u.searchParams.set('map', mapId);
  u.searchParams.set('room', room);
  history.replaceState(null, '', u);
  lobby.race.sound = (kind) => audio.startTone(kind);
  mp = new MpSession({
    lobby, car, scene: world.scene, params, hud: document.getElementById('hud')!, banners, ground: track?.ground,
    onGrid: () => { if (gridSlot !== null) toGridBox(); },
    onLeave: () => { u.searchParams.delete('room'); location.href = u.toString(); },
    onSlot: (slot) => { gridSlot = slot; view.setLivery(liveryForSlot(slot)); minimap?.setColor(slotColor(slot)); toGridBox(); placed(); },
  });
  // Drawn state too (prev), or the first frames still show the car where it was before the move.
  function toGridBox() { reset(); prev = structuredClone(car.state); mp?.noteGridPlacement(); snaps.length = 0; }
  (window as unknown as { sim: Record<string, unknown> }).sim.mp = mp;
  strategy.energy = defaultEnergy(true);
  energyCtl.updateDisplay();
  choosePlan();
  const title = document.querySelector('.mode-title');
  if (title) title.textContent = 'MULTIPLAYER';
  document.body.classList.add('mp-mode'); // races have their own standings: no hot-lap board
  hudLayout?.apply(); // the standings are in now
  return inBox;
}

// Phone as the controller, game side: turns the phone's latest input packet into the touch controls' poll shape.
import type { RawInput } from '@fz/sim/input';
import type { Action } from './controls';
import { CHANNEL_OPTS, ICE_SERVERS, IceQueue, joinRoom, type Room, type Signal } from '../pad/link';
import {
  PAD_ACTIONS, decode, encodeBye, encodeEcho, encodeKey, hexToKey, keyToHex, newKey, newRoomCode, sameKey, seqNewer, type PadInput,
} from '../pad/protocol';

export type PadStatus = 'off' | 'waiting' | 'connecting' | 'connected' | 'lost' | 'failed';

const STALE_MS = 250; // no packet for this long: pedals off, steering centred
const LOST_MS = 2000; // and for this long: tell the game (it pauses)
const LIVE_MS = 1000; // a phone that sent input this recently is not replaced by a hello claiming its id
const CONNECT_TIMEOUT_MS = 12_000;
const AUTH_WAIT_MS = 3000;
const ECHO_MS = 200;
const NEUTRAL: RawInput = { steer: 0, throttle: 0, brake: 0, analog: true };
const SAVE_KEY = 'fz.padRoom'; // room, paired phone and its key, kept across reloads in this tab

export class RemotePad {
  status: PadStatus = 'off';
  code = '';
  /** True once the phone has driven the car. */
  used = false;
  onStatus: (s: PadStatus) => void = () => {};
  onLost: () => void = () => {};

  private pairing = false; // a new phone is accepted only while the pairing screen is open
  private room: Room | null = null;
  private joining: Promise<void> | null = null;
  private phoneId: string | null = null;
  private key: Uint8Array | null = null; // the paired phone must present this on every reconnect
  private droppedId: string | null = null; // unpaired by the player: its automatic retries are refused
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null; // input, lossy
  private ctl: RTCDataChannel | null = null; // key, auth and bye, reliable
  private ice: IceQueue | null = null;
  private authed = false;
  private last: PadInput | null = null;
  private lastAt = 0;
  private lastEcho = 0;
  private presses = -1;
  private lostFired = false;
  private connectTimer = 0;
  private connectStarted = 0;

  constructor() {
    // After a reload, rejoin the same room so the paired phone finds the game again without a new code.
    try {
      const saved = JSON.parse(sessionStorage.getItem(SAVE_KEY) ?? 'null') as { code?: string; phoneId?: string | null; key?: string } | null;
      if (saved?.code) {
        this.code = saved.code;
        this.phoneId = saved.phoneId ?? null;
        this.key = saved.key ? hexToKey(saved.key) : null;
        if (this.phoneId && this.key) this.join().catch(() => {});
        else this.phoneId = this.key = null;
      }
    } catch { /* no storage */ }
  }

  /** Pairing screen opened or closed. Without a paired phone, closing it also leaves the room. */
  async setPairing(open: boolean): Promise<void> {
    this.pairing = open;
    if (open) { await this.join(); return; }
    if (!this.phoneId) await this.leave();
  }

  private async join() {
    if (!this.code) { this.code = newRoomCode(); this.save(); }
    this.joining ??= joinRoom(this.code, (s) => this.signal(s)).then((r) => { this.room = r; }, (e) => { this.joining = null; throw e; });
    await this.joining;
    if (this.status === 'off' || this.status === 'failed') this.set('waiting');
  }

  private async leave() {
    const r = this.room;
    this.room = null;
    this.joining = null;
    if (this.status === 'waiting') this.set('off');
    await r?.leave();
  }

  private save() {
    try {
      sessionStorage.setItem(SAVE_KEY, JSON.stringify({ code: this.code, phoneId: this.phoneId, key: this.key ? keyToHex(this.key) : null }));
    } catch { /* no storage */ }
  }

  /** Unpairs the phone: it is told over the data channel and its automatic reconnects are refused. */
  disconnect() {
    if (this.ctl?.readyState === 'open') this.ctl.send(encodeBye());
    this.closePeer();
    this.droppedId = this.phoneId;
    this.phoneId = this.key = null;
    this.save();
    this.last = null;
    this.used = false;
    this.set(this.room ? 'waiting' : 'off');
  }

  get connected() { return this.status === 'connected'; }

  private set(s: PadStatus) {
    if (s === this.status) return;
    this.status = s;
    this.onStatus(s);
  }

  private signal(s: Signal) {
    if (s.type === 'hello') this.hello(s.from, !!s.fresh);
    else if (s.type === 'answer' && s.from === this.phoneId && this.pc) {
      void this.pc.setRemoteDescription(s.sdp).then(() => this.ice?.flush()).catch(() => this.fail());
    } else if (s.type === 'ice' && s.from === this.phoneId) {
      this.ice?.add(s.c);
    }
  }

  private hello(from: string, fresh: boolean) {
    if (from === this.droppedId && !fresh) { this.room?.send({ type: 'bye', to: from }); return; }
    if (from === this.phoneId) {
      // The paired phone back after a drop or reload; a live link is never torn down by a hello (ids are public).
      if (this.status === 'connected' && performance.now() - this.lastAt < LIVE_MS) return;
      void this.offer();
      return;
    }
    // A new phone only while pairing is open, and not over one that is connected or connecting.
    if (!this.pairing || this.status === 'connected' || this.status === 'connecting') { this.room?.send({ type: 'busy', to: from }); return; }
    this.phoneId = from;
    this.key = null; // issued once its data channel opens
    if (from === this.droppedId) this.droppedId = null;
    this.save();
    void this.offer();
  }

  private async offer() {
    this.closePeer();
    const to = this.phoneId!;
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    this.pc = pc;
    this.ice = new IceQueue(pc);
    const dc = pc.createDataChannel('pad', CHANNEL_OPTS);
    const ctl = pc.createDataChannel('ctl');
    dc.binaryType = ctl.binaryType = 'arraybuffer';
    this.dc = dc;
    this.ctl = ctl;
    // A new connection starts clean: the old packet must not fire a press or a "lost" on this one.
    this.last = null;
    this.lastAt = 0;
    this.presses = -1;
    this.authed = false;
    this.lostFired = false;
    this.connectStarted = performance.now();
    this.set('connecting');
    pc.onicecandidate = (e) => { if (e.candidate) this.room?.send({ type: 'ice', to, c: e.candidate.toJSON() }); };
    pc.onconnectionstatechange = () => {
      if (pc !== this.pc) return;
      if (pc.connectionState === 'failed') this.fail();
      else if (pc.connectionState === 'disconnected' && this.status === 'connected') this.set('lost');
    };
    const grant = () => {
      this.key = newKey(); // issue the reconnect key over the encrypted channel
      this.save();
      ctl.send(encodeKey(this.key));
      this.open();
    };
    ctl.onopen = () => {
      if (ctl !== this.ctl) return;
      if (!this.key) { grant(); return; } // first pairing
      // A known phone must send its key; one that lost it can only pair afresh while the pairing screen is open.
      setTimeout(() => { if (ctl === this.ctl && !this.authed && this.pairing && ctl.readyState === 'open') grant(); }, AUTH_WAIT_MS);
    };
    dc.onclose = () => { if (dc === this.dc && this.status === 'connected') this.set('lost'); };
    dc.onmessage = (e) => { if (dc === this.dc) this.message(e.data as ArrayBuffer); };
    ctl.onmessage = (e) => { if (ctl === this.ctl) this.message(e.data as ArrayBuffer); };
    clearTimeout(this.connectTimer);
    this.connectTimer = window.setTimeout(() => { if (this.status === 'connecting') this.fail(); }, CONNECT_TIMEOUT_MS);
    try {
      await pc.setLocalDescription(await pc.createOffer());
      this.room?.send({ type: 'offer', to, sdp: pc.localDescription!.toJSON() });
    } catch { this.fail(); }
  }

  private open() {
    clearTimeout(this.connectTimer);
    this.authed = true;
    this.set('connected');
  }

  /** How long the last connection took to open, ms. */
  get connectMs() { return Math.round(performance.now() - this.connectStarted); }

  private fail() {
    if (this.status === 'connected') return;
    this.closePeer();
    this.set('failed');
  }

  private closePeer() {
    clearTimeout(this.connectTimer);
    for (const ch of [this.dc, this.ctl]) if (ch) { ch.onclose = ch.onmessage = ch.onopen = null; ch.close(); }
    this.pc?.close();
    this.pc = this.dc = this.ctl = this.ice = null;
    this.authed = false;
  }

  private message(data: ArrayBuffer) {
    const m = decode(data);
    if (!m) return;
    if (m.kind === 'auth' && !this.authed) {
      if (this.key && sameKey(m.key, this.key)) this.open();
      else this.fail(); // someone answered with the paired phone's id but without its key
      return;
    }
    if (m.kind !== 'input' || !this.authed) return;
    if (this.last && !seqNewer(m.input.seq, this.last.seq) && performance.now() - this.lastAt < STALE_MS) return; // late or duplicate
    this.last = m.input;
    this.lastAt = performance.now();
    if (this.status === 'lost') { this.lostFired = false; this.set('connected'); }
    if (this.lastAt - this.lastEcho > ECHO_MS && this.dc?.readyState === 'open') {
      this.lastEcho = this.lastAt;
      this.dc.send(encodeEcho(m.input.seq));
    }
  }

  /** This frame's input. `touched` means pedal or boost use, which hands driving to the phone; buttons don't. */
  poll(): { raw: RawInput; boost: boolean; actions: Set<Action>; touched: boolean } {
    const actions = new Set<Action>();
    const p = this.last;
    if (!p) return { raw: NEUTRAL, boost: false, actions, touched: false };
    if (p.presses !== this.presses) {
      const a = PAD_ACTIONS[p.action];
      if (this.presses >= 0 && a) actions.add(a);
      this.presses = p.presses;
    }
    const age = performance.now() - this.lastAt;
    if (age > LOST_MS && this.used && !this.lostFired) { this.lostFired = true; this.set('lost'); this.onLost(); }
    if (age > STALE_MS || this.status !== 'connected') return { raw: NEUTRAL, boost: false, actions, touched: false };
    const touched = p.throttle > 0.05 || p.brake > 0.05 || p.boost;
    if (touched) this.used = true;
    return { raw: { steer: p.steer, throttle: p.throttle, brake: p.brake, analog: true }, boost: p.boost, actions, touched };
  }
}

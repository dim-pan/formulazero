// Direct links to the other cars (WebRTC data channels, unordered, no retransmits): car updates skip the server
// hop and TCP stalls. The server still introduces players (handshakes over the WebSocket), keeps its own copy of
// every car (laps, checks, results) and relays to anyone a direct link could not reach.
import type { IceServer, RtcSignal } from '@fz/net/messages';

const CHANNEL = 'cars';
/** A link that has not opened by then is dropped and retried later (the server path covers it meanwhile). */
const CONNECT_TIMEOUT_MS = 12_000;
const RETRY_MS = 20_000;
/** A direct link counts while updates arrived on it this recently. */
const FRESH_MS = 400;

interface Link {
  slot: number;
  pc: RTCPeerConnection;
  dc: RTCDataChannel | null;
  startedAt: number;
  lastMessage: number;
  pending: RTCIceCandidateInit[];
}

export class Peers {
  private links = new Map<number, Link>();
  private retryAt = new Map<number, number>();

  constructor(
    private readonly iceServers: IceServer[],
    private readonly signal: (to: number, data: RtcSignal) => void,
    private readonly onMessage: (slot: number, data: ArrayBuffer) => void,
  ) {}

  /** Keeps a link to every other connected car; the lower slot starts each one. Call when the roster changes. */
  sync(you: number, others: number[]): void {
    const now = performance.now();
    for (const [slot, l] of this.links) {
      const dead = !others.includes(slot) || l.pc.connectionState === 'failed' || l.pc.connectionState === 'closed'
        || (!this.open(slot) && now - l.startedAt > CONNECT_TIMEOUT_MS);
      if (dead) { this.close(slot); this.retryAt.set(slot, now + RETRY_MS); }
    }
    for (const slot of others) {
      if (this.links.has(slot) || you > slot || now < (this.retryAt.get(slot) ?? 0)) continue;
      const l = this.create(slot);
      l.dc = l.pc.createDataChannel(CHANNEL, { ordered: false, maxRetransmits: 0 });
      this.wire(l, l.dc);
      void l.pc.createOffer().then((o) => l.pc.setLocalDescription(o)).then(() => {
        const d = l.pc.localDescription;
        if (d) this.signal(slot, { sdp: { type: d.type as 'offer', sdp: d.sdp } });
      }).catch(() => this.close(slot));
    }
  }

  /** A handshake message from another car, relayed by the server. A failed handshake drops the link (retried later). */
  async handle(from: number, data: RtcSignal): Promise<void> {
    try {
      if ('sdp' in data) {
        let l = this.links.get(from);
        if (data.sdp.type === 'offer') {
          if (l) this.close(from); // they restarted: start over
          l = this.create(from);
          await l.pc.setRemoteDescription(data.sdp);
          const answer = await l.pc.createAnswer();
          await l.pc.setLocalDescription(answer);
          this.signal(from, { sdp: { type: 'answer', sdp: answer.sdp ?? '' } });
        } else if (l) {
          await l.pc.setRemoteDescription(data.sdp);
        }
        if (l) for (const c of l.pending.splice(0)) await l.pc.addIceCandidate(c).catch(() => {});
      } else {
        const l = this.links.get(from);
        if (!l) return;
        if (l.pc.remoteDescription) await l.pc.addIceCandidate(data.candidate).catch(() => {});
        else l.pending.push(data.candidate);
      }
    } catch {
      this.close(from);
    }
  }

  /** Sends our car's update to every open link. */
  send(buf: ArrayBuffer): void {
    for (const l of this.links.values()) {
      if (l.dc?.readyState === 'open' && l.dc.bufferedAmount < 64 * 1024) l.dc.send(buf);
    }
  }

  /** Cars currently arriving directly. */
  direct(): number[] {
    const now = performance.now();
    return [...this.links].filter(([slot, l]) => this.open(slot) && now - l.lastMessage < FRESH_MS).map(([slot]) => slot);
  }

  /** How each link connects, for the debug readout: 'host' (same network), 'srflx' (direct), 'relay' (TURN). */
  async routes(): Promise<Record<number, string>> {
    const out: Record<number, string> = {};
    for (const { slot, pair, stats } of await this.activePairs()) out[slot] = stats.get(pair.localCandidateId)?.candidateType ?? '?';
    return out;
  }

  /** Each open link's round trip, ms (from the connection's own measurements). */
  async rtts(): Promise<Record<number, number>> {
    const out: Record<number, number> = {};
    for (const { slot, pair } of await this.activePairs()) if (typeof pair.currentRoundTripTime === 'number') out[slot] = pair.currentRoundTripTime * 1000;
    return out;
  }

  /** Each link's nominated, working candidate pair, with its stats report. */
  private async activePairs(): Promise<{ slot: number; pair: RTCIceCandidatePairStats; stats: RTCStatsReport }[]> {
    const found = await Promise.all([...this.links].map(async ([slot, l]) => {
      const stats = await l.pc.getStats().catch(() => null);
      let pair: RTCIceCandidatePairStats | undefined;
      stats?.forEach((s: RTCStats) => {
        const p = s as RTCIceCandidatePairStats;
        if (p.type === 'candidate-pair' && p.nominated && p.state === 'succeeded') pair = p;
      });
      return stats && pair ? { slot, pair, stats } : null;
    }));
    return found.filter((x) => x !== null);
  }

  close(slot: number): void {
    const l = this.links.get(slot);
    if (!l) return;
    l.dc?.close();
    l.pc.close();
    this.links.delete(slot);
  }

  dispose(): void { for (const slot of [...this.links.keys()]) this.close(slot); }

  private open(slot: number): boolean { return this.links.get(slot)?.dc?.readyState === 'open'; }

  private create(slot: number): Link {
    const pc = new RTCPeerConnection({ iceServers: this.iceServers });
    const l: Link = { slot, pc, dc: null, startedAt: performance.now(), lastMessage: 0, pending: [] };
    pc.onicecandidate = (e) => {
      const c = e.candidate;
      if (c) this.signal(slot, { candidate: { candidate: c.candidate, sdpMid: c.sdpMid, sdpMLineIndex: c.sdpMLineIndex } });
    };
    pc.ondatachannel = (e) => { if (e.channel.label === CHANNEL) { l.dc = e.channel; this.wire(l, e.channel); } };
    this.links.set(slot, l);
    return l;
  }

  private wire(l: Link, dc: RTCDataChannel): void {
    dc.binaryType = 'arraybuffer';
    dc.onmessage = (e) => {
      l.lastMessage = performance.now();
      if (e.data instanceof ArrayBuffer) this.onMessage(l.slot, e.data);
    };
  }
}

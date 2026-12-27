// Who an announcement is for. No DOM: the announce script validates with it too.

export const DEVICES = ['keyboard', 'gamepad', 'wheel', 'touch', 'phone'] as const;
export type Device = (typeof DEVICES)[number];
export const AUDIENCES = ['new', 'returning'] as const;
export type Audience = (typeof AUDIENCES)[number];

/** An announcement's targeting; null fields mean everyone. */
export interface Segment {
  tracks: string[] | null;
  devices: string[] | null;
  audience: string | null;
  signed_in: boolean | null;
}

/** The player right now. Unknowns (not driven yet, not connected) only match announcements that don't ask. */
export interface PlayerContext {
  track: string | null;
  device: Device | null;
  audience: Audience | null;
  signedIn: boolean | null;
}

export function matches(s: Segment, p: PlayerContext): boolean {
  return (!s.tracks?.length || (p.track !== null && s.tracks.includes(p.track)))
    && (!s.devices?.length || (p.device !== null && s.devices.includes(p.device)))
    && (s.audience == null || s.audience === p.audience)
    && (s.signed_in == null || s.signed_in === p.signedIn);
}

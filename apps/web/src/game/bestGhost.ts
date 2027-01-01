// Your fastest lap on a track as a driven line, for racing it in Compare mode. One per track, kept in this browser:
// a lap is about 100 KB, too much for localStorage, so it is in IndexedDB. Without storage it lasts for the visit.
import { isGhost, type Ghost } from './ghostTrace';

export interface GhostStore { get(key: string): Promise<unknown>; put(key: string, g: Ghost): Promise<void> }

const DB = 'fz.ghosts', TABLE = 'best';

/** Laps in this browser. Every call opens the database again: they are a lap apart. */
export const browserStore: GhostStore = {
  get: (key) => inTable('readonly', (t) => t.get(key)),
  put: async (key, g) => { await inTable('readwrite', (t) => t.put(g, key)); },
};

function inTable<T>(mode: IDBTransactionMode, run: (t: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => { open.result.createObjectStore(TABLE); };
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result, tx = db.transaction(TABLE, mode), req = run(tx.objectStore(TABLE));
      tx.oncomplete = () => { db.close(); resolve(req.result); };
      tx.onerror = tx.onabort = () => { db.close(); reject(tx.error); };
    };
  });
}

/** Compare is on until the player switches it off (`saved`: the kept choice); a rival's ghost picked for this track goes first. */
export const compareOn = (saved: string | null, rival: string | null): boolean => saved !== '0' && !rival;

/** Whether the lap is the best time itself (`bestS`, s): times saved before laps were recorded can be faster. */
export const isBest = (g: Ghost, bestS: number | null): boolean => bestS === null || g.header.lapMs <= Math.round(bestS * 1000);

export class BestGhost {
  /** The fastest lap known: this visit's or the saved one. */
  lap: Ghost | null = null;
  /** The saved lap has been read (or there is none). */
  readonly ready: Promise<void>;

  /** `key`: the best lap time's key, which names the track and the season; `track`: the id laps are recorded with. */
  constructor(private key: string, private track: string, private store: GhostStore = browserStore) {
    this.ready = this.load();
  }

  private async load() {
    try {
      const g = await this.store.get(this.key);
      if (isGhost(g) && g.header.track === this.track && this.beats(g)) this.lap = g;
    } catch (e) { console.warn('best lap not read', e); }
  }

  private beats(g: Ghost): boolean { return !this.lap || g.header.lapMs < this.lap.header.lapMs; }

  /** Offers a finished, valid lap: kept and saved when it is the fastest. Returns whether it was. */
  offer(g: Ghost): boolean {
    if (!this.beats(g)) return false;
    this.lap = g;
    // Once the saved one is known: a lap finished before that may be slower than it.
    void this.ready.then(() => { if (this.lap === g) return this.store.put(this.key, g); }).catch((e: unknown) => console.warn('best lap not saved', e));
    return true;
  }
}

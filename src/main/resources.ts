// Who holds what: one table for a serial port, the board in MaskROM or Loader
// mode, a disk, and the app's own job. Whoever wants one asks here; what is
// held stays with its holder until that one lets go. Nothing here opens or
// writes anything. In memory only, gone with the app. No Electron, for the
// tests; main.ts passes the list on to the page.
import { EventEmitter } from 'node:events';

/** `job`: the app's one job at a time (a download, a check, a write to a drive), which may hold a disk as well. */
export type ResourceKind = 'serial' | 'rockusb' | 'usbdisk' | 'job';

/** The owner when it is the app's window. No assistant can call itself this (ai/protocol.ts clientName). */
export const WINDOW = '@window';
/** The board over USB: one at a time, and which one is known only after it was opened. */
export const THE_BOARD = 'board';

export interface Wanted {
  kind: ResourceKind;
  /** The port's or disk's path, or THE_BOARD. */
  id: string;
  /** WINDOW, or what the assistant calls itself. */
  owner: string;
  /** A few words, for the one who is told that it is held. */
  purpose: string;
  /** Milliseconds since 1970. */
  expiresAt?: number;
  /** The assistant's connection (ai-server.ts Client.id): it lets go of everything when that one ends. */
  client?: number;
  /** The time is over or the connection ended: close it now. The entry goes when this is done. */
  onEnd?(why: 'expired' | 'gone'): void | Promise<void>;
}

/** An entry as the page sees it. */
export interface Held {
  kind: ResourceKind;
  id: string;
  owner: string;
  purpose: string;
  since: number;
  expiresAt: number | null;
  /** Who reads along, without a say in it. */
  viewers: string[];
  /** A write runs: neither time nor a lost connection ends it, only the person's cancel does. */
  writing: boolean;
}

export interface Lease {
  ok: true;
  /** Any number of times; only this holder's own entry goes. */
  release(): void;
  /** Around a write. A time that ran out meanwhile counts when the write is over. */
  writing(on: boolean): void;
}
export type Acquired = Lease | { ok: false; heldBy: string; purpose: string };

interface Entry { want: Wanted; since: number; writing: boolean; viewers: Array<{ name: string; client?: number }>; due: 'expired' | 'gone' | null; ending: boolean; timer?: ReturnType<typeof setTimeout> }

/** The longest time setTimeout takes; a later end is looked at again then. */
const MAX_TIMER = 0x7fffffff;
const keyOf = (x: { kind: ResourceKind; id: string }) => `${x.kind}:${x.id}`;

/** 'change', with the new list, after every change. */
export class Resources extends EventEmitter<{ change: [Held[]] }> {
  private readonly held = new Map<string, Entry>();

  acquire(want: Wanted): Acquired {
    const key = keyOf(want);
    const now = this.held.get(key);
    if (now) return { ok: false, heldBy: now.want.owner, purpose: now.want.purpose };
    const e: Entry = { want: { ...want }, since: Date.now(), writing: false, viewers: [], due: null, ending: false };
    this.held.set(key, e);
    this.watch(e);
    this.changed();
    return {
      ok: true,
      release: () => { this.remove(e); },
      writing: (on) => {
        if (this.held.get(key) !== e || e.writing === on) return;
        e.writing = on;
        this.changed();
        this.endIfDue(e);
      },
    };
  }

  /** As acquire, but waits for one that is just being closed; `ms` at most. */
  async whenFree(want: Wanted, ms: number): Promise<Acquired> {
    const until = Date.now() + ms;
    for (;;) {
      const r = this.acquire(want);
      const left = until - Date.now();
      if (r.ok || left <= 0) return r;
      await new Promise<void>((next) => {
        const go = () => { clearTimeout(timer); this.off('change', go); next(); };
        const timer = setTimeout(go, left);
        this.on('change', go);
      });
    }
  }

  /** Reads along with the holder. Ends with the entry; null when nobody holds it. */
  view(at: { kind: ResourceKind; id: string; viewer: string; client?: number }): { leave(): void } | null {
    const e = this.held.get(keyOf(at));
    if (!e) return null;
    const me = { name: at.viewer, client: at.client };
    e.viewers.push(me);
    this.changed();
    return { leave: () => { const i = e.viewers.indexOf(me); if (i >= 0) { e.viewers.splice(i, 1); if (this.held.get(keyOf(at)) === e) this.changed(); } } };
  }

  /** An assistant's connection ended, by itself or by a crash. */
  clientGone(client: number): void {
    for (const e of [...this.held.values()]) {
      const n = e.viewers.length;
      e.viewers = e.viewers.filter((v) => v.client !== client);
      if (e.viewers.length !== n) this.changed();
      if (e.want.client === client) { e.due ??= 'gone'; this.endIfDue(e); }
    }
  }

  list(): Held[] {
    return [...this.held.values()].map(({ want: w, since, viewers, writing }) => ({ kind: w.kind, id: w.id, owner: w.owner, purpose: w.purpose, since, expiresAt: w.expiresAt ?? null, viewers: viewers.map((v) => v.name), writing }));
  }

  private watch(e: Entry): void {
    if (e.want.expiresAt === undefined) return;
    const left = e.want.expiresAt - Date.now();
    if (left <= 0) { e.due ??= 'expired'; this.endIfDue(e); return; }
    e.timer = setTimeout(() => this.watch(e), Math.min(left, MAX_TIMER));
    e.timer.unref?.();
  }

  private endIfDue(e: Entry): void {
    if (!e.due || e.writing || e.ending || this.held.get(keyOf(e.want)) !== e) return;
    e.ending = true;
    const why = e.due;
    // The holder closes the device first: nobody else gets it while it is still open.
    void (async () => { await e.want.onEnd?.(why); })().catch(() => {}).finally(() => this.remove(e));
  }

  private remove(e: Entry): void {
    if (this.held.get(keyOf(e.want)) !== e) return;
    clearTimeout(e.timer);
    this.held.delete(keyOf(e.want));
    this.changed();
  }

  private changed(): void { this.emit('change', this.list()); }
}

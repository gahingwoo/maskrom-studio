// The Partitions page's worker with a pretend board that holds a factory
// system (test/parts-fixture.ts), for the end-to-end test and the
// screenshots. Each job has a worker of its own, so the pretend eMMC is kept
// in IndexedDB between them. Never part of the app.
import { FakeBoard } from '../fake-rockchip';
import { factorySystem } from '../parts-fixture';
import { viaRockusb } from './via-rockusb';

/** Set when a script builds the worker: from this byte on reads give 0xCC, as with the RK3576's loader; 0: never. */
declare const FILLER_FROM: number;
const SIZE = 62008590336;

const early: unknown[] = [];
const hold = (e: MessageEvent) => { early.push(e.data); e.stopImmediatePropagation(); };
self.addEventListener('message', hold);

const db = await new Promise<IDBDatabase>((resolve, reject) => {
  const r = indexedDB.open('pretend-board', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('blocks'); };
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});
const all = await new Promise<Array<[number, Uint8Array]>>((resolve, reject) => {
  const out: Array<[number, Uint8Array]> = [];
  const c = db.transaction('blocks').objectStore('blocks').openCursor();
  c.onsuccess = () => { if (!c.result) { resolve(out); return; } out.push([Number(c.result.key), c.result.value as Uint8Array]); c.result.continue(); };
  c.onerror = () => reject(c.error);
});

const board = new FakeBoard({ storages: { 1: SIZE }, defaultStorage: 1, loaderLooksLikeMaskrom: true, loaderAlreadyRunning: all.length > 0, ...(FILLER_FROM ? { fillerFrom: FILLER_FROM } : {}) });
const emmc = board.storages.get(1)!;
if (all.length) for (const [k, v] of all) emmc.blocks.set(k, v);
else for (const w of factorySystem(SIZE / 512)) emmc.write(w.at, w.data);
Object.defineProperty(navigator, 'usb', { value: board.usb(), configurable: true });
viaRockusb(board);

// The storage as the job leaves it, before the page hears that the job is over.
const post = self.postMessage.bind(self) as (m: unknown) => void;
(self as unknown as { postMessage(m: { type: string }): void }).postMessage = (m) => {
  if (m.type !== 'result') { post(m); return; }
  const t = db.transaction('blocks', 'readwrite');
  for (const [k, v] of emmc.blocks) t.objectStore('blocks').put(v, k);
  t.oncomplete = () => post(m);
};
await import('../../src/partitions/partition-worker');
self.removeEventListener('message', hold);
for (const data of early) self.dispatchEvent(new MessageEvent('message', { data }));

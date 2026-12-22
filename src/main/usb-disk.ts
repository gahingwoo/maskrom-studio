// The app's side of a write through USB disk mode: waits for the board to
// appear as a disk, gets the privileged helper, has it open and prove the
// disk of this session, and carries the worker's requests to it. No Electron
// here, so the tests run it with pretend disks.

import type { DriveInfo } from '../shared/targets';
import { classifyDrives } from '../shared/targets';
import type { DiskContract, DiskRequest } from '../usbdisk/contract';
import type { Cause } from '../usbdisk/fallback';
import { encodeOpen, NOT_THIS_DISK } from '../usbdisk/frames';
import type { FromMain, OpenMessage, ToMain } from '../usbdisk/port';
import { answerData, UsbError } from '../rockusb/frames';
import type { BoardId } from '../woa/boards';

/** The board restarts, trains its memory and starts the firmware first. */
export const DISK_WAIT_MS = 90_000;
const LOOK_MS = 1000;
/** An eMMC may stop for seconds to clean up. */
const ANSWER_MS = 60_000;

export interface Helper {
  /** One request, its answer; rejects when the helper is gone. */
  ask(request: Uint8Array): Promise<Uint8Array>;
  close(): void;
}

export interface DiskDeps {
  contract: DiskContract;
  drives(): Promise<DriveInfo[]>;
  /** The privileged helper, for this device (macOS asks per disk). Throws NoRights when it is refused. */
  helper(device: string, description: string): Promise<Helper>;
  superSpeed(device: string): Promise<boolean | null>;
  platform: string;
  waitMs?: number;
  answerMs?: number;
  sleep?(ms: number): Promise<void>;
  now?(): number;
}

export class NoRights extends Error {}

export interface DiskPort { post(m: FromMain): void; onMessage(cb: (m: ToMain) => void): void; onClose(cb: () => void): void }

export function serveUsbDisk(port: DiskPort, d: DiskDeps): { stop(): void } {
  const sleep = d.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = d.now ?? Date.now;
  let helper: { h: Helper; device: string } | null = null;
  let device: string | null = null;
  let over = false;
  let busy = false;
  const log = (line: string) => port.post({ log: line });
  const failed = (cause: Cause, detail: string) => port.post({ failed: { cause, detail } });
  const dropHelper = () => { helper?.h.close(); helper = null; device = null; };
  const stop = () => { over = true; dropHelper(); };

  const present = async (x: string) => (await d.drives()).some((y) => y.device === x);

  async function open(o: OpenMessage['open']): Promise<void> {
    dropHelper();
    const request: DiskRequest = { token: o.token, boardId: o.boardId as BoardId, storage: o.storage, wholeDisk: o.wholeDisk };
    const proofs = d.contract.proofs(request, o.bytes);
    const until = now() + (d.waitMs ?? DISK_WAIT_MS);
    port.post({ tell: 'usb.wait' });
    const refused = new Set<string>();
    let seen = 0;
    let said = '';
    while (!over && now() < until) {
      const all = await d.drives();
      // Never a system disk, a built-in one or a read-only one, whatever its name says.
      const offered = new Set(classifyDrives(all, { platform: d.platform }).targets.map((x) => x.device));
      const list = all.filter((x) => offered.has(x.device) && d.contract.isCandidate(x, o.bytes));
      seen = Math.max(seen, list.length);
      const line = `USB disk: ${list.length} of ${all.length} disks could be the board${list.length ? ` (${list.map((x) => x.device).join(', ')})` : ''}.`;
      if (line !== said) { said = line; log(line); }
      for (const c of list) {
        if (over) return;
        // On macOS each look means a password: a disk that was not the one is not asked about again.
        if (d.platform === 'darwin' && refused.has(c.device)) continue;
        try {
          if (!helper || (d.platform === 'darwin' && helper.device !== c.device)) {
            dropHelper();
            port.post({ tell: 'usb.rights' });
            helper = { h: await d.helper(c.device, c.description), device: c.device };
          }
          answerData(await helper.h.ask(encodeOpen({ device: c.device, bytes: o.bytes, proofs, protect: o.protect })));
          device = c.device;
          log(`USB disk: ${c.device} proved to be the board of this session.`);
          port.post({ opened: { superSpeed: await d.superSpeed(c.device).catch(() => null) } });
          return;
        } catch (e) {
          if (e instanceof NoRights) { dropHelper(); failed('no-rights', e.message); return; }
          if (e instanceof UsbError) {
            if (!refused.has(c.device)) log(`USB disk: ${c.device}: ${e.message}`);
            if (e.step === NOT_THIS_DISK) refused.add(c.device);
          } else { log(`USB disk: ${c.device}: ${(e as Error).message}`); dropHelper(); }
        }
      }
      await sleep(LOOK_MS);
    }
    if (over) return;
    dropHelper();
    failed(refused.size ? 'wrong-disk' : 'no-disk', seen ? 'no disk proved to be the board' : `no disk of ${o.bytes} bytes appeared`);
  }

  async function forward(frame: Uint8Array): Promise<void> {
    const at = device;
    if (!helper || !at) { failed('bad-write', 'no disk is open'); return; }
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const answer = await Promise.race([helper.h.ask(frame), new Promise<never>((_r, no) => {
        timer = setTimeout(() => no(new Error(`no answer in ${Math.round((d.answerMs ?? ANSWER_MS) / 1000)} s`)), d.answerMs ?? ANSWER_MS);
      })]);
      // A failed transfer on a disk that has left is the cable or the board, not the storage.
      if (answer[0] !== 0 && !(await present(at))) { dropHelper(); failed('link-lost', 'the disk went away'); return; }
      port.post({ answer });
    } catch (e) {
      dropHelper();
      failed(await present(at) ? 'bad-write' : 'link-lost', (e as Error).message);
    } finally { clearTimeout(timer); }
  }

  port.onMessage((m) => {
    if (over) return;
    if ('close' in m) { dropHelper(); return; }
    if (busy) { failed('bad-write', 'two disk requests at once'); return; }
    busy = true;
    ('open' in m ? open(m.open) : forward(m.frame))
      .catch((e: unknown) => { dropHelper(); failed('bad-write', String((e as Error)?.message ?? e)); })
      .finally(() => { busy = false; });
  });
  port.onClose(stop);
  return { stop };
}

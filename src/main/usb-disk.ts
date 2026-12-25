// The app's side of a write through USB disk mode: waits for the board to
// appear as a disk, gets the privileged helper, has it open and prove the
// disk of this session, and carries the worker's requests to it. No Electron
// here, so the tests run it with pretend disks.

import type { DriveInfo } from '../shared/targets';
import { classifyDrives } from '../shared/targets';
import { BOARD_IDS, candidates, END, type Info } from '../usbdisk/contract';
import { couldBeBoard, knownUsbIds, namedLikeBoard, ofAnotherSession } from '../usbdisk/identity';
import type { Identities } from './usb-identity';
import type { Cause } from '../usbdisk/fallback';
import { DISK_OP, encodeOpen, NOT_THIS_DISK, openedInfo, type OpenRequest } from '../usbdisk/frames';
import type { FromMain, OpenMessage, ToMain } from '../usbdisk/port';
import { UsbError } from '../rockusb/frames';
import type { BoardId } from '../woa/boards';

/** The board restarts, trains its memory and starts the firmware first. Asked again it is most likely the cable. */
export const DISK_WAIT_MS = 90_000;
/** In a virtual machine somebody has to hand the new device over first. Twice this is less than TIMEOUT_S. */
export const VM_WAIT_MS = 140_000;
const LOOK_MS = 1000;
/** An eMMC may stop for seconds to clean up. */
const ANSWER_MS = 60_000;

export interface Helper {
  /** One request, its answer; rejects when the helper is gone. */
  ask(request: Uint8Array): Promise<Uint8Array>;
  close(): void;
}

export interface DiskDeps {
  drives(): Promise<DriveInfo[]>;
  /** The privileged helper, for this device (macOS asks per disk). Throws NoRights when it is refused. */
  helper(device: string, description: string, bytes: number): Promise<Helper>;
  platform: string;
  /** The USB devices behind these disks (usb-identity.ts); without it only the names are known. */
  identities?(disks: DriveInfo[]): Promise<Identities>;
  /** The USB IDs the firmware may have (identity.ts knownUsbIds). */
  usbIds?(): string[];
  /** The app runs in a virtual machine (virtual.ts). */
  virtual?(): Promise<boolean>;
  waitMs?: number;
  answerMs?: number;
  sleep?(ms: number): Promise<void>;
  now?(): number;
}

export class NoRights extends Error {}

export interface DiskPort { post(m: FromMain): void; onMessage(cb: (m: ToMain) => void): void; onClose(cb: () => void): void }

/** After the end command the board leaves in about 1.5 s; until then the disk stays open, so that nothing mounts it. */
const LEAVES_MS = 10_000;
/** A request that still runs when the job is stopped, and then the end command. */
const ENDS_MS = 15_000;

/** Does a board show its storage to this computer right now? Asked where no board in MaskROM mode is found. */
export async function boardShowsDisk(d: Pick<DiskDeps, 'drives' | 'identities' | 'usbIds'>): Promise<boolean> {
  const could = candidates(await d.drives(), null);
  const who = await d.identities?.(could) ?? {};
  return could.some((x) => couldBeBoard(x, who[x.device], d.usbIds?.() ?? knownUsbIds()));
}

export function serveUsbDisk(port: DiskPort, d: DiskDeps): { stop(): void } {
  const sleep = d.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = d.now ?? Date.now;
  let helper: { h: Helper; device: string } | null = null;
  /** The person was asked for the rights: once in a job, whatever becomes of the helper that got them. */
  let asked = false;
  let device: string | null = null;
  /** The session was looked at first: somebody else started it (the board's menu, or the USB drive task). */
  let looked = false;
  let over = false;
  let busy = false;
  let ended = false;
  const log = (line: string) => port.post({ log: line });
  const failed = (cause: Cause, detail: string) => port.post({ failed: { cause, detail } });
  const dropHelper = () => { helper?.h.close(); helper = null; device = null; };
  const present = async (x: string) => (await d.drives()).some((y) => y.device === x);
  /** The disk is no longer needed. The helper stays for the next open: a new one would ask for the rights again. */
  const release = () => {
    const at = device;
    device = null;
    if (!ended || !helper || !at) return;
    const mine = helper;
    helper = null;
    ended = false;
    const until = now() + LEAVES_MS;
    (async () => { while (now() < until && await present(at)) await sleep(500); })().catch(() => {}).finally(() => mine.h.close());
  };
  /** An installer's session that this port asked for is open: not one from the board's menu, and not a person's. */
  let ours = false;
  /**
   * The job was stopped or its window closed while the disk was open. The board would show it for minutes more, and
   * the next try over MaskROM would find no board: so it is sent there, with the rights that were given for this job.
   */
  const sendBack = async (h: Helper) => {
    for (const until = now() + ENDS_MS; busy && now() < until;) await sleep(100);
    const end = h.ask(Uint8Array.of(DISK_OP.end, END.maskrom)).then(() => {}, () => {});
    await Promise.race([end, new Promise<void>((r) => { setTimeout(r, ENDS_MS); })]);
    h.close();
  };
  const stop = () => {
    if (over) return;
    over = true;
    if (helper && device && ours && !ended) { const h = helper.h; helper = null; device = null; void sendBack(h); return; }
    release();
    dropHelper();
  };

  /** Goes through the disks that could be the board until one answers as it must. `bytes` null: any size. */
  async function find(o: { board: number; bytes: number | null; again?: boolean; token?: Uint8Array; ask(device: string, bytes: number): OpenRequest; take(i: Info): string | null }): Promise<void> {
    device = null;
    ended = false;
    // A first open after one that got no helper is the person's own "Try again" (usbdisk/flow.ts): the rights are asked for once more.
    if (!helper && o.again === false) asked = false;
    const virtual = await d.virtual?.() ?? false;
    const waitMs = d.waitMs ?? (virtual ? VM_WAIT_MS : DISK_WAIT_MS);
    const until = now() + waitMs;
    // A disk of the user's own with the size of the board's: on macOS a look unmounts it and asks for the password. So
    // one without the board's name is looked at only when the board has had time to come and nothing has the name.
    const others = now() + waitMs / 2;
    // The second time the page says what went wrong and what to do; that stays.
    if (virtual) port.post({ tell: 'usb.wait.vm' });
    else if (!o.again) port.post({ tell: 'usb.wait' });
    const refused = new Set<string>();
    let seen = 0;
    let wrong = false;
    let said = '';
    let shut = '';
    while (!over && now() < until) {
      const all = await d.drives();
      // Never a system disk, a built-in one or a read-only one, whatever its name says.
      const offered = new Set(classifyDrives(all, { platform: d.platform }).targets.map((x) => x.device));
      const could = candidates(all.filter((x) => offered.has(x.device)), o.bytes);
      // A disk that says it is something else is never looked at, whatever its name, size and USB ID.
      const who = await d.identities?.(could) ?? {};
      const ids = d.usbIds?.() ?? knownUsbIds();
      const board = could.filter((x) => couldBeBoard(x, who[x.device], ids, o.token) && !ofAnotherSession(who[x.device], o.token));
      const list = board.length || now() < others || o.bytes === null ? board : could.filter((x) => !who[x.device]);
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
            if (asked) { failed('no-helper', shut || 'the disk helper is gone, and the rights are asked for only once'); return; }
            asked = true;
            port.post({ tell: 'usb.rights' });
            helper = { h: await d.helper(c.device, c.description, c.size!), device: c.device };
            if (over) { dropHelper(); return; }
          }
          const answer = await helper.h.ask(encodeOpen(o.ask(c.device, c.size!)));
          const no = o.take(openedInfo(answer));
          if (no) throw new UsbError(NOT_THIS_DISK, 0, 0);
          device = c.device;
          log(`USB disk: ${c.device} answered as the board.`);
          ours = !!o.token && openedInfo(answer).byRequest && !looked;
          port.post({ opened: answer });
          return;
        } catch (e) {
          if (e instanceof NoRights) { dropHelper(); failed('no-rights', e.message); return; }
          // The helper did not start, or it is gone. Another one would be another question.
          if (!(e instanceof UsbError)) { log(`USB disk: ${c.device}: ${(e as Error).message}`); dropHelper(); failed('no-helper', (e as Error).message); return; }
          if (!refused.has(c.device)) log(`USB disk: ${c.device}: ${e.message}`);
          if (e.step === NOT_THIS_DISK) { refused.add(c.device); if (namedLikeBoard(c)) wrong = true; }
          else shut = e.message;
          // macOS: the descriptor belongs to a disk that may have left and come back.
          if (e.step !== NOT_THIS_DISK && d.platform === 'darwin') dropHelper();
        }
      }
      await sleep(LOOK_MS);
    }
    if (over) return;
    // The board is there and proved nothing wrong, but its disk could not be opened to the end.
    if (shut && !wrong) { failed('no-helper', shut); return; }
    failed(wrong ? 'wrong-disk' : 'no-disk', seen ? 'no disk proved to be the board' : `no disk${o.bytes === null ? '' : ` of ${o.bytes} bytes`} appeared`);
  }

  async function open(o: OpenMessage['open'] | null, boardId: string, any = false): Promise<void> {
    const board = BOARD_IDS[boardId as BoardId];
    if (!board) { failed('no-mode', `unknown board ${boardId}`); return; }
    if (o) {
      await find({ board, bytes: o.bytes, again: o.again, token: o.token, take: () => null,
        ask: (at, bytes) => ({ device: at, bytes, board, token: o.token, wholeDisk: o.wholeDisk }) });
    } else {
      looked = true;
      await find({ board, bytes: null, take: (i) => (i.running && (any || !i.byRequest) && i.boardId === board ? null : 'another disk'),
        ask: (at, bytes) => ({ device: at, bytes, board, token: new Uint8Array(16), wholeDisk: false, look: true }) });
    }
  }

  async function forward(frame: Uint8Array): Promise<void> {
    const at = device;
    if (!helper || !at) { failed('bad-write', 'no disk is open'); return; }
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const answer = await Promise.race([helper.h.ask(frame), new Promise<never>((_r, no) => {
        timer = setTimeout(() => no(new Error(`no answer in ${Math.round((d.answerMs ?? ANSWER_MS) / 1000)} s`)), d.answerMs ?? ANSWER_MS);
      })]);
      if (answer[0] === 0 && frame[0] === DISK_OP.end) ended = true;
      // A failed transfer on a disk that has left is the cable or the board, not the storage.
      if (answer[0] !== 0 && !(await present(at))) {
        device = null;
        if (d.platform === 'darwin') dropHelper();
        failed('link-lost', 'the disk went away');
        return;
      }
      port.post({ answer });
    } catch (e) {
      dropHelper();
      failed(await present(at) ? 'bad-write' : 'link-lost', (e as Error).message);
    } finally { clearTimeout(timer); }
  }

  port.onMessage((m) => {
    if (over) return;
    if ('close' in m) { release(); return; }
    if (busy) { failed('bad-write', 'two disk requests at once'); return; }
    busy = true;
    ('open' in m ? open(m.open, m.open.boardId) : 'look' in m ? open(null, m.look.boardId, m.look.any === true) : forward(m.frame))
      .catch((e: unknown) => { dropHelper(); failed('bad-write', String((e as Error)?.message ?? e)); })
      .finally(() => { busy = false; });
  });
  port.onClose(stop);
  return { stop };
}

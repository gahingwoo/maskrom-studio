// The SD/USB writer for Linux and Windows (macOS: main/mac-write.ts). Runs
// as its own process with administrator rights (pkexec or UAC; see
// main/elevate.ts) because writing a whole drive needs them. It talks to the app over a local socket
// with one JSON object per line.
//
//   write-helper --socket PATH --token T --image FILE.img.xz --image-sha256 HEX --device DEV
//                --extract-size N --extract-sha256 HEX --expect ID [--allow-internal]
//
// It checks the target again (the app's list could be stale, and this
// process trusts nothing it is told): on Linux with lsblk's view of every
// disk as well, so the disk the system runs from is refused here too, and a
// drive that is not the one confirmed (--expect, shared/drive-id.ts), and a
// built-in disk only with --allow-internal, which the app passes after the
// user confirmed that disk. Then it writes with etcher-sdk, and reads the
// drive back and compares the SHA-256 of the image's bytes with the release's
// extract_sha256.

import { flushDevice, headSum, keepHead } from '../shared/head-sum';
import type { SkipCheck } from '../shared/verify';
import { createHash } from 'node:crypto';
import { closeSync, openSync, readFileSync, readSync } from 'node:fs';
import { connect, type Socket } from 'node:net';
import * as drivelist from 'drivelist';
// Only the parts the writer uses: etcher-sdk's index also loads its device
// scanner, which pulls in the Raspberry Pi and BeagleBone USB boot modules
// and their firmware blobs. Those are not shipped (scripts/build-writer.mjs).
import * as multiWrite from 'etcher-sdk/build/multi-write';
import { guardReadsAfterClose } from './read-guard';
import * as sourceDestination from 'etcher-sdk/build/source-destination';
import { isOfferedTarget, type DriveInfo } from '../shared/targets';
import { withDiskFacts } from '../main/linux-disks';
import { unpackDriveId, type DriveId } from '../shared/drive-id';
import { otherDrive } from '../main/drive-ids';
import { runBoardJob, type BoardJob } from './board-write';
import { differs, markOf, type FileMark } from './file-mark';

export interface HelperArgs {
  socket: string;
  token: string;
  image: string;
  device: string;
  extractSize: number;
  extractSha256: string;
  /** SHA-256 of the image file as the app checked it (--image-sha256); null only for the CI test's loop devices. */
  imageSha256: string | null;
  /** Which drive was confirmed; null only for the CI test's loop devices. */
  expect: DriveId | null;
  /** Only for the CI test: allow /dev/loopN, which is never a system disk. */
  allowLoop: boolean;
  /** A built-in disk (eMMC, SD card slot, NVMe) that holds nothing in use may be written. */
  allowInternal: boolean;
}

export type HelperMessage =
  | { type: 'hello'; token: string }
  /** `skippable`: the first 32 MiB have been compared, and the person may skip the rest (shared/verify.ts). */
  | { type: 'progress'; stage: 'write' | 'verify'; percent: number; bytes: number; speed: number; skippable?: true }
  | { type: 'done'; ok: true; sha256: string; /** Only the first 32 MiB were compared. */ skipped?: true }
  | { type: 'done'; ok: false; reason: string; detail?: string };

export function parseArgs(argv: string[]): HelperArgs {
  const get = (k: string) => {
    const i = argv.indexOf(`--${k}`);
    if (i < 0 || i + 1 >= argv.length) throw new Error(`missing --${k}`);
    return argv[i + 1];
  };
  const extractSize = Number(get('extract-size'));
  const extractSha256 = get('extract-sha256');
  if (!Number.isSafeInteger(extractSize) || extractSize <= 0) throw new Error('bad --extract-size');
  if (!/^[0-9a-f]{64}$/.test(extractSha256)) throw new Error('bad --extract-sha256');
  const allowLoop = argv.includes('--allow-loop') && process.env.WOA_IMAGER_TEST === '1';
  const imageSha256 = argv.includes('--image-sha256') ? get('image-sha256') : null;
  if (imageSha256 !== null && !/^[0-9a-f]{64}$/.test(imageSha256)) throw new Error('bad --image-sha256');
  return {
    imageSha256,
    expect: allowLoop && !argv.includes('--expect') ? null : unpackDriveId(get('expect')),
    socket: get('socket'), token: get('token'), image: get('image'), device: get('device'),
    extractSize, extractSha256,
    allowLoop,
    allowInternal: argv.includes('--allow-internal'),
  };
}

/** A file of the user is not the one the app checked: nothing of it is used. */
export class NotChecked extends Error {}

/**
 * The image, opened once and compared with the SHA-256 the app checked, on the file that is open here. The app's
 * folders belong to the user, and this program has administrator rights: between the app's check and this one
 * another program of the user can put another file at the path. `path` is what the writing code may open: on Linux
 * the open file itself (/proc/self/fd), so that a path that names another file by then changes nothing. Windows has
 * no such name: there `same()` looks at the path again just before the write, which closes less.
 */
export interface CheckedFile { fd: number; path: string; mark: FileMark; same(): boolean; close(): void }

export function openChecked(path: string, sha256: string, platform: string = process.platform): CheckedFile {
  const fd = openSync(path, 'r');
  try {
    const h = createHash('sha256');
    const b = Buffer.allocUnsafe(4 << 20);
    for (let at = 0; ;) {
      const n = readSync(fd, b, 0, b.length, at);
      if (n === 0) break;
      h.update(b.subarray(0, n));
      at += n;
    }
    if (h.digest('hex') !== sha256) throw new NotChecked('The image file is not the one the app checked. Nothing was written.');
    const mark = markOf(fd);
    return {
      fd, mark,
      path: platform === 'linux' ? `/proc/self/fd/${fd}` : path,
      same: () => {
        if (differs(fd, mark, false)) return false;
        if (platform === 'linux') return true;
        let again: number;
        try { again = openSync(path, 'r'); } catch { return false; }
        try { return !differs(again, mark); } finally { closeSync(again); }
      },
      close: () => closeSync(fd),
    };
  } catch (e) {
    closeSync(fd);
    throw e;
  }
}

/** The job file, read once and compared with the SHA-256 the app started this program with; what is parsed is what was compared. */
export function readJob(path: string, sha256: string): BoardJob {
  if (!/^[0-9a-f]{64}$/.test(sha256)) throw new NotChecked('The job has no check sum. Nothing was written.');
  const text = readFileSync(path);
  if (createHash('sha256').update(text).digest('hex') !== sha256) throw new NotChecked('The job file is not the one the app wrote. Nothing was written.');
  return JSON.parse(text.toString('utf8')) as BoardJob;
}

/**
 * Reads the drive back. `head`: the SHA-256 of its first 32 MiB as they were written, or null when it is not known: then
 * nothing can be skipped. A wrong start ends it at once. Null: the rest was skipped.
 */
async function readBackSha256(drive: drivelist.Drive, length: number, head: string | null, skip: SkipCheck,
  progress: (bytes: number, skippable: boolean) => void): Promise<string | null> {
  const dev = new sourceDestination.BlockDevice({ drive, write: false, direct: true });
  guardReadsAfterClose(dev);
  await dev.open();
  try {
    const stream = await dev.createReadStream({ start: 0, end: length - 1, alignment: dev.alignment });
    const h = createHash('sha256'), start = headSum(length);
    let done = 0;
    for await (const chunk of stream as AsyncIterable<Buffer>) {
      h.update(chunk);
      const whole = start.add(chunk, done);
      done += chunk.length;
      if (whole !== null && head !== null && whole !== head) throw new WrongStart(whole);
      const may = head !== null && start.sum !== null && done < length;
      progress(done, may);
      if (may && skip.on) return null;
    }
    if (done !== length) throw new Error(`read ${done} bytes back, expected ${length}`);
    return h.digest('hex');
  } finally {
    await dev.close();
  }
}

/** The first 32 MiB are not what was written. */
class WrongStart extends Error {}

export async function runWrite(a: HelperArgs, send: (m: HelperMessage) => void, skip: SkipCheck = { on: false }): Promise<void> {
  const drives = await drivelist.list();
  let drive = drives.find((d) => d.device === a.device);
  const loop = a.allowLoop && /^\/dev\/loop\d+$/.test(a.device);
  if (loop && !drive) {
    // drivelist does not always list loop devices; describe it ourselves.
    const { statSync } = await import('node:fs');
    const { execFileSync } = await import('node:child_process');
    statSync(a.device);
    const size = Number(execFileSync('blockdev', ['--getsize64', a.device]).toString().trim());
    drive = {
      device: a.device, displayName: a.device, description: 'loop device', size, raw: a.device,
      mountpoints: [], isReadOnly: false, isSystem: false, isVirtual: true, isRemovable: true,
      isCard: false, isUSB: false, isSCSI: false, isUAS: false, busType: 'VIRTUAL', busVersion: null,
      error: null, enumerator: 'test', blockSize: 512, logicalBlockSize: 512, devicePath: null,
      partitionTableType: null,
    } as unknown as drivelist.Drive;
  }
  if (!drive) {
    send({ type: 'done', ok: false, reason: `${a.device} is no longer connected.` });
    return;
  }
  const checked = loop ? [] : await withDiskFacts(drives as unknown as DriveInfo[]);
  if (!loop && !isOfferedTarget(a.device, checked, { minSize: a.extractSize, platform: process.platform, internal: a.allowInternal })) {
    send({ type: 'done', ok: false, reason: `${a.device} is not a drive the imager writes to (system disk, a built-in disk in use, read-only or too small). Nothing was written.` });
    return;
  }

  if (!loop || a.expect) {
    const other = await otherDrive(a.device, drive.size ?? null, a.expect);
    if (other) { send({ type: 'done', ok: false, reason: other }); return; }
  }

  if (a.imageSha256 === null && !a.allowLoop) {
    send({ type: 'done', ok: false, reason: 'The image has no check sum. Nothing was written.' });
    return;
  }
  let image: CheckedFile | null = null;
  try {
    if (a.imageSha256 !== null) image = openChecked(a.image, a.imageSha256);
  } catch (e) {
    send({ type: 'done', ok: false, reason: e instanceof NotChecked ? e.message : 'The image file cannot be read. Nothing was written.', ...(e instanceof NotChecked ? {} : { detail: String((e as Error).message) }) });
    return;
  }
  try {
    await writeChecked(a, drive, image, send, skip);
  } finally {
    image?.close();
  }
}

async function writeChecked(a: HelperArgs, drive: drivelist.Drive, image: CheckedFile | null, send: (m: HelperMessage) => void, skip: SkipCheck): Promise<void> {
  if (image && !image.same()) {
    send({ type: 'done', ok: false, reason: 'The image file is not the one the app checked. Nothing was written.' });
    return;
  }
  const source = new sourceDestination.File({ path: image?.path ?? a.image });
  guardReadsAfterClose(source);
  const dest = new sourceDestination.BlockDevice({ drive, write: true, direct: true, unmountOnSuccess: false });
  const head = keepHead(dest as unknown as Parameters<typeof keepHead>[0], a.extractSize);
  let failure: Error | null = null;
  await multiWrite.decompressThenFlash({
    source,
    destinations: [dest],
    verify: false, // checked below against the release, not against the source
    trim: false,
    decompressFirst: false,
    numBuffers: 16,
    onFail: (_d, e) => { failure = e; },
    onProgress: (p) => {
      const bytes = p.position ?? 0;
      send({ type: 'progress', stage: 'write', bytes, speed: p.speed ?? 0,
        percent: Math.min(100, Math.floor(bytes * 100 / a.extractSize)) });
    },
  });
  if (failure) {
    send({ type: 'done', ok: false, reason: 'Writing failed.', detail: String((failure as Error).message) });
    return;
  }
  if (image && differs(image.fd, image.mark, false)) {
    send({ type: 'done', ok: false, reason: 'The image file was changed while it was written. Do not use the drive; write it again.' });
    return;
  }

  flushDevice(drive.device);
  let last = 0, may = false;
  let sha: string | null;
  try {
    sha = await readBackSha256(drive, a.extractSize, head(), skip, (bytes, skippable) => {
      const pct = Math.floor(bytes * 100 / a.extractSize);
      if (pct !== last || skippable !== may) {
        last = pct;
        may = skippable;
        send({ type: 'progress', stage: 'verify', percent: pct, bytes, speed: 0, ...(skippable ? { skippable: true as const } : {}) });
      }
    });
  } catch (e) {
    if (!(e instanceof WrongStart)) throw e;
    send({ type: 'done', ok: false, reason: 'The drive does not read back what the release contains. Do not use it; try another card or drive.', detail: `the first 32 MiB read back ${e.message}` });
    return;
  }
  if (sha === null) {
    send({ type: 'done', ok: true, sha256: '', skipped: true });
    return;
  }
  if (sha !== a.extractSha256) {
    send({ type: 'done', ok: false, reason: 'The drive does not read back what the release contains. Do not use it; try another card or drive.',
      detail: `read back ${sha}, release ${a.extractSha256}` });
    return;
  }
  send({ type: 'done', ok: true, sha256: sha });
}

export async function main(argv: string[]): Promise<number> {
  // Maskrom Studio: writing the board this runs on (helper/board-write.ts).
  if (argv.includes('--job')) return boardMain(argv);
  if (argv.includes('--disk-session')) return sessionMain(argv);
  let args: HelperArgs;
  try {
    args = parseArgs(argv);
  } catch (e) {
    process.stderr.write(`write-helper: ${(e as Error).message}\n`);
    return 2;
  }
  const sock: Socket = await new Promise((resolve, reject) => {
    const s = connect(args.socket, () => resolve(s));
    s.on('error', reject);
  });
  const send = (m: HelperMessage) => { sock.write(`${JSON.stringify(m)}\n`); };
  send({ type: 'hello', token: args.token });
  // The app asks us to stop by sending "cancel". The drive is then left
  // half written, which the app says.
  const skip: SkipCheck = { on: false };
  sock.on('data', (d) => { if (d.toString().includes('"cancel"')) process.exit(3); if (d.toString().includes('"skip-check"')) skip.on = true; });
  const finished = endsWithApp(sock);
  let code = 0;
  try {
    await runWrite(args, send, skip);
  } catch (e) {
    send({ type: 'done', ok: false, reason: 'Writing stopped with an error.', detail: String((e as Error)?.message ?? e) });
    code = 1;
  }
  finished();
  await new Promise<void>((r) => sock.end(r));
  return code;
}

/**
 * The app was closed or killed: nobody sees this write any more, and the app started again could write the same
 * drive at the same time. Call the result once the job is over.
 */
export function endsWithApp(sock: Pick<Socket, 'on' | 'off'>): () => void {
  const gone = () => process.exit(4);
  sock.on('close', gone);
  return () => { sock.off('close', gone); };
}

/**
 * The board's storage while it is a USB disk: after the token line the socket carries the frames of
 * usbdisk/frames.ts. On Linux they are served here (disk-session.ts), on Windows by maskrom-studio-rawdisk.exe,
 * the program next to this one, which inherits the administrator rights.
 */
async function sessionMain(argv: string[]): Promise<number> {
  const get = (k: string) => argv[argv.indexOf(`--${k}`) + 1];
  const sock: Socket = await new Promise((resolve, reject) => {
    const s = connect(get('socket'), () => resolve(s));
    s.on('error', reject);
  });
  sock.write(`${JSON.stringify({ type: 'hello', token: get('token') } satisfies HelperMessage)}\n`);
  const gone = new Promise<number>((resolve) => { sock.on('close', () => resolve(0)); sock.on('error', () => resolve(1)); });
  if (process.platform === 'win32') {
    const { spawn } = await import('node:child_process');
    const { dirname, join } = await import('node:path');
    const child = spawn(join(dirname(process.execPath), 'maskrom-studio-rawdisk.exe'), ['--session'], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    child.on('error', () => sock.destroy());
    child.on('close', () => sock.destroy());
    child.stdin.on('error', () => { /* it ended; 'close' says so */ });
    sock.pipe(child.stdin);
    child.stdout.pipe(sock);
    return gone;
  }
  const { DiskSession, linuxDeps } = await import('./disk-session');
  const { FrameReader, frame } = await import('../rockusb/frames');
  const session = new DiskSession(await linuxDeps());
  let last: Promise<void> = Promise.resolve();
  const reader = new FrameReader((r) => { last = last.then(async () => { sock.write(frame(await session.handle(r))); }); });
  sock.on('data', (d) => { try { reader.push(d); } catch { sock.destroy(); } });
  const code = await gone;
  await last;
  session.close();
  return code;
}

const ownFirmware = (kind: BoardJob['kind']) => kind === 'firmware' || kind === 'spinor';

/** Stop ends a job at any time, but the board's own firmware only until its first write: half of it would not start. */
export function stopRule(kind: BoardJob['kind']): { sent(m: HelperMessage): void; mayStop(): boolean } {
  let began = false;
  return { sent: (m) => { if (m.type === 'progress' && m.stage === 'write') began = true; }, mayStop: () => !(began && ownFirmware(kind)) };
}

async function boardMain(argv: string[]): Promise<number> {
  const get = (k: string) => {
    const i = argv.indexOf(`--${k}`);
    if (i < 0 || i + 1 >= argv.length) throw new Error(`missing --${k}`);
    return argv[i + 1];
  };
  let job: BoardJob | null = null;
  let refused = '';
  try { job = readJob(get('job'), get('job-sha256')); } catch (e) {
    if (!(e instanceof NotChecked)) throw e;
    refused = e.message;
  }
  const sock: Socket = await new Promise((resolve, reject) => {
    const s = connect(get('socket'), () => resolve(s));
    s.on('error', reject);
  });
  if (!job) {
    sock.write(`${JSON.stringify({ type: 'hello', token: get('token') } satisfies HelperMessage)}\n`);
    sock.write(`${JSON.stringify({ type: 'done', ok: false, reason: refused } satisfies HelperMessage)}\n`);
    await new Promise<void>((r) => sock.end(r));
    return 1;
  }
  const rule = stopRule(job.kind);
  const send = (m: HelperMessage) => { rule.sent(m); sock.write(`${JSON.stringify(m)}\n`); };
  send({ type: 'hello', token: get('token') });
  const skip: SkipCheck = { on: false };
  sock.on('data', (d) => { if (d.toString().includes('"cancel"') && rule.mayStop()) process.exit(3); if (d.toString().includes('"skip-check"')) skip.on = true; });
  // The board's own firmware is finished without the app too: half of it would not start.
  const finished = ownFirmware(job.kind) ? () => {} : endsWithApp(sock);
  let code = 0;
  try {
    await runBoardJob(job, send, skip);
  } catch (e) {
    send({ type: 'done', ok: false, reason: 'Writing stopped with an error.', detail: String((e as Error)?.message ?? e) });
    code = 1;
  }
  finished();
  await new Promise<void>((r) => sock.end(r));
  return code;
}

/**
 * Started as the writer, or only imported (tests)? By its arguments: pkexec gives the program an environment of its
 * own, so on Linux a variable set by the app never arrives. The writer then ended at once, without a word.
 */
export const startedAsWriter = (argv: string[]): boolean => argv.includes('--socket') && argv.includes('--token');

// The flags are looked up by name, so it does not matter whether the bootstrap file or the helper itself is argv[1].
if (startedAsWriter(process.argv)) {
  main(process.argv.slice(1)).then((c) => process.exit(c), (e) => {
    process.stderr.write(`write-helper: ${String(e)}\n`);
    process.exit(1);
  });
}

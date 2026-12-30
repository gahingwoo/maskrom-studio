// A board in Rockchip's Loader mode, before the write flow starts
// (sequence.ts and woa/maskrom-regions.ts stay as they are: they already take
// a Loader device as one that needs no loader).
//
// In Loader mode the maker's own U-Boot runs from the board's storage and
// answers the same commands as the loader this app sends in MaskROM mode. It
// was not sent by this app, so it is asked first: which chip, what it can do,
// which storage it writes and how large that is. A wrong answer ends the job.
// No answer, or a job that needs MaskROM mode, sends the board there with one
// command (reset with subcode 3), and the flow goes on with its own loader.
// On Windows that is every job (woa/before-write.ts loaderModeJob): only the
// chip is asked, and nothing is written by the maker's U-Boot. Versions 0.5.0
// to 0.5.2 write there in Loader mode under the same function name.
//
// What the commands answer: Rockchip's U-Boot (github.com/rockchip-linux/u-boot,
// next-dev), drivers/usb/gadget/f_rockusb.c and
// arch/arm/mach-rockchip/chip_info.c. Mainline U-Boot's f_rockusb.c has the
// chip command, fails capability, flash info and storage, and takes subcode 3
// for a plain restart unless the board's code does something with it.

import { parseFlashSize, parseList, type Runner } from './sequence';

export interface LoaderModeJob {
  /** The chosen board, as the page names it, and its chip ("RK3576"). */
  board: string;
  soc: string;
  /** What the job writes: rkdeveloptool's "cs" code and its name. */
  storage: { code: number; label: string };
  /** A whole sentence when a storage of this many bytes is not the board's; null when it may be. */
  storageProblem(bytes: number): string | null;
  /** Why this job cannot be written in Loader mode; null when it can. */
  needsMaskrom: string | null;
  /** Loader mode is not open for this board on this system: nothing is sent to it. */
  closed: boolean;
  /** How long the board may take to come back in MaskROM mode, in ms. */
  returnTimeout?: number;
  /**
   * Windows: the board comes back as another USB device, and its driver may be bound a moment after it is listed. It has
   * to be there twice with this much time between (ms), or the loader could be sent to a device that does not open yet.
   */
  settleMs?: number;
}

export interface LoaderModeHooks {
  stage(stage: 'detect' | 'reconnect'): void;
  log(line: string): void;
  sleep(ms: number): Promise<void>;
}

/**
 * `other`: not in Loader mode, nothing was asked. `loader`: it answered and fits, the job may write as it is.
 * `maskrom`: it was sent to MaskROM mode and is there. `stop`: the job ends, nothing was written.
 */
export type LoaderModeResult = { mode: 'other' | 'loader' | 'maskrom' } | { stop: string; detail?: string };

/** The start of the reasons the page has help for (App.tsx resultOf). */
export const NOT_SWITCHED = 'The board did not switch from Loader mode to MaskROM mode.';
export const LOADER_CLOSED = 'The board is in Loader mode, which is not available on Windows for this board yet.';

/** The name Rockchip's U-Boot has for each chip: the RK3566 is built as an RK3568. */
const CHIP_NAMES: Record<string, string[]> = { RK3566: ['3566', '3568'], RK3576: ['3576'], RK3588: ['3588'] };

/** "3576" from "Chip Info:  36 37 35 33 0 ..." (four letters, the last one first); null when the loader names none. */
export function parseChip(lines: string[]): string | null {
  for (const l of lines) {
    const m = /^Chip Info:((?:\s+[0-9a-f]{1,2}){4,})/i.exec(l);
    if (!m) continue;
    const name = String.fromCharCode(...m[1].trim().split(/\s+/).slice(0, 4).map((x) => parseInt(x, 16)).reverse());
    return /^[0-9A-Z]{4}$/i.test(name) ? name : null;
  }
  return null;
}

/** The 8 bytes of "Capability:15 07 ..."; null without them. */
export function parseCapability(lines: string[]): number[] | null {
  for (const l of lines) {
    const m = /^Capability:((?:\s*[0-9a-f]{2}){8})\s*$/i.exec(l);
    if (m) return m[1].match(/[0-9a-f]{2}/gi)!.map((x) => parseInt(x, 16));
  }
  return null;
}

export async function prepareLoaderMode(r: Runner, job: LoaderModeJob, hooks: LoaderModeHooks): Promise<LoaderModeResult> {
  const ask = async (args: string[]): Promise<string[] | null> => {
    hooks.log(`$ rkdeveloptool ${args.join(' ')}`);
    const res = await r.run(args);
    return res.code === 0 ? res.lines : null;
  };
  /** Why the job cannot go on in Loader mode, or a reason to end it, or null: write as it is. */
  const look = async (): Promise<{ stop: string } | { switch: string } | null> => {
    const chip = parseChip(await ask(['rci']) ?? []);
    if (chip !== null && !(CHIP_NAMES[job.soc] ?? []).includes(chip.toUpperCase())) {
      return { stop: `The loader on the connected board says its chip is ${/^\d/.test(chip) ? `RK${chip}` : chip}, but the ${job.board} has the ${job.soc}. Connect the board you chose. Nothing was written.` };
    }
    // Asked for the chip all the same: another board must not be restarted either.
    if (job.needsMaskrom !== null) return { switch: job.needsMaskrom };
    if (chip === null) return { switch: 'the loader on it does not name its chip' };
    const can = parseCapability(await ask(['rcb']) ?? []);
    if (can === null) return { switch: 'the loader on it does not say what it can do' };
    if ((can[0] & 1) === 0) return { switch: 'the loader on it does not write by sector' };
    const size = async () => parseFlashSize(await ask(['rfi']) ?? []) || null;
    if (await size() === null) return { switch: 'the loader on it does not report a storage size' };
    // Which storage it writes is up to the running U-Boot, so it is named, and "cs" reads it back.
    if (await ask(['cs', String(job.storage.code)]) === null) return { switch: `the loader on it did not select the ${job.storage.label}` };
    const bytes = await size();
    if (bytes === null) return { switch: `the loader on it does not report the size of the ${job.storage.label}` };
    const problem = job.storageProblem(bytes);
    if (problem !== null) return { stop: problem };
    hooks.log(`Loader mode: chip RK${chip}, ${job.storage.label} of ${bytes} bytes, capability ${can.map((x) => x.toString(16).padStart(2, '0')).join(' ')}: it fits the ${job.board}. No loader is sent.`);
    return null;
  };

  try {
    if (parseList((await r.run(['ld'])).lines) !== 'loader') return { mode: 'other' };
    hooks.stage('detect');
    hooks.log('The board is in Loader mode: its own loader is asked before anything is written.');
    if (job.closed) return { stop: `${LOADER_CLOSED} Put it into MaskROM mode. Nothing was written.` };
    const found = await look();
    if (found === null) return { mode: 'loader' };
    if ('stop' in found) return found;

    hooks.log(`The board is sent to MaskROM mode: ${found.switch}.`);
    hooks.stage('reconnect');
    // Its answer does not count: the board may be gone before it is read. Whether it comes back in MaskROM mode does.
    const sent = await ask(['rd', '3']);
    const deadline = job.returnTimeout ?? 20000, settle = job.settleMs ?? 0;
    let last = 'loader';
    for (let waited = 0; waited < deadline; waited += 500) {
      await hooks.sleep(500);
      last = parseList((await r.run(['ld'])).lines);
      if (last === 'maskrom' && settle > 0) {
        await hooks.sleep(settle);
        waited += settle;
        last = parseList((await r.run(['ld'])).lines);
      }
      if (last === 'maskrom') {
        hooks.log('The board is back in MaskROM mode.');
        return { mode: 'maskrom' };
      }
      // The command failed and the board has not moved: it will not.
      if (settle > 0 && sent === null && last === 'loader' && waited >= 5000) break;
    }
    return { stop: `${NOT_SWITCHED} Put it into MaskROM mode yourself and try again. Nothing was written.`,
      detail: `${last === 'loader' ? 'It is still in Loader mode' : last === 'several' ? 'Several Rockchip devices are connected' : settle > 0 ? 'It restarted, and Windows has listed no board with the Rockusb driver since; the log says what it lists' : 'It restarted and is no longer connected as a Rockchip device'}. MaskROM mode was needed because ${found.switch}.` };
  } catch (e) {
    // A wrong or changed board, or no helper any more: the Runner says why (fault).
    return { stop: 'The board could not be asked in Loader mode. Nothing was written.', detail: String((e as Error)?.message ?? e) };
  }
}

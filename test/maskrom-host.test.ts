// MaskROM writes are off on Windows and nowhere else (shared/maskrom-host.ts).
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { MASKROM_FUNCTIONS, MASKROM_OFF, maskromFunction, maskromOff, onWebflash, WINDOWS_OPEN, type HostJob } from '../src/shared/maskrom-host';
import { WOA_BOARDS } from '../src/woa/boards';
import { translateMessage } from '../src/shared/i18n';
import { MESSAGE_PATTERNS, MESSAGES } from '../src/renderer/messages';

const job = (task: string, more: Partial<HostJob> = {}): HostJob => ({ task, onBoard: false, toDrive: false, windowsToDrive: false, boardFirst: false, ...more });

describe('MaskROM by system', () => {
  const boards = WOA_BOARDS.map((b) => b.id);
  it('on Windows two jobs of the TaishanPi 3M are open and nothing else; elsewhere everything', () => {
    const open = MASKROM_FUNCTIONS.flatMap((f) => boards.filter((b) => !maskromOff('win32', f, b)).map((b) => `${f} ${b}`));
    expect(open).toEqual(['windows-emmc tspi3m', 'armbian-keep tspi3m']);
    for (const f of MASKROM_FUNCTIONS) for (const b of boards) for (const p of ['linux', 'darwin']) expect(maskromOff(p, f, b), `${p} ${f} ${b}`).toBe(false);
  });
  it('is opened one function on one board at a time: the same chip on another board stays off', () => {
    const open = { ...WINDOWS_OPEN, 'windows-emmc': [], 'armbian-keep': [], armbian: ['tspi3m'] as const };
    expect(maskromOff('win32', 'armbian', 'tspi3m', null, open)).toBe(false);
    for (const b of boards.filter((x) => x !== 'tspi3m')) {
      expect(maskromOff('win32', 'armbian', b, null, open), b).toBe(true);
    }
    expect(maskromOff('win32', 'firmware', 'tspi3m', null, open)).toBe(true);
  });
  it('a test build opens every board, the Orange Pi 5 Pro for firmware, Windows and Armbian, the TaishanPi 1M and 4M for firmware and Windows, the 4M for Armbian and for both too, an update.img and the partitions on the TaishanPi boards only, Loader mode nowhere', () => {
    for (const b of boards) {
      expect(MASKROM_FUNCTIONS.filter((f) => !maskromOff('win32', f, b, 'build')), b).toEqual(b === 'opi5pro' ? ['windows-emmc', 'firmware', 'firmware-keep', 'armbian'] : b === 'tspi1m' || b === 'tspi4m'
        ? ['windows-emmc', 'windows-built', ...(b === 'tspi4m' ? ['windows-armbian'] : []), 'firmware', 'firmware-keep', ...(b === 'tspi4m' ? ['armbian'] : []), 'factory', 'partitions'] : MASKROM_FUNCTIONS.filter((f) => f !== 'loader-mode' && (b === 'tspi3m' || !['factory', 'partitions', 'add-armbian'].includes(f))));
      for (const f of MASKROM_FUNCTIONS) expect(maskromOff('win32', f, b, 'dev'), `${f} ${b}`).toBe(false);
    }
  });
  it('Loader mode is closed on Windows for every board without the catalog, also where a job is open, and opened per board like a job', () => {
    for (const b of boards) for (const test of [null, 'build'] as const) expect(maskromOff('win32', 'loader-mode', b, test), b).toBe(true);
    const open = { ...WINDOWS_OPEN, 'loader-mode': ['tspi3m'] as const };
    expect(boards.filter((b) => !maskromOff('win32', 'loader-mode', b, null, open))).toEqual(['tspi3m']);
    // The page hands on what the main process said with the loader.
    expect(readFileSync(join(__dirname, '../src/renderer/use-run.ts'), 'utf8').match(/loaderMode: loader\.loaderMode/g)).toHaveLength(2);
  });
  it('covers every job that uses the board over MaskROM', () => {
    const by = { windows: 'windows-emmc', uefi: 'firmware', 'uefi-keep': 'firmware-keep', upgrade: 'upgrade', settings: 'settings', armbian: 'armbian', factory: 'factory', partitions: 'partitions', 'usb-drive': 'usb-drive', 'add-armbian': 'add-armbian' };
    for (const [task, fn] of Object.entries(by)) expect(maskromFunction(job(task)), task).toBe(fn);
    expect(maskromFunction(job('windows', { hybrid: true }))).toBe('windows-armbian');
    // Built on the PC with DISM is a function of its own, and none at all for a drive of the PC.
    expect(maskromFunction(job('windows', { built: true }))).toBe('windows-built');
    expect(maskromFunction(job('windows', { built: true, windowsToDrive: true }))).toBeNull();
    expect(maskromFunction(job('armbian', { keep: true }))).toBe('armbian-keep');
    // Armbian next to Windows on a card: the board is read first.
    expect(maskromFunction(job('armbian', { toDrive: true, boardFirst: true }))).toBe('armbian-keep');
    expect(maskromFunction(job('windows', { windowsToDrive: true, boardFirst: true, hybrid: true }))).toBe('windows-armbian');
  });
  it('leaves cards, drives, the stick and the board itself alone', () => {
    expect(maskromFunction(job('stick'))).toBeNull();
    expect(maskromFunction(job('armbian', { toDrive: true }))).toBeNull();
    expect(maskromFunction(job('uefi-sd', { toDrive: true }))).toBeNull();
    expect(maskromFunction(job('windows', { windowsToDrive: true }))).toBeNull();
    expect(maskromFunction(job('uefi', { onBoard: true }))).toBeNull();
  });
  it('says so in both languages, in the page and in the log', () => {
    expect(translateMessage(MASKROM_OFF, MESSAGE_PATTERNS, 'en')).toBe(MASKROM_OFF);
    expect(translateMessage(MASKROM_OFF, MESSAGE_PATTERNS, 'zh-CN')).toMatch(/这块开发板暂时不能.*Linux 或 macOS/);
    expect(MESSAGES['maskrom.off'].en).toMatch(/\{board\}.*Linux or macOS/);
    // The web version is named only for what it has, and never for Windows, where it cannot reach a board either.
    expect(MASKROM_FUNCTIONS.filter((f) => onWebflash(f, true))).toEqual(['firmware', 'firmware-keep']);
    expect(MASKROM_FUNCTIONS.some((f) => onWebflash(f, false))).toBe(false);
    expect(MESSAGES['maskrom.off.web'].en).toMatch(/^On Linux or macOS/);
  });
  it('is checked wherever a MaskROM worker starts, before it starts', () => {
    const app = readFileSync(join(__dirname, '../src/renderer/use-run.ts'), 'utf8');
    const starts = [...app.matchAll(/new Worker\(/g)].map((m) => m.index!);
    expect(starts).toHaveLength(2);
    for (const at of starts) {
      const fn = Math.max(app.lastIndexOf('const startMaskrom = async', at), app.lastIndexOf('const checkArmbianOnce = async', at));
      expect(app.slice(fn, at)).toMatch(/if \(maskromOffHere\)/);
    }
  });
  it('the two other ways to a board in the source are not used by the app', () => {
    const src = join(__dirname, '../src');
    const users = (readdirSync(src, { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f) && !f.endsWith('.d.ts'))
      .filter((f) => /import [^;]*\brunFlash\b|await runFlash\(|from '[^']*maskrom-client'/.test(readFileSync(join(src, f), 'utf8')));
    // edk2-webflash's runFlash (src/web/webflash/flash.js) and startMaskrom of renderer/maskrom-client.ts.
    expect(users).toEqual([]);
  });
  it('no text tells the user to install WinUSB', () => {
    const all = Object.values(MESSAGES).map((v) => `${v.en}${v['zh-CN']}`).join('\n');
    expect(all).not.toMatch(/zadig|winusb/i);
  });
});

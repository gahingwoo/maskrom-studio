// MaskROM writes are off on Windows and nowhere else (shared/maskrom-host.ts).
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ALL_SOCS, MASKROM_FUNCTIONS, MASKROM_OFF, maskromAllOff, maskromFunction, maskromOff, TEST_BUILD_SOCS, WINDOWS_OPEN, type HostJob } from '../src/shared/maskrom-host';
import { translateMessage } from '../src/shared/i18n';
import { MESSAGE_PATTERNS, MESSAGES } from '../src/renderer/messages';

const job = (task: string, more: Partial<HostJob> = {}): HostJob => ({ task, onBoard: false, toDrive: false, windowsToDrive: false, boardFirst: false, ...more });

describe('MaskROM by system', () => {
  it('is off on Windows only', () => {
    for (const f of MASKROM_FUNCTIONS) for (const soc of ['RK3576', 'RK3566', 'RK3588']) {
      expect(maskromOff('win32', f, soc), `${f} ${soc}`).toBe(true);
      for (const p of ['linux', 'darwin']) expect(maskromOff(p, f, soc), p).toBe(false);
    }
    expect(maskromAllOff('win32', 'RK3576')).toBe(true);
    expect(maskromAllOff('linux', 'RK3576')).toBe(false);
  });
  it('is opened one function and one chip at a time, or all in the test mode', () => {
    const open = { ...WINDOWS_OPEN, armbian: ['RK3576'] as const };
    expect(maskromOff('win32', 'armbian', 'RK3576', [], open)).toBe(false);
    expect(maskromOff('win32', 'armbian', 'RK3566', [], open)).toBe(true);
    expect(maskromOff('win32', 'firmware', 'RK3576', [], open)).toBe(true);
    expect(maskromAllOff('win32', 'RK3576', [], open)).toBe(false);
    expect(maskromOff('win32', 'armbian', 'RK3588', ALL_SOCS)).toBe(false);
    expect(maskromOff('win32', 'armbian', 'RK3576', TEST_BUILD_SOCS)).toBe(false);
    for (const soc of ['RK3566', 'RK3588']) expect(maskromAllOff('win32', soc, TEST_BUILD_SOCS), soc).toBe(true);
  });
  it('covers every job that uses the board over MaskROM', () => {
    const by = { windows: 'windows-emmc', uefi: 'firmware', 'uefi-keep': 'firmware-keep', upgrade: 'upgrade', settings: 'settings', armbian: 'armbian', factory: 'factory' };
    for (const [task, fn] of Object.entries(by)) expect(maskromFunction(job(task)), task).toBe(fn);
    expect(maskromFunction(job('windows', { hybrid: true }))).toBe('windows-armbian');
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
    expect(MESSAGES['maskrom.off'].en).toBe(MASKROM_OFF);
    expect(MESSAGES['maskrom.off']['zh-CN']).toBe('Windows 上暂不支持通过 MaskROM 写入，请用 Linux 或 macOS');
    expect(translateMessage(MASKROM_OFF, MESSAGE_PATTERNS, 'zh-CN')).toBe(MESSAGES['maskrom.off']['zh-CN']);
  });
  it('is checked wherever a MaskROM worker starts, before it starts', () => {
    const app = readFileSync(join(__dirname, '../src/renderer/App.tsx'), 'utf8');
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

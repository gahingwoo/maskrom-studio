// MaskROM writes are off on Windows and nowhere else (shared/maskrom-host.ts).
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { MASKROM_OFF, maskromOff, usesMaskrom, type HostJob } from '../src/shared/maskrom-host';
import { translateMessage } from '../src/shared/i18n';
import { MESSAGE_PATTERNS, MESSAGES } from '../src/renderer/messages';

const job = (task: string, more: Partial<HostJob> = {}): HostJob => ({ task, onBoard: false, toDrive: false, windowsToDrive: false, boardFirst: false, ...more });

describe('MaskROM by system', () => {
  it('is off on Windows only', () => {
    expect(maskromOff('win32')).toBe(true);
    for (const p of ['linux', 'darwin']) expect(maskromOff(p), p).toBe(false);
  });
  it('covers every job that uses the board over MaskROM', () => {
    for (const task of ['windows', 'uefi', 'uefi-keep', 'upgrade', 'settings', 'armbian', 'factory']) expect(usesMaskrom(job(task)), task).toBe(true);
    // Armbian next to Windows on a card: the board is read first.
    expect(usesMaskrom(job('armbian', { toDrive: true, boardFirst: true }))).toBe(true);
    expect(usesMaskrom(job('windows', { windowsToDrive: true, boardFirst: true }))).toBe(true);
  });
  it('leaves cards, drives, the stick and the board itself alone', () => {
    expect(usesMaskrom(job('stick'))).toBe(false);
    expect(usesMaskrom(job('armbian', { toDrive: true }))).toBe(false);
    expect(usesMaskrom(job('uefi-sd', { toDrive: true }))).toBe(false);
    expect(usesMaskrom(job('windows', { windowsToDrive: true }))).toBe(false);
    expect(usesMaskrom(job('uefi', { onBoard: true }))).toBe(false);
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
      expect(app.slice(fn, at)).toMatch(/if \(MASKROM_OFF_HERE\)/);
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

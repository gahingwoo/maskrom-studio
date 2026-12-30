// The restarts of Windows setup reach Windows on every board and target, with
// the firmware's old and new rule for its list of systems (edk2-rk3576
// OsPicker.c and WindowsBootPlan.h; the TaishanPi 4M's and 1M's are the same).
// The rules are written down again here; what the install leaves on the disks
// is taken from the plan and the scripts. On Windows the marker's lines run in
// cmd.exe itself.
import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { woaBoard, WOA_BOARDS, type WindowsTarget } from '../src/woa/boards';
import { CONFIGURE, INSTALL } from '../src/woa/stage-scripts';

interface Volume { disk: string; marker?: boolean; wim?: boolean; starts?: 'windows' | 'other windows' | 'winpe' }
type Goes = 'windows' | 'other windows' | 'winpe' | 'armbian';
interface Board { volumes: Volume[]; armbian: boolean; armbianDefault: boolean }

/** What the board starts by itself, and whether its list of systems is up before that. `order`: the disks in boot order. */
function boot(b: Board, order: string[], rule: 'old' | 'new'): { goes: Goes; list: boolean } {
  const marker = b.volumes.some((v) => v.marker);
  const wim = b.volumes.some((v) => v.wim);
  const first = order.map((d) => b.volumes.find((v) => v.disk === d && v.starts)).find(Boolean);
  if (!first) throw new Error('nothing to start');
  const pending = marker || (rule === 'old' ? wim : wim && b.volumes.some((v) => v.disk === first.disk && v.wim));
  const armbian = b.armbian && b.armbianDefault && !marker && !wim;
  const systems = b.volumes.filter((v) => v.starts === 'windows' || v.starts === 'other windows').length + (b.armbian ? 1 : 0)
    + (rule === 'new' ? b.volumes.filter((v) => v.starts === 'winpe').length : 0);
  return { goes: armbian ? 'armbian' : first.starts!, list: systems >= 2 && !pending };
}

/** The marker lines of the install script, as a function of whether another Windows is there. */
const markerWritten = (another: boolean) => !another;
const cases = WOA_BOARDS.flatMap((b) => b.windowsTargets.map((t) => [b.id, t] as [string, WindowsTarget]));

describe('the restarts of Windows setup', () => {
  it('are looked at for every board and target', () => {
    expect(cases.map((c) => c.join(' '))).toEqual(['tspi3m emmc', 'tspi3m sd', 'cm5io emmc', 'cm5io sd', 'cm5io nvme', 'rock4d board-nvme', 'rock4d nvme', 'rock4d sd', 'tspi1m emmc', 'tspi4m emmc', 'tspi4m board-nvme', 'tspi4m nvme', 'opi5pro emmc']);
  });
  for (const [id, target] of cases) {
    for (const rule of ['old', 'new'] as const) {
      it(`${id}, ${target}, ${rule} rule: WinPE, Windows until it is set up, then the list again`, () => {
        const viaCard = target === 'board-nvme';
        const staged = viaCard ? 'card' : 'disk';
        const base = { armbian: true, armbianDefault: true };
        // 1. The staged disk is the one the board starts.
        expect(boot({ ...base, volumes: [{ disk: staged, wim: true, starts: 'winpe' }] }, [staged], rule)).toEqual({ goes: 'winpe', list: false });
        // 2. Every restart from the end of WinPE to SetupComplete.cmd. The staging partitions are gone; an installer card has its files renamed.
        const marker = markerWritten(false);
        const setup: Volume[] = [{ disk: 'disk', marker, starts: 'windows' }];
        expect(boot({ ...base, volumes: setup }, ['disk'], rule)).toEqual({ goes: 'windows', list: false });
        // The card whose files could not be renamed, left in: Windows was put first in the boot order.
        if (viaCard) expect(boot({ ...base, volumes: [...setup, { disk: 'card', wim: true, starts: 'winpe' }] }, ['disk', 'card'], rule)).toEqual({ goes: 'windows', list: false });
        // Without the marker Armbian took them: what this test is for.
        expect(boot({ ...base, volumes: [{ disk: 'disk', starts: 'windows' }] }, ['disk'], rule).goes).toBe('armbian');
        // 3. SetupComplete.cmd has deleted it: the default is Armbian again, with the list. The card stays in, renamed.
        const done: Volume[] = [{ disk: 'disk', starts: 'windows' }, ...(viaCard ? [{ disk: 'card' }] : [])];
        expect(boot({ ...base, volumes: done }, ['disk', 'card'], rule)).toEqual({ goes: 'armbian', list: true });
        // 4. Another Windows that the boot order starts first: no marker, so the list is there to choose the new one.
        const two = [{ disk: 'other', starts: 'other windows' as const }, { disk: 'disk', marker: markerWritten(true), starts: 'windows' as const }];
        expect(boot({ armbian: false, armbianDefault: false, volumes: two }, ['other', 'disk'], rule).list).toBe(true);
      });
    }
  }
  it('an installer card left in hides the list only in the old rule', () => {
    const b = { armbian: false, armbianDefault: false, volumes: [{ disk: 'disk', starts: 'windows' as const }, { disk: 'card', wim: true, starts: 'winpe' as const }] };
    expect([boot(b, ['disk', 'card'], 'old').list, boot(b, ['disk', 'card'], 'new').list]).toEqual([false, true]);
  });
  it('the scripts leave the disks like that', () => {
    // Staged: WinPE's boot.wim and its loader are on one volume, which goes with the staging data.
    expect(INSTALL).toMatch(/echo select volume %PEL%\n {2}echo delete volume override\n {2}echo select volume %STL%\n {2}echo delete volume override/);
    // A card: both names go, each on its own, and the marker is never put on it (S: is the new ESP).
    expect(INSTALL).toMatch(/ren "%PE%\\EFI\\Boot\\bootaa64\.efi"/);
    expect(INSTALL).toMatch(/ren "%PE%\\sources\\boot\.wim"/);
    expect([...INSTALL.matchAll(/> *(\S*os-setup-pending)/g)].map((m) => m[1])).toEqual(['%ESP%\\Rockchip\\os-setup-pending']);
    expect(woaBoard('rock4d')!.windowsTargets).toContain('board-nvme');
  });
});

const block = CONFIGURE.slice(CONFIGURE.indexOf('set MARK='), CONFIGURE.indexOf('\n)\n', CONFIGURE.indexOf('another Windows is on this board')) + 3);
describe.skipIf(process.platform !== 'win32')('the marker lines in cmd.exe', () => {
  const run = (value: string, letters: string) => {
    const dir = mkdtempSync(join(tmpdir(), 'marker-'));
    mkdirSync(join(dir, 's'));
    const text = block.replaceAll('S:\\', `${join(dir, 's')}\\`).replace('in (C D E', `in (${letters}`);
    writeFileSync(join(dir, 'm.cmd'), `@echo off\r\nsetlocal enabledelayedexpansion\r\nset "LOG=${join(dir, 'log')}"\r\nset W_os_setup_pending=${value}\r\n${text.replace(/\n/g, '\r\n')}`);
    const r = spawnSync('cmd.exe', ['/c', join(dir, 'm.cmd')], { encoding: 'utf8' });
    const out = { marker: existsSync(join(dir, 's', 'EFI', 'Rockchip', 'os-setup-pending')), log: readFileSync(join(dir, 'log'), 'utf8'), said: r.stdout, err: r.stderr };
    rmSync(dir, { recursive: true, force: true });
    return out;
  };
  it('writes it, but not on a computer that has another Windows', () => {
    // This computer's own Windows is on C:.
    expect(run('auto', 'C D E')).toMatchObject({ marker: false, err: '', said: expect.stringMatching(/another Windows too/), log: expect.stringMatching(/no os-setup-pending/) });
    expect(run('auto', 'D E')).toMatchObject({ marker: true, err: '', said: '', log: expect.stringMatching(/written to the ESP/) });
    expect(run('1', 'C D E')).toMatchObject({ marker: true, err: '', said: '' });
  });
});

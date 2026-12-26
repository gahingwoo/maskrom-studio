// Simple mode's boards and recommended choices (src/woa/simple-mode.ts):
// every board with every task Advanced mode has for it, the ROCK 4D with
// Windows on NVMe, its SPI firmware update, the TaishanPi 1M's Windows and
// firmware, Windows and Armbian where the layout fits, and the vendor or
// edge Armbian branch.

import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { WOA_BOARDS, woaBoard } from '../src/woa/boards';
import {
  branchOf, hybridFits, RECOMMENDED_BRANCH, SIMPLE_BOARDS, simpleArmbianAlone, simpleBoards, simpleArmbianShare, simpleBranches,
  simpleFactory, simpleFirmwareTasks, simpleHybrid, simpleTasks, simpleWindowsTarget, switchBranch,
} from '../src/woa/simple-mode';
import { parseArmbianIndex, simpleOffers } from '../src/woa/armbian-restore';
import { versionNotes, windowsVersion } from '../src/shared/windows-version';
import { MESSAGES } from '../src/renderer/messages';

const b = (id: string) => woaBoard(id)!;
const GiB = 1024 ** 3;

describe('Simple mode boards', () => {
  it('offers every board, the ROCK 4D too', () => {
    expect(SIMPLE_BOARDS).toEqual(WOA_BOARDS.map((x) => x.id).filter((x) => x !== 'opi5pro'));
    // The Orange Pi 5 Pro once a release has its firmware: no file to look for in Simple mode.
    for (const none of [null, undefined, {}, { boardUefi: { tspi4m: {} } }]) expect(simpleBoards(none)).toEqual(SIMPLE_BOARDS);
    expect(simpleBoards({ boardUefi: { opi5pro: {} } })).toEqual([...SIMPLE_BOARDS, 'opi5pro']);
    expect(SIMPLE_BOARDS).toContain('rock4d');
    // No board is left for Advanced mode only, so the note and its reset line are gone.
    expect(MESSAGES['s.board.advanced']).toBeUndefined();
    expect(MESSAGES['mode.reset.board']).toBeUndefined();
    // Each board card has its picture (a missing one is a 404 on the board step).
    for (const id of SIMPLE_BOARDS) expect(existsSync(join(__dirname, '..', 'resources', 'boards', `${id}.png`)), id).toBe(true);
  });

  it('installs Windows on the eMMC, or on the ROCK 4D on the NVMe drive (never onto the SD card)', () => {
    expect(simpleWindowsTarget(b('tspi3m'))).toBe('emmc');
    expect(simpleWindowsTarget(b('cm5io'))).toBe('emmc');
    // The drive in the board, through an SD card that only carries WinPE; with Armbian on the card, an enclosure.
    expect(simpleWindowsTarget(b('rock4d'))).toBe('board-nvme');
    expect(simpleWindowsTarget(b('rock4d'), true)).toBe('nvme');
  });

  it('installs Windows 10 on the ROCK 4D\'s NVMe drive, as Advanced mode does', () => {
    const win10 = windowsVersion(19045);
    const target = simpleWindowsTarget(b('rock4d'))!;
    // Only the note on how Windows 10 starts from NVMe (rk3xnvme); no refusal.
    expect(versionNotes(win10, [target])).toEqual(['ver.note.nvme']);
    expect(MESSAGES['s.windows.win10nvme']).toBeUndefined();
  });

  it('updates the firmware where the board keeps it: the eMMC upgrade, the ROCK 4D\'s SPI image keeping the settings', () => {
    expect(simpleFirmwareTasks(b('tspi3m'))).toEqual(['upgrade']);
    expect(simpleFirmwareTasks(b('cm5io'))).toEqual(['upgrade']);
    expect(simpleFirmwareTasks(b('rock4d'))).toEqual(['uefi-keep']);
  });

  it('puts Armbian alone onto the eMMC, or on the ROCK 4D onto an SD card its SPI firmware starts', () => {
    expect(simpleArmbianAlone(b('tspi3m'))).toBe(true);
    expect(simpleArmbianAlone(b('cm5io'))).toBe(true);
    expect(simpleArmbianAlone(b('rock4d'))).toBe(true);
    expect(simpleTasks(b('tspi3m'))).toEqual(['windows', 'armbian', 'upgrade', 'factory', 'usb-drive']);
    expect(simpleTasks(b('cm5io'))).toEqual(['windows', 'armbian', 'upgrade', 'factory', 'factory-card', 'usb-drive']);
    expect(simpleTasks(b('rock4d'))).toEqual(['windows', 'armbian', 'uefi-keep']);
  });

  it('offers an update.img on the TaishanPi 3M and the CM5-IO, not on the boards only Advanced mode has it for', () => {
    for (const x of WOA_BOARDS) expect(simpleFactory(x), x.id).toBe(['tspi3m', 'cm5io'].includes(x.id));
    expect(WOA_BOARDS.filter((x) => x.factoryPage).map((x) => x.id)).toEqual(['tspi3m', 'cm5io', 'tspi1m', 'tspi4m']);
  });

  it('has Windows, Armbian and both firmware writes on the TaishanPi 1M, as Advanced mode', () => {
    expect(SIMPLE_BOARDS).toContain('tspi1m');
    expect(simpleWindowsTarget(b('tspi1m'))).toBe('emmc');
    // The whole image first (Windows goes behind it), then updates that keep the partitions.
    expect(simpleFirmwareTasks(b('tspi1m'))).toEqual(['uefi', 'uefi-keep']);
    expect(simpleHybrid(b('tspi1m'))).toBe(false);
    expect(simpleTasks(b('tspi1m'))).toEqual(['windows', 'armbian', 'uefi', 'uefi-keep', 'factory-card', 'usb-drive']);
  });

  it('leaves no Windows board without a Simple mode Windows target', () => {
    for (const x of WOA_BOARDS) expect(simpleWindowsTarget(x) !== null, x.id).toBe(x.windowsTargets.length > 0);
  });

  it('offers Windows and Armbian where the layout fits Simple mode\'s Windows target', () => {
    expect(hybridFits('one-emmc', 'emmc')).toBe(true);
    expect(hybridFits('one-emmc', 'nvme')).toBe(false);
    expect(hybridFits('windows-and-sd', 'emmc')).toBe(true);
    expect(hybridFits('nvme-and-sd', 'emmc')).toBe(false);
    expect(hybridFits('nvme-and-sd', 'nvme')).toBe(true);
    for (const id of ['tspi3m', 'cm5io', 'rock4d']) expect(simpleHybrid(b(id)), id).toBe(true);
  });

  it('gives Armbian 24 GB of a shared eMMC, or the image\'s minimum when larger', () => {
    expect(simpleArmbianShare(4 * GiB)).toBe(24 * GiB);
    expect(simpleArmbianShare(30.5 * GiB)).toBe(31 * GiB);
  });
});

describe('Simple mode Armbian branch', () => {
  const index = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'armbian-images.json'), 'utf8'));
  const offers = parseArmbianIndex(index, 'armsom-cm5-io');

  it('offers vendor (recommended) and edge, each with its cards', () => {
    expect(RECOMMENDED_BRANCH).toBe('vendor');
    expect(simpleBranches(offers)).toEqual(['vendor', 'edge']);
    const edge = simpleOffers(offers, 'edge');
    expect(edge.desktops.map((o) => o.id)).toEqual(['Resolute_edge_gnome', 'Resolute_edge_kde-plasma']);
    expect(edge.desktops.every((o) => o.branch === 'edge')).toBe(true);
    expect(edge.cli?.branch).toBe('edge');
    // The desktop Armbian promotes on vendor is the recommended one on edge too.
    expect(edge.recommended).toBe('Resolute_edge_gnome');
    expect(simpleOffers(offers).recommended).toBe('Resolute_vendor_gnome');
    expect(simpleOffers([], 'edge')).toEqual({ desktops: [], cli: null, recommended: null });
  });

  it('keeps the same kind of image on switching branch', () => {
    const to = (id: string | null, br: 'vendor' | 'edge') => switchBranch(offers, id, br, simpleOffers(offers, br));
    expect(to('Resolute_vendor_kde-plasma', 'edge')).toBe('Resolute_edge_kde-plasma');
    expect(to('Resolute_edge_gnome', 'vendor')).toBe('Resolute_vendor_gnome');
    expect(branchOf(offers, to('Trixie_vendor_minimal', 'edge'))).toBe('edge');
    expect(to(null, 'edge')).toBe('Resolute_edge_gnome');
    expect(branchOf(offers, 'Resolute_edge_gnome')).toBe('edge');
    expect(branchOf(offers, null)).toBeNull();
  });
});

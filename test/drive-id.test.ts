// The drive that was confirmed and the drive that is opened are the same one
// (shared/drive-id.ts, main/drive-ids.ts), not only the same path.
import * as drivelist from 'drivelist';
import { describe, expect, it } from 'vitest';
import { parseArgs } from '../src/helper/write-helper';
import { otherDrive, readDriveIds, setAskSame } from '../src/main/drive-ids';
import { restartArgs } from '../src/main/update-install';
import { driveDifference, isDriveId, packDriveId, parseIoMedia, parseWindowsDrives, plainFact, sameDriveScript, unpackDriveId, type DriveId } from '../src/shared/drive-id';

const card: DriveId = { size: 32e9, model: 'Storage Device', serial: '000000001206', instance: '12', table: null };

describe('a drive\'s id', () => {
  it('tells drives apart by anything known when it was confirmed', () => {
    expect(driveDifference(card, { ...card })).toBeNull();
    for (const k of ['size', 'model', 'serial', 'instance'] as const) {
      expect(driveDifference(card, { ...card, [k]: k === 'size' ? 64e9 : 'x' })).toBe(k);
      if (k !== 'size') expect(driveDifference(card, { ...card, [k]: null })).toBe(k);
    }
    expect(driveDifference(card, { ...card, table: 'GPT:{1}' })).toBeNull();
  });
  it('goes to the writer without a character the command line cannot carry', () => {
    const odd = { ...card, model: 'A "B" 100% \'C\'' };
    expect(packDriveId(odd)).toMatch(/^[A-Za-z0-9+/=]+$/);
    expect(unpackDriveId(packDriveId(odd))).toEqual(odd);
    for (const bad of ['', 'x', btoa('{}'), btoa(JSON.stringify({ ...card, size: 0 })), btoa(JSON.stringify({ ...card, serial: 5 }))]) expect(() => unpackDriveId(bad)).toThrow(/bad --expect/);
    expect(isDriveId(null)).toBe(false);
  });
  it('is asked for by the writer', () => {
    const args = ['--socket', 's', '--token', 't', '--image', 'i', '--device', '/dev/sdb', '--extract-size', '5', '--extract-sha256', '0'.repeat(64)];
    expect(() => parseArgs(args)).toThrow(/missing --expect/);
    expect(() => parseArgs([...args, '--allow-loop'])).toThrow(/missing --expect/);
    expect(parseArgs([...args, '--expect', packDriveId(card)]).expect).toEqual(card);
  });
  it('a drive of which only the size is known is asked about, never written silently', async () => {
    const bare: DriveId = { size: 32e9, model: null, serial: null, instance: null, table: null };
    const now = (d: Partial<DriveId>) => async () => ({ '/dev/sdb': { ...bare, ...d } });
    const asked: Array<[string, number]> = [];
    try {
      setAskSame((device, bytes) => { asked.push([device, bytes]); return false; });
      expect(await otherDrive('/dev/sdb', 32e9, bare, now({}))).toMatch(/could not be recognised again.*Nothing was written/);
      setAskSame(() => true);
      expect(await otherDrive('/dev/sdb', 32e9, bare, now({}))).toBeNull();
      expect(asked).toEqual([['/dev/sdb', 32e9]]);
      // Readable when it was chosen and not at the write: refused, nobody is asked.
      setAskSame(() => { throw new Error('asked'); });
      expect(await otherDrive('/dev/sdb', 32e9, card, now({}))).toMatch(/not the drive you confirmed any more/);
      // Another size is another drive.
      expect(await otherDrive('/dev/sdb', 32e9, bare, now({ size: 64e9 }))).toMatch(/another size/);
    } finally { setAskSame(null); }
  });
  it('another drive under the path is refused, with a reason', async () => {
    const now = (d: Partial<DriveId>) => async () => ({ '/dev/sdb': { ...card, ...d } });
    expect(await otherDrive('/dev/sdb', 32e9, card, now({}))).toBeNull();
    expect(await otherDrive('/dev/sdb', 32e9, card, now({ instance: '13' }))).toMatch(/not the drive you confirmed any more .*taken out and put back.*Nothing was written/);
    expect(await otherDrive('/dev/sdb', 32e9, card, now({ serial: '9' }))).toMatch(/another serial/);
    expect(await otherDrive('/dev/sdb', 32e9, card, async () => ({}))).toMatch(/no longer connected/);
    for (const none of [null, undefined, {}, '/dev/sdb']) expect(await otherDrive('/dev/sdb', 32e9, none, now({}))).toMatch(/not known which drive/);
  });
});

describe('reading it', () => {
  it('from Windows', () => {
    const one = { n: 1, model: 'Generic STORAGE DEVICE USB Device', serial: '000000001206', instance: 'USBSTOR\\DISK&VEN_GENERIC\\000000001206&0', table: 'MBR:1234' };
    expect(parseWindowsDrives(JSON.stringify([one, { ...one, n: 2, serial: '' }]))).toEqual({
      '\\\\.\\physicaldrive1': { model: one.model, serial: one.serial, instance: one.instance, table: one.table },
      '\\\\.\\physicaldrive2': { model: one.model, serial: null, instance: one.instance, table: one.table } });
    expect(Object.keys(parseWindowsDrives(JSON.stringify(one)))).toHaveLength(1);
    for (const bad of ['', 'null', '[null]', 'x']) expect(parseWindowsDrives(bad)).toEqual({});
    expect(plainFact(' \u0000A\u00e9B ')).toBe('AB');
  });
  it('from macOS, whole disks only', () => {
    expect(parseIoMedia(`+-o Generic Media  <class IOMedia, id 0x100000d5e, registered, matched, active>
  {
    "BSD Name" = "disk4"
  }

+-o Untitled 1  <class IOMedia, id 0x100000d60, registered>
  {
    "BSD Name" = "disk4s1"
  }
`)).toEqual({ '/dev/disk4': '0x100000d5e' });
  });
  it('of this computer: every disk has one, the same each time', async () => {
    const drives = (await drivelist.list() as Array<{ device: string; size: number | null }>).filter((d) => d.size && !/loop|zram|ram|sr\d/.test(d.device));
    const a = await readDriveIds(drives);
    console.log(JSON.stringify(Object.values(a).map((x) => ({ ...x, serial: x.serial && '(there)', instance: x.instance && '(there)' }))));
    expect(await readDriveIds(drives)).toEqual(a);
    for (const d of drives) {
      expect(a[d.device].instance, d.device).toBeTruthy();
      expect(await otherDrive(d.device, d.size, a[d.device])).toBeNull();
    }
    if (process.platform === 'win32') for (const x of Object.values(a)) expect(x.table).toMatch(/^(GPT|MBR|RAW):/);
  }, 120000);
  it.runIf(process.platform === 'win32')('the check of a Windows build, in PowerShell itself', async () => {
    const { execFileSync, spawnSync } = await import('node:child_process');
    const { mkdtempSync, rmSync, writeFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { tmpdir } = await import('node:os');
    const drives = await drivelist.list() as Array<{ device: string; size: number | null }>;
    const d = drives.find((x) => /PhysicalDrive\d+$/i.test(x.device) && x.size)!;
    const n = Number(/\d+$/.exec(d.device)![0]);
    const id = (await readDriveIds([d]))[d.device];
    const dir = mkdtempSync(join(tmpdir(), 'same-drive-'));
    const run = (x: DriveId, k = n) => {
      const p = join(dir, 'same-drive.ps1');
      writeFileSync(p, sameDriveScript(k, x));
      const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', p], { encoding: 'utf8' });
      return `${r.status} ${r.stdout.trim()}`;
    };
    try {
      execFileSync('powershell.exe', ['-NoProfile', '-Command', 'exit 0']);
      expect(run(id)).toBe('0 ');
      expect(run({ ...id, instance: "it's another" })).toMatch(/^1 .*another instance/);
      expect(run({ ...id, table: 'GPT:{0}' })).toMatch(/^1 .*another table/);
      expect(run(id, 97)).toMatch(/^1 .*not there any more/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 180000);
});

describe('the restart after an update', () => {
  it('takes only the switches the window needs', () => {
    expect(restartArgs(['/opt/maskrom-studio/maskrom-studio', '--no-sandbox', '--ozone-platform=wayland', '--remote-debugging-port=9222', '--proxy-server=x', '--inspect', '--ozone-platform=x --inspect', 'file.img', '--no-sandbox=1']))
      .toEqual(['--no-sandbox', '--ozone-platform=wayland']);
    expect(restartArgs(['app'])).toEqual([]);
  });
});

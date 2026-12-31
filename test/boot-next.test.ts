import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { BOOTNEXT_FILE, BOOTNEXT_TASK, TWO_WINDOWS_FILE, bootNextCommand, bootNextScript, nextStartExe } from '../src/woa/boot-next';
import { NEXT_START_SHA256 } from '../src/woa/next-start/next-start-exe';
import { INSTALL, NEXT_START } from '../src/woa/stage-scripts';
import { answerFile, DEFAULT_SETUP } from '../src/woa/setup-files';
import { firstBootScript } from '../src/woa/firstboot';
import { tempDir } from './temp';

const account = { user: 'u', password: 'p', computerName: '', locale: 'en-US', keyboard: '', timeZone: '', autoLogonAlways: false };
const ps = bootNextScript();

describe('the new Windows stays the next to start until it is set up', () => {
  it('before the first restart Windows does by itself: the specialize pass, with and without an account', () => {
    for (const skipSetup of [null, account, { ...account, computerName: 'BOARD' }]) {
      const x = answerFile({ ...DEFAULT_SETUP, skipSetup });
      const pass = /<settings pass="specialize">([\s\S]*?)<\/settings>/.exec(x)![1];
      expect(pass).toContain('<component name="Microsoft-Windows-Deployment" processorArchitecture="arm64"');
      expect(pass).toContain(`<Path>${bootNextCommand()}</Path>`);
      expect(pass.includes('<ComputerName>BOARD</ComputerName>')).toBe(skipSetup?.computerName === 'BOARD');
      expect(x.match(/pass="specialize"/g)).toHaveLength(1);
    }
    // Windows takes at most 259 characters there.
    expect(bootNextCommand().length).toBeLessThan(260);
  });
  it('again in every start: the startup task, the first-boot steps, and before the restart they do', () => {
    expect(ps).toContain('/sc onstart /ru SYSTEM');
    const fb = firstBootScript();
    expect(fb).toContain(`Join-Path $Scripts '${BOOTNEXT_FILE}'`);
    expect(fb.indexOf("Invoke-BootNext 'Arm'")).toBeLessThan(fb.indexOf('$done = Invoke-Steps $MachineSteps'));
    expect(fb.indexOf("    Invoke-BootNext 'Once'")).toBeLessThan(fb.indexOf("'shutdown.exe') /r"));
  });
  it('has every value put in, and the watcher starts the script itself', () => {
    expect(ps.match(/\$\{[A-Z_]+\}/g)).toBeNull();
    expect(ps).toContain(`$Self = Join-Path (Join-Path $env:WINDIR 'Setup\\Scripts') '${BOOTNEXT_FILE}'`);
    expect(ps).toContain('-File $Self -Phase Watch"');
  });
  it('is ASCII, for Windows PowerShell reads it without a BOM', () => { expect(ps).toMatch(/^[\x00-\x7f]*$/); });
});

// The firmware's variables of the TaishanPi 4M on 2026-12-30, made up in memory: the script reads and writes them there.
describe.skipIf(process.platform !== 'win32')('woa-bootnext.ps1 on Windows', () => {
  const run = (setup: string, what: string) => {
    const dir = tempDir('bootnext-');
    const a = ps.indexOf('Add-Type -TypeDefinition'), z = ps.indexOf("'@", a) + 2;
    // Its functions only: the variables come from here, and the registry of this user takes the place of the computer's.
    const functions = ps.slice(ps.indexOf("$ErrorActionPreference = 'Stop'"), a) + ps.slice(z, ps.indexOf('$PowerShell = Join-Path'));
    const f = join(dir, 't.ps1');
    mkdirSync(join(dir, 'data', 'Maskrom Studio'), { recursive: true });
    writeFileSync(f, `$Phase = 'Watch'; $env:ProgramData = '${join(dir, 'data')}'
$Note = Join-Path $env:ProgramData 'Maskrom Studio\\${TWO_WINDOWS_FILE}'
Add-Type -TypeDefinition @'
using System.Collections.Generic;
public static class WoaVars {
  public static Dictionary<string, byte[]> V = new Dictionary<string, byte[]>();
  public static byte[] Get(string n) { byte[] b; return V.TryGetValue(n, out b) ? b : null; }
  public static string Here = "11111111-2222-3333-4444-555555555555 c12a7328-f81f-11d2-ba4b-00a0c93ec93b 0 2 34816 532480\\naaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee c12a7328-f81f-11d2-ba4b-00a0c93ec93b 2 1 2048 532480\\n22222222-2222-3333-4444-555555555555 c12a7328-f81f-11d2-ba4b-00a0c93ec93b 1 1 2048 532480\\n";
  public static string Windows = "";
  public static bool HasWindows(int d, int n) { return Windows == d + "." + n; }
  public static bool Free(string n) { return !V.ContainsKey(n); }
  public static string Partitions() { return Here; }
  public static void Set(string n, byte[] d) { if (d == null) V.Remove(n); else V[n] = d; }
}
'@
${functions.replace('RegistryHive]::LocalMachine', 'RegistryHive]::CurrentUser').replace("'SOFTWARE\\Maskrom Studio\\BootNext'", "'SOFTWARE\\Maskrom Studio Test\\BootNext'").replace("Join-Path $env:WINDIR 'Logs\\woa-bootnext.log'", `'${join(dir, 'log')}'`)}
function Entry([int]$n, [string]$name, [string]$guid, [string]$file, [bool]$tag, [string]$object = '9dea862c-5cdd-4e70-acc1-f32b344d4795') {
  $u = [Text.Encoding]::Unicode; $path = $u.GetBytes($file + [char]0)
  $hd = [byte[]](4, 1, 42, 0) + [BitConverter]::GetBytes([uint32]1) + (New-Object byte[] 16) + ([guid]$guid).ToByteArray() + [byte[]](2, 2)
  $fp = [byte[]](4, 4) + [BitConverter]::GetBytes([uint16]($path.Length + 4)) + $path
  $dp = $hd + $fp + [byte[]](0x7f, 0xff, 4, 0)
  $b = [BitConverter]::GetBytes([uint32]1) + [BitConverter]::GetBytes([uint16]$dp.Length) + $u.GetBytes($name + [char]0) + $dp
  if ($tag) { $b += [Text.Encoding]::ASCII.GetBytes('WINDOWS' + [char]0) + (New-Object byte[] 12) + $u.GetBytes("BCDOBJECT={$object}" + [char]0) }
  [WoaVars]::Set(('Boot{0:X4}' -f $n), [byte[]]$b)
}
function Order([int[]]$n) { [WoaVars]::Set('BootOrder', [byte[]]($n | ForEach-Object { [BitConverter]::GetBytes([uint16]$_) })) }
function Next { $n = [WoaVars]::Get('BootNext'); if ($n) { [BitConverter]::ToUInt16($n, 0) } else { 'none' } }
$Mgr = '\\EFI\\Microsoft\\Boot\\bootmgfw.efi'
$Emmc = '11111111-2222-3333-4444-555555555555'; $Nvme = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
[Microsoft.Win32.Registry]::CurrentUser.DeleteSubKeyTree('SOFTWARE\\Maskrom Studio Test', $false)
[WoaVars]::Set('BootCurrent', [byte[]](4, 0))
${setup}
try { ${what} } finally { [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKeyTree('SOFTWARE\\Maskrom Studio Test', $false) }
`);
    const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', f], { encoding: 'utf8' });
    expect(r.stderr).toBe('');
    return r.stdout.trim().split(/\r?\n/);
  };
  const board = `Entry 1 'Windows 11 (eMMC)' $Emmc $Mgr $true; Entry 4 'Windows 11 (NVMe)' $Nvme $Mgr $false
Entry 2 'Armbian (eMMC)' $Emmc '\\EFI\\debian\\grubaa64.efi' $false; Order 1, 2, 4`;

  it('takes the entry of its own partition, wherever it is in the list', () => {
    expect(run(board, 'Set-Next; Next')).toEqual(['True', '4']);
  }, 60_000);
  it('follows Windows, which writes its entry anew under another number', () => {
    expect(run(board, "Set-Next; Entry 7 'Windows Boot Manager' $Nvme $Mgr $true; Order 7, 1, 2, 4; Set-Next; Next; [WoaVars]::Set('Boot0004', $null); Order 7, 1, 2; Set-Next; Next")).toEqual(['True', 'True', '7', 'True', '7']);
  }, 60_000);
  it('takes the tag off an entry of its own that names an object of another BCD, and leaves other entries alone', () => {
    const foreign = "'82ad03c5-f8af-11f1-ae4a-ea898f53fd6a'";
    expect(run(`${board}; Entry 13 'Windows 11 (NVMe)' $Nvme $Mgr $true ${foreign}; Entry 9 'Windows 11 (SD)' '22222222-2222-3333-4444-555555555555' $Mgr $true ${foreign}; Order 13, 9, 1, 2`,
      '$was = [WoaVars]::Get(\'Boot0009\').Length; Set-Next; Next; $e = Read-Entry 13; "$($e.Foreign) $($e.Tagged) $($e.Partition -eq $Nvme) $($e.File -eq $Mgr)"; [WoaVars]::Get(\'Boot0009\').Length -eq $was')).toEqual(['True', '13', 'False False True True', 'True']);
  }, 60_000);
  it('does nothing with one Windows on the board, whatever else is there', () => {
    expect(run("Entry 4 'Windows 11' $Nvme $Mgr $true; Entry 2 'Armbian (eMMC)' $Emmc '\\EFI\\debian\\grubaa64.efi' $false; Order 4, 2", 'Set-Next; Next')).toEqual(['False', 'none']);
  }, 60_000);
  it('does not count a Windows whose partition is gone, but counts all when no disk can be asked', () => {
    const twice = "Entry 4 'Windows 11' $Nvme $Mgr $true; Entry 10 'Windows 11 (NVMe)' '157dca85-a757-44e9-a45f-435d8ab1baaa' $Mgr $false; Order 4, 10";
    expect(run(twice, 'Set-Next; Next')).toEqual(['False', 'none']);
    expect(run(`${twice}; [WoaVars]::Here = ''`, 'Set-Next; Next')).toEqual(['True', '4']);
  }, 60_000);
  it('the disks of this computer give their partitions', () => {
    const a = ps.indexOf('Add-Type -TypeDefinition'), f = join(tempDir('bootnext-'), 'p.ps1');
    writeFileSync(f, `${ps.slice(a, ps.indexOf("'@", a) + 2)}\n$p = [WoaVars]::Partitions() -split '\\n' | ForEach-Object { ($_ -split ' ')[0] }\n$c = (Get-Partition -DriveLetter C).Guid\nif (-not $c) { 'mbr' } else { $p -contains $c.Trim('{}') }\n`);
    expect(spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', f], { encoding: 'utf8' }).stdout.trim()).toMatch(/^(True|mbr)$/);
  }, 60_000);
  it('looks whether the setup is done, and keeps the names for the last window', () => {
    expect(run(board, "(Test-Finished) -is [bool]; Save-Names; Get-Value $Key 'Others'; \"[$(Get-Value $Key 'Default')]\"")).toEqual(['True', 'Windows 11 (eMMC)', '[]']);
    // Nothing but Windows to start: the other one is the default.
    expect(run("Entry 1 'Windows 11 (eMMC)' $Emmc $Mgr $true; Entry 4 'Windows 11 (NVMe)' $Nvme $Mgr $false; Order 1, 4", "Save-Names; Get-Value $Key 'Own'; Get-Value $Key 'Default'")).toEqual(['Windows 11 (NVMe)', 'Windows 11 (eMMC)']);
  }, 60_000);
  // The TaishanPi 4M on 2026-12-31: at its first start the new Windows wrote the other one's entry (Boot000B, with
  // {bootmgr} as its tag) anew for its own partition, before the specialize pass. The other one had none until the
  // firmware's next start; Boot000A is left over from an install that is gone.
  const taken = `Entry 11 'Windows Boot Manager' $Nvme $Mgr $true; Entry 14 'Windows 11 (NVMe)' $Nvme $Mgr $false
Entry 10 'Windows 11 (NVMe)' '157dca85-a757-44e9-a45f-435d8ab1baaa' $Mgr $false; Entry 5 'Armbian (eMMC)' $Emmc '\\EFI\\debian\\grubaa64.efi' $false; Order 11, 5, 10, 14; [WoaVars]::Set('BootCurrent', [byte[]](14, 0))`;
  // With the bytes of $Nvme as woa-next.exe says them.
  const note = `Set-Content -LiteralPath $Note -Value 'another Windows was on this board when this one was installed', 'the EFI partition: number 1, id AAAAAAAABBBBCCCCDDDDEEEEEEEEEEEE'`;
  it('knows of the other Windows from the install when the new one has taken its entry over', () => {
    expect(run(`${taken}; ${note}`, "Set-Next; Next; Get-Value $Key 'Two'")).toEqual(['True', '11', 'the install saw it']);
    // Without a note: from the other one's boot files, when its disk answers.
    expect(run(`${taken}; [WoaVars]::Windows = '0.2'`, "Set-Next; Next; Get-Value $Key 'Two'")).toEqual(['True', '11', 'its boot files are on disk 0']);
    // Neither: one Windows.
    expect(run(taken, 'Set-Next; Next')).toEqual(['False', 'none']);
    // What was once seen holds, whatever becomes of the entries: the firmware makes the other one's again, Windows writes its own under a new number.
    expect(run(`${taken}; ${note}`, `[void](Set-Next); Remove-Item $Note; [WoaVars]::Set('Boot000B', $null); Entry 13 'Windows Boot Manager' $Nvme $Mgr $true; Entry 7 'Windows 11 (eMMC)' $Emmc $Mgr $false; Order 7, 14, 13; Set-Next; Next`)).toEqual(['True', '13']);
  }, 120_000);
  it('knows its own partition from the install, not from an entry that Windows has written anew', () => {
    // The entry the firmware started now belongs to the other Windows.
    expect(run(`${board}; ${note}; [WoaVars]::Set('BootCurrent', [byte[]](1, 0))`, 'Set-Next; Next; Get-OwnPartition')).toEqual(['True', '4', 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee']);
  }, 60_000);
  it('makes an entry for this Windows when there is none, last in the order', () => {
    expect(run(`Entry 1 'Windows 11 (eMMC)' $Emmc $Mgr $true; Entry 0 'not in the order' $Emmc 'x' $false; Order 1; ${note}`,
      'Set-Next; Next; (Read-Order) -join " "; $e = Read-Entry 2; "$($e.Partition -eq $Nvme) $($e.File -eq $Mgr) $($e.Active) $($e.Foreign) $($e.Tagged)"; ([WoaVars]::Get("Boot0002")).Length')).toEqual(['True', '2', '1 2', 'True True True False False', '164']);
  }, 60_000);
  it('says in the log what it does, also when that is nothing', () => {
    const log = "; Get-Content $LogFile";
    expect(run(`${taken}; ${note}`, `[void](Set-Next)${log}`).join('\n')).toMatch(/the next start is Boot000B .*another Windows is on this board: the install saw it; entries of others: none/);
    expect(run("Entry 4 'Windows 11' $Nvme $Mgr $true; Order 4", `[void](Set-Next)${log}`).join('\n')).toMatch(/nothing to do: no other Windows on this board/);
  }, 60_000);
  it('the last window says that there is another Windows although its entry is gone', () => {
    expect(run(`${taken}; ${note}`, "Save-Names; Get-Value $Key 'Others'; \"[$(Get-Value $Key 'Default')]\"")).toEqual(['not named', '[]']);
    // Seen in one start, gone in the next.
    expect(run(`${board}; ${note}`, "Save-Names; [WoaVars]::Set('Boot0001', $null); Order 2, 4; Save-Names; Get-Value $Key 'Others'")).toEqual(['Windows 11 (eMMC)']);
  }, 120_000);
  it('takes back only its own at the end', () => {
    expect(run(board, "[void](Set-Next); Stop-Watching 'x'; Next; [WoaVars]::Set('BootNext', [byte[]](2, 0)); Stop-Watching 'x'; Next")).toEqual(['none', '2']);
  }, 60_000);
  it('its firmware calls compile, and it ends well where there is no such firmware', () => {
    const f = join(tempDir('bootnext-'), BOOTNEXT_FILE);
    writeFileSync(f, ps);
    const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', f], { encoding: 'utf8' });
    expect([r.status, r.stderr]).toEqual([0, '']);
  }, 60_000);
});

// The whole way, with the task it registers: on a computer of CI only, for it writes into Windows' folder. The
// firmware's variables are files here, which its processes share; "finished" is a file, too.
describe.skipIf(process.platform !== 'win32' || !process.env.CI)('woa-bootnext.ps1 and its task', () => {
  it('watches after Arm and after a start, and takes BootNext and the task away at the end', async () => {
    const dir = join(process.env.SystemDrive + '\\', 'woa-vars'), self = join(process.env.WINDIR!, 'Setup', 'Scripts', BOOTNEXT_FILE), log = join(process.env.WINDIR!, 'Logs', 'woa-bootnext.log');
    rmSync(dir, { recursive: true, force: true }); mkdirSync(dir); mkdirSync(join(process.env.WINDIR!, 'Setup', 'Scripts'), { recursive: true }); rmSync(log, { force: true });
    const a = ps.indexOf('Add-Type -TypeDefinition'), z = ps.indexOf("'@", a) + 2, f = ps.indexOf('function Test-Finished {'), g = ps.indexOf('\n}\n', f) + 3;
    spawnSync('reg.exe', ['delete', 'HKLM\\SOFTWARE\\Maskrom Studio\\BootNext', '/f', '/reg:64']);
    writeFileSync(self, `${ps.slice(0, a)}Add-Type -TypeDefinition @'
using System.IO;
public static class WoaVars {
  static string P(string n) { return @"${dir}\\" + n; }
  public static void Privilege() { }
  public static string Partitions() { return ""; }
  public static bool HasWindows(int d, int n) { return false; }
  public static bool Free(string n) { return Get(n) == null; }
  public static byte[] Get(string n) { return File.Exists(P(n)) ? File.ReadAllBytes(P(n)) : null; }
  public static void Set(string n, byte[] d) { if (d == null) File.Delete(P(n)); else File.WriteAllBytes(P(n), d); }
}
'@${ps.slice(z, f)}function Test-Finished { return (Test-Path '${dir}\\finished') }
${ps.slice(g)}`);
    const entry = (guid: number, name: string) => {
      const u = (s: string) => Buffer.from(`${s}\0`, 'utf16le'), path = u('\\EFI\\Microsoft\\Boot\\bootmgfw.efi');
      const dp = Buffer.concat([Buffer.from([4, 1, 42, 0]), Buffer.alloc(20), Buffer.alloc(16, guid), Buffer.from([2, 2, 4, 4, path.length + 4, 0]), path, Buffer.from([0x7f, 0xff, 4, 0])]);
      return Buffer.concat([Buffer.from([1, 0, 0, 0, dp.length, 0]), u(name), dp]);
    };
    // No entry of the other Windows, as in the specialize pass: only the install's note.
    const data = join(process.env.ProgramData!, 'Maskrom Studio'), noted = join(data, TWO_WINDOWS_FILE);
    mkdirSync(data, { recursive: true }); writeFileSync(noted, `another Windows was on this board when this one was installed\r\nthe EFI partition: number 1, id ${'AA'.repeat(16)}\r\n`);
    writeFileSync(join(dir, 'Boot0004'), entry(0xaa, 'Windows 11 (NVMe)'));
    writeFileSync(join(dir, 'BootOrder'), Buffer.from([4, 0])); writeFileSync(join(dir, 'BootCurrent'), Buffer.from([4, 0]));
    const next = join(dir, 'BootNext'), task = (...x: string[]) => spawnSync('schtasks.exe', [...x, '/tn', BOOTNEXT_TASK], { encoding: 'utf8' });
    const until = async (what: string, ok: () => boolean) => { for (let i = 0; i < 60; i++) { if (ok()) return; await new Promise((r) => { setTimeout(r, 1000); }); } throw new Error(`not within a minute: ${what}. ${existsSync(log) ? readFileSync(log, 'utf8') : 'no log'}`); };
    const watchers = "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*woa-bootnext.ps1 -Phase Watch*' -and $_.ProcessId -ne $PID }";
    const shell = (c: string) => spawnSync('powershell.exe', ['-NoProfile', '-Command', c], { encoding: 'utf8' }).stdout.trim();
    try {
      expect(spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', self, '-Phase', 'Arm']).status).toBe(0);
      await until('BootNext, by Arm', () => existsSync(next));
      expect([...readFileSync(next)]).toEqual([4, 0]);
      expect(task('/query', '/xml').stdout).toContain(`\\Setup\\Scripts\\${BOOTNEXT_FILE} -Phase Watch`);
      // The process Arm leaves behind sets it again.
      rmSync(next); await until('BootNext again, after Arm', () => existsSync(next));
      // A new start of Windows: only the task.
      shell(`${watchers} | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`);
      rmSync(next); expect(task('/run').status).toBe(0); await until('BootNext again, by the task', () => existsSync(next));
      writeFileSync(join(dir, 'finished'), ''); await until('BootNext gone at the end', () => !existsSync(next)); await until('the task gone', () => task('/query').status !== 0);
      expect(readFileSync(log, 'utf8')).toContain('the first setup is done: the board starts its default system again');
    } finally {
      shell(`${watchers} | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`); task('/delete', '/f');
      shell("[Microsoft.Win32.Registry]::LocalMachine.DeleteSubKeyTree('SOFTWARE\\Maskrom Studio\\BootNext', $false)");
      rmSync(dir, { recursive: true, force: true }); rmSync(self, { force: true }); rmSync(noted, { force: true });
    }
  }, 300_000);
});

describe('the install sets it, too', () => {
  it('after the boot files, for its own entry, and says the name either way', () => {
    const step = INSTALL.indexOf(NEXT_START);
    expect(step).toBeGreaterThan(INSTALL.indexOf('ren S:\\EFI.new EFI'));
    expect(NEXT_START).toContain('start "" /b cmd /d /c "%STAGE%\\woa-next.exe S: > X:\\woa-stage\\next.txt 2>&1');
    // bcdedit takes the other Windows' EFI partition for the system's.
    expect(NEXT_START).not.toMatch(/bcdedit|goto :faillog|exit/);
    // Nowhere in the install: bcdedit without a store of its own writes into whatever it takes for the system's.
    expect([...INSTALL.matchAll(/^.*\bbcdedit\b.*$/gm)].map((x) => x[0]).filter((x) => !/^\s*rem /.test(x) && !/bcdedit \/store /.test(x))).toEqual([]);
    // One Windows: nothing of it.
    // What woa-bootnext.ps1 cannot see for itself, also when the program failed.
    expect(NEXT_START).toContain(`set "NOTE=W:\\ProgramData\\Maskrom Studio\\${TWO_WINDOWS_FILE}"\n> "%NOTE%" echo another Windows was on this board`);
    expect(NEXT_START).toMatch(/if not defined OTHER goto :nextdone\n[\s\S]*woa-next/);
    expect(INSTALL.split('This board has another Windows too.')).toHaveLength(4);
    expect(INSTALL.split('  echo   !NAME!')).toHaveLength(3);
    expect(INSTALL).toContain(`copy /y "%STAGE%\\${BOOTNEXT_FILE}" W:\\Windows\\Setup\\Scripts\\${BOOTNEXT_FILE}`);
  });
});

describe('woa-next.exe', () => {
  it('is on the staging volume, an ARM64 program', () => {
    const exe = nextStartExe(), at = exe[60] | (exe[61] << 8);
    expect(createHash('sha256').update(exe).digest('hex')).toBe(NEXT_START_SHA256);
    expect([exe[0], exe[1], exe[at], exe[at + 1], exe[at + 4], exe[at + 5]]).toEqual([0x4d, 0x5a, 0x50, 0x45, 0x64, 0xaa]);
  });
  const dir = tempDir('next-'), host = join(dir, 'host');
  const built = process.platform !== 'win32' && spawnSync('gcc', ['-fshort-wchar', '-Wall', '-Wno-pointer-sign', '-o', host, join(__dirname, 'next-start-host.c')], { encoding: 'utf8' });
  const run = (failAt: number, scene: string) => {
    const r = spawnSync(host, [String(failAt), scene], { encoding: 'utf8' });
    const [before, after] = r.stdout.split('--\n'), [code, ...rest] = after.split('\n');
    return { before, after: rest.join('\n'), code, said: r.stderr };
  };
  describe.skipIf(!built || !!built.error)('with a firmware in memory', () => {
    it('is built', () => expect(built && built.stderr).toBe(''));
    it('writes an entry of its own, last in the order, and starts it next; the others stay as they were', () => {
      const r = run(0, 'plain'), lines = (s: string) => s.trim().split('\n');
      expect(r.code).toBe('exit 0');
      expect(lines(r.after)).toEqual(expect.arrayContaining(lines(r.before).filter((x) => /^\d/.test(x))));
      expect(r.after).toMatch(/^0003:\d+:01000000.*aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa0202/m);
      // No optional data: nothing that names an object of a BCD.
      expect(r.after).toMatch(/^0003:.*7fff0400$/m);
      expect(r.after).toMatch(/order 0004 0001 0002 0003\nnext 0003/);
    });
    it('writes an entry of its own partition without a tag that names an object of another BCD', () => {
      const r = run(0, 'foreign');
      expect(r.before).toMatch(/^0005:.*57494e444f5753/m);
      expect(r.after).toMatch(/^0005:164:01000000.*7fff0400$/m);
      expect(r.after).toMatch(/order 0004 0001 0005 0002\nnext 0005/);
      expect(r.after.split('\n').filter((x) => /^000[0124]/.test(x))).toEqual(r.before.split('\n').filter((x) => /^000[0124]/.test(x)));
    });
    it('takes the entry the firmware keeps when there are several', () => expect(run(0, 'twice').after).toMatch(/order 0004 0001 0005 0006 0002\nnext 0006/));
    for (const at of [1, 2, 3]) it(`leaves the variables as they were when write ${at} fails`, () => {
      for (const scene of at < 3 ? ['plain', 'next', 'foreign'] : ['plain', 'next']) {
        const r = run(at, scene);
        expect(r.code).toBe('exit 1');
        expect(r.after).toBe(r.before);
        expect(r.said).toMatch(/failed, error 1117/);
      }
    });
  });
});

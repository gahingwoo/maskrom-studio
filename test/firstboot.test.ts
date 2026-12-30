import { describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FIRSTBOOT_FILE, FIRSTBOOT_RUN_VALUE, FIRSTBOOT_TASK, MACHINE_STEPS, SCRIPT_STEPS, WIFI_FIRMWARE_FILE, firstBootRunLine, firstBootScript, firstLogonCommand } from '../src/woa/firstboot';
import { FIRSTBOOT_PS1, FIRSTBOOT_VERSION } from '../src/woa/firstboot-script';
import { answerFile, firstLogonUnattendXml, setupComplete, unattendXml, type Account, type SetupOptions } from '../src/woa/setup-files';
import { desktopToolsScript } from '../src/woa/desktop-tools';
import { CONFIGURE } from '../src/woa/stage-scripts';
import { RECOMMENDED_TRIM } from '../src/woa/trim';
import { tempDir } from './temp';

const ps1 = readFileSync('src/woa/firstboot/woa-firstboot.ps1', 'utf8').replace(/\r\n/g, '\n');
const account: Account = { user: 'woo', password: 'pw', computerName: '', locale: '', keyboard: '', timeZone: '', autoLogonAlways: true };
const everything: SetupOptions = { skipSetup: account, ssh: true, sshKey: '', trim: RECOMMENDED_TRIM, rkTools: true, charsiuDesktop: true, osSetupPending: true, growWindows: true };

describe('woa-firstboot.ps1', () => {
  it('is the .ps1 next to it (run node scripts/sync-firstboot.mjs after changing it)', () => {
    expect(FIRSTBOOT_PS1).toBe(ps1);
    expect(firstBootScript()).toBe(ps1);
    expect(Number(/^\$FbVersion = (\d+)/m.exec(ps1)![1])).toBe(FIRSTBOOT_VERSION);
  });
  it('is ASCII, for Windows PowerShell 5.1 without a BOM, with no en or em dashes', () => {
    expect(/[^\x00-\x7f]/.test(ps1)).toBe(false);
  });
  it('knows the same machine steps, in the same order, as SetupComplete.cmd has sections for', () => {
    const block = ps1.slice(ps1.indexOf('$MachineSteps = [ordered]@{'), ps1.indexOf('$UserSteps = [ordered]@{'));
    const keys = [...block.matchAll(/^ {4}'([a-z0-9-]+)' = @\{/gm)].map((m) => m[1]);
    expect(keys).toEqual([...MACHINE_STEPS]);
    const sc = setupComplete(everything);
    const sections = [...sc.matchAll(/^:step_([a-z0-9-]+)$/gm)].map((m) => m[1]);
    expect(sections).toEqual(MACHINE_STEPS.filter((n) => !(SCRIPT_STEPS as readonly string[]).includes(n)));
    for (const n of SCRIPT_STEPS) expect(block).toMatch(new RegExp(`'${n}' = @\\{\\n {8}Timeout = \\d+\\n {8}Always = \\$true`));
    // The script reads them with the same pattern.
    expect(ps1).toContain("'^:step_([a-z0-9-]+)\\s*$'");
  });
  it('tries a step at most 3 times, records each step, and restarts Windows only for the firmware', () => {
    expect(ps1).toMatch(/^\$MaxAttempts = 3$/m);
    expect(ps1).toContain("$MachineKey = 'HKLM\\SOFTWARE\\Maskrom Studio\\FirstBoot'");
    expect(ps1).toContain("$UserKey = 'HKCU\\Software\\Maskrom Studio\\FirstBoot'");
    for (const v of ['State', 'Attempts', 'Time', 'Detail']) expect(ps1).toContain(`Set-RegValue $k '${v}'`);
    expect(ps1).toContain("$MainLog = Join-Path $env:WINDIR 'Logs\\woa-firstboot.log'");
    expect(ps1).not.toMatch(/Restart-Computer|Stop-Computer|restart-device/i);
    // One shutdown.exe call, in the firmware restart.
    expect(ps1.match(/& \(Join-Path \$Sys 'shutdown\.exe'\)/g)).toHaveLength(1);
    const fn = ps1.slice(ps1.indexOf('function Invoke-FirmwareRestart'), ps1.indexOf('# Phases'));
    expect(fn).toContain("'shutdown.exe')");
    // Every step runs with a time limit.
    const steps = ps1.slice(ps1.indexOf('$MachineSteps = [ordered]@{'), ps1.indexOf('# One pass over a set of steps'));
    expect(steps.match(/^ {4}'[a-z0-9-]+' = @\{\n {8}Timeout = \d+$/gm)!.length).toBe(MACHINE_STEPS.length + 2);
  });
  it('goes on with the firmware downloads after 3 attempts, also when a network is connected', () => {
    expect(ps1).toMatch(/^\$MaxNetworkAttempts = 30$/m);
    expect(ps1.match(/^ {8}Max = \$MaxNetworkAttempts$/gm)).toHaveLength(2);
    expect(ps1).toContain('Microsoft-Windows-NetworkProfile/Operational');
    expect(ps1).toContain('EventID=10000');
  });
  it('checks before it runs, and a finished step is never run again', () => {
    const pass = ps1.slice(ps1.indexOf('function Invoke-Steps'), ps1.indexOf('# The task, the Run value'));
    const at = (s: string) => { const i = pass.indexOf(s); expect(i).toBeGreaterThan(0); return i; };
    expect(at('(& $st.Check)')).toBeLessThan(at('if (Test-Final $s.State) { continue }'));
    expect(at('if (Test-Final $s.State) { continue }')).toBeLessThan(at('$s.Attempts -ge $max'));
    expect(at('$s.Attempts -ge $max')).toBeLessThan(at('$n = $s.Attempts + 1'));
  });
  it('registers a SYSTEM task for every start and sign-in, and deletes it and the Run value at the end', () => {
    expect(ps1).toContain(`$TaskName = '${FIRSTBOOT_TASK}'`);
    expect(ps1).toContain(`$RunValue = '${FIRSTBOOT_RUN_VALUE}'`);
    expect(ps1).toContain('<BootTrigger>');
    expect(ps1).toContain('<LogonTrigger>');
    expect(ps1).toContain('<UserId>S-1-5-18</UserId>');
    expect(ps1).toContain('-Phase Machine -From task');
    expect(ps1).toContain("& (Join-Path $Sys 'schtasks.exe') /delete /f /tn $TaskName");
    expect(ps1).toContain('Remove-RegValue $RunKey $RunValue');
  });
  // Windows PowerShell is x86 on Windows 10 on Arm (TaishanPi 3M, 2026-11-29): no relaunch can make it
  // native, so the script names the native Program Files, System32 and registry view itself.
  it('uses native paths and the 64-bit registry view, whatever PowerShell it runs in', () => {
    expect(ps1).toContain('$PF = if ($env:ProgramW6432) { $env:ProgramW6432 } else { $env:ProgramFiles }');
    expect(ps1).toContain("$Sys = if ($Wow) { Join-Path $env:WINDIR 'Sysnative' } else { Join-Path $env:WINDIR 'System32' }");
    expect(ps1).toContain('[Microsoft.Win32.RegistryView]::Registry64');
    const body = ps1.slice(ps1.indexOf('$FbVersion = '));
    expect(body).not.toMatch(/HKLM:|HKCU:|Get-ItemProperty|New-ItemProperty|\$env:ProgramFiles\b|Sysnative\\WindowsPowerShell/);
    expect(body).not.toMatch(/& schtasks\.exe|& taskkill\.exe/);
  });
  // Windows skips a Run or RunOnce command longer than 260 characters without a word (Microsoft's
  // "Run and RunOnce Registry Keys"): the TaishanPi's 275 to 323 character RunOnce values never ran.
  it('the Run value is well under 260 characters, %WINDIR% expanded', () => {
    const v = /\/d "([^"]+)"/.exec(firstBootRunLine())![1].replace(/%%/g, '%');
    expect(v.replace(/%WINDIR%/g, 'C:\\Windows').length).toBeLessThan(230);
  });
  it('writes the same Run value the install script writes', () => {
    const offline = /\/d "([^"]+)"/.exec(firstBootRunLine())![1].replace(/%%/g, '%');
    expect(ps1).toContain(`$cmd = '${offline}'`);
  });
  it('parses in PowerShell where pwsh is installed', () => {
    const has = spawnSync('pwsh', ['-v']);
    if (has.error || has.status !== 0) return;
    const f = join(tempDir('firstboot-'), FIRSTBOOT_FILE);
    writeFileSync(f, ps1);
    const r = spawnSync('pwsh', ['-NoProfile', '-Command', `$e=$null; [System.Management.Automation.Language.Parser]::ParseFile('${f}', [ref]$null, [ref]$e) | Out-Null; $e.Count`], { encoding: 'utf8' });
    expect(r.stdout.trim()).toBe('0');
  });
});

describe('SetupComplete.cmd as the step library', () => {
  const sc = setupComplete(everything);
  it('each section ends, so one step never runs into the next', () => {
    const parts = sc.split(/\n(?=:step_)/).slice(1);
    expect(parts.length).toBe(MACHINE_STEPS.length - SCRIPT_STEPS.length);
    for (const p of parts) expect(p.trimEnd().endsWith('exit /b 0')).toBe(true);
    expect(sc).toContain('goto :step_%~2');
    expect(sc).toContain('set LOG=%WINDIR%\\Logs\\woa-firstboot.log');
  });
  it('has the phase entry the answer file and the Run value use', () => {
    expect(sc).toContain(`-File "%WINDIR%\\Setup\\Scripts\\${FIRSTBOOT_FILE}" -Phase %~2 -From %~3`);
    expect(firstLogonCommand()).toContain('SetupComplete.cmd phase Kick FirstLogonCommands');
  });
  it('leaves out the steps that were not chosen', () => {
    const s = setupComplete({ skipSetup: null, ssh: false, sshKey: '' });
    expect([...s.matchAll(/^:step_([a-z0-9-]+)$/gm)].map((m) => m[1])).toEqual(['timesync', 'browser-gpu', 'desktop-tools', 'unattend']);
  });
  it('keeps Chrome\'s installer until Chrome is there, so a failed install is tried again', () => {
    const sec = sc.slice(sc.indexOf(':step_chrome'), sc.indexOf(':step_rk3576-tools'));
    expect(sec).toContain('if exist "%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe" del /f /q "%CHROME%"');
    expect(sec).not.toMatch(/^ {2}del /m);
  });
});

describe('the desktop folder', () => {
  // The script made none beside the program Rockchip Tools and ended with 0; the step wanted the folder and used up its attempts.
  it('is not asked for where the script does not make it', () => {
    const step = ps1.slice(ps1.indexOf("    'desktop-tools' = @{"), ps1.indexOf("    'autologon' = @{"));
    expect(step).toMatch(/Needs = \{ .*woa-desktop-tools\.ps1'\)\) -and -not \(Test-Path \(Join-Path \$env:ProgramFiles 'Rockchip Tools\\app\.json'\)\) \}/);
    const script = desktopToolsScript();
    expect(script).toContain("$Rk = Join-Path $env:ProgramFiles 'Rockchip Tools'");
    expect(script).toMatch(/if \(Test-Path \(Join-Path \$Rk 'app\.json'\)\) \{ [^}]*exit 0 \}/);
  });
});

describe('Wi-Fi firmware and Bluetooth patchram', () => {
  const step = ps1.slice(ps1.indexOf("    'wifi-firmware' = @{"), ps1.indexOf("    'setup-pending' = @{"));
  it('the install script copies the package\'s firmware fetcher, and the script runs it for the board\'s chip', () => {
    expect(CONFIGURE).toContain(`for /d %%d in ("%STAGE%\\rk3576-drivers\\bcmwl*") do if exist "%%d\\install-firmware.ps1" copy /y "%%d\\install-firmware.ps1" W:\\Windows\\Setup\\Scripts\\${WIFI_FIRMWARE_FILE}`);
    expect(CONFIGURE).toContain(`if exist "%STAGE%\\rk3576-drivers\\install-firmware.ps1" copy /y "%STAGE%\\rk3576-drivers\\install-firmware.ps1" W:\\Windows\\Setup\\Scripts\\${WIFI_FIRMWARE_FILE}`);
    expect(CONFIGURE.indexOf(WIFI_FIRMWARE_FILE)).toBeGreaterThan(CONFIGURE.indexOf('mkdir W:\\Windows\\Setup\\Scripts'));
    expect(ps1).toContain(`$FwScript = Join-Path $Scripts '${WIFI_FIRMWARE_FILE}'`);
    expect(ps1).toContain("-Pattern '^wifi_chip=(\\d+)'");
    expect(ps1).toContain("$BoardChips = @{ tspi3m = '43456'; cm5io = '43752'; tspi1m = '43430' }");
    expect(step).toContain('-File `"$FwScript`" -Chip $(Get-WifiChip)');
    // Never counted while there is no network.
    expect(step).toContain("Ready = { Test-FirmwareSource @('raw.githubusercontent.com', 'cdn.jsdelivr.net') 'brcm'");
    // A stick with the files is enough, and so is the second server when GitHub's name does not resolve.
    expect(ps1.slice(ps1.indexOf('function Test-FirmwareSource'))).toContain("return 'no network yet'");
    // After timesync: the download is TLS, which needs the clock.
    expect(MACHINE_STEPS.indexOf('wifi-firmware')).toBe(MACHINE_STEPS.indexOf('timesync') + 1);
  });

  it('runs for a Broadcom Wi-Fi driver or for bcm4345bt, one step for both', () => {
    expect(ps1).toContain("-Filter 'bcmwl*'");
    expect(ps1).toContain("-Filter 'bcm4345bt*'");
    expect(step).toContain('Needs = { (Test-Path -LiteralPath $FwScript) -and (@(Get-FirmwareFiles).Count -gt 0) }');
    expect(ps1.match(/'wifi-firmware' = @\{/g)).toHaveLength(1);
    // The patchram for the board's chip, only when the script fetches it (woa-rk3576 63d1afc and later).
    expect(ps1).toContain("'43430' = 'BCM43430A1.hcd' }[$c]");
    expect(ps1).toContain('Select-String -LiteralPath $FwScript -Pattern $hcd -SimpleMatch -Quiet');
  });

  it('is done without running anything when every file is there with a SHA-256 the script pins', () => {
    expect(step).toContain('Check = { Test-FirmwareFiles }');
    const t = ps1.slice(ps1.indexOf('function Test-FirmwareFiles'), ps1.indexOf('# The machine steps of this install'));
    expect(t).toContain("if ($want.Count -eq 0) { return $false }");
    expect(t).toContain("-Pattern \"'([0-9A-Fa-f]{64})'\" -AllMatches");
    expect(t).toContain('Get-FileHash -Algorithm SHA256 -LiteralPath $p');
    expect(t).toContain('$pinned -notcontains $h.Hash');
    // The native System32 (Sysnative under WOW64 on Windows 10 on Arm).
    expect(t).toContain('$p = Join-Path $Sys "drivers\\brcm\\$n"');
    expect(ps1).toContain("$repo = Join-Path $Sys 'DriverStore\\FileRepository'");
  });
});

describe('Charsiu Desktop', () => {
  const step = (from: string) => { const s = ps1.slice(ps1.indexOf(from)); const i = s.indexOf("    'charsiu-desktop' = @{"); return s.slice(i, s.indexOf('\n    }', i)); };
  const machine = step('$MachineSteps = [ordered]@{');
  const user = step('$UserSteps = [ordered]@{');
  it('is a step of SYSTEM when its setup is for the whole computer, else one of the first user, never both', () => {
    expect(ps1).toContain("($_ -ne 'charsiu-desktop' -or (Test-CharsiuMachine))");
    expect(user).toContain('-and -not (Test-CharsiuMachine) }');
    for (const s of [machine, user]) {
      expect(s).toContain("Check = { Test-UninstallEntry 'Charsiu' }");
      expect(s).toContain('Act = $CharsiuAct');
    }
  });
  it('never holds up Windows setup, and waits for a network only where WebView2 is missing', () => {
    expect(machine).toContain("if ($From -eq 'SetupComplete' -or (Test-SetupRunning)) { 'once Windows setup has finished' }");
    expect(machine).toContain("{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}' 'pv') { $null }");
    expect(machine).toContain("else { Test-FirmwareSource @('go.microsoft.com') '' @() }");
  });
});

describe('the one restart for the firmware', () => {
  const fn = ps1.slice(ps1.indexOf('function Invoke-FirmwareRestart'), ps1.indexOf('# Phases'));
  const at = (s: string, i = fn) => { const n = i.indexOf(s); expect(n).toBeGreaterThanOrEqual(0); return n; };
  const step = ps1.slice(ps1.indexOf("    'wifi-firmware' = @{"), ps1.indexOf("    'setup-pending' = @{"));
  it('the wifi-firmware step asks for it only when it placed the files, in a key gone at the next start', () => {
    expect(ps1).toContain("$PendingKey = 'HKLM\\SOFTWARE\\Maskrom Studio\\FirmwareRestartPending'");
    expect(ps1).toContain('[Microsoft.Win32.RegistryOptions]::Volatile');
    expect(at('$new = Test-FirmwareFiles', step)).toBeLessThan(at('New-VolatileKey $PendingKey', step));
    expect(step).toContain('if ($new -and -not (New-VolatileKey $PendingKey))');
    // Only the two firmware steps create it, each only when it placed new files; the Requested value is written into the key that is there.
    expect(ps1.match(/New-VolatileKey \$PendingKey/g)).toHaveLength(2);
    expect(ps1.match(/if \(\$new -and -not \(New-VolatileKey \$PendingKey\)\)/g)).toHaveLength(2);
    expect(ps1).not.toMatch(/Set-RegValue \$PendingKey/);
    expect(fn).toContain('$k = Open-Reg $PendingKey $true');
  });
  it('the driver-firmware step runs each package firmware script until it succeeded once, and logs each', () => {
    const d = ps1.slice(ps1.indexOf("'driver-firmware' = @{"), ps1.indexOf("'setup-pending' = @{"));
    expect(d).toContain('Always = $true');
    expect(d).toContain('Invoke-Bounded $Native.ps "-NoProfile -ExecutionPolicy Bypass -File `"$($f.Path)`""');
    expect(d).toContain('Log "  $($f.Dir): $($f.File) ($($f.What)) exit $rc"');
    expect(d).toContain('if ($rc -eq 0) {');
    expect(at('if ($rc -eq 0) {', d)).toBeLessThan(at('Set-Content -LiteralPath $f.Done', d));
    expect(ps1).toContain("$FwDir = Join-Path $Scripts 'woa-firmware'");
    expect(ps1).toContain("Join-Path $FwDir 'scripts.tsv'");
  });
  it('never during Windows setup, never twice, and only while a restart is pending', () => {
    expect(at("if (-not (Test-RegKey $PendingKey)) { return }")).toBeLessThan(at("if ($From -eq 'SetupComplete')"));
    expect(fn).toContain("if ($null -ne (Get-RegValue $PendingKey 'Requested')) { return }");
    expect(ps1).toContain("foreach ($v in @('SystemSetupInProgress', 'OOBEInProgress'))");
    expect(at("if ($From -eq 'SetupComplete')")).toBeLessThan(at('shutdown.exe'));
    expect(at('if (Test-SetupRunning) {')).toBeLessThan(at('shutdown.exe'));
    // The once-ever record is written before shutdown.exe runs, and checked before it.
    expect(at("$before = Get-RegValue $MachineKey 'FirmwareRestart'")).toBeLessThan(at("Set-RegValue $MachineKey 'FirmwareRestart'"));
    expect(at("Set-RegValue $MachineKey 'FirmwareRestart'")).toBeLessThan(at("& (Join-Path $Sys 'shutdown.exe')"));
    // Every way out without a restart drops the pending key, so the user steps do not wait on it.
    expect(fn.match(/Remove-RegKey \$PendingKey/g)).toHaveLength(3);
  });
  it('gives a signed-in user a minute and sets up automatic sign-in first', () => {
    expect(fn).toContain('$delay = 60');
    expect(fn).toContain('/r /t $delay /d p:4:1 /c $msg');
    expect(at("Invoke-Steps $MachineSteps $MachineKey @('autologon')")).toBeLessThan(at("& (Join-Path $Sys 'shutdown.exe')"));
    expect(at("'*woa-charsiu.ps1*'")).toBeLessThan(at("& (Join-Path $Sys 'shutdown.exe')"));
    // Every wait is bounded.
    for (const m of fn.matchAll(/for \(\$i = 0; \$i -lt (\d+)/g)) expect(Number(m[1])).toBeLessThanOrEqual(180);
  });
  it('runs after the machine steps, keeps the task until the restart, and the user steps wait for it', () => {
    const m = ps1.slice(ps1.indexOf('function Invoke-Machine'), ps1.indexOf('function Invoke-User'));
    expect(at('$done = Invoke-Steps', m)).toBeLessThan(at('Invoke-FirmwareRestart', m));
    expect(at('Invoke-FirmwareRestart', m)).toBeLessThan(at('if (Test-RegKey $PendingKey) { $done = $false }', m));
    expect(at('if (Test-RegKey $PendingKey) { $done = $false }', m)).toBeLessThan(at('Remove-Leftovers', m));
    const u = ps1.slice(ps1.indexOf('function Invoke-User'), ps1.indexOf('function Invoke-Kick'));
    expect(at('if (Test-RegKey $PendingKey)', u)).toBeLessThan(at('Invoke-Steps $UserSteps', u));
    expect(FIRSTBOOT_VERSION).toBeGreaterThanOrEqual(2);
  });
});

describe('the answer file starts the first-boot steps', () => {
  const xmlOk = (x: string) => {
    if (spawnSync('python3', ['--version']).status !== 0) return;
    const out = execFileSync('python3', ['-I', '-c', 'import sys,xml.dom.minidom as m; d=m.parseString(sys.stdin.read()); print(len(d.getElementsByTagName("SynchronousCommand")))'], { input: x, encoding: 'utf8' });
    expect(out.trim()).toBe('1');
  };
  it('with an account: FirstLogonCommands in oobeSystem Shell-Setup, after AutoLogon', () => {
    const x = unattendXml(account);
    xmlOk(x);
    expect(x.indexOf('<FirstLogonCommands>')).toBeGreaterThan(x.indexOf('</AutoLogon>'));
    expect(x.indexOf('<FirstLogonCommands>')).toBeLessThan(x.indexOf('<OOBE>'));
    expect(x).toContain(`<CommandLine>${firstLogonCommand()}</CommandLine>`);
    expect(x).toContain('<Order>1</Order>');
  });
  it('without one: only the FirstLogonCommands, Windows\' own setup screens stay', () => {
    const x = firstLogonUnattendXml();
    xmlOk(x);
    expect(x).toContain('pass="oobeSystem"');
    expect(x).toContain('processorArchitecture="arm64"');
    expect(x).not.toMatch(/AutoLogon|UserAccounts|<OOBE>|Password/);
    expect(answerFile({ skipSetup: null, ssh: false, sshKey: '' })).toBe(x);
    expect(answerFile({ skipSetup: account, ssh: false, sshKey: '' })).toBe(unattendXml(account));
  });
  it('the command is native, short, and needs no XML escaping', () => {
    const c = firstLogonCommand();
    expect(c).toMatch(/^cmd\.exe \/c if exist %WINDIR%\\Sysnative\\cmd\.exe \(/);
    expect(c).not.toMatch(/[<>&"]/);
    expect(c.length).toBeLessThan(1024);
  });
  it('the install script copies the script and the answer file into the new Windows', () => {
    expect(CONFIGURE).toContain(`copy /y "%STAGE%\\${FIRSTBOOT_FILE}" W:\\Windows\\Setup\\Scripts\\${FIRSTBOOT_FILE} >nul || goto :faillog`);
    expect(CONFIGURE).toContain('copy /y "%STAGE%\\unattend.xml" W:\\Windows\\Panther\\unattend.xml');
  });
});

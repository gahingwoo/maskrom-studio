import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ISSUES_URL, KNOWN_NO_DRIVER, SELFTEST_FILE, selfTestScript } from '../src/woa/selftest';
import { WOA_BOARDS } from '../src/woa/boards';
import { firstBootScript } from '../src/woa/firstboot';
import { setupComplete } from '../src/woa/setup-files';
import { tempDir } from './temp';

describe('first-desktop self-test', () => {
  const ps = selfTestScript({ appVersion: '9.9.9' });

  it('is UTF-8 with a BOM, so Windows PowerShell 5.1 reads the Chinese text', () => {
    expect(ps.charCodeAt(0)).toBe(0xfeff);
    expect(ps).toContain('$Soc 自检');
  });

  it('checks what was decided', () => {
    expect(ps).toContain("'WDDM 2.0'");
    expect(ps).toContain('GpuClkHz');
    expect(ps).toContain('594000000');
    expect(ps).toContain('-Class AudioEndpoint');
    expect(ps).toContain('Resolve-DnsName');
    expect(ps).toContain('WriteThrough');
    expect(ps).not.toMatch(/npu/i);
  });

  it('lists hardware with no driver on purpose as known, only when no driver is installed', () => {
    // The photo of 2026-11-29: EC20 MI_00..MI_03 and the Wi-Fi chip's FN_2/FN_3, code 28.
    const like = (id: string, pat: string) => new RegExp('^' + pat.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$').test(id);
    const match = (id: string, board: string, build: number) => KNOWN_NO_DRIVER.find((k) => like(id, k.id) && build >= (k.minBuild ?? 0)
      && (k.boards === null || k.boards.includes(board as never)));
    for (const mi of ['00', '01', '02', '03', '04']) expect(match(`USB\\VID_2C7C&PID_0125&MI_${mi}`, 'tspi3m', 19045)).toBeTruthy();
    for (const fn of ['2', '3']) {
      expect(match(`SD\\VID_02D0&PID_A9BF&FN_${fn}`, 'tspi3m', 19045)).toBeTruthy();
      expect(match(`SD\\VID_02D0&PID_AAE8&FN_${fn}`, 'cm5io', 19045)).toBeTruthy();
    }
    // The Wi-Fi function itself, and Bluetooth, have a driver on every Windows: without one it is a problem.
    for (const n of [19045, 22631]) {
      expect(match('SD\\VID_02D0&PID_A9BF&FN_1', 'tspi3m', n)).toBeFalsy();
      expect(match('SD\\VID_02D0&PID_AAE8&FN_1', 'cm5io', n)).toBeFalsy();
      expect(match('ACPI\\RKCP4362', 'cm5io', n)).toBeFalsy();
    }
    expect(match('SD\\VID_02D0&PID_A9A6&FN_2', 'tspi1m', 22631)).toBeTruthy();
    // The NPU never is known.
    expect(match('ACPI\\RKCP4362', 'tspi3m', 19045)).toBeFalsy();
    expect(match('ACPI\\RKNN3576', 'tspi3m', 19045)).toBeFalsy();
    // In the script: the table with the SMBIOS names, and the code 28 condition.
    expect(ps).toContain("@{ Boards = @(); Id = 'SD\\VID_02D0&PID_*&FN_[23]'; MinBuild = 0;");
    expect(ps).toContain("@{ Boards = @(); Id = 'USB\\VID_2C7C&PID_0125*'; MinBuild = 0;");
    expect(ps).toMatch(/if \(\[int\]\$d\.ConfigManagerErrorCode -eq 28\) \{\s*\$k = \$noDriver/);
    expect(ps).toContain("'Known, no action needed:'");
    for (const k of KNOWN_NO_DRIVER) for (const b of k.boards ?? []) expect(WOA_BOARDS.some((x) => x.id === b)).toBe(true);
  });

  it('writes the storage test to TEMP and deletes it, never to the drive root', () => {
    expect(ps).toContain("$f = Join-Path $env:TEMP ('woa-selftest-'");
    expect(ps).not.toContain('SystemDrive');
    expect(ps).toMatch(/finally \{ Remove-Item -LiteralPath \$f -Force/);
  });

  it('shows nothing on the first run when there is nothing to act on', () => {
    const from = ps.indexOf('if ($problems.Count -eq 0) {');
    const block = ps.slice(from, ps.indexOf('\n  return\n', from));
    expect(from).toBeGreaterThan(0);
    expect(ps).toContain("$own = Join-Path $env:LOCALAPPDATA 'Maskrom Studio'");
    expect(block).toContain('$saved = SaveReport @($own)');
    // The only message box there is behind -Now, and there is no issue link.
    expect(block).toMatch(/if \(\$Now\) \{[\s\S]*MessageBox\]::Show/);
    expect(block.split('MessageBox]::Show').length).toBe(2);
    expect(block).not.toContain(ISSUES_URL);
    expect(block).not.toContain("GetFolderPath('Desktop')");
    // Not connected yet is a note, not a problem.
    expect(ps).toContain("$notes.Add((T 'Network: not connected");
  });

  it('names the place the report was really saved in', () => {
    expect(ps).not.toMatch(/on the desktop \(|在桌面上/);
    expect(ps).toContain('$saved = SaveReport @($desktop, $own)');
    for (const x of ['This report is saved here: $saved', '这份报告保存在：$saved', 'The full report is saved here: $saved', '完整报告保存在：$saved']) expect(ps).toContain(x);
    // The path names the user: it is shown here and is not in the issue.
    expect(ps).toContain('$issue = $report\n');
  });

  it('only opens a prefilled issue when asked, never sends anything itself', () => {
    expect(ps).toContain(`'${ISSUES_URL}?title='`);
    expect(ps).toMatch(/if \(\$r -eq 'Yes'\) \{[\s\S]*Start-Process \$url/);
    expect(ps).not.toMatch(/Invoke-WebRequest|Invoke-RestMethod|Net\.WebClient/);
    // No user name or computer name in the report.
    expect(ps).not.toMatch(/USERNAME|COMPUTERNAME|\$env:USER/);
  });

  it('is started once, for the first user, by the first-boot script, not by SetupComplete.cmd', () => {
    const sc = setupComplete({ skipSetup: null, ssh: false, sshKey: '' });
    expect(sc).not.toContain(SELFTEST_FILE);
    const fb = firstBootScript();
    expect(fb).toContain(`'selftest' = @{`);
    expect(fb).toContain(`Join-Path $Scripts '${SELFTEST_FILE}'`);
  });

  it('sends a board without working Wi-Fi to the Fix Wi-Fi shortcut, when it is there', () => {
    expect(ps).toContain("if (Test-Path (Join-Path $env:WINDIR 'Setup\\Scripts\\woa-wifi-fix.ps1')) { $fixWifi = T");
    expect(ps).toContain('"Fix Wi-Fi" in "Rockchip Tools" on the desktop');
    expect(ps).toContain('“Rockchip 工具”里的“修复 Wi-Fi”');
    expect(ps).toContain('restarts once.$fixWifi"');
    expect(ps).toContain("if ($id -match '^(SD\\\\VID_02D0|PCI\\\\VEN_10EC&DEV_B852)') { $wifiBad = $true }");
  });

  it('names a missing firmware file and what the install left out, and has a console mode', () => {
    expect(ps).toContain("'install-left-out.txt'");
    expect(ps).toContain("@{ Board = 'tspi1m'; Dir = 'bcm4345bt*'; File = 'brcm\\BCM43430A1.hcd'; Size = 33376 }");
    expect(ps).toContain("@{ Board = 'tspi4m'; Dir = 'maliwddm*'; File = 'mali_csffw.bin'; Size = 282624 }");
    expect(ps).toContain('[switch]$Console');
    // The console mode never opens a window.
    expect(ps.indexOf('if ($Console) {\n  $report')).toBeLessThan(ps.indexOf('MessageBox]::Show'));
  });

  it('parses in PowerShell where pwsh is installed', () => {
    const has = spawnSync('pwsh', ['-v']);
    if (has.error || has.status !== 0) return;
    const f = join(tempDir('selftest-'), 's.ps1');
    writeFileSync(f, ps);
    const r = spawnSync('pwsh', ['-NoProfile', '-Command', `$e=$null; [System.Management.Automation.Language.Parser]::ParseFile('${f}', [ref]$null, [ref]$e) | Out-Null; $e.Count`], { encoding: 'utf8' });
    expect(r.stdout.trim()).toBe('0');
  });
});

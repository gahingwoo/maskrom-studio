import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DESKTOP_FOLDER, DESKTOP_SCRIPT_FILES, DESKTOP_TOOLS_FILE, DIAG_FILE, SSH_FIX_FILE, SSH_RULE,
  desktopListing, desktopScripts, desktopToolsFirstStart, desktopToolsScript, diagScript, sshFixScript,
} from '../src/woa/desktop-tools';
import { setupComplete } from '../src/woa/setup-files';
import { CONFIGURE } from '../src/woa/stage-scripts';
import { selfTestScript } from '../src/woa/selftest';
import { tempDir } from './temp';

describe('the Rockchip Tools desktop folder', () => {
  it('lists the same shortcuts in English and Chinese', () => {
    expect(desktopListing('en').map((e) => e.file)).toEqual([
      'Self-test.lnk', 'Rockchip Monitor.lnk', 'Drivers, install and update.url', 'Collect diagnostics.lnk',
      'Fix SSH.lnk', 'Fix Wi-Fi.lnk', 'User guide.url',
    ]);
    expect(desktopListing('zh-CN').map((e) => e.file)).toEqual([
      '自检.lnk', 'Rockchip 监视器.lnk', '驱动安装与更新.url', '收集诊断信息.lnk',
      '修复 SSH.lnk', '修复 Wi-Fi.lnk', '使用说明.url',
    ]);
    expect(DESKTOP_FOLDER).toEqual({ en: 'Rockchip Tools', 'zh-CN': 'Rockchip 工具' });
  });

  it('links the docs in the folder\'s language', () => {
    const en = desktopListing('en');
    const zh = desktopListing('zh-CN');
    expect(en.find((e) => e.file === 'User guide.url')!.opens).toBe('https://github.com/gahingwoo/maskrom-studio/blob/main/docs/use.md');
    expect(zh.find((e) => e.file === '使用说明.url')!.opens).toBe('https://github.com/gahingwoo/maskrom-studio/blob/main/docs/zh-CN/use.md');
    // Our own page, which has the section the link names: other projects rename theirs.
    for (const [list, name, page, heading] of [[en, 'Drivers', 'windows.md', 'Update the drivers'], [zh, '驱动', 'zh-CN/windows.md', '更新驱动']] as const) {
      const link = list.find((e) => e.file.startsWith(name))!.opens;
      expect(link).toBe(`https://github.com/gahingwoo/maskrom-studio/blob/main/docs/${page}#${encodeURIComponent(heading.toLowerCase().replace(/ /g, '-'))}`);
      expect(readFileSync(join(__dirname, '../docs', page), 'utf8')).toContain(`\n## ${heading}\n`);
    }
  });

  it('makes shortcuts only, on the Public Desktop, each only when its target is there', () => {
    const ps = desktopToolsScript();
    expect(ps).toContain("GetFolderPath('CommonDesktopDirectory')");
    expect(ps).toContain("'Rockchip Tools'");
    expect(ps).toContain("'Rockchip 工具'");
    for (const zh of ['自检', '收集诊断信息', '修复 SSH']) expect(ps).toContain(`'${zh}'`);
    // Nothing is copied into the folder: only .lnk and .url files are written there.
    expect(ps).not.toMatch(/Copy-Item|Move-Item/);
    expect(ps).toContain("if (Test-Path (Join-Path $Rk 'rk-monitor.exe'))");
    expect(ps).toContain("Test-Path (Join-Path $Ssh 'install-sshd.ps1')");
    // No browser switch shortcut: the browser script only takes the switch out now.
    expect(ps).not.toContain('browser-gpu');
    // The self-test shortcut runs it again without the first-start wait.
    expect(ps).toContain("Join-Path $Scripts 'woa-selftest.ps1') + '\" -Now')");
  });

  it('is run by SetupComplete.cmd after the Rockchip Tools and the browser switch cleanup, and staged with its scripts', () => {
    const sc = setupComplete({ skipSetup: null, ssh: true, sshKey: '', rkTools: true });
    const at = sc.indexOf(desktopToolsFirstStart()[1]);
    expect(at).toBeGreaterThan(sc.indexOf('firstboot.cmd'));
    expect(at).toBeGreaterThan(sc.indexOf('-Action Install'));
    expect(desktopScripts().map((f) => f.name)).toEqual([...DESKTOP_SCRIPT_FILES]);
    expect(CONFIGURE).toContain(`for %%f in (${DESKTOP_SCRIPT_FILES.join(' ')}) do if exist "%STAGE%\\%%f" copy /y "%STAGE%\\%%f" W:\\Windows\\Setup\\Scripts\\%%f`);
    expect(DESKTOP_SCRIPT_FILES).toEqual([DESKTOP_TOOLS_FILE, DIAG_FILE, SSH_FIX_FILE]);
  });

  it('the self-test takes -Now and skips its wait with it', () => {
    const s = selfTestScript({ appVersion: '1' });
    expect(s).toContain('param([switch]$Now, [switch]$Console');
    expect(s).toMatch(/if \(\$Now\) \{[^\n]*\} else \{ Start-Sleep -Seconds 60; WaitForSteps \}/);
  });
});

describe('the names on every SoC', () => {
  it('are Rockchip\'s; the chip itself is read from Windows, and an older tools bundle is found', () => {
    const [tools, diag] = desktopScripts();
    const st = selfTestScript({ appVersion: 't' });
    expect(tools.text).toContain("$Rk = Join-Path $env:ProgramFiles 'Rockchip Tools'");
    expect(tools.text).toContain("if (-not (Test-Path $Rk)) { $Rk = Join-Path $env:ProgramFiles 'RK3576' }");
    expect(st).toContain('Rockchip-selftest.txt');
    expect(st).toContain('$title = T "$Soc self-test" "$Soc 自检"');
    for (const t of [diag.text, st]) {
      expect(t).toContain(String.raw`CentralProcessor\0`);
      expect(t.indexOf("$Soc = 'Rockchip'")).toBeLessThan(t.indexOf('$Soc +') > 0 ? t.indexOf('$Soc +') : t.indexOf('$Soc self-test'));
      expect(t).not.toMatch(/RK35\d\d[ -](self-?test|diag|自检)/);
    }
  });
});

describe('the scripts behind the shortcuts', () => {
  it('are UTF-8 with a BOM, have no em or en dashes, and elevate themselves where they need to', () => {
    for (const f of desktopScripts()) {
      expect(f.text.charCodeAt(0), f.name).toBe(0xfeff);
      expect(f.text, f.name).not.toMatch(/[\u2013\u2014]/);
    }
    for (const t of [diagScript(), sshFixScript()]) {
      expect(t).toContain('-Verb RunAs');
      expect(t).toMatch(/if \(-not \(Test-Admin\)\) \{ Invoke-Elevated/);
    }
  });

  it('diagnostics: read-only, every section asked for, a dated file on the desktop', () => {
    const d = diagScript();
    for (const s of ['Get-NetAdapter ', 'ipconfig.exe /all', 'Get-NetAdapterStatistics', 'Get-NetConnectionProfile', 'ConfigManagerErrorCode',
      'pnputil.exe /enum-drivers', 'Win32_VideoController', 'ThermalZoneInformation', 'Get-Service sshd', 'bcdedit.exe /enum all', 'woa-setupcomplete.log']) {
      expect(d).toContain(s);
    }
    expect(d).toContain("'Rockchip-diag-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.txt'");
    // The elevated copy writes to the desktop of whoever started it.
    expect(d).toContain(`Invoke-Elevated (' -OutDir "' + $OutDir + '"')`);
    expect(d).not.toMatch(/Set-Service|Set-NetFirewallRule|New-NetFirewallRule|Remove-Item|reg add|bcdedit\.exe \/set|Invoke-WebRequest/);
  });

  it('Fix Wi-Fi: a shortcut to the driver package\'s script, copied beside the firmware fetcher', () => {
    const ps = desktopToolsScript();
    expect(ps).toContain("if (Test-Path (Join-Path $Scripts 'woa-wifi-fix.ps1')) { Lnk 'Fix Wi-Fi' $Ps");
    expect(ps).toContain("Lnk '修复 Wi-Fi' $Ps");
    expect(CONFIGURE).toContain('if exist "%STAGE%\\rk3576-drivers\\woa-wifi-fix.ps1" copy /y "%STAGE%\\rk3576-drivers\\woa-wifi-fix.ps1" W:\\Windows\\Setup\\Scripts\\woa-wifi-fix.ps1 >nul');
  });

  it('diagnostics: the Wi-Fi driver\'s own values by name, never all of them', () => {
    const d = diagScript();
    for (const v of ['FwState', 'LastStep', 'FileStatus', 'FileMissing', 'LastError']) expect(d).toContain(`'${v}'`);
    expect(d).toContain("-match '^(SD\\\\VID_02D0&PID_\\w+&FN_1|PCI\\\\VEN_10EC&DEV_B852|USB\\\\VID_A69C)'");
    expect(d).toContain('Device Parameters")');
    expect(d).toContain('Logs\\woa-wifi-fix.log');
    // No passwords: neither the saved profiles nor every value of a key.
    expect(d).not.toMatch(/wlan (show|export)|key=clear|GetValueNames/i);
  });

  it('SSH fix: registers sshd if missing, automatic, started, port 22 on every profile', () => {
    const s = sshFixScript();
    expect(s).toContain("if (-not (Get-Service sshd -ErrorAction SilentlyContinue))");
    expect(s).toContain("-File (Join-Path $Dir 'install-sshd.ps1')");
    expect(s).toContain('Set-Service -Name sshd -StartupType Automatic');
    expect(s).toContain('Start-Service sshd');
    expect(s).toContain(`$Rule = '${SSH_RULE}'`);
    expect(s).toContain('Set-NetFirewallRule -Profile Any -Enabled True -Action Allow');
    expect(s).toContain('New-NetFirewallRule -DisplayName $Rule -Direction Inbound -Action Allow -Protocol TCP -LocalPort 22 -Profile Any');
    expect(s).not.toMatch(/-Profile (Private|Domain|Public)/);
  });

  it('parse in PowerShell where pwsh is installed', () => {
    const has = spawnSync('pwsh', ['-v']);
    if (has.error || has.status !== 0) return;
    const dir = tempDir('desktop-tools-');
    for (const f of desktopScripts()) {
      const p = join(dir, f.name);
      writeFileSync(p, f.text);
      const r = spawnSync('pwsh', ['-NoProfile', '-Command', `$e=$null; [System.Management.Automation.Language.Parser]::ParseFile('${p}', [ref]$null, [ref]$e) | Out-Null; $e.Count`], { encoding: 'utf8' });
      expect(r.stdout.trim(), f.name).toBe('0');
    }
  });
});

// Charsiu Desktop (gahingwoo/charsiu-desktop), the chat window for charsiu
// on the RK3576 NPU, preinstalled on Windows by default (user decision
// 2026-11-25: "charsiu installed, no model"). Only the desktop app: no model
// is downloaded, and the charsiu command line stays in the RK3576 tools.
//
// The installer is the arm64 setup.exe of charsiu-desktop's stable release,
// read from the release like the other downloads (charsiuFromRelease: the
// file is charsiu-desktop_<version>_arm64-setup.exe, and SHA256SUMS.txt and
// GitHub's digest must both name it and agree) and checked after the
// download (release-download.ts). Until such a release is out, the pin below
// is used instead (chooseCharsiu): v0.3.0's SHA256SUMS.txt was uploaded
// before the binaries were replaced, so it disagrees with GitHub's digest
// for every one of them, and its file is Charsiu.Desktop_0.3.0_..., so the
// release is refused and the pin, with GitHub's digest, which matches the
// file, takes its place. test/charsiu-desktop.test.ts checks both against
// recorded releases. Once a release with matching checksums is out, the pin
// can go.
//
// It is a Tauri NSIS installer. Up to 0.4.0 it installs for one account
// (installMode "currentUser"), and as SYSTEM it would install into the system
// profile; later ones install for the whole computer ("perMachine") and need
// an administrator. The setup says which in its manifest (charsiuPerMachine):
//   - the install script copies it to \ProgramData\Maskrom Studio and
//     woa-charsiu.ps1 to \Windows\Setup\Scripts;
//   - woa-firstboot.ps1 (firstboot.ts) runs the script at the first sign-in,
//     until Charsiu Desktop is installed (an uninstall entry), at most 3
//     times: as SYSTEM, without a prompt, when the setup is for the whole
//     computer, else as the first user who signs in;
//   - the script checks the installer's SHA-256 again, runs it silently
//     (/S), logs to \ProgramData\Maskrom Studio\charsiu-desktop.log and
//     exits with the installer's exit code; the first-boot script deletes
//     the installer when everything is finished.
// With 0.4.0 and older, later users install it themselves from the release page.

import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { releaseAsset, type GithubRelease } from './releases';

export const CHARSIU_REPO = 'gahingwoo/charsiu-desktop';
export const CHARSIU_DESKTOP = {
  version: '0.3.0',
  tag: 'v0.3.0',
  file: 'Charsiu.Desktop_0.3.0_arm64-setup.exe',
  url: 'https://github.com/gahingwoo/charsiu-desktop/releases/download/v0.3.0/Charsiu.Desktop_0.3.0_arm64-setup.exe',
  size: 1856664,
  sha256: '6f56f87ac9b7b9278782c6ff716af5206afa560fc1df211885a92a10dc339ef2',
};
/** The installer that is downloaded: from the stable release, or the pin. */
export interface CharsiuInstaller { tag: string; file: string; url: string; size: number; sha256: string; from: 'release' | 'pinned' }

export const CHARSIU_PINNED: CharsiuInstaller = {
  tag: CHARSIU_DESKTOP.tag, file: CHARSIU_DESKTOP.file, url: CHARSIU_DESKTOP.url,
  size: CHARSIU_DESKTOP.size, sha256: CHARSIU_DESKTOP.sha256, from: 'pinned',
};

/** The arm64 installer's name in a release (charsiu-desktop .github/scripts/package.sh). */
export const CHARSIU_SETUP_ASSET = /^charsiu-desktop_\d+\.\d+\.\d+_arm64-setup\.exe$/;

/**
 * A release's arm64 installer, checked like the other downloads (releases.ts
 * releaseAsset: GitHub's digest and SHA256SUMS.txt agree), and only when
 * SHA256SUMS.txt names it; or why it cannot be used.
 */
export function charsiuFromRelease(rel: GithubRelease, sums: Map<string, string>): CharsiuInstaller | string {
  const name = rel.assets.map((a) => a.name).find((n) => CHARSIU_SETUP_ASSET.test(n));
  if (!name) return `${rel.tag_name} has no charsiu-desktop_<version>_arm64-setup.exe`;
  if (!sums.has(name)) return `${rel.tag_name}: SHA256SUMS.txt does not list ${name}`;
  const a = releaseAsset(rel, sums, name);
  if (typeof a === 'string') return a;
  return { tag: rel.tag_name, file: a.file, url: a.url, size: a.size, sha256: a.sha256, from: 'release' };
}

/** The release's installer when it checked out, else the pin, with why. */
export function chooseCharsiu(found: CharsiuInstaller | string | null): { installer: CharsiuInstaller; why: string | null } {
  if (found && typeof found !== 'string') return { installer: found, why: null };
  return { installer: CHARSIU_PINNED, why: found ?? 'no release read' };
}

/** Where the installer goes on the staging volume, whatever its release calls it. */
export const CHARSIU_SETUP_PATH = 'charsiu/charsiu-desktop-setup.exe';
export const CHARSIU_FILE = 'woa-charsiu.ps1';

const psString = (s: string) => `'${s.replace(/'/g, "''")}'`;

/** The setup installs for the whole computer: its manifest asks Windows for an administrator. */
export function charsiuPerMachine(setup: Uint8Array): boolean {
  return new TextDecoder('latin1').decode(setup).includes('level="requireAdministrator"');
}

/** \Windows\Setup\Scripts\woa-charsiu.ps1 for an installer with this SHA-256; woa-firstboot.ps1 looks for the "whole computer" line. */
export function charsiuScript(sha: string, perMachine = false): string {
  return `# Written by Maskrom Studio (src/woa/charsiu-desktop.ts). Run at the first
# sign-in by woa-firstboot.ps1.
# For ${perMachine ? 'the whole computer: run as SYSTEM' : 'one account: run as the first user who signs in'}.
# Exits with the installer's exit code (1 when it did not run), so a failed
# install is tried again at the next sign-in.
$ErrorActionPreference = 'Continue'
$Dir = Join-Path $env:ProgramData 'Maskrom Studio'
$Setup = Join-Path $Dir 'charsiu-desktop-setup.exe'
$Log = Join-Path $Dir 'charsiu-desktop.log'
function Log($m) { try { Add-Content -Path $Log -Value "$(Get-Date -Format s) $m" } catch { } }
$Want = ${psString(sha.toLowerCase())}
$rc = 1
if (Test-Path -LiteralPath $Setup) {
  $Got = (Get-FileHash -LiteralPath $Setup -Algorithm SHA256).Hash.ToLower()
  if ($Got -ne $Want) {
    Log "installer SHA-256 $Got (expected $Want), not run"
  } else {
    try {
      $p = Start-Process -FilePath $Setup -ArgumentList '/S' -Wait -PassThru -WindowStyle Hidden
      $rc = $p.ExitCode
      Log "Charsiu Desktop installer finished, exit code $rc"
    } catch {
      Log "Charsiu Desktop installer could not start: $($_.Exception.Message)"
    }
  }
} else {
  Log 'no installer'
}
exit $rc
`;
}

/** The script for the installer among the staged files, or nothing when there is none. */
export function charsiuGenerated(extras: Array<{ path: string; data: Uint8Array }>): Array<{ name: string; text: string }> {
  const setup = extras.find((e) => e.path === CHARSIU_SETUP_PATH && e.data.length > 0);
  return setup ? [{ name: CHARSIU_FILE, text: charsiuScript(bytesToHex(sha256(setup.data)), charsiuPerMachine(setup.data)) }] : [];
}

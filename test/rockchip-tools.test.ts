// Rockchip Tools: the program of its own releases for every board, else the older bundle for the RK3576.
import { describe, expect, it } from 'vitest';
import { TOOLS_ASSET, TOOLS_REPO, toolsForEveryBoard, toolsRelease, type GithubRelease } from '../src/woa/releases';
import { desktopToolsScript } from '../src/woa/desktop-tools';

const zip = 'rockchip-tools-0.1.0-windows-arm64.zip';
const sha = 'a'.repeat(64);
const rel = (...names: string[]): GithubRelease => ({
  tag_name: '0.1.0', name: '0.1.0', draft: false, prerelease: false, html_url: `https://github.com/${TOOLS_REPO}/releases/tag/0.1.0`,
  assets: names.map((name) => ({ name, size: 78077443, browser_download_url: `https://github.com/${TOOLS_REPO}/releases/download/0.1.0/${name}` })),
} as unknown as GithubRelease);

describe('Rockchip Tools', () => {
  it('takes the zip, not the setup program, and its SHA-256', () => {
    const got = toolsRelease(rel('rockchip-tools-0.1.0-windows-arm64-setup.exe', zip, 'SHA256SUMS'), new Map([[zip, sha]]));
    expect(got).toMatchObject({ file: zip, sha256: sha, size: 78077443 });
  });

  it('says why when the zip or its SHA-256 is missing', () => {
    expect(toolsRelease(rel('SHA256SUMS'), new Map())).toContain('has no rockchip-tools-');
    expect(typeof toolsRelease(rel(zip), new Map())).toBe('string');
  });

  it('knows the program from the older bundle', () => {
    expect(toolsForEveryBoard(zip)).toBe(true);
    for (const old of ['rockchip-tools-arm64-0.9.0.zip', 'rk3576-tools-arm64-0.5.0.zip', 'rk3576-tools-arm64.zip']) {
      expect(toolsForEveryBoard(old)).toBe(false);
      expect(TOOLS_ASSET.test(old)).toBe(true);
    }
    expect(TOOLS_ASSET.test(zip)).toBe(false);
  });

  it('makes no desktop folder beside the program', () => {
    const ps = desktopToolsScript();
    const stop = ps.indexOf("Join-Path $Rk 'app.json'");
    expect(stop).toBeGreaterThan(0);
    expect(stop).toBeLessThan(ps.indexOf('New-Item -ItemType Directory'));
  });
});

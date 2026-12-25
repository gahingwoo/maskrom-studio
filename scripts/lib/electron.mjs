// Playwright's Electron for the tests. TEST_LOADERS: a folder with the pinned MaskROM loaders (check-loader.mjs --into,
// in CI .github/actions/loaders). They are put where the app keeps the ones it made itself, and it checks them against
// their pins as always. Without the variable the app downloads them. A start without a network gets none.
import { _electron } from 'playwright-core';
import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The app's data folder of such a start; null when it would be the real one of this computer.
 * @param {{ args?: string[], env?: Record<string, string | undefined> }} options
 * @param {string} [platform]
 */
export function dataDir({ args = [], env = {} }, platform = process.platform) {
  const own = args.find((x) => x.startsWith('--user-data-dir='))?.slice('--user-data-dir='.length);
  return own ?? (platform === 'linux' && env.XDG_CONFIG_HOME && env.XDG_CONFIG_HOME !== process.env.XDG_CONFIG_HOME ? join(env.XDG_CONFIG_HOME, 'Maskrom Studio') : null);
}

/**
 * @param {{ args?: string[], env?: Record<string, string | undefined> }} options
 * @param {string} [from]
 * @param {string} [platform]
 */
export function giveLoaders(options, from = process.env.TEST_LOADERS, platform = process.platform) {
  const dir = dataDir(options, platform);
  if (!from || !dir || options.args?.some((x) => x.startsWith('--proxy-server='))) return;
  const to = join(dir, 'loaders');
  mkdirSync(to, { recursive: true });
  for (const f of readdirSync(from)) if (!existsSync(join(to, f))) copyFileSync(join(from, f), join(to, f));
}

export const electron = { launch: (options) => { giveLoaders(options); return _electron.launch(options); } };

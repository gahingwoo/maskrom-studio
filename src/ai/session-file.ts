// Where the launcher finds the running app: the session file. The copy in the
// app's data folder has it beside itself. The one inside the installed app
// (packaging/cli, app.asar) looks in the data folder Electron gives the app,
// so a terminal needs no copy and no switch that was on before.
import { homedir } from 'node:os';
import { join } from 'node:path';

const PRODUCT = 'Maskrom Studio';

/** Electron's app.getPath('userData') for this app, without Electron. */
export function dataFolder(platform: string = process.platform, env: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  if (platform === 'win32') return join(env.APPDATA || join(home, 'AppData', 'Roaming'), PRODUCT);
  if (platform === 'darwin') return join(home, 'Library', 'Application Support', PRODUCT);
  return join(env.XDG_CONFIG_HOME || join(home, '.config'), PRODUCT);
}

export function sessionFile(dir: string): string {
  return join(/[\\/]app\.asar[\\/]/.test(dir) ? join(dataFolder(), 'ai') : dir, 'session.json');
}

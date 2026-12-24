// The launcher in the app's data folder, and what an assistant has to be told
// to start it. The app's own Electron runs it as plain Node
// (ELECTRON_RUN_AS_NODE), the way VS Code's command line runs: an AppImage's
// files are gone when it ends and an app.asar path changes with an update, a
// file in the data folder does not.
import { chmodSync, copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { clientCommands } from './ai-clients';

export interface LauncherInfo {
  /** For an assistant's settings. */
  command: string; args: string[]; env: Record<string, string>;
  /** The script for a terminal. */
  cli: string;
  /** For the assistants that are set up in a terminal. */
  commands: Array<{ name: string; command: string }>;
}

export interface InstallOptions { dir: string; source: string; exe: string; platform: string }

export function launcherInfo({ dir, exe, platform }: Omit<InstallOptions, 'source'>): LauncherInfo {
  // Without NODE_OPTIONS nothing else is loaded into it.
  const l = { command: exe, args: [join(dir, 'launcher.js'), 'mcp'], env: { ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '' }, cli: join(dir, platform === 'win32' ? 'maskrom-studio.cmd' : 'maskrom-studio') };
  return { ...l, commands: clientCommands(l, platform) };
}

/** The terminal script; null for a path it could not hold safely. */
export function cliScript({ dir, exe, platform }: Omit<InstallOptions, 'source'>): string | null {
  const js = join(dir, 'launcher.js');
  if (platform === 'win32') return /["%\r\n]/.test(exe + js) ? null : `@echo off\r\nchcp 65001 >nul\r\nsetlocal\r\nset ELECTRON_RUN_AS_NODE=1\r\nset NODE_OPTIONS=\r\n"${exe}" "${js}" %*\r\n`;
  const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
  // Without arguments it opens the window, as the command of every package does.
  return `#!/bin/sh\nunset ELECTRON_RUN_AS_NODE\n[ $# -gt 0 ] || exec ${q(exe)}\nNODE_OPTIONS= ELECTRON_RUN_AS_NODE=1 exec ${q(exe)} ${q(js)} "$@"\n`;
}

/** Copies the launcher of this version there; every start with control on, or with a link to it on the PATH, does it again. */
export function installLauncher(o: InstallOptions): LauncherInfo {
  mkdirSync(o.dir, { recursive: true, mode: 0o700 });
  copyFileSync(o.source, join(o.dir, 'launcher.js'));
  const info = launcherInfo(o);
  const script = cliScript(o);
  if (script) {
    writeFileSync(info.cli, script);
    if (o.platform !== 'win32') chmodSync(info.cli, 0o700);
  }
  return info;
}

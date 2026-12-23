// Puts the launcher into the settings of common assistants, at the person's
// click, so that nobody edits JSON by hand. Two have a documented file; for
// the others there is a command to copy (clientCommands). Only our own entry
// is added or replaced, a copy of the file is kept, and a file that is not
// plain JSON (one with comments, say) is left alone.
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { LauncherInfo } from './ai-install';

export type ClientId = 'claude-desktop' | 'cursor';
/** absent: the program has no folder here; other: an entry of ours that does not start this copy of the app. */
export interface ClientEntry { id: ClientId; name: string; state: 'absent' | 'ready' | 'other' | 'added' | 'unreadable' }

const NAME = 'maskrom-studio';
const CLIENTS: Record<ClientId, { name: string; file(home: string, appData: string): string }> = {
  'claude-desktop': { name: 'Claude Desktop', file: (_home, appData) => join(appData, 'Claude', 'claude_desktop_config.json') },
  cursor: { name: 'Cursor', file: (home) => join(home, '.cursor', 'mcp.json') },
};
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const entry = (l: LauncherInfo) => ({ command: l.command, args: l.args, env: l.env });

/** The settings with our entry in them; null when they are not what this program's settings look like. */
export function withEntry(text: string, l: LauncherInfo): string | null {
  let all: unknown;
  try { all = text.trim() ? JSON.parse(text.replace(/^\ufeff/, '')) : {}; } catch { return null; }
  if (!isObj(all) || (all.mcpServers !== undefined && !isObj(all.mcpServers))) return null;
  return `${JSON.stringify({ ...all, mcpServers: { ...(all.mcpServers as object | undefined), [NAME]: entry(l) } }, null, 2)}\n`;
}

function stateOf(file: string, l: LauncherInfo): ClientEntry['state'] {
  if (!existsSync(dirname(file))) return 'absent';
  if (!existsSync(file)) return 'ready';
  let text: string;
  try { text = readFileSync(file, 'utf8'); } catch { return 'unreadable'; }
  if (withEntry(text, l) === null) return 'unreadable';
  const have = (JSON.parse(text.trim().replace(/^\ufeff/, '') || '{}') as { mcpServers?: Record<string, unknown> }).mcpServers?.[NAME];
  return have === undefined ? 'ready' : JSON.stringify(have) === JSON.stringify(entry(l)) ? 'added' : 'other';
}

export interface Places { home: string; appData: string }

export const listClients = (p: Places, l: LauncherInfo): ClientEntry[] => (Object.keys(CLIENTS) as ClientId[])
  .map((id) => ({ id, name: CLIENTS[id].name, state: stateOf(CLIENTS[id].file(p.home, p.appData), l) }));

/** Adds or renews the entry; true when it is there now. */
export function addToClient(id: unknown, p: Places, l: LauncherInfo): boolean {
  if (typeof id !== 'string' || !Object.hasOwn(CLIENTS, id)) return false;
  let file = CLIENTS[id as ClientId].file(p.home, p.appData);
  if (!existsSync(dirname(file))) return false;
  // Settings kept elsewhere through a link stay a link.
  if (existsSync(file)) file = realpathSync(file);
  const old = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const text = withEntry(old, l);
  if (text === null) return false;
  mkdirSync(dirname(file), { recursive: true });
  if (old) copyFileSync(file, `${file}.before-maskrom-studio`);
  writeFileSync(`${file}.new`, text, { mode: 0o600 });
  renameSync(`${file}.new`, file);
  return true;
}

/** Commands to paste into a terminal (on Windows the Command Prompt), for the assistants that are set up that way. */
export function clientCommands(l: Omit<LauncherInfo, 'commands'>, platform: string): Array<{ name: string; command: string }> {
  const win = platform === 'win32';
  const q = (s: string) => (win ? `"${s.replace(/"/g, '\\"')}"` : `'${s.replace(/'/g, `'\\''`)}'`);
  return [
    { name: 'Claude Code', command: `claude mcp add --env ELECTRON_RUN_AS_NODE=1 --scope user ${NAME} -- ${[l.command, ...l.args].map(q).join(' ')}` },
    { name: 'Visual Studio Code', command: `code --add-mcp ${q(JSON.stringify({ name: NAME, type: 'stdio', command: l.command, args: l.args, env: l.env }))}` },
  ];
}

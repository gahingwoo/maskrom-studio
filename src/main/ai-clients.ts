// Puts the launcher into the settings of common assistants, at the person's
// click, so that nobody edits them by hand. Three have a documented file; for
// the others there is a command to copy (clientCommands). Only our own entry
// is added or replaced, a copy of the file is kept, and a file that cannot be
// read as what it should be is left alone.
//
// ChatGPT: the desktop app starts local servers from the settings it shares
// with Codex: "By default this is ~/.codex/config.toml", "The ChatGPT desktop
// app, Codex CLI, and IDE extension share this configuration"
// (learn.chatgpt.com/docs/extend/mcp); on Windows %USERPROFILE%\.codex
// (learn.chatgpt.com/docs/windows/windows-app). The website cannot: "ChatGPT
// web doesn't read local Codex configuration files".
// Cursor, whose documentation now says Grok Build: "~/.cursor/mcp.json in
// your home directory", with "type" required (cursor.com/docs/context/mcp).
// Claude Desktop: modelcontextprotocol.io/docs/develop/connect-local-servers.
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { parse, stringify } from 'smol-toml';
import type { LauncherInfo } from './ai-install';

export type ClientId = 'claude-desktop' | 'chatgpt' | 'cursor';
/** absent: the program has no folder here; other: an entry of ours that does not start this copy of the app. */
export interface ClientEntry { id: ClientId; name: string; state: 'absent' | 'ready' | 'other' | 'added' | 'unreadable' }

const NAME = 'maskrom-studio';
interface Kind { name: string; file(p: Places): string; with(text: string, l: LauncherInfo): string | null; has(text: string): unknown; entry(l: LauncherInfo): object }
type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => !!x && typeof x === 'object' && !Array.isArray(x);
const entry = (l: LauncherInfo) => ({ command: l.command, args: l.args, env: l.env });
const plain = (text: string) => text.replace(/^\ufeff/, '');
const readJson = (text: string): unknown => (plain(text).trim() ? JSON.parse(plain(text)) as unknown : {});

/** JSON settings with our entry in them; null when they are not what such settings look like. */
export function withEntry(text: string, l: LauncherInfo, ours: object = entry(l)): string | null {
  let all: unknown;
  try { all = readJson(text); } catch { return null; }
  if (!isObj(all) || (all.mcpServers !== undefined && !isObj(all.mcpServers))) return null;
  return `${JSON.stringify({ ...all, mcpServers: { ...(all.mcpServers as object | undefined), [NAME]: ours } }, null, 2)}\n`;
}

const without = (all: Obj): Obj => {
  const { [NAME]: _ours, ...others } = (all.mcp_servers ?? {}) as Obj;
  const { mcp_servers: _all, ...rest } = all;
  return Object.keys(others).length ? { ...rest, mcp_servers: others } : rest;
};
/**
 * The same for Codex's TOML, where comments and order are the person's: our tables are cut out as text and written
 * anew at the end. The result is read again, and only taken when everything else in it means what it meant before.
 */
export function withTomlEntry(text: string, l: LauncherInfo): string | null {
  try {
    const before = parse(plain(text)) as Obj;
    if (before.mcp_servers !== undefined && !isObj(before.mcp_servers)) return null;
    const mine = new RegExp(`^\\s*\\[\\s*(?:mcp_servers|"mcp_servers")\\s*\\.\\s*(?:${NAME}|"${NAME}"|'${NAME}')\\s*(?:\\.[^\\]]*)?\\]\\s*(?:#.*)?$`);
    let cut = false;
    const kept = plain(text).split(/\r?\n/).filter((line) => { if (/^\s*\[/.test(line)) cut = mine.test(line); return !cut; });
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const own = stringify({ mcp_servers: { [NAME]: entry(l) } }).trim().split('\n');
    const out = `${[...kept.join('\n').trimEnd().split('\n').filter((x, k, a) => a.length > 1 || x), '', ...own].join(eol).replace(/^\s+/, '')}${eol}`;
    const after = parse(out) as Obj;
    return isDeepStrictEqual(without(after), without(before)) && isDeepStrictEqual(plainly((after.mcp_servers as Obj)[NAME]), plainly(entry(l))) ? out : null;
  } catch { return null; }
}
const plainly = (x: unknown): unknown => JSON.parse(JSON.stringify(x)) as unknown;

const json = (ours: (l: LauncherInfo) => object): Pick<Kind, 'with' | 'has' | 'entry'> => ({
  entry: ours, with: (text, l) => withEntry(text, l, ours(l)), has: (text) => (readJson(text) as { mcpServers?: Obj }).mcpServers?.[NAME],
});
const CLIENTS: Record<ClientId, Kind> = {
  'claude-desktop': { name: 'Claude Desktop', file: (p) => join(p.appData, 'Claude', 'claude_desktop_config.json'), ...json(entry) },
  chatgpt: { name: 'ChatGPT', file: (p) => join(p.codexHome && isAbsolute(p.codexHome) ? p.codexHome : join(p.home, '.codex'), 'config.toml'), entry, with: withTomlEntry,
    has: (text) => ((parse(plain(text)) as Obj).mcp_servers as Obj | undefined)?.[NAME] },
  cursor: { name: 'Cursor (Grok Build)', file: (p) => join(p.home, '.cursor', 'mcp.json'), ...json((l) => ({ type: 'stdio', ...entry(l) })) },
};

function stateOf(c: Kind, p: Places, l: LauncherInfo): ClientEntry['state'] {
  const file = c.file(p);
  if (!existsSync(dirname(file))) return 'absent';
  if (!existsSync(file)) return 'ready';
  try {
    const text = readFileSync(file, 'utf8');
    if (c.with(text, l) === null) return 'unreadable';
    const have = c.has(text);
    return have === undefined ? 'ready' : isDeepStrictEqual(plainly(have), plainly(c.entry(l))) ? 'added' : 'other';
  } catch { return 'unreadable'; }
}

/** `codexHome`: CODEX_HOME, when it is set. */
export interface Places { home: string; appData: string; codexHome?: string }

export const listClients = (p: Places, l: LauncherInfo): ClientEntry[] => (Object.keys(CLIENTS) as ClientId[])
  .map((id) => ({ id, name: CLIENTS[id].name, state: stateOf(CLIENTS[id], p, l) }));

/** Adds or renews the entry; true when it is there now. */
export function addToClient(id: unknown, p: Places, l: LauncherInfo): boolean {
  if (typeof id !== 'string' || !Object.hasOwn(CLIENTS, id)) return false;
  const c = CLIENTS[id as ClientId];
  let file = c.file(p);
  if (!existsSync(dirname(file))) return false;
  // Settings kept elsewhere through a link stay a link.
  if (existsSync(file)) file = realpathSync(file);
  const old = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const text = c.with(old, l);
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

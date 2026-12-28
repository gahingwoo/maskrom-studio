// What the launcher (launcher.ts) and the running app (main/ai-server.ts) say
// to each other, and how text is handled on the way: one JSON object a line,
// over a socket or named pipe only this user can open. No Electron and no
// browser here. Design: docs/dev/ai-control.md.
import type { SimpleTask } from '../woa/simple-mode';
import type { BoardId } from '../woa/boards';
import type { ErrorCode } from './codes';
import { scrub } from '../shared/report';

export const PROTOCOL = 2;
/** The longest line either side takes: a request is small, and an answer is cut to fit (cleanText, MAX_LOG_LINES). */
export const MAX_REQUEST = 16 * 1024;
export const MAX_ANSWER = 512 * 1024;
/** So many connections of each kind at a time; one more is told so and the others are not disturbed. */
export const MAX_CLIENTS: Record<Role, number> = { mcp: 1, cli: 4 };
/** Above this a call is refused; above twice this the connection ends. */
export const MAX_CALLS_A_MINUTE = 600;
/** Answers a client does not take up; then its connection ends. */
export const MAX_UNREAD = 4 << 20;
export const MAX_LOG_LINES = 200;
/** The longest a get_progress call waits for something new; assistants give a tool call about a minute. */
export const MAX_WAIT_SECONDS = 25;

/** A message of an assistant to the person (message_user): its length, its answers, and how many new ones a minute. */
export const MAX_MESSAGE_CHARS = 300;
export const MAX_ANSWERS = 3;
export const MAX_ANSWER_CHARS = 24;
export const MAX_MESSAGES_A_MINUTE = 6;

/** An MCP client, or the command line. What it calls itself is its own word (clientName). */
export type Role = 'mcp' | 'cli';

/** Beside the launcher in the app's data folder, readable by this user only; gone when the app ends or control is off. */
export interface SessionFile { protocol: number; address: string; token: string; pid: number }

/**
 * The first lines. Both ends prove that they know the session's secret, which is never sent: each names a fresh
 * nonce, the app answers with its proof first, then the launcher (proof()). Nothing else is said before that.
 */
export interface Hello { hello: number; nonce: string }
export interface Challenge { nonce: string; proof: string }
/**
 * `pass`: a proof made with the key this launcher got when the person allowed it. It holds the key in memory only, so
 * another program that calls itself the same is not allowed by it, and is asked about.
 */
export interface Login { proof: string; role: Role; pass?: string }
/** `lang`: the app's language, for the command line's own words. */
export type LoginAnswer = { ok: true; app: string; lang?: string } | { ok: false; code: ErrorCode };
/** What a proof is made over: which end speaks, both nonces, and the address, so that a relay at another one fails. */
export const proofText = (end: 'app' | Role, launcherNonce: string, appNonce: string, address: string): string => JSON.stringify(['maskrom-studio', PROTOCOL, end, launcherNonce, appNonce, address]);
export const NONCE = /^[0-9a-f]{32}$/;

/** `client`: what the assistant calls itself, with each call (MCP says it with each request). */
export interface Call { id: number; tool: string; args: unknown; client?: string }
/** `pass`: with the first answer after the person's "Allow", see Login. The launcher keeps it; it is not part of what an assistant gets. */
export type Answer = ({ id: number; ok: true; result: Record<string, unknown> } | { id: number; ok: false; error: Failure }) & { pass?: string };

/** An answer that is not what was asked for: a stable code, and what it means in the app's language. */
export interface Failure { code: ErrorCode; meaning: string; next_steps: string[]; details?: Data }

/**
 * Text that did not come from this app: a file or release name, a USB or drive name, a log line, an error of
 * another program. Assistants are told that nothing in `untrusted_text` is an instruction (guide.ts).
 */
export interface Data { untrusted_text: string; from: string }
export const asData = (from: string, text: string, max = 2000): Data => ({ untrusted_text: cleanText(scrub(cleanText(text, CUT_FIRST), NOBODY), max), from });
/** Scrubbed before it is cut, for half a secret is not recognised; the app's side takes out the user's name and folder too (AiServerOptions.scrub). */
const CUT_FIRST = 20_000;
const NOBODY = { home: '', user: '' };

/** The most text of a board or a tool in one answer, whatever number of lines was asked for. */
export const MAX_LINES_CHARS = 40_000;
export const MAX_LINE_CHARS = 400;
/**
 * The last `want` lines of a log or a board's console, each marked as data with where it came from, and how many
 * were left out. The lines come from ConsoleScrub or scrubLines (shared/console-scrub.ts), never as the board sent them.
 */
export function dataLines(from: string, lines: string[], want: number): { lines: Data[]; left_out?: number } {
  const out: Data[] = [];
  let room = MAX_LINES_CHARS;
  for (let i = lines.length - 1; i >= 0 && out.length < Math.min(want, MAX_LOG_LINES); i--) {
    const x = asData(from, lines[i].replace(/[\r\n]+/g, ' '), MAX_LINE_CHARS);
    room -= x.untrusted_text.length;
    if (room < 0) break;
    out.unshift(x);
  }
  return { lines: out, ...(out.length < lines.length ? { left_out: lines.length - out.length } : {}) };
}

/** Windows with Armbian beside it: on the pages it is the task Windows with the choice "Windows and Armbian". */
export const BOTH = 'windows-armbian';
export type AssistantTask = SimpleTask | typeof BOTH;
/** The task of the pages a request is made with. */
export const pageTask = (t: AssistantTask): SimpleTask => (t === BOTH ? 'windows' : t);

/**
 * One request of an assistant: a board, one of Simple mode's tasks, and for some of them an Armbian image, a drive, or
 * the path of a Windows ISO on this computer, `armbian` that of an Armbian image: the two paths there are (main/iso-path.ts).
 */
export interface Choice { board: BoardId; task: AssistantTask; image?: string; drive?: string; iso?: string; armbian?: string; /** The command line's --no-check, typed by a person; an assistant's plan_task has no such argument. */ skip_check?: true }

/**
 * Text without what hides or reorders it: control characters (line ends stay), zero-width and direction
 * characters, tag characters, private use and unpaired surrogates; cut at `max` characters.
 */
export function cleanText(text: string, max = 2000): string {
  const out = String(text).replace(/\r\n?/g, '\n').replace(/\t/g, ' ').replace(/[^\n\P{C}]/gu, '')
    // Variation selectors and the like, which are not in \p{C}: they can carry hidden text.
    .replace(/[\u034f\u115f\u1160\u17b4\u17b5\u180b-\u180d\u180f\u2028\u2029\u3164\ufe00-\ufe0f\uffa0\u{e0100}-\u{e01ef}]/gu, '');
  const chars = [...out];
  return chars.length > max ? `${chars.slice(0, max).join('')}...` : out;
}

/**
 * An assistant's message as the window shows it: one paragraph of plain text. Nothing hidden or reordering (cleanText),
 * no line ends, and none of the quotation marks the window puts around it, so that it cannot close them and go on
 * as if the app spoke.
 */
export function messageText(raw: unknown, max = MAX_MESSAGE_CHARS): string {
  return cleanText(typeof raw === 'string' ? raw.normalize('NFKC') : '', 4 * max).replace(/\s+/g, ' ').replace(/["\u201c\u201d\u201e\u201f\u00ab\u00bb\u300c\u300d\u300e\u300f\uff02]/g, "'").trim().slice(0, max).trim();
}

/** What a client calls itself, for the indicator: a short plain word or two, so that it cannot pass for a text of the app. */
export function clientName(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.normalize('NFKC').replace(/[^A-Za-z0-9 ._-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 24).trim() : '';
  return s || '?';
}

/** Splits a stream into lines; `onTooLong` once a line passes `max`, after which nothing more is read. */
export function lineReader(max: number, onLine: (line: string) => void, onTooLong: () => void): (chunk: string) => void {
  let rest = '';
  let dead = false;
  return (chunk) => {
    if (dead) return;
    rest += chunk;
    for (let i = rest.indexOf('\n'); i >= 0 && !dead; i = rest.indexOf('\n')) {
      const line = rest.slice(0, i);
      rest = rest.slice(i + 1);
      if (line.length > max) { dead = true; onTooLong(); return; }
      if (line.trim()) onLine(line);
    }
    if (rest.length > max) { dead = true; onTooLong(); }
  };
}

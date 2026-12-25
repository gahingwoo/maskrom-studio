// The boot log from the board's serial console: what the main process (main/serial.ts), the page (serial-page.tsx)
// and the tests share. What may be sent: serial-send.ts.

import type { KeyName, Reason } from './serial-send';

/** Rockchip boards talk at 1500000; the others are for other boards and systems. */
export const SPEEDS = [1500000, 921600, 460800, 230400, 115200, 57600, 38400, 19200, 9600] as const;
export const DEFAULT_SPEED = 1500000;

/** The oldest lines go when the log is larger than one of these. */
export const MAX_LINES = 50_000;
export const MAX_CHARS = 8_000_000;
/** A longer line is cut into several. */
export const MAX_LINE = 4096;

/** A port as the page shows it: by its name, not its path. */
export interface Port { id: string; name: string; path: string;
  /** The program that has it open. */ usedBy?: string;
  /** `likely`: somebody has it, and the app cannot see who; `unseen`: it cannot see programs of other users at all. */ use?: 'likely' | 'unseen' }

/** What the app itself notes between the lines. */
export type Mark = 'opened' | 'lost' | 'back' | 'closed' | 'sent';
/** `n` counts up from 1 in one run of the app and is never used again, also after "Clear". */
/** `by`, with the mark `sent`: the program that sent it; null: the person. */
export interface Line { n: number; at: number; text: string; mark?: Mark; by?: string | null;
  /** `sent` without its text: a password; an answer to a question; it did not go out, or only in part. */ note?: 'hidden' | 'typed' | 'failed' }

export type ProblemCode = 'busy' | 'likely' | 'denied' | 'not-there' | 'refused' | 'helper';
export interface Problem { code: ProblemCode; /** The program that has the port, where the system tells. */ holder?: string; modemManager?: boolean; detail?: string }

export interface SerialState {
  open: { port: Port; speed: number; dtr: boolean; since: number; /** The program that asked for it; null: the person's own idea. */ askedBy: string | null;
    /** `waiting`: it was open and is gone; it is opened again when it comes back. */ status: 'opening' | 'open' | 'waiting' } | null;
  problem: Problem | null;
  /** A program asks the person to open a port. */
  request: { key: string; name: string; port: Port | null; speed: number | null } | null;
  /** A program asks to read the log. Its own question, apart from "Allow": the text goes to the assistant's maker. */
  readAsk: { key: string; name: string; cli: boolean } | null;
  /** The person's answers in this run of the app. */
  readers: Array<{ key: string; name: string; allowed: boolean }>;
  /** A program asks to send to the board; a third question, apart from reading. */
  sendAsk: { key: string; name: string; cli: boolean } | null;
  /** The one program that may send now. `free`: not every line is asked for. */
  sender: { key: string; name: string; cli: boolean; free: boolean } | null;
  /** The exact line, or key, it wants to send now. */
  lineAsk: LineAsk | null;
}

export interface LineAsk {
  id: string; name: string;
  text: string; key: KeyName | null; enter: boolean;
  /** What stands on the board's line already: it is one command with this. */
  before: string;
  reasons: Reason[];
}

export interface Stage { text_en: string; text_zh: string; hint_en?: string; hint_zh?: string; stage: string }
/** New lines, the beginning of the next one, and the number of the oldest line that is kept. */
export interface Lines { lines: Line[]; tail: string; first: number; stage: Stage; /** When text last came, in this opening of the port; null: none yet. */ heard: number | null; /** The board waits for something only the person answers. */ asks: 'secret' | 'name' | 'question' | null; /** The program whose line was the last one before that question. */ asksAfter: string | null }

/** The board stopped, or has nothing more to say: after so long without new text the page says so. */
export const QUIET_MS = 30_000;

/** Terminal sequences (colours, cursor moves) and control characters out; a jump to another place of the screen ends the line. */
export function plainText(raw: string): string {
  return raw
    // eslint-disable-next-line no-control-regex
    .replace(/\u001b\[\d*;?\d*[Hf]/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/\u001b\[[0-?]*[ -/]*[@-~]|\u001b[\]PX^_][^\u0007\u001b]*(?:\u0007|\u001b\\)?|\u001b[ -/]*[0-~]|\u001b\[[0-?]*[ -/]*$|\u001b$/g, '')
    .replace(/\t/g, '        ').replace(/\r/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, '');
}

/** Text as it arrives, in pieces of any size, made into lines. */
export class LineMaker {
  private rest = '';
  /** The beginning of the next line. */
  get tail(): string { return plainText(this.rest).split('\n').filter(Boolean).pop() ?? ''; }
  add(text: string): string[] {
    const out: string[] = [];
    const parts = (this.rest + text).split('\n');
    this.rest = parts.pop()!;
    for (const p of parts) out.push(...this.lines(p));
    if (this.rest.length > MAX_LINE) { out.push(...this.lines(this.rest)); this.rest = ''; }
    return out;
  }
  /** What is left when nothing more will come. */
  end(): string[] { const r = this.rest; this.rest = ''; return r ? this.lines(r).filter(Boolean) : []; }
  private lines(raw: string): string[] {
    const all = plainText(raw).split('\n').filter(Boolean);
    return all.length ? all.flatMap((l) => l.match(new RegExp(`[^]{1,${MAX_LINE}}`, 'g')) ?? []) : [''];
  }
}

const two = (n: number, w = 2) => String(n).padStart(w, '0');
export const clock = (at: number): string => { const d = new Date(at); return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}.${two(d.getMilliseconds(), 3)}`; };
const MARK_TEXT: Record<Mark, string> = { opened: 'port opened', lost: 'connection lost, text may be missing here', back: 'connected again', closed: 'port closed', sent: 'sent' };
const NOTE_TEXT = { hidden: '(a password, not kept)', typed: '(an answer to a question, not kept)', failed: '(the line before did not go out, or only a part of it)' };
/** The log as a file: the time of each line, and the app's own notes set off from the board's text. */
export const asFile = (lines: Line[], tail: string): string =>
  `${[...lines.map((l) => (l.mark === 'sent' ? `>>> [${clock(l.at)}] sent by ${l.by === null ? 'you' : `"${l.by}"`}: ${l.note ? NOTE_TEXT[l.note] : l.text}` : `[${clock(l.at)}] ${l.mark ? `--- ${MARK_TEXT[l.mark]} ---` : l.text}`)), ...(tail ? [tail] : [])].join('\n')}\n`;

// The functions an assistant or the command line can call, in one table: the
// launcher offers it over MCP and as commands, the app refuses whatever is
// not in it. Nothing here confirms, starts or changes a write: request_start
// only opens the app's own window. A new function that could do more than
// read needs the design page changed first (docs/dev/ai-control.md).
import texts from '../../ai/texts.json';
import { KEY_NAMES, MAX_SEND } from '../shared/serial-send';
import { SIMPLE_BOARDS } from '../woa/simple-mode';
import { MAX_ANSWER_CHARS, MAX_ANSWERS, MAX_LOG_LINES, MAX_MESSAGE_CHARS, MAX_WAIT_SECONDS, type AssistantTask } from './protocol';

/** Simple mode's tasks, and Windows with Armbian beside it (BOTH), which the pages have as a choice under Windows. */
export const TASKS: AssistantTask[] = ['windows', 'armbian', 'windows-armbian', 'upgrade', 'uefi', 'uefi-keep', 'factory', 'factory-card', 'usb-drive'];

type Prop = { type: 'string'; description: string; enum?: string[]; maxLength?: number } | { type: 'integer'; description: string; minimum: number; maximum: number }
  | { type: 'boolean'; description: string }
  | { type: 'array'; description: string; items: { type: 'string'; maxLength: number }; maxItems: number };
export interface Tool {
  name: string;
  title: string;
  description: string;
  props: Record<string, Prop>;
  required: string[];
  /** Whether nothing but what the app shows and its cache changes. */
  readOnly: boolean;
}

type Name = keyof typeof texts.tools;
type Shape<P extends Prop = Prop> = P extends Prop ? Omit<P, 'description'> : never;
/** One function: its texts, and the shape of its arguments. */
function def(name: Name, title: string, readOnly: boolean, shape: Record<string, Shape> = {}, required: string[] = []): Tool {
  const said = texts.tools[name] as { description: string; input?: Record<string, string> };
  return { name, title, readOnly, required, description: said.description,
    props: Object.fromEntries(Object.entries(shape).map(([k, v]) => [k, { ...v, description: said.input?.[k] ?? '' } as Prop])) };
}
const board: Shape = { type: 'string', enum: SIMPLE_BOARDS };
const plan: Shape = { type: 'string', maxLength: 40 };
/** The pages show_step opens (renderer/assistant-guide.tsx STEPS), and `repair`, which it only names: that page is opened by the person. The Confirm page is not one of them. */
export const STEP_IDS = ['board', 'task', 'file', 'image', 'drive', 'connect', 'repair'];

export const TOOLS: Tool[] = [
  def('get_status', 'What the app is doing', true),
  def('list_boards', 'Boards and what can be done with them', true),
  def('get_connection_steps', 'How to connect the board', true, { board }, ['board']),
  def('list_releases', 'Firmware, Windows tools and Armbian images', true, { board }, ['board']),
  def('list_drives', 'SD cards and USB drives that can be written', true),
  // It moves the pages of the app, so it is not announced as only reading.
  def('plan_task', 'Plan a task', false, { board, task: { type: 'string', enum: TASKS }, image: { type: 'string', maxLength: 80 }, drive: { type: 'string', maxLength: 40 }, iso: { type: 'string', maxLength: 1000 }, armbian: { type: 'string', maxLength: 1000 }, ask_again: { type: 'string', enum: ['yes'] } }, ['board', 'task']),
  // Turns the page and marks a control; chooses, ticks and opens nothing.
  def('show_step', 'Show the person where to click', false, { step: { type: 'string', enum: STEP_IDS } }, ['step']),
  def('download', 'Download what a plan needs', false, { plan_id: plan }, ['plan_id']),
  def('request_start', 'Ask the person to start the plan', false, { plan_id: plan }, ['plan_id']),
  def('withdraw_request', 'Take the request back', false),
  def('get_progress', 'How far it is', true, { wait_seconds: { type: 'integer', minimum: 0, maximum: MAX_WAIT_SECONDS } }),
  def('read_log', 'The log of the job', true, { lines: { type: 'integer', minimum: 1, maximum: MAX_LOG_LINES } }),
  // The boot log (main/serial.ts). None of them opens or closes a port: a person does. send_serial asks the person, for the permission and for each line.
  def('list_ports', 'Serial ports of this computer', true),
  def('request_port', 'Ask the person to open a serial port', false, { port: { type: 'string', maxLength: 40 }, speed: { type: 'integer', minimum: 1200, maximum: 4_000_000 } }),
  def('read_serial', 'The boot log from the serial port', true, { since: { type: 'integer', minimum: 0, maximum: 1_000_000_000 }, lines: { type: 'integer', minimum: 1, maximum: MAX_LOG_LINES }, wait_seconds: { type: 'integer', minimum: 0, maximum: MAX_WAIT_SECONDS } }),
  def('send_serial', 'Send one line or key to the board, after the person agreed', false, { text: { type: 'string', maxLength: MAX_SEND }, key: { type: 'string', enum: KEY_NAMES }, enter: { type: 'boolean' },
    wait_for: { type: 'string', maxLength: 200 }, timeout: { type: 'integer', minimum: 1, maximum: MAX_WAIT_SECONDS }, send_id: { type: 'string', maxLength: 40 } }),
  def('release_port', 'End the request for the serial port', false),
  // A short text in the app's window, shown as the assistant's own words (renderer/assistant-guide.tsx AssistantMessage). Its buttons answer the assistant and do nothing else.
  def('message_user', 'Write a short message to the person in the app', false, { text: { type: 'string', maxLength: MAX_MESSAGE_CHARS }, answers: { type: 'array', items: { type: 'string', maxLength: MAX_ANSWER_CHARS }, maxItems: MAX_ANSWERS }, wait_seconds: { type: 'integer', minimum: 0, maximum: MAX_WAIT_SECONDS } }, ['text']),
  def('explain_error', 'What a code means', true, { code: { type: 'string', maxLength: 40 } }, ['code']),
];

export const tool = (name: unknown): Tool | undefined => TOOLS.find((x) => x.name === name);

/** The JSON Schema of a function's arguments. Nothing else is taken: an argument that is not in it is an error, not ignored. */
export const inputSchema = (x: Tool) => ({ type: 'object' as const, properties: x.props as Record<string, object>, required: x.required, additionalProperties: false });

/** What is wrong with the arguments, or null. Checked in the app, whatever the launcher let through. */
export function argumentProblem(x: Tool, args: unknown): string | null {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return 'the arguments are not an object';
  const a = args as Record<string, unknown>;
  for (const k of Object.keys(a)) if (!Object.hasOwn(x.props, k)) return 'there is an argument this function does not have';
  for (const k of x.required) if (a[k] === undefined) return `${k} is missing`;
  for (const [k, p] of Object.entries(x.props)) {
    const v = a[k];
    if (v === undefined) continue;
    if (p.type === 'boolean') {
      if (typeof v !== 'boolean') return `${k} is not true or false`;
    } else if (p.type === 'integer') {
      if (!Number.isInteger(v) || (v as number) < p.minimum || (v as number) > p.maximum) return `${k} is not a whole number from ${p.minimum} to ${p.maximum}`;
    } else if (p.type === 'array') {
      if (!Array.isArray(v) || v.length > p.maxItems || v.some((x) => typeof x !== 'string' || !x.trim() || x.length > p.items.maxLength)) return `${k} is not a list of at most ${p.maxItems} texts of at most ${p.items.maxLength} characters`;
    } else if (typeof v !== 'string' || v.length > (p.maxLength ?? 40) || (p.enum && !p.enum.includes(v))) return `${k} is not one of the values it can have`;
  }
  return null;
}

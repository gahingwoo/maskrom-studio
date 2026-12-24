// The words for what the app does, as get_status and get_progress say them
// (`state`, `activity`). One table: the page (renderer/assistant.tsx) gives
// only these, the command line (cli.ts) and an assistant's texts read only
// these. A new one is added here first; test/ai-states.test.ts holds the page
// and the command line to it.

export const STATES = [
  'idle', 'waiting_for_person_to_allow', 'waiting_for_person', 'waiting_for_choice',
  'downloading', 'preparing', 'running',
  'succeeded', 'refused', 'ended', 'failed',
] as const;
export type State = typeof STATES[number];

/** The person has to do something in the window. */
export const WAITS: readonly State[] = ['waiting_for_choice', 'waiting_for_person'];
/** The app works; nothing is asked of anybody. */
export const RUNS: readonly State[] = ['preparing', 'running', 'downloading'];
/** A request, download or job is over, and this is how. */
export const ENDS: readonly State[] = ['succeeded', 'refused', 'ended', 'failed'];

export const isState = (x: unknown): x is State => typeof x === 'string' && (STATES as readonly string[]).includes(x);
/** Something goes on that a caller can wait for. A word this version does not know counts: a newer app is not "over". */
export const goesOn = (x: unknown): boolean => (typeof x === 'string' && !isState(x) && x !== 'unknown' && !['ready', 'missing', 'blocked', 'shown', 'answered', 'closed', 'hidden'].includes(x)) || WAITS.includes(x as State) || RUNS.includes(x as State);

/** What is on USB (`connected.state`); `not_needed`: the task writes a card or drive of this computer. */
export const BOARD_STATES = ['none', 'several', 'unknown_chip', 'no_driver', 'wrong_driver', 'other_chip', 'ready', 'not_needed'] as const;

/** How a job ended when the page no longer showed it (`last_job.state`, main/ai-server.ts): said so, not guessed. */
export const JOB_UNKNOWN = 'unknown';
/** `state` in the answers of other functions than get_status and get_progress: a plan's, a message's. They are in none of the groups, and nothing waits on them. */
export const OTHER_STATES = ['ready', 'missing', 'blocked', 'shown', 'answered', 'closed', 'hidden'] as const;

// The words for what the app does are one table (src/ai/states.ts): the page
// gives no other, and the command line has a word for each and does not take
// one it does not know for the end of a job.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { stateWord } from '../src/ai/cli-text';
import { BOARD_STATES, ENDS, goesOn, JOB_UNKNOWN, OTHER_STATES, RUNS, STATES, WAITS } from '../src/ai/states';

const src = (f: string) => readFileSync(join(__dirname, '..', f), 'utf8');

describe('the states an assistant and the command line are told', () => {
  it('the page and the app give only the ones in the table', () => {
    // "kept" is the page's own note that the person kept their choice; it goes out as idle with a code.
    const known = new Set<string>([...STATES, ...BOARD_STATES, ...OTHER_STATES, JOB_UNKNOWN, 'kept']);
    for (const f of ['src/renderer/assistant.tsx', 'src/main/ai-server.ts']) {
      const used = [...src(f).matchAll(/\bstate: '([a-z_]+)'/g)].map((m) => m[1]);
      expect(used.length, f).toBeGreaterThan(0);
      for (const s of used) expect(known.has(s), `${f}: ${s}`).toBe(true);
    }
  });

  it('each is in one group at most, and the command line has a word for it', () => {
    const groups = [...WAITS, ...RUNS, ...ENDS];
    expect(new Set(groups).size).toBe(groups.length);
    for (const s of [...STATES, ...BOARD_STATES.filter((x) => x !== 'not_needed')]) expect(stateWord(s, 'zh-CN'), s).toMatch(/[\u4e00-\u9fff]/);
  });

  it('a word of a newer app is not the end of a job', () => {
    expect(goesOn('writing_over_usb_disk')).toBe(true);
    for (const s of [...WAITS, ...RUNS]) expect(goesOn(s), s).toBe(true);
    for (const s of [...ENDS, ...OTHER_STATES, JOB_UNKNOWN, 'idle', 'waiting_for_person_to_allow', undefined, 7]) expect(goesOn(s), String(s)).toBe(false);
  });
});

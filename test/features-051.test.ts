// What Maskrom Studio 0.5.1 offered on each board, computer and with the catalog of its release, recorded from its own
// code (tag v0.5.1) before shared/features.ts took over. A line that changes is something people could do and now cannot,
// or the other way round: only the maintainer decides that, normally in the catalog and not here.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { offered, start, type Mode, type World } from '../src/job';
import { FEATURES, feature, featureGate, type FeatureId } from '../src/shared/features';
import { MASKROM_FUNCTIONS, type TestMode } from '../src/shared/maskrom-host';
import { WOA_BOARDS, woaBoard, type BoardId } from '../src/woa/boards';
import { world } from './one-core/worlds';

const FILE = join(__dirname, 'fixtures', 'features-0.5.1.json');
// catalog/windows-maskrom.json as it is published for 0.5.1.
const since = (fn: string, board: string) => ({ function: fn, board, fixedIn: '0.5.1', reason: { en: 'It needs Maskrom Studio 0.5.1 or later.', 'zh-CN': '需要 Maskrom Studio 0.5.1 或更新的版本。' } });
const CATALOG = { open: { 'windows-armbian': ['tspi3m'], armbian: ['tspi4m'], 'windows-emmc': ['tspi4m'] }, closed: [since('windows-armbian', 'tspi3m'), since('armbian', 'tspi4m'), since('windows-emmc', 'tspi4m')] };

function all(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const platform of ['linux', 'darwin', 'win32', 'win32-arm']) for (const test of [null, 'build', 'dev'] as TestMode[]) for (const catalog of [false, true]) {
    if (platform !== 'win32' && test) continue;
    const gate = featureGate(catalog ? { windowsMaskrom: CATALOG, features: { features: [] } } : null, '0.5.2');
    for (const b of WOA_BOARDS) {
      const real = platform === 'win32-arm' ? 'win32' : platform;
      const at = `${platform}${test ? ` ${test}` : ''}${catalog ? ' catalog' : ''} ${b.id}`;
      out[`${at} over MaskROM`] = MASKROM_FUNCTIONS.filter((fn) => feature(fn, b.id, { platform: real, rockusb: platform === 'win32' ? { test } : null, gate }).state === 'open').join(' ');
      const w0 = world('usual', b.id);
      const w: World = { ...w0, platform: real, rockusb: platform === 'win32' ? { test } : null, releases: { ...w0.releases!, gate } };
      for (const mode of ['simple', 'advanced'] as Mode[]) out[`${at} ${mode}`] = offered({ ...start(mode), board: b.id }, w).map((x) => `${x.task}${x.on ? '' : ' (off)'}`).join(' ');
    }
  }
  return out;
}

describe('what 0.5.1 could do', () => {
  const now = all();
  const then = JSON.parse(readFileSync(FILE, 'utf8')) as Record<string, string>;
  // 0.5.1 answered for every board, also for a function the board does not have; the pages never offered those.
  const wired = (id: string, b: string) => { const w = FEATURES[id as FeatureId].wired; return w === 'app' || w(woaBoard(b as BoardId)!); };
  for (const [at, was] of Object.entries(then)) {
    const board = / (\w+) (over MaskROM|simple|advanced)$/.exec(at)!;
    it(at, () => expect(now[at]).toBe(board[2] === 'over MaskROM' ? was.split(' ').filter((x) => x && wired(x, board[1])).join(' ') : was));
  }
  it('and nothing more is asked', () => expect(Object.keys(now)).toEqual(Object.keys(then)));
});

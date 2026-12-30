// The group "More boards" (src/woa/more-boards.ts): the table against what the firmware project builds and what the
// boards' device trees have, the release files each board may take, the eMMC writes, the switch, and the page.
import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { here, moreBoards, offered, start, pickBoard, pickTask, job, say } from '../src/job';
import { featureGate, feature, FEATURE_IDS, FEATURES, type FeatureGate } from '../src/shared/features';
import { translator } from '../src/shared/i18n';
import { MESSAGES } from '../src/renderer/messages';
import { firmwareTargets, maskromSteps, MORE_BOARDS, WOA_BOARDS, woaBoard, type WoaBoard } from '../src/woa/boards';
import { MORE_BOARD_LIST } from '../src/woa/more-boards';
import { LOADERS } from '../src/maskrom/loaders';
import { firmwareImageProblem } from '../src/woa/firmware-file';
import { firmwareRegions } from '../src/woa/firmware-plan';
import { bytesSource } from '../src/woa/pieces';
import { backupFileProblem, readPreWriteBackup } from '../src/woa/pre-write-backup';
import { assetMatches, noReleaseYet, otherUefiRelease, parseSums, type GithubRelease } from '../src/woa/releases';
import { emmcStorageProblem } from '../src/woa/armbian-once';
import { openPage, releases as pageReleases, type Opened } from './page-harness';
import { rk3588Image, rk3588Store, RK3588_IMAGE_SECTORS } from './rk3588-fixture';
import { world } from './one-core/worlds';

const FACTS = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'more-boards.json'), 'utf8')) as {
  configs: string[]; trees: Record<string, { tree: string; on: string[] }>;
  features: { boards: Record<string, { images: Array<{ file: string; sha256: string; size: number }>; features: Record<string, { built: boolean; default?: string }> }> };
};
const ON = [{ feature: 'more-boards', boards: 'all', on: true }];
const gateOf = (features: unknown[]) => featureGate({ features: { features } }, '0.6.0');
const SECTOR = 512;
const rock = woaBoard('rock-5b')!, pi = woaBoard('orangepi-5')!, itx = woaBoard('itx-3588j')!;

describe('the table', () => {
  it('has every board the firmware project builds for, but the two the app knows by themselves', () => {
    const own = WOA_BOARDS.flatMap((b) => b.otherUefi?.device ?? []);
    expect(own.sort()).toEqual(['orangepi-5pro', 'tspi-4m']);
    expect(MORE_BOARD_LIST.map((b) => b.id).sort()).toEqual(FACTS.configs.filter((x) => !own.includes(x)));
    // FEATURES.json has two of them under the app's names.
    const listed = Object.keys(FACTS.features.boards).map((x) => ({ tspi4m: 'tspi-4m', opi5pro: 'orangepi-5pro' })[x] ?? x);
    expect(listed.sort()).toEqual(FACTS.configs);
  });
  it('says of each what the image and the device tree say', () => {
    for (const b of MORE_BOARD_LIST) {
      expect(b.npu, b.id).toBe(FACTS.features.boards[b.id].features.npu.default === 'on');
      expect(b.media, b.id).toEqual(FACTS.trees[b.id].on);
      expect(b.name.toLowerCase(), b.id).toContain(b.maker.toLowerCase());
      expect(b.media.length, b.id).toBeGreaterThan(0);
    }
  });
  it('is in the order of the page: by maker, then name', () => {
    const by = [...MORE_BOARD_LIST].sort((a, b) => a.maker.localeCompare(b.maker, 'en', { sensitivity: 'base' }) || a.name.localeCompare(b.name, 'en', { numeric: true }));
    expect(MORE_BOARD_LIST.map((b) => b.id)).toEqual(by.map((b) => b.id));
  });
  it('makes boards with a loader the app has, no id twice, and words in both languages', () => {
    const ids = [...WOA_BOARDS, ...MORE_BOARDS].map((b) => b.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const b of MORE_BOARDS) {
      expect(woaBoard(b.id)).toBe(b);
      expect(LOADERS[b.loader], b.id).toBeTruthy();
      const m = maskromSteps(b);
      const keys = [...m.steps.map((_s, i) => `maskrom.${b.id}.${i + 1}`), `maskrom.${b.id}.note`, `s.ready.${b.id}.1`, `s.ready.cable.${b.id}`, `board.maskrom.${b.id}`,
        ...firmwareTargets(b).flatMap((t) => ['note', 'erases', 'done'].map((f) => `fw.${b.id}.${t.id}.${f}`)),
        ...(b.sdBoot ? [`sd.boot.${b.sdBoot}.title`, `sd.boot.${b.sdBoot}.uefi`, `next.drive.${b.sdBoot}`] : [])];
      expect(keys.filter((k) => !MESSAGES[k]?.['zh-CN']), b.id).toEqual([]);
    }
  });
});

describe('the image of a release', () => {
  /** A release made of the CI build's list, its files under the names a release gives them. */
  const release = (o: { features?: (x: string) => string; sums?: (x: string) => string } = {}) => {
    const text = (o.features ?? ((x) => x))(JSON.stringify({ ...FACTS.features }).replaceAll('_UEFI_CI_1d89f55', '_UEFI_Release_v9'));
    const files = Object.values(FACTS.features.boards).flatMap((b) => b.images).map((i) => ({ name: i.file.replace('_UEFI_CI_1d89f55', '_UEFI_Release_v9'), sha: i.sha256, size: i.size }));
    const sums = (o.sums ?? ((x) => x))([...files, { name: 'FEATURES.json', sha: createHash('sha256').update(text).digest('hex'), size: text.length }].map((f) => `${f.sha}  ${f.name}`).join('\n'));
    const rel = { tag_name: 'v9', assets: [...files, { name: 'FEATURES.json', size: 1 }].map((f) => ({ name: f.name, size: f.size, browser_download_url: `https://example.invalid/${f.name}` })) } as GithubRelease;
    return { take: (b: WoaBoard) => otherUefiRelease([rel], b.otherUefi!, async () => parseSums(sums), { board: b.id, fetch: async () => new Response(text) }) };
  };
  it('is the board\'s own, by its name, FEATURES.json and SHA256SUMS.txt', async () => {
    const r = release();
    for (const b of MORE_BOARDS) {
      const x = await r.take(b);
      if (typeof x === 'string') throw new Error(`${b.id}: ${x}`);
      expect(x).toMatchObject({ project: 'edk2-rk3588', tag: 'v9', asset: { file: `${b.id}_UEFI_Release_v9.img`, sha256: FACTS.features.boards[b.id].images[0].sha256 } });
    }
    expect(assetMatches(rock.otherUefi!.asset, 'rock-5bplus_UEFI_Release_v9.img')).toBe(false);
    expect(assetMatches(rock.otherUefi!.asset, 'rock-5b_UEFI_CI_1d89f55.img')).toBe(false);
  });
  it('is not taken when one of the lists disagrees', async () => {
    const mine = FACTS.features.boards['rock-5b'].images[0].sha256, other = FACTS.features.boards['rock-5a'].images[0].sha256;
    expect(await release({ features: (x) => x.replace('"rock-5b_UEFI', '"rock-5x_UEFI') }).take(rock)).toMatch(/does not name rock-5b_UEFI_Release_v9\.img as the image of rock-5b$/);
    expect(await release({ features: (x) => x.replace('"rock-5b":', '"rock-5c":') }).take(rock)).toMatch(/does not name/);
    expect(await release({ features: (x) => x.replace(mine, other) }).take(rock)).toMatch(/with this SHA-256/);
    expect(await release({ sums: (x) => x.replace(`${mine}  rock-5b_`, `${mine}  rock-5c_`) }).take(rock)).toMatch(/no SHA-256|SHA256SUMS\.txt does not have/);
    expect(await release({ sums: (x) => x.replace(/^\w+ {2}FEATURES\.json$/m, `${mine}  FEATURES.json`) }).take(rock)).toMatch(/does not match its SHA-256/);
    expect(await otherUefiRelease([], rock.otherUefi!, async () => new Map())).toBe(noReleaseYet(rock.otherUefi!));
  });
});

describe('writing it', () => {
  const image = (o: Parameters<typeof rk3588Image>[0] = {}) => rk3588Image({ device: 'rock-5b', ...o });
  const storage = (at0: Uint8Array, capacity: number | null, store?: Uint8Array) => {
    const disk = new Uint8Array(32 << 20);
    disk.set(at0);
    if (store) disk.set(store, 15872 * SECTOR);
    return { capacity, head: disk.slice(0, 34 * SECTOR), read: async (lba: number, n: number) => disk.slice(lba * SECTOR, (lba + n) * SECTOR) };
  };
  const [whole, keep] = firmwareTargets(rock);
  it('onto the eMMC only where the board has one', () => {
    expect(firmwareTargets(rock).map((x) => x.id)).toEqual(['uefi', 'uefi-keep']);
    expect(firmwareTargets(pi)).toEqual([]);
  });
  it('puts the image where the TaishanPi 4M has it', async () => {
    const w = await firmwareRegions(rock, whole, bytesSource(image()), storage(new Uint8Array(0), 62e9));
    if ('stop' in w) throw new Error(w.stop);
    expect(w.regions.map((r) => [r.lba, r.source.size / SECTOR])).toEqual([[0, RK3588_IMAGE_SECTORS]]);
    const k = await firmwareRegions(rock, keep, bytesSource(image()), storage(image({ seed: 9 }), 62e9, rk3588Store()));
    if ('stop' in k) throw new Error(k.stop);
    expect(k.regions[0].lba).toBe(34);
  });
  it('never another board\'s image, and nothing onto a flash chip in place of the eMMC', async () => {
    const blank = storage(new Uint8Array(0), 62e9);
    for (const t of [whole, keep]) expect(await firmwareRegions(rock, t, bytesSource(image({ device: 'rock-5bplus' })), blank)).toMatchObject({ stop: expect.stringMatching(/built for "rock-5bplus", not for "rock-5b".*Nothing was written/) });
    expect(await firmwareImageProblem(rock, 'x.img', image({ device: 'rock-5a' }))).toMatch(/built for "rock-5a"/);
    expect(await firmwareImageProblem(rock, 'x.img', image())).toBeNull();
    for (const size of [16 << 20, 32 << 20, null]) expect(await firmwareRegions(rock, whole, bytesSource(image()), storage(new Uint8Array(0), size))).toMatchObject({ stop: expect.stringMatching(/storage the loader selected|loader selected a storage.*Nothing was written/i) });
    expect(emmcStorageProblem(rock, 16 << 20)).toMatch(/Nothing was written/);
  });
  it('after a copy of the first 16 MiB, partition table and boot loader', async () => {
    const factory = new Uint8Array(20 << 20).map((_x, i) => (i * 31) & 255);
    const b = (await readPreWriteBackup('rock-5b', storage(factory, 62e9), () => {}))!;
    const f = b.files.find((x) => x.name === 'emmc-sectors-0-32767.bin')!;
    expect(Buffer.compare(f.data, factory.subarray(0, 16 << 20))).toBe(0);
    expect(b.files.map(backupFileProblem)).toEqual(b.files.map(() => null));
    expect(b.notes.join('\n')).toMatch(/To go back/);
    expect((await readPreWriteBackup('tspi4m', storage(factory, 62e9), () => {}))!.files.map((x) => x.name)).toEqual(['gpt-sectors-0-33.bin']);
  });
});

describe('the switch', () => {
  const at = (platform: string, gate?: FeatureGate) => {
    const w = world('usual', 'tspi3m'), r = pageReleases();
    return { ...w, platform, rockusb: platform === 'win32' ? { test: null } : null, releases: { ...r, ...(gate ? { gate } : {}),
      boardUefi: { ...r.boardUefi, ...Object.fromEntries(MORE_BOARDS.map((b) => [b.id, { project: 'edk2-rk3588', tag: 'v9', url: null, file: `${b.id}.img`, size: 7e6 }])) } } } as typeof w;
  };
  const tasks = (b: WoaBoard, platform: string, gate?: FeatureGate, mode: 'simple' | 'advanced' = 'advanced') => offered({ ...start(mode), board: b.id }, at(platform, gate)).map((x) => x.task);
  it('is closed, and then nothing of these boards is there, on every system', () => {
    for (const p of ['linux', 'darwin', 'win32']) {
      expect(moreBoards(at(p))).toEqual([]);
      for (const b of MORE_BOARDS) {
        expect(FEATURE_IDS.filter((id) => FEATURES[id].wired !== 'app' && !['hidden', 'none'].includes(feature(id, b.id, here(at(p))).state)), b.id).toEqual([]);
        expect(tasks(b, p)).toEqual([]);
      }
    }
  });
  it('opens the firmware writes and nothing else, the same in both modes', () => {
    for (const mode of ['simple', 'advanced'] as const) {
      expect(tasks(rock, 'linux', gateOf(ON), mode)).toEqual(['uefi', 'uefi-keep', 'uefi-sd']);
      expect(tasks(pi, 'darwin', gateOf(ON), mode)).toEqual(['uefi-sd']);
      expect(tasks(itx, 'linux', gateOf(ON), mode)).toEqual(['uefi', 'uefi-keep']);
    }
    expect(moreBoards(at('linux', gateOf(ON)))).toEqual(MORE_BOARDS);
  });
  it('opens one board or one system, too', () => {
    const one = gateOf([{ feature: 'more-boards', boards: ['rock-5b', 'orangepi-5'], platforms: ['linux'], on: true }]);
    expect(moreBoards(at('linux', one)).map((b) => b.id)).toEqual(['orangepi-5', 'rock-5b']);
    expect(moreBoards(at('darwin', one))).toEqual([]);
  });
  it('shows on Windows what works there: the card, and MaskROM once the catalog opens it', () => {
    const list = moreBoards(at('win32', gateOf(ON))).map((b) => b.id);
    expect(list).not.toContain('itx-3588j');
    expect(list).toHaveLength(MORE_BOARDS.filter((b) => b.more!.media.includes('sd')).length);
    expect(tasks(rock, 'win32', gateOf(ON))).toEqual(['uefi-sd']);
    expect(tasks(rock, 'win32', gateOf([...ON, { feature: 'firmware', boards: ['rock-5b'], platforms: ['windows'], on: true }]))).toEqual(['uefi', 'uefi-sd']);
  });
  it('leaves out a board no release has an image for', () => {
    const w = at('linux', gateOf(ON));
    delete w.releases!.boardUefi!['rock-5b' as never];
    expect(moreBoards(w)).not.toContain(rock);
  });
  it('the card job needs a drive and says when the board starts from it', () => {
    const w = at('linux', gateOf(ON)), c = pickTask(pickBoard(start('advanced'), w, pi.id), 'uefi-sd'), j = job(c, w);
    expect(j.missing.map((x) => x.id)).toEqual(['drive', 'tick']);
    expect(j.facts.fn).toBeNull();
    const speaker = { t: translator(MESSAGES, 'en'), lang: 'en' as const, msg: (x: string) => x };
    const rows = j.summary.full.map((r) => say(r[1], speaker)).join('\n');
    expect(rows).toContain('edk2-rk3588 v9, orangepi-5.img');
    expect(rows).toMatch(/only while there is no boot loader on its eMMC or in its SPI flash/);
  });
});

describe('the page', () => {
  let open: Opened[] = [];
  afterEach(() => { for (const p of open) p.close(); open = []; });
  const page = async (o: { on?: boolean; lang?: 'en' | 'zh-CN'; mode?: 'simple' | 'advanced' } = {}) => {
    const r = pageReleases();
    if (o.on !== false) r.gate = gateOf(ON);
    for (const b of MORE_BOARDS) r.boardUefi![b.id] = { project: 'edk2-rk3588', tag: 'v9', url: null, file: `${b.id}_UEFI_Release_v9.img`, size: 7e6 } as never;
    const p = await openPage({ lang: o.lang ?? 'en', mode: o.mode ?? 'simple', api: { releases: async () => r } });
    open.push(p);
    return p;
  };
  const toggle = (p: Opened) => p.$<HTMLButtonElement>('#more-boards');
  it('has no group while the switch is closed', async () => {
    const p = await page({ on: false });
    await p.until(() => p.$('#s-board-tspi3m'), 'the boards');
    expect(toggle(p)).toBeNull();
  });
  for (const mode of ['simple', 'advanced'] as const) it(`folds the group away, and opens it again for a board of it: ${mode}`, async () => {
    const p = await page({ mode });
    await p.until(() => toggle(p), 'the group');
    expect(toggle(p)!.textContent).toBe('More boards');
    expect(toggle(p)!.getAttribute('aria-expanded')).toBe('false');
    expect(p.$('#more-boards-list')!.hasAttribute('hidden')).toBe(true);
    await p.click('#more-boards');
    expect(toggle(p)!.getAttribute('aria-expanded')).toBe('true');
    expect([...p.doc.querySelectorAll('#more-boards-list input[type=radio]')].map((x) => x.id)).toEqual(MORE_BOARDS.map((b) => `board-${b.id}`));
    expect(p.$('label[for="board-rock-5a"]')!.textContent).toBe('Radxa ROCK 5A RK3588S');
    expect(p.$('#more-boards-list img')).toBeNull();
    expect(p.$<HTMLAnchorElement>('#more-report')!.href).toBe('https://github.com/gahingwoo/wddm-mali/issues/new?template=board_report.yml');
    await p.click('#board-rock-5b');
    await p.next();
    const name = mode === 'simple' ? 's-task' : 'task';
    await p.until(() => p.$(`#${name}-uefi`), 'the tasks');
    expect([...p.doc.querySelectorAll('main input[type=radio]')].map((x) => x.id)).toEqual([`${name}-uefi`, `${name}-uefi-keep`, `${name}-uefi-sd`]);
    expect(p.text()).not.toContain('More choices are in Advanced mode');
    expect(p.$<HTMLAnchorElement>('#task-more-windows')!.href).toContain('github.com/gahingwoo/woa-rockchip');
    await p.click([...p.doc.querySelectorAll('.pf-v6-c-wizard__footer button')].find((x) => x.textContent === 'Back')!);
    await p.until(() => toggle(p)?.getAttribute('aria-expanded') === 'true', 'the group, open');
    expect(p.$<HTMLInputElement>('#board-rock-5b')!.checked).toBe(true);
  });
  it('speaks Chinese', async () => {
    const p = await page({ lang: 'zh-CN' });
    await p.click('#more-boards');
    expect(toggle(p)!.textContent).toBe('更多开发板');
    expect(p.$('#more-boards-list')!.textContent).toContain('我们手上没有这些板子');
    await p.click('#board-orangepi-5');
    await p.next();
    await p.until(() => p.$('#s-task-uefi-sd'), 'the task');
    expect(p.text()).toContain('只有在 eMMC 和 SPI 闪存里都没有引导程序时');
  });
});

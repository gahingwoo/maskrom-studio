// What the page says is checked after a write, against what the MaskROM worker really compares (woa-worker.ts).
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { facts, NOTHING_KNOWN, start, type Choices, type Facts } from '../src/job';
import { checkedHow } from '../src/job/summary';
import { MESSAGES } from '../src/renderer/messages';

const keys = (x: unknown): string[] => (Array.isArray(x) ? x.flatMap(keys) : x && typeof x === 'object' && 'key' in x ? [(x as { key: string }).key] : []);
const said = (f: Partial<Facts>, c: Partial<Choices> = {}) => keys(checkedHow({ ...start('simple'), writeWay: 'maskrom', ...c }, { ...facts(start('simple'), NOTHING_KNOWN), fn: 'x', staged: true, ...f } as unknown as Facts)).map((k) => k.replace('cf.checked.', ''));

it('over MaskROM: the start, the rest as it is, Windows by the board, and Armbian by nothing', () => {
  expect(said({ task: 'windows', fresh: true })).toEqual(['head', 'rest', 'windows']);
  expect(said({ task: 'windows', fresh: false })).toEqual(['table', 'rest', 'windows']);
  expect(said({ task: 'windows', fresh: true, hybridEmmc: true })).toEqual(['head', 'rest', 'windows', 'armbian']);
  expect(said({ task: 'windows', fresh: true, staged: false }), 'built on this PC: the board installs nothing').toEqual(['review.checked.host.disk', 'head', 'rest']);
  expect(said({ task: 'armbian', restoreTask: true, fresh: false })).toEqual(['head', 'rest']);
  expect(said({ task: 'armbian', restoreTask: false, fresh: false })).toEqual(['table', 'rest']);
});
it('as a USB disk: everything, and what holds when that does not work; offered only where the board can', () => {
  expect(said({ task: 'windows', fresh: true, usbDisk: true, hybridEmmc: true }, { writeWay: 'auto' })).toEqual(['usb', 'head', 'rest', 'windows', 'armbian']);
  expect(said({ task: 'windows', fresh: true, usbDisk: true })).toContain('useUsb');
  expect(said({ task: 'windows', fresh: true, usbDisk: false })).not.toContain('useUsb');
  expect(said({ task: 'windows', windowsToDrive: true })).toEqual(['full']);
});
it('the worker compares no more than that: the first 32 MiB only with a new firmware or a whole image', () => {
  const src = readFileSync(new URL('../src/woa/woa-worker.ts', import.meta.url), 'utf8');
  const job = (kind: string) => src.slice(src.indexOf(`job.kind === '${kind}') {`), src.indexOf('confirm,', src.indexOf(`job.kind === '${kind}') {`)));
  for (const k of ['stage', 'vhd', 'armbian-keep']) expect(job(k), k).toContain('...(job.fresh ? { checkHeadBytes: TRUSTED_READ_BYTES } : {})');
  for (const k of ['whole', 'factory']) expect(job(k), k).toMatch(/resetAfter: job\.resetAfter, checkHeadBytes: TRUSTED_READ_BYTES/);
});
it('no text says that the board checks Armbian', () => {
  for (const [k, v] of Object.entries(MESSAGES)) expect(/the board checks the image itself|开发板安装时会自行校验映像/.test(v.en + v['zh-CN']), k).toBe(false);
});

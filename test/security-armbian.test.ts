// Armbian's signature says who signed a file, not which image it is, and the name comes from the unsigned .sha: a
// mirror could give out another signed image, an older one or another board's, under the expected name. The file
// must be the one of the index (main/restore.ts).
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findOfferedArmbian, offerDifference, type FetchFn } from '../src/main/restore';
import { ARMBIAN_INDEX, type ArmbianOffer } from '../src/woa/armbian-restore';

const asc = readFileSync(join(__dirname, 'fixtures', 'openpgp', 'Armbian_community_26.11.0-trunk.137_Lckfb-taishanpi-3m_trixie_vendor_6.1.172_minimal.img.xz.asc'), 'utf8');
const ID = 'Trixie_vendor_minimal';
const fileOf = (version: string) => `Armbian_community_${version}_Lckfb-taishanpi-3m_trixie_vendor_6.1.172_minimal.img.xz`;
const offer = (o: Partial<ArmbianOffer> = {}): ArmbianOffer => ({ id: ID, distro: 'trixie', branch: 'vendor', variant: 'minimal', desktop: false,
  version: '26.11.1', kernel: '6.1.172', size: 3000, date: '2026-11-20', promoted: true, nightly: false, ...o });
const indexOf = (o: ArmbianOffer) => ({ assets: [{ board_slug: 'lckfb-taishanpi-3m', file_extension: 'img.xz', file_application: '', distro: o.distro, branch: o.branch, variant: o.variant,
  redi_url: `https://dl.armbian.com/${o.nightly ? 'nightly/' : ''}lckfb-taishanpi-3m/${ID}`, file_size: String(o.size), file_date: '2026-11-21T00:00:00Z', promoted: 'true',
  armbian_version: o.version, kernel_version: o.kernel }] });

/** A mirror that serves a file of `size` bytes under the name of `version`; `index` is what github.armbian.com says now. */
function server(version: string, size: number, index?: ArmbianOffer): { fetch: FetchFn; asked: string[] } {
  const asked: string[] = [];
  const fetch: FetchFn = async (url, init) => {
    asked.push(`${init?.method ?? 'GET'} ${url}`);
    if (url === ARMBIAN_INDEX) return index ? new Response(JSON.stringify(indexOf(index))) : new Response('', { status: 500 });
    if (url.endsWith('.sha')) return new Response(`${'a'.repeat(64)} ${fileOf(version)}\n`);
    if (url.endsWith('.asc')) return new Response(asc);
    if (init?.headers?.Range) return new Response('', { status: 200 });
    const r = new Response(null, { headers: { 'content-length': String(size) } });
    Object.defineProperty(r, 'url', { value: `https://mirror.example/${fileOf(version)}` });
    return r;
  };
  return { fetch, asked };
}
const indexReads = (asked: string[]) => asked.filter((a) => a.endsWith(ARMBIAN_INDEX)).length;

describe('the Armbian image that is found is the one of the index', () => {
  it('tells size and version, and compares only what the index says', () => {
    expect(offerDifference({ size: 3000, version: '26.11.1' }, { size: 3000, version: '26.11.1' })).toBeNull();
    expect(offerDifference({ size: 2999, version: '26.11.1' }, { size: 3000, version: '26.11.1' })).toBe('size');
    expect(offerDifference({ size: 3000, version: '26.8.0' }, { size: 3000, version: '26.11.1' })).toBe('version');
    expect(offerDifference({ size: 2999, version: '26.8.0' }, undefined)).toBeNull();
    expect(offerDifference({ size: 2999, version: '26.8.0' }, {})).toBeNull();
    expect(offerDifference({ size: 2999, version: '26.11.1' }, { version: '26.11.1' })).toBeNull();
    expect(offerDifference({ size: 3000, version: '26.8.0' }, { size: 3000, version: '' })).toBeNull();
  });

  it('a release: the file of the index is taken, and the index is not read again', async () => {
    const s = server('26.11.1', 3000);
    const r = await findOfferedArmbian('tspi3m', ID, offer(), s.fetch);
    expect(r).toMatchObject({ reread: false, image: { size: 3000, version: '26.11.1' } });
    expect(indexReads(s.asked)).toBe(0);
  });

  it('a release: another signed image under the expected name is refused, by its size or by its version', async () => {
    // The name the mirror gives is the expected one; the file behind it is another image of Armbian.
    await expect(findOfferedArmbian('tspi3m', ID, offer(), server('26.11.1', 2000, offer()).fetch)).rejects.toThrow(/another size than Armbian's list.*Nothing was downloaded/);
    const old = server('26.8.0', 3000, offer());
    await expect(findOfferedArmbian('tspi3m', ID, offer(), old.fetch)).rejects.toThrow(/another version/);
    expect(indexReads(old.asked)).toBe(0);
  });

  it.each([['a nightly build', offer({ nightly: true, version: '26.11.0-trunk.140' })], ['a build of the trunk', offer({ version: '26.11.0-trunk.140' })]])(
    '%s: the index is read once more, and the file must be the one of the new index', async (_n, old) => {
      const now = { ...old, version: '26.11.0-trunk.141', size: 3100 };
      const s = server(now.version, now.size, now);
      const r = await findOfferedArmbian('tspi3m', ID, old, s.fetch);
      expect(r).toMatchObject({ reread: true, image: { size: 3100, version: '26.11.0-trunk.141' } });
      expect(indexReads(s.asked)).toBe(1);
      // The new index names another file than the mirror gives: refused, after one more look and no more.
      const bad = server('26.11.0-trunk.141', 2000, now);
      await expect(findOfferedArmbian('tspi3m', ID, old, bad.fetch)).rejects.toThrow(/another size/);
      expect(indexReads(bad.asked)).toBe(1);
      // The index still says the old one, or does not list the image any more.
      await expect(findOfferedArmbian('tspi3m', ID, old, server(now.version, now.size, old).fetch)).rejects.toThrow(/another (size|version)/);
      await expect(findOfferedArmbian('tspi3m', ID, old, server(now.version, now.size, { ...now, nightly: !old.nightly }).fetch)).rejects.toThrow(/another (size|version)|lists no image/);
    });

  it('without an offer from the index it is as before', async () => {
    const s = server('26.8.0', 2000);
    expect((await findOfferedArmbian('tspi3m', ID, undefined, s.fetch)).image).toMatchObject({ size: 2000, version: '26.8.0' });
    expect(indexReads(s.asked)).toBe(0);
  });
});

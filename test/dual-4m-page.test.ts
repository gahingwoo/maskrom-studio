// Windows and Armbian on one eMMC of a TaishanPi 4M, on the real page in jsdom and as an assistant or the command line
// asks for it: nowhere while the catalog has not opened it, the TaishanPi 3M's own controls once it has.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { featureGate } from '../src/shared/features';
import { parseFeatures } from '../src/woa/firmware-features';
import { openPage, releases as pageReleases, type Opened } from './page-harness';

const FEATURES = readFileSync(join(__dirname, 'fixtures', 'edk2-rk3588-features.json'), 'utf8');

describe('on the page, and asked for by an assistant or on the command line', () => {
  const opened: Opened[] = [];
  afterEach(() => { for (const p of opened.splice(0)) p.close(); });
  const page = async (on: boolean, mode: 'simple' | 'advanced' = 'simple') => {
    const r = pageReleases();
    if (on) r.gate = featureGate({ features: { features: [{ feature: 'windows-armbian', boards: ['tspi4m'], on: true }] } }, '0.5.2');
    r.boardUefi!.tspi4m!.armbianOnce = true;
    const p = await openPage({ lang: 'zh-CN', mode, api: { releases: async () => r,
      settingsSchema: async (b) => (b === 'tspi4m' ? { tag: 'v1.1-tspi4m.3', firmwareVersion: 'v1.1-tspi4m.3', section: parseFeatures(FEATURES).tspi4m!.settings } : { tag: null, firmwareVersion: null }) } });
    opened.push(p);
    return p;
  };
  const tasks = async (p: Opened) => ((await p.assistant.say({ method: 'boards' })).result.boards as Array<{ id: string; tasks: Array<{ id: string }> }>).find((b) => b.id === 'tspi4m')!.tasks.map((t) => t.id);
  const plan = (p: Opened) => p.assistant.say({ method: 'plan', choice: { board: 'tspi4m', task: 'windows-armbian' } });

  it('is no task while it is closed', async () => {
    const p = await page(false);
    p.plug(0x350b);
    await p.assistant.connect();
    expect(await tasks(p)).not.toContain('windows-armbian');
    expect(await plan(p)).toMatchObject({ ok: false, code: 'TASK_NOT_OFFERED' });
    expect(p.$('#s-systems-both')).toBeNull();
  });

  it('is the 3M\'s task once it is open, with the default system for the person to choose and this firmware\'s menu named', async () => {
    const p = await page(true);
    p.plug(0x350b);
    await p.assistant.connect();
    expect(await tasks(p)).toContain('windows-armbian');
    const r = await plan(p);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    await p.until(() => (p.$('#s-systems-both') as HTMLInputElement | null)?.checked === true, 'both, on the page');
    await p.until(() => p.$<HTMLInputElement>('#hybrid-default-armbian')?.disabled === false, 'Armbian can be the default');
    await p.click('#hybrid-default-armbian');
    expect(p.text()).toContain('启动设置 > 默认系统');
    expect(p.text()).not.toContain('RK3576 Platform Configuration');
  });
});

import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pickLang, sentences, translateMessage, translator } from '../src/shared/i18n';
import { MESSAGE_PATTERNS, MESSAGES } from '../src/renderer/messages';
import { say } from '../src/job/say';
import { boardNames } from '../src/shared/board-name';
import { FALLBACK } from '../src/usbdisk/fallback';
import { simpleTasks } from '../src/woa/simple-mode';
import { firmwareTargets, hasUefi, maskromSteps, WOA_BOARDS } from '../src/woa/boards';

const src = (f: string) => readFileSync(join(__dirname, '..', 'src', 'renderer', f), 'utf8');

describe('i18n', () => {
  it('follows the system language unless one was chosen', () => {
    expect(pickLang(null, ['zh-CN', 'en-US'])).toBe('zh-CN');
    expect(pickLang(null, ['zh'])).toBe('zh-CN');
    expect(pickLang(null, ['de-DE', 'en-GB'])).toBe('en');
    expect(pickLang('en', ['zh-CN'])).toBe('en');
    expect(pickLang('fr', ['zh-CN'])).toBe('zh-CN');
  });

  it('has every key the page uses, in both languages', () => {
    const used = new Set<string>();
    for (const f of ['App.tsx', 'use-job.ts', 'use-run.ts', 'assistant-host.ts', 'ready-steps.tsx', ...readdirSync(join(__dirname, '..', 'src/renderer/steps')).map((x) => `steps/${x}`), ...readdirSync(join(__dirname, '..', 'src/job')).map((x) => `../job/${x}`), 'common.tsx', 'maskrom-live.tsx', 'uefi-settings-view.tsx', 'write-way.tsx', 'partitions-view.tsx', 'assistant.tsx', 'assistant-page.tsx', 'help.tsx', 'serial-page.tsx', 'usb-drive.tsx', 'repair-view.tsx']) {
      for (const m of src(f).matchAll(/\b(?:tt?|m)\('([a-zA-Z0-9.-]+)'/g)) used.add(m[1]);
    }
    const missing = [...used].filter((k) => !MESSAGES[k] && !['win32', 'darwin', 'linux'].some((p) => MESSAGES[`${k}@${p}`]));
    expect(missing).toEqual([]);
    for (const [k, v] of Object.entries(MESSAGES)) {
      // Keys whose English comes from edk2-webflash's board list have only Chinese here.
      if (v.en) expect(v['zh-CN'], k).not.toBe('');
      expect(`${v.en}${v['zh-CN']}`, k).not.toMatch(/[\u2013\u2014]/);
    }
  });

  it('has a sentence for every way back from USB disk mode', () => {
    const keys = Object.values(FALLBACK).flatMap((f) => [f.say, ...(f.tries > 1 ? [`${f.say}.again`] : [])]);
    expect(keys.filter((k) => !MESSAGES[k])).toEqual([]);
    for (const k of ['usb.wait', 'usb.wait.vm', 'usb.rights', 'usb.usb2', 'usb.stage.firmware', 'usb.stage.write', 'usb.stage.check']) expect(MESSAGES[k], k).toBeTruthy();
  });

  it('has the board keys App.tsx builds from boards.ts', () => {
    const keys: string[] = [];
    for (const b of WOA_BOARDS) {
      // A board without the UEFI firmware (TaishanPi 1M) is described by its own MaskROM words.
      if (hasUefi(b)) keys.push(`board.fw.${b.firmwareStorage}`, `board.maskrom.${b.maskromEntry}`);
      else keys.push(b.otherUefi ? 'board.desc.otherUefi' : 'board.desc.linux', `board.maskrom.${b.id}`);
      keys.push(...b.windowsTargets.map((x) => `where.${x}`), ...b.windowsTargets.map((x) => `dest.${x}`));
      if (b.windowsTargets.includes('sd')) keys.push(`dest.sd.desc.${b.sdBoot}`);
      // English from edk2-webflash (or boards.ts), Chinese here, step by step.
      const m = maskromSteps(b);
      m.steps.forEach((_s, i) => keys.push(`maskrom.${b.id}.${i + 1}`));
      if (m.note) keys.push(`maskrom.${b.id}.note`);
      if (b.factoryPage) keys.push(`restore.factory.${b.id}`, `sd.boot.${b.sdBoot}.title`, `sd.boot.${b.sdBoot}.armbian`, `sd.boot.${b.sdBoot}.uefi`, `next.drive.${b.sdBoot}`);
      if (b.factoryCard) keys.push(`restore.factory.${b.id}`, `sd.factory.${b.id}`);
      if (b.sdBoot) keys.push(`sd.boot.${b.sdBoot}.title`, `sd.boot.${b.sdBoot}.armbian`, `next.drive.${b.sdBoot}`);
      for (const x of simpleTasks(b)) if (!x.startsWith('uefi')) keys.push(`s.what.${x}`, `s.after.${x}`);
      keys.push(`s.ready.${b.id}.1`);
      // The firmware choices' Chinese, for edk2-webflash's and the app's own (ROCK 4D "keep the settings").
      for (const tg of firmwareTargets(b)) keys.push(...['note', 'erases', 'done'].map((f) => `fw.${b.id}.${tg.id}.${f}`));
    }
    expect(keys.filter((k) => !MESSAGES[k])).toEqual([]);
    expect(translateMessage('Windows is not installed to an NVMe drive on the JLCLab (LCKFB) TaishanPi 3M. Nothing was written.', MESSAGE_PATTERNS, 'zh-CN'))
      .toBe('JLCLab (LCKFB) TaishanPi 3M 不支持把 Windows 装到 NVMe 硬盘。没有写入任何内容。');
    expect(translateMessage('The loader selected a 59.6 GiB storage, not the Radxa ROCK 4D\'s 16.0 MiB SPI NOR flash (a UFS module, or another board?). Nothing was written.', MESSAGE_PATTERNS, 'zh-CN'))
      .toBe('引导组件选中的是 59.6 GiB 的存储，不是 Radxa ROCK 4D 的 16.0 MiB SPI NOR 闪存（UFS 模块，或者接错了板子？）。没有写入任何内容。');
  });

  it('puts no space after Chinese punctuation and none between Chinese words', () => {
    const t = translator(MESSAGES, 'zh-CN'), speaker = { t, lang: 'zh-CN' as const, msg: (x: string) => x };
    expect(say([{ key: 'cf.time.write', vars: { n: 10 } }, ' ', { key: 'cf.time.windows' }], speaker)).toBe('写入约 10 分钟。之后开发板自己安装，20 到 40 分钟。');
    expect(t('cf.tick', { what: '板载存储（eMMC）' })).toBe('我知道板载存储（eMMC）上的内容会全部清除');
    expect(t('cf.tick', { what: 'eMMC' })).toBe('我知道 eMMC 上的内容会全部清除');
    expect(sentences('没有写入。', '请重试。')).toBe('没有写入。请重试。');
    expect(sentences('Nothing was written.', 'Try again.')).toBe('Nothing was written. Try again.');
    expect(boardNames('发布 TaishanPi 3M 的映像', 'zh-CN')).toBe('发布泰山派 3M (TaishanPi 3M) 的映像');
    // In the texts themselves too.
    expect(Object.entries(MESSAGES).filter(([, x]) => /[\u3001\u3002\uff01\uff0c\uff1a\uff1b\uff1f] +\S/.test(x['zh-CN'])).map(([k]) => k)).toEqual([]);
  });

  it('fills placeholders and translates known messages', () => {
    const t = translator(MESSAGES, 'zh-CN');
    expect(t('task.lead', { board: 'ArmSoM CM5-IO' })).toBe('目标开发板：ArmSoM CM5-IO。');
    expect(translateMessage('No board in MaskROM mode was found.', MESSAGE_PATTERNS, 'zh-CN')).toBe('没有找到 MaskROM 模式的开发板。');
    expect(translateMessage('Something new.', MESSAGE_PATTERNS, 'zh-CN')).toBe('Something new.');
  });
});

describe('what happens after the install', () => {
  it('says in both languages that Windows restarts once by itself after the first desktop, and not to unplug', () => {
    for (const k of ['next.stage.3', 's.after.windows']) {
      const en = translator(MESSAGES, 'en')(k), zh = translator(MESSAGES, 'zh-CN')(k);
      expect(en, k).toMatch(/restarts once by itself/);
      expect(en, k).toMatch(/[Dd]o not unplug while the screen is black or shows a turning circle/);
      expect(zh, k).toMatch(/自动重启一次/);
      expect(zh, k).toMatch(/屏幕黑着或显示转圈时，请不要断电/);
    }
  });
});

// What a person who never did this has to be told, on the page where it is needed.
import { afterEach, describe, expect, it } from 'vitest';
import texts from '../ai/texts.json';
import { boardNames } from '../src/shared/board-name';
import { sizeWords } from '../src/shared/format';
import { bootFilesProblem, bootFilesFrom } from '../src/woa/wim';
import { MESSAGE_PATTERNS, MESSAGES } from '../src/renderer/messages';
import { translateMessage } from '../src/shared/i18n';
import { openPage, type Opened } from './page-harness';

let open: Opened[] = [];
const page = async (...a: Parameters<typeof openPage>) => { const p = await openPage(...a); open.push(p); return p; };
afterEach(() => { for (const p of open) p.close(); open = []; });
const why = (p: Opened) => p.$('#s-next-why')?.textContent ?? null;
const nextButton = (p: Opened) => p.$<HTMLButtonElement>('.pf-v6-c-wizard__footer button.pf-m-primary')!;

describe.each(['en', 'zh-CN'] as const)('Simple mode for a beginner (%s)', (lang) => {
  const w = (k: string) => MESSAGES[k][lang];
  it('says why Next is grey, and shows where Windows comes from until a file is chosen', async () => {
    const p = await page({ lang });
    expect([nextButton(p).disabled, why(p)]).toEqual([true, w('s.why.board')]);
    await p.click('#s-board-input-tspi3m');
    expect([nextButton(p).disabled, why(p)]).toEqual([false, null]);
    await p.next();
    await p.until(() => p.$('#s-task-windows'), 'the tasks');
    expect([nextButton(p).disabled, why(p)]).toEqual([true, w('s.why.task')]);
    await p.click('#s-task-windows');
    await p.until(() => why(p) === w('s.why.windows'), 'the file is missing');
    expect(p.$('.sources.pf-m-expanded')).toBeTruthy();
    await p.click('#s-win');
    await p.until(() => p.$('#s-win-ok'), 'the file');
    expect(p.$('.sources.pf-m-expanded')).toBeNull();
    await p.until(() => !nextButton(p).disabled, 'Next');
    expect(why(p)).toBeNull();
  });
  it('the 3M: the common steps are numbered, the ways that depend on the board are not', async () => {
    const p = await page({ lang });
    await p.click('#s-board-input-tspi3m'); await p.next();
    await p.click('#s-task-windows'); await p.click('#s-win'); await p.until(() => p.$('#s-win-ok'), 'the file'); await p.next();
    await p.until(() => p.$('.ready-steps'), 'the steps');
    const list = (sel: string) => [...p.doc.querySelectorAll(`.ready-steps ${sel} li`)].map((x) => x.textContent);
    expect(list('ol')).toEqual([1, 2].map((n) => w(`s.ready.tspi3m.${n}`)));
    expect(list('.ready-others')).toEqual([1, 2, 3].map((n) => w(`s.ready.alt.tspi3m.${n}`)));
    // the pads' picture is there, folded: most boards take the RECOVERY key
    expect(p.$('.ready-steps .pf-v6-c-expandable-section__content[hidden] .maskrom-photo')).toBeTruthy();
  });
});

it('sizes are those printed on the card', () => {
  expect([sizeWords(32e9), sizeWords(984e6), sizeWords(10)]).toEqual(['32.0 GB', '984 MB', '1 MB']);
});
it('an ISO for a normal PC is named as such in both languages', () => {
  const en = bootFilesProblem(bootFilesFrom(['bootx64.efi']), [{ arch: 9 }] as never)!;
  expect(en).toMatch(/^This is an x64 Windows ISO, for normal PCs/);
  expect(translateMessage(en, MESSAGE_PATTERNS, 'zh-CN')).toMatch(/普通电脑用的 x64 版.*ARM64/);
});

describe('泰山派 in Chinese', () => {
  it('names a board in full once in a text, and twice said changes nothing', () => {
    const one = boardNames('JLCLab (LCKFB) TaishanPi 3M: TaishanPi 3M, TaishanPi 4M', 'zh-CN');
    expect(one).toBe('JLCLab (LCKFB) 泰山派 3M (TaishanPi 3M): 泰山派 3M, 泰山派 4M (TaishanPi 4M)');
    expect(boardNames(one, 'zh-CN')).toBe(one);
    expect(boardNames('TaishanPi 3M, TaishanPi3M-emmc-edk2-0.6.3.img', 'en')).toBe('TaishanPi 3M, TaishanPi3M-emmc-edk2-0.6.3.img');
  });
  it('on the cards and in the texts of the page; English pages stay as they are', async () => {
    for (const [lang, name] of [['zh-CN', 'JLCLab (LCKFB) 泰山派 3M (TaishanPi 3M)'], ['en', 'JLCLab (LCKFB) TaishanPi 3M']] as const) {
      const p = await page({ lang });
      expect(p.$('#s-board-tspi3m')!.textContent).toBe(name);
      await p.click('#s-board-input-tspi3m'); await p.next();
      expect(p.text()).toContain(MESSAGES['s.what.lead'][lang].replace('{board}', name));
    }
  });
});
it('the assistant is told the same rule as the page: the RECOVERY key only with our firmware 0.6.3 or later', () => {
  const s = JSON.stringify(texts);
  expect(s).toMatch(/not sure: touch the two MSK pads[^"]*Only when our boot firmware 0\.6\.3 or later is on the board[^"]*RECOVERY/);
  expect(s).not.toMatch(/First try the RECOVERY|start-up program/);
});

// The card a Windows install shows before the write and at its end (src/renderer/install-summary.tsx), in both languages.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nProvider } from '../src/renderer/i18n';
import { InstallSummary } from '../src/renderer/install-summary';
import type { InstallAudit } from '../src/woa/install-audit';

// PatternFly loads its CSS files, which Node cannot: plain elements stand in, the words are what is checked.
vi.mock('@patternfly/react-core', () => ({
  Alert: (p: { title: string; children: ReactNode }) => createElement('div', null, createElement('h4', null, p.title), p.children),
  List: (p: { children: ReactNode }) => createElement('ul', null, p.children),
  ListItem: (p: { children: ReactNode }) => createElement('li', null, p.children),
}));

const g = globalThis as { localStorage?: unknown };
const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
afterEach(() => { if (before) Object.defineProperty(globalThis, 'localStorage', before); else delete g.localStorage; });
const show = (lang: string, props: { audit: InstallAudit; missing?: string[]; done: boolean }) => {
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => lang, setItem: () => {} } });
  return renderToStaticMarkup(createElement(I18nProvider, null, createElement(InstallSummary, props))).replace(/&quot;/g, '"');
};
const left: InstallAudit = { drivers: 24, firmware: 2, leftOut: [
  { what: 'audit.what.gpu', why: 'no-driver', detail: 'ACPI\\RKCP7402' },
  { what: 'audit.what.wifi', why: 'setting', detail: 'SDIO Wi-Fi' },
] };

describe('the install summary', () => {
  it('names what is left out, before the write and at the end', () => {
    for (const done of [false, true]) {
      const en = show('en', { audit: left, done });
      expect(en).toContain('No driver for the GPU in this driver package and Windows build (ACPI\\RKCP7402).');
      expect(en).toContain('Wi-Fi needs the option "SDIO Wi-Fi"');
      expect(en).toContain('24 drivers and 2 firmware files');
    }
    const zh = show('zh-CN', { audit: left, done: true });
    expect(zh).toContain('这次安装的 Windows 缺少以下内容');
    expect(zh).toContain('GPU：这个驱动包没有适用于此 Windows 版本的驱动');
  });
  it('says at the end that nothing is missing, and nothing before the write', () => {
    const all: InstallAudit = { drivers: 24, firmware: 4, leftOut: [] };
    expect(show('en', { audit: all, done: false })).toBe('');
    expect(show('en', { audit: all, done: true })).toContain('Every device of the board has its driver');
    expect(show('en', { audit: all, missing: ['Driver x.inf: DISM did not add it.'], done: true })).toContain('Driver x.inf: DISM did not add it.');
  });
});

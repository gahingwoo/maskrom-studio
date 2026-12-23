// "Report a problem": what is removed before anything leaves the computer,
// and the GitHub link staying under its length limit (shared/report.ts).
import { describe, expect, it } from 'vitest';
import { fullLog, ISSUES_NEW, issueUrl, MAX_URL, scrub, type ReportFacts } from '../src/shared/report';

const linux = { home: '/home/ann', user: 'ann' };
const windows = { home: 'C:\\Users\\Ann', user: 'Ann' };

describe('scrubbing', () => {
  it('replaces the home folder and the user name', () => {
    expect(scrub('cache /home/ann/.config/Maskrom Studio/images, user ann', linux)).toBe('cache ~/.config/Maskrom Studio/images, user <user>');
    expect(scrub('C:\\Users\\Ann\\AppData\\Roaming and c:/users/ann/Downloads', windows)).toBe('~\\AppData\\Roaming and ~/Downloads');
  });
  it('drops e-mail and IP addresses but keeps version numbers', () => {
    expect(scrub('mail ann@example.com from 192.168.1.20 and fe80:0:0:0:1:2:3:4', linux)).toBe('mail <email> from <ip> and <ip>');
    expect(scrub('Windows 10.0.22631.2428, driver v1.0.0.135, edk2 0.4.1', linux)).toBe('Windows 10.0.22631.2428, driver v1.0.0.135, edk2 0.4.1');
  });
  it('drops serial numbers, the app\'s file tokens and secrets', () => {
    expect(scrub('SerialNumber: 0123ABCD serial=XYZ "serialNumber":"9f"', linux)).toBe('SerialNumber: <serial> serial=<serial> "serialNumber":"<serial>"');
    expect(scrub('GET app://local/file/AbC-123_x ok', linux)).toBe('GET app://local/file/<token> ok');
    expect(scrub('password=hunter2 token: abc ghp_aaaaaaaaaaaaaaaaaaaaaaaaaaaa', linux)).toBe('password=<removed> token: <removed> <removed>');
  });
  it.each([
    ['Authorization: Bearer eyJhbGciOi.abc-def', 'eyJ'], ['sent bearer abcdef.123456', 'abcdef'], ['"authorization":"Basic dXNlcjpwYXNz"', 'dXNl'],
    ['password: correct horse battery', 'horse|battery'], ['"password": "two words"', 'two|words'], ['passphrase=one two, next', 'one|two'], ['tool --password swordfish -v', 'swordfish'],
    ['<AdministratorPassword><Value>c2VjcmV0</Value></AdministratorPassword>', 'c2Vj'],
    ['github_pat_11AAAAAAA0aaaaaaaaaaaa_bbbbbbbbbbbbbb', 'pat_11'], ['psk=0123456789ab', '0123'], ['ssid="Ann home"', 'home'], ['SSID name : My Net', 'My Net'], ['Key Content            : letmein now', 'letmein|now'],
    ['https://x.example/f?sp=r&sig=AbC%2Fd%3D&se=1', 'AbC'], ['https://x/f?X-Amz-Signature=0a1b2c', '0a1b'],
    ['key VK7JG-NPHTM-C97JM-9MPGT-3V66T in use', 'VK7JG|3V66T'], ['  iSerial                 3 0123456789ABCDEF', '0123'],
    ['/home/bob/x.img', 'bob'], ['/run/media/bob/USB', 'bob'], ['/Users/bob lee/x', 'bob|lee'], ['D:\\Users\\Bob Lee\\AppData', 'Bob|Lee'], ['{"p":"C:\\\\Users\\\\Bob\\\\x"}', 'Bob'], ['C:\\Users\\Bob', 'Bob'],
  ])('removes the private part of: %s', (line, secret) => {
    const out = scrub(`before\n${line}\nafter`, linux);
    expect(out).not.toMatch(new RegExp(secret));
    expect(out).toMatch(/^before\n.*<(removed|serial|user)>.*\nafter$/);
  });
  it('keeps what a report is read for', () => {
    for (const s of ['C:\\Users\\Public\\x', 'The signature does not match the file.', 'sha256 0123456789abcdef', 'rk3576-drivers-arm64-0.8.1.zip', 'the password dialog was dismissed', 'sector 64, 4096 bytes']) expect(scrub(s, linux)).toBe(s);
    expect(scrub('ssid=Net psk=abc freq=5180', linux)).toBe('ssid=<removed> psk=<removed> freq=5180');
  });
  it('leaves short or generic user names alone', () => {
    expect(scrub('user root in /root', { home: '/root', user: 'root' })).toBe('user root in ~');
  });
});

const facts = (log: string[]): ReportFacts => ({
  version: '0.2.0', commit: 'abc1234', os: 'Linux 6.8.0', arch: 'arm64', board: 'JLCLab (LCKFB) TaishanPi 3M', mode: 'simple',
  task: 'Installing Windows', step: 'Write to the eMMC', error: 'The board was disconnected.', detail: 'Writing failed (rkdeveloptool exit 1).', log,
});

describe('the issue link', () => {
  it('fills title and body, scrubbed, with the last 50 lines', () => {
    const log = Array.from({ length: 80 }, (_x, i) => `line ${i} /home/ann/x`);
    const url = new URL(issueUrl(facts(log), linux));
    expect(`${url.origin}${url.pathname}`).toBe(ISSUES_NEW);
    expect(url.searchParams.get('title')).toBe('The board was disconnected. (JLCLab (LCKFB) TaishanPi 3M, Linux 6.8.0)');
    const body = url.searchParams.get('body')!;
    expect(body).toContain('Maskrom Studio 0.2.0 (abc1234)');
    expect(body).toContain('Step that failed: Write to the eMMC');
    expect(body).toContain('Log (last 50 lines)');
    expect(body).toContain('line 79 ~/x');
    expect(body).not.toContain('line 29 ');
    expect(body).not.toContain('/home/ann');
    expect(body).toContain('Save full log');
  });
  it('cuts the log until the link fits', () => {
    const log = Array.from({ length: 50 }, (_x, i) => `${i} ${'x'.repeat(400)}`);
    const url = issueUrl(facts(log), linux);
    expect(url.length).toBeLessThanOrEqual(MAX_URL);
    expect(new URL(url).searchParams.get('body')).toMatch(/Log \(last \d+ lines\)/);
  });
  it('saves the whole log for the attachment', () => {
    const log = Array.from({ length: 300 }, (_x, i) => `line ${i} ann@example.com`);
    const text = fullLog(facts(log), linux);
    expect(text).toContain('Log (all lines)');
    expect(text).toContain('line 0 <email>');
    expect(text).toContain('line 299 <email>');
    expect(text).not.toContain('Please attach');
  });
});

describe('the saved log', () => {
  it('after a good run: the result, the time and the steps, no failed step or error, scrubbed', () => {
    const text = fullLog({ ...facts(['$ rkdeveloptool wl 64 x', 'done in /home/ann/x']), step: null, error: null, detail: null,
      result: 'Armbian is written. All 12 samples read back as written.', took: '4 min 5 s, from 2026-12-23T10:00:00.000Z',
      steps: ['Writing to the eMMC: 100 %, 1.2 GB of 1.2 GB', 'Image: 100 %, /home/ann/a.img'] }, linux);
    expect(text).toContain('- Result: Armbian is written. All 12 samples read back as written.');
    expect(text).toContain('- Time: 4 min 5 s');
    expect(text).toContain('## Steps\n\n- Writing to the eMMC: 100 %, 1.2 GB of 1.2 GB\n- Image: 100 %, ~/a.img');
    expect(text).toContain('done in ~/x');
    expect(text).not.toMatch(/Step that failed|Error:|What happened|Please attach/);
    expect(text.indexOf('## Steps')).toBeLessThan(text.indexOf('## Log (all lines)'));
  });
  it('after a failure: still the failed step and the error', () => {
    const text = fullLog({ ...facts(['one']), steps: ['Writing: 12 %'] }, linux);
    expect(text).toMatch(/- Step that failed: Write to the eMMC\n- Error: The board was disconnected\./);
    expect(text).toContain('- Writing: 12 %');
    expect(issueUrl({ ...facts(['one']), steps: ['Writing: 12 %'] }, linux)).not.toContain('12+%25');
  });
});

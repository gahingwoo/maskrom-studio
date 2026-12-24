// What a board's serial log says, for someone who has never read one: how far the start got, or where it
// stopped. RK3566, RK3576 and RK3588 start the same way: the boot ROM (MaskROM, silent), Rockchip's memory
// setup (DDR), U-Boot SPL, TF-A BL31, OP-TEE on some images, then our UEFI firmware or U-Boot, then a system.
//
// Pure: no timers, no Node or browser APIs. BootLog takes the text as it arrives, in pieces of any size, and
// looks at each line once; bootStage() is the same for lines already collected. Decode the bytes as UTF-8
// with one streaming TextDecoder ({ stream: true }), so that the firmware's Chinese menus are not cut apart.
//
// A line is only trusted when nothing harmless prints the same: healthy boards print "SPL: Unsupported Boot
// Device!" (no SD card), "ERROR:   Error initializing runtime service opteed_fast" (no OP-TEE in the image)
// and an ASSERT or two in debug firmware. When nothing fits, the answer is 'unsure'.
// The module cannot see time, so the texts say "if nothing more comes" where silence decides.

export type BootStageName =
  | 'nothing' | 'unsure' | 'garbled'
  | 'ddr' | 'ddr-failed' | 'spl' | 'spl-failed' | 'tfa' | 'tfa-failed' | 'optee' | 'optee-failed'
  | 'firmware' | 'firmware-list' | 'firmware-menu' | 'firmware-starting' | 'firmware-no-system' | 'firmware-failed'
  | 'usb-disk'
  | 'uboot' | 'uboot-prompt' | 'grub'
  | 'handoff' | 'kernel' | 'kernel-panic' | 'no-root' | 'login' | 'windows'
  | 'maskrom' | 'loader' | 'restarting' | 'off' | 'restart-loop';

export interface BootStage {
  stage: BootStageName;
  text_en: string;
  text_zh: string;
  hint_en?: string;
  hint_zh?: string;
  /** How many starts of the board this log has shown. */
  starts: number;
}

/** How far into a start a stage is. A line of an earlier step than the board has reached means a new start. */
const RANK: Record<BootStageName, number> = {
  nothing: 0, unsure: 0, garbled: 0, restarting: 0, off: 0, maskrom: 0, 'restart-loop': 0,
  ddr: 1, 'ddr-failed': 1, loader: 2, spl: 2, 'spl-failed': 2, tfa: 3, 'tfa-failed': 3, optee: 4, 'optee-failed': 4,
  firmware: 5, 'firmware-list': 5, 'firmware-menu': 5, 'firmware-starting': 5, 'firmware-no-system': 5,
  'firmware-failed': 5, 'usb-disk': 5,
  uboot: 5, 'uboot-prompt': 5, grub: 6,
  handoff: 7, windows: 7, kernel: 7, 'kernel-panic': 7, 'no-root': 7, login: 8,
};

/** A start that ended here went wrong; one that ended anywhere later may just have been restarted. */
const wentWrong = (s: BootStageName) =>
  s.endsWith('-failed') || s === 'kernel-panic' || s === 'no-root' || s === 'firmware-no-system'
  || (RANK[s] >= 1 && RANK[s] <= 4 && s !== 'loader');

/** Nothing wrong was seen, but a start does not end here by itself either. */
const CUT_SHORT = new Set<BootStageName>(['firmware', 'firmware-list', 'firmware-starting', 'windows', 'uboot']);

interface State {
  stage: BootStageName;
  /** The last stage that was recognised, kept while the text is garbled. */
  known: BootStageName;
  starts: number;
  /** Starts in a row that went wrong, and the furthest of the stages they ended in. */
  failed: number;
  furthest: BootStageName;
  /** Starts in a row that ended in the boot loaders, the firmware or Windows without a restart being asked for. */
  row: number;
  version: string;
  system: string;
  /** Seconds left on the firmware's list of systems, -1 when it does not count. */
  countdown: number;
  /** Readable and unreadable characters since the last recognised line; old ones fade. */
  good: number;
  bad: number;
  zeros: number;
  /** Looking at a line whose end has not come yet: a name at its end may be cut off. */
  half: boolean;
}

const fresh = (): State => ({
  stage: 'nothing', known: 'nothing', starts: 0, failed: 0, furthest: 'nothing', row: 0, version: '', system: '',
  countdown: -1, good: 0, bad: 0, zeros: 0, half: false,
});

const inFirmware = (s: State) => RANK[s.stage] === 5 && s.stage !== 'uboot' && s.stage !== 'uboot-prompt';
const inUboot = (s: State) => s.stage === 'uboot' || s.stage === 'uboot-prompt';
/** Not in a start that is under way, so a later step may be taken at its word: the log may begin in the middle. */
const blank = (s: State) => RANK[s.stage] === 0;
const unknown = (s: State) => s.stage === 'nothing' || s.stage === 'unsure';
/** Before any system: here a kernel's lines are a kernel that starts, not somebody reading an old log. */
const beforeSystem = (s: State) => RANK[s.stage] < 7 || s.stage === 'handoff';

function newStart(s: State): void {
  s.row = wentWrong(s.stage) || CUT_SHORT.has(s.stage) ? s.row + 1 : 0;
  if (wentWrong(s.stage)) {
    s.failed++;
    if (RANK[s.stage] >= RANK[s.furthest]) s.furthest = s.stage;
  } else {
    s.failed = 0;
    s.furthest = 'nothing';
  }
  s.starts++;
  s.version = '';
  s.system = '';
  s.countdown = -1;
}

/** One of the steps every start goes through, in this order; a step back is a new start. */
function step(s: State, to: BootStageName): void {
  if (s.starts === 0) s.starts = 1;
  else if (blank(s) || RANK[s.stage] >= RANK[to]) newStart(s);
  s.stage = to;
}

function go(s: State, to: BootStageName): void {
  if (s.starts === 0 && RANK[to] > 0) s.starts = 1;
  s.stage = to;
}

/**
 * A name from the log, fit to be shown: what the board sends is not trusted, and the firmware's own entries
 * carry the storage chip's serial number ("UEFI <model> <serial> eMMC Boot 1"), so those become the medium.
 */
function systemName(raw: string): string {
  const name = raw.trim();
  if (/^UEFI /i.test(name)) {
    if (/PXE|HTTP/i.test(name)) return 'network';
    if (/eMMC/i.test(name)) return 'eMMC';
    if (/\bSD\b/.test(name)) return 'SD';
    if (/NVMe|SSD/i.test(name)) return 'NVMe';
    if (/USB/i.test(name)) return 'USB';
    return '';
  }
  return /^[\w .()+-]{1,40}$/.test(name) ? name : '';
}

/** Boot entries of the firmware that are tools, not systems. */
const TOOL = /^(UiApp|UEFI Shell|EFI Internal Shell|Reset All Settings|Touch Test|Boot Manager Menu|Enter Setup)/i;

function starting(s: State, raw: string): void {
  if (!inFirmware(s) && !blank(s)) return;
  if (s.half) return;
  if (/^Reset to MaskROM/i.test(raw.trim())) return toMaskrom(s);
  s.countdown = -1;
  if (TOOL.test(raw.trim())) return go(s, 'firmware-menu');
  s.system = systemName(raw);
  go(s, 'firmware-starting');
}

function toMaskrom(s: State): void {
  s.failed = 0;
  s.furthest = 'nothing';
  go(s, 'maskrom');
}

/** The firmware's list: `Windows 11 (eMMC) will start in 5 s`. */
function counting(s: State, name: string, seconds: string): void {
  if (!inFirmware(s) && !blank(s)) return;
  s.system = systemName(name);
  s.countdown = Number(seconds);
  go(s, 'firmware-list');
}

type Rule = [RegExp, (s: State, m: RegExpExecArray) => void];

/** A kernel message, with or without its time stamp. */
const K = String.raw`^(?:.*\[ *\d+\.\d+\] ?|\s*)`;
/** Leftovers from before a reset may stand in front of a banner, on the same line. */
const RULES: Rule[] = [
  // Rockchip's memory setup: "DDR 0123456789 abc 26/01/01-12:00:00,fwver: v1.00"
  [/DDR (?:[0-9a-f]{8,12} \w{2,8} \d\d\/\d\d\/\d\d-\d\d:\d\d|(?:Version )?V\d\.\d\d )/, (s) => step(s, 'ddr')],
  [/^(?:LP[45]|LPDDR[45]X?|DDR[34]),? .*MHz/, (s) => { if (unknown(s)) go(s, 'ddr'); }],
  [/soldering abnormality|scan fail!!|memtest fail|^dram type fail|^err: (?:rd|wr)trn|^error: (?:CBT|write leveling) timeout/,
    (s) => { if (s.stage === 'ddr' || blank(s)) go(s, 'ddr-failed'); }],

  // Rockchip's USB loader, which this app sends to a board in MaskROM mode.
  [/^UsbBoot \.\.\.|^RKUSB: LUN|usb device is (?:high|super)-speed|wait for usb3 connect/, (s) => {
    s.failed = 0;
    go(s, 'loader');
  }],

  // U-Boot SPL. "SPL board init" is Rockchip's own SPL, a line before its banner.
  [/U-Boot SPL (?:board init|20\d\d\.\d\d)/, (s) => { if (s.stage !== 'spl') step(s, 'spl'); }],
  // The next copy, or the next storage, after one that was bad.
  [/^Trying (?:fit image at|to boot from) /, (s) => { if (s.stage === 'spl-failed') go(s, 'spl'); }],
  [/^SPL: failed to boot from all boot devices/, (s) => go(s, 'spl-failed')],
  [/^## Checking .*(?:\berror ?!|Bad hash|Bad Data Hash)|^fit verify configure failed|^Failed to verify required signature/i,
    (s) => { if (s.stage === 'spl' || blank(s)) go(s, 'spl-failed'); }],

  // TF-A
  [/NOTICE:  BL31: v\d/, (s) => step(s, 'tfa')],
  [/^(?:PANIC (?:at PC|in EL3)|Unhandled Exception (?:in|from) (?:EL3|lower EL)|BACKTRACE: START)/i,
    (s) => { if (RANK[s.stage] <= 4) go(s, 'tfa-failed'); }],

  // OP-TEE. BL31 starts it, so it cannot begin a start.
  [/I\/TC: OP-TEE version/, (s) => { if (RANK[s.stage] <= 4) go(s, 'optee'); }],
  [/E\/TC:.*\bPanic\b/i, (s) => { if (RANK[s.stage] <= 4) go(s, 'optee-failed'); }],

  // Our UEFI firmware
  [/UEFI firmware \(version (\S{1,60}) built at/, (s, m) => {
    step(s, 'firmware');
    s.version = /^[\w.+-]+$/.test(m[1]) ? m[1] : '';
  }],
  [/Tianocore\/EDK2 firmware version ([\w.+-]{1,60})/, (s, m) => {
    if (blank(s) || RANK[s.stage] < 5) go(s, 'firmware');
    if (inFirmware(s)) s.version = m[1];
  }],
  [/Choose the system to start|选择要启动的系统/, (s) => {
    if ((inFirmware(s) && s.stage !== 'usb-disk') || blank(s)) { go(s, 'firmware-list'); s.countdown = -1; }
  }],
  [/Starting (\S.{0,38}?) in (\d+) s\./, (s, m) => { if (s.stage === 'firmware-list') counting(s, m[1], m[2]); }],
  [/(\S[\w .()+-]{0,38}?) *将在 *(\d+) *秒后启动/, (s, m) => counting(s, m[1], m[2])],
  [/^\s*(?:Boot Manager Menu|启动管理器菜单)\s*$/, (s) => { if (inFirmware(s) || blank(s)) go(s, 'firmware-menu'); }],
  [/^\s*Shell> ?$/, (s) => { if (inFirmware(s)) go(s, 'firmware-menu'); }],
  [/\[Bds\] ?Booting (.+)$/, (s, m) => starting(s, m[1])],
  [/BdsDxe: starting Boot[0-9A-F]{4} "([^"]*)"/, (s, m) => starting(s, m[1])],
  [/PlatformPickOs: starting Boot[0-9A-F]{4} "([^"]*)"/i, (s, m) => starting(s, m[1])],
  [/\[Bds\] Unable to boot!|BdsDxe: No bootable option or device was found/, (s) => {
    if (inFirmware(s) || blank(s)) go(s, 'firmware-no-system');
  }],
  [/(?:Synchronous|SError) Exception at 0x[0-9A-F]{6}/, (s) => {
    // Also after the handover: the firmware's last work is done then, and no system words it like this.
    if (s.stage !== 'login' && !inUboot(s)) go(s, 'firmware-failed');
  }],
  [/Shown to the PC: |显示给电脑：/, (s) => { if (inFirmware(s) || blank(s)) go(s, 'usb-disk'); }],
  [/ExitBootServices: Booting (\w+) OS at 0x/, (s, m) => {
    if (!inFirmware(s) && !blank(s)) return;
    go(s, m[1] === 'Windows' ? 'windows' : m[1] === 'Linux' ? 'kernel' : 'handoff');
  }],

  // On the way to MaskROM. The menus also offer "Reset to MaskROM", which says nothing.
  [/RK\d+: MaskROM reset: writing|ResetLib: MaskROM reset|ResetSystem2: ResetData: MASKROM/, toMaskrom],
  [/RecoveryKey\/\d+: (?:going now|returning to the boot ROM|BL31 resets into the boot ROM)/, toMaskrom],
  [/^# Reset the board to bootrom #/, toMaskrom],
  [/^=> *rbrom\s*$/, (s) => { if (inUboot(s) || blank(s)) toMaskrom(s); }],

  // U-Boot. The date is asked for, so that "version" typed at its prompt is not a new start.
  [/^\s*U-Boot 20\d\d\.\d\d\S* .*\(\w{3} \d\d 20\d\d/, (s) => { if (!inUboot(s)) step(s, 'uboot'); }],
  [/Hit any key to stop autoboot|^Scanning for bootflows/, (s) => {
    if (RANK[s.stage] < 5 || inUboot(s)) go(s, 'uboot');
  }],
  [/^=> ?(.*)/, (s, m) => { if (inUboot(s) || (unknown(s) && !m[1])) go(s, 'uboot-prompt'); }],
  [/^GNU GRUB  version|^\s*grub> ?$/, (s) => { if (beforeSystem(s)) go(s, 'grub'); }],

  // Linux
  [/^Starting kernel \.\.\./, (s) => { if (beforeSystem(s)) go(s, 'kernel'); }],
  [/^EFI stub: (?:Booting Linux|Exiting boot services)/, (s) => { if (beforeSystem(s)) go(s, 'kernel'); }],
  [new RegExp(K + String.raw`(?:Booting Linux on physical CPU|Linux version \d)`), (s) => {
    if (beforeSystem(s)) go(s, 'kernel');
  }],
  [new RegExp(K + String.raw`(?:VFS: Cannot open root device|Kernel panic - not syncing: VFS: Unable to mount root)`),
    (s) => go(s, 'no-root')],
  [new RegExp(K + 'Kernel panic - not syncing'), (s) => { if (s.stage !== 'no-root') go(s, 'kernel-panic'); }],
  [/^\s*(?:Gave up waiting for root|ALERT!  .*does not exist\.|\(initramfs\))/, (s) => {
    if (s.stage !== 'login') go(s, 'no-root');
  }],
  [/^(?:[\w.-]{1,64} login: |Last login: \w{3} |[\w-]{1,32}@[\w.-]{1,64}:\S{0,80}[#$%] ?)/, (s) => {
    // The end of a running system also shows its prompt again; only a restart leaves this stage.
    if (unknown(s) || RANK[s.stage] >= 5) go(s, 'login');
  }],

  // Restarts and power off that somebody asked for
  [new RegExp(K + String.raw`(?:reboot: (?:Restarting system|machine restart)|sysrq: Resetting)`), (s) => {
    if (!wentWrong(s.stage)) go(s, 'restarting'); // after a panic it restarts by itself
  }],
  [new RegExp(K + String.raw`reboot: (?:Power down|System halted)`), (s) => go(s, 'off')],
  [/DXE ResetSystem2: ResetType (Cold|Warm|Shutdown)/, (s, m) => {
    if (inFirmware(s) && !wentWrong(s.stage)) go(s, m[1] === 'Shutdown' ? 'off' : 'restarting');
  }],
  [/^Request written\. Restarting;/, (s) => go(s, 'restarting')],
  [/^resetting \.\.\./, (s) => { if (inUboot(s)) go(s, 'restarting'); }],
];

/** Every rule begins with one of these; most lines have none of them, and are done after one look. */
const QUICK = new RegExp([
  'DDR', 'LP[45]', 'soldering', 'ail', 'Trying', 'ResetSystem2', 'trn', 'timeout', 'Usb', 'RKUSB', 'usb', 'SPL', 'TPL', '## Checking', 'BL31',
  'PANIC', 'Exception', 'BACKTRACE', '/TC:', 'firmware', 'Choose', 'Starting', '启动', 'Boot', 'Shell>', 'Bds', 'PickOs',
  'Shown', '显示', 'ExitBoot', 'MaskROM', 'MASKROM', 'RecoveryKey', 'bootrom', '=>', 'autoboot', 'bootflows', 'GRUB', 'grub>',
  'kernel', 'Kernel', 'EFI stub', 'Linux', 'VFS', 'Gave', 'ALERT', 'initramfs', 'login', '@', 'reboot', 'sysrq',
  'Restarting', 'resetting',
].join('|'));

/** Where the firmware clears the screen; put into the text in place of the escape code. */
const CLEAR = '\u0001';
/** A line longer than this is a drawn menu; the rules only need its beginning, and it must not grow for ever. */
const LONGEST = 1024;

// Moving the cursor starts a new line here: the firmware's menus are drawn that way, without line ends.
function clean(text: string): string {
  return text
    .replace(/\x1b\[2J/g, `\n${CLEAR}\n`)
    .replace(/\x1b\[[0-9;]*[Hf]/g, '\n')
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\x1b\][^\x07\x1b\n]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b[()][0-9A-B]|\x1b[=>78cDEHMNOZ]/g, '')
    .replace(/\x08/g, '');
}

/** An escape code cut off at the end of a piece waits for the next piece. */
const TORN = /\x1b(?:\[[0-?]*[ -/]*|\][^\x07\x1b\n]{0,400}\x1b?|[()])?$/;

function weigh(s: State, line: string): void {
  for (let i = 0; i < line.length; i++) {
    const c = line.charCodeAt(i);
    if (c === 0) s.zeros++;
    else if (c === 0xfffd || (c < 32 && c !== 9) || (c >= 0x7f && c < 0xa0)) s.bad++;
    else if (c !== 32) s.good++;
  }
  if (s.good + s.bad > 600) { s.good /= 2; s.bad /= 2; }
}

function scan(s: State, raw: string): void {
  if (raw === CLEAR) {
    // The list of systems at one second, then an empty screen: the time was up, and release builds of the
    // firmware print nothing more.
    if (s.stage === 'firmware-list' && s.countdown >= 0 && s.countdown <= 1) { s.countdown = -1; s.stage = 'firmware-starting'; }
    return;
  }
  weigh(s, raw);
  const line = raw.includes('\0') ? raw.replace(/\0/g, '') : raw;
  let hit = false;
  if (QUICK.test(line)) {
    // A line can hold the end of one start and the beginning of the next ("login: DDR ..."): in order.
    const found: { at: number; m: RegExpExecArray; act: Rule[1] }[] = [];
    for (const [re, act] of RULES) {
      const m = re.exec(line);
      if (m) found.push({ at: m.index, m, act });
    }
    found.sort((a, b) => a.at - b.at);
    if (s.stage === 'garbled' && found.length) s.stage = s.known;
    for (const f of found) f.act(s, f.m);
    hit = found.length > 0 && s.stage !== 'nothing'; // a rule may have refused
  }
  if (hit) {
    s.good = s.bad = s.zeros = 0;
    s.known = s.stage;
  } else if (s.bad >= 40 && s.bad > s.good * 0.4) {
    s.stage = 'garbled';
  } else if (s.stage === 'garbled' && s.good >= 80 && s.bad < s.good * 0.05) {
    s.stage = s.known === 'nothing' ? 'unsure' : s.known;
  } else if (s.stage === 'nothing' && (s.good >= 8 || s.zeros >= 40)) {
    s.stage = 'unsure';
  }
}

/** Follows a log while it grows. Give it the text with add(), in pieces of any size; ask now() at any time. */
export class BootLog {
  private state = fresh();
  private rest = '';

  add(text: string): void {
    let all = this.rest + text;
    const torn = TORN.exec(all)?.[0] ?? '';
    all = clean(torn ? all.slice(0, -torn.length) : all);
    const lines = all.split(/\r\n|\r|\n/);
    this.rest = lines.pop()!;
    for (const line of lines) if (line) scan(this.state, line);
    if (this.rest.length > LONGEST) {
      // Between two words of a menu if there is a gap, so that no line of text is cut.
      const gap = this.rest.lastIndexOf('  ');
      const end = gap > LONGEST / 2 ? gap : this.rest.length;
      scan(this.state, this.rest.slice(0, end));
      this.rest = this.rest.slice(end);
    }
    this.rest += torn;
  }

  /** The board was restarted or another one connected: forget everything. */
  clear(): void {
    this.state = fresh();
    this.rest = '';
  }

  now(): BootStage {
    // A prompt has no line end, so the unfinished line counts too, on a copy: the rest of it may still come.
    const s = { ...this.state, half: true };
    const rest = clean(this.rest.replace(TORN, ''));
    if (rest) scan(s, rest);
    return say(s);
  }
}

/** The same for lines already collected; the last one may be unfinished. */
export function bootStage(lines: readonly string[]): BootStage {
  const log = new BootLog();
  log.add(lines.join('\n'));
  return log.now();
}

type Words = [en: string, zh: string];

const NAMES: Partial<Record<BootStageName, Words>> = {
  ddr: ['the memory setup', '内存初始化'],
  'ddr-failed': ['the memory setup', '内存初始化'],
  spl: ['the first boot loader (SPL)', '第一段引导程序（SPL）'],
  'spl-failed': ['the first boot loader (SPL)', '第一段引导程序（SPL）'],
  tfa: ['TF-A', 'TF-A'],
  'tfa-failed': ['TF-A', 'TF-A'],
  optee: ['OP-TEE', 'OP-TEE'],
  'optee-failed': ['OP-TEE', 'OP-TEE'],
  'firmware-failed': ['the UEFI firmware', 'UEFI 固件'],
  'firmware-no-system': ['the UEFI firmware, which found no system', 'UEFI 固件（没有找到系统）'],
  'kernel-panic': ['Linux, which stopped with an error', 'Linux（出错停止）'],
  'no-root': ['Linux, which did not find its files', 'Linux（找不到系统文件）'],
};

const WAIT: Words = ['If nothing more comes for half a minute, it stopped here. ', '如果半分钟内没有新内容，就是停在了这里。'];
const AGAIN: Words = [
  'Put the board in MaskROM mode and write the firmware or image again. If it stops at the same place, choose another version.',
  '让开发板进入 MaskROM 模式，重新写入固件或镜像。如果仍停在同一处，请换一个版本。',
];
const RIGHT_BOARD: Words = [
  'Check that the board chosen in the app is the one you have, then write again. ',
  '请确认软件里选择的开发板和手上的一致，然后重新写入。',
];
const REPORT: Words = [
  'Save this log if you ask for help: it names the cause.',
  '求助时请附上这份日志，里面有原因。',
];
const join = (...w: Words[]): Words => [w.map((x) => x[0]).join(''), w.map((x) => x[1]).join('')];

const MEDIA: Record<string, Words> = {
  eMMC: ['the system on the eMMC', 'eMMC 上的系统'],
  SD: ['the system on the SD card', 'SD 卡上的系统'],
  NVMe: ['the system on the NVMe drive', 'NVMe 硬盘上的系统'],
  USB: ['the system on the USB drive', 'U 盘上的系统'],
  network: ['a system from the network', '网络上的系统'],
};

function words(s: State): [text: Words, hint?: Words] {
  const system: Words = MEDIA[s.system] ?? [s.system || 'a system', s.system ? `“${s.system}”` : '系统'];
  const version: Words = s.version ? [` (version ${s.version})`, `（版本 ${s.version}）`] : ['', ''];
  switch (s.stage) {
    case 'nothing':
      return [['Nothing received from the board yet.', '还没有收到开发板的任何内容。'], [
        'Is the board powered? Check the wires: ground to ground, the adapter\'s RX to the board\'s TX, and its TX to the board\'s RX. Set the speed to 1500000, then restart the board. A board in MaskROM mode sends nothing.',
        '开发板通电了吗？请检查接线：GND 接 GND，转接器的 RX 接板子的 TX，TX 接板子的 RX。把波特率设为 1500000，再重启开发板。处于 MaskROM 模式的开发板不会输出内容。']];
    case 'garbled': {
      const speed: Words = [
        'These boards use 1500000; some systems switch to 115200. Try both. If neither helps, check the ground wire, and use an adapter that can do 1500000.',
        '这些开发板使用 1500000，有些系统会改用 115200，两个都试一下。如果都不行，请检查地线，并换用支持 1500000 的转接器。'];
      return s.known === 'nothing' || s.known === 'unsure'
        ? [['The board sends something, but it is not readable. Most often the speed is wrong.', '收到了内容，但无法识别，多半是波特率不对。'], speed]
        : [['The text stopped being readable.', '后面的内容无法识别。'], join([
          'When the power is cut, a little of this is normal: start the board again. If it goes on, the next part of the start uses another speed. ',
          '断电时出现少量乱码是正常的，重新启动开发板即可。如果一直这样，说明后面的阶段用了另一个波特率。'], speed)];
    }
    case 'unsure':
      return s.good < 8
        ? [['Only empty characters arrive.', '只收到空字符。'], [
          'Not sure what this is. The board may be off, or the wire may be on the wrong pin. Check the power and the cable.',
          '无法确定原因。开发板可能没有通电，或者线接错了针脚。请检查供电和接线。']]
        : [['The board sends text, but not enough is known to say where it is.', '开发板有输出，但还不能判断启动到了哪一步。'], [
          'Restart the board with the log open, to see the start from its beginning.',
          '保持日志打开，重启开发板，就能从头看到启动过程。']];
    case 'ddr':
      return [['The board is setting up its memory, the first step of a start.', '开发板正在初始化内存，这是启动的第一步。'],
        join(WAIT, ['Without a boot loader on the storage the board goes to MaskROM mode here, which is silent. ', '如果存储上没有引导程序，开发板会在这里进入没有输出的 MaskROM 模式。'], RIGHT_BOARD)];
    case 'ddr-failed':
      return [['The memory setup reported an error.', '内存初始化报告了错误。'], join(RIGHT_BOARD, [
        'If it happens with every image, the power supply or the board itself may be at fault.',
        '如果每个镜像都这样，可能是电源或开发板本身的问题。'])];
    case 'loader':
      return [['The board is connected to a computer over USB and waits to be written.', '开发板已通过 USB 连接电脑，等待写入。'], [
        'This is normal while the app reads or writes the board. Do not unplug it.',
        '软件读写开发板时就是这样，请不要拔线。']];
    case 'spl':
      return [['The first boot loader (U-Boot SPL) is looking for the firmware.', '第一段引导程序（U-Boot SPL）正在查找固件。'],
        join(WAIT, ['Lines about a card that does not answer are normal without an SD card. ', '没有插 SD 卡时，出现存储卡没有响应的内容是正常的。'], AGAIN)];
    case 'spl-failed':
      return [['The first boot loader (U-Boot SPL) found no intact firmware to start.', '第一段引导程序（U-Boot SPL）没有找到完整的固件。'],
        join(['The firmware on the storage is missing or damaged. ', '存储上的固件缺失或损坏。'], AGAIN)];
    case 'tfa':
      return [['TF-A (BL31) runs; the firmware or U-Boot comes next.', 'TF-A（BL31）已运行，接下来是固件或 U-Boot。'],
        join(WAIT, RIGHT_BOARD)];
    case 'tfa-failed':
      return [['TF-A (BL31) stopped with an error.', 'TF-A（BL31）出错停止。'], join(RIGHT_BOARD, REPORT)];
    case 'optee':
      return [['OP-TEE runs; the firmware or U-Boot comes next.', 'OP-TEE 已运行，接下来是固件或 U-Boot。'],
        join(WAIT, RIGHT_BOARD)];
    case 'optee-failed':
      return [['OP-TEE stopped with an error.', 'OP-TEE 出错停止。'], join(RIGHT_BOARD, REPORT)];
    case 'firmware':
      return [[`The UEFI firmware${version[0]} is starting.`, `UEFI 固件${version[1]}正在启动。`], [
        'It may print nothing more here, also when all is well: look at the screen of the board.',
        '即使一切正常，这里也可能不再有输出：请看开发板的屏幕。']];
    case 'firmware-list':
      return s.countdown >= 0 && s.system
        ? [[`The firmware shows its list of systems and starts ${system[0]} by itself.`, `固件正在显示系统列表，稍后会自动启动${system[1]}。`],
          ['Choose another with the arrow keys and Enter.', '可以用方向键和回车选择其他系统。']]
        : [['The firmware shows its list of systems.', '固件正在显示系统列表。'],
          ['Choose one with the arrow keys and Enter.', '请用方向键和回车选择。']];
    case 'firmware-menu':
      return [['The board is in the firmware\'s menus and waits for you.', '开发板停在固件的菜单里，等待操作。'], [
        'If you did not open them, the firmware found no system it could start. Write one with the app, or choose one in the menu.',
        '如果不是你打开的，说明固件没有找到可以启动的系统。请用软件写入系统，或在菜单里选择。']];
    case 'firmware-starting':
      return [[`The firmware starts ${system[0]}.`, `固件正在启动${system[1]}。`], [
        'From here on the log may stay silent, also when all is well: look at the screen of the board.',
        '之后即使一切正常，日志也可能没有新内容：请看开发板的屏幕。']];
    case 'firmware-no-system':
      return [['The firmware works, but found no system it could start.', '固件工作正常，但没有找到可以启动的系统。'], [
        'Write Windows or Armbian with the app. If one is already there, check that its drive or card is firmly connected.',
        '请用软件写入 Windows 或 Armbian。如果已经写过，请检查硬盘或存储卡是否插好。']];
    case 'firmware-failed':
      return [[`The UEFI firmware${version[0]} stopped with an error.`, `UEFI 固件${version[1]}出错停止。`],
        join(['Unplug USB devices and restart the board. If it stops again, write another firmware version. ',
          '请拔掉 USB 设备并重启开发板。如果仍然出错，请写入其他版本的固件。'], REPORT)];
    case 'usb-disk':
      return [['The board shows its storage to a computer as a USB disk.', '开发板正在把存储作为 USB 磁盘提供给电脑。'], [
        'Eject the disk on the computer before you unplug the cable.', '拔线前请先在电脑上弹出磁盘。']];
    case 'uboot':
      return [['U-Boot runs and is looking for a system.', 'U-Boot 已运行，正在查找系统。'], WAIT];
    case 'uboot-prompt':
      return [['U-Boot waits for a command (=>).', 'U-Boot 正在等待命令（=>）。'], [
        'Either a key was pressed during the start, or it found no system. Type "boot" to try again. If it comes back here, write the image again or choose another one.',
        '可能是启动时按了键，或者没有找到系统。输入 boot 可以重试。如果又回到这里，请重新写入镜像或换一个镜像。']];
    case 'grub':
      return [['GRUB, the boot menu of a Linux system, runs.', 'Linux 的启动菜单 GRUB 已运行。'], [
        'Press Enter to start the chosen entry. If only "grub>" is shown, it did not find its menu: write the image again.',
        '按回车启动选中的项目。如果只显示“grub>”，说明没有找到菜单：请重新写入镜像。']];
    case 'handoff':
      return [['The firmware has handed over to a system.', '固件已把控制权交给系统。'], [
        'Whether more text comes depends on that system. Look at the screen of the board.',
        '之后有没有输出取决于系统，请看开发板的屏幕。']];
    case 'windows':
      return [['Windows is starting. It sends nothing more here; silence is normal.', 'Windows 正在启动。之后不会再有输出，这是正常的。'], [
        'Look at the screen of the board. During setup Windows restarts several times.',
        '请看开发板的屏幕。安装过程中 Windows 会重启几次。']];
    case 'kernel':
      return [['Linux is starting.', 'Linux 正在启动。'], [
        'Some images show the rest only on the screen of the board. The first start can take a few minutes.',
        '有些镜像之后只在开发板的屏幕上显示。第一次启动可能需要几分钟。']];
    case 'kernel-panic':
      return [['Linux stopped with an error (kernel panic).', 'Linux 出错停止（kernel panic）。'],
        join(['Write the image again, or choose another one. ', '请重新写入镜像，或换一个镜像。'], REPORT)];
    case 'no-root':
      return [['Linux started, but did not find the drive with its files.', 'Linux 已启动，但没有找到存放系统文件的磁盘。'], [
        'Check that the card or drive is firmly connected. Then write the image again, or choose one made for this board.',
        '请检查存储卡或硬盘是否插好，然后重新写入镜像，或选择适合这块开发板的镜像。']];
    case 'login':
      return [['Linux runs and can be used.', 'Linux 已正常运行，可以使用。']];
    case 'maskrom':
      return [['The board goes to MaskROM mode. It sends nothing more there; silence is normal.', '开发板正在进入 MaskROM 模式。之后不会再有输出，这是正常的。'], [
        'Connect the board to this computer over USB: the app shows when it sees it. If it does not, check the USB cable and port.',
        '用 USB 把开发板连接到本电脑，软件检测到后会显示。如果没有显示，请检查 USB 线和接口。']];
    case 'restarting':
      return [['The board is restarting.', '开发板正在重启。'], [
        'New text should come within a few seconds. If not, unplug the power and plug it in again.',
        '几秒内应该会有新内容。如果没有，请断开电源再接上。']];
    case 'off':
      return [['The system has shut the board down.', '系统已关闭开发板。'], ['Unplug the power and plug it in again to start it.', '要再次启动，请断开电源再接上。']];
    case 'restart-loop': {
      const where = NAMES[s.furthest] ?? NAMES.ddr!;
      return [[`The board keeps restarting: ${s.failed} starts in a row got no further than ${where[0]}.`, `开发板反复重启：连续 ${s.failed} 次启动都只到${where[1]}。`],
        join(['If you did not restart it yourself: use a stronger power supply, and unplug USB devices. ',
          '如果不是你自己重启的：请换用功率更大的电源，并拔掉 USB 设备。'], RANK[s.furthest] <= 5 ? AGAIN : [
          'Then write the image again, or choose another one.', '然后重新写入镜像，或换一个镜像。'])];
    }
  }
}

/** This many failed starts in a row are no accident. */
const LOOP = 3;

function say(s: State): BootStage {
  // While the next start has not got past the place where the last ones ended, the loop is the news.
  // An error it names itself says more, so that stays.
  const looping = s.failed >= LOOP && wentWrong(s.stage) && !s.stage.endsWith('-failed')
    && RANK[s.stage] <= RANK[s.furthest];
  const shown = looping ? { ...s, stage: 'restart-loop' as const } : s;
  let [text, hint] = words(shown);
  if (!looping && s.row >= LOOP && hint && CUT_SHORT.has(s.stage)) {
    hint = join([`This is start ${s.row + 1} in a row. Windows setup and your own restarts look the same; if it is neither, use a stronger power supply and unplug USB devices. `,
      `这是连续第 ${s.row + 1} 次启动。安装 Windows 或自己重启时也会这样；如果都不是，请换用功率更大的电源，并拔掉 USB 设备。`], hint);
  }
  return {
    stage: shown.stage,
    text_en: text[0].trim(),
    text_zh: text[1],
    ...(hint && { hint_en: hint[0].trim(), hint_zh: hint[1] }),
    starts: s.starts,
  };
}

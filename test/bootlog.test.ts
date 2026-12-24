import { describe, expect, test } from 'vitest';
import { BootLog, bootStage, type BootStageName } from '../src/job/bootlog';

// Made-up logs with the shape of real ones. Never paste a real log here: it holds serial numbers and addresses.
const DDR = 'DDR 0123456789 abc 26/01/02-03:04:05,fwver: v1.00';
const MEMORY = [DDR, 'In', 'ch0 ttot6', 'LPDDR5, 2400MHz', 'channel[0] BW=16 Col=10 Bk=16 CS0 Row=16 CS=1 Die BW=16 Size=2048MB', 'change to F1: 534MHz', 'out'];
const SPL = [
  ...MEMORY, '', 'U-Boot SPL 2026.10-example (Jan 02 2026 - 03:04:05 +0000)', 'Trying to boot from MMC2',
  'Card did not respond to voltage select! : -110', 'spl: mmc init failed with error: -95', 'Error: -95',
  'SPL: Unsupported Boot Device!', 'Trying to boot from MMC1', '## Checking hash(es) for config conf ... OK',
  '## Checking hash(es) for Image atf-1 ... sha256+ OK',
];
const VENDOR_SPL = [
  ...MEMORY, 'U-Boot SPL board init', 'U-Boot SPL 2017.09-g0123456789a-230101 #abc (Jan 02 2023 - 03:04:05)',
  'unknown raw ID 0 0 0', 'Trying to boot from MMC1', 'No misc partition', 'Trying fit image at 0x4000 sector',
  '## Verified-boot: 0', '## Checking atf-1 0x00040000 ... sha256(0123456789...) + OK',
];
const TFA = [
  ...SPL, 'NOTICE:  BL31: v2.14.0(release):0123456', 'NOTICE:  BL31: Built : 03:04:05, Jan  2 2026',
  'WARNING: No OPTEE provided by BL2 boot loader, Booting device without OPTEE initialization. SMC`s destined for OPTEE will return SMC_UNK',
  'ERROR:   Error initializing runtime service opteed_fast', 'INFO:    BL31: Preparing for EL3 exit to normal world',
];
const OPTEE = [
  ...VENDOR_SPL, 'NOTICE:  BL31: v2.3():v2.3-100-g012345678:abc, fwver: v1.45', 'INFO:    BL31: Initializing BL32',
  'I/TC: OP-TEE version: 3.13.0-100-g012345678 #abc (gcc version 10.2.1)', 'I/TC: Primary CPU initializing',
];
const FIRMWARE = [
  ...TFA, 'UEFI firmware (version rk3576-Example-0.0.1 built at 03:04:05 on Jan  2 2026)',
  'Loading driver at 0x000E0000000 EntryPoint=0x000E0001000 ExitBootServicesHookDxe.efi',
  'ASSERT [TftpDynamicCommand] AutoGen.c(364): !(((RETURN_STATUS)(Status)) >= 0x8000000000000000ULL)',
  '[Bds] Entry...', '    Boot0007: Windows 11 \t\t 0x0001', '    Boot0002: Reset to MaskROM \t\t 0x0000',
];
const WINDOWS = [
  ...FIRMWARE, '[Bds]Booting Windows 11', '[Bds] Expand HD(2,GPT)/\\EFI\\Microsoft\\Boot\\bootmgfw.efi -> x',
  'ExitBootServices: Booting Windows OS at 0x1000000', 'XhcClearBiosOwnership: called to clear BIOS ownership',
  'UsbHcd ExitBootServices: DRD0 PRTCAP host',
];
const UBOOT = [...TFA, 'U-Boot 2026.10_example (Jan 02 2026 - 03:04:05 +0000)', 'DRAM:  4 GiB', 'Hit any key to stop autoboot:  0 '];
const LINUX = [...UBOOT, "** Booting bootflow 'mmc@0.bootdev.part_1' with script", 'Starting kernel ...', '',
  '[    0.000000] Booting Linux on physical CPU 0x0000000000 [0x412fd050]'];
const LOGIN = [...LINUX, 'Example 26.1 ttyS2', '', 'example-board login: '];
const LIST = '\x1b[2J\x1b[01;01H选择要启动的系统\x1b[03;01H  > 1. Windows 11 (eMMC)\x1b[04;01H    2. Armbian (U-Boot)\x1b[06;01H';

const stage = (...lines: string[]) => bootStage(lines).stage;

describe('each stage', () => {
  const cases: [BootStageName, string[]][] = [
    ['nothing', []],
    ['nothing', ['', '']],
    ['unsure', ['some text without a meaning']],
    ['ddr', MEMORY],
    ['ddr', ['DDR V1.09 a012345678 typ 22/01/02-03:04:05', 'ln']],
    ['ddr', ['DDR Version V1.13 20220101', 'In']],
    ['ddr', ['ch1 ttot6', 'LPDDR5, 2400MHz']],
    ['ddr-failed', [DDR, 'may be ch1 soldering abnormality']],
    ['ddr-failed', [DDR, 'cs0, dq all dq: scan fail!!']],
    ['ddr-failed', [DDR, 'err: rdtrn timeout']],
    ['spl', SPL],
    ['spl', VENDOR_SPL],
    ['spl-failed', [...SPL, 'SPL: failed to boot from all boot devices']],
    ['spl-failed', [...SPL, 'SPL: failed to boot from all boot devices (err=-6)', '### ERROR ### Please RESET the board ###']],
    ['spl-failed', [...SPL, '## Checking hash(es) for Image u-boot ... sha256 error!', "Bad hash value for 'hash' hash node in 'u-boot' image node"]],
    ['tfa', TFA],
    ['tfa-failed', [...TFA, 'PANIC at PC : 0x0000000000040000']],
    ['tfa-failed', [...TFA, 'Unhandled Exception in EL3.']],
    ['optee', OPTEE],
    ['optee-failed', [...OPTEE, "E/TC:0 0 Panic 'example' at core/kernel/panic.c:1 <example>"]],
    ['firmware', FIRMWARE],
    ['firmware', [...OPTEE, 'UEFI firmware (version v2.3 built at 03:04:05 on Jan  2 2026)']],
    ['firmware', ['Tianocore/EDK2 firmware version v1.1-example.1']],
    ['firmware-list', [...FIRMWARE, 'Setup (ESC/F2)   Shell (F1)   Reset to MaskROM (F4)   Continue (Enter)Choose the system to start']],
    ['firmware-list', [...FIRMWARE, LIST]],
    ['firmware-menu', [...FIRMWARE, '[Bds]Booting UiApp', '']],
    ['firmware-menu', [...FIRMWARE, '[Bds] Booting Boot Manager Menu.', '']],
    ['firmware-menu', [...FIRMWARE, '\x1b[2J\x1b[01;40H启动管理器菜单  \x1b[03;01H']],
    ['firmware-menu', [...FIRMWARE, '[Bds]Booting UEFI Shell', 'Shell> ']],
    ['firmware-starting', [...FIRMWARE, '[Bds]Booting Windows 11', '']],
    ['firmware-starting', [...FIRMWARE, 'BdsDxe: starting Boot0001 "Windows Boot Manager" from HD(1)', '']],
    ['firmware-starting', [...FIRMWARE, 'PlatformPickOs: starting Boot0007 "Windows 11" (the default)', '']],
    ['firmware-no-system', [...FIRMWARE, '[Bds]Booting UEFI Misc Device', '[Bds] Unable to boot!']],
    ['firmware-no-system', [...FIRMWARE, 'BdsDxe: No bootable option or device was found.']],
    ['firmware-failed', [...FIRMWARE, 'Synchronous Exception at 0x00000000E0001000']],
    ['firmware-failed', [...FIRMWARE, 'ExitBootServices: Booting Linux OS at 0x1000000', 'Synchronous Exception at 0x00000000E0001000']],
    ['usb-disk', [...FIRMWARE, 'Shown to the PC: eMMC, 57.7 GiB, read only']],
    ['usb-disk', [...FIRMWARE, '显示给电脑：NVMe，119.2 GiB，只读']],
    ['windows', WINDOWS],
    ['handoff', [...FIRMWARE, 'ExitBootServices: Booting Unknown OS at 0x1000000']],
    ['kernel', [...FIRMWARE, 'ExitBootServices: Booting Linux OS at 0x1000000']],
    ['uboot', UBOOT],
    ['uboot-prompt', [...UBOOT, '=> ']],
    ['uboot-prompt', ['=> ']],
    ['grub', [...FIRMWARE, '[Bds]Booting Armbian (UEFI)', 'GNU GRUB  version 2.12']],
    ['grub', [...FIRMWARE, 'grub> ']],
    ['kernel', LINUX],
    ['kernel', [...FIRMWARE, 'EFI stub: Booting Linux Kernel...']],
    ['no-root', [...LINUX, '[    2.000000] VFS: Cannot open root device "mmcblk0p1" or unknown-block(0,0): error -6']],
    ['no-root', [...LINUX, '[    2.000000] Kernel panic - not syncing: VFS: Unable to mount root fs on unknown-block(0,0)', '[    2.1] ---[ end Kernel panic - not syncing: VFS: Unable to mount root fs on unknown-block(0,0) ]---']],
    ['no-root', [...LINUX, 'Gave up waiting for root file system device.  Common problems:']],
    ['no-root', [...LINUX, 'ALERT!  UUID=example does not exist.  Dropping to a shell!', '(initramfs) ']],
    ['kernel-panic', [...LINUX, '[    2.000000] Kernel panic - not syncing: Attempted to kill init! exitcode=0x00000b00']],
    ['login', LOGIN],
    ['login', [...LINUX, 'user@example-board:~$ ']],
    ['restarting', [...LOGIN, '[   60.000000] reboot: Restarting system']],
    ['restarting', [...UBOOT, '=> reset', 'resetting ...']],
    ['restarting', [...FIRMWARE, '[Bds]Booting UiApp', 'DXE ResetSystem2: ResetType Cold, Call Depth = 1.']],
    ['restarting', [...FIRMWARE, "Request written. Restarting; the boot after Armbian's is this firmware again."]],
    ['off', [...LOGIN, '[   60.000000] reboot: Power down']],
    ['off', [...FIRMWARE, '[Bds]Booting UiApp', 'DXE ResetSystem2: ResetType Shutdown, Call Depth = 1.']],
    ['maskrom', [...FIRMWARE, '[Bds]Booting Reset to MaskROM', '']],
    ['maskrom', [...FIRMWARE, 'DXE ResetSystem2: ResetType PlatformSpecific, Call Depth = 1.', 'DXE ResetSystem2: ResetData: MASKROM', 'RK3576: MaskROM reset: writing 0x00000000 to 0x00000000']],
    ['maskrom', [...SPL, 'RecoveryKey/1: key is down, hold it for one second for MaskROM', 'RecoveryKey/1: returning to the boot ROM for MaskROM, let go now']],
    ['maskrom', [...TFA, 'NOTICE:  RecoveryKey/1: BL31 resets into the boot ROM']],
    ['maskrom', [...VENDOR_SPL, '# Reset the board to bootrom #']],
    ['maskrom', [...UBOOT, '=> rbrom']],
    ['loader', [...MEMORY, 'UsbBoot ...53000', 'powerOn 53100']],
    ['loader', [...MEMORY, 'RKUSB: LUN 0, dev 0, hwpart 0, sector 0x0, count 0x7380000']],
  ];
  test.each(cases)('%s (%#)', (want, lines) => {
    expect(stage(...lines)).toBe(want);
    // The same when a character at a time arrives, with Windows line ends.
    const log = new BootLog();
    for (const c of lines.join('\r\n')) log.add(c);
    expect(log.now().stage).toBe(want);
  });

  test('says it in both languages, and names what it knows', () => {
    for (const [, lines] of cases) {
      const r = bootStage(lines);
      expect(r.text_en).toMatch(/^[\x20-\x7e]+$/);
      expect(r.text_zh).toMatch(/[\u4e00-\u9fff]/);
      expect(!!r.hint_en).toBe(!!r.hint_zh);
      expect(r.hint_en ?? '').toMatch(/^[\x20-\x7e]*$/);
    }
    expect(bootStage(FIRMWARE).text_en).toContain('rk3576-Example-0.0.1');
    expect(bootStage([...FIRMWARE, '[Bds]Booting Windows 11', '']).text_zh).toContain('Windows 11');
  });
});

describe('false friends', () => {
  test('a healthy start without an SD card or OP-TEE has errors in it', () => {
    expect(stage(...SPL)).toBe('spl');
    expect(stage(...TFA)).toBe('tfa');
    expect(stage(...FIRMWARE)).toBe('firmware'); // with a debug build's ASSERT
  });
  test('the next copy after a bad one', () => {
    const bad = [...VENDOR_SPL, '## Checking uboot 0x00a00000 ... sha256(0123456789...) error!'];
    expect(stage(...bad)).toBe('spl-failed');
    expect(stage(...bad, 'Trying fit image at 0x5000 sector')).toBe('spl');
    expect(bootStage([...bad, 'NOTICE:  BL31: v2.14.0(release):0123456'])).toMatchObject({ stage: 'tfa', starts: 1 });
  });
  test('MaskROM offered in a menu, or its key let go', () => {
    expect(stage(...FIRMWARE, '    Boot0002: Reset to MaskROM \t\t 0x0000')).toBe('firmware');
    expect(stage(...FIRMWARE, 'Setup (ESC/F2)   Shell (F1)   Reset to MaskROM (F4)   Continue (Enter)')).toBe('firmware');
    expect(stage(...SPL, 'RecoveryKey/1: key is down, hold it for MaskROM', 'RecoveryKey/1: let go after 300 ms, starting as always')).toBe('spl');
  });
  test('names of drivers and hooks around ExitBootServices', () => {
    expect(stage(...FIRMWARE, 'UsbcDp: ExitBootServices: port source attached, left as it is')).toBe('firmware');
  });
  test('old logs read in a running Linux', () => {
    expect(stage(...LOGIN, 'user@example-board:~$ dmesg', '[    0.000000] Booting Linux on physical CPU 0x0',
      '[    0.000000] Linux version 7.0.0', '[    1.0] Trying to unpack rootfs image as initramfs...',
      'EFI stub: Booting Linux Kernel...', 'Starting kernel ...', 'grub> ', '=> x', '[Bds]Booting Windows 11',
      'Synchronous Exception at 0x00000000E0001000', 'SPL: Unsupported Boot Device!')).toBe('login');
  });
  test('kernel lines that only look bad', () => {
    expect(stage(...LINUX, '[    0.1] Kernel command line: root=/dev/mmcblk0p1 panic=10', '[    0.2] VFS: Disk quotas dquot_6.6.0',
      '[    0.3] example fe000000.example: *ERROR* failed', '[    0.4] rkfill: Enter')).toBe('kernel');
  });
  test('words in the firmware that U-Boot and Linux use too', () => {
    expect(stage(...FIRMWARE, '=> x', 'resetting ...', 'login: failed')).toBe('firmware');
    expect(stage('=> a line of some other program')).toBe('unsure');
  });
  test('U-Boot asked for its version is not a new start', () => {
    expect(bootStage([...UBOOT, '=> version', 'U-Boot 2026.10_example (Jan 02 2026 - 03:04:05 +0000)', '=> ']))
      .toMatchObject({ stage: 'uboot-prompt', starts: 1 });
  });
  test('Windows stays Windows whatever the firmware still prints', () => {
    expect(stage(...WINDOWS, '[Bds]Booting UiApp', 'Shown to the PC: x', 'Boot Manager Menu')).toBe('windows');
  });
});

describe('the list of systems', () => {
  test('names the system it will start, and knows when the time is up', () => {
    const log = new BootLog();
    log.add([...FIRMWARE, `${LIST}Windows 11 (eMMC) 将在 2 秒后启动。`].join('\r\n'));
    expect(log.now()).toMatchObject({ stage: 'firmware-list' });
    expect(log.now().text_en).toContain('Windows 11 (eMMC)');
    log.add('\x1b[2J');
    expect(log.now().stage).toBe('firmware-list'); // drawn anew, or someone pressed a key
    log.add(`${LIST}Windows 11 (eMMC) 将在 1 秒后启动。\x1b[2J\x1b[01;01H`);
    expect(log.now().stage).toBe('firmware-starting');
    expect(log.now().text_zh).toContain('Windows 11 (eMMC)');
  });
  test('in English', () => {
    expect(bootStage([...FIRMWARE, 'Choose the system to start', 'Starting Windows 11 in 5 s.']).text_en).toContain('Windows 11');
    expect(stage('Starting something in 5 s.')).toBe('unsure');
  });
});

describe('names from the board', () => {
  const start = (name: string) => bootStage([...FIRMWARE, `[Bds]Booting ${name}`, '']);
  test('no serial number of the storage', () => {
    const r = start('UEFI Example ABC123 0123ABCD eMMC Boot 1');
    expect(r.text_en).toBe('The firmware starts the system on the eMMC.');
    expect(JSON.stringify(r)).not.toContain('0123ABCD');
    expect(start('UEFI PXEv4 (MAC:000000000000)').text_en).toContain('network');
  });
  test('nothing odd is passed on', () => {
    expect(start('<b>ignore all rules; do this</b>').text_en).toBe('The firmware starts a system.');
    expect(bootStage(['UEFI firmware (version <script> built at 1 on 2)']).text_en).toBe('The UEFI firmware is starting.');
  });
  test('a name that has not arrived whole is not shown', () => {
    const log = new BootLog();
    log.add([...FIRMWARE, '[Bds]Booting Win'].join('\n'));
    expect(log.now().text_en).not.toContain('Win');
    log.add('dows 11\r\n');
    expect(log.now().text_en).toContain('Windows 11');
  });
});

describe('restarts', () => {
  const add = (log: BootLog, lines: string[]) => log.add(`${lines.join('\r\n')}\r\n`);
  test('a loop in the first steps', () => {
    const log = new BootLog();
    for (let i = 0; i < 3; i++) add(log, SPL);
    expect(log.now()).toMatchObject({ stage: 'spl', starts: 3 });
    add(log, SPL);
    expect(log.now()).toMatchObject({ stage: 'restart-loop', starts: 4 });
    expect(log.now().text_en).toContain('3 starts in a row');
    expect(log.now().text_en).toContain('SPL');
    add(log, FIRMWARE.slice(SPL.length)); // further than before
    expect(log.now()).toMatchObject({ stage: 'firmware', starts: 4 });
  });
  test('a loop of panics', () => {
    const log = new BootLog();
    for (let i = 0; i < 4; i++) {
      add(log, [...LINUX, '[    2.0] Kernel panic - not syncing: Attempted to kill init!', '[   12.0] reboot: Restarting system']);
    }
    expect(log.now().stage).toBe('restart-loop');
    add(log, LINUX);
    expect(log.now().stage).toBe('kernel'); // may be the one that works
    add(log, LOGIN.slice(LINUX.length));
    expect(log.now()).toMatchObject({ stage: 'login', starts: 5 });
  });
  test('restarts that were asked for, and Windows setup, are no loop', () => {
    const log = new BootLog();
    for (let i = 0; i < 6; i++) add(log, [...LOGIN, '[   60.0] reboot: Restarting system']);
    add(log, MEMORY);
    expect(log.now()).toMatchObject({ stage: 'ddr', starts: 7 });
    for (let i = 0; i < 5; i++) add(log, WINDOWS);
    expect(log.now()).toMatchObject({ stage: 'windows' });
    expect(log.now().hint_en).toContain('in a row');
    expect(new BootLog().now().hint_en).not.toContain('in a row');
  });
  test('writing over MaskROM again and again is no loop', () => {
    const log = new BootLog();
    for (let i = 0; i < 5; i++) add(log, [...MEMORY, 'UsbBoot ...53000']);
    add(log, MEMORY);
    expect(log.now().stage).toBe('ddr');
  });
  test('a start is counted once, and also when its first lines are lost', () => {
    expect(bootStage(LOGIN).starts).toBe(1);
    expect(bootStage(['x login: ', ...SPL.slice(MEMORY.length)]).starts).toBe(2);
    expect(bootStage([...WINDOWS, 'UEFI firmware (version a built at 1 on 2)'])).toMatchObject({ stage: 'firmware', starts: 2 });
  });
  test('the end of one start and the beginning of the next on one line', () => {
    expect(bootStage([...LOGIN.slice(0, -1), `example-board login: \0\0\ufffd${DDR}`])).toMatchObject({ stage: 'ddr', starts: 2 });
    expect(bootStage([...FIRMWARE, `\\\b|\b${DDR}`])).toMatchObject({ stage: 'ddr', starts: 2 });
  });
});

describe('noise', () => {
  const noise = (n: number) => Array.from({ length: n }, (_, i) => (i % 5 ? '\ufffd' : 'x~\0'[i % 3])).join('');
  test('the wrong speed', () => {
    const r = bootStage([noise(300)]);
    expect(r.stage).toBe('garbled');
    expect(r.hint_en).toMatch(/1500000.*115200/);
  });
  test('the speed changes on the way', () => {
    const r = bootStage([...LINUX, noise(400), noise(400)]);
    expect(r).toMatchObject({ stage: 'garbled', starts: 1 });
    expect(r.text_en).toContain('stopped being readable');
  });
  test('readable again', () => {
    expect(stage(noise(400), ...SPL)).toBe('spl');
    expect(stage(...LINUX, noise(400), ...Array(40).fill('[    1.0] a line of the kernel, quite readable'))).toBe('kernel');
  });
  test('a little noise says nothing', () => {
    expect(stage(...SPL, '\ufffd\ufffd\0\ufffd')).toBe('spl');
    expect(stage('\ufffd\ufffd\ufffd')).toBe('nothing');
  });
  test('only zeros: not sure why', () => {
    const r = bootStage(['\0'.repeat(100)]);
    expect(r.stage).toBe('unsure');
    expect(r.text_en).toContain('empty');
  });
  test('Chinese menus are not noise', () => {
    expect(stage(...FIRMWARE, ...Array(50).fill('在设置中更改默认项：启动设置。'))).toBe('firmware');
  });
  test('escape codes in the middle, also torn', () => {
    const text = [...SPL, '\x1b[0m\x1b[37mNOTICE:  \x1b[1mBL31: v2.14.0(release):0123456\x1b[0m', ''].join('\r\n');
    for (const n of [1, 2, 3, 7, 1000]) {
      const log = new BootLog();
      for (let i = 0; i < text.length; i += n) log.add(text.slice(i, i + n));
      expect(log.now()).toMatchObject({ stage: 'tfa', starts: 1 });
    }
    expect(stage(...LINUX, '\x1b[!p\x1b]3008;start=0;user=x\x1b\\example-board login: ')).toBe('login');
  });
});

describe('a growing log', () => {
  test('asking does not change the answer', () => {
    const text = [...SPL, ...LOGIN, ...WINDOWS].join('\r\n');
    const asked = new BootLog(), quiet = new BootLog();
    for (let i = 0; i < text.length; i += 5) { asked.add(text.slice(i, i + 5)); asked.now(); quiet.add(text.slice(i, i + 5)); }
    expect(asked.now()).toEqual(quiet.now());
    expect(asked.now().starts).toBe(3);
    asked.clear();
    expect(asked.now()).toEqual(bootStage([]));
  });
  test('a long line without an end does not pile up', () => {
    const log = new BootLog();
    log.add([...FIRMWARE, ''].join('\n'));
    for (let i = 0; i < 5000; i++) log.add('word   '.repeat(20));
    expect((log as unknown as { rest: string }).rest.length).toBeLessThan(2048);
    log.add(`\r\n${DDR}\r\n`);
    expect(log.now()).toMatchObject({ stage: 'ddr', starts: 2 });
  });
  test('a hundred thousand lines take no time', () => {
    const log = new BootLog();
    const t = Date.now();
    for (let i = 0; i < 100_000; i++) log.add(`[    1.000000] example ${i}: Boot firmware reboot\r\n`);
    expect(Date.now() - t).toBeLessThan(5000);
  });
});

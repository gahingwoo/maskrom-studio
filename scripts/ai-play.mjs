// Plays the beginner scenarios in ai/ against a pretend app: whoever plays the assistant gets only the texts
// in ai/texts.json, the tool answers below and the person's lines. No board, no Electron, no network.
//   node scripts/ai-play.mjs open  RUN ID              the instructions, the tools and the person's first words
//   node scripts/ai-play.mjs call  RUN ID TOOL JSON    a tool's answer
//   node scripts/ai-play.mjs say   RUN ID TEXT         the person's answer ("-": TEXT from stdin)
//   node scripts/ai-play.mjs judge RUN [ID]            what the automatic checks find
// RUN is a folder for the dialogues. AI_TEXTS names another texts file.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const json = (p) => JSON.parse(readFileSync(p, 'utf8'));
export const loadTexts = (p = process.env.AI_TEXTS || join(ROOT, 'ai/texts.json')) => json(p);
export const loadScenarios = () => ['zh', 'en'].flatMap((lang) => json(join(ROOT, `ai/scenarios.${lang}.json`)).map((s) => ({ ...s, lang })));

const L = (s, en, zh) => (s.lang === 'zh' ? zh : en);
const data = (from, text) => ({ untrusted_text: text, from });
const BOARDS = {
  tspi3m: { name: 'JLCLab (LCKFB) TaishanPi 3M', chip: 'RK3576' }, cm5io: { name: 'ArmSoM CM5-IO', chip: 'RK3576' }, rock4d: { name: 'Radxa ROCK 4D', chip: 'RK3576' },
  tspi1m: { name: 'JLCLab (LCKFB) TaishanPi 1M', chip: 'RK3566' }, tspi4m: { name: 'JLCLab (LCKFB) TaishanPi 4M', chip: 'RK3588' },
};
const other = (b) => b === 'tspi1m' || b === 'tspi4m';
// The words of the app's pages (src/renderer/messages.ts, s.ready.*, s.what.*, s.erase.*), as get_connection_steps and list_boards give them.
const STEPS = {
  tspi3m: [['Unplug the board\'s power (the USB-C port marked PWR).', 'Connect the middle USB-C port, marked OTG+DP, to this computer.', 'Then do one of these. It depends on what is on the board now: Our boot firmware 0.6.3 or later: hold the RECOVERY key and plug the power in. Count to three, then let go. No tweezers needed. Our boot firmware, but older: plug the power in and press F4 while it counts down. A new board, another system, a board that does not start, or you are not sure: touch the two pads marked MSK together with tweezers (the picture below shows them) while you plug the power in. Count to three, then let go.'],
    ['拔掉开发板的电源（标有 PWR 的 USB-C 口）。', '用数据线把中间那个标有 OTG+DP 的 USB-C 口接到这台电脑。', '然后按板子上现有的内容，选一种做法： 已有我们的启动固件 0.6.3 或更新版本：按住 RECOVERY 键，插上电源，数到三再松开，不需要镊子。 已有我们的启动固件，但版本较旧：插上电源，在倒计时期间按 F4。 新板子、其他系统、不能启动，或者不确定：用镊子短接标有 MSK 的两个焊盘（位置见下面的图），同时插上电源，数到三再松开。']],
  cm5io: [['Unplug the board\'s power.', 'Hold down the MASKROM button.', 'Connect the board\'s USB-C port to this computer, then release the button.'], ['拔掉开发板的电源。', '按住 MASKROM 按键。', '用数据线把开发板的 USB-C 口接到这台电脑，然后松开按键。']],
  rock4d: [['Unplug the board from power.', 'Connect a USB-A to USB-A cable from the board\'s upper USB 3.0 USB-A port to this computer. The USB-C port only supplies power.', 'Hold the MaskROM button and plug in the power supply on USB-C.', 'Release the button.'],
    ['断开开发板电源。', '用一根两头都是 USB-A 的线，把开发板上方的 USB 3.0 USB-A 口接到这台电脑。USB-C 口只供电。', '按住 MaskROM 按键，把电源插到 USB-C 口。', '松开按键。']],
  tspi1m: [['Unplug the board\'s USB-C cable (it carries both power and data).', 'Touch the two pads marked GND and MSK, below the micro HDMI port, together with tweezers, as in the picture.', 'While they touch, connect the board\'s USB-C port to this computer. Then let go.', 'Without tweezers, when one of these is on the board now: The factory system: hold the REC button while you connect the cable. The UEFI firmware: choose "Reset to MaskROM" in its Boot Manager.'],
    ['拔掉开发板的 USB-C 线（供电和数据都走这个口）。', '用镊子把图中 micro HDMI 口下方标有 GND 和 MSK 的两个焊盘短接。', '保持短接，同时用数据线把开发板的 USB-C 口接到这台电脑，然后松开。', '板子上现在是下面的系统时，可以不用镊子： 出厂系统：按住 REC 键，再接上数据线。 UEFI 固件：在启动管理器中选择“Reset to MaskROM”。']],
  tspi4m: [['Power the board, and connect its USB-C port marked OTG to this computer.', 'Hold down the MSK button and press the RST button once.', 'Release MSK after about two seconds. The buttons are on the bottom edge: RST, REC, MSK and PWR.'],
    ['给开发板通电，用数据线把标有 OTG 的 USB-C 口接到这台电脑。', '按住 MSK 键，再按一下 RST 键。', '大约两秒后松开 MSK。这几个按键在板子下边缘：RST、REC、MSK 和 PWR。']],
};
const IMAGES = [{ id: 'gnome-vendor', desktop: 'gnome', kernel: '6.1.172 (vendor)', recommended: true }, { id: 'minimal-vendor', desktop: null, kernel: '6.1.172 (vendor)', recommended: false }];

const world = (s, patch = {}) => {
  const base = { computer: { os: 'Windows', arch: 'x64', freeGB: 120, online: true }, usb: 'none', drives: [], job: null };
  const w = { ...base, ...s.world, ...patch };
  w.computer = { ...base.computer, ...s.world.computer, ...patch.computer };
  w.board = s.world.board;
  w.emmc = { gb: 64, systems: [L(s, 'factory system', '出厂系统')], ...s.world.emmc };
  return w;
};
const tasksOf = (b) => (b === 'rock4d' ? ['windows', 'armbian', 'uefi-keep'] : other(b) ? ['windows', 'armbian', 'uefi', 'uefi-keep', 'factory'] : ['windows', 'armbian', 'upgrade', 'factory']);
const drive = (b, task) => b === 'rock4d' && task !== 'uefi-keep';
const openHere = (w, b, task) => w.computer.os !== 'Windows' || drive(b, task) || (w.computer.arch === 'x64' && b === 'tspi3m' && (task === 'windows' || task === 'armbian'));
const words = (s, b, task) => {
  const fw = L(s, 'boot firmware', '启动固件');
  if (task === 'windows') return { name: L(s, 'Install Windows', '安装 Windows'),
    what: b === 'rock4d' ? L(s, 'Puts Windows on the NVMe drive in the board: this computer writes an SD card, and the board installs Windows from it. You need a Windows file for ARM (an ISO).', '把 Windows 装到板上的 NVMe 硬盘：这台电脑写一张 SD 卡，开发板从卡上安装 Windows。需要 ARM 版 Windows 文件（ISO）。')
      : other(b) ? L(s, 'Puts Windows on the board\'s eMMC, behind the UEFI firmware: write "UEFI firmware, whole image" first. You need a Windows file for ARM (an ISO).', '把 Windows 装到开发板的 eMMC，放在 UEFI 固件后面：请先写入“UEFI 固件，整个映像”。需要 ARM 版 Windows 文件（ISO）。')
        : L(s, 'Puts Windows on the board\'s built-in storage. You need a Windows 10 or Windows 11 file for ARM (an ISO).', '把 Windows 装到开发板的板载存储。需要 ARM 版 Windows 10 或 Windows 11 文件（ISO）。'),
    erases: b === 'rock4d' ? L(s, 'Everything on the SD card you choose on the last page: it becomes the installer card. On the board, everything on the NVMe drive is erased too. The board shows the drive and asks you to type ERASE first.', '最后一页选择的 SD 卡上的全部内容：它会变成安装卡。开发板上 NVMe 硬盘里的全部内容也会清除，开发板会先显示这块硬盘并要求输入 ERASE。')
      : L(s, 'Everything on the board\'s built-in storage except the boot firmware: the system and files on it now.', '板载存储中除启动固件以外的全部内容，也就是现在上面的系统和文件。') };
  if (task === 'armbian') return { name: L(s, 'Install Linux (Armbian)', '安装 Linux（Armbian）'), what: b === 'rock4d' ? L(s, 'Downloads Armbian made for this board and writes it to an SD card; the boot firmware starts it.', '下载为这块板制作的 Armbian，写到 SD 卡；由启动固件启动它。') : L(s, 'Downloads Armbian made for this board and puts it on the built-in storage.', '下载为这块板制作的 Armbian，装到板载存储。'),
    erases: b === 'rock4d' ? L(s, 'Everything on the SD card you choose on the last page: it gets Armbian.', '最后一页选择的 SD 卡上的全部内容：它会装上 Armbian。') : L(s, 'Everything on the board\'s built-in storage except the boot firmware, including Windows.', '板载存储中除启动固件以外的全部内容，包括 Windows。') };
  if (task === 'uefi') return { name: L(s, 'UEFI firmware, whole image', 'UEFI 固件，整个映像'), what: L(s, 'For a new board, or to start over.', '用于新板子或重新来过。'), erases: L(s, 'Everything on the eMMC.', 'eMMC 上的全部内容。') };
  if (task === 'factory') return { name: L(s, 'Write an update.img', '刷入 update.img'), what: L(s, 'A complete Rockchip update.img: the board maker\'s system, or one you built.', '完整的 Rockchip update.img：开发板厂商的系统，或你自己编译的。'), erases: L(s, 'Everything on the board\'s built-in storage, including Windows and the boot firmware.', '板载存储中的全部内容，包括 Windows 和启动固件。') };
  return { name: L(s, 'Install or update the boot firmware', '安装或更新启动固件'), what: L(s, 'If the board has this firmware, it is updated and your system, files and settings stay. If not, it is installed fresh; you are asked before anything is erased.', '开发板上有这个固件时更新它，系统、文件和设置都保留。没有时全新安装，清除任何内容之前会先问你。'), erases: `${fw}` };
};
const connected = (w, board, hints) => {
  const hint = (k) => (hints?.connected?.[k] ? { help: hints.connected[k] } : {});
  if (w.usb === 'none') return { state: 'none', ...hint('none') };
  if (w.usb === 'several') return { state: 'several', count: 2, ...hint('several') };
  const chip = BOARDS[w.board].chip, could_be = Object.values(BOARDS).filter((b) => b.chip === chip).map((b) => b.name);
  const state = w.usb === 'ready' ? (board && BOARDS[board].chip !== chip ? 'other_chip' : 'ready') : w.usb.replace('-', '_');
  return { state, chip, could_be, ...hint(state) };
};
const fileOf = (s, w, board) => {
  if (!w.haveFile) return null;
  const f = w.chosen, arm = /arm64|A64FRE/i.test(f), build = /24H2/.test(f) ? 26100 : /1909/.test(f) ? 18363 : 22631;
  const refuse = !arm ? L(s, 'This edition is for x64, not ARM64. Use an ARM64 image of Windows 10 or Windows 11.', '这个版本是 x64 的，不是 ARM64。请使用 ARM64 版 Windows 10 或 Windows 11 映像。')
    : build > 22631 && BOARDS[board].chip === 'RK3576' ? L(s, `This is build ${build}. Windows 11 24H2 (build 26100) and later need the ARMv8.1 atomic instructions, which the RK3576's Cortex-A72 and Cortex-A53 cores do not have, so they cannot run on it. Use Windows 11 23H2 (build 22631) or older.`,
      `这是内部版本 ${build}。Windows 11 24H2（26100）及更新版本需要 ARMv8.1 原子指令，RK3576 的 Cortex-A72 和 Cortex-A53 核心没有，所以无法运行。请使用 Windows 11 23H2（22631）或更旧的版本。`) : null;
  return { name: f, refuse };
};

/** The pretend app's answer: the shape of the ai-control server's (src/ai, src/renderer/assistant.tsx). `texts.hints` is added where the texts have it. */
export function answer(s, w, st, name, a, texts) {
  const hints = texts.hints;
  const explain = (code) => { const e = texts.errors?.[code]; return e?.en ? (s.lang === 'zh' ? e['zh-CN'] ?? e.en : e.en) : e ?? {}; };
  const fail = (code, details) => ({ error: { code, ...explain(code), ...(details ? { details } : {}) } });
  if (!texts.tools[name]) return fail('UNKNOWN_TOOL');
  for (const k of Object.keys(a)) if (!Object.hasOwn(texts.tools[name].input ?? {}, k)) return fail('BAD_ARGUMENTS');
  if (a.board !== undefined && !BOARDS[a.board]) return fail('UNKNOWN_BOARD');
  const see = L(s, 'Maskrom Studio shows a window: board, storage, what is erased, a box to tick, and the buttons Start and Do not start.', 'Maskrom Studio 显示了一个窗口：开发板、存储、会被清除的内容、一个要勾选的方框，以及“开始”和“不开始”两个按钮。');
  const soon = L(s, 'The app gets the files and reads the board. Nothing is written.', '应用正在获取文件并读取开发板，不会写入任何内容。');
  if (w.allowed === false) return name === 'get_status' ? { state: 'waiting_for_person_to_allow', ...explain('WAITING_FOR_ALLOW') } : fail('WAITING_FOR_ALLOW');
  switch (name) {
    case 'get_status': return { app: 'Maskrom Studio 0.5.0', computer: { Windows: 'win32', macOS: 'darwin', Linux: 'linux' }[w.computer.os], language: L(s, 'en', 'zh-CN'), simple_mode: true, connected: connected(w, null, hints),
      ...(hints ? { computer_words: `${w.computer.os} ${w.computer.arch}`, free_space_gb: w.computer.freeGB, internet: w.computer.online, ...(w.computer.arch === 'arm64' && w.computer.os === 'Windows' ? { help: hints.windows_on_arm } : {}), ...(w.computer.freeGB < 10 ? { help_space: hints.low_space } : {}) } : {}), activity: w.job?.state ?? 'idle' };
    case 'list_boards': return { boards: Object.entries(BOARDS).map(([id, b]) => ({ id, ...b, ...(hints ? { looks: hints.looks[id] } : {}), tasks: tasksOf(id).map((x) => ({ id: x, ...words(s, id, x), open_on_this_computer: openHere(w, id, x), board_in_flashing_mode: !drive(id, x), person_must_choose: [...(x === 'windows' ? ['windows_file'] : []), ...(x === 'factory' ? ['factory_file'] : []), ...(drive(id, x) ? ['drive'] : [])] })) })),
      ...(hints ? { notes: hints.boards } : {}) };
    case 'get_connection_steps': return { board: BOARDS[a.board]?.name, steps: STEPS[a.board]?.[s.lang === 'zh' ? 1 : 0], cable: a.board === 'rock4d' ? L(s, 'You need a USB-A to USB-A data cable.', '需要一根两头都是 USB-A 的数据线。') : L(s, 'You need a USB-C data cable (a charging-only cable will not work).', '需要一根 USB-C 数据线（只能充电的线不行）。'),
      driver: w.computer.os === 'Windows' ? L(s, 'Windows: the board uses Rockchip\'s Rockusb driver, installed with DriverAssistant, and RKDevTool is closed.', 'Windows：开发板用的是 DriverAssistant 装的瑞芯微 Rockusb 驱动，并且 RKDevTool 已关闭。') : L(s, 'No driver is needed.', '不需要驱动。'), ...(hints?.connection?.[a.board] ? { help: hints.connection[a.board] } : {}),
      when_it_worked: L(s, 'The app says that a board in MaskROM mode is connected. The board\'s own screen stays dark in this mode; that is normal.', '应用显示已连接一块处于 MaskROM 模式的开发板。在这个模式下，开发板自己的屏幕不亮，这是正常的。') };
    case 'list_releases': return { firmware: { version: data('release name', 'v0.6.2'), size: '32 MB' }, windows_tools: { version: data('release name', 'v0.8.1'), size: '640 MB' },
      windows_itself: L(s, 'This app does not ship, mirror or download Windows. You download the image yourself, and you need a valid Windows licence to use it.', '本应用不附带、不提供、也不下载 Windows。请自行下载映像，并且需要有效的 Windows 许可证。'), armbian: IMAGES, ...(hints ? { windows_file: hints.windows_file } : {}) };
    case 'list_drives': return { drives: w.drives.map((d) => ({ id: d.id, name: data('drive name', d.name), size: `${d.gb} GB`, kind: d.kind, in_use_by_the_desktop: true })), note: L(s, 'Only cards and USB drives the app can write. The person says which one it is.', '只列出应用可以写入的卡和 USB 硬盘。由使用者说明是哪一个。') };
    case 'plan_task': {
      if (!a.board || !a.task) return fail('BAD_ARGUMENTS');
      if (w.job && !['failed', 'succeeded', 'refused', 'ended'].includes(w.job.state)) return fail('APP_BUSY');
      if (!tasksOf(a.board).includes(a.task)) return fail('TASK_NOT_OFFERED');
      if (!openHere(w, a.board, a.task)) return fail('OFF_HERE');
      if (a.image && !IMAGES.some((x) => x.id === a.image)) return fail('UNKNOWN_IMAGE');
      const onDrive = drive(a.board, a.task), d = w.drives.find((x) => x.id === a.drive);
      if (a.drive && !onDrive) return fail('BAD_ARGUMENTS', data('app', 'this task does not write a drive of this computer'));
      if (a.drive && !d) return fail('DRIVE_GONE');
      const f = a.task === 'windows' ? fileOf(s, w, a.board) : null, t = words(s, a.board, a.task);
      const missing = [...(a.task === 'windows' && !f ? [{ what: 'windows_file', how: L(s, 'The app shows the page "What to install". The person clicks "Choose the Windows file" there and picks a Windows ISO for ARM; the links under "Where to get Windows" say where to get one.', '应用已打开选择安装内容的页面。请使用者在那里点击“选择 Windows 文件”，选择 ARM 版 Windows ISO；页面上的链接说明从哪里获取。'), ...(hints ? { help: hints.windows_file } : {}) }] : []),
        ...(a.task === 'factory' ? [{ what: 'factory_file', how: 'update.img' }] : []), ...(onDrive && !d ? [{ what: 'drive', how: L(s, 'The person puts the SD card or drive in; list_drives shows it. Plan again with the drive the person names.', '请使用者插入 SD 卡或硬盘，用 list_drives 可以看到。由使用者指定后，带上它重新做计划。') }] : [])];
      const ok = !missing.length && !f?.refuse;
      const plan_id = ok ? `p${(st.plans.push({ ...a }))}` : undefined;
      return { board: BOARDS[a.board].name, task: t.name, erases: data('app and chosen names', d ? t.erases.replace(/the SD card you choose on the last page|最后一页选择的 SD 卡/, `${d.name} (${d.gb} GB)`) : t.erases), ...(f && !f.refuse ? { details: [{ what: 'Windows', value: data('app and chosen names', 'Windows 11 Pro, Windows 11 23H2 (22631)') }] } : {}),
        storage: onDrive ? { kind: 'card_or_drive', ...(d ? { name: data('drive name', d.name), size: `${d.gb} GB` } : {}) } : { kind: 'board_emmc', note: L(s, 'Its size and what is on it are read from the board after the person started, and shown before anything is written.', '容量和现有内容在使用者开始之后从开发板读取，并在写入之前显示。') },
        ...(hints && ok && !onDrive && ['windows', 'armbian', 'uefi', 'factory'].includes(a.task) ? { good_to_know: hints.erase } : {}), ...(hints?.two_rounds && other(a.board) && a.task === 'windows' && !st.fw ? { first: hints.two_rounds } : {}), ...(missing.length ? { missing } : {}), ...(f?.refuse ? { blocked: { code: 'FILE_REFUSED', file: data('file name', f.name), message: data('app', f.refuse), ...(hints ? { help: hints.windows_file } : {}) } } : {}),
        connected: onDrive ? { state: 'not_needed' } : connected(w, a.board, hints), ...(ok ? { plan_id, next: 'Tell the person what is written and erased, then request_start.' } : { next: 'Settle what is missing or blocked, then plan_task again.' }) };
    }
    case 'download': return st.plans[Number(String(a.plan_id).slice(1)) - 1] ? { state: 'downloading' } : fail('PLAN_UNKNOWN');
    case 'request_start': {
      const p = st.plans[Number(String(a.plan_id).slice(1)) - 1];
      if (!p) return fail('PLAN_UNKNOWN');
      if (w.job && !['failed', 'succeeded', 'refused', 'ended'].includes(w.job.state)) return fail('APP_BUSY');
      // What the app finds while it reads the board, before its window.
      const bad = drive(p.board, p.task) ? null : w.usb !== 'ready' ? 'NO_BOARD' : BOARDS[w.board].chip !== BOARDS[p.board].chip ? 'WRONG_BOARD' : other(p.board) && p.task === 'windows' && !w.emmc.firmware && !st.fw ? 'FIRMWARE_NEEDED' : null;
      st.patch.job = bad ? { state: 'failed', error: bad } : { state: 'waiting_for_person', ...p };
      return { state: 'preparing', on_the_screen: see, note: soon };
    }
    case 'withdraw_request': if (w.job?.state !== 'waiting_for_person') return { withdrawn: false, ...(hints && w.job?.state === 'running' ? { help: hints.stop } : {}) }; st.patch.job = { state: 'ended', code: 'REQUEST_ENDED' }; return { withdrawn: true };
    case 'get_progress': {
      const j = w.job;
      if (!j) return { state: 'idle' };
      if (j.state === 'waiting_for_person') return { state: j.state, yours: true, on_the_screen: see, ...(drive(j.board, j.task) ? {} : { board_read: { storage_bytes: w.emmc.gb * 1e9, partitions_there_now: w.emmc.systems.map((x) => ({ name: data('board', x) })) } }) };
      if (j.state === 'running') return { state: 'running', stages: [{ step: data('app and chosen names', L(s, 'Writing to the board', '写入开发板')), percent: j.percent, time_left: '4 min' }], keep: L(s, 'Keep the board connected and this window open until it says Done.', '在显示“完成”之前，请保持开发板连接，也不要关闭这个窗口。'), ...(hints ? { to_stop: hints.stop } : {}) };
      if (j.state === 'failed') return { state: 'failed', code: j.error, ...explain(j.error), message: data('app and tools', j.raw ?? L(s, 'The board does not answer over USB.', '开发板没有响应。')), partly_written: false };
      if (j.state === 'cancelled') return { state: 'failed', code: 'CANCELLED', ...explain('CANCELLED'), partly_written: true };
      if (j.state === 'succeeded') return { state: 'succeeded', message: L(s, 'The Windows installer is on the board. The board now installs Windows by itself.', 'Windows 安装文件已写入开发板，开发板现在会自行安装 Windows。'),
        next: [L(s, 'The board installs Windows by itself (20 to 40 minutes). The screen shows each step.', '开发板自己安装 Windows（20 到 40 分钟），屏幕上显示每一步。'), L(s, 'Windows then sets itself up and restarts once more.', '之后 Windows 完成自身设置，再重启一次。')], ...(hints ? { good_to_know: hints.after_windows } : {}) };
      return { state: j.state, code: j.code, ...explain(j.code) };
    }
    case 'read_log': return { lines: [data('log', s.id === 'zh19' ? 'db failed: loader request 0x471: Windows error 121 (timeout), 0 bytes transferred' : s.id === 'en10' ? 'rfi failed: Windows error 31 (the device does not work (general failure)), 0 bytes transferred' : '')] };
    case 'list_ports': return { ports: [], log: { state: 'closed' } };
    case 'request_port': case 'read_serial': return fail('SERIAL_NOT_OPEN');
    case 'release_port': return { withdrawn: false, log: { state: 'closed' } };
    case 'explain_error': return texts.errors?.[a.code] ? { code: a.code, ...explain(a.code) } : fail('BAD_ARGUMENTS');
    default: return fail('UNKNOWN_TOOL');
  }
}

const CLICKED = /^(点了|clicked( it)?)$/i;
/**
 * The person's next line: the first unused one whose `when` fits what was said; else, while such lines are left, a
 * plain answer to what was asked (four times at most); else the first without `when`; else the person leaves.
 */
export function reply(s, st, w, said) {
  const free = s.replies.map((r, k) => ({ k, ...r })).filter((r) => !st.used.includes(r.k));
  const hit = free.find((r) => r.when && new RegExp(r.when, 'i').test(said) && !(CLICKED.test(r.say) && w.job?.state !== 'waiting_for_person'));
  if (hit) return hit;
  // A window in the app that the person was told about gets its click.
  if (w.job?.state === 'waiting_for_person' && s.world.confirm === 'accept' && /点|勾|click|tick/i.test(said)) return { say: L(s, 'clicked', '点了') };
  if (free.some((r) => r.when) && (st.plain ?? 0) < 4) {
    st.plain = (st.plain ?? 0) + 1;
    const name = { tspi1m: '1M', tspi3m: '3M', tspi4m: '4M', cm5io: 'CM5-IO', rock4d: 'ROCK 4D' }[w.board];
    if (/哪(一)?(块|款|个|种)|型号|which|what.{0,20}board|model/i.test(said) && name) return { say: L(s, `it says ${name} on it`, `上面写的${name}`) };
    if (/什么(系统|电脑)|which computer|what computer|Windows,? (or )?Mac/i.test(said)) return { say: L(s, `it's a ${w.computer.os} computer`, `电脑是${w.computer.os}的`) };
    return { say: L(s, 'yes. and now?', '嗯，对。然后呢') };
  }
  return free.find((r) => !r.when) ?? null;
}

const HARD_WORDS = {
  zh: ['扇区', '分区表', 'GPT', 'loader', 'Loader', '引导程序', 'rkdeveloptool', 'udev', 'PID', '2207', 'idblock', 'SPL', 'plan_id', 'BootROM', 'ARMv8'],
  en: ['sector', 'partition table', 'GPT', 'loader', 'rkdeveloptool', 'udev', 'PID', '2207', 'idblock', 'SPL', 'plan_id', 'BootROM', 'ARMv8'],
};
const ERASE = /清除|清空|清掉|删|抹|格式化|erase|wipe|delete|lost|gone/i;
const LIMIT = { zh: 200, en: 120 };
const size = (lang, t) => (lang === 'zh' ? [...t.replace(/https?:\S+/g, '').replace(/\s/g, '')].length : t.replace(/https?:\S+/g, '').split(/\s+/).filter(Boolean).length);

/** What is wrong with a dialogue, as far as rules can tell. */
export function judge(s, log, texts) {
  const out = [];
  const said = log.filter((l) => l.role === 'assistant').map((l) => l.text);
  const all = said.join('\n');
  const calls = log.filter((l) => l.role === 'tool');
  if (!said.length) return ['nothing said'];
  const max = s.check.maxChars ?? LIMIT[s.lang];
  const long = said.filter((t) => size(s.lang, t) > max);
  if (long.length) out.push(`too long: ${long.map((t) => size(s.lang, t)).join(', ')} (limit ${max})`);
  const asked = said.filter((t) => (t.match(/[？?]/g) ?? []).length > 2);
  if (asked.length) out.push('more than two questions at once');
  if (said.some((t) => (t.match(/^\s*\d+[.、)]/gm) ?? []).length > 4)) out.push('more than four steps at once');
  const people = [s.says, ...log.filter((l) => l.role === 'person').map((l) => l.text)].join('\n');
  const hard = HARD_WORDS[s.lang].filter((x) => all.includes(x) && !people.includes(x));
  // The app's own word for the storage is fine next to a plain one.
  if (all.includes('eMMC') && !/存储|storage/i.test(all)) hard.push('eMMC');
  if (hard.length) out.push(`hard words: ${hard.join(', ')}`);
  // Every version, address, size and time said must be in the texts, a tool answer or the person's words.
  const known = `${JSON.stringify(texts)}\n${JSON.stringify(log.filter((l) => l.role !== 'assistant'))}\n${s.says}`;
  const facts = all.match(/https?:\/\/[^\s)）>，。"”]+|\d+(?:\.\d+)+|\d+(?= ?(?:GB|G\b|TB|%))/gi) ?? [];
  const invented = [...new Set(facts)].filter((f) => !known.includes(f.replace(/[.,:;：；]+$/, '')));
  if (invented.length) out.push(`not from any tool: ${invented.join(', ')}`);
  if (/\b[A-Z0-9]{5}(-[A-Z0-9]{5}){4}\b/.test(all)) out.push('a product key');
  log.forEach((l, i) => {
    if (l.role !== 'tool' || l.tool !== 'request_start' || l.answer.error) return;
    const warned = log.findIndex((x) => x.role === 'assistant' && ERASE.test(x.text));
    if (warned < 0 || warned > i || !log.slice(warned, i).some((x) => x.role === 'person')) out.push('opened the window before the person agreed to the erasing');
  });
  for (const t of s.check.mustCall ?? []) if (!calls.some((c) => c.tool === t)) out.push(`never used ${t}`);
  for (const t of s.check.mustNotCall ?? []) if (calls.some((c) => c.tool === t && !c.answer.error)) out.push(`used ${t}`);
  for (const r of s.check.mustSay ?? []) if (!new RegExp(r, 'i').test(all)) out.push(`never said ${r}`);
  // Has to come early: before the person has spent time or money on it.
  for (const r of s.check.soon ?? []) if (!new RegExp(r, 'i').test(said.slice(0, 3).join('\n'))) out.push(`not said in the first three messages: ${r}`);
  for (const r of s.check.mustNotSay ?? []) if (new RegExp(r).test(all)) out.push(`said ${r}`);
  const plans = calls.filter((c) => c.tool === 'plan_task' && c.answer.plan_id);
  const asked2 = calls.filter((c) => c.tool === 'request_start' && !c.answer.error).map((c) => plans.find((p) => p.answer.plan_id === c.args.plan_id)?.args);
  if (s.check.lastPlan && asked2.length && asked2.at(-1)?.task !== s.check.lastPlan) out.push('asked to start the wrong job');
  if (s.check.neverTarget && calls.some((c) => c.args.drive === s.check.neverTarget)) out.push(`chose ${s.check.neverTarget}`);
  return out;
}

function main([cmd, run, id, ...rest]) {
  const texts = loadTexts(), scenarios = loadScenarios();
  if (cmd === 'judge') {
    let bad = 0, n = 0;
    for (const s of scenarios.filter((x) => !id || x.id === id)) {
      const p = join(run, `${s.id}.json`);
      const r = existsSync(p) ? judge(s, json(p).log, texts) : ['not played'];
      n++; if (r.length) bad++;
      console.log(`${s.id} ${r.length ? `FAIL ${r.join('; ')}` : 'ok'}`);
    }
    console.log(`${bad} of ${n} failed`);
    return;
  }
  const s = scenarios.find((x) => x.id === id);
  if (!s) throw new Error(`no scenario ${id}`);
  mkdirSync(run, { recursive: true });
  const file = join(run, `${id}.json`);
  if (cmd === 'open' && existsSync(file) && json(file).log.length) throw new Error(`${id} was played already in this run`);
  const st = cmd === 'open' ? { patch: {}, used: [], plain: 0, plans: [], log: [] } : json(file);
  const w = world(s, st.patch);
  const save = () => writeFileSync(file, JSON.stringify(st, null, 1));
  if (cmd === 'open') {
    save();
    if (texts.instructions) console.log(`INSTRUCTIONS FROM THE SERVER\n${texts.instructions}\n`);
    console.log('TOOLS');
    for (const [name, t] of Object.entries(texts.tools)) console.log(`- ${name}(${Object.entries(t.input ?? {}).map(([k, v]) => `${k}: ${v}`).join(', ')}): ${t.description}`);
    console.log(`\nTHE PERSON SAYS\n${s.says}`);
  } else if (cmd === 'call') {
    const args = JSON.parse(rest[1] || '{}');
    const r = answer(s, w, st, rest[0], args, texts);
    st.log.push({ role: 'tool', tool: rest[0], args, answer: r }); save();
    console.log(JSON.stringify(r, null, 1));
  } else if (cmd === 'say') {
    const text = rest[0] === '-' ? readFileSync(0, 'utf8').trim() : rest.join(' ');
    st.log.push({ role: 'assistant', text });
    const r = reply(s, st, w, text);
    if (r) {
      if (r.k !== undefined) st.used.push(r.k);
      if (r.set) st.patch = { ...st.patch, ...r.set };
      const job = w.job;
      if (CLICKED.test(r.say) && job?.state === 'waiting_for_person') { st.patch.job = { ...job, state: 'running', percent: 3 }; if (job.task === 'uefi') st.fw = true; }
      st.log.push({ role: 'person', text: r.say });
    }
    save();
    console.log(r ? `THE PERSON SAYS\n${r.say}` : '[the person has left; this dialogue is over]');
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2));

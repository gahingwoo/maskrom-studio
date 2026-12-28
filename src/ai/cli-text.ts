// The words of the command line in the app's two languages: the commands with
// their help and examples, the errors, and what the tables say. An assistant
// reads the texts of codes.ts, which tell it how to talk to the person; here
// the person reads them, so the next step is a command or a click.
import { explain, isErrorCode, type ErrorCode } from './codes';
import type { Lang } from '../shared/i18n';

export type Two = [en: string, zh: string];
export const pick = (x: Two, lang: Lang): string => x[lang === 'zh-CN' ? 1 : 0];

/** Codes of the command line itself, beside the app's (codes.ts). Like those they keep their names once released. */
const OWN = ['NOTHING_RUNNING', 'NOT_STARTED', 'PLAN_NOT_READY', 'TIMEOUT', 'INTERRUPTED', 'SERIAL_NOT_OPENED', 'SERIAL_NOT_SEEN', 'CANNOT_OPEN_APP', 'NO_DISPLAY', 'APP_CLOSED_DURING_JOB'] as const;
export type CliCode = ErrorCode | typeof OWN[number];
export const CLI_CODES: readonly string[] = OWN;
export const isCliCode = (x: unknown): x is CliCode => isErrorCode(x) || CLI_CODES.includes(x as string);

/** The exit code of a command that was not done, by what a script does next. Like the codes, these stay once released. */
const EXITS: Array<[number, CliCode[]]> = [
  // The app is not reached, or does not let the command line in: open it, allow it.
  [3, ['APP_NOT_REACHABLE', 'NOT_ALLOWED', 'TOO_MANY_CLIENTS', 'WAITING_FOR_ALLOW', 'REFUSED_CLIENT', 'REQUESTS_OFF', 'ADVANCED_MODE', 'NO_DISPLAY', 'CANNOT_OPEN_APP', 'VERSION_MISMATCH']],
  // The board: connect it.
  [4, ['NO_BOARD', 'SEVERAL_BOARDS', 'WRONG_BOARD', 'NO_DRIVER']],
  // The person did not agree. Nothing was written.
  [5, ['REFUSED_BY_PERSON', 'REQUEST_ENDED', 'CHOICE_KEPT', 'NOT_STARTED', 'NOT_ADMIN', 'SERIAL_REFUSED', 'SERIAL_READ_REFUSED', 'SERIAL_NOT_OPENED', 'SERIAL_SEND_REFUSED', 'SERIAL_LINE_REFUSED']],
  // The app does something else: wait and come again.
  [6, ['APP_BUSY', 'APP_NOT_READY', 'TOO_MANY_CALLS', 'JOB_RUNNING', 'WRITE_GOES_ON', 'PAGE_TIMEOUT', 'SERIAL_SEND_BUSY', 'SERIAL_SEND_DURING_WRITE', 'SERIAL_SEND_TOO_FAST']],
  // The line was sent, and the text that was waited for did not come.
  [7, ['SERIAL_NOT_SEEN']],
  [124, ['TIMEOUT']], [130, ['INTERRUPTED']],
];
export const exitOf = (code: CliCode): number => EXITS.find(([, all]) => all.includes(code))?.[0] ?? 1;

const again: Two = ['Then run the command again.', '然后再运行一次这个命令。'];
const reconnect: Two = ['Unplug power and USB, wait a few seconds and bring the board into MaskROM mode again: maskrom-studio connect BOARD.', '拔掉电源和 USB 线，等几秒，让开发板重新进入 MaskROM 模式：maskrom-studio connect 开发板。'];
const ERRORS: Record<CliCode, { say?: Two; hint: Two }> = {
  APP_NOT_REACHABLE: { say: ['Maskrom Studio is not running, or it does not let the command line in.', 'Maskrom Studio 没有运行，或者没有允许命令行连接。'],
    hint: ['Start it with "maskrom-studio open"; "install" starts it by itself. In its window turn on Help, AI assistant, "Let an AI assistant help": the command line uses the same switch.', '用“maskrom-studio open”启动它（install 会自己启动），然后在窗口里打开“帮助”、“AI 助手”、“允许 AI 助手协助”：命令行用的是同一个开关。'] },
  NOT_ALLOWED: { hint: ['Close Maskrom Studio, open it again and repeat the command.', '关闭 Maskrom Studio，重新打开，再运行一次命令。'] },
  TOO_MANY_CALLS: { say: ['Too many calls in a short time.', '短时间内调用太多。'], hint: ['Wait half a minute. To wait for a job use "maskrom-studio wait" instead of asking again and again.', '等半分钟。等待任务请用“maskrom-studio wait”，不要反复查询。'] },
  TOO_MANY_CLIENTS: { say: ['Four commands are connected already.', '已经有四个命令连接着。'], hint: ['Wait for one of them to end, or stop one with Ctrl+C.', '等其中一个结束，或用 Ctrl+C 停止一个。'] },
  WAITING_FOR_ALLOW: { say: ['Nobody has allowed the command line in the app yet.', '还没有人在应用里允许命令行。'], hint: ['Click Allow at the top of the window of Maskrom Studio. It holds until the app is closed.', '在 Maskrom Studio 窗口顶部点“允许”。在应用关闭之前一直有效。'] },
  REFUSED_CLIENT: { say: ['The command line was refused in the app.', '应用里拒绝了命令行。'], hint: ['To be asked again, turn the switch on the page "AI assistant" (Help menu) off and on.', '想重新被询问，请在“AI 助手”页面（“帮助”菜单）把开关关掉再打开。'] },
  UNKNOWN_TOOL: { say: ['The running app does not have this function.', '正在运行的应用没有这个功能。'], hint: ['The app and the command line may be of different versions: maskrom-studio doctor.', '应用和命令行的版本可能不同：maskrom-studio doctor。'] },
  BAD_ARGUMENTS: { say: ['The command was not right.', '命令写得不对。'], hint: ['See maskrom-studio help.', '请看 maskrom-studio help。'] },
  APP_BUSY: { say: ['The app is busy with something else.', '应用正忙于别的事情。'], hint: ['See what it is with "maskrom-studio status", wait for it with "maskrom-studio wait". A request of the command line can be taken back: maskrom-studio withdraw.', '用“maskrom-studio status”查看，用“maskrom-studio wait”等它结束。命令行提出的请求可以撤回：maskrom-studio withdraw。'] },
  APP_NOT_READY: { hint: ['Try again in a few seconds.', '过几秒再试。'] },
  VERSION_MISMATCH: { say: ['This command and the running Maskrom Studio are of different versions.', '这个命令和正在运行的 Maskrom Studio 版本不同。'], hint: ['See both versions with "maskrom-studio doctor". Close the app and open the one this command belongs to, or turn "Command in the terminal" off and on in the app that runs.', '用“maskrom-studio doctor”查看两个版本。关闭应用后打开和这个命令同一版本的应用，或者在正在运行的应用里把“终端里的命令”关掉再打开。'] },
  PAGE_TIMEOUT: { say: ['The window of Maskrom Studio did not answer in time. Nothing was written by this command.', 'Maskrom Studio 的窗口没有及时回答。这个命令没有写入任何内容。'], hint: ['Look at the window: a question may wait there. If it does not react, close the app and open it again.', '看一下窗口：可能有一个问题在等回答。窗口没有反应的话，关闭应用再打开。'] },
  INTERNAL_ERROR: { say: ['Something went wrong inside the app.', '应用内部出了错。'], hint: ['Try once more. If it happens again, use "Report a problem" in the app.', '再试一次。如果又出现，请用应用里的“报告问题”。'] },
  ADVANCED_MODE: { say: ['The app is in Advanced mode; the command line works in Simple mode.', '应用处于高级模式，命令行在简单模式下工作。'], hint: ['Click Simple at the top of the window.', '点窗口顶部的“简单”。'] },
  UNKNOWN_BOARD: { hint: ['List the boards: maskrom-studio boards.', '列出开发板：maskrom-studio boards。'] },
  TASK_NOT_OFFERED: { hint: ['List its tasks: maskrom-studio boards BOARD.', '列出它的任务：maskrom-studio boards 开发板。'] },
  OFF_HERE: { say: ['This cannot be done for this board on this computer now.', '这台电脑现在不能对这块开发板做这件事。'], hint: ['Do what the line above names instead, or use another computer.', '按上面一行说的办法做，或者换一台电脑。'] },
  UNKNOWN_IMAGE: { hint: ['List the images: maskrom-studio images BOARD.', '列出映像：maskrom-studio images 开发板。'] },
  DRIVE_NEEDED: { hint: ['Plug it in, find its id with "maskrom-studio devices" and add --drive ID.', '插好后，用“maskrom-studio devices”找到它的编号，再加上 --drive 编号。'] },
  DRIVE_GONE: { hint: ['Look again: maskrom-studio devices.', '重新查看：maskrom-studio devices。'] },
  ARMBIAN_NOT_USED: { say: ['The app cannot use the Armbian image at this path.', '应用不能使用这个路径下的 Armbian 映像。'], hint: ['The reason is in the app, on the page "What to do".', '原因显示在应用的“做什么”页面。'] },
  ISO_NOT_USED: { say: ['The app cannot use the file at this path.', '应用不能使用这个路径下的文件。'], hint: ['The reason is in the app, on the page "What to do". It has to be a Windows ISO on this computer.', '原因显示在应用的“做什么”页面。它必须是这台电脑上的 Windows ISO。'] },
  FILE_NEEDED: { say: ['A file has to be chosen in the app.', '需要在应用里选择一个文件。'], hint: ['Choose it on the page "What to do". A Windows ISO can be named with --iso PATH.', '请在“做什么”页面选择。Windows ISO 也可以用 --iso 路径 指定。'] },
  FILE_REFUSED: { say: ['The chosen file does not fit this board.', '选择的文件不适合这块开发板。'], hint: ['Choose another one in the app. Where to get it: maskrom-studio images BOARD.', '请在应用里换一个。下载地址：maskrom-studio images 开发板。'] },
  WINDOWS_UNSURE: { say: ['This board needs Windows 11 23H2 or later. The chosen file could be 22H2, and the app cannot tell.', '这块开发板需要 Windows 11 23H2 或更新版本。选的文件可能是 22H2，应用无法分辨。'], hint: ['Choose an ISO of 23H2 or later in the app. Where to get it: maskrom-studio images BOARD.', '请在应用里换成 23H2 或更新版本的 ISO。下载地址：maskrom-studio images 开发板。'] },
  LISTS_NOT_LOADED: { hint: ['Check the internet connection. Then run the command again.', '检查网络连接，然后再运行一次这个命令。'] },
  PLAN_BLOCKED: { say: ['It cannot be done like this.', '现在这样做不了。'], hint: ['Change it in the app. Then run the command again.', '请在应用里更改，然后再运行一次这个命令。'] },
  PLAN_UNKNOWN: { hint: again }, PLAN_TOO_OLD: { hint: again }, PLAN_USED: { hint: again },
  CHOICE_KEPT: { say: ['The choice made in the app was kept.', '应用里保留了原来的选择。'], hint: ['Ask for what is chosen in the app, or change it there.', '请按应用里的选择提出请求，或在应用里更改。'] },
  PLAN_CHANGED: { hint: ['Look at the plan again: maskrom-studio plan BOARD TASK.', '重新查看计划：maskrom-studio plan 开发板 任务。'] },
  REFUSED_BY_PERSON: { say: ['"Do not start" was clicked in the app. Nothing was written.', '应用里点了“不开始”，没有写入任何内容。'], hint: ['Nothing to do. Run the command again when it is wanted.', '不需要做什么。需要时再运行一次这个命令。'] },
  REQUEST_ENDED: { say: ['The request ended without an answer. Nothing was written.', '请求没有得到回答就结束了，没有写入任何内容。'], hint: ['Run the command again when somebody is at the window.', '有人在窗口前时再运行一次这个命令。'] },
  WRITE_GOES_ON: { say: ['The write was started in the app and goes on. The command line cannot stop it.', '写入是在应用里开始的，会继续进行。命令行不能停止它。'], hint: ['Wait for it with "maskrom-studio wait", or stop it in the app.', '用“maskrom-studio wait”等它结束，或在应用里停止。'] },
  REQUESTS_OFF: { say: ['Two requests in a row were refused or taken back, so the app takes no more.', '连续两次请求被拒绝或撤回，应用不再接受请求。'], hint: ['Click "Allow requests again" in the app.', '在应用里点“重新允许请求”。'] },
  NO_DRIVER: { say: ['The computer sees the board but lacks Rockchip\'s driver.', '电脑看到了开发板，但缺少瑞芯微的驱动。'], hint: ['Run DriverInstall.exe from Rockchip\'s DriverAssistant, then unplug the board and connect it again.', '运行瑞芯微 DriverAssistant 里的 DriverInstall.exe，然后拔掉开发板重新接上。'] },
  NO_BOARD: { say: ['No board in MaskROM mode is connected.', '没有连接处于 MaskROM 模式的开发板。'], hint: ['See how to connect it: maskrom-studio connect BOARD. Use a cable that carries data, and no hub.', '查看连接方法：maskrom-studio connect 开发板。请用能传数据的线，不要经过集线器。'] },
  SEVERAL_BOARDS: { hint: ['Leave only the one to be written connected.', '只留下要写入的那块。'] },
  WRONG_BOARD: { say: ['Another board is connected than the one you named.', '连接的开发板和命令里写的不是同一种。'], hint: ['See what is connected: maskrom-studio devices.', '查看连接了什么：maskrom-studio devices。'] },
  BOARD_GONE_PARTLY_WRITTEN: { hint: reconnect },
  BOARD_GONE: { say: ['The board stopped answering before anything was written. It is not broken.', '还没有写入时开发板就不再响应。板子没有坏。'], hint: reconnect },
  STORAGE_UNREADABLE: { hint: reconnect },
  STORAGE_TOO_SMALL: { hint: ['Use a larger card or a smaller system.', '换大一点的卡，或小一点的系统。'] },
  FIRMWARE_NEEDED: { say: ['The board has no UEFI firmware yet, and Windows needs it first. Nothing was written.', '板子上还没有 UEFI 固件，安装 Windows 之前要先装它。没有写入任何内容。'], hint: ['First: maskrom-studio install BOARD uefi. It erases the board.', '先运行：maskrom-studio install 开发板 uefi。它会清除板子上的内容。'] },
  DOWNLOAD_FAILED: { say: ['The download failed. Nothing was written.', '下载失败。没有写入任何内容。'], hint: ['Check the internet connection. Then run the command again.', '检查网络连接，然后再运行一次这个命令。'] },
  CHECKSUM_WRONG: { hint: ['Run the command again. If it comes back, use "Report a problem" in the app.', '再运行一次这个命令。如果又出现，请用应用里的“报告问题”。'] },
  NOT_ADMIN: { say: ['The computer\'s question for administrator rights was not answered with yes. Nothing was written.', '电脑询问管理员权限时没有得到同意。没有写入任何内容。'], hint: ['Run the command again and allow it.', '再运行一次这个命令，并允许它。'] },
  READBACK_WRONG: { hint: ['Write once more. If it comes back, use another cable, USB port or card.', '再写一次。如果又出现，换线、USB 口或卡。'] },
  WRITE_FAILED: { hint: reconnect },
  JOB_RUNNING: { hint: ['Wait for it: maskrom-studio wait.', '等它结束：maskrom-studio wait。'] },
  CANCELLED: { say: ['The write was stopped in the app. What was on the board is lost and it does not start for now, but it is not broken.', '写入在应用里被停止。板子上原来的内容已经没有，暂时不能启动，但是没有坏。'], hint: ['Bring the board into MaskROM mode again and install a system.', '让开发板重新进入 MaskROM 模式，再安装系统。'] },
  SERIAL_NOT_OPEN: { hint: ['Ask for a port: maskrom-studio serial request.', '请求打开串口：maskrom-studio serial request。'] },
  SERIAL_PORT_UNKNOWN: { hint: ['List the ports: maskrom-studio serial ports.', '列出串口：maskrom-studio serial ports。'] },
  SERIAL_REFUSED: { say: ['Opening a serial port was refused twice in the app.', '应用里两次拒绝了打开串口。'], hint: ['Open it yourself on the page "Boot log" (Help menu). Then: maskrom-studio serial read.', '请自己在“启动日志”页面（“帮助”菜单）打开，然后运行 maskrom-studio serial read。'] },
  SERIAL_READ_WAITING: { say: ['Nobody has allowed reading the boot log yet.', '还没有人允许读取启动日志。'], hint: ['Click "Let it read" at the top of the window of Maskrom Studio.', '在 Maskrom Studio 窗口顶部点“允许读取”。'] },
  SERIAL_READ_REFUSED: { say: ['Reading the boot log was refused in the app.', '应用里拒绝了读取启动日志。'], hint: ['Read it on the page "Boot log" (Help menu).', '请在“启动日志”页面（“帮助”菜单）查看。'] },
  FAILED: { hint: ['See "maskrom-studio log", or use "Report a problem" in the app.', '请看“maskrom-studio log”，或用应用里的“报告问题”。'] },
  NOTHING_RUNNING: { say: ['No request is open and no job is running.', '没有等待中的请求，也没有任务在运行。'], hint: ['Ask for one: maskrom-studio install BOARD TASK.', '提出请求：maskrom-studio install 开发板 任务。'] },
  NOT_STARTED: { say: ['It was not started in the app. Nothing was written.', '应用里没有开始。没有写入任何内容。'], hint: again },
  PLAN_NOT_READY: { say: ['The plan is not complete.', '计划还不完整。'], hint: ['See what is missing: maskrom-studio plan BOARD TASK.', '查看还缺什么：maskrom-studio plan 开发板 任务。'] },
  TIMEOUT: { say: ['The time given with --timeout is over. A request nobody confirmed is taken back; a job that runs goes on.', '--timeout 给出的时间已到。没有人确认的请求已撤回，正在运行的任务会继续。'], hint: ['See how far it is: maskrom-studio status.', '查看进度：maskrom-studio status。'] },
  INTERRUPTED: { say: ['Stopped with Ctrl+C. A request nobody confirmed is taken back; a job that runs goes on.', '已用 Ctrl+C 停止。没有人确认的请求已撤回，正在运行的任务会继续。'], hint: ['See how far it is: maskrom-studio status.', '查看进度：maskrom-studio status。'] },
  SERIAL_SEND_WAITING: { say: ['Nobody has allowed sending to the board yet.', '还没有人允许向开发板发送内容。'], hint: ['Click "Let it send" at the top of the window of Maskrom Studio.', '在 Maskrom Studio 窗口顶部点“允许发送”。'] },
  SERIAL_SEND_REFUSED: { say: ['Sending to the board was refused or stopped in the app.', '应用里拒绝或停止了向开发板发送内容。'], hint: ['Type it yourself on the page "Boot log" (Help menu). Closing and opening the port there lets the command ask again.', '请在“启动日志”页面（“帮助”菜单）自己输入。在那里关闭并重新打开串口后，可以再次请求。'] },
  SERIAL_LINE_REFUSED: { say: ['This line was refused in the app. It was not sent.', '应用里拒绝了这一行，没有发送。'], hint: ['If you want it after all, type it on the page "Boot log" (Help menu).', '如果仍然需要，请在“启动日志”页面（“帮助”菜单）自己输入。'] },
  SERIAL_AT_LOGIN: { say: ['The board asks for a login name, a password or something the app does not know. No program answers that.', '开发板在等登录名、密码或应用不认识的回答，程序不能代答。'], hint: ['Type the answer yourself on the page "Boot log" (Help menu).', '请在“启动日志”页面（“帮助”菜单）自己输入。'] },
  SERIAL_SEND_BUSY: { hint: ['Try again when the line before is over.', '等上一行结束后再试。'] },
  SERIAL_SEND_DURING_WRITE: { say: ['The app is writing now. Nothing is sent to a board meanwhile.', '应用正在写入，期间不会向开发板发送内容。'], hint: ['Wait for the end: maskrom-studio wait.', '等任务结束：maskrom-studio wait。'] },
  SERIAL_TEXT_REFUSED: { hint: ['Send one line at a time. For keys use --key.', '一次发送一行。按键请用 --key。'] },
  SERIAL_SEND_TOO_FAST: { hint: ['Wait a minute.', '请等一分钟。'] },
  SERIAL_SEND_FAILED: { say: ['It was not sent, or only a part of it.', '没有发送出去，或只发送了一部分。'], hint: ['Look at the board first: maskrom-studio serial read.', '先看开发板的状态：maskrom-studio serial read。'] },
  SERIAL_NOT_SEEN: { say: ['The line was sent, but the text did not come in time.', '已经发送，但没有等到指定的文字。'], hint: ['See what the board says: maskrom-studio serial read.', '查看开发板的输出：maskrom-studio serial read。'] },
  SERIAL_NOT_OPENED: { say: ['The port was not opened in the app.', '应用里没有打开串口。'], hint: ['Open it on the page "Boot log" (Help menu). If that fails, the page says why.', '请在“启动日志”页面（“帮助”菜单）打开。如果打不开，页面会说明原因。'] },
  CANNOT_OPEN_APP: { say: ['Maskrom Studio could not be started from here.', '无法从这里启动 Maskrom Studio。'], hint: ['Open it like any other app.', '请像打开其他应用一样打开它。'] },
  NO_DISPLAY: { say: ['This terminal has no screen (SSH, for example), so no window can be opened from here.', '这个终端没有显示器（比如 SSH），不能从这里打开窗口。'],
    hint: ['Open Maskrom Studio at the screen of this computer. Then the commands work from here too; Allow and Start are clicked at the screen.', '请在这台电脑的屏幕前打开 Maskrom Studio。之后这里的命令照常能用；“允许”和“开始”要在屏幕前点。'] },
  APP_CLOSED_DURING_JOB: { say: ['Maskrom Studio was closed while the job ran. How far the write came is not known.', '任务进行时 Maskrom Studio 被关闭了，不知道写到了哪里。'],
    hint: ['The system on the board may be incomplete. Open Maskrom Studio and do the same once more.', '开发板上的系统可能不完整。请重新打开 Maskrom Studio，再做一次同样的事。'] },
};

export interface CliError { code: CliCode; message: string; hint: string }
export function cliError(code: CliCode, lang: Lang): CliError {
  const x = ERRORS[code];
  return { code, message: x.say ? pick(x.say, lang) : isErrorCode(code) ? explain(code, lang).meaning : code, hint: pick(x.hint, lang) };
}

export interface Command {
  name: string;
  /** What follows the name; one in brackets may be left out. */
  args: string[];
  options: string[];
  what: Two;
  more?: Two;
  examples: string[];
  /** Left out of the overview: the older names. */
  hidden?: boolean;
  /** One of the assistant's functions by its own name. */
  raw?: boolean;
}

export const OPTIONS: Record<string, { value: string | null; what: Two }> = {
  image: { value: 'ID', what: ['the Armbian image, from "images"; the recommended one when left out', 'Armbian 映像，编号见 images；省略时用推荐的'] },
  armbian: { value: 'PATH', what: ['an Armbian image on this computer (.img or .img.xz) instead', '改用这台电脑上的 Armbian 映像（.img 或 .img.xz）'] },
  drive: { value: 'ID', what: ['the card or drive to write, from "devices"', '要写入的卡或硬盘，编号见 devices'] },
  iso: { value: 'PATH', what: ['the Windows ISO on this computer; when left out, a person chooses it in the app', '这台电脑上的 Windows ISO；省略时由人在应用里选择'] },
  key: { value: 'KEY', what: ['a key instead of text: enter, ctrl_c, esc, tab, up, down, left, right', '发送按键而不是文字：enter、ctrl_c、esc、tab、up、down、left、right'] },
  'no-check': { value: null, what: ['read back only the first 32 MiB after writing; the app shows this before Start', '写入后只读回检查开头 32 MiB；应用会在点“开始”之前显示'] },
  'no-enter': { value: null, what: ['do not press Enter after the text', '文字后面不按回车'] },
  'wait-for': { value: 'TEXT', what: ['wait until the board prints this', '等到开发板输出这段文字'] },
  timeout: { value: 'SECONDS', what: ['give up after so long', '超过这个时间就放弃'] },
  'until-started': { value: null, what: ['end when Start was clicked, not when the job is done', '点了“开始”就结束，不等任务完成'] },
  lines: { value: 'N', what: ['so many lines, 200 at most', '行数，最多 200'] },
  since: { value: 'N', what: ['only lines after this number (next_since of the last answer)', '只要这个行号之后的内容（上次回答里的 next_since）'] },
  follow: { value: null, what: ['go on until the port is closed or Ctrl+C', '一直读取，直到串口关闭或按 Ctrl+C'] },
  speed: { value: 'BAUD', what: ['1500000 when left out', '省略时为 1500000'] },
  gone: { value: null, what: ['wait until the board is unplugged', '等到开发板被拔掉'] },
  json: { value: null, what: ['answer in JSON, for scripts', '用 JSON 回答，给脚本用'] },
  text: { value: null, what: ['answer in text; the default', '用文字回答；默认如此'] },
  lang: { value: 'en|zh-CN', what: ['the language; the app\'s when left out', '语言；省略时与应用相同'] },
  help: { value: null, what: ['help for the command', '这个命令的说明'] },
};
export const GLOBAL = ['json', 'text', 'lang', 'help'];

const human: Two = ['A person starts the write in the window of Maskrom Studio; this command waits for that and for the end.\nWhat has to be chosen in the app, such as the Windows file without --iso, it waits for too.\nEnding the command before Start was clicked takes the request back.',
  '写入由人在 Maskrom Studio 的窗口里开始，这个命令会等到那时，并等到任务结束。\n需要在应用里选择的内容（例如没有用 --iso 指定的 Windows 文件），它也会等。\n在点“开始”之前结束命令，请求就会撤回。'];
export const COMMANDS: Command[] = [
  { name: 'status', args: [], options: [], what: ['the app, the board on USB, what is running', '应用、USB 上的开发板、正在做什么'], examples: ['maskrom-studio status'] },
  { name: 'boards', args: ['[BOARD]'], options: [], what: ['the boards, or the tasks of one', '开发板列表，或一块开发板的任务'], examples: ['maskrom-studio boards', 'maskrom-studio boards tspi3m'] },
  { name: 'connect', args: ['BOARD'], options: [], what: ['how to connect the board in MaskROM mode', '怎样以 MaskROM 模式连接开发板'], examples: ['maskrom-studio connect tspi3m'] },
  { name: 'devices', args: [], options: [], what: ['what is plugged in: board, cards and drives, serial ports', '已接上的设备：开发板、卡和硬盘、串口'], examples: ['maskrom-studio devices'] },
  { name: 'images', args: ['BOARD'], options: [], what: ['firmware, Windows and Armbian for the board', '开发板可用的固件、Windows 和 Armbian'], examples: ['maskrom-studio images tspi3m'] },
  { name: 'plan', args: ['BOARD', 'TASK'], options: ['image', 'armbian', 'drive', 'iso', 'no-check'], what: ['what would be written and erased', '会写入和清除什么'], more: ['Writes nothing. The pages of the app show the same choice.', '不写入任何内容。应用的页面会显示同样的选择。'], examples: ['maskrom-studio plan tspi3m windows', 'maskrom-studio plan rock4d armbian --drive ID'] },
  { name: 'download', args: ['BOARD', 'TASK'], options: ['image', 'armbian', 'drive', 'iso', 'no-check', 'timeout'], what: ['download and check what the plan needs', '下载并检查计划需要的文件'], examples: ['maskrom-studio download tspi3m armbian'] },
  { name: 'install', args: ['BOARD', 'TASK'], options: ['image', 'armbian', 'drive', 'iso', 'no-check', 'timeout', 'until-started'], what: ['put it on the board: asks in the app, where a person clicks Start, and waits for the end', '装到开发板上：在应用里提出请求，由人在那里点“开始”，并等到结束'], more: [`${human[0]}\nWhen the app is closed, this command opens it.`, `${human[1]}\n应用没有打开时，这个命令会打开它。`],
    examples: ['maskrom-studio install tspi3m windows --iso Win11_23H2_ARM64.iso', 'maskrom-studio install rock4d armbian --drive ID', 'maskrom-studio install tspi3m upgrade --until-started --timeout 600'] },
  { name: 'request', args: ['BOARD', 'TASK'], options: ['image', 'armbian', 'drive', 'iso', 'no-check', 'timeout', 'until-started'], what: ['the same as install', '与 install 相同'], more: human, examples: ['maskrom-studio request tspi3m windows', 'maskrom-studio request tspi3m upgrade --until-started --timeout 600'] },
  { name: 'wait board', args: [], options: ['gone', 'timeout'], what: ['wait until a board in MaskROM mode is connected', '等到有处于 MaskROM 模式的开发板接上'], more: ['With --gone: until it is unplugged. For one board after the other.', '加 --gone：等到它被拔掉。用于一块接一块地做。'], examples: ['maskrom-studio wait board --timeout 600', 'maskrom-studio wait board --gone'] },
  { name: 'wait', args: [], options: ['timeout'], what: ['wait until the request or job in the app has ended', '等待应用里的请求或任务结束'], more: ['Whoever began it. When it ended already, it says how.', '不管是谁开始的。如果已经结束，会说明结果。'], examples: ['maskrom-studio wait', 'maskrom-studio wait --timeout 3600'] },
  { name: 'withdraw', args: [], options: [], what: ['take back a request nobody confirmed yet', '撤回还没有人确认的请求'], examples: ['maskrom-studio withdraw'] },
  { name: 'log', args: [], options: ['lines'], what: ['the last lines of the job\'s log', '任务日志的最后几行'], examples: ['maskrom-studio log --lines 100'] },
  { name: 'serial ports', args: [], options: [], what: ['the serial ports, and whether the boot log is open', '串口列表，以及启动日志是否打开'], examples: ['maskrom-studio serial ports'] },
  { name: 'serial request', args: ['[PORT]'], options: ['speed', 'timeout'], what: ['ask in the app to open a port; a person opens it there', '在应用里请求打开串口，由人在那里打开'], examples: ['maskrom-studio serial request', 'maskrom-studio serial request p1 --speed 115200'] },
  { name: 'serial read', args: [], options: ['lines', 'since', 'follow', 'timeout'], what: ['what the board printed while it started', '开发板启动时输出的内容'], more: ['A person allows it once in the app. Passwords, names and addresses the app recognises are taken out.', '需要有人在应用里允许一次。应用会去掉它认出的密码、名称和地址。'], examples: ['maskrom-studio serial read --lines 200', 'maskrom-studio serial read --follow'] },
  { name: 'serial send', args: ['[TEXT]'], options: ['key', 'no-enter', 'wait-for', 'timeout'], what: ['send one line to the board, after a click in the app', '向开发板发送一行，需要有人在应用里点击同意'],
    more: ['A person allows it in the app and sees the exact line. Prints what the board answered. With --wait-for: exit code 7 when that text did not come within 30 seconds.', '需要有人在应用里允许，并能看到要发送的原文。命令会显示开发板的回答。加 --wait-for 时，如果 30 秒内没有等到指定文字，退出码为 7。'],
    examples: ['maskrom-studio serial send "printenv" --wait-for "=>"', 'maskrom-studio serial send --key ctrl_c'] },
  { name: 'serial release', args: [], options: [], what: ['end the request; an open port stays open', '结束请求；已打开的串口保持打开'], examples: ['maskrom-studio serial release'] },
  { name: 'doctor', args: [], options: [], what: ['whether the command line reaches the app, and what to do if not', '命令行能否连上应用，不能时该怎么做'], examples: ['maskrom-studio doctor'] },
  { name: 'explain', args: ['CODE'], options: [], what: ['what an error code means', '错误代码的含义'], examples: ['maskrom-studio explain NO_BOARD'] },
  { name: 'open', args: [], options: [], what: ['open the window of Maskrom Studio', '打开 Maskrom Studio 窗口'], examples: ['maskrom-studio open'] },
  { name: 'mcp', args: [], options: [], what: ['the MCP server for an AI assistant, on stdin and stdout', '给 AI 助手用的 MCP 服务器，使用标准输入和输出'], examples: ['maskrom-studio mcp'] },
  { name: 'completion', args: ['SHELL'], options: [], what: ['completion for bash, zsh, fish or powershell', 'bash、zsh、fish 或 powershell 的命令补全'],
    examples: ['source <(maskrom-studio completion bash)', 'maskrom-studio completion fish > ~/.config/fish/completions/maskrom-studio.fish', 'maskrom-studio completion powershell | Out-String | Invoke-Expression'] },
  { name: 'version', args: [], options: [], what: ['the version', '版本'], examples: ['maskrom-studio version'] },
  { name: 'help', args: ['[COMMAND]'], options: [], what: ['this overview, or one command', '本说明，或一个命令的说明'], examples: ['maskrom-studio help request'] },
  // Names of before, which scripts may use.
  { name: 'releases', args: ['BOARD'], options: [], what: ['the same as images', '与 images 相同'], examples: ['maskrom-studio images tspi3m'], hidden: true },
  { name: 'drives', args: [], options: [], what: ['the cards and drives of "devices"', 'devices 里的卡和硬盘'], examples: ['maskrom-studio drives'], hidden: true },
  { name: 'ports', args: [], options: [], what: ['the same as serial ports', '与 serial ports 相同'], examples: ['maskrom-studio serial ports'], hidden: true },
  { name: 'progress', args: [], options: [], what: ['the state of the request or job now', '请求或任务现在的状态'], examples: ['maskrom-studio progress'], hidden: true },
];

/** All other words, by a short key. */
const W = {
  usageLine: ['maskrom-studio COMMAND [OPTIONS]', 'maskrom-studio 命令 [选项]'], commands: ['Commands', '命令'], options: ['Options', '选项'], examples: ['Examples', '示例'],
  intro: ['Look at boards, plan and ask from a terminal. Only a person in the window of Maskrom Studio starts a write.', '在终端里查看开发板、做计划、提出请求。只有人在 Maskrom Studio 的窗口里才能开始写入。'],
  outro: ['Exit code: 0 done, 1 failed, 2 wrong use, 3 app not reached or not allowed, 4 no board, 5 the person did not agree, 6 app busy, 7 text not seen, 124 --timeout, 130 Ctrl+C.\nHelp for one command: maskrom-studio help COMMAND', '退出码：0 完成，1 失败，2 用法不对，3 连不上应用或没有得到允许，4 没有开发板，5 人没有同意，6 应用在忙，7 没有等到文字，124 --timeout 到了，130 Ctrl+C。\n单个命令的说明：maskrom-studio help 命令'],
  error: ['Not done', '没有完成'], misuse: ['Wrong use', '用法不对'],
  noCommand: ['Which command?', '要运行哪个命令？'], unknownCommand: ['There is no command "{x}".', '没有命令“{x}”。'], didYouMean: ['Did you mean "{x}"?', '是不是想用“{x}”？'],
  neverWrites: ['No command starts a write, opens a port or confirms anything.', '没有任何命令可以开始写入、打开串口或代替确认。'],
  useRequest: ['Ask with "maskrom-studio install BOARD TASK"; a person clicks Start in the window.', '用“maskrom-studio install 开发板 任务”提出请求，由人在窗口里点“开始”。'],
  useSerialRequest: ['Ask with "maskrom-studio serial request"; a person opens the port in the window. To send a line: "maskrom-studio serial send".', '用“maskrom-studio serial request”提出请求，由人在窗口里打开串口。发送一行用“maskrom-studio serial send”。'],
  noOption: ['There is no option --{x}.', '没有选项 --{x}。'], optionNotHere: ['--{x} is not for "{c}".', '--{x} 不能用于“{c}”。'], needsValue: ['--{x} needs a value.', '--{x} 需要一个值。'], noValue: ['--{x} takes no value.', '--{x} 不需要值。'],
  number: ['--{x} takes a whole number from {a} to {b}.', '--{x} 应为 {a} 到 {b} 的整数。'], textOrKey: ['Give one line of text in quotes, or --key with one of: {x}.', '请给出一行带引号的文字，或用 --key 指定其中一个：{x}。'], badLang: ['--lang takes en or zh-CN.', '--lang 可以是 en 或 zh-CN。'], bothForms: ['--json and --text do not go together.', '--json 和 --text 不能同时使用。'],
  missingArg: ['{x} is missing.', '缺少 {x}。'], extraArg: ['"{x}" is one word too many.', '多了“{x}”。'], notJson: ['The arguments are not JSON.', '参数不是 JSON。'],
  unknownBoard: ['There is no board "{x}".', '没有开发板“{x}”。'], unknownTask: ['There is no task "{x}".', '没有任务“{x}”。'], unknownCode: ['There is no code "{x}".', '没有代码“{x}”。'], unknownShell: ['There is no completion for "{x}".', '没有“{x}”的补全。'],
  oneOf: ['One of: {x}', '可以是：{x}'], seeHelp: ['See: maskrom-studio help {x}', '请看：maskrom-studio help {x}'],
  allowNow: ['In the window of Maskrom Studio click Allow.', '请在 Maskrom Studio 的窗口里点“允许”。'],
  startNow: ['In the window of Maskrom Studio read what is erased, tick the box and click Start.', '请在 Maskrom Studio 的窗口里确认会被清除的内容，勾选方框，然后点“开始”。'],
  answerNow: ['Maskrom Studio asks which choice counts. Answer in its window.', 'Maskrom Studio 在询问以哪个选择为准，请在窗口里回答。'],
  sendNow: ['In Maskrom Studio, look at the question at the top of the window.', '请看 Maskrom Studio 窗口顶部的问题。'], serialNow: ['In Maskrom Studio, on the page Boot log (Help menu), choose the port and click Open.', '请在 Maskrom Studio 的“启动日志”页面（“帮助”菜单）选择串口，点“打开”。'],
  readNow: ['At the top of the window of Maskrom Studio click "Let it read".', '请在 Maskrom Studio 窗口顶部点“允许读取”。'],
  chooseNow: ['Go on in the window of Maskrom Studio.', '请在 Maskrom Studio 的窗口里继续。'],
  downloading: ['Downloading', '正在下载'], preparing: ['Preparing; nothing is written yet', '正在准备，还没有写入'], running: ['Working', '正在进行'], left: ['{x} left', '剩余 {x}'],
  done: ['Done', '完成'], started: ['Started. Wait for the end with: maskrom-studio wait', '已开始。等待结束：maskrom-studio wait'],
  app: ['App', '应用'], computer: ['Computer', '电脑'], space: ['Free space', '可用空间'], internet: ['Internet', '网络'], mode: ['Mode', '模式'], onUsb: ['Board on USB', 'USB 上的开发板'], chosen: ['Chosen in the app', '应用里选择的'], activity: ['Now', '现在'],
  yes: ['yes', '是'], no: ['no', '否'], unknown: ['not known', '未知'], simple: ['Simple', '简单'], advanced: ['Advanced; the command line needs Simple', '高级；命令行需要简单模式'],
  board: ['Board', '开发板'], name: ['Name', '名称'], chip: ['Chip', '芯片'], tasks: ['Tasks', '任务'], task: ['Task', '任务'], what: ['What', '内容'], erases: ['Erases', '清除'], here: ['On this computer', '这台电脑能否做'],
  size: ['Size', '大小'], kind: ['Kind', '种类'], card: ['card', '卡'], usbDrive: ['USB drive', 'USB 硬盘'], drives: ['Cards and drives', '卡和硬盘'], ports: ['Serial ports', '串口'], port: ['Port', '串口'], none: ['none', '无'], bootLog: ['Boot log', '启动日志'],
  firmware: ['Firmware', '固件'], windowsTools: ['Windows tools', 'Windows 工具'], windowsFile: ['Windows file', 'Windows 文件'], windowsHow: ['Download one yourself and choose it in the app. * recommended', '请自己下载，然后在应用里选择。* 为推荐'], desktop: ['Desktop', '桌面'], kernel: ['Kernel', '内核'], recommended: ['* recommended', '* 为推荐'],
  cable: ['Cable', '线'], driver: ['Driver', '驱动'], worked: ['When it worked', '成功的样子'],
  storage: ['Written to', '写入到'], disk: ['Space needed here', '电脑所需空间'], freeNow: ['{x} free', '可用 {x}'], missing: ['Still missing', '还缺少'], blocked: ['Not possible', '不能进行'], ready: ['Ready. Ask for it with: maskrom-studio install {x}', '已准备好。提出请求：maskrom-studio install {x}'],
  needWindows: ['the Windows file: choose it in the app, page "What to do"', 'Windows 文件：在应用的“做什么”页面选择'], needFactory: ['the update.img: choose it in the app, page "What to do"', 'update.img：在应用的“做什么”页面选择'], needDrive: ['the card or drive: add --drive ID from "maskrom-studio devices", or choose it in the app', '卡或硬盘：加上 --drive 编号（见“maskrom-studio devices”），或在应用里选择'],
  emptyLog: ['There is no log yet.', '还没有日志。'], emptySerial: ['No new lines.', '没有新内容。'], leftOut: ['{x} earlier lines left out', '省略了前面 {x} 行'], missed: ['{x} lines were missed', '错过了 {x} 行'], boardAt: ['The board is at', '开发板现在的位置'],
  withdrawn: ['The request was taken back.', '请求已撤回。'], notWithdrawn: ['There was no request to take back.', '没有可以撤回的请求。'], released: ['The request is over.', '请求已结束。'], stays: ['The port stays open in the app.', '串口在应用里保持打开。'],
  opening: ['Maskrom Studio is starting.', '正在启动 Maskrom Studio。'], openingNow: ['Maskrom Studio is not running. Starting it.', 'Maskrom Studio 没有运行，正在启动。'],
  notIn: ['The window is open, but the command line is not let in yet. In the window turn on Help, AI assistant, "Let an AI assistant help".', '窗口已打开，但命令行还连不上。请在窗口里打开“帮助”、“AI 助手”、“允许 AI 助手协助”。'],
  boardWait: ['Waiting for a board in MaskROM mode. Ctrl+C stops.', '正在等待处于 MaskROM 模式的开发板。按 Ctrl+C 停止。'], boardGoneWait: ['Waiting until the board is unplugged. Ctrl+C stops.', '正在等待开发板被拔掉。按 Ctrl+C 停止。'],
  boardGone: ['No board is connected.', '没有接着的开发板。'], lost: ['The app does not answer. Trying again for {x} seconds.', '应用没有回答，{x} 秒内继续重试。'],
  screen: ['A screen for the window', '有显示器可以开窗口'], appOpen: ['Maskrom Studio is open.', 'Maskrom Studio 已打开。'], portOpen: ['The port is open.', '串口已打开。'],
  running_: ['Maskrom Studio runs', 'Maskrom Studio 正在运行'], reached: ['The command line reaches it', '命令行已连上'], allowed: ['The command line is allowed', '命令行已得到允许'], appVersion: ['Version of the app', '应用版本'], cliVersion: ['Version of the command line', '命令行版本'],
  details: ['Details', '详情'], partly: ['The storage is only partly written.', '存储只写入了一部分。'],
} satisfies Record<string, Two>;
export type Word = keyof typeof W;
export const word = (k: Word, lang: Lang, vars: Record<string, string | number> = {}): string => pick(W[k] as Two, lang).replace(/\{(\w+)\}/g, (m, v: string) => (v in vars ? String(vars[v]) : m));

/** States the app names by a stable word. */
const STATES: Record<string, Two> = {
  // The board on USB.
  none: ['none in MaskROM mode', '没有处于 MaskROM 模式的'], several: ['more than one; leave one connected', '不止一块，请只留一块'], no_driver: ['found, but Rockchip\'s driver is missing', '已找到，但缺少瑞芯微驱动'], wrong_driver: ['found, but with another driver than Rockchip\'s', '已找到，但用的不是瑞芯微驱动'],
  other_chip: ['another chip than the chosen board has', '芯片与选择的开发板不同'], ready: ['ready in MaskROM mode', '已就绪，处于 MaskROM 模式'], unknown_chip: ['a Rockchip chip the app does not know', '应用不认识的瑞芯微芯片'], not_needed: ['not needed', '不需要'],
  // What the app does.
  idle: ['nothing', '空闲'], waiting_for_person: ['waits for a click in the app', '等待在应用里点击'], waiting_for_choice: ['waits for a choice in the app', '等待在应用里选择'], waiting_for_person_to_allow: ['waits until the command line is allowed', '等待允许命令行'],
  downloading: ['downloading', '正在下载'], preparing: ['preparing', '正在准备'], running: ['a job is running', '任务正在进行'], succeeded: ['the last job is done', '上一个任务已完成'], failed: ['the last job failed', '上一个任务失败'], refused: ['the last request was refused', '上一个请求被拒绝'], ended: ['the last request ended without an answer', '上一个请求没有得到回答'],
  // The boot log.
  open: ['open', '已打开'], opening: ['opening', '正在打开'], adapter_gone_waiting_for_it: ['the adapter is gone; the app waits for it', '适配器已拔掉，应用在等它回来'], closed: ['closed', '已关闭'],
  port_opened: ['port opened', '串口已打开'], connection_lost_text_may_be_missing: ['connection lost, text may be missing', '连接中断，可能缺少内容'], connected_again: ['connected again', '已重新连接'], port_closed: ['port closed', '串口已关闭'],
  // Storage.
  card_or_drive: ['a card or drive of this computer', '这台电脑上的卡或硬盘'], board_emmc: ['the board\'s eMMC', '开发板的 eMMC'], board_spi_nor_flash: ['the board\'s SPI NOR flash', '开发板的 SPI NOR flash'],
};
export const stateWord = (s: unknown, lang: Lang): string => (typeof s === 'string' && Object.hasOwn(STATES, s) ? pick(STATES[s], lang) : String(s ?? ''));

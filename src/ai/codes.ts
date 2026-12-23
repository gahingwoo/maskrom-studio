// The codes an assistant gets for what went wrong, each with a plain
// explanation and the next steps in the app's two languages. A code is part
// of the interface: its name does not change once released, a message of the
// engine may. codeOf() finds the code for an engine message (English, as the
// engine writes it; the page translates the same ones, messages.ts
// MESSAGE_PATTERNS).
import type { Lang } from '../shared/i18n';

interface Entry { meaning: Record<Lang, string>; next: Record<Lang, string[]>; match?: RegExp }
const e = (en: string, zh: string, nextEn: string[], nextZh: string[], match?: RegExp): Entry =>
  ({ meaning: { en, 'zh-CN': zh }, next: { en: nextEn, 'zh-CN': nextZh }, ...(match ? { match } : {}) });

const CODES = {
  // --- the way to the app ---
  APP_NOT_REACHABLE: e('Maskrom Studio is not running, or control by assistants is off.', 'Maskrom Studio 没有运行，或者没有打开 AI 助手控制。',
    ['Ask the person to open Maskrom Studio.', 'Ask the person to turn on Settings, "Let an AI assistant help". An assistant cannot turn it on.'],
    ['请使用者打开 Maskrom Studio。', '请使用者在“设置”里打开“允许 AI 助手协助”。助手自己不能打开。']),
  NOT_ALLOWED: e('The app did not accept this connection.', '应用没有接受这个连接。',
    ['Ask the person to restart the assistant, so that it starts the launcher again.'], ['请使用者重启助手，让它重新启动连接程序。']),
  TOO_MANY_CALLS: e('Too many calls in a short time.', '短时间内调用太多。', ['Wait half a minute. Use wait_seconds of get_progress instead of asking again and again.'], ['等半分钟。用 get_progress 的 wait_seconds，不要反复查询。']),
  TOO_MANY_CLIENTS: e('Another program is connected to Maskrom Studio. It takes one at a time.', '另一个程序正连接着 Maskrom Studio，一次只能连接一个。',
    ['Ask the person to close the other assistant, or to press "Stop the assistant" and turn the switch on again.'], ['请使用者关闭另一个助手，或点“停止助手”后重新打开开关。']),
  WAITING_FOR_ALLOW: e('Waiting for the person to allow this program in Maskrom Studio.', '正在等使用者在 Maskrom Studio 里允许这个程序。',
    ['Tell the person: at the top of the Maskrom Studio window there is a question with the buttons Allow and Refuse. Then call get_status.'], ['告诉使用者：Maskrom Studio 窗口顶部有一个问题，按钮是“允许”和“拒绝”。之后调用 get_status。']),
  REFUSED_CLIENT: e('The person did not allow this program to use Maskrom Studio, until the app is started again.', '使用者没有允许这个程序使用 Maskrom Studio，直到应用重新启动。', ['Do not try again. Help with words only.'], ['不要再试，只用文字提供帮助。']),
  UNKNOWN_TOOL: e('Maskrom Studio has no such function. Nothing an assistant can call starts a write or answers the confirmation window.', 'Maskrom Studio 没有这个功能。助手能调用的功能都不能开始写入，也不能替人回答确认窗口。',
    ['Use the listed functions. Only a click of the person in the app starts a write.'], ['请使用列出的功能。只有使用者在应用里点击才会开始写入。']),
  BAD_ARGUMENTS: e('The arguments of this call are not what the function takes.', '调用的参数不符合要求。', ['Read the function\'s description and call it again.'], ['请看功能说明后重新调用。']),
  APP_BUSY: e('The app is busy: a job runs, a request waits for the person\'s answer, or the person is using the pages.', '应用正忙：有任务在运行，有请求在等使用者回答，或使用者正在使用页面。',
    ['Call get_progress to see what it is. If nothing runs, ask the person whether they are done with the page, and try again after a minute.'], ['用 get_progress 查看是什么。如果没有任务，问使用者是否用完了页面，一分钟后再试。']),
  APP_NOT_READY: e('The app\'s window is not ready, or an answer took too long.', '应用窗口还没准备好，或回答超时。', ['Wait a few seconds and try again.'], ['等几秒再试。']),
  ADVANCED_MODE: e('The app is in Advanced mode. Assistants work with the choices of Simple mode only.', '应用处于高级模式。助手只能使用简单模式的选项。',
    ['Ask the person whether they want to switch to Simple mode, at the top of the window or in Settings.'], ['询问使用者是否愿意切换到简单模式（窗口顶部或“设置”里）。']),
  // --- choosing ---
  UNKNOWN_BOARD: e('The app does not know this board.', '应用不认识这块开发板。', ['Call list_boards and ask the person which one it is; the name is printed on the board.'], ['用 list_boards 列出开发板，请使用者确认是哪一块，名称印在板子上。']),
  TASK_NOT_OFFERED: e('The app does not offer this task for this board.', '应用没有为这块开发板提供这个任务。', ['Call list_boards for the tasks of each board.'], ['用 list_boards 查看每块开发板的任务。']),
  OFF_HERE: e('This task is switched off for this board on this computer.', '在这台电脑上，这块开发板的这个任务没有开放。',
    ['Say so. Linux and macOS computers can do every task; nothing can be turned on from here.'], ['如实告诉使用者。Linux 和 macOS 电脑可以做全部任务；这里无法打开它。'], /^This is not available over MaskROM on Windows/),
  UNKNOWN_IMAGE: e('This Armbian image is not one the app offers for the board.', '应用没有为这块开发板提供这个 Armbian 映像。', ['Call list_releases with the board for the images.'], ['用 list_releases 加上开发板查看可选映像。']),
  DRIVE_NEEDED: e('This task writes an SD card or USB drive, and none was named.', '这个任务要写入 SD 卡或 U 盘，但没有指定。', ['Ask the person to put the card in, call list_drives, and let the person say which one it is.'], ['请使用者插入卡，用 list_drives 列出，由使用者确认是哪一个。']),
  DRIVE_GONE: e('The card or drive is not there any more, or another one is in its place.', '卡或硬盘已经不在，或者换成了另一个。', ['Call list_drives again and make a new plan.'], ['重新用 list_drives 列出，再做一次计划。'], /no longer connected|is not a drive the imager writes to|is not the drive you confirmed any more|^It is not known which drive/),
  FILE_NEEDED: e('This task needs a file that only the person can choose, in the app.', '这个任务需要一个文件，只能由使用者在应用里选择。',
    ['The app shows the page with the button to choose it. Ask the person to choose the file there, then call plan_task again.'], ['应用已经显示带选择按钮的页面。请使用者在那里选好文件，然后重新调用 plan_task。']),
  FILE_REFUSED: e('The file the person chose cannot be used for this board.', '使用者选择的文件不能用于这块开发板。', ['Read the reason in the plan, and ask for another file.'], ['查看计划里的原因，请使用者换一个文件。'],
    /^(This ISO|The file is not a|The image is incomplete|This is one part of a split image|This update\.img|The update\.img|This firmware is for)/),
  LISTS_NOT_LOADED: e('The release lists could not be read yet, so nothing can be said about what is available.', '还没有读到发布列表，暂时无法判断有哪些可用。', ['Check the internet connection, wait a little and try again.'], ['检查网络连接，稍等后再试。'],
    /^(GitHub answered|Armbian answered|Armbian's image index)/),
  PLAN_BLOCKED: e('The app cannot start this task as it stands; the plan says why.', '按现在的情况应用不能开始这个任务，原因见计划。', ['Read "blocked" in the plan to the person.'], ['把计划里的 blocked 说明给使用者。']),
  PLAN_UNKNOWN: e('This plan does not exist, is too old, or belongs to another assistant.', '这个计划不存在、已过期，或属于另一个助手。', ['Call plan_task again.'], ['重新调用 plan_task。']),
  PLAN_CHANGED: e('Something changed since the plan was made: a release, the chosen file or a drive.', '计划做好之后情况有变：发布版本、所选文件或硬盘变了。', ['Call plan_task again and tell the person the new plan.'], ['重新调用 plan_task，把新计划告诉使用者。']),
  // --- the person's answer ---
  REFUSED_BY_PERSON: e('The person chose not to do it. Nothing was written.', '使用者选择不执行，没有写入任何内容。', ['Do not ask again by yourself. Ask what the person would like instead.'], ['不要自行再次请求。问使用者想怎么做。'], /^Stopped before writing\./),
  REQUEST_ENDED: e('The request ended without an answer: withdrawn, timed out, or the connection was closed. Nothing was written.', '请求没有得到回答就结束了（撤回、超时或连接断开），没有写入任何内容。', ['Make a new plan if the person still wants it.'], ['使用者仍然需要时重新做计划。']),
  WRITE_GOES_ON: e('The person started this job, so it goes on. Nothing an assistant calls stops it.', '这个任务是使用者开始的，会继续进行。助手的任何调用都不能停止它。', ['Only the person can stop it, with Cancel in the app. That leaves the storage partly written.', 'Watch it with get_progress.'], ['只有使用者能在应用里点“取消”停止，存储会只写了一部分。', '用 get_progress 查看进度。']),
  REQUESTS_OFF: e('Two requests in a row were refused or taken back, so the app takes no more until the person allows them again.', '连续两次请求被拒绝或撤回，在使用者重新允许之前，应用不再接受请求。', ['Do not try again. The person can press "Allow requests again" in the app.'], ['不要再试。使用者可以在应用里点“重新允许请求”。']),
  // --- the engine ---
  NO_DRIVER: e('A board is connected, but Windows does not have Rockchip\'s driver for it.', '已连接开发板，但 Windows 没有使用瑞芯微的驱动。', ['The app\'s page "Get ready" says which driver and how. Then unplug the board and connect it again.'], ['应用的“准备”页面说明需要哪个驱动以及如何安装。之后拔掉开发板再接上。']),
  NO_BOARD: e('No board in flashing mode (MaskROM) was found.', '没有找到处于刷机模式（MaskROM）的开发板。',
    ['Go through get_connection_steps with the person again: the right port, a data cable, the key or pads held while power comes on.', 'On Linux, check the USB permission rule the app shows.'],
    ['和使用者重新走一遍 get_connection_steps：接口是否正确、是否为数据线、上电时是否按住按键或短接焊盘。', '在 Linux 上检查应用显示的 USB 权限规则。'], /^No board in MaskROM mode was found/),
  SEVERAL_BOARDS: e('More than one Rockchip board is connected.', '连接了不止一块 Rockchip 开发板。', ['Ask the person to leave only the board to be written connected.'], ['请使用者只保留要写入的那块。'], /^More than one Rockchip device/),
  WRONG_BOARD: e('The connected board is not the chosen one.', '连接的不是所选的开发板。', ['Ask the person to read the name printed on the board, and plan for that board.'], ['请使用者查看板子上印的名称，按那块板重新做计划。'],
    /^(The connected board has the USB ID|The connected board is not the one|The firmware on the (eMMC|SPI NOR flash) is for|The firmware on this .+ is for|The loader selected a)/),
  BOARD_GONE_PARTLY_WRITTEN: e('The board was disconnected while it was written. Its storage is only partly written: it may not start until the same task was done again.', '写入过程中开发板断开了，存储只写了一部分：重做同一个任务之前，开发板可能无法启动。',
    ['Nothing is broken for good: the board can always enter flashing mode.', 'Ask the person to unplug power and USB, enter flashing mode again, with another cable or port if it happens twice, and do the same task again.'],
    ['开发板没有损坏，总能重新进入刷机模式。', '请使用者拔掉电源和 USB，重新进入刷机模式（再次发生就换线或换接口），然后重做同一个任务。'], /^(The board was disconnected|The board does not answer over USB|The board did not come back)[^]*only partly written/),
  BOARD_GONE: e('The board was disconnected or stopped answering before anything was written.', '开发板在写入之前断开了，或不再响应。',
    ['Ask the person to unplug power and USB, enter flashing mode again, and use another cable or port if it happens twice.'],
    ['请使用者拔掉电源和 USB，重新进入刷机模式；如果再次发生，换一根线或换一个接口。'], /^(The board was disconnected|The board does not answer over USB|The board did not come back|Sending the loader failed)|LIBUSB_ERROR_NO_DEVICE/),
  STORAGE_UNREADABLE: e('The board\'s storage could not be read, so the app does not know what is on it. Nothing was written.', '无法读取开发板的存储，不知道上面有什么，没有写入任何内容。', ['Enter flashing mode again and retry.'], ['重新进入刷机模式后再试。'],
    /^(Reading the (eMMC|SPI NOR flash) failed|The (eMMC|SPI NOR flash) (cannot|could not) be read|The partition table could not be read|The UEFI settings could not be read|The board did not report the size|The loader did not report|The storage the loader selected|The SPL could not be read)/),
  STORAGE_TOO_SMALL: e('The storage is too small for this. Nothing was written.', '存储空间不够，没有写入任何内容。', ['Choose a smaller image, or a larger card.'], ['换更小的映像，或更大的卡。'],
    /^(The drive is [\d.]+ GB|This Armbian image needs at least|Windows needs at least|The image (\(.*\) )?does not fit)|leaves [\d.]+ GB to install into|does not fit the eMMC/),
  FIRMWARE_NEEDED: e('The board does not hold the boot firmware this task needs. Nothing was written.', '开发板上没有这个任务需要的启动固件，没有写入任何内容。', ['Do the firmware task first (list_boards has its name for the board).'], ['先做固件任务（名称见 list_boards）。'],
    /does not hold edk2-rk3576 firmware|does not have (the edk2-rk3576 partition layout|this firmware's partitions)|has no boot loader at sector 64|whole image" first|cannot start Armbian/),
  DOWNLOAD_FAILED: e('A download failed.', '下载失败。', ['Check the internet connection and the free disk space, and try again.'], ['检查网络连接和磁盘空间后再试。'],
    /^(net::ERR_|Download failed|Downloading |Could not download)|fetch failed|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNRESET|ECONNREFUSED|ENETUNREACH|socket hang up/),
  CHECKSUM_WRONG: e('A downloaded file is not what its publisher\'s checksum or signature says. It was not used.', '下载的文件与发布方的校验值或签名不符，没有使用。', ['Try again. If it happens again, stop and report it; do not look for the file elsewhere.'], ['重试一次。再次出现就停下来报告，不要去别处找这个文件。'],
    /does not match the (release|MD5)|signature does not check out|The download does not match/),
  NOT_ADMIN: e('The person did not give administrator rights, which writing a card needs. Nothing was written.', '使用者没有授予写卡需要的管理员权限，没有写入任何内容。', ['Ask the person to try again and answer the system\'s password window.'], ['请使用者重试，并在系统的密码窗口里确认。'], /^Administrator rights were not granted/),
  READBACK_WRONG: e('What was read back is not what was written.', '读回的内容与写入的不一致。', ['Write again. With a card: use another one if it happens twice.', 'With a board: another cable or port.'], ['重新写入。如果是卡，再次出现就换一张。', '如果是开发板，换一根线或接口。'],
    /does not read back|do not read back|Read-back does not match/),
  WRITE_FAILED: e('Writing failed; the storage may be only partly written.', '写入失败，存储可能只写了一部分。', ['Do the same task again; the board can always enter flashing mode.'], ['重新做同一个任务；开发板总能重新进入刷机模式。'], /^Writing (.+ )?(failed|stopped)|only partly written/),
  JOB_RUNNING: e('Another job is running in the app.', '应用里有另一个任务在运行。', ['Wait until it has ended.'], ['等它结束。'], /^Another (job|write) is running/),
  CANCELLED: e('The person cancelled the job.', '使用者取消了任务。', ['Ask what the person would like to do.', 'If a write had begun, it must be done again before the board or card is used.'], ['问使用者想怎么做。', '如果已经开始写入，使用开发板或卡之前需要重做。'], /^Cancelled\./),
  FAILED: e('The job failed for a reason this list does not know; the app\'s own message says it.', '任务失败，原因不在这个列表里，见应用自己的消息。',
    ['Read the message and read_log. The person can press "Report a problem" in the app.'], ['查看消息和 read_log。使用者可以在应用里点“报告问题”。']),
} satisfies Record<string, Entry>;

export type ErrorCode = keyof typeof CODES;
export const ERROR_CODES = Object.keys(CODES) as ErrorCode[];
export const isErrorCode = (x: unknown): x is ErrorCode => typeof x === 'string' && Object.hasOwn(CODES, x);

export function explain(code: ErrorCode, lang: Lang): { code: ErrorCode; meaning: string; next_steps: string[] } {
  const c: Entry = CODES[code];
  return { code, meaning: c.meaning[lang], next_steps: c.next[lang] };
}

/** The code of an engine message, by the message itself first, then by its detail; FAILED when none is known. */
export function codeOf(message: string, detail = ''): ErrorCode {
  for (const text of [message, detail]) {
    if (!text) continue;
    for (const code of ERROR_CODES) if ((CODES[code] as Entry).match?.test(text)) return code;
  }
  return 'FAILED';
}

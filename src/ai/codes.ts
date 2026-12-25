// The codes an assistant gets for what went wrong, each with a plain
// explanation and the next steps in the app's two languages: English in
// ai/texts.json, which was tried out with beginners, Chinese here. A code is
// part of the interface: its name does not change once released, a message
// of the engine may. codeOf() finds the code for an engine message (English,
// as the engine writes it; the page translates the same ones, messages.ts
// MESSAGE_PATTERNS). The order counts: the first pattern that fits wins.
import type { Lang } from '../shared/i18n';
import texts from '../../ai/texts.json';

interface Entry { zh: [string, string[]]; match?: RegExp }

const CODES = {
  APP_NOT_REACHABLE: { zh: ['Maskrom Studio 没有打开，或者没有打开助手开关。', ['请使用者打开 Maskrom Studio，点“帮助”里的“AI 助手”，打开“允许 AI 助手协助”。']] },
  NOT_ALLOWED: { zh: ['应用没有接受这个连接。', ['请使用者关闭助手程序后重新打开。']] },
  TOO_MANY_CALLS: { zh: ['短时间内调用太多。', ['等半分钟。用 get_progress 的 wait_seconds。']] },
  TOO_MANY_CLIENTS: { zh: ['连接已满：同时只能连接一个助手和四个命令行。', ['请使用者关闭另一个助手，或等另一个命令结束。']] },
  WAITING_FOR_ALLOW: { zh: ['应用正在等使用者允许你。', ['只说这一件事：Maskrom Studio 窗口顶部有一个问题，请点“允许”。点了之后调用 get_status。']] },
  REFUSED_CLIENT: { zh: ['使用者没有允许你使用这个应用。', ['尊重这个决定，不要再问，只用文字帮忙。']] },
  UNKNOWN_TOOL: { zh: ['没有这个功能，也没有任何功能可以开始写入。', ['请使用列出的功能。']] },
  BAD_ARGUMENTS: { zh: ['调用的方式不对，这是你的错误，不是使用者的。', ['看一下功能说明再调用一次，不用告诉使用者。']] },
  APP_BUSY: { zh: ['现在不能开始新的事情，原因在 details 里。', ['按 details 说的做，或者带 wait_seconds 调用 get_progress，它会在情况变化时返回。如果使用者改了主意，先调用 withdraw_request。']] },
  APP_NOT_READY: { zh: ['应用还在启动。', ['等几秒再试，不用打扰使用者。']] },
  VERSION_MISMATCH: { zh: ['这个程序和正在运行的 Maskrom Studio 版本不同，无法通信。多半是应用更新了，而这个程序还是旧的。', ['请使用者把助手程序完全关闭再打开，它会启动新版本的程序。', '如果还是不行：在 Maskrom Studio 的“帮助”、“AI 助手”页面重新添加这个助手。']] },
  PAGE_TIMEOUT: { zh: ['Maskrom Studio 的窗口没有及时回答。这次调用没有写入任何内容。', ['调用一次 get_progress。如果同样失败，请使用者看一下 Maskrom Studio 的窗口：可能有一个问题在等回答；窗口没有反应的话，关闭应用再打开。', '同一个调用最多重复两次。']] },
  INTERNAL_ERROR: { zh: ['应用内部出了错。这是应用的问题，不是使用者的，也不是你的。', ['同一个调用最多再试一次。', '如实告诉使用者，并说明应用里的“报告问题”会把日志发给开发者。']] },
  ADVANCED_MODE: { zh: ['应用处于高级模式，你只能在简单模式下帮忙。', ['请使用者点窗口顶部的“简单”。']] },
  UNKNOWN_BOARD: { zh: ['应用不认识这块开发板。', ['问板子上印着什么，和 list_boards 对照。不在列表里就如实说这个应用做不了，不要拿相近的板子代替。']] },
  TASK_NOT_OFFERED: { zh: ['这块开发板没有这个任务。', ['在 list_boards 里看它有哪些任务。']] },
  OFF_HERE: { zh: ['这台电脑暂时不能对这块开发板做这件事。装了这个应用的 Mac 或 Linux 电脑可以。', ['在使用者下载或连接任何东西之前，用一条消息说清两点：这台电脑不行，Mac 或 Linux 电脑可以。', '没有绕过的办法，也不要让使用者等新版本。']],
    match: /^This is not available over MaskROM on Windows/ },
  UNKNOWN_IMAGE: { zh: ['没有这个 Armbian 映像。', ['调用 list_releases。']] },
  DRIVE_NEEDED: { zh: ['需要选择一张 SD 卡或一个硬盘。', ['请使用者把卡插进电脑，调用 list_drives，由使用者说是哪一个。']] },
  DRIVE_GONE: { zh: ['这张卡或这个硬盘已经不在了。', ['重新调用 list_drives，请使用者再选一次。']],
    match: /no longer connected|is not a drive the imager writes to|is not the drive you confirmed any more|^It is not known which drive/ },
  FILE_NEEDED: { zh: ['需要使用者在应用里选择一个文件。', ['页面已经打开。告诉使用者点哪个按钮，然后重新调用 plan_task。']] },
  ARMBIAN_NOT_USED: { zh: ['应用不能使用这个路径下的 Armbian 映像。原因显示在应用窗口里。', ['请使用者看“做什么”页面上的原因。', '不要试其他路径。使用者给了另一个路径，或想用列表里的映像时，再调用 plan_task。']] },
  ISO_NOT_USED: { zh: ['应用不能使用这个路径下的文件。原因显示在应用窗口里。', ['请使用者看“做什么”页面上的原因，或在那里自己选择 Windows 文件。', '不要试其他路径。使用者给了另一个路径时，再调用 plan_task。']] },
  FILE_REFUSED: { zh: ['这个文件不适合这块开发板，没有设置可以改变这一点。', ['用一条消息说清：文件哪里不对（是给普通电脑的，或者太新）、需要哪一种、在哪个地址下载。']],
    match: /^(This ISO|The file is not a|The image is incomplete|This is one part of a split image|This update\.img|The update\.img|This firmware is for)/ },
  WINDOWS_UNSURE: { zh: ['这块开发板需要 Windows 11 23H2 或更新版本。选的文件可能是 22H2，也可能是 23H2，应用无法分辨，所以不用它继续。文件没有坏。', ['用一句话说明，然后请使用者换一个 ISO：从计划里的地址下载 ARM64 版 23H2 或更新版本。选择文件的按钮还在页面上。']] },
  LISTS_NOT_LOADED: { zh: ['应用没能加载列表，通常是没有连上网络。', ['问浏览器能不能打开网页，然后再试。']],
    match: /^(GitHub answered|Armbian answered|Armbian's image index)/ },
  PLAN_BLOCKED: { zh: ['现在这样做不了，原因在计划的 blocked 里。', ['用一句日常的话说明原因，以及怎样可以解决。']] },
  PLAN_UNKNOWN: { zh: ['没有这个编号的计划。', ['重新调用 plan_task。']] },
  PLAN_TOO_OLD: { zh: ['这个计划超过 10 分钟，已经失效。文件不用重新下载。', ['重新调用 plan_task，内容相同就直接继续，不用再问一遍使用者。']] },
  PLAN_USED: { zh: ['这个计划已经用过一次。每个计划只能提出一次请求。', ['先调用 get_progress 看请求的情况。要再提出请求，重新调用 plan_task。']] },
  CHOICE_KEPT: { zh: ['使用者保留了自己在应用里的选择。details 或 chosen_now 里是现在的选择。', ['不要自己再为同一件事提出改变。问使用者想要哪一个，然后按现在的选择做计划，或请使用者自己在页面上改。', '只有使用者在聊天里说点错了，才用同样的参数加上 ask_again: yes 再调用一次 plan_task。']] },
  PLAN_CHANGED: { zh: ['计划做好之后情况有变化。', ['重新调用 plan_task，说明哪里不同。']],
    match: /was replaced or changed after it was checked/ },
  REFUSED_BY_PERSON: { zh: ['使用者点了“不开始”，没有写入任何内容。', ['问使用者想怎么做，不要自己再打开窗口。']],
    match: /^Stopped before writing\./ },
  REQUEST_ENDED: { zh: ['窗口没有得到回答就关闭了，没有写入任何内容。', ['使用者想继续时重新做计划。']] },
  WRITE_GOES_ON: { zh: ['这次写入是使用者开始的，会继续进行，你不能停止它。', ['告诉使用者在哪里停止：应用里的“取消”，再点“停止”。说明板子上原来的内容已经没有了，板子没有坏。']] },
  REQUESTS_OFF: { zh: ['连续两个窗口被拒绝或撤回，应用不再显示新的窗口。', ['先在聊天里弄清使用者想要什么，然后请使用者在应用里点“重新允许请求”。']] },
  NO_DRIVER: { zh: ['电脑看到了开发板，但缺少瑞芯微的驱动，也就是让电脑认识开发板的小程序。', ['看 get_status 里的 help：运行瑞芯微 DriverAssistant 里的 DriverInstall.exe，然后拔掉开发板重新接上。']] },
  NO_BOARD: { zh: ['电脑没有看到开发板。没有东西坏掉。', ['一次只查一件事，按这个顺序：线能不能传数据（充电宝附带的线常常不行）；是不是插在开发板正确的口上，直接接电脑，没有经过集线器；开发板的屏幕有没有画面，有画面就不是刷机模式，拔掉重新做一遍。']],
    match: /^(No board in MaskROM mode was found|The board did not switch from Loader mode|The board is in Loader mode, which)/ },
  SEVERAL_BOARDS: { zh: ['连接了两块或更多这类开发板。', ['请使用者只留下要写入的那块，然后调用 get_status。']],
    match: /^More than one Rockchip device/ },
  WRONG_BOARD: { zh: ['连接的开发板和使用者说的不是同一种。', ['客气地说明，问板子上印着什么，然后按那块板做计划。']],
    match: /^(The connected board has the USB ID|The connected board is not the one|The firmware on the (eMMC|SPI NOR flash) is for|The firmware on this .+ is for|The loader selected a)/ },
  BOARD_GONE_PARTLY_WRITTEN: { zh: ['写入时连接断了。板子上原来的内容已经没有，暂时不能启动，但是板子没有坏。', ['拔掉电源和 USB，重新进入刷机模式，把同一个任务再做一次。']],
    match: /^(The board was disconnected|The board does not answer over USB|The board did not come back)[^]*only partly written/ },
  BOARD_GONE: { zh: ['还没有写入时开发板就不再响应。板子没有坏，这种情况会发生，需要重新连接。', ['电源和 USB 线都拔掉，等几秒，重新进入刷机模式。不拔线直接重试没有用。', '如果已经这样做过：换一根线、换一个 USB 口、不用集线器、关闭其他刷机程序。同时告诉使用者可以在应用里点“报告问题”，日志会发给开发者来查原因。不要保证一定能成功。']],
    match: /^(The board was disconnected|The board does not answer over USB|The board did not come back|Sending the loader failed)|LIBUSB_ERROR_NO_DEVICE/ },
  STORAGE_UNREADABLE: { zh: ['开发板有响应，但是读不出它的存储。没有写入任何内容。', ['拔掉电源和 USB，重新进入刷机模式再试。']],
    match: /^(Reading the (eMMC|SPI NOR flash) failed|The (eMMC|SPI NOR flash) (cannot|could not) be read|The partition table could not be read|The UEFI settings could not be read|The board did not report the size|The loader did not report|The storage the loader selected|The SPL could not be read)/ },
  STORAGE_TOO_SMALL: { zh: ['开发板或卡的空间不够。没有写入任何内容。', ['如果回答里写了需要多少，就告诉使用者。换大一点的卡，或小一点的系统。']],
    match: /^(The drive is [\d.]+ GB|This Armbian image needs at least|Windows needs at least|The image (\(.*\) )?does not fit)|leaves [\d.]+ GB to install into|does not fit the eMMC/ },
  FIRMWARE_NEEDED: { zh: ['板子上还没有启动固件，安装 Windows 之前要先装它。没有写入任何内容。', ['计划任务 uefi，它会清除板子上的全部内容。完成后让开发板再次进入刷机模式，然后重新计划 windows。']],
    match: /does not hold edk2-rk3576 firmware|does not have (the edk2-rk3576 partition layout|this firmware's partitions)|has no boot loader at sector 64|whole image" first|cannot start Armbian/ },
  DOWNLOAD_FAILED: { zh: ['这台电脑没能连上网络。没有写入任何内容，板子没有问题。', ['请使用者随便打开一个网页：在酒店、学校或公司，可能会出现登录页面。', '然后从计划重新开始，板子可以保持原样。']],
    match: /^(net::ERR_|Download failed|Downloading |Could not download)|fetch failed|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNRESET|ECONNREFUSED|ENETUNREACH|socket hang up/ },
  CHECKSUM_WRONG: { zh: ['下载的文件在途中损坏，已经丢弃。没有写入任何内容。', ['再试一次。如果又出现，请使用者点“报告问题”，不要从别处找这个文件。']],
    match: /does not match the (release|MD5)|signature does not check out|The download does not match/ },
  NOT_ADMIN: { zh: ['电脑询问权限时没有得到同意。没有写入任何内容。', ['再试一次，并允许它。']],
    match: /^Administrator rights were not granted/ },
  READBACK_WRONG: { zh: ['写入后的检查发现有差别，没有正确写入。', ['再写一次。如果又出现：换线和 USB 口，或者换一张卡。']],
    match: /does not read back|do not read back|Read-back does not match/ },
  WRITE_FAILED: { zh: ['写入中断。板子上原来的内容已经没有，暂时不能启动，但是板子没有坏。', ['先看 get_progress 里的 failed_at。只有在写入中途断开时，才请使用者换一根线或换一个接口。', '重新进入刷机模式，用同样的参数调用 plan_task，再调用 request_start。选好的文件和已下载的内容都还在。', '在同一个地方失败两次：请使用者点“报告问题”，不要试第三次。']],
    match: /^Writing (.+ )?(failed|stopped)|only partly written/ },
  JOB_RUNNING: { zh: ['应用里有另一个任务在运行。', ['调用 get_progress，告诉使用者进度。']],
    match: /^Another (job|write) is running/ },
  CANCELLED: { zh: ['使用者停止了写入。板子上原来的内容和文件都已经没有，无法恢复。板子暂时不能启动，但是没有坏。', ['两点都要说，先说损失：文件没有了；板子没有坏。', '使用者准备好之后：重新进入刷机模式，再装一次 Windows 或 Linux。']],
    match: /^Cancelled\./ },
  SERIAL_NOT_OPEN: { zh: ['没有打开串口，也没有保存的启动日志。', ['如果使用者有接在开发板调试针脚上的 USB 串口适配器：先调用 list_ports，再调用 request_port。没有的话，不用串口也能继续帮忙。']] },
  SERIAL_PORT_UNKNOWN: { zh: ['没有这个串口，可能已经拔掉。', ['重新调用 list_ports。']] },
  SERIAL_REFUSED: { zh: ['使用者两次没有同意打开串口。', ['尊重这个决定，不要再问。使用者可以自己在“启动日志”页面打开。']] },
  SERIAL_READ_WAITING: { zh: ['应用正在等使用者允许你读取启动日志。', ['只说这一件事：窗口顶部有一个问题，如果愿意，请点“允许读取”。说明日志会发送给你的提供商。然后带 wait_seconds 再调用 read_serial。']] },
  SERIAL_SEND_WAITING: { zh: ['应用正在等使用者允许你向开发板发送内容。', ['只说这一件事：窗口顶部有一个问题，如果愿意，请点“允许发送”。说明你想发送什么、为什么。然后再调用一次 send_serial。']] },
  SERIAL_SEND_REFUSED: { zh: ['使用者没有允许你向开发板发送内容，或已经停止了发送。', ['尊重这个决定，不要再问。可以说出你建议的命令，由使用者自己输入。']] },
  SERIAL_LINE_REFUSED: { zh: ['使用者没有同意发送这一行。它没有发送出去。', ['不要换一种写法再发同样的内容。问使用者想怎么做。']] },
  SERIAL_SEND_BUSY: { zh: ['另一行内容或另一个程序正在使用开发板的输入。', ['等上一行结束，再发下一行。带 send_id 调用 send_serial 可以等到它结束。']] },
  SERIAL_SEND_DURING_WRITE: { zh: ['应用正在写入，期间不能向开发板发送内容。', ['用 get_progress 等任务结束。']] },
  SERIAL_AT_LOGIN: { zh: ['开发板在等只有使用者能回答的内容：登录名、密码，或应用不认识的问题。', ['请使用者在“启动日志”页面自己输入。不要问密码是什么。等开发板显示新的内容后再继续。']] },
  SERIAL_TEXT_REFUSED: { zh: ['只能发送一行可见字符，最多 500 个。', ['一次发送一行。按键用 key，例如 enter 或 ctrl_c。']] },
  SERIAL_SEND_TOO_FAST: { zh: ['一分钟内发送得太多。', ['等一分钟。想一想哪一条命令最有用。']] },
  SERIAL_SEND_FAILED: { zh: ['没有发送出去，或只发送了一部分。适配器可能已经断开。', ['用 read_serial 看开发板现在的状态，再决定下一步。']] },
  SERIAL_READ_REFUSED: { zh: ['使用者没有允许你读取启动日志。', ['尊重这个决定，不要再问。可以请使用者自己看“启动日志”页面，说说“开发板现在的位置”那一行写了什么。']] },
  FAILED: { zh: ['失败了，应用不知道原因。', ['如实说不知道原因，请使用者在应用里点“报告问题”。']] },
} satisfies Record<string, Entry>;

export type ErrorCode = keyof typeof CODES;
export const ERROR_CODES = Object.keys(CODES) as ErrorCode[];
export const isErrorCode = (x: unknown): x is ErrorCode => typeof x === 'string' && Object.hasOwn(CODES, x);

export function explain(code: ErrorCode, lang: Lang): { code: ErrorCode; meaning: string; next_steps: string[] } {
  const en = texts.errors[code];
  const [meaning, next_steps] = lang === 'zh-CN' ? CODES[code].zh : [en.meaning, en.next_steps];
  return { code, meaning, next_steps: [...next_steps] };
}

/** The code of an engine message, by the message itself first, then by its detail; FAILED when none is known. */
export function codeOf(message: string, detail = ''): ErrorCode {
  for (const text of [message, detail]) {
    if (!text) continue;
    for (const code of ERROR_CODES) if ((CODES[code] as Entry).match?.test(text)) return code;
  }
  return 'FAILED';
}

// The texts of the group "More boards" (woa/more-boards.ts), as messages.ts, which takes them in. The boards differ in
// their name, chip and storage only, so they share the words; the English of the steps and of the firmware choices is in
// woa/boards.ts.
import type { Dict, Lang } from '../shared/i18n';
import { MORE_BOARD_LIST } from '../woa/more-boards';

const d = (en: string, zh: string): Record<Lang, string> => ({ en, 'zh-CN': zh });

const each: Dict = {
  'board.maskrom.ID': d('MaskROM: a button or two pads; the maker\'s page shows them.', 'MaskROM：按键或两个焊盘，位置见板子厂商的说明。'),
  'maskrom.ID.1': d('', '断开电源，取出 SD 卡，把开发板用来刷机的 USB 口接到这台电脑。是哪个口，见板子厂商的说明。'),
  'maskrom.ID.2': d('', '按住 MaskROM 按键，或短接板子的 MaskROM 焊盘，再上电。大约三秒后松开。'),
  'maskrom.ID.note': d('', '请只连接这一块板子：电脑只认得芯片，认不出是哪块板子。如果板子没有反应，断电后重试：到这一步还没有写入任何内容。'),
  's.ready.cable.ID': d('You need a USB data cable that fits the port the board is flashed through. The maker\'s page says which one it is.', '需要一根数据线，接到开发板用来刷机的 USB 口。是哪个口，见板子厂商的说明。'),
  's.ready.ID.1': d('Unplug the power, take the SD card out and connect the board to this computer. Connect only this board.', '断开电源，取出 SD 卡，把开发板接到这台电脑。只连接这一块板子。'),
  's.ready.ID.2': d('Hold the MaskROM button, or short the MaskROM pads, power the board on, and let go after about three seconds.', '按住 MaskROM 按键，或短接 MaskROM 焊盘，再上电，大约三秒后松开。'),
  'fw.ID.uefi.note': d('', '用于第一次安装，或者想从头开始的 eMMC。如果板子的 SPI 闪存里有引导程序，它会先于 eMMC 启动。'),
  'fw.ID.uefi.erases': d('', '分区表和固件（大约 eMMC 开头 7 MiB）会被替换。eMMC 上的系统会丢失，包括出厂系统、Armbian 或 Windows。映像之后的已保存 UEFI 设置不会写入。写入前会把开头 16 MiB 保存到这台电脑。'),
  'fw.ID.uefi.done': d('', '开发板重启，从 eMMC 进入 UEFI。'),
  'fw.ID.uefi-keep.label': d('UEFI firmware, keep the partition table', 'UEFI 固件，保留分区表'),
  'fw.ID.uefi-keep.note': d('', '用于已经有这个固件的 eMMC，有没有装系统都可以。只写固件。'),
  'fw.ID.uefi-keep.erases': d('', '从第 34 扇区到映像末尾重写固件。分区表、eMMC 上的系统和已保存的 UEFI 设置都保留。只用于之前用完整映像写过的 eMMC。'),
  'fw.ID.uefi-keep.done': d('', '开发板重启并进入新固件。'),
};
export const MORE_BOARD_MESSAGES: Dict = {
  'more.title': d('More boards', '更多开发板'),
  'more.text': d('These boards use the same chips and drivers as ours, but we do not have them. Tell us how it went:', '这些开发板的芯片和驱动与我们的相同，但我们手上没有这些板子。欢迎告诉我们结果：'),
  'more.report': d('Report on a board', '反馈使用结果'),
  'more.media.both': d('UEFI firmware onto the eMMC or an SD card', '把 UEFI 固件写到 eMMC 或 SD 卡'),
  'more.media.emmc': d('UEFI firmware onto the eMMC', '把 UEFI 固件写到 eMMC'),
  'more.media.sd': d('UEFI firmware onto an SD card', '把 UEFI 固件写到 SD 卡'),
  'task.more': d('The app writes the UEFI firmware of the {board}. What comes after it is on GitHub:', '应用可以写入 {board} 的 UEFI 固件。之后的步骤请看 GitHub：'),
  'more.windows': d('Install Windows and the drivers', '安装 Windows 和驱动'),
  'more.windows.url': d('https://github.com/gahingwoo/woa-rockchip/blob/main/README.md#which-boards', 'https://github.com/gahingwoo/woa-rockchip/blob/main/README.zh-CN.md#支持哪些板子'),
  'more.windows.on': d('The app writes the UEFI firmware of the {board} and installs Windows 11 24H2 or later on it. Onto the eMMC: write "UEFI firmware, whole image" first. Onto an NVMe drive: the board has to start with this firmware already, from its SPI flash or its eMMC. More on GitHub:', '应用可以写入 {board} 的 UEFI 固件，并安装 Windows 11 24H2 或更新版本。装到 eMMC：先写入“UEFI 固件，完整映像”。装到 NVMe 硬盘：板子要能从 SPI 闪存或 eMMC 启动这个固件。更多说明请看 GitHub：'),
  'more.windows.drive': d('The app writes the UEFI firmware of the {board} and installs Windows 11 24H2 or later onto an NVMe drive in it. For Windows the board has to start with this firmware already, from its SPI flash or its eMMC. More on GitHub:', '应用可以写入 {board} 的 UEFI 固件，并把 Windows 11 24H2 或更新版本装到板子上的 NVMe 硬盘。安装 Windows 前，板子要能从 SPI 闪存或 eMMC 启动这个固件。更多说明请看 GitHub：'),
  'drivers.short.more': d('storage, GPU, video decoder, NPU, USB', '存储、USB、GPU、NPU、视频解码器'),
  'drivers.kind.all.more': d('storage (eMMC, SD), Ethernet, the GPU, the video decoder, the NPU, GPIO, I2C and DMA', '存储（eMMC、SD）、以太网、GPU、视频解码器、NPU、GPIO、I2C 和 DMA'),
  'review.drive.written.more': d('{project} {tag}, {file}, from the start of the drive', '{project} {tag}，{file}，从磁盘开头写入'),
  's.ready.drive.card.uefi': d('Put the SD card for the firmware in a card reader of this computer. Everything on it is erased.', '把用来写固件的 SD 卡插到这台电脑的读卡器里。卡上的内容会全部清除。'),
  'sd.boot.flash-empty.title': d('When the {board} starts the card', '{board} 什么时候从卡启动'),
  'sd.boot.flash-empty.uefi': d('The {board} starts the card only while there is no boot loader on its eMMC or in its SPI flash: these come first.', '{board} 只有在 eMMC 和 SPI 闪存里都没有引导程序时才会从这张卡启动：它们排在卡前面。'),
  'next.drive.flash-empty': d('Put the card into the {board} and power it on. It starts the card only while there is no boot loader on its eMMC or in its SPI flash.', '把卡插到 {board} 上并通电。只有 eMMC 和 SPI 闪存里都没有引导程序时它才会从卡启动。'),
  ...Object.fromEntries(MORE_BOARD_LIST.flatMap((b) => Object.entries(each).map(([k, v]) => [k.replace('ID', b.id), v]))),
};

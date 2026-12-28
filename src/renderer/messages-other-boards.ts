// The texts of the boards the app does not know (woa/boards.ts OTHER_BOARDS), as messages.ts, which takes them in. The
// three differ in their chip only, so they share the words.
import type { Dict, Lang } from '../shared/i18n';

const d = (en: string, zh: string): Record<Lang, string> => ({ en, 'zh-CN': zh });

const each: Dict = {
  'maskrom.ID.1': d('', '断开电源，把开发板用来刷机的 USB 口接到这台电脑。是哪个口，见板子厂商的说明。'),
  'maskrom.ID.2': d('', '按住 MaskROM 按键，或短接板子的 MaskROM 焊盘，再上电。大约三秒后松开。'),
  'maskrom.ID.note': d('', '应用只认芯片，不认是哪块板子。请只连接要写入的那一块。如果板子没有反应，断电后重试：到这一步还没有写入任何内容。'),
  's.ready.ID.1': d('Unplug the power and connect the USB port the board is flashed through to this computer.', '断开电源，把开发板用来刷机的 USB 口接到这台电脑。'),
  's.ready.ID.2': d('Hold the MaskROM button, or short the MaskROM pads, power the board on, and let go after about three seconds.', '按住 MaskROM 按键，或短接 MaskROM 焊盘，再上电，大约三秒后松开。'),
  'restore.factory.ID': d('Take the update.img of your very board from its maker. The app can only check that it is for this chip.', '请从板子厂商那里下载这块板子的 update.img。应用只能检查它是不是给这颗芯片的。'),
};
export const OTHER_BOARD_MESSAGES: Dict = {
  'board.other': d('Boards that are not in the list', '列表里没有的板子'),
  'board.desc.other': d('Read, back up and write its partitions or your own image, or write the maker\'s update.img. The app does not know the board, only its chip.', '读取、备份和写入分区或自己的映像，或刷入厂商的 update.img。应用不认识这块板子，只认芯片。'),
  'task.other': d('The app knows only the chip, {soc}, not the board. Connect only the one you want to write, and back up what you need first.', '应用只认芯片（{soc}），不认是哪块板子。请只连接要写入的那一块，并先备份需要的内容。'),
  ...Object.fromEntries(['other-rk3576', 'other-rk3588', 'other-rk356x'].flatMap((id) => Object.entries(each).map(([k, v]) => [k.replace('ID', id), v]))),
};

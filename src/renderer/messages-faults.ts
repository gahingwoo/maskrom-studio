// What the app says after something went wrong in the middle of a job, in Chinese (messages.ts takes it in).
import type { Lang } from '../shared/i18n';

const d = (en: string, zh: string): Record<Lang, string> => ({ en, 'zh-CN': zh });

export const FAULT_PATTERNS: Array<[RegExp, Record<Lang, string>]> = [
  [/^The board was disconnected\. Nothing was written\./, d('', '开发板已断开。没有写入任何内容。')],
  [/^The board was disconnected\. Everything was written, but not all of it was checked/, d('', '开发板已断开。内容已全部写入，但没有检查完：请重新执行同样的写入。')],
  [/^The board is connected, but another program or a virtual machine is using it\./, d('', '开发板已连接，但正被另一个程序或虚拟机占用。请关闭那个程序，然后重试。没有写入任何内容。')],
  [/^The drive was disconnected while it was written/, d('', '写入过程中这块盘断开了，因此只写了一部分。请重新接上，在列表里重新选择，再写一次。')],
  [/^Writing failed\.$/, d('', '写入失败。请重试；如果再次失败，请换一张卡或一块盘。')],
  [/^Writing stopped with an error\.$/, d('', '写入因错误停止。请重试。')],
];

// What the steps say that is new with the one job (steps/).
import type { Dict } from '../shared/i18n';

const d = (en: string, zh: string) => ({ en, 'zh-CN': zh });

export const JOB_MESSAGES: Dict = {
  'hidden.title': d('Chosen in Advanced mode, and still in force', '在高级模式中选过、现在仍然有效的选项'),
  'hidden.back': d('Use the recommended ones', '改用推荐选项'),
  'hidden.show': d('Show them in Advanced mode', '在高级模式中查看'),
  'hidden.task': d('What to write is a choice of Advanced mode', '写入内容是高级模式中的选项'),
  'hidden.here': d('The board this app runs on is written', '写入运行本应用的这块开发板'),
  'hidden.place': d('Where it is written', '写入位置'),
  'hidden.method': d('Windows is built on this computer', '在本电脑上生成 Windows'),
  'hidden.account': d('Your account for Windows', '你为 Windows 设置的账户'),
  'hidden.ssh': d('The SSH server is off', 'SSH 服务器已关闭'),
  'hidden.ssh-key': d('Your SSH key', '你的 SSH 密钥'),
  'hidden.layout': d('The sizes of the partitions', '分区大小'),
  'hidden.trim': d('What is trimmed from Windows', 'Windows 精简项目'),
  'hidden.drivers': d('Your folder of extra drivers', '你添加的驱动文件夹'),
  'hidden.driver-release': d('Drivers from another release', '来自其他版本的驱动'),
  'hidden.optional-drivers': d('Optional drivers', '可选驱动'),
  'hidden.picker-time': d('How long the list of systems shows at boot', '开机时系统列表的显示时间'),
  'hidden.fresh-firmware': d('The firmware on the board is kept, not written', '保留开发板上的固件，不写入'),
  'hidden.fresh-settings': d('The saved UEFI settings are reset', '重置已保存的 UEFI 设置'),
  'hidden.keep-settings': d('The update resets the UEFI settings', '更新时重置 UEFI 设置'),
  'hidden.settings': d('UEFI settings you changed', '你改过的 UEFI 设置'),
  'hidden.upgrade-file': d('The firmware comes from your file', '固件来自你选的文件'),
};

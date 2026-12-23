// Does the app run in a virtual machine? There the board has to be handed
// over once more when it changes from MaskROM to a USB disk: it is a new
// device then, and the host computer takes it. Only asked for the words the
// person sees, so an unknown machine is an ordinary computer.

import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';

const NAMES = /parallels|vmware|virtualbox|innotek|qemu|kvm|virtual machine|bochs|xen|utm/i;

export const namesVirtualMachine = (text: string): boolean => NAMES.test(text);

const run = (cmd: string, args: string[]) => new Promise<string>((resolve) => {
  execFile(cmd, args, { timeout: 5000, windowsHide: true }, (e, out) => resolve(e ? '' : String(out)));
});
const read = (path: string) => { try { return readFileSync(path, 'utf8'); } catch { return ''; } };

export async function inVirtualMachine(platform: string = process.platform): Promise<boolean> {
  if (platform === 'linux') return namesVirtualMachine(['sys_vendor', 'product_name'].map((f) => read(`/sys/class/dmi/id/${f}`)).join('\n'));
  if (platform === 'darwin') return (await run('/usr/sbin/sysctl', ['-n', 'kern.hv_vmm_present'])).trim() === '1';
  if (platform !== 'win32') return false;
  const bios = 'HKLM\\HARDWARE\\DESCRIPTION\\System\\BIOS';
  return namesVirtualMachine((await Promise.all(['SystemManufacturer', 'SystemProductName'].map((v) => run('reg', ['query', bios, '/v', v])))).join('\n'));
}

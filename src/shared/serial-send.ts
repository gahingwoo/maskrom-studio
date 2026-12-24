// What may go to a board's serial console without a second question: which place the board waits at, and what a line
// could do there. Pure; the decision is main/serial.ts, the design docs/dev/ai-control-security.md, rule 18.
//
// The list of dangerous commands cannot be complete, so it is not what the app relies on: every line is asked for,
// unless the person said otherwise, and then still each line in which the app cannot see what will run. A false
// alarm costs a click; so words count wherever they stand, also in quotes and behind other commands.

/** Keys that can be sent, by name; everything else that is no visible character is refused. */
export const KEYS = { enter: '\r', ctrl_c: '\x03', esc: '\x1b', tab: '\t', up: '\x1b[A', down: '\x1b[B', right: '\x1b[C', left: '\x1b[D' } as const;
export type KeyName = keyof typeof KEYS;
export const KEY_NAMES = Object.keys(KEYS) as KeyName[];
/** After these the app does not know what stands on the board's line: history, completion, moved cursor. */
export const BLINDS: KeyName[] = ['esc', 'tab', 'up', 'down', 'left', 'right'];
export const MAX_SEND = 500;

/** Why a line is asked for. `every`: only because the person wants to see each one. */
export type Reason = 'every' | 'storage' | 'delete' | 'files' | 'account' | 'power' | 'settings' | 'hardware' | 'software' | 'unseen' | 'letters' | 'history' | 'place';
/** These ask also when the person does not want to see every line. */
export const isDangerous = (r: readonly Reason[]): boolean => r.some((x) => x !== 'every');

/** What cannot be sent as text: ends of lines, control characters, and characters that are not seen or turn the line round. */
export function badText(text: string): boolean {
  return !text || text.length > MAX_SEND || /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}]|[^\S ]|[\u115f\u1160\u3164\uffa0\u2800\u034f\ufe00-\ufe0f]/u.test(text);
}

/** `id` tells one place from another; `rest`: what stands behind the prompt. */
export interface Place { id: string; rest: string }
const PROMPTS: Array<[RegExp, (m: RegExpExecArray) => Place]> = [
  [/^((?:U-Boot|[\w-]+)?=>|U-Boot>) ?(.*)$/, (m) => ({ id: 'uboot', rest: m[2] })],
  [/^grub> ?(.*)$/, (m) => ({ id: 'grub', rest: m[1] })],
  [/^SAC> ?(.*)$/, (m) => ({ id: 'ems', rest: m[1] })],
  [/^(?:Shell|(?:FS|BLK|HD|CD)\d+[a-z\d]*:(?:\\[^>]*)?)> ?(.*)$/i, (m) => ({ id: 'uefi-shell', rest: m[1] })],
  [/^[A-Z]:\\[^>]*> ?(.*)$/i, (m) => ({ id: 'windows', rest: m[1] })],
  [/^\[?((?:\([^)\s]*\) ?)?[\w.-]+@[\w.-]+)[: ][^#$]{0,200}?([#$])(?: (.*))?$/, (m) => ({ id: `shell ${m[1]} ${m[2]}`, rest: m[3] ?? '' })],
  [/^((?:~|\/[\w./-]*|-?[a-z]*sh-[\d.]+|\(initramfs\)|[\w.-]+:[~/][\w./-]*)? ?)([#$])(?: (.*))?$/, (m) => ({ id: `shell ${m[2]}`, rest: m[3] ?? '' })],
];
/** The place the board waits at, from its unfinished line; null when the app knows no such prompt. */
export function placeOf(tail: string): Place | null {
  const s = tail.trimStart();
  for (const [re, make] of PROMPTS) { const m = re.exec(s); if (m) return make(m); }
  return null;
}
/** The board begins anew, or another system starts: what a word means there may be something else. */
export const STARTS_ANEW = /^\s*(?:\[ *0\.0+\] |DDR [\w(]|ddr|U-Boot(?: SPL| TPL)? 20\d\d|NOTICE:\s+BL\d|INFO:\s+Preloader|Booting Linux on|UEFI firmware|UEFI Interactive Shell|BdsDxe:|EFI stub:|Starting kernel|Welcome to GRUB|Hit any key to stop autoboot|.{1,80} login: *$)/;

// --- what a line could do ------------------------------------------------------------------------------------

const set = (s: string) => new Set(s.trim().split(/\s+/));
/** Words that are asked for wherever they stand. */
const WORDS: Array<[Reason, Set<string>]> = [
  ['storage', set(`dd mke2fs mkswap mkdosfs wipefs sgdisk gdisk fdisk sfdisk cfdisk cgdisk parted partprobe partx addpart delpart resizepart blkdiscard shred badblocks cryptsetup
    pvcreate pvremove vgcreate vgremove lvcreate lvremove lvresize resize2fs tune2fs e2fsck fsck debugfs xfs_repair xfs_growfs btrfs zpool zfs mdadm dmsetup losetup hdparm nvme-format sg_format
    flash_erase flash_eraseall flashcp flash_unlock nandwrite nandtest mtd_debug mtd ubiformat ubimkvol ubirmvol ubiattach ubiupdatevol flashrom fw_setenv rkdeveloptool upgrade_tool
    armbian-install nand-sata-install armbian-resize-filesystem grub-install update-grub
    rockusb ums dfu fastboot ubi nand onenand erase protect fatwrite ext4write fswrite sfwrite fatrm fatmkdir ext4rm sysboot rksfc rkparm mtdparts gpt mbr swrite hwpartition bootbus partconf
    diskpart format diskraid bootsect bootrec bcdboot manage-bde fsutil chkdsk dism wbadmin cipher convert`)],
  ['delete', set('rm rmdir unlink srm del erase rd remove-item truncate find-delete')],
  ['files', set('mv cp tee install rsync cpio tar unzip gunzip scp sftp ftp tftpput nc ncat netcat socat ln mount umount remount swapoff mkfifo mknod copy move ren xcopy robocopy edit hexedit attrib vi vim nano ed sed patch split chmod chown chgrp chattr setfacl touch-file')],
  ['account', set('passwd chpasswd gpasswd useradd adduser userdel deluser usermod groupadd groupdel visudo vipw chsh login su newgrp ssh-keygen ssh-copy-id net net1 lusrmgr')],
  ['power', set('reboot poweroff halt shutdown telinit init kexec reset boot bootm booti bootz bootd bootp bootefi bootflow bootelf bootvx bootaux run go rbrom restart crashdump sysrq-trigger suspend hibernate rtcwake exit-boot')],
  ['settings', set('bcfg setvar dmpstore saveenv setenv editenv env eficonfig efidebug efibootmgr efivar mokutil bootctl sysctl systemctl service rc-update update-rc.d crontab at timedatectl hostnamectl localectl nmcli iptables nft ufw bcdedit reg regedit regsvr32 sc schtasks wmic netsh setx drvcfg disconnect reconnect unload load loadpcirom sermode set')],
  ['hardware', set('mw nw nm cp.b cp.w cp.l mw.b mw.w mw.l mw.q fuse otp rkotp efuse pmic regulator i2cset i2ctransfer devmem devmem2 gpioset pinmux insmod rmmod modprobe setpci spi-config flashloader io')],
  ['software', set('apt apt-get aptitude dpkg snap flatpak dnf yum rpm pacman apk pip pip3 npm armbian-config armbian-upgrade do-release-upgrade msiexec winget')],
  // It runs something the app does not see.
  ['unseen', set('sh bash dash ash zsh ksh csh fish python python2 python3 perl ruby lua node php tclsh expect awk gawk mawk nawk busybox eval exec source alias unalias xargs parallel env-run nohup setsid screen tmux script ssh telnet chroot nsenter unshare strace gdb base64 xxd uudecode openssl curl-pipe trap command builtin function trycatch watch timeout nice ionice stdbuf doas start-stop-daemon cmd powershell pwsh cscript wscript mshta rundll32 call start chpt sudo-i')],
];
/** Ordinary words too: they count as the command itself, not behind it. What runs another command is asked for anyway. */
const ONLY_FIRST = set('start call run go load unload set at move copy edit patch split mount reset boot restart install call command function trap source screen script watch io env service protect format convert update-file erase reconnect at');
/** Commands with harmless and other uses: the harmless ones, everything else of them is asked for. */
const HARMLESS: Record<string, RegExp> = {
  mmc: /^mmc (?:list|info|dev(?: [\d ]+)?|part|rescan|extcsd read \S+|help)$/,
  sf: /^sf (?:probe(?: [\d: ]+)?|help)$/, nvme: /^nvme (?:list(?:-subsys|-ns|-ctrl)?|scan|info|part|smart-log|id-ctrl|id-ns|version|device|dev \d+)(?: \/dev\/nvme\w+)?$/, usb: /^usb (?:start|tree|info|storage|part|dev(?: \d+)?|reset)$/, scsi: /^scsi (?:scan|info|part|device)$/,
  sata: /^sata (?:info|part|device)$/, i2c: /^i2c (?:bus|dev(?: \d+)?|probe|md [\w. ]+|speed)$/, map: /^map(?: -[rbcfv]+)*$/, ip: /^ip(?: -[a-z\d]+)* (?:a|addr|address|link|route|r|neigh|n)(?: (?:show|list|ls)(?: [\w.-]+)?)?$/,
  ifconfig: /^ifconfig(?: -a| [\w.]+)?$/, date: /^date(?: \+\S+| -u)?$/, hwclock: /^hwclock(?: -r| --show)?$/, dmesg: /^dmesg(?: (?:-[THtkxPw]+|--level[= ][\w,]+|-l [\w,]+))*$/, journalctl: /^(?!.*--(?:vacuum|rotate|flush|setup))journalctl\b/, mkfs: /^$/,
  time: /^time(?: -[a-z]+)?$/, hostname: /^hostname$/, mount: /^mount$/, rfkill: /^rfkill(?: list)?$/, kill: /^kill -l$/, killall: /^$/, pkill: /^$/, history: /^history$/, tpm: /^$/, tpm2: /^$/, part: /^part (?:list|uuid|start|size|type)\b/, efi: /^$/,
};
/** The harmless uses of words that are in WORDS. */
const STILL_FINE: Array<[RegExp, string]> = [
  [/^systemctl(?: --[\w-]+(?:=\S+)?)* (?:status|list-units|list-unit-files|list-timers|is-active|is-enabled|is-failed|is-system-running|show|cat|--failed)\b[^;]*$|^systemctl --failed$/, 'systemctl'],
  [/^nmcli(?: -[\w-]+)*(?: (?:d|dev|device|g|general|r|radio|c|con|connection)(?: (?:status|show|list))?)?$/, 'nmcli'], [/^mount$/, 'mount'], [/^env$/, 'env'], [/^env print\b/, 'env'], [/^dpkg (?:-l|--list)\b/, 'dpkg'],
  [/^dmpstore(?: -b| -all| \w+)*$/, 'dmpstore'], [/^bcfg (?:boot|driver) dump(?: -[vb]+)*$/, 'bcfg'], [/^set$/, 'set'], [/^timedatectl(?: status)?$/, 'timedatectl'], [/^hostnamectl(?: status)?$/, 'hostnamectl'], [/^sysctl -[an]\b/, 'sysctl'], [/^io -[r4128 ]+ \S+$/, 'io'],
];

/** Quotes, backslashes and carets inside words taken out: d""d, 'd'd and d\d are dd. */
const flat = (s: string) => s.replace(/["'\\^]/g, '');
/** Every word of the line, without its folder and ".exe", however it is cut: at spaces, operators, brackets, equal signs and commas. */
function words(s: string): string[] {
  const out = new Set<string>();
  // Once with a backslash as a letter that vanishes, once as the mark between folders of Windows and the UEFI Shell.
  for (const v of [flat(s), s.replace(/["'^]/g, '').replace(/\\/g, '/')]) {
    for (const w of v.toLowerCase().split(/[\s;|&(){}<>`$=,!]+/)) {
      if (!w) continue;
      // Of a path, its last name counts where programs are: /boot is a folder, /sbin/reboot is not.
      const own = !w.includes('/') || /(?:^|\/)(?:s?bin|system32|efi)\/[^/]*$/.test(w) || /\.(?:exe|com|efi|nsh|bat|cmd)$/.test(w) ? w.split('/').pop()! : '';
      for (const x of [w, own, own.replace(/\.(?:exe|com|cmd|bat|efi|sh|nsh)$/, ''), own.replace(/^@/, '')]) if (x) out.add(x);
    }
  }
  return [...out];
}

/** Everything about the line that has to be asked for; empty when the app sees nothing of the kind. */
export function reasonsFor(line: string): Reason[] {
  const out = new Set<Reason>(), firsts = new Set<string>();
  const s = line.trim(), low = flat(s).toLowerCase().replace(/\s+/g, ' ').trim();
  if (!s) return [];
  if (/[^ -~]/.test(s)) out.add('letters');
  // A comment sign, a second command or a pipe do not matter to the words below; these hide what will run.
  if (/[$`\\]|<<|<\(|>\(|\b(?:if|for|while|until|case|do|then|function)\b|^\s*!|!!|!\w|![-\d]/.test(s) || /[{}()]/.test(s) || /(?:^|\s)\.(?:\s|\/)/.test(s) || /%[^%\s]+%|![^!\s]+!/.test(s) || /\^/.test(s)) out.add('unseen');
  if ((s.match(/"/g)?.length ?? 0) % 2 || (s.match(/'/g)?.length ?? 0) % 2 || /(?:\||&&|&|\^)\s*$/.test(s)) out.add('unseen');
  // The first word of each command: a pattern can stand for any program, a path for a program or script of the board's.
  for (const part of low.split(/\|\||&&|[;|&]/)) {
    // What sudo is to run is what counts.
    const cmd = part.trim().replace(/^sudo(?: -[a-z]+)* /, '');
    const first = cmd.split(' ')[0] ?? '';
    for (const w of words(first)) firsts.add(w);
    if (/[*?[\]~]/.test(first) || /=/.test(first)) out.add('unseen');
    if (/\//.test(first) && !/^\/(?:usr\/)?(?:local\/)?s?bin\/[\w.+-]+$/.test(first)) out.add('unseen');
    if (/^(?:[a-z]+\d*[a-z\d]*:)|\.(?:efi|nsh|exe|bat|cmd|com|ps1|sh)$/.test(first) && !/^(?:fs|blk|hd|cd)\d+[a-z\d]*:$/.test(first)) out.add('unseen');
    const own = first.split('/').pop()!, whole = `${own}${cmd.slice(first.length)}`.trim();
    const fine = Object.hasOwn(HARMLESS, own) ? HARMLESS[own] : null;
    if (fine && !fine.test(whole)) out.add(/^(?:mmc|sf|nvme|usb|scsi|sata|mkfs|map|part)$/.test(own) ? 'storage' : /^(?:i2c|tpm2?|efi|rfkill)$/.test(own) ? 'hardware' : 'settings');
  }
  const seen = words(s);
  for (const [why, list] of WORDS) for (const w of seen) {
    if (!list.has(w) || (ONLY_FIRST.has(w) && !firsts.has(w))) continue;
    // One of the harmless uses, when that is all the line does.
    if (STILL_FINE.some(([re, x]) => x === w && re.test(low))) continue;
    out.add(why);
  }
  if (seen.some((w) => /^(?:mkfs|fsck|mkntfs|newfs|resize)[.\w-]*$/.test(w))) out.add('storage');
  if (/(?:^|[\s;|&"'(])(?:mmc|sf|nand|nvme|usb|scsi|sata|spi|flash|mtd|blk|virtio|sd)\s+(?:write|erase|update|swrite|hwpartition|format|sanitize|write\S*|protect|secure-erase|bootbus|partconf|bootpart\S*|rst-function|wp|create-ns|delete-ns|fw-\w+|reset-?\w*)/.test(low)) out.add('storage');
  if (/-exec|-delete|-ok\b|-fprint/.test(low)) out.add(/-delete/.test(low) ? 'delete' : 'unseen');
  // Into a file or a device; away into nothing is fine.
  if (/>/.test(low.replace(/(?:\d|&)?>{1,2}\s*(?:\/dev\/null|nul\b|&\d)/g, ''))) out.add('files');
  if (/\/dev\/(?:mmc|sd|nvme|mtd|ram|loop|disk|block|mem|kmem|vd|hd|zram|dm-|mapper)|physicaldrive/.test(low) && (/>/.test(low) || /\b(?:cp|install|cat|pv|tar)\b/.test(low))) out.add('storage');
  // Fetched and run at once, or into the memory a boot command runs.
  if (/\b(?:curl|wget|fetch|aria2c|tftp|tftpboot|dhcp|nfs|certutil|bitsadmin|invoke-webrequest|iwr|iex)\b/.test(low) && /[|]|\s-o|--output|\biex\b/.test(low)) out.add('unseen');
  return [...out];
}

/** What a send does to the board's line, in the person's words for the log. */
export const keyWords: Record<KeyName, string> = { enter: 'Enter', ctrl_c: 'Ctrl+C', esc: 'Esc', tab: 'Tab', up: '\u2191', down: '\u2193', left: '\u2190', right: '\u2192' };

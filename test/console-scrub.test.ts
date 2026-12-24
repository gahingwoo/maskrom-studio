// What is taken out of a board's console before anybody but the person reads it (shared/console-scrub.ts). All names, keys and numbers here are made up.
import { describe, expect, it } from 'vitest';
import { asSeen, ConsoleScrub, MAX_LINE, MAX_PIECES, scrubLines } from '../src/shared/console-scrub';
import { scrub } from '../src/shared/report';

const who = { home: '/home/ann', user: 'ann' };
const all = (text: string) => { const c = new ConsoleScrub(who); return [...c.push(text), ...c.end()].join('\n'); };

/** [where it comes from, the text, what may not be left of it] */
const SECRETS: Array<[string, string, string[]]> = [
  // Typed commands
  ['Wi-Fi profile of Windows', '\t\t\t\t<keyType>passPhrase</keyType>\n\t\t\t\t<protected>false</protected>\n\t\t\t\t<keyMaterial>correct horse 42</keyMaterial>', ['correct', 'horse 42']],
  ['nmcli without --', 'root@board:~# nmcli dev wifi connect HomeNet password 12345678', ['HomeNet', '12345678']],
  ['nmcli, short words and quotes', "$ sudo nmcli d w c 'Home Net 5' password 'pass word,1' hidden yes ifname wlan0", ['Home', 'Net 5', 'pass word', 'word,1']],
  ['nmcli, options with a value', 'nmcli -w 30 device wifi connect "HomeNet" password hunter22', ['HomeNet', 'hunter22']],
  ['nmcli con add', 'nmcli con add type wifi ifname wlan0 con-name home ssid HomeNet wifi-sec.key-mgmt wpa-psk wifi-sec.psk hunter22', ['HomeNet', 'hunter22']],
  ['nmcli con modify', 'nmcli connection modify HomeNet 802-11-wireless-security.psk hunter22', ['HomeNet', 'hunter22']],
  ['nmcli over two lines', 'nmcli dev wifi connect HomeNet \\\n> password hunter22', ['HomeNet', 'hunter22']],
  ['nmcli hotspot', 'nmcli dev wifi hotspot ssid HomeNet password hunter22', ['HomeNet', 'hunter22']],
  ['wpa_passphrase', 'wpa_passphrase HomeNet hunter22 > /etc/wpa_supplicant.conf', ['HomeNet', 'hunter22']],
  ['wpa_cli', 'wpa_cli -i wlan0 set_network 0 psk \'"hunter22"\'', ['hunter22']],
  ['iwctl', 'iwctl --passphrase hunter22 station wlan0 connect HomeNet', ['hunter22', 'HomeNet']],
  ['iw', 'iw dev wlan0 connect HomeNet key 0:hunter2222222', ['HomeNet', 'hunter22']],
  ['iwconfig', 'iwconfig wlan0 essid HomeNet key s:hunter22', ['HomeNet', 'hunter22']],
  ['chpasswd', "echo 'bob:hunter22' | chpasswd", ['bob', 'hunter22']],
  ['sudo -S', 'echo hunter22 | sudo -S dmesg', ['hunter22']],
  ['sshpass', 'sshpass -p hunter22 ssh bob@board', ['hunter22']],
  ['curl', 'curl -s -u bob:hunter22 https://example.com/x', ['hunter22']],
  ['an address with a password', 'git clone https://bob:hunter22@git.example.com/x.git', ['hunter22']],
  ['net user', 'C:\\>net user bob hunter22 /add', ['hunter22']],
  ['netsh', 'netsh wlan show profile name=HomeNet key=clear', ['HomeNet']],
  ['a variable', 'export API_TOKEN=abc123def', ['abc123def']],
  ['corrected with Backspace', 'nmcli dev wifi connect HomeNet passwr\b \bord hunter2\b2', ['HomeNet', 'hunter']],
  ['a password corrected', 'psk=hunx\b \bter22', ['hun', 'ter22']],
  ['a window that is full (bash)', 'nmcli dev wifi connect HomeNet passw \rord hunter22', ['HomeNet', 'hunter22']],
  ['a window that is full (zsh)', 'wpa_psk=hunt \r\x1b[K\x1b[Ke\rer22xyz', ['hunt', 'er22xyz']],
  ['colours in the word', 'pass\x1b[1mword\x1b[0m: hunter22', ['hunter22']],
  ['hidden characters in the word', 'pass\u200bword: hunter22', ['hunter22']],
  ['su', 'root@board:~# su - robert -c id\nrobert is here', ['robert']],
  // U-Boot
  ['printenv', 'wifi_ssid=Home Net\nwifi_psk=hunter22\nethaddr=0a:1b:2c:3d:4e:5f\nserial#=ab12cd34ef56\ncpuid#=544d4e304b0000000000000012345678', ['Home Net', 'hunter22', '0a:1b', '4e:5f', 'ab12cd', '12345678']],
  ['setenv', '=> setenv wifi_password hunter 22', ['hunter', '22']],
  ['bootargs', 'bootargs=console=ttyS0,1500000 wifi.ssid=HomeNet wifi.psk=hunter22 androidboot.serialno=AB12CD34 rw', ['HomeNet', 'hunter22', 'AB12CD34']],
  // Logins
  ['the line after Password:', 'Password: \r\nhunter22\r\nLast login: Tue Dec', ['hunter22']],
  ['the line after Password:, nothing between', 'Password:\nhunter22', ['hunter22']],
  ['on the same line', 'Password: hunter 22', ['hunter', '22']],
  ['a kernel line between', 'Password: [   33.120000] usb 1-1: new device\nhunter22', ['hunter22']],
  ['a password at login:', 'taishanpi login: hunter22', ['hunter22']],
  ['a password at login: in two parts', 'taishanpi login: hun[   33.120000] usb 1-1: new device\nter22', ['hun[', 'ter22']],
  ['login\'s own report', "login[812]: FAILED LOGIN (1) on '/dev/ttyFIQ0' FOR 'hunter22', Authentication failure", ['hunter22']],
  ['pam', 'login[812]: pam_unix(login:auth): authentication failure; logname=bob uid=0 euid=0 tty=ttyS0 ruser=bob rhost=  user=robert', ['bob', 'robert']],
  ['audit', 'audit: type=1112 msg=audit(1.2:3): pid=1 acct="hunter22" exe="/usr/bin/login" res=failed', ['hunter22']],
  ['sshd', 'sshd[1]: Failed password for invalid user hunter22 from 203.0.113.9 port 22 ssh2', ['hunter22', '203.0']],
  ['sudo', '[sudo] password for robert: hunter22', ['robert', 'hunter22']],
  ['ssh key', "Enter passphrase for key '/home/bob/.ssh/id_ed25519': hunter22", ['bob', 'hunter22']],
  ['LUKS', 'Please enter passphrase for disk sda3 (crypt): hunter22', ['hunter22']],
  ['passwd', 'New password: hunter22\nRetype new password: hunter22', ['hunter22']],
  ['nmcli --ask', 'Password (802-11-wireless-security.psk): hunter22', ['hunter22']],
  ['a shell prompt', 'robert@laptop:~$ ls\nHello Robert', ['obert']],
  // Armbian's first login
  ['Armbian: password', 'Create root password: hunter22', ['hunter22']],
  ['Armbian: user', 'Please provide a username (eg. your first name): robert\nCreate user (robert) password: hunter22\nPlease provide your real name: Robert Miller\nDear Robert Miller, your account robert has been created and is sudo enabled.', ['obert', 'Miller', 'hunter22']],
  ['Armbian: networks', 'Detected wireless networks:\n\n1,HomeNet\n2,Cafe\n\nEnter a number of SSID: 1\nEnter a password for HomeNet: hunter22', ['HomeNet', 'Cafe', 'hunter22']],
  ['a full-screen program', '\x1b[?1049h\x1b[?25l\x1b[8;34HWi-Fi network\x1b[10;17H\x1b[38;5;3m> HomeNet   84%\x1b[11;17H Cafe\n\x1b[12;1Hhunter22\x1b[?25h\x1b[?1049l\r\nready', ['HomeNet', 'Cafe', 'hunter22']],
  ['a curses program', '\x1b[1;24r\x1b[H\x1b[J\x1b[5;5HActivate HomeNet\r\n Password hunter22\r\n', ['HomeNet', 'hunter22']],
  // cloud-init
  ['cloud-init passwords', "Set the following 'random' passwords\nubuntu:Xy7kLmN2pQ\nbob:hunter22\nCloud-init finished", ['Xy7kLmN2pQ', 'hunter22', 'bob']],
  ['cloud-init keys', 'ci-info: | ssh-ed25519 | 3a:4b | - | robert@laptop |', ['robert', 'laptop']],
  ['netplan', 'access-points:\n  "HomeNet":\n    password: |-\n      hunter22', ['HomeNet', 'hunter22']],
  // Wi-Fi
  ['wpa_supplicant', "wlan0: Trying to associate with 0a:1b:2c:3d:4e:5f (SSID='Ann's Net' freq=5180 MHz)", ["Ann", "s Net", '2c:3d']],
  ['wpa_supplicant, refused', 'wlan0: CTRL-EVENT-SSID-TEMP-DISABLED id=0 ssid="My "Big" Net" auth_failures=1 duration=10 reason=WRONG_KEY', ['Big', 'Net']],
  ['wpa_supplicant.conf', 'network={\n\tssid="Home Net"\n\t#psk="hunter 22"\n\tpsk=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef\n}', ['Home', 'hunter', '0123456789abcdef']],
  ['a psk with commas and quotes', 'psk=q1,q2"q3;q4', ['q1', 'q2', 'q3', 'q4']],
  ['an open quote', 'password="hunter 22', ['hunter', '22']],
  ['scan_results', '0a:1b:2c:3d:4e:5f\t5180\t-40\t[WPA2-PSK-CCMP][ESS]\tHome Net', ['Home', '4e:5f']],
  ['NetworkManager', "<info>  [1734.5] device (wlan0): Activation: (wifi) access point 'Home Net' has security, but secrets are required.", ['Home']],
  ['NetworkManager config', "<info>  [1734.5] Config: added 'ssid' value 'Home Net'", ['Home']],
  ['NetworkManager audit', '<info>  [1734.5] audit: op="connection-add-activate" uuid="x" name="Home Net" pid=812 uid=0', ['Home']],
  ['nmcli list', '*  0A:1B:2C:3D:4E:5F  Home Net  Infra  36  270 Mbit/s  74  ***  WPA2', ['Home', '4E:5F']],
  ['nmcli list, old', '*  Home Net  Infra  36  270 Mbit/s  74  ***  WPA2', ['Home']],
  ['nmcli con show', 'Home Net  0f0f0f0f-1111-2222-3333-444444444444  wifi  wlan0', ['Home']],
  ['nmcli dev status', 'wlan0  wifi  connected  Home Net', ['Home']],
  ['nmcli -t', 'board:~# nmcli -t -f SSID,CHAN dev wifi list | head\nHome Net:36:WPA2\nCafe:1:', ['Home', 'Cafe']],
  ['iw link', 'Connected to 0a:1b:2c:3d:4e:5f (on wlan0)\n\tSSID: Home Net', ['Home', '3d:4e']],
  ['a Broadcom driver', '[dhd] wl_cfg80211_connect : Connecting with 0a:1b:2c:3d:4e:5f ssid "Home Net", len (8), channel=36', ['Home', '3d:4e']],
  ['a Realtek driver', 'rtw_set_802_11_connect ssid [Home Net]', ['Home']],
  ['a settings file by name', '/etc/NetworkManager/system-connections/Home Net.nmconnection', ['Home']],
  // Keys and tokens
  ['a private key', '-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABAAAAMwAAAAtz\nc2gtZWQyNTUxOQ==\n-----END OPENSSH PRIVATE KEY-----', ['b3Blbn', 'c2gtZW']],
  ['a private key with kernel lines in it', '-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEAabcdefghijkl\n[   12.345678] usb 1-1: new device\n[   12.345679] x: y\nqwertyQWERTY0123456789\nqq==\n-----END RSA PRIVATE KEY-----', ['MIIEow', 'qwertyQ', 'qq==']],
  ['a private key on one line', 'key is -----BEGIN PRIVATE KEY-----MIIEvQIBADANBg-----END PRIVATE KEY----- ok', ['MIIEv']],
  ['a line of a key whose start is gone', 'b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABAAAAMwAAAAtzAA', ['b3Blbn']],
  ['WireGuard', 'PrivateKey = aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789+/abcdE=', ['aBcDeF', 'abcdE']],
  ['a shadow file', 'root:$y$j9T$abcdefgh$0123456789abcdefghij:19700:0:99999:7:::', ['j9T', 'abcdefgh']],
  ['an ssh public key', 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIabcdefgh robert@laptop', ['AAAAC3', 'robert', 'laptop']],
  ['a JWT', 'got eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.abcDEF123 now', ['eyJhbG', 'abcDEF']],
  ['known tokens', `use sk-ant-${'a1B2'.repeat(6)} or AKIA${'ABCDEFGH'.repeat(2)}`, ['a1B2', 'AKIA']],
  // Numbers that name a person or a device
  ['MAC addresses', 'dwmac 2a220000.ethernet: device MAC address 0a:1b:2c:3d:4e:5f, src:0A-1B-2C-3D-4E-5F', ['0a:1b', '4e:5f', '0A-1B', '4E-5F']],
  ['IP addresses', 'dhcp4 (end0): address=203.0.113.9 from 2001:db8::1: ok, inet6 fe80::81b:2cff:fe3d:4e5f/64', ['203.0', '2001', 'fe80', '4e5f']],
  ['serial numbers', 'usb 1-1: SerialNumber: AB12CD34\ncpuinfo: Serial  : 0123abcd4567ef89\nBoard Serial Number: 6E00C0000000A7FF\nSN: UP00B01ZTK05', ['AB12', '0123abcd', '6E00C', 'UP00B']],
  ['a modem', '+ICCID: 89640000000000000000\nIMEI: 860000000000001', ['8964', '8600']],
  ['machine id', 'machine-id: 0123456789abcdef0123456789abcdef', ['0123456789abcdef']],
  ['mail', 'smartd: mail to ann.lee@example.co.nz sent', ['ann.lee', 'example']],
  // Windows EMS
  ['SAC login', 'Username: robert\r\nDomain  : OFFICE\r\nPassword: hunter22', ['robert', 'OFFICE', 'hunter22']],
  ['SAC id', '     Computer Name: ROBERT-PC\n<machine-info><name>ROBERT-PC</name><guid>0f0f0f0f-1111</guid>', ['ROBERT', '0f0f']],
];

/** Lines a diagnosis needs, as they are. */
const KEPT = [
  '[    0.000000] Booting Linux on physical CPU 0x0000000000 [0x412fd050]',
  '[    0.000000] Linux version 7.3.11-edge-rockchip64 (build@armbian) (aarch64-linux-gnu-gcc 13.3.0, GNU ld 2.42) #1 SMP',
  '[    0.000000] Kernel command line: root=UUID=0f0f0f0f-1111-2222-3333-444444444444 rootwait console=ttyS0,1500000 loglevel=7',
  '[    0.512000] Serial: 8250/16550 driver, 8 ports, IRQ sharing enabled',
  '[    0.512345] 2ad40000.serial: ttyS0 at MMIO 0x2ad40000 (irq = 25, base_baud = 1500000) is a 16550A',
  "[    1.200000] Loaded X.509 cert 'Build time autogenerated kernel key: 3f2a9c0d1e2b3a4958677685a4b3c2d1e0f90817'",
  '[    1.300000] scsi 0:0:0:0: Direct-Access     Generic  MassStorage      1.00 PQ: 0 ANSI: 2',
  '[    1.400000] pci 0000:01:00.0: [1d87:3576] type 01 class 0x060400',
  '[    1.500000] brcmfmac: brcmf_c_preinit_dcmds: Firmware: BCM4345/9 wl0: Jun 16 2017 12:38:26 version 7.45.96.61 (r3f2a) FWID 01-abcd',
  '[    1.600000] rk805-pwrkey rk817-pwrkey: Probing rk817-pwrkey -> rk809 pwrkey',
  '[    1.700000] Unable to handle kernel paging request at virtual address ffff800081234567',
  '[    1.700001] pc : rockchip_pcie_probe+0x1c/0x2d0 lr : platform_probe+0x68/0xd8',
  '[  OK  ] Started getty@tty1.service - Getty on tty1.',
  '[  OK  ] Started user@1000.service - User Manager for UID 1000.',
  '[FAILED] Failed to start systemd-networkd-wait-online.service',
  'U-Boot 2026.10_armbian-2026.10-S5508-P8030-H6d22-V601d-Bd800-R448a (Nov 18 2026 - 12:24:04 +0000)',
  "Scanning bootdev 'mmc@2a310000.bootdev':",
  'Hit any key to stop autoboot:  0',
  'sha256 3f2a9c0d1e2b3a4958677685a4b3c2d1e0f908173f2a9c0d1e2b3a4958677685',
  '3f2a9c0d1e2b3a4958677685a4b3c2d1e0f908173f2a9c0d1e2b3a4958677685',
  'DDR 2d653b3476 typ 24/01/20-15:04:19,fwver: v1.21',
  'INFO:    BL31: v2.12.0(release):v2.12.0-871-g3f2a9c0d1',
  'root@board:~# nmcli dev status',
  'root@board:~# dmesg | grep -i pcie',
  'taishanpi login: root',
  'Last login: Tue Dec 22 10:00:00 NZDT 2026 on ttyS0',
  'Login incorrect',
  'lo: inet 127.0.0.1 netmask 255.0.0.0',
  'wlan0: deauthenticating by local choice (Reason: 3=DEAUTH_LEAVING)',
  'key_mgmt=WPA-PSK pairwise=CCMP freq=5180',
];

describe('what is taken out of a console', () => {
  it.each(SECRETS)('%s', (_what, text, secrets) => {
    const out = all(`before\n${text}\n`);
    for (const s of secrets) expect(out).not.toContain(s);
    expect(out).toMatch(/^before\n/);
    expect(out).toMatch(/<(?:removed|typed|network|user|mac|ip|serial|email|a full-screen program)>/);
  });

  it('leaves what a diagnosis needs', () => {
    expect(all(KEPT.join('\r\n')).split('\n')).toEqual(KEPT);
    for (const s of KEPT) expect(scrub(s, who), 'a report too').toBe(s);
  });

  it('goes back to plain lines after a prompt, a key and a full-screen program', () => {
    expect(all('Password: \nLogin incorrect\nhello')).toBe('Password:\nLogin incorrect\nhello');
    expect(all('-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBg\n-----END PRIVATE KEY-----\nhello')).toMatch(/hello$/);
    // The end of the key was lost.
    expect(all(`-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBg\n${'a normal line, with text: 5 %\n'.repeat(5)}`)).toMatch(/a normal line, with text: 5 %$/);
    expect(all('\x1b[?1049h\x1b[2;2Hx\n\x1b[?1049l\nhello')).toMatch(/^<a full-screen program>\n[^]*hello$/);
    expect(all('\x1b[?1049h\x1b[2;2Hx\nDDR 2d653b3476 typ\nU-Boot SPL 2026.10')).toBe('<a full-screen program>\nDDR 2d653b3476 typ\nU-Boot SPL 2026.10');
  });

  it('keeps the firmware\'s menus, which move the cursor too', () => {
    expect(all('\x1b[2J\x1b[01;01H\x1b[0m\x1b[37mBoot Manager\x1b[03;05HWindows Boot Manager\n')).toMatch(/Boot Manager\nWindows Boot Manager/);
  });

  it('hides what the page of a report hid only for its own line', () => {
    expect(scrubLines(['Password:', 'hunter22', 'done'])).toEqual(['Password:', '<removed>', 'done']);
    expect(scrubLines(['a\nb', '', '\x1b[?1049h\x1b[3;3Hc'])).toHaveLength(3);
  });
});

describe('a console in pieces', () => {
  it('gives out whole lines only, and says what the board waits at', () => {
    const c = new ConsoleScrub(who);
    expect(c.push('nmcli dev wifi connect HomeNet pass')).toEqual([]);
    expect(c.waitsAt()).toBeNull();
    expect(c.push('word hunter22\nboard login: hun')).toEqual(['nmcli dev wifi connect <removed>']);
    expect(c.waitsAt()).toBe('board login:');
    expect(c.push('ter\nPassword: ')).toEqual(['board login: <typed>']);
    expect(c.waitsAt()).toBe('Password:');
    expect(c.push('\nrobert@board:~$ ')).toEqual(['Password:']);
    expect(c.waitsAt()).not.toContain('robert');
  });

  it('cuts a line without an end, and nothing after the cut comes out', () => {
    const c = new ConsoleScrub(who);
    const a = c.push(`${'x '.repeat(MAX_LINE)}password: hun`);
    expect(a).toHaveLength(1);
    expect(a[0].length).toBeLessThan(1100);
    expect([...c.push('ter22 '.repeat(5000)), ...c.push('ter22\nhello\n')]).toEqual(['hello']);
  });

  it('takes bytes, also a letter torn in two', () => {
    const b = new TextEncoder().encode('网络 é\n');
    const c = new ConsoleScrub(who);
    expect([...b].flatMap((x) => c.push(Uint8Array.of(x)))).toEqual(['网络 é']);
  });

  it('forgets everything when the port is closed', () => {
    const c = new ConsoleScrub(who);
    c.push('Password: \n');
    expect(c.end()).toEqual([]);
    expect(c.push('hello\n')).toEqual(['hello']);
  });
});

describe('at random', () => {
  // The same numbers every time, so that a failure can be looked at.
  let seed = 20261224;
  const rnd = (n: number) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >>> 8) % n; };
  const pick = <T>(x: T[]) => x[rnd(x.length)];

  it('no cut anywhere changes what comes out', () => {
    for (let round = 0; round < 60; round++) {
      const parts = Array.from({ length: 12 }, () => (rnd(3) ? pick(SECRETS)[1] : pick(KEPT)));
      const text = `${parts.join(pick(['\n', '\r\n']))}\n`;
      const c = new ConsoleScrub(who);
      const bytes = new TextEncoder().encode(text);
      const got: string[] = [];
      for (let i = 0; i < bytes.length;) { const n = 1 + rnd(pick([1, 5, 40])); got.push(...c.push(bytes.subarray(i, i + n))); i += n; }
      const d = new ConsoleScrub(who);
      expect(got).toEqual(d.push(text));
    }
  });

  it('a made-up secret does not come out, whatever it is and whatever stands around it', () => {
    const letters = [...'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!#$%&*+-./:<=>?@^_~,;"\' '];
    const places: Array<(s: string) => string> = [
      (s) => `Password: ${s}`, (s) => `Password: \n${s}`, (s) => `board login: ${s}`, (s) => `nmcli dev wifi connect ${s} password ${s}`, (s) => `Enter a password for Net: ${s}`,
      (s) => `nmcli dev wifi connect "${s}" password '${s}'`, (s) => `SSID: ${s}`, (s) => `ssid="${s}"`, (s) => `wifi_psk=${s}`, (s) => `setenv wifi_ssid "${s}"`, (s) => `wpa_passphrase ${s} ${s}`,
      (s) => `<info>  [1.5] device (wlan0): Activation: starting connection '${s}' (0f0f0f0f-1111-2222-3333-444444444444)`,
      (s) => `0a:1b:2c:3d:4e:5f\t5180\t-40\t[ESS]\t${s}`,
    ];
    for (let i = 0; i < 20000; i++) {
      // A mark that nothing else contains, at a random place of a random secret.
      const mark = `Zq${String(i).padStart(4, '0')}X`;
      let s = Array.from({ length: 1 + rnd(14) }, () => pick(letters)).join('');
      const at = rnd(s.length + 1);
      s = `${s.slice(0, at)}${mark}${s.slice(at)}`.trim();
      // "name=" within a secret ends it for a line of settings (report.ts AFTER); a login or a command has no such end.
      const place = pick(places);
      if (/[:=]/.test(s) && /^(?:SSID|ssid|wifi)/.test(place('x'))) s = s.replace(/[:=]/g, '');
      // Unquoted, these end a command.
      if (/^setenv|^wpa_pass|connect x/.test(place('x'))) s = s.replace(/[;&|]/g, '');
      const text = `${pick(KEPT)}\n${place(s)}\n${pick(KEPT)}\n`;
      const c = new ConsoleScrub(who);
      const cut = rnd(text.length);
      const out = [...c.push(text.slice(0, cut)), ...c.push(text.slice(cut))].join('\n');
      expect(out, JSON.stringify(text)).not.toContain(mark);
    }
  });

  it('a line written over thousands of times costs no more than its end', () => {
    const c = new ConsoleScrub(who);
    const out = c.push(`${'a\r'.repeat(2000)}Password: \nhunter2secret\nhello\n`);
    expect(out[0]).toBe('<a line written over many times>');
    expect(out.length).toBeLessThanOrEqual(1 + MAX_PIECES + 2);
    // The prompt at the end of such a line still hides what is typed after it.
    expect(out.join('\n')).not.toContain('hunter2secret');
    expect(out.at(-1)).toBe('hello');
    // Inserted blanks do not make a line longer than a line may be.
    expect(asSeen('\x1b[256@'.repeat(680))[0].text.length).toBeLessThanOrEqual(MAX_LINE + 256);
  });

  it('noise neither breaks it nor takes long', () => {
    const bits = ['\x1b[', '\x1b]', '\x1b', '\x9b', '\r', '\n', '\b', ' ', ':', '-', '"', "'", 'password', 'a@', '0:', '::', 'login: ', '[', ']', '<', 'x', '9999999C', '\x1b[?1049h', '\u202e', '\ud800', '|', '\\', 'nmcli ', '-----BEGIN PRIVATE KEY-----'];
    const from = Date.now();
    const c = new ConsoleScrub(who);
    for (let i = 0; i < 3000; i++) c.push(Array.from({ length: 1 + rnd(60) }, () => pick(bits)).join(''));
    for (const b of bits) { const d = new ConsoleScrub(who); d.push(`${b.repeat(5000)}\n`); d.push(`${`${b} `.repeat(2000)}\n`); d.push(`${b}${' '.repeat(4000)}x\n`); d.push(`${`${b}a=`.repeat(1300)}\n`); }
    expect(Date.now() - from).toBeLessThan(20_000);
  });
});

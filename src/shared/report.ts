// "Report a problem": a GitHub issue opened with its title and body filled
// in, and the whole log saved to a file to attach. What leaves the computer
// is scrubbed first: the home folder and the user name, e-mail, IP and MAC
// addresses, other users' folders, USB serial numbers, network names, the
// app's file tokens and anything that looks like a key or password. Text of a
// board's console needs more than one line at a time: shared/console-scrub.ts.
// No Electron here, so the tests use it.

export const ISSUES_NEW = 'https://github.com/gahingwoo/maskrom-studio/issues/new';
/** GitHub refuses longer links; the body is cut to fit, the full log goes in the saved file. */
export const MAX_URL = 8000;

export interface Who {
  /** The home folder as the OS has it (/home/ann, /Users/ann, C:\Users\ann). */
  home: string;
  user: string;
}

/**
 * What comes after "password:" and the like. A quoted text ends at the quote that something of its own follows (names
 * and passwords have quotes in them), else at the line's end; other text ends before the next "name:" or at the line's end.
 */
const AFTER = String.raw`(?=[ \t]*(?:$|[,;)}\]<(\[&|]+(?:[\s"'{}<>/]|$)|[\w.-]+["']?[ \t]*[:=]))`;
const VALUE = String.raw`(?:"[^\r\n]*?"${AFTER}|'[^\r\n]*?'${AFTER}|(?!<removed>)[^\s][^\r\n]*?(?=[\s,;]+["']?[\w.-]+["']?[ \t]*[:=]|\s*$))`;
const SECRET_NAMES = String.raw`(?:pass(?:word|wd|phrase|code)|psk|ssid(?:[ \t]+(?:\d+|name))?|key[ \t]+content|pin[ \t]+code)[\w-]{0,20}`;

/** Command lines whose arguments are network names, user names or passwords: the words that are not are kept, everything from the first other one is not. */
const IFACE = String.raw`(?:wlan|eth|usb|wwan|en[dposx]|wl[pox])\w*\d\w*`;
const command = (name: string, words: string): RegExp => {
  const known = String.raw`(?:${words}|-{1,2}(?:f|fields|g|get-values)[ \t]+[A-Z0-9,.-]+|-(?:[acehimpstvw]|[pt]{2})|--(?:terse|pretty|ask|show-secrets|escape|colors|wait|mode|help|version|rescan|passphrase|dont-ask)|\d?>(?:&\d|/dev/null)|${IFACE})(?=[;|&]*(?:\s|$))`;
  return new RegExp(String.raw`((?:^|[^\w.-])(?:${name})(?:\.exe)?(?:[ \t]+${known})*)[ \t]+(?!${known}|[;|&]+[ \t]|<removed>)[^\r\n]+`, 'gim');
};
const COMMANDS: RegExp[] = [
  command('nmcli', 'help|g|gen|general|n|net|networking|r|radio|c|con|conn|connection|d|dev|device|a|agent|m|monitor|status|show|w|wifi|list|rescan|connect|up|down|add|modify|delete|edit|reload|load|import|export|disconnect|on|off|all|yes|no|auto|hotspot|hostname'),
  command('wpa_passphrase|sshpass|mkpasswd|chpasswd|smbpasswd|cmdkey|ConvertTo-SecureString|openssl[ \\t]+passwd|net1?[ \\t]+(?:user|use)', '(?!)'),
  command('wpa_cli', 'status|scan|scan_results|list_networks|add_network|select_network|enable_network|save_config|reconfigure|reconnect|disconnect|set_network|set|\\d+'),
  command('iwctl', 'station|device|adapter|known-networks|list|show|scan|get-networks|connect|connect-hidden|disconnect'),
  command('iw', 'dev|phy|list|reg|get|info|link|scan|dump|station|event|set|connect|join'),
  command('iwconfig', 'mode|managed|essid|key|power|on|off'),
  command('netsh', 'wlan|show|profiles?|interfaces?|networks|drivers|int|ip|ipv[46]|connect|add|set|delete|disconnect'),
];

/** Kinds of tokens that are known by their look. */
const TOKENS = new RegExp(String.raw`\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|glpat-[\w-]{16,}|sk-[A-Za-z0-9_-]{20,}|xox[abeoprs]-[\w-]{10,}|(?:AKIA|ASIA)[0-9A-Z]{16}|AIza[\w-]{30,}|ya29\.[\w-]{20,}|hf_[A-Za-z0-9]{20,}|npm_[A-Za-z0-9]{30,}|dop_v1_[0-9a-f]{40,}|tskey-[\w-]{10,}|eyJ[\w-]{8,}\.[\w-]{8,}(?:\.[\w-]*)?|\d{8,10}:AA[\w-]{30,}|AGE-SECRET-KEY-1[0-9A-Z]{20,})`, 'g');

/** An IPv6 address, and not a bus address (0:0:0:0), a time or a fingerprint. */
function ip6(m: string): string {
  const tail = /[^:]:$/.test(m) ? ':' : '';
  const groups = (tail ? m.slice(0, -1) : m).split(':');
  const short = m.includes('::');
  const given = groups.filter(Boolean);
  const is = groups.every((g) => g.length <= 4) && (short ? given.length > 0 && groups.length <= 9 && !/^::1?$/.test(m) && given.some((g) => g.length > 2) : groups.length === 8);
  return is ? `<ip>${tail}` : m;
}
/** Not in the middle of a longer run of hex groups. */
const FRESH = String.raw`(?<!\w)(?<!(?<![0-9a-z])[0-9a-f]{0,4}[:-])`;
const MAC = new RegExp(String.raw`${FRESH}[0-9a-f]{2}([:-])[0-9a-f]{2}(?:\1[0-9a-f]{2}){4}(?!\w|[:-][0-9a-f])`, 'gi');
const IP6 = new RegExp(String.raw`${FRESH}(?:[0-9a-f]{0,4}:){2}[0-9a-f:]*(?!\w)`, 'gi');
/** What systemd calls its units looks like an address: getty@tty1.service. */
const UNITS = 'service|socket|target|mount|automount|timer|slice|path|device|scope|swap';

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function scrub(text: string, who: Who): string {
  let out = text;
  if (who.home && who.home.length > 1) {
    // As written, and with the other slash (logs mix them on Windows).
    for (const h of new Set([who.home, who.home.replace(/\\/g, '/'), who.home.replace(/\//g, '\\')])) {
      out = out.replace(new RegExp(escape(h), 'gi'), '~');
    }
  }
  out = out
    // Other people's folders, too. A Windows or macOS name may have spaces when a folder follows.
    .replace(/((?:\/home|\/media)\/)(?!runner\/work\/)[^\s/"'<>:]+/g, '$1<user>')
    .replace(/([\\/]Users[\\/]+)(?!(?:Public|Shared|Default|Default User|All Users)(?![\w. -]*\w))(?:[^\\/\r\n"'<>|:*?]+(?=[\\/])|[^\s\\/"'<>|:*?]+)/gi, '$1<user>')
    .replace(/(-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----)(?=[^\r\n])[\s\S]*?(?=-----END|$(?![\r\n]))/g, '$1<removed>')
    .replace(/(-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----)\r?\n[\s\S]*?(-----END|$(?![\r\n]))/g, '$1\n<removed>\n$2')
    // A name and password in an address, before what follows them passes for an e-mail address.
    .replace(/(\b[a-z][a-z0-9+.-]{1,15}:\/\/)[^\s/@"'<>]+@/gi, '$1<removed>@')
    .replace(new RegExp(String.raw`(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]{1,64}@(?:[A-Za-z0-9-]+\.)+(?!(?:${UNITS}|bootdev)\b)[A-Za-z]{2,}(?!…)(?![A-Za-z])`, 'g'), '<email>')
    .replace(MAC, '<mac>')
    // An IPv4 address, not a four-part version number ("version 10.0.22631.2428", "v1.0.0.135"), a mask or the computer itself.
    .replace(/(?<![\w.])(?<!\b(?:version|ver|rev|release|firmware|fw)[ :=]{1,2}|v)(?!127\.0\.|0\.0\.0\.0|255\.)(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?![\w]|\.\d)/gi, '<ip>')
    .replace(IP6, ip6)
    // Not the kernel's serial ports: "2ad40000.serial: ttyS0 at MMIO", "Serial: 8250/16550 driver".
    .replace(/((?<!usb|[0-9a-f]\.)serial(?:[ \t_-]*(?:number|no|num))?#?["']?\s*[:=]\s*["']?)(?!8250|AMBA\b|IMX\b|USB\b|tty|\d{1,2}(?!\w)|(?:raw|could|cannot|no|not|none|unknown|driver|probe|error|failed|port|console|registered|registering)\b|<serial>)[^\s"',;]+/gi, '$1<serial>')
    .replace(/(\biSerial(?:Number)?\s+\d+[ \t]+)[^\r\n]+/gi, '$1<serial>')
    .replace(/\b((?:cpu|chip)[ _-]?id#?["']?\s*[:=]\s*["']?|machine[ _-]?id["']?\s*(?:[:=]|is|to)?\s*["']?)(?:0x)?[0-9a-f]{16,}/gi, '$1<serial>')
    .replace(/\b(imei|iccid|imsi|meid|msisdn|cimi|cgsn|ccid)(\W{1,5})\d{6,}F?/gi, '$1$2<serial>')
    .replace(/\b((?:mac|(?:eth|wifi|wlan|bt|bd|hw)\d*addr)\w*["']?\s*[:=]\s*["']?)[0-9a-f]{12}\b/gi, '$1<mac>')
    .replace(/(app:\/\/local\/file\/)[A-Za-z0-9_-]+/g, '$1<token>')
    .replace(/((?:proxy-)?authorization["']?\s*[:=]\s*["']?)[^\r\n"']+/gi, '$1<removed>')
    .replace(/\b(bearer\s+)(?!<)[\w.~+/=-]{6,}/gi, '$1<removed>');
  for (const c of COMMANDS) out = out.replace(c, '$1 <removed>');
  out = out
    // Something is piped into a program that wants a password.
    .replace(/(\b(?:echo|printf)[ \t]+)[^|\r\n]+(?=\|[ \t]*(?:sudo\b|passwd\b|chpasswd\b|cryptsetup\b|\S*pass))/gi, '$1<removed> ')
    .replace(/(\b(?:setenv|env[ \t]+set|fw_setenv|nvram[ \t]+set)[ \t]+(?:-\w[ \t]+)*[\w.-]*(?:pass|psk|ssid|secret|token|key)[\w.-]*[ \t=]+)[^;\r\n]+/gi, '$1<removed>')
    .replace(/(\b(?:curl|wget)\b[^\r\n]*?[ \t](?:-u|--user)[ \t=]*)\S+/gi, '$1<removed>')
    .replace(/(\b(?:useradd|usermod|mysql|mysqldump|psql|mosquitto_(?:pub|sub))\b[^\r\n]*?[ \t](?:-p|-P)[ \t]*)[^\s-]\S*/g, '$1<removed>')
    .replace(/(\bsmb\w*\b[^\r\n]*?[ \t]-U[ \t]*)\S+/g, '$1<removed>')
    .replace(new RegExp(`(${SECRET_NAMES}["']?[ \\t]*[:=][ \\t]*)${VALUE}`, 'gim'), '$1<removed>')
    // PWD= is the folder a command ran in.
    .replace(/((?<![a-z])(?:pwd|pass)["']?=)(?![/~]|<removed>)\S+/gi, '$1<removed>')
    .replace(new RegExp(`((?<![\\w-])--?(?:password|passphrase|psk)[ \\t]+)(?![-<])${VALUE}`, 'gim'), '$1<removed>')
    .replace(/(<\w*password>)[\s\S]*?(?=<\/\w*password>)/gi, '$1<removed>')
    // Signed download addresses.
    .replace(/\b((?:x-amz-(?:signature|credential|security-token)|sig|signature|jwt)=)[^\s&"',;]+/gi, '$1<removed>')
    // Windows product keys.
    .replace(/(?<![\w-])[A-Z0-9]{5}(?:-[A-Z0-9]{5}){4}(?![\w-])/gi, '<removed>')
    // Not a public key's hash ("autogenerated kernel key: 3f2a..."), nor "key_mgmt=WPA-PSK".
    .replace(/((?:token|secret|credential|(?<!kernel |public |signing |[a-z])key|(?:api|access|private|shared|wep|wpa|wifi|auth|session|license|product|encryption|master|user|ssh)key)(?:[_-]?\d{1,3}|_(?!mgmt|len|type|idx|index|id)\w{1,12})?["']?\s*[:=]\s*["']?)[^\s"',;]+/gi, '$1<removed>')
    .replace(/\$(?:1|2[abxy]?|5|6|7|y|gy|argon2\w*)\$[\w./$,=+-]{8,}/g, '<removed>')
    .replace(/\b((?:ssh-(?:rsa|dss|ed25519)|ecdsa-sha2-nistp\d+)[ \t]+)AAAA[\w+/=]+(?:[ \t]+[^\s"'|]+@[^\s"'|]+)?/g, '$1<removed>')
    .replace(/(https:\/\/login\.tailscale\.com\/a\/)\w+/g, '$1<removed>')
    .replace(TOKENS, '<removed>');
  if (who.user && who.user.length >= 3 && !/^(root|user|admin|test)$/i.test(who.user)) {
    out = out.replace(new RegExp(`\\b${escape(who.user)}\\b`, 'gi'), '<user>');
  }
  return out;
}

export interface ReportFacts {
  version: string;
  commit: string;
  os: string;
  arch: string;
  board: string | null;
  mode: string;
  /** The task, e.g. "Windows to the eMMC". */
  task: string | null;
  /** The step that failed, as the run page named it. */
  step: string | null;
  error: string | null;
  detail?: string | null;
  /** A run that ended well: what the page said about it, with what was read back. */
  result?: string | null;
  /** The run's steps as the page shows them at the end, "label: note" (only in the saved log). */
  steps?: string[];
  /** When the run started and how long it took, for the speed. */
  took?: string | null;
  log: string[];
}

/** Text of a tool or a board cannot end the block it stands in and go on as text of the report. */
const fenced = (s: string) => s.replace(/`{3,}|~{3,}/g, "'''");

function body(f: ReportFacts, logLines: string[], who: Who): string {
  const s = (x: string | null | undefined) => scrub(x ?? '', who);
  const scrubbed = logLines.map(s);
  return [
    '## What happened',
    '',
    '<!-- What you did and what you expected. -->',
    '',
    '## Details',
    '',
    `- Maskrom Studio ${f.version} (${f.commit})`,
    `- ${f.os}, ${f.arch}`,
    `- Board: ${f.board ?? '(none chosen)'}`,
    `- Mode: ${f.mode}`,
    ...(f.task ? [`- Task: ${f.task}`] : []),
    ...(f.step ? [`- Step that failed: ${s(f.step)}`] : []),
    ...(f.error ? [`- Error: ${s(f.error)}`] : []),
    ...(f.detail ? ['', '```', fenced(s(f.detail)), '```'] : []),
    '',
    `## Log (${logLines.length === f.log.length ? 'all' : `last ${logLines.length}`} lines)`,
    '',
    'Please attach the full log, saved with "Save full log", to this issue.',
    '',
    '```',
    ...scrubbed.map(fenced),
    '```',
    '',
  ].join('\n');
}

/** The link to a new issue, its log cut from the front until it fits MAX_URL. */
export function issueUrl(f: ReportFacts, who: Who): string {
  const title = `${f.error ? scrub(f.error, who).slice(0, 90) : 'Problem'} (${f.board ?? 'no board'}, ${f.os})`;
  for (let n = Math.min(50, f.log.length); ; n = n > 10 ? n - 10 : n - 1) {
    const lines = n > 0 ? f.log.slice(-n) : [];
    const url = `${ISSUES_NEW}?${new URLSearchParams({ title, body: body(f, lines, who), labels: 'bug' }).toString()}`;
    if (url.length <= MAX_URL || n <= 0) return url.length <= MAX_URL ? url : `${ISSUES_NEW}?${new URLSearchParams({ title, labels: 'bug' }).toString()}`;
  }
}

/** The whole log for the file to attach, with the same facts on top, the steps and, after a good run, its result. */
export function fullLog(f: ReportFacts, who: Who): string {
  const more = [
    ...(f.result ? [`- Result: ${f.result}`] : []),
    ...(f.took ? [`- Time: ${f.took}`] : []),
    ...(f.steps?.length ? ['', '## Steps', '', ...f.steps.map((x) => `- ${x}`)] : []),
  ].map((x) => scrub(x, who));
  return body(f, f.log, who).replace('Please attach the full log, saved with "Save full log", to this issue.\n\n', '')
    .replace('## What happened\n\n<!-- What you did and what you expected. -->\n\n', '')
    .replace(/\n\n## Log \(/, () => `${more.length ? `\n${more.join('\n')}` : ''}\n\n## Log (`);
}

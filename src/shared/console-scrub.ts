// Text of a board's serial console without what is private in it: Linux from
// the first kernel line to the login, U-Boot, Windows EMS, wpa_supplicant,
// NetworkManager, Armbian's first login. scrub() (report.ts) looks at a line;
// a console has more: a password on the line after its prompt, a private key
// over many lines, a word that was typed with corrections, tables. And it
// comes in pieces, so nothing is given out before its line is complete: a
// secret torn over two pieces is whole again when it is looked at.
// The threat model: docs/dev/ai-control-security.md, "The serial log".
import { cleanText } from '../ai/protocol';
import { scrub, type Who } from './report';
import { placeOf } from './serial-send';

/** A line longer than this is cut; what follows on the same line is not given out at all. */
export const MAX_LINE = 4096;
/** So much of a cut line is given out: well before the cut, where a secret could be torn. */
const KEPT_OF_CUT = 1024;
/** So many pieces of one line are looked at, the last ones: a line written over thousands of times costs the app its time. */
export const MAX_PIECES = 64;

const R = '<removed>', U = '<user>', N = '<network>', T = '<typed>';

/** What the kernel and systemd put before a line, also in the middle of somebody's typing. */
const STAMP = /^(?:<\d+>)?\[ *\d+\.\d{3,6}\]|^\[ {0,2}(?:OK|FAILED|DEPEND|WARN|INFO|TIME|SKIP|\*[* ]*) {0,2}\] /;
const STAMP_INSIDE = /\[ *\d+\.\d{3,6}\] /;
/** Words of a question for a secret in the languages a system may speak. */
const SECRET_WORDS = /pass(?:word|phrase|wd|code|wort|e\b)|kennwort|mot de passe|contrase|senha|parola|has[łl]o|wachtwoord|l[öo]senord|пароль|парол|パスワード|暗証|암호|비밀번호|密码|口令|密碼|密钥|\bPIN\b|\bOTP\b|\bsecret\b|\btoken\b|\bpsk\b|one-time|(?:verification|security|recovery|access|auth\w*|unlock) ?(?:code|key)|(?:enter|wpa|wep|wi-?fi|network|encryption|private|api) ?key/i;
/** Lines that come after a password prompt and were not typed. */
const NOT_TYPED = /^\s*(?:Login incorrect|Last login: |Login timed out|Sorry, try again|su: |passwd: |Welcome to [A-Z]|Linux \S+ \d+\.|Permission denied|Authentication (?:failure|token)|BAD PASSWORD|\S+ login: |(?:DDR|U-Boot|NOTICE:|INFO:|INIT:) ?)/;
const AFTER_SCREEN = /^(?:<\d+>)?\[ *\d+\.\d{3,6}\]|^(?:DDR |U-Boot |NOTICE: |INFO: )/;
const SHELL = /^((?:\([^)\s]*\) ?)?\[?)([\w.-]+)(@[\w.-]+(?::| )[^#$%>]{0,200}[#$%>](?: |$))/;

/** User names that tell nothing, and words that come up as something else. */
const COMMON = /^(?:-.*|root|user|users|admin|test|pi|linux|debian|ubuntu|fedora|armbian|runner|rock|radxa|orangepi|lckfb|taishanpi|build|git|home|the|daemon|nobody|\d+)$/i;

const WORDS = String.raw`(?:(?:please|enter|new|retype|re-enter|repeat|create|current|old|confirm|your|the|a|root|unix|admin|administrator|again|sudo|\[sudo\]:?|\(current\)|bitlocker|luks|wi-?fi|wireless|wlan|network|login|set|type|provide|sim|verify|user(?: \([^)]*\))?|for|\S+'s)\s+)*`;
/** A question for a secret at the start of a line: the question, what it names, what was typed. */
const ASK_SECRET = new RegExp(String.raw`^(\s*${WORDS}(?:pass(?:word|phrase|code)|pin(?: code)?|pre-shared key|(?:network )?security key|recovery key|psk|passwort))( for [^\r\n]{1,120}?| \([^)]{0,120}\)|)(\s*[:?>])(?:\s+|$|(?=\S))(.*)$`, 'i');
const ASK_NAME = /^(\s*(?:(?!Last\b)[\w.-]+ )?login:|\s*(?:user ?name|user|account|domain|real name|registered (?:owner|organization))\s*:|Please provide (?:a username|your real name)[^:]*:)(?:\s+|$|(?=\S))(.*)$/i;
/** The value comes on the next line: "password:" alone, or a YAML block. */
const VALUE_NEXT = /(?:pass(?:word|wd|phrase)|psk|secret)["']?\s*[:=]\s*(?:[|>][-+]?)?\s*$/i;
const COMMAND_GOES_ON = /\b(?:nmcli|iwctl|wpa_\w+|netsh|setenv|curl|useradd|usermod)\b.*\\$/;

/** Commands whose answer is bare names of networks, without a table around them. */
const LISTS_NAMES = /\bnmcli\b[^|;&]*? -{1,2}(?:t|terse|g|get-values)\b|\bget-networks\b|\bknown-networks list\b|\biw(?:list)?\b.*\bscan\b.*\|/;
const PROMPT = /^\[?[\w.@:~/ -]{1,120}\]?[#$%] /;

const KEY_BEGIN = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/;
const KEY_END = /-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/;
const KEY_TEXT = /^[\w+/=| .-]*$|[A-Za-z0-9+/=]{16,}|^[\w-]+: /;
/** A line of a key whose beginning was not seen; a hash in hex is none. */
const LONE_KEY_LINE = /^\s*(?![0-9a-f]+\s*$|[0-9A-F]+\s*$)[A-Za-z0-9+/]{60,}={0,2}\s*$/;

/** A quoted name; greedy, for a name may have quotes in it. */
const Q = String.raw`(?:'.+'|".+"|“.+”|‘.+’)`;
/** Lines of programs, a name or user name in a known place. */
const LINES: Array<[RegExp, string]> = [
  // NetworkManager
  [/(\badded '(?:ssid|psk|password|passphrase|identity|anonymous_identity|wep_key\d|private_key\w*|pin)' value )'.*'/i, `$1${R}`],
  [new RegExp(String.raw`(\b(?:access point|network|connection|profile|ssid) )${Q}`, 'i'), `$1${N}`],
  [/(\baudit: op="connection[^\r\n]*?\bname=)".*?"(?=\s+\w+=|\s*$)/i, `$1${N}`],
  [/(\/system-connections\/).*?(?=\.nmconnection|["']|$)/, `$1${N}`],
  [/(\/var\/lib\/iwd\/).*?(?=\.(?:psk|open|8021x)|["']|$)/, `$1${N}`],
  // nmcli's tables: with and without BSSID, the connections, the devices
  [/^([* ]{0,8}(?:[0-9A-F]{2}:){5}[0-9A-F]{2}\s+).+?(\s+(?:Infra|Ad-Hoc|Mesh|N\/A)\s+\d+\s)/i, `$1${N}$2`],
  [/^(\*?\s*)(?!SSID\b|IN-USE\b).+?(\s+(?:Infra|Ad-Hoc|Mesh)\s+\d+\s+\d+ Mbit)/, `$1${N}$2`],
  [/^.+?(\s+[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\s+(?:wifi|802-11-wireless|gsm|vpn|wireguard|pppoe)\b)/, `${N}$1`],
  [/^(\S+\s+(?:wifi|gsm)\s+(?:connected|connecting)(?: \([^)]*\))?\s+).+$/, `$1${N}`],
  // wpa_cli scan_results
  [/^((?:[0-9a-f]{2}:){5}[0-9a-f]{2}\s+\d{4}\s+-?\d+\s+(?:\[[^\]]*\])+\s*).*$/i, `$1${N}`],
  // Wi-Fi drivers: ssid "x", SSID [x], SSID 'x'
  [new RegExp(String.raw`(\be?ssid[ =:]*)(?:${Q}|\[.*?\](?=[ ,;.)]|$))`, 'i'), `$1${N}`],
  // connman: the network's name in hex
  [/(\bwifi_)[0-9a-f]{12}_[0-9a-f]{2,}(?=_)/gi, `$1${N}`],
  [/(\baccess-points:(?:\\n|\s)*\\?["']?)[^"'\\:\s][^"'\\:]*/, `$1${N}`],
  // Settings files that are shown; a Wi-Fi profile of Windows (netsh wlan export)
  [/(<keyMaterial>)[^<]*/i, `$1${R}`],
  [/^(\s*(?:wpa-(?:psk|ssid|password|identity|passphrase)|wireless-(?:key\d?|essid)|password|passwd|passphrase|psk)\s+)(?![:=])\S+\s*$/i, `$1${R}`],
  [/^(id=).+$/, `$1${N}`],
  // Who logs in
  [/(\bFAILED LOGIN\b.*? FOR )(?:'.*'|\S+)/, `$1${T}`],
  [/(\b(?:for (?:invalid |illegal )?user|(?:invalid|illegal) user|of user|for user|user from|(?:password|publickey|keyboard-interactive\/pam) for(?! (?:invalid|illegal) user)) )(?!root\b|<)[^\s:,;.)(]+/gi, `$1${U}`],
  [/(\b(?:(?:log|r)name|ruser|rhost|acct|(?<![\w-])user)=)(?!root\b|"root"|\s|$)(?:"[^"]*"|[^\s,;)]+)/gi, `$1${U}`],
  [/(\b(?:su (?:-l? ?)?|sudo -u ))(?!root\b|-)[\w.-]+/g, `$1${U}`],
  [/^((?:.*\bsudo(?:\[\d+\])?:)\s+)(?!root\b)\S+(?= : )/, `$1${U}`],
  // cloud-init's table of keys: the comment is mostly user@computer
  [/^(ci-info: \|\s*(?:ssh-|ecdsa-|sk-)[\w@.-]+\s*\|\s*)[^\r\n]*$/, `$1${R}`],
  // Armbian's first login
  [/(\bDear )\S.*?(, your account )\S+/, `$1${U}$2${U}`],
  [/(\b(?:Detected existing user|home directory for|Username) )(?!root\b)[^\s.:]+/, `$1${U}`],
  // Windows EMS (SAC)
  [/^(\s*(?:Computer Name|Host Name|Product ID|Computer GUID)\s*:\s*).+$/i, `$1${R}`],
  [/(<machine-info>.*?<name>)[^<]*/i, `$1${R}`],
  [/(<machine-info>.*?<guid>)[^<]*/i, `$1${R}`],
  [/(\b(?:S\/N|SN)\s*[:=]\s*)[\w-]{5,}/, '$1<serial>'],
];

/** ESC sequences, longest kinds first; an unfinished one takes the rest of the line. */
// eslint-disable-next-line no-control-regex
const ESC = /\x1b(?:\[([0-?]*)[ -/]*([@-~])|\][^\x07\x1b]*(?:\x07|\x1b\\|$)|[PX^_].*?(?:\x1b\\|$)|[ -/]*[0-~]|\[?[0-?]*$)/y;

/**
 * A program that draws the whole screen, such as Armbian's first setup or nmtui, shows Wi-Fi names and what is typed
 * anywhere on it, without lines. `off`: none; `cursor`: the cursor is hidden, text that is put somewhere belongs to
 * it; `full`: everything does. The firmware's own menus move the cursor too, but announce none of this, and stay.
 */
export interface Screen { mode: 'off' | 'cursor' | 'full' }
/** A piece of a line. `placed`: put there by the cursor; `drawn`: by a full-screen program. */
export interface Seen { text: string; placed: boolean; drawn: boolean }

/**
 * One line as a person sees it at the end: with Backspace and the cursor movements of a shell's line editor applied,
 * since "passwrod\b\b\bord" is a password too. Text put elsewhere on the screen becomes a piece of its own.
 */
export function asSeen(raw: string, screen: Screen = { mode: 'off' }): Seen[] {
  // bash and zsh go to the next row of a full window with a space and a return (zsh writes the first letter there twice): still one line.
  const s = raw.replace(/\r+$/, '').replace(/\x9b/g, '\x1b[').replace(/ \r(?=[^\r])(?:(?:\x1b\[[\d;]*[KJm])*([^\r\x1b])\r(?=\1))?/g, '');
  const lines: Seen[] = [];
  let line: string[] = [], at = 0, placed = false, drawn = screen.mode === 'full';
  const brk = (put = false) => {
    if (line.length || !put) lines.push({ text: line.join(''), placed, drawn });
    line = []; at = 0; placed = put; drawn = screen.mode === 'full' || (put && screen.mode === 'cursor');
  };
  for (let i = 0; i < s.length;) {
    const c = s[i];
    if (c === '\x1b') {
      ESC.lastIndex = i;
      const m = ESC.exec(s);
      if (!m) { i++; continue; }
      i += m[0].length;
      const n = Math.min(MAX_LINE, Math.max(1, parseInt(m[1] ?? '', 10) || 1));
      switch (m[2]) {
        case 'C': while (line.length < Math.min(MAX_LINE, at + n)) line.push(' '); at = Math.min(MAX_LINE, at + n); break;
        case 'D': at = Math.max(0, at - n); break;
        case 'G': at = Math.min(line.length, n - 1); break;
        case 'K': if (!m[1] || m[1] === '0') line.length = Math.min(line.length, at); break;
        case 'P': line.splice(at, n); break;
        case '@': if (line.length < MAX_LINE) line.splice(at, 0, ...Array<string>(Math.min(n, 256)).fill(' ')); break;
        case 'A': case 'B': case 'E': case 'F': case 'H': case 'd': case 'f': case 'J': brk(true); break;
        case 'r': if (m[1]) { screen.mode = 'full'; brk(true); } break;
        case 'h': case 'l': {
          const on = m[2] === 'h', full = /^\?(?:1049|1047|47)$/.test(m[1]);
          if (full || (m[1] === '?25' && screen.mode !== 'full')) { brk(true); screen.mode = full && on ? 'full' : !full && !on ? 'cursor' : 'off'; drawn = screen.mode === 'full'; }
          break;
        }
        default:
      }
      continue;
    }
    i++;
    if (c === '\b') { at = Math.max(0, at - 1); continue; }
    if (c === '\r') { brk(placed); continue; }
    if (c < ' ' && c !== '\t') continue;
    line[at++] = c;
  }
  if (line.length || !lines.length) lines.push({ text: line.join(''), placed, drawn });
  return lines;
}

/** A finished line that was a question for a password: nothing was typed behind it yet. */
export const wasSecretAsk = (line: string): boolean => /[:：?]\s*$/.test(line) && !STAMP.test(line) && (ASK_SECRET.test(line) || SECRET_WORDS.test(line));

/** Takes a console's output in any pieces and gives back whole lines that are safe to pass on. One for each connection; a closed port ends it. */
export class ConsoleScrub {
  private rest = '';
  /** The rest of a line that was cut is on its way. */
  private skipping = false;
  private readonly utf8 = new TextDecoder('utf-8');
  /** What the next line is: typed after a question for a secret or a name. */
  private next: { what: string; left: number } | null = null;
  /** In a private key: lines of other kinds it still puts up with. */
  private key: number | null = null;
  private list: { kind: 'networks' | 'passwords'; left: number } | null = null;
  private readonly screen: Screen = { mode: 'off' };
  /** The full-screen program was mentioned. */
  private told = false;
  /** User names seen in a prompt or a home folder: they come up elsewhere too. */
  private readonly users = new Map<string, RegExp>();

  constructor(private readonly who: Who = { home: '', user: '' }) {}

  /** Bytes or text as they came. Only complete lines come back, the others wait. */
  push(piece: string | Uint8Array): string[] {
    this.rest += typeof piece === 'string' ? piece : this.utf8.decode(piece, { stream: true });
    const out: string[] = [];
    let from = 0;
    for (let i = this.rest.indexOf('\n'); i >= 0; i = this.rest.indexOf('\n', from)) {
      if (this.skipping) this.skipping = false; else out.push(...this.whole(this.rest.slice(from, i)));
      from = i + 1;
    }
    this.rest = this.rest.slice(from);
    if (this.skipping) this.rest = '';
    else if (this.rest.length > MAX_LINE) { out.push(...this.whole(this.rest)); this.rest = ''; this.skipping = true; }
    return out;
  }

  /** A line that is not finished, when it is a question the board waits at; else null. What was typed so far is not in it. */
  waitsAt(): string | null {
    const s = this.skipping ? '' : cleanText(asSeen(this.rest, { ...this.screen }).at(-1)?.text ?? '', MAX_LINE);
    const m = ASK_SECRET.exec(s);
    if (m) return `${m[1].replace(/\([^)]*\)/, `(${U})`)}${m[3]}`.trim();
    const n = ASK_NAME.exec(s);
    if (n) return n[1].trim();
    return /^\s*(?:=>|U-Boot>|SAC>|\S+[#$] )\s*$/.test(s) ? scrub(s, this.who).trim().replace(SHELL, `$1${U}$3`) : null;
  }

  /**
   * What the board waits for that only the person answers: a password, a name to log in, or a question the app does
   * not know. Null at a prompt it knows, and when nothing is asked. Also when a line of the kernel came between.
   */
  asksFor(): 'secret' | 'name' | 'question' | null {
    if (this.skipping) return 'question';
    const s = cleanText(asSeen(this.rest, { ...this.screen }).at(-1)?.text ?? '', MAX_LINE);
    const at = placeOf(s);
    if (at) return SECRET_WORDS.test(at.rest) && /[:：?]\s*$/.test(at.rest) ? 'secret' : null;
    if (ASK_SECRET.test(s) || VALUE_NEXT.test(s) || (SECRET_WORDS.test(s) && !/[^.]\.\s*$/.test(s) && !STAMP.test(s))) return 'secret';
    if (ASK_NAME.test(s) || /(?:login as|benutzer(?:name)?|anmelde\w*|identifiant|utilisateur|usuario|usuário|логин|пользовател\S*|ユーザー\S*|사용자\S*|用户名?|使用者|帳號|账号)[^:：]{0,40}[:：]\s*\S*\s*$/i.test(s)) return 'name';
    if (!s.trim()) return this.next?.what === R ? 'secret' : this.next?.what === T ? 'name' : null;
    return /[:：?？]\s*$/.test(s) && !STAMP.test(s) ? 'question' : null;
  }

  /** The port was closed: the last, unfinished line, and everything begins anew. */
  end(): string[] {
    const out = this.skipping || !this.rest ? [] : this.whole(this.rest);
    this.rest = '';
    this.skipping = false;
    this.next = this.key = this.list = null;
    this.screen.mode = 'off';
    this.told = false;
    this.users.clear();
    this.utf8.decode();
    return out;
  }

  private whole(raw: string): string[] {
    const cut = raw.length > MAX_LINE;
    const out: string[] = [];
    // The board was started anew, or the program ended without a word: its screen is over.
    if (this.screen.mode === 'full' && AFTER_SCREEN.test(raw.replace(/^\r+/, ''))) this.screen.mode = 'off';
    let hidden = false;
    let seen = asSeen(cut ? raw.slice(0, MAX_LINE) : raw, this.screen);
    // The end of the line is what stays on the screen, and where a prompt stands.
    if (seen.length > MAX_PIECES) { out.push('<a line written over many times>'); seen = seen.slice(-MAX_PIECES); }
    for (const x of seen) {
      if (x.drawn) {
        if (!this.told && x.text.trim()) { this.told = true; out.push('<a full-screen program>'); }
        continue;
      }
      if (this.screen.mode === 'off') this.told = false;
      // Wide gaps say nothing, and cost time below.
      const text = cleanText(x.text, MAX_LINE).replace(/ {9,}/g, ' '.repeat(8)).trimEnd();
      // After a return in the middle of a line may come the rest of what was typed.
      const s = hidden && !x.placed && text.trim() && !STAMP.test(text) && !NOT_TYPED.test(text) && !SHELL.test(text) ? R : this.line(text);
      hidden = /<(?:removed|typed|network)>\s*$/.test(s);
      out.push(cut && s.length > KEPT_OF_CUT ? `${s.slice(0, KEPT_OF_CUT)} <cut>` : cut ? `${s} <cut>` : s);
    }
    return out;
  }

  /** One line without its end. */
  private line(s: string): string {
    const stamped = STAMP.test(s);
    if (this.key !== null) {
      if (KEY_END.test(s)) { this.key = null; return `${R} ${KEY_END.exec(s)![0]}`; }
      const own = s.replace(/^.{0,80}?\w\[\d+\]: /, '');
      if (!s.trim()) return '';
      if (!stamped || /[A-Za-z0-9+/=]{40,}/.test(s)) {
        if (KEY_TEXT.test(own)) return R;
        if (--this.key < 0) this.key = null;
      }
    }
    const begin = KEY_BEGIN.exec(s);
    if (begin) {
      if (!KEY_END.test(s)) this.key = 3;
      return `${this.plain(s.slice(0, begin.index))}${begin[0]}${s.length > begin.index + begin[0].length ? ` ${R}` : ''}`;
    }
    if (LONE_KEY_LINE.test(s)) return R;

    const asked = this.question(s);
    if (asked !== null) return asked;
    if (this.next && !stamped) {
      if (!s.trim()) { if (--this.next.left < 0) this.next = null; return ''; }
      const { what } = this.next;
      this.next = null;
      if (!NOT_TYPED.test(s) && !SHELL.test(s)) return what;
    }
    if (this.list && !stamped && s.trim()) {
      const pair = /^(\s*)[^\s:]+:\S.*$/.exec(s);
      if (--this.list.left < 0 || (this.list.kind === 'passwords' && !pair) || /^\s*Enter a number/.test(s) || PROMPT.test(s) || NOT_TYPED.test(s)) this.list = null;
      else return this.list.kind === 'passwords' ? `${pair![1]}${U}:${R}` : N;
    }
    if (/\bSet the following '?random'? passwords/i.test(s)) this.list = { kind: 'passwords', left: 50 };
    else if ((/^\s*Detected wireless networks:/.test(s) || LISTS_NAMES.test(s))) this.list = { kind: 'networks', left: 100 };
    if (VALUE_NEXT.test(s)) this.next = { what: R, left: 3 };
    else if (/^\s*access-points:\s*$/.test(s)) this.next = { what: N, left: 3 };
    else if (COMMAND_GOES_ON.test(s)) this.next = { what: R, left: 0 };
    return this.plain(s);
  }

  /** A line that asks for a secret or a name, with what was typed there; null when it is none. */
  private question(s: string): string | null {
    const secret = ASK_SECRET.exec(s);
    const m = secret ?? ASK_NAME.exec(s);
    if (!m) return null;
    const typed = m[secret ? 4 : 2];
    const what = secret ? R : T;
    const named = secret && m[2] ? (/^ for /.test(m[2]) ? ` for ${U}` : m[2]) : '';
    const head = `${secret ? m[1].replace(/\([^)]*\)/, `(${U})`).replace(/\S+(?='s\s)/, U) : this.plain(m[1])}${named}${secret ? m[3] : ''}`;
    // A line of the kernel came between: what was typed goes on after it.
    const k = STAMP_INSIDE.exec(typed);
    const own = (k ? typed.slice(0, k.index) : typed).trim();
    this.next = k || !own || /^[|>][-+]?$/.test(own) ? { what, left: 3 } : null;
    return `${head}${own ? ` ${!secret && /^root(?: \(automatic login\))?$/.test(own) ? own : what}` : ''}${k ? ` ${this.plain(typed.slice(k.index))}` : ''}`;
  }

  private plain(s: string): string {
    this.meet(SHELL.exec(s)?.[2]);
    this.meet(/\/home\/([\w.-]+)/.exec(s)?.[1]);
    this.meet(/\bsu (?:-l? ?)?([\w.-]+)/.exec(s)?.[1]);
    let out = s.replace(SHELL, (_m, a: string, user: string, b: string) => `${a}${user === 'root' ? user : U}${b}`);
    for (const [from, to] of LINES) out = out.replace(from, to);
    out = scrub(out, this.who);
    for (const name of this.users.values()) out = out.replace(name, U);
    return out;
  }

  private meet(name: string | undefined) {
    if (!name || name.length < 3 || this.users.size >= 8 || this.users.has(name) || COMMON.test(name)) return;
    this.users.set(name, new RegExp(`(?<![\\w<])${name.replace(/[.-]/g, '\\$&')}(?![\\w>])`, 'gi'));
  }
}

/** Lines that are there already, such as the log of a job: one comes back for each. */
export function scrubLines(lines: string[], who?: Who): string[] {
  const c = new ConsoleScrub(who);
  // Without what starts a full-screen program: there is none in a log.
  // eslint-disable-next-line no-control-regex
  return lines.map((x) => c.push(`${x.replace(/[\r\n]+/g, ' ').replace(/\x1b\[\??[\d;]*[hlr]/g, '')}\n`).join(' '));
}

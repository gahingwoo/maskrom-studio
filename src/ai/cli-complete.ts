// Completion scripts for four shells, made from the table of commands. They
// hold only fixed words (commands, options, boards, tasks) and never call
// the app.
import { SIMPLE_BOARDS } from '../woa/simple-mode';
import { COMMANDS, GLOBAL, OPTIONS, type Command } from './cli-text';
import { TASKS } from './tools';

export const SHELLS = ['bash', 'zsh', 'fish', 'powershell'];

const shown = COMMANDS.filter((c) => !c.hidden);
const first = [...new Set(shown.map((c) => c.name.split(' ')[0]))];
const serial = shown.filter((c) => c.name.startsWith('serial ')).map((c) => c.name.slice(7));
const options = (c: Command) => [...c.options, ...GLOBAL].map((k) => `--${k}`);
/** The values of the n-th word after the command. */
const values = (c: Command, n: number): string[] => {
  const a = c.args[n]?.replace(/[[\]]/g, '');
  return a === 'BOARD' ? SIMPLE_BOARDS : a === 'TASK' ? TASKS : a === 'SHELL' ? SHELLS : a === 'COMMAND' ? first : [];
};
const VALUES: Record<string, string> = { lang: 'en zh-CN' };
/** Options that name a file: the shell's own completion of files. */
const FILES = ['iso', 'armbian'];
const noFile = Object.keys(OPTIONS).filter((k) => OPTIONS[k].value && !VALUES[k] && !FILES.includes(k)).map((k) => `--${k}`);
const named = [...noFile, '--lang', ...FILES.map((k) => `--${k}`)];

/** bash and zsh: `c` the command, `n` the number of words after it. */
function posix(reply: (words: string) => string, files: string): string {
  const one = (c: Command) => {
    const by = c.args.map((_a, n) => values(c, n)).map((v, n) => (v.length ? `      ${n}) w="${v.join(' ')}" ;;\n` : '')).join('');
    return `    "${c.name}")\n      o="${options(c).join(' ')}"\n${by ? `      case $n in\n${by}      esac\n` : ''}      ;;\n`;
  };
  return `  case "$prev" in\n    --lang) ${reply('en zh-CN')}; return ;;\n    ${FILES.map((k) => `--${k}`).join('|')}) ${files}; return ;;\n    ${noFile.join('|')}) return ;;\n  esac\n`
    + `  local w="" o=""\n  case "$c" in\n    "") w="${first.join(' ')}" ;;\n    serial) w="${serial.join(' ')}" ;;\n${shown.map(one).join('')}  esac\n  case "$cur" in\n    -*) ${reply('$o')} ;;\n    *) ${reply('$w')} ;;\n  esac\n`;
}
/** Finds the command and counts the words after it: options do not count, nor does the value of one. */
const words = (from: string, to: string, at: string) => `  local c="" n=0 i skip=0 x\n  for ((i = ${from}; i < ${to}; i++)); do\n    x="${at}"\n    if ((skip)); then skip=0; continue; fi\n    case "$x" in\n      ${named.join('|')}) skip=1 ;;\n      -*) ;;\n`
  + `      *) if [[ -z "$c" ]]; then c="$x"; elif [[ "$c" == serial ]]; then c="serial $x"; else n=$((n + 1)); fi ;;\n    esac\n  done\n`;

const BASH = `# maskrom-studio completion for bash
_maskrom_studio() {
  local cur="\${COMP_WORDS[COMP_CWORD]}" prev="\${COMP_WORDS[COMP_CWORD-1]}"
  COMPREPLY=()
${words('1', 'COMP_CWORD', '${COMP_WORDS[i]}')}${posix((x) => `COMPREPLY=($(compgen -W "${x}" -- "$cur"))`, 'compopt -o filenames 2>/dev/null; COMPREPLY=($(compgen -f -- "$cur"))')}}
complete -F _maskrom_studio maskrom-studio
`;

const ZSH = `#compdef maskrom-studio
# maskrom-studio completion for zsh
_maskrom_studio() {
  local cur="\${words[CURRENT]}" prev="\${words[CURRENT-1]}"
${words('2', 'CURRENT', '${words[i]}')}${posix((x) => `compadd -- \${=:-${x}}`, '_files')}}
if [[ "\${funcstack[1]}" == _maskrom_studio ]]; then _maskrom_studio "$@"; else compdef _maskrom_studio maskrom-studio; fi
`;

const quote = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
const FISH = () => {
  const out = ['# maskrom-studio completion for fish', 'complete -c maskrom-studio -f'];
  const add = (when: string, what: string) => out.push(`complete -c maskrom-studio -n ${quote(when)} ${what}`);
  for (const c of shown.filter((x) => !x.name.includes(' '))) add('__fish_use_subcommand', `-a ${c.name} -d ${quote(c.what[0])}`);
  add('__fish_use_subcommand', "-a serial -d 'the serial console of a board'");
  for (const c of shown) {
    const [a, b] = c.name.split(' ');
    const seen = `__fish_seen_subcommand_from ${a}${b ? `; and __fish_seen_subcommand_from ${b}` : ''}`;
    if (b) add(`__fish_seen_subcommand_from ${a}; and not __fish_seen_subcommand_from ${serial.join(' ')}`, `-a ${b} -d ${quote(c.what[0])}`);
    // The first value, and after a board its tasks.
    c.args.forEach((_x, n) => {
      const v = values(c, n);
      if (v.length) add(`${seen}; and ${n ? '' : 'not '}__fish_seen_subcommand_from ${values(c, 0).join(' ')}${n ? `; and not __fish_seen_subcommand_from ${v.join(' ')}` : ''}`, `-a ${quote(v.join(' '))}`);
    });
    for (const k of c.options) add(seen, `-l ${k}${FILES.includes(k) ? ' -r -F' : OPTIONS[k].value ? ' -x' : ''} -d ${quote(OPTIONS[k].what[0])}`);
  }
  for (const k of GLOBAL) out.push(`complete -c maskrom-studio -l ${k}${VALUES[k] ? ` -x -a ${quote(VALUES[k])}` : ''} -d ${quote(OPTIONS[k].what[0])}`);
  return `${out.join('\n')}\n`;
};

const ps = (x: string[]) => `@(${x.map((v) => `'${v}'`).join(', ')})`;
const POWERSHELL = () => `# maskrom-studio completion for PowerShell
Register-ArgumentCompleter -Native -CommandName maskrom-studio, maskrom-studio.cmd -ScriptBlock {
  param($word, $ast, $cursor)
  $table = @{
${shown.map((c) => `    '${c.name}' = @{ o = ${ps(options(c))}; a = @(${c.args.map((_a, n) => `, ${ps(values(c, n))}`).join('; ')}) }`).join('\n')}
  }
  $c = ''; $n = 0; $skip = $false; $prev = ''
  foreach ($e in @($ast.CommandElements | Select-Object -Skip 1 | Where-Object { $_.Extent.EndOffset -lt $cursor })) {
    $x = $e.ToString(); $prev = $x
    if ($skip) { $skip = $false; continue }
    if (${ps(named)} -contains $x) { $skip = $true; continue }
    if ($x.StartsWith('-')) { continue }
    if ($c -eq '') { $c = $x } elseif ($c -eq 'serial') { $c = "serial $x" } else { $n++ }
  }
  if ($skip) { $all = if ($prev -eq '--lang') { @('en', 'zh-CN') } else { @() } }
  elseif ($c -eq '') { $all = ${ps(first)} }
  elseif ($c -eq 'serial') { $all = ${ps(serial)} }
  elseif (-not $table.ContainsKey($c)) { $all = @() }
  elseif ($word.StartsWith('-')) { $all = $table[$c].o }
  elseif ($n -lt $table[$c].a.Count) { $all = $table[$c].a[$n] }
  else { $all = @() }
  $all | Where-Object { $_ -like "$word*" } | ForEach-Object { [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterValue', $_) }
}
`;

export const completion = (shell: string): string => (shell === 'bash' ? BASH : shell === 'zsh' ? ZSH : shell === 'fish' ? FISH() : POWERSHELL());

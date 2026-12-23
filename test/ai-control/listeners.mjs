// The network addresses the processes given, and their children, listen on.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, readlinkSync } from 'node:fs';

export function family(pids) {
  const all = new Set(pids);
  if (process.platform !== 'linux') return all;
  const parent = new Map();
  for (const p of readdirSync('/proc')) if (/^\d+$/.test(p)) try { const s = readFileSync(`/proc/${p}/stat`, 'utf8'); parent.set(Number(p), Number(s.slice(s.lastIndexOf(')') + 2).split(' ')[1])); } catch { /* gone */ }
  for (let more = true; more;) { more = false; for (const [p, q] of parent) if (all.has(q) && !all.has(p)) { all.add(p); more = true; } }
  return all;
}
/** [{ address, port }], or null where this cannot be told. */
export function listeners(pids) {
  if (process.platform === 'linux') {
    const inodes = new Set();
    for (const p of family(pids)) try { for (const f of readdirSync(`/proc/${p}/fd`)) try { const m = /^socket:\[(\d+)\]$/.exec(readlinkSync(`/proc/${p}/fd/${f}`)); if (m) inodes.add(m[1]); } catch { /* closed */ } } catch { /* gone */ }
    const out = [];
    for (const f of ['tcp', 'tcp6']) for (const l of readFileSync(`/proc/net/${f}`, 'utf8').split('\n').slice(1)) {
      const c = l.trim().split(/\s+/);
      if (c[3] !== '0A' || !inodes.has(c[9])) continue;
      const [a, port] = c[1].split(':');
      const loop = f === 'tcp' ? a.endsWith('7F') : a === '00000000000000000000000001000000' || (a.startsWith('0000000000000000FFFF0000') && a.endsWith('7F'));
      out.push({ address: a, port: parseInt(port, 16), loopback: loop });
    }
    return out;
  }
  if (process.platform === 'win32') {
    const script = `$a=@(${[...pids].join(',')});$p=Get-CimInstance Win32_Process|Select ProcessId,ParentProcessId;do{$n=$a.Count;$a=@($a+@($p|?{$a -contains $_.ParentProcessId}|%{$_.ProcessId})|Select -Unique)}while($a.Count -ne $n);@(Get-NetTCPConnection -State Listen|?{$a -contains $_.OwningProcess}|%{"$($_.LocalAddress) $($_.LocalPort)"}) -join "\`n"`;
    return execFileSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8' }).split('\n').map((x) => x.trim()).filter(Boolean).map((l) => { const [address, port] = l.split(' '); return { address, port: Number(port), loopback: address === '::1' || address.startsWith('127.') }; });
  }
  return null;
}

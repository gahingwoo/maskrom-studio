// Something for Windows to do itself at its next start, once: a service that
// runs one command line and deletes itself. Windows makes new files with the
// right owner and rights that way, and puts driver packages in and out with
// its own tool, which nobody should do from outside. The command is written
// in plain words, so that everybody can read in the registry what it does.

export const TASK_SERVICE = 'MaskromStudioRepair';
/** Its notes and the exported driver packages, on the board. */
export const TASK_FOLDER = 'ProgramData\\MaskromStudio';
const DIR = '%SystemDrive%\\ProgramData\\MaskromStudio';

/**
 * `start` lets the service's own process end at once: the service manager then does not wait for it, and does not
 * end the work after its 30 seconds.
 */
export function taskCommand(steps: string): string {
  const inner = `(${steps}) >>${DIR}\\repair.log 2>&1 & sc delete ${TASK_SERVICE}`;
  const line = `%SystemRoot%\\System32\\cmd.exe /d /c start "" /b cmd.exe /d /c "mkdir ${DIR} & icacls ${DIR} /inheritance:r /grant:r *S-1-5-32-544:(OI)(CI)F *S-1-5-18:(OI)(CI)F & ${inner}"`;
  if (line.length > 7000) throw new Error('The command for the next start is too long.');
  return line;
}

export interface SshKey { kind: string; data: string }

/** One public key of an OpenSSH .pub file. The comment, often name@computer, is left out. */
export function parseKey(text: string): SshKey | null {
  const m = /^\s*(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(?:256|384|521)|sk-ssh-ed25519@openssh\.com|sk-ecdsa-sha2-nistp256@openssh\.com) ([A-Za-z0-9+/]{40,2000}={0,2})(?:[ \t][^\r\n]*)?\s*$/.exec(text);
  if (!m) return null;
  let raw: string;
  try { raw = atob(m[2]); } catch { return null; }
  // The key says its own kind again inside.
  const n = (raw.charCodeAt(0) << 24) | (raw.charCodeAt(1) << 16) | (raw.charCodeAt(2) << 8) | raw.charCodeAt(3);
  return raw.slice(4, 4 + n) === m[1] ? { kind: m[1], data: m[2] } : null;
}

const KEYS = '%SystemDrive%\\ProgramData\\ssh\\administrators_authorized_keys';
/** sshd takes the file only when nobody but Administrators and SYSTEM may change it; by number, as the names are translated. */
const RIGHTS = `icacls ${KEYS} /inheritance:r /grant:r *S-1-5-32-544:F *S-1-5-18:F`;
const mark = (k: SshKey) => k.data.slice(-80);

export const addKey = (k: SshKey): string => taskCommand(`(findstr /l /c:${mark(k)} ${KEYS} || (echo.& echo ${k.kind} ${k.data} maskrom-studio)>>${KEYS}) & ${RIGHTS}`);
export const removeKey = (k: SshKey): string => taskCommand(`findstr /v /l /c:${mark(k)} ${KEYS} >${KEYS}.new & move /y ${KEYS}.new ${KEYS} & ${RIGHTS}`);

const OEM = /^oem\d+\.inf$/i;
const PLAIN = /^[A-Za-z0-9.-]+$/;
export const keptName = (service: string, version: string): string => `${service}-${version}`;

/** Takes the package that is in use out, after a copy of it was put beside; Windows then takes the next one it has. */
export function goBack(service: string, inf: string, version: string): string {
  if (!OEM.test(inf) || !PLAIN.test(service) || !PLAIN.test(version)) throw new Error('This driver was not installed as a package.');
  const to = `${DIR}\\${keptName(service, version)}`;
  return taskCommand(`mkdir ${to} & pnputil /export-driver ${inf} ${to} && pnputil /delete-driver ${inf} /uninstall /force`);
}

/** Puts the package that was taken out in again. */
export function goForward(service: string, version: string): string {
  if (!PLAIN.test(service) || !PLAIN.test(version)) throw new Error('A name that cannot be used.');
  const from = `${DIR}\\${keptName(service, version)}`;
  return taskCommand(`pnputil /add-driver ${from}\\*.inf /subdirs /install && rmdir /s /q ${from}`);
}

// The page's only way to the main process: window.imager (see shared/ipc.ts).
import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { AiInfo, ImagerApi, JobProgress } from '../shared/ipc';
import type { AiState, PageRequest } from '../main/ai-server';
import type { Held } from '../main/resources';
import type { Lines, SerialState } from '../shared/serial';
import type { TestMode } from '../shared/maskrom-host';

const info = ipcRenderer.sendSync('app:info') as { platform: string; version: string; dataDir: string; systemLocale?: string; timeZone?: string; testWorker?: string; rockusb?: { test: TestMode; blockSectors: number }; usbDiskTest?: boolean };

const on = <T>(channel: string, cb: (v: T) => void) => {
  const h = (_e: unknown, v: T) => cb(v);
  ipcRenderer.on(channel, h);
  return () => { ipcRenderer.off(channel, h); };
};

/** Only the preload script can tell where a dropped file is; a File the page made itself has no place (main/chosen-file.ts). */
const at = (file?: File) => (file ? { dropped: webUtils.getPathForFile(file) } : undefined);

const api: ImagerApi = {
  ...info,
  releases: (force) => ipcRenderer.invoke('woa:releases', force === true),
  prepareFirmware: (board, fromFile) => ipcRenderer.invoke('woa:prepare-firmware', board, fromFile === true),
  pickFirmware: (board, file) => ipcRenderer.invoke('woa:pick-firmware', board, at(file)),
  prepareWinpe: (kind?: unknown) => ipcRenderer.invoke('woa:prepare-winpe', kind),
  pickWindows: (soc, file) => ipcRenderer.invoke('woa:pick-windows', soc, at(file)),
  hashWindows: (token) => ipcRenderer.invoke('woa:hash-windows', token),
  listArmbian: (board) => ipcRenderer.invoke('restore:list-armbian', board),
  findArmbian: (board, id) => ipcRenderer.invoke('restore:find-armbian', board, id),
  pickArmbian: (board, file) => ipcRenderer.invoke('restore:pick-armbian', board, at(file)),
  prepareArmbian: (board, id) => ipcRenderer.invoke('restore:prepare-armbian', board, id),
  pickFactory: (board, to, file) => ipcRenderer.invoke('restore:pick-factory', board, to, at(file)),
  writeDrive: (req) => ipcRenderer.invoke('restore:write-drive', req),
  prepareFactory: (token) => ipcRenderer.invoke('restore:prepare-factory', token),
  prepareUpgrade: (board, from, file) => ipcRenderer.invoke('upgrade:prepare', board, from, at(file)),
  saveNvdata: (board, data) => ipcRenderer.invoke('upgrade:save-nvdata', board, data),
  reportProblem: (f) => ipcRenderer.invoke('report:open', f),
  saveLog: (f) => ipcRenderer.invoke('report:save-log', f),
  saveBeforeWrite: (board, files, notes) => ipcRenderer.invoke('backup:save-before-write', board, files, notes),
  settingsSchema: (board) => ipcRenderer.invoke('settings:schema', board),
  pickSettingsBackup: () => ipcRenderer.invoke('settings:pick-backup'),
  repairOpen: (on) => ipcRenderer.send('repair:open', on),
  repairKeep: (board, files, notes) => ipcRenderer.invoke('repair:keep', board, files, notes),
  repairNewest: (board, build) => ipcRenderer.invoke('repair:newest', board, build),
  repairPackage: (from, board, build) => ipcRenderer.invoke('repair:package', from, board, build),
  repairPick: (what) => ipcRenderer.invoke('repair:pick', what),
  pickPartitionFile: (file) => ipcRenderer.invoke('parts:pick-file', at(file)),
  pickPartitionFiles: (files) => ipcRenderer.invoke('parts:pick-files', files?.map((f) => at(f))),
  lastPartitionFiles: (board) => ipcRenderer.invoke('parts:last-files', board),
  takeLastPartitionFiles: (board) => ipcRenderer.invoke('parts:take-last', board),
  keepPartitionFiles: (board, files) => ipcRenderer.invoke('parts:keep-files', board, files),
  servePartitionFile: (token) => ipcRenderer.invoke('parts:serve-file', token),
  pickTable: (file) => ipcRenderer.invoke('parts:pick-table', at(file)),
  backupBegin: (name, size) => ipcRenderer.invoke('parts:backup-begin', name, size),
  backupWrite: (token, data) => ipcRenderer.invoke('parts:backup-write', token, data),
  backupEnd: (token, sum) => ipcRenderer.invoke('parts:backup-end', token, sum),
  backupAbort: (token) => ipcRenderer.invoke('parts:backup-abort', token),
  serveWindows: (token) => ipcRenderer.invoke('woa:serve-windows', token),
  boardHere: () => ipcRenderer.invoke('woa:board-here'),
  pickDrivers: (folder) => ipcRenderer.invoke('woa:pick-drivers', at(folder)),
  prepareExtras: (o) => ipcRenderer.invoke('woa:prepare-extras', o),
  writeBoard: (req) => ipcRenderer.invoke('woa:write-board', req),
  hostBuild: (req) => ipcRenderer.invoke('woa:host-build', req),
  usbDrive: (token) => ipcRenderer.invoke('usbdrive:now', token),
  ejectUsbDrive: (token) => ipcRenderer.invoke('usbdrive:eject', token),
  showUsbDrive: (token, path) => ipcRenderer.invoke('usbdrive:show', token, path),
  listDrives: (minSize) => ipcRenderer.invoke('drives:list', minSize),
  writeWinpeStick: (device, drive) => ipcRenderer.invoke('woa:write-stick', device, drive),
  cancel: () => ipcRenderer.invoke('job:cancel'),
  skipCheck: () => ipcRenderer.invoke('job:skip-check'),
  cacheInfo: () => ipcRenderer.invoke('cache:info'),
  clearCache: (o) => ipcRenderer.invoke('cache:clear', o),
  onProgress: (cb) => on<JobProgress>('job:progress', cb),
  getLoader: (name, job) => ipcRenderer.invoke('maskrom:loader', name, job),
  boardShowsDisk: () => ipcRenderer.invoke('usbdisk:shown'),
  maskromPnp: () => ipcRenderer.invoke('maskrom:pnp'),
  servedProblem: (tokens) => ipcRenderer.invoke('woa:served-problem', tokens),
  releaseServed: (token) => ipcRenderer.invoke('woa:release', token),
  onUsbChoice: (cb) => on('usb:choose', cb),
  answerUsbChoice: (id) => ipcRenderer.send('usb:answer', id),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (s) => ipcRenderer.invoke('settings:set', s),
  checkUpdate: (force) => ipcRenderer.invoke('update:check', force),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  cancelUpdate: () => ipcRenderer.invoke('update:cancel'),
  restartApp: () => ipcRenderer.invoke('update:restart'),
  onUpdateStage: (cb) => on<string>('update:stage', cb),
  onUpdateLog: (cb) => on<string>('update:log', cb),
  copyText: (text) => ipcRenderer.invoke('clipboard:write', text),
  onUpdateProgress: (cb) => on<{ bytes: number; total: number }>('update:progress', cb),
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
  setTheme: (t) => ipcRenderer.send('theme', t),
  setBusy: (ask) => ipcRenderer.send('app:busy', ask),
  resources: {
    list: () => ipcRenderer.invoke('resources:list'),
    onChange: (cb) => on<Held[]>('resources:changed', cb),
  },
  serial: {
    get: () => ipcRenderer.invoke('serial:get'),
    ports: () => ipcRenderer.invoke('serial:ports'),
    open: (id, speed, dtr, anyway) => ipcRenderer.invoke('serial:open', id, speed, dtr === true, anyway === true),
    close: () => ipcRenderer.invoke('serial:close'),
    clear: () => ipcRenderer.invoke('serial:clear'),
    save: () => ipcRenderer.invoke('serial:save'),
    refuse: (key) => ipcRenderer.invoke('serial:refuse', key),
    allowRead: (key, yes) => ipcRenderer.invoke('serial:allow-read', key, yes === true),
    type: (what) => ipcRenderer.invoke('serial:type', what),
    allowSend: (key, yes, free) => ipcRenderer.invoke('serial:allow-send', key, yes === true, free === true),
    allowLine: (id, yes, free) => ipcRenderer.invoke('serial:allow-line', id, yes === true, free === true),
    stopSend: () => ipcRenderer.invoke('serial:stop-send'),
    onState: (cb) => on<SerialState>('serial:changed', cb),
    onLines: (cb) => on<Lines>('serial:lines', cb),
  },
  commandLine: { state: () => ipcRenderer.invoke('cli:state'), set: (v) => ipcRenderer.invoke('cli:set', v === true) },
  ai: {
    state: () => ipcRenderer.invoke('ai:state') as Promise<AiInfo>,
    set: (v) => ipcRenderer.invoke('ai:set', v === true),
    computer: () => ipcRenderer.invoke('ai:computer'),
    clients: () => ipcRenderer.invoke('ai:clients'),
    addToClient: (id) => ipcRenderer.invoke('ai:add-client', id),
    allow: (key, yes) => ipcRenderer.invoke('ai:allow', key, yes === true),
    canBe: (kind, path) => ipcRenderer.invoke('ai:can-be', kind, path),
    windowsAt: (path, soc, by) => ipcRenderer.invoke('ai:windows-at', path, soc, by),
    windowsSame: (token, path) => ipcRenderer.invoke('ai:windows-same', token, path),
    armbianAt: (path, board, by) => ipcRenderer.invoke('ai:armbian-at', path, board, by),
    armbianSame: (id, path) => ipcRenderer.invoke('ai:armbian-same', id, path),
    onState: (cb) => on<AiState>('ai:changed', cb),
    onRequest: (cb) => on<{ n: number; req: PageRequest }>('ai:request', ({ n, req }) => cb(n, req)),
    reply: (n, answer) => ipcRenderer.send('ai:reply', n, answer),
    attention: () => ipcRenderer.send('ai:attention'),
    setLang: (l) => ipcRenderer.send('ai:lang', l),
  },
};

// The page hands over one end of each of the MaskROM worker's channels; a port cannot go through window.imager.
window.addEventListener('message', (e) => {
  if (e.source !== window || e.ports.length !== 1) return;
  const type = (e.data as { type?: string } | null)?.type;
  if (type === 'maskrom-rockusb') ipcRenderer.postMessage('maskrom:rockusb', null, [...e.ports]);
  if (type === 'maskrom-usbdisk') ipcRenderer.postMessage('maskrom:usbdisk', null, [...e.ports]);
});

contextBridge.exposeInMainWorld('imager', api);

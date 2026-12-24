// Every message of the page to the main process comes through here: it counts only from the main frame of the app's
// own window, showing the app's own address. A frame inside the page, another window or a page that got somewhere
// else is not the app, whatever it sends. No Electron import: the tests use it with made-up windows.

interface Frame { url?: string }
interface Sender { isDestroyed?(): boolean; mainFrame?: Frame | null }
interface Win { isDestroyed(): boolean; webContents: Sender }
export interface IpcEvent { sender?: unknown; senderFrame?: Frame | null; returnValue?: unknown }

const originOf = (url: string | undefined): string => {
  try { const u = new URL(url ?? ''); return `${u.protocol}//${u.host}`; } catch { return ''; }
};

/** Whether this message comes from the app's own page. */
export function fromApp(e: IpcEvent, win: Win | null | undefined, origin: string): boolean {
  if (!win || win.isDestroyed()) return false;
  const wc = win.webContents;
  if (!wc || wc.isDestroyed?.() || e.sender !== wc) return false;
  let frame: Frame | null | undefined;
  // Electron throws for a frame that is gone.
  try { frame = e.senderFrame; } catch { return false; }
  return !!frame && frame === wc.mainFrame && originOf(frame.url) === origin;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Fn = (e: any, ...args: any[]) => any;
interface Ipc { handle(channel: string, fn: Fn): void; on(channel: string, fn: Fn): unknown }

/** `ipc` (Electron's ipcMain) whose handlers run for the app's own page only. */
export function guardIpc<E extends IpcEvent>(ipc: Ipc, win: () => Win | null | undefined, origin: string) {
  return {
    handle(channel: string, fn: (e: E, ...args: any[]) => unknown): void { // eslint-disable-line @typescript-eslint/no-explicit-any
      ipc.handle(channel, ((e: E, ...args: unknown[]) => {
        if (!fromApp(e, win(), origin)) throw new Error(`${channel}: not from the app's page`);
        return fn(e, ...args);
      }) as Fn);
    },
    on(channel: string, fn: (e: E, ...args: any[]) => void): void { // eslint-disable-line @typescript-eslint/no-explicit-any
      ipc.on(channel, ((e: E, ...args: unknown[]) => {
        // A page that waits for the answer (sendSync) gets one, so it does not hang.
        if (!fromApp(e, win(), origin)) { try { e.returnValue = null; } catch { /* not a waiting one */ } return; }
        fn(e, ...args);
      }) as Fn);
    },
  };
}

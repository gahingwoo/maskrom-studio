// Every download of the main process goes through here: https from the first
// address to the one the answer came from. A redirect to plain http is not
// followed up: its answer is thrown away. This computer itself (the tests'
// servers) may answer without TLS, in an unpackaged run only: an installed app
// is not sent to a program that listens on this computer.

import type { FetchFn } from './release-download';

function safe(url: string, local: boolean): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || (local && u.protocol === 'http:' && u.hostname === '127.0.0.1');
  } catch { return false; }
}

type Init = NonNullable<Parameters<FetchFn>[1]> & { method?: string };

/** `net` (Electron's net.fetch) that refuses an address or an answer without TLS. `local`: whether this computer may answer without it. */
export function httpsOnly(net: (url: string, init?: RequestInit) => Promise<Response>, local: () => boolean = () => true) {
  return async (url: string, init?: Init | RequestInit): Promise<Response> => {
    if (!safe(url, local())) throw new Error(`${url} is not an https address. Nothing was downloaded.`);
    const r = await net(url, init as RequestInit);
    if (r.url && !safe(r.url, local())) {
      await r.body?.cancel().catch(() => {});
      throw new Error(`The download was redirected to ${new URL(r.url).host} without https. Nothing was used.`);
    }
    return r;
  };
}

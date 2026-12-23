// Every download of the main process goes through here: https from the first
// address to the one the answer came from. A redirect to plain http is not
// followed up: its answer is thrown away. This computer itself (the tests'
// servers) may answer without TLS.

import type { FetchFn } from './release-download';

function safe(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || (u.protocol === 'http:' && u.hostname === '127.0.0.1');
  } catch { return false; }
}

type Init = NonNullable<Parameters<FetchFn>[1]> & { method?: string };

/** `net` (Electron's net.fetch) that refuses an address or an answer without TLS. */
export function httpsOnly(net: (url: string, init?: RequestInit) => Promise<Response>) {
  return async (url: string, init?: Init | RequestInit): Promise<Response> => {
    if (!safe(url)) throw new Error(`${url} is not an https address. Nothing was downloaded.`);
    const r = await net(url, init as RequestInit);
    if (r.url && !safe(r.url)) {
      await r.body?.cancel().catch(() => {});
      throw new Error(`The download was redirected to ${new URL(r.url).host} without https. Nothing was used.`);
    }
    return r;
  };
}

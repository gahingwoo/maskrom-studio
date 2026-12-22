// A failed download, as one string from the main process to the page: what went
// wrong, then the address and the cache file name in brackets. The page says it
// is the network, which server, and that the file may be put there by hand.

export function downloadError(why: string, url: string, file: string | null): string {
  return `${why} [${url}${file ? ` as ${file}` : ''}]`;
}

export interface DownloadError { why: string; url: string; host: string; file: string | null }

/** The parts of a downloadError() string; null for any other message. */
export function parseDownloadError(message: string): DownloadError | null {
  const m = /^([^]*) \[(https?:\/\/([^/\s]+)\/\S*)(?: as ([^\]]+))?\]$/.exec(message);
  return m && { why: m[1], url: m[2], host: m[3], file: m[4] ?? null };
}

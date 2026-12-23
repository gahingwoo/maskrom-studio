// What a list of releases may say about where files are. The lists come from
// the catalog, GitHub's API or a saved copy (release-source.ts), and they
// name both a file's address and its SHA-256, so the checksum alone does not
// tell whose file it is. A file is taken only from the release it is listed
// in: the address must be the one GitHub gives that repository, tag and name.

import type { GithubRelease } from './releases';

/** The tags and file names the releases have: no folders, nothing hidden, nothing a file system reads as something else. */
const PLAIN = /^[A-Za-z0-9_][\w.+-]{0,199}$/;
/** Windows takes these for devices, whatever comes after the dot. */
const DEVICE = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;

export function plainName(name: unknown): name is string {
  return typeof name === 'string' && PLAIN.test(name) && !name.endsWith('.') && !DEVICE.test(name);
}

/** Whether `url` is the address of the file `name` in the release `tag` of `repo`. */
export function isReleaseFile(url: unknown, repo: string, tag: unknown, name: unknown): boolean {
  if (!plainName(tag) || !plainName(name)) return false;
  const base = `https://github.com/${repo}/releases/download`;
  return url === `${base}/${tag}/${name}` || url === `${base}/${encodeURIComponent(tag)}/${encodeURIComponent(name)}`;
}

/** What is wrong with a repository's list; null when every file in it is its own release's. */
export function listProblem(repo: string, list: unknown): string | null {
  if (!Array.isArray(list)) return `${repo}: not a list`;
  for (const r of list as Array<Partial<GithubRelease> | null>) {
    if (!plainName(r?.tag_name)) return `${repo}: a release with the tag ${JSON.stringify(r?.tag_name)}`;
    if (!Array.isArray(r!.assets)) return `${repo} ${r!.tag_name}: no list of files`;
    const bad = r!.assets.find((a) => !isReleaseFile(a?.browser_download_url, repo, r!.tag_name, a?.name));
    if (bad !== undefined) return `${repo} ${r!.tag_name}: ${JSON.stringify(bad?.name)} is not a file of this release`;
  }
  return null;
}

/** The list without the releases and files that are not the repository's own, and without other pages' links. */
export function ownReleases(repo: string, list: GithubRelease[]): GithubRelease[] {
  return list.filter((r) => plainName(r?.tag_name) && Array.isArray(r.assets)).map((r) => {
    const { html_url: page, ...rest } = r;
    return { ...rest, ...(typeof page === 'string' && page.startsWith(`https://github.com/${repo}/releases/`) ? { html_url: page } : {}),
      assets: r.assets.filter((a) => isReleaseFile(a?.browser_download_url, repo, r.tag_name, a?.name)) };
  });
}

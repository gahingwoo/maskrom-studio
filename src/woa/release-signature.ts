// The signature on a release's list of checksums. The list and the files it
// names come from the same place, so whoever can change one can change the
// other; the key is not there. It is made by scripts/sign-release.sh with
// `ssh-keygen -Y sign` and lies in the release as SHA256SUMS.txt.sig.
//
// The format is OpenSSH's (PROTOCOL.sshsig), Ed25519 only. Its namespace
// names the repository and the tag, so a signature taken from another
// release does not fit. Several signatures may follow each other in the
// file, for a change of keys: one good one is enough.

import { createHash, createPublicKey, verify } from 'node:crypto';
import { CI_TAG } from '../shared/channel';
import type { ReleaseSignature, SignatureFault } from '../shared/release-signature';
import { compareVersions } from '../shared/update';
import { SIGNING, type SigningPolicy, type TrustedKey } from './release-keys';
import { parseSums, sumsAsset, type Fetch, type GithubRelease } from './releases';

/** What a signature is made for. sign-release.sh writes the same. */
export const signingName = (repo: string, tag: string): string => `release:${repo}:${tag}`;

const BLOCK = /-----BEGIN SSH SIGNATURE-----([A-Za-z0-9+/=\s]+)-----END SSH SIGNATURE-----/g;
const MAX_BLOCKS = 4;
const TYPE = 'ssh-ed25519';
/** An Ed25519 public key as DER, up to its 32 bytes. */
const SPKI = Buffer.from('302a300506032b6570032100', 'hex');
const str = (b: Buffer | string): Buffer => { const d = Buffer.from(b as string); const n = Buffer.alloc(4); n.writeUInt32BE(d.length); return Buffer.concat([n, d]); };

/** The length-prefixed strings `b` consists of, exactly `count` of them. */
function strings(b: Buffer, count: number): Buffer[] {
  const out: Buffer[] = [];
  let at = 0;
  while (out.length < count) {
    const n = b.readUInt32BE(at); // throws past the end
    if (at + 4 + n > b.length) throw new Error('too short');
    out.push(b.subarray(at + 4, at + 4 + n));
    at += 4 + n;
  }
  if (at !== b.length) throw new Error('too long');
  return out;
}

interface Block { key: string; raw: Buffer; name: string; reserved: Buffer; hash: string; signature: Buffer }

function readBlock(base64: string): Block | null {
  try {
    const b = Buffer.from(base64.replace(/\s+/g, ''), 'base64');
    if (b.subarray(0, 6).toString('latin1') !== 'SSHSIG' || b.readUInt32BE(6) !== 1) return null;
    const [pub, name, reserved, hash, sig] = strings(b.subarray(10), 5);
    const [pubType, raw] = strings(pub, 2);
    const [sigType, signature] = strings(sig, 2);
    if (pubType.toString() !== TYPE || sigType.toString() !== TYPE || raw.length !== 32 || signature.length !== 64) return null;
    if (!['sha512', 'sha256'].includes(hash.toString())) return null;
    return { key: pub.toString('base64'), raw, name: name.toString(), reserved, hash: hash.toString(), signature };
  } catch { return null; }
}

function fits(b: Block, message: Uint8Array): boolean {
  const signed = Buffer.concat([Buffer.from('SSHSIG'), str(b.name), str(b.reserved), str(b.hash), str(createHash(b.hash).update(message).digest())]);
  try { return verify(null, signed, createPublicKey({ key: Buffer.concat([SPKI, b.raw]), format: 'der', type: 'spki' }), b.signature); } catch { return false; }
}

/** A tag compareVersions can order; any other is never "before" or "until" anything. */
const isVersion = (tag: string) => /^v?\d+(\.\d+)*(-[\w.-]+)?$/.test(tag);
const atMost = (tag: string, last: string | undefined) => last !== undefined && isVersion(tag) && compareVersions(tag, last) <= 0;

/** Whether `text` (the .sig file) signs `message` for this release with one of `keys`. */
export function checkSignature(message: Uint8Array, text: string, repo: string, tag: string, keys: TrustedKey[]): ReleaseSignature {
  // The most telling of the reasons, when none of them fits.
  const order: SignatureFault[] = ['changed', 'release', 'old-key', 'key', 'format'];
  let worst: ReleaseSignature = { state: 'wrong', fault: 'format' };
  const no = (fault: SignatureFault) => { if (order.indexOf(fault) < order.indexOf(worst.fault!)) worst = { state: 'wrong', fault }; };
  for (const [, body] of [...text.matchAll(BLOCK)].slice(0, MAX_BLOCKS)) {
    const b = readBlock(body);
    if (!b) continue;
    const key = keys.find((k) => k.key === b.key);
    if (!key) { no('key'); continue; }
    if (key.use === 'revoked' || (key.use === 'retired' && !atMost(tag, key.until?.[repo]))) { no('old-key'); continue; }
    if (b.name !== signingName(repo, tag)) { no('release'); continue; }
    if (!fits(b, message)) { no('changed'); continue; }
    return { state: 'signed', key: key.name };
  }
  return worst;
}

const signs = (repo: string, p: SigningPolicy) => p.mode !== 'off' && p.keys.length > 0 && Object.hasOwn(p.since, repo);

/**
 * What the signature of a release's list of checksums (`list`, as readSums of releases.ts gives it) says; null
 * where nothing is looked at, and then nothing is asked for.
 */
export async function releaseSignature(rel: GithubRelease, repo: string, list: string, fetchFn: Fetch, policy: SigningPolicy = SIGNING): Promise<ReleaseSignature | null> {
  if (policy.mode === 'off' || !policy.keys.length || !Object.hasOwn(policy.since, repo)) return null;
  if (rel.tag_name === CI_TAG) return { state: 'ci' };
  const sums = sumsAsset(rel);
  const sig = sums && rel.assets.find((a) => a.name === `${sums.name}.sig`);
  if (!sig) return { state: isVersion(rel.tag_name) && compareVersions(rel.tag_name, policy.since[repo]) < 0 ? 'before' : 'missing' };
  let text: string;
  try {
    const r = await fetchFn(sig.browser_download_url);
    if (!r.ok) return { state: 'unread' };
    text = await r.text();
  } catch { return { state: 'unread' }; }
  const s = checkSignature(new TextEncoder().encode(list), text, repo, rel.tag_name, policy.keys);
  if (s.state !== 'signed') return s;
  // A file beside the signed list is not covered by it, whatever checksum GitHub gives.
  const named = parseSums(list);
  const extra = rel.assets.find((a) => a !== sums && a !== sig && !named.has(a.name));
  return extra ? { state: 'wrong', fault: 'extra', detail: extra.name } : s;
}

/** The mode "refuse": why a release is not used, or null. The ones without a signature by design stay usable. */
export function refusal(s: ReleaseSignature | null | undefined, project: string, label: string, policy: SigningPolicy = SIGNING): string | null {
  if (policy.mode !== 'refuse' || !s || s.state === 'signed' || s.state === 'ci' || s.state === 'before') return null;
  return `${project} ${label} is not used: ${s.state === 'unread' ? 'its signature could not be downloaded. Try again' : s.state === 'missing' ? 'it has no signature of its makers' : 'its signature does not fit'}.`;
}

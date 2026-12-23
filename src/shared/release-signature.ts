// What the app knows about a release's signature (woa/release-signature.ts
// checks it), for the main process and the page.

export type SignatureState =
  /** The list of checksums is signed for this very release, by a key the app knows. */
  | 'signed'
  /** The rolling ci release: made by a machine, never signed. */
  | 'ci'
  /** From before this repository's releases were signed. */
  | 'before'
  /** It should be signed and is not. */
  | 'missing'
  /** There is a signature, but it could not be downloaded. */
  | 'unread'
  /** There is a signature, and it does not fit. */
  | 'wrong';

export type SignatureFault =
  /** The list is not the one that was signed. */
  | 'changed'
  /** Signed for another release. */
  | 'release'
  /** Signed by a key the app does not know. */
  | 'key'
  /** Signed by a key that was withdrawn, or retired before this release. */
  | 'old-key'
  /** The release has a file the signed list does not name: `detail` is that file. */
  | 'extra'
  /** Not a signature the app can read. */
  | 'format';

export interface ReleaseSignature {
  state: SignatureState;
  /** signed: the name of the key. */
  key?: string;
  fault?: SignatureFault;
  detail?: string;
}

/** How much the page makes of it. Null: nothing to say. */
export function signatureLevel(s: ReleaseSignature | null | undefined): 'info' | 'warning' | 'danger' | null {
  if (!s || s.state === 'signed') return null;
  return s.state === 'wrong' ? 'danger' : s.state === 'ci' || s.state === 'before' ? 'info' : 'warning';
}

/** The page's words for it (renderer/messages.ts), without {name} filled in. */
export const signatureKey = (s: ReleaseSignature): string => (s.state === 'wrong' ? `sig.wrong.${s.fault ?? 'format'}` : `sig.${s.state}`);

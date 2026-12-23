// Whose signature on a release counts, and what the app does without one.
// OFF until there are keys: docs/dev/release-signing.md says how to turn it
// on. scripts/release-signers holds the same keys for ssh-keygen, which the
// signing script and anyone who checks a download by hand use;
// test/release-signing.test.ts compares the two.

export interface TrustedKey {
  /** Shown to nobody but in the log and the guide: "2027 main", "2027 backup". */
  name: string;
  /** The second word of the .pub file: AAAAC3NzaC1lZDI1NTE5... */
  key: string;
  /**
   * active: signs new releases. retired: replaced in the ordinary way, counts for each repository's releases up to `until`.
   * revoked: lost or stolen, counts for nothing; what it signed is signed again with another key.
   */
  use: 'active' | 'retired' | 'revoked';
  /** retired: the last release it signed, by repository. */
  until?: Record<string, string>;
}

export interface SigningPolicy {
  /** off: nothing is looked at. warn: the page says what is wrong, everything still works. refuse: missing, unreadable and wrong ones are not used. */
  mode: 'off' | 'warn' | 'refuse';
  keys: TrustedKey[];
  /** The first signed release of each repository. A repository that is not here is not looked at. */
  since: Record<string, string>;
}

export const SIGNING: SigningPolicy = {
  mode: 'off',
  keys: [],
  since: {},
};

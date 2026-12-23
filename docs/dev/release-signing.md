# Signed releases

Off until there are keys (`mode: 'off'` in `src/woa/release-keys.ts`).

A release's files are checked against its SHA256SUMS.txt and GitHub's
digests. All of that comes from GitHub: whoever can change a release there
can change the checksums with it. A signature made with a key that is never
on GitHub shows such a change.

It covers the list and every file in it: firmware, WinPE, driver package,
tools and the app's packages. It does not show that a build was right when it
was signed, that a newer release exists, or anything about `drivers.tsv`
(read from the repository), Homebrew, `install.sh` and files opened from disk.

## Why ssh-keygen

| | At hand on the three systems | Names the release inside the signature | Check in the app |
|---|---|---|---|
| **ssh-keygen -Y** (OpenSSH, BSD) | yes: Linux, macOS, Windows 10 and later, Git Bash | yes, the namespace | SHA-512 and Ed25519, both in Electron's `node:crypto` |
| minisign (ISC) | to be installed | yes, the trusted comment | needs BLAKE2b, which Electron's crypto lacks: one more package |
| signify (ISC) | to be installed; made for OpenBSD | no | Ed25519 |
| plain Ed25519 (openssl, Apache-2.0) | macOS's own openssl (LibreSSL) differs by version | only with a format of our own | Ed25519 |

All four can be used beside GPL-2.0-only code: the tool is only run, and the
check is the app's own (`src/woa/release-signature.ts`, no dependency). The
key file is encrypted with a passphrase, several keys are a line each, and
anyone can check a download with a tool they already have.

## The signature

`SHA256SUMS.txt.sig` beside the list, made with the namespace
`release:OWNER/REPO:TAG`, so one release's signature does not fit another.
By hand, from a clone of this repository:

```sh
sh scripts/sign-release.sh -c -r gahingwoo/edk2-rk3576 -t 0.7.0 FOLDER
```

## Turn it on

1. Make two keys, main and backup, on separate USB sticks, each with its own
   passphrase: `ssh-keygen -t ed25519 -a 200 -C "2027 main" -f KEY`. On Linux
   the stick needs a file system with permissions (ext4, best inside LUKS):
   ssh-keygen refuses a key that others can read, as on FAT and exFAT.
2. Put both public keys into `src/woa/release-keys.ts` (`key` is the second
   word of the .pub file) and into `scripts/release-signers`, one line each:
   the name with `-` for spaces, then `ssh-ed25519`, then the key.
3. `since`: the first signed release of each repository. Older ones stay
   usable and are called "published before releases were signed".
4. `mode: 'warn'`. Ship that version of the app, then sign every release.
5. `mode: 'refuse'` after some releases without a false warning. Missing,
   unreadable and wrong signatures are then not used; CI builds and older
   releases still are.

## Sign a release

Download the whole release into an empty folder, look at it, then:

```sh
sh scripts/sign-release.sh -r OWNER/REPO -t TAG -k /path/to/KEY FOLDER
```

The script and `scripts/release-signers` work on a computer without network.
It prints the upload command. Start the catalog workflow afterwards: until
the catalog has the signature the app says it is missing. From `refuse` on,
publish as a draft, sign, then publish. A release that changes after it was
signed has to be signed again.

## Change a key

- **In good order:** add the new key as `active`. Sign with the old and the
  new one (`-a` adds the second signature) until few old app versions are
  left; then the old one becomes `retired` with `until`, the last release
  it signed in each repository.
- **Lost:** sign with the backup key, which every app version already knows.
  Add a new backup key in the next version.
- **Stolen, or perhaps stolen:** set it to `revoked`, take it out of
  `scripts/release-signers`, and release the app with that, signed with the
  backup key. Delete its signatures and sign those releases again with the
  backup key. App versions from before still trust the stolen key: say so
  in the release notes and on the project page.

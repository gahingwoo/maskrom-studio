# Releasing

## A version

1. Set the version in package.json and add its section to CHANGELOG.md.
2. Tag `vX.Y.Z` (a release) or `vX.Y.Z-beta.N` (a pre-release) and push the
   tag. The Release workflow checks that the tag matches package.json and
   publishes in two steps, both with `packaging/publish-release.sh`:
   - `release`: as soon as Linux and Windows are built, all ten files with the
     notes from CHANGELOG.md and a line that the macOS files follow.
   - `release-macos`: when a macOS runner has built them, both DMGs are added,
     SHA256SUMS names all twelve files, and the line goes.

   In between, a copy from a DMG is not told about the version, and
   install.sh on a Mac takes the release before it.
3. `macos-arm64` starts the arm64 app from the DMG on Apple silicon. If it
   fails after the DMGs are out, take the arm64 DMG off the release and fix it.
4. The `homebrew-tap` job then opens a pull request to gahingwoo/homebrew-tap
   with the cask for that tag (`maskrom-studio` for a release,
   `maskrom-studio@beta` for a pre-release), written by
   `scripts/bump-cask.mjs` with the SHA-256 of both DMGs. Merge it.

The job needs the repository secret `HOMEBREW_TAP_TOKEN`: a fine-grained
personal access token limited to the repository gahingwoo/homebrew-tap,
with **Contents: Read and write** and **Pull requests: Read and write**.
Create it under GitHub, Settings, Developer settings, Personal access
tokens, Fine-grained tokens, then add it in this repository under Settings,
Secrets and variables, Actions. Without it the job only says it was
skipped; the cask can be written by hand with
`node scripts/bump-cask.mjs vX.Y.Z` and committed to the tap.

## The rolling ci release

Every push to main runs the Release workflow too, and when the Linux and
Windows packages built, its `ci-release` job replaces the pre-release
tagged `ci`: named "CI build <sha> <date>", never marked latest, notes
saying it is untested, all packages plus version-less copies of the macOS
DMGs (`maskrom-studio-macos-arm64.dmg`, `maskrom-studio-macos-x86_64.dmg`)
for the `maskrom-studio@nightly` cask, whose URL never changes. The app's
CI tier and that cask both use it. The app does not offer a ci build that
lacks the file for its own platform.

## The release catalog

`.github/workflows/catalog.yml` makes `catalog.json` every hour and puts it on
the release `catalog`: the lists of every repository the app offers something
from, with SHA256SUMS.txt, FEATURES.json and the driver tables. The app reads
it first (`src/woa/release-source.ts`). `scripts/catalog.mjs` makes it with the
app's own readers, refuses to list a file that is not there, and with `--check`
compares it with GitHub. After a release in one of those repositories, start
the workflow by hand or wait for the hour. Without the workflow:
`GH_TOKEN=$(gh auth token) sh scripts/catalog-publish.sh`.

`armbianPrereleases` in it are the newest pre-release and the newest promoted
release of armbian/community with images for our boards, those files only (`src/woa/armbian-prerelease.ts`). When GitHub
does not give them, the catalog is made without that part and the app asks
GitHub itself. 0.5.0 does not read it.

### Switch a feature on or off

`catalog/features.json`, for 0.5.2 and later, on every system:
[features](features.md).

### Open or close a MaskROM job on Windows

For 0.4.1 to 0.5.1; later versions read this file too, after the one above.

`catalog/windows-maskrom.json` goes into the catalog as it is, and the app
(0.4.1 or later) follows it at its next start: a push to main that changes it
starts the workflow. `WINDOWS_OPEN` in `src/shared/maskrom-host.ts`, where the
names of the functions are too, stays the minimum.

```json
{
  "open": { "firmware": ["tspi3m"] },
  "closed": [
    { "function": "windows-emmc", "board": "tspi3m", "fixedIn": "0.4.2",
      "reason": { "en": "The write can stop at 50%.", "zh-CN": "写入可能停在 50%。" } }
  ]
}
```

- A closed entry wins over everything but the test modes. The page shows its
  reason, one line of at most 160 characters in each language, as plain text.
- `fixedIn` is optional: from that version of the app on the entry does not
  count.
- Names a version does not know are ignored by it, so a wrong name would
  close nothing: the unit tests and the workflow refuse the file then.
- Without the catalog the app uses the built-in list, less what the catalog
  closed when it was last read.

## macOS runners

GitHub has too few arm64 Macs (since November 2026; it expects more in January
and February 2027). A job that gets none is cancelled after about 15 minutes:
"The job was not acquired by Runner of type hosted even after multiple
attempts". So:

- One Intel job (`macos-15-intel`) builds both DMGs
  (`packaging/build-macos.sh`). To build them on Apple silicon, set the
  repository variable `MACOS_RUNNER` to `macos-15`.
- macOS jobs run one at a time per kind of runner (the concurrency groups
  `macos-intel` and `macos-arm64`). A version tag's job cancels the others,
  which run again after it. Do not push a second tag before the first one's
  DMGs are out: it would cancel them.
- CI's macOS job runs on main, and on a branch when files it tests changed
  (`scripts/mac-files.sh`). By hand: `gh workflow run ci.yml --ref BRANCH -f
  macos=true` or `false`.
- Only the DMGs, from any branch: `gh workflow run release.yml --ref BRANCH
  -f only_macos=true`.

## Retries

`retry.yml` runs the failed jobs of a Release or CI run of main or a version
tag again, with the jobs that depend on them (`scripts/retry-run.sh`):

- A job failed: up to three attempts. What fails three times needs a look.
- No macOS runner came: up to 20 attempts for a tag (about five hours), three
  for main. After that: `gh run rerun RUN --failed`, within 30 days.
- A tag took the macOS runner from main's job: again, behind the tag's.
- Cancelled by a person, or no longer main's newest commit: left alone.

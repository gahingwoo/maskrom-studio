# Releasing

## A version

1. Set the version in package.json and add its section to CHANGELOG.md.
2. Tag `vX.Y.Z` (a release) or `vX.Y.Z-beta.N` (a pre-release) and push the
   tag. The Release workflow builds every package, checks that the tag
   matches package.json, and publishes the GitHub release with the notes
   from CHANGELOG.md; a tag with a suffix becomes a pre-release. It is
   published only when every platform built: both macOS DMGs, both Windows
   installers and zips, Linux AppImage, .deb and .rpm for both CPUs.
3. The `homebrew-tap` job then opens a pull request to gahingwoo/homebrew-tap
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

## Retries

`retry.yml` runs the failed jobs of a failed Release or CI run of main or a version tag again, up to
two more attempts, together with the jobs that depend on them. A failure
that survives three attempts is real and needs a look.

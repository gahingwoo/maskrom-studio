# Features: switch them on and off

Every feature is in the released app. Whether people can use it is decided
here, without a new version.

`src/shared/features.ts` has the one list (`FEATURES`) and the one question,
`feature(id, board, here)`. The pages, the assistant, the command line and the
main process all ask it.

| It answers | When | What people see |
|---|---|---|
| `open` | the code supports the board, and it is on | the feature |
| `closed` | it is off | the feature with the reason, and what they can do now |
| `hidden` | it is `unreleased`, and nothing opened it | nothing |
| `none` | the code does not support the board | nothing |

## Switch something

1. Edit `catalog/features.json` on main.
2. Push. The workflow `catalog.yml` checks the file and publishes it, which
   takes about two minutes. A mistake makes the tests and the workflow fail,
   and what was published stays.
3. The app reads it at every start. An app that is running keeps what it read.

```json
{
  "features": [
    { "feature": "windows-armbian", "boards": ["tspi4m"], "minVersion": "0.5.2", "on": true },
    { "feature": "factory", "boards": ["tspi3m"], "platforms": ["windows"], "maxVersion": "0.5.3", "on": false,
      "reason": { "en": "The write can stop at 50%.", "zh-CN": "写入可能停在 50%。" } }
  ]
}
```

| Field | |
|---|---|
| `feature` | an id from the table below |
| `boards` | a list, or `"all"` |
| `platforms` | `windows`, `macos`, `linux`; left out: all |
| `minVersion`, `maxVersion` | both count as well; left out: every version. With `maxVersion` the page says that a later version will have it |
| `on` | `true` or `false` |
| `reason` | only with `false`: one line of up to 160 characters in each language |

An entry can only switch what is in the app and what the board has. It cannot
carry an address, a script or a setting.

## What goes first

1. An entry with `"on": false`.
2. An entry with `"on": true`.
3. On Windows, `catalog/windows-maskrom.json`: first what it closes, then what
   it opens. 0.5.0 and 0.5.1 read only this file
   ([its format](release.md#open-or-close-a-maskrom-job-on-windows)).
4. What is built in: everything a board has, except `unreleased`; on Windows
   what `WINDOWS_OPEN` in `src/shared/maskrom-host.ts` names.

Without a network, or with a file that cannot be read, 4 counts, and what the
app last read as closed stays closed. What was opened is not remembered. An
entry with a field, feature or value the app does not know counts for nothing.

## Try a feature that is hidden

- From the source: `MASKROM_STUDIO_FEATURES=/path/to/file.json npm start` reads a
  file of the same format in place of the published one. An installed app takes
  no such variable.
- In a test build: `.github/workflows/test-build.yml` packs the app (Linux arm64
  and x86_64 AppImage, Windows x64) with a file `TEST-FEATURES.json` that opens
  what the workflow names, beside the published file. The window says "TEST". The
  packages are artifacts of the run, never a release. In a package that is
  already there, put the file into the folder `writer` of its `resources`; an
  AppImage has to be unpacked for it (`--appimage-extract`, then start `AppRun`).
- The RK3588's WinPE from a file, in a test build or from the source, before a
  woa-rockchip release has it:
  `MASKROM_STUDIO_RK3588_WINPE=/path/to/image.img.xz` in the environment.
- In an installed app: release a beta and open the feature for it alone, with
  `"minVersion": "0.6.0-beta.1", "maxVersion": "0.6.0-beta.9"`. 0.6.0 itself is
  later than its betas.

## Add a feature

Add it to `FEATURES` with its name in both languages and the condition a board
has to meet, taken from its entry in `src/woa/boards.ts`. Not for everybody
yet: `unreleased`. Ask `feature()` where it is offered, and again where it
starts. Then write the table anew:
`UPDATE_DOCS=1 npx vitest run test/features.test.ts`.

## Boards that are not in the list

`other-boards` adds three entries at the end of Advanced mode's list of boards,
one for each chip whose loader the app has (`OTHER_BOARDS` in
`src/woa/boards.ts`). They have `partitions` and `factory` and nothing else. A
board without an eMMC is refused before anything is written.

## The group "More boards"

`more-boards` opens the group on the board page: boards we do not have, whose
UEFI firmware the app writes. They are lines in `src/woa/more-boards.ts`, and
have `firmware`, `firmware-keep` and `firmware-card` as far as their storage
goes. Their ids are the names in the firmware project's `configs/`. While the
group is closed for a board, nothing else of it is there.

```json
{ "feature": "more-boards", "boards": "all", "minVersion": "0.6.0", "on": true }
{ "feature": "more-boards", "boards": ["rock-5b"], "platforms": ["linux"], "on": true }
```

Windows on them is closed by itself, by board: `windows-emmc` (behind the
firmware, over MaskROM) and `windows-drive` (onto the NVMe drive in the board,
from an SD card).

```json
{ "feature": "windows-emmc", "boards": ["rock-5b"], "on": true }
{ "feature": "windows-drive", "boards": ["rock-5b"], "on": true }
```

They take the driver package's rows `base` and `default` for `rk3588`, and the
RK3588 installer's WinPE (`src/woa/winpe-image.ts`). The page says when the
chosen woa-rockchip release has no such WinPE.

On a Windows computer the SD card works at once. The eMMC needs the jobs opened,
too, as for every board:

```json
{ "feature": "firmware", "boards": ["rock-5b"], "platforms": ["windows"], "on": true }
```

## Boards and features

Without the catalog. "on, not Windows": Linux and macOS computers only.

<!-- features -->
| Feature | tspi3m | cm5io | rock4d | tspi1m | tspi4m | opi5pro |
|---|---|---|---|---|---|---|
| `windows-emmc` | on | on, not Windows |  | on, not Windows | on, not Windows | on, not Windows |
| `windows-built` | on, not Windows | on, not Windows |  |  |  |  |
| `windows-drive` | on | on | on |  | off |  |
| `windows-armbian` | on, not Windows | on, not Windows | on, not Windows |  | off |  |
| `add-armbian` | on, not Windows |  |  |  |  |  |
| `winpe-stick` | on | on |  |  |  |  |
| `firmware` | on, not Windows | on, not Windows | on, not Windows | on, not Windows | on, not Windows | on, not Windows |
| `firmware-keep` | on, not Windows | on, not Windows | on, not Windows | on, not Windows | on, not Windows | on, not Windows |
| `upgrade` | on, not Windows | on, not Windows |  |  |  |  |
| `settings` | on, not Windows | on, not Windows | on, not Windows |  |  |  |
| `firmware-card` | on | on | on |  |  |  |
| `armbian` | on, not Windows | on, not Windows |  | on, not Windows | on, not Windows | on, not Windows |
| `armbian-keep` | on | on, not Windows | on, not Windows |  |  |  |
| `armbian-card` | on | on | on | on | on |  |
| `factory` | on, not Windows | on, not Windows |  | on, not Windows | on, not Windows |  |
| `factory-card` |  | on |  | on | on |  |
| `partitions` | on, not Windows | on, not Windows | on, not Windows | on, not Windows | on, not Windows | on, not Windows |
| `usb-drive` | on, not Windows | on, not Windows |  | on, not Windows | on, not Windows |  |
| `usb-write` | on |  |  |  |  |  |
| `loader-mode` | on, not Windows | on, not Windows | on, not Windows | on, not Windows | on, not Windows | on, not Windows |
| `repair-update-drivers` | off | off | off | off | off |  |

| Feature of the app | Built in |
|---|---|
| `skip-check` | on |
| `repair-windows` | on |
| `other-boards` | off |
| `more-boards` | off |
<!-- /features -->

## Still asked in another way

These compare a board's name instead of a field of its entry. They are no
features; they move when somebody works on them.

| Where | What |
|---|---|
| `src/woa/install-audit.ts`, `src/woa/selftest.ts` | the extra files of the TaishanPi 4M's graphics driver |
| `src/woa/driver-package.ts` | the RK3588 NVMe driver |
| `src/renderer/steps/file.tsx`, `src/renderer/steps/options.tsx`, `src/renderer/steps/pages.tsx` | texts of the Orange Pi 5 Pro |
| `src/main/main.ts` | the download folder of the ROCK 4D's Armbian images |
| `src/woa/simple-mode.ts` | which tasks Simple mode has |

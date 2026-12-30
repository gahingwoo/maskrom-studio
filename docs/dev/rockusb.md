# Boards on Windows: Rockchip's Rockusb driver

On Windows the app cannot use WebUSB for these boards: on the PCs tried, the
board was found and opened with WinUSB, but every control transfer failed.
The cause is not known. So on x64 Windows the app reaches the board through
Rockchip's own Rockusb driver. Functions are opened one by one:
`WINDOWS_OPEN` in `src/shared/maskrom-host.ts` lists what is open, by function
and board, and the release catalog can open more or close one again
([release.md](release.md#open-or-close-a-maskrom-job-on-windows)). One board opens nothing on another one, even with the same chip.
What a tester confirmed is in [testing.md](testing.md); Windows onto the eMMC
of the TaishanPi 3M was opened by decision, before such a run.

## Parts

- `src/helper/windows/`: the helper, C++. `rockusb-core.h` knows the driver
  (listing, opening, one transfer at a time with a timeout);
  `rockusb-helper.cpp` reads requests from stdin and answers on stdout.
- `src/rockusb/`: the protocol in TypeScript, without Electron, Node.js or
  worker code: messages (`frames.ts`), loader upload and commands
  (`protocol.ts`), what a factory image needs (`factory.ts`: partition
  table, sparse images), and a Runner in place of
  rkdeveloptool (`runner.ts`).
- `src/main/rockusb-helper.ts`: one helper process per job, between the
  worker's message port and the helper's pipes.

The driver code and the protocol follow
[rkflash](https://github.com/BuildSoftwareBetter/rkflash) at commit
`eabd01370bf4c93f34d4510d0bedf115a9b7cbcf` (GPL-2.0-or-later). Its file
writing is not used: its Windows build gets sizes above 2 GB wrong.

## Rules

- Only the chosen board's USB ID is opened, by one program at a time (a
  named mutex). The board stays open from its first answer to the reset;
  opened again, it must be the same one (USB port, flash), and before the
  first write its flash and partition table must be what the plan was made
  from.
- The log has the driver's version, the device path, the descriptor as the hub
  read it, and the time of each step.
- Only status 0 is success. After a failed transfer the helper resets the
  pipes and drops what still arrives.
- Samples past the first 32 MiB that are wrong or cannot be read fail the
  job; 0xCC filler counts as not known.
- A board without a serial number is in MaskROM. Its boot ROM takes the two
  loader requests and nothing else, so it gets no bulk command: the runner
  goes straight to `db`, and the helper refuses anything else. On a
  TaishanPi 3M (2026-12-23) `rfi` in MaskROM failed with error 31, the reset of
  the pipes timed out, and the loader request after it timed out with error 121.
  That the first caused the last is likely, not proven. `bcdUSB` cannot tell
  MaskROM from the loader the app sends: it is 0x0200 in both.
- With a serial number `rfi` may be asked, and only its answer shows that the
  loader runs; `ld` always says Maskrom here. When it fails, the loader is not
  sent after it, and the user is told to unplug the board. Without an answer
  nothing is read or written.
- Loader mode is an odd `bcdUSB` (0x0201, over USB 3 0x0301): the maker's U-Boot
  runs. Then `ld` says Loader, and `src/maskrom/loader-mode.ts` asks chip,
  capability, flash info and storage before the write flow starts. Without a
  descriptor a serial number other than `ROCKCHIP` counts as Loader mode. A
  command the loader lacks sends the board to MaskROM mode (reset with subcode
  3), and so does a factory image. This runs the same way on Linux and macOS.
- On Windows only the chip is asked, and every job sends the board to MaskROM
  mode: the maker's U-Boot writes nothing. The board has a minute to come back,
  because Windows may install the driver for it first, and has to be listed
  twice, two seconds apart, before the loader is sent. 0.5.0 to 0.5.2 write in
  Loader mode when the loader answers everything.
- `loader-mode` in the lists of `src/shared/maskrom-host.ts` is closed for every
  board and opened by `catalog/windows-maskrom.json`; closed, the board is not
  even opened.
- The helper reads the descriptor again for every list: a board back in
  MaskROM mode may have the path it had in Loader mode.
- One block per command, 128 sectors (64 KiB) as in rkflash, one at a time.
  The size a write reports is what the board confirmed.
- A transfer that times out is cancelled; the command fails and is not tried
  again. A helper that does not answer is killed.
- Windows on Arm has no way to a board: DriverAssistant 5.14 (driver of
  2024-05-20) holds x86 and x64 drivers only, and its `rockusb.inf` names
  `NTx86` and `NTamd64`.

- The helper carries out the loader requests 0x471 and 0x472 and eight
  commands: flash info, chip info, capability, read and write sectors, select
  and read storage, reset (subcodes 0 and 3). Nothing else.
- A sparse image's "don't care" stretches are left as they are, as fastboot
  does; rkdeveloptool erases the range first.

## Test mode

`MASKROM_STUDIO_ROCKUSB_TEST=1`, for developers, opens every function on every
chip. Only a run from the source tree takes it: an installed app takes no
variable that opens functions.
`MASKROM_STUDIO_ROCKUSB_BLOCK` sets the sectors per command (1 to 2048). The
workflow `rockusb-app.yml` builds an ordinary installer for x64 whose app has
the test mode on (a file
named TEST-BUILD beside the helper) for what `TEST_BUILD_OPEN` lists, "TEST" in the window title, and a file name
the updater does not take. With it come the steps for the person with the
board and a list with one entry per function (`packaging/rockusb-app-test`). An entry in
`WINDOWS_OPEN` is for one board.

The TaishanPi 4M has `armbian` (the whole image over the eMMC) in the test build
only. It uses the parts `windows-emmc` uses there: the pinned RK3588 loader, the
USB ID 2207:350b, the size the board reports and the read-back of the first 32
MiB with samples after it. The TaishanPi 3M, 4M and 1M have `factory` (an
update.img) and `partitions` in the test build only. To open it for everybody after a good run, put
`"armbian": ["tspi4m"]` under `open` in `catalog/windows-maskrom.json`.

Every push of the branch builds the installer as a workflow artifact. Only a
push whose last commit message has `[publish test build]` puts it on the `ci`
pre-release and takes the one before away.

## Tests without a board

`test/rockusb.test.ts` (protocol, large sizes, the write flow),
`test/loader-mode.test.ts` (Loader mode and MaskROM mode, over WebUSB and over
this driver), `test/rockusb-factory.test.ts` (compared byte for byte with rkdeveloptool),
`test/rockusb-helper.test.ts` (the process ends in every case),
`scripts/electron-rockusb-e2e.mjs` (page to helper), and the other jobs'
end-to-end scripts with `VIA_ROCKUSB=1`, all against a simulated driver, and `scripts/rockusb-helper-check.mjs` with the real helper on
Windows.

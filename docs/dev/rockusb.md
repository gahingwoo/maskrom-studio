# Boards on Windows: Rockchip's Rockusb driver

On Windows the app cannot use WebUSB for these boards: on the PCs tried, the
board was found and opened with WinUSB, but every control transfer failed.
The cause is not known. So on x64 Windows the app reaches the board through
Rockchip's own Rockusb driver. It is off for users until each function was
run on a real board: `WINDOWS_OPEN` in `src/shared/maskrom-host.ts` lists
what is open, by function and chip.

## Parts

- `src/helper/windows/`: the helper, C++. `rockusb-core.h` knows the driver
  (listing, opening, one transfer at a time with a timeout);
  `rockusb-helper.cpp` reads requests from stdin and answers on stdout.
- `src/rockusb/`: the protocol in TypeScript, without Electron, Node.js or
  worker code: messages (`frames.ts`), loader upload and commands
  (`protocol.ts`), what a factory image needs (`factory.ts`: partition
  table, boot loader, sparse images), and a Runner in place of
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
- Only status 0 is success. After a failed transfer the helper resets the
  pipes and drops what still arrives.
- Samples past the first 32 MiB that are wrong or cannot be read fail the
  job; 0xCC filler counts as not known.
- Only an answer to `rfi` shows that the loader runs. The serial number does
  not, so `ld` always says Maskrom here. Without that answer nothing is read
  or written.
- One block per command, 128 sectors (64 KiB) as in rkflash, one at a time.
  The size a write reports is what the board confirmed.
- A transfer that times out is cancelled; the command fails and is not tried
  again. A helper that does not answer is killed.
- Windows on Arm has no way to a board: DriverAssistant 5.14 (driver of
  2024-05-20) holds x86 and x64 drivers only, and its `rockusb.inf` names
  `NTx86` and `NTamd64`.

- The helper carries out the loader requests 0x471 and 0x472 and seven
  commands: flash info, read and write sectors, select and read storage,
  capability, reset. Nothing else.
- A sparse image's "don't care" stretches are left as they are, as fastboot
  does; rkdeveloptool erases the range first.

## Test mode

`MASKROM_STUDIO_ROCKUSB_TEST=1`, for developers, opens every function on every
chip.
`MASKROM_STUDIO_ROCKUSB_BLOCK` sets the sectors per command (1 to 2048). The
workflow `rockusb-app.yml` builds an ordinary installer for x64 whose app has
the test mode on for the RK3576 only (a file
named TEST-BUILD beside the helper), "TEST" in the window title, and a file name
the updater does not take. With it come the steps for the person with the
board and a list with one entry per function (`packaging/rockusb-app-test`). An entry in
`WINDOWS_OPEN` is opened after its own test on that chip.

## Tests without a board

`test/rockusb.test.ts` (protocol, large sizes, the write flow),
`test/rockusb-factory.test.ts` (compared byte for byte with rkdeveloptool),
`test/rockusb-helper.test.ts` (the process ends in every case),
`scripts/electron-rockusb-e2e.mjs` (page to helper), and the other jobs'
end-to-end scripts with `VIA_ROCKUSB=1`, all against a simulated driver, and `scripts/rockusb-helper-check.mjs` with the real helper on
Windows.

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
  (`protocol.ts`), and a Runner in place of rkdeveloptool (`runner.ts`).
- `src/main/rockusb-helper.ts`: one helper process per job, between the
  worker's message port and the helper's pipes.

The driver code and the protocol follow
[rkflash](https://github.com/BuildSoftwareBetter/rkflash) at commit
`eabd01370bf4c93f34d4510d0bedf115a9b7cbcf` (GPL-2.0-or-later). Its file
writing is not used: its Windows build gets sizes above 2 GB wrong.

## Rules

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

## Test mode

`MASKROM_STUDIO_ROCKUSB_TEST=1` opens every function the Windows way can do.
`MASKROM_STUDIO_ROCKUSB_BLOCK` sets the sectors per command (1 to 2048). The
workflow `rockusb-app.yml` packs the app with a `start-test.cmd` that sets
the first, and the steps for the person with the board.

## Tests without a board

`test/rockusb.test.ts` (protocol, large sizes, the write flow),
`test/rockusb-helper.test.ts` (the process ends in every case),
`scripts/electron-rockusb-e2e.mjs` (page to helper), all against a simulated
driver, and `scripts/rockusb-helper-check.mjs` with the real helper on
Windows.

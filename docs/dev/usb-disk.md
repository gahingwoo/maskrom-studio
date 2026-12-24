# Writing over the firmware's USB disk mode

The contract with the firmware is the document "USB disk mode for an installer"
in [gahingwoo/edk2-extras](https://github.com/gahingwoo/edk2-extras). This page
says where the app's side is and what it guarantees.

## A job

1. The job is planned over MaskROM as always (`src/woa/woa-worker.ts`), and
   confirmed once.
2. `src/woa/usb-job.ts` reads the card of the firmware that will run.
   Without a valid one the whole plan goes over MaskROM in the same session.
3. The part of the plan in the protected regions goes over MaskROM and is
   compared. The request is written last. The board restarts.
4. `src/main/usb-disk.ts` looks for the disk and starts the privileged helper,
   which proves the disk and opens it.
5. `src/usbdisk/write.ts` first puts an interim partition table in place, with
   nothing but the firmware's partitions, so that no half-written system can
   start. It writes the data, reads it back, and writes the real tables after
   that. For an image with its own boot loader the start of the loader is zeroed
   before everything else and written at the very end: a board that loses its
   power in between comes up in MaskROM by itself.

## The helpers

| System | Program | Rights |
|---|---|---|
| Windows | `src/helper/windows/rawdisk.cpp`, started by the elevated writer | UAC |
| macOS | `src/helper/macos/rawdisk.c`, `--session` | authopen, for one disk |
| Linux | `src/helper/disk-session.ts` in the elevated writer | polkit |

Each reads the info block itself on the handle it then writes to, and compares
token, board, size, block size and flags. It takes the protected regions from
that block and refuses a write into one or past the end. The reads do not come
from a cache. On Windows and Linux a disk that the computer runs from is refused
whatever it answers; on macOS the app never offers one. On Windows
every volume of the disk is locked and dismounted before the first write, until
the board has left.

## When it does not work

`src/usbdisk/fallback.ts` is the one table: how often USB is tried, and what the
user is told. A disk that still answers is sent to MaskROM with the end command;
otherwise the request's flag takes the board there after the timeout, or the
user does it. The page waits until the board is in MaskROM and starts the whole
job again. It asks again unless the board has the same size and one of the
partition tables this job knows: the old one, the interim one or the new one. A
session started from the board's menu is always asked about again, since the way
back also writes the firmware. A request that no firmware has taken is cleared
by the next write over MaskROM. A lost
cable gets a second try over USB, also for such an image: the firmware runs
from memory and still shows the disk. There is none after the rest of the boot
region was touched.

## Whose disk it is, and who else can reach it

`src/usbdisk/identity.ts` decides which disks are looked at at all. The USB
device behind the disk (`src/main/usb-identity.ts`: sysfs, Plug and Play, the
macOS registry; no rights needed) has to have the maker `Rockchip`, the product
`USB Disk eMMC`, `SD` or `NVMe`, a serial number of the firmware's form, and one
of the firmware's USB IDs: 1209:0001 (test builds), 1d6b:0104 (edk2-rk3576 0.7.0
and later, until it has a number of its own), 1209:ED2D, or what a firmware
release names as `usbDiskWrite.usbId` in its `FEATURES.json`. The session's token
in the serial number stands for an ID that is not known yet. The ID alone is
never enough, since every Linux gadget may have 1d6b:0104. The name in the list
of drives counts only where the computer does not tell the device.

The token of the request is in the disk's serial number and in the info block,
and the helper compares it on the handle it writes to. So nobody has to compare
the number on the screen, except in a session from the board's own menu.

The firmware refuses every write until the info block was read. What the
desktop, or the host of a virtual machine, does with the disk before that
changes nothing. After it, Linux holds the disk with `O_EXCL`, Windows with a
lock on every volume, and macOS with the unmounted disk and authopen.

All systems want administrator rights for this, also for a USB stick; the
"removable" the firmware reports does not change it. The app asks once per job
on Windows and Linux, once per disk on macOS.

In a virtual machine (`src/main/virtual.ts`) the page says when to hand the
board over: once as "Rockchip USB Disk eMMC", and once more if it goes back to
MaskROM. The app waits longer there.

## Switching it on

The app offers it when both are true, and says nothing about it otherwise:

- `USB_DISK_BOARDS` in `src/usbdisk/contract.ts` has the board: `on` for
  Windows and for Armbian with the firmware kept, `wholeDisk` for images that
  replace the firmware. The TaishanPi 3M is on, without `wholeDisk`. The
  TaishanPi 4M waits for a full write on a board whose eMMC may be erased.
- The chosen firmware release has `usbDiskWrite` built for the board in its
  `FEATURES.json`. edk2-rk3576 sets it for an image with the mode, the card and
  a USB ID of its own.

So a firmware release switches it on, without an update of the app. A firmware
kept on the board that is older has no card, and the job goes over MaskROM in
the same session. `MASKROM_STUDIO_USB_DISK_TEST=1` offers it for every board and
firmware, in a run from the source tree only.

With that firmware release, set `USB_DISK_IN_DOCS` and run `scripts/gen-docs`:
the sections "Writing over USB 3" of the user pages come from
`docs/dev/usb-disk/`. For the changelog of the next app release:

> Writing Windows or Armbian to the eMMC can go over USB 3: the app writes the
> firmware over MaskROM, the board restarts and shows its storage as a USB
> disk, and the rest is written there, read back whole and compared. When that
> does not work the app goes back to MaskROM by itself and writes everything
> again. "How to write" has the choice, in both modes.

## A drive for the person

"Open the board's storage as a USB drive" uses the same mode without writing a
system. The request is version 2 with the flag for a person: the app never opens
the disk and asks for no rights.

- `src/usbdisk/drive.ts`: when it is offered (`usbDiskWrite` with `request` 2 or
  more in `FEATURES.json`, on boards that start from the eMMC), and which disk it
  is: by the token in the serial number, or on macOS by the name when there is
  only one.
- `src/woa/usb-drive-job.ts`: over MaskROM only the request is written. When the
  card of the board's firmware does not take version 2, the release's firmware
  goes first, as an update.
- `src/main/usb-drive.ts`: where the drive is, and the eject. `driveForWriting()`
  gives another task the device and its places, or says `none`, `several` or
  `read-only`.
- `src/renderer/usb-drive.tsx`: the choice and the card on the run page.

On Windows the function `usb-drive` is closed until it has run on a board there
(`src/shared/maskrom-host.ts`). The user page is `docs/usb-drive.md`; link it
from the README and the guide with the firmware release.

## Tests

- `test/usb-drive.test.ts`: the task above, from the request to the eject.

- `test/usb-disk.test.ts`: the contract's test vectors, every way back, the
  Linux session on a file with `O_DIRECT`.
- `test/usb-job.test.ts`: what goes over MaskROM and what over USB.
- `scripts/electron-usb-disk-e2e.mjs`: the app from the page to the helper's pipe.
- `scripts/rawdisk-win-check.mjs`, `test/e2e/disk-session-mac.mjs`,
  `test/e2e/disk-session-linux.mjs`: the real helpers, with a virtual disk, a
  RAM disk and none.

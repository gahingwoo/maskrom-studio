# SD cards that start or write a board

What Rockchip's SDDiskTool makes, and what this app does instead. Sources:
Rockchip's U-Boot guide and partition guide (both marked Public), Rockchip's
U-Boot (`next-dev`, GPL), the RK3576 TRM, and the board makers' wikis. No
closed Rockchip program was opened, and no project that took one apart.

## Who starts a card

Three stages can choose the card: the BootROM, the SPL it loaded, and the
firmware or U-Boot after that.

- **BootROM.** RK3566 and RK3588 boards try the eMMC first, then the card
  (LCKFB's wiki for the TaishanPi 4M; the TaishanPi 1M without an eMMC runs
  from a card). On the RK3576 a resistor at SARADC_IN0_BOOT picks one of
  several orders, and only some of them have the card at all.
- **The maker's SPL on the eMMC.** Rockchip's U-Boot source puts the card
  slot first in `u-boot,spl-boot-order` for all three chips. That is how an
  upgrade card can start a board whose eMMC still works. LCKFB's wiki says of
  the 3M and 4M that the card is never looked at while the eMMC holds a
  system, so the boards' own builds have to be looked at.
- **Our UEFI firmware.** Its boot entry "Armbian (U-Boot)" starts the U-Boot
  at sector 16384 of a card; WinPE cards start through `EFI/BOOT`.

| Board | Card started by the BootROM | Card started with our firmware on the board |
|---|---|---|
| TaishanPi 1M | without an eMMC, or with an empty one | no |
| TaishanPi 3M | no: with an erased eMMC a good card did not start. LCKFB's wiki says it does | Armbian's card, WinPE |
| TaishanPi 4M | with an empty eMMC (LCKFB's wiki) | no |
| CM5-IO | with an empty eMMC (seen) | Armbian's card, WinPE |
| ROCK 4D | not while firmware is on the SPI NOR | Armbian's card, WinPE |

## The boot card

`src/woa/factory-card.ts`: a factory `update.img` as it would lie on the
eMMC, at the card's size. TaishanPi 1M (Linux packages only, LCKFB says its
Android does not start from a card), TaishanPi 4M and CM5-IO: `factoryCard`
in `src/woa/boards.ts`.

- Written in regions by the writer of the Windows cards, each read back:
  partitions, copy of the partition table, boot loader (sector 64), and the
  table (sectors 0 to 33) last. Sparse images are unpacked.
- Partitions the package has no image for get their first MiB cleared. An
  old command in `misc` would start a recovery.
- Refused before a write: another chip, a damaged or signed loader, a
  `parameter.txt` without `TYPE: GPT`, overlapping partitions, data larger
  than its partition, a card that is too small.
- `parameter.txt` may fix a partition's GUID, so a card and an eMMC made from
  the same package can have the same root partition. The page asks for an
  eMMC without a system for this reason too.

## The upgrade card: two ways

**The maker's way.** The card holds the package's own recovery and the whole
`update.img` (`sdupdate.img`) on a FAT partition. `misc` holds
`boot-recovery` and `recovery\n--rk_fwupdate\n`; U-Boot then adds
`sdfwupdate` to the kernel's command line and the recovery writes the eMMC.
It depends on that recovery: whether the package has one with the updater,
which partition it looks for, where in `misc` it reads (0 or 16 KiB), and how
it takes packages over 4 GiB, which FAT32 cannot hold. None of that can be
settled without a maker's package and a card that worked.

**Our way (proposed).** The app already knows every region of a package or a
raw image. The card holds

1. Armbian's U-Boot for the board, taken from the signed Armbian image
   (sectors 64 to the first partition),
2. a small FAT partition with `boot.scr`,
3. the regions as plain sectors after it.

The script is made for the one image: for each 32 MiB one line that reads
from the card, writes to the eMMC, reads back and compares. No loop and no
arithmetic, since `setexpr` is off in some builds. The boot loader and the
partition table go last, so a write that was cut off leaves a board that
starts the card again. At the end the card clears its own start, so it does
not do it twice. No recovery, no FAT limit, no update format to guess, and a
raw image works like a package.

The core was tried in QEMU (U-Boot 2025.10, two virtio disks): `boot.scr` on
the card's FAT partition ran by itself, copied three runs of sectors onto the
other disk, compared them and cleared the card's start; the disk was equal
byte for byte.

It must refuse when the target is the card itself (a mark on the card is
looked for on both), when the last sector to write cannot be read (eMMC too
small), and when a read back differs.

| Board | What starts the upgrade card |
|---|---|
| TaishanPi 1M, 4M | the BootROM, with an empty eMMC or none: a new or erased board. Over the maker's system only if its SPL takes the card |
| CM5-IO | the same; with our firmware on it, "Armbian (U-Boot)" in the boot menu |
| TaishanPi 3M | only "Armbian (U-Boot)" of our firmware: not without a keyboard and screen |
| ROCK 4D | nothing to write: it has no eMMC |

A card erases the eMMC of any board of its kind that starts it, without a
question. The page has to say so, and the card should wait ten seconds first.

Effort: medium. The layout and the script are one pure module of about 250
lines (FAT files exist in `src/woa/fat32.ts`, the regions here and in
`src/woa/restore-plan.ts`), one task in the page, and a QEMU test in CI that
starts a card and compares the disk. The rest is board time: one run per
board for the start, one for a cut-off write. First to find out on a board:
does Armbian's U-Boot run `boot.scr` from the card's first partition, and
which `mmc` number is the eMMC.

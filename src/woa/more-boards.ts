// The boards of the group "More boards": the app writes their UEFI firmware, and
// installs Windows when the catalog opens that. One line per board; everything else about them follows from it
// (boards.ts MORE_BOARDS). The group belongs to no chip: a new one is a line in
// CHIPS.
//
// id:    the firmware project's name for the board. It is the file name's start
//        (<id>_UEFI_Release_<version>.img), the name in the release's
//        FEATURES.json and the one inside the image, and all three have to agree
//        before anything is written.
// media: where the app writes the firmware, only what is known of this board:
//        it is switched on in the board's device tree in mainline Linux, or, for
//        a board mainline has none of, in the one the firmware carries
//        (test/fixtures/more-boards.json has what was read).
//        No SPI NOR flash: over MaskROM it would be the loader's own choice of
//        pins, which nobody has seen on these boards; the SD card needs none of it.
// npu:   the release's image switches the NPU on.
//
// Left out: SD on the ITX-3588J (mainline has it off) and the R58 Mini (off in
// the maker's tree), eMMC on the Orange Pi 5 (off in both).

export type MoreMedium = 'emmc' | 'sd';
export type Chip = keyof typeof CHIPS;
export interface MoreBoard { id: string; maker: string; /** With the maker, as people know it. */ name: string; chip: Chip; media: MoreMedium[]; npu: boolean }

/**
 * What a chip's boards share. The loader is Rockchip's own for the chip (rkbin RKBOOT/<chip>MINIALL.ini), not a
 * board's: its memory setup is the file every image of the project starts with too, whatever the board.
 */
const RK3588 = {
  soc: 'RK3588', maskromPid: 0x350b, loader: 'rk3588_spl_loader.bin',
  project: 'edk2-rk3588', repo: 'gahingwoo/edk2-rk3588', layout: 'rk3588',
  // Windows: what woa-rockchip's driver package calls any other board of the chip (rows "base" and "default"), and the
  // oldest build with its USB 2.0 driver.
  drivers: 'rk3588', minBuild: 26100,
} as const;
export const CHIPS = { RK3588, RK3588S: RK3588 };

/** By maker, then name: the order on the page. */
export const MORE_BOARD_LIST: MoreBoard[] = [
  { id: 'indiedroid-nova', maker: 'ameriDroid', name: 'ameriDroid Indiedroid Nova', chip: 'RK3588S', media: ['emmc', 'sd'], npu: true },
  { id: 'powerstation-6', maker: 'BuzzTV', name: 'BuzzTV PowerStation 6', chip: 'RK3588', media: ['emmc', 'sd'], npu: false },
  { id: 'aio-3588q', maker: 'Firefly', name: 'Firefly AIO-3588Q', chip: 'RK3588', media: ['emmc', 'sd'], npu: false },
  { id: 'itx-3588j', maker: 'Firefly', name: 'Firefly ITX-3588J', chip: 'RK3588', media: ['emmc'], npu: false },
  { id: 'roc-rk3588s-pc', maker: 'Firefly', name: 'Firefly ROC-RK3588S-PC', chip: 'RK3588S', media: ['emmc', 'sd'], npu: true },
  { id: 'nanopc-cm3588-nas', maker: 'FriendlyELEC', name: 'FriendlyELEC CM3588 NAS', chip: 'RK3588', media: ['emmc', 'sd'], npu: false },
  { id: 'nanopc-t6', maker: 'FriendlyELEC', name: 'FriendlyELEC NanoPC-T6', chip: 'RK3588', media: ['emmc', 'sd'], npu: true },
  { id: 'nanopi-m6', maker: 'FriendlyELEC', name: 'FriendlyELEC NanoPi M6', chip: 'RK3588S', media: ['emmc', 'sd'], npu: true },
  { id: 'nanopi-r6c', maker: 'FriendlyELEC', name: 'FriendlyELEC NanoPi R6C', chip: 'RK3588S', media: ['emmc', 'sd'], npu: true },
  { id: 'nanopi-r6s', maker: 'FriendlyELEC', name: 'FriendlyELEC NanoPi R6S', chip: 'RK3588S', media: ['emmc', 'sd'], npu: true },
  { id: 'fydetab-duo', maker: 'Fydetab', name: 'Fydetab Duo', chip: 'RK3588S', media: ['emmc', 'sd'], npu: false },
  { id: 'h88k', maker: 'Hinlink', name: 'Hinlink H88K', chip: 'RK3588', media: ['emmc', 'sd'], npu: false },
  { id: 'edge2', maker: 'Khadas', name: 'Khadas Edge2', chip: 'RK3588S', media: ['emmc', 'sd'], npu: false },
  { id: 'r58-mini', maker: 'Mekotronics', name: 'Mekotronics R58 Mini', chip: 'RK3588', media: ['emmc'], npu: false },
  { id: 'r58x', maker: 'Mekotronics', name: 'Mekotronics R58X', chip: 'RK3588', media: ['emmc', 'sd'], npu: false },
  { id: 'blade3', maker: 'Mixtile', name: 'Mixtile Blade 3', chip: 'RK3588', media: ['emmc', 'sd'], npu: false },
  { id: 'orangepi-5', maker: 'Orange Pi', name: 'Orange Pi 5', chip: 'RK3588S', media: ['sd'], npu: true },
  { id: 'orangepi-5plus', maker: 'Orange Pi', name: 'Orange Pi 5 Plus', chip: 'RK3588', media: ['emmc', 'sd'], npu: true },
  { id: 'rock-5-itx', maker: 'Radxa', name: 'Radxa ROCK 5 ITX', chip: 'RK3588', media: ['emmc', 'sd'], npu: true },
  { id: 'rock-5a', maker: 'Radxa', name: 'Radxa ROCK 5A', chip: 'RK3588S', media: ['emmc', 'sd'], npu: true },
  { id: 'rock-5b', maker: 'Radxa', name: 'Radxa ROCK 5B', chip: 'RK3588', media: ['emmc', 'sd'], npu: true },
  { id: 'rock-5bplus', maker: 'Radxa', name: 'Radxa ROCK 5B+', chip: 'RK3588', media: ['emmc', 'sd'], npu: true },
  { id: 'station-m3', maker: 'StationPC', name: 'StationPC Station M3', chip: 'RK3588S', media: ['emmc', 'sd'], npu: true },
];

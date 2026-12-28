# Overview

Maskrom Studio is an Electron app in TypeScript. This page is the map; the
details are in [design](design.md). What a board can do, and how that is
switched: [features](features.md). [Add a board](new-board.md).

```
 page (src/renderer)  -- IPC, src/shared/ipc.ts --  main process (src/main)
   |                                                  |            |
   | starts a worker                                  | downloads  | asks for administrator
   v                                                  v            v
 write job (src/maskrom, src/woa)                   releases     writer (src/helper)
   |                                                               |
   | Linux, macOS: rkdeveloptool in WebAssembly over WebUSB        | SD card, USB drive,
   | Windows: a helper and Rockchip's driver (src/rockusb)         | NVMe enclosure
   v                                                               v
 the board in MaskROM                                            the drive
```

| Folder | What it does |
| --- | --- |
| `src/renderer` | the pages, React with PatternFly; all text is in `messages.ts` |
| `src/main` | window, downloads, settings, list of drives, updates |
| `src/maskrom` | the write over USB: loader, storage, write, read back |
| `src/woa` | everything about Windows and firmware: reading ISO, WIM and UDF, building GPT, FAT32 and exFAT, the scripts that run on the board |
| `src/rockusb` | the same USB commands through Rockchip's Windows driver |
| `src/helper` | the small program that runs as administrator and writes drives |
| `src/shared` | what page and main process both use |
| `test` | one file per module; the pretend board is here too |

## Follow one write

1. The page collects the choices and starts a worker
   (`src/renderer/maskrom-client.ts`, `src/woa/woa-worker.ts`).
2. The worker sends the loader and asks the board for its storage size.
3. `src/woa/stage-layout.ts` turns the choices into a list of regions: from
   which sector, which bytes. Nothing is written yet.
4. The page shows what will be erased and waits for a yes.
5. `src/woa/maskrom-regions.ts` writes the regions, the partition table
   last, and reads samples back.

Start reading at step 3: it is plain data in and out, and
`test/stage-layout.test.ts` shows it at work.

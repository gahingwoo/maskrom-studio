# Add a board

What a board can do follows from its entry; there is no second list
([features](features.md)). `npm run check` names what is missing.

1. `src/woa/boards.ts`: add the id to `BoardId` and an entry to `WOA_BOARDS`.
   The comments of `WoaBoard` say what each field switches on.
2. `npm run typecheck` now stops at every list that has to name each board:
   the USB disk numbers and firmware places (`src/usbdisk/contract.ts`), the
   Wi-Fi chip (`src/woa/driver-firmware.ts`), the driver names
   (`src/woa/driver-package.ts`), the file names of Armbian images
   (`src/woa/armbian-restore.ts`).
3. A chip that is not there yet: its loader with its SHA-256 in
   `src/maskrom/loaders.ts`, and its Windows versions in
   `src/shared/windows-version.ts`.
4. Armbian: the board's name at Armbian in `ARMBIAN_RESTORE`
   (`src/woa/armbian-restore.ts`).
5. Texts in `src/renderer/messages.ts`: the MaskROM steps in Chinese
   (`maskrom.ID.1` and on, and `maskrom.ID.note`), and Simple mode's steps in
   both languages (`s.ready.ID.1` and on).
6. Pictures in `resources/boards`: `ID.png`, and `ID-maskrom.jpg` for a board
   whose MaskROM mode needs two pads. Name the source in its README.
7. Not for everybody yet: put the board into `unreleased` of the feature in
   `src/shared/features.ts`. Windows computers: the catalog opens the jobs one
   by one.
8. Write down what the board now does and look at it:
   `UPDATE_GOLDEN=1 npx vitest run test/one-core` and
   `UPDATE_DOCS=1 npx vitest run test/features.test.ts`.
9. The user pages: `python3 scripts/gen-docs`, then `docs/use.md` and
   `docs/zh-CN/use.md`.

## A board of the group "More boards"

One we do not have, whose firmware a project of ours builds: one line in
`src/woa/more-boards.ts`, and what it was checked against in
`test/fixtures/more-boards.json`. Then `python3 scripts/gen-docs`. A chip that is
not there yet is a line in `CHIPS`, with its loader as in step 3.

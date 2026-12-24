# Movement in the window

All of it is in `src/renderer/motion.ts`. `moveAll()` watches the document, so a new part of a page needs nothing:
no component, no class, no ref. Durations and curves are PatternFly's own (`--pf-t--global--motion--*`).

| What | Enters | Leaves | What is below | Kind |
|---|---|---|---|---|
| a part of a step or a tab (options, notices, errors, facts, fields) | its room opens, it fades in | it stays in sight while its room closes | is pushed down, or moves up | room |
| a line that gets longer or shorter | the room follows | the room follows | moves with it | room |
| something in place of something else (a list for "looking", another kind of system) | opens | closes at the same time | moves by the difference | room |
| help and details that unfold | room | room | moves | room |
| steps in the list at the left | room | room | move | room |
| rows of a table | fade in | fade out | the rest of the page moves, the rows do not | room |
| something in a line with others (the label in the bar, a button) | opens sideways | closes sideways | the neighbours move | room |
| the buttons below a step | fade in | gone with the step | stand in their place at once | room |
| cards side by side, all of them changed | fade in | fade out in place | moves by the difference in height | enter, leave |
| a step, a tab, Settings, a run, its end | fades in | a step or tab fades out over it; a page that only goes behind another is covered at once | nothing | enter, leave |
| the notice at the top, the boot log's bar | room | room | moves | room |
| dialogs | PatternFly | PatternFly, also when React has let go of it (`<Leaving>`) | nothing | PatternFly |
| menus | fade in | fade out | nothing | leave |
| question marks (popovers), switches, buttons, bars of progress | PatternFly | PatternFly | nothing | PatternFly |

Room, and a page that enters, take 200 ms; a page, cards or a menu that leaves takes 100 ms. With "reduce motion", and
in the tests, nothing moves at all.

Not moved on purpose: lines of a log, and what arrives in the first 250 ms of a page (it belongs to the page's first
picture).

What leaves is React's own element, put back for that time: without ids and names, `inert` and hidden from screen
readers, marked `data-leaving`. React has the final state from the first moment, so no click waits.

Tests: `test/motion.test.ts` (nobody else moves anything), `scripts/electron-motion-e2e.mjs` (times, focus, "reduce
motion"), `scripts/electron-motion-choices-e2e.mjs` (every choice of every page, there and back: nothing may jump at the
first or the last moment, nothing may vanish at once).

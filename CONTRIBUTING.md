# How to help

English | [简体中文](CONTRIBUTING.zh-CN.md)

A corrected sentence is as welcome as a new feature. For a page that was
wrong or unclear, the pencil on GitHub is enough. For code, one evening is
enough, and you need no board for most of it.

## Get it and run it

You need git and Node.js 22, on Linux, Windows or macOS, and about 1 GB of
disk.

```sh
git clone https://github.com/gahingwoo/maskrom-studio
cd maskrom-studio
npm ci          # 3 minutes
npm start       # builds and opens the app
```

To write to a board from your build, it also needs rkdeveloptool compiled to
WebAssembly. Take it from our CI (with the [GitHub CLI](https://cli.github.com),
signed in):

```sh
gh run download -R gahingwoo/maskrom-studio -n rkdeveloptool-wasm -D vendor/rkdeveloptool-wasm
```

To write SD cards and drives: `npm run writer` once (macOS: needs Xcode's
command line tools). Everything else, the Windows USB helper too:
[building](docs/dev/building.md).

## Test it

```sh
npm run check   # types and unit tests, 2 minutes; what your pull request gets
npm test        # all unit tests, with the WebAssembly file from above
```

One test: `npx vitest run test/stage-layout.test.ts`. The app against pretend boards:
`npm run build && node scripts/run-e2e.mjs woa` (`--list` shows them all; on a
machine without a screen put `xvfb-run -a` in front).

## Try it on a board

Writing erases what the app lists before you confirm, so save your files
first. MaskROM is in the chip and nothing here can overwrite it: whatever goes
wrong, put the board in MaskROM again and write it with the
[released app](https://github.com/gahingwoo/maskrom-studio/releases/latest).

## Send a pull request

Fork, make a branch, `git commit -s`, push, open the pull request against
`main` of gahingwoo/maskrom-studio. One topic each; a draft with a question is
fine. For a change of the interface add a screenshot. Say if you tried it on
a board, and "no" is a fine answer.

`contributor / check` is the check that counts, about 5 minutes of work; when
GitHub is busy it waits longer. If it is red, the summary of its run says what
to do. Your first pull request also waits for a maintainer to start the
checks. The long tests on Windows and macOS are ours to start.

`-s` adds a Signed-off-by line: you wrote this or may pass it on
([DCO](https://developercertificate.org/)). Forgot it?
`git rebase --signoff origin/main`. You stay the author of your commits.

## Where things are

| You want to change | Look in |
| --- | --- |
| A text, English or Chinese | `src/renderer/messages.ts` |
| A page or a button | `src/renderer/steps/` |
| What a job needs, erases or says | `src/job/` ([how](docs/dev/one-core.md)) |
| What a board can do | `src/woa/boards.ts`, `src/maskrom/boards.ts` |
| How a board is written over USB | `src/maskrom/sequence.ts`, `src/woa/maskrom-regions.ts` |
| The Windows install on the board | `src/woa/stage-layout.ts`, `src/woa/stage-scripts.ts` |
| Which drives are offered | `src/shared/targets.ts` |

How the parts fit together: [overview](docs/dev/overview.md).

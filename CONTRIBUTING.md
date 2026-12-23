# How to help

## Small tasks

- **Correct a page** that was wrong or unclear when you followed it. The
  pencil on GitHub is enough, no clone needed.
- **Translate a page** into Chinese: [docs/zh-CN](docs/zh-CN) has the user
  pages, [docs/network.md](docs/network.md) is not among them yet.
- **Add a unit test.** [test](test) has one file per module, and most need
  neither a board nor Electron.

## Pull requests

- One topic, against `main`. A draft with a question is fine.
- For a change of the interface, add a screenshot.
- You stay the author of your commits.

```sh
npm ci
npm run check
```

That is the check your pull request gets: types and the unit tests, without
those that need rkdeveloptool as WebAssembly. `npm test` runs them all, see
[building](docs/dev/building.md).

`contributor / check` runs by itself and takes a few minutes. If it is red,
the summary of its run says what to do. For your first pull request a
maintainer has to start it, so it may wait a while. A maintainer adds the
long tests (Electron, Windows, macOS) with the label `full-test`.

Sign-off (`git commit -s`) is asked for but does not fail the check.
`git rebase --signoff origin/main` adds it later.

# The command `maskrom-studio`

One entry point, `src/ai/launcher.ts` (`build/ai/launcher.js` in the app): the
app's own Electron runs it as plain Node (`ELECTRON_RUN_AS_NODE=1`, an empty
`NODE_OPTIONS`). A small script per package starts it, waits for it and returns
its exit code. Without arguments every script opens the window.

| Package | Script | On the PATH by | Gone with |
| --- | --- | --- | --- |
| Windows installer | `bin\maskrom-studio.cmd` (`packaging/cli/windows`) | An entry in the person's own PATH, made by the installer | The uninstaller |
| Windows zip | The same | Nothing: the page shows the full path | The folder |
| macOS, DMG | `Contents/Resources/bin/maskrom-studio` (`packaging/cli/macos`) | The button: a link in `/usr/local/bin`; without the rights for it, a line for Terminal | The button |
| macOS, Homebrew | The same | `binary` in the cask (`scripts/bump-cask.mjs`) | `brew uninstall` |
| .deb, .rpm | `/usr/bin/maskrom-studio` (`packaging/launcher.sh`) | The package | The package |
| AppImage | A script in the app's data folder (`src/main/ai-install.ts`) | The button: a link in `~/.local/bin` | The button |

- The card "Command line" on the page "AI assistant" shows the state and has the
  button (`src/main/cli-install.ts`, `src/renderer/command-line.tsx`).
- On Linux a first argument with a dash goes to the window, as Chromium's
  switches did before, except `-h`, `--help`, `-v` and `--version`. So no
  command starts with a dash.
- Windows: `path.ps1` changes the raw value in the registry, so other entries
  and names such as `%USERPROFILE%` stay as they are. An entry the person
  removed with the button
  does not come back with an update; uninstalling forgets that choice.
- For all users the installer uses the computer's PATH, and only for a folder in
  Program Files.
- AppImage: every start of the app writes the script again when the link is
  there, so it follows an AppImage that was updated or moved.
- The session file is beside the launcher in the data folder, or, for the one
  inside the app, in the data folder of the account (`src/ai/session-file.ts`).

Tests: `test/cli-install.test.ts`, and `scripts/cli-check.mjs` in `release.yml`,
which installs each package, tries the command with the app closed and open, and
removes it again.

## Why this does not open a new way in

- Electron's fuse "run as Node" was on before: the assistants' launcher needs
  it. The command needed no change to a fuse, entitlement or signature;
  `NODE_OPTIONS` and `--inspect` are switched off in the packages. With "run as
  Node" another program of the same account can run its own code under the app's
  name. It gets no rights the account does not have, and no way past "Allow" or
  the click on **Start**
  ([threat model](ai-control-security.md), I2 and J4).
- On macOS such code could use what the person allowed the app, such as access
  to removable drives. Look at this again before the app gets a Developer ID; a
  Node of our own beside the app would then allow turning the fuse off.
- The scripts name their files by full path, clear `NODE_OPTIONS`, and pass the
  arguments on unchanged.
- The entry in the PATH is the last one, so it hides no other program.
- Only a click in the app's window installs or removes the command: no function
  of an assistant reaches it.
- A file of the same name that is not ours is neither replaced nor removed.

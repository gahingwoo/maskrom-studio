# Code signing policy

Free code signing provided by [SignPath.io](https://about.signpath.io/),
certificate by [SignPath Foundation](https://signpath.org/).

## What is signed

The Windows installer (`maskrom-studio-<version>-windows-<arch>-setup.exe`)
and the program files in the Windows zip of each tagged release. They are
built by GitHub Actions from this repository
([release.yml](.github/workflows/release.yml)); nothing built outside CI is
signed. Builds of `main` (the rolling `ci` pre-release) are not signed.

## Team roles

- Committers and reviewers: [gahingwoo](https://github.com/gahingwoo)
- Approvers: [gahingwoo](https://github.com/gahingwoo)

Every signing request of a release is approved by hand.

## Privacy

Maskrom Studio sends nothing about you or your computer anywhere on its own.
It connects to the network only to fetch what you choose to install, from
these places:

- GitHub (github.com, api.github.com, raw.githubusercontent.com): UEFI
  firmware, Windows drivers, WinPE, the MaskROM loaders and app updates
  from the projects' release pages
- Armbian (dl.armbian.com, github.armbian.com, www.armbian.com): Armbian
  images and their list
- Google (dl.google.com): the Chrome installer, only when you choose to
  install Chrome with Windows

"Report a problem" opens a pre-filled GitHub issue in your browser; nothing
is sent until you submit it there yourself.

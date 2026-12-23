#!/bin/bash
# The macOS app and DMG for one CPU, on a Mac of either CPU (release.yml).
#   packaging/build-macos.sh arm64|x86_64
# Before it: npm ci, npm run writer, build and icons, create-dmg installed.
# Everything but starting the app works for the other CPU too: the disk helper
# is one file for both, Electron is downloaded for the target, the native
# addons are built for it, and codesign, notarytool and hdiutil do not care.
set -euo pipefail
arch="$1"
case "$arch" in
  arm64)  eb=arm64; out=dist/mac-arm64 ;;
  x86_64) eb=x64; out=dist/mac ;;
  *) echo "usage: $0 arm64|x86_64" >&2; exit 2 ;;
esac
app="$out/Maskrom Studio.app"
version=$(node -p "require('./package.json').version")
dmg="dist/maskrom-studio-$version-macos-$arch.dmg"

# native-for-target.mjs deletes the other CPU's addons: each build starts from
# what npm ci installed (cp -c: an APFS clone, no space, no time).
echo "::group::Native addons for $arch"
clean="${RUNNER_TEMP:-/tmp}/node_modules.clean"
[ -d "$clean" ] || cp -Rc node_modules "$clean"
rm -rf node_modules
cp -Rc "$clean" node_modules
node scripts/native-for-target.mjs "$eb"
echo "::endgroup::"

echo "::group::Electron app for $arch"
npx electron-builder --mac dir "--$eb" --publish never
built=$(ls -d "$out"/*.app | head -1)
[ "$built" = "$app" ] || mv "$built" "$app"
echo "::endgroup::"

echo "::group::Electron's and Chromium's licences for $arch"
# electron-builder puts these two beside the program on Linux and Windows and
# leaves them out of a macOS app. Before signing: the seal covers Resources.
res="$app/Contents/Resources"
electron=$(node -p "require('electron/package.json').version")
name="electron-v$electron-darwin-$eb.zip"
zip=$(find "$HOME/Library/Caches" -name "$name" -type f 2>/dev/null | head -1)
if [ -z "$zip" ]; then
  zip="${RUNNER_TEMP:-/tmp}/$name"
  curl -fsSL --retry 3 -o "$zip" "https://github.com/electron/electron/releases/download/v$electron/$name"
fi
want=$(node -p "require('electron/checksums.json')['$name']")
[ "$(shasum -a 256 "$zip" | cut -d' ' -f1)" = "$want" ] || { echo "FAIL: $zip is not Electron's $name"; exit 1; }
unzip -p "$zip" LICENSE > "$res/LICENSE.electron.txt"
unzip -p "$zip" LICENSES.chromium.html > "$res/LICENSES.chromium.html"
for f in LICENSE LICENSE.electron.txt LICENSES.chromium.html THIRD_PARTY.md licenses/LGPL-2.1.txt; do
  test -s "$res/$f" || { echo "FAIL: $f is not in the app"; exit 1; }
done
echo "::endgroup::"

echo "::group::Sign and check $arch"
# Developer ID and hardened runtime when the signing secrets are set, ad hoc otherwise.
bash packaging/macos-sign.sh app "$app"
for f in "$app/Contents/MacOS/"* "$app/Contents/Frameworks/Electron Framework.framework/Electron Framework"; do
  file "$f"
  lipo "$f" -verify_arch "$arch" || { echo "FAIL: not $arch: $f"; exit 1; }
done
node scripts/check-package.mjs "$app/Contents/Resources" "$eb"
icon=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIconFile' "$app/Contents/Info.plist")
cmp build-res/icon.icns "$app/Contents/Resources/$icon"
echo "OK: the bundle's icon is the design .icns"
echo "::endgroup::"

echo "::group::DMG for $arch"
bash packaging/make-dmg.sh "$app" "$dmg"
bash packaging/macos-sign.sh dmg "$dmg"
echo "::endgroup::"

# An Intel Mac cannot start an arm64 app; release.yml's macos-arm64 job does.
if [ "$arch" = "$(uname -m)" ] || [ "$(uname -m)" = arm64 ]; then
  bash packaging/smoke-macos.sh "$app"
else
  echo "::notice::The $arch app was not started here ($(uname -m))"
fi

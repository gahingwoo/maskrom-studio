#!/bin/sh
# Makes windows.ntfs.gz: a small NTFS volume with the made-up Windows of
# test/repair-fixture.ts. Run in the repository, as root or in "unshare -rm";
# needs mkntfs and ntfs-3g (Debian: ntfs-3g).
set -eu
here=$(cd "$(dirname "$0")" && pwd)
t=$(mktemp -d)
node_modules/.bin/esbuild "$here/write-tree.ts" --bundle --platform=node --format=cjs --outfile="$t/tree.cjs" --log-level=error
truncate -s 16M "$t/v"
mkntfs -F -q -c 4096 -s 512 -p 2048 -H 16 -S 63 -L Windows "$t/v"
mkdir "$t/m"
ntfs-3g "$t/v" "$t/m"
node "$t/tree.cjs" "$t/m"
umount "$t/m"
gzip -9n <"$t/v" >"$here/windows.ntfs.gz"
rm -r "$t"

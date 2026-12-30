#!/usr/bin/env bash
# CI only (.github/workflows/memory.yml, scripts/drive-memory-ci.ts): an image as large and as empty as the RK3588
# installer's, a Windows file, and the job under a limit of 2 GB. Needs mtools, dosfstools, sgdisk and sudo.
set -euo pipefail
work=$(mktemp -d)
export MTOOLS_SKIP_CHECK=1
fat=$work/fat.img img=$work/installer.img
truncate -s 799M "$fat"
mkfs.vfat -F 32 -n WINPE "$fat" >/dev/null
for d in EFI EFI/Boot sources woa-deploy rk3576-drivers rk3576-drivers/drivers rk3576-drivers/drivers/rk3xnvme11; do mmd -i "$fat" "::/$d"; done
head -c 1800000 /dev/urandom > "$work/f"
mcopy -i "$fat" "$work/f" ::/EFI/Boot/bootaa64.efi
head -c 16384 /dev/urandom > "$work/f"
mcopy -i "$fat" "$work/f" ::/woa-deploy/deploy-rk3588.cmd
mcopy -i "$fat" "$work/f" ::/rk3576-drivers/drivers/rk3xnvme11/rk3xnvme11.inf
head -c 330000000 /dev/urandom > "$work/f"
mcopy -i "$fat" "$work/f" ::/sources/boot.wim
truncate -s 8992M "$img"
sgdisk -o -n 1:1M:+799M -t 1:0700 -c 1:WINPE -n 2:0:+8190M -t 2:0700 -c 2:WINDOWS "$img" >/dev/null
dd if="$fat" of="$img" bs=1M seek=1 conv=notrunc status=none
xz -T0 -6 "$img"
rm "$fat" "$work/f"
ls -l "$work"; xz -l "$img.xz"
head -c 1500000000 /dev/urandom > "$work/install.wim"
mkdir -p build/e2e
npx esbuild scripts/drive-memory-ci.ts --bundle --platform=node --format=cjs --supported:dynamic-import=false --external:etcher-sdk \
  --alias:drivelist=./scripts/drive-memory-list.ts --outfile=build/e2e/drive-memory.cjs --log-level=warning
sudo systemd-run --scope --quiet -p MemoryMax=2G -p MemorySwapMax=0 "$(command -v node)" build/e2e/drive-memory.cjs "$img.xz" "$work/install.wim" "$work"
sudo rm -rf "$work"

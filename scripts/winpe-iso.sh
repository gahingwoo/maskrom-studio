#!/usr/bin/env bash
# CI: the parts of Microsoft's ISO that WinPE is made from, as an ISO.
#   winpe-iso.sh <fetch-pe.py> <build> <out.iso>
# boot.wim is packed as Microsoft's tool packs it (LZX), with both images in it.
set -euo pipefail
fetch=$1 build=$2 out=$3
w=$(mktemp -d)
trap 'rm -rf "$w"' EXIT
python3 "$fetch" "$build" "$w/w.esd"
wimlib-imagex apply "$w/w.esd" 1 "$w/iso" --no-acls 2>&1 | tail -1
rm -rf "$w/iso/sources" "$w/iso/support"
mkdir "$w/iso/sources"
wimlib-imagex export "$w/w.esd" 2 "$w/iso/sources/boot.wim" --compress=LZX --chunk-size=32K | tail -1
wimlib-imagex export "$w/w.esd" 3 "$w/iso/sources/boot.wim" --boot | tail -1
rm "$w/w.esd"
mk=genisoimage; command -v $mk >/dev/null || mk=mkisofs
$mk -quiet -udf -iso-level 3 -allow-limited-size -V CI -o "$out" "$w/iso"
ls -l "$out"

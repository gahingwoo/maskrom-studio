#!/bin/bash
# Makes the small Windows images of test/windows-release.test.ts with wimlib: a folder tree with the
# package names Microsoft's media have (the files are empty) and the version numbers of their XML.
# Nothing in them comes from Microsoft but the names.
set -e
out=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
pkg() { : > "$1/$2.mum"; : > "$1/$2.cat"; }
# NAME BUILD SPBUILD COMPRESSION PACKAGE...
make() {
  local name=$1 build=$2 sp=$3 how=$4 d=$tmp/$1/Windows/servicing/Packages i; shift 4
  mkdir -p "$d" "$tmp/$name/Windows/System32" "$tmp/$name/Users"
  for i in $(seq 1 150); do pkg "$d" "Microsoft-Windows-Feature$i-Package~31bf3856ad364e35~arm64~~10.0.$build.$sp"; done
  for i in "$@"; do pkg "$d" "Microsoft-Windows-$i~31bf3856ad364e35~arm64~~10.0.$build.$sp"; done
  find "$tmp/$name" -exec touch -d 2024-01-01T00:00:00Z {} +
  wimcapture "$tmp/$name" "$out/$name.wim" "Windows Pro" --no-acls --compress="$how" ${SOLID:+--solid} \
    --image-property WINDOWS/ARCH=12 --image-property WINDOWS/EDITIONID=Professional --image-property WINDOWS/INSTALLATIONTYPE=Client \
    --image-property WINDOWS/VERSION/MAJOR=10 --image-property WINDOWS/VERSION/BUILD="$build" --image-property WINDOWS/VERSION/SPBUILD="$sp" >/dev/null
}
rm -f "$out"/*.wim
p=Payload-Package
make 23h2 22621 2428 LZX 23H2Enablement-Package 23H2Enablement-$p SV2Moment4Enablement-$p
make 22h2-updated 22621 4317 LZX 23H2Enablement-$p SV2Moment4Enablement-$p
make 23h2-xpress 22621 2428 XPRESS 23H2Enablement-Package
make 23h2-plain 22621 2428 none 23H2Enablement-Package
make win10-22h2 19041 2006 LZX 20H2Enablement-$p 21H1Enablement-$p 21H2Enablement-$p 22H2Enablement-Package 22H2Enablement-$p
make win10-2004 19041 508 LZX 20H2Enablement-$p
make 24h2 26100 1742 LZX
make 26h2 26100 8966 LZX Ge-Client-Server-26300-Version-Enablement-Package Ge-Client-Server-26300-Version-Enablement-$p

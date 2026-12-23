#!/bin/sh
# Signs a release's list of checksums, on a computer without network if you
# like. Needs only sh, ssh-keygen (OpenSSH 8.2 or later) and sha256sum or
# shasum: there on Linux and macOS, and in Git Bash on Windows.
#
#   sh sign-release.sh -r OWNER/REPO -t TAG -k KEY FOLDER
#
# FOLDER holds every file of the release and its SHA256SUMS.txt (or
# SHA256SUMS). Every file is compared with the list first. The signature goes
# beside the list as SHA256SUMS.txt.sig, and is checked again as the app
# would. The key is only read, from where it lies; ssh-keygen asks for its
# passphrase itself. Nothing is uploaded.
#
#   -k KEY      the private key's file, on its USB stick
#   -s SIGNERS  the known keys (default: release-signers beside this script)
#   -a          add a second signature to the one there (a change of keys)
#   -y          do not ask before signing
#   -c          only check the signature that is there; needs no key
set -eu

die() { echo "sign-release: $*" >&2; exit 1; }
usage() { sed -n '6,18p' "$0" | sed 's/^# \{0,1\}//' >&2; exit 2; }

repo='' tag='' key='' signers=$(dirname "$0")/release-signers add=0 yes=0 check=0
while getopts r:t:k:s:ayc o; do
  case $o in
    r) repo=$OPTARG ;; t) tag=$OPTARG ;; k) key=$OPTARG ;; s) signers=$OPTARG ;;
    a) add=1 ;; y) yes=1 ;; c) check=1 ;; *) usage ;;
  esac
done
shift $((OPTIND - 1))
[ $# -eq 1 ] && [ -n "$repo" ] && [ -n "$tag" ] || usage
[ "$check" = 1 ] || [ -n "$key" ] || usage
dir=$1
case $repo in */*/* | /* | */ | *[!A-Za-z0-9_./-]*) die "$repo is not OWNER/REPO" ;; */*) ;; *) die "$repo is not OWNER/REPO" ;; esac
case $tag in '' | *[!A-Za-z0-9_.+-]*) die "$tag is not a tag" ;; esac
[ "$tag" != ci ] || die 'the ci release is made by a machine and is never signed'
[ -d "$dir" ] || die "$dir is not a folder"
[ -f "$signers" ] || die "no list of known keys at $signers"
command -v ssh-keygen >/dev/null || die 'ssh-keygen is missing (OpenSSH)'
if command -v sha256sum >/dev/null; then sum() { sha256sum "$1"; }; else sum() { shasum -a 256 "$1"; }; fi

list=SHA256SUMS.txt
[ -f "$dir/$list" ] || list=SHA256SUMS
[ -f "$dir/$list" ] || die "$dir has no SHA256SUMS.txt"
name="release:$repo:$tag" # src/woa/release-signature.ts signingName

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
trap 'exit 1' HUP INT TERM

# Is the first signature of file $1 one for this release, by a known key? The same with another name must not be: a
# check that cannot fail is none.
good() {
  who=$(ssh-keygen -Y find-principals -s "$1" -f "$signers" 2>/dev/null | head -n 1) || true
  [ -n "$who" ] || return 1
  ssh-keygen -Y verify -f "$signers" -I "$who" -n "$name" -s "$1" <"$dir/$list" >/dev/null 2>&1 || return 1
  if ssh-keygen -Y verify -f "$signers" -I "$who" -n "$name.x" -s "$1" <"$dir/$list" >/dev/null 2>&1; then return 1; fi
}

# The list and the folder: the same files, with the same contents.
n=0
tr -d '\r' <"$dir/$list" >"$tmp/list"
while read -r want file || [ -n "$want" ]; do
  [ -n "$want" ] || continue
  file=${file#\*} file=${file#./}
  case $file in '' | */* | *\\*) die "$list has a line that names no file: $want $file" ;; esac
  [ -f "$dir/$file" ] || die "$file is in $list but not in $dir: download the whole release"
  got=$(sum "$dir/$file" | tr -d '\\' | cut -c1-64)
  [ "$got" = "$(echo "$want" | tr A-F a-f)" ] || die "$file does not match $list. Do not sign this."
  echo "$file" >>"$tmp/names"
  n=$((n + 1))
done <"$tmp/list"
[ "$n" -gt 0 ] || die "$list is empty"
for f in "$dir"/*; do
  f=${f##*/}
  case $f in "$list" | "$list.sig") continue ;; esac
  grep -qxF -e "$f" "$tmp/names" || die "$f is not in $list, so the signature would not cover it. Remove it, or make the list again."
done
echo "$n files match $list."

out=$dir/$list.sig
if [ "$check" = 1 ]; then
  [ -f "$out" ] || die "$out is not there"
  good "$out" || die "the signature does not fit $repo $tag"
  echo "Good: signed for $repo $tag by $who."
  exit 0
fi

[ -f "$key" ] || die "no key at $key (is the USB stick in?)"
[ "$add" = 1 ] || [ ! -e "$out" ] || die "$out is there already. Delete it to sign again, or use -a to add a second signature."
[ "$add" = 0 ] || [ -f "$out" ] || die "there is no $out to add to"
if ssh-keygen -y -P '' -f "$key" >/dev/null 2>"$tmp/err"; then die "this key has no passphrase. Give it one first: ssh-keygen -p -a 200 -f $key"; fi
if grep -q 'too open\|bad permissions' "$tmp/err"; then die "others can read the key file. chmod 600 $key; on a FAT or exFAT stick that does nothing: see docs/dev/release-signing.md"; fi

if [ "$yes" = 0 ]; then
  sed 's/^/  /' "$tmp/names"
  printf 'Sign these as %s %s? Type the tag again: ' "$repo" "$tag"
  read -r answer
  [ "$answer" = "$tag" ] || die 'not signed'
fi

# Without the agent: the key's own passphrase, every time. From stdin to stdout, so nothing is written beside the key.
env -u SSH_AUTH_SOCK ssh-keygen -Y sign -f "$key" -n "$name" <"$dir/$list" >"$tmp/sig" || die 'not signed (wrong passphrase?)'
good "$tmp/sig" || die "the new signature does not check out: is this key in $signers? Nothing was written."
if [ "$add" = 1 ]; then cat "$out" >>"$tmp/sig"; fi
cp "$tmp/sig" "$out"
echo "Signed for $repo $tag by $who: $out"
echo 'With network again:'
echo "  gh release upload $tag '$out' -R $repo"
echo '  gh workflow run catalog.yml -R gahingwoo/maskrom-studio'

#!/bin/sh
# Make catalog.json and put it on the "catalog" release, then compare what is
# published with GitHub's lists. Needs GH_TOKEN with write access to the
# repository. Run by .github/workflows/catalog.yml every hour; by hand:
#   GH_TOKEN=$(gh auth token) sh scripts/catalog-publish.sh
set -eu
repo=gahingwoo/maskrom-studio
dir=$(mktemp -d)
node scripts/catalog.mjs "$dir/catalog.json"
if ! gh release view catalog -R "$repo" > /dev/null 2>&1; then
    gh release create catalog -R "$repo" --target main --prerelease --latest=false --title "Release catalog" \
        --notes "catalog.json: the releases Maskrom Studio offers, in one file that the app reads at the start. Made anew every hour. This is not a version of the app."
fi
gh release upload catalog "$dir/catalog.json" -R "$repo" --clobber
url="https://github.com/$repo/releases/download/catalog/catalog.json"
# A release somewhere may change in between, and the file may be served a moment later.
for i in 1 2 3; do
    sleep 10
    node scripts/catalog.mjs --check "$url" && exit 0
    echo "try $i"
done
exit 1

#!/bin/sh
# While a version tag is being built, every other build makes way for it
# (make-way.yml). GITHUB_REPOSITORY=owner/repo scripts/make-way.sh ...
#   begin          the tag was pushed: stop the unfinished runs of branches
#   check RUN_ID   a run was asked for: stop it when a version is being built
#   end            the version is done: main's newest commit gets its runs again
# The release catalog and the retries are not stopped.
set -eu
repo="$GITHUB_REPOSITORY"
others='["Release","CI","Checks","AI control","AI control, acceptance","AI control, security","README walkthrough GIF","contributor"]'
runs() { gh api "repos/$repo/actions/runs?per_page=100$1" --jq "$2"; }
unfinished='.status != "completed"'
tag='((.head_branch // "") | test("^v[0-9]"))'
building() { [ -n "$(runs '' ".workflow_runs[] | select(.name == \"Release\" and $unfinished and .event == \"push\" and $tag) | .id")" ]; }
stop() { echo "stopped: $1"; gh run cancel "$1" -R "$repo" || true; }

case "$1" in
  begin)
    for id in $(runs '' ".workflow_runs[] | select($unfinished and ($tag | not) and (.name as \$n | $others | index(\$n))) | .id"); do stop "$id"; done ;;
  check)
    if building; then stop "$2"; else echo 'No version is being built.'; fi ;;
  end)
    if building; then echo 'Another version is being built.'; exit 0; fi
    head=$(gh api "repos/$repo/commits/main" --jq .sha)
    for id in $(runs "&head_sha=$head" "[.workflow_runs[] | select(.head_branch == \"main\" and (.name as \$n | $others | index(\$n)))] | group_by(.name)[] | max_by(.run_number) | select(.conclusion == \"cancelled\") | .id"); do
      echo "again: $id"; gh run rerun "$id" -R "$repo" || true
    done ;;
  *) echo "usage: $0 begin|check RUN_ID|end" >&2; exit 2 ;;
esac

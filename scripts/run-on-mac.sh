#!/bin/bash
# Runs a workflow's Mac job as a run of its own, waits for it, and fails only if the job really failed.
# Used by .github/workflows/ios.yml and mac-window.yml, on a Linux runner:  scripts/run-on-mac.sh ios.yml
#
# GitHub is short of macOS runners: a job that gets none in 15 minutes is cancelled and its run counts as failed, which
# emails whoever started it. A run started here belongs to github-actions[bot], so it emails nobody; this script starts
# it again until a Mac is free. If none is after all the tries, the commit gets an "error" status (not a failed run).
#
# Needs GH_TOKEN (actions: write, statuses: write), BRANCH, HEAD_SHA (the commit to put the status on) and BUILD_SHA
# (the commit to build: for a pull request, its merge commit).
set -euo pipefail

WORKFLOW=$1
REPO=$GITHUB_REPOSITORY
API=repos/$REPO/actions
MAIN=${DEFAULT_BRANCH:-main}
TRIES=${TRIES:-8}
PAUSE=${PAUSE:-600}
POLL=${POLL:-30}

# A status on the commit, shown with the pull request's checks.
status() { # state, description, link
  gh api "repos/$REPO/statuses/$HEAD_SHA" -f state="$1" -f context="$WORKFLOW on a Mac" -f description="$2" \
    -f target_url="$3" --silent || echo "::warning::Could not set the commit's status"
}

start() { # branch whose workflow file to use
  jq -n --arg ref "$1" --arg sha "$BUILD_SHA" --arg target "$BRANCH" \
    '{ref: $ref, return_run_details: true, inputs: {on_mac: "true", sha: $sha, target: $target}}' \
    | gh api -X POST "$API/workflows/$WORKFLOW/dispatches" --input - --jq .workflow_run_id
}

# A newer push has a run of its own. (A branch deleted after a merge still gets its build.)
moved_on() {
  local tip
  [ "$BRANCH" != "$MAIN" ] || return 1
  tip=$(gh api "repos/$REPO/git/ref/heads/$BRANCH" --jq .object.sha 2>/dev/null) || return 1
  [ "$tip" != "$HEAD_SHA" ]
}

for try in $(seq 1 "$TRIES"); do
  if moved_on; then echo "$BRANCH has a newer commit, with its own run."; exit 0; fi
  run=$(start "$BRANCH" 2>/dev/null) || run=$(start "$MAIN")
  link=https://github.com/$REPO/actions/runs/$run
  echo "Try $try of $TRIES: $link"

  # A failed request is only a hiccup: ask again.
  until [ "$(gh api "$API/runs/$run" --jq .status 2>/dev/null || true)" = completed ]; do sleep "$POLL"; done
  conclusion=$(gh api "$API/runs/$run" --jq .conclusion)
  if [ "$conclusion" = success ]; then
    status success "Built" "$link"
    echo "Passed."
    exit 0
  fi

  job=$(gh api "$API/runs/$run/jobs" --jq '[.jobs[] | select(.conclusion != "success" and .conclusion != "skipped")][0].id // empty')
  why=$([ -z "$job" ] || gh api "repos/$REPO/check-runs/$job/annotations" --jq '.[].message' || true)
  if grep -q 'not acquired by Runner' <<< "$why"; then
    echo "No Mac was free."
    [ "$try" = "$TRIES" ] || sleep "$PAUSE"
  elif [ "$conclusion" = cancelled ] || grep -q 'higher priority waiting request' <<< "$why"; then
    echo "Cancelled, by a newer run or by hand."
    exit 0
  else
    status failure "Failed" "$link"
    [ -z "$job" ] || gh api "$API/jobs/$job/logs" 2>/dev/null | grep -E 'error:|##\[error\]' | sort -u | head -n 30 || true
    echo "::error::The Mac job failed: $link"
    exit 1
  fi
done

status error "Not built: GitHub had no free Mac" "$link"
echo "::warning::Not built: GitHub had no free Mac in $TRIES tries. Start this workflow by hand later."

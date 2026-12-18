#!/bin/bash
set -euo pipefail
[[ "$GITHUB_EVENT_NAME" == push && "$GITHUB_REF" == refs/heads/main ]]
[[ "$GITHUB_ACTOR" == "$GITHUB_REPOSITORY_OWNER" && "$GITHUB_TRIGGERING_ACTOR" == "$GITHUB_ACTOR" ]]
case "$1" in static|host|browser|feedback) ;; *) exit 1 ;; esac
test -n "$GH_TOKEN" && test -n "$TARGET" || exit 1
api() {
  gh api -H 'X-GitHub-Api-Version: 2026-03-10' "repos/$TARGET/actions/$1" "${@:2}" 2>/dev/null
}
id=$(api workflows/quality.yml/dispatches -X POST -f ref=master -f "inputs[suite]=$1" -f "inputs[revision]=$GITHUB_SHA" --jq .workflow_run_id)
[[ "$id" =~ ^[0-9]+$ ]] || { echo 'No run ID returned'; exit 1; }
echo 'Quality run accepted'
failures=0
for attempt in {1..160}; do
  # The dispatch response can precede visibility of the run.
  # Only retry the read so a transient error never creates a second job.
  sleep 15
  if ! state=$(api "runs/$id" --jq '.conclusion // .status'); then
    failures=$((failures + 1))
    echo "Status temporarily unavailable ($failures/6)"
    if (( failures >= 6 )); then exit 1; fi
    continue
  fi
  failures=0
  case "$state" in
    success) echo "Quality passed for $GITHUB_SHA"; exit 0 ;;
    requested|queued|pending|waiting|in_progress) continue ;;
    *) echo "Quality did not pass ($state)"; exit 1 ;;
  esac
done
echo 'Quality timed out'
exit 1

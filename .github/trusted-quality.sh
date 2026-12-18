#!/bin/bash
set -euo pipefail
[[ "$GITHUB_EVENT_NAME" == push && "$GITHUB_REF" == refs/heads/main ]] || exit 1
[[ "$GITHUB_ACTOR" == "$GITHUB_REPOSITORY_OWNER" && "$GITHUB_TRIGGERING_ACTOR" == "$GITHUB_ACTOR" ]] || exit 1
case "$1" in static|host|feedback|browser) ;; *) exit 1 ;; esac
test -n "$GH_TOKEN" && test -n "$TARGET" || exit 1
api() {
  gh api -H 'X-GitHub-Api-Version: 2026-03-10' "repos/$TARGET/actions/$1" "${@:2}" 2>/dev/null
}
watch_run() {
  local id=$1 label=$2 failures state attempt
  failures=0
  for attempt in {1..160}; do
    # The dispatch response can precede visibility of the run.
    # Only retry the read so a transient error never creates a second job.
    sleep 15
    if ! state=$(api "runs/$id" --jq '.conclusion // .status'); then
      failures=$((failures + 1))
      echo "$label status temporarily unavailable ($failures/6)"
      if (( failures >= 6 )); then exit 1; fi
      continue
    fi
    failures=0
    case "$state" in
      success) echo "$label passed for $GITHUB_SHA"; exit 0 ;;
      requested|queued|pending|waiting|in_progress) continue ;;
      *) echo "$label did not pass ($state)"; exit 1 ;;
    esac
  done
  echo "$label timed out"
  exit 1
}

parts=(full)
if [[ "$1" == browser ]]; then parts=(1/3 2/3 3/3); fi
ids=()
seen=" "
for part in "${parts[@]}"; do
  id=$(api workflows/quality.yml/dispatches -X POST -f ref=master \
    -f "inputs[suite]=$1" -f "inputs[revision]=$GITHUB_SHA" \
    -f "inputs[browser_shard]=$part" --jq .workflow_run_id)
  [[ "$id" =~ ^[1-9][0-9]*$ ]] || { echo 'No run ID returned'; exit 1; }
  [[ "$seen" != *" $id "* ]] || { echo 'Duplicate run ID'; exit 1; }
  seen+="$id "
  ids+=("$id")
  echo "$1 $part accepted"
done

pids=()
seen=" "
for i in "${!ids[@]}"; do
  watch_run "${ids[i]}" "$1 ${parts[i]}" &
  pids+=("$!")
done
result=0
for pid in "${pids[@]}"; do
  wait "$pid" || result=1
done
exit "$result"

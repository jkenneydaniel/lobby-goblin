#!/bin/bash
# Offline relay checks. Only synthetic dispatches are permitted.
set -euo pipefail
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export PATH="$tmp:$PATH" GH_TOKEN=fake TARGET=test/repo GITHUB_SHA=abc
export GITHUB_EVENT_NAME=push GITHUB_REF=refs/heads/main GITHUB_ACTOR=test
export GITHUB_REPOSITORY_OWNER=test GITHUB_TRIGGERING_ACTOR=test
ln -s /usr/bin/true "$tmp/sleep"
cat > "$tmp/gh" <<'STUB'
#!/bin/bash
case "$4" in
  */dispatches)
    echo "$*" >> "$log"
    case "$*" in
      *'inputs[browser_shard]=1/3'*) echo 11 ;;
      *'inputs[browser_shard]=2/3'*)
        case "$mode" in missing) echo null ;; duplicate) echo 11 ;; *) echo 12 ;; esac ;;
      *'inputs[browser_shard]=3/3'*) echo 13 ;;
      *'inputs[browser_shard]=full'*) echo 14 ;;
      *) exit 1 ;;
    esac ;;
  */runs/12)
    if [[ $mode == transient ]] && mkdir "$log.once" 2>/dev/null; then exit 1; fi
    echo "$mode" | sed 's/^transient$/success/' ;;
  */runs/1[134]) echo success ;;
  *) exit 1 ;;
esac
STUB
chmod +x "$tmp/gh"
export mode log="$tmp/posts"
check() {
  mode=$1
  : > "$log"
  result=0
  bash .github/trusted-quality.sh "$2" >/dev/null || result=$?
  [[ "$result" == "$3" && $(wc -l < "$log") -eq "$4" ]]
}
check success browser 0 3
check transient browser 0 3
check failure browser 1 3
check cancelled browser 1 3
check duplicate browser 1 2
check missing browser 1 2
check success static 0 1
(export GITHUB_EVENT_NAME=pull_request; check success browser 1 0)
(export GITHUB_TRIGGERING_ACTOR=other; check success browser 1 0)
(export GITHUB_REF=refs/tags/test; check success browser 1 0)

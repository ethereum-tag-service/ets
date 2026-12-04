#!/usr/bin/env bash
set -euo pipefail

script_dir=$(cd "$(dirname "$0")" && pwd)
fixture_dir=$(mktemp -d -p /tmp ets-ph-status-test.XXXXXX)
trap 'rm -r "$fixture_dir"' EXIT

cat >"$fixture_dir/gh" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail
[[ $# == 4 && $1 == api && $3 == --jq ]] || exit 2
endpoint=$2
filter=$4
head_sha=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
mode=${PH_TEST_MODE:-normal}
case "$endpoint" in
  repos/ethereum-tag-service/ets/pulls/759)
    if [[ $mode == stale && $filter == .head.sha ]]; then
      head_sha=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
    fi
    jq -cn --arg sha "$head_sha" '{number:759,state:"open",base:{ref:"main"},head:{sha:$sha}}'
    ;;
  repos/ethereum-tag-service/ets/actions/workflows/21907125)
    state=disabled_manually
    [[ $mode == active ]] && state=active
    jq -cn --arg state "$state" '{id:21907125,path:".github/workflows/epics-workflow.yml",state:$state}'
    ;;
  repos/ethereum-tag-service/ets/commits/*/check-runs\?per_page=100)
    count=1
    [[ $mode == truncated ]] && count=101
    jq -cn --arg sha "$head_sha" --argjson count "$count" \
      '{total_count:$count,check_runs:[{name:"Verify / Build",id:42,app:{id:15368,slug:"github-actions"},status:"completed",conclusion:"success",head_sha:$sha,output:{summary:"ghp_canary_never_emit"}}]}'
    ;;
  repos/ethereum-tag-service/ets/commits/*/status\?per_page=100)
    jq -cn --arg sha "$head_sha" \
      '{sha:$sha,statuses:[{context:"Vercel – site",id:43,state:"pending",description:"ghp_canary_never_emit",target_url:"https://example.invalid/token"}]}'
    ;;
  repos/ethereum-tag-service/ets/actions/workflows/274949037/runs\?event=schedule\&per_page=1)
    printf '%s\n' '{"workflow_runs":[{"id":99,"event":"schedule","status":"completed","conclusion":"failure","created_at":"2026-11-12T11:24:54Z","head_sha":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","html_url":"https://example.invalid/token"}]}'
    ;;
  *) exit 2 ;;
esac | jq -cr "$filter"
STUB
chmod +x "$fixture_dir/gh"

for mode in normal active stale truncated; do
  set +e
  output=$(PATH="$fixture_dir:$PATH" PH_TEST_MODE="$mode" "$script_dir/operator-status.sh" --pr 759)
  result=$?
  set -e
  if [[ $output == *ghp_canary_never_emit* || $output == *example.invalid* ]]; then
    echo "provider detail leaked in $mode snapshot" >&2
    exit 1
  fi
  case "$mode" in
    normal)
      [[ $result == 0 ]] || exit 1
      jq -e '.ok == true and any(.check_matrix.entries[]; .status == "pending") and
        .scheduled_sepolia_e2e.gate == false and .scheduled_sepolia_e2e.latest_run.conclusion == "failure"' \
        <<<"$output" >/dev/null
      ;;
    active)
      [[ $result == 40 ]] || exit 1
      jq -e '.ok == false and .deployment_boundary.state == "hold"' <<<"$output" >/dev/null
      ;;
    stale)
      [[ $result == 40 ]] || exit 1
      jq -e '.ok == false and .pull_request.head_stable == false' <<<"$output" >/dev/null
      ;;
    truncated)
      [[ $result == 40 ]] || exit 1
      jq -e '.ok == false and .check_matrix.complete == false' <<<"$output" >/dev/null
      ;;
  esac
done
echo 'operator status self-test passed'

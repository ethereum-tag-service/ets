#!/usr/bin/env bash
# Read-only ETS operator snapshot. This is evidence, never a merge/deploy gate.
set -euo pipefail

if [[ $# -ne 2 || $1 != --pr || ! $2 =~ ^[1-9][0-9]*$ ]]; then
  echo 'usage: operator-status.sh --pr <positive PR number>' >&2
  exit 2
fi
for tool in gh jq; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "required tool unavailable: $tool" >&2
    exit 2
  fi
done

repo_slug=ethereum-tag-service/ets
pr_number=$2
pr_record=$(gh api "repos/$repo_slug/pulls/$pr_number" --jq \
  '{number, state, base_ref: .base.ref, head_sha: .head.sha}')
head_sha=$(jq -r '.head_sha // empty' <<<"$pr_record")
if [[ ! $head_sha =~ ^[a-fA-F0-9]{40}$ ]]; then
  echo 'PR head SHA is unavailable or invalid' >&2
  exit 40
fi

epics_state=$(gh api "repos/$repo_slug/actions/workflows/21907125" --jq '{id, path, state}')
workflow_states=$(jq -cn --argjson epics "$epics_state" '[$epics]')
boundary_ok=$(jq -r '
  length == 1 and
  .[0].id == 21907125 and .[0].path == ".github/workflows/epics-workflow.yml" and .[0].state == "disabled_manually"
' <<<"$workflow_states")

check_runs=$(gh api "repos/$repo_slug/commits/$head_sha/check-runs?per_page=100" --jq '
  {total_count, entries: [.check_runs[] | {
    name, source: "check_run", id, app_id: .app.id, app_slug: .app.slug,
    status, conclusion, head_sha
  }]}
')
commit_statuses=$(gh api "repos/$repo_slug/commits/$head_sha/status?per_page=100" --jq '
  {sha, entries: [.statuses[] | {
    name: .context, source: "status_context", id, status: .state, conclusion: null
  }]}
')
latest_e2e=$(gh api "repos/$repo_slug/actions/workflows/274949037/runs?event=schedule&per_page=1" --jq '
  (.workflow_runs[0] // null) | if . == null then null else
    {id, event, status, conclusion, created_at, head_sha}
  end
')
observed_head=$(gh api "repos/$repo_slug/pulls/$pr_number" --jq '.head.sha')

snapshot_ok=$(jq -rn --arg head "$head_sha" --arg observed "$observed_head" \
  --argjson pr "$pr_record" --argjson runs "$check_runs" \
  --argjson statuses "$commit_statuses" --arg boundary "$boundary_ok" '
  ($pr.base_ref == "main" and $head == $observed and $boundary == "true" and
   $runs.total_count == ($runs.entries | length) and ($statuses.entries | length) < 100 and
   $statuses.sha == $head and
   all($runs.entries[]; .head_sha == $head))
')

jq -cn --arg repo "$repo_slug" --arg head "$head_sha" --arg observed "$observed_head" \
  --argjson pr "$pr_record" --argjson workflows "$workflow_states" \
  --argjson runs "$check_runs" --argjson statuses "$commit_statuses" \
  --argjson e2e "$latest_e2e" --arg boundary "$boundary_ok" --argjson ok "$snapshot_ok" '
  {schema_version: "ets.ph.operator-status.v1", repository: $repo, ok: $ok,
   pull_request: {number: $pr.number, state: $pr.state, base_ref: $pr.base_ref,
     head_sha: $head, head_stable: ($head == $observed)},
   deployment_boundary: {state: (if $boundary == "true" then "disabled" else "hold" end),
     workflows: $workflows},
   check_matrix: {head_sha: $head,
     complete: ($runs.total_count == ($runs.entries | length) and ($statuses.entries | length) < 100),
     entries: (($runs.entries + $statuses.entries) | sort_by(.name, .source))},
   scheduled_sepolia_e2e: {gate: false, latest_run: $e2e}}
'
if [[ $snapshot_ok != true ]]; then
  exit 40
fi

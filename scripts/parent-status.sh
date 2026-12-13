#!/bin/bash
# Keep each open parent issue's board status in step with its sub-issues
# (.github/workflows/parent-status.yml):
# - In progress while any open sub-issue is being worked on (status category
#   `started`: In progress or In review);
# - Backlog when none is. Never Todo, so the factory queue never picks a parent.
# A parent whose sub-issues are all closed is left alone: release-draft.yml closes
# it as completed (Done), or leaves it open for a person to decide.
#
# Checks every open parent each run, so a skipped or cancelled run loses nothing.
# Parents of parents are handled by repeating the pass until nothing changes.
#
# Env: GH_TOKEN, REPO (owner/name). Changes only issue statuses.
set -euo pipefail

: "${REPO:?REPO is required}"
MAX_PASSES=3

# Open issues that have sub-issues, one page at a time.
open_parents() {
    local page=1 issues
    while :; do
        issues=$(gh api "repos/$REPO/issues?state=open&per_page=100&page=$page")
        if [ "$(jq 'length' <<< "$issues")" -eq 0 ]; then
            break
        fi
        jq -r '.[] | select(.pull_request == null and (.sub_issues_summary.total // 0) > 0) | .number' <<< "$issues"
        page=$((page + 1))
    done
}

# The status a parent should have, or nothing to leave it alone.
wanted_status() {
    local subs
    subs=$(gh api "repos/$REPO/issues/$1/sub_issues?per_page=100")
    if [ "$(jq '[.[] | select(.state == "open")] | length' <<< "$subs")" -eq 0 ]; then
        return
    fi
    if [ "$(jq '[.[] | select(.state == "open" and .status.category == "started")] | length' <<< "$subs")" -gt 0 ]; then
        echo "In progress"
    else
        echo "Backlog"
    fi
}

sync() {
    local pass=1 changed parent wanted current
    while [ "$pass" -le "$MAX_PASSES" ]; do
        changed=0
        for parent in $(open_parents); do
            wanted=$(wanted_status "$parent")
            if [ -z "$wanted" ]; then
                echo "#$parent: every sub-issue is closed, left alone."
                continue
            fi
            current=$(gh api "repos/$REPO/issues/$parent" --jq '.status.name // ""')
            if [ "$current" = "$wanted" ]; then
                continue
            fi
            gh api -X PATCH "repos/$REPO/issues/$parent" -f "status=$wanted" --silent
            echo "#$parent: ${current:-no status} -> $wanted"
            changed=1
        done
        if [ "$changed" -eq 0 ]; then
            break
        fi
        pass=$((pass + 1))
    done
}

case "${1:-}" in
    sync) sync ;;
    *)
        echo "Usage: $0 sync" >&2
        exit 1
        ;;
esac

#!/bin/bash
# Label a pull request with its risk level (.github/workflows/risk-label.yml).
#
#   label-risk.sh label
#     Finds the open pull request for HEAD_REPO_OWNER:HEAD_BRANCH at HEAD_SHA, takes the
#     higher of scripts/risk-level.sh and an optional "Risk: low|medium|high" line
#     in its body, sets that one risk:* label and keeps one comment with the
#     reasons up to date. A level label MAINTAINER set by hand always stays.
#     Pull requests from forks also get risk:fork.
#
#   label-risk.sh check
#     Checks hand_set_level against fixed cases, with no GitHub calls.
#
# Reads the pull request's files, diff and body from the API as text: its code is
# never checked out or run.
#
# Env: GH_TOKEN, REPO (owner/name), HEAD_REPO_OWNER, HEAD_BRANCH, HEAD_SHA.
set -euo pipefail

MAINTAINER="erikzaadi"
MARKER="<!-- risk-level -->"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# The level label MAINTAINER was the last to add, if it is still on the pull request.
# $1: the labels on it, one per line. stdin: its "labeled" events, oldest first.
hand_set_level() {
    jq -rs --arg labels "$1" --arg maintainer "$MAINTAINER" '
        ($labels | split("\n")) as $current
        | to_entries | map(.value + {i: .key})
        | map(select(.label | IN("risk:low", "risk:medium", "risk:high") and IN($current[])))
        | group_by(.label) | map(last)
        | map(select(.actor == $maintainer)) | sort_by(.i) | last.label // ""
        | ltrimstr("risk:")'
}

label() {
    : "${REPO:?REPO is required}" "${HEAD_REPO_OWNER:?HEAD_REPO_OWNER is required}"
    : "${HEAD_BRANCH:?HEAD_BRANCH is required}" "${HEAD_SHA:?HEAD_SHA is required}"
    local pr_json pr report level reasons stated labels hand wanted name body comment

    # workflow_run lists no pull requests for forks, so look it up by its branch.
    pr_json=$(gh api -X GET "repos/$REPO/pulls" -f state=open -f "head=$HEAD_REPO_OWNER:$HEAD_BRANCH" \
        | jq --arg sha "$HEAD_SHA" 'map(select(.head.sha == $sha)) | first // empty')
    if [ -z "$pr_json" ]; then
        echo "No open pull request at $HEAD_SHA: closed, or a newer commit has its own run."
        return
    fi
    pr=$(jq -r '.number' <<< "$pr_json")

    work=$(mktemp -d)
    trap 'rm -rf "$work"' EXIT
    gh api --paginate "repos/$REPO/pulls/$pr/files?per_page=100" \
        --jq '.[] | .filename, (.previous_filename // empty)' > "$work/files"
    if gh api -H "Accept: application/vnd.github.diff" "repos/$REPO/pulls/$pr" > "$work/diff"; then
        report=$("$SCRIPT_DIR/risk-level.sh" level "$work/files" "$work/diff")
    else
        # GitHub refuses very large diffs.
        report=$'level=high\nreason=high: GitHub did not return the diff, it may be too large'
    fi
    level=$(sed -n 's/^level=//p' <<< "$report")
    reasons=$(sed -n 's/^reason=/- /p' <<< "$report")

    # The builder may raise the level, never lower it.
    stated=$(jq -r '.body // ""' <<< "$pr_json" \
        | grep -oiE '^[[:space:]]*Risk:[[:space:]]*(low|medium|high)\b' \
        | grep -oiE '(low|medium|high)$' | tr '[:upper:]' '[:lower:]' || true)
    for name in medium high; do
        if grep -qx "$name" <<< "$stated" && [ "$level" != "high" ] && [ "$level" != "$name" ]; then
            level="$name"
            reasons+=$'\n'"- $name: the pull request description says so"
        fi
    done

    labels=$(gh api --paginate "repos/$REPO/issues/$pr/labels?per_page=100" --jq '.[].name')
    hand=$(gh api --paginate "repos/$REPO/issues/$pr/events?per_page=100" \
        --jq '.[] | select(.event == "labeled") | {label: .label.name, actor: .actor.login}' | hand_set_level "$labels")
    wanted="${hand:-$level}"

    add_label() {
        if ! grep -qxF "$1" <<< "$labels"; then
            gh api "repos/$REPO/issues/$pr/labels" -f "labels[]=$1" --silent
        fi
    }
    add_label "risk:$wanted"
    for name in low medium high; do
        if [ "$name" != "$wanted" ] && grep -qx "risk:$name" <<< "$labels"; then
            gh api -X DELETE "repos/$REPO/issues/$pr/labels/risk:$name" --silent
        fi
    done

    body="$MARKER"$'\n'"**Risk: $wanted**"
    if [ "$wanted" != "$level" ]; then
        body+=$'\n\n'"$MAINTAINER set \`risk:$wanted\` by hand, so that label stays. The rules say **$level**."
    fi
    body+=$'\n\n'"$reasons"
    if [ "$(jq -r '.head.repo.full_name // ""' <<< "$pr_json")" != "$REPO" ]; then
        add_label "risk:fork"
        body+=$'\n'"- fork: waits for $MAINTAINER at every level"
    fi
    comment=$(gh api --paginate "repos/$REPO/issues/$pr/comments?per_page=100" \
        | jq -rs --arg marker "$MARKER" 'add // []
            | map(select(.user.login == "github-actions[bot]" and (.body | startswith($marker)))) | first.id // ""')
    if [ -n "$comment" ]; then
        gh api -X PATCH "repos/$REPO/issues/comments/$comment" -f "body=$body" --silent
    else
        gh api "repos/$REPO/issues/$pr/comments" -f "body=$body" --silent
    fi
    echo "#$pr: risk:$wanted (rules and description: $level)"
}

# expect <wanted level> <labels> <label=actor>...
expect() {
    local want="$1" labels="$2" got event
    shift 2
    got=$(for event in "$@"; do
        jq -n --arg e "$event" '$e | split("=") | {label: .[0], actor: .[1]}'
    done | hand_set_level "$labels")
    if [ "$got" = "$want" ]; then
        echo "ok: $* (${want:-none})"
    else
        echo "FAIL: $* should give '${want:-none}', got '$got'"
        failed=1
    fi
}

check() {
    failed=0
    local bot="github-actions[bot]"
    expect "" ""
    expect "" "risk:high" "risk:high=$bot"
    expect low "risk:high"$'\n'"risk:low" "risk:high=$bot" "risk:low=$MAINTAINER"
    expect low "risk:low"$'\n'"bug" "risk:high=$bot" "risk:low=$MAINTAINER" "bug=$MAINTAINER"
    expect "" "risk:high" "risk:high=$bot" "risk:low=$MAINTAINER"
    expect "" "risk:low" "risk:low=$MAINTAINER" "risk:low=$bot"
    expect "" "risk:low" "risk:low=someone-else"
    expect medium "risk:low"$'\n'"risk:medium" "risk:low=$MAINTAINER" "risk:medium=$MAINTAINER"
    return "$failed"
}

case "${1:-}" in
    label) label ;;
    check) check ;;
    *)
        echo "Usage: $0 label|check" >&2
        exit 1
        ;;
esac

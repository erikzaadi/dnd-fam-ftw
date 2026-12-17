#!/bin/bash
# Label a pull request with its risk level, and merge low ones once CI passes
# (.github/workflows/risk-label.yml).
#
#   label-risk.sh label
#     Finds the open pull request for HEAD_REPO_OWNER:HEAD_BRANCH at HEAD_SHA, takes the
#     higher of scripts/risk-level.sh and an optional "Risk: low|medium|high" line
#     in its body, sets that one risk:* label and keeps one comment with the
#     reasons up to date. A level label MAINTAINER set by hand always stays.
#     Pull requests from forks also get risk:fork. The comment also says whether
#     the pull request merges by itself (wait_reason). Each issue in this repository
#     that the pull request closes gets the same level (label_issues), since the
#     issue's own label was only a guess.
#
#   label-risk.sh merge
#     Merges that same pull request when wait_reason gives no reason to wait, Lint
#     and Test passed on HEAD_SHA and GitHub reports it mergeable. Then does what
#     follows a person's merge: closes its issues, starts the release draft and parent
#     workflows, and deletes the branch. Run it right after label, so the label is the
#     one for this commit.
#
#   label-risk.sh check
#     Checks hand_set_level, wait_reason and issue_label_changes against fixed cases,
#     with no GitHub calls.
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

# Why a pull request waits for MAINTAINER, or nothing when it merges on green.
# $1: its risk level. stdin: the pull request.
wait_reason() {
    jq -r --arg level "$1" --arg repo "$REPO" '
        if .head.repo.full_name != $repo then "it comes from a fork"
        elif $level != "low" then "its risk is not low"
        elif .base.ref != "main" then "it does not merge into main"
        elif .draft then "it is a draft"
        elif any(.labels[]; .name == "hold") then "it has the `hold` label"
        elif .mergeable == false or .rebaseable == false then "it conflicts with main"
        else "" end'
}

# The label changes that give an issue risk level $1, one per line: "+risk:<level>"
# to add, "-risk:<level>" to remove. Other labels stay. stdin: its labels, one per line.
issue_label_changes() {
    local labels name
    labels=$(cat)
    if ! grep -qx "risk:$1" <<< "$labels"; then
        echo "+risk:$1"
    fi
    for name in low medium high; do
        if [ "$name" != "$1" ] && grep -qx "risk:$name" <<< "$labels"; then
            echo "-risk:$name"
        fi
    done
}

# The issues GitHub links as closed by pull request $1, in this repository only.
closing_issues() {
    gh pr view "$1" --repo "$REPO" --json closingIssuesReferences \
        | jq -r --arg repo "$REPO" '.closingIssuesReferences[]
            | select("\(.repository.owner.login)/\(.repository.name)" == $repo) | .number'
}

# Gives each issue pull request $1 closes the level $2, higher or lower. "Part of #N"
# issues are not closed by it, so they stay as they are. A failure is logged and
# skipped, so it never fails the job or stops the merge step.
label_issues() {
    local issues issue labels changes change ok
    if ! issues=$(closing_issues "$1"); then
        echo "Could not read the issues #$1 closes: their labels stay as they are." >&2
        return 0
    fi
    for issue in $issues; do
        if ! labels=$(gh api --paginate "repos/$REPO/issues/$issue/labels?per_page=100" --jq '.[].name'); then
            echo "#$issue: could not read its labels, so they stay as they are." >&2
            continue
        fi
        changes=$(issue_label_changes "$2" <<< "$labels")
        ok=1
        for change in $changes; do
            if [[ "$change" == +* ]]; then
                gh api "repos/$REPO/issues/$issue/labels" -f "labels[]=${change#+}" --silent || ok=0
            else
                gh api -X DELETE "repos/$REPO/issues/$issue/labels/${change#-}" --silent || ok=0
            fi
        done
        if [ "$ok" -eq 1 ]; then
            echo "#$issue: risk:$2 (from #$1)"
        else
            echo "#$issue: could not set risk:$2 (from #$1)." >&2
        fi
    done
}

# Prints the open pull request at HEAD_SHA, or nothing.
find_pr() {
    : "${REPO:?REPO is required}" "${HEAD_REPO_OWNER:?HEAD_REPO_OWNER is required}"
    : "${HEAD_BRANCH:?HEAD_BRANCH is required}" "${HEAD_SHA:?HEAD_SHA is required}"
    local number
    # workflow_run lists no pull requests for forks, so look it up by its branch.
    number=$(gh api -X GET "repos/$REPO/pulls" -f state=open -f "head=$HEAD_REPO_OWNER:$HEAD_BRANCH" \
        | jq --arg sha "$HEAD_SHA" 'map(select(.head.sha == $sha)) | first.number // empty')
    if [ -z "$number" ]; then
        echo "No open pull request at $HEAD_SHA: closed, or a newer commit has its own run." >&2
        return
    fi
    # Only the single pull request says whether it is mergeable.
    gh api "repos/$REPO/pulls/$number"
}

label() {
    local pr_json pr report level reasons stated labels hand wanted name body comment reason

    pr_json=$(find_pr)
    if [ -z "$pr_json" ]; then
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
    reason=$(wait_reason "$wanted" <<< "$pr_json")
    if [ -n "$reason" ]; then
        body+=$'\n\n'"Waits for Erik: $reason."
    else
        body+=$'\n\n'"Merges on green. Add the \`hold\` label to stop it."
    fi
    body+=$'\n\n'"$reasons"
    if [ "$(jq -r '.head.repo.full_name // ""' <<< "$pr_json")" != "$REPO" ]; then
        add_label "risk:fork"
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
    label_issues "$pr" "$wanted"
}

# True when the newest pull request run of both Lint and Test on HEAD_SHA passed.
ci_passed() {
    gh api "repos/$REPO/actions/runs?head_sha=$HEAD_SHA&event=pull_request&per_page=100" \
        | jq -e '.workflow_runs as $runs
            | all("lint", "test"; ".github/workflows/\(.).yml" as $path
                | [$runs[] | select(.path == $path)] | max_by(.run_number).conclusion == "success")' > /dev/null
}

merge() {
    local pr_json pr level reason try issues issue branch dependents

    # GitHub works out mergeability in the background: null until it knows.
    for try in 1 2 3 4 5 6; do
        pr_json=$(find_pr)
        if [ -z "$pr_json" ]; then
            return
        fi
        if [ "$(jq '.mergeable' <<< "$pr_json")" != "null" ]; then
            break
        fi
        echo "Mergeability not known yet (try $try)."
        sleep 5
    done
    pr=$(jq -r '.number' <<< "$pr_json")

    level=$(jq -r '[.labels[].name] as $l | ("high", "medium", "low") | select("risk:" + . | IN($l[]))' <<< "$pr_json" | head -n 1)
    reason=$(wait_reason "$level" <<< "$pr_json")
    if [ -n "$reason" ]; then
        echo "#$pr waits: $reason."
        return
    fi
    if ! ci_passed; then
        echo "#$pr waits: Lint and Test have not both passed on $HEAD_SHA."
        return
    fi
    # blocked and behind come from the rules on main, unknown from no answer above.
    if ! jq -e '.mergeable and (.mergeable_state | IN("clean", "unstable", "has_hooks"))' <<< "$pr_json" > /dev/null; then
        echo "#$pr waits: GitHub says $(jq -r '.mergeable_state' <<< "$pr_json")."
        return
    fi

    issues=$(closing_issues "$pr")

    gh pr merge "$pr" --repo "$REPO" --rebase --match-head-commit "$HEAD_SHA"
    echo "#$pr: merged."
    # A merge with the built-in token closes no issues and starts no workflows.
    for issue in $issues; do
        gh issue close "$issue" --repo "$REPO" --reason completed
    done
    if [ -z "$issues" ]; then
        gh workflow run release-draft.yml --repo "$REPO" --ref main
    fi
    for issue in $issues; do
        gh workflow run release-draft.yml --repo "$REPO" --ref main -f closed_issue="$issue"
    done
    gh workflow run parent-status.yml --repo "$REPO" --ref main

    # Deleting a branch can close the pull requests based on it.
    branch=$(jq -r '.head.ref' <<< "$pr_json")
    dependents=$(gh pr list --repo "$REPO" --base "$branch" --state open --json number --jq 'length')
    if [ "$dependents" -eq 0 ]; then
        gh api -X DELETE "repos/$REPO/git/refs/heads/$branch" --silent \
            || echo "Branch $branch not deleted, it may be gone already."
    else
        echo "Branch $branch kept: $dependents open pull request(s) are based on it."
    fi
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

# expect_wait <wanted text, empty to merge> <level> <jq change to a pull request that merges>
expect_wait() {
    local got
    got=$(jq -n '{head: {repo: {full_name: "o/r"}}, base: {ref: "main"}, draft: false,
        labels: [], mergeable: true, rebaseable: true}' | jq "$3" | REPO=o/r wait_reason "$2")
    if { [ -z "$1" ] && [ -z "$got" ]; } || { [ -n "$1" ] && [[ "$got" == *"$1"* ]]; }; then
        echo "ok: $2, $3 (${got:-merges})"
    else
        echo "FAIL: $2, $3 should give '${1:-merges}', got '$got'"
        failed=1
    fi
}

# expect_issue <wanted changes, space separated> <level> <the issue's labels>
expect_issue() {
    local got
    got=$(issue_label_changes "$2" <<< "$3" | paste -sd ' ' -)
    if [ "$got" = "$1" ]; then
        echo "ok: issue $2, ${3//$'\n'/,} (${1:-no change})"
    else
        echo "FAIL: issue $2, ${3//$'\n'/,} should give '${1:-no change}', got '$got'"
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
    expect_wait "" low .
    expect_wait "" low '.mergeable = null | .rebaseable = null'
    expect_wait "not low" medium .
    expect_wait "not low" "" .
    expect_wait "fork" low '.head.repo.full_name = "x/r"'
    expect_wait "fork" low '.head.repo = null'
    expect_wait "into main" low '.base.ref = "other"'
    expect_wait "draft" low '.draft = true'
    expect_wait "hold" low '.labels = [{name: "hold"}]'
    expect_wait "conflicts" low '.mergeable = false'
    expect_issue "+risk:high -risk:low" high "risk:low"
    expect_issue "+risk:low -risk:high" low "risk:high"$'\n'"bug"
    expect_issue "" medium "risk:medium"$'\n'"no-factory"
    expect_issue "+risk:high" high ""
    expect_issue "+risk:medium" medium "risk:fork"$'\n'"runner:duet"
    expect_issue "-risk:medium" low "risk:low"$'\n'"risk:medium"
    return "$failed"
}

case "${1:-}" in
    label) label ;;
    merge) merge ;;
    check) check ;;
    *)
        echo "Usage: $0 label|merge|check" >&2
        exit 1
        ;;
esac

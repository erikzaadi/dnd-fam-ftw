#!/bin/bash
# Put everything that shipped in a release on a milestone named after its tag
# (.github/workflows/release-milestone.yml).
#
#   release-milestone.sh <tag>   one published release, for example v0.7.0
#   release-milestone.sh         every published v* release, oldest first (backfill)
#
# For each release, the milestone gets:
#   - every pull request merged into BASE_BRANCH between the previous v* tag (the
#     highest version below this one, even a tag with no GitHub release) and this
#     tag: the same pull requests scripts/draft-release.sh lists in the notes;
#   - every issue those pull requests close, when it is closed as completed (an
#     open issue or one closed as not planned is skipped and listed);
#   - walking up from those issues, every parent whose sub-issues are all closed as
#     completed, whether or not the parent itself is closed yet.
# An item already on another milestone keeps it (it shipped in an earlier release)
# and is listed. The milestone is found by title and reused: it is reopened only
# when something new goes on it, then closed with its description linking the
# release and due_on set to the publish date. A second run changes nothing.
# Drafts, prereleases and tags that don't start with v are skipped.
#
# Never creates or changes tags, releases, labels, issue states or statuses.
#
# Env: GH_TOKEN, REPO (owner/name), BASE_BRANCH (default main), DRY_RUN (default
# true: prints what it would change and changes nothing; false to change). Runs in
# a checkout with full history and tags. Appends a summary to $GITHUB_STEP_SUMMARY
# when set.
set -euo pipefail

: "${REPO:?REPO is required}"
BASE_BRANCH="${BASE_BRANCH:-main}"
DRY_RUN="${DRY_RUN:-true}"
MAX_COMMITS=1000
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# sub_issues, closed_issues and merged_prs, shared with draft-release.sh.
# shellcheck source=scripts/release-prs.sh
source "$SCRIPT_DIR/release-prs.sh"

case "$DRY_RUN" in
    true | false) ;;
    *)
        echo "DRY_RUN must be true or false, not '$DRY_RUN'." >&2
        exit 1
        ;;
esac

# A line for the log and the job summary.
say() {
    echo "$1"
    if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
        echo "$1" >> "$GITHUB_STEP_SUMMARY"
    fi
}

# A change to the repo: only printed on a dry run.
change() {
    if [ "$DRY_RUN" = "true" ]; then
        echo "  [dry run] gh api $*"
    else
        gh api "$@" --silent
    fi
}

declare -A ISSUE_CACHE=()
# Milestones given in this run, so a backfill keeps the earliest release even on a
# dry run (nothing changes, so the issue itself still shows none).
declare -A GIVEN=()
issue_json() {
    if [ -z "${ISSUE_CACHE[$1]+set}" ]; then
        ISSUE_CACHE[$1]=$(gh api "repos/$REPO/issues/$1")
    fi
    echo "${ISSUE_CACHE[$1]}"
}

# Prints "number state" of the milestone titled $1, or nothing.
find_milestone() {
    local page=1 found
    while [ "$page" -le 20 ]; do
        found=$(gh api "repos/$REPO/milestones?state=all&per_page=100&page=$page")
        if [ "$(jq 'length' <<< "$found")" -eq 0 ]; then
            return
        fi
        found=$(jq -r --arg title "$1" '.[] | select(.title == $title) | "\(.number) \(.state)"' <<< "$found" | head -n 1)
        if [ -n "$found" ]; then
            echo "$found"
            return
        fi
        page=$((page + 1))
    done
}

# Published v* releases, oldest version first.
published_tags() {
    local page=1 found
    while [ "$page" -le 20 ]; do
        found=$(gh api "repos/$REPO/releases?per_page=100&page=$page")
        if [ "$(jq 'length' <<< "$found")" -eq 0 ]; then
            break
        fi
        jq -r '.[] | select((.draft | not) and (.prerelease | not) and (.tag_name | startswith("v"))) | .tag_name' <<< "$found"
        page=$((page + 1))
    done | sort -V
}

# The highest v* tag below $1, or nothing.
previous_tag() {
    { git tag --list 'v*'; echo "$1"; } | sort -uV | awk -v tag="$1" '$0 == tag { print prev; exit } { prev = $0 }'
}

# Lists for the summary, as "#1, #2".
join_refs() {
    if [ $# -gt 0 ]; then
        printf '#%s\n' "$@" | paste -sd ',' - | sed 's/,/, /g'
    fi
}

milestone_for() {
    local tag="$1" release published_at release_url
    if [[ "$tag" != v* ]]; then
        say "Skipped $tag: the tag doesn't start with v."
        return
    fi
    release=$(gh api "repos/$REPO/releases/tags/$tag" 2> /dev/null || true)
    if [ -z "$release" ] || [ "$(jq -r '.draft or .prerelease' <<< "$release")" = "true" ]; then
        say "Skipped $tag: no published release (a draft or prerelease doesn't count)."
        return
    fi
    if ! git rev-parse -q --verify "refs/tags/$tag" > /dev/null; then
        echo "::error::Tag $tag is not in this checkout (it needs full history and tags)."
        return 1
    fi
    published_at=$(jq -r '.published_at' <<< "$release")
    release_url=$(jq -r '.html_url' <<< "$release")

    local previous range commits count
    previous=$(previous_tag "$tag")
    if [ -n "$previous" ]; then
        range="$previous..$tag"
    else
        range="$tag"
    fi
    commits=$(git rev-list --max-count="$MAX_COMMITS" "$range")
    count=$(git rev-list --count "$range")
    if [ "$count" -gt "$MAX_COMMITS" ]; then
        echo "::warning::$count commits in $range: only the newest $MAX_COMMITS are checked."
    fi

    local prs pr_numbers=() issue_numbers=() parent_numbers=() skipped=() number issue reason
    prs=$(merged_prs "$BASE_BRANCH" <<< "$commits")
    mapfile -t pr_numbers < <(jq -r '.[].number' <<< "$prs")
    declare -A seen=()
    for number in "${pr_numbers[@]}"; do
        seen[$number]=1
    done

    # Issues the pull requests close, only when closed as completed.
    local pr
    while IFS= read -r pr; do
        for number in $(closed_issues "$pr"); do
            if [ -n "${seen[$number]+set}" ]; then
                continue
            fi
            seen[$number]=1
            issue=$(issue_json "$number")
            if jq -e '.pull_request' <<< "$issue" > /dev/null; then
                skipped+=("#$number (a pull request, not an issue)")
                continue
            fi
            if [ "$(jq -r '.state' <<< "$issue")" != "closed" ]; then
                skipped+=("#$number (still open)")
                continue
            fi
            reason=$(jq -r '.state_reason // "completed"' <<< "$issue")
            if [ "$reason" != "completed" ]; then
                skipped+=("#$number (closed as $reason)")
                continue
            fi
            issue_numbers+=("$number")
        done
    done < <(jq -c '.[]' <<< "$prs")

    # Parents whose sub-issues are all closed as completed, walking up.
    local parent_url parent subs
    for number in "${issue_numbers[@]}"; do
        while :; do
            parent_url=$(jq -r '.parent_issue_url // ""' <<< "$(issue_json "$number")")
            if [ -z "$parent_url" ]; then
                break
            fi
            parent="${parent_url##*/}"
            subs=$(sub_issues "$parent")
            if [ "$(jq '[.[] | select(.state != "closed" or ((.state_reason // "completed") != "completed"))] | length' <<< "$subs")" -ne 0 ]; then
                break
            fi
            if [ -z "${seen[$parent]+set}" ]; then
                seen[$parent]=1
                parent_numbers+=("$parent")
            fi
            number="$parent"
        done
    done

    # What goes on the milestone, and what stays where it is.
    local milestone number_state milestone_number="" milestone_state="" current
    local to_add=() already=() elsewhere=()
    number_state=$(find_milestone "$tag")
    if [ -n "$number_state" ]; then
        milestone_number="${number_state% *}"
        milestone_state="${number_state#* }"
    fi
    for number in "${pr_numbers[@]}" "${issue_numbers[@]}" "${parent_numbers[@]}"; do
        current="${GIVEN[$number]:-}"
        if [ -z "$current" ]; then
            current=$(jq -r '.milestone.title // ""' <<< "$(issue_json "$number")")
        fi
        if [ -z "$current" ]; then
            to_add+=("$number")
        elif [ "$current" = "$tag" ]; then
            already+=("$number")
        else
            elsewhere+=("#$number ($current)")
        fi
    done

    say ""
    say "### $tag"
    say ""
    say "Range ${previous:-start}..$tag: ${#pr_numbers[@]} pull request(s), ${#issue_numbers[@]} issue(s), ${#parent_numbers[@]} parent(s)."
    if [ "${#parent_numbers[@]}" -gt 0 ]; then
        say "- Parents: $(join_refs "${parent_numbers[@]}")"
    fi
    if [ "${#to_add[@]}" -gt 0 ]; then
        say "- Added: $(join_refs "${to_add[@]}")"
    fi
    if [ "${#already[@]}" -gt 0 ]; then
        say "- Already on it: ${#already[@]}"
    fi
    if [ "${#elsewhere[@]}" -gt 0 ]; then
        say "- Kept on an earlier milestone: ${elsewhere[*]}"
    fi
    if [ "${#skipped[@]}" -gt 0 ]; then
        say "- Skipped: ${skipped[*]}"
    fi

    local description due_on
    description="Shipped in $tag: $release_url"
    due_on="${published_at%%T*}T12:00:00Z"

    if [ -z "$milestone_number" ]; then
        if [ "$DRY_RUN" = "true" ]; then
            echo "  [dry run] create milestone $tag"
            milestone_number="NEW"
        else
            milestone_number=$(gh api -X POST "repos/$REPO/milestones" -f title="$tag" \
                -f description="$description" -f due_on="$due_on" --jq '.number')
        fi
        milestone_state="open"
        say "- Created the milestone."
    elif [ "$milestone_state" = "closed" ] && [ "${#to_add[@]}" -gt 0 ]; then
        change -X PATCH "repos/$REPO/milestones/$milestone_number" -f state=open
        milestone_state="open"
    fi

    for number in "${to_add[@]}"; do
        change -X PATCH "repos/$REPO/issues/$number" -F milestone="$milestone_number"
        GIVEN[$number]="$tag"
    done

    milestone="{}"
    if [ "$milestone_number" != "NEW" ]; then
        milestone=$(gh api "repos/$REPO/milestones/$milestone_number")
    fi
    if [ "$milestone_state" != "closed" ] \
        || [ "$(jq -r '.description // ""' <<< "$milestone")" != "$description" ]; then
        change -X PATCH "repos/$REPO/milestones/$milestone_number" -f state=closed \
            -f description="$description" -f due_on="$due_on"
        say "- Closed the milestone, linked to the release."
    elif [ "${#to_add[@]}" -eq 0 ]; then
        say "- Nothing to change."
    fi
}

if [ "$DRY_RUN" = "true" ]; then
    say "Dry run: nothing is changed."
fi
if [ -n "${1:-}" ]; then
    milestone_for "$1"
else
    mapfile -t tags < <(published_tags)
    if [ "${#tags[@]}" -eq 0 ]; then
        say "No published v* release."
    fi
    for tag in "${tags[@]}"; do
        milestone_for "$tag"
    done
fi

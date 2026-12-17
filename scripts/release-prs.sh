#!/bin/bash
# Shared by scripts/draft-release.sh and scripts/release-milestone.sh, so the draft
# release notes and the release milestone always pick the same pull requests and
# the same closed issues. Source it; the functions need REPO (owner/name) and gh.

# Sub-issues of an issue (a parent has at most 100), or [] for none.
sub_issues() {
    gh api "repos/$REPO/issues/$1/sub_issues?per_page=100"
}

# Issue numbers a pull request body closes ("Closes #12", "fixes #3", "Resolved: #7").
closed_issues() {
    jq -r '(.body // "")
        | [scan("\\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\\b:?\\s+#([0-9]+)"; "i") | .[0]]
        | unique_by(tonumber) | sort_by(tonumber) | .[]' <<< "$1"
}

# merged_prs <base branch> < commits (one sha per line)
# Prints a JSON array of the pull requests merged into <base branch> behind those
# commits, oldest first: [{number, title, body, merged_at, author, author_type, risk}].
# author is the pull request author's login; author_type is "User" or "Bot"; risk is
# its risk:* label without the prefix (the highest one), or "" without a label.
merged_prs() {
    local base="$1" prs="[]" sha found shas
    mapfile -t shas
    for sha in "${shas[@]}"; do
        if [ -z "$sha" ]; then
            continue
        fi
        found=$(gh api "repos/$REPO/commits/$sha/pulls" | jq --arg base "$base" \
            '[.[] | select(.merged_at != null and .base.ref == $base) | {number, title, body, merged_at, author: (.user.login // ""), author_type: (.user.type // ""),
                risk: ([.labels[].name] as $labels | [("high", "medium", "low") | select("risk:" + . | IN($labels[]))] | first // "")}]')
        prs=$(jq -s 'add' <(echo "$prs") <(echo "$found"))
    done
    jq 'unique_by(.number) | sort_by(.merged_at, .number)' <<< "$prs"
}

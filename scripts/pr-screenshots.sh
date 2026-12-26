#!/bin/bash
# Show the pictures from .github/workflows/pr-screenshots.yml in the pull request
# (.github/workflows/pr-screenshots-comment.yml).
#
#   pr-screenshots.sh post
#     Finds the open pull request for HEAD_REPO_OWNER:HEAD_BRANCH at HEAD_SHA, puts the
#     pictures of run RUN_ID on the ci-screenshots branch under pr-<number>/<short sha>/
#     (instead of that pull request's older ones) and keeps one comment up to date.
#
#   pr-screenshots.sh remove <pull request number>
#     Deletes that pull request's folder from the branch.
#
#   pr-screenshots.sh squash
#     Rewrites the branch to one commit with only the folders of open pull requests, so
#     old pictures leave the repository.
#
#   pr-screenshots.sh check
#     Checks the filter, the comment and the branch steps against fixed cases, with no
#     GitHub calls.
#
# The artifact comes from a job that ran the pull request's code, so nothing in it is
# trusted: only names, ids and sizes that match a fixed pattern are used, and none of its
# text reaches the comment. Only ever writes to the ci-screenshots branch.
#
# Env: GH_TOKEN, REPO (owner/name); for post also HEAD_REPO_OWNER, HEAD_BRANCH, HEAD_SHA, RUN_ID.
set -euo pipefail
export LC_ALL=C

BRANCH="ci-screenshots"
MARKER="<!-- pr-screenshots -->"
# 8 screens, phone and wide; for each a before, an after and a full page.
MAX_ROWS=16
MAX_BYTES=$((2 * 1024 * 1024))

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# Prints the usable rows of $1/changes.json as "id size status before after full", "-" for
# a picture that is missing or not acceptable.
rows() {
    local dir="$1" id size status before after full name
    jq -r --argjson max "$MAX_ROWS" '
        def picture($entry; $kind): if type == "string"
            and test("^[a-z0-9-]+\\.(phone|wide)(\\.crop)?\\.(before|after)\\.png$")
            and startswith("\($entry.id).\($entry.size).") and endswith(".\($kind).png") then . else "-" end;
        [.screens[]? | objects
            | select((.id | type == "string" and test("^[a-z0-9-]{1,60}$"))
                and (.size | IN("phone", "wide")) and (.status | IN("changed", "new", "same", "failed")))]
        | .[:$max][] | . as $e
        | [.id, .size, .status, (.before | picture($e; "before")), (.after | picture($e; "after")), (.full | picture($e; "after"))]
        | join(" ")' "$dir/changes.json" \
        | while read -r id size status before after full; do
            for name in before after full; do
                if [ "${!name}" != "-" ] && ! is_png "$dir/${!name}"; then
                    echo "Skipped ${!name}: missing, too large or not a PNG." >&2
                    printf -v "$name" '%s' "-"
                fi
            done
            echo "$id $size $status $before $after $full"
        done
}

is_png() {
    [ -f "$1" ] && [ ! -L "$1" ] && [ "$(wc -c < "$1")" -le "$MAX_BYTES" ] \
        && [ "$(head -c 8 "$1" | od -An -tx1 | tr -d ' \n')" = "89504e470d0a1a0a" ]
}

# The comment. $1: the folder's URL, $2: the commit. stdin: rows.
comment() {
    local url="$1" sha="$2" id size status before after full width last="" shown="" same="" failed=""
    # One cell: the picture, linked to the full page or to itself.
    cell() {
        if [ "$1" = "-" ]; then
            printf -- '-'
        else
            printf '<a href="%s/%s"><img src="%s/%s" width="%s" alt="%s"></a>' "$url" "$2" "$url" "$1" "$width" "$3"
        fi
    }
    while read -r id size status before after full; do
        case "$status" in
            same) same+="${same:+, }$id ($size)"; continue ;;
            failed) failed+="${failed:+, }$id ($size)"; continue ;;
        esac
        if [ "$id" != "$last" ]; then
            shown+=$'\n\n'"**$id**"$'\n\n'"| | Before | After |"$'\n'"|---|---|---|"
            last="$id"
        fi
        width=$([ "$size" = "phone" ] && echo 260 || echo 420)
        if [ "$status" = "new" ]; then
            before="-"
        fi
        if [ "$full" = "-" ]; then
            full="$after"
        fi
        shown+=$'\n'"| $size$([ "$status" = "new" ] && echo ', new' || true) | $(cell "$before" "$before" "$id $size before") | $(cell "$after" "$full" "$id $size after") |"
    done
    echo "$MARKER"
    if [ -n "$shown" ]; then
        echo "Screens that look different at \`${sha:0:7}\`. Click a picture to see it whole.$shown"
    elif [ -n "$same" ]; then
        echo "No screen looks different at \`${sha:0:7}\`."
    elif [ -z "$failed" ]; then
        echo "No screen in \`frontend/tests/screens/screens.ts\` matches this pull request's files at \`${sha:0:7}\`. Add \`Screens: <ids>\` to the description and push to pick some."
    else
        echo "No screen could be captured at \`${sha:0:7}\`."
    fi
    if [ -n "$failed" ]; then
        printf '\nCould not be captured: %s. The PR screenshots run has the errors.\n' "$failed"
    fi
    if [ -n "$same" ]; then
        printf '\nSame as before: %s.\n' "$same"
    fi
}

# Checks the branch out into $work/branch; an empty repository when it does not exist.
checkout_branch() {
    rm -rf "$work/branch"
    git init -q "$work/branch"
    git -C "$work/branch" remote add origin "${REMOTE:-https://github.com/$REPO.git}"
    git -C "$work/branch" config user.name "github-actions[bot]"
    git -C "$work/branch" config user.email "41898282+github-actions[bot]@users.noreply.github.com"
    if [ -n "$(git -C "$work/branch" ls-remote --heads origin "refs/heads/$BRANCH")" ]; then
        git -C "$work/branch" fetch -q --depth 1 origin "refs/heads/$BRANCH"
        git -C "$work/branch" checkout -q -B "$BRANCH" FETCH_HEAD
    else
        git -C "$work/branch" checkout -q --orphan "$BRANCH"
        echo "Pictures for the PR screenshots comments. Written by scripts/pr-screenshots.sh; rewritten every week." > "$work/branch/README.md"
    fi
}

# Replaces folder pr-$1 with $2 (nothing: only deletes it). Other runs may push at the
# same time, each to its own folder, so start over from the new branch when refused.
replace_folder() {
    local try
    for try in 1 2 3 4 5; do
        checkout_branch
        rm -rf "$work/branch/pr-$1"
        if [ -n "$2" ]; then
            cp -R "$2" "$work/branch/pr-$1"
        fi
        git -C "$work/branch" add -A
        if git -C "$work/branch" diff --cached --quiet; then
            return
        fi
        git -C "$work/branch" commit -q -m "Pictures of pull request $1"
        if git -C "$work/branch" push -q origin "$BRANCH:refs/heads/$BRANCH"; then
            return
        fi
        echo "Push refused (try $try)." >&2
        sleep "$try"
    done
    return 1
}

post() {
    : "${REPO:?REPO is required}" "${HEAD_REPO_OWNER:?HEAD_REPO_OWNER is required}" "${RUN_ID:?RUN_ID is required}"
    : "${HEAD_BRANCH:?HEAD_BRANCH is required}" "${HEAD_SHA:?HEAD_SHA is required}"
    local pr short id size status before after full name body comment
    # workflow_run lists no pull requests for forks, so look it up by its branch.
    pr=$(gh api -X GET "repos/$REPO/pulls" -f state=open -f "head=$HEAD_REPO_OWNER:$HEAD_BRANCH" \
        | jq --arg sha "$HEAD_SHA" 'map(select(.head.sha == $sha)) | first.number // empty')
    if [ -z "$pr" ]; then
        echo "No open pull request at $HEAD_SHA: closed, or a newer commit has its own run."
        return
    fi

    gh run download "$RUN_ID" --repo "$REPO" --name pr-screenshots --dir "$work/in"
    if ! jq -e --arg sha "$HEAD_SHA" '.headSha == $sha' "$work/in/pr.json" > /dev/null; then
        echo "The pictures are not of $HEAD_SHA." >&2
        return 1
    fi
    rows "$work/in" > "$work/rows"

    short="${HEAD_SHA:0:7}"
    mkdir -p "$work/out/$short"
    while read -r id size status before after full; do
        for name in "$before" "$after" "$full"; do
            if [ "$name" != "-" ]; then
                cp "$work/in/$name" "$work/out/$short/$name"
            fi
        done
    done < "$work/rows"
    replace_folder "$pr" "$work/out"

    body=$(comment "https://github.com/$REPO/raw/$BRANCH/pr-$pr/$short" "$HEAD_SHA" < "$work/rows")
    comment=$(gh api --paginate "repos/$REPO/issues/$pr/comments?per_page=100" \
        | jq -rs --arg marker "$MARKER" 'add // []
            | map(select(.user.login == "github-actions[bot]" and (.body | startswith($marker)))) | first.id // ""')
    if [ -n "$comment" ]; then
        gh api -X PATCH "repos/$REPO/issues/comments/$comment" -f "body=$body" --silent
    else
        gh api "repos/$REPO/issues/$pr/comments" -f "body=$body" --silent
    fi
    echo "#$pr: commented."
}

remove() {
    if [[ ! "$1" =~ ^[0-9]+$ ]]; then
        echo "Not a pull request number: $1" >&2
        return 1
    fi
    if [ -n "$(git ls-remote --heads "${REMOTE:-https://github.com/$REPO.git}" "refs/heads/$BRANCH")" ]; then
        replace_folder "$1" ""
    fi
}

# stdin: the numbers of the open pull requests, one per line.
squash() {
    local open folder old
    open=$(cat)
    checkout_branch
    if ! old=$(git -C "$work/branch" rev-parse -q --verify HEAD); then
        echo "No $BRANCH branch yet."
        return
    fi
    for folder in "$work/branch"/pr-*; do
        if [ -d "$folder" ] && ! grep -qx "${folder##*/pr-}" <<< "$open"; then
            rm -rf "$folder"
        fi
    done
    git -C "$work/branch" checkout -q --orphan squashed
    git -C "$work/branch" add -A
    git -C "$work/branch" commit -q -m "Pictures of open pull requests"
    # Refused when a run pushed in between; next week's run tries again.
    git -C "$work/branch" push -q --force-with-lease="refs/heads/$BRANCH:$old" origin "squashed:refs/heads/$BRANCH"
}

# expect <what> <wanted> <got>
expect() {
    if [ "$2" = "$3" ]; then
        echo "ok: $1"
    else
        printf 'FAIL: %s\n  wanted: %s\n  got:    %s\n' "$1" "$2" "$3"
        failed=1
    fi
}

check() {
    failed=0
    local in="$work/in" png='\x89PNG\r\n\x1a\nrest' name text
    mkdir -p "$in"
    for name in home.phone.crop.before home.phone.crop.after home.phone.after car.wide.after big.phone.after; do
        printf "$png" > "$in/$name.png"
    done
    head -c "$MAX_BYTES" /dev/zero >> "$in/big.phone.after.png"
    echo "<svg/>" > "$in/fake.phone.after.png"
    ln -s /etc/hosts "$in/link.phone.after.png"
    cat > "$in/changes.json" <<'JSON'
{"screens": [
  {"id": "home", "title": "[x](http://evil)", "size": "phone", "status": "changed", "before": "home.phone.crop.before.png", "after": "home.phone.crop.after.png", "full": "home.phone.after.png"},
  {"id": "car", "size": "wide", "status": "new", "after": "car.wide.after.png"},
  {"id": "play", "size": "phone", "status": "same"},
  {"id": "recap", "size": "phone", "status": "failed", "error": "@erikzaadi <b>"},
  {"id": "big", "size": "phone", "status": "new", "after": "big.phone.after.png"},
  {"id": "fake", "size": "phone", "status": "new", "after": "fake.phone.after.png"},
  {"id": "link", "size": "phone", "status": "new", "after": "link.phone.after.png"},
  {"id": "up", "size": "phone", "status": "new", "after": "../../up.phone.after.png"},
  {"id": "swap", "size": "phone", "status": "changed", "before": "home.phone.after.png", "after": "home.phone.after.png"},
  {"id": "Bad id", "size": "phone", "status": "same"},
  {"id": "home\nx", "size": "phone", "status": "same"},
  {"id": "home", "size": "huge", "status": "same"},
  {"id": "home", "size": "wide", "status": "`rm`"},
  {"id": 7, "size": "wide", "status": "same"},
  "text"
]}
JSON
    rows "$in" > "$work/rows" 2> /dev/null
    expect "only acceptable rows and pictures" "home phone changed home.phone.crop.before.png home.phone.crop.after.png home.phone.after.png
car wide new - car.wide.after.png -
play phone same - - -
recap phone failed - - -
big phone new - - -
fake phone new - - -
link phone new - - -
up phone new - - -
swap phone changed - - -" "$(cat "$work/rows")"

    text=$(head -n 4 "$work/rows" | comment "https://x/pr-1/abc" abcdef1234)
    expect "comment" "$MARKER
Screens that look different at \`abcdef1\`. Click a picture to see it whole.

**home**

| | Before | After |
|---|---|---|
| phone | <a href=\"https://x/pr-1/abc/home.phone.crop.before.png\"><img src=\"https://x/pr-1/abc/home.phone.crop.before.png\" width=\"260\" alt=\"home phone before\"></a> | <a href=\"https://x/pr-1/abc/home.phone.after.png\"><img src=\"https://x/pr-1/abc/home.phone.crop.after.png\" width=\"260\" alt=\"home phone after\"></a> |

**car**

| | Before | After |
|---|---|---|
| wide, new | - | <a href=\"https://x/pr-1/abc/car.wide.after.png\"><img src=\"https://x/pr-1/abc/car.wide.after.png\" width=\"420\" alt=\"car wide after\"></a> |

Could not be captured: recap (phone). The PR screenshots run has the errors.

Same as before: play (phone)." "$text"
    expect "comment with nothing changed" "No screen looks different at \`abcdef1\`." \
        "$(echo 'play phone same - - -' | comment u abcdef1234 | sed -n 2p)"
    expect "comment without screens" "No screen in" "$(comment u abcdef1234 < /dev/null | sed -n 2p | cut -c1-12)"
    jq -n '{screens: [range(100) | {id: "s\(.)", size: "phone", status: "same"}]}' > "$in/changes.json"
    expect "at most $MAX_ROWS rows" "$MAX_ROWS" "$(rows "$in" | wc -l | tr -d ' ')"

    # The branch steps, on a repository on disk.
    REMOTE="$work/remote.git"
    git init -q --bare "$REMOTE"
    files() { git -C "$REMOTE" ls-tree -r --name-only "$BRANCH" | paste -sd ' ' -; }
    remove 1
    expect "remove without a branch" "" "$(git -C "$REMOTE" branch --list)"
    mkdir -p "$work/a/aaa" "$work/b/bbb"
    touch "$work/a/aaa/a.png" "$work/b/bbb/b.png"
    replace_folder 1 "$work/a"
    replace_folder 12 "$work/a"
    replace_folder 1 "$work/b"
    expect "a push replaces its own folder" "README.md pr-1/bbb/b.png pr-12/aaa/a.png" "$(files)"
    replace_folder 3 "$work/a"
    squash <<< $'12\n40'
    expect "squash keeps open pull requests" "README.md pr-12/aaa/a.png" "$(files)"
    expect "squash leaves one commit" "1" "$(git -C "$REMOTE" rev-list --count "$BRANCH")"
    remove 12
    expect "remove" "README.md" "$(files)"
    return "$failed"
}

case "${1:-}" in
    post) post ;;
    remove) remove "${2:-}" ;;
    squash) gh api --paginate "repos/$REPO/pulls?state=open&per_page=100" --jq '.[].number' > "$work/open" && squash < "$work/open" ;;
    check) check ;;
    *)
        echo "Usage: $0 post|remove <number>|squash|check" >&2
        exit 1
        ;;
esac

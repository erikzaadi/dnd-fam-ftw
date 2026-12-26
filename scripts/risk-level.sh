#!/bin/bash
# Work out how risky a pull request is from its changed files and diff.
#
#   risk-level.sh level <files> [<diff>]
#     <files> has one changed path per line (for a rename: the old and the new path).
#     <diff> is the unified git diff; "-" or nothing reads it from stdin.
#     Prints level=low|medium|high, then one reason= line per rule that fired.
#
#   risk-level.sh check
#     Runs the rules against fixed cases, with no GitHub calls. Exits non-zero
#     when a case gives the wrong answer.
#
# Only reads text: nothing from the pull request is ever run.
set -euo pipefail
# Byte-wise matching, so odd characters in a diff can't make awk or grep fail.
export LC_ALL=C

# Documentation and tests, also left out of DIFF_RULES: they can't change the running app.
DOCS='^(docs|integrations)/|\.md$'
TESTS='\.test\.tsx?$|^(backend/src|frontend)/tests/'

# "level path-regex reason". The first match wins for each file, so the high rules
# come first: a test of sign-in or realms is a guard, and counts as high too.
PATH_RULES=(
    "high ^backend/src/persistence/ database and migrations"
    "high ^backend/src/(realms|oauth)/ realms and OAuth"
    "high ^backend/src/(services|routes|repositories|middleware|mcp)/(auth|emailAuth|signup|account|accessToken|browserPost|device|invite|mcpAccess|namespace|oauth|realmAdmin|sessionParam|user) sign-in, accounts and realm access"
    "high ^backend/src/lib/email\. sign-in, accounts and realm access"
    "high ^backend/src/(.*/)?(usage|paidWork|paidRoutes|kofi|webhook|limitRequest) usage limits and paid work"
    "high ^backend/src/mcp/admission usage limits and paid work"
    "high (^|/)package(-lock)?\.json$ dependencies and npm scripts"
    "high ^(\.github|deploy|scripts/deploy|terraform)/ workflows, deploy and infrastructure"
    "high ^scripts/(risk-level|label-risk)\.sh$ the risk rules themselves"
    "high ^scripts/pr-screenshots\.sh$ runs with a write token on untrusted files"
    "low $DOCS documentation"
    "low $TESTS tests"
    "low ^frontend/(src|public)/ frontend"
    "low ^backend/src/lib/(devLog|logTimestamps|overusedPhrases|textUtils)\.ts$ pure helpers"
    "medium ^backend/src/providers/ai/ AI prompts and providers"
    "medium ^(backend|packages/shared)/ backend and shared code"
    "medium . a path with no rule of its own"
)

# "level line-regex reason", matched without case against every added or removed line.
DIFF_RULES=(
    "high create[[:space:]]+table|add[[:space:]]+column a database table or column"
    "medium max_?((completion|output)_?)?tokens a token limit"
    "medium (^|[^a-z_])model[\"']?:|openai_[a-z_]*model|[\"'=]gpt-[0-9] an AI model"
    "medium create(chat|openai)client|new[[:space:]]+openai|\.(completions|responses|speech|images)\.(create|generate|edit) an AI call"
)

# More changed lines than this moves the level up one.
MAX_LINES=300

rank() {
    case "$1" in
        low) echo 0 ;;
        medium) echo 1 ;;
        high) echo 2 ;;
    esac
}

# Reads a git diff; prints the number of changed lines, then the changed lines of
# everything but docs and tests. Counts through each hunk by its header, so a
# changed line that looks like a file header is still read as a changed line.
changed_lines() {
    SKIP="$DOCS|$TESTS" awk '
        old > 0 || new > 0 {
            sign = substr($0, 1, 1)
            if (sign == "\\") { next }
            if (sign != "+") { old-- }
            if (sign != "-") { new-- }
            if (sign == "+" || sign == "-") {
                count++
                if (path !~ ENVIRON["SKIP"]) { kept[++k] = substr($0, 2) }
            }
            next
        }
        /^diff --git / { path = "" }
        /^--- a\// || /^\+\+\+ b\// { path = substr($0, 7); sub(/\t$/, "", path) }
        /^@@ / {
            split($2, o, ","); split($3, n, ",")
            old = ($2 ~ /,/) ? o[2] + 0 : 1
            new = ($3 ~ /,/) ? n[2] + 0 : 1
        }
        END { print count + 0; for (i = 1; i <= k; i++) { print kept[i] } }
    '
}

# level <files> [<diff>]
level() {
    local files="$1" diff="${2:--}" changed lines file rule i level regex reason top=0 more
    local -a counts=() firsts=() reasons=()

    while IFS= read -r file || [ -n "$file" ]; do
        if [ -z "$file" ]; then
            continue
        fi
        for i in "${!PATH_RULES[@]}"; do
            read -r level regex reason <<< "${PATH_RULES[$i]}"
            if [[ "$file" =~ $regex ]]; then
                counts[i]=$((${counts[i]:-0} + 1))
                firsts[i]="${firsts[i]:-$file}"
                break
            fi
        done
    done < "$files"
    if [ "${#counts[@]}" -eq 0 ]; then
        echo "No changed files in $files" >&2
        return 1
    fi
    for i in "${!counts[@]}"; do
        read -r level regex reason <<< "${PATH_RULES[$i]}"
        more=""
        if [ "${counts[i]}" -gt 1 ]; then
            more=" and $((counts[i] - 1)) more"
        fi
        # The path is the author's text and ends up in a comment, so keep plain characters only.
        reasons+=("$level: $reason (\`$(tr -cd 'A-Za-z0-9._/+-' <<< "${firsts[i]}")\`$more)")
        if [ "$(rank "$level")" -gt "$top" ]; then
            top=$(rank "$level")
        fi
    done

    changed=$(cat -- "$diff" | changed_lines)
    lines="${changed%%$'\n'*}"
    for rule in "${DIFF_RULES[@]}"; do
        # The reason is the text after the regex, which holds no spaces.
        read -r level regex reason <<< "$rule"
        if grep -Eiq -- "$regex" <<< "$changed"; then
            reasons+=("$level: the diff touches $reason")
            if [ "$(rank "$level")" -gt "$top" ]; then
                top=$(rank "$level")
            fi
        fi
    done
    if [ "$lines" -gt "$MAX_LINES" ]; then
        reasons+=("up one level: $lines changed lines, more than $MAX_LINES")
        top=$((top < 2 ? top + 1 : 2))
    fi

    case "$top" in
        0) echo "level=low" ;;
        1) echo "level=medium" ;;
        2) echo "level=high" ;;
    esac
    printf 'reason=%s\n' "${reasons[@]}"
}

# expect <level> <reason text> <path> <line> [<times>]: one added line, repeated.
expect() {
    local want="$1" text="$2" path="$3" line="$4" times="${5:-1}" got i
    got=$(level <(echo "$path") <(
        printf 'diff --git a/%s b/%s\n--- a/%s\n+++ b/%s\n@@ -1,0 +1,%s @@\n' "$path" "$path" "$path" "$path" "$times"
        for ((i = 0; i < times; i++)); do
            printf '+%s\n' "$line"
        done
    ))
    if [ "${got%%$'\n'*}" = "level=$want" ] && [[ "$got" == *"$text"* ]]; then
        echo "ok: $path ($want, $text)"
    else
        printf 'FAIL: %s should be %s for "%s", got:\n%s\n' "$path" "$want" "$text" "$got"
        failed=1
    fi
}

check() {
    failed=0
    local page=frontend/src/pages/Home.tsx service=backend/src/services/gameEngine.ts
    expect low "frontend" "$page" "<p>Hello</p>"
    expect medium "400 changed lines" "$page" "<p>Hello</p>" 400
    expect low "frontend" "$page" "<p>Hello</p>" 300
    expect high "database" backend/src/persistence/migrations.ts "db.exec(sql)"
    expect high "workflows" .github/workflows/test.yml "name: Test"
    expect high "write token" scripts/pr-screenshots.sh "echo hi"
    expect high "dependencies" frontend/package.json '"react": "^19"'
    expect high "sign-in" backend/src/services/authService.ts "return true;"
    expect high "usage limits" backend/src/services/paidWorkAdmission.ts "return true;"
    expect high "usage limits" backend/src/lib/usageContext.ts "return true;"
    expect medium "AI prompts" backend/src/providers/ai/narration/agentPrompts.ts "Be kind."
    expect medium "backend" "$service" "return 1;"
    expect medium "backend" backend/src/services/realmOriginStoryService.ts "return 1;"
    expect high "up one level" "$service" "return 1;" 301
    expect high "table or column" "$service" "CREATE TABLE IF NOT EXISTS x (id TEXT)"
    expect high "table or column" "$service" "ALTER TABLE x ADD  COLUMN y TEXT"
    expect medium "token limit" "$service" "max_completion_tokens: 900,"
    expect medium "AI model" "$page" "model: 'other',"
    expect medium "AI call" "$page" "createChatClientForTier('preview')"
    expect low "documentation" docs/architecture.md "CREATE TABLE is explained here"
    expect low "tests" backend/src/services/gameEngine.test.ts "CREATE TABLE x (id TEXT)"
    expect medium "no rule" .nvmrc "24"
    # An added line that looks like a file header doesn't hide the lines after it.
    expect high "table or column" "$service" $'++ b/README.md\n+CREATE TABLE x (id TEXT)' 2
    return "$failed"
}

case "${1:-}" in
    level) level "${2:?Usage: $0 level <files> [<diff>]}" "${3:--}" ;;
    check) check ;;
    *)
        echo "Usage: $0 level <files> [<diff>] | check" >&2
        exit 1
        ;;
esac

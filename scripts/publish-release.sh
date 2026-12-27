#!/bin/bash
# Usage: publish-release.sh
# Publishes the newest draft GitHub Release (kept by scripts/draft-release.sh) after
# showing it and asking (y/n, or e to edit the notes first, in $EDITOR or vim).
# Publishing creates its v* tag on main, which starts deploy.yml: this deploys to production. Run it locally with your own gh login.
set -euo pipefail

TAG=$(gh release list --limit 100 --json tagName,isDraft,createdAt \
    --jq 'map(select(.isDraft and (.tagName | startswith("v")))) | sort_by(.createdAt) | last | .tagName // ""')
if [ -z "$TAG" ]; then
    echo "No draft release is waiting." >&2
    exit 1
fi

# While release-draft.yml runs, the draft may still miss the last merged pull requests.
RUNNING=$(gh run list --workflow release-draft.yml --limit 20 --json status,event \
    --jq 'map(select(.status != "completed" and .event != "issues")) | length')
if [ "$RUNNING" -ne 0 ]; then
    echo "Draft $TAG is still being rebuilt (release-draft.yml is running). Try again in a minute." >&2
    exit 1
fi

release_body() {
    gh release view "$TAG" --json body --jq '.body'
}

# Edit the notes in $EDITOR (default vim) and save them to the draft. An editor that
# exits with an error (:cq in vim) discards the edit.
edit_notes() {
    local before file
    before=$(release_body)
    file=$(mktemp)
    printf '%s\n' "$before" > "$file"
    # Unquoted: EDITOR may carry arguments, like "code --wait".
    # shellcheck disable=SC2086
    if ! ${EDITOR:-vim} "$file"; then
        echo "Edit discarded."
        rm -f "$file"
        return
    fi
    if ! grep -q '[^[:space:]]' "$file"; then
        echo "The notes are empty: draft left as it was." >&2
        rm -f "$file"
        return
    fi
    # A pull request merged while the editor was open rebuilds the draft: don't overwrite that.
    if [ "$(release_body)" != "$before" ] || ! gh release edit "$TAG" --notes-file "$file"; then
        echo "Draft $TAG changed meanwhile or could not be saved. Your text is in $file" >&2
        exit 1
    fi
    rm -f "$file"
}

while :; do
    gh release view "$TAG"
    echo
    read -r -p "Publish $TAG and deploy it to production? [y/N/e] (e: edit the notes) " ANSWER
    case "$ANSWER" in
        y | Y | yes) break ;;
        e | E | edit) edit_notes ;;
        *)
            echo "Not published."
            exit 1
            ;;
    esac
done

gh release edit "$TAG" --draft=false
echo "Published $TAG. Follow the deploy with: gh run list --workflow deploy.yml --limit 1"

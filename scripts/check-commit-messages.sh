#!/usr/bin/env bash
# Checks commit messages against this repository's commit rules (below).
#
#   scripts/check-commit-messages.sh origin/main      every commit in origin/main..HEAD (CI)
#   scripts/check-commit-messages.sh --stdin < msg      one message (tests)
#   scripts/check-commit-messages.sh --file .git/COMMIT_EDITMSG   one message (commit-msg hook)
#
# Rules: a Conventional Commits subject (`type(scope): summary`, lowercase start, no final period, at most
# 72 characters), a blank line before any body, body lines at most 72 characters (a line that is only
# over because of a URL is exempt, as in Dependabot's "- [Changelog](https://...)"), and no AI attribution.
# Git's own "Revert ..." and "fixup!"/"squash!" subjects pass: rebase --autosquash folds the last two away
# before merge. In range mode, commits by dependabot[bot] are skipped: dependabot.yml sets their format.
set -euo pipefail

types='feat|fix|refactor|perf|test|docs|build|ci|chore|revert'
max=72

check_one() {
    local id="$1" message="$2" problems=() subject second
    # Git drops comment lines from a message, and with `commit -v` everything
    # from the scissors line down (the diff); do the same for a hook's file.
    message="$(sed '/^# -\{24\} >8 -\{24\}$/,$d' <<<"$message" | grep -v '^#' || true)"
    subject="$(head -n1 <<<"$message")"
    second="$(sed -n 2p <<<"$message")"

    if [[ "$subject" =~ ^(fixup|squash|amend)!\  ]] || [[ "$subject" =~ ^Revert\ \" ]]; then
        :
    elif [[ -z "$subject" ]]; then
        problems+=("the subject is empty")
    elif ! [[ "$subject" =~ ^($types)(\([a-z0-9-]+\))?!?:\ [^[:space:]] ]]; then
        problems+=("the subject isn't \`type(scope): summary\` with one of: ${types//|/, }")
    else
        local summary="${subject#*: }"
        [[ "$summary" =~ ^[A-Z] ]] && problems+=("start the summary with a lowercase letter")
        [[ "$summary" =~ \.$ ]] && problems+=("leave out the final period")
    fi
    [[ ${#subject} -gt $max ]] && problems+=("the subject is ${#subject} characters; $max at most")

    if [[ -n "$second" ]]; then
        problems+=("put a blank line between the subject and the body")
    fi

    local line
    while IFS= read -r line; do
        [[ ${#line} -le $max ]] && continue
        # Over only because of a URL: without its URLs the line fits.
        if [[ "$line" =~ https?:// ]]; then
            local without
            without="$(sed -E 's#https?://[^[:space:])>]+#URL#g' <<<"$line")"
            [[ ${#without} -le $max ]] && continue
        fi
        problems+=("wrap the body at $max characters: \"${line:0:40}...\"")
        break
    done < <(tail -n +3 <<<"$message")

    if grep -qiE '^co-authored-by:.*(claude|anthropic|copilot|chatgpt|openai|gpt)|generated (with|by) (claude|ai|chatgpt|copilot)' <<<"$message"; then
        problems+=("remove the AI attribution")
    fi

    if [[ ${#problems[@]} -gt 0 ]]; then
        echo "$id: $subject"
        printf '  - %s\n' "${problems[@]}"
        return 1
    fi
}

case "${1:-}" in
    --stdin)
        check_one "message" "$(cat)"
        ;;
    --file)
        check_one "message" "$(cat "${2:?Usage: $0 --file PATH}")"
        ;;
    "")
        echo "Usage: $0 BASE | --stdin | --file PATH" >&2
        exit 2
        ;;
    *)
        base="$1"
        failed=0
        count=0
        skipped=0
        while read -r sha; do
            if [[ "$(git log -1 --format=%an "$sha")" == "dependabot[bot]" ]]; then
                skipped=$((skipped + 1))
                continue
            fi
            count=$((count + 1))
            check_one "${sha:0:7}" "$(git log -1 --format=%B "$sha")" || failed=$((failed + 1))
        done < <(git rev-list --no-merges --reverse "$base..HEAD")
        [[ "$skipped" -gt 0 ]] && echo "Skipped $skipped commit(s) by dependabot[bot]."
        if [[ "$failed" -gt 0 ]]; then
            echo "$failed of $count commit message(s) need fixing. Reword them with git rebase -i $base."
            exit 1
        fi
        echo "All $count commit message(s) follow the convention."
        ;;
esac

#!/usr/bin/env bash
# Posts the drafted comments to the upstream community repo, one confirmation
# per issue. Review each draft in this folder before running.
#
# Requires an authenticated `gh` CLI.
set -euo pipefail

REPO="supabase-community/sentry-integration-js"
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

post() {
  local num="$1" file="$2"
  read -r -p "Post comment to issue #${num} (${file})? [y/N] " answer || exit 0
  case "$answer" in
    y | Y)
      gh issue comment "$num" -R "$REPO" --body-file "$DIR/$file" \
        && echo "  posted to #${num}" ;;
    *)
      echo "  skipped #${num}" ;;
  esac
}

echo "Upstream repo: ${REPO}"
echo "Review drafts: docs/upstream-comments/"
echo

post 18 issue-18.md
post 2 issue-2.md
post 3 issue-3.md
post 5 issue-5.md

echo "Done."

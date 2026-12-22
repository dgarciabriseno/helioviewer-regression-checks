#!/usr/bin/env bash
# Opens an issue in this repo with the given title, or comments on the open issue whose title
# matches exactly, so repeated failures accumulate on one issue instead of opening duplicates.
#
# Usage: scripts/file-issue.sh <title> <body-file>
# Required env: GH_TOKEN, GITHUB_REPOSITORY
set -euo pipefail

if [ "$#" -ne 2 ]; then
  echo "Usage: $0 <title> <body-file>" >&2
  exit 2
fi

TITLE="$1"
BODY_FILE="$2"
ISSUE_REPO="$GITHUB_REPOSITORY"

if [ -z "${GH_TOKEN:-}" ]; then
  echo "::error::GH_TOKEN is not set; cannot file the issue."
  exit 1
fi

existing="$(gh issue list --repo "$ISSUE_REPO" --state open --limit 20 \
  --search "\"${TITLE}\" in:title" --json number,title \
  --jq ".[] | select(.title == \"${TITLE}\") | .number" | head -n 1)"

if [ -n "$existing" ]; then
  echo "Commenting on existing issue #${existing} in ${ISSUE_REPO}"
  gh issue comment "$existing" --repo "$ISSUE_REPO" --body-file "$BODY_FILE"
else
  echo "Creating new issue in ${ISSUE_REPO}"
  gh issue create --repo "$ISSUE_REPO" --title "$TITLE" --body-file "$BODY_FILE"
fi

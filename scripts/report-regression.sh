#!/usr/bin/env bash
# Files (or comments on) a GitHub issue in this repo after the visual regression test failed.
#
# If Playwright produced expected/actual/diff images, they are pushed to the orphan
# `regression-images` branch of this repo and embedded in the issue. Otherwise the issue
# reports that the test errored, with an excerpt of the test output.
#
# Required env: GH_TOKEN, GITHUB_REPOSITORY, GITHUB_SERVER_URL, GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT
# Optional env: ARTIFACT_URL, TEST_OUTPUT (default: test-output.txt),
#               LOAD_URL (default: the URL in tests/moving-container.spec.ts)
set -euo pipefail

LOAD_URL="${LOAD_URL:-$(grep -oE 'https://helioviewer\.org/load/[A-Za-z0-9]+' tests/moving-container.spec.ts | head -n 1)}"

ISSUE_REPO="$GITHUB_REPOSITORY"
TITLE='Visual regression: #moving-container screenshot mismatch'
IMAGES_BRANCH='regression-images'
TEST_OUTPUT="${TEST_OUTPUT:-test-output.txt}"
RUN_URL="${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}"
RUN_DIR="runs/${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}"
NOW="$(TZ=America/New_York date '+%Y-%m-%d %H:%M %Z')"

if [ -z "${GH_TOKEN:-}" ]; then
  echo "::error::GH_TOKEN is not set; cannot file the issue."
  exit 1
fi

# Pick the diff from the last attempt (retries write to "...-retryN/").
diff_png="$( { find test-results -name '*-diff.png' 2>/dev/null || true; } \
  | awk '{ n = 0; if (match($0, /-retry[0-9]+\//)) n = substr($0, RSTART + 6, RLENGTH - 7); print n "\t" $0 }' \
  | sort -n | tail -n 1 | cut -f 2)"

push_images() {
  local dir="$1" parent="" blob tree commit
  export GIT_INDEX_FILE="${RUNNER_TEMP:-/tmp}/regression-images.index"
  rm -f "$GIT_INDEX_FILE"

  if git fetch --quiet --depth 1 origin "$IMAGES_BRANCH" 2>/dev/null; then
    parent="$(git rev-parse FETCH_HEAD)"
    git read-tree "$parent"
  fi

  for kind in expected actual diff; do
    blob="$(git hash-object -w "${dir}/moving-container-${kind}.png")"
    git update-index --add --cacheinfo "100644,${blob},${RUN_DIR}/${kind}.png"
  done

  tree="$(git write-tree)"
  commit="$(GIT_AUTHOR_NAME='github-actions[bot]' \
    GIT_AUTHOR_EMAIL='41898282+github-actions[bot]@users.noreply.github.com' \
    GIT_COMMITTER_NAME='github-actions[bot]' \
    GIT_COMMITTER_EMAIL='41898282+github-actions[bot]@users.noreply.github.com' \
    git commit-tree "$tree" ${parent:+-p "$parent"} -m "Regression images for run ${GITHUB_RUN_ID}")"
  git push --quiet origin "${commit}:refs/heads/${IMAGES_BRANCH}"
  unset GIT_INDEX_FILE
}

body_file="$(mktemp)"
{
  echo "The daily visual regression check of \`#moving-container\` failed on **${NOW}**."
  echo
  echo "- Saved state: ${LOAD_URL}"
  echo "- Workflow run: ${RUN_URL}"
  if [ -n "${ARTIFACT_URL:-}" ]; then
    echo "- Playwright report & test results: ${ARTIFACT_URL}"
  fi
  echo
} > "$body_file"

if [ -n "$diff_png" ]; then
  push_images "$(dirname "$diff_png")"
  raw="${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/raw/${IMAGES_BRANCH}/${RUN_DIR}"
  {
    echo "The screenshot differs from the baseline by more than the allowed threshold."
    echo
    echo "| Expected | Actual | Diff |"
    echo "| --- | --- | --- |"
    echo "| ![expected](${raw}/expected.png) | ![actual](${raw}/actual.png) | ![diff](${raw}/diff.png) |"
  } >> "$body_file"
else
  {
    echo "**The test errored** before a screenshot comparison could be made (e.g. the page or tiles failed to load)."
    echo
    if [ -f "$TEST_OUTPUT" ]; then
      echo '<details open><summary>Error excerpt</summary>'
      echo
      echo '```'
      # Strip ANSI colors, then show the first reported error.
      sed -E 's/\x1b\[[0-9;]*[A-Za-z]//g' "$TEST_OUTPUT" \
        | awk '/Error:/ { found = 1 } found' | head -n 40
      echo '```'
      echo
      echo '</details>'
    fi
  } >> "$body_file"
fi

existing="$(gh issue list --repo "$ISSUE_REPO" --state open --limit 20 \
  --search "\"${TITLE}\" in:title" --json number,title \
  --jq ".[] | select(.title == \"${TITLE}\") | .number" | head -n 1)"

if [ -n "$existing" ]; then
  echo "Commenting on existing issue #${existing} in ${ISSUE_REPO}"
  gh issue comment "$existing" --repo "$ISSUE_REPO" --body-file "$body_file"
else
  echo "Creating new issue in ${ISSUE_REPO}"
  gh issue create --repo "$ISSUE_REPO" --title "$TITLE" --body-file "$body_file"
fi

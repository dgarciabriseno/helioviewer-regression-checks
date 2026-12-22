# Helioviewer regression checks

A daily GitHub Action (12:00 UTC: 8 AM EDT / 7 AM EST) that runs two independent checks, as two parallel jobs:

1. **Visual (`screenshot` job)**: loads a saved Helioviewer state
   (<https://helioviewer.org/load/b7df2d2bcc38ead5e3404b2a7fea31f7ce02871f9e671750a45d606c126e6006>) in Chromium via
   Playwright and compares what `#moving-container` renders (the solar image tiles and event markers, clipped to the
   1200×1200 viewport, with the surrounding UI hidden) against a committed baseline screenshot.
2. **Data (`hek-data` job)**: fetches the coronal hole (CH) events for 2018-04-07 from the
   [Heliophysics Event Knowledgebase (HEK)](https://www.lmsal.com/hek/) and compares them with the committed baseline
   [`data/hek-coronal-holes-2018-04-07.json`](data/hek-coronal-holes-2018-04-07.json). "Events for 2018-04-07" means
   every CH event overlapping that day, so the first one starts on 2018-04-06.

Each check opens its own issue in this repo when it fails, or comments on the existing open issue with the same title.

**Visual check.** On a mismatch the issue shows the expected, actual and diff images. The images are hosted on this
repo's `regression-images` branch. If the test errors before it can compare (for example, the page doesn't load), the
issue says so and includes an excerpt of the error. The Playwright report and test results are uploaded as a workflow
artifact, kept for 14 days.

**HEK data check.** Any difference from the baseline counts as a failure, including added, removed or changed events
or associations. The issue summarizes the differences: event counts, added and removed events, and a
`field | saved | current` table for each changed event. If HEK can't be reached after 3 attempts, or returns
something unexpected, the issue says the check errored. The report and the freshly fetched data (`hek-current.json`)
are uploaded as a workflow artifact, kept for 14 days.

## Setup

No secrets are needed: the workflow uses the built-in `GITHUB_TOKEN` (with `contents: write` and `issues: write`).

1. **Enable Issues** on this repo (*Settings → General → Features → Issues*).
2. **Make this repo public** so the image URLs embedded in the issue render reliably. If the repo is private, the
   images may show as broken, but the artifact link still works.
3. **Create the screenshot baseline**: run the workflow manually (*Actions → Visual regression check → Run workflow*)
   with `update_baseline` checked. This commits
   `tests/moving-container.spec.ts-snapshots/moving-container-chromium-linux.png`.

The HEK baseline is already committed.

## Updating the baselines

The two baselines are updated separately. When you check one of the boxes below, only that baseline's job runs.

- **Screenshot**: when a change in the rendering is expected, run the workflow manually with `update_baseline`
  checked. The new baseline must come from CI (Linux). Screenshots taken locally on macOS get a `-darwin` suffix and
  are git-ignored.
- **HEK data**: when a change in the HEK data is expected, run the workflow manually with `update_hek_data` checked.
  It commits the new data only if it changed. You can also run `npm run hek:update` locally and commit
  `data/hek-coronal-holes-2018-04-07.json`, because the HEK response doesn't depend on the platform.

## Dependency updates

Dependabot checks the npm packages and the GitHub Actions daily. Patch and minor updates are squash-merged
automatically by the *Dependabot auto-merge* workflow. Major updates stay open for manual review.

A Playwright update can change how the page renders and fail the next daily visual check. If the new rendering is
correct, regenerate the screenshot baseline with `update_baseline` (see above).

## Running locally

```sh
npm install
npx playwright install chromium
npm run test:update   # create a local (darwin) baseline
npm test

npm run hek:check     # exit 0 = unchanged, 1 = changed (see hek-report.md), 2 = errored
npm run hek:update    # rewrite the HEK baseline
```

`scripts/hek-check.mjs` has no dependencies and needs only Node 22. For testing, set `HEK_DATA_FILE` to compare
against a different baseline file, or `HEK_URL` to query a different URL.

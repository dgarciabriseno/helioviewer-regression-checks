# Helioviewer visual regression check

A daily GitHub Action (12:00 UTC: 8 AM EDT / 7 AM EST) that loads a saved Helioviewer state
(<https://helioviewer.org/load/b7df2d2bcc38ead5e3404b2a7fea31f7ce02871f9e671750a45d606c126e6006>) in Chromium via
Playwright and compares what `#moving-container` renders (the solar image tiles and event markers, clipped to the
1280×800 viewport, with the surrounding UI hidden) against a committed baseline screenshot.

On a mismatch it opens an issue in this repo, or comments on the existing open one, with the expected, actual and
diff images. The images are hosted on this repo's
`regression-images` branch. If the test errors before it can compare (for example, the page doesn't load), the issue
says so and includes an excerpt of the error. The Playwright report and test results are uploaded as a workflow
artifact, kept for 14 days.

## Setup

No secrets are needed: the workflow uses the built-in `GITHUB_TOKEN` (with `contents: write` and `issues: write`).

1. **Enable Issues** on this repo (*Settings → General → Features → Issues*).
2. **Make this repo public** so the image URLs embedded in the issue render reliably. If the repo is private, the
   images may show as broken, but the artifact link still works.
3. **Create the baseline**: run the workflow manually (*Actions → Visual regression check → Run workflow*) with
   `update_baseline` checked. This commits `tests/moving-container.spec.ts-snapshots/moving-container-chromium-linux.png`.

## Updating the baseline

When a change in the rendering is expected, run the workflow manually with `update_baseline` checked. The new
baseline must come from CI (Linux). Screenshots taken locally on macOS get a `-darwin` suffix and are git-ignored.

## Running locally

```sh
npm install
npx playwright install chromium
npm run test:update   # create a local (darwin) baseline
npm test
```

import { test, expect } from '@playwright/test';

const LOAD_URL =
  'https://helioviewer.org/load/b7df2d2bcc38ead5e3404b2a7fea31f7ce02871f9e671750a45d606c126e6006';

// #moving-container is an absolutely positioned 0x0 anchor: its tiles overflow it and are clipped
// by #helioviewer-viewport. So we screenshot the viewport, but hide everything that isn't part of
// #moving-container (header, sidebars, controls, ...) so only its rendered content is compared.
const ONLY_MOVING_CONTAINER_CSS = `
  body *:not(#helioviewer-viewport, #moving-container, #moving-container *) {
    visibility: hidden !important;
  }
  #helioviewer-viewport, #moving-container { visibility: visible !important; }
`;

test('#moving-container matches baseline', async ({ page }) => {
  await page.goto(LOAD_URL, { waitUntil: 'networkidle', timeout: 60_000 });

  await expect(page.locator('#moving-container')).toBeAttached({ timeout: 30_000 });
  await expect(page.locator('#moving-container img').first()).toBeVisible({ timeout: 30_000 });

  // Wait until every tile image inside the container has finished loading.
  await page.waitForFunction(
    () => {
      const imgs = Array.from(
        document.querySelectorAll<HTMLImageElement>('#moving-container img'),
      );
      return imgs.length > 0 && imgs.every((img) => img.complete && img.naturalWidth > 0);
    },
    undefined,
    { timeout: 60_000 },
  );

  await page.addStyleTag({ content: ONLY_MOVING_CONTAINER_CSS });

  // Let any fades / late layout settle.
  await page.waitForTimeout(2_000);

  await expect(page.locator('#helioviewer-viewport')).toHaveScreenshot('moving-container.png', {
    maxDiffPixelRatio: 0.01,
    animations: 'disabled',
    timeout: 30_000,
  });
});

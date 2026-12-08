import { expect, test } from '@playwright/test';

test.use({ javaScriptEnabled: false });

for (const [label, path] of [
  ['all years', '/MyOto/models/mitsubishi/lancer/'],
  ['model year', '/MyOto/models/mitsubishi/lancer/2010/'],
] as const) {
  test(`shows the exact stored capture time on the ${label} page`, async ({
    page,
  }) => {
    await page.route('**/*', (route) =>
      new URL(route.request().url()).hostname === '127.0.0.1'
        ? route.continue()
        : route.abort(),
    );
    await page.goto(path);
    const capture = page.locator(
      '[data-recorded-sample] time[datetime="2026-11-24T19:26:17.718Z"]',
    );
    await expect(capture).toBeVisible();
    await expect(capture).toHaveText('24 בנובמבר 2026');
    await expect(capture.locator('..')).toContainText('מדגם שמור');
    await expect(
      page.locator('time[datetime="2026-11-23T13:34:05.444Z"]'),
    ).toHaveCount(0);
  });
}

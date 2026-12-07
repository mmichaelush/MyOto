import { expect, test } from '@playwright/test';

test.use({ javaScriptEnabled: false, viewport: { width: 320, height: 720 } });

test('model-share snapshot separates P/M and reconciles the static tables and CSV', async ({
  page,
}) => {
  await page.goto('/MyOto/fleet/');
  await page.getByRole('link', { name: 'הדגמים הנפוצים בצי הפעיל' }).click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'הדגמים הנפוצים בצי הפעיל',
  );
  await expect(page.getByText(/לא מפקד ארצי/)).toBeVisible();
  await expect(page.getByText(/תאים עם פחות מ־10 כלי רכב/)).toBeVisible();
  const response = await page.request.get(
    '/MyOto/fleet/model-shares/counts.csv',
  );
  expect(response.status()).toBe(200);
  const csv = await response.text();
  const revision = await page
    .locator('[data-model-share-revision]')
    .getAttribute('data-model-share-revision');
  for (const [group, expectedDenominator, top] of [
    ['P', 4026977, 832147],
    ['M', 176471, 109988],
  ] as const) {
    const rows = page.locator(`tr[data-type="${group}"]`);
    const denominator = Number(
      await page
        .locator(`[data-model-share-denominator="${group}"]`)
        .getAttribute('value'),
    );
    expect(await rows.count()).toBeLessThanOrEqual(11);
    const contents = await rows.evaluateAll((nodes) =>
      nodes.map((node) => ({
        kind: node.getAttribute('data-kind'),
        key: node.getAttribute('data-model'),
        active: Number(node.querySelector('td data')?.getAttribute('value')),
        share: Number(
          node.querySelector('td:last-child data')?.getAttribute('value'),
        ),
      })),
    );
    expect(contents.reduce((sum, row) => sum + row.active, 0)).toBe(
      denominator,
    );
    if (revision === '2026-11-25T03:35:12.077476') {
      expect(denominator).toBe(expectedDenominator);
      expect(contents).toHaveLength(11);
      expect(
        contents.slice(0, 10).reduce((sum, row) => sum + row.active, 0),
      ).toBe(top);
      expect(contents.at(-1)).toMatchObject({
        kind: 'other',
        active: denominator - top,
      });
    }
    const groupLines = csv
      .split(/\r?\n/)
      .filter((line) => line.startsWith(`"${group}",`));
    expect(groupLines).toHaveLength(contents.length);
    for (const [index, row] of contents.entries()) {
      expect(row.active).toBeGreaterThanOrEqual(10);
      expect(groupLines[index]).toContain(
        `"${group}","${row.kind}","${row.key}",`,
      );
      expect(groupLines[index]).toContain(
        `,${row.active},${denominator},${row.share},`,
      );
      expect(groupLines[index]).toContain(`"${revision}"`);
    }
  }
  expect(
    await page.locator('body').evaluate((body) => body.scrollWidth),
  ).toBeLessThanOrEqual(320);
});

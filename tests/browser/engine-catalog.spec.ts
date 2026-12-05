import { expect, test } from '@playwright/test';

test('follows both engine and model-year catalog links by keyboard', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/MyOto/engines/?code=G4LA');
  const code = page.getByRole('link', { name: /^G4LA / });
  await expect(code).toBeVisible();
  await code.focus();
  await page.keyboard.press('Enter');
  await expect(
    page.getByRole('heading', { name: 'קוד מנוע G4LA', exact: true }),
  ).toBeVisible();
  const region = page.getByRole('region', { name: 'דגמים המקושרים לקוד' });
  await expect(region).toBeVisible();
  const year = region.locator('a[href="/MyOto/models/kia/picanto/2017/"]');
  await year.focus();
  await page.keyboard.press('Enter');
  await expect(
    page.getByRole('heading', { name: 'קודי מנוע שנצפו' }),
  ).toBeVisible();
  const engine = page.getByRole('link', { name: 'G4LA', exact: true });
  await expect(engine).toHaveAttribute('href', '/MyOto/engines/g4la/');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  await engine.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/engines\/g4la\/$/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
});

test('includes unmatched model-year observations in the engine share denominator', async ({
  page,
}) => {
  await page.goto('/MyOto/engines/bky/');
  const region = page.getByRole('region', { name: 'דגמים המקושרים לקוד' });
  await expect(
    region.getByRole('columnheader', { name: 'חלק מכלל התצפיות לקוד' }),
  ).toBeVisible();

  const counts = await page
    .locator('.catalog-stats dd data')
    .evaluateAll((elements) =>
      elements.map((element) => Number(element.getAttribute('value'))),
    );
  expect(counts).toHaveLength(3);
  const [observed, matched, unlinked] = counts;
  const modelRows = await region.locator('tbody tr').evaluateAll((rows) =>
    rows.map((row) => {
      const cells = row.querySelectorAll('td');
      return {
        observations: Number(cells[1].textContent?.replace(/[^\d]/g, '')),
        share: cells[2].textContent?.trim(),
      };
    }),
  );
  expect(modelRows.length).toBeGreaterThan(0);
  expect(modelRows.reduce((total, row) => total + row.observations, 0)).toBe(
    matched,
  );
  expect(unlinked).toBeGreaterThan(0);
  expect(matched + unlinked).toBe(observed);
  const share = new Intl.NumberFormat('he-IL', {
    style: 'percent',
    maximumSignificantDigits: 3,
  });
  for (const row of modelRows) {
    expect(row.share).toBe(share.format(row.observations / observed));
  }
});

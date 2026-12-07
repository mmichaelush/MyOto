import { expect, test } from '@playwright/test';

test.use({ javaScriptEnabled: false, viewport: { width: 320, height: 800 } });

test('manufacturer coverage keeps passenger and commercial denominators apart', async ({
  page,
}) => {
  await page.goto('/MyOto/models/toyota/');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  const section = page.getByRole('region', {
    name: 'כיסוי מפרט לפי שנת ייצור וסוג רכב',
  });
  await expect(section).toBeVisible();
  await expect(section).toContainText('לא מספר כלי רכב בצי');
  await section.getByText('הצגת כיסוי בטיחות ותיבות הילוכים').click();
  const table = section.getByRole('table');
  const passenger = table.locator('#make-spec-2025-P');
  const commercial = table.locator('#make-spec-2025-M');
  await expect(passenger.getByRole('cell').first()).toHaveText('פרטי');
  await expect(commercial.getByRole('cell').first()).toHaveText('מסחרי');

  const passengerValues = await passenger.getByRole('cell').allTextContents();
  const commercialValues = await commercial.getByRole('cell').allTextContents();
  for (const cells of [passengerValues, commercialValues]) {
    const [
      denominator,
      safety,
      missingSafety,
      automatic,
      nonAuto,
      missingGear,
    ] = cells.slice(1).map((text) => Number(text.replace(/,/g, '').trim()));
    expect(denominator).toBe(safety + missingSafety);
    expect(denominator).toBe(automatic + nonAuto + missingGear);
  }
  if (await section.getByText('2026-11-25 07:46', { exact: true }).count()) {
    expect(passengerValues.map((text) => text.trim())).toEqual([
      'פרטי',
      '579',
      '574',
      '5',
      '578',
      '1',
      '0',
    ]);
    expect(commercialValues.map((text) => text.trim())).toEqual([
      'מסחרי',
      '42',
      '41',
      '1',
      '42',
      '0',
      '0',
    ]);
    await expect(section).toContainText('2026-11-25 03:41');
    await expect(section).toContainText('2026-11-25 03:35');
  }
  const scroll = section.getByRole('region', { name: 'כיסוי מפרט ליצרן' });
  await scroll.focus();
  await expect(scroll).toBeFocused();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
  await expect(
    section.getByRole('link', { name: 'לכיסוי המפרט בכל הקטלוג' }),
  ).toHaveAttribute('href', '/MyOto/fleet/specification-coverage/');
});

test('does not repeat manufacturer coverage on model and model-year pages', async ({
  page,
}) => {
  for (const suffix of [
    'toyota/corolla-cross/',
    'toyota/corolla-cross/2025/',
  ]) {
    await page.goto('/MyOto/models/' + suffix);
    await expect(page.locator('#make-specification-coverage')).toHaveCount(0);
  }
});

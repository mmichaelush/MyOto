import { expect, test } from '@playwright/test';

test('synthetic history separates date evidence and works on mobile', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 780 });
  await page.goto('/MyOto/lab/history/');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
    'content',
    'noindex,follow',
  );
  await expect(
    page.getByText('כל הרשומות בעמוד סינתטיות.', { exact: false }),
  ).toBeVisible();
  await expect(page.getByText('2016-12 (חודש)', { exact: true })).toBeVisible();
  await expect(page.getByText('2016-12-01')).toHaveCount(0);
  await expect(
    page.getByText('2026-03-11 (יום)', { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText('2026-03-19 (יום)', { exact: true }),
  ).toBeVisible();
  await expect(page.getByText('לא אומת', { exact: true })).toBeVisible();
  await expect(page.getByText('ערכים סותרים מחייבים בירור.')).toBeVisible();
  await page.getByRole('radio', { name: 'מד־אוץ', exact: true }).focus();
  await page.keyboard.press('Space');
  await expect(page.getByRole('status')).toHaveText('2 רשומות מוצגות');
  await expect(
    page.getByRole('heading', { name: 'עלייה לכביש ורישום ראשון' }),
  ).toBeHidden();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(375);
});

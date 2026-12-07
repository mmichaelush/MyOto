import { expect, test } from '@playwright/test';

test.use({ javaScriptEnabled: false, viewport: { width: 320, height: 780 } });

test('labels incomplete registrations and keeps like months separate from the complete year', async ({
  page,
}) => {
  await page.goto('/MyOto/registrations/2026/');
  const coverage = page.getByRole('region', { name: 'כיסוי מקורות לפי חודש' });
  await expect(coverage).toContainText(/10 מתוך 12/);
  await expect(coverage).toContainText(/נובמבר.*דצמבר/);
  await expect(coverage).toContainText('346,421');
  await expect(coverage).toContainText('זה אינו סך הרישומים לשנה המלאה');
  await expect(
    page.getByText(/318,244 באותם חודשים בשנה הקודמת/),
  ).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  await page
    .getByRole('navigation', { name: 'שנת רישום' })
    .getByRole('link', { name: '2025' })
    .click();
  await expect(coverage).toContainText(/12 מתוך 12/);
  await expect(coverage).toContainText(/סך הרישומים בשנה המלאה: 359,763/);
});

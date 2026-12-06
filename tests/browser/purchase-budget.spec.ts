import { expect, test } from '@playwright/test';

test('calculates upfront vehicle purchase cost on a narrow viewport without sending amounts', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/MyOto/buying-guide/');
  await page.getByRole('link', { name: 'מחשבון תקציב לקניית רכב' }).click();
  const budget = page.getByLabel('תקציב כולל לקנייה בש״ח');
  await budget.fill('60000');
  await page.getByLabel('בדיקה לפני הקנייה').fill('550.25');
  await page.getByLabel('העברת בעלות').fill('250');
  await page.getByLabel('טיפול או תיקונים מיידיים').fill('1200');
  await page.getByLabel('מחיר מבוקש בש״ח (לא חובה)').fill('58500');
  const requests: string[] = [];
  page.on('request', (request) => {
    // A newly displayed glyph can load another local font subset.
    if (
      request.resourceType() !== 'font' ||
      new URL(request.url()).origin !== new URL(page.url()).origin ||
      new URL(request.url()).search
    )
      requests.push(request.url());
  });
  await budget.press('Enter');
  await expect(page.locator('#purchase-results')).toContainText('57,999.75');
  await expect(page.locator('#purchase-results')).toContainText('60,500.25');
  await expect(page.getByRole('status')).toContainText('500.25');
  await expect(page.getByRole('status')).toContainText('חריגה');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  expect(requests).toEqual([]);
  await budget.fill('1000');
  await page.getByLabel('מחיר מבוקש בש״ח (לא חובה)').fill('');
  await expect(page.locator('#purchase-results')).toBeHidden();
  await budget.press('Enter');
  await expect(page.getByRole('status')).toContainText('ההוצאות המיידיות לבדן');
});

test('shows a useful fallback with scripts disabled', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  try {
    const page = await context.newPage();
    await page.goto('/MyOto/purchase-budget/');
    await expect(page.locator('#purchase-budget')).toBeHidden();
    await expect(
      page.getByText('לחישוב נדרש JavaScript בדפדפן.'),
    ).toBeVisible();
    await expect(
      page.getByRole('link', { name: 'רשימת בדיקות לפני הקנייה' }),
    ).toBeVisible();
  } finally {
    await context.close();
  }
});

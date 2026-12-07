import AxeBuilder from '@axe-core/playwright';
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

for (const [route, selector, fallback] of [
  ['purchase-budget', '#purchase-budget', 'לחישוב נדרש JavaScript בדפדפן.'],
  ['vehicle-cost', '#vehicle-cost-form', 'מחשבון העלויות דורש JavaScript.'],
] as const) {
  test(`never sends entered amounts via native submission on ${route}`, async ({
    browser,
  }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    try {
      const page = await context.newPage();
      await page.goto(`/MyOto/${route}/`);
      const form = page.locator(selector);
      await expect(form).toBeHidden();
      await expect(page.getByText(fallback)).toBeVisible();
      const requestPromise = page.waitForRequest(
        (request) =>
          request.isNavigationRequest() &&
          new URL(request.url()).pathname === `/MyOto/${route}/`,
      );
      await form.evaluate((node) => {
        const form = node as HTMLFormElement;
        for (const field of form.querySelectorAll<HTMLInputElement>('input'))
          field.value = '51341';
        HTMLFormElement.prototype.submit.call(form);
      });
      const request = await requestPromise;
      expect(new URL(request.url()).search).toBe('');
      expect(request.postData()).toBeNull();
    } finally {
      await context.close();
    }
  });
}

test('supports keyboard entry at the exact currency boundaries', async ({
  page,
}) => {
  await page.goto('/MyOto/purchase-budget/');
  const budget = page.getByLabel('תקציב כולל לקנייה בש״ח');
  await budget.fill('0.01');
  await budget.press('Enter');
  await expect(page.getByRole('status')).toContainText('0.01');
  await budget.fill('10000000.01');
  expect(
    await budget.evaluate((node) => (node as HTMLInputElement).checkValidity()),
  ).toBe(false);
  await budget.press('Enter');
  await expect(page.locator('#purchase-results')).toBeHidden();
  await budget.fill('10000000');
  await budget.press('Enter');
  await expect(page.getByRole('status')).toContainText('10,000,000.00');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
});

test('calculates with keyboard navigation in a sandboxed 320-pixel embed', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/MyOto/buying-guide/');
  await page.evaluate(() => {
    const framedCalculator = document.createElement('iframe');
    framedCalculator.title = 'מחשבון תקציב לקניית רכב מוטמע';
    framedCalculator.sandbox.add(
      'allow-scripts',
      'allow-same-origin',
      'allow-forms',
    );
    framedCalculator.width = '320';
    framedCalculator.height = '800';
    framedCalculator.style.border = '0';
    framedCalculator.src = '/MyOto/purchase-budget/';
    document.body.replaceChildren(framedCalculator);
    document.body.style.margin = '0';
  });
  const frame = page.frameLocator('iframe');
  const budget = frame.getByLabel('תקציב כולל לקנייה בש״ח');
  await budget.fill('65000.50');
  await budget.press('Enter');
  await expect(frame.getByRole('status')).toContainText('65,000.50');
  await expect(frame.locator('html')).toHaveAttribute('dir', 'rtl');
  expect(await frame.locator('html').evaluate((node) => node.scrollWidth)).toBe(
    320,
  );
});

test('has no WCAG A or AA violations in the purchase form and calculated state', async ({
  page,
}) => {
  await page.goto('/MyOto/purchase-budget/');
  const budget = page.getByLabel('תקציב כולל לקנייה בש״ח');
  await budget.fill('50000');
  await budget.press('Enter');
  await expect(page.locator('#purchase-results')).toBeVisible();
  const report = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(report.violations.map((entry) => entry.id)).toEqual([]);
});

test('accepts fractional shekels typed without a leading zero', async ({
  page,
}) => {
  await page.goto('/MyOto/purchase-budget/');
  const budget = page.getByLabel('תקציב כולל לקנייה בש״ח');
  await budget.fill('.5');
  await expect(budget).toHaveValue('.5');
  expect(
    await budget.evaluate((node) => (node as HTMLInputElement).checkValidity()),
  ).toBe(true);
  await budget.press('Enter');
  await expect(page.locator('#purchase-results')).toBeVisible({
    timeout: 2000,
  });
  await expect(page.getByRole('status')).toContainText('0.50');
});

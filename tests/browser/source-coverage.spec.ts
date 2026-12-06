import { expect, test } from '@playwright/test';

test.use({ javaScriptEnabled: false });

test('public coverage separates live sources, saved snapshot dates, official statistics and limits', async ({
  page,
}) => {
  const providerRequests: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).hostname === 'data.gov.il')
      providerRequests.push(request.url());
  });
  await page.setViewportSize({ width: 320, height: 760 });
  await page.goto('/MyOto/local-data/');
  await page.getByRole('link', { name: 'מקורות מידע ועדכניות' }).click();
  await expect(page).toHaveURL(/\/MyOto\/source-coverage\/$/);
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');

  const live = page.getByRole('region', { name: 'שליפה לפי בקשה' });
  const history = live.getByText('נסועה, שינויי מבנה ובעלויות', {
    exact: true,
  });
  await history.focus();
  await history.press('Enter');
  await expect(
    live.getByRole('link', { name: 'היסטוריית כלי רכב פרטיים (1)' }),
  ).toHaveAttribute(
    'href',
    /^https:\/\/data\.gov\.il\/.*\/56063a99-8a3e-4ff4-912e-5966c0279bad$/,
  );
  await expect(
    live.getByText(/תאריך הטסט במרשם אינו מאמת את תאריך המדידה של הקריאה/),
  ).toBeVisible();
  await expect(live.locator('time')).toHaveCount(0);

  const snapshots = page.getByRole('region', { name: 'נתונים שמורים' });
  await expect(
    snapshots.getByRole('link', { name: 'רישומי רכב חדש' }),
  ).toHaveAttribute('href', '/MyOto/registrations/');
  const registrations = snapshots
    .locator('li')
    .filter({ hasText: 'רישומי רכב חדש' });
  await expect(
    registrations.getByText(/שנות רישום הכלולות בנתונים/),
  ).toBeVisible();
  await expect(registrations.locator('time')).toHaveCount(3);
  for (const el of await registrations.locator('time').all())
    await expect(el).toHaveAttribute('datetime', /^\d{4}-\d{2}-\d{2}$/);
  const tiers = snapshots.locator('li').filter({ hasText: 'מידות צמיגים' });
  await expect(tiers.getByText('לא מתועד בעותק')).toBeVisible();

  const cbs = page.getByRole('region', { name: 'פרסומי הלמ״ס' });
  await expect(
    page.getByRole('link', { name: 'פרסומי הלמ״ס' }),
  ).toHaveAttribute('href', '#cbs-sources');
  await expect(
    cbs.getByRole('link', { name: 'כלי רכב מנועיים בישראל בשנת 2025' }),
  ).toHaveAttribute(
    'href',
    'https://www.cbs.gov.il/he/mediarelease/DocLib/2026/126/27_26_126b.pdf',
  );
  await expect(cbs.locator('time')).toHaveAttribute('datetime', '2026-04-29');
  await expect(cbs.getByText(/בחלק מהסדרות: 2021–2025/)).toBeVisible();
  await expect(cbs.getByText(/בעלות בשתי אוכלוסיות נפרדות/)).toBeVisible();
  await expect(cbs.getByText(/מאחוזים מעוגלים/)).toBeVisible();
  await expect(cbs.getByRole('link')).toHaveCount(1);

  const limits = page.getByRole('region', { name: 'מגבלות הכיסוי' });
  await expect(limits.getByText(/שליפה חלקית אינם הוכחה/)).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
  expect(providerRequests).toEqual([]);
});

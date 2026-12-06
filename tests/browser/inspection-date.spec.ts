import { expect, test } from '@playwright/test';
import { resources } from '../../src/data/sources';

test('distinguishes a future source last-inspection date from valid future license expiry', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-11-22T22:05:00Z'));
  await page.route(
    (url) =>
      url.origin === 'https://data.gov.il' &&
      url.pathname === '/api/3/action/datastore_search',
    async (route) => {
      const params = new URL(route.request().url()).searchParams;
      const filters = JSON.parse(params.get('filters') ?? '{}');
      const rows =
        params.get('resource_id') === resources.private_cars_1.id
          ? [
              {
                ...filters,
                tozeret_nm: 'יצרן לדוגמה',
                kinuy_mishari: 'דגם בדיקה',
                rishum_rishon_dt: '2019-05-01',
                moed_aliya_lakvish: '2019-07',
                mivchan_acharon_dt: '2026-11-24',
                tokef_dt: '2027-01-01',
              },
            ]
          : [];
      return route.fulfill({
        headers: { 'access-control-allow-origin': '*' },
        json: { success: true, result: { records: rows } },
      });
    },
  );
  await page.goto('/MyOto/?search=0123456');
  const registration = page.locator('[data-section-id=registration]');
  await expect(
    registration.getByText('24/11/2026', { exact: true }),
  ).toBeVisible();
  await expect(
    registration.getByText('מועד מבחן שדווח במקור', { exact: true }),
  ).toBeVisible();
  await expect(registration).toContainText('תאריך עתידי במקור');
  await expect(page.locator('.report-summary')).toContainText('רישוי בתוקף');
  await page.locator('#vehicle-timeline summary').click();
  const timeline = page.getByRole('region', { name: 'אירועים מתועדים' });
  await expect(timeline).toContainText('עלייה לכביש');
  await expect(timeline).not.toContainText('24/11/2026');
});

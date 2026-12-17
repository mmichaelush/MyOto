import { expect, test, type Download } from '@playwright/test';
import { resources } from '../../src/data/sources';

// Offline fixture, independent of the upstream registry.
const fixtureKey = 41;
const registrationFixture = String(fixtureKey).padStart(7, '0');

async function downloadText(download: Download) {
  const stream = await download.createReadStream();
  stream.setEncoding('utf8');
  let text = '';
  for await (const chunk of stream) text += String(chunk);
  return text;
}

test('keeps the same ownership periods and uncertainty in the report and exports', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.route(
    (url) =>
      url.origin === 'https://data.gov.il' &&
      url.pathname === '/api/3/action/datastore_search',
    (route) => {
      const params = new URL(route.request().url()).searchParams;
      const filters = JSON.parse(params.get('filters') ?? '{}');
      const resource = params.get('resource_id');
      const rows =
        resource === resources.private_cars_1.id
          ? [
              {
                tozeret_nm: 'יצרן לדוגמה',
                kinuy_mishari: 'דגם בדיקה',
                moed_aliya_lakvish: '2020-1',
              },
            ]
          : resource === resources.history_2.id
            ? [
                { baalut_dt: '2022/12', baalut: 'פרטי' },
                { baalut_dt: '2023-2', baalut: 'סוחר' },
                { baalut_dt: 202301, baalut: 'השכרה' },
                { baalut_dt: 202303, baalut: 'חברה' },
              ]
            : [];
      return route.fulfill({
        headers: { 'access-control-allow-origin': '*' },
        json: {
          success: true,
          result: {
            resource_id: resource,
            records:
              filters.mispar_rechev === fixtureKey
                ? rows.map((row) => ({ ...row, mispar_rechev: fixtureKey }))
                : [],
          },
        },
      });
    },
  );
  await page.goto('/MyOto/?search=' + registrationFixture);
  const table = page.getByRole('region', { name: 'היסטוריית בעלויות' });
  await expect(table).toBeVisible();
  await expect(table.locator('tbody tr > :nth-child(2)')).toHaveText([
    'סוחר',
    'השכרה',
    'חברה',
    'פרטי',
  ]);
  await expect(table.locator('tbody tr > :first-child')).toHaveText([
    'ינואר–מרץ 2023',
    'ינואר–מרץ 2023',
    'ינואר–מרץ 2023',
    'אוקטובר–דצמבר 2022',
  ]);
  await expect(table.locator('..')).toContainText('ללא אימות שלדה');
  await expect(table).toContainText('סדר בתוך התקופה לא ידוע');
  await page.locator('#vehicle-timeline summary').click();
  const timeline = page.getByRole('region', { name: 'אירועים מתועדים' });
  await expect(timeline.locator('tbody tr > :nth-child(2)')).toHaveText([
    'סוחר',
    'השכרה',
    'חברה',
    'פרטי',
    'עלייה לכביש',
  ]);
  const filter = page.getByRole('combobox', { name: 'סינון אירועים' });
  await filter.focus();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await expect(filter).toHaveValue('ownership');
  await expect(timeline.locator('tbody tr:visible')).toHaveCount(4);
  await expect(timeline.getByText('עלייה לכביש')).toBeHidden();
  await expect(timeline.locator('tbody tr:visible').first()).toContainText(
    'שיוך לפי לוחית בלבד',
  );
  await expect(page.locator('#vehicle-timeline [role="status"]')).toHaveText(
    'מוצגות 4 מתוך 5 רשומות',
  );
  await filter.selectOption('registry');
  await expect(timeline.locator('tbody tr:visible')).toHaveCount(1);
  await expect(timeline.getByText('עלייה לכביש')).toBeVisible();
  await filter.selectOption('all');
  await expect(timeline.locator('tbody tr:visible')).toHaveCount(5);
  await page.emulateMedia({ media: 'print' });
  await expect(table).toContainText('ינואר–מרץ 2023');
  await page.emulateMedia({ media: 'screen' });
  await page.getByText('עוד פעולות', { exact: true }).click();

  const csvDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'CSV', exact: true }).click();
  const csv = await downloadText(await csvDownload);
  expect(csv).toContain('"ינואר–מרץ 2023","סוחר"');
  expect(csv).toContain('ללא אימות שלדה');

  const jsonDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'JSON', exact: true }).click();
  const json = JSON.parse(await downloadText(await jsonDownload));
  expect(
    json.ownershipPeriods.map((period: { raw: string | number }) => period.raw),
  ).toEqual(['2023-2', 202301, 202303, '2022/12']);
  expect(json.ownershipPeriods[0]).toMatchObject({
    precision: 'quarter',
    identity: 'plate-only',
    earliest: '2023-01-01',
    latest: '2023-03-31',
  });
});

test('warns on a plate-only ownership quarter wholly before both registry dates', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.route(
    (url) =>
      url.origin === 'https://data.gov.il' &&
      url.pathname === '/api/3/action/datastore_search',
    (route) => {
      const params = new URL(route.request().url()).searchParams;
      const resource = params.get('resource_id');
      const rows =
        resource === resources.private_cars_1.id
          ? [
              {
                tozeret_nm: 'יצרן לדוגמה',
                kinuy_mishari: 'דגם בדיקה',
                moed_aliya_lakvish: '2020-6',
                rishum_rishon_dt: '2020-07-10',
              },
            ]
          : resource === resources.history_2.id
            ? [
                { baalut_dt: 201912, baalut: 'השכרה' },
                { baalut_dt: 202201, baalut: 'פרטי' },
              ]
            : [];
      const filters = JSON.parse(params.get('filters') ?? '{}');
      return route.fulfill({
        headers: { 'access-control-allow-origin': '*' },
        json: {
          success: true,
          result: {
            resource_id: resource,
            records:
              filters.mispar_rechev === fixtureKey
                ? rows.map((row) => ({ ...row, mispar_rechev: fixtureKey }))
                : [],
          },
        },
      });
    },
  );
  await page.goto('/MyOto/?search=' + registrationFixture);
  const ownership = page.getByRole('region', { name: 'היסטוריית בעלויות' });
  const suspect = ownership.getByRole('row').filter({ hasText: 'השכרה' });
  await expect(suspect).toContainText('אוקטובר–דצמבר 2019');
  await expect(suspect).toContainText('חשד לסתירה בתאריכים או בזהות');
  await expect(
    page.getByText('סוג הבעלות ברישום המוקדם ביותר במקור', { exact: true }),
  ).toHaveCount(0);
  await page.locator('#vehicle-timeline summary').click();
  const timeline = page.getByRole('region', { name: 'אירועים מתועדים' });
  await expect(timeline).toContainText('פרטי');
  await expect(timeline).not.toContainText('אוקטובר–דצמבר 2019');
  await page.getByText('עוד פעולות', { exact: true }).click();
  const csvDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'CSV', exact: true }).click();
  const csv = await downloadText(await csvDownload);
  expect(csv).toContain('חשד לסתירה בתאריכים או בזהות');
  const jsonDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'JSON', exact: true }).click();
  const json = JSON.parse(await downloadText(await jsonDownload));
  expect(json.ownershipPeriods).toContainEqual(
    expect.objectContaining({
      raw: 201912,
      ownershipType: 'השכרה',
      precision: 'quarter',
      identity: 'plate-only',
      status: 'chronology-suspect',
    }),
  );
});

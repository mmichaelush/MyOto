import { expect, test, type Download } from '@playwright/test';
import { resources } from '../../src/data/sources';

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
          result: { records: rows.map((row) => ({ ...row, ...filters })) },
        },
      });
    },
  );
  await page.goto('/MyOto/?search=0123456');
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

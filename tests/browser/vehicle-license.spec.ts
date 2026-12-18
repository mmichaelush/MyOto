import { expect, test } from '@playwright/test';
import { resources } from '../../src/data/sources';

const plate = String(94).padStart(7, '0');

for (const width of [1366, 390, 320]) {
  test(`licence sheet is readable and explicitly unofficial at ${width}px`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await page.route(
      (url) =>
        url.origin === 'https://data.gov.il' &&
        url.pathname === '/api/3/action/datastore_search',
      async (route) => {
        const params = new URL(route.request().url()).searchParams;
        const resource = params.get('resource_id');
        const filters = JSON.parse(params.get('filters') ?? '{}');
        const records =
          resource === resources.private_cars_1.id
            ? [
                {
                  ...filters,
                  tozeret_nm: 'יצרן לדוגמה',
                  kinuy_mishari: 'דגם סינתטי',
                  shnat_yitzur: 2020,
                  baalut: 'פרטי',
                  sug_rechev_nm: 'פרטי נוסעים',
                  tokef_dt: '2027-07-01',
                  mivchan_acharon_dt: '2026-07-01',
                  sug_delek_nm: 'בנזין',
                  tzeva_rechev: 'כחול',
                  degem_nm: 'SYNTHETIC-MODEL',
                  ramat_gimur: 'גימור לדוגמה',
                  moed_aliya_lakvish: '2020-07-01',
                  nefach_manoa: 1600,
                  mispar_dlatot: 5,
                  mispar_moshavim: 5,
                  automatic_ind: 1,
                },
              ]
            : [];
        await route.fulfill({
          headers: { 'access-control-allow-origin': '*' },
          json: { success: true, result: { resource_id: resource, records } },
        });
      },
    );
    await page.goto(`/MyOto/?search=${plate}`);
    const open = page.getByRole('button', { name: 'רשיון רכב', exact: true });
    await expect(open).toBeVisible({ timeout: 15000 });
    await open.click();
    const dialog = page.getByRole('dialog');
    const sheet = dialog.locator('.vehicle-license-sheet');
    await expect(sheet).toBeVisible();
    await expect(sheet).toContainText('אינו רישיון רשמי');
    await expect(sheet).toContainText('MyOto');
    await expect(
      sheet.locator('[data-license-field="tozeret_nm"]'),
    ).toContainText('יצרן לדוגמה');
    await expect(
      sheet.locator('[data-license-field="mivchan_acharon_dt"]'),
    ).toContainText('01/07/2026');
    await expect(
      sheet.locator('[data-license-field="mishkal_azmi"] dd'),
    ).toHaveText('—');
    await expect(sheet.locator('img, svg, canvas, a')).toHaveCount(0);
    expect(
      await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
    ).toBe(true);
    expect(
      await sheet.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
    ).toBe(true);
    const footer = sheet.locator('.vehicle-license-footer');
    await footer.scrollIntoViewIfNeeded();
    await expect(footer).toBeInViewport();
    const height = await sheet.evaluate((node) => node.scrollHeight);
    await page.setViewportSize({ width, height: Math.max(900, height + 180) });
    await expect(footer).toBeInViewport();
    await sheet.screenshot({
      path: testInfo.outputPath(`license-${width}.png`),
    });
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(open).toBeFocused();
  });
}

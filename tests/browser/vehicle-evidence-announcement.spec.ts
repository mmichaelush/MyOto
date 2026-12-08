import { expect, test, type Page } from '@playwright/test';
import { resources } from '../../src/data/sources';

const plate = 70000008;
const active = {
  _id: 1,
  mispar_rechev: plate,
  misgeret: 'ZZZ00000000000001',
  tozeret_nm: 'QA registry',
};

async function mockSources(
  page: Page,
  registry: 'confirmed' | 'conflicting',
  equipment: 'none' | 'confirmed' | 'unavailable' = 'none',
) {
  await page.route(
    'https://data.gov.il/api/3/action/datastore_search?*',
    async (route) => {
      const id = new URL(route.request().url()).searchParams.get('resource_id');
      if (id === resources.cme.id && equipment === 'unavailable')
        return route.fulfill({
          status: 400,
          headers: { 'access-control-allow-origin': '*' },
          json: { success: false },
        });
      const records =
        id === resources.private_cars_1.id
          ? [
              registry === 'conflicting'
                ? { ...active, mispar_shilda: 'ZZZ00000000000002' }
                : active,
            ]
          : id === resources.cme.id && equipment === 'confirmed'
            ? [{ _id: 1, mispar_tzama: plate, mispar_shilda: 'QA-123456' }]
            : [];
      return route.fulfill({
        headers: { 'access-control-allow-origin': '*' },
        json: {
          success: true,
          result: { resource_id: id, records, total: records.length },
        },
      });
    },
  );
}

test.use({ viewport: { width: 320, height: 760 } });

for (const suffix of ['', '&type=registration']) {
  test(`live region reports unconfirmed records in ${suffix ? 'explicit registration' : 'auto search'}`, async ({
    page,
  }) => {
    await mockSources(page, 'conflicting');
    await page.goto(`/MyOto/?search=${plate}${suffix}`);
    await expect(page.locator('#report-sources')).toBeAttached();
    const live = page.locator('#search-status');
    await expect(live).toHaveAttribute('role', 'status');
    await expect(live).toHaveText('התקבלו רשומות, אך לא ניתן לאמת זהות אחת.');
    await expect(live).not.toHaveClass(/visually-hidden/);
    await expect(page.locator('.report-sections')).toHaveCount(0);
  });
}

test('chooser distinguishes a candidate from a confirmed vehicle', async ({
  page,
}) => {
  await mockSources(page, 'conflicting', 'confirmed');
  await page.goto(`/MyOto/?search=${plate}`);
  const title = page.getByRole('heading', {
    name: 'התקבלו רשומות לא מאומתות לאותו מספר',
  });
  await expect(title).toBeVisible();
  await expect(
    page.getByRole('button', { name: /זהות לא אומתה/ }),
  ).toBeEnabled();
  await expect(page.locator('#search-status')).toHaveText(
    'התקבלו רשומות, אך לא ניתן לאמת זהות אחת.',
  );
});

test('reports a genuine match even if the other search domain is unavailable', async ({
  page,
}) => {
  await mockSources(page, 'confirmed', 'unavailable');
  await page.goto(`/MyOto/?search=${plate}`);
  await expect(page.locator('#report-sources')).toBeAttached();
  await expect(page.locator('#search-status')).toHaveText(
    'התקבלה התאמה. הבדיקה של אחד מסוגי הרישוי הייתה חלקית.',
  );
});

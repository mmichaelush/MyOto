import { expect, test } from '@playwright/test';
import { resources } from '../../src/data/sources';

// These authored inputs cover both accepted widths without upstream data.
const registrationFixture = String(41).padStart(7, '0');
const comparisonFixture = String(42).padStart(8, '0');
const mockMakes = new Map([
  [41, 'יצרן סינתטי א'],
  [42, 'יצרן סינתטי ב'],
]);

test.describe('license-plate forms without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  for (const fixture of [
    { path: '/MyOto/', form: '#vehicle-form', notice: '#lookup-form-fallback' },
    {
      path: '/MyOto/embed/',
      form: '#vehicle-form',
      notice: '#lookup-form-fallback',
    },
    {
      path: '/MyOto/compare/',
      form: '#compare',
      notice: '#compare-form-fallback',
    },
  ]) {
    test(`does not expose a native plate submission on ${fixture.path}`, async ({
      page,
    }) => {
      await page.goto(fixture.path);
      const form = page.locator(fixture.form);
      await expect(form).toHaveCount(1);
      await expect(form).toBeHidden();
      const notice = page.locator(fixture.notice);
      await expect(notice).toBeVisible();
      await expect(notice).toContainText('JavaScript');

      // Even restored or programmatically filled values cannot become GET fields.
      expect(
        await form.evaluate((element: HTMLFormElement, fixtureValue) => {
          for (const input of element.querySelectorAll('input'))
            input.value = fixtureValue;
          return [...new FormData(element).entries()];
        }, registrationFixture),
      ).toEqual([]);

      // Force the native path, bypassing submit listeners, and capture its URL.
      const navigation = page.waitForRequest((request) =>
        request.isNavigationRequest(),
      );
      await form.evaluate((element: HTMLFormElement) => element.submit());
      const request = await navigation;
      expect(request.method()).toBe('GET');
      expect(new URL(request.url()).pathname).toBe(fixture.path);
      expect([...new URL(request.url()).searchParams]).toEqual([]);
    });
  }
});

test('keyboard lookup and comparison retain the app URLs without native navigation', async ({
  page,
}) => {
  await page.route(
    'https://data.gov.il/api/3/action/datastore_search?**',
    (route) => {
      const query = new URL(route.request().url()).searchParams;
      const resourceId = query.get('resource_id');
      const plate = Number(
        JSON.parse(query.get('filters') ?? '{}').mispar_rechev,
      );
      const mockMake = mockMakes.get(plate);
      return route.fulfill({
        headers: { 'access-control-allow-origin': '*' },
        json: {
          success: true,
          result: {
            resource_id: resourceId,
            records:
              resourceId === resources.private_cars_1.id && mockMake
                ? [{ mispar_rechev: plate, tozeret_nm: mockMake }]
                : [],
          },
        },
      });
    },
  );
  const navigations: string[] = [];
  page.on('request', (request) => {
    if (request.isNavigationRequest()) navigations.push(request.url());
  });
  await page.goto('/MyOto/');
  const lookup = page.getByLabel('מספר רישוי או צמ״ה');
  await expect(page.locator('#lookup-form-fallback')).toBeHidden();
  await expect(lookup).toHaveAttribute('id', 'plate');
  await lookup.fill(registrationFixture);
  await lookup.press('Enter');
  await expect(page.locator('.vehicle-report')).toContainText('יצרן סינתטי');
  await expect(page).toHaveURL(
    (url) => url.search === '?search=' + registrationFixture,
  );
  expect(navigations).toHaveLength(1);

  await page.goto('/MyOto/compare/');
  const first = page.getByLabel('רכב ראשון');
  const second = page.getByLabel('רכב שני');
  await expect(page.locator('#compare-form-fallback')).toBeHidden();
  await expect(first).toHaveAttribute('id', 'compare-first');
  await expect(second).toHaveAttribute('id', 'compare-second');
  await first.fill(registrationFixture);
  await second.fill(comparisonFixture);
  await second.press('Enter');
  await expect(page.locator('.compare-card')).toHaveCount(2);
  await expect(page).toHaveURL(
    (url) =>
      url.search === '?a=' + registrationFixture + '&b=' + comparisonFixture,
  );
  expect(navigations).toHaveLength(2);
});

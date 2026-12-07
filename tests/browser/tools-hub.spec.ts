import { expect, test } from '@playwright/test';

const links = [
  ['השוואת דגמים', 'compare-models'],
  ['רשימת בדיקות לפני קניית רכב משומש', 'buying-guide'],
  ['מחשבון תקציב לקניית רכב', 'purchase-budget'],
  ['השוואת עלויות רכב שנתיות', 'vehicle-cost'],
  ['מחשבון אגרת רישוי שנתית', 'licensing-fees'],
];

test.use({ viewport: { width: 320, height: 780 } });

test.describe('with JavaScript disabled', () => {
  test.use({ javaScriptEnabled: false });

  test('organizes existing base-aware tools in RTL without JavaScript', async ({
    page,
    baseURL,
    request,
  }) => {
    if (!baseURL) throw new Error('Expected a configured preview URL');
    const origin = new URL(baseURL).origin;
    const external: string[] = [];
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.origin === origin) return route.continue();
      external.push(url.origin);
      return route.abort();
    });
    await page.goto('/MyOto/buying-guide/');
    await page
      .getByRole('link', { name: 'מרכז הכלים לרכב', exact: true })
      .click();
    await expect(page).toHaveURL('/MyOto/tools/');
    const main = page.getByRole('main');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(main.getByRole('heading', { level: 1 })).toHaveText(
      'מרכז כלים לרכב',
    );
    await expect(main.getByRole('heading', { level: 2 })).toHaveCount(2);
    await expect(main.getByRole('link')).toHaveCount(5);
    for (const [name, route] of links) {
      const href = '/MyOto/' + route + '/';
      await expect(
        main.getByRole('link', { name, exact: true }),
      ).toHaveAttribute('href', href);
      expect((await request.get(href)).ok()).toBe(true);
    }
    await expect(
      main.getByText('משמשים לחישוב בדפדפן ואינם נשלחים לשרת.', {
        exact: false,
      }),
    ).toHaveCount(1);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(320);
    expect(external).toEqual([]);
  });
});

test('opens a tool by keyboard from a script-disabled sandbox', async ({
  page,
}) => {
  await page.route('**/myoto-tools-frame', (route) =>
    route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: '<iframe title="Tools hub" sandbox="allow-same-origin" width="320" height="720" style="border:0" src="/MyOto/tools/"></iframe>',
    }),
  );
  await page.goto('/myoto-tools-frame');
  const frame = page.frameLocator('iframe[title="Tools hub"]');
  const main = frame.getByRole('main');
  const first = main.getByRole('link', { name: 'השוואת דגמים', exact: true });
  const second = main.getByRole('link', {
    name: 'רשימת בדיקות לפני קניית רכב משומש',
    exact: true,
  });
  await expect(first).toBeVisible();
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press('Tab');
    if (
      await first.evaluate(
        (element) => element === element.ownerDocument.activeElement,
      )
    )
      break;
  }
  await expect(first).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(second).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(frame.getByRole('heading', { level: 1 })).toHaveText(
    'בדיקות לפני קניית רכב משומש',
  );
});

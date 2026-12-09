import { createServer } from 'node:http';
import { expect, test } from '@playwright/test';
import { resources } from '../../src/data/sources';

const cases = [
  {
    label: 'complete empty search',
    denied: [],
    heading: 'לא נמצאה התאמה',
    announcement: 'לא נמצאה התאמה',
  },
  {
    label: 'partial lookup',
    denied: [resources.cme.id],
    heading: 'הבדיקה חלקית',
    announcement: 'הבדיקה חלקית',
  },
  {
    label: 'lookup outage',
    denied: [resources.cme.id, resources.private_cars_1.id],
    heading: 'לא ניתן לבדוק את המספר כרגע',
    announcement: 'לא ניתן לבדוק את המספר כרגע',
  },
  {
    label: 'recall source unavailable',
    denied: [resources.recall.id],
    heading: 'לא נמצאה התאמה',
    announcement: 'הבדיקה חלקית: לא נמצאה התאמה במאגרי הרישוי והצמ״ה.',
  },
];

for (const { label, denied, heading, announcement } of cases) {
  test(`announces ${label} after keyboard submit in a cross-origin embed`, async ({
    baseURL,
    page,
  }) => {
    const embed = new URL('/MyOto/embed/', baseURL);
    const host = createServer((_, response) => {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(
        `<!doctype html><html lang="he" dir="rtl">
          <a id="before" href="#before">לפני המסגרת</a>
          <iframe title="בדיקת MyOto" width="320" height="800"
            sandbox="allow-scripts allow-same-origin allow-forms"
            src="${embed.href}"></iframe>
        </html>`,
      );
    });
    await new Promise((resolve) => host.listen(0, '127.0.0.1', resolve));
    try {
      const address = host.address();
      if (typeof address === 'string' || !address)
        throw new Error(
          'Expected the local iframe host to have a TCP address.',
        );
      const hostURL = 'http://127.0.0.1:' + address.port;
      expect(embed.origin).not.toBe(hostURL);
      await page.route('**/*', async (route) => {
        const url = new URL(route.request().url());
        if (url.origin === hostURL || url.origin === embed.origin)
          return route.continue();
        if (
          url.origin !== 'https://data.gov.il' ||
          url.pathname !== '/api/3/action/datastore_search'
        )
          return route.abort();
        const resource_id = url.searchParams.get('resource_id');
        const failed = denied.includes(resource_id ?? '');
        return route.fulfill({
          status: failed ? 403 : 200,
          headers: { 'access-control-allow-origin': '*' },
          json: { success: !failed, result: { resource_id, records: [] } },
        });
      });
      await page.setViewportSize({ width: 360, height: 850 });
      await page.goto(hostURL);
      const frame = page.frameLocator('iframe');
      const input = frame.getByLabel('מספר רישוי או צמ״ה');
      await expect(input).toBeVisible();
      await page.locator('#before').focus();
      for (let i = 0; i < 3; i++) await page.keyboard.press('Tab');
      await expect(input).toBeFocused();
      await page.keyboard.type(String(84).padStart(7, '0'));
      await page.keyboard.press('Enter');
      await expect(
        frame.getByRole('heading', { name: heading, exact: true }),
      ).toBeVisible();
      await expect(frame.locator('#report')).not.toHaveAttribute(
        'aria-busy',
        'true',
      );
      await expect(frame.locator('#lookup-outcome[role="status"]')).toHaveText(
        announcement,
      );
      await expect(frame.locator('#search-status')).toBeEmpty();
      await expect(input).toBeFocused();
      // Going back to the no-query state must not retain an old announcement.
      if (label === 'complete empty search') {
        await page.frames()[1].evaluate(() => history.back());
        await expect(input).toHaveValue('');
        await expect(frame.locator('#lookup-outcome')).toBeEmpty();
      }
    } finally {
      host.closeAllConnections();
      await new Promise((resolve, reject) =>
        host.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });
}

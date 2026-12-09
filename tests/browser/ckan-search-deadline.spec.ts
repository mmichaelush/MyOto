import { expect, test } from '@playwright/test';
import { resources } from '../../src/data/sources';

test('a whole-report deadline keeps the confirmed preview and marks stalled sources partial', async ({
  page,
}) => {
  await page.addInitScript((anchors) => {
    const nativeTimeout = AbortSignal.timeout.bind(AbortSignal);
    AbortSignal.timeout = (duration) => {
      if (duration !== 15000) return nativeTimeout(duration);
      const deadline = new AbortController();
      document.addEventListener(
        'myoto-test-cutoff',
        () => deadline.abort(new DOMException('Test deadline', 'TimeoutError')),
        { once: true },
      );
      document.documentElement.dataset.capturedBudget = String(duration);
      return deadline.signal;
    };
    const nativeFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const url = new URL(
        input instanceof Request ? input.url : String(input),
        location.href,
      );
      if (
        url.origin === 'https://data.gov.il' &&
        url.searchParams.get('resource_id') === anchors
      ) {
        document.documentElement.dataset.slowSourceStarted = 'true';
        init?.signal?.addEventListener(
          'abort',
          () => {
            document.documentElement.dataset.slowSourceAborted = 'true';
          },
          { once: true },
        );
        return new Promise(() => {});
      }
      return nativeFetch(input, init);
    };
  }, resources.anchors.id);
  await page.route(
    'https://data.gov.il/api/3/action/datastore_search?*',
    (route) => {
      const query = new URL(route.request().url()).searchParams;
      const resource_id = query.get('resource_id');
      return route.fulfill({
        headers: { 'access-control-allow-origin': '*' },
        json: {
          success: true,
          result: {
            resource_id,
            records:
              resource_id === resources.private_cars_1.id
                ? [
                    {
                      ...JSON.parse(query.get('filters') ?? '{}'),
                      tozeret_nm: 'יצרן סינתטי',
                      kinuy_mishari: 'דגם בדיקת זמן',
                    },
                  ]
                : [],
          },
        },
      });
    },
  );
  await page.goto('/MyOto/?search=' + String(83).padStart(7, '0'));
  const heading = page.getByRole('heading', { name: /דגם בדיקת זמן/ });
  await expect(heading).toBeVisible();
  await expect(page.locator('#report')).toHaveAttribute('aria-busy', 'true');
  await expect(page.locator('html')).toHaveAttribute(
    'data-captured-budget',
    '15000',
  );
  await expect(page.locator('html')).toHaveAttribute(
    'data-slow-source-started',
    'true',
  );

  await page.evaluate(() =>
    document.dispatchEvent(new Event('myoto-test-cutoff')),
  );

  await expect(heading).toBeVisible();
  await expect(page.locator('#report')).not.toHaveAttribute(
    'aria-busy',
    'true',
  );
  await expect(page.locator('html')).toHaveAttribute(
    'data-slow-source-aborted',
    'true',
  );
  await expect(page.getByText(/^הדוח חלקי/)).toBeVisible();
});

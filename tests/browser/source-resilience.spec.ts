import { createServer } from 'node:http';
import { expect, test, type Route } from '@playwright/test';
import { resources } from '../../src/data/sources';

const syntheticRegistration = '70000007';
const nextRegistration = '70000008';
const allowOrigin = { 'access-control-allow-origin': '*' };
const ckan = (url: URL) =>
  url.origin === 'https://data.gov.il' &&
  url.pathname.endsWith('/datastore_search');

function request(route: Route) {
  const params = new URL(route.request().url()).searchParams;
  return {
    source: params.get('resource_id'),
    filters: JSON.parse(params.get('filters') ?? '{}'),
  };
}

function reply(route: Route, records: object[] = []) {
  return route.fulfill({
    headers: allowOrigin,
    json: { success: true, result: { records } },
  });
}

function vehicle(filters: object, name: string) {
  return {
    ...filters,
    shnat_yitzur: 2020,
    tozeret_nm: 'יצרן לדוגמה',
    kinuy_mishari: name,
    baalut: 'פרטי',
  };
}

for (const problem of ['429', 'transport-timeout'] as const) {
  test(`keeps an incomplete registry lookup distinct from no match and recovers (${problem})`, async ({
    page,
  }) => {
    let attempts = 0;
    let recovered = false;
    await page.route(ckan, async (route) => {
      const { source, filters } = request(route);
      if (source !== resources.private_cars_1.id) return reply(route);
      attempts++;
      if (recovered)
        return reply(route, [vehicle(filters, 'דגם לאחר ניסיון חוזר')]);
      if (problem === 'transport-timeout') return route.abort('timedout');
      await route.fulfill({
        status: 429,
        headers: { ...allowOrigin, 'retry-after': '0' },
      });
    });

    await page.goto(`/MyOto/?search=${syntheticRegistration}`);
    const partial = page.getByRole('heading', { name: 'הבדיקה חלקית' });
    await expect(partial).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'לא נמצאה התאמה', exact: true }),
    ).toHaveCount(0);
    const initialAttempts = attempts;
    expect(initialAttempts).toBeGreaterThanOrEqual(1);
    expect(initialAttempts).toBeLessThanOrEqual(2);

    recovered = true;
    await page.getByRole('button', { name: 'נסה שוב' }).click();
    await expect(
      page.getByRole('heading', { name: /דגם לאחר ניסיון חוזר/ }),
    ).toBeVisible();
    await expect(page.locator('#report')).not.toHaveAttribute(
      'aria-busy',
      'true',
    );
    await expect(partial).toHaveCount(0);
    expect(attempts).toBe(initialAttempts + 1);
  });
}

test('reports a genuine no-match after successful empty responses', async ({
  page,
}) => {
  const sources = new Set<string | null>();
  await page.route(ckan, async (route) => {
    sources.add(request(route).source);
    await reply(route);
  });
  await page.goto(`/MyOto/?search=${syntheticRegistration}`);
  await expect(
    page.getByRole('heading', { name: 'לא נמצאה התאמה', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'הבדיקה חלקית' })).toHaveCount(
    0,
  );
  await expect(page.getByRole('button', { name: 'נסה שוב' })).toHaveCount(0);
  expect(sources.has(resources.private_cars_1.id)).toBe(true);
  expect(sources.has(resources.cme.id)).toBe(true);
});

test('aborts an in-flight registry lookup and ignores its late result after a second search', async ({
  page,
}) => {
  const originalStarted = Promise.withResolvers<void>();
  const releaseOriginal = Promise.withResolvers<void>();
  const originalFinished = Promise.withResolvers<void>();
  await page.addInitScript(
    ({ plate, resource }) => {
      const nativeFetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const url = new URL(
          input instanceof Request ? input.url : String(input),
          location.href,
        );
        if (
          url.origin === 'https://data.gov.il' &&
          url.searchParams.get('resource_id') === resource &&
          String(
            JSON.parse(url.searchParams.get('filters') ?? '{}').mispar_rechev,
          ) === plate
        ) {
          init?.signal?.addEventListener(
            'abort',
            () => {
              document.documentElement.dataset.oldLookupAborted = 'true';
            },
            { once: true },
          );
        }
        return nativeFetch(input, init);
      };
    },
    { plate: syntheticRegistration, resource: resources.private_cars_1.id },
  );

  await page.route(ckan, async (route) => {
    const { source, filters } = request(route);
    if (source !== resources.private_cars_1.id) return reply(route);
    if (String(filters.mispar_rechev) !== syntheticRegistration)
      return reply(route, [vehicle(filters, 'דגם החיפוש החדש')]);
    originalStarted.resolve();
    try {
      await releaseOriginal.promise;
      // The browser may close the transport before the delayed response arrives.
      await reply(route, [vehicle(filters, 'דגם החיפוש הישן')]).catch(() => {});
    } finally {
      originalFinished.resolve();
    }
  });

  await page.goto(`/MyOto/?search=${syntheticRegistration}`);
  try {
    await originalStarted.promise;
    await expect(page.locator('#report')).toHaveAttribute('aria-busy', 'true');
    const input = page.locator('#plate');
    await input.fill(nextRegistration);
    await input.press('Enter');
    await expect(page.locator('html')).toHaveAttribute(
      'data-old-lookup-aborted',
      'true',
      { timeout: 3000 },
    );
    await expect(
      page.getByRole('heading', { name: /דגם החיפוש החדש/ }),
    ).toBeVisible();
    await expect(page.locator('#report')).not.toHaveAttribute(
      'aria-busy',
      'true',
    );
  } finally {
    releaseOriginal.resolve();
  }
  await originalFinished.promise;
  await expect(
    page.getByRole('heading', { name: /דגם החיפוש הישן/ }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('heading', { name: /דגם החיפוש החדש/ }),
  ).toBeVisible();
  await expect(page).toHaveURL(
    new RegExp(`[?&]search=${nextRegistration}(?:&|$)`),
  );
});

test('keeps a registry match visible when the parallel equipment search fails', async ({
  page,
}) => {
  await page.route(ckan, async (route) => {
    const { source, filters } = request(route);
    if (source === resources.cme.id)
      return route.fulfill({ status: 503, headers: allowOrigin });
    if (source === resources.private_cars_1.id)
      return reply(route, [vehicle(filters, 'דגם עם התאמה חלקית')]);
    return reply(route);
  });

  await page.goto(`/MyOto/?search=${syntheticRegistration}`);
  const status = page.locator('#search-status');
  await expect(status).toHaveText(
    'התקבלה התאמה. הבדיקה של אחד מסוגי הרישוי הייתה חלקית.',
  );
  await expect(
    page.getByRole('heading', { name: /דגם עם התאמה חלקית/ }),
  ).toBeVisible();
  await expect(page.locator('#report')).not.toHaveAttribute(
    'aria-busy',
    'true',
  );
});

test('enforces the browser client deadline when the registry stalls', async ({
  page,
}) => {
  let attempts = 0;
  let cancelled = 0;
  // Exercise the browser's native Fetch cancellation against a stalled transport.
  // A paused Playwright route may keep a WebKit request unresolved on abort.
  const server = createServer((_, response) => {
    attempts++;
    response.once('close', () => cancelled++);
    // Intentionally do not send response headers.
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  try {
    const address = server.address();
    if (!address || typeof address === 'string')
      throw new Error('Synthetic CKAN stall server did not start');
    await page.addInitScript(
      ({ resource, target }) => {
        const nativeFetch = window.fetch.bind(window);
        window.fetch = (input, init) => {
          const url = new URL(
            input instanceof Request ? input.url : String(input),
            location.href,
          );
          if (
            url.origin === 'https://data.gov.il' &&
            url.pathname.endsWith('/datastore_search') &&
            url.searchParams.get('resource_id') === resource
          )
            return nativeFetch(target, init);
          return nativeFetch(input, init);
        };
      },
      {
        resource: resources.private_cars_1.id,
        target: `http://127.0.0.1:${address.port}/synthetic-ckan-stall`,
      },
    );
    await page.route(ckan, (route) => reply(route));

    await page.goto(`/MyOto/?search=${syntheticRegistration}&debug=1`);
    await expect(
      page.getByRole('heading', { name: 'הבדיקה חלקית' }),
    ).toBeVisible({ timeout: 18000 });
    await expect(page.getByRole('button', { name: 'נסה שוב' })).toBeVisible();
    expect(attempts).toBe(2);
    await expect.poll(() => cancelled).toBe(2);
    const diagnostics = page.locator('[data-lookup-diagnostics]');
    await diagnostics.getByText('אבחון חיפוש', { exact: true }).click();
    await expect(
      diagnostics.getByText('המאגר לא השיב בזמן').first(),
    ).toBeVisible();
  } finally {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  }
});

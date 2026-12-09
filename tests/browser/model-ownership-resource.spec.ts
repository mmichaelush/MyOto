import { expect, test, type Page } from '@playwright/test';
import { resources } from '../../src/data/sources';

type FrameFault = 'nonempty' | 'nonboolean' | 'missing-estimate' | 'estimated';

type Case =
  | { phase: 'count' | 'records'; fault: 'missing' | 'different' }
  | { phase: 'frame'; fault: FrameFault }
  | { phase: 'empty' | 'valid' | 'pooled'; fault?: never };

async function runLookup(page: Page, scenario: Case) {
  // No live requests, including if a future catalog mount autoloads a sample.
  let fixture: Record<string, unknown>[] = [];
  let requests = 0;
  await page.route('https://data.gov.il/**', async (route) => {
    const request = new URL(route.request().url());
    if (request.pathname !== '/api/3/action/datastore_search')
      return route.abort();
    requests++;
    expect(request.searchParams.get('resource_id')).toBe(
      resources.private_cars_1.id,
    );
    const isCount = request.searchParams.get('limit') === '0';
    const phase = isCount ? 'count' : 'records';
    const frameFault =
      isCount && scenario.phase === 'frame' ? scenario.fault : undefined;
    const id =
      phase === scenario.phase
        ? scenario.fault === 'different'
          ? resources.history_1.id
          : undefined
        : resources.private_cars_1.id;
    return route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: {
        success: true,
        result: {
          ...(id && { resource_id: id }),
          ...(frameFault !== 'missing-estimate' && {
            total_was_estimated:
              frameFault === 'nonboolean' ? 0 : frameFault === 'estimated',
          }),
          total: scenario.phase === 'empty' ? 0 : fixture.length,
          records: isCount
            ? frameFault === 'nonempty'
              ? [{ _id: 0 }]
              : []
            : fixture,
        },
      },
    });
  });
  await page.goto('/MyOto/models/mitsubishi/lancer/');
  const form = page.locator('.ownership-sample-form');
  const select = form.getByLabel('שנתון למדגם');
  await select.selectOption('2010');
  const codes = await select
    .locator('option:checked')
    .getAttribute('data-codes');
  const [type, make, model, year] = JSON.parse(codes!)[0].split('/');
  fixture = Array.from({ length: 20 }, (_, i) => ({
    mispar_rechev: 1000 + i,
    sug_degem: type,
    tozeret_cd: Number(make),
    degem_cd: Number(model),
    shnat_yitzur: Number(year),
    baalut:
      scenario.phase === 'pooled'
        ? i < 11
          ? 'בעלות סינתטית א׳'
          : i < 16
            ? 'בעלות סינתטית ב׳'
            : 'בעלות סינתטית ג׳'
        : i < 15
          ? 'בעלות סינתטית א׳'
          : 'בעלות סינתטית ב׳',
  }));
  await form.getByRole('button', { name: 'בדיקת מדגם עדכני' }).click();
  return {
    status: form.getByRole('status'),
    output: form.locator('[data-sample-output]'),
    requests: () => requests,
  };
}

for (const phase of ['count', 'records'] as const)
  for (const fault of ['missing', 'different'] as const)
    test(`ownership sampler rejects ${fault} resource identity in ${phase}`, async ({
      page,
    }) => {
      const { status, output, requests } = await runLookup(page, {
        phase,
        fault,
      });
      await expect(status).toHaveText(
        'מדגם הבעלות אינו זמין כרגע. אפשר לנסות שוב.',
      );
      await expect(output).toBeEmpty();
      expect(requests()).toBe(phase === 'count' ? 1 : 2);
    });

test('matched empty ownership source remains a small sample, not an error', async ({
  page,
}) => {
  const { status, output, requests } = await runLookup(page, {
    phase: 'empty',
  });
  await expect(status).toHaveText(
    'נמצאו פחות מ־20 רשומות תואמות. המדגם קטן מדי להצגת אחוזים.',
  );
  await expect(output).toBeEmpty();
  expect(requests()).toBe(1);
});

test('ownership chart groups a small residual without exposing its count or the companion category', async ({
  page,
}) => {
  const { status, output, requests } = await runLookup(page, {
    phase: 'pooled',
  });
  await expect(status).toHaveText(/מדגם של 20.*לא מכלל הצי/);
  const chart = output
    .getByRole('heading', { name: 'בעלות', exact: true })
    .locator('..');
  await expect(chart.getByRole('listitem')).toHaveCount(2);
  await expect(chart.getByText(/בעלות סינתטית א׳.*55%/)).toBeVisible();
  await expect(chart.getByText(/קטגוריות שאוחדו.*45%/)).toBeVisible();
  await expect(chart.getByText(/בעלות סינתטית [בג]׳/)).toHaveCount(0);
  const pooled = chart.locator('meter[aria-label="קטגוריות שאוחדו מתוך 20"]');
  await expect(pooled).toHaveAttribute('value', '9');
  await expect(pooled).toHaveAttribute('max', '20');
  expect(requests()).toBe(2);
});

for (const fault of [
  'nonempty',
  'nonboolean',
  'missing-estimate',
  'estimated',
] as const)
  test(`ownership sampler rejects a ${fault} count frame`, async ({ page }) => {
    const { status, output, requests } = await runLookup(page, {
      phase: 'frame',
      fault,
    });
    await expect(status).toHaveText(
      'מדגם הבעלות אינו זמין כרגע. אפשר לנסות שוב.',
    );
    await expect(output).toBeEmpty();
    expect(requests()).toBe(1);
  });

test('explicitly exact empty count frame preserves a valid sample', async ({
  page,
}) => {
  const { status, output, requests } = await runLookup(page, {
    phase: 'valid',
  });
  await expect(status).toHaveText(
    'שנתון 2010 · מדגם של 20 כלי רכב פעילים ממאגר הרישוי, לא מכלל הצי',
  );
  await expect(output.locator('meter')).not.toHaveCount(0);
  expect(requests()).toBe(2);
});

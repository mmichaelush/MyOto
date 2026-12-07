import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

test('model-year specifications show approval and WLTP only for variants with official values', async ({
  page,
}) => {
  const snapshot = JSON.parse(
    await readFile(
      new URL('../../src/data/catalog.json', import.meta.url),
      'utf8',
    ),
  );
  const rows = snapshot.makes
    .find((make) => make.id === 'toyota')
    .models.find((model) => model.id === 'corolla')
    .records.filter((row) => row.year === 2021);
  const specs = rows.flatMap((row) =>
    row.variants.map((variant) => variant[4]),
  );
  expect(specs.length).toBeGreaterThan(0);

  await page.goto('/MyOto/models/toyota/corolla/2021/');
  const section = page.locator('section').filter({
    has: page.getByRole('heading', { name: 'גרסאות וקודי דגם' }),
  });
  const variants = section.locator('tbody td ul > li');
  await expect(variants).toHaveCount(specs.length);
  const approval = section.getByText(/^סוג תקינה /);
  const wltp = section.getByText(/^פליטת CO₂ לפי WLTP /);
  await expect(approval).toHaveText(
    specs.flatMap((spec) =>
      spec?.typeApproval ? ['סוג תקינה ' + spec.typeApproval] : [],
    ),
  );
  await expect(wltp).toHaveText(
    specs.flatMap((spec) =>
      spec?.wltpCo2 == null
        ? []
        : [
            'פליטת CO₂ לפי WLTP ' +
              new Intl.NumberFormat('he-IL').format(spec.wltpCo2) +
              ' גרם לק״מ',
          ],
    ),
  );
  const detailLocations = await variants.evaluateAll((items) =>
    items.map((item) =>
      [...item.querySelectorAll('small')]
        .map((detail) => detail.textContent.trim())
        .filter((text) => /^(?:סוג תקינה |פליטת CO₂ לפי WLTP )/.test(text))
        .map((text) => (text.startsWith('פליטת') ? 'wltp' : 'approval')),
    ),
  );
  expect(detailLocations).toEqual(
    specs.map((spec) => [
      ...(spec?.typeApproval ? ['approval'] : []),
      ...(spec?.wltpCo2 == null ? [] : ['wltp']),
    ]),
  );
  await expect(
    section.getByText(/לא על מדידה או אימות לרכב מסוים/),
  ).toHaveCount(
    specs.some((spec) => spec?.typeApproval || spec?.wltpCo2 != null) ? 1 : 0,
  );
});

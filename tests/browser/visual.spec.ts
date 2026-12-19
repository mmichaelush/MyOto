import { expect, test, type Page } from '@playwright/test';
import { modelSources, primary, resources } from '../../src/data/sources';
import { formatPlate } from '../../src/domain/plate';
import {
  installOfflineRegistry,
  type OfflineRegistryHandler,
} from './fixtures/offline-registry';

const registration = '00000061';
const bike = '00000062';
const collision = '00000063';
const missing = '00000064';
const partial = '00000065';
const onlyRecall = '00000066';
// These selectors are confined to this mock; they are not declared reserved registrations.
const selectors = new Map(
  [registration, bike, collision, missing, partial, onlyRecall].map((value) => [
    Number(value),
    value,
  ]),
);
test.use({ serviceWorkers: 'block' });

const guards = new WeakMap<
  Page,
  Awaited<ReturnType<typeof installOfflineRegistry>>
>();
test.afterEach(({ page }) => guards.get(page)?.assertNoUnexpectedTraffic());

async function fixtures(
  page: Page,
  requested: string[] = [],
  expiry = '2027-04-07',
  includeCounts = false,
) {
  await page.clock.setFixedTime(new Date('2026-11-23T10:00:00Z'));
  const baseURL = test.info().project.use.baseURL;
  if (!baseURL) throw new Error('Expected an offline loopback preview');
  const hold = {
    anchors: undefined as Promise<void> | undefined,
    shard: undefined as Promise<void> | undefined,
    failRecall: false,
  };
  const registry = new Map<string, OfflineRegistryHandler>();
  const targets = [
    ...primary,
    ...modelSources,
    'private_cars_2',
    'history_1',
    'history_2',
    'disabledPermit',
    'safetyDiscount',
    'filters',
    'busFleet',
    'anchors',
    'recall',
    'campaigns',
  ] as const;
  for (const key of targets) {
    const source = resources[key].id;
    registry.set(source, async (search) => {
      const query = JSON.parse(search.get('filters') ?? '{}');
      requested.push(source);
      const plate = selectors.get(
        Number(
          query.mispar_rechev ??
            query.mispar_tzama ??
            query.MISPAR_RECHEV ??
            '',
        ),
      );
      if (key === 'anchors') await hold.anchors;
      if (plate === partial && key === 'private_cars_1') return { status: 404 };
      if ((plate === partial || hold.failRecall) && key === 'recall')
        return { status: 404 };
      const records = [];
      if (
        (plate === registration || plate === collision) &&
        source === resources.private_cars_1.id
      ) {
        records.push({
          mispar_rechev: Number(plate),
          sug_degem: 'P',
          tozeret_cd: 839,
          degem_cd: 218,
          shnat_yitzur: 2021,
          tozeret_nm: 'טויוטה',
          kinuy_mishari: 'COROLLA',
          degem_nm: 'E210',
          baalut: 'פרטי',
          misgeret: 'synthetic-qa-v001',
          shilda: 'synthetic-qa-v001',
          mispar_manoa: 'synthetic-e1',
          sug_delek_nm: 'בנזין',
          tzeva_rechev: 'לבן',
          nefach_manoa: 1798,
          koah_sus: 122,
          automatic_ind: 1,
          ramat_gimur: 'STYLE',
          tokef_dt: expiry,
          mivchan_acharon_dt: '2026-04-07',
          mispar_kariot_avir: 7,
          abs_ind: 1,
          mishkal_kolel: 1845,
          zmig_kidmi: '205/55R16',
          zmig_ahori: '205/55R16',
          kvutzat_zihum: 3,
        });
      }
      if (plate === bike && source === resources.twoWheeled.id) {
        records.push({
          mispar_rechev: Number(plate),
          shnat_yitzur: 2022,
          tozeret_nm: 'הונדה',
          kinuy_mishari: 'CB500X',
          sug_rechev_nm: 'אופנוע',
          nefach_manoa: 471,
          koah_sus: 47,
          tokef_dt: '2027-06-17',
        });
      }
      if (plate === collision && source === resources.cme.id) {
        records.push({
          mispar_tzama: Number(plate),
          sug_tzama_nm: 'מחפר זחלי',
          shilda_totzar_en_nm: 'CATERPILLAR',
          tokef_date: '2027-05-01',
        });
      }
      if (plate === registration && source === resources.history_1.id) {
        records.push({
          mispar_rechev: Number(plate),
          mispar_manoa: 'synthetic-e1',
          kilometer_test_aharon: 86541,
        });
      }
      if (plate === registration && source === resources.history_2.id) {
        records.push(
          ...Array.from({ length: 8 }, (_row, index) => ({
            _id: index + 1,
            mispar_rechev: Number(plate),
            baalut_dt: 202101 + index,
            baalut: index === 1 ? 'ליסינג' : 'פרטי',
          })),
        );
      }
      if (
        (plate === registration || plate === onlyRecall) &&
        source === resources.recall.id
      ) {
        records.push({
          MISPAR_RECHEV: Number(plate),
          RECALL_ID: 501,
          TAARICH_PTICHA: '2026-10-03',
          SUG_TAKALA: 'מערכת בלימה',
          TEUR_TAKALA: 'יש לתאם בדיקה עם היבואן.',
        });
      }
      if (source === resources.campaigns.id && query.RECALL_ID?.includes(501)) {
        records.push({
          RECALL_ID: 501,
          OFEN_TIKUN: 'החלפת רכיב במערכת הבלימה',
          YEVUAN_TEUR: 'שם היבואן',
          TELEPHONE: '03-555-5555',
          WEBSITE: 'mailto:offline-fixture@example.invalid',
        });
      }
      if (
        includeCounts &&
        source === resources.modelCounts.id &&
        query.degem_cd === 218
      ) {
        records.push({
          ...query,
          mispar_rechavim_pailim: 300,
          mispar_rechavim_le_pailim: 12,
        });
      }
      if (source === resources.modelDetails.id && query.degem_cd === 218) {
        records.push({
          ...query,
          ramat_gimur: 'STYLE',
          kosher_grira_im_blamim: 750,
          kosher_grira_bli_blamim: 0,
        });
      }
      return { records };
    });
  }
  const guard = await installOfflineRegistry(page.context(), {
    appOrigin: new URL(baseURL).origin,
    allowInitialBlankPage: true,
    registry,
    async onAppRequest(path) {
      if (path === '/MyOto/models/lookup/8.json') await hold.shard;
    },
  });
  guards.set(page, guard);
  return hold;
}

for (const width of [390, 1366]) {
  test(`home and report at ${width}px`, async ({ page }) => {
    await fixtures(page);
    await page.setViewportSize({ width, height: 850 });
    await page.goto('/MyOto/');
    await expect(page).toHaveTitle('בדיקת רכב לפי מספר רישוי | MyOto');
    await expect(page.locator('#vehicle-form input')).toHaveCount(1);
    await expect(page.locator('#vehicle-form select')).toHaveCount(0);
    await expect(page).toHaveScreenshot(`home-${width}.png`);
    await page.getByLabel('מספר רישוי או צמ״ה').fill(formatPlate(registration));
    await page.getByLabel('מספר רישוי או צמ״ה').press('Enter');
    await expect(
      page.getByRole('heading', { name: 'היסטוריית בעלויות' }),
    ).toBeVisible({ timeout: 15000 });
    await expect(
      page
        .locator('[data-section-id="registration"]')
        .getByText('תאריך טסט אחרון'),
    ).toBeVisible();
    await expect(
      page
        .locator('[data-section-id="dimensions"]')
        .getByText('כושר גרירה עם בלמים'),
    ).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'מועדים ברישוי' }),
    ).toHaveCount(0);
    const yearLink = page.getByRole('link', { name: 'לדף דגם ושנתון' });
    await expect(yearLink).toHaveAttribute('href', /toyota\/corolla\/2021\/$/);
    expect((await yearLink.boundingBox())?.height).toBe(
      (await page.getByRole('button', { name: 'שיתוף קישור' }).boundingBox())
        ?.height,
    );
    await expect(
      page.locator(
        '.data-section a[href*="gov.il"], .data-metric a[href*="gov.il"]',
      ),
    ).toHaveCount(0);
    await expect(
      page.locator('.data-row').filter({ hasText: 'מספר שלדה' }),
    ).toHaveCount(1);
    // Long mobile layouts can wrap text onto a different line in Chromium on Linux.
    // Compare the same viewport there and verify the long table independently.
    const mobile = width === 390;
    await expect(page).toHaveScreenshot(`report-${width}.png`, {
      fullPage: !mobile,
      maxDiffPixelRatio: mobile ? 0.04 : 0.025,
    });
    await expect(
      page
        .getByRole('region', { name: 'היסטוריית בעלויות' })
        .locator('tbody tr'),
    ).toHaveCount(8);
    await page
      .getByRole('link', { name: 'רשומת ריקול במאגר ההגבלות', exact: true })
      .click();
    await expect(page).toHaveURL(/#vehicle-recall$/);
    await expect(page.getByText('החלפת רכיב במערכת הבלימה')).toBeVisible();
    await page.goBack();
    await expect(
      page.getByRole('heading', { name: 'היסטוריית בעלויות' }),
    ).toBeVisible();
  });
}

test('collision, incomplete and empty lookups remain distinguishable', async ({
  page,
}) => {
  await fixtures(page);
  await page.setViewportSize({ width: 390, height: 850 });
  await page.goto(`/MyOto/?search=${collision}`);
  await expect(
    page.getByRole('heading', { name: 'נמצאו שני כלים עם אותו מספר' }),
  ).toBeVisible({ timeout: 15000 });
  await expect(page.locator('#report')).not.toHaveAttribute(
    'aria-busy',
    'true',
  );
  await expect(page).toHaveScreenshot('collision-390.png');
  await page.getByRole('button', { name: /צמ״ה/ }).click();
  await expect(page).toHaveURL(/type=equipment/);
  await expect(
    page.getByRole('heading', { name: 'CATERPILLAR' }),
  ).toBeFocused();
  await expect(page.getByText('טויוטה')).toHaveCount(0);
  await page.goto(`/MyOto/?search=${partial}`);
  await expect(page.getByRole('heading', { name: 'הבדיקה חלקית' })).toBeVisible(
    { timeout: 15000 },
  );
  await expect(page.getByText(/בצמ״ה לא נמצאה התאמה/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'נסה שוב' })).toBeVisible();
  await expect(page).toHaveScreenshot('partial-390.png');
  await page.goto(`/MyOto/?search=${missing}`);
  await expect(
    page.getByRole('heading', { name: 'לא נמצאה התאמה' }),
  ).toBeVisible({ timeout: 15000 });
});

test('the main search includes recall even without a matching registry identity', async ({
  page,
}) => {
  const requested: string[] = [];
  await fixtures(page, requested);
  await page.setViewportSize({ width: 390, height: 850 });
  await page.goto('/MyOto/');
  const input = page.getByLabel('מספר רישוי או צמ״ה');
  await input.fill(onlyRecall);
  await input.press('Enter');
  await expect(
    page.getByText('נמצאה קריאת שירות במאגר ההגבלות.'),
  ).toBeVisible();
  await expect(page.locator('#report')).not.toHaveAttribute(
    'aria-busy',
    'true',
  );
  await expect(page.getByRole('link', { name: 'אתר היבואן' })).toHaveCount(0);
  await expect(page.getByText('החלפת רכיב במערכת הבלימה')).toBeVisible();
  expect(new Set(requested).size).toBe(21);
  expect(requested.filter((id) => id === resources.recall.id)).toHaveLength(1);
  expect(requested).toContain(resources.campaigns.id);
  await expect(
    page.getByText('לא נמצאה רשומת רישוי במספר שהוזן.'),
  ).toBeVisible();
  for (const width of [1440, 1366, 1024, 768, 430, 390, 360]) {
    await page.setViewportSize({ width, height: 850 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
  }
  await page.setViewportSize({ width: 390, height: 850 });
  await expect(page).toHaveScreenshot('recall-390.png', {
    maxDiffPixelRatio: 0.04,
  });
  await input.fill(missing);
  await input.press('Enter');
  await expect(
    page.getByRole('heading', { name: 'לא נמצאה התאמה', exact: true }),
  ).toBeVisible();
  await expect(page.locator('#vehicle-recall')).toHaveCount(0);
  await input.fill(partial);
  await input.press('Enter');
  await expect(
    page.getByRole('heading', { name: 'הבדיקה חלקית' }),
  ).toBeVisible();
  await expect(page.locator('#vehicle-recall')).toHaveCount(0);
  await page.locator('#report-sources > summary').click();
  await expect(
    page
      .locator('#report-sources summary')
      .filter({ hasText: /ריקול.*אינו זמין/ }),
  ).toBeVisible();
});

for (const [label, plate] of [
  ['collision', collision],
  ['recall only', onlyRecall],
] as const) {
  test(`shows proven ${label} while a secondary source is still pending`, async ({
    page,
  }) => {
    const hold = await fixtures(page);
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    hold.anchors = pending;
    try {
      await page.goto(`/MyOto/?search=${plate}`);
      const report = page.locator('#report');
      const choice = page.getByRole('button', { name: /רכב ברישוי רגיל/ });
      if (plate === collision) {
        await expect(choice).toBeDisabled();
        await expect(page.locator('.vehicle-heading')).toHaveCount(0);
      } else {
        await expect(page.locator('#vehicle-recall')).toBeVisible();
        await expect(
          page.getByText('לא נמצאה רשומת רישוי במספר שהוזן.'),
        ).toHaveCount(0);
      }
      await expect(report).toHaveAttribute('aria-busy', 'true');
      finish();
      await expect(report).not.toHaveAttribute('aria-busy', 'true');
      if (plate === collision) await expect(choice).toBeEnabled();
      else await expect(page.locator('#vehicle-recall')).toHaveCount(1);
    } finally {
      finish();
    }
  });
}

test('explains a failed recall check when both vehicle registries are empty', async ({
  page,
}) => {
  const hold = await fixtures(page);
  hold.failRecall = true;
  await page.goto(`/MyOto/?search=${missing}`);
  await expect(
    page.getByRole('heading', { name: 'לא נמצאה התאמה' }),
  ).toBeVisible();
  await expect(
    page
      .locator('#report')
      .getByText('לא נמצאה התאמה ברישוי ובצמ״ה. בדיקת המקורות חלקית.'),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'נסה שוב' })).toBeVisible();
  await expect(page.locator('#vehicle-recall')).toHaveCount(0);
});

test('comparison keeps plate-based recall and reports missing Clipboard support', async ({
  page,
}) => {
  await fixtures(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined });
  });
  await page.goto(`/MyOto/compare/?a=${onlyRecall}&b=${registration}`);
  const recallOnly = page.locator('.compare-card').first();
  await expect(recallOnly.getByRole('heading')).toHaveText('רכב לא נמצא');
  await expect(recallOnly.getByText('נמצאה רשומה')).toBeVisible();
  await page.getByRole('button', { name: 'העתקת קישור להשוואה' }).click();
  await expect(page.locator('#comparison-status')).toHaveText(
    'אפשר להעתיק את קישור ההשוואה משורת הכתובת.',
  );
  await page.goto(`/MyOto/compare/?a=${missing}&b=${registration}`);
  const empty = page.locator('.compare-card').first();
  await expect(empty.getByRole('heading')).toHaveText('רכב לא נמצא');
  await expect(empty.getByText('מאגר הגבלות ריקול')).toHaveCount(0);
  await expect(
    page.getByRole('row', { name: /כושר גרירה עם בלמים.*750/ }),
  ).toBeVisible();
  await expect(
    page.getByRole('rowheader', { name: 'כושר גרירה עם בלמים' }),
  ).toHaveCSS('display', 'table-cell');
  await expect(
    page.getByRole('region', { name: 'היסטוריית בעלויות' }),
  ).toBeVisible();
});

test('report controls keep their location and section order survives reload', async ({
  page,
}) => {
  const hold = await fixtures(page);
  let releaseModel!: () => void;
  const pendingModel = new Promise<void>((resolve) => (releaseModel = resolve));
  hold.shard = pendingModel;
  await page.setViewportSize({ width: 390, height: 850 });
  await page.goto(`/MyOto/?search=${registration}`);
  const more = page.locator('.report-more > summary');
  await expect(more).toHaveText('עוד פעולות', { timeout: 15000 });
  const closed = await more.evaluate((node) => ({
    x: node.getBoundingClientRect().x + scrollX,
    y: node.getBoundingClientRect().y + scrollY,
  }));
  releaseModel();
  await expect(
    page.getByRole('link', { name: 'לדף דגם ושנתון' }),
  ).toBeVisible();
  await more.click();
  await expect(more).toHaveText('הסתר פעולות');
  const open = await more.evaluate((node) => ({
    x: node.getBoundingClientRect().x + scrollX,
    y: node.getBoundingClientRect().y + scrollY,
  }));
  expect(open?.x).toBeCloseTo(closed?.x ?? 0, 0);
  expect(open?.y).toBeCloseTo(closed?.y ?? 0, 0);
  await more.click();
  await page.getByRole('button', { name: 'סידור הדוח' }).click();
  const section = page.locator('#vehicle-details > section').first();
  const title = (await section.locator('h3').textContent())!;
  await section.getByRole('button', { name: `הזזת ${title} למטה` }).focus();
  await page.keyboard.press('Enter');
  await expect(
    page.locator('#vehicle-details > section').nth(1).locator('h3'),
  ).toHaveText(title);
  await page.reload();
  await expect(
    page.locator('#vehicle-details > section').nth(1).locator('h3'),
  ).toHaveText(title);
  await page.setViewportSize({ width: 1280, height: 920 });
  await expect(
    page.getByRole('button', { name: 'סידור הדוח' }),
  ).toHaveAttribute('aria-pressed', 'false');
  const handle = page
    .locator('#vehicle-details > section')
    .nth(1)
    .locator('.drag-handle');
  await handle.scrollIntoViewIfNeeded();
  const source = (await handle.boundingBox())!;
  const target = (await section.locator('h3').boundingBox())!;
  await page.mouse.move(
    source.x + source.width / 2,
    source.y + source.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    target.x + target.width / 2,
    target.y + target.height / 2,
    { steps: 8 },
  );
  await page.mouse.up();
  await expect(section.locator('h3')).toHaveText(title);
  await page.getByRole('button', { name: 'סידור הדוח' }).click();
  await page.getByRole('button', { name: 'שחזור סדר ברירת המחדל' }).click();
  await expect(section).toHaveAttribute('data-section-id', 'identity');
  expect(
    await page.evaluate(() => localStorage.getItem('myoto-report-order-v2')),
  ).toBeNull();
});

test('legacy local readings are removed and do not trigger mileage warnings', async ({
  page,
}) => {
  await fixtures(page, [], '2026-11-01');
  await page.addInitScript(() => {
    localStorage.setItem(
      'myoto-test-mileage',
      JSON.stringify([{ key: 'old-vehicle', date: '2025-04-07', km: 90210 }]),
    );
  });
  await page.goto('/MyOto/');
  await page.getByLabel('מספר רישוי או צמ״ה').fill(registration);
  await page.getByLabel('מספר רישוי או צמ״ה').press('Enter');
  await expect(
    page.locator('.report-metrics').getByText('תוקף הרישיון פג לפני 22 ימים'),
  ).toBeVisible();
  await expect(
    page
      .locator('.report-summary')
      .getByText('קריאת נסועה אחרונה', { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'נמדדה ירידה בקילומטראז׳' }),
  ).toHaveCount(0);
  expect(
    await page.evaluate(() => localStorage.getItem('myoto-test-mileage')),
  ).toBeNull();
});

test('lazy catalog actions and mileage comparisons stay with their own report', async ({
  page,
}) => {
  const hold = await fixtures(page);
  let release!: () => void;
  const pending = new Promise<void>((resolve) => (release = resolve));
  hold.shard = pending;
  await page.goto(`/MyOto/?search=${registration}`);
  const comparison = page.getByRole('heading', {
    name: 'נסועה בהשוואה למדגם השנתון',
  });
  const model = page.getByRole('link', { name: 'לדף דגם ושנתון' });
  try {
    await expect(comparison).toHaveCount(1);
    const plate = page.getByLabel('מספר רישוי או צמ״ה');
    await plate.fill(bike);
    await plate.press('Enter');
    await expect(page.locator('.vehicle-heading')).toContainText('CB500X');
    release();
    await expect(comparison).toHaveCount(0);
    await expect(model).toHaveCount(0);
    await plate.fill(registration);
    await plate.press('Enter');
    await expect(model).toHaveCount(1);
    await expect(comparison).toHaveCount(1);
  } finally {
    release();
  }
});

test('moves a card by touch and keeps sections that were absent from saved preferences', async ({
  page,
  context,
}) => {
  await fixtures(page);
  await page.setViewportSize({ width: 768, height: 1000 });
  await page.addInitScript(() => {
    if (!localStorage.getItem('myoto-report-order-v2'))
      localStorage.setItem(
        'myoto-report-order-v2',
        JSON.stringify(['engine', 'future-section', 'identity']),
      );
  });
  await page.goto(`/MyOto/?search=${registration}`);
  const cards = page.locator('#vehicle-details > section');
  await expect(cards.first()).toHaveAttribute('data-section-id', 'engine');
  await expect(
    page.locator('[data-section-id="ownership-history"]'),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'סידור הדוח' }),
  ).toHaveAttribute('aria-pressed', 'false');
  const grip = cards.first().locator('.drag-handle');
  await grip.scrollIntoViewIfNeeded();
  const origin = (await grip.boundingBox())!;
  const target = (await cards.nth(1).locator('.drag-handle').boundingBox())!;
  const client = await context.newCDPSession(page);
  const point = (box: typeof origin) => ({
    x: box.x + box.width / 2,
    y: box.y + box.height / 2,
  });
  await client.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [point(origin)],
  });
  await client.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [point(target)],
  });
  await client.send('Input.dispatchTouchEvent', {
    type: 'touchEnd',
    touchPoints: [],
  });
  await expect(cards.nth(1)).toHaveAttribute('data-section-id', 'engine');
  expect(
    await page.evaluate(() =>
      JSON.parse(localStorage.getItem('myoto-report-order-v2') ?? '[]'),
    ),
  ).toContain('future-section');
});

test('catalog and comparison render on a narrow tablet and print stays readable', async ({
  page,
}) => {
  await fixtures(page);
  await page.setViewportSize({ width: 768, height: 900 });
  await page.goto('/MyOto/models/mitsubishi/lancer/2010/');
  await expect(
    page.getByRole('heading', { name: 'גרסאות וקודי דגם' }),
  ).toBeVisible();
  await expect(page).toHaveScreenshot('catalog-year-768.png');
  await page.goto(`/MyOto/compare/?a=${registration}&b=${bike}`);
  await expect(page.getByRole('heading', { name: 'השוואת מפרט' })).toBeVisible({
    timeout: 15000,
  });
  await page.getByRole('button', { name: 'הבדלים בלבד' }).click();
  await expect(page.locator('tr.different:visible').first()).toBeVisible();
  await expect(page).toHaveScreenshot('comparison-768.png');
  await page.goto(`/MyOto/?search=${registration}`);
  await expect(
    page.getByRole('heading', { name: 'היסטוריית בעלויות' }),
  ).toBeVisible({ timeout: 15000 });
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('#vehicle-form')).toBeHidden();
  await expect(page).toHaveScreenshot('print-768.png', {
    maxDiffPixelRatio: 0.04,
  });
  const pdf = await page.pdf({ format: 'A4' });
  expect(
    pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length ?? 0,
  ).toBeGreaterThan(1);
});

test('catalog controls fit all audited widths', async ({ page }) => {
  await fixtures(page);
  await page.goto('/MyOto/models/');
  for (const width of [1440, 1366, 1024, 768, 430, 390, 360]) {
    await page.setViewportSize({ width, height: 850 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
  }
  await page.setViewportSize({ width: 390, height: 850 });
  await expect(page).toHaveScreenshot('catalog-home-390.png');
});

test('model counts link uses the same validated catalog destination', async ({
  page,
}) => {
  await fixtures(page, [], '2027-04-07', true);
  await page.goto(`/MyOto/?search=${registration}`);
  const counts = page.locator('[data-section-id="modelCounts"]');
  await expect(counts).toBeVisible({ timeout: 15000 });
  await expect(
    counts.getByRole('link', { name: 'לצפייה בדגם ושנתון' }),
  ).toHaveAttribute('href', /toyota\/corolla\/2021\/$/);
});

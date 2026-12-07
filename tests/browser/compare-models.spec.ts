import { expect, test } from '@playwright/test';

test('compares catalog years from a shared URL and exports CSV', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(
    '/MyOto/compare-models/?a=toyota%2Fcorolla%2F2021&b=mitsubishi%2Flancer%2F2010',
  );
  const table = page.getByRole('region', { name: 'טבלת השוואת דגמים' });
  await expect(table).toContainText(/COROLLA.*2021/i);
  await expect(table).toContainText(/LANCER.*2010/i);
  await expect(table).toContainText('קודי מנוע שנצפו');
  await expect(table).toContainText('חציון נסועה במדגם');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'הורדת השוואה כ־CSV' }).click();
  expect((await download).suggestedFilename()).toBe(
    'myoto-model-comparison.csv',
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    390,
  );
});
test('compares engine codes with counts scoped to the selected engines', async ({
  page,
}) => {
  await page.goto(
    '/MyOto/compare-models/?a=toyota%2Fcorolla%2F2021&b=mitsubishi%2Flancer%2F2010&engine-a=2ZR&engine-b=4A91',
  );
  const table = page.getByRole('region', { name: 'טבלת השוואת דגמים' });
  await expect(
    table.getByRole('columnheader', { name: /COROLLA.*2ZR/i }),
  ).toBeVisible();
  await expect(
    table.getByRole('columnheader', { name: /LANCER.*4A91/i }),
  ).toBeVisible();
  const observations = table.getByRole('row', {
    name: /תצפיות לקוד מנוע במרשם הפעיל/,
  });
  await expect(observations).toContainText('1,017');
  await expect(observations).toContainText('1,950');
  const mileage = table.getByText('חציון נסועה במדגם השנתון', { exact: true });
  await expect(mileage.locator('..')).toHaveText(/—.*—/);
  await page.getByLabel('הצגת הבדלים בלבד').check();
  await expect(mileage).toBeHidden();
  await expect(observations).toBeVisible();
});

test('adds, shares and removes a third model without changing the first two', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 760 });
  await page.goto(
    '/MyOto/compare-models/?a=toyota%2Fcorolla%2F2021&b=mitsubishi%2Flancer%2F2010',
  );
  const table = page.getByRole('region', { name: 'טבלת השוואת דגמים' });
  await expect(table.getByRole('columnheader')).toHaveCount(3);
  await page.getByRole('button', { name: 'הוספת דגם שלישי' }).click();
  const third = page.getByRole('group', { name: 'דגם ג׳' });
  await expect(third.getByLabel('יצרן')).toBeFocused();
  await third.getByLabel('יצרן').selectOption('kia');
  await third.locator('select[name="model"]').selectOption('kia/picanto');
  await third.getByLabel('שנת ייצור').selectOption('2017');
  await third.getByLabel('קוד מנוע').selectOption('G4LA');
  await page.getByRole('button', { name: 'השוואה', exact: true }).click();
  await expect(table.getByRole('columnheader')).toHaveCount(4);
  await expect(
    table.getByRole('columnheader', { name: /PICANTO.*G4LA/i }),
  ).toBeVisible();
  const url = new URL(page.url());
  expect(url.searchParams.get('c')).toBe('kia/picanto/2017');
  expect(url.searchParams.get('engine-c')).toBe('G4LA');
  await page.reload();
  await expect(table.getByRole('columnheader')).toHaveCount(4);
  const rate = table.getByRole('row', { name: /שיעור פעילים בספירות המקור/ });
  await expect(rate.getByRole('cell').nth(2)).toHaveText('—');
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: 'הורדת השוואה כ־CSV' }).click();
  const stream = await (await pending).createReadStream();
  const decoder = new TextDecoder();
  let csv = '';
  for await (const chunk of stream!)
    csv += decoder.decode(chunk, { stream: true });
  csv += decoder.decode();
  expect(csv).toMatch(/COROLLA.*LANCER.*PICANTO.*G4LA/i);
  expect(csv).toContain('שיעור פעילים בספירות המקור');
  expect(csv).toMatch(
    /מקור ומכנה לשיעור הפעילים.*5e87a7a1-2f6f-41c1-8aec-7216d52a6cf6/,
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  await page.getByRole('button', { name: 'הסרת דגם שלישי' }).click();
  await page.getByRole('button', { name: 'השוואה', exact: true }).click();
  await expect(table.getByRole('columnheader')).toHaveCount(3);
  expect(new URL(page.url()).searchParams.has('c')).toBe(false);
  expect(new URL(page.url()).searchParams.has('engine-c')).toBe(false);
});

test('an old shared engine link keeps its scope after a transient catalog failure', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 760 });
  let attempts = 0;
  await page.route('**/compare-models/toyota.json', async (route) => {
    attempts++;
    if (attempts === 1)
      await route.fulfill({ status: 503, body: 'Temporary catalog failure' });
    else await route.continue();
  });
  await page.goto(
    '/MyOto/compare-models/?a=toyota%2Fcorolla%2F2021&b=mitsubishi%2Flancer%2F2010&engine-a=2ZR&engine-b=4A91',
  );
  const original = page.url();
  const table = page.getByRole('region', { name: 'טבלת השוואת דגמים' });
  await expect(page.getByRole('status')).toContainText(
    'לא כל קודי המנוע מהקישור שוחזרו',
  );
  await expect(table).toBeHidden();
  await expect(
    page.getByRole('button', { name: 'הורדת השוואה כ־CSV' }),
  ).toBeHidden();

  await page.getByRole('button', { name: 'השוואה', exact: true }).click();
  await expect(table).toBeHidden();
  await expect(page).toHaveURL(original);
  expect(attempts).toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );

  await page.getByRole('button', { name: 'טעינת הקודים בקישור מחדש' }).click();
  await expect(
    table.getByRole('columnheader', { name: /COROLLA.*2ZR/i }),
  ).toBeVisible();
  await expect(
    table.getByRole('columnheader', { name: /LANCER.*4A91/i }),
  ).toBeVisible();
  await expect(page.getByRole('status')).toBeEmpty();
  expect(new URL(page.url()).searchParams.get('engine-a')).toBe('2ZR');
  expect(new URL(page.url()).searchParams.get('engine-b')).toBe('4A91');
  expect(attempts).toBe(2);
});

test('an obsolete engine in a three-way link requires explicit broader scope', async ({
  page,
}) => {
  await page.goto(
    '/MyOto/compare-models/?a=toyota%2Fcorolla%2F2021&b=mitsubishi%2Flancer%2F2010&c=kia%2Fpicanto%2F2017&engine-a=2ZR&engine-b=4A91&engine-c=OBSOLETE-FIXTURE',
  );
  const original = page.url();
  const table = page.getByRole('region', { name: 'טבלת השוואת דגמים' });
  const exportCsv = page.getByRole('button', { name: 'הורדת השוואה כ־CSV' });
  const third = page.getByRole('group', { name: 'דגם ג׳' });
  await expect(page.getByRole('status')).toContainText(
    'לא כל קודי המנוע מהקישור שוחזרו',
  );
  await expect(
    third.locator('select[name="engine"] option:checked'),
  ).toHaveText('הקוד מהקישור לא שוחזר');
  await expect(table).toBeHidden();
  await expect(exportCsv).toBeHidden();
  await page.getByRole('button', { name: 'השוואה', exact: true }).click();
  await expect(table).toBeHidden();
  await expect(page).toHaveURL(original);

  await page
    .getByRole('button', { name: 'השוואה בלי הסינונים שלא שוחזרו' })
    .click();
  await expect(table.getByRole('columnheader')).toHaveCount(4);
  await expect(
    table.getByRole('columnheader', { name: /COROLLA.*2ZR/i }),
  ).toBeVisible();
  await expect(
    table.getByRole('columnheader', { name: /LANCER.*4A91/i }),
  ).toBeVisible();
  await expect(
    table.getByRole('columnheader', { name: /PICANTO.*2017/i }),
  ).toBeVisible();
  await expect(exportCsv).toBeVisible();
  const params = new URL(page.url()).searchParams;
  expect(params.get('engine-a')).toBe('2ZR');
  expect(params.get('engine-b')).toBe('4A91');
  expect(params.has('engine-c')).toBe(false);
  expect(params.get('c')).toBe('kia/picanto/2017');
});

test('changing one model year does not discard another unresolved engine', async ({
  page,
}) => {
  await page.goto(
    '/MyOto/compare-models/?a=toyota%2Fcorolla%2F2021&b=mitsubishi%2Flancer%2F2010&c=kia%2Fpicanto%2F2017&engine-a=OLD-FIRST&engine-b=4A91&engine-c=OLD-THIRD',
  );
  const table = page.getByRole('region', { name: 'טבלת השוואת דגמים' });
  const first = page.getByRole('group', { name: 'דגם א׳' });
  const third = page.getByRole('group', { name: 'דגם ג׳' });
  const recovery = page.getByRole('button', {
    name: 'השוואה בלי הסינונים שלא שוחזרו',
  });
  await expect(recovery).toBeVisible();
  await first.getByLabel('שנת ייצור').selectOption('2020');
  await expect(recovery).toBeVisible();
  await page.getByRole('button', { name: 'השוואה', exact: true }).click();
  await expect(table).toBeHidden();
  expect(new URL(page.url()).searchParams.get('engine-c')).toBe('OLD-THIRD');

  await third.getByLabel('קוד מנוע').selectOption('G4LA');
  await expect(recovery).toBeHidden();
  await page.getByRole('button', { name: 'השוואה', exact: true }).click();
  await expect(
    table.getByRole('columnheader', { name: /COROLLA.*2020/i }),
  ).toBeVisible();
  await expect(
    table.getByRole('columnheader', { name: /PICANTO.*G4LA/i }),
  ).toBeVisible();
  const params = new URL(page.url()).searchParams;
  expect(params.has('engine-a')).toBe(false);
  expect(params.get('engine-b')).toBe('4A91');
  expect(params.get('engine-c')).toBe('G4LA');
});

test('qualifies model-year safety levels by the available specification coverage in UI and CSV', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 760 });
  const comparison =
    '/MyOto/compare-models/?a=toyota%2Fauris%2F2017&b=toyota%2Fcorolla%2F2021&c=mitsubishi%2Flancer%2F2010';
  const label = 'רמות אבזור בטיחותי במפרטי השנתון';
  await page.goto(comparison);
  const safety = page.getByRole('row', { name: new RegExp(label) });
  const expected = [
    'רמות שנצפו: 1 (1 מתוך 5 מפרטים)',
    'רמות שנצפו: 1 · 2 (22 מתוך 22 מפרטים)',
    'לא נמצאה רמה במפרטים (0 מתוך 9 מפרטים)',
  ];
  await expect(safety.getByRole('cell')).toHaveText(expected);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );

  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: 'הורדת השוואה כ־CSV' }).click();
  const stream = await (await pending).createReadStream();
  const decoder = new TextDecoder();
  let csv = '';
  for await (const chunk of stream!) {
    csv += decoder.decode(chunk, { stream: true });
  }
  csv += decoder.decode();
  const safetyCsv = csv.split(/\r?\n/).find((line) => line.includes(label));
  expect(safetyCsv).toBe(
    [label, ...expected].map((cell) => `"${cell}"`).join(','),
  );

  await page.goto(comparison + '&engine-b=2ZR');
  await expect(safety.getByRole('cell')).toHaveText([
    expected[0],
    'אין נתון לקוד המנוע שנבחר',
    expected[2],
  ]);
});

test('an old shard remains unqualified while an explicit level zero is displayed', async ({
  page,
}) => {
  await page.route('**/compare-models/toyota.json', async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    delete json.auris['2017'].safetyCoverage;
    // The current snapshot has no level-zero examples.
    json.corolla['2021'].safety = ['0'];
    json.corolla['2021'].safetyCoverage = { known: 1, total: 22 };
    await route.fulfill({ response, json });
  });
  await page.goto(
    '/MyOto/compare-models/?a=toyota%2Fauris%2F2017&b=toyota%2Fcorolla%2F2021',
  );
  const safety = page.getByRole('row', {
    name: /רמות אבזור בטיחותי במפרטי השנתון/,
  });
  await expect(safety.getByRole('cell')).toHaveText([
    'אין נתוני כיסוי',
    'רמות שנצפו: 0 (1 מתוך 22 מפרטים)',
  ]);
});

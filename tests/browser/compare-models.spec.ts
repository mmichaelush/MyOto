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
  await third.getByLabel('דגם', { exact: true }).selectOption('kia/picanto');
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

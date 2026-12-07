import { expect, test, type Download } from '@playwright/test';

async function readCsv(download: Download) {
  const stream = await download.createReadStream();
  let contents = '';
  stream.setEncoding('utf8');
  for await (const chunk of stream) contents += chunk;
  return contents;
}

test('exports only the current comparison as a local UTF-8 CSV', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/MyOto/vehicle-cost/?unit=electric&note=not-for-the-export');
  const button = page.getByRole('button', {
    name: 'הורדת השוואת עלויות כ־CSV',
  });
  await expect(button).toBeHidden();
  await page.getByLabel('נסועה שנתית בק״מ').fill('10000');
  const a = page.getByRole('group', { name: 'רכב א׳' });
  const b = page.getByRole('group', { name: 'רכב ב׳' });
  await a.getByLabel('צריכת חשמל בקוט״ש ל־100 ק״מ').fill('18');
  await a.getByLabel('מחיר לקוט״ש בש״ח').fill('0.5');
  await a.getByLabel('ביטוח שנתי בש״ח').fill('4000');
  await b.getByLabel('צריכת דלק בליטרים ל־100 ק״מ').fill('7');
  await b.getByLabel('מחיר לליטר בש״ח').fill('7');
  await b.getByLabel('ביטוח שנתי בש״ח').fill('3000');
  await page.getByRole('button', { name: 'חישוב והשוואה' }).click();
  await expect(button).toBeVisible();
  const [first] = await Promise.all([
    page.waitForEvent('download'),
    button.press('Enter'),
  ]);
  expect(first.suggestedFilename()).toBe('myoto-vehicle-cost.csv');
  const csv = await readCsv(first);
  expect(csv.startsWith('\ufeff')).toBe(true);
  expect(csv).toContain('"נסועה שנתית לחישוב","ק״מ לשנה",10000,10000');
  expect(csv).toContain('"סה״כ לשנה","ש״ח",4900,7900');
  expect(csv).toContain('"עלות לק״מ","ש״ח לק״מ",0.49,0.79');
  expect(csv).toContain('לא נתון רשמי');
  expect(csv).not.toContain('not-for-the-export');

  await page.getByLabel('נסועה שנתית בק״מ').fill('0');
  await expect(button).toBeHidden();
  await page.getByRole('button', { name: 'חישוב והשוואה' }).click();
  const [second] = await Promise.all([
    page.waitForEvent('download'),
    button.click(),
  ]);
  expect(await readCsv(second)).toContain('"עלות לק״מ","ש״ח לק״מ","",""');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
});

test('invalidates the displayed result and CSV when the unit changes', async ({
  page,
}) => {
  await page.goto('/MyOto/vehicle-cost/');
  await page.getByLabel('נסועה שנתית בק״מ').fill('12000');
  for (const name of ['רכב א׳', 'רכב ב׳']) {
    const car = page.getByRole('group', { name });
    await car.getByLabel('צריכת דלק בליטרים ל־100 ק״מ').fill('7.5');
    await car.getByLabel('מחיר לליטר בש״ח').fill('7.5');
  }
  await page.getByRole('button', { name: 'חישוב והשוואה' }).click();
  const result = page.locator('#vehicle-cost-result');
  await expect(result).toBeVisible();
  await expect(result).toContainText('6,750');
  await page
    .getByRole('group', { name: 'רכב א׳' })
    .getByLabel('יחידת צריכה')
    .selectOption('electric');
  await expect(result).toBeHidden();
  await expect(
    page.getByRole('button', {
      name: 'הורדת השוואת עלויות כ־CSV',
    }),
  ).toBeHidden();
});

import { expect, test } from '@playwright/test';

test('synthetic history separates date evidence and works on mobile', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 780 });
  await page.goto('/MyOto/lab/history/');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
    'content',
    'noindex,follow',
  );
  await expect(
    page.getByText('כל הרשומות בעמוד סינתטיות.', { exact: false }),
  ).toBeVisible();
  await expect(page.getByText('2016-12 (חודש)', { exact: true })).toBeVisible();
  await expect(page.getByText('2016-12-01')).toHaveCount(0);
  await expect(
    page.getByText('2026-03-11 (יום)', { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText('2026-03-19 (יום)', { exact: true }),
  ).toBeVisible();
  await expect(page.getByText('לא אומת', { exact: true })).toBeVisible();
  await expect(page.getByText('ערכים סותרים מחייבים בירור.')).toBeVisible();
  await page.getByRole('radio', { name: 'מד־אוץ', exact: true }).focus();
  await page.keyboard.press('Space');
  await expect(page.getByRole('status')).toHaveText('2 רשומות מוצגות');
  await expect(
    page.getByRole('heading', { name: 'עלייה לכביש ורישום ראשון' }),
  ).toBeHidden();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(375);
});

test('joint timeline distinguishes evidence types and filters the new records', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 760 });
  await page.goto('/MyOto/lab/history/');
  const timeline = page.getByRole('list', { name: 'ראיות לפי מועד תצפית' });
  const rows = timeline.locator(':scope > li:visible');
  await expect(rows).toHaveCount(6);
  const conflict = rows.filter({ hasText: 'קריאת מד־אוץ בסתירה' });
  await expect(
    conflict.getByText('תצפיות סותרות', { exact: true }),
  ).toBeVisible();
  await expect(
    conflict.getByText('86,400 ק״מ ו־72,000 ק״מ', { exact: false }),
  ).toBeVisible();
  const testDocument = rows.filter({ hasText: 'קריאה ממבחן רישוי' });
  await expect(
    testDocument.getByText('מדידה מתועדת במבחן', { exact: true }),
  ).toBeVisible();

  await page.getByRole('radio', { name: 'בעלות', exact: true }).check();
  await expect(rows).toHaveCount(1);
  await expect(rows.getByText('תקופת בעלות במקור')).toBeVisible();
  await expect(rows.getByText('2026-Q2 (רבעון)')).toBeVisible();
  await expect(rows.getByText('2026-06-22 (יום)')).toBeVisible();
  await expect(rows.getByText('מועד מדידה')).toHaveCount(0);
  await expect(page.getByRole('status')).toHaveText('רשומה אחת מוצגת');

  await page.getByRole('radio', { name: 'רישוי', exact: true }).check();
  await expect(rows).toHaveCount(2);
  await expect(rows.first().getByRole('heading', { level: 2 })).toHaveText(
    'שינוי אפשרי בלוחית ובסיווג',
  );
  await expect(
    rows.first().getByText('אינם מוכיחים שינוי רישוי רשמי', { exact: false }),
  ).toBeVisible();
  await page.getByRole('radio', { name: 'הכול', exact: true }).check();
  await expect(page.getByRole('status')).toHaveText('6 רשומות מוצגות');
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });
  test('shows all synthetic evidence even without filters', async ({
    page,
    baseURL,
  }) => {
    await page.setViewportSize({ width: 320, height: 760 });
    if (!baseURL) throw new Error('Expected a configured preview URL');
    const siteOrigin = new URL(baseURL).origin;
    const external: string[] = [];
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.origin === siteOrigin) return route.continue();
      external.push(url.hostname);
      return route.abort();
    });
    await page.goto('/MyOto/lab/history/');
    await expect(
      page.getByRole('group', { name: 'סינון לפי סוג ראיה' }),
    ).toBeHidden();
    await expect(
      page
        .getByRole('list', { name: 'ראיות לפי מועד תצפית' })
        .locator(':scope > li:visible'),
    ).toHaveCount(6);
    await expect(
      page.getByText('כל הרשומות בעמוד סינתטיות.', { exact: true }),
    ).toBeVisible();
    const taxi = page.getByRole('region', {
      name: 'דוגמאות בדויות למונית לשעבר',
    });
    const limits = taxi.getByRole('region', {
      name: 'מה חסר כדי לאמת מעבר ישיר',
    });
    await expect(limits.getByRole('listitem')).toHaveText([
      /מספר שלדה תקין שהותאם במקורות נפרדים/,
      /ביטול ההקצאה הקודמת וראיה נפרדת להקצאת הלוחית הבאה/,
      /תאריך רשומה או צילום אינו תאריך כניסה לתוקף/,
      /ההקצאות אינן חופפות ושאין לוחית ממשיכה חלופית שלא הוכרעה/,
    ]);
    await expect(limits.getByText(/לוחית ב׳ וגם לוחית ג׳/)).toContainText(
      'שתיהן נשארות השערות. אין לבחור אחת לפי סדר הצילומים.',
    );
    const candidate = taxi.getByRole('region', {
      name: 'מועמד לקשר בין רישומים',
    });
    await expect(
      candidate.getByText('רשומת ביטול בדויה', { exact: true }),
    ).toBeVisible();
    await expect(
      candidate.getByText('צילום מרשם בדוי', { exact: true }),
    ).toBeVisible();
    await expect(candidate.getByText('תאריך ברשומת הביטול')).toBeVisible();
    await expect(candidate.getByText('תאריך צילום המרשם')).toBeVisible();
    await expect(candidate.getByText('סמל בדוי א׳ (מוסווה)')).toHaveCount(2);
    await expect(
      taxi
        .getByRole('region', { name: 'שיוך לא מוכרע' })
        .getByText('לא שמיש', { exact: true }),
    ).toBeVisible();
    const conflict = taxi.getByRole('region', { name: 'ראיות סותרות' });
    await expect(
      conflict.getByText('2026-07-22', { exact: true }),
    ).toBeVisible();
    await expect(
      conflict.getByText('2026-06-01', { exact: true }),
    ).toBeVisible();
    await expect(
      conflict.getByText('ללא הכרעה', { exact: false }),
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);
    expect(external).toEqual([]);
  });
});

import { expect, test } from '@playwright/test';

test('regional EV provenance and static attributed export agree on scope and counts', async ({
  browser,
  baseURL,
  request,
}) => {
  const context = await browser.newContext({
    baseURL,
    javaScriptEnabled: false,
    viewport: { width: 320, height: 800 },
  });
  try {
    const page = await context.newPage();
    await page.goto('/MyOto/electric/');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(
      page.getByRole('heading', { name: 'מקור, תקופה וכיסוי' }),
    ).toBeVisible();
    await expect(
      page.getByText('אין במקור מכנה תואם', { exact: false }),
    ).toBeVisible();
    await expect(
      page.getByText('האחוז בכל מחוז הוא חלקו', { exact: false }),
    ).toBeVisible();
    await page.locator('summary').filter({ hasText: 'המרכז' }).focus();
    await page.keyboard.press('Space');
    await expect(
      page.getByRole('region', { name: 'המרכז', exact: true }),
    ).toContainText('רחובות');
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(320);

    const legacyURL = '/MyOto/electric/counts.csv';
    const attributedURL = '/MyOto/electric/counts-with-metadata.csv';
    await expect(
      page.getByRole('link', { name: 'הורדת הנתונים כ־CSV' }),
    ).toHaveAttribute('href', legacyURL);
    await expect(
      page.getByRole('link', { name: 'הורדת CSV עם מקור וכיסוי' }),
    ).toHaveAttribute('href', attributedURL);
    const [legacy, attributed] = await Promise.all([
      request.get(legacyURL),
      request.get(attributedURL),
    ]);
    expect(legacy.ok()).toBeTruthy();
    expect(attributed.ok()).toBeTruthy();
    expect(attributed.headers()['content-type']).toMatch(/^text\/csv/i);

    const [legacyHeader, ...legacyRows] = (await legacy.text())
      .replace(/^\ufeff/, '')
      .trim()
      .split(/\r?\n/);
    const [attributedHeader, ...attributedRows] = (await attributed.text())
      .replace(/^\ufeff/, '')
      .trim()
      .split(/\r?\n/);
    expect(legacyHeader).toBe('"מחוז","נפה","בעלות","כמות"');
    expect(attributedHeader).toContain(
      `${legacyHeader},"מקור","מזהה משאב","עדכון מקור","מועד משיכה"`,
    );
    expect(attributedRows).toHaveLength(legacyRows.length);

    const source = await page
      .getByRole('link', { name: 'מאגר משרד התחבורה' })
      .getAttribute('href');
    const revision = await page
      .locator('#electric-source-revision')
      .getAttribute('datetime');
    const capture = await page
      .locator('#electric-capture-date')
      .getAttribute('datetime');
    const digits = (s: string | null) => Number(s?.replace(/\D/g, ''));
    const total = digits(
      await page.locator('#electric-fleet-total').textContent(),
    );
    const incomplete = digits(
      await page.locator('#electric-incomplete-breakdown').textContent(),
    );
    const parsedRows = legacyRows.map((row) => {
      const match = row.match(
        /^("(?:[^"]|"")*"),("(?:[^"]|"")*"),("(?:[^"]|"")*"),(\d+)$/,
      );
      expect(match).not.toBeNull();
      return {
        missing: match!.slice(1, 4).includes('""'),
        ownership: match![3].slice(1, -1).replaceAll('""', '"').trim(),
        count: Number(match![4]),
      };
    });
    expect(total).toBe(parsedRows.reduce((sum, row) => sum + row.count, 0));
    expect(total).toBeGreaterThan(0);
    const ownershipCounts = new Map<string, number>();
    for (const row of parsedRows) {
      ownershipCounts.set(
        row.ownership,
        (ownershipCounts.get(row.ownership) ?? 0) + row.count,
      );
    }
    const ownershipTable = page.getByRole('table', {
      name: 'כלי רכב חשמליים לפי סוג בעלות',
    });
    await expect(ownershipTable).toBeVisible();
    await expect(ownershipTable.locator('tbody tr')).toHaveCount(
      ownershipCounts.size,
    );
    const percent = new Intl.NumberFormat('he-IL', {
      style: 'percent',
      maximumFractionDigits: 1,
    });
    for (const [ownership, count] of ownershipCounts) {
      const row = ownershipTable.getByRole('row').filter({
        has: page.getByRole('rowheader', {
          name: ownership || 'בעלות לא זמינה',
          exact: true,
        }),
      });
      await expect(row).toHaveCount(1);
      const cells = row.getByRole('cell');
      expect(digits(await cells.nth(0).textContent())).toBe(count);
      await expect(cells.nth(1)).toHaveText(percent.format(count / total));
    }
    expect(incomplete).toBe(
      parsedRows
        .filter((row) => row.missing)
        .reduce((sum, row) => sum + row.count, 0),
    );
    expect(source).toMatch(/^https:\/\/data\.gov\.il\//);
    expect(revision).toMatch(/^\d{4}-\d\d-\d\dT/);
    expect(capture).toMatch(/^\d{4}-\d\d-\d\dT/);
    for (const [index, row] of attributedRows.entries()) {
      expect(row.startsWith(`${legacyRows[index]},"${source}",`)).toBeTruthy();
      expect(row).toContain(`,"${revision}","${capture}",`);
      expect(row).toContain(`,${total},${incomplete},"אין במקור מכנה תואם`);
    }
  } finally {
    await context.close();
  }
});

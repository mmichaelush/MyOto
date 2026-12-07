import { expect, test } from '@playwright/test';

test.describe('model monthly registration coverage', () => {
  test.use({ javaScriptEnabled: false, viewport: { width: 320, height: 800 } });
  const sectionName = 'רישום כלי רכב חדשים לפי חודש';

  test('explains missing coverage without presenting zero registrations', async ({
    page,
  }) => {
    await page.goto('/MyOto/models/mitsubishi/lancer/');
    const section = page.getByRole('region', { name: sectionName });
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(section).toContainText('אין רשומות חודשיות ששויכו לדגם זה');
    await expect(section).toContainText('אין להסיק מכך שלא נרשמו כלי רכב');
    await expect(section.getByRole('table')).toHaveCount(0);
    await expect(
      page.getByText('כלי רכב פעילים', { exact: true }),
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(320);

    const archive = section.getByRole('link', {
      name: 'לנתוני הרישום הארציים לפי חודש',
    });
    await archive.focus();
    await expect(archive).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/MyOto\/registrations\/$/);
  });

  test('keeps the available model series and provenance without JavaScript', async ({
    page,
  }) => {
    await page.goto('/MyOto/models/toyota/corolla/');
    const section = page.getByRole('region', { name: sectionName });
    await expect(section).not.toContainText(
      'אין רשומות חודשיות ששויכו לדגם זה',
    );
    await expect(section).toContainText('36 חודשי המקור האחרונים');
    await expect(
      section.getByRole('link', { name: 'מקור הספירות' }),
    ).toBeVisible();
    const disclosure = section.locator('summary');
    await disclosure.focus();
    await page.keyboard.press('Enter');
    const rows = section.getByRole('table').locator('tbody tr');
    await expect(rows.first()).toBeVisible();
    expect(await rows.count()).toBeGreaterThan(1);
    await expect(rows.first().getByRole('cell')).toHaveText(/^[\d,]+$/);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(320);
  });

  test('shows exact matched model counts, period, denominator and rate in RTL without JS', async ({
    page,
  }) => {
    await page.goto('/MyOto/models/toyota/corolla-cross/');
    const region = page.getByRole('region', {
      name: 'השוואה לאותה תקופה בשנה הקודמת',
    });
    await expect(region).toContainText('ינואר–אוקטובר 2026');
    await expect(region).toContainText('ינואר–אוקטובר 2025');
    await expect(region).toContainText('8,277');
    await expect(region).toContainText('7,797');
    await expect(region).toContainText('+6.16%');
    await expect(region).toContainText('אינו נתון מכירות או נתון על צי הרכב');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(320);
  });

  test('shows a coverage caveat instead of a rate on an incomplete model series', async ({
    page,
  }) => {
    await page.goto('/MyOto/models/toyota/corolla-hybrid/');
    const section = page.getByRole('region', { name: sectionName });
    await expect(section).toContainText('לא ניתן להציג השוואה לתקופה מקבילה');
    await expect(
      page.getByRole('region', { name: 'השוואה לאותה תקופה בשנה הקודמת' }),
    ).toHaveCount(0);
    await section.locator('summary').click();
    await expect(section.getByRole('table')).toBeVisible();
  });
});

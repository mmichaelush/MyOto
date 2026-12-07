import { expect, test } from '@playwright/test';

test.use({ javaScriptEnabled: false, viewport: { width: 320, height: 760 } });

test('keeps model, maker and adjacent-year destinations with shorter links', async ({
  page,
}, testInfo) => {
  const base = testInfo.project.metadata.siteRoot === true ? '/' : '/MyOto/';
  const path = base + 'models/toyota/corolla/2020/';
  await page.goto(path);
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  const nav = page.getByRole('navigation', { name: 'שנתונים של הדגם' });
  const model = nav.getByRole('link', { name: 'כל השנתונים' });
  await expect(model).toHaveAttribute('href', '../');
  const canonical = page.locator('link[rel=canonical]');
  await expect(canonical).toHaveAttribute(
    'href',
    new URL(path, 'https://mmichaelush.github.io').href,
  );
  await expect(nav.getByRole('link', { name: 'שנתון 2021' })).toHaveAttribute(
    'href',
    '../2021/',
  );
  await model.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(base + 'models/toyota/corolla/');
  const make = page
    .getByRole('navigation', { name: 'מיקום בקטלוג' })
    .getByRole('link')
    .last();
  await make.click();
  await expect(page).toHaveURL(base + 'models/toyota/');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
});

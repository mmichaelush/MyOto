import { expect, test } from '@playwright/test';

for (const width of [320, 768]) {
  test(`model actions stay separate and keyboard reachable at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.route('**/*', (route) =>
      new URL(route.request().url()).hostname === '127.0.0.1'
        ? route.continue()
        : route.abort(),
    );
    await page.goto('/MyOto/models/mitsubishi/lancer/2010/');

    const actions = page.getByRole('navigation', { name: 'כלים לדגם' });
    const compare = actions.getByRole('link', { name: 'השוואה לדגם נוסף' });
    const recalls = actions.getByRole('link', { name: 'קריאות שירות לפי דגם' });
    await expect(compare).toHaveAttribute(
      'href',
      '/MyOto/compare-models/?a=mitsubishi%2Flancer%2F2010',
    );
    await expect(recalls).toHaveAttribute(
      'href',
      '/MyOto/recalls/?make=mitsubishi&model=LANCER&year=2010',
    );
    await expect(compare).toBeVisible();
    await expect(recalls).toBeVisible();
    const spacing = await actions.evaluate((nav) => {
      const [compare, recalls] = [...nav.querySelectorAll('a')].map((link) =>
        link.getBoundingClientRect(),
      );
      const sameRow = Math.abs(compare.top - recalls.top) < 1;
      return {
        rtl: getComputedStyle(nav).direction === 'rtl',
        fits: nav.scrollWidth <= nav.clientWidth + 1,
        gap: sameRow
          ? compare.left - recalls.right
          : recalls.top - compare.bottom,
      };
    });
    expect(spacing.rtl).toBe(true);
    expect(spacing.fits).toBe(true);
    expect(spacing.gap).toBeGreaterThanOrEqual(7);
    await compare.focus();
    await page.keyboard.press('Tab');
    await expect(recalls).toBeFocused();
  });
}

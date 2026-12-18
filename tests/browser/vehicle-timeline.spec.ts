import { expect, test } from '@playwright/test';
import { resources } from '../../src/data/sources';
import { identityReportFixtures } from './fixtures/identity-report';
import { installOfflineRegistry } from './fixtures/offline-registry';

test('opens a single documented event by keyboard on a narrow report', async ({
  browser,
  baseURL,
}) => {
  if (!baseURL) throw new Error('Expected a local preview URL.');
  const context = await browser.newContext({
    baseURL,
    serviceWorkers: 'block',
    viewport: { width: 320, height: 760 },
  });
  const selector = '0062';
  const guard = await installOfflineRegistry(context, {
    appOrigin: new URL(baseURL).origin,
    registry: identityReportFixtures({
      selector,
      registration: [
        {
          misgeret: 'synthetic-qa-timeline',
          tozeret_nm: 'QA registry',
          rishum_rishon_dt: '2020-05',
          moed_aliya_lakvish: '2030-01-32',
        },
      ],
    }),
  });
  const page = await context.newPage();
  try {
    await page.goto(`/MyOto/?search=${selector}&type=registration`);
    const jump = page.getByRole('link', { name: 'ציר זמן' });
    const timeline = page.locator('#vehicle-timeline');
    await expect(jump).toBeVisible();
    await jump.focus();
    await page.keyboard.press('Enter');
    await expect(timeline).toHaveAttribute('open', '');
    await expect(timeline.locator('summary')).toBeFocused();
    const event = timeline.locator('tbody tr');
    await expect(event).toHaveCount(1);
    await expect(event).toContainText('רישום ראשון');
    await expect(event).toContainText('חודש מדווח');
    await expect(timeline.getByRole('combobox')).toHaveCount(0);
    const provenance = event.getByRole('link', {
      name: resources.private_cars_1.label,
    });
    await expect(provenance).toHaveAttribute(
      'href',
      '#timeline-source-private_cars_1',
    );
    await provenance.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/#timeline-source-private_cars_1$/);
    await expect(
      timeline
        .getByRole('list', { name: 'מקורות ציר הזמן' })
        .getByRole('link', { name: resources.private_cars_1.label }),
    ).toHaveAttribute('href', resources.private_cars_1.url);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(320);
    guard.assertNoUnexpectedTraffic();
  } finally {
    await context.close();
  }
});

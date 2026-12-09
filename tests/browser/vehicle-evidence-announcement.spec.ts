import { expect, test } from '@playwright/test';
import { identityReportFixtures } from './fixtures/identity-report';
import { installOfflineRegistry } from './fixtures/offline-registry';

// This selector and the historical namespaces exist only in blocked-network mocks.
const selector = '0062';
const confirmed = {
  misgeret: 'synthetic-qa-regular-a',
  tozeret_nm: 'QA registry',
};
const conflicting = { ...confirmed, mispar_shilda: 'synthetic-qa-regular-b' };
const unconfirmed = 'התקבלו רשומות, אך לא ניתן לאמת זהות אחת.';

for (const [scenario, suffix, equipment, row] of [
  [
    'live region reports unconfirmed records in auto search',
    '',
    'none',
    conflicting,
  ],
  [
    'live region reports unconfirmed records in explicit registration',
    '&type=registration',
    'none',
    conflicting,
  ],
  [
    'chooser distinguishes a candidate from a confirmed vehicle',
    '',
    'confirmed',
    conflicting,
  ],
  [
    'reports a genuine match even if the other search domain is unavailable',
    '',
    'unavailable',
    confirmed,
  ],
] as const) {
  test(scenario, async ({ browser, baseURL }) => {
    if (!baseURL) throw new Error('Expected a local preview URL.');
    const context = await browser.newContext({
      baseURL,
      serviceWorkers: 'block',
      viewport: { width: 320, height: 760 },
    });
    const guard = await installOfflineRegistry(context, {
      appOrigin: new URL(baseURL).origin,
      registry: identityReportFixtures({
        selector,
        registration: [row],
        equipment,
      }),
    });
    const page = await context.newPage();
    try {
      await page.goto(`/MyOto/?search=${selector}${suffix}`);
      const live = page.locator('#search-status');
      if (equipment === 'confirmed') {
        await expect(
          page.getByRole('heading', {
            name: 'התקבלו רשומות לא מאומתות לאותו מספר',
          }),
        ).toBeVisible();
        await expect(
          page.getByRole('button', { name: /זהות לא אומתה/ }),
        ).toBeEnabled();
        await expect(live).toHaveText(unconfirmed);
      } else {
        await expect(page.locator('#report-sources')).toBeAttached();
        if (equipment === 'unavailable') {
          await expect(live).toHaveText(
            'התקבלה התאמה. הבדיקה של אחד מסוגי הרישוי הייתה חלקית.',
          );
        } else {
          await expect(live).toHaveAttribute('role', 'status');
          await expect(live).toHaveText(unconfirmed);
          await expect(live).not.toHaveClass(/visually-hidden/);
          await expect(page.locator('.report-sections')).toHaveCount(0);
        }
      }
      await expect(page.locator('#report')).not.toHaveAttribute(
        'aria-busy',
        'true',
      );
      guard.assertNoUnexpectedTraffic();
    } finally {
      await context.close();
    }
  });
}

for (const selection of ['confirmed', 'unconfirmed'] as const) {
  test(`chooser announces the selected ${selection} report, not the list status`, async ({
    browser,
    baseURL,
  }) => {
    if (!baseURL) throw new Error('Expected a local preview URL.');
    const context = await browser.newContext({
      baseURL,
      serviceWorkers: 'block',
      viewport: { width: 320, height: 760 },
    });
    const guard = await installOfflineRegistry(context, {
      appOrigin: new URL(baseURL).origin,
      registry: identityReportFixtures({
        selector,
        registration: [conflicting],
        equipment: 'confirmed',
      }),
    });
    const page = await context.newPage();
    try {
      await page.goto(`/MyOto/?search=${selector}`);
      const live = page.locator('#search-status');
      await expect(live).toHaveText(unconfirmed);
      const choice = page.getByRole('button', {
        name: selection === 'confirmed' ? /^צמ״ה/ : /זהות לא אומתה/,
      });
      await expect(choice).toBeEnabled();
      await choice.focus();
      await choice.press('Enter');
      await expect(page.locator('.result-chooser')).toHaveCount(0);
      if (selection === 'confirmed') {
        await expect(live).toHaveText('הדוח שנבחר נפתח.');
        await expect(live).toHaveClass(/visually-hidden/);
        await expect(page.locator('.vehicle-heading h2')).toBeFocused();
      } else {
        await expect(live).toHaveText(unconfirmed);
        await expect(live).not.toHaveClass(/visually-hidden/);
        await expect(page.locator('.report-sections')).toHaveCount(0);
      }
      guard.assertNoUnexpectedTraffic();
    } finally {
      await context.close();
    }
  });
}

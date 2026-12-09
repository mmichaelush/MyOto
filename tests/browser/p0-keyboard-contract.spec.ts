import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { modelSources, primary, resources } from '../../src/data/sources';
import {
  installOfflineRegistry,
  type OfflineRegistryHandler,
} from './fixtures/offline-registry';

// This selector exists only in this loopback test.
const qaPlate = '0041';

for (const path of ['/MyOto/', '/MyOto/embed/']) {
  test(
    'distinguishes invalid, partial and successful keyboard lookups at ' + path,
    async ({ browser, baseURL }) => {
      if (!baseURL) throw new Error('A local QA preview is required.');
      const context = await browser.newContext({
        baseURL,
        viewport: { width: 320, height: 780 },
        serviceWorkers: 'block',
      });
      let primaryRequests = 0;
      let recovered = false;
      const registry = new Map<string, OfflineRegistryHandler>();
      for (const id of [
        ...primary,
        ...modelSources,
        'private_cars_2',
        'history_1',
        'history_2',
        'disabledPermit',
        'safetyDiscount',
        'filters',
        'busFleet',
        'anchors',
        'recall',
      ] as const) {
        registry.set(resources[id].id, (query) => {
          if (id !== 'private_cars_1') return { records: [], total: 0 };
          const requested = JSON.parse(query.get('filters') ?? 'null');
          expect(requested).toEqual({ mispar_rechev: Number(qaPlate) });
          primaryRequests++;
          if (!recovered)
            return { records: [], total: 0, fault: 'wrong-resource' };
          return {
            records: [
              {
                _id: 1,
                mispar_rechev: requested.mispar_rechev,
                shnat_yitzur: 2020,
                tozeret_nm: 'יצרן סינתטי',
                kinuy_mishari: 'רכב בדיקה סינתטי',
              },
            ],
            total: 1,
          };
        });
      }
      const guard = await installOfflineRegistry(context, {
        appOrigin: new URL(baseURL).origin,
        registry,
      });
      const page = await context.newPage();
      try {
        await page.goto(path);
        await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
        const plate = page.getByLabel('מספר רישוי או צמ״ה');
        await plate.fill('abc');
        await plate.press('Enter');
        await expect(plate).toHaveAttribute('aria-invalid', 'true');
        expect(primaryRequests).toBe(0);

        await plate.fill(qaPlate);
        await plate.press('Enter');
        await expect(
          page.getByRole('heading', { name: 'הבדיקה חלקית', exact: true }),
        ).toBeVisible();
        await expect(
          page.getByRole('heading', { name: 'לא נמצאה התאמה', exact: true }),
        ).toHaveCount(0);
        await expect(page.locator('#report')).not.toHaveAttribute(
          'aria-busy',
          'true',
        );

        recovered = true;
        const retry = page.getByRole('button', {
          name: 'נסה שוב',
          exact: true,
        });
        await retry.press('Enter');
        await expect(
          page.getByRole('heading', { name: /רכב בדיקה סינתטי/ }),
        ).toBeVisible();
        await expect(plate).not.toHaveAttribute('aria-invalid', 'true');
        await expect(page.locator('#report')).not.toHaveAttribute(
          'aria-busy',
          'true',
        );
        const result = await new AxeBuilder({ page })
          .include('#report')
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        expect(
          result.violations.map(({ id, nodes }) => ({
            id,
            nodes: nodes.map(({ target }) => target),
          })),
        ).toEqual([]);
      } finally {
        await context.close();
        guard.assertNoUnexpectedTraffic();
      }
    },
  );
}

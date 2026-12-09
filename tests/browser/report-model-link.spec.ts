import { expect, test } from '@playwright/test';
import {
  modelSources,
  primary,
  resources,
  type SourceId,
} from '../../src/data/sources';
import {
  installOfflineRegistry,
  type OfflineRegistryHandler,
} from './fixtures/offline-registry';

// Two tuples from the committed public model catalog. The report records,
// including their shared identity, are synthetic.
const auris = { tozeret_cd: '430', degem_cd: '38', shnat_yitzur: '2017' };
const corolla = { tozeret_cd: '839', degem_cd: '218', shnat_yitzur: '2021' };
// An authored selector used only by this mocked loopback scenario. It is
// not claimed to be a globally reserved registration number.
const searchInput = '0047';
const common = {
  misgeret: 'synthetic-qa-chassis-a',
  sug_degem: 'P',
  tozeret_nm: 'TOYOTA',
  kinuy_mishari: 'QA vehicle',
  baalut: 'פרטי',
};

for (const [label, entries] of [
  ['exact model/year', [auris]],
  ['conflicting rows in source order', [auris, corolla]],
  ['conflicting rows in reverse order', [corolla, auris]],
] as const) {
  test(`vehicle report model link: ${label}`, async ({ browser, baseURL }) => {
    if (!baseURL) throw new Error('Expected a local preview URL.');
    const context = await browser.newContext({
      baseURL,
      serviceWorkers: 'block',
      viewport: { width: 320, height: 780 },
    });
    const shardPaths: string[] = [];
    const modelApi: SourceId[] = [];
    let registryHits = 0;
    let ownershipCountHits = 0;
    let catalogNavigationStarted = false;
    const rejectedFixtureQueries: string[] = [];
    const targets: SourceId[] = [
      ...primary,
      'private_cars_2',
      'history_1',
      'history_2',
      'disabledPermit',
      'safetyDiscount',
      'filters',
      'busFleet',
      'anchors',
      'recall',
      ...modelSources,
    ];
    const registry = new Map<string, OfflineRegistryHandler>();
    for (const target of targets) {
      registry.set(resources[target].id, (query) => {
        function reject(reason: string): never {
          // Report only the checked-in source class and contract field, not URL
          // parameters or records. The guard will still abort this request.
          rejectedFixtureQueries.push(`${target}: ${reason}`);
          throw new Error(reason);
        }
        if (target === 'private_cars_1' && catalogNavigationStarted) {
          // This catalog year has no saved ownership sample, so the year page
          // submits exactly one count request. Zero rows means no data request.
          if (
            new URL(page.url()).pathname !== '/MyOto/models/toyota/auris/2017/'
          )
            reject('ownership count outside model-year page');
          const countParameters = {
            fields: 'mispar_rechev',
            offset: '0',
            limit: '0',
            sort: 'mispar_rechev asc,_id asc',
            include_total: 'true',
            total_estimation_threshold: '1000000',
            filters: JSON.stringify({
              kinuy_mishari: 'AURIS',
              shnat_yitzur: 2017,
              tozeret_cd: [686, 430],
            }),
          };
          if (
            [...query.keys()].length !==
            Object.keys(countParameters).length + 1
          )
            reject('unexpected ownership parameter count');
          for (const [parameter, expected] of Object.entries(countParameters)) {
            const values = query.getAll(parameter);
            if (values.length !== 1 || values[0] !== expected)
              reject(`unexpected ownership ${parameter}`);
          }
          ownershipCountHits++;
          return { records: [], total: 0, total_was_estimated: false };
        }
        for (const [parameter, expected] of Object.entries({
          offset: '0',
          limit: '50',
          sort: '_id asc',
        })) {
          const values = query.getAll(parameter);
          if (values.length !== 1 || values[0] !== expected)
            reject(`unexpected ${parameter}`);
        }
        if (modelSources.some((key) => key === target)) modelApi.push(target);
        if (target !== 'private_cars_1') return { records: [], total: 0 };
        const filters = query.getAll('filters');
        if (filters.length !== 1) reject('unexpected filter count');
        let requested;
        try {
          requested = JSON.parse(filters[0]);
        } catch {
          reject('invalid filter JSON');
        }
        if (
          !requested ||
          Object.keys(requested).length !== 1 ||
          requested.mispar_rechev !== Number(searchInput)
        )
          reject('unexpected lookup selector');
        registryHits++;
        const records = entries.map((tuple) => ({
          ...common,
          ...tuple,
          mispar_rechev: requested.mispar_rechev,
        }));
        return { records, total: records.length };
      });
    }
    const guard = await installOfflineRegistry(context, {
      appOrigin: new URL(baseURL).origin,
      registry,
      onAppRequest(path) {
        if (path.startsWith('/MyOto/models/lookup/')) shardPaths.push(path);
      },
    });
    const page = await context.newPage();
    try {
      await page.goto(`/MyOto/?search=${searchInput}`);
      await expect(page.locator('.vehicle-report')).toBeVisible();
      await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
      const link = page.getByRole('link', {
        name: 'לדף דגם ושנתון',
        exact: true,
      });
      if (entries.length === 1) {
        await expect(link).toHaveAttribute(
          'href',
          '/MyOto/models/toyota/auris/2017/',
          { timeout: 15000 },
        );
        // The link can appear at the progressive render. Let all mocked
        // report requests settle before navigating away from that document.
        await page.waitForLoadState('networkidle');
        expect(rejectedFixtureQueries).toEqual([]);
        catalogNavigationStarted = true;
        await link.click();
        await expect(page).toHaveURL(/\/MyOto\/models\/toyota\/auris\/2017\/$/);
        await page.waitForLoadState('networkidle');
        expect(shardPaths).toEqual(['/MyOto/models/lookup/4.json']);
        expect(modelApi.sort()).toEqual([...modelSources].sort());
        await expect(
          page.locator('.ownership-sample-form [role="status"]'),
        ).toContainText(/המדגם קטן מדי להצגת אחוזים/);
        expect(ownershipCountHits).toBe(1);
      } else {
        await page.waitForLoadState('networkidle');
        await expect(link).toHaveCount(0);
        expect(shardPaths).toEqual([]);
        expect(modelApi).toEqual([]);
        expect(ownershipCountHits).toBe(0);
      }
      expect(registryHits).toBe(1);
    } catch (cause) {
      if (rejectedFixtureQueries.length)
        throw new Error(
          `Registry fixture rejected: ${rejectedFixtureQueries.join(', ')}`,
          { cause },
        );
      throw cause;
    } finally {
      await context.close();
    }
    expect(rejectedFixtureQueries).toEqual([]);
    guard.assertNoUnexpectedTraffic();
  });
}

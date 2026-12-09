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
        expect(query.getAll('offset')).toEqual(['0']);
        expect(query.getAll('limit')).toEqual(['50']);
        expect(query.getAll('sort')).toEqual(['_id asc']);
        if (modelSources.some((key) => key === target)) modelApi.push(target);
        if (target !== 'private_cars_1') return { records: [], total: 0 };
        registryHits++;
        const filters = query.getAll('filters');
        expect(filters).toHaveLength(1);
        const requested = JSON.parse(filters[0]);
        expect(requested).toEqual({ mispar_rechev: Number(searchInput) });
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
        await link.click();
        await expect(page).toHaveURL(/\/MyOto\/models\/toyota\/auris\/2017\/$/);
        await page.waitForLoadState('networkidle');
        expect(shardPaths).toEqual(['/MyOto/models/lookup/4.json']);
        expect(modelApi.sort()).toEqual([...modelSources].sort());
      } else {
        await page.waitForLoadState('networkidle');
        await expect(link).toHaveCount(0);
        expect(shardPaths).toEqual([]);
        expect(modelApi).toEqual([]);
      }
      expect(registryHits).toBe(1);
    } finally {
      await context.close();
      guard.assertNoUnexpectedTraffic();
    }
  });
}

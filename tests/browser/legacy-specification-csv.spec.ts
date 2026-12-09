import { expect, test } from '@playwright/test';

test('keeps the existing specification-coverage CSV header in exact order', async ({
  request,
}) => {
  const response = await request.get(
    '/MyOto/fleet/specification-coverage/counts.csv',
  );
  expect(response.ok()).toBe(true);
  const [header] = (await response.text())
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/);
  const columns = header
    .split(',')
    .map((column) => column.replace(/^"|"$/g, ''));
  expect(columns).toEqual([
    'production_year',
    'vehicle_type_code',
    'specification_tuples',
    'safety_known',
    'safety_missing',
    ...Array.from({ length: 9 }, (_, i) => 'safety_level_' + i),
    'transmission_automatic',
    'transmission_non_automatic_flag',
    'transmission_missing',
    'snapshot_fetched_at',
    'source_updated_at',
    'source_url',
    'catalog_counts_updated_at',
    'catalog_counts_source_url',
  ]);
});

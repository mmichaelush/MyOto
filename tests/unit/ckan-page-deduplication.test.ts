import { expect, test, vi } from 'vitest';
import { CkanClient } from '../../src/data/ckan';
import { resources } from '../../src/data/sources';

const source = resources.modelDetails;
const filter = { tozeret_cd: 42 };
const row = { ...filter, kinuy_mishari: 'synthetic-model' };
const reversed = Object.fromEntries(Object.entries(row).reverse());

test.each([
  [row, reversed],
  [{ ...row, _id: 1 }, reversed],
  [row, { ...reversed, _id: 1 }],
])('rejects ambiguous duplicate content within one page (%#)', async (a, b) => {
  const fetcher = vi.fn<typeof fetch>(async () =>
    Response.json({
      success: true,
      result: {
        resource_id: source.id,
        total: 2,
        total_was_estimated: false,
        records: [a, b],
      },
    }),
  );
  const result = await new CkanClient(fetcher).lookup(
    source,
    filter,
    new AbortController().signal,
  );
  expect(result).toMatchObject({ issue: 'incomplete', rows: [] });
  expect(fetcher).toHaveBeenCalledTimes(1);
});

test('preserves identical content with distinct ascending IDs', async () => {
  const rows = [
    { ...row, _id: 1 },
    { ...row, _id: '002' },
  ];
  const fetcher = vi.fn<typeof fetch>(async () =>
    Response.json({
      success: true,
      result: {
        resource_id: source.id,
        total: 2,
        total_was_estimated: false,
        records: rows,
      },
    }),
  );
  const result = await new CkanClient(fetcher).lookup(
    source,
    filter,
    new AbortController().signal,
  );
  expect(result.issue).toBeUndefined();
  expect(result.rows).toEqual(rows);
  expect(fetcher).toHaveBeenCalledTimes(1);
});

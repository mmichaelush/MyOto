import { describe, expect, test, vi } from 'vitest';
import { CkanClient, RequestBudget } from '../../src/data/ckan';
import type { Filter, Resource, Row } from '../../src/data/types';

const source: Resource = {
  id: '00000000-0000-4000-8000-000000000001',
  label: 'Synthetic transport contract',
  url: 'https://example.invalid/fixture',
};
const other = '00000000-0000-4000-8000-000000000002';
const filter: Filter = { test_cohort: 'MOCK-ONLY' };
const alpha: Row = { test_cohort: 'MOCK-ONLY', model_code: 'alpha' };
const beta: Row = { test_cohort: 'MOCK-ONLY', model_code: 'beta' };
const envelope = (records: Row[], fields: Record<string, unknown> = {}) =>
  Response.json({
    success: true,
    result: { resource_id: source.id, records, ...fields },
  });
const exact = (total: number, limit = 50) => ({
  total,
  total_was_estimated: false,
  limit,
});

function withPages(...pages: Response[]) {
  const fetcher = vi.fn<typeof fetch>(async () => {
    const next = pages.shift();
    if (!next) throw new Error('Unexpected synthetic request');
    return next;
  });
  const client = new CkanClient(fetcher);
  return {
    fetcher,
    lookup: () => client.lookup(source, filter, new AbortController().signal),
  };
}

describe('CKAN transport validation using neutral fixtures', () => {
  test('binds a successful response to exact resource and filter', async () => {
    const { lookup, fetcher } = withPages(envelope([alpha], exact(1)));
    const reply = await lookup();
    expect(reply.issue).toBeUndefined();
    expect(reply.rows).toEqual([alpha]);
    expect(fetcher).toHaveBeenCalledTimes(1);
    const request = new URL(String(fetcher.mock.calls[0][0]));
    expect(request.searchParams.get('resource_id')).toBe(source.id);
    expect(JSON.parse(request.searchParams.get('filters') ?? '{}')).toEqual(
      filter,
    );
  });

  test('does not present rows attributed to a different resource', async () => {
    const { lookup } = withPages(envelope([alpha], { resource_id: other }));
    expect(await lookup()).toMatchObject({ issue: 'schema', rows: [] });
  });

  test('a rejected resource response does not poison the next lookup', async () => {
    const { lookup, fetcher } = withPages(
      envelope([alpha], { resource_id: other }),
      envelope([alpha], exact(1)),
    );
    expect(await lookup()).toMatchObject({ issue: 'schema', rows: [] });
    expect((await lookup()).rows).toEqual([alpha]);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  test('does not accept a row when the exact count is zero', async () => {
    const { lookup } = withPages(envelope([alpha], exact(0)));
    expect(await lookup()).toMatchObject({ issue: 'incomplete', rows: [] });
  });

  test('does not accept two rows when the exact count is one', async () => {
    const { lookup } = withPages(envelope([alpha, beta], exact(1)));
    expect(await lookup()).toMatchObject({ issue: 'incomplete', rows: [] });
  });

  test('normalizes numeric and string representations of a source row ID', async () => {
    const { lookup } = withPages(
      envelope(
        [
          { ...alpha, _id: 1 },
          { ...beta, _id: '1' },
        ],
        exact(2),
      ),
    );
    expect(await lookup()).toMatchObject({ issue: 'incomplete', rows: [] });
  });

  test('does not concatenate repeated unidentified rows across pages', async () => {
    const { lookup, fetcher } = withPages(
      envelope([alpha], exact(2, 1)),
      envelope([alpha], exact(2, 1)),
    );
    expect(await lookup()).toMatchObject({
      issue: 'incomplete',
      rows: [alpha],
    });
    expect(
      fetcher.mock.calls.map(([url]) =>
        new URL(String(url)).searchParams.get('offset'),
      ),
    ).toEqual(['0', '1']);
  });

  test('rejects disagreement between exact page counts', async () => {
    const { lookup } = withPages(
      envelope([alpha], exact(2, 1)),
      envelope([beta], exact(3, 1)),
    );
    expect(await lookup()).toMatchObject({
      issue: 'incomplete',
      rows: [alpha],
    });
  });

  test('follows estimated counts without collapsing legitimate equal payloads with different row IDs', async () => {
    const first = { ...alpha, _id: 1 };
    const second = { ...alpha, _id: 2 };
    const { lookup, fetcher } = withPages(
      envelope([first], { total: 0, total_was_estimated: true, limit: 1 }),
      envelope([second], { total: 99, total_was_estimated: true, limit: 1 }),
      envelope([], { total_was_estimated: true, limit: 1 }),
    );
    const reply = await lookup();
    expect(reply.rows).toEqual([first, second]);
    expect(reply.issue).toBeUndefined();
    expect(
      fetcher.mock.calls.map(([url]) =>
        new URL(String(url)).searchParams.get('offset'),
      ),
    ).toEqual(['0', '1', '2']);
  });

  test('a spent caller budget cannot prevent an independent lookup for the same filter', async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      envelope([alpha], exact(1)),
    );
    const client = new CkanClient(fetcher);
    const [spent, active] = await Promise.all([
      client.lookup(
        source,
        filter,
        new AbortController().signal,
        1,
        new RequestBudget(0),
      ),
      client.lookup(
        source,
        filter,
        new AbortController().signal,
        1,
        new RequestBudget(1),
      ),
    ]);
    expect(spent).toMatchObject({ issue: 'budget', rows: [] });
    expect(active.issue).toBeUndefined();
    expect(active.rows).toEqual([alpha]);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  test('rejects a non-finite field without altering prior data', async () => {
    const { lookup } = withPages(
      new Response(
        `{"success":true,"result":{"resource_id":"${source.id}","records":[{"test_cohort":"MOCK-ONLY","model_code":1e999}]}}`,
      ),
    );
    expect(await lookup()).toMatchObject({
      issue: 'invalid-response',
      rows: [],
    });
  });

  test('enforces the lookup budget on an in-flight body without a provider call', async () => {
    const fetcher = vi.fn<typeof fetch>(
      async () => new Response(new ReadableStream()),
    );
    const client = new CkanClient(fetcher);
    const reply = await client.lookup(
      source,
      filter,
      new AbortController().signal,
      1,
      new RequestBudget(1, 100),
    );
    expect(reply).toMatchObject({ issue: 'timeout', rows: [] });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

import { describe, expect, test, vi } from 'vitest';
import {
  CkanClient,
  RequestBudget,
  searchDeadlineMs,
} from '../../src/data/ckan';
import { VehicleEngine, type DiscoveryPreview } from '../../src/data/engine';
import { resources } from '../../src/data/sources';
import type { Row } from '../../src/data/types';

const source = resources.history_2;
const filter = { mispar_rechev: 70000007 };
const signal = () => new AbortController().signal;
const sample = (label: string, id?: number | string): Row => ({
  ...filter,
  baalut: label,
  ...(id === undefined ? {} : { _id: id }),
});
const page = (records: Row[], overrides: Record<string, unknown> = {}) =>
  Response.json({
    success: true,
    result: { resource_id: source.id, records, ...overrides },
  });

describe('CKAN response validation with local synthetic fixtures', () => {
  test('matches the requested resource on ordinary lookups, including absence', async () => {
    for (const resource_id of [undefined, resources.history_1.id]) {
      const fetcher = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(page([sample('A')], { resource_id }))
        .mockResolvedValueOnce(page([sample('B')]));
      const client = new CkanClient(fetcher);
      expect(await client.lookup(source, filter, signal())).toMatchObject({
        rows: [],
        issue: 'schema',
      });
      expect(await client.lookup(source, filter, signal())).toMatchObject({
        rows: [sample('B')],
      });
      expect(fetcher).toHaveBeenCalledTimes(2);
    }
  });

  test.each([
    [0, [sample('A')]],
    [1, [sample('A'), sample('B')]],
  ])('rejects a page inconsistent with exact count %s', async (total, rows) => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      page(rows, { total, total_was_estimated: false }),
    );
    expect(
      await new CkanClient(fetcher).lookup(source, filter, signal()),
    ).toMatchObject({
      rows: [],
      issue: 'incomplete',
    });
  });

  test('recognizes numeric/string forms of a row ID across pages', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(page([sample('A', 7)], { limit: 1 }))
      .mockResolvedValueOnce(page([sample('B', '007')], { limit: 1 }));
    expect(
      await new CkanClient(fetcher).lookup(source, filter, signal()),
    ).toMatchObject({
      rows: [sample('A', 7)],
      issue: 'incomplete',
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  test('rejects a repeated ID-less record across pages regardless of property order', async () => {
    const row = sample('A');
    const reversed = Object.fromEntries(Object.entries(row).reverse());
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(page([row], { limit: 1 }))
      .mockResolvedValueOnce(page([reversed], { limit: 1 }));
    expect(
      await new CkanClient(fetcher).lookup(source, filter, signal()),
    ).toMatchObject({
      rows: [row],
      issue: 'incomplete',
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  test.each([
    [page([sample('B', 2)], { total: 3, limit: 1 }), 'incomplete'],
    [page([sample('B', 1)], { total: 2, limit: 1 }), 'incomplete'],
    [page([sample('B', 'not-a-row-id')], { total: 2, limit: 1 }), 'schema'],
    [page([sample('B', 3)], { resource_id: resources.history_1.id }), 'schema'],
    [page([sample('B', 3)], { limit: '1' }), 'schema'],
    [page([], { limit: 1 }), 'incomplete'],
    [new Response(null, { status: 404 }), 'http'],
  ])(
    'retains only validated earlier rows on a bad later page (%#)',
    async (later, issue) => {
      const row = sample('A', 2);
      const fetcher = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(page([row], { total: 2, limit: 1 }))
        .mockResolvedValueOnce(later);
      expect(
        await new CkanClient(fetcher).lookup(source, filter, signal()),
      ).toMatchObject({
        rows: [row],
        issue,
      });
    },
  );

  test('permits repeated observations with distinct ascending IDs and ignores estimated counts', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        page([sample('A', 7)], {
          total: 0,
          total_was_estimated: true,
          limit: 1,
        }),
      )
      .mockResolvedValueOnce(page([sample('A', 8)], { total: 2, limit: 1 }));
    expect(
      await new CkanClient(fetcher).lookup(source, filter, signal()),
    ).toMatchObject({
      rows: [sample('A', 7), sample('A', 8)],
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  test('rejects a nonfinite JSON number and results above the reported page size', async () => {
    const nonFinite = new Response(
      `{"success":true,"result":{"resource_id":"${source.id}","records":[{"mispar_rechev":70000007,"count":1e999}]}}`,
    );
    for (const [fixture, issue] of [
      [nonFinite, 'invalid-response'],
      [page([sample('A'), sample('B')], { limit: 1 }), 'schema'],
    ] as const) {
      const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(fixture);
      expect(
        await new CkanClient(fetcher).lookup(source, filter, signal()),
      ).toMatchObject({
        rows: [],
        issue,
      });
    }
  });
});

test('search deadline bounds queue and retry while preserving completed report preview', async () => {
  const countdown = new AbortController();
  const timeout = vi
    .spyOn(AbortSignal, 'timeout')
    .mockReturnValue(countdown.signal);
  const reachedAnchors = Promise.withResolvers<void>();
  const fetcher = vi.fn<typeof fetch>(async (request) => {
    const resource_id = new URL(String(request)).searchParams.get(
      'resource_id',
    );
    if (resource_id === resources.anchors.id) {
      reachedAnchors.resolve();
      return new Promise(() => {});
    }
    return page(resource_id === resources.private_cars_1.id ? [filter] : [], {
      resource_id,
    });
  });
  const update = vi.fn<(preview: DiscoveryPreview) => void>();
  const result = new VehicleEngine(new CkanClient(fetcher)).discover(
    String(filter.mispar_rechev),
    signal(),
    update,
  );
  try {
    await reachedAnchors.promise;
    await vi.waitFor(() =>
      expect(update).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: 'registration',
          report: expect.objectContaining({
            complete: false,
            identity: 'private_cars_1',
          }),
        }),
      ),
    );
    countdown.abort(new DOMException('test deadline', 'TimeoutError'));
    const discovery = await result;
    expect(discovery.reports[0].sources.anchors).toMatchObject({
      issue: 'timeout',
    });
    expect(discovery.reports[0].identity).toBe('private_cars_1');
    expect(timeout).toHaveBeenCalledExactlyOnceWith(searchDeadlineMs);
  } finally {
    countdown.abort();
    timeout.mockRestore();
  }
});

test('one search budget does not prematurely end a separate caller lookup', async () => {
  const firstDeadline = new AbortController();
  const secondDeadline = new AbortController();
  const timeout = vi
    .spyOn(AbortSignal, 'timeout')
    .mockReturnValueOnce(firstDeadline.signal)
    .mockReturnValueOnce(secondDeadline.signal);
  const completed = Promise.withResolvers<Response>();
  const fetcher = vi
    .fn<typeof fetch>()
    .mockImplementationOnce(() => new Promise(() => {}))
    .mockImplementationOnce(() => completed.promise);
  const client = new CkanClient(fetcher);
  const first = client.lookup(
    source,
    filter,
    signal(),
    20,
    new RequestBudget(2),
  );
  const second = client.lookup(
    source,
    filter,
    signal(),
    20,
    new RequestBudget(2),
  );
  try {
    firstDeadline.abort(new DOMException('test deadline', 'TimeoutError'));
    expect(await first).toMatchObject({ issue: 'timeout' });
    completed.resolve(page([sample('B')]));
    expect(await second).toMatchObject({ rows: [sample('B')] });
    expect(fetcher).toHaveBeenCalledTimes(2);
  } finally {
    secondDeadline.abort();
    timeout.mockRestore();
  }
});

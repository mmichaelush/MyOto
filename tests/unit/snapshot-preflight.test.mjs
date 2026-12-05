import { expect, test, vi } from 'vitest';
import { preflight } from '../../scripts/snapshot-preflight.mjs';

test('storage-only preflight blocks low capacity without contacting a source', async () => {
  const fetcher = vi.fn();
  const statFilesystem = vi
    .fn()
    .mockResolvedValue({ bsize: 1024, blocks: 100, bavail: 29 });
  const args = { storage: 'fixture-volume', storageOnly: true };
  const low = await preflight(args, { fetcher, statFilesystem });
  expect(low.complete).toBe(false);
  expect(low.report).toMatchObject({
    requests: 0,
    storage: {
      availableBytes: 29 * 1024,
      minimumFreeFraction: 0.3,
      ready: false,
    },
  });
  statFilesystem.mockResolvedValue({ bsize: 1024, blocks: 100, bavail: 30 });
  expect((await preflight(args, { fetcher, statFilesystem })).complete).toBe(
    true,
  );
  expect(fetcher).not.toHaveBeenCalled();
});

test('current metadata remains independent of archive and highlights low local capacity', async () => {
  const fetcher = vi.fn().mockImplementation((url) =>
    Response.json({
      success: true,
      result: {
        id: url.searchParams.get('id'),
        last_modified: '2026-12-03T01:00:00Z',
      },
    }),
  );
  const statFilesystem = vi
    .fn()
    .mockResolvedValue({ bsize: 1024, blocks: 100, bavail: 29 });
  const wait = vi.fn();
  const { complete, report } = await preflight(
    { storage: 'fixture-volume' },
    { fetcher, wait, statFilesystem },
  );
  expect(complete).toBe(true);
  expect(report.requests).toBe(3);
  expect(report.sources.map((item) => item.outcome)).toEqual([
    'no-baseline',
    'no-baseline',
    'no-baseline',
  ]);
  expect(report.storage.ready).toBe(false);
  expect(
    fetcher.mock.calls.every(([url]) =>
      url.pathname.endsWith('/resource_show'),
    ),
  ).toBe(true);
  expect(wait.mock.calls).toEqual([[800], [800]]);
});

test('metadata marks revisions for the wrong resource and transport timeouts incomplete', async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        success: true,
        result: {
          id: 'different-source',
          last_modified: '2026-12-03T01:00:00Z',
        },
      }),
    )
    .mockRejectedValueOnce(new DOMException('timeout', 'TimeoutError'))
    .mockImplementationOnce((url) =>
      Response.json({
        success: true,
        result: {
          id: url.searchParams.get('id'),
          last_modified: '2026-12-03T01:00:00Z',
        },
      }),
    );
  const { complete, report } = await preflight({}, { fetcher, wait: vi.fn() });
  expect(complete).toBe(false);
  expect(report.sources.map((item) => item.outcome)).toEqual([
    'revision-unknown',
    'timeout',
    'no-baseline',
  ]);
});

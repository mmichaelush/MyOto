import { expect, test, vi } from 'vitest';
import { CkanClient, RequestBudget } from '../../src/data/ckan';
import type { Resource } from '../../src/data/types';

const resource: Resource = {
  id: '00000000-0000-4000-8000-000000000003',
  label: 'Synthetic transport isolation',
  url: 'https://example.invalid/fixture',
};
const filter = { test_cohort: 'mock-one' };
const ok = () =>
  Response.json({
    success: true,
    result: { resource_id: resource.id, records: [filter] },
  });

test.each([429, 500, 503])('retries transient HTTP %i once', async (status) => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      new Response('', { status, headers: { 'retry-after': '0' } }),
    )
    .mockResolvedValueOnce(ok());
  const result = await new CkanClient(fetcher).lookup(
    resource,
    filter,
    new AbortController().signal,
  );
  expect(result).toMatchObject({ rows: [filter] });
  expect(fetcher).toHaveBeenCalledTimes(2);
});

test('does not retry before the server delay or report an error as an empty success', async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValue(
      new Response('', { status: 429, headers: { 'retry-after': '10' } }),
    );
  const result = await new CkanClient(fetcher).lookup(
    resource,
    filter,
    new AbortController().signal,
  );
  expect(result).toMatchObject({ issue: 'http', httpStatus: 429 });
  expect(fetcher).toHaveBeenCalledTimes(1);
});

test('shares a normalized request and removes an aborted queued job', async () => {
  let resolve: (value: Response) => void = () => {};
  const fetcher = vi
    .fn<typeof fetch>()
    .mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    )
    .mockImplementation(async () => ok());
  const client = new CkanClient(fetcher, 1);
  const active = client.lookup(
    resource,
    { test_cohort: ['mock-one', 'mock-two'] },
    new AbortController().signal,
  );
  const duplicate = client.lookup(
    resource,
    { test_cohort: ['mock-two', 'mock-one', 'mock-one'] },
    new AbortController().signal,
  );
  const controller = new AbortController();
  const queued = client.lookup(
    resource,
    { test_cohort: 'mock-three' },
    controller.signal,
  );
  const rejection = expect(queued).rejects.toHaveProperty('name', 'AbortError');
  controller.abort();
  await rejection;
  resolve(ok());
  await Promise.all([active, duplicate]);
  expect(fetcher).toHaveBeenCalledTimes(1);
});

test('classifies browser network and CORS failures and respects the HTTP budget', async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockRejectedValue(new TypeError('Failed to fetch'));
  const client = new CkanClient(fetcher, 1, 5000, () => 0);
  const signal = new AbortController().signal;
  expect((await client.lookup(resource, filter, signal)).issue).toBe('network');
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(
    (await client.lookup(resource, filter, signal, 20, new RequestBudget(0)))
      .issue,
  ).toBe('budget');
  expect(fetcher).toHaveBeenCalledTimes(2);
});
test('retries an upstream timeout before returning the result', async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockImplementationOnce(
      (_, options) =>
        new Promise((_, reject) => {
          const signal = options?.signal;
          signal?.addEventListener('abort', () => reject(signal.reason), {
            once: true,
          });
        }),
    )
    .mockResolvedValueOnce(ok());
  const result = await new CkanClient(fetcher, 1, 25, () => 0).lookup(
    resource,
    filter,
    new AbortController().signal,
  );
  expect(result).toMatchObject({ rows: [filter] });
  expect(fetcher).toHaveBeenCalledTimes(2);
});

test('enforces a deadline even when the transport does not reject on abort', async () => {
  const fetcher = vi.fn<typeof fetch>(() => new Promise(() => {}));
  const result = await new CkanClient(fetcher, 1, 25, () => 0).lookup(
    resource,
    filter,
    new AbortController().signal,
  );
  expect(result).toMatchObject({ issue: 'timeout' });
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(
    fetcher.mock.calls.every(([, options]) => options?.signal?.aborted),
  ).toBe(true);
}, 2000);

test('applies the same request deadline to a stalled response body', async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockImplementationOnce(async () => new Response(new ReadableStream()))
    .mockResolvedValueOnce(ok());
  const result = await new CkanClient(fetcher, 1, 25, () => 0).lookup(
    resource,
    filter,
    new AbortController().signal,
  );
  expect(result).toMatchObject({ rows: [filter] });
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
}, 2000);

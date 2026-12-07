import { describe, expect, it, vi } from 'vitest';
import {
  auditRegistry,
  parseBaseline,
} from '../../scripts/audit-resource-registry.mjs';
import {
  contractFor,
  createSourceClient,
  registry,
} from '../../scripts/source-audit-client.mjs';

const allowed = 'https://mmichaelush.github.io';
const ok = (result, origin = allowed) =>
  Response.json(
    { success: true, result },
    { headers: origin ? { 'access-control-allow-origin': origin } : {} },
  );
const fieldsFor = (key) =>
  Object.entries(contractFor(key).fields).map(([id, type]) => ({ id, type }));
const key = 'private_cars_1';
const id = registry[key].id;
const packageId = 'test-package';

function replies(
  key,
  fields,
  {
    origin = allowed,
    total = 10,
    packageOverride = {},
    packageToken = packageId,
  } = {},
) {
  const { id } = registry[key];
  return [
    ok(
      {
        id,
        package_id: packageToken,
        url: 'https://data.gov.il/public.csv?test=example',
      },
      '',
    ),
    ok(
      {
        id: packageToken,
        name: new URL(registry[key].url).pathname.split('/').at(-2),
        resources: [{ id, package_id: packageToken }],
        license_id: 'cc-by',
        ...packageOverride,
      },
      '',
    ),
    ok(
      {
        resource_id: id,
        fields,
        total,
        total_was_estimated: true,
        records: ['record not emitted'],
      },
      origin,
    ),
  ];
}

async function run(key, responses, options = {}) {
  const fetcher = vi.fn();
  for (const response of responses) fetcher.mockResolvedValueOnce(response);
  const wait = vi.fn();
  const client = createSourceClient({ fetcher, wait });
  const rows = [];
  const exit = await auditRegistry({
    client,
    keys: [key],
    emit: (row) => rows.push(row),
    ...options,
  });
  return { exit, row: rows[0], fetcher };
}

it('reads the previous UTF-16 Windows JSONL report and rejects invalid lines safely', () => {
  const row = JSON.stringify({ key, id, fields: fieldsFor(key) });
  expect(
    parseBaseline(Buffer.from('\uFEFF' + row + '\r\n', 'utf16le')).get(key),
  ).toEqual({ id, fields: fieldsFor(key) });
  expect(() => parseBaseline(Buffer.from(row + '\n{malformed'))).toThrow(
    'Invalid registry baseline at line 2.',
  );
});

describe('registry audit evidence', () => {
  it('separates metadata, field contracts, values, counts and download reachability', async () => {
    const fields = fieldsFor(key);
    const { exit, row, fetcher } = await run(
      key,
      [...replies(key, fields), new Response(null)],
      {
        showTotals: true,
        checkDownloads: true,
        baseline: new Map([[key, { id, fields }]]),
      },
    );
    expect(exit).toBe(0);
    expect(row.metadata.status).toBe('ok');
    expect(row.fieldContract).toMatchObject({
      status: 'ok',
      baseline: { status: 'unchanged' },
      cors: { required: true, status: 'allowed' },
    });
    expect(row.values.status).toBe('not-checked');
    expect(row.coverage).toEqual({
      status: 'provider-row-count',
      total: 10,
      quality: 'estimated',
    });
    expect(row.download).toMatchObject({
      status: 'reachable-by-head',
      advertisedUrl: 'https://data.gov.il/public.csv',
    });
    expect(fetcher.mock.calls.map(([, options]) => options.method)).toEqual([
      'GET',
      'GET',
      'GET',
      'HEAD',
    ]);
    expect(fetcher.mock.calls[2][0].searchParams.get('limit')).toBe('0');
    expect(JSON.stringify(row)).not.toContain('record not emitted');
  });

  it.each([
    [{ name: 'synthetic-different-dataset' }, 'unexpected-package'],
    [{ id: 'synthetic-different-package' }, 'unexpected-package'],
    [{ resources: null }, 'package-membership-unavailable'],
    [{ resources: [] }, 'resource-not-in-package'],
    [{ resources: [{ id }, { id }] }, 'duplicate-package-membership'],
    [
      { resources: [{ id, package_id: 'synthetic-different-package' }] },
      'contradictory-package-membership',
    ],
  ])(
    'fails closed on wrong package lineage without altering schema QA',
    async (packageOverride, membership) => {
      const { exit, row, fetcher } = await run(
        key,
        replies(key, fieldsFor(key), { packageOverride }),
      );
      expect(exit).toBe(1);
      expect(row.metadata).toMatchObject({ status: 'partial', membership });
      expect(row.metadata.license).toBeUndefined();
      expect(row.fieldContract.status).toBe('ok');
      expect(fetcher).toHaveBeenCalledTimes(3);
      expect(JSON.stringify(row)).not.toContain('synthetic-different');
    },
  );

  it('verifies exact memberships for two configured siblings using one cached package probe', async () => {
    const sibling = 'private_cars_2';
    const a = replies(key, fieldsFor(key), {
      packageOverride: { resources: [{ id }, { id: registry[sibling].id }] },
    });
    const other = replies(sibling, fieldsFor(sibling));
    const fetcher = vi.fn();
    for (const r of [...a, other[0], other[2]])
      fetcher.mockResolvedValueOnce(r);
    const rows = [];
    expect(
      await auditRegistry({
        keys: [key, sibling],
        client: createSourceClient({ fetcher }),
        emit: (row) => rows.push(row),
      }),
    ).toBe(0);
    expect(rows.map((row) => row.metadata.membership)).toEqual([
      'verified',
      'verified',
    ]);
    expect(fetcher).toHaveBeenCalledTimes(5);
    expect(
      fetcher.mock.calls.filter(([url]) =>
        url.pathname.endsWith('/package_show'),
      ),
    ).toHaveLength(1);
  });

  it('does not reuse a verified sibling license when cached membership omits the next resource', async () => {
    const sibling = 'private_cars_2';
    const first = replies(key, fieldsFor(key));
    const second = replies(sibling, fieldsFor(sibling));
    const fetcher = vi.fn();
    for (const response of [...first, second[0], second[2]])
      fetcher.mockResolvedValueOnce(response);
    const rows = [];
    expect(
      await auditRegistry({
        keys: [key, sibling],
        client: createSourceClient({ fetcher, wait: vi.fn() }),
        emit: (row) => rows.push(row),
      }),
    ).toBe(1);
    expect(
      fetcher.mock.calls.filter(([url]) =>
        url.pathname.endsWith('/package_show'),
      ),
    ).toHaveLength(1);
    expect(rows[0].metadata).toMatchObject({
      membership: 'verified',
      license: 'cc-by',
    });
    expect(rows[1].metadata).toMatchObject({
      status: 'partial',
      membership: 'resource-not-in-package',
    });
    expect(rows[1].metadata.license).toBeUndefined();
    expect(rows[1].fieldContract.status).toBe('ok');
  });

  it('uses a canonical configured resource URL for every registry entry', () => {
    const resources = Object.values(registry);
    expect(resources.length).toBe(30);
    expect(new Set(resources.map(({ id }) => id)).size).toBe(30);
    for (const { id, url } of resources) {
      const parsed = new URL(url);
      expect(parsed.origin).toBe('https://data.gov.il');
      expect(parsed.pathname).toMatch(
        /^\/he\/datasets\/ministry_of_transport\/[a-z0-9_-]+\/[0-9a-f-]{36}$/,
      );
      expect(parsed.pathname.split('/').at(-1)).toBe(id);
      expect(
        parsed.search + parsed.hash + parsed.username + parsed.password,
      ).toBe('');
    }
  });

  it('marks missing CORS partial only on browser-facing datastore contracts', async () => {
    const blocked = await run(
      key,
      replies(key, fieldsFor(key), { origin: 'https://different.test' }),
    );
    expect(blocked.exit).toBe(1);
    expect(blocked.row.metadata.status).toBe('ok');
    expect(blocked.row.fieldContract.cors).toEqual({
      required: true,
      status: 'missing',
    });

    const buildOnly = 'electric';
    const allowed = await run(
      buildOnly,
      replies(buildOnly, fieldsFor(buildOnly), { origin: '' }),
    );
    expect(allowed.exit).toBe(0);
    expect(allowed.row.fieldContract.cors).toEqual({
      required: false,
      status: 'missing',
    });
  });

  it('reports required type mismatch and previous additions and removals separately', async () => {
    const fields = fieldsFor(key);
    const changed = [
      { id: '_id', type: 'int' },
      { id: 'mispar_rechev', type: 'text' },
      { id: 'added', type: 'text' },
    ];
    const { exit, row } = await run(key, replies(key, changed), {
      baseline: new Map([
        [key, { id, fields: [...fields, { id: 'removed', type: 'text' }] }],
      ]),
    });
    expect(exit).toBe(1);
    expect(row.fieldContract.contract.typeChanged).toEqual([
      { id: 'mispar_rechev', expected: 'numeric', actual: 'text' },
    ]);
    expect(row.fieldContract.baseline).toMatchObject({
      status: 'changed',
      missing: ['removed'],
      added: ['added'],
    });
  });

  it('continues after a malformed schema and reports missing requested totals', async () => {
    const fetcher = vi.fn();
    for (const response of [
      ...replies(key, [null], { total: null }),
      ...replies('electric', fieldsFor('electric'), {
        packageToken: 'synthetic-electric-package',
      }),
    ])
      fetcher.mockResolvedValueOnce(response);
    const client = createSourceClient({ fetcher, wait: vi.fn() });
    const rows = [];
    expect(
      await auditRegistry({
        client,
        keys: [key, 'electric'],
        showTotals: true,
        emit: (row) => rows.push(row),
      }),
    ).toBe(1);
    expect(rows[0]).toMatchObject({
      status: 'partial',
      fieldContract: { status: 'partial' },
      coverage: { status: 'unavailable' },
    });
    expect(rows[1]).toMatchObject({ key: 'electric', status: 'ok' });
    expect(fetcher).toHaveBeenCalledTimes(6);
  });

  it('never probes an external advertised download', async () => {
    const external = ok({
      id,
      package_id: packageId,
      url: 'https://different.test/file',
    });
    const { exit, row, fetcher } = await run(
      key,
      [external, ...replies(key, fieldsFor(key)).slice(1)],
      { checkDownloads: true },
    );
    expect(exit).toBe(1);
    expect(row.download.status).toBe('unavailable');
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
});

describe('bounded source requests', () => {
  it.each(['3', 'Thu, 03 Dec 2026 12:00:03 GMT'])(
    'honors short Retry-After %s and retries once',
    async (retryAfter) => {
      const wait = vi.fn();
      const fetcher = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(null, {
            status: 429,
            headers: { 'retry-after': retryAfter },
          }),
        )
        .mockResolvedValueOnce(ok({ id }));
      const client = createSourceClient({
        fetcher,
        wait,
        now: () => Date.parse('2026-12-03T12:00:00Z'),
      });
      expect(await client.probe('resource_show', { id })).toMatchObject({
        outcome: 'ok',
        attempts: 2,
      });
      expect(wait.mock.calls).toEqual([[800], [3000]]);
    },
  );

  it('defers retry above the delay cap instead of sending prematurely', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(
        new Response(null, { status: 429, headers: { 'retry-after': '60' } }),
      );
    const client = createSourceClient({ fetcher, wait: vi.fn() });
    expect(await client.probe('resource_show', { id })).toMatchObject({
      outcome: 'retry-deferred',
      waitMs: 60000,
    });
    expect(await client.probe('package_show', { id })).toMatchObject({
      outcome: 'retry-deferred',
      attempts: 0,
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('bounds timeout and transient HTTP handling, and does not retry malformed JSON', async () => {
    const fetcher = vi
      .fn()
      .mockRejectedValueOnce(new DOMException('timeout', 'TimeoutError'))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(
        new Response('{', { headers: { 'content-type': 'application/json' } }),
      );
    const client = createSourceClient({ fetcher, wait: vi.fn() });
    expect(await client.probe('resource_show', { id })).toMatchObject({
      status: 503,
      attempts: 2,
    });
    expect(await client.probe('resource_show', { id })).toMatchObject({
      outcome: 'invalid-json',
      attempts: 1,
    });
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
});

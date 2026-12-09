import { Buffer } from 'node:buffer';
import { expect, test, vi } from 'vitest';
import {
  fetchStaticForQa,
  isKnownQaResource,
} from '../../scripts/qa-fetch-static.mjs';

const origin = 'http://127.0.0.1:4321';

function fixture(url, { status = 200, method = 'GET' } = {}) {
  return {
    request: () => ({ url: () => url, method: () => method }),
    fetch: vi.fn(async () => ({
      status: () => status,
      headers: () => ({
        'content-type': 'text/plain',
        'content-encoding': 'gzip',
        'content-length': '99',
        'transfer-encoding': 'chunked',
        ...(status === 302 && { location: 'https://example.invalid/' }),
      }),
      body: async () => Buffer.from('synthetic QA'),
    })),
    fulfill: vi.fn(),
    abort: vi.fn(),
  };
}

test('serves only the explicit origin and materializes the static body', async () => {
  const route = fixture(origin + '/MyOto/');
  await fetchStaticForQa(route, origin);
  expect(route.fetch).toHaveBeenCalledWith({
    maxRedirects: 0,
    maxRetries: 0,
    timeout: 15000,
  });
  expect(route.fulfill).toHaveBeenCalledWith({
    status: 200,
    headers: { 'content-type': 'text/plain' },
    body: Buffer.from('synthetic QA'),
  });
});
test('blocks redirects before the browser can follow their location', async () => {
  const route = fixture(origin + '/MyOto/', { status: 302 });
  await fetchStaticForQa(route, origin);
  expect(route.fetch).toHaveBeenCalledOnce();
  expect(route.fulfill).not.toHaveBeenCalled();
  expect(route.abort).toHaveBeenCalledWith('blockedbyclient');
});
test.each([
  ['https://example.invalid/', 'GET'],
  [origin + '/MyOto/', 'POST'],
])('blocks unexpected destinations and methods (%#)', async (url, method) => {
  const route = fixture(url, { method });
  await fetchStaticForQa(route, origin);
  expect(route.fetch).not.toHaveBeenCalled();
  expect(route.abort).toHaveBeenCalledWith('blockedbyclient');
});

test('synthetic CKAN intercept rejects absent, duplicated and unknown resources', () => {
  const registry = { fixture: { id: 'known-source' } };
  for (const query of [
    '',
    'resource_id=unknown-source',
    'resource_id=known-source&resource_id=known-source',
  ]) {
    expect(isKnownQaResource(new URLSearchParams(query), registry)).toBe(false);
  }
  expect(
    isKnownQaResource(
      new URLSearchParams('resource_id=known-source'),
      registry,
    ),
  ).toBe(true);
});

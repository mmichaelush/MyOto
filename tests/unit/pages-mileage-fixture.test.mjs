import { expect, test } from 'vitest';
import { selectLiveMileageFixture } from '../../scripts/pages-mileage-fixture.mjs';
import registry from '../../src/data/resources.json' with { type: 'json' };

const ORIGIN = 'https://mmichaelush.github.io';
const PLATE = 12345678;
const history = (value, engine = 'TEST-ENGINE-ONE') => ({
  mispar_rechev: PLATE,
  kilometer_test_aharon: value,
  mispar_manoa: engine,
});
const successful = (records) => ({ success: true, result: { records } });

function mock({
  exact = [history('35020'), history(35020), history(null), history(0)],
  active = { mispar_rechev: PLATE, shnat_yitzur: 2022 },
  origin = ORIGIN,
  sample = [history(35020)],
} = {}) {
  const calls = [];
  async function fetchImpl(url, options) {
    const query = url.searchParams;
    const source = query.get('resource_id');
    const filters = JSON.parse(query.get('filters') ?? 'null');
    expect(options.headers.Origin).toBe(ORIGIN);
    calls.push({
      source,
      filters,
      limit: query.get('limit'),
      fields: query.get('fields'),
    });
    let records;
    if (source === registry.history_1.id) records = filters ? exact : sample;
    else if (source === registry.private_cars_1.id) records = [active];
    else throw new Error('Unexpected source.');
    return new Response(JSON.stringify(successful(records)), {
      headers: { 'Access-Control-Allow-Origin': origin },
    });
  }
  return { calls, fetchImpl };
}

test('takes a data-minimized bounded sample, rechecks the exact plate and keeps matching duplicate values', async () => {
  const { calls, fetchImpl } = mock();
  await expect(selectLiveMileageFixture(ORIGIN, fetchImpl)).resolves.toEqual({
    plate: String(PLATE),
    reading: 35020,
    identity: 'plate-only',
  });
  expect(calls).toMatchObject([
    { source: registry.history_1.id, filters: null, limit: '12' },
    {
      source: registry.private_cars_1.id,
      filters: { mispar_rechev: [PLATE] },
      limit: '13',
    },
    {
      source: registry.private_cars_1.id,
      filters: { mispar_rechev: PLATE },
      limit: '2',
    },
    {
      source: registry.history_1.id,
      filters: { mispar_rechev: PLATE },
      limit: '9',
    },
  ]);
  expect(calls[3].fields).not.toContain('mivchan_acharon_dt');
});

test('selects the corroborated presentation only with matching engine evidence', async () => {
  const { fetchImpl } = mock({
    active: {
      mispar_rechev: PLATE,
      shnat_yitzur: 2017,
      mispar_manoa: ' test-engine-one ',
    },
  });
  await expect(
    selectLiveMileageFixture(ORIGIN, fetchImpl),
  ).resolves.toMatchObject({
    identity: 'corroborated',
  });
});

test.each([
  [[history(0), history(null)], /unique positive reading/],
  [[history(35020), history(35021)], /unique positive reading/],
  [[{ ...history(35020), mispar_rechev: 87654321 }], /unmatched records/],
  [Array.from({ length: 9 }, () => history(35020)), /exceeded its bounds/],
])('fails closed on unusable exact history fixture', async (exact, message) => {
  const { fetchImpl } = mock({ exact });
  await expect(selectLiveMileageFixture(ORIGIN, fetchImpl)).rejects.toThrow(
    message,
  );
});

test('fails closed if the official source disallows the website origin', async () => {
  const { fetchImpl, calls } = mock({ origin: 'https://different.example' });
  await expect(selectLiveMileageFixture(ORIGIN, fetchImpl)).rejects.toThrow(
    /does not allow/,
  );
  expect(calls).toHaveLength(1);
});

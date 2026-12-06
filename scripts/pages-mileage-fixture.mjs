import { strict as assert } from 'node:assert';
import registry from '../src/data/resources.json' with { type: 'json' };

const endpoint = 'https://data.gov.il/api/3/action/datastore_search';
const fields = 'mispar_rechev,kilometer_test_aharon,mispar_manoa';
const sampleSize = 12;
const exactLimit = 9;
const plateOf = (row) => String(row?.mispar_rechev ?? '');
const validPlate = (plate) => /^\d{7,8}$/.test(plate);
const engine = (row) =>
  String(row?.mispar_manoa ?? '')
    .trim()
    .toUpperCase();
const readingOf = (row) => {
  const raw = row?.kilometer_test_aharon;
  if (
    typeof raw !== 'number' &&
    !(typeof raw === 'string' && /^\d+$/.test(raw.trim()))
  )
    return undefined;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 ? value : undefined;
};

/**
 * Select one active car with a single positive official reading. Four bounded
 * requests; the caller keeps the fixture in memory and must not log its plate.
 */
export async function selectLiveMileageFixture(origin, fetchImpl = fetch) {
  async function records(resource, query) {
    const url = new URL(endpoint);
    url.search = new URLSearchParams({
      resource_id: registry[resource].id,
      include_total: 'false',
      ...query,
    });
    const response = await fetchImpl(url, {
      headers: { Origin: origin },
      signal: AbortSignal.timeout(12000),
    });
    assert(response.ok, 'Official CKAN response was not successful.');
    assert(
      ['*', origin].includes(
        response.headers.get('access-control-allow-origin'),
      ),
      'Official CKAN response does not allow the website origin.',
    );
    const body = await response.json();
    assert(
      body?.success === true && Array.isArray(body.result?.records),
      'Official CKAN payload is not a successful records response.',
    );
    assert(
      body.result.records.length <= Number(query.limit),
      'Official CKAN response exceeded the sample limit.',
    );
    return body.result.records;
  }
  const sample = await records('history_1', {
    limit: String(sampleSize),
    fields,
  });
  const ids = [
    ...new Set(
      sample
        .filter(
          (row) => validPlate(plateOf(row)) && readingOf(row) !== undefined,
        )
        .map((row) => Number(plateOf(row))),
    ),
  ];
  assert(
    ids.length,
    'No usable positive odometer value in the bounded sample.',
  );
  const activeList = await records('private_cars_1', {
    limit: String(sampleSize + 1),
    filters: JSON.stringify({ mispar_rechev: ids }),
    fields: 'mispar_rechev,shnat_yitzur',
  });
  const chosen = activeList.find(
    (row) =>
      ids.includes(Number(plateOf(row))) &&
      Number(row.shnat_yitzur) >= 2017 &&
      activeList.filter((candidate) => plateOf(candidate) === plateOf(row))
        .length === 1,
  );
  assert(
    chosen,
    'No unambiguous active post-2016 vehicle in the bounded sample.',
  );
  const plate = plateOf(chosen);
  const filters = JSON.stringify({ mispar_rechev: Number(plate) });
  const [registryRows, history] = await Promise.all([
    records('private_cars_1', { limit: '2', filters }),
    records('history_1', { limit: String(exactLimit), filters, fields }),
  ]);
  assert(
    registryRows.length === 1 && plateOf(registryRows[0]) === plate,
    'Exact active-registry match is not unique.',
  );
  assert(
    history.length < exactLimit &&
      history.every((row) => plateOf(row) === plate),
    'Exact odometer lookup exceeded its bounds or returned unmatched records.',
  );
  const positive = history.filter((row) => readingOf(row) !== undefined);
  const readings = new Set(positive.map(readingOf));
  assert(
    readings.size === 1,
    'Exact odometer lookup lacks a unique positive reading.',
  );
  const activeEngine = engine(registryRows[0]);
  const matches = positive.filter(
    (row) => activeEngine.length >= 6 && engine(row) === activeEngine,
  );
  assert(
    matches.length === 0 || matches.length === positive.length,
    'Exact odometer lookup returned mixed identity evidence.',
  );
  return {
    plate,
    reading: [...readings][0],
    identity: matches.length ? 'corroborated' : 'plate-only',
  };
}

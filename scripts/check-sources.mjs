import {
  createSourceClient,
  registry,
  valueContracts,
} from './source-audit-client.mjs';

// CKAN declares _id as int; normalize safe decimal text to the same ID.
function rowId(row) {
  const value = row?._id;
  const number =
    typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  return Number.isSafeInteger(number) && number >= 0 ? number : undefined;
}

async function query(client, name, parameters) {
  const response = await client.probe('datastore_search', {
    include_total: 'false',
    ...parameters,
    resource_id: registry[name].id,
  });
  if (response.outcome !== 'ok') {
    throw new Error(
      response.status
        ? `${response.outcome} (HTTP ${response.status})`
        : response.outcome,
    );
  }
  if (response.result?.resource_id !== registry[name].id)
    throw new Error('Unexpected resource identity');
  if (!response.cors) throw new Error('Missing CORS permission');
  if (
    !Array.isArray(response.result.fields) ||
    !Array.isArray(response.result.records)
  )
    throw new Error('Invalid schema response');
  const { records } = response.result;
  if (records.length > Number(parameters.limit))
    throw new Error('Source page exceeds requested limit');
  let previous;
  for (const row of records) {
    const id = rowId(row);
    if (id === undefined || (previous !== undefined && previous >= id))
      throw new Error('Source rows lack strictly increasing integer IDs');
    previous = id;
  }
  return response.result;
}

export async function checkSource(name, client = createSourceClient()) {
  const contracts = valueContracts();
  if (!Object.hasOwn(contracts, name))
    throw new Error('Unknown value contract');
  const fields = contracts[name];
  const selected = ['_id', ...fields];
  const params = { fields: selected.join(','), sort: '_id asc' };
  const sample = await query(client, name, { ...params, limit: '2' });
  const present = new Set(sample.fields.map((field) => field.id));
  const missing = fields.filter((field) => !present.has(field));
  if (missing.length) throw new Error(`Missing ${missing.join(', ')}`);
  const samples = sample.records.filter((row) =>
    fields.every(
      (field) =>
        row[field] !== null && row[field] !== undefined && row[field] !== '',
    ),
  );
  if (!samples.length) throw new Error('No replayable sample keys');
  const singleField = fields.length === 1 || name === 'recall';
  const key = fields[0];
  const keys = [...new Set(samples.map((row) => row[key]))];
  const replayFields = singleField ? [key] : fields;
  const filters = singleField
    ? { [key]: keys }
    : Object.fromEntries(fields.map((field) => [field, samples[0][field]]));
  const replay = await query(client, name, {
    ...params,
    filters: JSON.stringify(filters),
    limit: '20',
  });
  if (
    !replay.records.length ||
    replay.records.some((row) =>
      replayFields.some((field) =>
        singleField
          ? !keys.includes(row[field])
          : row[field] !== filters[field],
      ),
    )
  )
    throw new Error('Exact filter returned unexpected records');
  if (
    singleField &&
    keys.some((value) => !replay.records.some((row) => row[key] === value))
  )
    throw new Error('An exact array value was missing');
  if (name === 'offRoad_2' && keys.length === 2) {
    const next = await query(client, name, {
      ...params,
      filters: JSON.stringify(filters),
      limit: '1',
      offset: '1',
    });
    const expected = replay.records[1];
    const actual = next.records[0];
    if (
      next.records.length !== 1 ||
      !expected ||
      rowId(actual) !== rowId(expected) ||
      actual[key] !== expected[key]
    )
      throw new Error('Offset did not return the expected row and key');
  }
  return singleField ? 'exact array' : 'exact composite';
}

if (import.meta.main) {
  const client = createSourceClient();
  for (const name of Object.keys(valueContracts())) {
    try {
      const method = await checkSource(name, client);
      console.log(`${name} OK (${method})`);
    } catch (error) {
      console.error(`${name}: ${error.message}`);
      process.exitCode = 1;
    }
  }
}

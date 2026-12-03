import {
  createSourceClient,
  registry,
  valueContracts,
} from './source-audit-client.mjs';

const client = createSourceClient();
async function query(name, parameters) {
  const response = await client.probe('datastore_search', {
    resource_id: registry[name].id,
    include_total: 'false',
    ...parameters,
  });
  if (response.outcome !== 'ok') {
    throw new Error(
      response.status
        ? `${response.outcome} (HTTP ${response.status})`
        : response.outcome,
    );
  }
  if (!response.cors) throw new Error('Missing CORS permission');
  if (
    !Array.isArray(response.result.fields) ||
    !Array.isArray(response.result.records)
  )
    throw new Error('Invalid schema response');
  return response.result;
}

for (const [name, fields] of Object.entries(valueContracts())) {
  try {
    const selected = ['_id', ...fields];
    const params = { fields: selected.join(','), sort: '_id asc' };
    const sample = await query(name, { ...params, limit: '2' });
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
    const replay = await query(name, {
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
      const next = await query(name, {
        ...params,
        filters: JSON.stringify(filters),
        limit: '1',
        offset: '1',
      });
      if (next.records[0]?._id !== replay.records[1]?._id)
        throw new Error('Offset did not advance as expected');
    }
    console.log(
      `${name} OK (${singleField ? 'exact array' : 'exact composite'})`,
    );
  } catch (error) {
    console.error(`${name}: ${error.message}`);
    process.exitCode = 1;
  }
}

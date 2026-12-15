import {
  contractFor,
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

function keyMatchesType(value, type) {
  if (type === 'numeric') return Number.isSafeInteger(value);
  if (type === 'text')
    return typeof value === 'string' && Boolean(value.trim());
  return false;
}

function exactTotal(result) {
  return result.total_was_estimated === false ? result.total : undefined;
}

async function query(client, name, parameters, selected) {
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
  const { fields, records } = response.result;
  const limit = Number(parameters.limit);
  const offset = Number(parameters.offset ?? 0);
  const received = new Map(fields.map((field) => [field?.id, field?.type]));
  const expected = contractFor(name).fields;
  if (
    received.size !== fields.length ||
    selected.some((field) => received.get(field) !== expected[field])
  )
    throw new Error('Unexpected source field contract');
  if (records.length > limit)
    throw new Error('Source page exceeds requested limit');
  // This probe asks to omit totals. Only a volunteered, explicitly exact
  // count constrains the page length; estimates and absent counts do not.
  const total = exactTotal(response.result);
  if (
    total !== undefined &&
    (!Number.isSafeInteger(total) ||
      total < 0 ||
      records.length !== Math.min(limit, Math.max(0, total - offset)))
  )
    throw new Error('Source page contradicts provider-reported exact count');
  let previous;
  for (const row of records) {
    const id = rowId(row);
    if (id === undefined || (previous !== undefined && previous >= id))
      throw new Error('Source rows lack strictly increasing integer IDs');
    previous = id;
  }
  return response.result;
}

const partialRecall = 'exact array; partial recall details';

function recallDetailsPartial(rows, fieldType) {
  const details = rows.map(({ RECALL_ID }) => RECALL_ID);
  if (
    details.some(
      (detail) =>
        detail !== null &&
        detail !== undefined &&
        !keyMatchesType(detail, fieldType),
    )
  )
    throw new Error('Recall audit encountered an invalid detail key');
  return details.some((detail) => detail === null || detail === undefined);
}

export async function checkSource(name, client = createSourceClient()) {
  const contracts = valueContracts();
  if (!Object.hasOwn(contracts, name))
    throw new Error('Unknown value contract');
  const fields = contracts[name];
  const selected = ['_id', ...fields];
  const params = { fields: selected.join(','), sort: '_id asc' };
  const sample = await query(client, name, { ...params, limit: '2' }, selected);
  const expected = contractFor(name).fields;
  const singleField = fields.length === 1 || name === 'recall';
  const key = fields[0];
  const replayFields = singleField ? [key] : fields;
  const candidates = sample.records.filter((row) => {
    let missing = false;
    for (const field of replayFields) {
      const value = row[field];
      const type = expected[field];
      if (
        value === null ||
        value === undefined ||
        value === '' ||
        (type === 'text' && typeof value === 'string' && !value.trim())
      ) {
        missing = true;
      } else if (!keyMatchesType(value, type)) {
        throw new Error('Unexpected sample key type');
      }
    }
    return !missing;
  });
  if (!candidates.length) throw new Error('No replayable sample keys');
  // Preserve the existing request gate: a plate without a sample detail key
  // is partial evidence and never causes a replay on its own.
  const partialSample =
    name === 'recall' && recallDetailsPartial(candidates, expected.RECALL_ID);
  const samples = partialSample
    ? candidates.filter((row) =>
        keyMatchesType(row.RECALL_ID, expected.RECALL_ID),
      )
    : candidates;
  if (!samples.length) return partialRecall;
  const keys = [...new Set(samples.map((row) => row[key]))];
  const filters = singleField
    ? { [key]: keys }
    : Object.fromEntries(fields.map((field) => [field, samples[0][field]]));
  const replay = await query(
    client,
    name,
    {
      ...params,
      filters: JSON.stringify(filters),
      limit: '20',
    },
    selected,
  );
  if (
    !replay.records.length ||
    replay.records.some((row) =>
      replayFields.some(
        (field) =>
          !keyMatchesType(row[field], expected[field]) ||
          (singleField
            ? !keys.includes(row[field])
            : row[field] !== filters[field]),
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
    const next = await query(
      client,
      name,
      {
        ...params,
        filters: JSON.stringify(filters),
        limit: '1',
        offset: '1',
      },
      selected,
    );
    const replayTotal = exactTotal(replay);
    const nextTotal = exactTotal(next);
    if (
      replayTotal !== undefined &&
      nextTotal !== undefined &&
      replayTotal !== nextTotal
    )
      throw new Error('Source pages disagree on the exact count');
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
  if (name === 'recall') {
    const partialReplay = recallDetailsPartial(
      replay.records,
      expected.RECALL_ID,
    );
    const replayById = new Map(replay.records.map((row) => [rowId(row), row]));
    if (
      partialSample ||
      partialReplay ||
      samples.some((row) => {
        const received = replayById.get(rowId(row));
        return (
          !received ||
          received[key] !== row[key] ||
          received.RECALL_ID !== row.RECALL_ID
        );
      })
    )
      return partialRecall;
  }
  return singleField ? 'exact array' : 'exact composite';
}

if (import.meta.main) {
  const client = createSourceClient();
  for (const name of Object.keys(valueContracts())) {
    try {
      const method = await checkSource(name, client);
      if (method === partialRecall) {
        console.warn(`${name} PARTIAL (${method})`);
        process.exitCode = 1;
      } else {
        console.log(`${name} OK (${method})`);
      }
    } catch (error) {
      console.error(`${name}: ${error.message}`);
      process.exitCode = 1;
    }
  }
}

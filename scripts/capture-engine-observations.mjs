import { open, readFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { setTimeout } from 'node:timers/promises';
import resources from '../src/data/resources.json' with { type: 'json' };
import { verifiedEngineRows } from './diff-vehicle-observations.mjs';

import {
  openPrivateCaptureSession,
  sourceCountQuery,
  writePrivateCaptureReceipt,
} from './private-capture-session.mjs';

const source = resources.heavy.id;
const sampleLimit = 250;
const scanLimit = 10000;
const lookupLimit = 50;
const fields = [
  'mispar_rechev',
  'mispar_shilda',
  'mispar_manoa',
  'tozeret_nm',
  'degem_nm',
  'degem_manoa',
];
const profile = {
  adapter: 'heavy-engine-history',
  sources: { heavy: { id: source, fields } },
  schemaVersion: 1,
};
const projection = ['_id', ...fields];
export async function captureEngineObservations({
  output,
  previousPath,
  full = false,
  resume,
  fetcher = fetch,
  wait = setTimeout,
  pageSize = scanLimit,
  inspectPlan,
  inspectVolume,
  signal,
}) {
  if (
    !output ||
    (resume && (!full || previousPath || output === '--check')) ||
    !Number.isSafeInteger(pageSize) ||
    pageSize < 1
  )
    throw new Error('Invalid engine capture options.');
  const file = resolve(output);
  let session;
  let ownsFile = false;
  try {
    async function read(action, query, reserveRequest) {
      const url = new URL(action, 'https://data.gov.il/api/3/action/');
      url.search = new URLSearchParams(query);
      for (let attempt = 0; ; attempt++) {
        signal?.throwIfAborted();
        reserveRequest?.();
        try {
          const timeout = AbortSignal.timeout(30000);
          const response = await fetcher(url, {
            signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
            redirect: 'error',
          });
          if (!response.ok)
            throw new Error(`Engine source returned HTTP ${response.status}`);
          const body = await response.json();
          if (body.success !== true || !body.result)
            throw new Error('Unexpected CKAN response');
          return body.result;
        } catch (error) {
          signal?.throwIfAborted();
          if (attempt >= 2) throw error;
          await wait(800 * 2 ** attempt);
        }
      }
    }

    if (resume) {
      session = await openPrivateCaptureSession({
        file,
        planPath: resume,
        read,
        pageSize,
        inspectPlan,
        inspectVolume,
        profile,
      });
      if (session.unchanged) return { status: 'unchanged' };
    }
    const timestamp = new Date(session?.capturedAt ?? Date.now());
    const date = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jerusalem',
      year: 'numeric',
      month: '2-digit',
    }).formatToParts(timestamp);
    const month = ['year', 'month']
      .map((type) => date.find((part) => part.type === type).value)
      .join('-');

    function mapRows(records, plates) {
      if (
        !Array.isArray(records) ||
        records.some(
          (row) =>
            !row ||
            projection.some((field) => !Object.hasOwn(row, field)) ||
            (plates && !plates.includes(Number(row.mispar_rechev))),
        ) ||
        (plates && records.length >= sampleLimit)
      )
        throw new Error('Engine source returned incomplete or unexpected rows');
      // These identity fields are nullable text in the resumed projection. Do
      // not let normalization silently discard non-text values as missing.
      if (
        session &&
        records.some(({ mispar_shilda, mispar_manoa }) =>
          [mispar_shilda, mispar_manoa].some(
            (value) => value !== null && typeof value !== 'string',
          ),
        )
      )
        throw new Error('Unexpected engine source field types');
      // A structured value (for example [1234]) can stringify to a valid
      // registration key. Only the supported scalar forms may be normalized.
      if (
        session &&
        records.some(
          ({ mispar_rechev: plate }) =>
            plate !== null &&
            typeof plate !== 'string' &&
            !Number.isSafeInteger(plate),
        )
      )
        throw new Error('Unexpected engine source field types');
      return records.map((row) => ({
        id: row._id,
        vehicleMaker: row.tozeret_nm,
        vehicleModel: row.degem_nm,
        engineModel: row.degem_manoa,
        plate: String(row.mispar_rechev),
        vin: row.mispar_shilda,
        engine: row.mispar_manoa,
        verified: true,
      }));
    }

    async function rows(plates, offset = 0, limit = sampleLimit) {
      const result = await read(
        'datastore_search',
        {
          resource_id: source,
          fields: projection.join(','),
          sort: full || plates ? '_id asc' : '_id desc',
          offset: String(offset),
          limit: String(limit),
          include_total: 'false',
          ...(plates && { filters: JSON.stringify({ mispar_rechev: plates }) }),
        },
        session?.journal.reserveRequest,
      );
      if (session && result.resource_id !== source)
        throw new Error(
          'Engine source page identity did not match the checkpoint.',
        );
      return result.records;
    }

    let observations;
    if (full) {
      if (previousPath)
        throw new Error('Full capture scans the current frame directly');
      const revision = async () => {
        const meta = await read('resource_show', { id: source });
        if (
          !meta.last_modified ||
          !Number.isFinite(Date.parse(meta.last_modified))
        )
          throw new Error('Engine registry revision unavailable');
        return meta.last_modified;
      };
      const stored = session?.sourceByKey.get('heavy');
      const before = stored?.revision ?? (await revision());
      const total =
        stored?.expectedRows ??
        (await read('datastore_search', sourceCountQuery(source)).then(
          ({ total, total_was_estimated }) => {
            if (
              !Number.isSafeInteger(total) ||
              total <= 0 ||
              total_was_estimated
            )
              throw new Error('Exact engine registry size unavailable');
            return total;
          },
        ));
      observations = [];
      let offset = 0;
      let lastId = -1;
      function processPage(records, limit, fetched) {
        const page = mapRows(records);
        if (page.length !== limit)
          throw new Error(`Incomplete engine registry at offset ${offset}`);
        for (const row of page) {
          if (!Number.isSafeInteger(row.id) || row.id <= lastId)
            throw new Error('Engine registry rows are duplicated or unordered');
          lastId = row.id;
        }
        if (stored && fetched)
          session.journal.commitPage({
            key: 'heavy',
            revision: before,
            offset,
            records: records.map((row) =>
              Object.fromEntries(
                projection.map((field) => [field, row[field]]),
              ),
            ),
          });
        observations.push(...page);
        offset += limit;
      }
      if (stored) {
        for (const records of session.journal.pages('heavy'))
          processPage(records, Math.min(pageSize, total - offset), false);
        if (offset !== stored.nextOffset || lastId !== stored.lastId)
          throw new Error(
            'Engine capture checkpoint does not match committed pages.',
          );
      }
      while (offset < total) {
        if (offset) await wait(500);
        const limit = Math.min(pageSize, total - offset);
        const fetched = await rows(undefined, offset, limit);
        signal?.throwIfAborted();
        processPage(fetched, limit, true);
      }
      if (!session && (await revision()) !== before)
        throw new Error('Engine registry revision changed during capture');
    } else if (previousPath) {
      const previous = JSON.parse(await readFile(previousPath, 'utf8'));
      if (
        previous.source !== source ||
        !Array.isArray(previous.rows) ||
        !/^\d{4}-(?:0[1-9]|1[0-2])$/.test(previous.month ?? '') ||
        previous.month >= month
      )
        throw new Error(
          'Expected an earlier snapshot from the same official resource',
        );
      const plates = [...verifiedEngineRows(previous.rows).values()].map(
        ({ plate }) => Number(plate),
      );
      if (!plates.length || plates.length > sampleLimit)
        throw new Error('The earlier snapshot has an unexpected sample size');
      observations = [];
      for (let offset = 0; offset < plates.length; offset += lookupLimit) {
        if (offset) await wait(800);
        const batch = plates.slice(offset, offset + lookupLimit);
        observations.push(...mapRows(await rows(batch), batch));
      }
    } else {
      observations = mapRows(await rows());
    }
    signal?.throwIfAborted();
    const verified = [...verifiedEngineRows(observations)].map(
      ([vin, row]) => ({
        vin,
        ...row,
        verified: true,
      }),
    );
    if (output !== '--check') {
      if (!verified.length) throw new Error('No verified observations to save');
      const handle = await open(file, 'wx', 0o600);
      ownsFile = true;
      try {
        await handle.writeFile(
          JSON.stringify(
            {
              month,
              source,
              fetchedAt: timestamp.toISOString(),
              rows: verified,
            },
            null,
            2,
          ) + '\n',
        );
        await handle.sync();
      } finally {
        await handle.close();
      }
      if (session) {
        const receipt = await session.complete();
        await writePrivateCaptureReceipt(
          file,
          timestamp.toISOString(),
          receipt,
        );
      }
    }
    return { month, sampled: observations.length, verified: verified.length };
  } catch (error) {
    if (ownsFile) await rm(file, { force: true });
    throw error;
  } finally {
    await session?.close?.();
  }
}

if (import.meta.main) {
  // Keep the existing positional --check command usable with no write.
  const args = process.argv.slice(2);
  const { values, positionals } = parseArgs({
    args: args.map((arg) => (arg === '--check' ? '__check__' : arg)),
    allowPositionals: true,
    options: { full: { type: 'boolean' }, resume: { type: 'string' } },
  });
  const [output, previousPath] = positionals;
  if (!output || positionals.length > 2)
    throw new Error(
      'Usage: node scripts/capture-engine-observations.mjs [--full] output.json [previous.json] [--resume plan.json]',
    );
  console.log(
    JSON.stringify(
      await captureEngineObservations({
        output: output === '__check__' ? '--check' : output,
        previousPath,
        ...values,
      }),
    ),
  );
}

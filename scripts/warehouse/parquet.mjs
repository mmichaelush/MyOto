import { spawn } from 'node:child_process';
import { dirname } from 'node:path';
import { createInterface } from 'node:readline';
import { inputFields } from './fields.mjs';

const read = "read_parquet('source')";

async function* query(path, sql) {
  const executable = process.env.MYOTO_DUCKDB ?? 'duckdb';
  const options = [
    '-no-init',
    '-no-stdin',
    '-bail',
    '-jsonlines',
    '-c',
    'SET autoinstall_known_extensions=false; SET autoload_known_extensions=false; SET threads=1; ' +
      sql,
  ];
  const child = spawn(executable, options, {
    cwd: dirname(path),
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const status = new Promise((resolve) => {
    child.once('error', () => resolve(null));
    child.once('close', resolve);
  });
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      if (!line.trim()) continue;
      let row;
      try {
        row = JSON.parse(line);
      } catch {
        throw new Error('Invalid Parquet reader output');
      }
      yield row;
    }
    if ((await status) !== 0)
      throw new Error(
        'Parquet reader failed. Check the DuckDB executable and source.',
      );
  } finally {
    lines.close();
    if (child.exitCode === null) child.kill();
    await status;
  }
}

export async function* parquetRows(path, mapping) {
  const columns = new Set();
  for await (const row of query(path, 'DESCRIBE SELECT * FROM ' + read))
    columns.add(row.column_name);
  const fields = mapping
    ? Object.entries(mapping)
    : inputFields
        .filter((field) => columns.has(field))
        .map((field) => [field, field]);
  if (fields.some(([, source]) => !columns.has(source)))
    throw new Error('Missing mapped source columns');
  if (
    !fields.some(([field]) =>
      ['vin', 'plate', 'historicalChassis'].includes(field),
    )
  )
    throw new Error('Parquet source is missing canonical identity fields');

  // Quote arbitrary source names as identifiers; canonical names use a fixed allowlist.
  // Cast in DuckDB so JavaScript does not silently round exact identifier values.
  const identifier = (value) => '"' + value.replaceAll('"', '""') + '"';
  const projection = fields
    .map(
      ([field, source]) =>
        `CAST(${identifier(source)} AS VARCHAR) AS ${identifier(field)}`,
    )
    .join(', ');
  yield* query(path, `SELECT ${projection} FROM ${read}`);
}

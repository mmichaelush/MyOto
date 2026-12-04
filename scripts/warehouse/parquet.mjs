import { spawn } from 'node:child_process';
import { dirname } from 'node:path';
import { createInterface } from 'node:readline';

const fields = [
  'vin',
  'plate',
  'odometer',
  'testDate',
  'engine',
  'ownerKind',
  'maker',
  'model',
  'engineModel',
  'registrationDate',
  'roadStartDate',
  'measurementDate',
];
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

export async function* parquetRows(path) {
  const columns = new Set();
  for await (const row of query(path, 'DESCRIBE SELECT * FROM ' + read))
    columns.add(row.column_name);
  if (!columns.has('vin') && !columns.has('plate'))
    throw new Error('Parquet source is missing canonical identity fields');

  // Names come from the fixed allowlist. Cast numbers in DuckDB so JavaScript
  // does not silently round large identifiers or odometer values at decode time.
  const projection = fields
    .filter((field) => columns.has(field))
    .map((field) => `CAST("${field}" AS VARCHAR) AS "${field}"`)
    .join(', ');
  yield* query(path, `SELECT ${projection} FROM ${read}`);
}

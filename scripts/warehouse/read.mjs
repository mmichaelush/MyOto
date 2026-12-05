import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { parquetRows } from './parquet.mjs';

// Parse quoted commas, escaped quotes and multiline fields across input chunks.
async function* csvRows(file) {
  let fields = [];
  let cell = '';
  let quoted = false;
  let closing = false;
  let skipLf = false;
  let header;
  for await (const chunk of createReadStream(file, { encoding: 'utf8' })) {
    for (const character of chunk) {
      if (skipLf) {
        skipLf = false;
        if (character === '\n') continue;
      }
      if (quoted) {
        if (!closing) {
          if (character === '"') closing = true;
          else cell += character;
          continue;
        }
        if (character === '"') {
          cell += '"';
          closing = false;
          continue;
        }
        if (!',\r\n'.includes(character))
          throw new Error('Invalid CSV quoted field');
        quoted = false;
        closing = false;
      }
      if (character === '"') {
        if (cell) throw new Error('Invalid CSV field');
        quoted = true;
      } else if (',\r\n'.includes(character)) {
        fields.push(cell);
        cell = '';
        if (character === ',') continue;
        skipLf = character === '\r';
        if (!(fields.length === 1 && fields[0] === '')) {
          if (!header) header = csvHeader(fields);
          else yield csvRecord(header, fields);
        }
        fields = [];
      } else if (character !== '\uFEFF' || header || fields.length || cell) {
        cell += character;
      }
    }
  }
  if (quoted && !closing) throw new Error('Unterminated CSV field');
  if (fields.length || cell || closing) {
    fields.push(cell);
    if (!header) header = csvHeader(fields);
    else yield csvRecord(header, fields);
  }
  if (!header) throw new Error('Missing CSV header');
}

function csvHeader(fields) {
  const header = fields.map((field) => field.trim());
  if (header.includes('') || new Set(header).size !== header.length)
    throw new Error('Invalid CSV header');
  return header;
}

function csvRecord(header, fields) {
  if (header.length !== fields.length)
    throw new Error('CSV row does not match the header');
  return Object.fromEntries(header.map((key, index) => [key, fields[index]]));
}

export async function* readRows(path, format, expectedObserved, columns) {
  if (format === 'csv') {
    yield* csvRows(path);
  } else if (format === 'json') {
    const records = JSON.parse(
      (await readFile(path, 'utf8')).replace(/^\uFEFF/, ''),
    );
    if (!Array.isArray(records)) throw new Error('Expected a JSON array');
    yield* records;
  } else if (format === 'jsonl') {
    const lines = createInterface({
      input: createReadStream(path),
      crlfDelay: Infinity,
    });
    for await (const line of lines) {
      if (line.trim()) yield JSON.parse(line.replace(/^\uFEFF/, ''));
    }
  } else if (format === 'parquet') {
    yield* parquetRows(path, columns);
  } else if (format === 'sqlite') {
    // Compatible with the completed snapshots produced by capture-private-history.mjs.
    const source = new DatabaseSync(path, { readOnly: true });
    try {
      const capture = source.prepare('SELECT observedAt FROM capture').all();
      if (
        capture.length !== 1 ||
        Date.parse(capture[0].observedAt) !== Date.parse(expectedObserved)
      )
        throw new Error('SQLite capture date does not match the descriptor');
      yield* source
        .prepare(
          'SELECT vin, plate, odometer, testDate, engine, maker, model, engineModel FROM observations ORDER BY plate',
        )
        .iterate();
    } finally {
      source.close();
    }
  } else {
    throw new Error('Unsupported input format');
  }
}

import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, test } from 'vitest';

const script = fileURLToPath(
  new URL('../../scripts/check-pages-artifact.mjs', import.meta.url),
);
let dir;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'myoto-pages-fixture-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function put(name, data) {
  const path = join(dir, name);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, data);
}

const verify = () =>
  spawnSync(process.execPath, [script, dir], { encoding: 'utf8' });

test('allows a minimal public build, aggregate exports and a revision marker', async () => {
  await put('index.html', '<title>MyOto</title>');
  await put('fleet/counts.json', JSON.stringify({ total: 1 }));
  await put(
    'registrations/2025.csv',
    'month,with_model_code,without_model_code,total\n202501,20,3,23',
  );
  // Engine history can have an underscore shard, but not vehicle payloads.
  await put('engines/history/z_.json', '{}');
  await put('release.json', JSON.stringify({ revision: 'a'.repeat(40) }));
  expect(verify().status).toBe(0);
});

test('accepts only the reviewed 13-column electric metadata layout', async () => {
  const name = 'electric/counts-with-metadata.csv';
  const header =
    '"מחוז","נפה","בעלות","כמות","מקור","מזהה משאב","עדכון מקור","מועד משיכה","אוכלוסייה","היקף הפילוח","סך החשמליים בצילום","ספירה עם פילוח חסר בצילום","מגבלת כיסוי"';
  await put(name, `\uFEFF${header}\r\n`);
  expect(verify().status).toBe(0);
  await put(name, `${header},"VIN"\r\n`);
  expect(verify().stderr).toMatch(/identifier field/i);
  await put(name, `${header},"other"\r\n`);
  expect(verify().stderr).toMatch(
    /unexpected electric aggregate metadata columns/i,
  );
});

test('allows only the dedicated specification coverage CSV and reviewed columns', async () => {
  const path = 'fleet/specification-coverage/counts-v2.csv';
  const legacyPath = 'fleet/specification-coverage/counts.csv';
  const header = [
    'production_year',
    'vehicle_type_code',
    'specification_tuples',
    'safety_known',
    'safety_missing',
    ...Array.from({ length: 9 }, (_, level) => `safety_level_${level}`),
    'transmission_automatic',
    'transmission_non_automatic_flag',
    'transmission_missing',
    'fuel_known',
    'fuel_unknown_or_missing',
    'propulsion_known',
    'propulsion_unknown_or_missing',
    'drive_known',
    'drive_unknown_or_missing',
    'snapshot_fetched_at',
    'source_updated_at',
    'source_url',
    'catalog_counts_updated_at',
    'catalog_counts_source_url',
  ]
    .map((value) => JSON.stringify(value))
    .join(',');
  const legacyHeader = header
    .split(',')
    .filter((_, i) => i < 17 || i >= 23)
    .join(',');
  await put(legacyPath, legacyHeader);
  await put(path, `\uFEFF${header}\r\n`);
  expect(verify().status).toBe(0);
  await put(legacyPath, header);
  expect(verify().stderr).toMatch(
    /unexpected specification coverage aggregate columns/i,
  );
  await put(legacyPath, legacyHeader);
  await put(path, legacyHeader);
  expect(verify().stderr).toMatch(
    /unexpected specification coverage aggregate columns/i,
  );
  await put(path, header);
  expect(verify().status).toBe(0);
  await put(path, `${header},"other"\r\n`);
  expect(verify().stderr).toMatch(
    /unexpected specification coverage aggregate columns/i,
  );
  await put(path, `${header},"VIN"\r\n`);
  expect(verify().stderr).toMatch(/identifier field/i);
  await put(path, `${header}\r\n`);
  await put('fleet/specification-coverage/other.csv', header);
  expect(verify().stderr).toMatch(/unexpected artifact path or type/i);
});

test.each([
  ['raw-data/source.html', '<p>synthetic</p>', /restricted artifact path/i],
  ['private.parquet', 'mock', /unexpected artifact path or type/i],
  ['fleet/mileage/other.csv', 'total', /unexpected artifact path or type/i],
  ['electric/other.csv', 'total', /unexpected artifact path or type/i],
  [
    'engines/history/k_.json',
    '{"plate_number":"SYNTHETIC-ONLY"}',
    /identifier field/i,
  ],
  [
    'registrations/2025.csv',
    '"VIN",total\nSYNTHETIC-ONLY,1',
    /identifier field/i,
  ],
  ['_astro/bundle.js', 'gh' + 'p_' + 'x'.repeat(36), /possible credential/i],
  [
    'images/innocent.png',
    Buffer.from('50415231', 'hex'),
    /database signature/i,
  ],
  [
    'release.json',
    '{"revision":"not-a-revision"}',
    /invalid public release marker/i,
  ],
])('rejects disallowed artifact payload in %s', async (file, data, reason) => {
  await put(file, data);
  const checked = verify();
  expect(checked.status).toBe(1);
  expect(checked.stderr).toMatch(reason);
});

test.skipIf(process.platform === 'win32')(
  'rejects symlinks before upload',
  async () => {
    await put('index.html', '<title>MyOto</title>');
    await symlink('index.html', join(dir, 'link.html'));
    const checked = verify();
    expect(checked.status).toBe(1);
    expect(checked.stderr).toMatch(/unexpected artifact path or type/i);
  },
);

test('accepts only the reviewed annual mileage aggregate layout', async () => {
  const name = 'fleet/mileage/annual-mileage.csv';
  const header =
    '"vehicle_type","calendar_year","total_million_km_rounded","average_thousand_km_per_vehicle_rounded","published_total_change_percent_2025_vs_2024","published_average_change_percent_2025_vs_2024","source_tables","source_methodology"';
  await put(name, header);
  expect(verify().status).toBe(0);
  await put(name, header + ',"other"');
  expect(verify().stderr).toMatch(
    /unexpected annual mileage aggregate columns/i,
  );
  await put(name, header + ',"VIN"');
  expect(verify().stderr).toMatch(/identifier field/i);
});

test('accepts only the exact model shares aggregate export and columns', async () => {
  const name = 'fleet/model-shares/counts.csv';
  const header = [
    'סוג במקור',
    'קבוצה',
    'מזהה דגם',
    'שם',
    'פעילים',
    'מכנה במקור',
    'נתח כשבר',
    'מקור',
    'גרסת מקור',
    'צילום מצב',
    'שורות מקור שהוחרגו',
  ]
    .map((column) => JSON.stringify(column))
    .join(',');
  await put(name, `\uFEFF${header}\r\n`);
  expect(verify().status).toBe(0);
  await put(name, `${header},"other"\r\n`);
  expect(verify().stderr).toMatch(/unexpected model share aggregate columns/i);
  await put(name, `${header},"VIN"\r\n`);
  expect(verify().stderr).toMatch(/identifier field/i);
  await put(name, header);
  await put('fleet/model-shares/other.csv', header);
  expect(verify().stderr).toMatch(/unexpected artifact path or type/i);
});

const fictionalValue = 'TEST-FIXTURE' + '-NOT-A-VEHICLE-ID';

test.each(['misgeret', 'mispar_tzama', 'bus_license_id', 'mispar_shilda'])(
  'rejects the %s source field even in an approved JSON route',
  async (field) => {
    await put(
      'fleet/counts.json',
      JSON.stringify({ items: [{ [field]: fictionalValue }] }),
    );
    const checked = verify();
    expect(checked.status).toBe(1);
    expect(checked.stderr).toMatch(/identifier field/i);
    expect(checked.stderr).not.toContain(fictionalValue);
  },
);

test.each([
  [
    'index.html',
    (data) => '<script type="application/json">' + data + '</script>',
  ],
  ['index.html', (data) => "<div data-record='" + data + "'></div>"],
  [
    'index.html',
    () =>
      '<table><tr><th>Model</th><th>מספר שלדה</th></tr><tr><th scope="row">Example</th><td>' +
      fictionalValue +
      '</td></tr></table>',
  ],
  ['_astro/generated.js', (data) => 'const payload = [' + data + '];'],
])('rejects typed vehicle payload in a public %s', async (name, payload) => {
  const data = JSON.stringify({ ['bus_' + 'license_id']: fictionalValue });
  await put(name, payload(data));
  const checked = verify();
  expect(checked.status).toBe(1);
  expect(checked.stderr).toMatch(/identifier field/i);
  expect(checked.stderr).not.toContain(fictionalValue);
});

test('does not treat markup labels, dynamic references or aggregate keys as vehicle rows', async () => {
  await put(
    'index.html',
    '<label for="plate">מספר רישוי</label><input id="plate" name="plate">',
  );
  await put(
    '_astro/generated.js',
    'const labels={misgeret:"מספר שלדה"}; const query = {bus_license_id: Number(search)};',
  );
  await put(
    'fleet/counts.json',
    JSON.stringify({ model_code: 120, engine_code: 'AB', total: 31 }),
  );
  expect(verify().status).toBe(0);
});

test('cannot add reviewed-directory exports or extra row cells without a schema review', async () => {
  await put('models/other-output.json', '{}');
  expect(verify().stderr).toMatch(/unexpected artifact path or type/i);
  await rm(join(dir, 'models/other-output.json'));
  await put('registrations/2025.csv', 'month,total\n202501,20,EXTRA');
  expect(verify().stderr).toMatch(/inconsistent structured artifact data/i);
});

test('checks literal JS-array values without rejecting dynamic source filters', async () => {
  const name = '_astro/dist.js';
  const field = 'mis' + 'geret';
  await put(name, 'const filter = {' + field + ': [value, String(input)]};');
  expect(verify().status).toBe(0);
  await put(
    name,
    'const record = {' + field + ': [null, ["' + fictionalValue + '"]]};',
  );
  expect(verify().stderr).toMatch(/identifier field/i);
});

test('parses multiple inert JSONL records separately in HTML', async () => {
  const wrap = (data) =>
    '<script type="application/jsonl">' + data + '</script>';
  const first = '{"count":12}';
  const second = JSON.stringify({ ['mis' + 'geret']: fictionalValue });
  await put('index.html', wrap(first + '\n' + '{"total":31}'));
  expect(verify().status).toBe(0);
  await put('index.html', wrap(first + '\n' + second));
  expect(verify().stderr).toMatch(/identifier field/i);
});

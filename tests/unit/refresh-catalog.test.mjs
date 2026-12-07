import { execFile } from 'node:child_process';
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';

// Run the real refresh entry point with local, synthetic CKAN responses.
it('projects validated official fields onto the exact model variant only', async () => {
  const fixture = await mkdtemp(join(tmpdir(), 'myoto-catalog-refresh-'));
  try {
    const output = join(fixture, 'src', 'data', 'catalog.json');
    const revision = '2025-01-01';
    await mkdir(join(fixture, 'src', 'data'), { recursive: true });
    await writeFile(
      output,
      JSON.stringify({
        catalogSchema: 3,
        catalogProjection: 1,
        generation: { modelCounts: revision, modelDetails: revision },
      }),
    );
    await writeFile(
      join(fixture, 'src', 'data', 'resources.json'),
      JSON.stringify({
        modelDetails: { id: 'details' },
        modelCounts: { id: 'counts' },
      }),
    );
    await mkdir(join(fixture, 'scripts'));
    await copyFile(
      new URL('../../scripts/refresh-catalog.mjs', import.meta.url),
      join(fixture, 'scripts', 'refresh.mjs'),
    );
    await copyFile(
      new URL('../../scripts/catalog-approval-and-wltp.mjs', import.meta.url),
      join(fixture, 'scripts', 'catalog-approval-and-wltp.mjs'),
    );
    await writeFile(
      join(fixture, 'mock-ckan.mjs'),
      `
import timers from 'node:timers/promises';
import { syncBuiltinESMExports } from 'node:module';
import assert from 'node:assert/strict';

timers.setTimeout = async () => {};
syncBuiltinESMExports();

const detailKey = { sug_degem: 'P', tozeret_cd: 1, degem_cd: 0, shnat_yitzur: 2020 };
const details = [
  { ...detailKey, ramat_gimur: 'Confirmed', sug_tkina_cd: 1, sug_tkina_nm: '  אירופאית ', CO2_WLTP: 118.5 },
  { ...detailKey, ramat_gimur: 'Zero', sug_tkina_cd: 0, sug_tkina_nm: 'אירופאית', CO2_WLTP: 0 },
  { ...detailKey, ramat_gimur: 'Unknown', sug_tkina_cd: 9, sug_tkina_nm: 'לא ידוע קוד 9', CO2_WLTP: -1 },
  { ...detailKey, ramat_gimur: 'Blank', sug_tkina_cd: 1, sug_tkina_nm: ' ', CO2_WLTP: Number.NaN },
  { ...detailKey, ramat_gimur: 'Text CO2', CO2_WLTP: '118', CO2_WLTP_NEDC: 128 },
  { ...detailKey, ramat_gimur: 'Legacy only', kamut_CO2: 128, CO2_WLTP_NEDC: 128 },
  { ...detailKey, ramat_gimur: 'No code', sug_tkina_nm: 'אירופאית', CO2_WLTP: Infinity },
  { ...detailKey, ramat_gimur: 'Unreviewed code', sug_tkina_cd: 9, sug_tkina_nm: 'New code', CO2_WLTP: null },
  { ...detailKey, ramat_gimur: 'Contradictory label', sug_tkina_cd: 1, sug_tkina_nm: 'אמריקאית', CO2_WLTP: 111 },
  { ...detailKey, ramat_gimur: 'Duplicate CO2 conflict', sug_tkina_cd: 2, sug_tkina_nm: 'אמריקאית', CO2_WLTP: 103 },
  { ...detailKey, ramat_gimur: 'Duplicate CO2 conflict', sug_tkina_cd: 2, sug_tkina_nm: 'אמריקאית', CO2_WLTP: 118 },
  { ...detailKey, ramat_gimur: 'Duplicate CO2 conflict', CO2_WLTP: 103 },
  { ...detailKey, ramat_gimur: 'Duplicate approval conflict', sug_tkina_cd: 2, sug_tkina_nm: 'אמריקאית', CO2_WLTP: 1 },
  { ...detailKey, ramat_gimur: 'Duplicate approval conflict', sug_tkina_cd: 1, sug_tkina_nm: 'אירופאית', CO2_WLTP: 1 },
  { ...detailKey, ramat_gimur: 'Duplicate approval contradiction', sug_tkina_cd: 1, sug_tkina_nm: 'אמריקאית', CO2_WLTP: 534 },
  { ...detailKey, ramat_gimur: 'Duplicate approval contradiction', sug_tkina_cd: 1, sug_tkina_nm: 'אירופאית', CO2_WLTP: 534 },
  { ...detailKey, ramat_gimur: 'Duplicate missing', CO2_WLTP: null },
  { ...detailKey, ramat_gimur: 'Duplicate missing', CO2_WLTP: 17 },
  { ...detailKey, ramat_gimur: 'Separate variants', hanaa_nm: '4X2', CO2_WLTP: 120 },
  { ...detailKey, ramat_gimur: 'Separate variants', hanaa_nm: '4X4', CO2_WLTP: 200 },
  { ...detailKey, ramat_gimur: 'Unverified high', CO2_WLTP: 99999 },
  { ...detailKey, ramat_gimur: 'Just beyond reference', CO2_WLTP: 534.01 },
  { ...detailKey, ramat_gimur: 'Below reference', CO2_WLTP: 0.5 },
  { ...detailKey, ramat_gimur: 'Outlier duplicate', CO2_WLTP: 99999 },
  { ...detailKey, ramat_gimur: 'Outlier duplicate', CO2_WLTP: 140 },
  { ...detailKey, ramat_gimur: 'Unrelated year', shnat_yitzur: 2019, sug_tkina_cd: 1, sug_tkina_nm: 'אירופאית', CO2_WLTP: 101 },
  { ...detailKey, ramat_gimur: 'Unrelated make', tozeret_cd: 2, CO2_WLTP: 102 },
  { ...detailKey, ramat_gimur: 'Unrelated model code', degem_cd: 1, CO2_WLTP: 103 },
  { ...detailKey, ramat_gimur: 'Unrelated vehicle type', sug_degem: 'C', CO2_WLTP: 104 },
];

globalThis.fetch = async (url) => {
  assert.equal(url.origin, 'https://data.gov.il');
  const params = url.searchParams;
  if (url.pathname.endsWith('/package_show')) {
    return { ok: true, json: async () => ({ success: true, result: {
      resources: ['counts', 'details'].map((id) => ({ id, last_modified: process.env.SYNTHETIC_CKAN_REVISION || '${revision}' }))
    } }) };
  }
  assert.equal(url.pathname, '/api/3/action/datastore_search');
  assert.notEqual(process.env.SYNTHETIC_CKAN_METADATA_ONLY, '1', 'Unchanged revision fetched source rows');
  const id = params.get('resource_id');
  const fields = params.get('fields').split(',');
  const offset = Number(params.get('offset'));
  const limit = Number(params.get('limit'));
  let rows;
  if (id === 'details') {
    for (const field of ['sug_tkina_cd', 'sug_tkina_nm', 'CO2_WLTP'])
      assert.ok(fields.includes(field), 'Missing official field: ' + field);
    assert.ok(!fields.includes('CO2_WLTP_NEDC'));
    assert.ok(!fields.includes('kamut_CO2'));
    rows = details;
  } else {
    assert.equal(id, 'counts');
    // Exercise the unchanged national coverage guard as well.
    rows = Array.from({ length: Math.min(limit, 90000 - offset) }, (_, index) => {
      const degem_cd = offset + index;
      return {
        ...detailKey,
        degem_cd,
        tozar: 'Maker ' + (degem_cd % 100),
        kinuy_mishari: 'Example',
        mispar_rechavim_pailim: 1,
        mispar_rechavim_le_pailim: 0,
      };
    });
  }
  const records = rows.map((row) => Object.fromEntries(fields.map((field) => [field, row[field] ?? null])));
  return { ok: true, json: async () => ({ success: true, result: { records, limit } }) };
};
`,
    );
    const refresh = ({
      skip = true,
      metadataOnly = false,
      source = revision,
    } = {}) =>
      promisify(execFile)(
        process.execPath,
        [
          '--import',
          join(fixture, 'mock-ckan.mjs'),
          join(fixture, 'scripts', 'refresh.mjs'),
          ...(skip ? ['--skip-unchanged'] : []),
        ],
        {
          env: {
            ...process.env,
            SYNTHETIC_CKAN_REVISION: source,
            SYNTHETIC_CKAN_METADATA_ONLY: metadataOnly ? '1' : '0',
          },
        },
      );
    const frozen = JSON.parse(await readFile(output, 'utf8'));
    for (const marker of [undefined, 1]) {
      const unchanged = JSON.stringify({
        ...frozen,
        catalogProjection: marker,
      });
      await writeFile(output, unchanged);
      expect((await refresh({ metadataOnly: true })).stdout.trim()).toBe(
        'Catalog source revisions are unchanged',
      );
      expect(await readFile(output, 'utf8')).toBe(unchanged);
    }
    const refreshResult = await refresh({ skip: false });
    expect(
      JSON.parse(refreshResult.stdout.trim().split('\n').at(-1)),
    ).toMatchObject({
      wltpOutsideReferenceRows: 4,
    });
    const catalog = JSON.parse(await readFile(output, 'utf8'));
    const model = catalog.makes.find(({ name }) => name === 'Maker 0')
      .models[0];
    const variants = model.records.find(
      ({ id }) => id === 'P/1/0/2020',
    ).variants;
    expect(catalog.catalogSchema).toBe(3);
    expect(catalog.catalogProjection).toBe(1);
    expect(variants).toEqual([
      [
        'Confirmed',
        null,
        null,
        null,
        { typeApproval: 'אירופאית', wltpCo2: 118.5 },
      ],
      ['Zero', null, null, null],
      ['Unknown', null, null, null],
      ['Blank', null, null, null],
      ['Text CO2', null, null, null],
      ['Legacy only', null, null, null],
      ['No code', null, null, null],
      ['Unreviewed code', null, null, null],
      ['Contradictory label', null, null, null, { wltpCo2: 111 }],
      [
        'Duplicate CO2 conflict',
        null,
        null,
        null,
        { typeApproval: 'אמריקאית' },
      ],
      ['Duplicate approval conflict', null, null, null, { wltpCo2: 1 }],
      ['Duplicate approval contradiction', null, null, null, { wltpCo2: 534 }],
      ['Duplicate missing', null, null, null, { wltpCo2: 17 }],
      ['Separate variants', null, null, null, { drive: '4X2', wltpCo2: 120 }],
      ['Separate variants', null, null, null, { drive: '4X4', wltpCo2: 200 }],
      ['Unverified high', null, null, null],
      ['Just beyond reference', null, null, null],
      ['Below reference', null, null, null],
      ['Outlier duplicate', null, null, null],
    ]);
    expect(
      catalog.makes
        .find(({ name }) => name === 'Maker 1')
        .models[0].records.find(({ id }) => id === 'P/1/1/2020').variants,
    ).toEqual([['Unrelated model code', null, null, null, { wltpCo2: 103 }]]);
    const changedRevision = '2025-01-02';
    const drift = await refresh({ source: changedRevision });
    expect(drift.stdout).toContain('Starting a new CKAN revision');
    expect(JSON.parse(await readFile(output, 'utf8')).generation).toEqual({
      modelCounts: changedRevision,
      modelDetails: changedRevision,
    });
    expect(
      (
        await refresh({ source: changedRevision, metadataOnly: true })
      ).stdout.trim(),
    ).toBe('Catalog source revisions are unchanged');
  } finally {
    await rm(fixture, { force: true, recursive: true });
  }
}, 15_000);

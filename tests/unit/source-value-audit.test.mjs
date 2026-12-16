import { describe, expect, it } from 'vitest';
import assert from 'node:assert/strict';
import { checkSource } from '../../scripts/check-sources.mjs';
import {
  createSourceClient,
  registry,
} from '../../scripts/source-audit-client.mjs';

const exact = registry.offRoad_2.id;
const other = registry.offRoad_3.id;
const fields = [
  { id: '_id', type: 'int' },
  { id: 'mispar_rechev', type: 'text' },
];
const rows = [
  { _id: 1, mispar_rechev: 'synthetic-test-a' },
  { _id: 2, mispar_rechev: 'synthetic-test-b' },
];

const sampleOrReplay = (phase) => (phase === 2 ? [rows[1]] : rows);

function mockClient(
  badPhase,
  mode,
  recordsFor = sampleOrReplay,
  metadataFor = () => ({}),
) {
  const requests = [];
  const client = createSourceClient({
    wait: async () => {},
    fetcher: async (url) => {
      assert.equal(url.searchParams.get('resource_id'), exact);
      const phase = requests.push(url.searchParams) - 1;
      assert(phase < 3);
      const result = {
        fields,
        records: recordsFor(phase),
        ...metadataFor(phase),
      };
      if (phase !== badPhase || mode !== 'missing')
        result.resource_id = phase === badPhase ? other : exact;
      return Response.json(
        { success: true, result },
        { headers: { 'access-control-allow-origin': '*' } },
      );
    },
  });
  return { client, requests };
}

describe('source value audit resource identity', () => {
  it('replays matched schema and values through the actual client', async () => {
    const { client, requests } = mockClient();
    expect(await checkSource('offRoad_2', client)).toBe('exact array');
    expect(requests).toHaveLength(3);
    expect(requests[0].get('limit')).toBe('2');
    expect(JSON.parse(requests[1].get('filters'))).toEqual({
      mispar_rechev: ['synthetic-test-a', 'synthetic-test-b'],
    });
    expect(requests[2].get('offset')).toBe('1');
  });

  for (const [phase, name] of ['sample', 'replay', 'offset'].entries()) {
    for (const mode of ['wrong', 'missing']) {
      it(`rejects a ${mode} resource during ${name}`, async () => {
        const { client, requests } = mockClient(phase, mode);
        await expect(checkSource('offRoad_2', client)).rejects.toThrow(
          'Unexpected resource identity',
        );
        expect(requests).toHaveLength(phase + 1);
      });
    }
  }

  it('normalizes equivalent integer and decimal-text row IDs', async () => {
    const { client, requests } = mockClient(undefined, undefined, (phase) =>
      phase === 2 ? [{ ...rows[1], _id: '0002' }] : rows,
    );
    expect(await checkSource('offRoad_2', client)).toBe('exact array');
    expect(requests).toHaveLength(3);
  });

  const invalidPages = [
    {
      name: 'an ID missing from both replay and offset',
      offset: () => [{ ...rows[1], _id: undefined }],
      phase: 1,
      page: () => [rows[0], { ...rows[1], _id: undefined }],
      error: 'Source rows lack strictly increasing integer IDs',
    },
    {
      name: 'numeric/text duplicates in replay',
      phase: 1,
      page: () => [rows[0], { ...rows[1], _id: '01' }],
      error: 'Source rows lack strictly increasing integer IDs',
    },
    {
      name: 'descending IDs in replay',
      phase: 1,
      page: () => [rows[1], rows[0]],
      error: 'Source rows lack strictly increasing integer IDs',
    },
    {
      name: 'an unsafe numeric ID in the sample',
      phase: 0,
      page: () => [rows[0], { ...rows[1], _id: '9007199254740993' }],
      error: 'Source rows lack strictly increasing integer IDs',
    },
    {
      name: 'an oversized offset page',
      phase: 2,
      page: () => [rows[1], { ...rows[1], _id: 3 }],
      error: 'Source page exceeds requested limit',
    },
    {
      name: 'a short offset page',
      phase: 2,
      page: () => [],
      error: 'Offset did not return the expected row and key',
    },
    {
      name: 'the expected ID with a different requested key',
      phase: 2,
      page: () => [{ ...rows[0], _id: rows[1]._id }],
      error: 'Offset did not return the expected row and key',
    },
    {
      name: 'the expected key with a different row ID',
      phase: 2,
      page: () => [{ ...rows[1], _id: 3 }],
      error: 'Offset did not return the expected row and key',
    },
  ];
  for (const { name, phase, page, offset, error } of invalidPages) {
    it(`rejects ${name}`, async () => {
      const { client, requests } = mockClient(undefined, undefined, (index) =>
        index === phase
          ? page()
          : index === 2 && offset
            ? offset()
            : sampleOrReplay(index),
      );
      await expect(checkSource('offRoad_2', client)).rejects.toThrow(error);
      expect(requests).toHaveLength(phase + 1);
    });
  }

  it('rejects metadata declaring the known text key as numeric', async () => {
    const { client, requests } = mockClient(
      undefined,
      undefined,
      sampleOrReplay,
      () => ({
        fields: [fields[0], { ...fields[1], type: 'numeric' }],
      }),
    );
    await expect(checkSource('offRoad_2', client)).rejects.toThrow(
      'Unexpected source field contract',
    );
    expect(requests).toHaveLength(1);
  });

  it('rejects boolean and array sample keys under the text contract', async () => {
    const { client, requests } = mockClient(undefined, undefined, () => [
      { ...rows[0], mispar_rechev: true },
      { ...rows[1], mispar_rechev: ['synthetic-invalid-key'] },
    ]);
    await expect(checkSource('offRoad_2', client)).rejects.toThrow(
      'Unexpected sample key type',
    );
    expect(requests).toHaveLength(1);
  });

  it('rejects a wrong-type sample key alongside a replayable key', async () => {
    const { client, requests } = mockClient(undefined, undefined, (phase) =>
      phase === 0 ? [rows[0], { ...rows[1], mispar_rechev: 0 }] : [rows[0]],
    );
    await expect(checkSource('offRoad_2', client)).rejects.toThrow(
      'Unexpected sample key type',
    );
    expect(requests).toHaveLength(1);
  });

  for (const absent of [null, undefined, '']) {
    it(`leaves an optional ${String(absent)} key out of the replay`, async () => {
      const { client, requests } = mockClient(undefined, undefined, (phase) =>
        phase === 0
          ? [rows[0], { ...rows[1], mispar_rechev: absent }]
          : [rows[0]],
      );
      expect(await checkSource('offRoad_2', client)).toBe('exact array');
      expect(requests).toHaveLength(2);
      expect(JSON.parse(requests[1].get('filters'))).toEqual({
        mispar_rechev: ['synthetic-test-a'],
      });
    });
  }

  it('rejects a page contradicting a volunteered exact total', async () => {
    const { client, requests } = mockClient(
      undefined,
      undefined,
      sampleOrReplay,
      () => ({
        total: 0,
        total_was_estimated: false,
      }),
    );
    await expect(checkSource('offRoad_2', client)).rejects.toThrow(
      'Source page contradicts provider-reported exact count',
    );
    expect(requests).toHaveLength(1);
  });

  it('accepts a matching total and retains a legitimate offset row', async () => {
    const { client, requests } = mockClient(
      undefined,
      undefined,
      sampleOrReplay,
      () => ({
        total: 2,
        total_was_estimated: false,
      }),
    );
    expect(await checkSource('offRoad_2', client)).toBe('exact array');
    expect(requests).toHaveLength(3);
  });

  it('rejects incompatible exact counts across otherwise matching pages', async () => {
    const { client, requests } = mockClient(
      undefined,
      undefined,
      sampleOrReplay,
      (phase) => ({
        total: phase === 2 ? 3 : 2,
        total_was_estimated: false,
      }),
    );
    await expect(checkSource('offRoad_2', client)).rejects.toThrow(
      'Source pages disagree on the exact count',
    );
    expect(requests).toHaveLength(3);
  });

  it('does not treat an estimate as an exact total', async () => {
    const { client, requests } = mockClient(
      undefined,
      undefined,
      sampleOrReplay,
      () => ({
        total: 0,
        total_was_estimated: true,
      }),
    );
    expect(await checkSource('offRoad_2', client)).toBe('exact array');
    expect(requests).toHaveLength(3);
  });
});

describe('recall value audit detail projection', () => {
  for (const [label, detail, outcome, onlySample] of [
    ['valid', 0, 'exact array'],
    ['null', null, 'exact array; partial recall details'],
    ['missing', undefined, 'exact array; partial recall details'],
    ['changed', 1, 'exact array; partial recall details'],
    ['boolean', true, null],
    ['array', ['synthetic'], null],
    ['numeric string', '0', null],
    ['unsafe integer', Number.MAX_SAFE_INTEGER + 1, null],
    [
      'missing from the initial sample',
      null,
      'exact array; partial recall details',
      true,
    ],
  ]) {
    it(`handles a ${label} detail key without filtering on it`, async () => {
      const requests = [];
      const client = createSourceClient({
        wait: async () => {},
        fetcher: async (url) => {
          const phase = requests.push(url.searchParams);
          assert(phase <= 2);
          const row = {
            _id: 1,
            // Zero is deliberately not a vehicle plate; only type is tested.
            MISPAR_RECHEV: 0,
            RECALL_ID: phase === 1 && !onlySample ? 0 : detail,
          };
          return Response.json(
            {
              success: true,
              result: {
                resource_id: registry.recall.id,
                fields: [
                  { id: '_id', type: 'int' },
                  { id: 'MISPAR_RECHEV', type: 'numeric' },
                  { id: 'RECALL_ID', type: 'numeric' },
                ],
                records: [row],
              },
            },
            { headers: { 'access-control-allow-origin': '*' } },
          );
        },
      });
      if (outcome === null)
        await expect(checkSource('recall', client)).rejects.toThrow(
          'Recall audit encountered an invalid detail key',
        );
      else expect(await checkSource('recall', client)).toBe(outcome);
      expect(requests).toHaveLength(onlySample ? 1 : 2);
      if (onlySample) return;
      expect(JSON.parse(requests[1].get('filters'))).toEqual({
        MISPAR_RECHEV: [0],
      });
    });
  }
});

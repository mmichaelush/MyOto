import { describe, expect, it } from 'vitest';
import assert from 'node:assert/strict';
import { checkSource } from '../../scripts/check-sources.mjs';
import {
  createSourceClient,
  registry,
} from '../../scripts/source-audit-client.mjs';

const exact = registry.offRoad_2.id;
const other = registry.offRoad_3.id;
const fields = [{ id: '_id' }, { id: 'mispar_rechev' }];
const rows = [
  { _id: 1, mispar_rechev: 'test-a' },
  { _id: 2, mispar_rechev: 'test-b' },
];

const sampleOrReplay = (phase) => (phase === 2 ? [rows[1]] : rows);

function mockClient(badPhase, mode, recordsFor = sampleOrReplay) {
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
      mispar_rechev: ['test-a', 'test-b'],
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
});

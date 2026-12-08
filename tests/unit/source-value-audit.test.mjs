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

function mockClient(badPhase, mode) {
  const requests = [];
  const client = createSourceClient({
    wait: async () => {},
    fetcher: async (url) => {
      assert.equal(url.searchParams.get('resource_id'), exact);
      const phase = requests.push(url.searchParams) - 1;
      assert(phase < 3);
      const result = {
        fields,
        records: phase === 2 ? [rows[1]] : rows,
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
});

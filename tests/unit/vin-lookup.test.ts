import { describe, expect, it, vi } from 'vitest';
import { lookupVin, parseVin } from '../../src/data/vin-lookup';
import { resources } from '../../src/data/sources';
import type { Reply } from '../../src/data/types';

const syntheticVin = 'ZZZ00000000000001';
const signal = new AbortController().signal;
const record = { misgeret: syntheticVin, mispar_rechev: 70000007 };
const reply = (rows: Reply['rows'], issue?: Reply['issue']): Reply => ({
  rows,
  issue,
  fetchedAt: '',
  durationMs: 0,
});

describe('VIN search', () => {
  it('recognizes exactly 17 VIN characters without confusing plate or invalid characters', () => {
    expect(parseVin('  ' + syntheticVin.toLowerCase() + ' ')).toBe(
      syntheticVin,
    );
    for (const input of [
      '70000007',
      'O' + syntheticVin.slice(1),
      '0'.repeat(17),
    ])
      expect(parseVin(input)).toBeUndefined();
  });

  it('queries only the verified active registry with exact filters', async () => {
    const lookup = vi.fn().mockResolvedValue(reply([record, record]));
    await expect(lookupVin(syntheticVin, signal, { lookup })).resolves.toEqual({
      kind: 'match',
      plate: '70000007',
    });
    expect(lookup).toHaveBeenCalledExactlyOnceWith(
      resources.private_cars_1,
      { misgeret: syntheticVin },
      signal,
      0,
      expect.anything(),
    );
  });

  it.each([
    [reply([]), 'not-found'],
    [reply([record], 'incomplete'), 'unavailable'],
    [reply([{ ...record, misgeret: 'another' }]), 'unavailable'],
    [reply([{ ...record, mispar_rechev: 0 }]), 'unavailable'],
    [reply([record, { ...record, mispar_rechev: 70000008 }]), 'ambiguous'],
  ])(
    'keeps conflicts and incomplete results distinct from no match',
    async (result, kind) => {
      const lookup = vi.fn().mockResolvedValue(result);
      await expect(
        lookupVin(syntheticVin, signal, { lookup }),
      ).resolves.toEqual({ kind });
    },
  );
});

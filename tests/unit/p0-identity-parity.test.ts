import { expect, test } from 'vitest';
import { engineMatch, engineSerial } from '../../src/data/sources';
import type { Reply, Row } from '../../src/data/types';
import { buildReport, reportModelEvidence } from '../../src/domain/report';
import {
  licensingFeeParameters,
  vehicleName,
} from '../../src/presentation/vehicle-view-model';

const reportSelector = 'synthetic-parity-report';
const checkedAt = '2026-01-01T00:00:00Z';
const reply = (rows: Row[], issue?: Reply['issue']): Reply => ({
  rows,
  issue,
  fetchedAt: checkedAt,
  durationMs: 0,
});
const base: Row = {
  misgeret: 'synthetic-parity-chassis-a',
  mispar_manoa: 'synthetic-parity-engine-1',
  sug_degem: 'P',
  tozeret_cd: 430,
  degem_cd: 38,
  shnat_yitzur: 2017,
  tozeret_nm: 'Synthetic manufacturer',
  moed_aliya_lakvish: '2017-06',
};
const history: Row = { ...base, kilometer_test_aharon: 10000 };

// Hand-authored malformed strings, shorter than the parser's length floor.
test.each(['A1', 'QA12', 'QA12B'])(
  'rejects an engine string below the parser length floor (%#)',
  (value) => {
    const row: Row = { mispar_manoa: value };
    expect(engineSerial(row)).toBeUndefined();
    expect(engineMatch(row, row)).toBe(false);
  },
);
test('permuting equally attributed registry rows cannot alter derived claims', () => {
  const first: Row = { ...base, kinuy_mishari: 'First', kvuzat_agra_cd: 1 };
  const other: Row = {
    ...base,
    shnat_yitzur: 2024,
    degem_cd: 11,
    kinuy_mishari: 'Other',
    kvuzat_agra_cd: 3,
    mispar_manoa: 'synthetic-parity-engine-2',
  };
  const from = (rows: Row[]) =>
    buildReport(
      reportSelector,
      'registration',
      {
        private_cars_1: reply(rows),
        history_1: reply([history]),
        modelDetails: reply([{ ...first, kvuzat_agra_cd: 4 }]),
      },
      true,
    );
  const forward = from([first, other]);
  const reversed = from([other, first]);
  expect(forward.fields).toEqual(reversed.fields);
  expect(vehicleName(forward)).toBe(vehicleName(reversed));
  expect(reportModelEvidence(forward)).toBeUndefined();
  expect(reportModelEvidence(reversed)).toBeUndefined();
  expect(forward.odometer).toEqual([
    { kilometers: 10000, engineMatched: false },
  ]);
  expect(reversed.odometer).toEqual(forward.odometer);
  const today = new Date(checkedAt);
  expect(licensingFeeParameters(forward, today).has('group')).toBe(false);
  expect(licensingFeeParameters(reversed, today).has('group')).toBe(false);
});
test('retains plate-only mileage when the anchor is partial and rejects a partial supplement', () => {
  const partial = buildReport(
    reportSelector,
    'registration',
    {
      private_cars_1: reply([base], 'incomplete'),
      history_1: reply([history]),
    },
    true,
  );
  expect(partial.outcome).toBe('partial');
  expect(partial.odometer).toEqual([
    { kilometers: 10000, engineMatched: false },
  ]);
  expect(reportModelEvidence(partial)).toBeUndefined();
  const partialSupplement = buildReport(
    reportSelector,
    'registration',
    {
      private_cars_1: reply([base]),
      history_1: reply([history], 'incomplete'),
    },
    true,
  );
  expect(partialSupplement.odometer).toEqual([]);
  expect(partialSupplement.unverified).toContain('history_1');
});

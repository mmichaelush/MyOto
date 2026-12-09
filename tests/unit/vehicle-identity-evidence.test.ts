import { expect, test, vi } from 'vitest';
import { CkanClient } from '../../src/data/ckan';
import { VehicleEngine } from '../../src/data/engine';
import {
  chassisEvidence,
  engineMatch,
  identityMatch,
  resources,
} from '../../src/data/sources';
import type { Reply, Row } from '../../src/data/types';
import {
  buildReport,
  reportChassis,
  reportModelEvidence,
} from '../../src/domain/report';
import {
  licensingFeeParameters,
  vehicleName,
} from '../../src/presentation/vehicle-view-model';
import { confirmsVin } from '../../src/data/vin-lookup';

const plate = '70000008';
const a = 'ZZZ00000000000001';
const b = 'ZZZ00000000000002';
const today = new Date('2026-12-08T10:00:00Z');
const reply = (rows: Row[], issue?: Reply['issue']): Reply => ({
  rows,
  issue,
  fetchedAt: today.toISOString(),
  durationMs: 1,
});
const base = {
  mispar_rechev: Number(plate),
  misgeret: a,
  mispar_manoa: 'TEST1234',
  sug_degem: 'P',
  tozeret_cd: '9',
  degem_cd: '8',
  shnat_yitzur: '2023',
  moed_aliya_lakvish: '2023-02',
  ramat_gimur: 'A',
} satisfies Row;

test('categorizes native historical chassis without endorsing unexpected aliases', () => {
  expect(chassisEvidence(base, 'private_cars_1')).toEqual({
    kind: 'vin',
    value: a,
  });
  expect(chassisEvidence({ shilda: 'AB-1234' }, 'personalImport')).toEqual({
    kind: 'historical',
    value: 'AB1234',
  });
  expect(chassisEvidence({ shilda: 'AB-1234' }, 'publicTransport')).toEqual({
    kind: 'unclassified',
  });
  expect(chassisEvidence({ misgeret: 'AB1234' }, 'offRoad_2').kind).toBe(
    'historical',
  );
  expect(
    identityMatch(
      { misgeret: 'AB1234' },
      { shilda: 'AB-1234' },
      'offRoad_2',
      'personalImport',
    ),
  ).toBe('verified');
});

test('distinct aliases fail closed even with an exact valid native VIN', () => {
  const contradictory = { ...base, mispar_shilda: b };
  expect(chassisEvidence(contradictory, 'private_cars_1').kind).toBe(
    'conflicting',
  );
  const report = buildReport(
    plate,
    'registration',
    { private_cars_1: reply([contradictory]) },
    true,
  );
  expect(report.outcome).toBe('partial');
  expect(report.status).toBe('unknown');
  expect(report.unverified).toEqual(['private_cars_1']);
  expect(report.sources.private_cars_1?.rows).toEqual([contradictory]);
  expect(reportChassis(report)).toBeUndefined();
  expect(reportModelEvidence(report)).toBeUndefined();
  expect(confirmsVin(report, a)).toBe(false);
  expect(licensingFeeParameters(report, today).size).toBe(0);
});

test('engine matching requires six significant characters and strict punctuation', () => {
  for (const serial of ['123---', '------', '000000', 'A_12345', 'ABCDEF']) {
    const row = { mispar_manoa: serial };
    expect(engineMatch(row, row)).toBe(false);
  }
  expect(
    engineMatch({ mispar_manoa: 'ABC-123' }, { mispar_manoa: 'abc-123' }),
  ).toBe(true);
});

test('reversing rows cannot change model, engine, title or fee conclusions', () => {
  const other = {
    ...base,
    mispar_manoa: 'OTHER123',
    shnat_yitzur: '2024',
    degem_cd: '11',
    kinuy_mishari: 'Other model',
    kvuzat_agra_cd: '3',
  };
  const first = { ...base, kinuy_mishari: 'First model', kvuzat_agra_cd: '1' };
  const from = (rows: Row[]) =>
    buildReport(
      plate,
      'registration',
      {
        private_cars_1: reply(rows),
        history_1: reply([
          { mispar_manoa: first.mispar_manoa, kilometer_test_aharon: 10000 },
        ]),
        modelDetails: reply([{ ...first, kvuzat_agra_cd: 4 }]),
      },
      true,
    );
  const forward = from([first, other]);
  const reverse = from([other, first]);
  expect(forward.fields).toEqual(reverse.fields);
  expect(vehicleName(forward)).toBe(vehicleName(reverse));
  expect(reportModelEvidence(forward)).toBeUndefined();
  expect(reportModelEvidence(reverse)).toBeUndefined();
  expect(forward.odometer).toEqual([
    { kilometers: 10000, engineMatched: false },
  ]);
  expect(reverse.odometer).toEqual(forward.odometer);
  expect(licensingFeeParameters(forward, today).has('group')).toBe(false);
  expect(licensingFeeParameters(reverse, today).has('group')).toBe(false);
});

test('partial higher-priority identity or partial supplement never produces derived claims', () => {
  const sources = {
    private_cars_1: reply([base], 'incomplete'),
    heavy: reply([{ ...base, mispar_shilda: a }]),
    history_1: reply([{ ...base, kilometer_test_aharon: 10000 }]),
  };
  const partial = buildReport(plate, 'registration', sources, true);
  expect(partial.outcome).toBe('partial');
  expect(partial.odometer).toEqual([
    { kilometers: 10000, engineMatched: false },
  ]);
  expect(reportModelEvidence(partial)).toBeUndefined();
  const withPartialHistory = buildReport(
    plate,
    'registration',
    {
      ...sources,
      private_cars_1: reply([base]),
      history_1: reply(sources.history_1.rows, 'incomplete'),
    },
    true,
  );
  expect(withPartialHistory.odometer).toEqual([]);
  expect(withPartialHistory.unverified).toContain('history_1');
});

test('the lookup entry point does not query specifications for mixed or partial registry replies', async () => {
  for (const data of [
    reply([base, { ...base, degem_cd: '11' }]),
    reply([base], 'incomplete'),
    reply([base]),
  ]) {
    const client = new CkanClient();
    const lookup = vi
      .spyOn(client, 'lookup')
      .mockImplementation(async (source) =>
        source.id === resources.private_cars_1.id ? data : reply([]),
      );
    const engine = new VehicleEngine(client);
    await engine.search(plate, 'registration', new AbortController().signal);
    expect(
      lookup.mock.calls.filter(([source]) =>
        [
          resources.modelDetails.id,
          resources.modelCounts.id,
          resources.importers.id,
        ].some((id) => id === source.id),
      ),
    ).toHaveLength(data.rows.length === 1 && !data.issue ? 3 : 0);
  }
});

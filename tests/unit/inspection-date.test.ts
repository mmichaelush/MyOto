import { expect, test, vi } from 'vitest';
import { registryInspectionEvidence } from '../../src/domain/inspection-date';
import { buildReport } from '../../src/domain/report';
import { vehicleTimeline } from '../../src/domain/vehicle-timeline';
import { vehicleViewModel } from '../../src/presentation/vehicle-view-model';

const today = new Date('2026-11-22T22:05:00Z'); // 23 November in Israel.

test('uses the Israeli calendar and rejects non-day or impossible inspection values', () => {
  expect(registryInspectionEvidence('2026-11-23', today).kind).toBe('occurred');
  expect(registryInspectionEvidence('2026-11-23T00:00:00', today).kind).toBe(
    'occurred',
  );
  expect(registryInspectionEvidence(20261123, today).kind).toBe('occurred');
  expect(registryInspectionEvidence('2026-11-24', today).kind).toBe('future');
  expect(registryInspectionEvidence('2026-11', today).kind).toBe('invalid');
  expect(registryInspectionEvidence('2026-11-31', today).kind).toBe('invalid');
  expect(
    registryInspectionEvidence('2026-11-23 not a timestamp', today).kind,
  ).toBe('invalid');
});

test.each([
  undefined,
  '',
  '2026-11-01T00:00:00+99:99',
  '2026-11-01T00:00:00-2400',
  '2026-11-01T00:00:00+12:60',
  '2026-11-01T00:00:00+1260',
  '2026-11-01T24:00:00Z',
  '2026-11-01T23:60:00Z',
  '2026-11-01T23:59:60Z',
  '2025-02-29',
])('rejects missing or impossible inspection evidence %s', (value) => {
  expect(registryInspectionEvidence(value, today)).toEqual({
    kind: 'invalid',
    date: undefined,
  });
});

test.each([
  ['2024-02-29', '2024-02-29'],
  ['2026-11-23T23:59:59.123-05:00', '2026-11-23'],
  ['2026-11-23 00:00:00+0200', '2026-11-23'],
  ['2026-11-23T00:00:00+02:00', '2026-11-23'],
  ['2026-11-23T23:55:00Z', '2026-11-23'],
])('preserves the reported calendar day in %s', (value, date) => {
  expect(registryInspectionEvidence(value, today)).toMatchObject({
    kind: 'occurred',
    date,
  });
});

test.each([
  ['2026-11-24', 'מועד מבחן שדווח במקור', 'תאריך עתידי במקור'],
  [
    '2026-11-01T00:00:00+99:99',
    'מועד מבחן שדווח במקור',
    'תאריך מבחן לא תקין במקור',
  ],
  ['2026-11-31', 'מועד מבחן שדווח במקור', 'תאריך מבחן לא תקין במקור'],
  ['2026-11-23', 'מבחן רישוי אחרון', undefined],
  [20261123, 'מבחן רישוי אחרון', undefined],
  [' 20261123 ', 'מבחן רישוי אחרון', undefined],
] as const)(
  'qualifies test %s independently of license validity',
  (date, label, warning) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-21T00:00:00Z'));
    try {
      const report = buildReport(
        '0123456',
        'registration',
        {
          private_cars_1: {
            fetchedAt: today.toISOString(),
            durationMs: 0,
            rows: [
              {
                mivchan_acharon_dt: date,
                tokef_dt: '2027-01-01',
                moed_aliya_lakvish: '2020-01',
              },
            ],
          },
        },
        true,
      );
      const view = vehicleViewModel(report, today);
      expect(view.status).toBe('רישוי בתוקף');
      expect(report.fields.mivchan_acharon_dt.chosen.raw).toBe(date);
      const row = view.sections
        .flatMap(({ groups }) => groups.flat())
        .find(({ id }) => id === 'mivchan_acharon_dt');
      expect(row?.label).toBe(label);
      if (warning) expect(row?.warning).toContain(warning);
      else expect(row?.warning).toBeUndefined();
      const events = vehicleTimeline(report, today);
      if (!warning) {
        expect(row?.text).toBe('23/11/2026');
        expect(
          events.find((row) => row[1] === 'טסט אחרון לפי המרשם')?.[0],
        ).toBe('23/11/2026');
      }
      expect(events.some((row) => row[1] === 'טסט אחרון לפי המרשם')).toBe(
        !warning,
      );
      expect(events.some((row) => row[0] === '01/01/2027')).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  },
);

test('does not transfer the registry inspection date to a separate odometer reading', () => {
  const report = buildReport(
    '0123456',
    'registration',
    {
      private_cars_1: {
        fetchedAt: today.toISOString(),
        durationMs: 0,
        rows: [
          {
            mivchan_acharon_dt: '2026-11-23',
            mispar_manoa: 'ENGINE12345',
          },
        ],
      },
      history_1: {
        fetchedAt: today.toISOString(),
        durationMs: 0,
        rows: [
          {
            mispar_manoa: 'ENGINE12345',
            kilometer_test_aharon: 85500,
          },
        ],
      },
    },
    true,
  );
  expect(report.odometer).toEqual([{ kilometers: 85500, engineMatched: true }]);
  expect(vehicleTimeline(report, today)).toContainEqual(
    expect.arrayContaining(['23/11/2026', 'טסט אחרון לפי המרשם']),
  );
  expect(JSON.stringify(vehicleTimeline(report, today))).not.toContain('85500');
  expect(JSON.stringify(vehicleTimeline(report, today))).not.toContain(
    '85,500',
  );
});

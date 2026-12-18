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
  null,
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
  ['2026-11-23', 'תאריך טסט אחרון', undefined],
  [20261123, 'תאריך טסט אחרון', undefined],
  [' 20261123 ', 'תאריך טסט אחרון', undefined],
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
          events.find((row) => row.title === 'טסט אחרון לפי המרשם')?.date,
        ).toBe('23/11/2026');
      }
      expect(events.some((row) => row.title === 'טסט אחרון לפי המרשם')).toBe(
        !warning,
      );
      expect(events.some((row) => row.date === '01/01/2027')).toBe(false);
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
            mispar_manoa: 'synthetic-test-engine-1',
          },
        ],
      },
      history_1: {
        fetchedAt: today.toISOString(),
        durationMs: 0,
        rows: [
          {
            mispar_manoa: 'synthetic-test-engine-1',
            kilometer_test_aharon: 85500,
          },
        ],
      },
    },
    true,
  );
  expect(report.odometer).toEqual([{ kilometers: 85500, engineMatched: true }]);
  expect(vehicleTimeline(report, today)).toContainEqual(
    expect.objectContaining({
      date: '23/11/2026',
      title: 'טסט אחרון לפי המרשם',
    }),
  );
  expect(JSON.stringify(vehicleTimeline(report, today))).not.toContain('85500');
  expect(JSON.stringify(vehicleTimeline(report, today))).not.toContain(
    '85,500',
  );
});

test.each([
  ['definitely before both', '2018-01-01', '2019-05-01', '2019-7', null, true],
  [
    'inside first-road month',
    '2019-07-13',
    '2019-08-01',
    '201907',
    null,
    false,
  ],
  [
    'before registration only',
    '2019-07-13',
    '2019-08-01',
    '2019-06',
    null,
    false,
  ],
  ['on lower bound', '2019-07-01', '2019-08-01', '2019-07', null, false],
  ['missing registration', '2018-01-01', null, '2019-07', null, false],
  ['malformed road entry', '2018-01-01', '2019-05-01', '2019-13', null, false],
  [
    'contradictory registration',
    '2018-01-01',
    '2019-05-01',
    '2019-07',
    'conflict',
    false,
  ],
  [
    'road date from another source',
    '2018-01-01',
    '2019-05-01',
    '2019-07',
    'other-source',
    false,
  ],
] as const)(
  'warns only when inspection is %s relative to reliable source dates',
  (_, testDate, registration, road, complication, warn) => {
    const report = buildReport(
      '0123456',
      'registration',
      {
        private_cars_1: {
          fetchedAt: today.toISOString(),
          durationMs: 0,
          rows: [
            {
              mivchan_acharon_dt: testDate,
              rishum_rishon_dt: registration,
              moed_aliya_lakvish: road,
            },
          ],
        },
        history_1: {
          fetchedAt: today.toISOString(),
          durationMs: 0,
          rows: [{ kilometer_test_aharon: 85500 }],
        },
      },
      true,
    );
    if (complication === 'conflict')
      report.fields.rishum_rishon_dt.conflicting = true;
    if (complication === 'other-source')
      report.fields.moed_aliya_lakvish.chosen.source = 'history_1';

    const view = vehicleViewModel(report, today);
    const row = view.sections
      .flatMap(({ groups }) => groups.flat())
      .find(({ id }) => id === 'mivchan_acharon_dt');
    expect(row?.label).toBe(warn ? 'מועד מבחן שדווח במקור' : 'תאריך טסט אחרון');
    if (warn) expect(row?.warning).toContain('מועד המבחן אינו מאומת');
    else expect(row?.warning).toBeUndefined();
    expect(report.fields.mivchan_acharon_dt.chosen.raw).toBe(testDate);
    expect(
      vehicleTimeline(report, today).some(
        (event) => event.title === 'טסט אחרון לפי המרשם',
      ),
    ).toBe(!warn);
    expect(report.odometer).toEqual([
      { kilometers: 85500, engineMatched: false },
    ]);
    expect(view.highlights.map(({ id }) => id)).not.toContain(
      'odometer-by-plate',
    );
    expect(
      view.tables.find(({ id }) => id === 'odometer-history')?.note,
    ).toContain('אינו מוסר את תאריך הקריאה');
  },
);

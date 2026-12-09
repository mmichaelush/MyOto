import { expect, test } from 'vitest';
import { buildReport } from '../../src/domain/report';
import {
  fieldSchema,
  vehicleViewModel,
} from '../../src/presentation/vehicle-view-model';
import { fieldLabels } from '../../src/domain/format';
import type { Row } from '../../src/data/types';

const reply = (...rows: Row[]) => ({
  rows,
  fetchedAt: '2026-11-23T10:00:00Z',
  durationMs: 12,
});

test('maps every legacy field to a canonical presentation rule', () => {
  const represented = new Set(fieldSchema.flatMap((rule) => rule.keys));
  expect(
    Object.keys(fieldLabels).filter((key) => !represented.has(key)),
  ).toEqual([]);
});

test('deduplicates equivalent chassis fields without deleting source values', () => {
  const report = buildReport(
    '11234567',
    'registration',
    {
      private_cars_1: reply({
        misgeret: 'synthetic-qa-report-a',
        mispar_shilda: 'SYNTHETIC-QA-REPORT-A',
        shilda: 'synthetic-qa-report-a',
        delek_nm: 'בנזין',
        sug_delek_nm: 'בנזין',
        hanaa_nm: 'קדמית',
      }),
    },
    true,
  );
  const view = vehicleViewModel(report);
  const rows = view.sections.flatMap((section) => section.groups.flat());
  const chassis = rows.filter((row) => row.id === 'misgeret');
  expect(chassis).toHaveLength(1);
  expect(chassis[0].differences).toBeUndefined();
  expect(report.sources.private_cars_1?.rows[0].shilda).toBe(
    'synthetic-qa-report-a',
  );
  expect(rows.some((row) => row.id === 'sug_delek_nm')).toBe(true);
  expect(rows.some((row) => row.id === 'hanaa_nm')).toBe(true);
});

test('separates conflicting chassis aliases without deleting raw evidence', () => {
  const original = {
    misgeret: 'synthetic-qa-conflict-a',
    mispar_shilda: 'synthetic-qa-conflict-b',
    degem_cd: 42,
  };
  const report = buildReport(
    'local-report-view',
    'registration',
    {
      private_cars_1: reply(original),
    },
    true,
  );
  expect(report.sources.private_cars_1?.rows).toEqual([original]);
  expect(report.fields.degem_cd).toBeUndefined();
  const rows = vehicleViewModel(report).sections.flatMap((section) =>
    section.groups.flat(),
  );
  expect(rows.some((row) => row.id === 'misgeret')).toBe(false);
});

test('only highlights available data and puts equipment-specific information first', () => {
  const report = buildReport(
    '51234567',
    'equipment',
    {
      cme: reply({
        sug_tzama_nm: 'מחפר',
        shilda_totzar_en_nm: 'CATERPILLAR',
        tokef_date: '2027-05-01',
        kosher_harama_ton: 4,
        mishkal_ton: 22,
      }),
    },
    true,
  );
  const view = vehicleViewModel(report);
  expect(view.title).toContain('CATERPILLAR');
  expect(view.status).toBeUndefined();
  expect(view.highlights.map((row) => row.text)).toEqual(['01/05/2027']);
  expect(view.sections[0].title).toBe('נתוני צמ״ה');
  expect(
    view.sections[0].groups.flat().find((row) => row.id === 'kosher_harama_ton')
      ?.text,
  ).toBe('4 טון');
});

test('shows history by plate separately when a non-private registration cannot verify it', () => {
  const report = buildReport(
    '11234567',
    'registration',
    {
      heavy: reply({ mispar_manoa: 'synthetic-qa-heavy-engine-1' }),
      history_1: reply({
        mispar_manoa: 'synthetic-qa-history-engine-2',
        kilometer_test_aharon: 87500,
        rishum_rishon_dt: '2020-03-02',
      }),
    },
    true,
  );
  const view = vehicleViewModel(report);
  expect(report.unverified).toContain('history_1');
  expect(report.fields.kilometer_test_aharon).toBeUndefined();
  expect(
    view.highlights.some((row) => row.id === 'kilometer_test_aharon'),
  ).toBe(false);
  const history = view.tables.find((table) => table.id === 'odometer-history');
  expect(history?.note).toContain('לפי מספר רישוי');
  expect(history?.rows).toEqual([['87,500', 'לפי לוחית בלבד, לא אומת']]);
  expect(view.highlights).toContainEqual(
    expect.objectContaining({
      id: 'odometer-by-plate',
      text: '87,500 ק״מ',
      warning: 'זהות הרכב לקריאה זו לא אומתה',
    }),
  );
});

const makeMileageReport = (
  rows: Row[],
  engine: string | null = 'synthetic-qa-mileage-engine-1',
) =>
  buildReport(
    '11234567',
    'registration',
    {
      private_cars_1: reply({
        mispar_manoa: engine,
        mivchan_acharon_dt: '2026-06-04',
      }),
      history_1: reply(...rows),
    },
    true,
  );

test.each([0, '0', null, true, '', '10.5', '1e4', '0x10', -1])(
  'does not render nonpositive or invalid odometer input %s',
  (value) => {
    const report = makeMileageReport([
      {
        mispar_manoa: 'synthetic-qa-mileage-engine-1',
        kilometer_test_aharon: value,
      },
    ]);
    expect(report.odometer).toEqual([]);
    expect(report.fields.kilometer_test_aharon).toBeUndefined();
    expect(
      vehicleViewModel(report).tables.some(
        ({ id }) => id === 'odometer-history',
      ),
    ).toBe(false);
  },
);

test('selects equal numeric/string duplicates backed by engine evidence without borrowing a date', () => {
  const report = makeMileageReport([
    {
      _id: 1,
      mispar_manoa: 'synthetic-qa-mileage-engine-1',
      kilometer_test_aharon: ' 85500 ',
    },
    {
      _id: 2,
      mispar_manoa: 'synthetic-qa-mileage-engine-1',
      kilometer_test_aharon: 85500,
    },
    { _id: 3, mispar_manoa: null, kilometer_test_aharon: 85500 },
  ]);
  expect(report.odometer).toEqual([{ kilometers: 85500, engineMatched: true }]);
  expect(report.fields.kilometer_test_aharon.chosen.value).toBe(85500);
  const view = vehicleViewModel(report);
  expect(
    view.highlights.find(({ id }) => id === 'kilometer_test_aharon')?.text,
  ).toBe('85,500 ק״מ');
  const group = view.tables.find(({ id }) => id === 'odometer-history');
  expect(group?.rows).toEqual([['85,500', 'התאמת מספר מנוע']]);
  expect(group?.note).toContain('אינו מוסר את תאריך הקריאה');
  expect(JSON.stringify(group)).not.toContain('04/06/2026');
});

test.each([
  [null, 'synthetic-qa-mileage-engine-1'],
  ['synthetic-qa-mileage-engine-1', null],
  ['synthetic-qa-mileage-engine-1', 'synthetic-qa-mileage-engine-2'],
  ['00000000', '00000000'],
])(
  'does not conflate plate-only and engine matches (%s / %s)',
  (registry, history) => {
    const report = makeMileageReport(
      [{ mispar_manoa: history, kilometer_test_aharon: '85500' }],
      registry,
    );
    expect(report.fields.kilometer_test_aharon).toBeUndefined();
    expect(
      vehicleViewModel(report).highlights.find(
        ({ id }) => id === 'odometer-by-plate',
      ),
    ).toMatchObject({
      text: '85,500 ק״מ',
      warning: 'זהות הרכב לקריאה זו לא אומתה',
    });
  },
);

test('keeps conflicting readings visible without picking one or assigning a date', () => {
  const report = makeMileageReport([
    {
      mispar_manoa: 'synthetic-qa-mileage-engine-1',
      kilometer_test_aharon: 87654,
    },
    {
      mispar_manoa: 'synthetic-qa-mileage-engine-1',
      kilometer_test_aharon: 85500,
    },
    { mispar_manoa: null, kilometer_test_aharon: 88999 },
  ]);
  expect(report.fields.kilometer_test_aharon).toBeUndefined();
  const view = vehicleViewModel(report);
  expect(view.highlights.map(({ id }) => id)).not.toContain(
    'odometer-by-plate',
  );
  const group = view.tables.find(({ id }) => id === 'odometer-history');
  expect(group?.rows).toEqual([
    ['85,500', 'התאמת מספר מנוע'],
    ['87,654', 'התאמת מספר מנוע'],
    ['88,999', 'לפי לוחית בלבד, לא אומת'],
  ]);
  expect(group?.note).toContain('לא ניתן לקבוע מהי הקריאה האחרונה');
});

test.each(['http', 'incomplete', 'budget'] as const)(
  'does not present a potentially partial source as a single reading after %s',
  (issue) => {
    const complete = makeMileageReport([
      {
        mispar_manoa: 'synthetic-qa-mileage-engine-1',
        kilometer_test_aharon: 85500,
      },
    ]);
    const report = buildReport(
      complete.plate,
      complete.domain,
      {
        ...complete.sources,
        history_1: { ...complete.sources.history_1!, issue },
      },
      true,
    );
    expect(report.odometer).toEqual([]);
    expect(report.fields.kilometer_test_aharon).toBeUndefined();
    expect(vehicleViewModel(report).alerts.join(' ')).toContain('הדוח חלקי');
  },
);

test.each([
  ['2027-02-13', 'רישוי בתוקף'],
  ['2027-05-09', 'רישוי בתוקף'],
  ['2025-11-22', 'תוקף הרישוי פג'],
])(
  'shows validity from the registry date %s with partial coverage',
  (date, label) => {
    const report = buildReport(
      '11234567',
      'registration',
      {
        publicTransport: reply({ tokef_dt: date }),
      },
      true,
    );
    expect(
      vehicleViewModel(report, new Date('2026-11-24T10:00:00Z')).status,
    ).toBe(label);
  },
);
test('reports ownership periods and excludes a dealer from the hand count', () => {
  const report = buildReport(
    '11234567',
    'registration',
    {
      private_cars_1: reply({ tokef_dt: '2027-02-13' }),
      history_2: reply(
        { baalut: 'פרטי', baalut_dt: 202401 },
        { baalut: 'סוחר', baalut_dt: 202304 },
        { baalut: 'פרטי', baalut_dt: 202201 },
      ),
    },
    true,
  );
  const view = vehicleViewModel(report, new Date('2026-11-24T10:00:00Z'));
  expect(view.highlights.find(({ id }) => id === 'ownership-count')?.text).toBe(
    '2',
  );
  expect(
    view.tables.find(({ id }) => id === 'ownership-history')?.rows,
  ).toEqual([
    ['ינואר–מרץ 2024', 'פרטי', '—', ''],
    ['אפריל–יוני 2023', 'סוחר', '185–365', 'רישום סוחר'],
    ['ינואר–מרץ 2022', 'פרטי', '366–545', ''],
  ]);
});

test('public fleet never upgrades plate evidence using a chassis-shaped drift field', () => {
  const controls = { tozeret_cd: 11, degem_cd: 22, shnat_yitzur: 2020 };
  const report = buildReport(
    '00001002',
    'registration',
    {
      publicTransport: reply({
        ...controls,
        sug_rechev_nm: 'מונית',
        misgeret: 'synthetic-qa-fleet-native',
      }),
      offRoad_1: reply({
        ...controls,
        misgeret: 'synthetic-qa-fleet-native',
        mispar_manoa: 'synthetic-qa-fleet-engine-3',
      }),
      history_1: reply({ kilometer_test_aharon: 12345 }),
    },
    true,
  );
  expect(report.identity).toBe('publicTransport');
  expect(report.fields.sug_rechev_nm.chosen.value).toBe('מונית');
  expect(report.unverified).toContain('offRoad_1');
  expect(report.fields.misgeret).toBeUndefined();
  expect(report.fields.mispar_manoa).toBeUndefined();
  expect(report.status).toBe('unknown');
  expect(report.odometer).toEqual([
    { kilometers: 12345, engineMatched: false },
  ]);
});

test('bus fleet panel keeps reviewed specs but not a plate-linked chassis value', () => {
  const report = buildReport(
    '00001003',
    'registration',
    {
      publicTransport: reply({ sug_rechev_nm: 'אוטובוס' }),
      busFleet: reply({
        SeatsNum: 29,
        PropulsionType_nm: 'דיזל',
        misgeret: 'synthetic-qa-bus-drift',
      }),
    },
    true,
  );
  const panel = vehicleViewModel(report).additional.find(
    (section) => section.id === 'busFleet',
  );
  expect(panel?.title).toContain('לפי לוחית');
  const rows = panel?.groups.flat() ?? [];
  expect(rows.map((row) => row.id)).toContain('SeatsNum');
  expect(rows.map((row) => row.id)).toContain('PropulsionType_nm');
  expect(rows.some((row) => row.id === 'misgeret')).toBe(false);
  expect(report.identity).toBe('publicTransport');
  expect(report.fields.misgeret).toBeUndefined();
  expect(report.sources.busFleet?.rows[0].misgeret).toBe(
    'synthetic-qa-bus-drift',
  );
});

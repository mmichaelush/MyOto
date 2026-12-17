// CBS Vehicle Kilometers Travelled 2023 and 2024, Table 5.
// Published averages in thousands of kilometers per vehicle per year.
export const cohortMileageTypes = [
  'רכב פרטי',
  'כלל כלי הרכב',
  'מונית',
  'אופנוע',
  'אוטובוס',
  'אוטובוס זעיר',
  'משאיות (סך הכול)',
  'משאית עד 3.5 טונות',
  'משאית מעל 3.5 טונות',
  'רכב מיוחד',
] as const;

type Basis = 'all' | 'firstUse' | 'production' | 'mixed';
type PublishedAverage = number | 'dash' | 'unpublished';
type SourceRow = readonly [
  number | null,
  number | null,
  Basis,
  readonly PublishedAverage[],
];

export const cohortMileageEditions = [
  {
    year: 2023,
    page: 32,
    url: 'https://www.cbs.gov.il/he/publications/doclib/2024/1954/t05.pdf#page=1',
    rows: [
      [
        null,
        null,
        'all',
        [14.7, 16, 63.6, 7.5, 54, 45.1, 26.9, 20.6, 36, 17.7],
      ],
      [
        2020,
        2023,
        'firstUse',
        [19, 21, 67.6, 9.3, 63.4, 60.6, 40.3, 31.6, 47.1, 25.4],
      ],
      [
        2019,
        2019,
        'firstUse',
        [16.4, 18.3, 61, 7.4, 59.3, 53.2, 35.7, 27.1, 42.7, 24.4],
      ],
      [
        2018,
        2018,
        'firstUse',
        [15.5, 16.8, 57.9, 7, 55.5, 47.6, 33.4, 26.3, 38.7, 22.9],
      ],
      [
        2017,
        2017,
        'firstUse',
        [14.9, 16.3, 55.1, 6.9, 57.5, 42.4, 31.6, 25.2, 36.8, 20.9],
      ],
      [
        2016,
        2016,
        'firstUse',
        [14.2, 15.3, 52.1, 6.5, 49.4, 40.1, 28.5, 23.6, 33.2, 17.4],
      ],
      [
        2015,
        2015,
        'firstUse',
        [13.7, 14.6, 52.5, 6.4, 50.2, 37.7, 27.2, 22.7, 31.6, 16.7],
      ],
      [
        2014,
        2014,
        'firstUse',
        [13.3, 14.1, 51, 6.2, 47.4, 37.3, 26.3, 22.9, 29.5, 14.5],
      ],
      [
        2013,
        2013,
        'firstUse',
        [12.7, 13.5, 47.1, 5.8, 46.2, 35, 24.1, 21.7, 27.2, 12],
      ],
      [
        2012,
        2012,
        'firstUse',
        [12.2, 12.9, 45.5, 5.7, 37.3, 34.9, 22.5, 21.2, 24.3, 13.6],
      ],
      [
        2011,
        2011,
        'firstUse',
        [11.9, 12.5, 46.2, 5.5, 32.6, 34.9, 21.1, 19.6, 23.5, 12.3],
      ],
      [
        2010,
        2010,
        'firstUse',
        [11.9, 12.4, 48.3, 5.2, 30.4, 33.7, 21.9, 20.5, 24.3, 10.6],
      ],
      [
        2009,
        2009,
        'firstUse',
        [11.5, 11.9, 43.3, 4.6, 29.3, 32.9, 19.7, 18.5, 21.8, 11.1],
      ],
      [
        2005,
        2008,
        'mixed',
        [11.1, 11.7, 45.8, 4.5, 25.1, 31.9, 16, 15, 20.2, 9.6],
      ],
      [
        2001,
        2004,
        'production',
        [10, 11, 50.5, 4, 29.8, 31.6, 13.7, 13.2, 17.4, 9.8],
      ],
      [
        null,
        2000,
        'production',
        [6.4, 7.6, 43.3, 2.3, 13.1, 'dash', 11.2, 10.8, 15.3, 9],
      ],
    ],
  },
  {
    year: 2024,
    page: 26,
    url: 'https://www.cbs.gov.il/he/publications/DocLib/2026/1984/h_print.pdf#page=26',
    rows: [
      [
        null,
        null,
        'all',
        [14.7, 15.9, 62.2, 7.8, 52, 42, 26.8, 20.6, 35.5, 17.4],
      ],
      [
        2021,
        2024,
        'firstUse',
        [19.4, 21.4, 65.8, 9.7, 61.3, 58.2, 40, 31.3, 47.2, 24.9],
      ],
      [
        2020,
        2020,
        'firstUse',
        [16.2, 17.7, 60.8, 7.8, 60.1, 50.2, 35.6, 27.4, 41.5, 22.7],
      ],
      [
        2019,
        2019,
        'firstUse',
        [15.5, 17.2, 57.4, 7.5, 53.7, 46.8, 33, 26.1, 38.6, 21.7],
      ],
      [
        2018,
        2018,
        'firstUse',
        [14.9, 16, 55.4, 7.2, 50.4, 41, 31, 25.3, 35.3, 19],
      ],
      [
        2017,
        2017,
        'firstUse',
        [14.4, 15.5, 50.4, 6.8, 52, 36.1, 29, 23.5, 33.6, 17.9],
      ],
      [
        2016,
        2016,
        'firstUse',
        [13.7, 14.7, 49, 6.7, 45.7, 35.3, 26.7, 22.7, 30.8, 16],
      ],
      [
        2015,
        2015,
        'firstUse',
        [13.3, 14.1, 49.1, 6.7, 47, 32.9, 25.8, 21.9, 29.8, 17],
      ],
      [
        2014,
        2014,
        'firstUse',
        [12.6, 13.2, 44.9, 6, 39.2, 31.4, 23.6, 21.3, 25.9, 13.4],
      ],
      [
        2013,
        2013,
        'firstUse',
        [12.3, 13, 44.9, 6, 37.5, 30.5, 22.6, 20.2, 25.6, 11.3],
      ],
      [
        2012,
        2012,
        'firstUse',
        [11.9, 12.4, 42.9, 5.9, 30.8, 29.7, 21.4, 20, 23.4, 13.4],
      ],
      [
        2011,
        2011,
        'firstUse',
        [11.6, 12.2, 'unpublished', 5.6, 25.8, 28.8, 20, 18.6, 22.2, 11.3],
      ],
      [
        2010,
        2010,
        'firstUse',
        [11.5, 12, 47.8, 5, 26.1, 29.2, 19.6, 18, 22.3, 10.2],
      ],
      [
        2006,
        2009,
        'mixed',
        [11.1, 11.6, 42.3, 4.6, 23.4, 27.2, 16.3, 15.2, 20.3, 8.5],
      ],
      [
        2002,
        2005,
        'production',
        [
          10.2,
          11,
          'unpublished',
          4.2,
          'unpublished',
          27,
          13.6,
          13.1,
          17.8,
          10.1,
        ],
      ],
      [
        null,
        2001,
        'production',
        [
          6.7,
          7.9,
          'unpublished',
          2.2,
          'unpublished',
          'dash',
          11.4,
          10.8,
          16.4,
          8.8,
        ],
      ],
    ],
  },
] as const satisfies readonly {
  year: number;
  page: number;
  url: string;
  rows: readonly SourceRow[];
}[];

export function cohortMileageRows() {
  const rows = new Map<
    string,
    {
      from: number | null;
      to: number | null;
      basis: Basis;
      values: Map<number, readonly PublishedAverage[]>;
    }
  >();
  for (const { year, rows: sourceRows } of cohortMileageEditions) {
    for (const [from, to, basis, values] of sourceRows) {
      const key = JSON.stringify([from, to, basis]);
      const row = rows.get(key) ?? { from, to, basis, values: new Map() };
      row.values.set(year, values);
      rows.set(key, row);
    }
  }
  return [...rows.values()].sort(
    (a, b) =>
      (b.to ?? Infinity) - (a.to ?? Infinity) || (b.from ?? 0) - (a.from ?? 0),
  );
}

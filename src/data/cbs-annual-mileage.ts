// CBS release 330/2026, page 5, Tables B and C, from the same publication.
// Values and change rates are transcribed independently, not derived from each other.
const publication =
  'https://www.cbs.gov.il/he/mediarelease/DocLib/2026/330/27_26_330b.pdf';

export const annualMileageSource = {
  id: '330/2026',
  published: '2026-10-18',
  tables: publication + '#page=5',
  methodology: publication + '#page=1',
} as const;

export const annualMileageYears = [2023, 2024, 2025] as const;

type PublishedSeries = readonly [
  year2023: number,
  year2024: number,
  year2025: number,
  publishedChange2025Percent: number,
];

type AnnualMileageRow = {
  type: string;
  averageThousandKm: PublishedSeries;
  totalMillionKm: PublishedSeries;
};

export const annualMileageByType = [
  {
    type: 'כלל כלי הרכב',
    averageThousandKm: [16, 15.9, 15.9, -0.6],
    totalMillionKm: [65945, 67538, 69314, 2.6],
  },
  {
    type: 'רכב פרטי',
    averageThousandKm: [14.7, 14.7, 14.7, -0.6],
    totalMillionKm: [52572, 54216, 55776, 2.9],
  },
  {
    type: 'משאית',
    averageThousandKm: [26.9, 26.8, 27.1, 1.2],
    totalMillionKm: [8420, 8358, 8513, 1.9],
  },
  {
    type: 'מונית',
    averageThousandKm: [63.6, 62.2, 62.4, 0.4],
    totalMillionKm: [1555, 1507, 1519, 0.8],
  },
  {
    type: 'אוטובוס',
    averageThousandKm: [54, 52, 52.4, 0.7],
    totalMillionKm: [1318, 1335, 1353, 1.4],
  },
  {
    type: 'אוטובוס זעיר',
    averageThousandKm: [45.1, 42, 42.5, 1],
    totalMillionKm: [700, 648, 643, -0.7],
  },
  {
    type: 'רכב מיוחד',
    averageThousandKm: [17.7, 17.4, 16.9, -3],
    totalMillionKm: [124, 130, 134, 3],
  },
  {
    type: 'אופנוע',
    averageThousandKm: [7.5, 7.8, 7.7, -1.2],
    totalMillionKm: [1254, 1345, 1375, 2.2],
  },
] as const satisfies readonly AnnualMileageRow[];

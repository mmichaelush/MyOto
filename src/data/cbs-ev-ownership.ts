/** CBS Table 20 counts and released ownership shares; not counts of purchases. */
export const evOwnershipSource = {
  year: 2025,
  publisher: 'הלשכה המרכזית לסטטיסטיקה (הלמ״ס)',
  reference: '126/2026, עמוד 9, תרשימים 6–7',
  published: '2026-04-29',
  url: 'https://www.cbs.gov.il/he/mediarelease/DocLib/2026/126/27_26_126b.pdf#page=9',
  denominatorUrl:
    'https://www.cbs.gov.il/he/mediarelease/DocLib/2026/126/27_26_126b.pdf#page=12',
  evDenominatorUrl:
    'https://www.cbs.gov.il/he/mediarelease/DocLib/2026/126/27_26_126b.pdf#page=14',
  countsUrl: 'https://www.cbs.gov.il/he/publications/DocLib/2026/1998/t20.xlsx',
  countsSheet: 't20',
  license: 'https://www.cbs.gov.il/en/Pages/Enduser-license.aspx',
} as const;

export const evOwnershipGroups = [
  {
    id: 'all',
    name: 'כל כלי הרכב הפרטיים החדשים',
    total: 276404,
    counts: [154667, 80153, 30085, 11499],
    countCells: ['B19', 'B29', 'B39', 'B49'],
    shares: [56.0, 29.0, 10.9, 4.2],
  },
  {
    id: 'electric',
    name: 'כלי רכב פרטיים חשמליים חדשים',
    total: 50904,
    counts: [37044, 7221, 6530, 109],
    countCells: ['B28', 'B38', 'B48', 'B58'],
    shares: [72.8, 14.2, 12.8, 0.2],
  },
] as const;

export const evOwnershipTypes = [
  'בעלות פרטית',
  'החכר (ליסינג)',
  'חברות (לא כולל עצמאים)',
  'השכרה או תיור',
] as const;

export function evOwnershipCsvRows() {
  return [
    [
      'first_use_year',
      'population',
      'population_id',
      'population_total',
      'ownership_type',
      'published_percent',
      'published_ownership_count',
      'ownership_counts_source_url',
      'ownership_count_source_cell',
      'publisher',
      'source_reference',
      'source_published_on',
      'source_url',
      'denominator_source_url',
      'license_url',
    ],
    ...evOwnershipGroups.flatMap((group) =>
      evOwnershipTypes.map((name, i) => [
        evOwnershipSource.year,
        group.name,
        group.id,
        group.total,
        name,
        group.shares[i]!.toFixed(1),
        group.counts[i]!,
        evOwnershipSource.countsUrl,
        `${evOwnershipSource.countsSheet}!${group.countCells[i]!}`,
        evOwnershipSource.publisher,
        evOwnershipSource.reference,
        evOwnershipSource.published,
        evOwnershipSource.url,
        group.id === 'electric'
          ? evOwnershipSource.evDenominatorUrl
          : evOwnershipSource.denominatorUrl,
        evOwnershipSource.license,
      ]),
    ),
  ];
}

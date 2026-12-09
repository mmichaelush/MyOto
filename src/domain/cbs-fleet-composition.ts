const pdf =
  'https://www.cbs.gov.il/he/mediarelease/DocLib/2026/126/27_26_126b.pdf';

export const compositionSource = {
  publisher: 'הלשכה המרכזית לסטטיסטיקה (הלמ״ס)',
  title: 'כלי רכב מנועיים בישראל בשנת 2025',
  edition: '126/2026',
  publishedOn: '2026-04-29',
  accessedOn: '2026-12-06',
  pdf,
  license: 'https://www.cbs.gov.il/en/Pages/Enduser-license.aspx',
} as const;

// Table B, p. 10. Exact denominators and source percentages in 0.1 percentage points.
const years = [
  [2021, 3840104],
  [2022, 3973311],
  [2023, 4101377],
  [2024, 4220410],
  [2025, 4348275],
] as const;
const countries = [
  ['יפן', 234, 225, 217, 211, 205],
  ['קוריאה הדרומית', 146, 150, 152, 153, 154],
  ['צ׳כיה', 79, 80, 81, 82, 83],
  ['סין', 8, 15, 26, 41, 62],
  ['גרמניה', 64, 62, 61, 60, 58],
  ['טורקייה', 70, 69, 66, 63, 58],
  ['ספרד', 61, 60, 59, 58, 56],
  ['צרפת', 43, 43, 44, 44, 44],
  ['טיוואן', 48, 47, 47, 46, 42],
  ['הממלכה המאוחדת', 43, 42, 40, 38, 37],
  ['אחר ולא ידוע', 204, 207, 207, 205, 200],
] as const;

type ShareRow = { category: string; tenths: number };
type PublishedComposition = {
  group: string;
  label: string;
  basis: string;
  year: number;
  denominator: number;
  sourceUrl: string;
  rows: ShareRow[];
};

export function validateComposition<T extends PublishedComposition>(view: T) {
  if (
    !Number.isSafeInteger(view.denominator) ||
    view.denominator <= 0 ||
    !view.rows.length
  )
    throw new Error('Missing CBS population or categories.');
  if (
    new Set(view.rows.map(({ category }) => category)).size !== view.rows.length
  )
    throw new Error('Repeated CBS composition category.');
  if (
    view.rows.some(
      ({ tenths }) => !Number.isInteger(tenths) || tenths < 0 || tenths > 1000,
    )
  )
    throw new Error('Invalid published percentage precision.');
  const sumTenths = view.rows.reduce((sum, row) => sum + row.tenths, 0);
  if (Math.abs(sumTenths - 1000) > view.rows.length / 2)
    throw new Error(
      'CBS shares do not reconcile within their published rounding.',
    );
  return { ...view, sumTenths };
}

export const countryComposition = years
  .map(([year, denominator], index) =>
    validateComposition({
      group: 'year-end-all-vehicles',
      label: String(year),
      basis: 'כל כלי הרכב המנועיים במצבת סוף השנה',
      year,
      denominator,
      sourceUrl: pdf + '#page=10',
      rows: countries.map(([category, ...shares]) => ({
        category,
        tenths: shares[index],
      })),
    }),
  )
  .reverse();

// Ownership proportions, p. 9. Exact denominators from p. 4.
const ownerCategories = [
  'פרטית',
  'החכר (ליסינג)',
  'חברות (ללא עצמאים)',
  'השכרה או תיור',
];
function ownership(
  group: string,
  label: string,
  basis: string,
  denominator: number,
  shares: readonly number[],
) {
  return validateComposition({
    group,
    label,
    basis,
    year: 2025,
    denominator,
    sourceUrl: pdf + '#page=9',
    rows: ownerCategories.map((category, index) => ({
      category,
      tenths: shares[index],
    })),
  });
}
export const ownershipComposition = [
  ownership(
    'year-end-private',
    'מצבת הרכב הפרטי בסוף 2025',
    'כל כלי הרכב הפרטיים במצבת סוף השנה',
    3789429,
    [887, 67, 36, 11],
  ),
  ownership(
    'new-private-first-road',
    'רכב פרטי חדש שעלה לכביש ב־2025',
    'כל כלי הרכב הפרטיים החדשים שעלו לכביש בשנה',
    276404,
    [560, 290, 109, 42],
  ),
] as const;

// Compare reported shares, never estimates of group sizes or ownership changes.
export function compareOwnershipShares(
  stock: PublishedComposition,
  firstRoad: PublishedComposition,
) {
  const byCategory = new Map(
    firstRoad.rows.map(({ category, tenths }) => [category, tenths]),
  );
  if (
    stock.group !== 'year-end-private' ||
    firstRoad.group !== 'new-private-first-road' ||
    stock.year !== firstRoad.year ||
    stock.sourceUrl !== firstRoad.sourceUrl ||
    stock.rows.length !== firstRoad.rows.length ||
    byCategory.size !== firstRoad.rows.length ||
    new Set(stock.rows.map(({ category }) => category)).size !==
      stock.rows.length ||
    stock.rows.some(({ category }) => !byCategory.has(category))
  )
    return [];

  return stock.rows.map(({ category, tenths: stockTenths }) => {
    const firstRoadTenths = byCategory.get(category)!;
    return {
      category,
      stockTenths,
      firstRoadTenths,
      gapTenths: firstRoadTenths - stockTenths,
    };
  });
}

export const ownershipShareComparison = compareOwnershipShares(
  ...ownershipComposition,
);

/** Public national aggregate figures; no vehicle-level observations. */
export const annualFleetSource = {
  publisher: 'הלשכה המרכזית לסטטיסטיקה (הלמ״ס)',
  title: 'כלי רכב מנועיים בישראל בשנת 2025',
  edition: '126/2026',
  publishedAt: '2026-04-29',
  accessedAt: '2026-12-06',
  url: 'https://www.cbs.gov.il/he/mediarelease/DocLib/2026/126/27_26_126b.pdf',
  license: 'https://www.cbs.gov.il/en/Pages/Enduser-license.aspx',
  population: 'כלי רכב מנועיים במצבת הלמ״ס בסוף שנת הייחוס',
} as const;

// Table A, p. 6: total, petrol, diesel, hybrid (all), gas, electric.
// null retains a dash from the published table, not an estimated count.
export const annualStockByType = [
  ['all', 'כל סוגי הרכב', 4348275, 2977631, 547149, 587314, 19916, 216265],
  ['private', 'רכב פרטי', 3789429, 2789274, 205616, 573756, 16836, 203947],
  ['light-truck', 'משאית עד 3.5 טונות', 174989, 11722, 160670, 77, 1594, 926],
  ['heavy-truck', 'משאית מעל 3.5 טונות', 132911, 1183, 128874, null, 154, 2700],
  ['minibus', 'אוטובוס זעיר', 14966, 13, 14843, 15, null, 95],
  ['bus', 'אוטובוס', 25962, null, 21798, null, 1322, 2842],
  ['taxi', 'מונית', 22712, 485, 8149, 13465, 6, 607],
  ['special', 'רכב מיוחד', 8031, 827, 7199, 1, 4, null],
  ['motorcycle', 'אופנוע', 179275, 174127, null, null, null, 5148],
] as const;

// Fig. 3 (p. 7) and distinct annual total from Table B (p. 10).
// Same CBS national fleet population, matched by year. No type-level split.
export const annualElectricHybridTrend = [
  [2021, 3840104, 16251, 268603, 31041],
  [2022, 3973311, 45270, 316808, 46241],
  [2023, 4101377, 95761, 356712, 62078],
  [2024, 4220410, 162708, 411113, 67206],
  [2025, 4348275, 216265, 487457, 99857],
] as const;

// National active motor-vehicle fleet only. Each annual release supplies
// additions, removals and net movement; Table 1 of publication 1998
// independently lists the December 31 stock levels. Do not copy the
// conflicting first-use or vehicle-type movement cells from Tables 7/43/45.
export const annualFleetFlowSource = {
  stockTableUrl:
    'https://www.cbs.gov.il/he/publications/DocLib/2026/1998/t01.xlsx',
  stockTableReference: 'כלי רכב מנועיים 2025, פרסום 1998, לוח 1',
  population: 'כלי רכב מנועיים במצבה הפעילה בישראל, לפי הלמ״ס',
} as const;
export const annualFleetFlows = [
  {
    year: 2023,
    opening: 3973311,
    added: 383655,
    removed: 255589,
    net: 128066,
    closing: 4101377,
    edition: '115/2024',
    publishedAt: '2024-04-15',
    url: 'https://www.cbs.gov.il/he/mediarelease/DocLib/2024/115/27_24_115b.pdf#page=3',
  },
  {
    year: 2024,
    opening: 4101377,
    added: 396531,
    removed: 277498,
    net: 119033,
    closing: 4220410,
    edition: '130/2025',
    publishedAt: '2025-04-28',
    url: 'https://www.cbs.gov.il/he/mediarelease/DocLib/2025/130/27_25_130b.pdf#page=1',
  },
  {
    year: 2025,
    opening: 4220410,
    added: 419447,
    removed: 291582,
    net: 127865,
    closing: 4348275,
    edition: '126/2026',
    publishedAt: '2026-04-29',
    url: 'https://www.cbs.gov.il/he/mediarelease/DocLib/2026/126/27_26_126b.pdf#page=4',
  },
] as const;

// CBS 2025 detailed publication 1998, Tables 1/3/14. Table 14's headline
// says 2024, but bilingual result rows, stock, and release 126/2026 match 2025.
// Use the 2024/25 age rows only: earlier subtype means were not reconciled.
export const annualFleetAgeAndTransferSource = {
  reference: 'כלי רכב מנועיים 2025, פרסום 1998',
  ageUrl: 'https://www.cbs.gov.il/he/publications/DocLib/2026/1998/t03.xlsx',
  transferUrl:
    'https://www.cbs.gov.il/he/publications/DocLib/2026/1998/t14.xlsx',
  transferConfirmationUrl:
    'https://www.cbs.gov.il/he/mediarelease/DocLib/2026/126/27_26_126b.pdf#page=16',
} as const;

// Type, 2024 population, 2024 mean, 2025 mean, 2025 distinct vehicles
// with at least one ownership change. Means shown to source display precision.
export const annualFleetAgeAndTransfer = [
  ['all', 4220410, 7.7, 7.8, 702156],
  ['private', 3671022, 7.6, 7.8, 604033],
  ['light-truck', 177107, 11.6, 11.6, 28013],
  ['heavy-truck', 127973, 6.8, 6.9, 17891],
  ['minibus', 15241, 6.8, 6.7, 2010],
  ['bus', 25781, 5.0, 5.2, 1422],
  ['taxi', 22453, 2.8, 2.9, 5590],
  ['special', 7618, 8.5, 8.3, 603],
  ['motorcycle', 173215, 5.9, 5.9, 42594],
] as const;

// Figure 13, p. 16: original displayed percentages, not estimated counts.
// The two series each have their own denominator.
export const annualPrivateColorSource = {
  url: annualFleetSource.url + '#page=16',
  reference: '126/2026, תרשים 13',
  year: 2025,
  fleetPopulation: 'כל כלי הרכב הפרטיים במצבת סוף 2025',
  firstUsePopulation: 'כלי רכב פרטיים במצבה, שנת עלייה לכביש 2025',
} as const;

export const annualPrivateColors = [
  ['white', 'לבן', 39.4, 46.9],
  ['gray', 'אפור', 34.2, 31.2],
  ['black', 'שחור', 12.8, 13.7],
  ['blue', 'כחול', 6.4, 4.1],
  ['beige-brown', 'בז׳־חום', 3.4, 1.6],
  ['red', 'אדום', 2.2, 0.7],
  ['green', 'ירוק', 0.8, 1.3],
  ['yellow', 'צהוב', 0.7, 0.5],
  ['other', 'אחר', 0.1, 0.0],
] as const;

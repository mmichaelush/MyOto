import source from './electric-fleet.json' with { type: 'json' };
import { resources } from './sources';

export type ElectricRow = [
  district: string,
  subdistrict: string,
  ownership: string,
  count: number,
];
export const electricFleet = { ...source, rows: source.rows as ElectricRow[] };
export const electricFleetTotal = electricFleet.rows.reduce(
  (sum, row) => sum + row[3],
  0,
);
export const electricFleetProvenance = {
  ...resources.electric,
  sourceRevision: electricFleet.updatedAt,
  capturedAt: electricFleet.fetchedAt,
  population: 'כלי רכב חשמליים פעילים שנכללו בצילום המאגר',
  scope: 'ספירות לפי מחוז, נפה וסוג בעלות כפי שפורסמו במאגר',
  denominator: electricFleetTotal,
  unknownBreakdown: electricFleet.rows.reduce(
    (total, [district, subdistrict, ownership, count]) =>
      total + (district && subdistrict && ownership ? 0 : count),
    0,
  ),
  penetrationCoverage:
    'אין במקור מכנה תואם של כלל כלי הרכב הפעילים, ולכן לא מוצג שיעור החשמליים מכלל הצי.',
};
const ownershipCounts = new Map<string, number>();
for (const [, , ownership, count] of electricFleet.rows) {
  const category = ownership.trim();
  ownershipCounts.set(category, (ownershipCounts.get(category) ?? 0) + count);
}
export const electricOwnership = [...ownershipCounts]
  .map(([category, total]) => ({ category, total }))
  .sort(
    (a, b) => b.total - a.total || a.category.localeCompare(b.category, 'he'),
  );

const grouped = new Map<string, ElectricRow[]>();
for (const row of electricFleet.rows) {
  const entries = grouped.get(row[0]) ?? [];
  entries.push(row);
  grouped.set(row[0], entries);
}
export const electricDistricts = [...grouped]
  .map(([district, rows]) => ({
    district,
    rows: rows.sort((a, b) => b[3] - a[3]),
    total: rows.reduce((sum, row) => sum + row[3], 0),
  }))
  .sort((a, b) => b.total - a.total);

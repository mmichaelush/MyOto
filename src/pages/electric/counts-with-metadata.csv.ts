import {
  electricFleet,
  electricFleetProvenance,
} from '../../data/electric-fleet';
import { csvBlob } from '../../ui/csv';

export function GET() {
  const provenance = electricFleetProvenance;
  return new Response(
    csvBlob([
      [
        'מחוז',
        'נפה',
        'בעלות',
        'כמות',
        'מקור',
        'מזהה משאב',
        'עדכון מקור',
        'מועד משיכה',
        'אוכלוסייה',
        'היקף הפילוח',
        'סך החשמליים בצילום',
        'ספירה עם פילוח חסר בצילום',
        'מגבלת כיסוי',
      ],
      ...electricFleet.rows.map((row) => [
        ...row,
        provenance.url,
        provenance.id,
        provenance.sourceRevision,
        provenance.capturedAt,
        provenance.population,
        provenance.scope,
        provenance.denominator,
        provenance.unknownBreakdown,
        provenance.penetrationCoverage,
      ]),
    ]),
    { headers: { 'Content-Type': 'text/csv; charset=utf-8' } },
  );
}

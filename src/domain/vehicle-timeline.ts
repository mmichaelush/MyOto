import { resources } from '../data/sources';
import type { Scalar } from '../data/types';
import { dateLabel, dateOrder } from './format';
import { ownershipHistory, ownershipPeriodLabel } from './ownership-history';
import type { Report } from './report';

const datedFields = [
  ['rishum_rishon_dt', 'רישום ראשון'],
  ['moed_aliya_lakvish', 'עלייה לכביש'],
  ['mivchan_acharon_dt', 'טסט אחרון לפי המרשם'],
  ['bitul_dt', 'ביטול רישום'],
  ['taarich_bitzul', 'ביטול רישום'],
] as const;

function calendarValue(value: Scalar) {
  return String(value ?? '').replace(/^(\d{4})-(\d)$/, '$1-0$2');
}

export function vehicleTimeline(report: Report, today = new Date()) {
  const events = new Map<string, { order: number; columns: string[] }>();
  if (!report.identity || report.domain !== 'registration') return [];
  for (const [field, label] of datedFields) {
    const observation = report.fields[field];
    if (!observation || observation.conflicting) continue;
    const { source, value } = observation.chosen;
    const date = calendarValue(value);
    const order = dateOrder(date);
    if (!order) continue;
    const event = {
      order,
      columns: [dateLabel(date), label, resources[source].label],
    };
    events.set([label, dateLabel(date)].join('/'), event);
  }

  // Ownership records are keyed by plate and may share the same reported period.
  const ownership = ownershipHistory(report.ownership, today).flatMap(
    ({ period, future, type }) =>
      period.valid && !future
        ? [
            {
              order: period.earliest,
              columns: [
                ownershipPeriodLabel(period),
                type || 'סוג לא זמין',
                'היסטוריית בעלות לפי לוחית',
              ],
            },
          ]
        : [],
  );

  return [...events.values(), ...ownership]
    .sort((a, b) => b.order - a.order)
    .map(({ columns }) => columns);
}

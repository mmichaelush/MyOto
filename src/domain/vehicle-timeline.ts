import { resources } from '../data/sources';
import type { Scalar } from '../data/types';
import { dateLabel, dateOrder, ownershipDate } from './format';
import type { Report } from './report';
import { registryInspectionEvidence } from './inspection-date';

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

export function reportedInspectionEvidence(
  report: Pick<Report, 'fields' | 'identity'>,
  today: Date,
) {
  const inspection = report.fields.mivchan_acharon_dt;
  const evidence = registryInspectionEvidence(
    inspection?.chosen.value ?? null,
    today,
  );
  if (
    evidence.kind !== 'occurred' ||
    !report.identity ||
    inspection?.conflicting ||
    inspection?.chosen.source !== report.identity ||
    inspection.chosen.confidence !== 'registry'
  )
    return evidence;

  // Registration and first-road dates describe different facts, especially for
  // imports. Flag only a test before both reliable bounds in the identity
  // registry. Compare month precision to its earliest possible day without
  // displaying or exporting the inferred day.
  const beforeBoth = (
    ['rishum_rishon_dt', 'moed_aliya_lakvish'] as const
  ).every((field) => {
    const anchor = report.fields[field];
    if (
      !anchor ||
      anchor.conflicting ||
      anchor.chosen.source !== report.identity ||
      anchor.chosen.confidence !== 'registry'
    )
      return false;
    const text = calendarValue(String(anchor.chosen.value).trim());
    const month = /^(\d{4})-?(\d{2})$/.exec(text);
    const bound = registryInspectionEvidence(
      month ? `${month[1]}-${month[2]}-01` : text,
      today,
    );
    return bound.kind === 'occurred' && evidence.order < bound.order;
  });
  return beforeBoth
    ? { ...evidence, kind: 'chronology-conflict' as const }
    : evidence;
}

export function vehicleTimeline(report: Report, today = new Date()) {
  const events = new Map<string, { order: number; columns: string[] }>();
  if (!report.identity || report.domain !== 'registration') return [];
  for (const [field, label] of datedFields) {
    const observation = report.fields[field];
    if (!observation || observation.conflicting) continue;
    const { source, value } = observation.chosen;
    const inspection =
      field === 'mivchan_acharon_dt'
        ? reportedInspectionEvidence(report, today)
        : undefined;
    if (inspection && inspection.kind !== 'occurred') continue;
    const date = inspection?.date ?? calendarValue(value);
    const order = inspection?.order ?? dateOrder(date);
    if (!inspection && !order) continue;
    const event = {
      order,
      columns: [dateLabel(date), label, resources[source].label],
    };
    events.set([label, dateLabel(date)].join('/'), event);
  }

  // Ownership records are keyed by plate and may share the same reported period.
  const ownership = report.ownership.flatMap(({ baalut_dt, baalut }) => {
    const date = calendarValue(baalut_dt ?? null);
    const order = dateOrder(date);
    if (!order) return [];
    const quarter = /^(\d{4})(0[1-9]|1[0-2])$/.exec(date);
    const start = quarter
      ? Date.UTC(
          Number(quarter[1]),
          Math.floor((Number(quarter[2]) - 1) / 3) * 3,
        )
      : order;
    return [
      {
        order: start,
        columns: [
          ownershipDate(date),
          String(baalut ?? 'סוג לא זמין'),
          'היסטוריית בעלות לפי לוחית',
        ],
      },
    ];
  });

  return [...events.values(), ...ownership]
    .sort((a, b) => b.order - a.order)
    .map(({ columns }) => columns);
}

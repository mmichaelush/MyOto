import type { SourceId } from '../data/sources';
import type { Scalar } from '../data/types';
import { dateLabel } from './format';
import {
  reportedOwnershipHistory,
  ownershipPeriodLabel,
  parseOwnershipPeriod,
} from './ownership-history';
import type { Report } from './report';
import {
  registryInspectionEvidence,
  registryVehicleDateBounds,
} from './inspection-date';

const datedFields = [
  ['rishum_rishon_dt', 'רישום ראשון'],
  ['moed_aliya_lakvish', 'עלייה לכביש'],
  ['mivchan_acharon_dt', 'טסט אחרון לפי המרשם'],
  ['bitul_dt', 'ביטול רישום'],
  ['taarich_bitzul', 'ביטול רישום'],
] as const;

export type VehicleTimelineEvent = {
  date: string;
  precision: 'day' | 'month' | 'quarter' | 'year';
  order: number;
  title: string;
  ownershipType?: string;
  source: SourceId;
  evidence: 'registry' | 'supplement' | 'plate-only';
  partialSource: boolean;
};

function reportedDate(value: Scalar, today: Date) {
  const day = registryInspectionEvidence(value, today);
  if (day.kind === 'occurred')
    return {
      date: dateLabel(day.date),
      precision: 'day' as const,
      order: day.order,
    };
  if (day.kind === 'future') return;

  const period = parseOwnershipPeriod(value, 'as-reported');
  if (!period.valid || period.precision === 'quarter') return;
  const earliest = new Date(period.earliest).toISOString().slice(0, 10);
  if (registryInspectionEvidence(earliest, today).kind === 'occurred')
    return {
      date:
        period.precision === 'month'
          ? dateLabel(earliest.slice(0, 7))
          : earliest.slice(0, 4),
      precision: period.precision,
      order: period.earliest,
    };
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
  const beforeBoth = registryVehicleDateBounds(report, today).every(
    (bound) => bound !== undefined && evidence.order < bound,
  );
  return beforeBoth
    ? { ...evidence, kind: 'chronology-conflict' as const }
    : evidence;
}

export function vehicleTimeline(
  report: Report,
  today = new Date(),
): VehicleTimelineEvent[] {
  const events = new Map<string, VehicleTimelineEvent>();
  if (
    !report.identity ||
    report.domain !== 'registration' ||
    !report.complete ||
    report.unverified.includes(report.identity)
  )
    return [];
  for (const [field, label] of datedFields) {
    const observation = report.fields[field];
    if (!observation || observation.conflicting) continue;
    const { source, value, confidence } = observation.chosen;
    if (report.separated.includes(source) || report.unverified.includes(source))
      continue;
    const inspection =
      field === 'mivchan_acharon_dt'
        ? reportedInspectionEvidence(report, today)
        : undefined;
    if (inspection && inspection.kind !== 'occurred') continue;
    const date = reportedDate(inspection?.date ?? value, today);
    if (!date) continue;
    const event: VehicleTimelineEvent = {
      ...date,
      title: label,
      source,
      evidence: confidence,
      partialSource: Boolean(report.sources[source]?.issue),
    };
    const key = JSON.stringify([label, event.date, event.source]);
    events.set(key, event);
  }

  // Ownership records are keyed by plate and may share the same reported period.
  const ownership = reportedOwnershipHistory(
    report,
    today,
  ).flatMap<VehicleTimelineEvent>(
    ({ period, future, type, chronologySuspect }) =>
      period.valid && !future && !chronologySuspect
        ? [
            {
              title: type
                ? `תקופת בעלות מדווחת · ${type}`
                : 'תקופת בעלות מדווחת',
              ownershipType: type || undefined,
              order: period.earliest,
              date: ownershipPeriodLabel(period),
              precision: period.precision,
              source: 'history_2',
              evidence: 'plate-only',
              partialSource: Boolean(report.sources.history_2?.issue),
            },
          ]
        : [],
  );

  return [...events.values(), ...ownership].sort((a, b) => b.order - a.order);
}

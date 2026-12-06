export const kinds = {
  odometer: 'מד־אוץ',
  ownership: 'בעלות',
  engine: 'מנוע',
  registration: 'רישוי',
} as const;

export type EvidenceDate = {
  value: string;
  precision: 'year' | 'quarter' | 'month' | 'day' | 'hour';
};

export type HistoryEvidence = {
  kind: keyof typeof kinds;
  title: string;
  detail: string;
  observed: EvidenceDate;
  measurement?: EvidenceDate;
  ownershipPeriod?: EvidenceDate;
  registration?: EvidenceDate;
  roadEntry?: EvidenceDate;
  source: string;
  identity: string;
  type: 'registry_snapshot' | 'test_document' | 'source_conflict';
  conflict?: boolean;
};

export const typeLabels = {
  registry_snapshot: 'תצפית במרשם, לא אימות של מועד האירוע',
  test_document: 'מדידה מתועדת במבחן',
  source_conflict: 'תצפיות סותרות',
} as const;

const precisionLabels = {
  year: 'שנה',
  quarter: 'רבעון',
  month: 'חודש',
  day: 'יום',
  hour: 'שעה',
};

export function dateLabel(evidence: EvidenceDate) {
  return `${evidence.value} (${precisionLabels[evidence.precision]})`;
}

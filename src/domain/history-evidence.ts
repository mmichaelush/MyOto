export const kinds = {
  odometer: 'מד־אוץ',
  engine: 'מנוע',
  registration: 'רישוי',
} as const;

export type EvidenceDate = {
  value: string;
  precision: 'year' | 'month' | 'day' | 'hour';
};

export type HistoryEvidence = {
  kind: keyof typeof kinds;
  title: string;
  detail: string;
  observed: EvidenceDate;
  measurement?: EvidenceDate;
  registration?: EvidenceDate;
  roadEntry?: EvidenceDate;
  source: string;
  identity: string;
  conflict?: boolean;
};

const precisionLabels = { year: 'שנה', month: 'חודש', day: 'יום', hour: 'שעה' };

export function dateLabel(evidence: EvidenceDate) {
  return `${evidence.value} (${precisionLabels[evidence.precision]})`;
}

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

/** Fictional tokens in the lab, not a VIN parser or live linkage contract. */
export type TaxiLabRecord = {
  plateLabel: string;
  category: 'taxi' | 'private';
  day: string;
  basis: 'cancellation_record' | 'registry_snapshot';
  source: string;
  identity: 'fictional-a' | 'fictional-b' | 'unusable' | null;
  model: { year: number; maker: string; name: string } | null;
};

export type TaxiLabComparison = {
  label: string;
  taxi: TaxiLabRecord;
  privateVehicle: TaxiLabRecord;
};

function isDay(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const day = new Date(value + 'T00:00:00Z');
  return (
    Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === value
  );
}

export function classifyTaxiLabComparison({
  taxi,
  privateVehicle,
}: TaxiLabComparison) {
  const identityUsable = (value: TaxiLabRecord['identity']) =>
    value === 'fictional-a' || value === 'fictional-b';
  const qualified =
    identityUsable(taxi.identity) && identityUsable(privateVehicle.identity);
  const dated = isDay(taxi.day) && isDay(privateVehicle.day);
  const models = taxi.model && privateVehicle.model;
  const taxiPlateLabel = taxi.plateLabel.trim();
  const privatePlateLabel = privateVehicle.plateLabel.trim();
  const havePlateLabels = taxiPlateLabel !== '' && privatePlateLabel !== '';
  if (
    (qualified && taxi.identity !== privateVehicle.identity) ||
    (taxi.model &&
      privateVehicle.model &&
      (taxi.model.year !== privateVehicle.model.year ||
        taxi.model.maker !== privateVehicle.model.maker ||
        taxi.model.name !== privateVehicle.model.name)) ||
    (dated && taxi.day > privateVehicle.day) ||
    (havePlateLabels && taxiPlateLabel === privatePlateLabel)
  )
    return 'conflict';

  return qualified &&
    dated &&
    // Same-day records do not establish order at day precision.
    taxi.day < privateVehicle.day &&
    havePlateLabels &&
    models &&
    taxi.category === 'taxi' &&
    taxi.basis === 'cancellation_record' &&
    privateVehicle.category === 'private' &&
    privateVehicle.basis === 'registry_snapshot'
    ? 'candidate'
    : 'unresolved';
}

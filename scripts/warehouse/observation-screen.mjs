import { localObservationReport } from './observation-report.mjs';

const dateLabels = [
  ['reportedTest', 'תאריך טסט מדווח, לא מועד הקריאה'],
  ['firstRegistration', 'רישום ראשון'],
  ['roadEntry', 'עלייה לכביש'],
  ['measurementClaim', 'מועד מדידה שדווח ולא אומת'],
];
const number = new Intl.NumberFormat('he-IL');

// A trusted local caller chooses where to render. No lookup, I/O, or export.
export function formatLocalObservationScreen(result) {
  const report = localObservationReport(result);
  const lines = ['ערכי מד־אוץ לפי מועד תצפית'];
  if (!report.observations.length)
    lines.push('לא נמצאו תצפיות כשירות בחיפוש המקומי הזה.');
  for (const row of report.observations) {
    let value =
      row.kilometers === null
        ? 'ערך חסר'
        : number.format(row.kilometers) + ' ק״מ';
    if (row.kilometers === 0) value += ' (אפס במקור)';
    if (row.kilometers !== null && row.kilometers > 1_000_000)
      value += ' (ערך חריג לבדיקה)';
    lines.push(
      'צילום ' +
        row.snapshotOrdinal +
        ' · ' +
        row.dates.observed.value +
        ' · ' +
        value,
    );
    if (row.snapshotConflict) lines.push('ערכים סותרים באותו צילום');
    if (row.chronologyReviewFlags.length)
      lines.push('תאריכי המקור דורשים בדיקה');
    for (const [key, label] of dateLabels) {
      const stamp = row.dates[key];
      if (stamp) lines.push(label + ': ' + stamp.value);
    }
  }
  return [
    ...lines,
    '',
    'טסטים עם מועד מדידה מאומת',
    'לא נמצא טסט מאומת במקורות הזמינים בחיפוש זה.',
  ].join('\n');
}

import { cohorts, fetchedAt } from '../data/cohorts';
import { mileagePercentileRange } from '../domain/statistics';
import { reportModelEvidence, type Report } from '../domain/report';
import { element, link } from './dom';

export function mileageComparison(report: Report): HTMLElement | undefined {
  if (report.identity !== 'private_cars_1') return;
  const model = reportModelEvidence(report);
  const km = report.fields.kilometer_test_aharon;
  const reading = Number(km?.chosen.value);
  if (
    !model ||
    !km ||
    km.conflicting ||
    !Number.isSafeInteger(reading) ||
    reading <= 0
  )
    return;
  const matches = Object.entries(cohorts).filter(([, cohort]) =>
    cohort?.variantKeys.includes(model.key),
  );
  const [match] = matches;
  const mileage = match?.[1]?.mileage;
  if (matches.length !== 1 || !match || !mileage) return;
  const [path] = match;
  const number = new Intl.NumberFormat('he-IL');
  const coverage =
    mileage.n === null
      ? `חציון במדגם: ${number.format(mileage.median)} ק״מ. מספר הקריאות במדגם אינו זמין.`
      : `חציון לפי ${mileage.n} קריאות זמינות במדגם: ${number.format(mileage.median)} ק״מ.`;
  const view = element('section', undefined, 'panel');
  view.append(
    element('h3', 'נסועה בהשוואה למדגם השנתון'),
    element(
      'p',
      `קריאה אחרונה לרכב: ${number.format(reading)} ק״מ. ${coverage}`,
    ),
    element(
      'p',
      `המדגם מפוזר על מקטעים בסדר הלוחיות. נשלף ב־${(match[1]?.fetchedAt ?? fetchedAt).slice(0, 10)}.`,
      'muted',
    ),
    element(
      'p',
      `המחצית האמצעית של הקריאות במדגם נעה בין ${number.format(mileage.p25)} ל־${number.format(mileage.p75)} ק״מ.`,
    ),
    link(
      'המדגם בעמוד השנתון',
      import.meta.env.BASE_URL + 'models/' + path + '/',
    ),
  );
  if (mileage.n !== null && mileage.bands?.length) {
    const [low, high] = mileagePercentileRange(
      reading,
      mileage.bands,
      mileage.n,
    );
    const interval = low === high ? `אחוזון ${low}` : `אחוזונים ${low}–${high}`;
    view.insertBefore(
      element('p', `מיקום משוער במדגם לפי קבוצות נסועה: ${interval}.`),
      view.lastChild,
    );
  }
  return view;
}

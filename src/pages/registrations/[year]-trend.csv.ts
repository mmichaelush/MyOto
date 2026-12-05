import { registrations, registrationYears } from '../../data/registrations';
import { resources } from '../../data/sources';
import { registrationMatchedMonths } from '../../domain/registrations';
import { csvBlob } from '../../ui/csv';

export function getStaticPaths() {
  return registrationYears.map((year) => ({
    params: { year: String(year) },
    props: { year },
  }));
}

export function GET({ props }: { props: { year: number } }) {
  const rows = registrationMatchedMonths(registrations.months, props.year);
  const csv = [
    [
      'month',
      'previous_month',
      'current_total',
      'previous_total',
      'change_percent',
      'source_with_model',
      'source_without_model',
      'with_model_revision',
      'without_model_revision',
      'snapshot_fetched_at',
      'population',
    ],
    ...rows.map((row) => [
      row.month,
      row.previousMonth,
      row.current,
      row.previous,
      row.change === null ? '' : Number((row.change * 100).toFixed(1)),
      resources.monthly.url,
      resources.monthlyNoModel.url,
      registrations.updatedAt.monthly,
      registrations.updatedAt.monthlyNoModel,
      registrations.fetchedAt,
      'רישומים חדשים בחודשים תואמים עם שתי ספירות מקור',
    ]),
  ];
  return new Response(csvBlob(csv), {
    headers: { 'Content-Type': 'text/csv; charset=utf-8' },
  });
}

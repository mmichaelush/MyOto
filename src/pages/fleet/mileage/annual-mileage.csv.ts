import {
  annualMileageByType,
  annualMileageSource,
  annualMileageYears,
} from '../../../data/cbs-annual-mileage';
import { csvBlob } from '../../../ui/csv';

export function GET() {
  const latestYear = annualMileageYears.at(-1);
  return new Response(
    csvBlob([
      [
        'vehicle_type',
        'calendar_year',
        'total_million_km_rounded',
        'average_thousand_km_per_vehicle_rounded',
        'published_total_change_percent_2025_vs_2024',
        'published_average_change_percent_2025_vs_2024',
        'source_tables',
        'source_methodology',
      ],
      ...annualMileageByType.flatMap(
        ({ type, averageThousandKm, totalMillionKm }) =>
          annualMileageYears.map((year, index) => [
            type,
            year,
            totalMillionKm[index],
            averageThousandKm[index],
            year === latestYear ? totalMillionKm[3] : '',
            year === latestYear ? averageThousandKm[3] : '',
            annualMileageSource.tables,
            annualMileageSource.methodology,
          ]),
      ),
    ]),
    { headers: { 'Content-Type': 'text/csv; charset=utf-8' } },
  );
}

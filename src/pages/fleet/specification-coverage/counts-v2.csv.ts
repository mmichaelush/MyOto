import {
  catalogCoverage,
  coverageSource,
} from '../../../data/specification-coverage';
import { coverageHeaderV2 } from '../../../domain/catalog-specification-coverage';
import { csvBlob } from '../../../ui/csv';

export function GET() {
  return new Response(
    csvBlob([
      coverageHeaderV2,
      ...catalogCoverage.groups.map((row) => [
        row.year,
        row.type,
        row.tuples,
        row.safetyKnown,
        row.safetyMissing,
        ...row.safetyLevels,
        row.automatic,
        row.nonAutomatic,
        row.transmissionMissing,
        row.fuelKnown,
        row.fuelUnknown,
        row.propulsionKnown,
        row.propulsionUnknown,
        row.driveKnown,
        row.driveUnknown,
        coverageSource.fetchedAt,
        coverageSource.updatedAt,
        coverageSource.url,
        coverageSource.countsUpdatedAt,
        coverageSource.countsUrl,
      ]),
    ]),
    { headers: { 'Content-Type': 'text/csv; charset=utf-8' } },
  );
}

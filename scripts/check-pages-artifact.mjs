import { opendir, readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';

const root = process.argv[2] ?? 'dist';
const staticExtensions = new Set([
  '.css',
  '.html',
  '.ico',
  '.jpg',
  '.js',
  '.png',
  '.svg',
  '.woff2',
  '.xml',
]);
const textExtensions = new Set([
  '.css',
  '.csv',
  '.html',
  '.js',
  '.json',
  '.svg',
  '.xml',
]);
const aggregatePath =
  /^(?:(?:compare-models|engine-changes|engines|fleet|models|tires|vehicle-catalogs)\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.json|electric\/counts(?:-with-metadata)?\.csv|registrations\/20\d\d(?:-trend)?\.csv)$/;
const annualMileageExport = 'fleet/mileage/annual-mileage.csv';
const annualMileageHeader = [
  'vehicle_type',
  'calendar_year',
  'total_million_km_rounded',
  'average_thousand_km_per_vehicle_rounded',
  'published_total_change_percent_2025_vs_2024',
  'published_average_change_percent_2025_vs_2024',
  'source_tables',
  'source_methodology',
]
  .map((name) => JSON.stringify(name))
  .join(',');
const specificationCoverageExport = 'fleet/specification-coverage/counts.csv';
const specificationCoverageExportV2 =
  'fleet/specification-coverage/counts-v2.csv';
const specificationCoverageHeader = [
  'production_year',
  'vehicle_type_code',
  'specification_tuples',
  'safety_known',
  'safety_missing',
  ...Array.from({ length: 9 }, (_, level) => `safety_level_${level}`),
  'transmission_automatic',
  'transmission_non_automatic_flag',
  'transmission_missing',
  'snapshot_fetched_at',
  'source_updated_at',
  'source_url',
  'catalog_counts_updated_at',
  'catalog_counts_source_url',
]
  .map((name) => JSON.stringify(name))
  .join(',');
const specificationCoverageHeaderV2 = [
  'production_year',
  'vehicle_type_code',
  'specification_tuples',
  'safety_known',
  'safety_missing',
  ...Array.from({ length: 9 }, (_, level) => `safety_level_${level}`),
  'transmission_automatic',
  'transmission_non_automatic_flag',
  'transmission_missing',
  'fuel_known',
  'fuel_unknown_or_missing',
  'propulsion_known',
  'propulsion_unknown_or_missing',
  'drive_known',
  'drive_unknown_or_missing',
  'snapshot_fetched_at',
  'source_updated_at',
  'source_url',
  'catalog_counts_updated_at',
  'catalog_counts_source_url',
]
  .map((name) => JSON.stringify(name))
  .join(',');
const metadataExport = 'electric/counts-with-metadata.csv';
const metadataHeader = [
  'מחוז',
  'נפה',
  'בעלות',
  'כמות',
  'מקור',
  'מזהה משאב',
  'עדכון מקור',
  'מועד משיכה',
  'אוכלוסייה',
  'היקף הפילוח',
  'סך החשמליים בצילום',
  'ספירה עם פילוח חסר בצילום',
  'מגבלת כיסוי',
]
  .map((name) => `"${name}"`)
  .join(',');
const modelShareExport = 'fleet/model-shares/counts.csv';
const modelShareHeader = [
  'סוג במקור',
  'קבוצה',
  'מזהה דגם',
  'שם',
  'פעילים',
  'מכנה במקור',
  'נתח כשבר',
  'מקור',
  'גרסת מקור',
  'צילום מצב',
  'שורות מקור שהוחרגו',
]
  .map((name) => JSON.stringify(name))
  .join(',');
const credential =
  /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----|\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{30,}|xox[baprs]-[A-Za-z0-9-]{15,}|(?:AKIA|ASIA)[A-Z0-9]{16}|sk-(?:proj-)?[A-Za-z0-9_-]{24,})\b|\bhttps?:\/\/[^\s:@/]+:[^\s@/]+@[^\s/]+/;
const identifier =
  /^(?:mispar[ _-]?(?:rechev|manoa|shilda)|shilda|vin(?:_normalized)?|plate(?:_number)?|license[ _-]?plate|engine[ _-]?(?:serial|number)|מספר רישוי|מספר שלדה|מספר מנוע)$/i;
const restrictedPath =
  /(?:^|\/)(?:\.[^/]*|raw(?:-data)?|snapshots?|archives?|private-data|research-data)(?:\/|$)/i;
const signature =
  /^(?:504b0304|504b0506|504b0708|1f8b08|377abcaf271c|526172211a07|50415231|53514c69746520666f726d6174203300|4d594f544f2d57415245484f5553452d3100)/;

function containsIdentifiers(value) {
  if (!value || typeof value !== 'object') return false;
  return Object.entries(value).some(
    ([key, child]) => identifier.test(key) || containsIdentifiers(child),
  );
}

let files = 0;
let bytes = 0;
async function walk(path = '') {
  for await (const entry of await opendir(join(root, path))) {
    const file = path + entry.name;
    if (restrictedPath.test(file))
      throw new Error('Restricted artifact path: ' + file);
    if (entry.isDirectory()) {
      await walk(file + '/');
      continue;
    }
    const ext = extname(file);
    if (
      !entry.isFile() ||
      !(
        file === modelShareExport ||
        staticExtensions.has(ext) ||
        aggregatePath.test(file) ||
        file === annualMileageExport ||
        file === specificationCoverageExport ||
        file === specificationCoverageExportV2 ||
        file === 'release.json'
      )
    ) {
      throw new Error('Unexpected artifact path or type: ' + file);
    }
    const contents = await readFile(join(root, file));
    files++;
    bytes += contents.length;
    if (signature.test(contents.subarray(0, 18).toString('hex'))) {
      throw new Error('Unexpected archive or database signature: ' + file);
    }
    if (!textExtensions.has(ext)) continue;
    const text = contents.toString('utf8');
    if (file === 'release.json') {
      const marker = JSON.parse(text);
      if (
        Object.keys(marker).length !== 1 ||
        !/^[a-f0-9]{40}$/.test(marker.revision)
      )
        throw new Error('Invalid public release marker.');
    }
    if (credential.test(text))
      throw new Error('Possible credential in artifact: ' + file);
    const csvHeader =
      ext === '.csv' ? text.replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0] : '';
    if (
      (ext === '.json' && containsIdentifiers(JSON.parse(text))) ||
      csvHeader
        .split(/[;,\t]/)
        .some((field) => identifier.test(field.trim().replace(/^"|"$/g, '')))
    ) {
      throw new Error('Vehicle identifier field in published data: ' + file);
    }
    if (file === annualMileageExport && csvHeader !== annualMileageHeader)
      throw new Error('Unexpected annual mileage aggregate columns.');
    if (
      (file === specificationCoverageExport &&
        csvHeader !== specificationCoverageHeader) ||
      (file === specificationCoverageExportV2 &&
        csvHeader !== specificationCoverageHeaderV2)
    )
      throw new Error('Unexpected specification coverage aggregate columns.');
    if (file === metadataExport && csvHeader !== metadataHeader)
      throw new Error('Unexpected electric aggregate metadata columns.');
    if (file === modelShareExport && csvHeader !== modelShareHeader)
      throw new Error('Unexpected model share aggregate columns.');
  }
}

await walk();
if (!files) throw new Error('No release files to inspect.');
console.log(JSON.stringify({ files, bytes, result: 'accepted' }));

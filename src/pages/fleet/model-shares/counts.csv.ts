import { modelShareCsvRows } from '../../../data/fleet-model-shares';
import { csvBlob } from '../../../ui/csv';

export function GET() {
  return new Response(csvBlob(modelShareCsvRows()));
}

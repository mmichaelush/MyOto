import type { Report } from '../domain/report';
import { parsePlate } from '../domain/plate';
import { CkanClient, RequestBudget } from './ckan';
import { resources } from './sources';

export function parseVin(input: string): string | undefined {
  const value = input.trim();
  return /^[A-HJ-NPR-Z0-9]{17}$/i.test(value) && !/^(.)\1+$/i.test(value)
    ? value.toUpperCase()
    : undefined;
}

export function verifiedVinClient(fetcher?: typeof fetch) {
  return CkanClient.forAuthoritativeResource(resources.private_cars_1, fetcher);
}

export type VinLookup =
  | { kind: 'match'; plate: string }
  | { kind: 'invalid' | 'unavailable' | 'ambiguous' | 'not-found' };

// Only the designated active source can re-establish the requested identity.
export function confirmsVin(report: Report, expectedVin: string): boolean {
  const reply = report.sources.private_cars_1;
  return (
    report.identity === 'private_cars_1' &&
    reply !== undefined &&
    !reply.issue &&
    reply.rows.length > 0 &&
    reply.rows.every(
      (row) =>
        String(row.mispar_rechev) === report.plate &&
        typeof row.misgeret === 'string' &&
        parseVin(row.misgeret) === expectedVin,
    )
  );
}

// Only this resource has been verified for an exact reverse lookup. Never
// treat a failed lookup here as a negative result for all Israeli vehicles.
export async function lookupVin(
  value: string,
  signal: AbortSignal,
  client: Pick<CkanClient, 'lookup'> = verifiedVinClient(),
): Promise<VinLookup> {
  const vin = parseVin(value);
  if (!vin) return { kind: 'invalid' };
  const reply = await client.lookup(
    resources.private_cars_1,
    { misgeret: vin },
    signal,
    0,
    new RequestBudget(2),
  );
  if (reply.issue) return { kind: 'unavailable' };
  const plates = new Set<string>();
  for (const row of reply.rows) {
    const raw = String(row.mispar_rechev ?? '');
    const plate = /^\d{7,8}$/.test(raw) && parsePlate(raw);
    if (row.misgeret !== vin || !plate) return { kind: 'unavailable' };
    plates.add(plate);
  }
  if (plates.size > 1) return { kind: 'ambiguous' };
  const [plate] = plates;
  return plate ? { kind: 'match', plate } : { kind: 'not-found' };
}

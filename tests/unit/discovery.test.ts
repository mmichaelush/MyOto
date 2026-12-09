import { expect, test, vi } from 'vitest';
import { CkanClient } from '../../src/data/ckan';
import {
  VehicleEngine,
  registrationRequestBudget,
  type DiscoveryPreview,
} from '../../src/data/engine';
import { resources } from '../../src/data/sources';
import type { Row } from '../../src/data/types';

const signal = () => new AbortController().signal;
// Small positive boundary values created for the mock, never loaded from
// a registration or equipment source. Every response is injected in-process.
const registrationValue = 1;
const registrationInput = String(registrationValue).padStart(4, '0');
const namespaceValue = 2;
const namespaceInput = String(namespaceValue).padStart(4, '0');

const reply = (resource_id: string | null, records: Row[]) =>
  Response.json({ success: true, result: { resource_id, records } });

test('starts enrichments for a confirmed identity without waiting for unrelated registries', async () => {
  const ids: string[] = [];
  let resolveCme!: (response: Response) => void;
  let resolveAnchors!: (response: Response) => void;
  let resolveArchive!: (response: Response) => void;
  const cme = new Promise<Response>((resolve) => {
    resolveCme = resolve;
  });
  const anchors = new Promise<Response>((resolve) => {
    resolveAnchors = resolve;
  });
  const archive = new Promise<Response>((resolve) => {
    resolveArchive = resolve;
  });
  const fetcher = vi.fn<typeof fetch>(async (input) => {
    const source = new URL(String(input)).searchParams.get('resource_id')!;
    ids.push(source);
    if (source === resources.cme.id) return cme;
    if (source === resources.anchors.id) return anchors;
    if (source === resources.offRoad_3.id) return archive;
    return reply(
      source,
      source === resources.private_cars_1.id
        ? [
            {
              mispar_rechev: registrationValue,
              tozeret_nm: 'רכב לדוגמה',
              sug_degem: 'P',
              tozeret_cd: 10,
              degem_cd: 20,
              shnat_yitzur: 2020,
            },
          ]
        : [],
    );
  });
  const update = vi.fn<(preview: DiscoveryPreview) => void>();
  const result = new VehicleEngine(new CkanClient(fetcher)).discover(
    registrationInput,
    signal(),
    update,
  );
  try {
    await vi.waitFor(() => expect(ids).toContain(resources.private_cars_1.id));
    expect(update).not.toHaveBeenCalled();
    resolveCme(reply(resources.cme.id, []));
    await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update.mock.calls[0][0]).toMatchObject({
      kind: 'registration',
      report: { identity: 'private_cars_1', complete: false },
    });
    await vi.waitFor(() => expect(ids).toContain(resources.modelDetails.id));
    await vi.waitFor(() => expect(ids).toContain(resources.anchors.id));
    resolveArchive(reply(resources.offRoad_3.id, []));
    resolveAnchors(
      reply(resources.anchors.id, [{ mispar_rechev: registrationValue }]),
    );
    const { reports } = await result;
    expect(reports[0].sources.anchors?.rows).toHaveLength(1);
    expect(reports[0].complete).toBe(true);
    expect(ids).toHaveLength(23);
  } finally {
    resolveCme(reply(resources.cme.id, []));
    resolveAnchors(reply(resources.anchors.id, []));
    resolveArchive(reply(resources.offRoad_3.id, []));
    await result;
  }
});

test.each([
  [true, false, 'found', 'empty'],
  [false, true, 'empty', 'found'],
  [true, true, 'found', 'found'],
  [false, false, 'empty', 'empty'],
] as const)(
  'keeps search namespaces separate (registration %s, equipment %s)',
  async (registration, equipment, regularCheck, equipmentCheck) => {
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const params = new URL(String(input)).searchParams;
      const source = params.get('resource_id');
      if (source === resources.private_cars_1.id && registration)
        return reply(source, [
          { mispar_rechev: namespaceValue, tozeret_nm: 'רכב א׳' },
        ]);
      if (source === resources.cme.id && equipment)
        return reply(source, [
          { mispar_tzama: namespaceValue, sug_tzama_nm: 'מחפר' },
        ]);
      return reply(source, []);
    });
    const result = await new VehicleEngine(new CkanClient(fetcher)).discover(
      namespaceInput,
      signal(),
    );
    expect(result.checks).toEqual({
      registration: regularCheck,
      equipment: equipmentCheck,
    });
    const [car, machine] = result.reports;
    expect(car.plate).toBe(namespaceInput);
    expect(machine.plate).toBe(namespaceInput);
    expect(car.fields.sug_tzama_nm).toBeUndefined();
    expect(machine.fields.tozeret_nm).toBeUndefined();
    expect(car.sources.cme).toBeUndefined();
    expect(machine.sources.private_cars_1).toBeUndefined();
    expect(
      fetcher.mock.calls.filter(([url]) =>
        String(url).includes(resources.cme.id),
      ),
    ).toHaveLength(1);
    expect(fetcher.mock.calls.length).toBeLessThanOrEqual(
      registrationRequestBudget,
    );
  },
);

test('keeps a failed namespace visible alongside the result from the other one', async () => {
  const fetcher = vi.fn<typeof fetch>(async (input) => {
    const source = new URL(String(input)).searchParams.get('resource_id');
    if (source === resources.cme.id)
      return new Response(null, {
        status: 503,
        headers: { 'Retry-After': '30' },
      });
    return reply(
      source,
      source === resources.private_cars_1.id
        ? [{ mispar_rechev: registrationValue }]
        : [],
    );
  });
  const result = await new VehicleEngine(new CkanClient(fetcher)).discover(
    registrationInput,
    signal(),
  );
  expect(result.checks).toEqual({
    registration: 'found',
    equipment: 'partial',
  });
  expect(result.reports[1].sources.cme?.httpStatus).toBe(503);
});

test('comparison fetches the full registration history and model enrichment', async () => {
  const fetcher = vi.fn<typeof fetch>(async (input) => {
    const id = new URL(String(input)).searchParams.get('resource_id');
    return reply(
      id,
      id === resources.private_cars_1.id
        ? [
            {
              mispar_rechev: registrationValue,
              tozeret_cd: 10,
              degem_cd: 20,
              sug_degem: 'P',
              shnat_yitzur: 2021,
            },
          ]
        : id === resources.recall.id
          ? [{ MISPAR_RECHEV: registrationValue, RECALL_ID: 90 }]
          : [],
    );
  });
  const report = await new VehicleEngine(new CkanClient(fetcher)).comparison(
    registrationInput,
    signal(),
  );
  expect(fetcher).toHaveBeenCalledTimes(23);
  expect(report.recalls).toHaveLength(1);
  for (const key of [
    'campaigns',
    'modelDetails',
    'modelCounts',
    'history_2',
    'disabledPermit',
    'anchors',
  ] as const)
    expect(report.sources[key]).toBeDefined();
  expect(report.sources.cme).toBeUndefined();
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Reply, Row } from '../../src/data/types';
import { buildReport } from '../../src/domain/report';
import { modelLinks } from '../../src/ui/model-link';

vi.mock('../../src/ui/dom', () => ({
  link: (label: string, href: string) => ({ label, href }),
}));

const exact = {
  sug_degem: 'P',
  tozeret_cd: 301,
  degem_cd: 146,
  shnat_yitzur: 2017,
  misgeret: 'synthetic-qa-model-link-a',
};
const incomplete = { ...exact, degem_cd: null };
const conflict = { ...exact, degem_cd: 147, shnat_yitzur: 2021 };
const reply = (rows: Row[], issue?: Reply['issue']): Reply => ({
  rows,
  issue,
  fetchedAt: '2026-11-01T00:00:00Z',
  durationMs: 1,
});
const report = (rows: Row[], issue?: Reply['issue']) =>
  buildReport(
    '10000000',
    'registration',
    {
      private_cars_1: reply(rows, issue),
    },
    true,
  );
const index = { 'P/301/146/2017': 'maker/model/2017/' };
const abort = new AbortController().signal;

afterEach(() => vi.unstubAllGlobals());

describe('vehicle report model/year link', () => {
  it.each(
    [
      [exact],
      [
        exact,
        {
          ...exact,
          tozeret_cd: '0301',
          degem_cd: '0146',
          shnat_yitzur: '2017',
        },
      ],
    ].map((rows) => [rows]),
  )('uses the exact normalized tuple', async (rows) => {
    const fetch = vi
      .fn()
      .mockResolvedValue({ ok: true, json: async () => index });
    vi.stubGlobal('fetch', fetch);
    await expect(modelLinks(report(rows), abort)).resolves.toEqual({
      catalog: { label: 'לדף דגם ושנתון', href: '/models/maker/model/2017/' },
      compare: {
        label: 'השוואת הדגם והשנתון לדגם נוסף',
        href: '/compare-models/?a=maker%2Fmodel%2F2017',
        rel: 'noreferrer',
      },
    });
    expect(fetch).toHaveBeenCalledExactlyOnceWith('/models/lookup/3.json', {
      signal: abort,
    });
  });
  it('rejects a catalog value outside the model-year route', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          'P/301/146/2017': 'maker/model/2017/?vin=example',
        }),
      }),
    );
    await expect(modelLinks(report([exact]), abort)).resolves.toBeUndefined();
  });

  it.each([
    ['conflicting tuples', [exact, conflict]],
    ['conflicting tuples reversed', [conflict, exact]],
    ['incomplete duplicate', [exact, incomplete]],
    ['incomplete duplicate reversed', [incomplete, exact]],
    [
      'separated identity',
      [exact, { ...exact, misgeret: 'synthetic-qa-model-link-b' }],
    ],
    ['unverified identity', [exact, { ...exact, misgeret: null }]],
    ['missing model code', [{ ...exact, degem_cd: 9999 }]],
    ['no rows', []],
  ] satisfies [string, Row[]][])('does not look up %s', async (_, rows) => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    await expect(modelLinks(report(rows), abort)).resolves.toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('does not trust an identity-source partial response', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    await expect(
      modelLinks(report([exact], 'incomplete'), abort),
    ).resolves.toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('does not turn a cross-source conflict into a model link', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const merged = buildReport(
      '10000000',
      'registration',
      {
        private_cars_1: reply([exact]),
        personalImport: reply([
          { ...conflict, misgeret: null, shilda: conflict.misgeret },
        ]),
      },
      true,
    );
    expect(merged.fields.degem_cd.conflicting).toBe(true);
    await expect(modelLinks(merged, abort)).resolves.toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
  });
  it('retains a non-native chassis alias without combining catalog evidence', () => {
    const merged = buildReport(
      'local-model-link',
      'registration',
      {
        private_cars_1: reply([exact]),
        personalImport: reply([conflict]),
      },
      true,
    );
    expect(merged.sources.personalImport?.rows).toEqual([conflict]);
    expect(merged.fields.degem_cd.chosen.value).toBe(exact.degem_cd);
    expect(merged.fields.degem_cd.conflicting).toBe(false);
    expect(merged.separated).toContain('personalImport');
  });
});

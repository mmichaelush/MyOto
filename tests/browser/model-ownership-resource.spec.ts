import { expect, test } from '@playwright/test';
import { resources } from '../../src/data/sources';
import { installOfflineRegistry } from './fixtures/offline-registry';

type FrameFault = 'nonempty' | 'nonboolean' | 'missing-estimate' | 'estimated';
type Scenario =
  | { phase: 'count' | 'records'; fault: 'missing' | 'different' }
  | { phase: 'frame'; fault: FrameFault }
  | { phase: 'empty' | 'valid' | 'pooled' };

const scenarios: [string, Scenario][] = [
  ...(['count', 'records'] as const).flatMap((phase) =>
    (['missing', 'different'] as const).map(
      (fault) =>
        [
          `ownership sampler rejects ${fault} resource identity in ${phase}`,
          { phase, fault },
        ] as [string, Scenario],
    ),
  ),
  [
    'matched empty ownership source remains a small sample, not an error',
    { phase: 'empty' },
  ],
  ...(['nonempty', 'nonboolean', 'missing-estimate', 'estimated'] as const).map(
    (fault) =>
      [
        `ownership sampler rejects a ${fault} count frame`,
        { phase: 'frame', fault },
      ] as [string, Scenario],
  ),
  [
    'explicitly exact empty count frame preserves a valid sample',
    { phase: 'valid' },
  ],
  [
    'ownership sampler pools a small residual without exposing either label',
    { phase: 'pooled' },
  ],
];

for (const [title, scenario] of scenarios) {
  test(title, async ({ browser, baseURL }) => {
    if (!baseURL) throw new Error('Expected a local preview URL.');
    const context = await browser.newContext({
      baseURL,
      serviceWorkers: 'block',
    });
    const expectedRequests =
      scenario.phase === 'records' ||
      scenario.phase === 'valid' ||
      scenario.phase === 'pooled'
        ? ['count', 'records']
        : ['count'];
    const seen: string[] = [];
    let variant: [string, string, string, string] | undefined;
    let makes: number[] = [];
    const resource = resources.private_cars_1.id;
    const guard = await installOfflineRegistry(context, {
      appOrigin: new URL(baseURL).origin,
      registry: new Map([
        [
          resource,
          (query) => {
            if (!variant)
              throw new Error(
                'Ownership requested before selecting a synthetic variant',
              );
            const [type, make, model, year] = variant;
            const isCount = query.get('limit') === '0';
            const phase = isCount ? 'count' : 'records';
            const expected = {
              resource_id: resource,
              fields: isCount
                ? 'mispar_rechev'
                : 'mispar_rechev,sug_degem,tozeret_cd,degem_cd,shnat_yitzur,baalut,tzeva_rechev',
              limit: isCount ? '0' : '20',
              offset: '0',
              sort: 'mispar_rechev asc,_id asc',
              include_total: String(isCount),
              filters: JSON.stringify({
                kinuy_mishari: 'LANCER',
                shnat_yitzur: 2010,
                tozeret_cd: makes,
              }),
              ...(isCount && { total_estimation_threshold: '1000000' }),
            };
            expect([...query.entries()]).toHaveLength(
              Object.keys(expected).length,
            );
            for (const [key, value] of Object.entries(expected))
              expect(query.getAll(key)).toEqual([value]);
            expect(phase).toBe(expectedRequests[seen.length]);
            seen.push(phase);
            const frame =
              isCount && scenario.phase === 'frame'
                ? scenario.fault
                : undefined;
            return {
              ...(scenario.phase === phase && {
                fault:
                  scenario.fault === 'different'
                    ? ('wrong-resource' as const)
                    : ('missing-resource' as const),
              }),
              total: scenario.phase === 'empty' ? 0 : 20,
              total_was_estimated:
                frame === 'nonboolean'
                  ? (0 as const)
                  : frame === 'missing-estimate'
                    ? undefined
                    : frame === 'estimated',
              records: isCount
                ? frame === 'nonempty'
                  ? [{ _id: 1 }]
                  : []
                : Array.from({ length: 20 }, (_, index) => ({
                    mispar_rechev: String(index + 1).padStart(4, '0'),
                    sug_degem: type,
                    tozeret_cd: Number(make),
                    degem_cd: Number(model),
                    shnat_yitzur: Number(year),
                    baalut:
                      scenario.phase === 'pooled' && index === 19
                        ? 'בעלות סינתטית נדירה'
                        : index < (scenario.phase === 'pooled' ? 14 : 15)
                          ? 'בעלות סינתטית א׳'
                          : 'בעלות סינתטית ב׳',
                  })),
            };
          },
        ],
      ]),
    });
    const page = await context.newPage();
    try {
      await page.goto('/MyOto/models/mitsubishi/lancer/');
      const form = page.locator('.ownership-sample-form');
      const select = form.getByLabel('שנתון למדגם');
      await select.selectOption('2010');
      const fixtureCodes: string[] = JSON.parse(
        (await select.locator('option:checked').getAttribute('data-codes'))!,
      );
      const fragments = fixtureCodes[0].split('/');
      if (fragments.length !== 4)
        throw new Error('Invalid catalog fixture variant');
      variant = [fragments[0], fragments[1], fragments[2], fragments[3]];
      makes = [
        ...new Set(fixtureCodes.map((code) => Number(code.split('/')[1]))),
      ];
      await form.getByRole('button', { name: 'בדיקת מדגם עדכני' }).click();
      const status = form.getByRole('status');
      const output = form.locator('[data-sample-output]');
      if (scenario.phase === 'valid' || scenario.phase === 'pooled') {
        await expect(status).toHaveText(
          'שנתון 2010 · מדגם של 20 כלי רכב פעילים ממאגר הרישוי, לא מכלל הצי',
        );
        await expect(
          output.getByRole('meter', { name: 'בעלות סינתטית א׳ מתוך 20' }),
        ).toHaveAttribute('value', scenario.phase === 'valid' ? '15' : '14');
        await expect(
          output.getByRole('meter', {
            name:
              scenario.phase === 'valid'
                ? 'בעלות סינתטית ב׳ מתוך 20'
                : 'קטגוריות שאוחדו מתוך 20',
          }),
        ).toHaveAttribute('value', scenario.phase === 'valid' ? '5' : '6');
        if (scenario.phase === 'pooled') {
          await expect(output.getByText('בעלות סינתטית ב׳')).toHaveCount(0);
          await expect(output.getByText('בעלות סינתטית נדירה')).toHaveCount(0);
        }
      } else {
        await expect(status).toHaveText(
          scenario.phase === 'empty'
            ? 'נמצאו פחות מ־20 רשומות תואמות. המדגם קטן מדי להצגת אחוזים.'
            : 'מדגם הבעלות אינו זמין כרגע. אפשר לנסות שוב.',
        );
        await expect(output).toBeEmpty();
      }
      expect(seen).toEqual(expectedRequests);
      guard.assertNoUnexpectedTraffic();
    } finally {
      await context.close();
    }
  });
}

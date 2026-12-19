import { expect, test } from '@playwright/test';
import { identityReportFixtures } from './fixtures/identity-report';
import { installOfflineRegistry } from './fixtures/offline-registry';

test.use({ serviceWorkers: 'block' });

test('passes only catalog and cost context from the buyer checklist', async ({
  page,
  context,
  baseURL,
}) => {
  if (!baseURL) throw new Error('Expected a local preview URL.');
  const selector = '0062';
  const guard = await installOfflineRegistry(context, {
    appOrigin: new URL(baseURL).origin,
    allowInitialBlankPage: true,
    registry: identityReportFixtures({
      selector,
      registration: [
        {
          misgeret: 'synthetic-buyer-journey',
          sug_degem: 'P',
          tozeret_cd: 301,
          degem_cd: 146,
          shnat_yitzur: 2017,
          sug_delek_nm: 'חשמל',
        },
      ],
    }),
  });
  await page.route('**/MyOto/models/lookup/3.json', (route) =>
    route.fulfill({ json: { 'P/301/146/2017': 'kia/picanto/2017/' } }),
  );
  const reportUrl = `/MyOto/?search=${selector}&type=registration`;
  await page.goto(reportUrl);
  const buyer = page.locator('#buyer-checks');
  await buyer.locator('summary').click();
  const compare = buyer.getByRole('link', {
    name: 'השוואת הדגם והשנתון לדגם נוסף',
  });
  await expect(compare).toHaveAttribute(
    'href',
    '/MyOto/compare-models/?a=kia%2Fpicanto%2F2017',
  );
  await expect(compare).toHaveAttribute('rel', 'noreferrer');
  await compare.click();
  const first = page.locator('#compare-models fieldset').first();
  await expect(first.locator('[name="model"]')).toHaveValue('kia/picanto');
  await expect(first.locator('[name="year"]')).toHaveValue('2017');
  expect(await page.evaluate(() => document.referrer)).toBe('');
  await page.goto(reportUrl);
  await buyer.locator('summary').click();
  const calculator = buyer.getByRole('link', { name: 'חישוב עלות שנתית' });
  await expect(calculator).toHaveAttribute(
    'href',
    baseURL + '/MyOto/vehicle-cost/?unit=electric',
  );
  await calculator.click();
  await expect(page.locator('[data-value-key="a-unit"]')).toHaveValue(
    'electric',
  );
  await expect(page.locator('[data-value-key="a-licensing"]')).toHaveValue('');
  guard.assertNoUnexpectedTraffic();
});

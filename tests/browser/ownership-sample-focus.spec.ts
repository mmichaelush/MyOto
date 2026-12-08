import { expect, test, type Page } from '@playwright/test';
import { resources } from '../../src/data/sources';

async function setup(page: Page) {
  let requests = 0;
  let pending: ((resourceId: string) => void) | undefined;
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === '127.0.0.1') return route.continue();
    if (
      url.hostname !== 'data.gov.il' ||
      url.pathname !== '/api/3/action/datastore_search'
    ) {
      return route.abort();
    }
    requests++;
    const resourceId = await new Promise<string>((resolve) => {
      pending = resolve;
    });
    return route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: {
        success: true,
        result: {
          resource_id: resourceId,
          records: [],
          total: 0,
          total_was_estimated: false,
        },
      },
    });
  });
  await page.goto('/MyOto/models/mitsubishi/lancer/');
  const form = page.locator('.ownership-sample-form');
  const year = form.getByRole('combobox');
  const button = form.getByRole('button');
  const status = form.getByRole('status');
  await year.selectOption('2010');
  await year.focus();
  await page.keyboard.press('Tab');
  await expect(button).toBeFocused();
  return {
    button,
    year,
    status,
    requests: () => requests,
    respond: (resourceId: string) => {
      const resolve = pending;
      pending = undefined;
      if (!resolve) throw new Error('Missing intercepted ownership request');
      resolve(resourceId);
    },
  };
}

test('keeps keyboard focus for retry, without starting duplicate ownership requests', async ({
  page,
}) => {
  const { button, status, requests, respond } = await setup(page);
  await page.keyboard.press('Enter');
  await expect.poll(requests).toBe(1);
  await expect(button).toBeFocused();
  await expect(button).toHaveAttribute('aria-disabled', 'true');

  // Exercise both keyboard activation and a direct form submit while pending.
  await page.keyboard.press('Enter');
  await button.evaluate((element: HTMLButtonElement) => {
    element.form?.requestSubmit();
  });

  respond(resources.history_1.id);
  await expect(status).toContainText('אפשר לנסות שוב');
  await expect(button).toBeFocused();
  await expect(button).toBeEnabled();
  expect(requests()).toBe(1);

  await page.keyboard.press('Enter');
  await expect.poll(requests).toBe(2);
  respond(resources.private_cars_1.id);
  await expect(status).toContainText('המדגם קטן מדי');
  await expect(button).toBeFocused();
  await expect(button).toBeEnabled();
});

test('leaves focus where the user moved it during an ownership request', async ({
  page,
}) => {
  const { button, year, status, requests, respond } = await setup(page);
  await page.keyboard.press('Enter');
  await expect.poll(requests).toBe(1);
  await page.keyboard.press('Shift+Tab');
  await expect(year).toBeFocused();
  respond(resources.history_1.id);
  await expect(status).toContainText('אפשר לנסות שוב');
  await expect(year).toBeFocused();
  await expect(button).toBeEnabled();
});

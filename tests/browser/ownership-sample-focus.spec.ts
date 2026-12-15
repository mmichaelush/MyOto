import { expect, test, type Page } from '@playwright/test';
import { resources } from '../../src/data/sources';

async function setup(page: Page) {
  let requests = 0;
  const pending = new Map<number, (resourceId: string) => void>();
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === '127.0.0.1') return route.continue();
    if (
      url.hostname !== 'data.gov.il' ||
      url.pathname !== '/api/3/action/datastore_search'
    ) {
      return route.abort();
    }
    const number = ++requests;
    const resourceId = await new Promise<string>((resolve) => {
      pending.set(number, resolve);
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
    respond: (number: number, resourceId: string) => {
      const resolve = pending.get(number);
      if (!resolve) throw new Error('Missing intercepted ownership request');
      pending.delete(number);
      resolve(resourceId);
    },
  };
}

test('keeps keyboard focus for retry and blocks duplicate ownership requests', async ({
  page,
}) => {
  const { button, status, requests, respond } = await setup(page);
  await page.keyboard.press('Enter');
  await expect.poll(requests).toBe(1);
  await expect(button).toBeFocused();
  await expect(button).toHaveAttribute('aria-disabled', 'true');

  await page.keyboard.press('Enter');
  await button.evaluate((element: HTMLButtonElement) => {
    element.form?.requestSubmit();
  });

  respond(1, resources.history_1.id);
  await expect(status).toContainText('אפשר לנסות שוב');
  await expect(button).toBeFocused();
  await expect(button).toBeEnabled();
  expect(requests()).toBe(1);

  await page.keyboard.press('Enter');
  await expect.poll(requests).toBe(2);
  respond(2, resources.private_cars_1.id);
  await expect(status).toContainText('המדגם קטן מדי');
  await expect(button).toBeFocused();
  await expect(button).toBeEnabled();
});

test('keeps focus where the user moved it during an ownership request', async ({
  page,
}) => {
  const { button, year, status, requests, respond } = await setup(page);
  await page.keyboard.press('Enter');
  await expect.poll(requests).toBe(1);
  await page.keyboard.press('Shift+Tab');
  await expect(year).toBeFocused();
  respond(1, resources.history_1.id);
  await expect(status).toContainText('אפשר לנסות שוב');
  await expect(year).toBeFocused();
  await expect(button).toBeEnabled();
});

test('keeps the replacement request active after a year change aborts the previous request', async ({
  page,
}) => {
  const { button, year, status, requests, respond } = await setup(page);
  await page.keyboard.press('Enter');
  await expect.poll(requests).toBe(1);

  // Start the replacement before the rejected fetch can finish its cleanup.
  await year.evaluate((element: HTMLSelectElement) => {
    element.value = '2011';
    element.dispatchEvent(new Event('change', { bubbles: true }));
    element.form?.requestSubmit();
  });
  await expect.poll(requests).toBe(2);
  respond(1, resources.history_1.id);

  await expect(button).toBeFocused();
  await expect(button).toHaveAttribute('aria-disabled', 'true');
  await expect(status).toContainText('אוסף מדגם');
  await page.keyboard.press('Enter');

  respond(2, resources.private_cars_1.id);
  await expect(status).toContainText('המדגם קטן מדי');
  await expect(button).toBeEnabled();
  expect(requests()).toBe(2);
});

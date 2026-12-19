import { expect } from '@playwright/test';

export async function expectReportMileage(report, { identity, reading }) {
  const value = new Intl.NumberFormat('he-IL').format(reading);
  const plateOnly = identity === 'plate-only';
  const history = report.locator('[data-section-id="odometer-history"]');
  const row = history.getByRole('row').filter({
    has: history.page().getByRole('cell', { name: value, exact: true }),
  });
  await expect(row.getByRole('cell').nth(1)).toHaveText(
    plateOnly ? 'לפי לוחית בלבד, לא אומת' : 'התאמת מספר מנוע',
    { timeout: 35000 },
  );

  const summary = report.locator(
    '.report-metrics [data-field="kilometer_test_aharon"]',
  );
  if (plateOnly) {
    await expect(summary).toHaveCount(0);
  } else {
    await expect(summary.locator('dd > bdi')).toHaveText(`${value} ק״מ`);
    await expect(summary.locator('dt')).toHaveText('קריאת נסועה אחרונה');
  }
}

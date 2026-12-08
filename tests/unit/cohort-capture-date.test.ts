import { describe, expect, it } from 'vitest';
import { cohortCaptureDate } from '../../src/domain/cohort-capture-date';

describe('stored cohort capture date', () => {
  it('uses the exact capture timestamp and displays the date in Israel', () => {
    const value = '2026-11-24T23:26:17.718Z';
    expect(cohortCaptureDate(value)).toEqual({
      datetime: value,
      text: '25 בנובמבר 2026',
    });
    expect(cohortCaptureDate('2026-11-24T19:26:17Z')?.text).toBe(
      '24 בנובמבר 2026',
    );
  });

  it.each([
    undefined,
    null,
    '',
    '2026-11-24',
    '2026-11-24T19:26:60Z',
    '2026-02-29T19:26:17.000Z',
    '2026-11-24T24:00:00Z',
    '2026-11-24T19:26:17',
    '2026-11-24T19:26:17.718Z\n',
  ])('rejects missing or invalid capture value %s', (value) => {
    expect(cohortCaptureDate(value)).toBeUndefined();
  });
});

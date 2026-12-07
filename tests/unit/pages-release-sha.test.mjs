import { describe, expect, it } from 'vitest';
import { checkApprovedPagesRevision } from '../../scripts/check-pages-release-sha.mjs';

const approved = '0123456789abcdef0123456789abcdef01234567';
const other = 'abcdefabcdefabcdefabcdefabcdefabcdefabcd';

describe('manual Pages release revision', () => {
  it('accepts a full reviewed SHA matching the event and actual checkout', () => {
    expect(() =>
      checkApprovedPagesRevision(approved, approved, approved),
    ).not.toThrow();
  });

  it.each([
    undefined,
    '',
    approved.slice(0, 7),
    approved.toUpperCase(),
    ` ${approved}`,
    `${approved}\n`,
  ])('requires an exact full lowercase SHA (input %j)', (input) => {
    expect(() => checkApprovedPagesRevision(input, approved, approved)).toThrow(
      'Enter the full reviewed commit SHA',
    );
  });

  it.each([
    [other, approved],
    [approved, other],
    [other, other],
    [undefined, approved],
  ])(
    'fails closed when event or checkout is different (%j, %j)',
    (event, checkout) => {
      expect(() =>
        checkApprovedPagesRevision(approved, event, checkout),
      ).toThrow('The approved commit does not match the workflow checkout');
    },
  );
});

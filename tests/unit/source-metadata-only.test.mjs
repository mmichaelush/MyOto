import assert from 'node:assert/strict';
import { test } from 'vitest';
import { auditRegistry } from '../../scripts/audit-resource-registry.mjs';
import { registry } from '../../scripts/source-audit-client.mjs';

const key = 'makers';
const { id, url } = registry[key];
const packageId = 'synthetic-package';
const fields = [
  { id: '_id', type: 'int' },
  { id: 'tozeret_cd', type: 'numeric' },
  { id: 'tozeret_nm', type: 'text' },
];

for (const [label, response, expected] of [
  ['explicitly empty', { records: [] }, undefined],
  ['missing', {}, 'invalid-envelope'],
  ['null', { records: null }, 'invalid-envelope'],
  ['object', { records: { _id: 0 } }, 'invalid-envelope'],
  [
    'nonempty',
    { records: [{ _id: 0, tozeret_nm: 'synthetic-row-sentinel' }] },
    'unexpected-records',
  ],
]) {
  test(`zero-limit audit: ${label}`, async () => {
    const calls = [];
    const reports = [];
    const responses = {
      resource_show: { id, package_id: packageId },
      package_show: {
        id: packageId,
        name: new URL(url).pathname.split('/').at(-2),
        resources: [{ id }],
      },
      datastore_search: { resource_id: id, fields, ...response },
    };
    const exit = await auditRegistry({
      keys: [key],
      client: {
        async probe(action, params) {
          calls.push([action, params]);
          return {
            outcome: 'ok',
            status: 200,
            cors: true,
            attempts: 1,
            result: responses[action],
          };
        },
      },
      emit: (report) => reports.push(report),
    });

    assert.deepEqual(calls, [
      ['resource_show', { id }],
      ['package_show', { id: packageId }],
      [
        'datastore_search',
        { resource_id: id, limit: '0', include_total: 'false' },
      ],
    ]);
    assert.equal(reports.length, 1);
    const [report] = reports;
    const status = expected ? 'partial' : 'ok';
    assert.equal(exit, expected ? 1 : 0);
    assert.equal(report.status, status);
    assert.equal(report.fieldContract.status, status);
    assert.equal(report.fieldContract.zeroLimitRows, expected);
    assert.equal(report.metadata.membership, 'verified');
    assert.equal(report.metadata.status, 'ok');
    assert.equal(report.values.status, 'not-checked');
    assert.doesNotMatch(JSON.stringify(report), /synthetic-row-sentinel/);
  });
}

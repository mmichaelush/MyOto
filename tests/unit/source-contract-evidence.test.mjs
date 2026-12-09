import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import { buildSourceEvidence } from '../../scripts/check-source-contract-evidence.mjs';

const registry = readFileSync(
  new URL('../../src/data/resources.json', import.meta.url),
);
const original = JSON.parse(
  readFileSync(
    new URL(
      '../../docs/research/source-contract-evidence.json',
      import.meta.url,
    ),
    'utf8',
  ),
);
const records = (report) =>
  new Map(report.bySource.map((entry) => [entry.name, entry]));

test('reconciles the exact pinned 30-resource checkpoint without upgrading historical evidence', () => {
  const report = buildSourceEvidence(registry, original);
  assert.equal(report.bySource.length, 30);
  assert.deepEqual(report.totals.canonicalMembership, {
    'verified-at-checkpoint': 17,
    'interrupted-unresolved': 6,
    'not-verified-at-checkpoint': 7,
  });
  assert.deepEqual(report.totals.minimalSchema, {
    'verified-at-checkpoint': 16,
    'interrupted-unresolved': 4,
    'not-verified-at-checkpoint': 10,
  });
  assert.equal(report.totals.bothVerifiedAtCheckpoint, 12);
  assert.equal(report.historical.metadataAndSchemaCount, 30);
  assert.equal(report.historical.exactKeyOperabilityCount, 24);
  assert.equal(report.historical.packageAssociationWasExact, false);
  assert.ok(report.notProvenByThisReport.includes('redistribution-rights'));
});

test('separates membership-only, schema-only, and interrupted checks', () => {
  const bySource = records(buildSourceEvidence(registry, original));
  assert.equal(
    bySource.get('disabledPermit').canonicalMembership,
    'interrupted-unresolved',
  );
  assert.equal(
    bySource.get('disabledPermit').minimalSchema,
    'verified-at-checkpoint',
  );
  assert.equal(
    bySource.get('anchors').canonicalMembership,
    'verified-at-checkpoint',
  );
  assert.equal(bySource.get('anchors').minimalSchema, 'interrupted-unresolved');
  assert.equal(
    bySource.get('campaigns').canonicalMembership,
    'interrupted-unresolved',
  );
  assert.equal(
    bySource.get('campaigns').minimalSchema,
    'interrupted-unresolved',
  );
});

test('rejects registry byte drift even with the same resource count and identities', () => {
  assert.throws(
    () =>
      buildSourceEvidence(
        Buffer.concat([registry, Buffer.from(' ')]),
        original,
      ),
    /Registry changed/,
  );
});

test('rejects unknown keys, double evidence and count mismatch independently', () => {
  const bad = structuredClone(original);
  bad.canonicalMembership.verified[0] = 'unknown-source';
  assert.throws(
    () => buildSourceEvidence(registry, bad),
    /Unknown registry source/,
  );
  const double = structuredClone(original);
  double.minimalSchema.interrupted.push(double.minimalSchema.verified[0]);
  assert.throws(
    () => buildSourceEvidence(registry, double),
    /Duplicate or inconsistent/,
  );
  const count = structuredClone(original);
  count.checkpoint.canonicalMembershipCount++;
  assert.throws(
    () => buildSourceEvidence(registry, count),
    /Checkpoint count mismatch/,
  );
});

test('even a pinned manifest cannot attach a conflicting official resource URL', () => {
  const changed = JSON.parse(registry);
  changed.private_cars_1.url = changed.private_cars_2.url;
  const bytes = Buffer.from(JSON.stringify(changed));
  const ledger = structuredClone(original);
  ledger.registry.gitBlobSha = createHash('sha1')
    .update(`blob ${bytes.length}\0`)
    .update(bytes)
    .digest('hex');
  assert.throws(
    () => buildSourceEvidence(bytes, ledger),
    /link does not match/,
  );
});

test('rejects impossible calendar days without changing checkpoint evidence', () => {
  for (const asOf of [
    '2026-00-00',
    '2026-13-01',
    '2026-02-30',
    '2023-02-29',
    '2026-04-31',
    '2026-12-00',
    '2026-12-08T00:00:00Z',
    null,
  ]) {
    const bad = structuredClone(original);
    bad.checkpoint.asOf = asOf;
    assert.throws(
      () => buildSourceEvidence(registry, bad),
      /Invalid checkpoint calendar date/,
    );
  }
});

test('uses UTC calendar roundtrip and accepts a valid leap day', () => {
  const leap = structuredClone(original);
  leap.checkpoint.asOf = '2024-02-29';
  const report = buildSourceEvidence(registry, leap);
  assert.equal(report.checkpoint.asOf, '2024-02-29');
  assert.deepEqual(
    report.totals,
    buildSourceEvidence(registry, original).totals,
  );
});

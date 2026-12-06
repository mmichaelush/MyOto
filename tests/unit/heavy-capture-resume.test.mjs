import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { captureEngineObservations } from '../../scripts/capture-engine-observations.mjs';
import {
  promoteCollection,
  readLatestComplete,
} from '../../scripts/collection-state.mjs';
import { runDurableCollection } from '../../scripts/run-durable-collection.mjs';
import resources from '../../src/data/resources.json' with { type: 'json' };

const id = resources.heavy.id;
const revision = '2026-12-05T00:00:00Z';
const fixture = [1, 2, 3].map((i) => ({
  _id: i,
  mispar_rechev: 1200 + i,
  mispar_shilda: 'ZZZFXTRABCDE9LKM' + i,
  mispar_manoa: 'TESTSERIAL' + i,
  tozeret_nm: 'Synthetic manufacturer',
  degem_nm: 'Synthetic model',
  degem_manoa: 'X123',
}));
let root, primary, backup, output, plan, checkpoint;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'myoto-heavy-fixture-'));
  primary = join(root, 'primary');
  backup = join(root, 'backup');
  await Promise.all([mkdir(primary), mkdir(backup)]);
  output = join(primary, 'fixture-output.json');
  plan = join(root, 'fixture-plan.json');
  checkpoint = join(primary, 'fixture-checkpoint.sqlite');
});
afterEach(async () => rm(root, { recursive: true, force: true }));

function writePlan(overrides = {}) {
  return writeFile(
    plan,
    JSON.stringify({
      fleet: 'heavy',
      primary,
      backup,
      checkpoint,
      requestLimit: 20,
      payloadLimit: 100000,
      ...overrides,
    }),
  );
}
function provider({
  fail = false,
  changed = false,
  schema = false,
  wrongId = false,
} = {}) {
  const attempts = [];
  const fetcher = async (url) => {
    expect(url.origin).toBe('https://data.gov.il');
    let result;
    if (url.pathname.endsWith('resource_show')) {
      result = {
        id,
        last_modified: changed ? '2026-12-06T00:00:00Z' : revision,
      };
    } else if (url.searchParams.get('limit') === '0') {
      result = {
        resource_id: id,
        total: fixture.length,
        total_was_estimated: false,
      };
    } else {
      const offset = Number(url.searchParams.get('offset'));
      const limit = Number(url.searchParams.get('limit'));
      attempts.push(offset);
      if (fail && offset >= 2) return new Response(null, { status: 503 });
      const records = fixture
        .slice(offset, offset + limit)
        .map((row) => ({ ...row }));
      if (schema) delete records[0].degem_nm;
      result = { resource_id: wrongId ? 'unexpected' : id, records };
    }
    return Response.json({ success: true, result });
  };
  return { fetcher, attempts };
}
const ready = async () => ({ ready: true, changes: { outcome: 'bootstrap' } });
function capture(fetcher, overrides = {}) {
  return captureEngineObservations({
    output,
    full: true,
    resume: plan,
    pageSize: 2,
    fetcher,
    inspectPlan: ready,
    wait: async () => {},
    ...overrides,
  });
}
test('heavy collector retains validated pages and request allowance across interruption', async () => {
  await writePlan();
  const failed = provider({ fail: true });
  await expect(capture(failed.fetcher)).rejects.toThrow('HTTP 503');
  expect(failed.attempts).toEqual([0, 2, 2, 2]);
  await expect(readFile(output)).rejects.toMatchObject({ code: 'ENOENT' });
  const changed = provider({ changed: true });
  await expect(capture(changed.fetcher)).rejects.toThrow(/different revision/i);
  expect(changed.attempts).toEqual([]);
  const resumed = provider();
  expect(await capture(resumed.fetcher)).toMatchObject({
    sampled: 3,
    verified: 3,
  });
  expect(resumed.attempts).toEqual([2]);
  const bytes = await readFile(output);
  const report = JSON.parse(await readFile(output + '.receipt.json', 'utf8'));
  expect(report.plaintextSha256).toBe(
    createHash('sha256').update(bytes).digest('hex'),
  );
  expect(report.receipt).toMatchObject({ complete: true, requests: 7 });
});
test('heavy collector rejects projection or resource identity changes and unchanged revisions skip pages', async () => {
  await writePlan();
  await expect(capture(provider({ schema: true }).fetcher)).rejects.toThrow(
    /unexpected rows/,
  );
  await expect(capture(provider({ wrongId: true }).fetcher)).rejects.toThrow(
    /identity/,
  );
  const unchanged = provider();
  await expect(
    capture(unchanged.fetcher, {
      inspectPlan: async () => ({
        ready: true,
        changes: { outcome: 'unchanged' },
      }),
    }),
  ).resolves.toEqual({ status: 'unchanged' });
  expect(unchanged.attempts).toEqual([]);
});
test('heavy request exhaustion survives process restarts', async () => {
  await writePlan({ requestLimit: 3 });
  await expect(capture(provider({ fail: true }).fetcher)).rejects.toThrow(
    /budget|limit|allowance/i,
  );
  const followup = provider();
  await expect(capture(followup.fetcher)).rejects.toThrow(
    /budget|limit|allowance/i,
  );
  expect(followup.attempts).toEqual([]);
});
async function fixtureCrypt(args, passphrase) {
  const bytes = await readFile(args.at(-1));
  const key = createHash('sha256').update(passphrase).digest();
  const outputPath = args[args.indexOf('--output') + 1];
  if (args.includes('--decrypt')) {
    const decipher = createDecipheriv(
      'aes-256-gcm',
      key,
      bytes.subarray(0, 12),
    );
    decipher.setAuthTag(bytes.subarray(12, 28));
    await writeFile(
      outputPath,
      Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]),
      { flag: 'wx' },
    );
  } else {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, nonce);
    const encrypted = Buffer.concat([cipher.update(bytes), cipher.final()]);
    await writeFile(
      outputPath,
      Buffer.concat([nonce, cipher.getAuthTag(), encrypted]),
      { flag: 'wx' },
    );
  }
}
const testPromotion = (options) =>
  promoteCollection({
    ...options,
    device: async (path) =>
      path === primary ? 'fixture-primary' : 'fixture-backup',
    capacity: async () => ({
      volumeBytes: 100000000,
      availableBytes: 99999999,
    }),
  });
const durable = (overrides = {}) => ({
  fleet: 'heavy',
  planPath: plan,
  passphrase: randomBytes(24).toString('hex'),
  captureHeavy: (options) => capture(provider().fetcher, options),
  promote: testPromotion,
  ...overrides,
});

test('promotes encrypted fixture only after a format-verified independent restore', async () => {
  await writePlan({ checkpointPerGeneration: true });
  const options = durable({ crypt: fixtureCrypt });
  const result = await runDurableCollection(options);
  expect(result.status).toBe('complete');
  expect((await readLatestComplete(primary)).id).toBe(result.manifest);
  const followup = provider();
  const unchanged = await runDurableCollection({
    ...options,
    captureHeavy: (options) =>
      capture(followup.fetcher, {
        ...options,
        inspectPlan: async () => ({
          ready: true,
          changes: { outcome: 'unchanged' },
        }),
      }),
  });
  expect(unchanged.status).toBe('unchanged');
  expect(followup.attempts).toEqual([]);
  await expect(
    runDurableCollection({
      ...options,
      captureHeavy: (options) =>
        capture(provider({ changed: true }).fetcher, options),
      async crypt(args, passphrase) {
        if (args.includes('--decrypt'))
          throw new Error('Broken fixture restore');
        return fixtureCrypt(args, passphrase);
      },
    }),
  ).rejects.toThrow(/Broken fixture restore/);
  expect((await readLatestComplete(primary)).id).toBe(result.manifest);
});

test.skipIf(process.env.MYOTO_TEST_GPG !== '1')(
  'verifies a real GPG independent backup for synthetic heavy JSON before promotion',
  async () => {
    await writePlan({ checkpointPerGeneration: true });
    const result = await runDurableCollection(durable());
    expect(result.status).toBe('complete');
    expect((await readLatestComplete(primary)).id).toBe(result.manifest);
  },
);

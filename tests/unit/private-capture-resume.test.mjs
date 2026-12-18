import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
  promoteCollection,
  readLatestComplete,
} from '../../scripts/collection-state.mjs';
import { capturePrivateHistory } from '../../scripts/capture-private-history.mjs';
import { privateSources } from '../../scripts/private-capture-session.mjs';

let root;
let primary;
let backup;
let checkpoint;
let file;
let plan;
const revision = '2026-12-05T00:00:00Z';
const resources = Object.entries(privateSources);
const registryRows = [1, 2, 3].map((index) => ({
  _id: index,
  mispar_rechev: 1200 + index,
  misgeret: 'ZZZFXTRABCDE9LKM' + index,
  moed_aliya_lakvish: '2024-03',
  tozeret_nm: 'Fixture manufacturer',
  kinuy_mishari: 'Fixture model',
  degem_manoa: 'X123',
  mivchan_acharon_dt: '2026-01-01',
}));
const historyRows = [1, 2, 3].map((index) => ({
  _id: index,
  mispar_rechev: 1200 + index,
  rishum_rishon_dt: '2024-03',
  mispar_manoa: 'TESTSERIAL' + index,
  kilometer_test_aharon: index * 1000,
}));

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'myoto-private-adapter-fixture-'));
  primary = join(root, 'primary');
  backup = join(root, 'backup');
  await Promise.all([mkdir(primary), mkdir(backup)]);
  checkpoint = join(primary, 'fixture-checkpoint.sqlite');
  file = join(primary, 'fixture-export.sqlite');
  plan = join(root, 'fixture-plan.json');
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function writePlan(requestLimit = 50, overrides = {}) {
  await writeFile(
    plan,
    JSON.stringify({
      primary,
      backup,
      checkpoint,
      requestLimit,
      bootstrapRequestLimit: 50,
      payloadLimit: 100000,
      ...overrides,
    }),
  );
}

function provider({
  blockHistory = false,
  drift = false,
  driftAfterBootstrap = false,
  estimated = false,
} = {}) {
  const attempts = [];
  const metadata = [];
  const fetcher = vi.fn(async (url) => {
    expect(url.origin).toBe('https://data.gov.il');
    const id =
      url.searchParams.get('id') ?? url.searchParams.get('resource_id');
    const [key] = resources.find(([, source]) => source.id === id);
    const rows = key === 'private_cars_1' ? registryRows : historyRows;
    let result;
    if (url.pathname.endsWith('resource_show')) {
      metadata.push(key);
      result = {
        id,
        last_modified:
          drift || (driftAfterBootstrap && metadata.length > 2)
            ? '2026-12-06T00:00:00Z'
            : revision,
      };
    } else if (url.searchParams.get('limit') === '0') {
      result = {
        resource_id: id,
        total: rows.length,
        total_was_estimated: estimated,
      };
    } else {
      const offset = Number(url.searchParams.get('offset'));
      const limit = Number(url.searchParams.get('limit'));
      attempts.push([key, offset]);
      if (blockHistory && key === 'history_1')
        return new Response(null, { status: 503 });
      result = { resource_id: id, records: rows.slice(offset, offset + limit) };
    }
    return Response.json({ success: true, result });
  });
  return { attempts, metadata, fetcher };
}

const ready = async () => ({ ready: true, changes: { outcome: 'bootstrap' } });
const run = (fetcher, overrides = {}) =>
  capturePrivateHistory({
    path: file,
    resume: plan,
    fetcher,
    wait: async () => {},
    pageSize: 2,
    inspectPlan: ready,
    ...overrides,
  });

function persistedPlan() {
  const db = new DatabaseSync(checkpoint, { readOnly: true });
  try {
    return {
      ...db.prepare('SELECT requests, complete FROM collection').get(),
      ...db.prepare('SELECT startedAt FROM collection_timing').get(),
    };
  } finally {
    db.close();
  }
}

test('restarts on the same revision and outputs a checksum-bound SQLite handoff', async () => {
  await writePlan();
  const interrupted = provider({ blockHistory: true });
  await expect(run(interrupted.fetcher)).rejects.toThrow('HTTP 503');
  expect(interrupted.attempts).toEqual([
    ['private_cars_1', 0],
    ['private_cars_1', 2],
    ['history_1', 0],
    ['history_1', 0],
    ['history_1', 0],
  ]);
  const initial = persistedPlan();
  expect(initial).toMatchObject({ requests: 5, complete: 0 });
  await expect(readFile(file)).rejects.toHaveProperty('code', 'ENOENT');
  await expect(readFile(file + '.receipt.json')).rejects.toHaveProperty(
    'code',
    'ENOENT',
  );

  const resumed = provider();
  await expect(run(resumed.fetcher)).resolves.toMatchObject({
    registryRows: 3,
    historyRows: 3,
    linked: 3,
  });
  expect(resumed.attempts).toEqual([
    ['history_1', 0],
    ['history_1', 2],
  ]);
  const output = await readFile(file);
  const handoff = JSON.parse(await readFile(file + '.receipt.json', 'utf8'));
  expect(handoff).toMatchObject({
    capturedAt: initial.startedAt,
    schemaVersion: 1,
    plaintextBytes: output.length,
    plaintextSha256: createHash('sha256').update(output).digest('hex'),
    receipt: { complete: true, requests: 11 },
  });
  expect(persistedPlan()).toMatchObject({
    requests: 11,
    complete: 1,
    startedAt: initial.startedAt,
  });
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    expect(db.prepare('PRAGMA quick_check').get().quick_check).toBe('ok');
    expect(db.prepare('SELECT count(*) AS n FROM observations').get().n).toBe(
      3,
    );
    expect(db.prepare('SELECT observedAt FROM capture').get().observedAt).toBe(
      initial.startedAt,
    );
  } finally {
    db.close();
  }

  const completed = provider();
  const replay = join(primary, 'fixture-replay.sqlite');
  await expect(run(completed.fetcher, { path: replay })).resolves.toMatchObject(
    { linked: 3 },
  );
  expect(completed.attempts).toEqual([]);
  expect(completed.metadata).toHaveLength(2);
  expect(
    JSON.parse(await readFile(replay + '.receipt.json', 'utf8')),
  ).toMatchObject({
    capturedAt: initial.startedAt,
    receipt: { requests: 11 },
  });
}, 30000);

test('a changed revision and exhausted request allowance never reread committed pages', async () => {
  await writePlan(1);
  const first = provider();
  await expect(run(first.fetcher)).rejects.toThrow('request budget exhausted');
  expect(first.attempts).toEqual([['private_cars_1', 0]]);
  expect(persistedPlan().requests).toBe(1);
  const changed = provider({ drift: true });
  await expect(run(changed.fetcher)).rejects.toThrow('different revision');
  expect(changed.attempts).toEqual([]);
  const again = provider();
  await expect(run(again.fetcher)).rejects.toThrow('request budget exhausted');
  expect(again.attempts).toEqual([]);
  expect(persistedPlan()).toMatchObject({ requests: 1, complete: 0 });
}, 30000);

test('explicit cap increase can finish a complete-row checkpoint without rereading pages', async () => {
  await writePlan(8);
  const fixture = provider();
  let calls = 0;
  await expect(
    run((url) => {
      calls++;
      // Four bootstrap calls and four row pages precede the closing metadata.
      if (calls === 9) return new Response(null, { status: 503 });
      return fixture.fetcher(url);
    }),
  ).rejects.toThrow('request budget exhausted');
  expect(calls).toBe(12);
  expect(fixture.attempts).toHaveLength(4);
  const stopped = persistedPlan();
  expect(stopped).toMatchObject({ requests: 8, complete: 0 });

  for (const [limit, change, providerOptions] of [
    [12, {}, {}],
    [12, { requestLimitIncreaseFrom: 7 }, {}],
    [12, { requestLimitIncreaseFrom: 8, payloadLimit: 100001 }, {}],
    [12, { requestLimitIncreaseFrom: 8 }, { drift: true }],
    [7, { requestLimitIncreaseFrom: 8 }, {}],
  ]) {
    await writePlan(limit, change);
    const denied = provider(providerOptions);
    await expect(run(denied.fetcher)).rejects.toThrow(
      /checkpoint|paths or limits/i,
    );
    expect(denied.attempts).toEqual([]);
    expect(persistedPlan()).toEqual(stopped);
  }

  await writePlan(12, { requestLimitIncreaseFrom: 8 });
  const resumed = provider();
  await run(resumed.fetcher);
  expect(resumed.attempts).toEqual([]);
  expect(resumed.fetcher).toHaveBeenCalledTimes(8);
  expect(persistedPlan()).toEqual({ ...stopped, requests: 12, complete: 1 });
  const handoff = JSON.parse(await readFile(file + '.receipt.json', 'utf8'));
  expect(handoff).toMatchObject({
    capturedAt: stopped.startedAt,
    receipt: { requests: 12 },
  });

  // Leaving the same approval in place is safe if the runner needs to retry export.
  const replay = provider();
  await run(replay.fetcher, { path: join(primary, 'replay.sqlite') });
  expect(replay.fetcher).toHaveBeenCalledTimes(4);
  expect(replay.attempts).toEqual([]);

  await writePlan(14, { requestLimitIncreaseFrom: 12 });
  await expect(run(provider().fetcher)).rejects.toThrow(/sealed checkpoint/);
  expect(persistedPlan()).toMatchObject({ requests: 12, complete: 1 });
}, 30000);

test('a cap increase grant cannot initialize a fresh checkpoint', async () => {
  await writePlan(12, { requestLimitIncreaseFrom: 8 });
  const missing = provider();
  await expect(run(missing.fetcher)).rejects.toThrow(/existing checkpoint/);
  expect(missing.attempts).toEqual([]);
  await expect(readFile(checkpoint)).rejects.toHaveProperty('code', 'ENOENT');
});

test('refuses estimated counts or an unready storage plan before opening the journal', async () => {
  await writePlan();
  const uncertain = provider({ estimated: true });
  await expect(run(uncertain.fetcher)).rejects.toThrow(
    'Exact private source size',
  );
  expect(uncertain.attempts).toEqual([]);
  const unready = provider();
  await expect(
    run(unready.fetcher, { inspectPlan: async () => ({ ready: false }) }),
  ).rejects.toThrow('storage readiness');
  expect(unready.attempts).toEqual([]);
  await expect(readFile(checkpoint)).rejects.toHaveProperty('code', 'ENOENT');
}, 30000);

test('does not seal the checkpoint if a source changes during collection', async () => {
  await writePlan();
  const synthetic = provider({ driftAfterBootstrap: true });
  await expect(run(synthetic.fetcher)).rejects.toThrow(
    'expected counts changed',
  );
  expect(synthetic.attempts).toEqual([
    ['private_cars_1', 0],
    ['private_cars_1', 2],
    ['history_1', 0],
    ['history_1', 2],
  ]);
  expect(persistedPlan()).toMatchObject({ requests: 8, complete: 0 });
  await expect(readFile(file + '.receipt.json')).rejects.toHaveProperty(
    'code',
    'ENOENT',
  );
}, 30000);

test('a checkpoint lease blocks a competing capture before record requests', async () => {
  await writePlan();
  const synthetic = provider();
  await writeFile(checkpoint + '.capture.lock', 'fixture');
  await expect(run(synthetic.fetcher)).rejects.toThrow('checkpoint is locked');
  expect(synthetic.attempts).toEqual([]);
}, 30000);

test('keeps the existing bounded in-memory check without creating a checkpoint', async () => {
  const synthetic = provider();
  await expect(
    capturePrivateHistory({
      path: ':memory:',
      check: true,
      fetcher: synthetic.fetcher,
      wait: async () => {},
      pageSize: 2,
    }),
  ).resolves.toMatchObject({ registryRows: 2, historyRows: 2, linked: 2 });
  expect(synthetic.attempts).toEqual([
    ['private_cars_1', 0],
    ['history_1', 0],
  ]);
  await expect(readFile(checkpoint)).rejects.toHaveProperty('code', 'ENOENT');
});

test('hands a captured SQLite fixture to verified encrypted backup promotion', async () => {
  await writePlan();
  await run(provider().fetcher);
  const handoff = JSON.parse(await readFile(file + '.receipt.json', 'utf8'));
  const plaintext = await readFile(file);
  const key = randomBytes(32);
  const nonce = randomBytes(12);
  // Test encryption only. The operational adapter uses the approved local GPG procedure.
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  const ciphertext = join(primary, 'fixture.encrypted');
  await writeFile(
    ciphertext,
    Buffer.concat([
      cipher.update(plaintext),
      cipher.final(),
      cipher.getAuthTag(),
    ]),
  );
  const manifest = await promoteCollection({
    ...handoff,
    primary,
    backup,
    ciphertext,
    inspectVolume: async (path) => ({ disk: path, aliases: [path] }),
    capacity: async () => ({ volumeBytes: 1000000, availableBytes: 900000 }),
    async verifyRestore(path) {
      const encoded = await readFile(path);
      const restore = createDecipheriv('aes-256-gcm', key, nonce);
      restore.setAuthTag(encoded.subarray(-16));
      const bytes = Buffer.concat([
        restore.update(encoded.subarray(0, -16)),
        restore.final(),
      ]);
      const restoredPath = join(backup, 'fixture-restored.sqlite');
      await writeFile(restoredPath, bytes, { flag: 'wx' });
      const db = new DatabaseSync(restoredPath, { readOnly: true });
      try {
        expect(db.prepare('PRAGMA quick_check').get().quick_check).toBe('ok');
        expect(
          db.prepare('SELECT count(*) AS n FROM observations').get().n,
        ).toBe(3);
        expect(
          db.prepare('SELECT observedAt FROM capture').get().observedAt,
        ).toBe(handoff.capturedAt);
      } finally {
        db.close();
      }
      return {
        plaintextBytes: bytes.length,
        plaintextSha256: createHash('sha256').update(bytes).digest('hex'),
        schemaVersion: 1,
      };
    },
  });
  expect(await readLatestComplete(primary)).toEqual(manifest);
}, 30000);

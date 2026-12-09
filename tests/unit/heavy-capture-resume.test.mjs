import { spawn } from 'node:child_process';
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto';
import { once } from 'node:events';
import {
  mkdtemp,
  mkdir,
  opendir,
  readFile,
  readdir,
  rm,
  stat,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { writePrivateCaptureReceipt } from '../../scripts/private-capture-session.mjs';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { captureEngineObservations } from '../../scripts/capture-engine-observations.mjs';
import {
  promoteCollection,
  readLatestComplete,
} from '../../scripts/collection-state.mjs';
import {
  collectionFailureMessage,
  runDurableCollection,
  verifyCollectionGpg,
} from '../../scripts/run-durable-collection.mjs';
import { prepareCollectionWarehouse } from '../../scripts/prepare-collection-warehouse.mjs';
import { ingest, openWarehouse } from '../../scripts/warehouse/warehouse.mjs';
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
      bootstrapRequestLimit: 50,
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
  replyRows = fixture,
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
        total: replyRows.length,
        total_was_estimated: false,
      };
    } else {
      const offset = Number(url.searchParams.get('offset'));
      const limit = Number(url.searchParams.get('limit'));
      attempts.push(offset);
      if (fail && offset >= 2) return new Response(null, { status: 503 });
      const records = replyRows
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
test.each(['mispar_manoa', 'mispar_shilda'])(
  'heavy resumed capture rejects numeric %s without completing its receipt',
  async (field) => {
    await writePlan();
    const drift = provider({
      replyRows: fixture.map((row, index) =>
        index === 2 ? { ...row, [field]: 123456 } : row,
      ),
    });
    await expect(capture(drift.fetcher)).rejects.toThrow(/source field types/);
    expect(drift.attempts).toEqual([0, 2]);
    await expect(readFile(output)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(readFile(output + '.receipt.json')).rejects.toMatchObject({
      code: 'ENOENT',
    });

    const resumed = provider();
    await expect(capture(resumed.fetcher)).resolves.toMatchObject({
      sampled: 3,
      verified: 3,
    });
    expect(resumed.attempts).toEqual([2]);
    const { receipt } = JSON.parse(await readFile(output + '.receipt.json'));
    expect(receipt).toMatchObject({ complete: true, requests: 5 });
  },
);

test('heavy resumed capture rejects a structured plate before it becomes a verified key', async () => {
  await writePlan();
  const drift = provider({
    replyRows: [
      ...fixture.slice(0, 2),
      { ...fixture[2], mispar_rechev: [fixture[2].mispar_rechev] },
    ],
  });
  await expect(capture(drift.fetcher)).rejects.toThrow(/source field types/);
  expect(drift.attempts).toEqual([0, 2]);
  await expect(readFile(output)).rejects.toMatchObject({ code: 'ENOENT' });
  await expect(readFile(output + '.receipt.json')).rejects.toMatchObject({
    code: 'ENOENT',
  });

  const repaired = provider({
    replyRows: [
      ...fixture.slice(0, 2),
      { ...fixture[2], mispar_rechev: String(fixture[2].mispar_rechev) },
    ],
  });
  await expect(capture(repaired.fetcher)).resolves.toMatchObject({
    sampled: 3,
    verified: 3,
  });
  expect(repaired.attempts).toEqual([2]);
  const { receipt } = JSON.parse(await readFile(output + '.receipt.json'));
  expect(receipt).toMatchObject({ complete: true, requests: 5 });
});

test('heavy resumed capture preserves nullable and blank identity semantics', async () => {
  await writePlan();
  const missing = provider({
    replyRows: [
      fixture[0],
      { ...fixture[1], mispar_manoa: null },
      { ...fixture[2], mispar_shilda: '   ' },
    ],
  });
  await expect(capture(missing.fetcher)).resolves.toMatchObject({
    sampled: 3,
    verified: 1,
  });
  const { receipt } = JSON.parse(await readFile(output + '.receipt.json'));
  expect(receipt).toMatchObject({ complete: true });
});

test('a revision change at the final metadata recheck leaves no export or receipt', async () => {
  await writePlan();
  const original = provider();
  const newer = provider({ changed: true });
  await expect(
    capture((url, options) =>
      (original.attempts.length === 2 && url.pathname.endsWith('resource_show')
        ? newer
        : original
      ).fetcher(url, options),
    ),
  ).rejects.toThrow(/changed|revision/i);
  expect(original.attempts).toEqual([0, 2]);
  await expect(readFile(output)).rejects.toMatchObject({ code: 'ENOENT' });
  await expect(readFile(output + '.receipt.json')).rejects.toMatchObject({
    code: 'ENOENT',
  });
});

test('cancellation keeps committed pages and charges the attempted page without retrying it', async () => {
  await writePlan();
  const stop = new AbortController();
  const fixtureApi = provider();
  await expect(
    capture(
      async (url, options) => {
        const response = await fixtureApi.fetcher(url, options);
        if (fixtureApi.attempts.at(-1) === 2)
          stop.abort(new Error('Cancelled fixture'));
        return response;
      },
      { signal: stop.signal },
    ),
  ).rejects.toThrow('Cancelled fixture');
  expect(fixtureApi.attempts).toEqual([0, 2]);
  await expect(readFile(output)).rejects.toMatchObject({ code: 'ENOENT' });
  const followup = provider();
  await capture(followup.fetcher);
  expect(followup.attempts).toEqual([2]);
  const receipt = JSON.parse(await readFile(output + '.receipt.json', 'utf8'));
  expect(receipt.receipt.requests).toBe(5);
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
test('the cumulative preflight allowance is reserved before metadata attempts, even across restarts', async () => {
  await writePlan({ bootstrapRequestLimit: 3 });
  let requests = 0;
  const interrupted = async () => {
    requests++;
    return new Response(null, { status: 503 });
  };
  await expect(capture(interrupted)).rejects.toThrow('HTTP 503');
  expect(requests).toBe(3);
  await expect(capture(interrupted)).rejects.toThrow(
    /metadata request allowance exhausted/,
  );
  expect(requests).toBe(3);

  // The operator may grant more allowance, not reset the consumed attempts.
  await writePlan({ bootstrapRequestLimit: 4 });
  const normal = provider();
  let resumed = 0;
  await expect(
    capture((url, options) => {
      resumed++;
      return normal.fetcher(url, options);
    }),
  ).rejects.toThrow(/metadata request allowance exhausted/);
  expect(resumed).toBe(1);
  expect(normal.attempts).toEqual([]);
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
    inspectVolume: async (path) => ({ disk: path, aliases: [path] }),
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
  inspectVolume: async (path) => ({ disk: path, aliases: [path] }),
  verifyGpg: null,
  ...overrides,
});

test('GPG capability verifies its fixed synthetic fixture', async () => {
  await expect(
    verifyCollectionGpg(primary, {
      version: async () => 'gpg (GnuPG) 2.4.4',
      crypt: fixtureCrypt,
    }),
  ).resolves.toBeUndefined();
  expect(await readdir(primary)).toEqual([]);
});

test('GPG capability rejects unsupported versions before probing', async () => {
  await expect(
    verifyCollectionGpg(primary, {
      version: async () => 'gpg (GnuPG) 2.0.0',
      crypt: async () => {
        throw new Error('unexpected encryption attempt');
      },
    }),
  ).rejects.toThrow('requires GnuPG 2.2');
  expect(await readdir(primary)).toEqual([]);
});

test('GPG capability rejects a changed synthetic fixture and removes its staging', async () => {
  await expect(
    verifyCollectionGpg(primary, {
      version: async () => 'gpg (GnuPG) 2.4.4',
      crypt: async (args) => {
        await writeFile(args[args.indexOf('--output') + 1], 'unexpected');
      },
    }),
  ).rejects.toThrow('did not restore exactly');
  expect(await readdir(primary)).toEqual([]);
});

test('a failed GPG preflight never requests source data or promotes', async () => {
  await writePlan({ checkpointPerGeneration: true });
  const calls = [];
  await expect(
    runDurableCollection(
      durable({
        verifyGpg: async () => {
          throw new Error('GPG agent unavailable');
        },
        captureHeavy: async () => calls.push('capture'),
        promote: async () => calls.push('promote'),
      }),
    ),
  ).rejects.toThrow('before any source request');
  expect(calls).toEqual([]);
  expect(await readdir(primary)).toEqual([]);
  expect(await readdir(backup)).toEqual([]);
});

test('heavy preflight rejects a provider rollback before requesting any row page', async () => {
  await writePlan({
    checkpointPerGeneration: true,
    estimates: {
      remainingJournalBytes: 10000,
      normalizedOutputBytes: 10000,
      encryptedOutputBytes: 10000,
      backupRestoreBytes: 10000,
    },
  });
  const initial = provider({ changed: true });
  const options = durable({
    crypt: fixtureCrypt,
    captureHeavy: (opts) => capture(initial.fetcher, opts),
  });
  await runDurableCollection(options);
  const prior = await readLatestComplete(primary);
  const stale = provider();
  await expect(
    runDurableCollection({
      ...options,
      crypt() {
        throw new Error('Unexpected encryption after regressed revision');
      },
      captureHeavy: (opts) =>
        capture(stale.fetcher, { ...opts, inspectPlan: undefined }),
    }),
  ).rejects.toMatchObject({ code: 'MYOTO_SOURCE_REVISION_REGRESSED' });
  expect(stale.attempts).toEqual([]);
  expect(await readLatestComplete(primary)).toEqual(prior);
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
    async crypt() {
      throw new Error('Unexpected crypto call on unchanged source');
    },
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

test.each([
  ['manifests', '.json', 'missing'],
  ['manifests', '.json', 'corrupted'],
  ['objects', '.encrypted', 'missing'],
  ['objects', '.encrypted', 'corrupted'],
])(
  'does not collect when the primary %s copy (%s) is %s',
  async (folder, extension, problem) => {
    await writePlan({ checkpointPerGeneration: true });
    const options = durable({ crypt: fixtureCrypt });
    await runDurableCollection(options);
    const baseline = await readLatestComplete(primary);
    const pointer = join(primary, 'latest-complete.json');
    const before = await readFile(pointer);
    const filename =
      (folder === 'manifests' ? baseline.id : baseline.encrypted.sha256) +
      extension;
    const asset = join(primary, folder, filename);
    const backupFiles = [
      join(backup, 'manifests', baseline.id + '.json'),
      join(backup, 'objects', baseline.encrypted.sha256 + '.encrypted'),
    ];
    const backupBefore = await Promise.all(
      backupFiles.map((path) => readFile(path)),
    );
    const tampered = await readFile(asset);
    if (problem === 'missing') {
      await unlink(asset);
    } else {
      // A same-length corruption must be detected even when byte count agrees.
      tampered[0] ^= 255;
      await writeFile(asset, tampered);
    }

    const calls = [];
    await expect(
      runDurableCollection({
        ...options,
        async captureHeavy() {
          calls.push('capture');
          return { status: 'unchanged' };
        },
        async crypt() {
          calls.push('crypt');
        },
        async promote() {
          calls.push('promote');
        },
      }),
    ).rejects.toMatchObject({ code: 'MYOTO_PRIMARY_INTEGRITY' });
    expect(calls).toEqual([]);
    expect(await readFile(pointer)).toEqual(before);
    expect(
      await Promise.all(backupFiles.map((path) => readFile(path))),
    ).toEqual(backupBefore);
    if (problem === 'missing') {
      await expect(readFile(asset)).rejects.toMatchObject({ code: 'ENOENT' });
    } else {
      expect(await readFile(asset)).toEqual(tampered);
    }
    for (const directory of [primary, backup]) {
      expect(
        (await readdir(directory)).filter((name) => /lock|staging/.test(name)),
      ).toEqual([]);
    }
  },
);

test.each(['manifest missing', 'ciphertext missing', 'ciphertext corrupted'])(
  'unchanged heavy source fails closed when the independent backup is %s',
  async (problem) => {
    await writePlan({ checkpointPerGeneration: true });
    const options = durable({ crypt: fixtureCrypt });
    await runDurableCollection(options);
    const baseline = await readLatestComplete(primary);
    const pointer = join(primary, 'latest-complete.json');
    const before = await readFile(pointer);
    const asset = join(
      backup,
      'objects',
      baseline.encrypted.sha256 + '.encrypted',
    );
    if (problem === 'manifest missing') {
      await unlink(join(backup, 'manifests', baseline.id + '.json'));
    } else if (problem === 'ciphertext missing') {
      await unlink(asset);
    } else {
      const ciphertext = await readFile(asset);
      ciphertext[0] ^= 255;
      await writeFile(asset, ciphertext);
    }

    const followup = provider();
    await expect(
      runDurableCollection({
        ...options,
        captureHeavy: (options) =>
          capture(followup.fetcher, {
            ...options,
            inspectPlan: async () => ({
              ready: true,
              changes: { outcome: 'unchanged' },
            }),
          }),
        async crypt() {
          throw new Error('Unexpected crypto call on unchanged source');
        },
        async promote() {
          throw new Error('Unexpected promotion on unchanged source');
        },
      }),
    ).rejects.toMatchObject({ code: 'MYOTO_BACKUP_INTEGRITY' });
    expect(followup.attempts).toEqual([]);
    expect(await readFile(pointer)).toEqual(before);
  },
);

test.each(['ciphertext missing', 'ciphertext corrupted'])(
  'does not resume capture or replace the pointer when the previous backup is %s',
  async (problem) => {
    await writePlan({ checkpointPerGeneration: true });
    const options = durable({ crypt: fixtureCrypt });
    await runDurableCollection(options);
    const baseline = await readLatestComplete(primary);
    const pointer = join(primary, 'latest-complete.json');

    // Leave a genuine partial checkpoint for a newer source generation.
    const failed = provider({ changed: true, fail: true });
    await expect(
      runDurableCollection({
        ...options,
        captureHeavy: (args) => capture(failed.fetcher, args),
      }),
    ).rejects.toThrow('HTTP 503');
    expect(failed.attempts).toEqual([0, 2, 2, 2]);
    const before = await readFile(pointer);
    const asset = join(
      backup,
      'objects',
      baseline.encrypted.sha256 + '.encrypted',
    );
    if (problem === 'ciphertext missing') {
      await unlink(asset);
    } else {
      const ciphertext = await readFile(asset);
      ciphertext[0] ^= 255;
      await writeFile(asset, ciphertext);
    }

    let captureCalls = 0;
    let sourceRequests = 0;
    const followup = provider({ changed: true });
    await expect(
      runDurableCollection({
        ...options,
        captureHeavy: (args) => {
          captureCalls++;
          return capture(async (...request) => {
            sourceRequests++;
            return followup.fetcher(...request);
          }, args);
        },
      }),
    ).rejects.toMatchObject({ code: 'MYOTO_BACKUP_INTEGRITY' });
    expect(captureCalls).toBe(0);
    expect(sourceRequests).toBe(0);
    expect(await readFile(pointer)).toEqual(before);
    for (const directory of [primary, backup]) {
      expect(
        (await readdir(directory)).filter((name) => /lock|staging/.test(name)),
      ).toEqual([]);
    }
  },
);

test('a lost primary pointer with an independent backup requires operator recovery', async () => {
  await writePlan({ checkpointPerGeneration: true });
  const options = durable({ crypt: fixtureCrypt });
  const { manifest } = await runDurableCollection(options);
  const pointer = join(primary, 'latest-complete.json');
  await unlink(pointer);
  // Model a replaced primary volume: only the independent backup survives.
  await rm(join(primary, 'manifests'), { recursive: true });
  await rm(join(primary, 'objects'), { recursive: true });
  const backupManifest = join(backup, 'manifests', manifest + '.json');
  const before = await readFile(backupManifest);
  let collectorCalls = 0;
  let cryptoCalls = 0;
  await expect(
    runDurableCollection({
      ...options,
      async captureHeavy() {
        collectorCalls++;
      },
      async crypt() {
        cryptoCalls++;
      },
    }),
  ).rejects.toMatchObject({ code: 'MYOTO_RECOVERY_REQUIRED' });
  expect(collectorCalls).toBe(0);
  expect(cryptoCalls).toBe(0);
  await expect(readLatestComplete(primary)).resolves.toBeUndefined();
  expect(await readFile(backupManifest)).toEqual(before);
  expect((await readdir(backup)).sort()).toEqual(['manifests', 'objects']);
  expect(
    (await readdir(primary)).filter((name) => /lock|staging/.test(name)),
  ).toEqual([]);
});

test.each([
  'primary objects',
  'backup objects',
  'backup non-directory manifests',
])(
  'without a pointer, ambiguous %s stop before collection',
  async (evidence) => {
    await writePlan({ checkpointPerGeneration: true });
    if (evidence === 'backup non-directory manifests') {
      await writeFile(join(backup, 'manifests'), 'not a directory');
    } else {
      const objects = join(
        evidence.startsWith('primary') ? primary : backup,
        'objects',
      );
      await mkdir(objects);
      await writeFile(join(objects, 'interrupted-fixture.tmp'), 'fixture');
    }
    let started = false;
    await expect(
      runDurableCollection(
        durable({
          async captureHeavy() {
            started = true;
          },
        }),
      ),
    ).rejects.toMatchObject({ code: 'MYOTO_RECOVERY_REQUIRED' });
    expect(started).toBe(false);
  },
);

test('pristine roots can bootstrap even if both archive directories already exist and are empty', async () => {
  await writePlan({ checkpointPerGeneration: true });
  for (const directory of [primary, backup]) {
    await mkdir(join(directory, 'manifests'));
    await mkdir(join(directory, 'objects'));
  }
  const result = await runDurableCollection(durable({ crypt: fixtureCrypt }));
  expect(result.status).toBe('complete');
  expect((await readLatestComplete(primary)).id).toBe(result.manifest);
});

test('does not accept an unchanged result without a promoted primary baseline', async () => {
  await writePlan({ checkpointPerGeneration: true });
  await expect(
    runDurableCollection({
      ...durable({ crypt: fixtureCrypt }),
      captureHeavy: async () => ({ status: 'unchanged' }),
    }),
  ).rejects.toMatchObject({ code: 'MYOTO_BACKUP_INTEGRITY' });
  await expect(readLatestComplete(primary)).resolves.toBeUndefined();
});

test.skipIf(process.env.MYOTO_TEST_GPG !== '1')(
  'verifies a real GPG independent backup for synthetic heavy JSON before promotion',
  async () => {
    await writePlan({ checkpointPerGeneration: true });
    const result = await runDurableCollection(
      durable({ verifyGpg: undefined }),
    );
    expect(result.status).toBe('complete');
    expect((await readLatestComplete(primary)).id).toBe(result.manifest);
  },
);

test.each(['decrypt', 'validation', 'checksum', 'cleanup-only'])(
  'keeps the prior generation when independent restore staging cleanup fails after %s',
  async (mode) => {
    await writePlan({ checkpointPerGeneration: true });
    const options = durable({ crypt: fixtureCrypt });
    await runDurableCollection(options);
    const pointer = join(primary, 'latest-complete.json');
    const before = await readFile(pointer);
    const manifestsBefore = await Promise.all(
      [primary, backup].map(async (root) =>
        (await readdir(join(root, 'manifests'))).sort(),
      ),
    );
    const decryptError = new Error('synthetic private path /restore/decrypted');
    const cleanupError = new Error('synthetic private path /backup/cleanup');
    const attempted = [];
    const released = [];
    let decrypts = 0;
    let captures = 0;

    const failure = await runDurableCollection({
      ...options,
      captureHeavy(args) {
        captures++;
        return capture(provider({ changed: true }).fetcher, args);
      },
      async crypt(args, passphrase) {
        await fixtureCrypt(args, passphrase);
        if (!args.includes('--decrypt')) return;
        decrypts++;
        if (mode === 'decrypt') throw decryptError;
        if (mode === 'validation')
          await writeFile(args[args.indexOf('--output') + 1], 'not JSON');
        if (mode === 'checksum') {
          const restored = args[args.indexOf('--output') + 1];
          await writeFile(restored, (await readFile(restored, 'utf8')) + ' ');
        }
      },
      async removeRestoreStaging(path) {
        attempted.push(path);
        throw cleanupError;
      },
      async releaseRunLease({ path, handle }) {
        released.push(path);
        await handle.close();
        await unlink(path);
      },
    }).catch((error) => error);

    expect(failure).toBeInstanceOf(AggregateError);
    expect(failure.code).toBe('MYOTO_RESTORE_STAGING_CLEANUP');
    if (mode === 'validation') {
      expect(failure.cause).toBeInstanceOf(SyntaxError);
      expect(failure.errors).toEqual([failure.cause, cleanupError]);
    } else if (mode === 'checksum') {
      expect(failure.cause.message).toBe(
        'Restored snapshot did not match its plaintext checksum or schema.',
      );
      expect(failure.errors).toEqual([failure.cause, cleanupError]);
    } else {
      expect(failure.cause).toBe(
        mode === 'decrypt' ? decryptError : cleanupError,
      );
      expect(failure.errors).toEqual(
        mode === 'decrypt' ? [decryptError, cleanupError] : [cleanupError],
      );
    }
    const message = collectionFailureMessage(failure);
    expect(message).toContain('The pointer did not advance.');
    expect(message).toContain(
      'inspect the protected backup staging before retrying',
    );
    expect(message).not.toMatch(/synthetic private|\/backup|\/restore/);
    expect(captures).toBe(1);
    expect(decrypts).toBe(1);
    expect(attempted).toHaveLength(1);
    expect(released).toHaveLength(2);
    expect(await readFile(pointer)).toEqual(before);
    expect(
      await Promise.all(
        [primary, backup].map(async (root) =>
          (await readdir(join(root, 'manifests'))).sort(),
        ),
      ),
    ).toEqual(manifestsBefore);
    expect(await readdir(attempted[0])).toContain('current.json');
    expect(
      (await readdir(primary)).filter((name) => /lock|staging/.test(name)),
    ).toEqual([]);
    expect((await readdir(backup)).filter((name) => /lock/.test(name))).toEqual(
      [],
    );
  },
);

test('abort during backup restore leaves the previous baseline and releases both run leases', async () => {
  await writePlan({ checkpointPerGeneration: true });
  const options = durable({ crypt: fixtureCrypt });
  const baseline = await runDurableCollection(options);
  const stop = new AbortController();
  await expect(
    runDurableCollection({
      ...options,
      signal: stop.signal,
      captureHeavy: (options) =>
        capture(provider({ changed: true }).fetcher, options),
      async crypt(args, passphrase) {
        await fixtureCrypt(args, passphrase);
        if (args.includes('--decrypt'))
          stop.abort(new Error('Cancelled restore'));
      },
    }),
  ).rejects.toThrow('Cancelled restore');
  expect((await readLatestComplete(primary)).id).toBe(baseline.manifest);
  expect(
    (await readdir(primary)).filter((name) => /lock|staging/.test(name)),
  ).toEqual([]);
  expect(
    (await readdir(backup)).filter((name) => /lock|staging/.test(name)),
  ).toEqual([]);
});

test('out of space while encrypting a completed export never attempts promotion', async () => {
  await writePlan({ checkpointPerGeneration: true });
  const options = durable({ crypt: fixtureCrypt });
  const baseline = await runDurableCollection(options);
  let reachedPromotion = false;
  await expect(
    runDurableCollection({
      ...options,
      captureHeavy: (options) =>
        capture(provider({ changed: true }).fetcher, options),
      async crypt() {
        throw Object.assign(new Error('No fixture space'), { code: 'ENOSPC' });
      },
      async promote() {
        reachedPromotion = true;
      },
    }),
  ).rejects.toMatchObject({ code: 'ENOSPC' });
  expect(reachedPromotion).toBe(false);
  expect((await readLatestComplete(primary)).id).toBe(baseline.manifest);
  expect(
    (await readdir(primary)).filter((name) => /lock|staging/.test(name)),
  ).toEqual([]);
});

test('same-volume plan is rejected before provider access', async () => {
  await writePlan({ checkpointPerGeneration: true });
  let entered = false;
  await expect(
    runDurableCollection(
      durable({
        inspectVolume: async () => ({ disk: 'same', aliases: ['same'] }),
        async captureHeavy() {
          entered = true;
        },
      }),
    ),
  ).rejects.toThrow(/distinct approved/);
  expect(entered).toBe(false);
});

test('second runner cannot call either collector while a root is leased', async () => {
  await writePlan({ checkpointPerGeneration: true });
  await runDurableCollection(durable({ crypt: fixtureCrypt }));
  const held = Promise.withResolvers();
  const release = Promise.withResolvers();
  const idle = Symbol('idle');
  let entered = 0;
  const options = durable({
    async captureHeavy() {
      entered++;
      held.resolve(idle);
      await release.promise;
      return { status: 'unchanged' };
    },
  });
  const first = runDurableCollection(options);
  try {
    await Promise.race([held.promise, first]);
    await expect(runDurableCollection(options)).rejects.toThrow(
      /owns this storage/,
    );
    expect(entered).toBe(1);
  } finally {
    release.resolve();
    await first;
  }
  await expect(runDurableCollection(options)).resolves.toEqual({
    status: 'unchanged',
  });
  expect(entered).toBe(2);
});

test.each(['capture', 'restore'])(
  'fails closed on a stale %s entry with a valid baseline',
  async (kind) => {
    await writePlan({ checkpointPerGeneration: true });
    const options = durable({ crypt: fixtureCrypt });
    const baseline = await runDurableCollection(options);
    const file = join(
      kind === 'capture' ? primary : backup,
      kind + '-staging-private-fixture',
    );
    await writeFile(file, 'protected fixture');
    const pointer = join(primary, 'latest-complete.json');
    const before = await readFile(pointer);
    let captures = 0,
      crypto = 0;
    const failure = await runDurableCollection({
      ...options,
      async captureHeavy() {
        captures++;
      },
      async crypt() {
        crypto++;
      },
    }).catch((error) => error);
    expect(failure.code).toBe('MYOTO_STALE_STAGING');
    expect(collectionFailureMessage(failure)).not.toContain('private-fixture');
    expect([captures, crypto]).toEqual([0, 0]);
    expect(await readFile(file, 'utf8')).toBe('protected fixture');
    expect(await readFile(pointer)).toEqual(before);
    expect((await readLatestComplete(primary)).id).toBe(baseline.manifest);
    for (const root of [primary, backup])
      expect(await readdir(root)).not.toContain('collection-run.lock');
  },
);

test('stops before capture if it cannot inspect the backup staging root', async () => {
  await writePlan({ checkpointPerGeneration: true });
  const options = durable({ crypt: fixtureCrypt });
  const baseline = await runDurableCollection(options);
  const inaccessible = new Error('synthetic restricted local path');
  let captures = 0,
    crypto = 0;
  const failure = await runDurableCollection({
    ...options,
    openStagingRoot: (root) =>
      root === backup ? Promise.reject(inaccessible) : opendir(root),
    async captureHeavy() {
      captures++;
    },
    async crypt() {
      crypto++;
    },
  }).catch((error) => error);
  expect(failure).toMatchObject({
    code: 'MYOTO_STALE_STAGING',
    cause: inaccessible,
  });
  expect(collectionFailureMessage(failure)).not.toContain(
    'restricted local path',
  );
  expect([captures, crypto]).toEqual([0, 0]);
  expect((await readLatestComplete(primary)).id).toBe(baseline.manifest);
  for (const root of [primary, backup])
    expect(await readdir(root)).not.toContain('collection-run.lock');
});

test('abort during staging inspection keeps cancellation and releases both leases', async () => {
  await writePlan({ checkpointPerGeneration: true });
  const stop = new AbortController(),
    abort = new Error('Cancelled staging inspection');
  let closed = false,
    captures = 0;
  await expect(
    runDurableCollection({
      ...durable({ crypt: fixtureCrypt }),
      signal: stop.signal,
      async openStagingRoot() {
        return {
          async *[Symbol.asyncIterator]() {
            try {
              stop.abort(abort);
              yield { name: 'operator-notes' };
            } finally {
              closed = true;
            }
          },
        };
      },
      async captureHeavy() {
        captures++;
      },
    }),
  ).rejects.toBe(abort);
  expect(closed).toBe(true);
  expect(captures).toBe(0);
  for (const root of [primary, backup])
    expect(await readdir(root)).not.toContain('collection-run.lock');
});

test('storage inspection is bounded and does not treat unrelated files as staging', async () => {
  await writePlan({ checkpointPerGeneration: true });
  await writeFile(join(primary, 'capture-notes.txt'), 'operators notes');
  await writeFile(
    join(backup, 'restore-staging-notes.txt.bak.unrelated'),
    'unresolved',
  );
  // A reserved prefix is reserved even for regular files, irrespective of suffix.
  const bad = join(backup, 'restore-staging-notes.txt.bak.unrelated');
  await expect(
    runDurableCollection(durable({ crypt: fixtureCrypt })),
  ).rejects.toMatchObject({ code: 'MYOTO_STALE_STAGING' });
  await unlink(bad);
  const options = durable({ crypt: fixtureCrypt });
  await expect(runDurableCollection(options)).resolves.toMatchObject({
    status: 'complete',
  });
  let examined = 0,
    closed = false,
    captures = 0;
  await expect(
    runDurableCollection({
      ...options,
      async openStagingRoot() {
        return {
          async *[Symbol.asyncIterator]() {
            try {
              for (let i = 0; i < 4100; i++) {
                examined++;
                yield { name: 'normal-file-' + i };
              }
            } finally {
              closed = true;
            }
          },
        };
      },
      async captureHeavy() {
        captures++;
      },
    }),
  ).rejects.toMatchObject({ code: 'MYOTO_STALE_STAGING' });
  expect([examined, closed, captures]).toEqual([4097, true, 0]);
});

test('an abandoned lease is not stolen and only operator removal permits recovery', async () => {
  await writePlan({ checkpointPerGeneration: true });
  await runDurableCollection(durable({ crypt: fixtureCrypt }));
  const abandoned = join(primary, 'collection-run.lock');
  await writeFile(abandoned, '');
  let entered = false;
  const options = durable({
    async captureHeavy() {
      entered = true;
      return { status: 'unchanged' };
    },
  });
  await expect(runDurableCollection(options)).rejects.toThrow(
    /owns this storage/,
  );
  expect(entered).toBe(false);
  expect(await readFile(abandoned, 'utf8')).toBe('');
  expect((await readdir(backup)).sort()).toEqual(['manifests', 'objects']);

  // The test created the inert lock itself; an operator verifies liveness first.
  await unlink(abandoned);
  await expect(runDurableCollection(options)).resolves.toEqual({
    status: 'unchanged',
  });
  expect(entered).toBe(true);
});

test.skipIf(process.platform === 'win32')(
  'a killed collector leaves its leases and baseline intact until operator recovery',
  async () => {
    await writePlan({ checkpointPerGeneration: true });
    const options = durable({ crypt: fixtureCrypt });
    const baseline = await runDurableCollection(options);
    const runner = pathToFileURL(
      join(process.cwd(), 'scripts/run-durable-collection.mjs'),
    );
    const child = spawn(
      process.execPath,
      [
        '--input-type=module',
        '--eval',
        `
        import { runDurableCollection } from ${JSON.stringify(runner.href)};
        await runDurableCollection({
          fleet: 'heavy',
          planPath: process.argv[1],
          passphrase: crypto.randomUUID(),
          inspectVolume: async (path) => ({ disk: path, aliases: [path] }),
          verifyGpg: null,
          async captureHeavy() {
            setInterval(() => {}, 60_000);
            process.send('staging-under-lease');
            await new Promise(() => {});
          },
        });
      `,
        plan,
      ],
      { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] },
    );
    const exited = once(child, 'exit');
    try {
      await expect(
        Promise.race([
          once(child, 'message').then(([message]) => message),
          exited,
        ]),
      ).resolves.toBe('staging-under-lease');
    } finally {
      child.kill('SIGKILL');
      await expect(exited).resolves.toEqual([null, 'SIGKILL']);
    }

    let started = false;
    await expect(
      runDurableCollection({
        ...options,
        async captureHeavy() {
          started = true;
        },
      }),
    ).rejects.toThrow(/owns this storage/);
    expect(started).toBe(false);
    expect((await readLatestComplete(primary)).id).toBe(baseline.manifest);

    // The fixture owns these paths and has confirmed its process exited.
    for (const directory of [primary, backup]) {
      await unlink(join(directory, 'collection-run.lock'));
    }
    await expect(
      runDurableCollection({
        ...options,
        async captureHeavy() {
          started = true;
        },
      }),
    ).rejects.toMatchObject({ code: 'MYOTO_STALE_STAGING' });
    expect(started).toBe(false);
    expect((await readLatestComplete(primary)).id).toBe(baseline.manifest);
    const abandoned = (await readdir(primary)).filter((name) =>
      name.startsWith('capture-staging-'),
    );
    expect(abandoned).toHaveLength(1);
    await rm(join(primary, abandoned[0]), { recursive: true });
    await expect(
      runDurableCollection({
        ...options,
        captureHeavy: async () => ({ status: 'unchanged' }),
      }),
    ).resolves.toEqual({ status: 'unchanged' });
    expect((await readLatestComplete(primary)).id).toBe(baseline.manifest);
  },
);

test('verifies backup and stages a hash-bound handoff accepted by the warehouse', async () => {
  await writePlan({ checkpointPerGeneration: true });
  const options = durable({ crypt: fixtureCrypt });
  const promoted = await runDurableCollection(options);
  const stage = join(root, 'warehouse-staging');
  const warehouseDir = join(root, 'warehouse');
  await Promise.all([mkdir(stage, { mode: 0o700 }), mkdir(warehouseDir)]);
  const handoff = {
    fleet: 'heavy',
    backupRoot: backup,
    manifestId: promoted.manifest,
    outputRoot: stage,
    passphrase: options.passphrase,
    license: 'Synthetic fixture only',
    crypt: fixtureCrypt,
  };
  await expect(
    prepareCollectionWarehouse({
      ...handoff,
      inspectCapacity: async () => ({
        bavail: 30n,
        bsize: 1000n,
        blocks: 100n,
      }),
      crypt() {
        throw new Error('A rejected capacity check must not decrypt.');
      },
    }),
  ).rejects.toThrow('Insufficient staging headroom');
  expect(await readdir(stage)).toEqual([]);
  const staged = await prepareCollectionWarehouse({
    ...handoff,
    inspectCapacity: async () => ({ bavail: 90n, bsize: 1000n, blocks: 100n }),
  });
  const descriptor = JSON.parse(
    await readFile(staged.sourceDescriptor, 'utf8'),
  );
  expect(descriptor.revision).toBe(promoted.manifest);
  const db = openWarehouse(join(warehouseDir, 'warehouse.sqlite'));
  try {
    const first = await ingest(db, warehouseDir, staged.sourcePath, descriptor);
    const second = await ingest(
      db,
      warehouseDir,
      staged.sourcePath,
      descriptor,
    );
    expect(first).toMatchObject({ status: 'imported', rows: 3 });
    expect(second).toEqual({ status: 'unchanged' });
    expect(db.prepare('SELECT count(*) AS rows FROM evidence').get().rows).toBe(
      3,
    );
  } finally {
    db.close();
  }
});

const privateRestoreCases = [
  ['authenticated fixture', fixtureCrypt],
  ...(process.env.MYOTO_TEST_GPG === '1' ? [['GPG', undefined]] : []),
];
test.each(privateRestoreCases)(
  'restores private SQLite with the production tables and source revisions (%s)',
  async (_name, crypt) => {
    await writePlan({ fleet: 'private', checkpointPerGeneration: true });
    const result = await runDurableCollection(
      durable({
        fleet: 'private',
        ...(crypt ? { crypt } : { verifyGpg: undefined }),
        async capturePrivate({ path }) {
          const db = new DatabaseSync(path);
          try {
            db.exec(`CREATE TABLE capture (observedAt TEXT, registryRevision TEXT, historyRevision TEXT);
            CREATE TABLE observations (plate INTEGER, vin TEXT, engine TEXT, odometer INTEGER);
            INSERT INTO observations VALUES (1201, 'SYNTHETIC', 'SYNTHETIC', 1200);`);
            db.prepare('INSERT INTO capture VALUES (?, ?, ?)').run(
              revision,
              revision,
              revision,
            );
          } finally {
            db.close();
          }
          const sources = ['history_1', 'private_cars_1'].map((key) => ({
            key,
            resourceId: resources[key].id,
            revision,
            expectedRows: 1,
          }));
          await writePrivateCaptureReceipt(path, revision, {
            complete: true,
            sources,
            requests: 2,
            payloadBytes: 100,
          });
          return { status: 'captured' };
        },
      }),
    );
    expect(result.status).toBe('complete');
  },
);

async function fileBytes(directory) {
  const files = await Promise.all(
    (await readdir(directory, { withFileTypes: true })).map(async (entry) => {
      const path = join(directory, entry.name);
      return entry.isDirectory() ? fileBytes(path) : (await stat(path)).size;
    }),
  );
  return files.reduce((sum, next) => sum + next, 0);
}

test.skipIf(process.env.MYOTO_SYNTHETIC_STORAGE_BENCH !== '1')(
  'measures synthetic heavy capture and restore phase size with a 30k-row mock provider',
  async () => {
    const replyRows = Array.from({ length: 30000 }, (_, i) => ({
      ...fixture[i % fixture.length],
      _id: i + 1,
      mispar_rechev: 46000000 + i,
      mispar_shilda: 'ZZZFXTRABCDE' + (10000 + i),
      mispar_manoa: 'FIXTURE' + (100000 + i),
    }));
    await writePlan({
      checkpointPerGeneration: true,
      requestLimit: 30,
      payloadLimit: 30_000_000,
    });
    let restoreMilliseconds,
      primaryDuringRestoreBytes,
      backupDuringRestoreBytes;
    const start = performance.now();
    const result = await runDurableCollection(
      durable({
        captureHeavy: (options) =>
          capture(provider({ replyRows }).fetcher, {
            ...options,
            pageSize: 2000,
          }),
        async crypt(args, key) {
          const t = performance.now();
          await fixtureCrypt(args, key);
          if (args.includes('--decrypt')) {
            restoreMilliseconds = Math.round(performance.now() - t);
            primaryDuringRestoreBytes = await fileBytes(primary);
            backupDuringRestoreBytes = await fileBytes(backup);
          }
        },
      }),
    );
    const manifest = await readLatestComplete(primary);
    expect(result.status).toBe('complete');
    expect(manifest.sources[0].expectedRows).toBe(replyRows.length);
    console.log(
      JSON.stringify({
        syntheticRows: replyRows.length,
        plaintextBytes: manifest.plaintextBytes,
        encryptedBytes: manifest.encrypted.bytes,
        primaryDuringRestoreBytes,
        backupDuringRestoreBytes,
        restoreMilliseconds,
        endToEndMilliseconds: Math.round(performance.now() - start),
        processMaxRssKiB: process.resourceUsage().maxRSS,
      }),
    );
  },
  30_000,
);

test('reports uncertainty on post-commit lease cleanup and attempts both releases', async () => {
  await writePlan({ checkpointPerGeneration: true });
  let releases = 0;
  await expect(
    runDurableCollection(
      durable({
        crypt: fixtureCrypt,
        async releaseRunLease({ path, handle }) {
          releases++;
          await handle.close();
          if (path === join(primary, 'collection-run.lock'))
            throw new Error('fixture lock cleanup failure');
          await rm(path);
        },
      }),
    ),
  ).rejects.toMatchObject({ code: 'MYOTO_COMMIT_UNCERTAIN' });
  expect(releases).toBe(2);
  const visible = await readLatestComplete(primary);
  for (const root of [primary, backup]) {
    expect(await readdir(join(root, 'manifests'))).toContain(
      visible.id + '.json',
    );
    expect(await readdir(join(root, 'objects'))).toContain(
      visible.encrypted.sha256 + '.encrypted',
    );
  }
  expect(await readdir(primary)).toContain('collection-run.lock');
  expect(await readdir(backup)).not.toContain('collection-run.lock');
  expect(
    (await readdir(primary)).some((name) =>
      name.startsWith('capture-staging-'),
    ),
  ).toBe(false);
});

test('retains the pre-commit error if a run lease also fails to clean up', async () => {
  await writePlan({ checkpointPerGeneration: true });
  const captureFailure = new Error('synthetic pre-commit failure');
  let releases = 0;
  await expect(
    runDurableCollection(
      durable({
        async captureHeavy() {
          throw captureFailure;
        },
        async releaseRunLease({ path, handle }) {
          releases++;
          await handle.close();
          if (path === join(primary, 'collection-run.lock'))
            throw new Error('synthetic secondary cleanup failure');
          await rm(path);
        },
      }),
    ),
  ).rejects.toBe(captureFailure);
  expect(releases).toBe(2);
  expect(await readLatestComplete(primary)).toBeUndefined();
  expect(await readdir(primary)).toContain('collection-run.lock');
  expect(await readdir(backup)).not.toContain('collection-run.lock');
});

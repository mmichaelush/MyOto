import { execFileSync } from 'node:child_process';
import { lstat, readFile, realpath, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { assertPrivateDirectory } from '../storage-topology.mjs';
import { backupWarehouse, restoreWarehouse } from './backup.mjs';
import { historyCoverage } from './history.mjs';
import { chronologyQuality } from './quality.mjs';
import { warehouseId, warehouseVersion } from './schema.mjs';
import {
  coverage,
  delta,
  ingest,
  ingestParts,
  openWarehouse,
} from './warehouse.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));

async function privateDirectory(name) {
  const directory = await realpath(name);
  const rel = relative(await realpath(root), directory);
  if (!rel || (!rel.startsWith('..' + sep) && rel !== '..' && !isAbsolute(rel)))
    throw new Error('Warehouse must be outside the repository');
  if (!(await stat(directory)).isDirectory())
    throw new Error('Expected an existing private directory');
  // Also reject other Git working trees on the same disk.
  const gitRoot = execFileSync(
    'git',
    ['-C', root, 'worktree', 'list', '--porcelain'],
    { encoding: 'utf8' },
  );
  for (const match of gitRoot.matchAll(/^worktree (.+)$/gm)) {
    const path = relative(match[1].trim(), directory);
    if (
      !path ||
      (!path.startsWith('..' + sep) && path !== '..' && !isAbsolute(path))
    )
      throw new Error('Warehouse must be outside all repository worktrees');
  }
  return directory;
}

const validBackupName = (name) => /^[a-z0-9][a-z0-9_-]*\.myotobak$/i.test(name);
const [command, directoryName, first, second, third, ...excess] =
  process.argv.slice(2);
let db;
try {
  if (
    excess.length ||
    (third && command !== 'history-coverage') ||
    !directoryName ||
    ![
      'init',
      'ingest',
      'ingest-parts',
      'coverage',
      'quality',
      'delta',
      'history-coverage',
      'backup',
      'restore',
    ].includes(command)
  )
    throw new Error(
      'Usage: node scripts/warehouse/cli.mjs <init|ingest|ingest-parts|coverage|quality|delta|history-coverage|backup|restore> <private-directory> [arguments]',
    );
  const directory = await privateDirectory(directoryName);
  const path = join(directory, 'warehouse.sqlite');
  const prior = await lstat(path).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (prior && !prior.isFile())
    throw new Error('Expected a regular warehouse file');
  if (command === 'backup' || command === 'restore') {
    await assertPrivateDirectory(directory);
    if (!validBackupName(first) || second)
      throw new Error('Expected a backup filename ending in .myotobak');
    if (command === 'backup') {
      await stat(path);
      db = openWarehouse(path);
      await backupWarehouse(
        db,
        directory,
        join(directory, first),
        process.env.MYOTO_WAREHOUSE_PASSPHRASE,
      );
    } else {
      await restoreWarehouse(
        directory,
        join(directory, first),
        path,
        process.env.MYOTO_WAREHOUSE_PASSPHRASE,
      );
    }
    console.log(
      JSON.stringify({
        status: command === 'backup' ? 'backed up' : 'restored',
      }),
    );
  } else if (command === 'quality') {
    if (first || second) throw new Error('Unexpected quality report argument');
    await stat(path);
    db = new DatabaseSync(path, { readOnly: true });
    if (
      db.prepare('PRAGMA application_id').get().application_id !==
        warehouseId ||
      db.prepare('PRAGMA user_version').get().user_version !== warehouseVersion
    )
      throw new Error('Unsupported warehouse schema version');
    console.log(JSON.stringify(chronologyQuality(db)));
  } else {
    if (command !== 'init') await stat(path);
    db = openWarehouse(path);
    if (command === 'init') {
      console.log(JSON.stringify({ status: 'initialized' }));
    } else if (command === 'ingest') {
      if (!first || !second)
        throw new Error('Expected input and descriptor paths');
      const descriptor = JSON.parse(await readFile(second, 'utf8'));
      console.log(
        JSON.stringify(await ingest(db, directory, first, descriptor)),
      );
    } else if (command === 'ingest-parts') {
      if (!first || second)
        throw new Error('Expected a multipart manifest path');
      const manifest = JSON.parse(
        (await readFile(first, 'utf8')).replace(/^\uFEFF/, ''),
      );
      const parts = manifest.parts.map((part) => ({
        ...part,
        path: resolve(dirname(first), part.path),
      }));
      console.log(
        JSON.stringify(await ingestParts(db, directory, parts, manifest)),
      );
    } else if (command === 'coverage') {
      console.log(JSON.stringify(coverage(db)));
    } else {
      if (
        ![first, second].every(
          (value) => /^\d+$/.test(value) && Number.isSafeInteger(Number(value)),
        )
      )
        throw new Error('Expected two snapshot IDs');
      const from = Number(first);
      const to = Number(second);
      if (command === 'history-coverage') {
        const certificates = third
          ? JSON.parse(await readFile(third, 'utf8'))
          : undefined;
        console.log(
          JSON.stringify(historyCoverage(db, from, to, certificates)),
        );
      } else {
        console.log(JSON.stringify(delta(db, from, to)));
      }
    }
  }
} catch {
  // A malformed record or a system exception can include identifiers or local paths.
  console.error(
    'Warehouse operation failed. Check arguments, input contract, access and free space.',
  );
  process.exitCode = 1;
} finally {
  db?.close();
}

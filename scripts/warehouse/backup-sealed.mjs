import { join, resolve } from 'node:path';
import { backupSealedWarehouse } from './backup.mjs';

const [dir, input, output, bytes, sha, ...extra] = process.argv.slice(2);
const passphrase = process.env.MYOTO_WAREHOUSE_PASSPHRASE;
delete process.env.MYOTO_WAREHOUSE_PASSPHRASE;

try {
  if (
    !dir ||
    !/^[a-z0-9][a-z0-9._-]*\.sqlite$/i.test(input ?? '') ||
    !/^[a-z0-9][a-z0-9_-]*\.myotobak$/i.test(output ?? '') ||
    !/^[1-9]\d{0,15}$/.test(bytes ?? '') ||
    !/^[a-f0-9]{64}$/.test(sha ?? '') ||
    extra.length
  )
    throw new Error('Invalid sealed backup arguments.');
  const root = resolve(dir);
  await backupSealedWarehouse(
    root,
    join(root, input),
    join(root, output),
    passphrase,
    {
      expectedBytes: Number(bytes),
      expectedSha256: sha,
    },
  );
  console.log(JSON.stringify({ status: 'sealed backup created' }));
} catch {
  console.error(
    'Sealed warehouse backup failed. Check approved evidence, private storage and available space.',
  );
  process.exitCode = 1;
}

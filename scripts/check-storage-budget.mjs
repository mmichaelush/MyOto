import { execFileSync } from 'node:child_process';
import { opendir, stat, statfs } from 'node:fs/promises';

const [storageDirectory] = process.argv.slice(2);
const gitObjectsBudgetBytes = 250_000_000;
const pagesBudgetBytes = 500_000_000;

async function directorySize(path) {
  let bytes = 0;
  let files = 0;
  for await (const entry of await opendir(path)) {
    const child = `${path}/${entry.name}`;
    if (entry.isDirectory()) {
      const nested = await directorySize(child);
      bytes += nested.bytes;
      files += nested.files;
    } else if (entry.isFile()) {
      bytes += (await stat(child)).size;
      files++;
    }
  }
  return { files, bytes };
}

const countObjects = execFileSync('git', ['count-objects', '-v'], {
  encoding: 'utf8',
});
const kibibytes = new Map(
  [...countObjects.matchAll(/^(size(?:-pack)?): (\d+)$/gm)].map(
    ([, name, value]) => [name, Number(value)],
  ),
);
if (!kibibytes.has('size') || !kibibytes.has('size-pack')) {
  throw new Error('Could not measure the Git object store.');
}
const gitBytes = (kibibytes.get('size') + kibibytes.get('size-pack')) * 1024;
const pages = await directorySize('dist');
const report = {
  gitObjects: { bytes: gitBytes, budgetBytes: gitObjectsBudgetBytes },
  pages: { ...pages, budgetBytes: pagesBudgetBytes },
};
if (storageDirectory) {
  const { bsize, blocks, bavail } = await statfs(storageDirectory);
  report.local = {
    volumeBytes: bsize * blocks,
    availableBytes: bsize * bavail,
  };
}
console.log(JSON.stringify(report));
if (gitBytes > gitObjectsBudgetBytes || pages.bytes > pagesBudgetBytes)
  process.exitCode = 1;

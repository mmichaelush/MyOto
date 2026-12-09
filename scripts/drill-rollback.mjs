import { fetchStaticForQa, isKnownQaResource } from './qa-fetch-static.mjs';
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { chromium } from 'playwright';
import resources from '../src/data/resources.json' with { type: 'json' };

const [oldPath, oldSha, newPath, newSha] = process.argv.slice(2);
const fullSha = /^[0-9a-f]{40}$/;
assert(
  oldPath &&
    newPath &&
    fullSha.test(oldSha) &&
    fullSha.test(newSha) &&
    oldSha !== newSha &&
    process.argv.length === 6,
  'Usage: node scripts/drill-rollback.mjs <previous-dist> <previous-sha> <candidate-dist> <candidate-sha>',
);
const [previous, candidate] = await Promise.all([
  realpath(oldPath),
  realpath(newPath),
]);
assert.notEqual(
  previous,
  candidate,
  'Use two distinct built artifact directories.',
);
const prefix = '/MyOto/';
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};
function file(urlPath) {
  return urlPath + (!urlPath || urlPath.endsWith('/') ? 'index.html' : '');
}
async function bundleFile(root, urlPath) {
  const path = resolve(root, file(urlPath));
  if (!path.startsWith(root + sep)) return;
  try {
    const physical = await realpath(path);
    if (physical.startsWith(root + sep)) return await readFile(physical);
  } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
  }
}
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const priorMarker = await bundleFile(previous, 'release.json');
const nextMarker = await bundleFile(candidate, 'release.json');
if (priorMarker) assert.equal(JSON.parse(priorMarker).revision, oldSha);
assert(
  nextMarker,
  'Candidate needs the Pages release.json marker from its exact build.',
);
assert.equal(JSON.parse(nextMarker).revision, newSha);

const sharedRoutes = ['', 'models/', 'embed/'];
const snapshots = new Map();
for (const root of [previous, candidate]) {
  const files = new Map();
  for (const urlPath of sharedRoutes) {
    const bytes = await bundleFile(root, urlPath);
    assert(bytes, `Missing built route ${prefix + urlPath}`);
    files.set(urlPath, digest(bytes));
    const assets = [
      ...new Set(
        [
          ...bytes
            .toString('utf8')
            .matchAll(/(?:href|src)="\/MyOto\/(_astro\/[^"?#]+\.(?:css|js))"/g),
        ].map(([, asset]) => asset),
      ),
    ];
    assert(assets.length > 0, `No built asset found for ${prefix + urlPath}`);
    for (const extension of ['.css', '.js']) {
      const assetPath = assets.find((path) => path.endsWith(extension));
      if (!assetPath) continue;
      const asset = await bundleFile(root, assetPath);
      assert(asset, `Missing generated asset ${assetPath}`);
      files.set(assetPath, digest(asset));
    }
  }
  snapshots.set(root, files);
}
let removedOnRollback;
for (const urlPath of [
  'fleet/annual/',
  'source-coverage/',
  ...snapshots.get(candidate).keys(),
]) {
  if (
    (await bundleFile(candidate, urlPath)) &&
    !(await bundleFile(previous, urlPath))
  ) {
    removedOnRollback = urlPath;
    break;
  }
}

let active = previous;
const server = createServer(async (request, response) => {
  try {
    const pathname = decodeURIComponent(
      new URL(request.url, 'http://127.0.0.1').pathname,
    );
    if (
      request.method !== 'GET' ||
      !pathname.startsWith(prefix) ||
      pathname.includes('\\')
    ) {
      response.writeHead(404).end();
      return;
    }
    const urlPath = pathname.slice(prefix.length);
    const type = mime[extname(file(urlPath))];
    const bytes = type && (await bundleFile(active, urlPath));
    if (bytes) {
      response
        .writeHead(200, { 'cache-control': 'no-store', 'content-type': type })
        .end(bytes);
      return;
    }
    response.writeHead(404, { 'cache-control': 'no-store' }).end();
  } catch {
    response.writeHead(400, { 'cache-control': 'no-store' }).end();
  }
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
try {
  const origin = 'http://127.0.0.1:' + server.address().port;
  const base = origin + prefix;
  const browser = await chromium.launch({
    executablePath: process.env.MYOTO_CHROMIUM_EXECUTABLE,
  });
  try {
    for (const [phase, root, marker] of [
      ['baseline', previous, priorMarker],
      ['candidate', candidate, nextMarker],
      ['rollback', previous, priorMarker],
    ]) {
      active = root;
      const files = snapshots.get(root);
      for (const [urlPath, expected] of files) {
        const response = await fetch(new URL(urlPath, base));
        assert.equal(response.status, 200, phase + ': ' + urlPath);
        assert.equal(
          digest(Buffer.from(await response.arrayBuffer())),
          expected,
        );
      }
      const markerResponse = await fetch(base + 'release.json');
      assert.equal(markerResponse.status, marker ? 200 : 404);
      if (marker)
        assert.deepEqual(
          Buffer.from(await markerResponse.arrayBuffer()),
          marker,
        );
      if (removedOnRollback)
        assert.equal(
          (await fetch(new URL(removedOnRollback, base))).status,
          root === candidate ? 200 : 404,
        );
      // Local fixture selector stays inside the closed rollback probe.
      const rollbackSelector = '0069';
      const context = await browser.newContext({ serviceWorkers: 'block' });
      try {
        await context.routeWebSocket(/.*/, (socket) =>
          socket.close({ code: 1008 }),
        );
        await context.route('**/*', async (route) => {
          const url = new URL(route.request().url());
          if (url.origin === origin) return fetchStaticForQa(route, origin);
          if (
            route.request().method() !== 'GET' ||
            url.origin !== 'https://data.gov.il' ||
            url.pathname !== '/api/3/action/datastore_search'
          )
            return route.abort();
          const resource = url.searchParams.get('resource_id');
          if (!isKnownQaResource(url.searchParams, resources))
            return route.abort();
          const lookup = JSON.parse(url.searchParams.get('filters') ?? '{}');
          const records =
            resource === resources.private_cars_1.id &&
            lookup?.mispar_rechev === Number(rollbackSelector)
              ? [
                  {
                    mispar_rechev: lookup.mispar_rechev,
                    tozeret_nm: 'Rollback',
                    kinuy_mishari: 'Synthetic',
                  },
                ]
              : [];
          await route.fulfill({
            headers: { 'access-control-allow-origin': '*' },
            json: { success: true, result: { resource_id: resource, records } },
          });
        });
        const page = await context.newPage();
        await page.goto(base + '?search=' + rollbackSelector);
        await page
          .locator('.vehicle-heading', { hasText: 'Rollback' })
          .waitFor();
      } finally {
        await context.close();
      }
      console.log(
        JSON.stringify({
          phase,
          revision: root === previous ? oldSha : newSha,
          marker: Boolean(marker),
          checked: Object.fromEntries(files),
          removedOnRollback,
        }),
      );
    }
  } finally {
    await browser.close();
  }
} finally {
  await new Promise((done, fail) =>
    server.close((error) => (error ? fail(error) : done())),
  );
}

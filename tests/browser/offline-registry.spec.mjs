import { createServer } from 'node:http';
import { expect, test } from '@playwright/test';
import { installOfflineRegistry } from './fixtures/offline-registry';

const listen = async (server) => {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('No loopback port');
  return `http://127.0.0.1:${address.port}`;
};

const stop = (server) =>
  new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });

test('offline fixture blocks redirects, unknown HTTP requests and WebSockets before arrival', async ({
  browser,
}) => {
  let outsideHits = 0;
  let socketHits = 0;
  let redirectHits = 0;
  let forbiddenPathHits = 0;
  const tripwire = createServer((_, response) => {
    outsideHits++;
    response.end('tripwire');
  });
  tripwire.on('upgrade', (_, socket) => {
    socketHits++;
    socket.destroy();
  });
  const outside = await listen(tripwire);
  const app = createServer((request, response) => {
    if (request.url === '/MyOto/redirect') {
      redirectHits++;
      response.writeHead(302, { Location: outside + '/redirected' }).end();
    } else if (request.url === '/MyOto/') {
      response
        .writeHead(200, { 'content-type': 'text/html' })
        .end('<title>Local fixture</title><link rel=icon href=data:,>');
    } else {
      forbiddenPathHits++;
      response.end();
    }
  });
  const appOrigin = await listen(app);
  const context = await browser.newContext({ serviceWorkers: 'block' });
  try {
    const guard = await installOfflineRegistry(context, {
      appOrigin,
      registry: new Map(),
    });
    const page = await context.newPage();
    await page.goto(appOrigin + '/MyOto/');
    await expect(page).toHaveTitle('Local fixture');
    const outcomes = await page.evaluate(async (target) => {
      const rejects = async (url) =>
        fetch(url).then(
          () => false,
          () => true,
        );
      const redirect = await rejects('/MyOto/redirect');
      const path = await rejects('/outside');
      const external = await rejects(target + '/direct');
      const socket = await new Promise((resolve) => {
        const ws = new WebSocket(target.replace(/^http:/, 'ws:'));
        ws.onopen = () => {
          ws.close();
          resolve(false);
        };
        ws.onerror = ws.onclose = () => resolve(true);
      });
      return { redirect, path, external, socket };
    }, outside);
    expect(outcomes).toEqual({
      redirect: true,
      path: true,
      external: true,
      socket: true,
    });
    expect([redirectHits, forbiddenPathHits, outsideHits, socketHits]).toEqual([
      1, 0, 0, 0,
    ]);
    expect(() => guard.assertNoUnexpectedTraffic()).toThrow(
      /app redirect.*unapproved HTTP destination.*websocket/,
    );
  } finally {
    await context.close();
    await Promise.all([stop(app), stop(tripwire)]);
  }
});

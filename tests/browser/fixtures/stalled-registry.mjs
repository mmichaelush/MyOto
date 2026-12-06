import { createServer } from 'node:http';

// A local-only native transport that deliberately never sends response headers.
export async function startStalledRegistry() {
  let attempts = 0;
  let cancelled = 0;
  const server = createServer((_, response) => {
    attempts++;
    response.once('close', () => cancelled++);
  });
  const close = () =>
    new Promise((resolve) => {
      server.close(() => resolve(undefined));
      server.closeAllConnections();
    });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(undefined));
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    await close();
    throw new Error('Synthetic CKAN stall server did not start');
  }
  return {
    url: `http://127.0.0.1:${address.port}/synthetic-ckan-stall`,
    attempts: () => attempts,
    cancelled: () => cancelled,
    close,
  };
}

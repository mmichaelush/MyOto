import type { BrowserContext } from '@playwright/test';

type RegistryRows = {
  records: Record<string, unknown>[];
  total?: number;
  // Zero is the deliberately malformed wire value in the ownership tests.
  total_was_estimated?: boolean | 0;
  limit?: number;
  fault?: 'wrong-resource' | 'missing-resource';
};

export type OfflineRegistryHandler = (
  query: URLSearchParams,
) =>
  | RegistryRows
  | { status: number }
  | Promise<RegistryRows | { status: number }>;

type Options = {
  appOrigin: string;
  registry: ReadonlyMap<string, OfflineRegistryHandler>;
  onAppRequest?: (path: string) => void | Promise<void>;
  allowInitialBlankPage?: boolean;
};

const registryOrigin = 'https://data.gov.il';
const registryPath = '/api/3/action/datastore_search';

// Use a fresh context with serviceWorkers: 'block'. No other routes should be
// installed on it: page routes can take precedence over context routes.
export async function installOfflineRegistry(
  context: BrowserContext,
  { appOrigin, registry, onAppRequest, allowInitialBlankPage }: Options,
) {
  const app = new URL(appOrigin);
  if (
    appOrigin !== app.origin ||
    app.protocol !== 'http:' ||
    !['127.0.0.1', '[::1]'].includes(app.hostname) ||
    !app.port ||
    context
      .pages()
      .some((page) => !allowInitialBlankPage || page.url() !== 'about:blank') ||
    context.serviceWorkers().length
  ) {
    throw new Error('Offline registry requires a fresh loopback-only context');
  }

  const blocked: string[] = [];
  await context.routeWebSocket(/.*/, (socket) => {
    blocked.push('websocket');
    socket.close({ code: 1008, reason: 'Offline fixture context' });
  });
  await context.route(/.*/, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const deny = (category: string) => {
      blocked.push(category);
      return route.abort('blockedbyclient');
    };
    if (url.username || url.password) return deny('credentials');
    if (
      url.origin === app.origin &&
      url.pathname.startsWith('/MyOto/') &&
      !/%2f|%5c/i.test(url.pathname) &&
      (method === 'GET' || method === 'HEAD')
    ) {
      let status: number;
      let headers: Record<string, string>;
      let body:
        | Awaited<ReturnType<Awaited<ReturnType<typeof route.fetch>>['body']>>
        | undefined;
      try {
        await onAppRequest?.(url.pathname);
        const response = await route.fetch({ maxRedirects: 0, maxRetries: 0 });
        status = response.status();
        if (status >= 300 && status < 400) return deny('app redirect');
        headers = response.headers();
        if (method !== 'HEAD' && status !== 204 && status !== 205) {
          body = await response.body();
          delete headers['content-encoding'];
          delete headers['content-length'];
        }
        delete headers['transfer-encoding'];
      } catch {
        return deny('app request failed');
      }
      // Materialize before fulfilling: Playwright may dispose its temporary
      // fetch response while a navigation is finishing. No UID is sent here.
      return route.fulfill({ status, headers, body });
    }
    if (
      url.origin !== registryOrigin ||
      url.pathname !== registryPath ||
      method !== 'GET'
    )
      return deny('unapproved HTTP destination');

    const ids = url.searchParams.getAll('resource_id');
    const handler = ids.length === 1 ? registry.get(ids[0]) : undefined;
    if (!handler) return deny('unknown registry resource');

    const headers = {
      'access-control-allow-origin': '*',
      'cache-control': 'no-store',
    };
    try {
      const outcome = await handler(url.searchParams);
      if ('status' in outcome) {
        if (
          !Number.isInteger(outcome.status) ||
          outcome.status < 400 ||
          outcome.status > 599
        )
          return deny('invalid mock status');
        return route.fulfill({
          status: outcome.status,
          headers,
          body: 'Synthetic fixture error',
        });
      }
      if (!Array.isArray(outcome.records)) return deny('invalid mock records');
      const { records, limit, total, total_was_estimated, fault } = outcome;
      const envelopeResource =
        fault === 'wrong-resource'
          ? 'offline-intentionally-wrong-resource'
          : fault === 'missing-resource'
            ? undefined
            : ids[0];
      return route.fulfill({
        headers,
        json: {
          success: true,
          result: {
            resource_id: envelopeResource,
            records,
            limit,
            total,
            total_was_estimated,
          },
        },
      });
    } catch {
      return deny('unexpected registry query');
    }
  });
  return {
    assertNoUnexpectedTraffic() {
      if (blocked.length)
        throw new Error(`Offline registry blocked: ${blocked.join(', ')}`);
    },
  };
}

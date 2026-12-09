// Only synthetic QA contexts use this route. Keep navigation on the explicit
// app origin: route.continue would follow server redirects out of the context.
export async function fetchStaticForQa(route, appOrigin) {
  const request = route.request();
  const url = new URL(request.url());
  const method = request.method();
  if (
    url.origin !== appOrigin ||
    url.username ||
    url.password ||
    !['GET', 'HEAD'].includes(method)
  ) {
    return route.abort('blockedbyclient');
  }

  let status, headers, body;
  try {
    const response = await route.fetch({
      maxRedirects: 0,
      maxRetries: 0,
      timeout: 15000,
    });
    status = response.status();
    if (status >= 300 && status < 400) return route.abort('blockedbyclient');
    headers = response.headers();
    if (method !== 'HEAD' && status !== 204 && status !== 205) {
      body = await response.body();
      delete headers['content-encoding'];
      delete headers['content-length'];
    }
    delete headers['transfer-encoding'];
  } catch {
    return route.abort('blockedbyclient');
  }
  return route.fulfill({ status, headers, body });
}

export function isKnownQaResource(params, registry) {
  const ids = params.getAll('resource_id');
  return (
    ids.length === 1 &&
    ids[0] !== '' &&
    Object.values(registry).some((source) => source.id === ids[0])
  );
}

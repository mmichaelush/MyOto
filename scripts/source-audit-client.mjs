import { setTimeout } from 'node:timers/promises';
import registry from '../src/data/resources.json' with { type: 'json' };

export { registry };

const api = 'https://data.gov.il/api/3/action/';
const pagesOrigin = 'https://mmichaelush.github.io';
const pace = 800;
const retryCap = 5000;
const retryableStatuses = new Set([429, 500, 502, 503, 504]);

const numericPlate = { mispar_rechev: 'numeric' };
const textPlate = { mispar_rechev: 'text' };
const model = {
  sug_degem: 'text',
  tozeret_cd: 'numeric',
  degem_cd: 'numeric',
  shnat_yitzur: 'numeric',
};

// CKAN field types from the prior schema audit, limited to contract fields.
const browserFields = {
  private_cars_1: numericPlate,
  private_cars_2: numericPlate,
  personalImport: numericPlate,
  heavy: numericPlate,
  twoWheeled: numericPlate,
  publicTransport: numericPlate,
  offRoad_1: numericPlate,
  offRoad_2: textPlate,
  offRoad_3: textPlate,
  frozen_with_model: numericPlate,
  frozen_no_model: numericPlate,
  history_1: { ...numericPlate, kilometer_test_aharon: 'numeric' },
  history_2: { ...numericPlate, baalut_dt: 'numeric', baalut: 'text' },
  filters: numericPlate,
  safetyDiscount: numericPlate,
  anchors: numericPlate,
  modelDetails: model,
  modelCounts: model,
  importers: model,
  recall: { MISPAR_RECHEV: 'numeric', RECALL_ID: 'numeric' },
  disabledPermit: { 'MISPAR RECHEV': 'numeric' },
  busFleet: { bus_license_id: 'numeric' },
  cme: { mispar_tzama: 'numeric' },
  campaigns: { RECALL_ID: 'numeric' },
  garages: {
    shem_mosah: 'text',
    yishuv: 'text',
    ktovet: 'text',
    telephone: 'text',
    miktzoa: 'text',
  },
  dealers: { shem: 'text', yishuv: 'text', ktovet: 'text' },
};

const serverFields = {
  makers: { tozeret_cd: 'numeric', tozeret_nm: 'text' },
  monthly: {
    sgira_month: 'numeric',
    car_num: 'numeric',
    sug_degem: 'text',
    tozeret_cd: 'numeric',
    degem_cd: 'numeric',
  },
  monthlyNoModel: { sgira_month: 'numeric', car_num: 'numeric' },
  electric: {
    baalut: 'text',
    mahoz_nm: 'text',
    nafa_nm: 'text',
    car_num: 'numeric',
  },
};

export function contractFor(key) {
  return {
    corsRequired: Object.hasOwn(browserFields, key),
    fields: { _id: 'int', ...(browserFields[key] ?? serverFields[key]) },
  };
}

function retryAfterMs(value, now) {
  if (!value) return;
  const delay = /^\d+$/.test(value.trim())
    ? Number(value) * 1000
    : Date.parse(value) - now();
  return Number.isNaN(delay) ? undefined : Math.max(0, delay);
}

export function publicDownload(value) {
  try {
    const url = new URL(value);
    if (url.origin === 'https://data.gov.il' && !url.username && !url.password)
      return url;
  } catch {
    // An absent or malformed provider URL cannot be probed.
  }
}

export function createSourceClient({
  fetcher = fetch,
  wait = setTimeout,
  now = Date.now,
} = {}) {
  let deferred;
  async function request(url, method) {
    if (deferred) return { ...deferred, attempts: 0 };
    let delay = pace;
    for (let attempts = 1; attempts <= 2; attempts++) {
      await wait(delay);
      let response;
      let result;
      try {
        response = await fetcher(url, {
          method,
          signal: AbortSignal.timeout(12000),
          redirect: 'error',
          headers: { Origin: pagesOrigin },
        });
        const allowedOrigin = response.headers.get(
          'access-control-allow-origin',
        );
        const status = response.status;
        const cors = allowedOrigin === '*' || allowedOrigin === pagesOrigin;
        result = { status, cors, attempts, outcome: 'ok' };
        if (!response.ok) {
          result.outcome = status === 429 ? 'rate-limited' : 'http-error';
        } else if (method === 'HEAD') {
          return result;
        } else if (!response.headers.get('content-type')?.includes('json')) {
          result.outcome = 'non-json';
        } else {
          const body = await response.json();
          if (
            body?.success !== true ||
            !body.result ||
            typeof body.result !== 'object'
          )
            return { ...result, outcome: 'api-error' };
          return { ...result, result: body.result };
        }
        await response.body?.cancel().catch(() => {});
      } catch (error) {
        const timeout = error.name === 'TimeoutError';
        result = {
          outcome: timeout
            ? 'timeout'
            : response
              ? 'invalid-json'
              : 'transport-error',
          status: response?.status,
          attempts,
        };
      }

      const transient =
        retryableStatuses.has(result.status) ||
        result.outcome === 'timeout' ||
        result.outcome === 'transport-error';
      const retryAfter = retryAfterMs(
        response?.headers.get('retry-after'),
        now,
      );
      if (transient && retryAfter > retryCap) {
        deferred = {
          outcome: 'retry-deferred',
          status: result.status,
          waitMs: retryAfter,
        };
        return { ...result, outcome: 'retry-deferred', waitMs: retryAfter };
      }
      if (!transient || attempts === 2) {
        if (result.status === 429)
          deferred = {
            outcome: 'rate-limited',
            status: 429,
            waitMs: retryAfter || pace,
          };
        return result;
      }
      delay = Math.max(pace * 2, retryAfter ?? 0);
    }
  }

  return {
    probe(action, parameters) {
      const url = new URL(action, api);
      url.search = new URLSearchParams(parameters);
      return request(url, 'GET');
    },
    download(url) {
      const approved = publicDownload(url);
      return approved
        ? request(approved, 'HEAD')
        : Promise.resolve({ outcome: 'unsupported-origin' });
    },
  };
}

export function valueContracts() {
  return Object.fromEntries(
    Object.entries(browserFields)
      .filter(([key]) => key !== 'garages' && key !== 'dealers')
      .map(([key, fields]) => [
        key,
        key === 'history_1' || key === 'history_2'
          ? ['mispar_rechev']
          : Object.keys(fields),
      ]),
  );
}

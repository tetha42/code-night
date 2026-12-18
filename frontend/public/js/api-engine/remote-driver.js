// remote-driver.js — Aynı kökenli (same-origin) /api'ye fetch ile konuşan sürücü.
//   - zaman aşımı (timeoutMs), çağıran iptali (opts.signal)
//   - GET'lerde geçici hata (ağ, zaman aşımı, 502/503/504) için üstel geri çekilmeli yeniden deneme
//   - yazma (PATCH) asla yeniden denenmez
//   - hata gövdesi {hata:{kod,mesaj}} → NotFoundError / ValidationError / ApiError
// Sürücü arayüzü: method adları = API engine yüzeyi; son argüman isteğe bağlı { signal }.

import { AbortedError, NetworkError, TimeoutError, errorFromResponse } from './errors.js';

const enc = encodeURIComponent;

/** Boş olmayan parametrelerden sorgu metni: {a:1,b:''} → "?a=1" */
export function buildQuery(params = {}) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params || {})) {
    if (v !== undefined && v !== null && v !== '') q.set(k, v);
  }
  const s = q.toString();
  return s ? `?${s}` : '';
}

/** Yüzey: ad → { arity, build(...args) → { method, path, body } } */
export const ROUTES = {
  getGraph: { arity: 0, build: () => ({ path: '/graf' }) },
  getMeta: { arity: 0, build: () => ({ path: '/meta' }) },
  listSettlements: { arity: 1, build: (p) => ({ path: '/yerlesimler' + buildQuery(p) }) },
  getSettlement: { arity: 1, build: (id) => ({ path: `/yerlesimler/${enc(id)}` }) },
  listRoads: { arity: 1, build: (p) => ({ path: '/yollar' + buildQuery(p) }) },
  getRoad: { arity: 1, build: (id) => ({ path: `/yollar/${enc(id)}` }) },
  setRoadStatus: {
    arity: 2, write: true,
    build: (id, { durum, kim, gerekce } = {}) => ({
      method: 'PATCH', path: `/yollar/${enc(id)}/durum`, body: { durum, kim, gerekce },
    }),
  },
  getRoadHistory: { arity: 1, build: (id) => ({ path: `/yollar/${enc(id)}/gecmis` }) },
  getAllHistory: { arity: 0, build: () => ({ path: '/gecmis' }) },
  getWeather: { arity: 1, build: (p) => ({ path: '/hava' + buildQuery(p) }) },
  getRisk: { arity: 1, build: (saat) => ({ path: '/risk' + buildQuery({ saat }) }) },
  getRoute: { arity: 1, build: (p) => ({ path: '/rota' + buildQuery(p) }) },
};

const RETRYABLE_STATUS = new Set([502, 503, 504]);
const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function createRemoteDriver({
  baseUrl = 'api',
  fetchImpl = (...a) => globalThis.fetch(...a),
  timeoutMs = 8000,
  retries = 2,
  backoffMs = 250,
  sleep = defaultSleep,
} = {}) {
  /** Tek deneme: zaman aşımı + dış iptal birleşir. */
  async function attempt(path, { method, body, signal }) {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
    const onAbort = () => controller.abort();
    if (signal) {
      if (signal.aborted) controller.abort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
    try {
      let res;
      try {
        res = await fetchImpl(baseUrl + path, {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: controller.signal,
        });
      } catch (err) {
        if (signal?.aborted) throw new AbortedError();
        if (timedOut || err?.name === 'AbortError' || err?.name === 'TimeoutError') throw new TimeoutError();
        throw new NetworkError();
      }
      let parsed = null;
      const text = await res.text();
      if (text) { try { parsed = JSON.parse(text); } catch { parsed = null; } }
      if (!res.ok) throw errorFromResponse(res.status, parsed);
      return parsed;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  const isTransient = (err) =>
    err instanceof NetworkError || (err?.status !== undefined && RETRYABLE_STATUS.has(err.status));

  async function request(path, { method = 'GET', body, signal } = {}) {
    const maxRetries = method === 'GET' ? retries : 0;
    for (let n = 0; ; n++) {
      try {
        return await attempt(path, { method, body, signal });
      } catch (err) {
        if (n >= maxRetries || !isTransient(err)) throw err;
        await sleep(backoffMs * 2 ** n);
      }
    }
  }

  const driver = { name: 'remote', request };
  for (const [name, route] of Object.entries(ROUTES)) {
    driver[name] = (...args) => {
      const { method = 'GET', path, body } = route.build(...args.slice(0, route.arity));
      const opts = args[route.arity] || {};
      return request(path, { method, body, signal: opts.signal });
    };
  }
  return driver;
}

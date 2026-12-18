// fake-fetch.js — Yönlendirmeli sahte fetch. routes: { 'api/yollar': (req) => Response-benzeri | Error }
// Çağrılar fetch.calls içinde tutulur: { url, method, headers, body, signal }.

export function jsonResponse(status, body, headers = {}) {
  const text = body === undefined ? '' : (typeof body === 'string' ? body : JSON.stringify(body));
  return {
    ok: status >= 200 && status < 300, status,
    headers: { get: (k) => headers[k] ?? headers[k.toLowerCase()] ?? null },
    text: async () => text,
    json: async () => JSON.parse(text),
    arrayBuffer: async () => new TextEncoder().encode(text).buffer,
  };
}

export function createFakeFetch(routes = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const call = { url, method: init.method || 'GET', headers: init.headers || {}, body: init.body, signal: init.signal };
    calls.push(call);
    const handler = routes[url] ?? routes[`${call.method} ${url}`];
    if (!handler) return jsonResponse(404, { hata: { kod: 404, mesaj: 'yok' } });
    if (init.signal?.aborted) { const e = new Error('abort'); e.name = 'AbortError'; throw e; }
    const out = typeof handler === 'function' ? await handler(call) : handler;
    if (out instanceof Error) throw out;
    return out;
  };
  fetchImpl.calls = calls;
  return fetchImpl;
}

/** Sinyal iptal edilene kadar asılı kalan sahte cevap (zaman aşımı/iptal testi) */
export const hang = (call) => new Promise((_, reject) => {
  call.signal?.addEventListener('abort', () => { const e = new Error('abort'); e.name = 'AbortError'; reject(e); });
});

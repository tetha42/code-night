// driver-select.js — Açılışta backend var mı? /health yoklaması (kısa zaman aşımıyla).
// Cevap {ok:true} ise 'remote', aksi halde (ağ hatası, 404, zaman aşımı, JSON değil) 'local'.

/** GÖRELİ adres: site alt yolda (/<repo>/) yayınlansa da sayfanın yanındaki api/health'e gider */
export async function probeBackend({ baseUrl = 'api', fetchImpl = (...a) => globalThis.fetch(...a), timeoutMs = 2000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`${baseUrl}/health`, { signal: controller.signal, cache: 'no-store' });
    if (!res.ok) return false;
    const body = await res.json();
    return body?.ok === true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** @returns {Promise<'remote'|'local'>} */
export async function chooseDriverName(mode, probeOptions) {
  if (mode === 'remote' || mode === 'local') return mode;
  return (await probeBackend(probeOptions)) ? 'remote' : 'local';
}

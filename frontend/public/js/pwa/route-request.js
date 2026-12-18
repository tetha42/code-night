// Pure request router for the service worker: decides which caching strategy a request gets.
// No DOM / service-worker globals here so it can be unit-tested in node.

export const STRATEGY = Object.freeze({
  BYPASS: 'bypass',                       // let the browser handle it, never cache
  NAVIGATION: 'navigation',               // HTML navigation: network, then cached shell, then offline.html
  APP_SHELL: 'app-shell',                 // cache-first with background update
  ASSETS_SWR: 'assets-stale-while-revalidate', // /api/varliklar/*
  API_NETWORK_FIRST: 'api-network-first', // other GET /api/*: short timeout, cached fallback
});

const NEVER_CACHE_PREFIXES = ['/ic/', '/health', '/hava'];

/**
 * @param {string|URL} url absolute URL of the request
 * @param {string} method HTTP method
 * @param {{origin?: string, mode?: string}} [options] origin = SW origin; mode = Request.mode
 * @returns {string} one of STRATEGY values
 */
export function routeRequest(url, method, options = {}) {
  if (String(method).toUpperCase() !== 'GET') return STRATEGY.BYPASS;
  let parsed;
  try { parsed = new URL(url); } catch { return STRATEGY.BYPASS; }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return STRATEGY.BYPASS;
  if (options.origin && parsed.origin !== options.origin) return STRATEGY.BYPASS;

  const path = parsed.pathname;
  if (NEVER_CACHE_PREFIXES.some((p) => path === p.replace(/\/$/, '') || path.startsWith(p))) return STRATEGY.BYPASS;
  if (path === '/api/varliklar' || path.startsWith('/api/varliklar/')) return STRATEGY.ASSETS_SWR;
  if (path === '/api' || path.startsWith('/api/')) return STRATEGY.API_NETWORK_FIRST;
  if (path.endsWith('/sw.js')) return STRATEGY.BYPASS;
  if (options.mode === 'navigate') return STRATEGY.NAVIGATION;
  return STRATEGY.APP_SHELL;
}

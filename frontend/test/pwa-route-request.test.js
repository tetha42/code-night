import test from 'node:test';
import assert from 'node:assert/strict';
import { routeRequest, STRATEGY } from '../public/js/pwa/route-request.js';

const O = 'http://localhost:3000';
const opts = { origin: O };

test('non-GET is never handled', () => {
  for (const m of ['POST', 'PUT', 'DELETE', 'PATCH']) {
    assert.equal(routeRequest(`${O}/api/kapatma`, m, opts), STRATEGY.BYPASS);
    assert.equal(routeRequest(`${O}/css/style.css`, m, opts), STRATEGY.BYPASS);
  }
});

test('/ic/*, /health, /hava bypass', () => {
  assert.equal(routeRequest(`${O}/ic/anything`, 'GET', opts), STRATEGY.BYPASS);
  assert.equal(routeRequest(`${O}/health`, 'GET', opts), STRATEGY.BYPASS);
  assert.equal(routeRequest(`${O}/hava`, 'GET', opts), STRATEGY.BYPASS);
});

test('/api/varliklar uses stale-while-revalidate', () => {
  assert.equal(routeRequest(`${O}/api/varliklar`, 'GET', opts), STRATEGY.ASSETS_SWR);
  assert.equal(routeRequest(`${O}/api/varliklar/seed/yollar.json`, 'GET', opts), STRATEGY.ASSETS_SWR);
});

test('other GET /api/* is network-first', () => {
  assert.equal(routeRequest(`${O}/api/yerlesimler?x=1`, 'GET', opts), STRATEGY.API_NETWORK_FIRST);
  assert.equal(routeRequest(`${O}/api/rota`, 'get', opts), STRATEGY.API_NETWORK_FIRST);
  assert.equal(routeRequest(`${O}/apix/foo`, 'GET', opts), STRATEGY.APP_SHELL);
});

test('static files are app shell; navigations get navigation strategy', () => {
  assert.equal(routeRequest(`${O}/js/app.js`, 'GET', opts), STRATEGY.APP_SHELL);
  assert.equal(routeRequest(`${O}/`, 'GET', { ...opts, mode: 'navigate' }), STRATEGY.NAVIGATION);
  assert.equal(routeRequest(`${O}/`, 'GET', opts), STRATEGY.APP_SHELL);
});

test('cross-origin, bad URLs, non-http and sw.js bypass', () => {
  assert.equal(routeRequest('https://tile.example.com/1/2/3.png', 'GET', opts), STRATEGY.BYPASS);
  assert.equal(routeRequest('not a url', 'GET', opts), STRATEGY.BYPASS);
  assert.equal(routeRequest('chrome-extension://abc/x.js', 'GET'), STRATEGY.BYPASS);
  assert.equal(routeRequest(`${O}/sw.js`, 'GET', opts), STRATEGY.BYPASS);
  assert.equal(routeRequest(new URL(`${O}/api/varliklar`), 'GET'), STRATEGY.ASSETS_SWR);
});

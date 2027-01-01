// Privacy fixes: the operator key is accepted only in the Authorization
// header, and search locations/filters can be sent in a POST JSON body so
// they stay out of request URLs.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.js';
import { createAnalyticsStore } from '../src/analytics.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(path.join(root, rel), 'utf8');

const ADMIN_KEY = 'operator-secret-for-tests-7f3a';
let server;
let base;
const logs = [];

before(async () => {
  const logger = {
    error: (...a) => logs.push(a.map(String).join(' ')),
    warn: (...a) => logs.push(a.map(String).join(' ')),
    info: (...a) => logs.push(a.map(String).join(' ')),
    log: (...a) => logs.push(a.map(String).join(' ')),
  };
  const analytics = createAnalyticsStore({ adminKey: ADMIN_KEY });
  server = createServer(createApp({ logger, analytics }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((r) => server.close(r)));

const post = (route, body, extra = {}) => fetch(base + route, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...(extra.headers ?? {}) },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});

describe('operator key: header only', () => {
  test('GET /api/admin/metrics works with Authorization: Bearer', async () => {
    const res = await fetch(`${base}/api/admin/metrics`, { headers: { authorization: `Bearer ${ADMIN_KEY}` } });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const data = await res.json();
    assert.equal(data.authorized, true);
    assert.ok(!JSON.stringify(data).includes(ADMIN_KEY), 'key is not echoed');
  });

  test('GET /api/admin/metrics?key=<valid> is rejected with 401', async () => {
    const res = await fetch(`${base}/api/admin/metrics?key=${encodeURIComponent(ADMIN_KEY)}`);
    assert.equal(res.status, 401);
    const text = await res.text();
    assert.match(text, /Authorization header/);
    assert.ok(!text.includes(ADMIN_KEY), 'key is not echoed');
    assert.equal(res.headers.get('cache-control'), 'no-store');
  });

  test('a valid header does not rescue a request that also puts the key in the URL', async () => {
    for (const name of ['key', 'KEY', 'Key']) {
      const res = await fetch(`${base}/api/admin/metrics?${name}=${encodeURIComponent(ADMIN_KEY)}`, {
        headers: { authorization: `Bearer ${ADMIN_KEY}` },
      });
      assert.equal(res.status, 401, name);
    }
  });

  test('POST /api/admin/metrics/reset works with the header and rejects ?key=', async () => {
    const viaQuery = await fetch(`${base}/api/admin/metrics/reset?key=${encodeURIComponent(ADMIN_KEY)}`, { method: 'POST' });
    assert.equal(viaQuery.status, 401);
    const wrong = await fetch(`${base}/api/admin/metrics/reset`, { method: 'POST', headers: { authorization: 'Bearer nope' } });
    assert.equal(wrong.status, 401);
    const ok = await fetch(`${base}/api/admin/metrics/reset`, { method: 'POST', headers: { authorization: `Bearer ${ADMIN_KEY}` } });
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('cache-control'), 'no-store');
  });

  test('missing or wrong header is 401', async () => {
    assert.equal((await fetch(`${base}/api/admin/metrics`)).status, 401);
    assert.equal((await fetch(`${base}/api/admin/metrics`, { headers: { authorization: 'Bearer wrong' } })).status, 401);
  });

  test('the operator key is never written to server logs', async () => {
    await fetch(`${base}/api/admin/metrics?key=${encodeURIComponent(ADMIN_KEY)}`);
    await fetch(`${base}/api/admin/metrics`, { headers: { authorization: `Bearer ${ADMIN_KEY}` } });
    assert.ok(!logs.some((line) => line.includes(ADMIN_KEY)), 'key found in logs');
  });

  test('the admin dashboard never puts the key in a URL', () => {
    const src = read('public/js/views/adminMetrics.js');
    assert.doesNotMatch(src, /[?&]key=/);
    assert.doesNotMatch(src, /query\?\.get\?\.\('key'\)/);
    assert.match(src, /fetch\('\/api\/admin\/metrics', \{/);
    assert.match(src, /fetch\('\/api\/admin\/metrics\/reset', \{/);
    const reset = src.slice(src.indexOf("fetch('/api/admin/metrics/reset'"));
    assert.match(reset.slice(0, 200), /Authorization/);
  });
});

describe('search via POST JSON body', () => {
  const samples = [
    ['/api/geocode', 'q=98225', { q: '98225' }],
    ['/api/geocode', 'q=Bellingham%2C%20WA', { q: 'Bellingham, WA' }],
    ['/api/region', 'zip=98225', { zip: '98225' }],
    ['/api/region', 'lat=48.75&lng=-122.48', { lat: 48.75, lng: -122.48 }],
    ['/api/state', 'code=WA', { code: 'WA' }],
    ['/api/health-centers', 'lat=48.75&lng=-122.48&radius=25', { lat: 48.75, lng: -122.48, radius: 25 }],
    ['/api/nearby-summary', 'lat=48.75&lng=-122.48&radius=25', { lat: 48.75, lng: -122.48, radius: 25 }],
    ['/api/providers', 'type=va&lat=48.75&lng=-122.48&radius=50&filter=vetcenter', { type: 'va', lat: 48.75, lng: -122.48, radius: 50, filter: 'vetcenter' }],
    ['/api/virtual-providers', 'state=WA', { state: 'WA' }],
    ['/api/treatment', 'lat=48.75&lng=-122.48&radius=25&kind=sa', { lat: 48.75, lng: -122.48, radius: 25, kind: 'sa' }],
    ['/api/telehealth', 'state=WA&kind=sa', { state: 'WA', kind: 'sa' }],
  ];

  for (const [route, qs, body] of samples) {
    test(`POST ${route} returns the same status and body as GET ?${qs}`, async () => {
      const viaGet = await fetch(`${base}${route}?${qs}`);
      const viaPost = await post(route, body);
      assert.equal(viaPost.status, viaGet.status);
      assert.deepEqual(await viaPost.json(), await viaGet.json());
      assert.equal(viaPost.headers.get('cache-control'), 'no-store');
      assert.equal(viaGet.headers.get('cache-control'), 'no-store');
    });
  }

  test('POST accepts codes as a list, same as the comma-separated GET value', async () => {
    const viaGet = await fetch(`${base}/api/health-centers?lat=48.75&lng=-122.48&radius=10`);
    assert.equal(viaGet.status, 200);
    const a = await post('/api/treatment', { lat: 48.75, lng: -122.48, radius: 25, codes: 'OTP' });
    const b = await post('/api/treatment', { lat: 48.75, lng: -122.48, radius: 25, codes: ['OTP'] });
    assert.equal(a.status, b.status);
    assert.deepEqual(await a.json(), await b.json());
  });

  test('POST applies the same validation as GET', async () => {
    const badGet = await fetch(`${base}/api/health-centers?lat=999&lng=-122.48`);
    const badPost = await post('/api/health-centers', { lat: 999, lng: -122.48 });
    assert.equal(badGet.status, 400);
    assert.equal(badPost.status, 400);
    assert.deepEqual(await badPost.json(), await badGet.json());

    const emptyQ = await post('/api/geocode', {});
    assert.equal(emptyQ.status, 400);
  });

  test('POST bodies go through the same parameter allowlist and PII scrubbing', async () => {
    // Unknown fields are dropped, as unknown query parameters are on GET.
    const clean = await post('/api/region', { zip: '98225' });
    const extra = await post('/api/region', { zip: '98225', email: 'someone@example.org', payer: 'x' });
    assert.equal(extra.status, 200);
    assert.deepEqual(await extra.json(), await clean.json());
  });

  test('POST with a query string is refused so details cannot slip back into the URL', async () => {
    const res = await post('/api/geocode?q=98225', {});
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, /request body/);
  });

  test('malformed or non-object POST bodies get a 400', async () => {
    assert.equal((await post('/api/geocode', '{not json')).status, 400);
    assert.equal((await post('/api/geocode', ['98225'])).status, 400);
    assert.equal((await post('/api/geocode', { q: { nested: true } })).status, 400);
  });

  test('POST is still rejected on routes that do not take search details', async () => {
    for (const route of ['/api/meta', '/api/states', '/api/legal']) {
      const res = await post(route, {});
      assert.equal(res.status, 405, route);
    }
  });

  test('GET stays available for older clients and scripts', async () => {
    assert.equal((await fetch(`${base}/api/geocode?q=98225`)).status, 200);
  });
});

describe('web client keeps locations and filters out of URLs', () => {
  test('api.js and regionsApi.js send searches as POST with no query string', async () => {
    const calls = [];
    const saved = globalThis.fetch;
    globalThis.fetch = async (url, init = {}) => {
      calls.push({ url: String(url), init });
      return { ok: true, status: 200, json: async () => ({}) };
    };
    try {
      const { api } = await import('../public/js/api.js');
      const { regionsApi } = await import('../public/js/regionsApi.js');
      await api.geocode('98225');
      await api.treatment({ lat: 48.751234, lng: -122.481234, radius: 25, kind: 'sa', codes: ['OTP', 'PW'], page: 1 });
      await api.healthCenters({ lat: 48.75, lng: -122.48, radius: 25 });
      await api.nearbySummary({ lat: 48.75, lng: -122.48, radius: 25 });
      await api.providers({ lat: 48.75, lng: -122.48, radius: 25, type: 'va', filter: 'vetcenter' });
      await api.region({ zip: '98225' });
      await api.state('WA');
      await api.virtualProviders({ state: 'WA' });
      await api.telehealth({ state: 'WA', kind: 'sa', codes: ['PW'] });
      await regionsApi.state('OR');
      await regionsApi.regionAt({ lat: 45.52, lng: -122.68 });
      await regionsApi.telehealth({ state: 'OR', codes: [] });
    } finally {
      globalThis.fetch = saved;
    }
    assert.equal(calls.length, 12);
    for (const { url, init } of calls) {
      assert.equal(init.method, 'POST', url);
      assert.ok(!url.includes('?'), `query string in ${url}`);
      assert.match(url, /^\/api\//);
      const body = JSON.parse(init.body);
      assert.equal(typeof body, 'object');
      assert.equal(init.headers['Content-Type'], 'application/json');
    }
    const treatment = JSON.parse(calls[1].init.body);
    assert.equal(treatment.lat, 48.75);
    assert.equal(treatment.lng, -122.48);
    assert.equal(treatment.codes, 'OTP,PW');
    assert.equal(JSON.parse(calls[0].init.body).q, '98225');
  });

  test('the service worker never intercepts or caches POST requests', () => {
    const sw = read('public/sw.js');
    assert.match(sw, /if \(request\.method !== 'GET'\) return;/);
  });
});

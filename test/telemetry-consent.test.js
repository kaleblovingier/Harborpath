import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAnalyticsStore } from '../src/analytics.js';
import { createApp } from '../src/app.js';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

class MockNode {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase();
    this.attributes = {};
    this.children = [];
    this.listeners = {};
    this.dataset = {};
    this.className = '';
    this.checked = false;
    this.disabled = false;
    this.isConnected = true;
    this._text = '';
  }
  get textContent() {
    return this._text + this.children.map((c) => c.textContent).join('');
  }
  set textContent(value) {
    this._text = String(value ?? '');
    this.children = [];
  }
  setAttribute(k, v) { this.attributes[k] = String(v); }
  getAttribute(k) { return this.attributes[k] ?? null; }
  removeAttribute(k) { delete this.attributes[k]; }
  addEventListener(event, fn) { this.listeners[event] = fn; }
  append(...items) {
    for (const item of items) {
      if (item instanceof MockNode) this.children.push(item);
      else {
        const text = new MockNode('#text');
        text._text = String(item);
        this.children.push(text);
      }
    }
  }
  find(predicate) {
    if (predicate(this)) return this;
    for (const child of this.children) {
      const found = child.find(predicate);
      if (found) return found;
    }
    return null;
  }
}

const GLOBALS = ['navigator', 'window', 'document', 'Node', 'localStorage', 'sessionStorage', 'fetch'];
let saved;
let store;
let beacons;
let fetches;
let counter = 0;
let rootNode;

function setGlobal(name, value) {
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}

function memoryStorage() {
  const data = new Map();
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => { data.set(k, String(v)); },
    removeItem: (k) => { data.delete(k); },
    clear: () => { data.clear(); },
  };
}

beforeEach(() => {
  saved = Object.fromEntries(GLOBALS.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  store = memoryStorage();
  beacons = [];
  fetches = [];
  rootNode = new MockNode('body');
  setGlobal('localStorage', store);
  setGlobal('sessionStorage', memoryStorage());
  setGlobal('Node', MockNode);
  setGlobal('window', new EventTarget());
  setGlobal('navigator', {
    userAgent: 'test',
    doNotTrack: null,
    globalPrivacyControl: false,
    sendBeacon(url, blob) {
      beacons.push({ url, json: blob.text().then(JSON.parse) });
      return true;
    },
  });
  setGlobal('document', {
    createElement: (tag) => new MockNode(tag),
    getElementById: (id) => rootNode.find((n) => n.attributes.id === id),
  });
  setGlobal('fetch', async (url, options) => {
    fetches.push({ url, options });
    return { ok: true };
  });
});

afterEach(() => {
  for (const k of GLOBALS) {
    if (saved[k]) Object.defineProperty(globalThis, k, saved[k]);
    else delete globalThis[k];
  }
});

async function load() {
  counter += 1;
  return import('../public/js/telemetry.js?consent-test=' + counter);
}

function trackAll(tm) {
  tm.trackPageView('overdose');
  tm.trackHotlineClick('988_suicide_crisis');
  tm.trackToolInteraction('asam_assessment');
}

const sent = () => Promise.all(beacons.map((b) => b.json));
const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

describe('Telemetry consent', () => {
  it('is off by default and sends or queues nothing', async () => {
    const tm = await load();
    assert.equal(tm.isTelemetryEnabled(), false);
    trackAll(tm);
    tm.flushTelemetry();
    await tick();
    assert.equal(beacons.length, 0);
    assert.equal(fetches.length, 0);
    assert.equal(tm.getPendingTelemetryCount(), 0);
    assert.equal(store.getItem(tm.TELEMETRY_CONSENT_KEY), null);

    for (const value of ['1', 'true', 'yes']) {
      store.setItem(tm.TELEMETRY_CONSENT_KEY, value);
      trackAll(tm);
    }
    tm.flushTelemetry();
    assert.equal(beacons.length, 0);
  });

  it('sends only subsequent events after opt-in and remembers the choice', async () => {
    const tm = await load();
    tm.trackPageView('before-consent');
    assert.equal(tm.setTelemetryConsent(true), true);
    assert.equal(tm.isTelemetryEnabled(), true);
    tm.trackPageView('#/overdose?x=1');
    await tick();
    assert.deepEqual(await sent(), [
      { type: 'pageview', path: 'overdose', lang: 'en', platform: 'desktop', consent: true },
    ]);
    assert.equal(beacons[0].url, '/api/telemetry/event');

    const reloaded = await load();
    assert.equal(reloaded.isTelemetryEnabled(), true);
    reloaded.trackHotlineClick('988_suicide_crisis');
    reloaded.trackToolInteraction('asam_assessment');
    reloaded.flushTelemetry();
    assert.deepEqual((await sent()).slice(1), [
      { type: 'hotline', label: '988_suicide_crisis', lang: 'en', platform: 'desktop', consent: true },
      { type: 'tool', label: 'asam_assessment', lang: 'en', platform: 'desktop', consent: true },
    ]);
  });

  it('stops immediately on opt-out, clears queued events, and can opt in again', async () => {
    const tm = await load();
    tm.setTelemetryConsent(true);
    trackAll(tm);
    assert.equal(tm.getPendingTelemetryCount(), 3);

    assert.equal(tm.setTelemetryConsent(false), true);
    assert.equal(tm.getPendingTelemetryCount(), 0);
    assert.equal(tm.isTelemetryEnabled(), false);
    trackAll(tm);
    await tick();
    assert.equal(beacons.length, 0);
    assert.equal(fetches.length, 0);

    const reloaded = await load();
    assert.equal(reloaded.isTelemetryEnabled(), false);

    tm.setTelemetryConsent(true);
    assert.equal(tm.getPendingTelemetryCount(), 0);
    tm.trackPageView('home');
    tm.flushTelemetry();
    assert.deepEqual((await sent()).map((e) => e.path), ['home']);
  });

  it('uses fetch fallback only with consent and aborts it on opt-out', async () => {
    const tm = await load();
    navigator.sendBeacon = () => false;
    let signal;
    globalThis.fetch = (url, options) => {
      fetches.push({ url, options });
      signal = options.signal;
      return new Promise(() => {});
    };
    tm.trackPageView('home');
    tm.flushTelemetry();
    assert.equal(fetches.length, 0);

    tm.setTelemetryConsent(true);
    tm.trackPageView('home');
    tm.flushTelemetry();
    assert.equal(fetches.length, 1);
    assert.equal(JSON.parse(fetches[0].options.body).consent, true);
    tm.setTelemetryConsent(false);
    assert.equal(signal.aborted, true);
    tm.trackPageView('home');
    tm.flushTelemetry();
    assert.equal(fetches.length, 1);
  });

  it('honors opt-out in another tab before sending queued events', async () => {
    const first = await load();
    const second = await load();
    first.setTelemetryConsent(true);
    first.trackPageView('home');
    second.setTelemetryConsent(false);
    const event = new Event('storage');
    Object.defineProperty(event, 'key', { value: first.TELEMETRY_CONSENT_KEY });
    window.dispatchEvent(event);
    assert.equal(first.getPendingTelemetryCount(), 0);
    first.flushTelemetry();
    assert.equal(beacons.length, 0);
  });

  const signals = [
    ['Global Privacy Control', () => { navigator.globalPrivacyControl = true; }, () => { navigator.globalPrivacyControl = false; }],
    ['Do Not Track', () => { navigator.doNotTrack = '1'; }, () => { navigator.doNotTrack = null; }],
    ['legacy window Do Not Track', () => { window.doNotTrack = '1'; }, () => { delete window.doNotTrack; }],
  ];
  for (const [name, enable, remove] of signals) {
    it(name + ' forces telemetry off and overrides saved consent', async () => {
      const tm = await load();
      enable();
      assert.equal(tm.isDntActive(), true);
      assert.equal(tm.setTelemetryConsent(true), false);
      assert.equal(tm.isTelemetryEnabled(), false);
      trackAll(tm);
      tm.flushTelemetry();
      assert.equal(beacons.length, 0);

      remove();
      assert.equal(tm.setTelemetryConsent(true), true);
      trackAll(tm);
      assert.equal(tm.getPendingTelemetryCount(), 3);
      enable();
      tm.flushTelemetry();
      assert.equal(tm.getPendingTelemetryCount(), 0);
      assert.equal(tm.isTelemetryEnabled(), false);
      assert.equal(beacons.length, 0);
      assert.equal(fetches.length, 0);

      remove();
      assert.equal(tm.isTelemetryEnabled(), false, 'removing the signal must not resume without a new opt-in');
    });
  }

  it('fails closed when storage cannot save consent and stays off if opt-out cannot be saved', async () => {
    const tm = await load();
    const setItem = store.setItem;
    store.setItem = () => { throw new Error('blocked'); };
    assert.equal(tm.setTelemetryConsent(true), false);
    trackAll(tm);
    tm.flushTelemetry();
    assert.equal(beacons.length, 0);

    store.setItem = setItem;
    tm.setTelemetryConsent(true);
    store.setItem = () => { throw new Error('blocked'); };
    store.removeItem = () => { throw new Error('blocked'); };
    assert.equal(tm.setTelemetryConsent(false), false);
    trackAll(tm);
    tm.flushTelemetry();
    assert.equal(beacons.length, 0);
  });

  it('Quick exit clears consent and queued events', async () => {
    const { runQuickExitHandlers, TELEMETRY_CONSENT_KEY } = await import('../public/js/state.js');
    const tm = await load();
    tm.setTelemetryConsent(true);
    trackAll(tm);
    runQuickExitHandlers();
    assert.equal(store.getItem(TELEMETRY_CONSENT_KEY), null);
    assert.equal(tm.getPendingTelemetryCount(), 0);
    trackAll(tm);
    await tick();
    assert.equal(beacons.length, 0);
  });
});

describe('Telemetry server consent', () => {
  async function post(payload, headers = {}) {
    const analytics = createAnalyticsStore({ adminKey: 'consent-test-key' });
    const app = createApp({
      meta: { sources: {}, builtAt: '2026-11-08T00:00:00Z' },
      sources: {},
      upstream: {},
      analytics,
    });
    let status = 0;
    const req = {
      method: 'POST',
      url: '/api/telemetry/event',
      headers: { 'content-type': 'application/json', ...headers },
      on(event, cb) {
        if (event === 'data') cb(Buffer.from(JSON.stringify(payload)));
        if (event === 'end') cb();
      },
    };
    const res = {
      writeHead(s) { status = s; },
      end() {},
    };
    await app(req, res);
    return { status, events: analytics.getMetrics('consent-test-key').summary.totalEvents };
  }

  const event = { type: 'pageview', path: 'overdose', lang: 'en', platform: 'desktop' };

  it('records events only when the request carries explicit consent', async () => {
    assert.deepEqual(await post({ ...event, consent: true }), { status: 200, events: 1 });
    for (const payload of [event, { ...event, consent: false }, { ...event, consent: 'true' }, null, []]) {
      assert.deepEqual(await post(payload), { status: 403, events: 0 });
    }
  });

  it('discards events that carry Do Not Track or Global Privacy Control', async () => {
    for (const headers of [{ dnt: '1' }, { 'sec-gpc': '1' }]) {
      assert.deepEqual(await post({ ...event, consent: true }, headers), { status: 403, events: 0 });
    }
  });
});

describe('Privacy page usage stats control and copy', () => {
  async function render() {
    const { privacyView } = await import('../public/js/views/core.js');
    rootNode = new MockNode('body');
    const view = privacyView();
    rootNode.append(view);
    return { view, box: document.getElementById('telemetry-toggle') };
  }

  it('renders an unchecked control that opts in and opts out', async () => {
    const { isTelemetryEnabled, TELEMETRY_CONSENT_KEY } = await import('../public/js/telemetry.js');
    const { box } = await render();
    assert.ok(box);
    assert.equal(box.attributes.type, 'checkbox');
    assert.equal(box.checked, false);
    assert.equal(box.disabled, false);

    box.checked = true;
    box.listeners.change();
    assert.equal(isTelemetryEnabled(), true);
    assert.equal(store.getItem(TELEMETRY_CONSENT_KEY), 'opted-in');

    const again = await render();
    assert.equal(again.box.checked, true);
    again.box.checked = false;
    again.box.listeners.change();
    assert.equal(isTelemetryEnabled(), false);
    assert.equal(store.getItem(TELEMETRY_CONSENT_KEY), 'opted-out');
  });

  it('disables the control when the browser sends GPC', async () => {
    navigator.globalPrivacyControl = true;
    const { box } = await render();
    assert.equal(box.checked, false);
    assert.equal(box.disabled, true);
    assert.match(document.getElementById('telemetry-status').textContent, /Global Privacy Control/);
  });

  it('describes optional telemetry accurately in English and Spanish', async () => {
    const { default: es } = await import('../public/js/locales/es.js');
    const { useDictionary } = await import('../public/js/i18n.js');
    const { view } = await render();
    const text = view.textContent;
    assert.doesNotMatch(text, /\bno accounts, cookies, analytics/i);
    assert.doesNotMatch(text, /\bno ads, analytics\b/i);
    assert.doesNotMatch(text, /\bno analytics\b|\b(?:no tracking|zero tracking)\b/i);
    for (const field of ['type:', 'path:', 'label:', 'lang:', 'platform:', 'consent:']) {
      assert.ok(text.includes(field), 'privacy page should name ' + field);
    }
    assert.match(text, /Off by default/);
    assert.match(text, /30 most recent/);
    assert.match(text, /uncheck/);

    try {
      useDictionary('es', es);
      const spanish = (await render()).view.textContent;
      assert.doesNotMatch(spanish, /Sin cuentas, cookies, analíticas|No hay anuncios, analíticas, píxeles/i);
      assert.match(spanish, /Compartir estadísticas de uso opcionales con HarborPath/);
      assert.ok(spanish.includes('consent:'));
    } finally {
      useDictionary('en', {});
    }

    const index = read('public/index.html');
    const home = read('public/js/views/core.js');
    assert.doesNotMatch(index, /no tracking/i);
    assert.doesNotMatch(home, /no sign-up, ads, or tracking|no ads, no tracking|No accounts, cookies, analytics/i);
  });
});

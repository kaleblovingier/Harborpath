/**
 * Privacy-First Client Telemetry & Analytics Dispatcher (public/js/telemetry.js)
 *
 * Off by default. Sends a usage event to the HarborPath server only after the
 * visitor explicitly opts in on the Privacy page:
 * - Strictly respects Do Not Track (DNT) / Global Privacy Control (GPC).
 * - Transmits only route IDs, emergency hotline IDs, tool IDs, language, platform,
 *   and the visitor's consent flag.
 * - Completely shut down when Quick Exit is invoked.
 * - Fire-and-forget delivery via navigator.sendBeacon or fetch with keepalive.
 */

import { getLang } from './i18n.js';
import { onQuickExit, TELEMETRY_CONSENT_KEY, telemetryConsentStorage } from './state.js';

export { TELEMETRY_CONSENT_KEY };

const OPTED_IN = 'opted-in';
const OPTED_OUT = 'opted-out';
const MAX_QUEUE = 50;

let telemetryDisabled = false;
let consentRevoked = false;
const queue = [];
const inFlight = new Set();
const changeListeners = new Set();
let flushTimer = null;

function clearPending() {
  queue.length = 0;
  if (flushTimer !== null) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  for (const controller of inFlight) {
    try { controller.abort(); } catch { /* ignore */ }
  }
  inFlight.clear();
}

function notifyChange() {
  for (const fn of [...changeListeners]) {
    try { fn(); } catch { /* analytics must never disrupt user experience */ }
  }
}

/** Subscribe to consent changes. Returns an unsubscribe function. */
export function onTelemetryChange(fn) {
  changeListeners.add(fn);
  return () => changeListeners.delete(fn);
}

/** Stop telemetry for the rest of this page's lifetime and erase stored consent. */
export function resetTelemetryState() {
  telemetryDisabled = true;
  clearPending();
  try { telemetryConsentStorage.remove(); } catch { /* ignore */ }
}

// Instantly cease all telemetry if Quick Exit is triggered
onQuickExit(resetTelemetryState);

function signalOn(value) {
  return value === '1' || value === 'yes';
}

/** Detect if client has active Do Not Track (DNT) or Global Privacy Control (GPC). */
export function isDntActive() {
  if (typeof navigator === 'undefined') return false;
  return (
    signalOn(navigator.doNotTrack) ||
    signalOn(navigator.msDoNotTrack) ||
    (typeof window !== 'undefined' && signalOn(window.doNotTrack)) ||
    navigator.globalPrivacyControl === true
  );
}

/** True only while a saved, explicit opt-in is active and no privacy signal overrides it. */
export function isTelemetryEnabled() {
  if (telemetryDisabled || consentRevoked) {
    clearQueueOnly();
    return false;
  }
  if (isDntActive()) {
    // A privacy signal overrides and revokes earlier consent. If the signal is
    // later removed, the visitor must opt in again.
    clearPending();
    try {
      if (telemetryConsentStorage.get() === OPTED_IN) {
        telemetryConsentStorage.set(OPTED_OUT);
      }
    } catch {
      consentRevoked = true;
    }
    return false;
  }
  try {
    if (telemetryConsentStorage.get() === OPTED_IN) return true;
  } catch { /* blocked storage: fail closed */ }
  clearQueueOnly();
  return false;
}

function clearQueueOnly() {
  if (queue.length === 0 && flushTimer === null) return;
  queue.length = 0;
  if (flushTimer !== null) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
}

export function isTelemetryExitDisabled() {
  return telemetryDisabled;
}

/**
 * Save the visitor's explicit choice in this browser.
 * @param {boolean} enabled
 * @returns {boolean} true if the choice was saved as requested
 */
export function setTelemetryConsent(enabled) {
  let saved = false;
  if (enabled === true) {
    if (!telemetryDisabled && !isDntActive()) {
      try {
        telemetryConsentStorage.set(OPTED_IN);
        consentRevoked = false;
        saved = true;
      } catch { /* fail closed */ }
    }
  } else {
    // Stop immediately, before touching storage.
    consentRevoked = true;
    clearPending();
    try {
      telemetryConsentStorage.set(OPTED_OUT);
      saved = true;
    } catch {
      try {
        telemetryConsentStorage.remove();
        saved = true;
      } catch { /* remains off in memory */ }
    }
    if (saved) consentRevoked = false;
  }
  notifyChange();
  return saved;
}

/** Number of events waiting to be sent. */
export function getPendingTelemetryCount() {
  return queue.length;
}

/** Detect client device modality without collecting hardware identifiers. */
export function detectPlatform() {
  if (typeof navigator === 'undefined') return 'desktop';
  if (navigator.standalone === true) return 'ios_pwa';
  if (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) {
    return 'android_pwa';
  }
  if (/Mobile|Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '')) {
    return 'mobile_web';
  }
  return 'desktop';
}

/** Safe fire-and-forget POST to telemetry endpoint. */
function sendBeacon(payload) {
  if (!isTelemetryEnabled()) return;

  try {
    const data = JSON.stringify(payload);
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      const blob = new Blob([data], { type: 'application/json' });
      const sent = navigator.sendBeacon('/api/telemetry/event', blob);
      if (sent) return;
    }
    if (!isTelemetryEnabled()) return;
    if (typeof fetch === 'function') {
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      if (controller) inFlight.add(controller);
      const done = () => { if (controller) inFlight.delete(controller); };
      try {
        fetch('/api/telemetry/event', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: data,
          keepalive: true,
          credentials: 'omit',
          ...(controller ? { signal: controller.signal } : {}),
        }).then(done, done);
      } catch {
        done();
      }
    }
  } catch {
    // Fail-safe silent catch
  }
}

/** Send waiting events, rechecking consent for each one. */
export function flushTelemetry() {
  if (flushTimer !== null) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  while (queue.length > 0) {
    if (!isTelemetryEnabled()) {
      clearPending();
      return;
    }
    const payload = queue.shift();
    sendBeacon(payload);
  }
}

function enqueue(payload) {
  if (!isTelemetryEnabled()) return;
  if (queue.length >= MAX_QUEUE) queue.shift();
  queue.push({ ...payload, consent: true });
  if (flushTimer === null) flushTimer = setTimeout(flushTelemetry, 0);
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  // Another tab changed the choice: drop anything waiting if it turned stats off.
  window.addEventListener('storage', (event) => {
    if (event.key !== null && event.key !== undefined && event.key !== TELEMETRY_CONSENT_KEY) return;
    if (!isTelemetryEnabled()) clearPending();
    notifyChange();
  });
  window.addEventListener('pagehide', () => {
    if (queue.length > 0) flushTelemetry();
  });
}

/**
 * Record a route impression.
 * @param {string} routePath - The normalized route (e.g. 'overdose', 'tools', 'match')
 */
export function trackPageView(routePath) {
  if (!isTelemetryEnabled()) return;
  enqueue({
    type: 'pageview',
    path: String(routePath || 'home').replace(/^#\/?/, '').split('?')[0] || 'home',
    lang: getLang(),
    platform: detectPlatform(),
  });
}

/**
 * Record an emergency hotline button click.
 * @param {string} hotlineId - Identifier (e.g. '988_suicide_crisis', '911_emergency', 'never_use_alone')
 */
export function trackHotlineClick(hotlineId) {
  if (!isTelemetryEnabled()) return;
  enqueue({
    type: 'hotline',
    label: String(hotlineId || 'emergency'),
    lang: getLang(),
    platform: detectPlatform(),
  });
}

/**
 * Record a clinical decision tool interaction.
 * @param {string} toolId - Tool identifier (e.g. 'asam_assessment', 'overdose_pacer')
 */
export function trackToolInteraction(toolId) {
  if (!isTelemetryEnabled()) return;
  enqueue({
    type: 'tool',
    label: String(toolId || 'tool'),
    lang: getLang(),
    platform: detectPlatform(),
  });
}

export function disableTelemetry() {
  telemetryDisabled = true;
  clearPending();
}

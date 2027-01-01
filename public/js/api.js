// All network calls go to HarborPath's own origin. The server forwards
// treatment searches to SAMHSA with coordinates rounded to about 1 km.

import { getLang } from './i18n.js';

/**
 * Headers for HarborPath's own JSON endpoints. Accept-Language carries the
 * interface language (only "en" or "es"), so the opt-in offline worker can
 * answer a live search made with no signal in the language on screen, even
 * after the browser has restarted the worker and it has lost the language
 * the page last told it.
 */
export function jsonHeaders() {
  return { Accept: 'application/json', 'Accept-Language': getLang() };
}

export class ApiError extends Error {
  constructor(message, { status, fallbackUrl } = {}) {
    super(message);
    this.status = status;
    this.fallbackUrl = fallbackUrl;
  }
}

async function getJson(path, params, signal) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params ?? {})) {
    if (v !== null && v !== undefined && v !== '') qs.set(k, String(v));
  }
  const query = qs.toString();
  const url = query ? `${path}?${query}` : path;
  let res;
  try {
    res = await fetch(url, { signal, headers: jsonHeaders() });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new ApiError('You appear to be offline. Check your connection and try again.');
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(body.error || `Request failed (${res.status})`, { status: res.status, fallbackUrl: body.fallbackUrl });
  return body;
}

/**
 * POST a JSON body to one of HarborPath's own search endpoints. Locations
 * (typed ZIP codes or place names, rounded coordinates) and health-service
 * filters travel in the body, never in the URL, so they are not written to
 * hosting access logs. The server applies the same validation as for GET.
 */
export async function postJson(path, params, signal) {
  const body = {};
  for (const [k, v] of Object.entries(params ?? {})) {
    if (v !== null && v !== undefined && v !== '') body[k] = v;
  }
  let res;
  try {
    res = await fetch(path, {
      method: 'POST',
      signal,
      cache: 'no-store',
      headers: { ...jsonHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new ApiError('You appear to be offline. Check your connection and try again.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error || `Request failed (${res.status})`, { status: res.status, fallbackUrl: data.fallbackUrl });
  return data;
}

export const round2 = (n) => Math.round(n * 100) / 100;
export const round = round2;

export const api = {
  geocode: (q, signal) => postJson('/api/geocode', { q }, signal),
  meta: (signal) => getJson('/api/meta', null, signal),
  treatment: ({ lat, lng, radius, kind, codes = [], page }, signal) =>
    postJson('/api/treatment', {
      lat: round2(lat),
      lng: round2(lng),
      radius,
      kind,
      codes: Array.isArray(codes) ? codes.join(',') : codes,
      page,
    }, signal),
  healthCenters: ({ lat, lng, radius }, signal) =>
    postJson('/api/health-centers', { lat: round2(lat), lng: round2(lng), radius }, signal),
  nearbySummary: ({ lat, lng, radius } = {}, signal) =>
    postJson('/api/nearby-summary', { lat: round2(lat), lng: round2(lng), radius }, signal),
  providers: ({ lat, lng, radius, kind, type, filter }, signal) =>
    postJson('/api/providers', {
      lat: round2(lat),
      lng: round2(lng),
      radius,
      type: type ?? kind,
      kind: kind ?? type,
      filter,
    }, signal),
  region: ({ zip, lat, lng } = {}, signal) =>
    postJson('/api/region', {
      zip,
      lat: lat === undefined || lat === null ? null : round2(lat),
      lng: lng === undefined || lng === null ? null : round2(lng),
    }, signal),
  states: (signal) => getJson('/api/states', null, signal),
  state: (code, signal) =>
    postJson('/api/state', { code: typeof code === 'object' && code !== null ? code.code : code }, signal),
  virtualProviders: ({ state } = {}, signal) => postJson('/api/virtual-providers', { state }, signal),
  telehealth: ({ state, lat, lng, kind, codes = [], page = 1 } = {}, signal) =>
    postJson('/api/telehealth', {
      state,
      lat: lat === undefined || lat === null ? null : round2(lat),
      lng: lng === undefined || lng === null ? null : round2(lng),
      kind,
      codes: Array.isArray(codes) ? codes.join(',') : codes,
      page,
    }, signal),
};

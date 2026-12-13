'use strict';

/**
 * Road routing for the delivery line: fixed OSRM endpoint (never a client-supplied URL),
 * coordinates restricted to the service area, SQLite cache, timeout and straight-line fallback.
 */
const { CENTER, MAX_RADIUS_KM } = require('./config');
const { haversineKm } = require('./utils/geo');
const sqlite = require('./sqlite');
const { DB_PATH } = require('./store');

const OSRM_BASE_URL = String(process.env.OSRM_BASE_URL || 'https://router.project-osrm.org').replace(/\/+$/, '');
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 4000;
const MIN_GAP_MS = 1000; // OSRM public demo server policy: max 1 request/second
const MAX_POINTS = 600;

let fetcher = (...args) => fetch(...args);
let lastCallAt = 0;
let queue = Promise.resolve();
let pending = 0;
const MAX_PENDING = 20;
const inflight = new Map();

function setRouteFetcher(fn) {
  fetcher = fn || ((...args) => fetch(...args));
}

function inServiceArea(lat, lng) {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180 &&
    haversineKm(CENTER.lat, CENTER.lng, lat, lng) <= MAX_RADIUS_KM + 15
  );
}

function round4(n) {
  return Math.round(n * 10000) / 10000;
}

function straightFallback(from, to) {
  return {
    routeType: 'straight_fallback',
    distanceKm: Math.round(haversineKm(from.lat, from.lng, to.lat, to.lng) * 100) / 100,
    durationMin: null,
    coordinates: [
      [from.lat, from.lng],
      [to.lat, to.lng]
    ]
  };
}

function thin(coords) {
  if (coords.length <= MAX_POINTS) return coords;
  const step = Math.ceil(coords.length / MAX_POINTS);
  const out = coords.filter((_, i) => i % step === 0);
  out.push(coords[coords.length - 1]);
  return out;
}

async function callOsrm(from, to) {
  const url = `${OSRM_BASE_URL}/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson&alternatives=false&steps=false`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetcher(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'BanDoBanHangThangDien/4.4 (delivery route preview)' }
    });
    if (!res.ok) throw new Error(`OSRM HTTP ${res.status}`);
    const data = await res.json();
    const route = data && data.code === 'Ok' && Array.isArray(data.routes) ? data.routes[0] : null;
    const line = route && route.geometry && Array.isArray(route.geometry.coordinates) ? route.geometry.coordinates : null;
    if (!line || line.length < 2) throw new Error('OSRM trả về lộ trình rỗng');
    const coordinates = thin(
      line
        .filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))
        .map((p) => [Math.round(p[1] * 1e5) / 1e5, Math.round(p[0] * 1e5) / 1e5])
    );
    return {
      routeType: 'road',
      distanceKm: Math.round((Number(route.distance) || 0) / 10) / 100,
      durationMin: Math.max(1, Math.round((Number(route.duration) || 0) / 60)),
      coordinates
    };
  } finally {
    clearTimeout(timer);
  }
}

// Serialize outbound calls and keep >= 1s between them
function throttled(fn) {
  if (pending >= MAX_PENDING) return Promise.reject(new Error('ROUTE_QUEUE_FULL'));
  pending++;
  const run = queue.then(async () => {
    const wait = lastCallAt + MIN_GAP_MS - Date.now();
    if (wait > 0 && process.env.NODE_ENV !== 'test') await new Promise((r) => setTimeout(r, wait));
    lastCallAt = Date.now();
    return fn();
  });
  queue = run.catch(() => {});
  return run.finally(() => {
    pending--;
  });
}

async function getRoute(rawFrom, rawTo) {
  const from = { lat: round4(Number(rawFrom.lat)), lng: round4(Number(rawFrom.lng)) };
  const to = { lat: round4(Number(rawTo.lat)), lng: round4(Number(rawTo.lng)) };
  if (!inServiceArea(from.lat, from.lng) || !inServiceArea(to.lat, to.lng)) {
    const err = new Error('Tọa độ nằm ngoài vùng phục vụ của bản đồ.');
    err.code = 'ROUTE_OUT_OF_AREA';
    throw err;
  }
  const key = `${from.lat},${from.lng}>${to.lat},${to.lng}`;
  const cached = sqlite.routeCacheGet(DB_PATH, key, CACHE_TTL_MS);
  if (cached) return { ...cached, cached: true };
  if (inflight.has(key)) return inflight.get(key);
  const job = (async () => {
    try {
      const route = await throttled(() => callOsrm(from, to));
      sqlite.routeCacheSet(DB_PATH, key, route, CACHE_TTL_MS);
      return route;
    } catch (err) {
      return straightFallback(from, to);
    } finally {
      inflight.delete(key);
    }
  })();
  inflight.set(key, job);
  return job;
}

module.exports = { getRoute, setRouteFetcher, inServiceArea };

'use strict';

const { CENTER, MAX_RADIUS_KM } = require('../config');

const EARTH_RADIUS_KM = 6371;

function toRad(deg) {
  return (deg * Math.PI) / 180;
}

function roundKm(value) {
  return Math.round(Number(value) * 100) / 100;
}

function isValidLatLng(lat, lng) {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

function haversineKm(lat1, lng1, lat2, lng2) {
  const aLat = Number(lat1);
  const aLng = Number(lng1);
  const bLat = Number(lat2);
  const bLng = Number(lng2);

  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);

  const h =
    sinDLat * sinDLat +
    Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * sinDLng * sinDLng;

  const c = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
  return EARTH_RADIUS_KM * c;
}

function validateWithinCoverage(rawLat, rawLng, center = CENTER, maxRadiusKm = MAX_RADIUS_KM) {
  const lat = Number(rawLat);
  const lng = Number(rawLng);

  if (!isValidLatLng(lat, lng)) {
    return {
      ok: false,
      error: 'Tọa độ bản đồ (lat, lng) không hợp lệ. Vui lòng chấm chọn vị trí trên bản đồ.'
    };
  }

  const exactDist = haversineKm(center.lat, center.lng, lat, lng);
  const distanceFromCenterKm = roundKm(exactDist);

  if (exactDist > maxRadiusKm) {
    return {
      ok: false,
      lat,
      lng,
      distanceFromCenterKm,
      maxRadiusKm,
      error: `Vị trí đã chọn cách tâm ${center.shortName} ${distanceFromCenterKm}km, vượt quá phạm vi hỗ trợ tối đa ${maxRadiusKm}km.`
    };
  }

  return {
    ok: true,
    lat,
    lng,
    distanceFromCenterKm,
    maxRadiusKm
  };
}

function computeShipping(shop, distanceKm, subtotal = null) {
  const dist = Math.max(0, Number(distanceKm) || 0);
  const deliveryRadiusKm =
    Number(shop.deliveryRadiusKm) > 0 ? Number(shop.deliveryRadiusKm) : 15;
  const rawMode = String(shop.shippingMode || '').trim().toUpperCase();
  const explicitFee = Number(shop.shippingFee);
  const baseShipFee = Math.max(0, Number(shop.baseShipFee) || 0);
  const shipFeePerKm = Math.max(0, Number(shop.shipFeePerKm) || 0);
  const freeShipMinOrder = Math.max(0, Number(shop.freeShipMinOrder) || 0);

  const shippingMode =
    rawMode === 'FREE' || rawMode === 'PAID'
      ? rawMode
      : Number.isFinite(explicitFee) && explicitFee === 0 && baseShipFee === 0 && shipFeePerKm === 0
        ? 'FREE'
        : 'PAID';

  const canDeliverToCustomer = dist <= deliveryRadiusKm;

  let estimatedShipFee = 0;
  if (shippingMode === 'FREE') {
    estimatedShipFee = 0;
  } else if (Number.isFinite(explicitFee) && explicitFee > 0) {
    // Shop explicitly chose a flat shipping fee — preserve exact amount (e.g. 12500 -> 12500)
    estimatedShipFee = Math.round(explicitFee);
  } else {
    // Legacy distance-based calculation fallback
    const extraKm = dist <= 1.5 ? 0 : Math.ceil(dist - 1.5);
    const rawFee = baseShipFee + extraKm * shipFeePerKm;
    estimatedShipFee = Math.round(rawFee / 1000) * 1000;
  }

  let shippingFee = estimatedShipFee;
  let isFreeShip = shippingMode === 'FREE' || estimatedShipFee === 0;

  if (subtotal !== null && freeShipMinOrder > 0 && Number(subtotal) >= freeShipMinOrder) {
    shippingFee = 0;
    isFreeShip = true;
  }

  return {
    shippingMode,
    distanceKm: roundKm(dist),
    deliveryRadiusKm,
    canDeliverToCustomer,
    estimatedShipFee,
    shippingFee,
    freeShipMinOrder,
    isFreeShip
  };
}

function buildGoogleMapsUrl(lat, lng) {
  return `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
}

function buildGoogleDirectionsUrl(fromLat, fromLng, toLat, toLng) {
  return `https://www.google.com/maps/dir/?api=1&origin=${fromLat},${fromLng}&destination=${toLat},${toLng}&travelmode=driving`;
}

module.exports = {
  EARTH_RADIUS_KM,
  roundKm,
  isValidLatLng,
  haversineKm,
  validateWithinCoverage,
  computeShipping,
  buildGoogleMapsUrl,
  buildGoogleDirectionsUrl
};

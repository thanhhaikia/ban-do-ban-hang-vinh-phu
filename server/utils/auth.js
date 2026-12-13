'use strict';

const crypto = require('crypto');

const SCRYPT_KEYLEN = 64;
const TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

function hashPassword(password, saltHex = null) {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, SCRYPT_KEYLEN).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (!password || !storedHash || typeof storedHash !== 'string') return false;
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;

  try {
    const actualBuf = crypto.scryptSync(String(password), salt, SCRYPT_KEYLEN);
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    if (actualBuf.length !== expectedBuf.length) return false;
    return crypto.timingSafeEqual(actualBuf, expectedBuf);
  } catch (_) {
    return false;
  }
}

// a random epoch per database copy: a restore issues a new epoch, so tokens from before the restore stop working
let tokenEpoch = '';
function setTokenEpoch(e) {
  tokenEpoch = String(e || '');
}

// tv = the shop's tokenVersion: bumping it (password change) revokes every older token
function createToken(shopId, secret, tv = 0, ttlMs = TOKEN_TTL_MS) {
  const payloadObj = {
    sub: shopId,
    tv: Number(tv) || 0,
    ep: tokenEpoch,
    iat: Date.now(),
    exp: Date.now() + ttlMs,
    jti: crypto.randomBytes(8).toString('hex')
  };
  const payloadB64 = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
  const sigB64 = crypto
    .createHmac('sha256', String(secret))
    .update(payloadB64)
    .digest('base64url');
  return `vp.${payloadB64}.${sigB64}`;
}

function verifyToken(token, secret) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.trim().split('.');
  if (parts.length !== 3 || parts[0] !== 'vp') return null;

  const [, payloadB64, sigB64] = parts;
  try {
    const expectedSig = crypto
      .createHmac('sha256', String(secret))
      .update(payloadB64)
      .digest('base64url');

    const a = Buffer.from(sigB64);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }

    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!payload || !payload.sub) return null;
    if (payload.exp && Date.now() > payload.exp) return null;
    if ((payload.ep || '') !== tokenEpoch) return null;

    return { shopId: payload.sub, payload };
  } catch (_) {
    return null;
  }
}

function extractBearerToken(req) {
  const header = req.headers.authorization || req.headers.Authorization;
  if (!header || typeof header !== 'string') return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

function normalizePhone(phone) {
  if (!phone) return '';
  let digits = String(phone).trim().replace(/[\s.\-()]/g, '');
  if (digits.startsWith('+84')) {
    digits = '0' + digits.slice(3);
  }
  return digits;
}

module.exports = {
  hashPassword,
  verifyPassword,
  setTokenEpoch,
  createToken,
  verifyToken,
  extractBearerToken,
  normalizePhone
};

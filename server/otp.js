'use strict';

/**
 * Phone ownership check by SMS one-time code (V4.6).
 * - 6-digit code from crypto.randomInt, stored only as HMAC(server key, challengeId:code)
 * - valid 5 minutes, single use, resend after 60 s, 3 codes/hour and 5/day per phone
 * - 5 wrong codes within 30 minutes lock the phone for 30 minutes (resending does not reset it)
 * - success issues a revocable phone session token (24 h), stored only as an HMAC
 * - SMS provider keys are encrypted at rest like the AI key; provider URLs are fixed here
 */
const crypto = require('crypto');
const { normalizePhone: basePhone } = require('./utils/auth');

function normalizePhone(p) {
  const d = basePhone(p);
  return /^0\d{9}$/.test(d) ? d : '';
}
const { encryptKey, decryptKey } = require('./ai');

const OTP_TTL_MS = 5 * 60 * 1000;
const RESEND_MS = 60 * 1000;
const MAX_FAILS = 5;
const LOCK_MS = 30 * 60 * 1000;
const PER_PHONE_HOUR = 3;
const PER_PHONE_DAY = 5;
const SESSION_MS = 24 * 3600 * 1000;
const SEND_TIMEOUT_MS = 10000;

let now = () => Date.now();
function setNow(fn) {
  now = fn || (() => Date.now());
}
let fetcher = (...a) => fetch(...a);
function setSmsFetcher(fn) {
  fetcher = fn || ((...a) => fetch(...a));
}

function keyFor(label, envName, secret) {
  const base = process.env[envName] || secret;
  if (!base) throw new Error('SECRET_MISSING');
  return crypto.createHmac('sha256', String(base)).update(`siri-nono:${label}`).digest();
}
const hmac = (key, data) => crypto.createHmac('sha256', key).update(String(data)).digest('hex');
function safeEq(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
const iso = (t) => new Date(t).toISOString();
const vnDay = () => new Date(now() + 7 * 3600 * 1000).toISOString().slice(0, 10);

// ---------------------------------------------------------------------------
// SMS provider configuration (Admin)
// ---------------------------------------------------------------------------
const SMS_PROVIDERS = {
  speedsms: { label: 'SpeedSMS (speedsms.vn)', keyLabel: 'Access token', secretLabel: '' },
  esms: { label: 'eSMS (esms.vn)', keyLabel: 'ApiKey', secretLabel: 'SecretKey' },
  twilio: { label: 'Twilio', keyLabel: 'Account SID', secretLabel: 'Auth token' }
};

function smsActive(cfg) {
  const p = cfg && SMS_PROVIDERS[cfg.provider];
  return Boolean(cfg && cfg.enabled && p && cfg.encKey && (!p.secretLabel || cfg.encSecret));
}
function devMode() {
  return ['development', 'test'].includes(String(process.env.NODE_ENV || '').trim());
}
function available(cfg) {
  return smsActive(cfg) || devMode();
}

function smsPublicConfig(cfg, db) {
  const c = cfg || {};
  const u = db && db.meta && db.meta.smsUsage;
  return {
    provider: c.provider || '',
    sender: c.sender || '',
    enabled: Boolean(c.enabled),
    hasKey: Boolean(c.encKey),
    keyHint: c.keyHint || '',
    hasSecret: Boolean(c.encSecret),
    dailyLimit: Number(c.dailyLimit) || 200,
    costVnd: Number(c.costVnd) || 0,
    active: smsActive(c),
    devMode: devMode(),
    usageToday: u && u.day === vnDay() ? u.count : 0,
    updatedAt: c.updatedAt || null,
    providers: Object.entries(SMS_PROVIDERS).map(([id, p]) => ({ id, ...p }))
  };
}

function normalizeSmsInput(body, existing, secret) {
  const out = { ...(existing || {}) };
  if (body.provider !== undefined) {
    if (body.provider && !SMS_PROVIDERS[body.provider]) return { error: 'Nhà cung cấp SMS không được hỗ trợ.' };
    if (body.provider !== out.provider && !body.apiKey) {
      delete out.encKey;
      delete out.encSecret;
      out.keyHint = '';
    }
    out.provider = body.provider || '';
  }
  if (body.apiKey) {
    const k = String(body.apiKey).trim();
    if (k.length < 8 || k.length > 300 || /\s/.test(k)) return { error: 'API key SMS không hợp lệ.' };
    out.encKey = encryptKey(k, secret);
    out.keyHint = `••••${k.slice(-4)}`;
  }
  if (body.apiSecret) {
    const s = String(body.apiSecret).trim();
    if (s.length < 8 || s.length > 300 || /\s/.test(s)) return { error: 'Secret SMS không hợp lệ.' };
    out.encSecret = encryptKey(s, secret);
  }
  if (body.clearKey) {
    delete out.encKey;
    delete out.encSecret;
    out.keyHint = '';
  }
  if (body.sender !== undefined) {
    const s = String(body.sender || '').trim();
    if (s && !/^[A-Za-z0-9 +._-]{1,20}$/.test(s)) return { error: 'Tên/số gửi (brandname) không hợp lệ.' };
    out.sender = s;
  }
  if (body.dailyLimit !== undefined) out.dailyLimit = Math.min(20000, Math.max(1, Math.round(Number(body.dailyLimit) || 200)));
  if (body.costVnd !== undefined) out.costVnd = Math.min(5000, Math.max(0, Math.round(Number(body.costVnd) || 0)));
  if (body.enabled !== undefined) out.enabled = Boolean(body.enabled);
  out.updatedAt = new Date().toISOString();
  return { config: out };
}

function smsText(code) {
  return `Ma xac minh Siri Nono: ${code}. Hieu luc 5 phut. Khong chia se ma nay cho bat ky ai.`;
}

async function sendSms(cfg, secret, phone, text) {
  const key = decryptKey(cfg.encKey, secret);
  const sec = cfg.encSecret ? decryptKey(cfg.encSecret, secret) : '';
  if (!key) throw new Error('SMS_NOT_CONFIGURED');
  const intl = `84${phone.slice(1)}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), SEND_TIMEOUT_MS);
  try {
    let res;
    let ok = false;
    if (cfg.provider === 'speedsms') {
      res = await fetcher('https://api.speedsms.vn/index.php/sms/send', {
        method: 'POST',
        signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json', Authorization: `Basic ${Buffer.from(`${key}:x`).toString('base64')}` },
        body: JSON.stringify({ to: [intl], content: text, sms_type: cfg.sender ? 3 : 2, sender: cfg.sender || '' })
      });
      const d = await res.json().catch(() => ({}));
      ok = res.ok && d.status === 'success';
    } else if (cfg.provider === 'esms') {
      res = await fetcher('https://rest.esms.vn/MainService.svc/json/SendMultipleMessage_V4_post_json/', {
        method: 'POST',
        signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ApiKey: key, SecretKey: sec, Phone: phone, Content: text, Brandname: cfg.sender || '', SmsType: cfg.sender ? '2' : '8', IsUnicode: '0' })
      });
      const d = await res.json().catch(() => ({}));
      ok = res.ok && String(d.CodeResult) === '100';
    } else if (cfg.provider === 'twilio') {
      res = await fetcher(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(key)}/Messages.json`, {
        method: 'POST',
        signal: ctrl.signal,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: `Basic ${Buffer.from(`${key}:${sec}`).toString('base64')}` },
        body: new URLSearchParams({ To: `+${intl}`, From: cfg.sender || '', Body: text }).toString()
      });
      ok = res.ok;
    }
    if (!ok) throw new Error(`SMS_HTTP_${res ? res.status : 0}`);
  } catch (err) {
    throw new Error(err.name === 'AbortError' ? 'SMS_TIMEOUT' : String(err.message || 'SMS_ERROR').slice(0, 40));
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// Challenges and phone sessions
// ---------------------------------------------------------------------------
function prune(db) {
  const t = now();
  db.otpChallenges = (db.otpChallenges || []).filter((c) => t - Date.parse(c.createdAt) < 26 * 3600 * 1000);
  db.phoneSessions = (db.phoneSessions || []).filter((s) => t - Date.parse(s.expiresAt) < 24 * 3600 * 1000);
}
function recentFails(db, phone) {
  const t = now();
  const fails = [];
  for (const c of db.otpChallenges || []) {
    if (c.phone !== phone) continue;
    for (const f of c.fails || []) if (t - Date.parse(f) < LOCK_MS) fails.push(Date.parse(f));
  }
  return fails;
}
function lockInfo(db, phone) {
  const fails = recentFails(db, phone);
  if (fails.length < MAX_FAILS) return null;
  return { retryAfter: Math.ceil((Math.max(...fails) + LOCK_MS - now()) / 1000) };
}
const fail = (status, error, code, extra = {}) => ({ status, error, code, ...extra });

// every SMS (customer OTP or Admin test) consumes the same persisted daily quota before sending
function takeSmsQuota(db, cfg) {
  db.meta = db.meta || {};
  const d = vnDay();
  const u = db.meta.smsUsage && db.meta.smsUsage.day === d ? db.meta.smsUsage : { day: d, count: 0 };
  if (u.count >= (Number(cfg.dailyLimit) || 200)) return false;
  db.meta.smsUsage = { day: d, count: u.count + 1 };
  return true;
}

function createChallenge(db, rawPhone, cfg, secret) {
  const phone = normalizePhone(rawPhone);
  if (!phone) return fail(400, 'Số điện thoại không hợp lệ.', 'PHONE_INVALID');
  if (!available(cfg)) return fail(503, 'Chức năng xác minh số điện thoại chưa sẵn sàng (Admin chưa cấu hình SMS).', 'OTP_UNAVAILABLE');
  prune(db);
  const t = now();
  const lock = lockInfo(db, phone);
  if (lock) return fail(429, 'Nhập sai mã quá nhiều lần, vui lòng thử lại sau 30 phút.', 'OTP_LOCKED', lock);
  const mine = db.otpChallenges.filter((c) => c.phone === phone);
  const last = mine[mine.length - 1];
  if (last && t - Date.parse(last.createdAt) < RESEND_MS) {
    const retryAfter = Math.ceil((Date.parse(last.createdAt) + RESEND_MS - t) / 1000);
    return fail(429, `Vui lòng chờ ${retryAfter} giây rồi gửi lại mã.`, 'OTP_RESEND_WAIT', { retryAfter });
  }
  const inHour = mine.filter((c) => t - Date.parse(c.createdAt) < 3600 * 1000).length;
  const inDay = mine.filter((c) => t - Date.parse(c.createdAt) < 24 * 3600 * 1000).length;
  if (inHour >= PER_PHONE_HOUR || inDay >= PER_PHONE_DAY) {
    return fail(429, 'Số điện thoại này đã nhận quá nhiều mã, vui lòng thử lại sau.', 'OTP_PHONE_LIMIT');
  }
  const real = smsActive(cfg);
  if (real && !takeSmsQuota(db, cfg)) return fail(503, 'Hệ thống đã hết lượt gửi SMS hôm nay, vui lòng thử lại ngày mai.', 'OTP_DAILY_LIMIT');
  // a new code replaces every older unused code for this phone
  for (const c of mine) if (!c.consumedAt) c.consumedAt = iso(t);
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  const id = `otp_${t.toString(36)}${crypto.randomBytes(6).toString('hex')}`;
  const challenge = {
    id,
    phone,
    purpose: 'PHONE_VERIFY',
    codeHash: hmac(keyFor('otp', 'OTP_HMAC_KEY', secret), `${id}:${code}`),
    createdAt: iso(t),
    expiresAt: iso(t + OTP_TTL_MS),
    fails: [],
    consumedAt: null,
    sendStatus: real ? 'PENDING' : 'DEV'
  };
  db.otpChallenges.push(challenge);
  return { challenge, code, phone };
}

function verifyChallenge(db, rawPhone, challengeId, code, secret) {
  const phone = normalizePhone(rawPhone);
  if (!phone) return fail(400, 'Số điện thoại không hợp lệ.', 'PHONE_INVALID');
  prune(db);
  const lock = lockInfo(db, phone);
  if (lock) return fail(429, 'Nhập sai mã quá nhiều lần, vui lòng thử lại sau 30 phút.', 'OTP_LOCKED', lock);
  const ch = db.otpChallenges.find((c) => c.id === String(challengeId || '') && c.phone === phone);
  if (!ch || ch.consumedAt || ch.sendStatus === 'FAILED') return fail(400, 'Mã xác minh không còn hiệu lực, vui lòng gửi mã mới.', 'OTP_INVALID');
  if (now() > Date.parse(ch.expiresAt)) return fail(400, 'Mã xác minh đã hết hạn, vui lòng gửi mã mới.', 'OTP_EXPIRED');
  const c = String(code || '').trim();
  if (!/^\d{6}$/.test(c) || !safeEq(hmac(keyFor('otp', 'OTP_HMAC_KEY', secret), `${ch.id}:${c}`), ch.codeHash)) {
    ch.fails.push(iso(now()));
    const left = Math.max(0, MAX_FAILS - recentFails(db, phone).length);
    return left > 0
      ? fail(400, `Mã không đúng, còn ${left} lần thử.`, 'OTP_WRONG', { attemptsLeft: left })
      : fail(429, 'Nhập sai mã quá nhiều lần, vui lòng thử lại sau 30 phút.', 'OTP_LOCKED', { attemptsLeft: 0 });
  }
  ch.consumedAt = iso(now());
  const sid = `ps_${now().toString(36)}${crypto.randomBytes(6).toString('hex')}`;
  const part = crypto.randomBytes(24).toString('base64url');
  const session = {
    id: sid,
    phone,
    tokenHash: hmac(keyFor('phone-session', 'PHONE_SESSION_KEY', secret), `${sid}:${part}`),
    verifiedAt: iso(now()),
    expiresAt: iso(now() + SESSION_MS),
    revokedAt: null
  };
  db.phoneSessions.push(session);
  return { phone, phoneToken: `${sid}.${part}`, expiresAt: session.expiresAt };
}

function findSession(db, token, secret) {
  const [sid, part] = String(token || '').split('.');
  if (!sid || !part) return null;
  const s = (db.phoneSessions || []).find((x) => x.id === sid);
  if (!s || s.revokedAt || now() > Date.parse(s.expiresAt)) return null;
  return safeEq(hmac(keyFor('phone-session', 'PHONE_SESSION_KEY', secret), `${sid}:${part}`), s.tokenHash) ? s : null;
}
function sessionValid(db, token, rawPhone, secret) {
  const phone = normalizePhone(rawPhone);
  if (!phone || !token) return false;
  const s = findSession(db, token, secret);
  return Boolean(s && s.phone === phone);
}
function revokeSession(db, token, secret) {
  const s = findSession(db, token, secret);
  if (!s) return false;
  s.revokedAt = iso(now());
  return true;
}

module.exports = {
  SMS_PROVIDERS,
  setNow,
  setSmsFetcher,
  available,
  smsActive,
  smsPublicConfig,
  normalizeSmsInput,
  smsText,
  takeSmsQuota,
  sendSms,
  createChallenge,
  verifyChallenge,
  sessionValid,
  revokeSession
};

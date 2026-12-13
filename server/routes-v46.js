'use strict';

/**
 * V4.6 routes: SMS OTP phone verification (customer) and SMS provider configuration (Admin).
 */
const { loadDb, saveDb, getAuthSecret } = require('./store');
const otp = require('./otp');

module.exports = function registerV46Routes(app, deps) {
  const { requireAdmin, createRateLimiter, recordAuditLog } = deps;
  const ipHourly = Math.max(1, Number(process.env.OTP_IP_HOURLY) || 10);
  const otpRequestLimiter = createRateLimiter(ipHourly, 60 * 60 * 1000);
  const otpVerifyLimiter = createRateLimiter(ipHourly * 3, 60 * 60 * 1000);
  const mask = (p) => `${p.slice(0, 3)}****${p.slice(-3)}`;

  app.get('/api/otp/status', (req, res) => {
    const cfg = (loadDb().meta || {}).smsConfig || {};
    res.json({ available: otp.available(cfg), sessionHours: 24 });
  });

  app.post('/api/otp/request', otpRequestLimiter, async (req, res) => {
    const db = loadDb();
    const cfg = (db.meta || {}).smsConfig || {};
    const secret = getAuthSecret();
    const r = otp.createChallenge(db, (req.body || {}).phone, cfg, secret);
    if (r.error) {
      saveDb(db);
      return res.status(r.status).json({ error: r.error, code: r.code, retryAfter: r.retryAfter });
    }
    saveDb(db);
    const out = { challengeId: r.challenge.id, phoneMasked: mask(r.phone), expiresInSec: 300, resendInSec: 60 };
    if (r.challenge.sendStatus === 'DEV') {
      // development/test only (no SMS provider): the code is shown on screen instead of sent
      return res.json({ ...out, devCode: r.code });
    }
    // after the await, write to the current database object (the cache may have been reloaded meanwhile)
    const markSent = (status) => {
      const live = loadDb();
      const ch = (live.otpChallenges || []).find((c) => c.id === r.challenge.id);
      if (ch) ch.sendStatus = status;
      saveDb(live);
    };
    try {
      await otp.sendSms(cfg, secret, r.phone, otp.smsText(r.code));
      markSent('SENT');
      res.json(out);
    } catch (err) {
      markSent('FAILED');
      console.warn('[otp] SMS send failed:', err.message);
      res.status(502).json({ error: 'Không gửi được tin nhắn, vui lòng thử lại sau.', code: 'OTP_SEND_FAILED' });
    }
  });

  app.post('/api/otp/verify', otpVerifyLimiter, (req, res) => {
    const db = loadDb();
    const b = req.body || {};
    const r = otp.verifyChallenge(db, b.phone, b.challengeId, b.code, getAuthSecret());
    saveDb(db); // failed attempts must persist
    if (r.error) return res.status(r.status).json({ error: r.error, code: r.code, attemptsLeft: r.attemptsLeft, retryAfter: r.retryAfter });
    res.json({ phone: r.phone, phoneToken: r.phoneToken, expiresAt: r.expiresAt });
  });

  app.post('/api/otp/logout', (req, res) => {
    const db = loadDb();
    const ok = otp.revokeSession(db, req.get('x-phone-token'), getAuthSecret());
    if (ok) saveDb(db);
    res.json({ ok });
  });

  app.get('/api/admin/sms-config', requireAdmin, (req, res) => {
    res.json({ config: otp.smsPublicConfig((req.db.meta || {}).smsConfig, req.db) });
  });

  app.put('/api/admin/sms-config', requireAdmin, (req, res) => {
    const db = req.db;
    db.meta = db.meta || {};
    const r = otp.normalizeSmsInput(req.body || {}, db.meta.smsConfig, getAuthSecret());
    if (r.error) return res.status(400).json({ error: r.error, code: 'SMS_CONFIG_INVALID' });
    if (r.config.enabled && !otp.smsActive(r.config)) {
      return res.status(400).json({ error: 'Cần chọn nhà cung cấp và nhập đủ key trước khi bật gửi SMS.', code: 'SMS_KEY_REQUIRED' });
    }
    db.meta.smsConfig = r.config;
    recordAuditLog(db, {
      actor: 'admin',
      action: 'SMS_CONFIG_UPDATED',
      detail: `SMS ${r.config.provider || '(trống)'} · ${r.config.enabled ? 'BẬT' : 'TẮT'} · ${r.config.dailyLimit || 200} tin/ngày${req.body && (req.body.apiKey || req.body.apiSecret) ? ' · đổi key' : ''}`
    });
    saveDb(db);
    res.json({ config: otp.smsPublicConfig(r.config, db) });
  });

  app.post('/api/admin/sms-config/test', requireAdmin, async (req, res) => {
    const db = req.db;
    const cfg = (db.meta || {}).smsConfig || {};
    if (!otp.smsActive(cfg)) return res.status(400).json({ error: 'Chưa bật/cấu hình nhà cung cấp SMS.', code: 'SMS_KEY_REQUIRED' });
    const { normalizePhone } = require('./utils/auth');
    const phone = normalizePhone((req.body || {}).phone);
    if (!phone) return res.status(400).json({ error: 'Số điện thoại nhận tin thử không hợp lệ.', code: 'PHONE_INVALID' });
    if (!otp.takeSmsQuota(db, cfg)) return res.status(503).json({ error: 'Đã hết lượt gửi SMS hôm nay.', code: 'OTP_DAILY_LIMIT' });
    saveDb(db);
    try {
      await otp.sendSms(cfg, getAuthSecret(), phone, 'Tin nhan thu tu Siri Nono - Ban Do Ban Hang Xa Thang Dien.');
      const live = loadDb();
      recordAuditLog(live, { actor: 'admin', action: 'SMS_TEST_SENT', detail: `Gửi tin thử tới ${mask(phone)}` });
      saveDb(live);
      res.json({ ok: true });
    } catch (err) {
      res.status(502).json({ ok: false, error: `Gửi thử thất bại (${String(err.message).slice(0, 40)}).`, code: 'SMS_TEST_FAILED' });
    }
  });
};

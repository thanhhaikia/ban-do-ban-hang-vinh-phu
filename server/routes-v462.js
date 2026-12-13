'use strict';

/**
 * V4.6.2 routes: customer "received" confirmation + disputes (orders and Đi chợ hộ),
 * Admin dispute resolution, and Admin-triggered verified backups.
 */
const crypto = require('crypto');
const { loadDb, saveDb, DB_PATH } = require('./store');
const ops = require('./ops');

const DISPUTE_TYPES = ['NOT_RECEIVED', 'WRONG_ITEM', 'DAMAGED', 'OVERCHARGED', 'PAYMENT', 'OTHER'];
const RESOLUTIONS = ['REFUNDED', 'RESOLVED', 'REJECTED'];
const clean = (v, max) => String(v == null ? '' : v).replace(/[<>]/g, '').trim().slice(0, max);
const safeEqual = (a, b) => {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length > 0 && x.length === y.length && crypto.timingSafeEqual(x, y);
};

module.exports = function registerV462Routes(app, deps) {
  const { requireAdmin, createRateLimiter, recordAuditLog, createNotification, broadcastNotification, findOrderByCodeOrId } = deps;
  const limiter = createRateLimiter(Number(process.env.DISPUTE_IP_LIMIT) || 60, 15 * 60 * 1000);

  const kinds = {
    order: {
      find: (db, code) => findOrderByCodeOrId(db, code),
      code: (o) => o.orderCode,
      // a dispute can be raised once the shop has accepted the order, or on a cancelled order that was paid
      canDispute: (o) => ['CONFIRMED', 'SHIPPING', 'COMPLETED'].includes(o.status) || (o.status === 'CANCELLED' && o.paymentStatus === 'PAID'),
      canConfirm: (o) => ['SHIPPING', 'COMPLETED'].includes(o.status)
    },
    errand: {
      find: (db, code) => (db.errands || []).find((e) => e.code === String(code || '').trim().toUpperCase()) || null,
      code: (e) => e.code,
      canDispute: (e) => ['ACCEPTED', 'BUYING', 'DELIVERING', 'COMPLETED'].includes(e.status),
      canConfirm: (e) => ['DELIVERING', 'COMPLETED'].includes(e.status)
    }
  };

  function notify(db, kind, rec, recipientType, type, title, message) {
    const code = kinds[kind].code(rec);
    const recipientId = recipientType === 'SHOP' ? rec.shopId : code;
    const n = createNotification(db, { recipientType, recipientId, orderId: rec.id, orderCode: code, type, title, message });
    return [`${recipientType}:${recipientId}`, n];
  }
  function customerRecord(req, res, kind) {
    const db = loadDb();
    const rec = kinds[kind].find(db, req.params.code);
    const token = req.headers['x-tracking-token'] || (req.body && req.body.trackingToken);
    if (!rec || !safeEqual(token, rec.trackingToken)) {
      res.status(403).json({ error: 'Không có quyền với đơn này (thiếu mã theo dõi).', code: 'TRACKING_AUTH_REQUIRED' });
      return {};
    }
    return { db, rec };
  }

  for (const kind of Object.keys(kinds)) {
    const base = kind === 'order' ? '/api/orders/:code' : '/api/errands/:code';

    app.post(`${base}/confirm-received`, limiter, (req, res) => {
      const { db, rec } = customerRecord(req, res, kind);
      if (!rec) return;
      if (!kinds[kind].canConfirm(rec)) return res.status(400).json({ error: 'Chỉ xác nhận khi shop đang giao hoặc đã giao.', code: 'INVALID_STATE' });
      if (!rec.customerConfirmedAt) {
        rec.customerConfirmedAt = new Date().toISOString();
        const b = notify(db, kind, rec, 'SHOP', 'CUSTOMER_RECEIVED', `Khách đã nhận hàng #${kinds[kind].code(rec)}`, 'Khách xác nhận đã nhận đủ hàng.');
        saveDb(db);
        broadcastNotification(...b);
      }
      res.json({ ok: true, customerConfirmedAt: rec.customerConfirmedAt });
    });

    app.post(`${base}/dispute`, limiter, (req, res) => {
      const { db, rec } = customerRecord(req, res, kind);
      if (!rec) return;
      if (!kinds[kind].canDispute(rec)) return res.status(400).json({ error: 'Đơn ở trạng thái này chưa thể khiếu nại.', code: 'INVALID_STATE' });
      if (rec.dispute && rec.dispute.status === 'OPEN') return res.status(409).json({ error: 'Đơn đang có khiếu nại chờ xử lý.', code: 'DISPUTE_OPEN' });
      const b = req.body || {};
      const type = DISPUTE_TYPES.includes(b.type) ? b.type : 'OTHER';
      const reason = clean(b.reason, 500);
      if (reason.length < 5) return res.status(400).json({ error: 'Vui lòng mô tả sự cố (ít nhất 5 ký tự).', code: 'DISPUTE_REASON_REQUIRED' });
      rec.dispute = { id: `dsp_${crypto.randomBytes(6).toString('hex')}`, status: 'OPEN', type, reason, openedAt: new Date().toISOString() };
      const code = kinds[kind].code(rec);
      const casts = [
        notify(db, kind, rec, 'SHOP', 'DISPUTE_OPENED', `Khách khiếu nại đơn #${code}`, `${reason.slice(0, 120)} — Admin sẽ liên hệ xử lý; tạm thời không thể hoàn tất đơn.`),
        notify(db, kind, rec, 'CUSTOMER', 'DISPUTE_OPENED', `Đã nhận khiếu nại #${code}`, 'Ban quản trị sẽ liên hệ với bạn và shop để xử lý.')
      ];
      recordAuditLog(db, { actor: 'customer', action: 'DISPUTE_OPENED', shopId: rec.shopId, detail: `${kind} #${code} · ${type}` });
      saveDb(db);
      casts.forEach((c) => broadcastNotification(...c));
      res.status(201).json({ dispute: rec.dispute });
    });
  }

  app.get('/api/admin/disputes', requireAdmin, (req, res) => {
    const db = req.db;
    const shopName = (id) => ((db.shops || []).find((s) => s.id === id) || {}).shopName || '';
    const rows = [];
    for (const [kind, list] of [['order', db.orders || []], ['errand', db.errands || []]]) {
      for (const r of list) {
        if (!r.dispute) continue;
        rows.push({
          kind,
          id: r.id,
          code: kinds[kind].code(r),
          shopName: shopName(r.shopId),
          status: r.status,
          totalAmount: kind === 'order' ? r.totalAmount : r.actualTotal || r.quotedTotal || 0,
          paymentMethod: r.paymentMethod,
          paymentStatus: r.paymentStatus,
          customerConfirmedAt: r.customerConfirmedAt || null,
          dispute: r.dispute
        });
      }
    }
    rows.sort((a, b) => (a.dispute.status === b.dispute.status ? b.dispute.openedAt.localeCompare(a.dispute.openedAt) : a.dispute.status === 'OPEN' ? -1 : 1));
    res.json({ disputes: rows.slice(0, 200) });
  });

  app.patch('/api/admin/disputes/:kind/:id', requireAdmin, (req, res) => {
    const db = req.db;
    const kind = req.params.kind === 'errand' ? 'errand' : req.params.kind === 'order' ? 'order' : null;
    const list = kind === 'order' ? db.orders || [] : kind === 'errand' ? db.errands || [] : [];
    const rec = list.find((r) => r.id === req.params.id);
    if (!rec || !rec.dispute) return res.status(404).json({ error: 'Không tìm thấy khiếu nại.' });
    if (rec.dispute.status !== 'OPEN') return res.status(409).json({ error: 'Khiếu nại đã được xử lý.', code: 'DISPUTE_CLOSED' });
    const b = req.body || {};
    if (!RESOLUTIONS.includes(b.resolution)) return res.status(400).json({ error: `Kết quả phải là ${RESOLUTIONS.join(' / ')}.`, code: 'DISPUTE_RESOLUTION_INVALID' });
    const note = clean(b.note, 500);
    if (!note) return res.status(400).json({ error: 'Ghi chú cách xử lý để khách và shop nắm.', code: 'DISPUTE_NOTE_REQUIRED' });
    const refund = b.resolution === 'REFUNDED' ? Math.max(0, Math.round(Number(b.refundAmount) || 0)) : 0;
    Object.assign(rec.dispute, { status: 'CLOSED', resolution: b.resolution, note, refundAmount: refund, resolvedAt: new Date().toISOString() });
    const code = kinds[kind].code(rec);
    const label = { REFUNDED: `Hoàn tiền ${refund.toLocaleString('vi-VN')}đ`, RESOLVED: 'Đã giải quyết', REJECTED: 'Không chấp nhận khiếu nại' }[b.resolution];
    const casts = [
      notify(db, kind, rec, 'CUSTOMER', 'DISPUTE_RESOLVED', `Khiếu nại #${code}: ${label}`, note),
      notify(db, kind, rec, 'SHOP', 'DISPUTE_RESOLVED', `Khiếu nại #${code}: ${label}`, note)
    ];
    recordAuditLog(db, { actor: 'admin', action: 'DISPUTE_RESOLVED', shopId: rec.shopId, detail: `${kind} #${code} · ${b.resolution}${refund ? ` ${refund}đ` : ''} · ${note.slice(0, 120)}` });
    saveDb(db);
    casts.forEach((c) => broadcastNotification(...c));
    res.json({ dispute: rec.dispute });
  });

  app.get('/api/admin/backups', requireAdmin, (req, res) => {
    res.json({ backups: ops.listBackups(ops.backupDir(DB_PATH)).slice(0, 30), lastBackup: (req.db.meta || {}).lastBackup || null });
  });
  app.post('/api/admin/backups', requireAdmin, async (req, res) => {
    try {
      const r = await ops.backupDb(DB_PATH, ops.backupDir(DB_PATH), Number(process.env.BACKUP_KEEP) || 14);
      const db = loadDb();
      db.meta.lastBackup = { file: r.file, size: r.size, at: new Date().toISOString() };
      recordAuditLog(db, { actor: 'admin', action: 'BACKUP_CREATED', detail: `${r.file} (${r.size} bytes)` });
      saveDb(db);
      res.status(201).json({ backup: { file: r.file, size: r.size, tables: r.tables } });
    } catch (err) {
      res.status(500).json({ error: `Sao lưu thất bại: ${err.message}`, code: 'BACKUP_FAILED' });
    }
  });
};
module.exports.DISPUTE_TYPES = DISPUTE_TYPES;

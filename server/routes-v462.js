'use strict';

/**
 * V4.6.2 routes: customer "received" confirmation + disputes (orders and Đi chợ hộ),
 * Admin dispute resolution, and Admin-triggered verified backups.
 */
const crypto = require('crypto');
const { loadDb, saveDb, DB_PATH } = require('./store');
const ops = require('./ops');
const { totals: errandTotals } = require('./routes-v45');
const { syncOrderPoints } = require('./promo');
const MAX_DISPUTES = 3;
const PREPAID_METHODS = ['VIETQR_NOW'];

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

  // money that went through a bank must be matched against the statement before it can be refunded;
  // only cash collected by the shop itself counts as received in full once marked PAID
  const isCash = (rec) => rec.paymentMethod === 'CASH_COD';
  const recon = require('./utils/recon');
  const paidLike = (rec) => rec.paymentStatus === 'PAID' || rec.paymentStatus === 'REFUNDED';
  const needsRecon = (rec) => !(paidLike(rec) && isCash(rec)) && recon.receivedTotal(rec, kinds[kindOf(rec)].paidTotal(rec)) <= 0;
  const kindOf = (rec) => (rec.orderCode ? 'order' : 'errand');
  const receivedOf = (rec, orderValue) => (paidLike(rec) && isCash(rec) ? orderValue : recon.receivedTotal(rec, orderValue));
  const refundRows = (rec) => rec.refunds || [];
  const goodsRefundedOf = (rec) => refundRows(rec).reduce((s, r) => s + (Number.isSafeInteger(r.goodsAmount) ? r.goodsAmount : Number(r.amount) || 0), 0);
  // split a refund into goods / overpayment: GOODS goes to goods first, OVERPAY only returns money above the order value
  function refundSplit(rec, orderValue, received, refund, type) {
    const goodsSoFar = goodsRefundedOf(rec);
    const overSoFar = Math.max(0, (Number(rec.refundedAmount) || 0) - goodsSoFar);
    const goodsLeft = Math.max(0, orderValue - goodsSoFar);
    const overLeft = Math.max(0, received - orderValue - overSoFar);
    if (type === 'OVERPAY') return refund <= overLeft ? { goods: 0, over: refund } : { error: overLeft };
    const goods = Math.min(refund, goodsLeft);
    return refund - goods <= overLeft ? { goods, over: refund - goods } : { error: goodsLeft + overLeft };
  }
  // record a refund row and close the payment / adjust points; caller has validated everything
  // bank reference of the outgoing refund transfer: one transfer is recorded once, whenever it is retried.
  // REQUIRE_REFUND_REF=1 (recommended for the pilot): no bank refund is recorded without it, in or outside a dispute.
  function refundRefOf(db, rec, raw) {
    const value = raw === undefined || raw === null || raw === '' ? '' : recon.canonRef(raw);
    if (!value && process.env.REQUIRE_REFUND_REF === '1' && !isCash(rec)) return { status: 400, error: { error: 'Nhập mã giao dịch chuyển khoản hoàn tiền trên sao kê.', code: 'REFUND_REF_REQUIRED' } };
    if (value && !/^[A-Z0-9._/-]{4,80}$/.test(value)) return { status: 400, error: { error: 'Mã giao dịch hoàn tiền không hợp lệ.', code: 'REFUND_REF_INVALID' } };
    if (value && [...(db.orders || []), ...(db.errands || [])].some((r) => refundRows(r).some((x) => x.refundRef === value))) {
      return { status: 409, error: { error: 'Mã giao dịch hoàn tiền này đã được ghi cho một lần hoàn khác.', code: 'REFUND_REF_USED' } };
    }
    return { value };
  }

  function writeRefund(db, kind, rec, orderValue, received, refund, split, meta) {
    const remaining = received - (Number(rec.refundedAmount) || 0);
    const row = { id: `rf_${crypto.randomBytes(6).toString('hex')}`, disputeId: meta.disputeId || null, amount: refund, goodsAmount: split.goods, overpayAmount: split.over, paymentVerified: rec.paymentStatus === 'PAID' ? 'PAID' : 'ADMIN_CONFIRMED', paymentRef: meta.paymentRef || '', note: meta.note, at: new Date().toISOString() };
    rec.refunds = [...refundRows(rec), row];
    rec.refundedAmount = (Number(rec.refundedAmount) || 0) + refund;
    // everything received went back, or all goods were refunded: the payment is closed (no PAID, no completion, no points)
    if (refund === remaining || (orderValue > 0 && goodsRefundedOf(rec) >= orderValue)) {
      if (rec.paymentStatus !== 'REFUNDED') rec.refundedFullyAt = row.at;
      rec.paymentStatus = 'REFUNDED';
    }
    // pending (phone not yet verified) points are adjusted as well; net over the whole ledger, never twice
    const reversed = kind === 'order' ? Math.max(0, -syncOrderPoints(db, rec, `REFUND:${row.id}`)) : 0;
    return { row, reversed };
  }
  const kinds = {
    order: {
      find: (db, code) => findOrderByCodeOrId(db, code),
      code: (o) => o.orderCode,
      // once the shop accepted the order, on a cancelled paid order, or a prepaid (non-COD) order the shop never confirmed
      canDispute: (o, type) =>
        ['CONFIRMED', 'SHIPPING', 'COMPLETED'].includes(o.status) ||
        (o.status === 'CANCELLED' && o.paymentStatus === 'PAID') ||
        (type === 'PAYMENT' && ['PENDING', 'CANCELLED'].includes(o.status) && PREPAID_METHODS.includes(o.paymentMethod)),
      paidTotal: (o) => Number(o.totalAmount) || 0,
      canConfirm: (o) => ['SHIPPING', 'COMPLETED'].includes(o.status)
    },
    errand: {
      find: (db, code) => (db.errands || []).find((e) => e.code === String(code || '').trim().toUpperCase()) || null,
      code: (e) => e.code,
      canDispute: (e) => ['ACCEPTED', 'BUYING', 'DELIVERING', 'COMPLETED'].includes(e.status),
      paidTotal: (e) => {
        const t = errandTotals(e);
        return t.actualTotal != null ? t.actualTotal : t.quotedTotal;
      },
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
    if (!rec || !require('./utils/tracking').trackingLive(rec) || !safeEqual(token, rec.trackingToken)) {
      require('./utils/tracking').notFound(res);
      return {};
    }
    return { db, rec };
  }

  for (const kind of Object.keys(kinds)) {
    const base = kind === 'order' ? '/api/orders/:code' : '/api/errands/:code';

    app.post(`${base}/confirm-received`, limiter, (req, res) => {
      const { db, rec } = customerRecord(req, res, kind);
      if (!rec) return;
      if (rec.paymentStatus === 'REFUNDED') return res.status(409).json({ error: 'Đơn đã hoàn tiền toàn bộ.', code: 'ORDER_REFUNDED' });
      if (!kinds[kind].canConfirm(rec)) return res.status(400).json({ error: 'Chỉ xác nhận khi shop đang giao hoặc đã giao.', code: 'INVALID_STATE' });
      if (rec.dispute && rec.dispute.status === 'OPEN') return res.status(409).json({ error: 'Đơn đang có khiếu nại; Admin sẽ xác nhận kết quả.', code: 'DISPUTE_OPEN' });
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
      const b = req.body || {};
      const type = DISPUTE_TYPES.includes(b.type) ? b.type : 'OTHER';
      if (!kinds[kind].canDispute(rec, type)) return res.status(400).json({ error: 'Đơn ở trạng thái này chưa thể khiếu nại.', code: 'INVALID_STATE' });
      if (rec.dispute && rec.dispute.status === 'OPEN') return res.status(409).json({ error: 'Đơn đang có khiếu nại chờ xử lý.', code: 'DISPUTE_OPEN' });
      const history = Array.isArray(rec.disputeHistory) ? rec.disputeHistory : [];
      if (history.length + (rec.dispute ? 1 : 0) >= MAX_DISPUTES) {
        return res.status(429).json({ error: 'Đơn đã khiếu nại tối đa 3 lần, vui lòng liên hệ Ban quản trị.', code: 'DISPUTE_LIMIT' });
      }
      const reason = clean(b.reason, 500);
      if (reason.length < 5) return res.status(400).json({ error: 'Vui lòng mô tả sự cố (ít nhất 5 ký tự).', code: 'DISPUTE_REASON_REQUIRED' });
      // a closed dispute is kept in history, never overwritten
      if (rec.dispute) rec.disputeHistory = [...history, rec.dispute];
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
          totalAmount: kinds[kind].paidTotal(r),
          paymentMethod: r.paymentMethod,
          paymentStatus: r.paymentStatus,
          needsReconciliation: needsRecon(r),
          receivedTotal: paidLike(r) && isCash(r) ? kinds[kind].paidTotal(r) : recon.receivedTotal(r, kinds[kind].paidTotal(r)),
          refundedAmount: r.refundedAmount || 0,
          previousDisputes: (r.disputeHistory || []).length,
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
    if (badData(rec, res)) return;
    const b = req.body || {};
    // the Admin must be acting on the dispute they are looking at (not a newer one on the same order)
    if (b.disputeId !== rec.dispute.id) return res.status(409).json({ error: 'Khiếu nại đã thay đổi, vui lòng tải lại danh sách.', code: 'DISPUTE_CHANGED' });
    if (!RESOLUTIONS.includes(b.resolution)) return res.status(400).json({ error: `Kết quả phải là ${RESOLUTIONS.join(' / ')}.`, code: 'DISPUTE_RESOLUTION_INVALID' });
    const note = clean(b.note, 500);
    if (!note) return res.status(400).json({ error: 'Ghi chú cách xử lý để khách và shop nắm.', code: 'DISPUTE_NOTE_REQUIRED' });
    let refund = 0;
    let refundRow = null;
    let reversed = 0;
    const code = kinds[kind].code(rec);
    if (b.resolution === 'REFUNDED') {
      // money must have been received: either marked PAID, or Admin confirms the bank statement shows the transfer
      if (!paidLike(rec) && b.paymentVerified !== true && recon.receivedTotal(rec, kinds[kind].paidTotal(rec)) <= 0) {
        return res.status(400).json({ error: 'Đơn chưa ghi nhận đã thu tiền. Chỉ hoàn tiền khi đã đối chiếu sao kê thấy khách đã trả (tick "đã đối chiếu").', code: 'REFUND_PAYMENT_UNVERIFIED' });
      }
      // refunds are capped by the money actually received: the full value when PAID, otherwise
      // the amount the Admin found on the bank statement (with its transaction reference)
      // validate everything first; nothing is written unless the whole decision is valid
      const orderValue = kinds[kind].paidTotal(rec);
      let receipt = null;
      let receiptConfirm = false;
      // a new bank receipt is required when nothing is reconciled yet, optional (extra transfer) otherwise
      // cash COD already counts the full value once collected: a bank receipt never adds to it (mixed cash + transfer is handled by hand)
      if (isCash(rec) && paidLike(rec) && b.paymentRef !== undefined && b.paymentRef !== null && b.paymentRef !== '') {
        return res.status(400).json({ error: 'Đơn COD đã thu tiền mặt: không ghi thêm giao dịch ngân hàng ở đây. Trường hợp trả một phần chuyển khoản, xử lý tay.', code: 'CASH_REF_NOT_ALLOWED' });
      }
      if (!(isCash(rec) && paidLike(rec)) && (needsRecon(rec) || (b.paymentRef !== undefined && b.paymentRef !== null && b.paymentRef !== ''))) {
        const chk = recon.checkReceipt(db, rec, orderValue, b.receivedAmount, b.paymentRef);
        if (chk.error) return res.status(chk.status).json(chk.error);
        receipt = chk.receipt;
        receiptConfirm = chk.confirm;
      }
      const receivedTotal = receivedOf(rec, orderValue) + (receipt ? receipt.amount : 0);
      const paymentRef = receipt ? receipt.ref : '';
      refund = recon.parseAmount(b.refundAmount);
      const remaining = receivedTotal - (Number(rec.refundedAmount) || 0);
      const split = Number.isSafeInteger(refund) && refund > 0 && refund <= remaining ? refundSplit(rec, orderValue, receivedTotal, refund, b.refundType === 'OVERPAY' ? 'OVERPAY' : 'GOODS') : { error: remaining };
      if (split.error !== undefined) {
        return res.status(400).json({ error: `Số tiền hoàn phải là số nguyên từ 1đ đến ${Math.max(0, split.error).toLocaleString('vi-VN')}đ (tiền thực nhận trừ phần đã hoàn).`, code: 'REFUND_AMOUNT_INVALID' });
      }
      if (receipt) {
        recon.addReceipt(rec, orderValue, receipt, { by: 'admin', note: note.slice(0, 200) }, receiptConfirm);
        recordAuditLog(db, { actor: 'admin', action: 'REFUND_PAYMENT_VERIFIED_BY_ADMIN', shopId: rec.shopId, detail: `${kind} #${code} · thực nhận ${receipt.amount}đ · mã GD ${paymentRef} · ${note.slice(0, 100)}` });
      }
      const ref = refundRefOf(db, rec, b.refundRef);
      if (ref.error) return res.status(ref.status).json(ref.error);
      ({ row: refundRow, reversed } = writeRefund(db, kind, rec, orderValue, receivedTotal, refund, split, { disputeId: rec.dispute.id, paymentRef, note }));
      if (ref.value) refundRow.refundRef = ref.value;
    }
    Object.assign(rec.dispute, { status: 'CLOSED', resolution: b.resolution, note, refundAmount: refund, refundId: refundRow ? refundRow.id : null, pointsReversed: reversed, resolvedAt: new Date().toISOString() });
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

  const findPayRec = (db, kindRaw, id) => {
    const kind = kindRaw === 'errand' ? 'errand' : kindRaw === 'order' ? 'order' : null;
    if (!kind) return {};
    const list = kind === 'order' ? db.orders || [] : db.errands || [];
    const rec = list.find((r) => r.id === id) || list.find((r) => kinds[kind].code(r) === id);
    return { kind, rec };
  };

  // corrupted money data locks every money operation on the record (never treated as 0)
  const badData = (rec, res) => (recon.dataProblem(rec) ? (res.status(409).json(recon.DATA_INVALID.error), true) : false);
  // the customer reported a transfer but the statement shows less: once nothing is waiting for Admin,
  // the order goes back to UNPAID so the QR re-opens for exactly the amount still due
  function reopenIfShort(db, kind, rec, orderValue) {
    if (isCash(rec) || rec.paymentStatus !== 'CUSTOMER_MARKED_PAID' || recon.declaredReceipts(rec).length) return null;
    const { due, net } = recon.amountDue(rec, orderValue);
    if (due <= 0 || ['CANCELLED', 'REJECTED'].includes(rec.status)) return null;
    rec.paymentStatus = 'UNPAID';
    rec.paymentShort = { due, at: new Date().toISOString() };
    const code = kinds[kind].code(rec);
    return notify(db, kind, rec, 'CUSTOMER', 'PAYMENT_SHORT', `Đơn #${code}: còn thiếu ${due.toLocaleString('vi-VN')}đ`, `Shop đã nhận ${Math.max(0, net).toLocaleString('vi-VN')}đ, còn thiếu ${due.toLocaleString('vi-VN')}đ. Mở lại đơn để chuyển phần còn thiếu.`);
  }
  const fp = (v) => crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 32);
  const INTENT_TTL = 24 * 3600 * 1000;
  // refunds that look like the one being asked: same amount in the last 30 minutes, or the very same request at any time
  const twinsOf = (rec, amount, fingerprint) => refundRows(rec).filter((r) => (r.amount === amount && Date.now() - Date.parse(r.at) < 30 * 60 * 1000) || (fingerprint && r.idempotencyFingerprint === fingerprint));
  const pubRefund = (r) => ({ id: r.id, amount: r.amount, goodsAmount: r.goodsAmount, overpayAmount: r.overpayAmount, at: r.at });
  const pubIntent = (i) => ({ id: i.id, amount: i.amount, refundType: i.refundType, status: i.status === 'PENDING' && Date.parse(i.expiresAt) < Date.now() ? 'EXPIRED' : i.status, createdAt: i.createdAt, expiresAt: i.expiresAt, refundId: i.refundId || null });

  // records whose money fields are invalid (locked until repaired by hand, with a backup at hand)
  app.get('/api/admin/payments/data-problems', requireAdmin, (req, res) => {
    const rows = [];
    for (const [kind, list] of [['order', req.db.orders || []], ['errand', req.db.errands || []]]) {
      for (const r of list) {
        const problem = recon.dataProblem(r);
        if (problem) rows.push({ kind, id: r.id, code: kinds[kind].code(r), status: r.status, paymentStatus: r.paymentStatus, problem });
      }
    }
    res.json({ problems: rows.slice(0, 200), total: rows.length });
  });

  // the server issues the refund intent: the same request (order + amount + type + note) from any tab or device
  // gets the same pending intent back, so a retry after a lost answer can never become a second refund
  app.post('/api/admin/payments/:kind/:id/refund-intents', requireAdmin, (req, res) => {
    const db = req.db;
    const { rec } = findPayRec(db, req.params.kind, req.params.id);
    if (!rec) return res.status(404).json({ error: 'Không tìm thấy đơn.' });
    if (badData(rec, res)) return;
    const b = req.body || {};
    const note = clean(b.note, 300).replace(/\s+/g, ' ');
    const amount = recon.parseAmount(b.amount);
    if (!Number.isSafeInteger(amount) || amount <= 0) return res.status(400).json({ error: 'Số tiền hoàn phải là số nguyên đồng lớn hơn 0.', code: 'REFUND_AMOUNT_INVALID' });
    if (!['OVERPAY', 'GOODS'].includes(b.refundType)) return res.status(400).json({ error: 'Chọn loại hoàn: OVERPAY (tiền chuyển thừa) hoặc GOODS (tiền hàng).', code: 'REFUND_TYPE_REQUIRED' });
    if (note.length < 5) return res.status(400).json({ error: 'Ghi lý do hoàn tiền (từ 5 ký tự).', code: 'REFUND_NOTE_REQUIRED' });
    const fingerprint = fp([amount, b.refundType, note]);
    const now = Date.now();
    if (rec.dispute && rec.dispute.status === 'OPEN') return res.status(409).json({ error: 'Đơn đang có khiếu nại: hoàn tiền trong mục khiếu nại.', code: 'DISPUTE_OPEN' });
    // recorded intents are kept for good (they are the replay record); only stale pending ones are dropped
    rec.refundIntents = (rec.refundIntents || []).filter((i) => i.status === 'RECORDED' || Date.parse(i.expiresAt) > now);
    if (rec.refundIntents.filter((i) => i.status === 'PENDING').length >= 20) return res.status(429).json({ error: 'Quá nhiều yêu cầu hoàn tiền đang chờ trên đơn này.', code: 'REFUND_INTENT_LIMIT' });
    let intent = rec.refundIntents.find((i) => i.status === 'PENDING' && i.fingerprint === fingerprint);
    const fresh = !intent;
    if (fresh) {
      intent = { id: `ri_${crypto.randomBytes(12).toString('hex')}`, fingerprint, amount, refundType: b.refundType, status: 'PENDING', createdAt: new Date(now).toISOString(), expiresAt: new Date(now + INTENT_TTL).toISOString() };
      rec.refundIntents.push(intent);
      saveDb(db);
    }
    res.status(fresh ? 201 : 200).json({ intent: pubIntent(intent), reused: !fresh, twins: twinsOf(rec, amount, fingerprint).map(pubRefund), recentRefunds: refundRows(rec).slice(-5).map(pubRefund) });
  });
  app.get('/api/admin/payments/:kind/:id/refund-intents', requireAdmin, (req, res) => {
    const { rec } = findPayRec(req.db, req.params.kind, req.params.id);
    if (!rec) return res.status(404).json({ error: 'Không tìm thấy đơn.' });
    res.json({ intents: (rec.refundIntents || []).map(pubIntent), refunds: refundRows(rec).map(pubRefund), refundedAmount: Number(rec.refundedAmount) || 0 });
  });

  // shop-declared transfers waiting for Admin to check them against the statement
  app.get('/api/admin/payments/declared', requireAdmin, (req, res) => {
    const db = req.db;
    const rows = [];
    for (const kind of ['order', 'errand']) {
      for (const r of kind === 'order' ? db.orders || [] : db.errands || []) {
        const pending = recon.declaredReceipts(r);
        if (!pending.length) continue;
        const shop = (db.shops || []).find((s) => s.id === r.shopId);
        const orderValue = kinds[kind].paidTotal(r);
        rows.push({
          kind, id: r.id, code: kinds[kind].code(r), shopName: shop ? shop.name : '', paymentMethod: r.paymentMethod, paymentStatus: r.paymentStatus, orderValue,
          receivedVerified: recon.receivedTotal(r, orderValue), receivedDeclared: recon.receivedTotal(r, orderValue, { all: true }),
          receipts: pending.map((x) => ({ ref: x.ref, amount: x.amount, at: x.at }))
        });
      }
    }
    res.json({ payments: rows.slice(0, 200) });
  });

  // a declared transfer is not on the statement: stop counting it; if the order is no longer covered it is not PAID any more
  app.post('/api/admin/payments/:kind/:id/bank-receipts/:ref/reject', requireAdmin, (req, res) => {
    const db = req.db;
    const { kind, rec } = findPayRec(db, req.params.kind, req.params.id);
    if (!rec) return res.status(404).json({ error: 'Không tìm thấy đơn.' });
    const note = clean((req.body || {}).note, 200);
    if (note.length < 5) return res.status(400).json({ error: 'Ghi lý do từ chối (từ 5 ký tự) để shop nắm.', code: 'REJECT_NOTE_REQUIRED' });
    if (badData(rec, res)) return;
    const orderValue = kinds[kind].paidTotal(rec);
    const out = recon.rejectReceipt(rec, orderValue, req.params.ref, note);
    if (out.error) return res.status(out.status).json(out.error);
    const code = kinds[kind].code(rec);
    let revoked = false;
    let revokedCast = null;
    let reversed = 0;
    // same formula as the PAID gate: goods already refunded are no longer owed
    if (rec.paymentStatus === 'PAID' && !isCash(rec) && recon.amountDue(rec, orderValue, { all: true }).due > 0) {
      rec.paymentStatus = 'UNPAID';
      rec.paymentRevokedAt = new Date().toISOString();
      revoked = true;
      const dueNow = recon.amountDue(rec, orderValue).due;
      rec.paymentShort = { due: dueNow, at: rec.paymentRevokedAt };
      revokedCast = notify(db, kind, rec, 'CUSTOMER', 'PAYMENT_SHORT', `Đơn #${kinds[kind].code(rec)}: còn thiếu ${dueNow.toLocaleString('vi-VN')}đ`, 'Một khoản chuyển khoản không có trên sao kê. Mở lại đơn để xem số tiền còn thiếu.');
      if (kind === 'order') reversed = Math.max(0, -syncOrderPoints(db, rec, `REVOKE:${rec.id}:${out.entry.rejectedAt}`));
    }
    const msg = `Admin không thấy giao dịch ${out.entry.ref} (${Number(out.entry.amount).toLocaleString('vi-VN')}đ) trên sao kê: ${note}${revoked ? '. Đơn chuyển về chưa thanh toán.' : ''}`;
    const cast = notify(db, kind, rec, 'SHOP', 'PAYMENT_RECEIPT_REJECTED', `Đơn #${code}: giao dịch bị từ chối`, msg);
    recordAuditLog(db, { actor: 'admin', action: 'BANK_RECEIPT_REJECTED', shopId: rec.shopId, detail: `${kind} #${code} · ${out.entry.amount}đ · mã GD ${out.entry.ref}${revoked ? ' · PAID→UNPAID' : ''}${reversed ? ` · thu hồi ${reversed} điểm` : ''} · ${note}` });
    const short = reopenIfShort(db, kind, rec, orderValue);
    saveDb(db);
    broadcastNotification(...cast);
    if (short) broadcastNotification(...short);
    if (revokedCast) broadcastNotification(...revokedCast);
    res.json({ paymentStatus: rec.paymentStatus, revoked, pointsReversed: reversed, reopened: !!short });
  });

  // record a bank transfer found on the statement (several transfers / overpayment are summed per order)
  app.post('/api/admin/payments/:kind/:id/bank-receipts', requireAdmin, (req, res) => {
    const db = req.db;
    const { kind, rec } = findPayRec(db, req.params.kind, req.params.id);
    if (!rec) return res.status(404).json({ error: 'Không tìm thấy đơn.' });
    if (badData(rec, res)) return;
    if (isCash(rec)) return res.status(400).json({ error: 'Đơn tiền mặt không cần đối soát sao kê.', code: 'CASH_ORDER' });
    const b = req.body || {};
    const note = clean(b.note, 200);
    const orderValue = kinds[kind].paidTotal(rec);
    const allowOverCap = b.allowOverCap === true;
    if (allowOverCap && note.length < 5) return res.status(400).json({ error: 'Ghi nhận vượt gấp đôi giá trị đơn cần ghi chú lý do (từ 5 ký tự).', code: 'OVERRIDE_NOTE_REQUIRED' });
    const chk = recon.checkReceipt(db, rec, orderValue, b.amount, b.paymentRef, { allowOverCap });
    if (chk.error) return res.status(chk.status).json(chk.error);
    recon.addReceipt(rec, orderValue, chk.receipt, { by: 'admin', note, ...(allowOverCap ? { overCap: true } : {}) }, chk.confirm);
    if (kind === 'order') syncOrderPoints(db, rec, `RECEIPT:${rec.id}:${crypto.randomBytes(6).toString('hex')}`);
    const code = kinds[kind].code(rec);
    recordAuditLog(db, { actor: 'admin', action: chk.confirm ? 'BANK_RECEIPT_CONFIRMED' : allowOverCap ? 'BANK_RECEIPT_RECORDED_OVER_CAP' : 'BANK_RECEIPT_RECORDED', shopId: rec.shopId, detail: `${kind} #${code} · ${chk.receipt.amount}đ · mã GD ${chk.receipt.ref}${note ? ` · ${note}` : ''}` });
    const short = reopenIfShort(db, kind, rec, orderValue);
    saveDb(db);
    if (short) broadcastNotification(...short);
    res.status(201).json({ receivedTotal: recon.receivedTotal(rec, orderValue), orderValue, receipts: rec.bankReceipts.length, due: recon.amountDue(rec, orderValue).due, reopened: !!short });
  });

  // one screen of everything that needs a human: one row per order, with every reason it needs attention
  app.get('/api/admin/inbox', requireAdmin, (req, res) => {
    const db = req.db;
    const shops = new Map((db.shops || []).map((s) => [s.id, s]));
    const ageMin = (t) => Math.max(0, Math.floor((Date.now() - Date.parse(t)) / 60000)) || 0;
    const lateMin = Number(process.env.INBOX_PENDING_MIN) || 15;
    const transferMin = Number(process.env.INBOX_TRANSFER_MIN) || 10;
    const sev = { high: 0, medium: 1 };
    const items = [];
    for (const [kind, list] of [['order', db.orders || []], ['errand', db.errands || []]]) {
      for (const r of list) {
        const issues = [];
        const add = (type, severity, detail, at, amount) => issues.push({ type, severity, detail, at: at || r.updatedAt || r.createdAt, amount: amount || 0 });
        const dead = ['CANCELLED', 'REJECTED'].includes(r.status);
        const closed = dead || r.status === 'COMPLETED';
        const problem = recon.dataProblem(r);
        if (problem) add('DATA_PROBLEM', 'high', problem);
        else {
          const orderValue = kinds[kind].paidTotal(r);
          const disputeOpen = !!(r.dispute && r.dispute.status === 'OPEN');
          const { due } = recon.amountDue(r, orderValue);
          const declared = recon.declaredReceipts(r);
          const settled = ['PAID', 'REFUNDED'].includes(r.paymentStatus);
          if (disputeOpen) add('DISPUTE_OPEN', 'high', r.dispute.type || '', r.dispute.createdAt || r.dispute.at);
          if (!closed && ['PENDING', 'REQUESTED'].includes(r.status) && ageMin(r.createdAt) >= lateMin) add('ORDER_WAITING', 'medium', `${ageMin(r.createdAt)} phút chưa được shop nhận`, r.createdAt);
          // money still owed after a transfer was checked or revoked, also on orders already delivered
          if (!dead && !isCash(r) && !settled && due > 0 && (r.paymentShort || r.status === 'COMPLETED')) add('PAYMENT_SHORT', r.status === 'COMPLETED' ? 'high' : 'medium', `còn thiếu ${due.toLocaleString('vi-VN')}đ${r.status === 'COMPLETED' ? ' (đơn đã hoàn tất)' : ''}`, r.paymentShort ? r.paymentShort.at : r.updatedAt, due);
          if (declared.length) add('RECEIPT_TO_VERIFY', dead ? 'high' : 'medium', `${declared.length} giao dịch shop khai chờ đối chiếu sao kê${dead ? ' (đơn đã hủy: đối chiếu để hoàn tiền nếu khách đã chuyển)' : ''}`, declared[0].at, declared.reduce((a, x) => a + x.amount, 0));
          const markedAt = r.customerConfirmedPaidAt || r.updatedAt || r.createdAt;
          if (!closed && r.paymentStatus === 'CUSTOMER_MARKED_PAID' && !declared.length && due > 0 && ageMin(markedAt) >= transferMin) add('TRANSFER_TO_CHECK', 'medium', `khách báo đã chuyển ${ageMin(markedAt)} phút trước, chưa có giao dịch nào được ghi`, markedAt, due);
          if (!disputeOpen) {
            const received = receivedOf(r, orderValue);
            const left = received - (Number(r.refundedAmount) || 0);
            const overLeft = Math.max(0, received - orderValue - Math.max(0, (Number(r.refundedAmount) || 0) - goodsRefundedOf(r)));
            if (left > 0 && (overLeft > 0 || dead)) add('REFUND_DUE', 'high', overLeft > 0 ? `khách chuyển thừa ${overLeft.toLocaleString('vi-VN')}đ` : `đơn đã hủy còn giữ ${left.toLocaleString('vi-VN')}đ`, r.updatedAt, overLeft > 0 ? overLeft : left);
          }
        }
        if (!issues.length) continue;
        issues.sort((a, b) => sev[a.severity] - sev[b.severity]);
        const s = shops.get(r.shopId) || {};
        const oldest = issues.map((i) => i.at).filter(Boolean).sort()[0] || r.createdAt;
        items.push({ kind, id: r.id, code: kinds[kind].code(r), status: r.status, paymentStatus: r.paymentStatus, shopName: s.shopName || '', shopPhone: s.phone || '', customerPhone: r.customerPhone || '', severity: issues[0].severity, type: issues[0].type, at: oldest, ageMin: ageMin(oldest), issues });
      }
    }
    const system = [];
    const meta = db.meta || {};
    const fs = require('fs');
    if (meta.lastBackupError) system.push({ type: 'BACKUP_FAILED', severity: 'high', detail: meta.lastBackupError.message, at: meta.lastBackupError.at });
    if (!meta.lastBackup || Date.now() - Date.parse(meta.lastBackup.at) > 48 * 3600 * 1000) system.push({ type: 'BACKUP_OLD', severity: 'high', detail: meta.lastBackup ? `bản gần nhất ${meta.lastBackup.at}` : 'chưa có bản sao lưu nào', at: meta.lastBackup ? meta.lastBackup.at : null });
    let keyOk = false;
    try {
      keyOk = !!require('./ops').backupKey();
      if (!keyOk) system.push({ type: 'BACKUP_NOT_ENCRYPTED', severity: 'medium', detail: 'chưa đặt BACKUP_KEY: bản sao lưu chưa mã hóa', at: null });
    } catch (_) {
      system.push({ type: 'BACKUP_KEY_INVALID', severity: 'high', detail: 'BACKUP_KEY sai định dạng (cần 64 ký tự hex): sao lưu sẽ lỗi', at: null });
    }
    const off = process.env.BACKUP_OFFSITE_DIR;
    if (keyOk && !off) system.push({ type: 'BACKUP_NOT_OFFSITE', severity: 'medium', detail: 'chưa đặt BACKUP_OFFSITE_DIR: bản mã hóa vẫn nằm trên máy chủ', at: null });
    else if (off) {
      let ok = false;
      try {
        ok = fs.statSync(off).isDirectory();
        fs.accessSync(off, fs.constants.W_OK);
      } catch (_) {
        ok = false;
      }
      if (!ok) system.push({ type: 'BACKUP_OFFSITE_MISSING', severity: 'high', detail: 'thư mục BACKUP_OFFSITE_DIR không truy cập được (ổ ngoài chưa gắn?)', at: null });
    }
    for (const ch of require('./notify').channels) {
      const tg = ch.adminSummary(db);
      // a channel this server does not use has nothing to report (a restore pauses Zalo even when it is off)
      if (!tg.sending) continue;
      const L = ch.label;
      const T = ch.name.toUpperCase();
      if (tg.dead) system.push({ type: `${T}_FAILED`, severity: 'medium', detail: `${tg.dead} thông báo ${L} cho shop không gửi được (xem mục ${L})`, at: null });
      if (tg.botError) system.push({ type: `${T}_FAILED`, severity: 'high', detail: `Bot ${L} chưa sẵn sàng (${tg.botError}): không gửi và không liên kết được`, at: null });
      if (tg.paused) system.push({ type: `${T}_FAILED`, severity: 'high', detail: `Kênh ${L} đang tạm dừng ${tg.paused.reason === 'RESTORED' ? 'sau khi khôi phục dữ liệu' : 'vì hết hạn mức tin nhắn'} (${tg.paused.detail || ''}). Kiểm tra với ${L} rồi bấm "Mở lại kênh" ở mục ${L}`, at: tg.paused.since });
      if (tg.quota && tg.quota.gone) system.push({ type: `${T}_FAILED`, severity: 'high', detail: `${L}: đã gửi ${tg.quota.used}/${tg.quota.limit} tin trong tháng, ngừng gửi tới tháng sau hoặc tới khi tăng ${T}_MONTHLY_LIMIT`, at: null });
      else if (tg.quota && tg.quota.tight) system.push({ type: `${T}_BACKLOG`, severity: 'medium', detail: `${L}: đã gửi ${tg.quota.used}/${tg.quota.limit} tin trong tháng; tin thử và câu trả lời của bot đã tắt để dành cho tin đơn mới`, at: null });
      if (tg.pollError) system.push({ type: `${T}_FAILED`, severity: 'high', detail: `Máy chủ không nhận được tin từ ${L} (${tg.pollError.error}): shop chưa liên kết được`, at: tg.pollError.since });
      if (tg.oldestPendingAt && Date.now() - Date.parse(tg.oldestPendingAt) > 10 * 60 * 1000) system.push({ type: `${T}_BACKLOG`, severity: 'medium', detail: `${tg.pending} thông báo ${L} đang chờ, lâu nhất từ ${tg.oldestPendingAt}`, at: tg.oldestPendingAt });
    }
    {
      const wp = require('./webpush').adminSummary(db);
      if (wp.keyProblem) system.push({ type: 'WEBPUSH_FAILED', severity: 'high', detail: 'Khóa VAPID của thông báo trên trình duyệt không dùng được (hai khóa không cùng một cặp, sai định dạng hoặc thiếu WEBPUSH_SUBJECT): không gửi và shop không bật được', at: null });
      if (wp.sending && wp.dead) system.push({ type: 'WEBPUSH_FAILED', severity: 'medium', detail: `${wp.dead} thông báo trên trình duyệt cho shop không gửi được trong 24 giờ qua (xem mục Web Push)`, at: null });
      if (wp.sending && wp.oldestPendingAt && Date.now() - Date.parse(wp.oldestPendingAt) > 10 * 60 * 1000) system.push({ type: 'WEBPUSH_BACKLOG', severity: 'medium', detail: `${wp.pending} thông báo trên trình duyệt đang chờ, lâu nhất từ ${wp.oldestPendingAt}`, at: wp.oldestPendingAt });
    }
    items.sort((a, b) => sev[a.severity] - sev[b.severity] || String(a.at).localeCompare(String(b.at)));
    const counts = {};
    for (const i of items) for (const x of i.issues) counts[x.type] = (counts[x.type] || 0) + 1;
    for (const x of system) counts[x.type] = (counts[x.type] || 0) + 1;
    const limit = 200;
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const want = req.query.type ? String(req.query.type) : '';
    const filtered = want ? items.filter((i) => i.issues.some((x) => x.type === want)) : items;
    res.json({ counts, total: filtered.length + system.length, records: filtered.length, page, pages: Math.max(1, Math.ceil(filtered.length / limit)), truncated: filtered.length > page * limit, items: filtered.slice((page - 1) * limit, page * limit), system });
  });

  // records with money still to give back and no open dispute (overpayment, cancelled / refunded orders)
  app.get('/api/admin/payments/refundable', requireAdmin, (req, res) => {
    const db = req.db;
    const shopName = (id) => ((db.shops || []).find((s) => s.id === id) || {}).shopName || '';
    const rows = [];
    for (const [kind, list] of [['order', db.orders || []], ['errand', db.errands || []]]) {
      for (const r of list) {
        if (r.dispute && r.dispute.status === 'OPEN') continue;
        const orderValue = kinds[kind].paidTotal(r);
        const received = receivedOf(r, orderValue);
        const left = received - (Number(r.refundedAmount) || 0);
        if (left <= 0) continue;
        const overLeft = Math.max(0, received - orderValue - Math.max(0, (Number(r.refundedAmount) || 0) - goodsRefundedOf(r)));
        const closed = ['CANCELLED', 'REJECTED'].includes(r.status) || r.paymentStatus === 'REFUNDED' || (r.disputeHistory || []).length + (r.dispute ? 1 : 0) >= MAX_DISPUTES;
        if (!overLeft && !closed) continue;
        rows.push({ kind, id: r.id, code: kinds[kind].code(r), shopName: shopName(r.shopId), status: r.status, paymentStatus: r.paymentStatus, orderValue, received, refunded: Number(r.refundedAmount) || 0, overpayLeft: overLeft, goodsAllowed: closed, left });
      }
    }
    res.json({ refundable: rows.slice(0, 200) });
  });

  // refund outside a dispute (e.g. an overpayment left after the dispute limit, or on a cancelled / refunded record)
  app.post('/api/admin/payments/:kind/:id/refund', requireAdmin, (req, res) => {
    const db = req.db;
    const { kind, rec } = findPayRec(db, req.params.kind, req.params.id);
    if (!rec) return res.status(404).json({ error: 'Không tìm thấy đơn.' });
    const b = req.body || {};
    const note = clean(b.note, 300).replace(/\s+/g, ' ');
    if (badData(rec, res)) return;
    const intent = b.intentId ? (rec.refundIntents || []).find((i) => i.id === b.intentId) : null;
    if (b.intentId && !intent) return res.status(404).json({ error: 'Không thấy yêu cầu hoàn tiền này (đã hết hạn?). Tạo lại yêu cầu.', code: 'REFUND_INTENT_NOT_FOUND' });
    const idem = intent ? intent.id : String(b.idempotencyKey || '');
    if (!/^[A-Za-z0-9_-]{8,80}$/.test(idem)) return res.status(400).json({ error: 'Thiếu mã chống gửi trùng (idempotencyKey).', code: 'IDEMPOTENCY_KEY_REQUIRED' });
    // normalised content: "030000" and "30000", or extra spaces in the note, are the same refund
    const fingerprint = fp([recon.parseAmount(b.amount), b.refundType, note]);
    // v4.6.14 rows were fingerprinted from the raw amount string and un-collapsed note
    const fingerprintV1 = fp([String(b.amount).trim(), b.refundType, clean(b.note, 300)]);
    // a replay is answered before any new business check (dispute opened since, etc.), with the original result
    if (intent && intent.fingerprint !== fingerprint) return res.status(409).json({ error: 'Yêu cầu hoàn tiền này được tạo cho số tiền / loại / lý do khác.', code: 'IDEMPOTENCY_KEY_MISMATCH' });
    const prev = refundRows(rec).find((r) => r.idempotencyKey === idem);
    if (prev && prev.idempotencyFingerprint !== fingerprint && prev.idempotencyFingerprint !== fingerprintV1) {
      return res.status(409).json({ error: 'Mã chống gửi trùng này đã dùng cho một lần hoàn khác (số tiền / loại / lý do khác). Tải lại danh sách rồi thử lại.', code: 'IDEMPOTENCY_KEY_MISMATCH' });
    }
    if (prev) return res.json({ refund: { id: prev.id, amount: prev.amount, goodsAmount: prev.goodsAmount, overpayAmount: prev.overpayAmount }, ...(prev.result || {}), idempotent: true });
    if (intent && Date.parse(intent.expiresAt) < Date.now()) return res.status(409).json({ error: 'Yêu cầu hoàn tiền đã hết hạn (24 giờ). Kiểm tra sao kê rồi tạo lại.', code: 'REFUND_INTENT_EXPIRED' });
    if (rec.dispute && rec.dispute.status === 'OPEN') return res.status(409).json({ error: 'Đơn đang có khiếu nại: hoàn tiền trong mục khiếu nại.', code: 'DISPUTE_OPEN' });
    if (note.length < 5) return res.status(400).json({ error: 'Ghi lý do hoàn tiền (từ 5 ký tự).', code: 'REFUND_NOTE_REQUIRED' });
    // the same amount refunded on this record a few minutes ago under another key (other tab / device / lost key): ask before paying twice
    // the confirmation must name every look-alike refund that exists right now (a new one since the warning asks again)
    const twins = twinsOf(rec, recon.parseAmount(b.amount), fingerprint);
    const twin = twins[0];
    const named = Array.isArray(b.confirmDuplicate) ? b.confirmDuplicate.map(String) : typeof b.confirmDuplicate === 'string' ? [b.confirmDuplicate] : [];
    if (twin && (named.length !== twins.length || !twins.every((t) => named.includes(t.id)))) {
      return res.status(409).json({ twinId: twin.id, twinIds: twins.map((t) => t.id), error: `Đơn này vừa được hoàn ${twin.amount.toLocaleString('vi-VN')}đ lúc ${new Date(twin.at).toLocaleTimeString('vi-VN')}. Kiểm tra sao kê; nếu đúng là cần hoàn thêm, xác nhận hoàn lần nữa.`, code: 'REFUND_DUPLICATE_SUSPECT', at: twin.at });
    }
    const type = b.refundType === 'GOODS' ? 'GOODS' : b.refundType === 'OVERPAY' ? 'OVERPAY' : null;
    if (!type) return res.status(400).json({ error: 'Chọn loại hoàn: OVERPAY (tiền chuyển thừa) hoặc GOODS (tiền hàng).', code: 'REFUND_TYPE_REQUIRED' });
    // refunding goods outside a dispute only for closed records (cancelled, already refunded, or out of disputes)
    const closed = ['CANCELLED', 'REJECTED'].includes(rec.status) || rec.paymentStatus === 'REFUNDED' || (rec.disputeHistory || []).length + (rec.dispute ? 1 : 0) >= MAX_DISPUTES;
    if (type === 'GOODS' && !closed) return res.status(400).json({ error: 'Hoàn tiền hàng của đơn đang hoạt động: xử lý qua khiếu nại của khách.', code: 'REFUND_GOODS_NEEDS_DISPUTE' });
    const orderValue = kinds[kind].paidTotal(rec);
    const received = receivedOf(rec, orderValue);
    if (received <= 0) return res.status(400).json({ error: 'Chưa có khoản tiền nào được Admin đối soát cho đơn này.', code: 'REFUND_PAYMENT_UNVERIFIED' });
    const refund = recon.parseAmount(b.amount);
    const remaining = received - (Number(rec.refundedAmount) || 0);
    const split = Number.isSafeInteger(refund) && refund > 0 && refund <= remaining ? refundSplit(rec, orderValue, received, refund, type) : { error: remaining };
    if (split.error !== undefined) return res.status(400).json({ error: `Số tiền hoàn phải là số nguyên từ 1đ đến ${Math.max(0, split.error).toLocaleString('vi-VN')}đ.`, code: 'REFUND_AMOUNT_INVALID' });
    // optional bank reference of the outgoing refund transfer: one transfer can only be recorded once, whenever it is retried
    const ref = refundRefOf(db, rec, b.refundRef);
    if (ref.error) return res.status(ref.status).json(ref.error);
    const refundRef = ref.value;
    const { row, reversed } = writeRefund(db, kind, rec, orderValue, received, refund, split, { note });
    if (refundRef) row.refundRef = refundRef;
    if (intent) Object.assign(intent, { status: 'RECORDED', refundId: row.id, recordedAt: new Date().toISOString() });
    row.idempotencyKey = idem;
    row.idempotencyFingerprint = fingerprint;
    row.result = { refundedAmount: rec.refundedAmount, paymentStatus: rec.paymentStatus, pointsReversed: reversed };
    const code = kinds[kind].code(rec);
    const msg = `Admin hoàn ${refund.toLocaleString('vi-VN')}đ${type === 'OVERPAY' ? ' (tiền chuyển thừa)' : ''}: ${note}`;
    const c1 = notify(db, kind, rec, 'CUSTOMER', 'REFUND_ISSUED', `Đơn #${code}: đã hoàn tiền`, msg);
    const c2 = notify(db, kind, rec, 'SHOP', 'REFUND_ISSUED', `Đơn #${code}: Admin đã hoàn tiền`, msg);
    recordAuditLog(db, { actor: 'admin', action: 'REFUND_ISSUED', shopId: rec.shopId, detail: `${kind} #${code} · ${refund}đ (${type}: hàng ${split.goods}đ, thừa ${split.over}đ)${reversed ? ` · thu hồi ${reversed} điểm` : ''} · ${note}` });
    saveDb(db);
    broadcastNotification(...c1);
    broadcastNotification(...c2);
    res.status(201).json({ refund: { id: row.id, amount: row.amount, goodsAmount: row.goodsAmount, overpayAmount: row.overpayAmount }, refundedAmount: rec.refundedAmount, paymentStatus: rec.paymentStatus, pointsReversed: reversed });
  });

  app.get('/api/admin/backups', requireAdmin, (req, res) => {
    const meta = req.db.meta || {};
    res.json({ backups: ops.listBackups(ops.backupDir(DB_PATH)).slice(0, 30), lastBackup: meta.lastBackup || null, lastBackupError: meta.lastBackupError || null });
  });
  app.post('/api/admin/backups', requireAdmin, async (req, res) => {
    try {
      const r = await ops.backupDb(DB_PATH, ops.backupDir(DB_PATH), process.env.BACKUP_KEEP ?? 14);
      const db = loadDb();
      db.meta.lastBackup = { file: r.file, size: r.size, at: new Date().toISOString() };
      delete db.meta.lastBackupError;
      recordAuditLog(db, { actor: 'admin', action: 'BACKUP_CREATED', detail: `${r.file} (${r.size} bytes)` });
      saveDb(db);
      res.status(201).json({ backup: { file: r.file, size: r.size, tables: r.tables } });
    } catch (err) {
      res.status(500).json({ error: `Sao lưu thất bại: ${err.message}`, code: 'BACKUP_FAILED' });
    }
  });
};
module.exports.DISPUTE_TYPES = DISPUTE_TYPES;

'use strict';

/**
 * V4.4 API: road routing, shop vouchers (incl. holiday events), loyalty points,
 * prize claims and the Admin-imported reference directory of business households.
 */
const { CENTER, MAX_RADIUS_KM } = require('./config');
const { loadDb, saveDb, generateId, isShopPubliclyVisible, getAuthSecret } = require('./store');
const otp = require('./otp');
const { normalizePhone } = require('./utils/auth');

module.exports = function registerV44Routes(app, deps) {
  const {
    requireMemberShop,
    requireAdmin,
    createRateLimiter,
    recordAuditLog,
    createNotification,
    broadcastNotification,
    findOrderByCodeOrId,
    hasStrictTrackingToken,
    promo,
    routing,
    directory
  } = deps;

  // One-time migration: prize codes saved in plaintext by 4.4.0 become keyed hashes
  try {
    const mdb = loadDb();
    let migrated = 0;
    for (const c of mdb.prizeClaims || []) {
      if (c.prizeCode) {
        c.prizeCodeHash = promo.hashPrizeCode(c.shopId, c.prizeCode);
        c.prizeCodeHint = `…${String(c.prizeCode).slice(-4)}`;
        delete c.prizeCode;
        migrated++;
      }
    }
    if (migrated) saveDb(mdb);
  } catch (_) {
    /* database not ready yet */
  }

  const routeLimiter = createRateLimiter(90, 15 * 60 * 1000);
  const loyaltyLimiter = createRateLimiter(40, 15 * 60 * 1000);
  const prizeLimiter = createRateLimiter(30, 15 * 60 * 1000);

  // --------------------------------------------------------------------------
  // Road route (shop -> customer). Coordinates only; the upstream host is fixed server-side.
  // --------------------------------------------------------------------------
  app.get('/api/route', routeLimiter, async (req, res) => {
    const nums = ['fromLat', 'fromLng', 'toLat', 'toLng'].map((k) =>
      /^-?\d{1,3}(\.\d+)?$/.test(String(req.query[k] || '')) ? Number(req.query[k]) : NaN
    );
    if (nums.some((n) => !Number.isFinite(n))) {
      return res.status(400).json({ error: 'Thiếu hoặc sai tọa độ lộ trình.', code: 'INVALID_ROUTE_COORDS' });
    }
    try {
      const route = await routing.getRoute({ lat: nums[0], lng: nums[1] }, { lat: nums[2], lng: nums[3] });
      return res.json({ route });
    } catch (err) {
      if (err.code === 'ROUTE_OUT_OF_AREA') {
        return res.status(400).json({ error: err.message, code: err.code });
      }
      return res.status(500).json({ error: 'Không tính được lộ trình.', code: 'ROUTE_ERROR' });
    }
  });

  // --------------------------------------------------------------------------
  // Vouchers (shop owner)
  // --------------------------------------------------------------------------
  function formatVoucherForOwner(db, v) {
    return {
      ...promo.formatVoucherPublic(db, v),
      totalLimit: v.totalLimit,
      usedCount: promo.voucherUsedCount(db, v.id),
      isPublic: v.isPublic !== false,
      status: v.status,
      createdAt: v.createdAt
    };
  }

  app.get('/api/shops/me/vouchers', requireMemberShop, (req, res) => {
    const list = (req.db.vouchers || [])
      .filter((v) => v.shopId === req.shop.id)
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      .map((v) => formatVoucherForOwner(req.db, v));
    res.json({ vouchers: list, eventTemplates: promo.buildEventTemplates() });
  });

  app.post('/api/shops/me/vouchers', requireMemberShop, (req, res) => {
    const db = req.db;
    if (req.shop.verificationStatus !== 'approved') {
      return res.status(403).json({ error: 'Chỉ cửa hàng đã được duyệt mới tạo được voucher.', code: 'SHOP_NOT_APPROVED' });
    }
    db.vouchers = Array.isArray(db.vouchers) ? db.vouchers : [];
    if (db.vouchers.filter((v) => v.shopId === req.shop.id).length >= 200) {
      return res.status(400).json({ error: 'Mỗi cửa hàng tạo tối đa 200 voucher.', code: 'VOUCHER_LIMIT' });
    }
    const result = promo.normalizeVoucherInput(req.body || {}, req.shop.id);
    if (result.error) return res.status(400).json(result);
    if (db.vouchers.some((v) => v.shopId === req.shop.id && v.code === result.voucher.code)) {
      return res.status(409).json({ error: `Mã voucher ${result.voucher.code} đã tồn tại ở cửa hàng của bạn.`, code: 'VOUCHER_CODE_EXISTS' });
    }
    db.vouchers.push(result.voucher);
    recordAuditLog(db, {
      actor: `shop:${req.shop.id}`,
      action: 'VOUCHER_CREATED',
      shopId: req.shop.id,
      shopName: req.shop.shopName,
      detail: `${result.voucher.code} · ${result.voucher.type} ${result.voucher.value}`
    });
    saveDb(db);
    res.status(201).json({ voucher: formatVoucherForOwner(db, result.voucher) });
  });

  app.put('/api/shops/me/vouchers/:id', requireMemberShop, (req, res) => {
    const db = req.db;
    const idx = (db.vouchers || []).findIndex((v) => v.id === req.params.id && v.shopId === req.shop.id);
    if (idx < 0) return res.status(404).json({ error: 'Không tìm thấy voucher.' });
    const existing = db.vouchers[idx];
    const body = { ...(req.body || {}) };
    // Once a voucher has been used its code and discount terms are frozen; only period/limits/status may change
    if (promo.voucherUsedCount(db, existing.id) > 0) {
      for (const k of ['code', 'type', 'value', 'maxDiscount', 'minOrder']) delete body[k];
    }
    const result = promo.normalizeVoucherInput(body, req.shop.id, existing);
    if (result.error) return res.status(400).json(result);
    if (db.vouchers.some((v) => v.shopId === req.shop.id && v.code === result.voucher.code && v.id !== existing.id)) {
      return res.status(409).json({ error: `Mã voucher ${result.voucher.code} đã tồn tại ở cửa hàng của bạn.`, code: 'VOUCHER_CODE_EXISTS' });
    }
    db.vouchers[idx] = result.voucher;
    recordAuditLog(db, {
      actor: `shop:${req.shop.id}`,
      action: 'VOUCHER_UPDATED',
      shopId: req.shop.id,
      shopName: req.shop.shopName,
      detail: `${result.voucher.code} · ${result.voucher.status}`
    });
    saveDb(db);
    res.json({ voucher: formatVoucherForOwner(db, result.voucher) });
  });

  app.delete('/api/shops/me/vouchers/:id', requireMemberShop, (req, res) => {
    const db = req.db;
    const voucher = (db.vouchers || []).find((v) => v.id === req.params.id && v.shopId === req.shop.id);
    if (!voucher) return res.status(404).json({ error: 'Không tìm thấy voucher.' });
    if ((db.voucherRedemptions || []).some((r) => r.voucherId === voucher.id)) {
      return res.status(400).json({
        error: 'Voucher đã có đơn sử dụng nên không xóa được. Hãy chuyển sang Tạm ngưng.',
        code: 'VOUCHER_IN_USE'
      });
    }
    db.vouchers = db.vouchers.filter((v) => v.id !== voucher.id);
    saveDb(db);
    res.json({ ok: true });
  });

  // Public: running/upcoming vouchers of one approved shop
  app.get('/api/shops/:id/vouchers', (req, res) => {
    const db = loadDb();
    const shop = db.shops.find((s) => s.id === req.params.id && isShopPubliclyVisible(s));
    if (!shop) return res.status(404).json({ error: 'Không tìm thấy cửa hàng.' });
    res.json({ vouchers: promo.listPublicVouchers(db, shop.id), loyalty: promo.publicLoyalty(shop) });
  });

  // Public: every running public voucher in the area (home page "Ưu đãi đang chạy")
  app.get('/api/vouchers/featured', (req, res) => {
    const db = loadDb();
    const out = [];
    for (const shop of db.shops) {
      if (!isShopPubliclyVisible(shop)) continue;
      for (const v of promo.listPublicVouchers(db, shop.id)) {
        if (v.state === 'RUNNING') out.push({ ...v, shopName: shop.shopName, shopCategory: shop.category });
      }
    }
    out.sort((a, b) => String(a.endAt).localeCompare(String(b.endAt)));
    res.json({ vouchers: out.slice(0, 24) });
  });

  // --------------------------------------------------------------------------
  // Loyalty points
  // --------------------------------------------------------------------------
  app.get('/api/shops/me/loyalty', requireMemberShop, (req, res) => {
    const db = req.db;
    const ledger = (db.pointsLedger || []).filter((e) => e.shopId === req.shop.id);
    const byPhone = new Map();
    for (const e of ledger) byPhone.set(e.customerPhone, (byPhone.get(e.customerPhone) || 0) + e.points);
    const members = [...byPhone.entries()]
      .map(([phone, balance]) => ({ phoneMasked: `${phone.slice(0, 3)}****${phone.slice(-3)}`, balance }))
      .sort((a, b) => b.balance - a.balance)
      .slice(0, 100);
    res.json({
      loyalty: promo.normalizeLoyaltyConfig({}, req.shop.loyalty || {}),
      members,
      totals: {
        earned: ledger.filter((e) => e.type === 'EARN').reduce((s, e) => s + e.points, 0),
        redeemed: -ledger.filter((e) => e.type === 'REDEEM').reduce((s, e) => s + e.points, 0),
        refunded: ledger.filter((e) => e.type === 'REFUND').reduce((s, e) => s + e.points, 0)
      }
    });
  });

  app.put('/api/shops/me/loyalty', requireMemberShop, (req, res) => {
    const db = req.db;
    const shop = db.shops.find((s) => s.id === req.shop.id);
    shop.loyalty = promo.normalizeLoyaltyConfig(req.body || {}, shop.loyalty || {});
    shop.updatedAt = new Date().toISOString();
    recordAuditLog(db, {
      actor: `shop:${shop.id}`,
      action: 'LOYALTY_UPDATED',
      shopId: shop.id,
      shopName: shop.shopName,
      detail: shop.loyalty.enabled
        ? `Bật tích điểm: ${shop.loyalty.earnPerVnd}đ = 1 điểm, 1 điểm = ${shop.loyalty.pointValueVnd}đ`
        : 'Tắt tích điểm'
    });
    saveDb(db);
    res.json({ loyalty: shop.loyalty });
  });

  // Customer wallet: balance is only revealed to an SMS-verified phone session for that phone
  app.post('/api/loyalty/balance', loyaltyLimiter, (req, res) => {
    const db = loadDb();
    const body = req.body || {};
    const shop = db.shops.find((s) => s.id === body.shopId && isShopPubliclyVisible(s));
    if (!shop) return res.status(404).json({ error: 'Không tìm thấy cửa hàng.' });
    const loyalty = promo.publicLoyalty(shop);
    if (!loyalty.enabled) return res.json({ loyalty, verified: false, balance: null });
    const phone = normalizePhone(body.customerPhone);
    const verified = Boolean(phone) && otp.sessionValid(db, req.get('x-phone-token'), phone, getAuthSecret());
    res.json({
      loyalty,
      verified,
      balance: verified ? promo.pointsBalance(db, shop.id, phone) : null,
      pendingPoints: verified ? promo.pendingPoints(db, shop.id, phone) : null,
      hint: verified ? '' : 'Xác minh số điện thoại bằng mã OTP để xem và dùng điểm.'
    });
  });

  // --------------------------------------------------------------------------
  // Prize claims (products with a prize / lucky-draw policy)
  // --------------------------------------------------------------------------
  function formatClaim(c) {
    const { prizeCodeHash, ...rest } = c;
    return rest;
  }

  app.post('/api/orders/:orderCode/prize-claims', prizeLimiter, (req, res) => {
    const db = loadDb();
    const order = findOrderByCodeOrId(db, req.params.orderCode);
    if (!order || !hasStrictTrackingToken(req, order)) {
      return res.status(403).json({ error: 'Không có quyền gửi yêu cầu đổi thưởng cho đơn này.', code: 'FORBIDDEN' });
    }
    if (order.dispute && order.dispute.status === 'OPEN') {
      return res.status(409).json({ error: 'Đơn đang có khiếu nại, chờ Admin xử lý.', code: 'DISPUTE_OPEN' });
    }
    if (order.status !== 'COMPLETED') {
      return res.status(400).json({ error: 'Chỉ gửi yêu cầu đổi thưởng sau khi đơn hàng hoàn tất.', code: 'ORDER_NOT_COMPLETED' });
    }
    const body = req.body || {};
    const item = (order.items || []).find((it) => it.productId === body.productId && it.prizePolicy && it.prizePolicy.hasPrize);
    if (!item) {
      return res.status(400).json({ error: 'Mặt hàng này không có chương trình trúng thưởng.', code: 'NO_PRIZE_POLICY' });
    }
    if (item.prizePolicy.validUntil && new Date().toISOString() > item.prizePolicy.validUntil) {
      return res.status(400).json({ error: 'Chương trình trúng thưởng đã hết hạn đổi.', code: 'PRIZE_EXPIRED' });
    }
    const prizeCode = promo.cleanText(body.prizeCode, 60).toUpperCase();
    const prizeNote = promo.cleanText(body.prizeNote, 300);
    if (!prizeCode && !prizeNote) {
      return res.status(400).json({ error: 'Vui lòng nhập mã trúng thưởng hoặc mô tả giải thưởng.', code: 'PRIZE_INFO_REQUIRED' });
    }
    db.prizeClaims = Array.isArray(db.prizeClaims) ? db.prizeClaims : [];
    const mine = db.prizeClaims.filter((c) => c.orderId === order.id && c.productId === item.productId && c.status !== 'REJECTED');
    if (mine.length >= Math.max(1, Math.round(item.quantity))) {
      return res.status(400).json({ error: 'Đã gửi đủ số yêu cầu đổi thưởng cho mặt hàng này.', code: 'PRIZE_CLAIM_LIMIT' });
    }
    const prizeCodeHash = prizeCode ? promo.hashPrizeCode(order.shopId, prizeCode) : '';
    if (prizeCodeHash && db.prizeClaims.some((c) => c.shopId === order.shopId && c.prizeCodeHash === prizeCodeHash && c.status !== 'REJECTED')) {
      return res.status(409).json({ error: 'Mã trúng thưởng này đã được gửi đổi trước đó.', code: 'PRIZE_CODE_USED' });
    }
    const now = new Date().toISOString();
    const claim = {
      id: generateId('prz'),
      shopId: order.shopId,
      orderId: order.id,
      orderCode: order.orderCode,
      productId: item.productId,
      productName: item.name,
      programName: item.prizePolicy.programName,
      customerName: order.customerName,
      customerPhone: normalizePhone(order.customerPhone),
      // Only a keyed hash (duplicate check) and the last 4 characters (handover check) are stored
      prizeCodeHash,
      prizeCodeHint: prizeCode ? `…${prizeCode.slice(-4)}` : '',
      prizeNote,
      status: 'PENDING',
      shopNote: '',
      history: [{ status: 'PENDING', at: now }],
      createdAt: now,
      updatedAt: now
    };
    db.prizeClaims.push(claim);
    const notif = createNotification(db, {
      recipientType: 'SHOP',
      recipientId: order.shopId,
      orderId: order.id,
      orderCode: order.orderCode,
      type: 'PRIZE_CLAIM_CREATED',
      title: `Yêu cầu đổi thưởng đơn #${order.orderCode}`,
      message: `Khách ${order.customerName} gửi yêu cầu đổi thưởng "${item.prizePolicy.programName}" cho ${item.name}.`,
      eventKey: `PRIZE_CLAIM_CREATED:${claim.id}`
    });
    saveDb(db);
    broadcastNotification(`SHOP:${order.shopId}`, notif);
    res.status(201).json({ claim: formatClaim(claim) });
  });

  app.get('/api/orders/:orderCode/prize-claims', prizeLimiter, (req, res) => {
    const db = loadDb();
    const order = findOrderByCodeOrId(db, req.params.orderCode);
    if (!order || !hasStrictTrackingToken(req, order)) {
      return res.status(403).json({ error: 'Không có quyền xem yêu cầu đổi thưởng của đơn này.', code: 'FORBIDDEN' });
    }
    res.json({ claims: (db.prizeClaims || []).filter((c) => c.orderId === order.id).map(formatClaim) });
  });

  app.get('/api/shops/me/prize-claims', requireMemberShop, (req, res) => {
    const claims = (req.db.prizeClaims || [])
      .filter((c) => c.shopId === req.shop.id)
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      .map(formatClaim);
    res.json({ claims });
  });

  app.patch('/api/shops/me/prize-claims/:id', requireMemberShop, (req, res) => {
    const db = req.db;
    const claim = (db.prizeClaims || []).find((c) => c.id === req.params.id && c.shopId === req.shop.id);
    if (!claim) return res.status(404).json({ error: 'Không tìm thấy yêu cầu đổi thưởng.' });
    const claimOrder = (db.orders || []).find((o) => o.id === claim.orderId);
    if (claimOrder && claimOrder.dispute && claimOrder.dispute.status === 'OPEN') {
      return res.status(409).json({ error: 'Đơn đang có khiếu nại, chờ Admin xử lý.', code: 'DISPUTE_OPEN' });
    }
    const next = String((req.body && req.body.status) || '').toUpperCase();
    if (!(promo.PRIZE_TRANSITIONS[claim.status] || []).includes(next)) {
      return res.status(400).json({
        error: `Không thể chuyển yêu cầu đổi thưởng từ ${claim.status} sang ${next || '(trống)'}.`,
        code: 'INVALID_PRIZE_TRANSITION'
      });
    }
    const now = new Date().toISOString();
    claim.status = next;
    claim.shopNote = promo.cleanText(req.body.shopNote, 300) || claim.shopNote;
    claim.updatedAt = now;
    claim.history.push({ status: next, at: now });
    const labels = { APPROVED: 'được chấp nhận', REJECTED: 'bị từ chối', REDEEMED: 'đã trao thưởng' };
    const notif = createNotification(db, {
      recipientType: 'CUSTOMER',
      recipientId: claim.orderCode,
      orderId: claim.orderId,
      orderCode: claim.orderCode,
      type: `PRIZE_CLAIM_${next}`,
      title: `Yêu cầu đổi thưởng ${labels[next]}`,
      message: `${req.shop.shopName}: yêu cầu đổi thưởng "${claim.programName}" ${labels[next]}.${claim.shopNote ? ` Ghi chú: ${claim.shopNote}` : ''}`,
      eventKey: `PRIZE_CLAIM_${next}:${claim.id}`
    });
    saveDb(db);
    broadcastNotification(`CUSTOMER:${claim.orderCode}`, notif);
    res.json({ claim: formatClaim(claim) });
  });

  // --------------------------------------------------------------------------
  // Reference directory of business households (Admin import, read-only for the public)
  // --------------------------------------------------------------------------
  app.get('/api/directory', (req, res) => {
    const db = loadDb();
    const lat = req.query.lat !== undefined && req.query.lat !== '' ? Number(req.query.lat) : CENTER.lat;
    const lng = req.query.lng !== undefined && req.query.lng !== '' ? Number(req.query.lng) : CENTER.lng;
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      return res.status(400).json({ error: 'Tọa độ tham chiếu không hợp lệ.' });
    }
    const radiusKm = Math.min(MAX_RADIUS_KM, Math.max(0.2, Number(req.query.radiusKm) || MAX_RADIUS_KM));
    const entries = directory.listPublic(db, {
      lat,
      lng,
      radiusKm,
      q: String(req.query.q || '').slice(0, 80),
      category: String(req.query.category || '').trim()
    });
    res.json({ entries, total: entries.length });
  });

  app.get('/api/admin/directory', requireAdmin, (req, res) => {
    const all = req.db.directoryEntries || [];
    const batches = new Map();
    for (const e of all) {
      const b = batches.get(e.batchId) || {
        batchId: e.batchId,
        sourceName: e.sourceName,
        importedAt: e.importedAt,
        total: 0,
        visible: 0,
        hidden: 0,
        needsLocation: 0
      };
      b.total++;
      if (e.status === 'VISIBLE') b.visible++;
      else if (e.status === 'HIDDEN') b.hidden++;
      else b.needsLocation++;
      batches.set(e.batchId, b);
    }
    res.json({
      batches: [...batches.values()].sort((a, b) => String(b.importedAt).localeCompare(String(a.importedAt))),
      entries: all.slice(0, 500).map(({ dedupeKey, ...rest }) => rest),
      total: all.length
    });
  });

  app.post('/api/admin/directory/import', requireAdmin, (req, res) => {
    const db = req.db;
    const body = req.body || {};
    const result = directory.importEntries(db, {
      csvText: body.csvText,
      rows: body.rows,
      sourceName: body.sourceName,
      sourceUrl: body.sourceUrl,
      actor: 'admin'
    });
    if (result.error) return res.status(400).json({ error: result.error, code: 'DIRECTORY_IMPORT_INVALID' });
    recordAuditLog(db, {
      actor: 'admin',
      action: 'DIRECTORY_IMPORTED',
      detail: `Đợt ${result.summary.batchId}: nhập ${result.summary.imported}/${result.summary.total} hộ kinh doanh (trùng ${result.summary.duplicates}, ngoài vùng ${result.summary.outOfArea})`
    });
    saveDb(db);
    res.status(201).json({ summary: result.summary });
  });

  app.patch('/api/admin/directory/entries/:id', requireAdmin, (req, res) => {
    const db = req.db;
    const entry = (db.directoryEntries || []).find((e) => e.id === req.params.id);
    if (!entry) return res.status(404).json({ error: 'Không tìm thấy hộ kinh doanh.' });
    const body = req.body || {};
    if (body.lat !== undefined || body.lng !== undefined) {
      const lat = Number(body.lat);
      const lng = Number(body.lng);
      if (!directory.inCoverage(lat, lng)) {
        return res.status(400).json({ error: 'Tọa độ không hợp lệ hoặc nằm ngoài bán kính 50km.', code: 'INVALID_COORDS' });
      }
      entry.lat = lat;
      entry.lng = lng;
      if (entry.status === 'NEEDS_LOCATION') entry.status = 'HIDDEN';
    }
    if (body.status !== undefined) {
      const st = String(body.status).toUpperCase();
      if (!['VISIBLE', 'HIDDEN'].includes(st) || (st === 'VISIBLE' && !Number.isFinite(entry.lat))) {
        return res.status(400).json({ error: 'Trạng thái không hợp lệ (cần có tọa độ để hiển thị).', code: 'INVALID_STATUS' });
      }
      entry.status = st;
    }
    saveDb(db);
    const { dedupeKey, ...rest } = entry;
    res.json({ entry: rest });
  });

  // Publishing is an explicit Admin decision after checking the source and usage rights
  app.post('/api/admin/directory/batches/:batchId/publish', requireAdmin, (req, res) => {
    const db = req.db;
    const visible = req.body && req.body.visible === false ? 'HIDDEN' : 'VISIBLE';
    let changed = 0;
    for (const e of db.directoryEntries || []) {
      if (e.batchId !== req.params.batchId || e.status === 'NEEDS_LOCATION') continue;
      if (e.status !== visible) {
        e.status = visible;
        changed++;
      }
    }
    if (!(db.directoryEntries || []).some((e) => e.batchId === req.params.batchId)) {
      return res.status(404).json({ error: 'Không tìm thấy đợt nhập.' });
    }
    recordAuditLog(db, {
      actor: 'admin',
      action: visible === 'VISIBLE' ? 'DIRECTORY_BATCH_PUBLISHED' : 'DIRECTORY_BATCH_HIDDEN',
      detail: `Đợt ${req.params.batchId}: ${changed} hộ kinh doanh chuyển sang ${visible}`
    });
    saveDb(db);
    res.json({ ok: true, changed, status: visible });
  });

  app.delete('/api/admin/directory/batches/:batchId', requireAdmin, (req, res) => {
    const db = req.db;
    const before = (db.directoryEntries || []).length;
    db.directoryEntries = (db.directoryEntries || []).filter((e) => e.batchId !== req.params.batchId);
    const removed = before - db.directoryEntries.length;
    if (!removed) return res.status(404).json({ error: 'Không tìm thấy đợt nhập.' });
    recordAuditLog(db, { actor: 'admin', action: 'DIRECTORY_BATCH_DELETED', detail: `Xóa đợt ${req.params.batchId}: ${removed} hộ kinh doanh` });
    saveDb(db);
    res.json({ ok: true, removed });
  });
};

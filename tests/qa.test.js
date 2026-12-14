'use strict';

/**
 * Self-contained Automated P0 QA Suite (V4.1.2 Security Finalization)
 * Usage: npm test (starts its own ephemeral Express server + isolated temp DB)
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const tempDbPath = path.join(os.tmpdir(), `vinhphu-qa-${process.pid}-${Date.now()}.json`);
const tempSqlitePath = tempDbPath.replace(/\.json$/, '.sqlite');
process.env.DB_PATH = tempDbPath;
process.env.AUTH_SECRET = 'qa-ephemeral-secret-' + Date.now();
// chat-app alerts are closed to every shop until a pilot list is written; the tests open them to all
process.env.TELEGRAM_PILOT_SHOPS = '*';
process.env.ZALO_PILOT_SHOPS = '*';
process.env.ADMIN_USER = 'admin';
process.env.ADMIN_PASS = 'admin123';
process.env.OTP_IP_HOURLY = '500';
process.env.ERRAND_IP_HOURLY = '200';
process.env.CHAT_IP_HOURLY = '200';
process.env.ORDER_IP_LIMIT = '400';
process.env.SSE_HEARTBEAT_MS = '150';
process.env.TELEGRAM_LINK_LIMIT = '100';
process.env.WEBPUSH_SUBSCRIBE_LIMIT = '300';
process.env.WEBPUSH_TEST_LIMIT = '50';

const { startServer } = require('../server/index');
const ai = require('../server/ai');

let passedCount = 0;
function assert(cond, msg) {
  if (!cond) throw new Error('ASSERT FAIL: ' + msg);
  passedCount++;
  console.log('PASS:', msg);
}

(async () => {
  const srv = await startServer(0);
  const port = srv.address().port;
  const base = `http://127.0.0.1:${port}`;

  async function req(urlPath, opts = {}) {
    const { headers: h, noAutoCoords, noAutoTotal, ...rest } = opts;
    // Orders must carry a pinned delivery location; most tests are not about that, so pin near the center
    if (urlPath === '/api/orders' && rest.method === 'POST' && !noAutoCoords && rest.body) {
      const b = JSON.parse(rest.body);
      if (b.customerLat === undefined && b.customerLng === undefined) {
        rest.body = JSON.stringify({ ...b, customerLat: 15.6567, customerLng: 108.4104 });
      }
    }
    // like the real client: an order carries the total the customer was shown (asked from the server as a quote first)
    if (urlPath === '/api/orders' && rest.method === 'POST' && rest.body && !opts.noAutoTotal) {
      const b = JSON.parse(rest.body);
      if (b.expectedTotalAmount === undefined && b.quoteOnly !== true) {
        const qr = await fetch(base + urlPath, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(h || {}) }, body: JSON.stringify({ ...b, quoteOnly: true, idempotencyKey: undefined }) });
        const qd = await qr.json().catch(() => ({}));
        if (qr.status === 200 && qd.quote) rest.body = JSON.stringify({ ...b, expectedTotalAmount: qd.quote.totalAmount });
      }
    }
    const r = await fetch(base + urlPath, {
      ...rest,
      headers: { 'Content-Type': 'application/json', ...(h || {}) }
    });
    const d = await r.json().catch(() => ({}));
    return { status: r.status, data: d };
  }

  try {
    // 1. /api/config never leaks demo passwords
    const cfg = await req('/api/config');
    assert(
      cfg.status === 200 &&
        cfg.data.demoCredentials === undefined &&
        cfg.data.demoShops.every((s) => s.demoPassword === undefined),
      '1. /api/config does not expose demo passwords'
    );

    // 2. Boundary >50km rejected
    const out = await req('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        shopName: 'Out 50km',
        phone: '0905777001',
        password: 'Matkhau-123456',
        lat: 16.12,
        lng: 108.41
      })
    });
    assert(out.status === 400 && out.data.code === 'OUT_OF_COVERAGE_RADIUS', '2. Boundary >50km rejected by backend');

    // 3-4. Register within 50km -> pending & hidden from public map
    const reg = await req('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        shopName: 'QA Pending Shop',
        phone: '0905777002',
        password: 'Matkhau-123456',
        lat: 15.66,
        lng: 108.41,
        landmark: 'Gần chợ QA',
        businessCode: 'SECRET-HKD-99'
      })
    });
    assert(reg.status === 201 && reg.data.shop.verificationStatus === 'pending', '3. New shop defaults to pending');
    const pub1 = await req('/api/shops?radiusKm=50');
    assert(!pub1.data.shops.some((s) => s.id === reg.data.shop.id), '4. Pending shop hidden from public /api/shops');

    // 5. RBAC blocks guest & shop from Admin API
    const unauthAdm = await req('/api/admin/shops');
    const shopAsAdm = await req('/api/admin/shops', { headers: { Authorization: 'Bearer ' + reg.data.token } });
    assert(unauthAdm.status === 401 && shopAsAdm.status === 403, '5. RBAC blocks guest (401) & shop (403) from Admin API');

    // 6-9. Admin approves -> visible without businessCode -> suspend -> hidden & blocked from writing
    const adm = await req('/api/admin/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'admin', password: 'admin123' })
    });
    const appRes = await req('/api/admin/shops/' + reg.data.shop.id + '/verification', {
      method: 'PATCH',
      headers: { Authorization: 'Bearer ' + adm.data.token },
      body: JSON.stringify({ verificationStatus: 'approved' })
    });
    assert(appRes.status === 200, '6. Admin approves shop');
    const pub2 = await req('/api/shops?radiusKm=50');
    const foundPub = pub2.data.shops.find((s) => s.id === reg.data.shop.id);
    assert(Boolean(foundPub) && foundPub.businessCode === undefined, '7. Approved shop visible publicly & businessCode stripped');
    await req('/api/admin/shops/' + reg.data.shop.id + '/verification', {
      method: 'PATCH',
      headers: { Authorization: 'Bearer ' + adm.data.token },
      body: JSON.stringify({ verificationStatus: 'suspended', reason: 'QA suspend' })
    });
    const pub3 = await req('/api/shops?radiusKm=50');
    assert(!pub3.data.shops.some((s) => s.id === reg.data.shop.id), '8. Suspended shop removed from public map');
    const suspendedWrite = await req('/api/shops/me', {
      method: 'PUT',
      headers: { Authorization: 'Bearer ' + reg.data.token },
      body: JSON.stringify({ shopName: 'Hacked Suspended' })
    });
    assert(suspendedWrite.status === 403 && suspendedWrite.data.code === 'SHOP_SUSPENDED', '9. Suspended shop blocked from mutating data (403)');

    // 10. Multi-line same-product aggregate oversell blocked (300 + 330 = 630 > 600)
    const multiOversell = await req('/api/orders', {
      method: 'POST',
      body: JSON.stringify({
        shopId: 'shop-22',
        customerName: 'Multi Oversell',
        customerPhone: '0905666000',
        customerAddress: 'Vĩnh Phú',
        paymentMethod: 'CASH_COD',
        items: [
          { productId: 'prod-22-duabd', quantity: 10, selectedUnit: 'bao 30' },
          { productId: 'prod-22-duabd', quantity: 11, selectedUnit: 'bao 30' }
        ]
      })
    });
    assert(multiOversell.status === 400 && multiOversell.data.code === 'INSUFFICIENT_STOCK', '10. Multi-line aggregate oversell (630 > 600) blocked');

    // 11. Idempotency key prevents duplicate orders, strips locked QR on replay, deducts stock once
    const idemKey = 'qa-idem-' + Date.now();
    const orderPayload = {
      shopId: 'shop-22',
      idempotencyKey: idemKey,
      customerName: 'Khach Dua',
      customerPhone: '0905666111',
      customerAddress: 'Vĩnh Phú',
      paymentMethod: 'TRANSFER_ON_DELIVERY',
      items: [
        { productId: 'prod-22-duabd', quantity: 1, selectedUnit: 'bao 30' },
        { productId: 'prod-22-duabd', quantity: 1, selectedUnit: 'chục 10' },
        { productId: 'prod-22-duabd', quantity: 5, selectedUnit: 'trái' }
      ]
    };
    const ord1 = await req('/api/orders', { method: 'POST', body: JSON.stringify(orderPayload) });
    const ord1Replay = await req('/api/orders', { method: 'POST', body: JSON.stringify(orderPayload) });
    const s22After = await req('/api/shops/shop-22');
    const pDua = s22After.data.products.find((p) => p.id === 'prod-22-duabd');
    assert(
      ord1.status === 201 &&
        ord1.data.vietqr === null &&
        ord1Replay.status === 200 &&
        ord1Replay.data.idempotentReplay === true &&
        ord1Replay.data.order.vietqr === null &&
        ord1Replay.data.order.id === ord1.data.order.id &&
        pDua.stockQty === 555,
      '11. Idempotency replay returns same order with locked QR stripped & stock deducted once (600->555)'
    );

    // 12-13. Order tracking & confirm-transfer require trackingToken or customerPhone, strip sensitive tokens & block locked QR confirm
    const unauthTrack = await req('/api/orders/' + ord1.data.order.orderCode);
    const unauthConfirm = await req('/api/orders/' + ord1.data.order.orderCode + '/confirm-transfer', {
      method: 'POST',
      body: JSON.stringify({ transferNote: 'Fake' })
    });
    assert(
      unauthTrack.status === 404 && unauthConfirm.status === 404,
      '12. Order lookup & confirm-transfer reject unauthenticated requests (404, same answer as an unknown order)'
    );
    assert(
      ord1.data.order.trackingToken === undefined &&
        ord1.data.order.idempotencyKey === undefined &&
        typeof ord1.data.trackingToken === 'string' &&
        ord1.data.trackingToken.length >= 16,
      '11b. Order creation strips internal tokens from order object and returns trackingToken once at top level'
    );
    const authTrack = await req(`/api/orders/${ord1.data.order.orderCode}`, {
      headers: { 'x-tracking-token': ord1.data.trackingToken }
    });
    assert(
      authTrack.status === 200 &&
        authTrack.data.vietqr === null &&
        authTrack.data.order.trackingToken === undefined &&
        authTrack.data.order.idempotencyKey === undefined &&
        String(authTrack.data.shop.bankAccountNo || '').includes('*'),
      '13. Valid trackingToken retrieves order with VietQR locked, bankAccountNo masked & tokens stripped'
    );
    const earlyConfirm = await req('/api/orders/' + ord1.data.order.orderCode + '/confirm-transfer', {
      method: 'POST',
      body: JSON.stringify({ trackingToken: ord1.data.trackingToken, transferNote: 'Too early' })
    });
    assert(
      earlyConfirm.status === 400 && earlyConfirm.data.code === 'VIETQR_LOCKED',
      '13b. confirm-transfer rejected (400 VIETQR_LOCKED) while TRANSFER_ON_DELIVERY is PENDING'
    );
    const crossCustomerReplay = await req('/api/orders', {
      method: 'POST',
      body: JSON.stringify({
        shopId: 'shop-22',
        idempotencyKey: idemKey,
        customerName: 'Khach Khac',
        customerPhone: '0909888777',
        customerAddress: 'Xã Thăng Điền',
        paymentMethod: 'TRANSFER_ON_DELIVERY',
        items: [{ productId: 'prod-22-duabd', quantity: 1, selectedUnit: 'trái' }]
      })
    });
    assert(
      crossCustomerReplay.status === 409 && crossCustomerReplay.data.code === 'IDEMPOTENCY_CONFLICT',
      '13c. Cross-customer idempotencyKey reuse returns 409 IDEMPOTENCY_CONFLICT'
    );
    const diffAddrReplay = await req('/api/orders', {
      method: 'POST',
      body: JSON.stringify({
        shopId: 'shop-22',
        idempotencyKey: idemKey,
        customerName: 'Khach QA',
        customerPhone: '0905777888',
        customerAddress: 'Địa chỉ giao hàng KHÁC hoàn toàn',
        paymentMethod: 'TRANSFER_ON_DELIVERY',
        items: [
          { productId: 'prod-22-duabd', quantity: 1, selectedUnit: 'bao 30 trái' },
          { productId: 'prod-22-duabd', quantity: 1, selectedUnit: 'chục 10 trái' },
          { productId: 'prod-22-duabd', quantity: 5, selectedUnit: 'trái' }
        ]
      })
    });
    assert(
      diffAddrReplay.status === 409 && diffAddrReplay.data.code === 'IDEMPOTENCY_CONFLICT',
      '13d. Same customer changing delivery address with same idempotencyKey returns 409 IDEMPOTENCY_CONFLICT'
    );

    // 14-15. Sequential CONFIRMED -> SHIPPING unlocks VietQR, cancel restores stock to 600, State Machine blocks reopening CANCELLED
    const s22Login = await req('/api/auth/login', { method: 'POST', body: JSON.stringify({ login: '0905822022', password: '123456' }) });
    const skipAttempt = await req('/api/orders/' + ord1.data.order.id + '/status', {
      method: 'PATCH',
      headers: { Authorization: 'Bearer ' + s22Login.data.token },
      body: JSON.stringify({ status: 'SHIPPING' })
    });
    assert(
      skipAttempt.status === 400 && skipAttempt.data.code === 'INVALID_STATE_TRANSITION',
      '14a. State Machine blocks skipping PENDING -> SHIPPING directly (400)'
    );
    await req('/api/orders/' + ord1.data.order.id + '/status', {
      method: 'PATCH',
      headers: { Authorization: 'Bearer ' + s22Login.data.token },
      body: JSON.stringify({ status: 'CONFIRMED' })
    });
    const shipRes = await req('/api/orders/' + ord1.data.order.id + '/status', {
      method: 'PATCH',
      headers: { Authorization: 'Bearer ' + s22Login.data.token },
      body: JSON.stringify({ status: 'SHIPPING' })
    });
    assert(shipRes.data.order.vietqrUnlocked === true, '14. TRANSFER_ON_DELIVERY unlocks VietQR at SHIPPING');
    await req('/api/orders/' + ord1.data.order.id + '/status', {
      method: 'PATCH',
      headers: { Authorization: 'Bearer ' + s22Login.data.token },
      body: JSON.stringify({ status: 'CANCELLED' })
    });
    const reopenAttempt = await req('/api/orders/' + ord1.data.order.id + '/status', {
      method: 'PATCH',
      headers: { Authorization: 'Bearer ' + s22Login.data.token },
      body: JSON.stringify({ status: 'CONFIRMED' })
    });
    const s22Restored = await req('/api/shops/shop-22');
    const pDuaRestored = s22Restored.data.products.find((p) => p.id === 'prod-22-duabd');
    assert(
      reopenAttempt.status === 400 && reopenAttempt.data.code === 'INVALID_STATE_TRANSITION' && pDuaRestored.stockQty === 600,
      '15. Cancel restores stock to 600 & State Machine blocks reopening CANCELLED order'
    );
    const confirmOnCancelled = await req('/api/orders/' + ord1.data.order.orderCode + '/confirm-transfer', {
      method: 'POST',
      body: JSON.stringify({ trackingToken: ord1.data.trackingToken, transferNote: 'Late fake' })
    });
    assert(
      confirmOnCancelled.status === 400 && confirmOnCancelled.data.code === 'ORDER_CLOSED',
      '15b. confirm-transfer blocked (400 ORDER_CLOSED) on CANCELLED order'
    );
    assert(
      String(s22Restored.data.shop.bankAccountNo || '').includes('*'),
      '15c. Public /api/shops/:id masks bankAccountNo so locked VietQR cannot be bypassed'
    );

    // 16-18. VIETQR_NOW 3-step payment with trackingToken, State Machine blocks cancelling COMPLETED & reverting PAID
    const qrOrd = await req('/api/orders', {
      method: 'POST',
      body: JSON.stringify({
        shopId: 'shop-23',
        customerName: 'Khach Tra Sua',
        customerPhone: '0905666333',
        customerAddress: 'Hà Lam',
        paymentMethod: 'VIETQR_NOW',
        items: [
          { productId: 'prod-23-ts', quantity: 2, selectedUnit: 'ly L' },
          { productId: 'prod-23-cvc', quantity: 1, selectedUnit: 'combo 10' }
        ]
      })
    });
    assert(qrOrd.data.order.paymentStatus === 'UNPAID' && qrOrd.data.order.vietqrUnlocked === true, '16. VIETQR_NOW starts UNPAID with QR unlocked');
    const markRes = await req('/api/orders/' + qrOrd.data.order.orderCode + '/confirm-transfer', {
      method: 'POST',
      body: JSON.stringify({ trackingToken: qrOrd.data.trackingToken, transferNote: 'Da CK' })
    });
    assert(markRes.data.order.paymentStatus === 'CUSTOMER_MARKED_PAID', '17. Authorized customer transfer claim -> CUSTOMER_MARKED_PAID');

    const s23Login = await req('/api/auth/login', { method: 'POST', body: JSON.stringify({ login: '0905823023', password: '123456' }) });
    const shopOrdersList = await req('/api/shops/me/orders', {
      headers: { Authorization: 'Bearer ' + s23Login.data.token }
    });
    assert(
      shopOrdersList.status === 200 &&
        shopOrdersList.data.orders.length > 0 &&
        shopOrdersList.data.orders.every((o) => o.trackingToken === undefined && o.idempotencyKey === undefined),
      '17b. Shop /api/shops/me/orders strips trackingToken & idempotencyKey'
    );
    await req('/api/orders/' + qrOrd.data.order.id + '/status', {
      method: 'PATCH',
      headers: { Authorization: 'Bearer ' + s23Login.data.token },
      body: JSON.stringify({ status: 'CONFIRMED', paymentStatus: 'PAID', receivedAmount: qrOrd.data.order.totalAmount, paymentRef: 'FT-QA-18' })
    });
    await req('/api/orders/' + qrOrd.data.order.id + '/status', {
      method: 'PATCH',
      headers: { Authorization: 'Bearer ' + s23Login.data.token },
      body: JSON.stringify({ status: 'SHIPPING' })
    });
    await req('/api/orders/' + qrOrd.data.order.id + '/status', {
      method: 'PATCH',
      headers: { Authorization: 'Bearer ' + s23Login.data.token },
      body: JSON.stringify({ status: 'COMPLETED' })
    });
    const cancelCompleted = await req('/api/orders/' + qrOrd.data.order.id + '/status', {
      method: 'PATCH',
      headers: { Authorization: 'Bearer ' + s23Login.data.token },
      body: JSON.stringify({ status: 'CANCELLED' })
    });
    const revertPaid = await req('/api/orders/' + qrOrd.data.order.id + '/status', {
      method: 'PATCH',
      headers: { Authorization: 'Bearer ' + s23Login.data.token },
      body: JSON.stringify({ paymentStatus: 'UNPAID' })
    });
    assert(
      cancelCompleted.status === 400 &&
        cancelCompleted.data.code === 'INVALID_STATE_TRANSITION' &&
        revertPaid.status === 400 &&
        revertPaid.data.code === 'INVALID_PAYMENT_TRANSITION',
      '18. State Machine blocks cancelling COMPLETED & reverting PAID'
    );

    // 19-20. Bank account change requires Admin approval & order VietQR snapshot preserved
    const origAcc = qrOrd.data.order.vietqr.accountNo;
    await req('/api/shops/me', {
      method: 'PUT',
      headers: { Authorization: 'Bearer ' + s23Login.data.token },
      body: JSON.stringify({ bankAccountNo: '999988887777' })
    });
    const meAfterBankReq = await req('/api/shops/me', {
      headers: { Authorization: 'Bearer ' + s23Login.data.token }
    });
    assert(
      meAfterBankReq.data.shop.bankAccountNo === origAcc &&
        meAfterBankReq.data.shop.pendingBankChange &&
        meAfterBankReq.data.shop.pendingBankChange.bankAccountNo === '999988887777',
      '19. Bank change held in pendingBankChange until Admin approves (active account unchanged)'
    );
    const pubAfterBankReq = await req('/api/shops/shop-23');
    assert(
      pubAfterBankReq.status === 200 && pubAfterBankReq.data.shop.pendingBankChange === undefined,
      '19b. Public /api/shops/:id strips pendingBankChange'
    );
    const missingApproveFlag = await req('/api/admin/shops/shop-23/bank-approval', {
      method: 'PATCH',
      headers: { Authorization: 'Bearer ' + adm.data.token },
      body: JSON.stringify({})
    });
    assert(
      missingApproveFlag.status === 400 && missingApproveFlag.data.code === 'INVALID_APPROVE_FLAG',
      '19c. Bank approval rejects missing/non-boolean approve field (400)'
    );
    const bankApprove = await req('/api/admin/shops/shop-23/bank-approval', {
      method: 'PATCH',
      headers: { Authorization: 'Bearer ' + adm.data.token },
      body: JSON.stringify({ approve: true })
    });
    const oldOrderAfterApprove = await req(`/api/orders/${qrOrd.data.order.orderCode}`, {
      headers: { 'x-tracking-token': qrOrd.data.trackingToken }
    });
    assert(
      bankApprove.status === 200 &&
        bankApprove.data.bankAccountNo === '999988887777' &&
        oldOrderAfterApprove.status === 200 &&
        require('../server/store').loadDb().orders.find((x) => x.orderCode === qrOrd.data.order.orderCode).vietqr.accountNo === origAcc,
      '20. Admin approves bank change for new orders while old order VietQR snapshot stays immutable'
    );

    // 21. Editing product unitOptions preserves existing conversionFactor & clamps <1 to >=1
    const editProd = await req('/api/shops/me/products/prod-22-duabd', {
      method: 'PUT',
      headers: { Authorization: 'Bearer ' + s22Login.data.token },
      body: JSON.stringify({
        price: 15000,
        unitOptions: 'trái:15000, chục 10:135000, bao 30:380000',
        expectedUpdatedAt: require('../server/store').loadDb().products.find((x) => x.id === 'prod-22-duabd').updatedAt || null
      })
    });
    const baoOpt = editProd.data.product.unitOptions.find((u) => u.unit === 'bao 30');
    assert(editProd.status === 200 && baoOpt && baoOpt.conversionFactor === 30, '21. Editing product preserves existing conversionFactor (bao 30 = 30)');

    // 22. Catalog templates loaded cleanly (115 templates)
    const catRes = await req('/api/catalog-templates');
    assert(catRes.data.templates.length === 115, '22. Catalog templates loaded cleanly (115 templates)');

    // 23. Fractional conversionFactor (< 1, e.g. 0.25 for 4m PVC pipe -> mét) preserved & deducted accurately
    const pvcCreate = await req('/api/shops/me/products', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + s22Login.data.token },
      body: JSON.stringify({
        name: 'Ống PVC phi 21 test thập phân',
        unit: 'cây 4m',
        price: 40000,
        stockQty: 10,
        unitOptions: [
          { unit: 'cây 4m', price: 40000, conversionFactor: 1 },
          { unit: 'mét', price: 11000, conversionFactor: 0.25 }
        ]
      })
    });
    const metOpt = pvcCreate.data.product.unitOptions.find((u) => u.unit === 'mét');
    assert(
      pvcCreate.status === 201 && metOpt && metOpt.conversionFactor === 0.25,
      '23. Fractional conversionFactor (0.25) preserved on product creation'
    );
    const pvcOrd = await req('/api/orders', {
      method: 'POST',
      body: JSON.stringify({
        shopId: 'shop-22',
        customerName: 'Khach Dien Nuoc',
        customerPhone: '0905123789',
        customerAddress: 'Xã Thăng Điền, TP. Đà Nẵng',
        paymentMethod: 'CASH_COD',
        items: [{ productId: pvcCreate.data.product.id, quantity: 4, selectedUnit: 'mét' }]
      })
    });
    const s22AfterPvc = await req('/api/shops/shop-22');
    const pvcAfter = s22AfterPvc.data.products.find((p) => p.id === pvcCreate.data.product.id);
    assert(
      pvcOrd.status === 201 && pvcAfter && pvcAfter.stockQty === 9,
      '24. Ordering 4 mét (factor 0.25) deducts exactly 1 cây 4m (10 -> 9, not 4)'
    );

    // 25. Empty Admin login rejected (401)
    const emptyAdmin = await req('/api/admin/login', {
      method: 'POST',
      body: JSON.stringify({ username: '', password: '' })
    });
    assert(emptyAdmin.status === 401, '25. Empty Admin credentials rejected (401)');

    // 26. Post-merger 2025/2026 administrative config verified (Xã Thăng Điền, TP. Đà Nẵng)
    assert(
      cfg.data.appName === 'Bản Đồ Bán Hàng Xã Thăng Điền' &&
        cfg.data.center.commune === 'Xã Thăng Điền' &&
        cfg.data.center.communeCode === '20848' &&
        cfg.data.center.province === 'TP. Đà Nẵng' &&
        cfg.data.center.district === null &&
        Array.isArray(cfg.data.adminUnits50km) &&
        cfg.data.adminUnits50km.length >= 20,
      '26. Official post-merger administrative config verified (Xã Thăng Điền 20848, TP. Đà Nẵng 48)'
    );

    // ------------------------------------------------------------------------
    // V4.3 Tests: Shipping Policy (FREE/PAID), Zalo Contact, Warranty/Return,
    // Universal pendingBankChange Hold, and Shopee-style Order Notifications
    // ------------------------------------------------------------------------
    const shop22Token = s22Login.data.token;
    const shopToken = s23Login.data.token;

    // 27. Reject PAID shipping with 0đ fee & invalid Zalo phone
    const badShipRes = await req('/api/shops/me', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${shop22Token}` },
      body: JSON.stringify({ shippingMode: 'PAID', shippingFee: 0 })
    });
    assert(badShipRes.status === 400, '27. Shipping PAID with fee=0 rejected (400)');

    const badZaloRes = await req('/api/shops/me', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${shop22Token}` },
      body: JSON.stringify({ zaloPhone: '123' })
    });
    assert(badZaloRes.status === 400, '28. Invalid Zalo phone rejected (400)');

    // 29. Update shop-22 to PAID flat shippingFee=22000 + custom Zalo phone
    const updateShipZalo = await req('/api/shops/me', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${shop22Token}` },
      body: JSON.stringify({
        shippingMode: 'PAID',
        shippingFee: 22000,
        freeShipMinOrder: 5000000,
        zaloPhone: '+84905999888'
      })
    });
    assert(
      updateShipZalo.status === 200 &&
        updateShipZalo.data.shop.shippingMode === 'PAID' &&
        updateShipZalo.data.shop.shippingFee === 22000 &&
        updateShipZalo.data.shop.zaloPhone === '0905999888' &&
        updateShipZalo.data.shop.zaloUrl === 'https://zalo.me/0905999888',
      '29. Shop PAID shippingFee (22000) and normalized Zalo URL saved'
    );

    // 30. Product warranty + return policy creation & order snapshot immutability
    const warProd = await req('/api/shops/me/products', {
      method: 'POST',
      headers: { Authorization: `Bearer ${shop22Token}` },
      body: JSON.stringify({
        name: 'Máy Bơm Nước Panasonic 125W V4.3',
        category: 'dien_nuoc',
        unit: 'Cái',
        price: 1250000,
        stockQty: 5,
        warrantyMonths: 12,
        warrantyTerms: 'Bảo hành chính hãng 12 tháng lỗi kỹ thuật',
        returnPolicyType: 'EXCHANGE',
        returnDays: 7,
        returnPolicyText: 'Đổi mới 7 ngày nếu lỗi NSX'
      })
    });
    assert(
      warProd.status === 201 &&
        warProd.data.product.warrantyMonths === 12 &&
        warProd.data.product.returnPolicyType === 'EXCHANGE' &&
        warProd.data.product.returnDays === 7,
      '30. Product warranty (12m) & return policy (EXCHANGE 7d) saved'
    );

    // 31. Place order -> verifies flat 22000 ship fee + policy snapshot + shop notification!
    const v43Ord = await req('/api/orders', {
      method: 'POST',
      body: JSON.stringify({
        shopId: 'shop-22',
        customerName: 'Khách Shopee V4.3',
        customerPhone: '0905777666',
        customerAddress: 'Xã Thăng Điền, TP. Đà Nẵng',
        paymentMethod: 'VIETQR_NOW',
        items: [{ productId: warProd.data.product.id, quantity: 1 }]
      })
    });
    const v43Order = v43Ord.data.order;
    const v43Token = v43Ord.data.trackingToken;
    assert(
      v43Ord.status === 201 &&
        v43Order.shippingFee === 22000 &&
        v43Order.totalAmount === 1272000 &&
        v43Order.items[0].warrantyMonths === 12 &&
        v43Order.items[0].returnDays === 7 &&
        v43Order.shop.zaloUrl === 'https://zalo.me/0905999888',
      '31. Order snapshots PAID shipFee (22000), warranty/return policy, and shop Zalo URL'
    );

    // 32. Shopee-style Shop notification created on new order & isolated from other shops
    const s22Notifs = await req('/api/shops/me/notifications', {
      headers: { Authorization: `Bearer ${shop22Token}` }
    });
    const createdNotif = (s22Notifs.data.notifications || []).find(
      (n) => n.orderCode === v43Order.orderCode && n.type === 'ORDER_CREATED'
    );
    assert(
      s22Notifs.status === 200 && Boolean(createdNotif) && s22Notifs.data.unreadCount >= 1,
      '32. Shop receives atomic ORDER_CREATED notification with unreadCount >= 1'
    );

    // 33. Shop-01 cannot mark Shop-22 notification as read (recipient isolation)
    const crossRead = await req(`/api/shops/me/notifications/${createdNotif.id}/read`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${shopToken}` }
    });
    assert(crossRead.status === 404, '33. Cross-shop notification access blocked (404)');

    // 34. Shop confirms -> ships -> completes -> Customer gets Shopee-style notifications (trackingToken gated)
    await req(`/api/orders/${v43Order.id}/status`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${shop22Token}` },
      body: JSON.stringify({ status: 'CONFIRMED' })
    });
    await req(`/api/orders/${v43Order.id}/status`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${shop22Token}` },
      body: JSON.stringify({ status: 'SHIPPING' })
    });
    await req(`/api/orders/${v43Order.id}/status`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${shop22Token}` },
      body: JSON.stringify({ status: 'COMPLETED' })
    });

    const custNoTok = await req(`/api/orders/${v43Order.orderCode}/notifications`);
    const custWithTok = await req(`/api/orders/${v43Order.orderCode}/notifications`, {
      headers: { 'x-tracking-token': v43Token }
    });
    const custTypes = (custWithTok.data.notifications || []).map((n) => n.type);
    assert(
      custNoTok.status === 404 &&
        custWithTok.status === 200 &&
        custTypes.includes('ORDER_CONFIRMED') &&
        custTypes.includes('ORDER_SHIPPING') &&
        custTypes.includes('ORDER_COMPLETED'),
      '34. Customer notifications gated by trackingToken & receive CONFIRMED/SHIPPING/COMPLETED'
    );

    // 35. Shop switches to FREE shipping -> new order has shippingFee=0
    const freeRes = await req('/api/shops/me', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${shop22Token}` },
      body: JSON.stringify({ shippingMode: 'FREE' })
    });
    const freeOrd = await req('/api/orders', {
      method: 'POST',
      body: JSON.stringify({
        shopId: 'shop-22',
        customerName: 'Khách Freeship',
        customerPhone: '0905777555',
        customerAddress: 'Xã Thăng Điền, TP. Đà Nẵng',
        paymentMethod: 'CASH_COD',
        items: [{ productId: warProd.data.product.id, quantity: 1 }]
      })
    });
    assert(
      freeRes.status === 200 &&
        freeRes.data.shop.shippingMode === 'FREE' &&
        freeOrd.status === 201 &&
        freeOrd.data.order.shippingFee === 0 &&
        freeOrd.data.order.isFreeShip === true,
      '35. Shop FREE shipping mode yields exact 0đ shippingFee on order'
    );

    // 36. Shop read-all notifications clears unreadCount to 0
    const readAllRes = await req('/api/shops/me/notifications/read-all', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${shop22Token}` }
    });
    const s22AfterRead = await req('/api/shops/me/notifications', {
      headers: { Authorization: `Bearer ${shop22Token}` }
    });
    assert(
      readAllRes.status === 200 && s22AfterRead.data.unreadCount === 0,
      '36. Shop read-all notifications resets unreadCount to 0'
    );

    // 37. Pending shop changing bank account is ALSO held in pendingBankChange (universal hold)
    const pendingReg = await req('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        shopName: 'Shop Pending Bank Test',
        phone: '0905333444',
        email: 'pendingbank@test.vn',
        password: 'password123',
        category: 'tap_hoa',
        lat: 15.657,
        lng: 108.411,
        bankBin: '970436',
        bankShortName: 'Vietcombank',
        bankAccountNo: '111122223333',
        bankAccountName: 'PENDING TEST'
      })
    });
    const pendingBankPatch = await req('/api/shops/me', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${pendingReg.data.token}` },
      body: JSON.stringify({ bankAccountNo: '999988887777' })
    });
    assert(
      pendingReg.status === 201 &&
        pendingBankPatch.status === 200 &&
        pendingBankPatch.data.shop.bankAccountNo !== '999988887777',
      '37. Pending shop bank change is held in pendingBankChange until Admin approval'
    );

    // 38. Switching FREE -> PAID without fee rejected (400)
    const freeToPaidNoFee = await req('/api/shops/me', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${shop22Token}` },
      body: JSON.stringify({ shippingMode: 'PAID' })
    });
    assert(freeToPaidNoFee.status === 400, '38. Switching FREE -> PAID without fee rejected (400)');

    // 39. Exact non-1000 shippingFee (12500) preserved without rounding to 13000
    await req('/api/shops/me', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${shop22Token}` },
      body: JSON.stringify({ shippingMode: 'PAID', shippingFee: 12500, freeShipMinOrder: 9000000 })
    });
    const exactFeeOrd = await req('/api/orders', {
      method: 'POST',
      body: JSON.stringify({
        shopId: 'shop-22',
        customerName: 'Khách Ship 12500',
        customerPhone: '0905125125',
        customerAddress: 'Xã Thăng Điền, TP. Đà Nẵng',
        paymentMethod: 'VIETQR_NOW',
        items: [{ productId: warProd.data.product.id, quantity: 1 }]
      })
    });
    assert(
      exactFeeOrd.status === 201 &&
        exactFeeOrd.data.order.shippingFee === 12500 &&
        exactFeeOrd.data.order.totalAmount === 1262500,
      '39. Exact shop shippingFee (12500) preserved without rounding'
    );

    // 40. confirm-transfer replay is idempotent & does not duplicate SHOP notifications
    await req(`/api/orders/${exactFeeOrd.data.order.orderCode}/confirm-transfer`, {
      method: 'POST',
      body: JSON.stringify({ trackingToken: exactFeeOrd.data.trackingToken })
    });
    const replayClaim = await req(`/api/orders/${exactFeeOrd.data.order.orderCode}/confirm-transfer`, {
      method: 'POST',
      body: JSON.stringify({ trackingToken: exactFeeOrd.data.trackingToken })
    });
    const s22NotifAfterReplay = await req('/api/shops/me/notifications', {
      headers: { Authorization: `Bearer ${shop22Token}` }
    });
    const claimNotifs = (s22NotifAfterReplay.data.notifications || []).filter(
      (n) => n.orderCode === exactFeeOrd.data.order.orderCode && n.type === 'CUSTOMER_PAID_CLAIM'
    );
    assert(
      replayClaim.status === 200 && replayClaim.data.idempotent === true && claimNotifs.length === 1,
      '40. confirm-transfer replay is idempotent with single CUSTOMER_PAID_CLAIM notification'
    );

    // 41. Out-of-delivery-radius order rejected (400 OUT_OF_DELIVERY_RADIUS)
    await req('/api/shops/me', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${shop22Token}` },
      body: JSON.stringify({ deliveryRadiusKm: 2 })
    });
    const farOrd = await req('/api/orders', {
      method: 'POST',
      body: JSON.stringify({
        shopId: 'shop-22',
        customerName: 'Khách Quá Xa',
        customerPhone: '0905000999',
        customerAddress: 'Phường Hội An',
        customerLat: 15.8801,
        customerLng: 108.338,
        paymentMethod: 'CASH_COD',
        items: [{ productId: warProd.data.product.id, quantity: 1 }]
      })
    });
    assert(
      farOrd.status === 400 && farOrd.data.code === 'OUT_OF_DELIVERY_RADIUS',
      '41. Out-of-delivery-radius order rejected (400 OUT_OF_DELIVERY_RADIUS)'
    );

    // 42. showPhone=false & showZalo=false truly hide contacts on public /api/shops/:id
    await req('/api/shops/me', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${shop22Token}` },
      body: JSON.stringify({ showPhone: false, showZalo: false })
    });
    const pubHidden = await req('/api/shops/shop-22');
    assert(
      pubHidden.status === 200 &&
        pubHidden.data.shop.phone === '' &&
        pubHidden.data.shop.zaloPhone === '' &&
        pubHidden.data.shop.zaloUrl === '',
      '42. showPhone=false & showZalo=false strip phone/zalo from public API'
    );

    // 43. Invalid bank BIN / account rejected (400) before pendingBankChange
    const badBank = await req('/api/shops/me', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${shop22Token}` },
      body: JSON.stringify({ bankBin: '12', bankAccountNo: 'abc' })
    });
    assert(badBank.status === 400, '43. Malformed bank BIN/account rejected (400) before pendingBankChange');

    // 44. Atomic profile rollback: fake 6-digit BIN ('123456') rejects 400 AND does NOT mutate shopName in memory
    const beforeRollback = await req('/api/shops/me', {
      headers: { Authorization: `Bearer ${shop22Token}` }
    });
    const fakeBinPatch = await req('/api/shops/me', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${shop22Token}` },
      body: JSON.stringify({
        shopName: 'SHOULD_NOT_PERSIST_NAME',
        bankBin: '123456',
        bankAccountNo: '1234567890',
        bankAccountName: 'FAKE BIN'
      })
    });
    const afterRollback = await req('/api/shops/me', {
      headers: { Authorization: `Bearer ${shop22Token}` }
    });
    assert(
      fakeBinPatch.status === 400 &&
        afterRollback.data.shop.shopName === beforeRollback.data.shop.shopName,
      '44. Fake 6-digit BIN rejected (400) with zero partial in-memory mutation'
    );

    // 45. String showPhone="false" hides phone AND does not leak phone via zaloUrl when zaloPhone is empty
    await req('/api/shops/me', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${shop22Token}` },
      body: JSON.stringify({ showPhone: 'false', showZalo: 'true', zaloPhone: '' })
    });
    const pubStrFalse = await req('/api/shops/shop-22');
    assert(
      pubStrFalse.status === 200 &&
        pubStrFalse.data.shop.showPhone === false &&
        pubStrFalse.data.shop.phone === '' &&
        pubStrFalse.data.shop.zaloUrl === '',
      '45. String showPhone="false" hides phone and prevents fallback phone leak via zaloUrl'
    );

    // 46. Registration with fake 6-digit BIN rejected (400)
    const badRegBank = await req('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        shopName: 'Shop Fake BIN',
        ownerName: 'Fake',
        phone: '0905999771',
        password: 'password123',
        category: 'tap_hoa',
        lat: 15.6566664,
        lng: 108.4103258,
        bankBin: '123456',
        bankAccountNo: '9876543210',
        bankAccountName: 'FAKE OWNER'
      })
    });
    assert(badRegBank.status === 400, '46. Shop registration rejects unknown 6-digit bank BIN (400)');

    // 47. Partial customer coordinates rejected (400 INVALID_CUSTOMER_COORDS)
    const partialCoordsOrd = await req('/api/orders', {
      method: 'POST',
      body: JSON.stringify({
        shopId: 'shop-22',
        customerName: 'Khách Thiếu Lng',
        customerPhone: '0905111000',
        customerAddress: 'Xã Thăng Điền',
        customerLat: 15.6566664,
        paymentMethod: 'CASH_COD',
        items: [{ productId: warProd.data.product.id, quantity: 1 }]
      })
    });
    assert(
      partialCoordsOrd.status === 400 && partialCoordsOrd.data.code === 'INVALID_CUSTOMER_COORDS',
      '47. Partial customerLat without customerLng rejected (400 INVALID_CUSTOMER_COORDS)'
    );

    // 48. Cancelling a PAID order blocked (400 CANNOT_CANCEL_PAID_ORDER)
    await req('/api/orders/' + exactFeeOrd.data.order.id + '/status', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${shop22Token}` },
      body: JSON.stringify({ status: 'CONFIRMED', paymentStatus: 'PAID', receivedAmount: exactFeeOrd.data.order.totalAmount, paymentRef: 'FT-QA-48' })
    });
    const cancelPaidAttempt = await req('/api/orders/' + exactFeeOrd.data.order.id + '/status', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${shop22Token}` },
      body: JSON.stringify({ status: 'CANCELLED' })
    });
    assert(
      cancelPaidAttempt.status === 400 && cancelPaidAttempt.data.code === 'CANNOT_CANCEL_PAID_ORDER',
      '48. Cancelling PAID order blocked (400 CANNOT_CANCEL_PAID_ORDER)'
    );

    // 49. SSE Last-Event-ID replays missed notifications
    const sseReplayText = await new Promise((resolve, reject) => {
      const ctrl = new AbortController();
      fetch(base + '/api/notifications/stream', {
        headers: {
          Authorization: `Bearer ${shop22Token}`,
          'Last-Event-ID': '1'
        },
        signal: ctrl.signal
      })
        .then(async (r) => {
          const reader = r.body.getReader();
          const dec = new TextDecoder();
          let out = '';
          const timer = setTimeout(() => ctrl.abort(), 1200);
          try {
            while (true) {
              const { value, done } = await reader.read();
              if (done) break;
              out += dec.decode(value, { stream: true });
              if (out.includes('event: notification')) {
                clearTimeout(timer);
                ctrl.abort();
                break;
              }
            }
          } catch (_) {}
          resolve(out);
        })
        .catch(reject);
    });
    assert(
      sseReplayText.includes('event: connected') && sseReplayText.includes('event: notification'),
      '49. SSE stream replays missed notifications via Last-Event-ID header'
    );

    // 50. Query ?token=... is strictly rejected (403) on order lookup & customer notifications
    const queryTokOrder = await req(
      `/api/orders/${v43Order.orderCode}?token=${encodeURIComponent(v43Token)}`
    );
    const queryTokNotif = await req(
      `/api/orders/${v43Order.orderCode}/notifications?token=${encodeURIComponent(v43Token)}`
    );
    assert(
      queryTokOrder.status === 404 && queryTokNotif.status === 404,
      '50. Query-string ?token= rejected (404) on order lookup & notifications (header-only)'
    );

    // 51. Legacy DB string "false" for showPhone/showZalo is parsed safely on read
    const { formatShopPublic, isShopPubliclyVisible } = require('../server/store');
    const { getAdminCredentials } = require('../server/config');
    const legacyPub = formatShopPublic(
      {
        id: 'legacy-1',
        shopName: 'Legacy Shop',
        phone: '0905123456',
        zaloPhone: '',
        showPhone: 'false',
        showZalo: 'true',
        lat: 15.6566664,
        lng: 108.4103258,
        active: true,
        isMember: true,
        verificationStatus: 'approved'
      },
      []
    );
    assert(
      legacyPub.showPhone === false && legacyPub.phone === '' && legacyPub.zaloUrl === '',
      '51. Legacy DB string showPhone="false" safely hides phone & zaloUrl on read'
    );

    // 52. Fail-closed NODE_ENV: mistyped NODE_ENV="prod" hides isDemo shops & clears default admin creds
    const savedNodeEnv = process.env.NODE_ENV;
    const savedAdminUser = process.env.ADMIN_USER;
    const savedAdminPass = process.env.ADMIN_PASS;
    process.env.NODE_ENV = 'prod';
    delete process.env.ADMIN_USER;
    delete process.env.ADMIN_PASS;
    const demoVisibleInTypoProd = isShopPubliclyVisible({
      id: 'demo-x',
      active: true,
      isMember: true,
      isDemo: true,
      verificationStatus: 'approved'
    });
    const credsInTypoProd = getAdminCredentials();
    process.env.NODE_ENV = savedNodeEnv;
    process.env.ADMIN_USER = savedAdminUser;
    process.env.ADMIN_PASS = savedAdminPass;
    assert(
      demoVisibleInTypoProd === false && credsInTypoProd.username === '' && credsInTypoProd.password === '',
      '52. Mistyped NODE_ENV="prod" fails closed (hides demo shops & disables default admin creds)'
    );


    // ======================================================================
    // V4.4: SQLite, road route, item notes, vouchers, loyalty, prizes, directory
    // ======================================================================
    const sqliteDb = require('better-sqlite3')(tempSqlitePath, { readonly: true });
    const sqlShops = sqliteDb.prepare('SELECT COUNT(*) AS n FROM shops').get().n;
    const sqlOrder = sqliteDb.prepare('SELECT status, phone FROM orders LIMIT 1').get();
    sqliteDb.close();
    assert(sqlShops > 20 && sqlOrder && sqlOrder.status && !fs.existsSync(tempDbPath), '53. Data persisted in SQLite tables with indexed control columns (no db.json written)');

    const admH = { Authorization: 'Bearer ' + adm.data.token };
    const v44Reg = await req('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ shopName: 'QA V44 Shop', phone: '0905777044', password: 'Matkhau-v44shop', lat: 15.66, lng: 108.41, shippingMode: 'PAID', shippingFee: 15000 })
    });
    await req('/api/admin/shops/' + v44Reg.data.shop.id + '/verification', { method: 'PATCH', headers: admH, body: JSON.stringify({ verificationStatus: 'approved' }) });
    const v44H = { Authorization: 'Bearer ' + v44Reg.data.token };
    const v44Shop = v44Reg.data.shop.id;
    const v44Prod = await req('/api/shops/me/products', {
      method: 'POST',
      headers: v44H,
      body: JSON.stringify({
        name: 'Bia QA trúng thưởng', price: 100000, unit: 'thùng', stockQty: 100,
        prizePolicy: { hasPrize: true, programName: 'Bật nắp trúng thưởng', prizeDescription: 'Đổi lon hoặc tiền mặt', validUntil: '2099-12-31' }
      })
    });
    assert(v44Prod.status === 201 && v44Prod.data.product.prizePolicy && v44Prod.data.product.prizePolicy.hasPrize === true, '54. Product stores prize policy');
    const pid = v44Prod.data.product.id;
    const mkOrder = ({ phoneToken, ...extra } = {}, phone = '0911000001', qty = 2) => req('/api/orders', {
      method: 'POST',
      headers: phoneToken ? { 'x-phone-token': phoneToken } : undefined,
      body: JSON.stringify({
        shopId: v44Shop, customerName: 'Khách V44', customerPhone: phone, customerLat: 15.661, customerLng: 108.411,
        paymentMethod: 'CASH_COD', items: [{ productId: pid, quantity: qty, note: 'Ướp lạnh <script>alert(1)</script> giúp em' }], ...extra
      })
    });
    const setStatus = (code, status) => req('/api/orders/' + code + '/status', { method: 'PATCH', headers: v44H, body: JSON.stringify({ status }) });
    const complete = async (code) => { await setStatus(code, 'CONFIRMED'); await setStatus(code, 'SHIPPING'); return setStatus(code, 'COMPLETED'); };

    // Item note
    const noteOrd = await mkOrder();
    const noteItem = noteOrd.data.order.items[0];
    assert(noteOrd.status === 201 && noteItem.customerNote.includes('Ướp lạnh') && !/[<>]/.test(noteItem.customerNote) && noteItem.customerNote.length <= 200, '55. Per-item customer note saved on order line, HTML brackets stripped, <=200 chars');

    // Vouchers
    const badV = await req('/api/shops/me/vouchers', { method: 'POST', headers: v44H, body: JSON.stringify({ code: 'x', type: 'PERCENT', value: 10, endAt: '2099-01-01' }) });
    const pctV = await req('/api/shops/me/vouchers', { method: 'POST', headers: v44H, body: JSON.stringify({ code: 'TET2099', type: 'PERCENT', value: 10, maxDiscount: 15000, minOrder: 150000, totalLimit: 1, perCustomerLimit: 1, endAt: '2099-01-01', eventType: 'TET' }) });
    const dupV = await req('/api/shops/me/vouchers', { method: 'POST', headers: v44H, body: JSON.stringify({ code: 'tet2099', type: 'FIXED_AMOUNT', value: 5000, endAt: '2099-01-01' }) });
    assert(badV.status === 400 && pctV.status === 201 && pctV.data.voucher.eventType === 'TET' && dupV.status === 409, '56. Shop creates event voucher (TET); invalid code 400; duplicate code 409');
    const otherShopV = await req('/api/shops/me/vouchers/' + pctV.data.voucher.id, { method: 'PUT', headers: { Authorization: 'Bearer ' + reg.data.token }, body: JSON.stringify({ status: 'PAUSED' }) });
    assert(otherShopV.status === 404 || otherShopV.status === 403, '57. A shop cannot edit another shop\'s voucher');
    const pubV = await req('/api/shops/' + v44Shop + '/vouchers');
    assert(pubV.status === 200 && pubV.data.vouchers.some((v) => v.code === 'TET2099' && v.remaining === 1), '58. Running voucher listed publicly with remaining uses');

    const minFail = await mkOrder({ voucherCode: 'TET2099' }, '0911000002', 1);
    const wrongV = await mkOrder({ voucherCode: 'NOPE9999' }, '0911000002');
    assert(minFail.status === 400 && minFail.data.code === 'VOUCHER_MIN_ORDER' && wrongV.status === 400 && wrongV.data.code === 'VOUCHER_NOT_FOUND', '59. Voucher below min order / unknown code rejected');
    const quote = await mkOrder({ voucherCode: 'TET2099', quoteOnly: true, totalAmount: 1, voucherDiscount: 199999 }, '0911000002');
    assert(quote.status === 200 && quote.data.quote.voucherDiscount === 15000 && quote.data.quote.totalAmount === 200000 - 15000 + 15000, '60. Server computes discount (10% capped 15.000đ), ignores client-sent amounts; quote does not create order');
    const [raceA, raceB] = await Promise.all([mkOrder({ voucherCode: 'TET2099' }, '0911000002'), mkOrder({ voucherCode: 'TET2099' }, '0911000003')]);
    const raceWins = [raceA, raceB].filter((r) => r.status === 201);
    const raceLose = [raceA, raceB].filter((r) => r.status === 400 && r.data.code === 'VOUCHER_SOLD_OUT');
    assert(raceWins.length === 1 && raceLose.length === 1 && raceWins[0].data.order.totalAmount === 200000, '61. Two orders racing for the last voucher slot: exactly one wins');
    const winner = raceWins[0].data.order;
    await setStatus(winner.orderCode, 'CANCELLED');
    const afterCancel = await req('/api/shops/' + v44Shop + '/vouchers');
    const reuse = await mkOrder({ voucherCode: 'TET2099' }, '0911000004');
    const reuseAgain = await mkOrder({ voucherCode: 'TET2099' }, '0911000004');
    assert(afterCancel.data.vouchers.find((v) => v.code === 'TET2099').remaining === 1 && reuse.status === 201 && reuseAgain.status === 400, '62. Cancelled order releases the voucher slot once; slot is then consumed again');

    const expV = await req('/api/shops/me/vouchers', { method: 'POST', headers: v44H, body: JSON.stringify({ code: 'OLD2020', type: 'FIXED_AMOUNT', value: 5000, startAt: '2020-01-01', endAt: '2020-01-02' }) });
    const futV = await req('/api/shops/me/vouchers', { method: 'POST', headers: v44H, body: JSON.stringify({ code: 'FUT2098', type: 'FIXED_AMOUNT', value: 5000, startAt: '2098-01-01', endAt: '2099-01-02' }) });
    const expUse = await mkOrder({ voucherCode: 'OLD2020' }, '0911000005');
    const futUse = await mkOrder({ voucherCode: 'FUT2098' }, '0911000005');
    assert(expV.status === 201 && futV.status === 201 && expUse.data.code === 'VOUCHER_EXPIRED' && futUse.data.code === 'VOUCHER_NOT_STARTED', '63. Expired / not-yet-started voucher rejected using server time');
    await req('/api/shops/me/vouchers', { method: 'POST', headers: v44H, body: JSON.stringify({ code: 'FREESHIP', type: 'FREE_SHIPPING', perCustomerLimit: 1, endAt: '2099-01-01' }) });
    const fsOrd = await mkOrder({ voucherCode: 'FREESHIP' }, '0911000005');
    const fsAgain = await mkOrder({ voucherCode: 'FREESHIP' }, '0911000005');
    assert(fsOrd.status === 201 && fsOrd.data.order.shippingFee === 0 && fsOrd.data.order.totalAmount === 200000 && fsAgain.data.code === 'VOUCHER_CUSTOMER_LIMIT', '64. FREE_SHIPPING voucher zeroes ship fee; per-customer limit enforced');

    // Loyalty points
    const loyOff = await mkOrder({ redeemPoints: 10 }, '0911000010');
    await req('/api/shops/me/loyalty', { method: 'PUT', headers: v44H, body: JSON.stringify({ enabled: true, earnPerVnd: 10000, pointValueVnd: 1000, minRedeemPoints: 5, maxRedeemPercent: 20 }) });
    const verifyPhone = async (phone) => {
      const r = await req('/api/otp/request', { method: 'POST', body: JSON.stringify({ phone }) });
      const v = await req('/api/otp/verify', { method: 'POST', body: JSON.stringify({ phone, challengeId: r.data.challengeId, code: r.data.devCode }) });
      return v.data.phoneToken;
    };
    const tok10 = await verifyPhone('0911000010');
    const tok30 = await verifyPhone('0911000030');
    const tokOther = await verifyPhone('0911000099');
    const earnOrd = await mkOrder({ phoneToken: tok10 }, '0911000010', 3);
    const proof = { orderCode: earnOrd.data.order.orderCode, trackingToken: earnOrd.data.trackingToken };
    const balBefore = await req('/api/loyalty/balance', { method: 'POST', headers: { 'x-phone-token': tok10 }, body: JSON.stringify({ shopId: v44Shop, customerPhone: '0911000010' }) });
    await complete(earnOrd.data.order.orderCode);
    await setStatus(earnOrd.data.order.orderCode, 'COMPLETED');
    const balAfter = await req('/api/loyalty/balance', { method: 'POST', headers: { 'x-phone-token': tok10 }, body: JSON.stringify({ shopId: v44Shop, customerPhone: '0911000010' }) });
    assert(loyOff.data.code === 'LOYALTY_DISABLED' && balBefore.data.balance === 0 && balAfter.data.balance === 30, '65. Points credited only when order COMPLETED, exactly once (300.000đ -> 30 điểm)');
    const noProofBal = await req('/api/loyalty/balance', { method: 'POST', body: JSON.stringify({ shopId: v44Shop, customerPhone: '0911000010' }) });
    const wrongProofBal = await req('/api/loyalty/balance', { method: 'POST', body: JSON.stringify({ shopId: v44Shop, customerPhone: '0911000010' }), headers: { 'x-phone-token': tokOther } });
    const noProofRedeem = await mkOrder({ redeemPoints: 10 }, '0911000010');
    assert(noProofBal.data.balance === null && wrongProofBal.data.balance === null && noProofRedeem.status === 403 && noProofRedeem.data.code === 'PHONE_OTP_REQUIRED', '66. Knowing a phone number alone (or another phone\'s OTP session) neither reveals nor spends its points');
    const overRedeem = await mkOrder({ redeemPoints: 31, phoneToken: tok10 }, '0911000010');
    const negRedeem = await mkOrder({ redeemPoints: -5, phoneToken: tok10 }, '0911000010');
    const capRedeem = await mkOrder({ redeemPoints: 30, phoneToken: tok10 }, '0911000010', 1);
    assert(overRedeem.data.code === 'LOYALTY_INSUFFICIENT_POINTS' && negRedeem.data.code === 'INVALID_REDEEM_POINTS' && capRedeem.data.code === 'LOYALTY_MAX_REDEEM', '67. Redeem above balance, negative points and above max-% cap rejected');
    const redeemOrd = await mkOrder({ redeemPoints: 20, phoneToken: tok10, idempotencyKey: 'v44-redeem-1' }, '0911000010');
    const redeemReplay = await mkOrder({ redeemPoints: 20, phoneToken: tok10, idempotencyKey: 'v44-redeem-1' }, '0911000010');
    const balHeld = await req('/api/loyalty/balance', { method: 'POST', headers: { 'x-phone-token': tok10 }, body: JSON.stringify({ shopId: v44Shop, customerPhone: '0911000010' }) });
    assert(redeemOrd.status === 201 && redeemOrd.data.order.pointsDiscount === 20000 && redeemOrd.data.order.totalAmount === 200000 - 20000 + 15000 && redeemReplay.data.idempotentReplay === true && balHeld.data.balance === 10, '68. Redeeming 20 điểm discounts 20.000đ and holds points once (idempotent replay does not double-spend)');
    await setStatus(redeemOrd.data.order.orderCode, 'CANCELLED');
    const balRefund = await req('/api/loyalty/balance', { method: 'POST', headers: { 'x-phone-token': tok10 }, body: JSON.stringify({ shopId: v44Shop, customerPhone: '0911000010' }) });
    assert(balRefund.data.balance === 30, '69. Cancelling the order refunds redeemed points exactly once');

    // Prize claims
    const prizeTok = { 'x-tracking-token': earnOrd.data.trackingToken };
    const earlyClaim = await req('/api/orders/' + reuse.data.order.orderCode + '/prize-claims', { method: 'POST', headers: { 'x-tracking-token': reuse.data.trackingToken }, body: JSON.stringify({ productId: pid, prizeCode: 'ABC1' }) });
    const noTokClaim = await req('/api/orders/' + earnOrd.data.order.orderCode + '/prize-claims', { method: 'POST', body: JSON.stringify({ productId: pid, prizeCode: 'ABC1' }) });
    const claim1 = await req('/api/orders/' + earnOrd.data.order.orderCode + '/prize-claims', { method: 'POST', headers: prizeTok, body: JSON.stringify({ productId: pid, prizeCode: 'abc1' }) });
    const claimDup = await req('/api/orders/' + earnOrd.data.order.orderCode + '/prize-claims', { method: 'POST', headers: prizeTok, body: JSON.stringify({ productId: pid, prizeCode: 'ABC1' }) });
    assert(earlyClaim.data.code === 'ORDER_NOT_COMPLETED' && noTokClaim.status === 404 && claim1.status === 201 && claimDup.status === 409, '70. Prize claim needs completed order + tracking token; same prize code cannot be claimed twice');
    const skipClaim = await req('/api/shops/me/prize-claims/' + claim1.data.claim.id, { method: 'PATCH', headers: v44H, body: JSON.stringify({ status: 'REDEEMED' }) });
    const apprClaim = await req('/api/shops/me/prize-claims/' + claim1.data.claim.id, { method: 'PATCH', headers: v44H, body: JSON.stringify({ status: 'APPROVED' }) });
    const doneClaim = await req('/api/shops/me/prize-claims/' + claim1.data.claim.id, { method: 'PATCH', headers: v44H, body: JSON.stringify({ status: 'REDEEMED' }) });
    const reopenClaim = await req('/api/shops/me/prize-claims/' + claim1.data.claim.id, { method: 'PATCH', headers: v44H, body: JSON.stringify({ status: 'APPROVED' }) });
    assert(skipClaim.status === 400 && apprClaim.status === 200 && doneClaim.data.claim.status === 'REDEEMED' && reopenClaim.status === 400, '71. Prize claim flow PENDING -> APPROVED -> REDEEMED is sequential and final');

    // Road routing proxy
    const routing = require('../server/routing');
    let osrmCalls = 0;
    let lastOsrmUrl = '';
    routing.setRouteFetcher(async (url) => {
      osrmCalls++;
      lastOsrmUrl = url;
      return { ok: true, json: async () => ({ code: 'Ok', routes: [{ distance: 5230, duration: 600, geometry: { coordinates: [[108.41, 15.66], [108.415, 15.662], [108.42, 15.67]] } }] }) };
    });
    const rt1 = await req('/api/route?fromLat=15.66&fromLng=108.41&toLat=15.67&toLng=108.42');
    const rt2 = await req('/api/route?fromLat=15.66&fromLng=108.41&toLat=15.67&toLng=108.42');
    assert(rt1.data.route.routeType === 'road' && rt1.data.route.distanceKm === 5.23 && rt1.data.route.coordinates.length === 3 && rt1.data.route.coordinates[0][0] === 15.66 && rt2.data.route.cached === true && osrmCalls === 1 && lastOsrmUrl.includes('/driving/108.41,15.66;108.42,15.67'), '72. /api/route returns road geometry (lat,lng), road distance, and caches repeat lookups');
    routing.setRouteFetcher(async () => { throw new Error('OSRM down'); });
    const rtFail = await req('/api/route?fromLat=15.65&fromLng=108.40&toLat=15.70&toLng=108.45');
    const rtFar = await req('/api/route?fromLat=21.03&fromLng=105.85&toLat=15.67&toLng=108.42');
    const rtInject = await req('/api/route?fromLat=15.66&fromLng=108.41&toLat=15.67&toLng=' + encodeURIComponent('108.42?url=http://169.254.169.254'));
    assert(rtFail.status === 200 && rtFail.data.route.routeType === 'straight_fallback' && rtFar.status === 400 && rtFar.data.code === 'ROUTE_OUT_OF_AREA' && rtInject.status === 400, '73. OSRM failure falls back to flagged straight line; out-of-area and non-numeric coordinates rejected');
    routing.setRouteFetcher(null);

    // V4.4.1 hotfix regressions (Swarm C review of 86ae89e)
    const spoofOrd = await mkOrder({}, '0911000010', 1);
    const spoofProof = { orderCode: spoofOrd.data.order.orderCode, trackingToken: spoofOrd.data.trackingToken };
    const spoofBal = await req('/api/loyalty/balance', { method: 'POST', body: JSON.stringify({ shopId: v44Shop, customerPhone: '0911000010', loyaltyProof: spoofProof }) });
    const spoofRedeem = await mkOrder({ redeemPoints: 5, loyaltyProof: spoofProof }, '0911000010');
    assert(spoofOrd.status === 201 && spoofBal.data.balance === null && spoofRedeem.status === 403, '77. A new undelivered order typed with someone else\'s phone cannot open or spend that phone\'s points');

    const trOrd = await mkOrder({ paymentMethod: 'TRANSFER_ON_DELIVERY', phoneToken: tok30 }, '0911000030', 2);
    const trCode = trOrd.data.order.orderCode;
    const trDone = await complete(trCode);
    const trProof = { orderCode: trCode, trackingToken: trOrd.data.trackingToken };
    const trBalUnpaid = await req('/api/loyalty/balance', { method: 'POST', body: JSON.stringify({ shopId: v44Shop, customerPhone: '0911000030' }), headers: { 'x-phone-token': tok30 } });
    const trPaid = await req('/api/orders/' + trCode + '/status', { method: 'PATCH', headers: v44H, body: JSON.stringify({ paymentStatus: 'PAID', receivedAmount: trOrd.data.order.totalAmount, paymentRef: 'FT-QA-78' }) });
    await req('/api/orders/' + trCode + '/status', { method: 'PATCH', headers: v44H, body: JSON.stringify({ paymentStatus: 'PAID', note: 'replay' }) });
    const trBalPaid = await req('/api/loyalty/balance', { method: 'POST', body: JSON.stringify({ shopId: v44Shop, customerPhone: '0911000030' }), headers: { 'x-phone-token': tok30 } });
    assert(trDone.status === 200 && !trDone.data.order.pointsEarned && trBalUnpaid.data.balance === 0 && trPaid.status === 200 && trBalPaid.data.balance === 20, '78. Points are credited only when the order is COMPLETED and PAID, exactly once (transfer paid after delivery)');

    const phoneLookup = await req('/api/orders/' + trCode + '?phone=0911000030');
    const phoneLookupBody = await req('/api/orders/' + trCode + '/confirm-transfer', { method: 'POST', body: JSON.stringify({ customerPhone: '0911000030' }) });
    assert(phoneLookup.status === 404 && phoneLookupBody.status === 404, '79. Order lookup / transfer confirmation no longer accept an unverified phone instead of the tracking token');

    const conflictOrd = await mkOrder({ paymentMethod: 'VIETQR_NOW' }, '0911000031', 1);
    const conflict = await req('/api/orders/' + conflictOrd.data.order.orderCode + '/status', { method: 'PATCH', headers: v44H, body: JSON.stringify({ status: 'CANCELLED', paymentStatus: 'PAID' }) });
    await setStatus(conflictOrd.data.order.orderCode, 'CANCELLED');
    const payCancelled = await req('/api/orders/' + conflictOrd.data.order.orderCode + '/status', { method: 'PATCH', headers: v44H, body: JSON.stringify({ paymentStatus: 'PAID' }) });
    assert(conflictOrd.status === 201 && conflict.status === 400 && conflict.data.code === 'CANCELLED_PAID_CONFLICT' && payCancelled.status === 400, '80. CANCELLED and PAID can never be combined (same request or after cancellation)');

    const noLoc = await req('/api/orders', { method: 'POST', noAutoCoords: true, body: JSON.stringify({ shopId: v44Shop, customerName: 'No pin', customerPhone: '0911000032', paymentMethod: 'CASH_COD', items: [{ productId: pid, quantity: 1 }] }) });
    assert(noLoc.status === 400 && noLoc.data.code === 'CUSTOMER_LOCATION_REQUIRED', '81. Orders without a pinned delivery location are rejected instead of defaulting to the commune center');

    const shopClaims = await req('/api/shops/me/prize-claims', { headers: v44H });
    const claimsRaw = JSON.stringify(shopClaims.data);
    assert(shopClaims.status === 200 && shopClaims.data.claims.length > 0 && shopClaims.data.claims.every((c) => c.prizeCode === undefined && c.prizeCodeHash === undefined) && shopClaims.data.claims.some((c) => /^…/.test(c.prizeCodeHint || '')) && !claimsRaw.includes('prizeCodeHash'), '82. Prize codes are stored as a keyed hash; APIs only show the last 4 characters');

    // Reference directory import
    const csv = 'Tên hộ kinh doanh;Địa chỉ;Ngành nghề;Mã số;lat;lng\nTạp hóa Cô Ba;Thôn 1, Thăng Điền;Bán lẻ tạp hóa, bia;4001234567;15.657;108.412\nTạp hóa Cô Ba;Thôn 1, Thăng Điền;Bán lẻ tạp hóa, bia;4001234567;15.657;108.412\nVLXD Chú Tư;Thôn 2;Vật liệu xây dựng;4007654321;;\nXa Lắc;Hà Nội;Tạp hóa;0100000001;21.03;105.85\n';
    const guestImp = await req('/api/admin/directory/import', { method: 'POST', body: JSON.stringify({ csvText: csv }) });
    const imp = await req('/api/admin/directory/import', { method: 'POST', headers: admH, body: JSON.stringify({ csvText: csv, sourceName: 'hkd.danang.gov.vn' }) });
    const s = imp.data.summary || {};
    assert(guestImp.status === 401 && imp.status === 201 && s.imported === 2 && s.duplicates === 1 && s.outOfArea === 1 && s.needsLocation === 1, '74. Admin-only directory import: dedupes, drops out-of-area rows, flags rows without coordinates');
    const dirHidden = await req('/api/directory?radiusKm=50');
    const guestPublish = await req('/api/admin/directory/batches/' + s.batchId + '/publish', { method: 'POST', body: '{}' });
    const publish = await req('/api/admin/directory/batches/' + s.batchId + '/publish', { method: 'POST', headers: admH, body: '{}' });
    assert(dirHidden.data.entries.length === 0 && guestPublish.status === 401 && publish.status === 200 && publish.data.changed === 1, '83. Imported directory batch stays hidden until Admin publishes it');
    const dirPub = await req('/api/directory?radiusKm=50');
    const dirRaw = JSON.stringify(dirPub.data);
    const dirEntry = dirPub.data.entries[0];
    const orderDir = await req('/api/orders', { method: 'POST', body: JSON.stringify({ shopId: dirEntry.id, customerName: 'A', customerPhone: '0911000020', paymentMethod: 'CASH_COD', items: [{ productId: 'x', quantity: 1 }] }) });
    const shopsAfterImp = await req('/api/shops?radiusKm=50');
    assert(dirPub.data.entries.length === 1 && dirEntry.canOrderOnline === false && !dirRaw.includes('4001234567') && !dirRaw.includes('dedupeKey') && orderDir.status === 404 && !shopsAfterImp.data.shops.some((x) => x.id === dirEntry.id), '75. Unverified directory entries are view-only: no tax code leak, not orderable, never listed as member shops');
    const delBatch = await req('/api/admin/directory/batches/' + s.batchId, { method: 'DELETE', headers: admH });
    const dirAfter = await req('/api/directory?radiusKm=50');
    assert(delBatch.status === 200 && delBatch.data.removed === 2 && dirAfter.data.entries.length === 0, '76. Admin removes a whole import batch in one action');

    // ===================== V4.5: AI chat + Đi chợ hộ =====================
    const chatBasic = await req('/api/chat', { method: 'POST', body: JSON.stringify({ message: 'Có bán bia Tiger không shop?', lang: 'vi', lat: 15.6567, lng: 108.4104 }) });
    const tigerCard = (chatBasic.data.cards || []).find((c) => /tiger/i.test(c.productName));
    assert(chatBasic.status === 200 && chatBasic.data.mode === 'basic' && tigerCard && tigerCard.price > 0 && chatBasic.data.reply.includes(tigerCard.shopName), '84. Chat without an AI key answers from the database (basic mode) with real shop/price cards');
    const chatLong = await req('/api/chat', { method: 'POST', body: JSON.stringify({ message: 'a'.repeat(301) }) });
    const chatEmpty = await req('/api/chat', { method: 'POST', body: JSON.stringify({ message: '   ' }) });
    const chatStatus = await req('/api/chat/status');
    assert(chatLong.status === 400 && chatEmpty.status === 400 && chatStatus.data.mode === 'basic', '85. Chat rejects empty / >300-char questions; status reports basic mode when AI is off');

    const fakeKey = 'sk-test-' + 'x'.repeat(24) + 'WXYZ';
    const aiGuest = await req('/api/admin/ai-config', { method: 'PUT', body: JSON.stringify({ provider: 'openai', apiKey: fakeKey }) });
    const aiNoKey = await req('/api/admin/ai-config', { method: 'PUT', headers: admH, body: JSON.stringify({ provider: 'openai', enabled: true }) });
    const aiBadProv = await req('/api/admin/ai-config', { method: 'PUT', headers: admH, body: JSON.stringify({ provider: 'evil.example.com' }) });
    const aiSet = await req('/api/admin/ai-config', { method: 'PUT', headers: admH, body: JSON.stringify({ provider: 'openai', model: 'gpt-4o-mini', apiKey: fakeKey, enabled: true, dailyLimit: 50, inputPricePerM: 0.15, outputPricePerM: 0.6, dailyBudgetUsd: 1, monthlyBudgetUsd: 10 }) });
    const aiGet = await req('/api/admin/ai-config', { headers: admH });
    const cfgPublic = await req('/api/config');
    const aiRaw = JSON.stringify([aiSet.data, aiGet.data, cfgPublic.data]);
    assert(aiGuest.status === 401 && aiNoKey.status === 400 && aiBadProv.status === 400 && aiSet.status === 200 && aiGet.data.config.hasKey === true && aiGet.data.config.keyHint === '••••WXYZ' && !aiRaw.includes(fakeKey) && !aiRaw.includes('encKey'), '86. Admin-only AI config: provider allowlist, key required to enable, key never returned (masked hint only)');

    let aiCall = null;
    ai.setAiFetcher(async (url, opts) => {
      aiCall = { url, headers: opts.headers, body: JSON.parse(opts.body) };
      return { ok: true, json: async () => ({ choices: [{ message: { content: 'Shop gần nhất có bia Tiger.' } }] }) };
    });
    const chatAi = await req('/api/chat', { method: 'POST', body: JSON.stringify({ message: 'bia tiger giá bao nhiêu', lang: 'en', history: [{ role: 'user', content: '<b>hi</b>' }] }) });
    const sys = aiCall && aiCall.body.messages[0].content;
    assert(chatAi.data.mode === 'ai' && chatAi.data.reply === 'Shop gần nhất có bia Tiger.' && aiCall.url === 'https://api.openai.com/v1/chat/completions' && aiCall.headers.Authorization === 'Bearer ' + fakeKey && sys.includes('English') && /Tiger/i.test(sys) && aiCall.body.max_tokens <= 450 && !JSON.stringify(aiCall.body.messages).includes('<b>'), '87. AI mode calls only the allowlisted provider server-side; prompt carries database prices, language and token cap');
    ai.setAiFetcher(async () => ({ ok: false, status: 500, json: async () => ({}) }));
    const chatAiFail = await req('/api/chat', { method: 'POST', body: JSON.stringify({ message: 'bia tiger' }) });
    ai.setAiFetcher(null);
    await req('/api/admin/ai-config', { method: 'PUT', headers: admH, body: JSON.stringify({ enabled: false }) });
    assert(chatAiFail.status === 200 && chatAiFail.data.mode === 'basic' && chatAiFail.data.cards.length > 0, '88. Provider failure falls back to the database answer instead of an error');

    // Đi chợ hộ
    const errOff = await req('/api/errands', { method: 'POST', body: JSON.stringify({ shopId: v44Shop, customerName: 'C', customerPhone: '0911000040', address: 'Thôn 1', lat: 15.661, lng: 108.411, items: [{ name: 'Rau muống', quantity: 2 }] }) });
    const errSet = await req('/api/shops/me/errand-settings', { method: 'PUT', headers: v44H, body: JSON.stringify({ enabled: true, serviceFee: 20000, newCustomerMaxValue: 500000, leadMinutes: 60 }) });
    const errShops = await req('/api/errand-shops?lat=15.661&lng=108.411');
    const errBase = { shopId: v44Shop, customerName: 'Chị Lan', customerPhone: '0911000041', address: 'Thôn Vĩnh Phú', lat: 15.661, lng: 108.411, receiveNote: 'Gọi trước 10 phút' };
    const errRx = await req('/api/errands', { method: 'POST', body: JSON.stringify({ ...errBase, items: [{ name: 'Thuốc kháng sinh', quantity: 1 }] }) });
    const errNoLoc = await req('/api/errands', { method: 'POST', body: JSON.stringify({ ...errBase, lat: '', lng: '', items: [{ name: 'Cá thu', quantity: 1 }] }) });
    const errBudget = await req('/api/errands', { method: 'POST', body: JSON.stringify({ ...errBase, budget: 900000, items: [{ name: 'Cá thu', quantity: 1 }] }) });
    const errSoon = await req('/api/errands', { method: 'POST', body: JSON.stringify({ ...errBase, deliverAt: new Date(Date.now() + 10 * 60000).toISOString(), items: [{ name: 'Cá thu', quantity: 1 }] }) });
    assert(errOff.status === 404 && errSet.status === 200 && errShops.data.shops.some((x) => x.id === v44Shop && x.serviceFee === 20000) && errRx.data.code === 'ERRAND_RESTRICTED_ITEM' && errNoLoc.data.code === 'CUSTOMER_LOCATION_REQUIRED' && errBudget.data.code === 'ERRAND_BUDGET_LIMIT' && errSoon.data.code === 'ERRAND_TIME_TOO_SOON', '89. Đi chợ hộ: only opted-in shops; restricted goods, missing pin, new-customer budget cap and too-short lead time rejected');
    const errNew = await req('/api/errands', { method: 'POST', body: JSON.stringify({ ...errBase, budget: 300000, paymentMethod: 'TRANSFER_ON_DELIVERY', items: [{ name: 'Rau muống', quantity: 2, unit: 'bó', note: 'non', maxPrice: 8000 }, { name: 'Cá thu', quantity: 1, unit: 'kg', note: 'tươi, làm sạch' }] }) });
    const eCode = errNew.data.errand.code;
    const eTok = { 'x-tracking-token': errNew.data.trackingToken };
    const eId = errNew.data.errand.id;
    const eNoTok = await req('/api/errands/' + eCode);
    const eView = await req('/api/errands/' + eCode, { headers: eTok });
    const shopList = await req('/api/shops/me/errands', { headers: v44H });
    assert(errNew.status === 201 && /^CH[0-9A-F]{6}$/.test(eCode) && eNoTok.status === 404 && eView.status === 200 && eView.data.errand.customerPhone === undefined && eView.data.errand.trackingToken === undefined && shopList.data.errands.some((x) => x.code === eCode && x.customerPhone === '0911000041'), '90. Customer list saved with item notes / max price; tracking needs the token; shop sees the request');
    const acceptEarly = await req('/api/errands/' + eCode + '/accept', { method: 'POST', headers: eTok, body: '{}' });
    const q1 = await req('/api/shops/me/errands/' + eId + '/quote', { method: 'PATCH', headers: v44H, body: JSON.stringify({ lines: [{ unitPrice: 10000 }, { unitPrice: 180000 }], shippingFee: 15000 }) });
    const acceptStale = await req('/api/errands/' + eCode + '/accept', { method: 'POST', headers: eTok, body: JSON.stringify({ quoteVersion: 0 }) });
    const accept = await req('/api/errands/' + eCode + '/accept', { method: 'POST', headers: eTok, body: JSON.stringify({ quoteVersion: q1.data.errand.quoteVersion }) });
    assert(acceptEarly.data.code === 'ERRAND_NOT_QUOTED' && q1.status === 200 && q1.data.errand.quotedGoods === 200000 && q1.data.errand.quotedTotal === 235000 && q1.data.errand.items[0].overMaxPrice === true && acceptStale.status === 409 && accept.status === 200 && accept.data.errand.status === 'ACCEPTED', '91. Shop quote (goods + service fee + ship), over-max-price flagged; customer must accept the current quote version');
    const delivNoReceipt = await (async () => { await req('/api/shops/me/errands/' + eId + '/status', { method: 'PATCH', headers: v44H, body: JSON.stringify({ status: 'BUYING' }) }); return req('/api/shops/me/errands/' + eId + '/status', { method: 'PATCH', headers: v44H, body: JSON.stringify({ status: 'DELIVERING' }) }); })();
    const overReceipt = await req('/api/shops/me/errands/' + eId + '/receipt', { method: 'PATCH', headers: v44H, body: JSON.stringify({ actualAmounts: [20000, 190000] }) });
    const badImg = await req('/api/shops/me/errands/' + eId + '/receipt', { method: 'PATCH', headers: v44H, body: JSON.stringify({ actualAmounts: [18000, 175000], receiptImage: 'data:text/html;base64,PHNjcmlwdD4=' }) });
    const receipt = await req('/api/shops/me/errands/' + eId + '/receipt', { method: 'PATCH', headers: v44H, body: JSON.stringify({ actualAmounts: [18000, 175000], note: 'Chợ Hà Lam', receiptImage: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==' }) });
    const deliv = await req('/api/shops/me/errands/' + eId + '/status', { method: 'PATCH', headers: v44H, body: JSON.stringify({ status: 'DELIVERING' }) });
    const doneNoPay = await req('/api/shops/me/errands/' + eId + '/status', { method: 'PATCH', headers: v44H, body: JSON.stringify({ status: 'COMPLETED' }) });
    const done = await req('/api/shops/me/errands/' + eId + '/status', { method: 'PATCH', headers: v44H, body: JSON.stringify({ status: 'COMPLETED', paymentReceived: true, receivedAmount: receipt.data.errand.actualTotal, paymentRef: 'FT-QA-89' }) });
    const custNotifs = await req('/api/errands/' + eCode + '/notifications', { headers: eTok });
    const custNotifsNoTok = await req('/api/errands/' + eCode + '/notifications');
    const custImg = await req('/api/errands/' + eCode + '/receipt-image', { headers: eTok });
    assert(delivNoReceipt.data.code === 'ERRAND_RECEIPT_REQUIRED' && overReceipt.data.code === 'ERRAND_RECEIPT_OVER_QUOTE' && badImg.data.code === 'ERRAND_RECEIPT_IMAGE_INVALID' && receipt.status === 200 && deliv.status === 200 && done.data.errand.status === 'COMPLETED' && done.data.errand.actualTotal === 18000 + 175000 + 20000 + 15000 && custImg.data.receiptImage.startsWith('data:image/jpeg') && doneNoPay.data.code === 'ERRAND_PAYMENT_CONFIRM_REQUIRED' && done.data.errand.paymentStatus === 'PAID' && custNotifsNoTok.status === 404 && custNotifs.data.notifications.some((n) => n.type === 'ERRAND_COMPLETED') && custNotifs.data.notifications.some((n) => n.type === 'ERRAND_QUOTED'), '92. Real receipt required before delivery, cannot exceed the accepted quote; final total = actual goods + fees; customer can see the receipt photo');
    const o1 = await req('/api/errands', { method: 'POST', body: JSON.stringify({ ...errBase, customerPhone: '0911000042', items: [{ name: 'Bún', quantity: 1 }] }) });
    const o2 = await req('/api/errands', { method: 'POST', body: JSON.stringify({ ...errBase, customerPhone: '0911000042', items: [{ name: 'Bún', quantity: 1 }] }) });
    const o3 = await req('/api/errands', { method: 'POST', body: JSON.stringify({ ...errBase, customerPhone: '0911000042', items: [{ name: 'Bún', quantity: 1 }] }) });
    const cancelO1 = await req('/api/errands/' + o1.data.errand.code + '/cancel', { method: 'POST', headers: { 'x-tracking-token': o1.data.trackingToken }, body: '{}' });
    assert(o1.status === 201 && o2.status === 201 && o3.status === 429 && cancelO1.data.errand.status === 'CANCELLED', '93. At most 2 open errands per phone (anti-bombing); customer can cancel before buying starts');

    // ===================== V4.5.1 hotfix regressions =====================
    const h1Base = { ...errBase, customerPhone: '0911000051', budget: 200000 };
    const h1 = await req('/api/errands', { method: 'POST', body: JSON.stringify({ ...h1Base, idempotencyKey: 'idem-h1-7f3a9c2e5b1d', items: [{ name: 'Cá', quantity: 1 }, { name: 'Thịt', quantity: 1 }] }) });
    const h1dup = await req('/api/errands', { method: 'POST', body: JSON.stringify({ ...h1Base, idempotencyKey: 'idem-h1-7f3a9c2e5b1d', items: [{ name: 'Cá', quantity: 1 }, { name: 'Thịt', quantity: 1 }] }) });
    const h1Id = h1.data.errand.id;
    const shopListIdem = await req('/api/shops/me/errands', { headers: v44H });
    const shortKey = await req('/api/errands', { method: 'POST', body: JSON.stringify({ ...h1Base, customerPhone: '0911000052', idempotencyKey: 'abc', items: [{ name: 'Cá', quantity: 1 }] }) });
    const otherPhoneReplay = await req('/api/errands', { method: 'POST', body: JSON.stringify({ ...h1Base, customerPhone: '0911000053', idempotencyKey: 'idem-h1-7f3a9c2e5b1d', items: [{ name: 'Cá', quantity: 1 }] }) });
    assert(!JSON.stringify(shopListIdem.data).includes('idem-h1') && !JSON.stringify(shopListIdem.data).includes('idempotencyKey') && shortKey.data.code === 'ERRAND_IDEMPOTENCY_INVALID' && otherPhoneReplay.status === 409 && !otherPhoneReplay.data.trackingToken, '94b. Idempotency key is never exposed to the shop API and cannot be replayed to obtain a tracking token');
    const h1Tok = { 'x-tracking-token': h1.data.trackingToken };
    assert(h1.status === 201 && h1dup.status === 200 && h1dup.data.duplicate === true && h1dup.data.errand.code === h1.data.errand.code && h1.data.errand.deliverAt, '94. Same idempotencyKey does not create a second errand; empty delivery time defaults to the minimum lead time');
    const overCap = await req('/api/shops/me/errands/' + h1Id + '/quote', { method: 'PATCH', headers: v44H, body: JSON.stringify({ lines: [{ unitPrice: 400000 }, { unitPrice: 200000 }] }) });
    const badSubQ = await req('/api/shops/me/errands/' + h1Id + '/quote', { method: 'PATCH', headers: v44H, body: JSON.stringify({ lines: [{ unitPrice: 100000, substitute: 'Thuốc kháng sinh' }, { unitPrice: 100000 }] }) });
    assert(overCap.data.code === 'ERRAND_QUOTE_OVER_LIMIT' && badSubQ.data.code === 'ERRAND_RESTRICTED_ITEM', '95. Quote above the new-customer goods cap and restricted substitutes are rejected');
    const hq = await req('/api/shops/me/errands/' + h1Id + '/quote', { method: 'PATCH', headers: v44H, body: JSON.stringify({ lines: [{ unitPrice: 100000 }, { unitPrice: 100000 }] }) });
    await req('/api/errands/' + h1.data.errand.code + '/accept', { method: 'POST', headers: h1Tok, body: JSON.stringify({ quoteVersion: hq.data.errand.quoteVersion }) });
    await req('/api/shops/me/errands/' + h1Id + '/status', { method: 'PATCH', headers: v44H, body: JSON.stringify({ status: 'BUYING' }) });
    const lineOver = await req('/api/shops/me/errands/' + h1Id + '/receipt', { method: 'PATCH', headers: v44H, body: JSON.stringify({ actualAmounts: [150000, 50000] }) });
    const noImg = await req('/api/shops/me/errands/' + h1Id + '/receipt', { method: 'PATCH', headers: v44H, body: JSON.stringify({ actualAmounts: [95000, 90000] }) });
    const truncImg = await req('/api/shops/me/errands/' + h1Id + '/receipt', { method: 'PATCH', headers: v44H, body: JSON.stringify({ actualAmounts: [95000, 90000], receiptImage: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAE=' }) });
    const fakeImg = await req('/api/shops/me/errands/' + h1Id + '/receipt', { method: 'PATCH', headers: v44H, body: JSON.stringify({ actualAmounts: [95000, 90000], receiptImage: 'data:image/png;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciLz4=' }) });
    const delivNoImg = await req('/api/shops/me/errands/' + h1Id + '/status', { method: 'PATCH', headers: v44H, body: JSON.stringify({ status: 'DELIVERING' }) });
    const requote = await req('/api/shops/me/errands/' + h1Id + '/quote', { method: 'PATCH', headers: v44H, body: JSON.stringify({ lines: [{ unitPrice: 120000 }, { unitPrice: 80000 }] }) });
    assert(lineOver.data.code === 'ERRAND_RECEIPT_OVER_QUOTE' && noImg.data.code === 'ERRAND_RECEIPT_IMAGE_REQUIRED' && fakeImg.data.code === 'ERRAND_RECEIPT_IMAGE_INVALID' && truncImg.data.code === 'ERRAND_RECEIPT_IMAGE_INVALID' && delivNoImg.data.code === 'ERRAND_RECEIPT_REQUIRED' && requote.data.errand.status === 'QUOTED' && !requote.data.errand.receipt && requote.data.errand.items.every((it) => it.actualAmount === undefined), '96. Receipt checked per item (not just total); delivery needs a receipt photo; a re-quote invalidates the old receipt and needs customer approval again');

    await req('/api/admin/ai-config', { method: 'PUT', headers: admH, body: JSON.stringify({ enabled: true, dailyLimit: 50 }) });
    ai.setAiFetcher(async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: 'Bia Tiger chỉ còn 199.000đ/thùng tại shop!' } }] }) }));
    const fakePrice = await req('/api/chat', { method: 'POST', body: JSON.stringify({ message: 'bia tiger' }) });
    ai.setAiFetcher(async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: 'Bia Tiger có ở cửa hàng gần nhất, giá chính xác xem trên thẻ bên dưới.' } }] }) }));
    const realPriceStill = await (async () => { ai.setAiFetcher(async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: 'Thùng Tiger giá ' + tigerCard.price.toLocaleString('vi-VN') + 'đ.' } }] }) })); const r = await req('/api/chat', { method: 'POST', body: JSON.stringify({ message: 'bia tiger' }) }); ai.setAiFetcher(async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: 'Bia Tiger có ở cửa hàng gần nhất, giá chính xác xem trên thẻ bên dưới.' } }] }) })); return r; })();
    const realPrice = await req('/api/chat', { method: 'POST', body: JSON.stringify({ message: 'bia tiger' }) });
    ai.setAiFetcher(null);
    const usage = await req('/api/admin/ai-config', { headers: admH });
    await req('/api/admin/ai-config', { method: 'PUT', headers: admH, body: JSON.stringify({ enabled: false }) });
    const { loadDb: loadDbForQuota } = require('../server/store');
    assert(fakePrice.data.mode === 'basic' && fakePrice.data.note === 'AI_UNVERIFIED_PRICE' && realPrice.data.mode === 'ai' && realPriceStill.data.mode === 'basic' && realPrice.data.cards.length > 0 && usage.data.usageToday >= 3 && loadDbForQuota().meta.aiUsage.count >= 3, '97. AI answer with a price not in the database is replaced by the database answer; AI quota is persisted in the database');


    {
    // ---------------- V4.6: OTP phone verification ----------------
    const otpMod = require('../server/otp');
    const post = (u, b, h) => req(u, { method: 'POST', headers: h, body: JSON.stringify(b) });
    let fakeNow = Date.now();
    otpMod.setNow(() => fakeNow);
    const P = '0911000050';
    const o1 = await post('/api/otp/request', { phone: P });
    const oBad = await post('/api/otp/request', { phone: '12345' });
    const oWait = await post('/api/otp/request', { phone: P });
    const chRaw = JSON.stringify(loadDbForQuota().otpChallenges);
    assert(o1.status === 200 && /^\d{6}$/.test(o1.data.devCode) && oBad.data.code === 'PHONE_INVALID' && oWait.status === 429 && oWait.data.code === 'OTP_RESEND_WAIT' && !chRaw.includes('"' + o1.data.devCode + '"') && !chRaw.includes(':' + o1.data.devCode), '109. OTP is 6 random digits stored only as HMAC; resend blocked for 60 s; invalid phone rejected');
    const wrongPhone = await post('/api/otp/verify', { phone: '0911000051', challengeId: o1.data.challengeId, code: o1.data.devCode });
    const wrongCode = await post('/api/otp/verify', { phone: P, challengeId: o1.data.challengeId, code: o1.data.devCode === '000000' ? '111111' : '000000' });
    const okVerify = await post('/api/otp/verify', { phone: P, challengeId: o1.data.challengeId, code: o1.data.devCode });
    const replay = await post('/api/otp/verify', { phone: P, challengeId: o1.data.challengeId, code: o1.data.devCode });
    const sessRaw = JSON.stringify(loadDbForQuota().phoneSessions);
    assert(wrongPhone.data.code === 'OTP_INVALID' && wrongCode.data.code === 'OTP_WRONG' && wrongCode.data.attemptsLeft === 4 && okVerify.status === 200 && okVerify.data.phoneToken && replay.data.code === 'OTP_INVALID' && !sessRaw.includes(okVerify.data.phoneToken.split('.')[1]), '110. OTP bound to its phone, wrong code counted, single use; session token stored only as hash');
    fakeNow += 61000;
    const o2 = await post('/api/otp/request', { phone: P });
    fakeNow += 301000;
    const expired = await post('/api/otp/verify', { phone: P, challengeId: o2.data.challengeId, code: o2.data.devCode });
    fakeNow += 61000;
    const o3 = await post('/api/otp/request', { phone: P });
    fakeNow += 61000;
    const o4 = await post('/api/otp/request', { phone: P });
    assert(o2.status === 200 && expired.data.code === 'OTP_EXPIRED' && o3.status === 200 && o4.status === 429 && o4.data.code === 'OTP_PHONE_LIMIT', '111. Expired code rejected after 5 minutes; max 3 codes per phone per hour');
    const Q = '0911000052';
    const q1 = await post('/api/otp/request', { phone: Q });
    let lastWrong;
    for (let i = 0; i < 5; i++) lastWrong = await post('/api/otp/verify', { phone: Q, challengeId: q1.data.challengeId, code: q1.data.devCode === '000000' ? '111111' : '000000' });
    const lockedRight = await post('/api/otp/verify', { phone: Q, challengeId: q1.data.challengeId, code: q1.data.devCode });
    fakeNow += 61000;
    const lockedResend = await post('/api/otp/request', { phone: Q });
    fakeNow += 31 * 60000;
    const unlocked = await post('/api/otp/request', { phone: Q });
    assert(lastWrong.data.code === 'OTP_LOCKED' && lockedRight.data.code === 'OTP_LOCKED' && lockedResend.data.code === 'OTP_LOCKED' && unlocked.status === 200, '112. 5 wrong codes lock the phone for 30 minutes (correct code and resend refused), then unlock');
    const R = '0911000053';
    const r1 = await post('/api/otp/request', { phone: R });
    const [ra, rb] = await Promise.all([1, 2].map(() => post('/api/otp/verify', { phone: R, challengeId: r1.data.challengeId, code: r1.data.devCode })));
    assert([ra, rb].filter((x) => x.status === 200).length === 1, '113. Two simultaneous verifications of the same code issue only one session');
    const tokR = (ra.status === 200 ? ra : rb).data.phoneToken;
    const out = await post('/api/otp/logout', {}, { 'x-phone-token': tokR });
    const balRevoked = await post('/api/loyalty/balance', { shopId: v44Shop, customerPhone: R }, { 'x-phone-token': tokR });
    fakeNow += 25 * 3600 * 1000;
    const balExpired = await post('/api/loyalty/balance', { shopId: v44Shop, customerPhone: '0911000010' }, { 'x-phone-token': tok10 });
    const redeemExpired = await mkOrder({ redeemPoints: 10, phoneToken: tok10 }, '0911000010');
    assert(out.data.ok === true && balRevoked.data.verified === false && balExpired.data.verified === false && redeemExpired.data.code === 'PHONE_OTP_REQUIRED', '114. Logged-out or 24h-expired phone session can no longer view or spend points');
    process.env.NODE_ENV = 'production';
    const prodNoSms = await post('/api/otp/request', { phone: '0911000054' });
    process.env.NODE_ENV = savedNodeEnv;
    assert(prodNoSms.status === 503 && prodNoSms.data.code === 'OTP_UNAVAILABLE', '115. Production without an SMS provider: OTP unavailable (shopping still works, points/returning cap stay locked)');
    const smsKey = 'speedsms-secret-token-ABCD';
    const smsSet = await req('/api/admin/sms-config', { method: 'PUT', headers: admH, body: JSON.stringify({ provider: 'speedsms', apiKey: smsKey, enabled: true, dailyLimit: 2 }) });
    const smsGet = await req('/api/admin/sms-config', { headers: admH });
    let smsCall = null;
    otpMod.setSmsFetcher(async (url, opts) => { smsCall = { url, opts }; return { ok: true, json: async () => ({ status: 'success', code: '00' }) }; });
    const sReal = await post('/api/otp/request', { phone: '0911000055' });
    const smsBody = smsCall && JSON.parse(smsCall.opts.body);
    otpMod.setSmsFetcher(async () => { throw new Error('down'); });
    const sFail = await post('/api/otp/request', { phone: '0911000056' });
    const sFailVerify = await post('/api/otp/verify', { phone: '0911000056', challengeId: 'x', code: '123456' });
    const sDaily = await post('/api/otp/request', { phone: '0911000057' });
    otpMod.setSmsFetcher(null);
    await req('/api/admin/sms-config', { method: 'PUT', headers: admH, body: JSON.stringify({ clearKey: true, enabled: false }) });
    const smsRaw = JSON.stringify([smsSet.data, smsGet.data, sReal.data]);
    assert(smsSet.status === 200 && smsGet.data.config.keyHint === '••••ABCD' && !smsRaw.includes(smsKey) && !smsRaw.includes('encKey') && sReal.status === 200 && sReal.data.devCode === undefined && smsCall.url === 'https://api.speedsms.vn/index.php/sms/send' && smsBody.to[0] === '84911000055' && /\d{6}/.test(smsBody.content) && sFail.status === 502 && sFail.data.code === 'OTP_SEND_FAILED' && sFailVerify.data.code === 'OTP_INVALID' && sDaily.data.code === 'OTP_DAILY_LIMIT', '116. Real SMS mode: code only sent by SMS (never in the API response), key encrypted, send failure and daily SMS cap handled');
    otpMod.setNow(null);

    // Returning-customer personal-shopping cap needs an OTP session
    const doneErr = loadDbForQuota().errands.find((e) => e.status === 'COMPLETED');
    {
      // V4.6.3: only an earlier errand that was OTP-verified and paid counts as "returning"
      const st = require('../server/store');
      const dbv = st.loadDb();
      Object.assign(dbv.errands.find((e) => e.id === doneErr.id), { phoneVerified: true, paymentStatus: 'PAID' });
      st.saveDb(dbv);
    }
    const retBase = { ...errBase, customerPhone: doneErr.customerPhone, items: [{ name: 'Bánh mì', quantity: 1 }] };
    const retNoTok = await post('/api/errands', { ...retBase, idempotencyKey: 'v46-ret-1-' + Date.now() });
    const retTok = await verifyPhone(doneErr.customerPhone);
    const retWithTok = await post('/api/errands', { ...retBase, idempotencyKey: 'v46-ret-2-' + Date.now() }, { 'x-phone-token': retTok });
    assert(retNoTok.status === 201 && retNoTok.data.errand.returningCustomer === false && retNoTok.data.errand.goodsCap <= 500000 && retWithTok.status === 201 && retWithTok.data.errand.returningCustomer === true && retWithTok.data.errand.goodsCap > retNoTok.data.errand.goodsCap, '117. A completed errand on a phone only unlocks the higher returning-customer cap with an OTP session for that phone');

    // ---------------- V4.6: receipt image decode + re-encode (Sharp) ----------------
    const sharp = require('sharp');
    const { reencodeReceipt } = require('../server/routes-v45');
    const fromData = (d) => Buffer.from(d.slice(d.indexOf(',') + 1), 'base64');
    const exifJpg = Buffer.concat([await sharp({ create: { width: 40, height: 30, channels: 3, background: '#88aa22' } }).jpeg().withMetadata({ exif: { IFD0: { Copyright: 'GPS-SECRET-DEVICE' } } }).toBuffer(), Buffer.from('TRAILING-PAYLOAD')]);
    const cleanOut = fromData(await reencodeReceipt(exifJpg));
    const cleanMeta = await sharp(cleanOut).metadata();
    assert(exifJpg.includes('GPS-SECRET-DEVICE') && cleanMeta.format === 'jpeg' && !cleanMeta.exif && !cleanOut.includes('GPS-SECRET-DEVICE') && !cleanOut.includes('TRAILING-PAYLOAD'), '118. Receipt is decoded and re-encoded: EXIF/device metadata and bytes after the image are removed');
    const rotated = await sharp({ create: { width: 40, height: 30, channels: 3, background: '#fff' } }).jpeg().withMetadata({ orientation: 6 }).toBuffer();
    const rotMeta = await sharp(fromData(await reencodeReceipt(rotated))).metadata();
    const wide = await sharp({ create: { width: 3000, height: 1000, channels: 3, background: '#fff' } }).png().toBuffer();
    const wideMeta = await sharp(fromData(await reencodeReceipt(wide))).metadata();
    assert(rotMeta.width === 30 && rotMeta.height === 40 && wideMeta.width === 2048 && wideMeta.height === 683, '119. Phone EXIF rotation applied; large photos scaled down to 2048 px');
    const huge = await sharp({ create: { width: 5000, height: 5000, channels: 3, background: '#fff' } }).png().toBuffer();
    const rejects = async (buf) => reencodeReceipt(buf).then(() => false, () => true);
    const gif = Buffer.from('R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==', 'base64');
    assert((await rejects(huge)) && (await rejects(Buffer.from('not an image at all'))) && (await rejects(exifJpg.subarray(0, 120))) && (await rejects(gif)), '120. Oversized (25 MP), garbage, truncated and unsupported (GIF) images rejected');

    // ---------------- V4.6: AI money budget ----------------
    let aiCalls = 0;
    let aiDelay = 0;
    let aiReply = { ok: true, json: async () => ({ choices: [{ message: { content: 'Shop gần nhất có bia Tiger.' } }], usage: { prompt_tokens: 1000, completion_tokens: 100, prompt_tokens_details: { cached_tokens: 0 } } }) };
    ai.setAiFetcher(async () => { aiCalls++; if (aiDelay) await new Promise((r) => setTimeout(r, aiDelay)); return aiReply; });
    const putAi = (b) => req('/api/admin/ai-config', { method: 'PUT', headers: admH, body: JSON.stringify(b) });
    const chat = () => post('/api/chat', { message: 'bia tiger' });
    const lastLedger = () => { const l = loadDbForQuota().aiUsageLedger; return l[l.length - 1]; };
    await putAi({ enabled: true, inputPricePerM: 1, outputPricePerM: 2, dailyBudgetUsd: 0, monthlyBudgetUsd: 10 });
    const cZero = await chat();
    await putAi({ model: 'gpt-4.1-mini', dailyBudgetUsd: 5 });
    const afterModel = await req('/api/admin/ai-config', { headers: admH });
    const cNoPrice = await chat();
    assert(cZero.data.mode === 'basic' && cZero.data.note === 'AI_BUDGET_ZERO' && afterModel.data.config.priceKnown === false && cNoPrice.data.note === 'AI_PRICE_UNKNOWN' && aiCalls === 0, '121. Budget 0 or unknown token price (prices reset when the model changes) => no paid AI call, database answer');
    await putAi({ inputPricePerM: 1, outputPricePerM: 2, cachedPricePerM: 0.5, dailyBudgetUsd: 5, monthlyBudgetUsd: 10 });
    const cOk = await chat();
    const okEntry = lastLedger();
    assert(cOk.data.mode === 'ai' && okEntry.inputTokens === 1000 && okEntry.outputTokens === 100 && okEntry.costNano === 1200000 && okEntry.reservedNano >= okEntry.costNano && ai.costNano({ inputPricePerM: 1, outputPricePerM: 2, cachedPricePerM: 0.5 }, { input: 1000, cached: 400, output: 100 }) === 1000000, '122. Actual provider token usage is charged in integer nano-USD (1000 in + 100 out = $0.0012); cached input priced separately');
    aiReply = { ok: false, status: 500, json: async () => ({}) };
    await chat();
    const e500 = lastLedger();
    aiReply = { ok: false, status: 401, json: async () => ({}) };
    await chat();
    const e401 = lastLedger();
    assert(e500.costNano === e500.reservedNano && e500.costNano > 0 && e401.costNano === 0, '123. Server error/timeout is charged the full reservation (may have been billed); a rejected 4xx request costs nothing');
    const spent = (await req('/api/admin/ai-config', { headers: admH })).data.budget;
    await putAi({ dailyBudgetUsd: Math.max(0.000001, spent.daySpentUsd - 0.000001) + 0.0000001 });
    const callsBefore = aiCalls;
    const cDay = await chat();
    const tDay = await post('/api/admin/ai-config/test', {}, admH);
    await putAi({ dailyBudgetUsd: 100, monthlyBudgetUsd: Math.max(0.000001, spent.monthSpentUsd) });
    const cMonth = await chat();
    assert(cDay.data.note === 'AI_BUDGET_DAY' && tDay.status === 400 && tDay.data.code === 'AI_BUDGET_DAY' && cMonth.data.note === 'AI_BUDGET_MONTH' && aiCalls === callsBefore, '124. Daily and monthly money budgets enforced before calling the provider, including the Admin "Test connection" button');
    aiReply = { ok: true, json: async () => ({ choices: [{ message: { content: 'Shop gần nhất có bia Tiger.' } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }) };
    const room = okEntry.reservedNano * 1.5;
    await putAi({ dailyBudgetUsd: (spent.daySpentUsd * 1e9 + room) / 1e9, monthlyBudgetUsd: 100 });
    aiDelay = 150;
    const callsBefore2 = aiCalls;
    const [ca, cb] = await Promise.all([chat(), chat()]);
    aiDelay = 0;
    const alerts = loadDbForQuota().auditLogs.filter((a) => a.action === 'AI_BUDGET_ALERT');
    assert([ca, cb].filter((x) => x.data.mode === 'ai').length === 1 && [ca, cb].some((x) => x.data.note === 'AI_BUDGET_DAY') && aiCalls === callsBefore2 + 1 && alerts.length > 0, '125. Concurrent questions cannot overspend: the budget is reserved before the call (2nd blocked); 50/80/100% alerts logged');

    // ---------------- V4.6.1 hotfixes (Swarm C review of 9362ff5) ----------------
    const store = require('../server/store');
    aiReply = { ok: true, json: async () => ({ choices: [{ message: { content: 'Shop gần nhất có bia Tiger.' } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }) };
    await putAi({ dailyBudgetUsd: 100, monthlyBudgetUsd: 100 });
    aiDelay = 200;
    const slowChat = chat();
    await new Promise((r) => setTimeout(r, 50));
    store.invalidateDbCache();
    const reloaded = store.loadDb();
    reloaded.meta.v461Marker = 'keep-me';
    store.saveDb(reloaded);
    const slowRes = await slowChat;
    aiDelay = 0;
    store.invalidateDbCache();
    const afterDisk = store.loadDb();
    const diskLedger = afterDisk.aiUsageLedger[afterDisk.aiUsageLedger.length - 1];
    assert(slowRes.data.mode === 'ai' && afterDisk.meta.v461Marker === 'keep-me' && diskLedger.inputTokens === 10 && Object.keys(afterDisk.meta.aiBudget.reserved).length === 0, '126. A database reload during the AI call does not overwrite newer data; usage is settled on the current database');
    assert(ai.estimateTokens('中文'.repeat(100)) >= 600 && ai.estimateTokens('a'.repeat(100)) >= 100, '127. Token reservation uses UTF-8 bytes (upper bound for CJK/Vietnamese text), not characters');

    const raceBase = { ...errBase, customerPhone: '0911000061', items: [{ name: 'Gạo ST25', quantity: 1 }] };
    const raceErr = await post('/api/errands', raceBase);
    const rId = raceErr.data.errand.id;
    const rTok = { 'x-tracking-token': raceErr.data.trackingToken };
    const rq = await req('/api/shops/me/errands/' + rId + '/quote', { method: 'PATCH', headers: v44H, body: JSON.stringify({ lines: [{ unitPrice: 100000 }], shippingFee: 15000 }) });
    await post('/api/errands/' + raceErr.data.errand.code + '/accept', { quoteVersion: rq.data.errand.quoteVersion }, rTok);
    await req('/api/shops/me/errands/' + rId + '/status', { method: 'PATCH', headers: v44H, body: JSON.stringify({ status: 'BUYING' }) });
    const bigPng = await sharp({ create: { width: 4000, height: 4000, channels: 3, background: '#ffffff' } }).png().toBuffer();
    const racePromise = req('/api/shops/me/errands/' + rId + '/receipt', { method: 'PATCH', headers: v44H, body: JSON.stringify({ actualAmounts: [90000], receiptImage: 'data:image/png;base64,' + bigPng.toString('base64') }) });
    await new Promise((r) => setTimeout(r, 30));
    const raceRequote = await req('/api/shops/me/errands/' + rId + '/quote', { method: 'PATCH', headers: v44H, body: JSON.stringify({ lines: [{ unitPrice: 120000 }], shippingFee: 15000 }) });
    const raceReceipt = await racePromise;
    const raceAfter = store.loadDb().errands.find((x) => x.id === rId);
    assert(raceRequote.status === 200 && raceReceipt.status === 409 && raceReceipt.data.code === 'ERRAND_CHANGED' && !raceAfter.receiptImage && raceAfter.status === 'QUOTED', '128. Quote changed while the receipt photo was being processed: receipt rejected (409), old receipt never written');

    const unvOrd = await mkOrder({}, '0911000062', 3);
    await complete(unvOrd.data.order.orderCode);
    const tok62 = await verifyPhone('0911000062');
    const bal62 = await post('/api/loyalty/balance', { shopId: v44Shop, customerPhone: '0911000062' }, { 'x-phone-token': tok62 });
    const spend62 = await mkOrder({ redeemPoints: 5, phoneToken: tok62 }, '0911000062');
    assert(bal62.data.balance === 0 && bal62.data.pendingPoints === 30 && spend62.data.code === 'LOYALTY_INSUFFICIENT_POINTS', '129. Points earned on an order placed without OTP stay pending: verifying the phone later does not make them spendable');

    otpMod.setNow(() => fakeNow);
    fakeNow = Date.now() + 2 * 3600 * 1000;
    const sA = await post('/api/otp/request', { phone: '0911000064' });
    fakeNow += 61000;
    const sB = await post('/api/otp/request', { phone: '0911000064' });
    const useOld = await post('/api/otp/verify', { phone: '0911000064', challengeId: sA.data.challengeId, code: sA.data.devCode });
    const useNew = await post('/api/otp/verify', { phone: '0911000064', challengeId: sB.data.challengeId, code: sB.data.devCode });
    await req('/api/admin/sms-config', { method: 'PUT', headers: admH, body: JSON.stringify({ provider: 'speedsms', apiKey: 'speedsms-secret-token-ABCD', enabled: true, dailyLimit: 1 }) });
    otpMod.setSmsFetcher(async () => ({ ok: true, json: async () => ({ status: 'success' }) }));
    const day0 = store.loadDb().meta.smsUsage;
    if (day0) day0.count = 0;
    const smsOtp = await post('/api/otp/request', { phone: '0911000065' });
    const smsTest = await post('/api/admin/sms-config/test', { phone: '0911000066' }, admH);
    otpMod.setSmsFetcher(null);
    otpMod.setNow(null);
    await req('/api/admin/sms-config', { method: 'PUT', headers: admH, body: JSON.stringify({ clearKey: true, enabled: false }) });
    assert(useOld.data.code === 'OTP_INVALID' && useNew.status === 200 && smsOtp.status === 200 && smsTest.status === 503 && smsTest.data.code === 'OTP_DAILY_LIMIT', '130. A new OTP invalidates the previous one; Admin test SMS shares the same daily SMS quota');

    {
    // ---------------- V4.6.2 (Swarm D/C review of 35f8b55) ----------------
    const ops = require('../server/ops');
    const weakReg = await post('/api/auth/register', { shopName: 'QA Weak', phone: '0905888130', password: '1988abc', lat: 15.66, lng: 108.41 });
    const strongReg = await post('/api/auth/register', { shopName: 'QA Strong 462', phone: '0905888131', password: 'StrongPass131', lat: 15.66, lng: 108.41 });
    assert(weakReg.status === 400 && weakReg.data.code === 'WEAK_PASSWORD' && strongReg.status === 201, '131. Shop passwords need at least 10 characters at registration');

    const t1 = { Authorization: 'Bearer ' + strongReg.data.token };
    const noCurrent = await req('/api/shops/me', { method: 'PATCH', headers: t1, body: JSON.stringify({ password: 'NewStrong-132' }) });
    const shortChange = await req('/api/shops/me', { method: 'PATCH', headers: t1, body: JSON.stringify({ password: 'short1', currentPassword: 'StrongPass131' }) });
    let sseEnded = false;
    const sseReq = require('http').get(base + '/api/notifications/stream', { headers: t1 }, (r) => { r.on('data', () => {}); r.on('end', () => { sseEnded = true; }); });
    await new Promise((r) => setTimeout(r, 150));
    const pwChange = await req('/api/shops/me', { method: 'PATCH', headers: t1, body: JSON.stringify({ password: 'NewStrong-132', currentPassword: 'StrongPass131' }) });
    await new Promise((r) => setTimeout(r, 150));
    sseReq.destroy();
    const oldTok = await req('/api/shops/me', { headers: t1 });
    const newTok = await req('/api/shops/me', { headers: { Authorization: 'Bearer ' + pwChange.data.token } });
    assert(noCurrent.data.code === 'CURRENT_PASSWORD_REQUIRED' && shortChange.data.code === 'WEAK_PASSWORD' && sseEnded && pwChange.status === 200 && typeof pwChange.data.token === 'string' && oldTok.status === 401 && oldTok.data.code === 'TOKEN_REVOKED' && newTok.status === 200, '132. Changing the password needs the current password, revokes every older token and closes open notification streams; the device that changed it gets a fresh one');

    const wrong = [];
    for (let k = 0; k < 5; k++) wrong.push((await post('/api/auth/login', { login: '0905888131', password: 'wrong-pass-' + k })).status);
    const lockedRight = await post('/api/auth/login', { login: '0905888131', password: 'NewStrong-132' });
    assert(wrong.every((st) => st === 401) && lockedRight.status === 429 && lockedRight.data.code === 'LOGIN_LOCKED', '133. Five wrong passwords lock that account\'s login for 15 minutes (even the right password is refused)');

    const unvBig = await post('/api/errands', { ...errBase, customerPhone: '0911000071', budget: 400000, items: [{ name: 'Gạo', quantity: 1 }] });
    const tok71 = await verifyPhone('0911000071');
    const verBig = await post('/api/errands', { ...errBase, customerPhone: '0911000071', budget: 400000, items: [{ name: 'Gạo', quantity: 1 }] }, { 'x-phone-token': tok71 });
    assert(unvBig.data.code === 'ERRAND_BUDGET_LIMIT' && unvBig.data.otpRequired === true && verBig.status === 201 && verBig.data.errand.goodsCap === 500000, '134. Đi chợ hộ without OTP is capped at 300.000đ; the same request with a verified phone gets the new-customer cap');

    const victim = { ...errBase, customerPhone: '0911000072', items: [{ name: 'Rau', quantity: 1 }] };
    const fake1 = await post('/api/errands', victim);
    const fake2 = await post('/api/errands', victim);
    const fake3 = await post('/api/errands', victim);
    const tok72 = await verifyPhone('0911000072');
    const owner = await post('/api/errands', victim, { 'x-phone-token': tok72 });
    assert(fake1.status === 201 && fake2.status === 201 && fake3.status === 429 && owner.status === 201 && owner.data.errand.phoneVerified === true, '135. Requests typed with someone else\'s number cannot use up the real owner\'s open-request quota');

    const dOrd = await mkOrder({}, '0911000073', 1);
    const dCode = dOrd.data.order.orderCode;
    const dTok = { 'x-tracking-token': dOrd.data.trackingToken };
    await setStatus(dCode, 'CONFIRMED');
    await setStatus(dCode, 'SHIPPING');
    const dNoTok = await post('/api/orders/' + dCode + '/dispute', { type: 'WRONG_ITEM', reason: 'Giao sai loại bia' });
    const dOpen = await post('/api/orders/' + dCode + '/dispute', { type: 'WRONG_ITEM', reason: 'Giao sai loại bia' }, dTok);
    const dTwice = await post('/api/orders/' + dCode + '/dispute', { type: 'OTHER', reason: 'Lần hai nữa' }, dTok);
    const dComplete = await setStatus(dCode, 'COMPLETED');
    const dList = await req('/api/admin/disputes', { headers: admH });
    const dRow = dList.data.disputes.find((x) => x.code === dCode);
    const dNoNote = await req('/api/admin/disputes/order/' + dRow.id, { method: 'PATCH', headers: admH, body: JSON.stringify({ resolution: 'REFUNDED', refundAmount: 50000, disputeId: dRow.dispute.id }) });
    const dUnpaid = await req('/api/admin/disputes/order/' + dRow.id, { method: 'PATCH', headers: admH, body: JSON.stringify({ resolution: 'REFUNDED', refundAmount: 10000, note: 'Hoàn', disputeId: dRow.dispute.id }) });
    const dTooMuch = await req('/api/admin/disputes/order/' + dRow.id, { method: 'PATCH', headers: admH, body: JSON.stringify({ resolution: 'REFUNDED', disputeId: dRow.dispute.id, receivedAmount: dOrd.data.order.totalAmount, paymentRef: 'FT-QA-1', refundAmount: dOrd.data.order.totalAmount + 1, paymentVerified: true, note: 'Hoàn' }) });
    const dResolve = await req('/api/admin/disputes/order/' + dRow.id, { method: 'PATCH', headers: admH, body: JSON.stringify({ disputeId: dRow.dispute.id, receivedAmount: dOrd.data.order.totalAmount, paymentRef: 'FT-QA-1', resolution: 'REFUNDED', refundAmount: 10000, paymentVerified: true, note: 'Shop hoàn 10.000đ cho khách' }) });
    const dComplete2 = await setStatus(dCode, 'COMPLETED');
    const dRecv = await post('/api/orders/' + dCode + '/confirm-received', {}, dTok);
    const dNotifs = store.loadDb().notifications.filter((n) => n.orderCode === dCode && /DISPUTE/.test(n.type));
    assert(dNoTok.status === 404 && dOpen.status === 201 && dTwice.data.code === 'DISPUTE_OPEN' && dComplete.status === 409 && dComplete.data.code === 'DISPUTE_OPEN' && dRow && dNoNote.data.code === 'DISPUTE_NOTE_REQUIRED' && dUnpaid.data.code === 'REFUND_PAYMENT_UNVERIFIED' && dTooMuch.data.code === 'REFUND_AMOUNT_INVALID' && dResolve.data.dispute.refundAmount === 10000 && dComplete2.status === 200 && dRecv.data.ok === true && dNotifs.length === 4, '136. Customer dispute (tracking token required) blocks completion until Admin records the outcome/refund; both sides are notified; customer can confirm receipt');

    const bk = await req('/api/admin/backups', { method: 'POST', headers: admH, body: '{}' });
    const bkList = await req('/api/admin/backups', { headers: admH });
    const bkPath = path.join(ops.backupDir(store.DB_PATH), bk.data.backup.file);
    const restoredPath = tempSqlitePath.replace(/\.sqlite$/, '-restored.sqlite');
    const rs = await ops.restoreDb(bkPath, restoredPath);
    const Database = require('better-sqlite3');
    const rdb = new Database(restoredPath, { readonly: true });
    const restoredShops = rdb.prepare('SELECT count(*) AS c FROM shops').get().c;
    rdb.close();
    fs.writeFileSync(bkPath + '.bad.sqlite', 'not a database');
    let badRejected = false;
    try { await ops.restoreDb(bkPath + '.bad.sqlite', restoredPath + '.x'); } catch (_) { badRejected = true; }
    assert(bk.status === 201 && bkList.data.backups.some((b) => b.file === bk.data.backup.file) && rs.ok && restoredShops === store.loadDb().shops.length && badRejected && !fs.existsSync(restoredPath + '.x'), '137. Online SQLite backup passes an integrity check and restores to an identical copy; a corrupt file is refused');

    const foreign = tempSqlitePath.replace(/\.sqlite$/, '-foreign.sqlite');
    const fdb = new Database(foreign);
    fdb.exec('CREATE TABLE x (a)');
    fdb.close();
    let schemaErr = '';
    try { await ops.restoreDb(foreign, restoredPath); } catch (err) { schemaErr = err.message; }
    const holdRestored = ops.acquireLock(restoredPath, 'qa-server');
    let lockErr = '';
    try { await ops.restoreDb(bkPath, restoredPath); } catch (err) { lockErr = err.message; }
    holdRestored();
    const rs2 = await ops.restoreDb(bkPath, restoredPath);
    assert(/BACKUP_SCHEMA_MISMATCH/.test(schemaErr) && /SERVER_RUNNING/.test(lockErr) && rs2.safety && fs.existsSync(rs2.safety) && ops.serverRunning(store.DB_PATH) === process.pid, '141. Restore refuses a non-app database and a running server, and saves the current database before replacing it');
    for (const f of fs.readdirSync(path.dirname(restoredPath)).filter((x) => x.startsWith(path.basename(restoredPath)) || x.startsWith(path.basename(foreign)))) fs.rmSync(path.join(path.dirname(restoredPath), f), { force: true });
    fs.rmSync(ops.backupDir(store.DB_PATH), { recursive: true, force: true });

    const tok81 = await verifyPhone('0911000081');
    const pOrd = await mkOrder({ phoneToken: tok81 }, '0911000081', 2);
    const pCode = pOrd.data.order.orderCode;
    const pTok = { 'x-tracking-token': pOrd.data.trackingToken };
    await complete(pCode);
    const balBefore = (await post('/api/loyalty/balance', { shopId: v44Shop, customerPhone: '0911000081' }, { 'x-phone-token': tok81 })).data.balance;
    const pRow = async () => (await req('/api/admin/disputes', { headers: admH })).data.disputes.find((x) => x.code === pCode);
    const resolveP = async (body) => { const row = await pRow(); return req('/api/admin/disputes/order/' + row.id, { method: 'PATCH', headers: admH, body: JSON.stringify({ ...body, disputeId: row.dispute.id }) }); };
    await post('/api/orders/' + pCode + '/dispute', { type: 'DAMAGED', reason: 'Bia móp hết cả thùng' }, pTok);
    const pFull = await resolveP({ resolution: 'REFUNDED', refundAmount: pOrd.data.order.totalAmount, note: 'Hoàn toàn bộ' });
    const balAfter = (await post('/api/loyalty/balance', { shopId: v44Shop, customerPhone: '0911000081' }, { 'x-phone-token': tok81 })).data.balance;
    await post('/api/orders/' + pCode + '/dispute', { type: 'OTHER', reason: 'Khiếu nại lần hai' }, pTok);
    const pAgain = await resolveP({ resolution: 'REFUNDED', refundAmount: 1000, note: 'Hoàn thêm' });
    await resolveP({ resolution: 'RESOLVED', note: 'Đã giải thích' });
    await post('/api/orders/' + pCode + '/dispute', { type: 'OTHER', reason: 'Khiếu nại lần ba' }, pTok);
    await resolveP({ resolution: 'REJECTED', note: 'Không có căn cứ' });
    const p4 = await post('/api/orders/' + pCode + '/dispute', { type: 'OTHER', reason: 'Khiếu nại lần bốn' }, pTok);
    const pDb = store.loadDb().orders.find((o) => o.orderCode === pCode);
    assert(balBefore > 0 && pFull.data.dispute.pointsReversed === balBefore && balAfter === 0 && pAgain.data.code === 'REFUND_AMOUNT_INVALID' && p4.data.code === 'DISPUTE_LIMIT' && pDb.disputeHistory.length === 2 && pDb.refunds.length === 1 && pDb.refundedAmount === pOrd.data.order.totalAmount, '142. Refund is capped at the amount paid (no double refund), takes back the points the order earned, and every dispute is kept in history (max 3)');

    const qOrd = await mkOrder({ paymentMethod: 'VIETQR_NOW' }, '0911000082', 1);
    const tdOrd = await mkOrder({ paymentMethod: 'TRANSFER_ON_DELIVERY' }, '0911000085', 1);
    const tdDisp = await post('/api/orders/' + tdOrd.data.order.orderCode + '/dispute', { type: 'PAYMENT', reason: 'Chưa giao mà đã khiếu nại thanh toán' }, { 'x-tracking-token': tdOrd.data.trackingToken });
    const cOrd = await mkOrder({}, '0911000083', 1);
    const qDisp = await post('/api/orders/' + qOrd.data.order.orderCode + '/dispute', { type: 'PAYMENT', reason: 'Đã chuyển khoản nhưng shop chưa xác nhận' }, { 'x-tracking-token': qOrd.data.trackingToken });
    const cDisp = await post('/api/orders/' + cOrd.data.order.orderCode + '/dispute', { type: 'PAYMENT', reason: 'Thử khiếu nại COD chưa xác nhận' }, { 'x-tracking-token': cOrd.data.trackingToken });
    assert(qDisp.status === 201 && cDisp.data.code === 'INVALID_STATE' && tdDisp.data.code === 'INVALID_STATE', '143. A customer who already paid by VietQR can raise a PAYMENT dispute before the shop confirms; COD and pay-on-delivery orders cannot');

    const admTok = adm.data.token.split('.')[1];
    const admPayload = JSON.parse(Buffer.from(admTok, 'base64url').toString('utf8'));
    const legacy = await post('/api/auth/login', { login: '0905822022', password: '123456' });
    const ghost1 = await post('/api/auth/login', { login: '0905999999', password: 'whatever-123' });
    const tooHigh = await req('/api/shops/me/errand-settings', { method: 'PUT', headers: v44H, body: JSON.stringify({ unverifiedMaxValue: 5000000 }) });
    const feeErr = await post('/api/errands', { ...errBase, customerPhone: '0911000091', items: [{ name: 'Gạo', quantity: 1 }] });
    const feeQuote = await req('/api/shops/me/errands/' + feeErr.data.errand.id + '/quote', { method: 'PATCH', headers: v44H, body: JSON.stringify({ lines: [{ unitPrice: 100000 }], serviceFee: 50000, shippingFee: 100000 }) });
    const keepDir = path.join(path.dirname(tempSqlitePath), 'keep-' + process.pid);
    await ops.backupDb(store.DB_PATH, keepDir, 'abc');
    await new Promise((r) => setTimeout(r, 5));
    await ops.backupDb(store.DB_PATH, keepDir, 'abc');
    const kept = ops.listBackups(keepDir).length;
    fs.rmSync(keepDir, { recursive: true, force: true });
    const pwAudit = store.loadDb().auditLogs.some((a) => a.action === 'PASSWORD_CHANGED' && a.shopId === strongReg.data.shop.id);
    assert(admPayload.exp - admPayload.iat <= 12 * 3600 * 1000 && legacy.status === 200 && legacy.data.mustChangePassword === true && ghost1.status === 401 && tooHigh.data.code === 'INVALID_ERRAND_SETTINGS' && feeQuote.data.code === 'ERRAND_FEES_OVER_LIMIT' && kept === 2 && pwAudit, '144. Admin token lasts 12h; legacy short passwords are flagged for a forced change; unverified errand ceiling and fee cap are platform-enforced; a bad BACKUP_KEEP never deletes backups; password changes are audited');

    let trustAllRefused = false;
    try { ops.parseTrustProxy('true'); } catch (_) { trustAllRefused = true; }
    assert(ops.parseTrustProxy(undefined) === false && ops.parseTrustProxy('1') === 1 && trustAllRefused && JSON.stringify(ops.parseTrustProxy('loopback, 10.0.0.0/8')) === '["loopback","10.0.0.0/8"]', '138. TRUST_PROXY: off by default (direct clients), hop count or subnet list behind nginx/Cloudflare; "true" (trust everyone) is refused');

    aiReply = { ok: true, json: async () => ({ choices: [{ message: { content: 'Shop gần nhất có bia Tiger.' } }], usage: { prompt_tokens: 5000000, completion_tokens: 10 } }) };
    const over = await chat();
    const overEntry = lastLedger();
    const callsHalt = aiCalls;
    const halted = await chat();
    const callsAfterHalt = aiCalls;
    const haltSummary = (await req('/api/admin/ai-config', { headers: admH })).data.budget;
    aiReply = { ok: true, json: async () => ({ choices: [{ message: { content: 'Shop gần nhất có bia Tiger.' } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }) };
    await putAi({ dailyBudgetUsd: 100, monthlyBudgetUsd: 100 });
    const stillHalted = await chat();
    await putAi({ resumeBudget: true });
    const resumed = await chat();
    const gm = ai.geminiGeneration('gemini-2.5-flash');
    assert(overEntry.status === 'OVER_RESERVE' && halted.data.mode !== 'ai' && halted.data.note === 'AI_BUDGET_HALTED' && callsAfterHalt === callsHalt && haltSummary && haltSummary.halted && stillHalted.data.note === 'AI_BUDGET_HALTED' && resumed.data.mode === 'ai' && gm.thinkingConfig.thinkingBudget === 0 && ai.geminiGeneration('gemini-1.5-flash').thinkingConfig === undefined, '139. Real usage above the reservation stops paid AI immediately until Admin explicitly resumes it (a normal save does not); Gemini thinking is capped explicitly');

    const susErr = await post('/api/errands', { ...errBase, customerPhone: '0911000074', items: [{ name: 'Gạo ST25', quantity: 1 }] });
    const sId = susErr.data.errand.id;
    const sq = await req('/api/shops/me/errands/' + sId + '/quote', { method: 'PATCH', headers: v44H, body: JSON.stringify({ lines: [{ unitPrice: 100000 }], shippingFee: 15000 }) });
    await post('/api/errands/' + susErr.data.errand.code + '/accept', { quoteVersion: sq.data.errand.quoteVersion }, { 'x-tracking-token': susErr.data.trackingToken });
    await req('/api/shops/me/errands/' + sId + '/status', { method: 'PATCH', headers: v44H, body: JSON.stringify({ status: 'BUYING' }) });
    const susPromise = req('/api/shops/me/errands/' + sId + '/receipt', { method: 'PATCH', headers: v44H, body: JSON.stringify({ actualAmounts: [90000], receiptImage: 'data:image/png;base64,' + bigPng.toString('base64') }) });
    await new Promise((r) => setTimeout(r, 30));
    const susAdm = await req('/api/admin/shops/' + v44Shop + '/verification', { method: 'PATCH', headers: admH, body: JSON.stringify({ verificationStatus: 'suspended', reason: 'QA V4.6.2' }) });
    const susReceipt = await susPromise;
    await req('/api/admin/shops/' + v44Shop + '/verification', { method: 'PATCH', headers: admH, body: JSON.stringify({ verificationStatus: 'approved' }) });
    const susAfter = store.loadDb().errands.find((x) => x.id === sId);
    assert(susAdm.status === 200 && susReceipt.status === 403 && susReceipt.data.code === 'SHOP_SUSPENDED' && !susAfter.receiptImage, '140. Shop suspended while the receipt photo was processed: nothing is written (403)');

    // V4.6.4
    const tok84 = await verifyPhone('0911000084');
    const rOrd = await mkOrder({ phoneToken: tok84 }, '0911000084', 2);
    const rCode = rOrd.data.order.orderCode;
    const rTok = { 'x-tracking-token': rOrd.data.trackingToken };
    await setStatus(rCode, 'CONFIRMED');
    await setStatus(rCode, 'SHIPPING');
    await post('/api/orders/' + rCode + '/dispute', { type: 'DAMAGED', reason: 'Một nửa số bia bị móp' }, rTok);
    const rRow = (await req('/api/admin/disputes', { headers: admH })).data.disputes.find((x) => x.code === rCode);
    const rWrongId = await req('/api/admin/disputes/order/' + rRow.id, { method: 'PATCH', headers: admH, body: JSON.stringify({ resolution: 'RESOLVED', note: 'Xử lý nhầm', disputeId: 'dsp_old' }) });
    const confirmDuring = await post('/api/orders/' + rCode + '/confirm-received', {}, rTok);
    const half = Math.floor(rOrd.data.order.totalAmount / 2);
    const rRefund = await req('/api/admin/disputes/order/' + rRow.id, { method: 'PATCH', headers: admH, body: JSON.stringify({ resolution: 'REFUNDED', refundAmount: half, paymentVerified: true, receivedAmount: rOrd.data.order.totalAmount, paymentRef: 'FT-QA-2', note: 'Hoàn một nửa', disputeId: rRow.dispute.id }) });
    await setStatus(rCode, 'COMPLETED');
    const rDb = store.loadDb().orders.find((o) => o.orderCode === rCode);
    const expectPts = Math.floor((rDb.pointsToEarn * (rDb.totalAmount - half)) / rDb.totalAmount);
    const verifiedAudit = store.loadDb().auditLogs.some((a) => a.action === 'REFUND_PAYMENT_VERIFIED_BY_ADMIN' && String(a.detail).includes(rCode));
    assert(rWrongId.data.code === 'DISPUTE_CHANGED' && confirmDuring.data.code === 'DISPUTE_OPEN' && rRefund.status === 200 && rDb.pointsToEarn > 0 && rDb.pointsEarned === expectPts && expectPts < rDb.pointsToEarn && verifiedAudit, '145. Admin must act on the current disputeId; no receipt confirmation during a dispute; money refunded before completion reduces the points earned; Admin-verified payment is audited');

    const eDisp = await post('/api/errands/' + susErr.data.errand.code + '/dispute', { type: 'OTHER', reason: 'Shop mua chậm quá lâu' }, { 'x-tracking-token': susErr.data.trackingToken });
    const eRequote = await req('/api/shops/me/errands/' + sId + '/quote', { method: 'PATCH', headers: v44H, body: JSON.stringify({ lines: [{ unitPrice: 90000 }], shippingFee: 15000 }) });
    const eReceipt = await req('/api/shops/me/errands/' + sId + '/receipt', { method: 'PATCH', headers: v44H, body: JSON.stringify({ actualAmounts: [90000], receiptImage: 'data:image/png;base64,' + bigPng.toString('base64') }) });
    assert(eDisp.status === 201 && eRequote.data.code === 'DISPUTE_OPEN' && eReceipt.data.code === 'DISPUTE_OPEN', '146. While an errand dispute is open the shop cannot change the evidence (re-quote or receipt)');

    const phoneNoPw = await req('/api/shops/me', { method: 'PUT', headers: v44H, body: JSON.stringify({ phone: '0905888199' }) });
    const emailNoPw = await req('/api/shops/me', { method: 'PUT', headers: v44H, body: JSON.stringify({ email: 'doi-email@example.com' }) });
    assert(phoneNoPw.data.code === 'CURRENT_PASSWORD_REQUIRED' && emailNoPw.data.code === 'CURRENT_PASSWORD_REQUIRED', '147. Changing the login phone or email needs the current password');

    let lockRefused = false;
    try {
      ops.writeServerLock(store.DB_PATH);
    } catch (err) {
      lockRefused = /SERVER_RUNNING/.test(err.message);
    }
    const migrated = store.loadDb().meta.migrations && store.loadDb().meta.migrations.v464TokenReset;
    assert(lockRefused && fs.existsSync(ops.lockPath(store.DB_PATH)) && migrated, '148. A second server/restore on the same database is refused by the exclusive lock; pre-V4.6.4 shop tokens were revoked once');

    // V4.6.5
    const staleDb = path.join(path.dirname(tempSqlitePath), 'stale-' + process.pid + '.sqlite');
    fs.writeFileSync(ops.lockPath(staleDb), '999999:server');
    const relStale = ops.acquireLock(staleDb, 'qa');
    const tookOver = fs.readFileSync(ops.lockPath(staleDb), 'utf8') === process.pid + ':qa';
    let secondRefused = false;
    try {
      ops.acquireLock(staleDb, 'qa2');
    } catch (err) {
      secondRefused = /SERVER_RUNNING/.test(err.message);
    }
    relStale();
    const released = !fs.existsSync(ops.lockPath(staleDb));
    const leftovers = fs.readdirSync(path.dirname(tempSqlitePath)).filter((f) => f.startsWith('stale-' + process.pid + '.sqlite.lock.') && !f.endsWith('.lock.sqlite'));
    assert(tookOver && secondRefused && released && leftovers.length === 0, '149. A lock left by a dead process does not block (the OS lock died with it), a live lock is never stolen, and no temp lock files are left behind');

    const qRow = (await req('/api/admin/disputes', { headers: admH })).data.disputes.find((x) => x.code === qOrd.data.order.orderCode);
    const noRef = await req('/api/admin/disputes/order/' + qRow.id, { method: 'PATCH', headers: admH, body: JSON.stringify({ disputeId: qRow.dispute.id, resolution: 'REFUNDED', refundAmount: 1000, paymentVerified: true, receivedAmount: 5000, note: 'Hoàn' }) });
    const overReceived = await req('/api/admin/disputes/order/' + qRow.id, { method: 'PATCH', headers: admH, body: JSON.stringify({ disputeId: qRow.dispute.id, resolution: 'REFUNDED', refundAmount: 6000, paymentVerified: true, receivedAmount: 5000, paymentRef: 'FT-QA-3', note: 'Hoàn' }) });
    const okReceived = await req('/api/admin/disputes/order/' + qRow.id, { method: 'PATCH', headers: admH, body: JSON.stringify({ disputeId: qRow.dispute.id, resolution: 'REFUNDED', refundAmount: 5000, paymentVerified: true, receivedAmount: 5000, paymentRef: 'FT-QA-3', note: 'Hoàn đủ số đã chuyển' }) });
    const qDb = store.loadDb().orders.find((o) => o.orderCode === qOrd.data.order.orderCode);
    assert(noRef.data.code === 'REFUND_RECEIPT_REQUIRED' && overReceived.data.code === 'REFUND_AMOUNT_INVALID' && okReceived.status === 200 && qDb.refundedAmount === 5000 && qDb.refunds[0].paymentRef === 'FT-QA-3', '150. A refund on an unconfirmed payment needs the received amount + bank reference and cannot exceed what was actually received');

    const nErr = await post('/api/errands', { ...errBase, customerPhone: '0911000086', items: [{ name: 'Đường', quantity: 1 }] });
    const nq = await req('/api/shops/me/errands/' + nErr.data.errand.id + '/quote', { method: 'PATCH', headers: v44H, body: JSON.stringify({ lines: [{ unitPrice: 50000 }], shippingFee: 15000 }) });
    await post('/api/errands/' + nErr.data.errand.code + '/accept', { quoteVersion: nq.data.errand.quoteVersion }, { 'x-tracking-token': nErr.data.trackingToken });
    await req('/api/shops/me/errands/' + nErr.data.errand.id + '/status', { method: 'PATCH', headers: v44H, body: JSON.stringify({ status: 'BUYING' }) });
    const noPhoto = await req('/api/shops/me/errands/' + nErr.data.errand.id + '/receipt', { method: 'PATCH', headers: v44H, body: JSON.stringify({ actualAmounts: [45000] }) });
    assert(noPhoto.data.code === 'ERRAND_RECEIPT_IMAGE_REQUIRED', '151. Actual amounts are only accepted together with a new receipt photo');

    const epDir = path.join(path.dirname(tempSqlitePath), 'ep-' + process.pid);
    const epBk = await ops.backupDb(store.DB_PATH, epDir, 3);
    const epDb = path.join(epDir, 'restored.sqlite');
    const ep1 = ops.readTokenEpoch(epDb);
    await ops.restoreDb(epBk.path, epDb);
    const ep2 = ops.readTokenEpoch(epDb);
    const forged = require('../server/utils/auth').verifyToken(adm.data.token.replace(/^vp\.[^.]+/, 'vp.' + Buffer.from(JSON.stringify({ ...admPayload, ep: 'old' })).toString('base64url')), 'x');
    fs.rmSync(epDir, { recursive: true, force: true });
    assert(ep1 && ep2 && ep1 !== ep2 && !forged && admPayload.ep, '152. Every restore issues a new token epoch, so tokens from before the restore no longer work');

    const gDisp = await post('/api/errands/' + nErr.data.errand.code + '/dispute', { type: 'OTHER', reason: 'Shop mua sai loại đường' }, { 'x-tracking-token': nErr.data.trackingToken });
    const gStatus = await req('/api/shops/me/errands/' + nErr.data.errand.id + '/status', { method: 'PATCH', headers: v44H, body: JSON.stringify({ status: 'DELIVERING' }) });
    const gCancel = await post('/api/errands/' + nErr.data.errand.code + '/cancel', { reason: 'Thôi không mua nữa' }, { 'x-tracking-token': nErr.data.trackingToken });
    assert(gDisp.status === 201 && gStatus.data.code === 'DISPUTE_OPEN' && gCancel.data.code === 'DISPUTE_OPEN', '153. An open dispute freezes every status/payment change of the request (shop status, customer cancel)');

    const xErr = await post('/api/errands', { ...errBase, customerPhone: '0911000087', items: [{ name: 'Muối', quantity: 1 }] });
    process.env.ERRAND_SHOP_UNVERIFIED_OPEN_MAX = '1';
    const xQuote = await req('/api/shops/me/errands/' + xErr.data.errand.id + '/quote', { method: 'PATCH', headers: v44H, body: JSON.stringify({ lines: [{ unitPrice: 10000 }], shippingFee: 5000 }) });
    delete process.env.ERRAND_SHOP_UNVERIFIED_OPEN_MAX;
    const uOrd = await mkOrder({}, '0911000088', 2);
    const uCode = uOrd.data.order.orderCode;
    await complete(uCode);
    const uEarned = store.loadDb().orders.find((o) => o.orderCode === uCode).pointsEarned;
    await post('/api/orders/' + uCode + '/dispute', { type: 'DAMAGED', reason: 'Hàng vỡ hết khi nhận' }, { 'x-tracking-token': uOrd.data.trackingToken });
    const uRow = (await req('/api/admin/disputes', { headers: admH })).data.disputes.find((x) => x.code === uCode);
    const uRes = await req('/api/admin/disputes/order/' + uRow.id, { method: 'PATCH', headers: admH, body: JSON.stringify({ disputeId: uRow.dispute.id, resolution: 'REFUNDED', refundAmount: uOrd.data.order.totalAmount, note: 'Hoàn toàn bộ' }) });
    assert(xQuote.data.code === 'ERRAND_SHOP_EXPOSURE' && uEarned > 0 && uRes.data.dispute && uRes.data.dispute.pointsReversed === uEarned, '154. A shop\'s total open exposure to unverified phones is capped; a refund also reverses pending (unverified) points');

    // V4.6.6
    const { spawn } = require('child_process');
    const raceDb = path.join(path.dirname(tempSqlitePath), 'race-' + process.pid + '.sqlite');
    const racer = () => new Promise((resolve) => {
      const code = `const o=require(${JSON.stringify(path.join(__dirname, '..', 'server', 'ops.js'))});try{o.acquireLock(${JSON.stringify(raceDb)},'racer');console.log('OK');setTimeout(()=>process.exit(0),1500)}catch(e){console.log(/SERVER_RUNNING/.test(e.message)?'BUSY':'ERR '+e.message);process.exit(0)}`;
      const c = spawn(process.execPath, ['-e', code]);
      let out = '';
      c.stdout.on('data', (d) => (out += d));
      c.on('close', () => resolve(out.trim()));
    });
    const raceOut = await Promise.all([racer(), racer(), racer(), racer(), racer(), racer()]);
    const afterRace = await racer();
    for (const f of fs.readdirSync(path.dirname(raceDb)).filter((x) => x.startsWith(path.basename(raceDb)))) fs.rmSync(path.join(path.dirname(raceDb), f), { force: true });
    assert(raceOut.filter((x) => x === 'OK').length === 1 && raceOut.filter((x) => x === 'BUSY').length === 5 && afterRace === 'OK', '155. Six processes racing for the database lock: exactly one wins; once it exits (lock freed by the OS) the next one gets it');

    const lc = nErr.data.errand.code.toLowerCase();
    const upStatus = await req('/API/SHOPS/ME/ERRANDS/' + nErr.data.errand.id + '/STATUS/', { method: 'PATCH', headers: v44H, body: JSON.stringify({ status: 'DELIVERING' }) });
    const lcCancel = await post('/api/errands/' + lc + '/cancel/', { reason: 'Hủy bằng mã chữ thường' }, { 'x-tracking-token': nErr.data.trackingToken });
    const gOrd = await mkOrder({ paymentMethod: 'VIETQR_NOW' }, '0911000089', 1);
    const gCode = gOrd.data.order.orderCode;
    await post('/api/orders/' + gCode + '/dispute', { type: 'PAYMENT', reason: 'Đã chuyển khoản mà chưa thấy xác nhận' }, { 'x-tracking-token': gOrd.data.trackingToken });
    const gUpper = await req('/API/ORDERS/' + gCode.toLowerCase() + '/status/', { method: 'PATCH', headers: v44H, body: JSON.stringify({ status: 'CONFIRMED' }) });
    const gTransfer = await post('/api/orders/' + gCode.toLowerCase() + '/confirm-transfer', {}, { 'x-tracking-token': gOrd.data.trackingToken });
    assert([upStatus, lcCancel, gUpper, gTransfer].every((r) => r.data.code === 'DISPUTE_OPEN'), '156. The dispute freeze cannot be bypassed with upper-case paths, a trailing slash or a lower-case order code');

    const gRow = (await req('/api/admin/disputes', { headers: admH })).data.disputes.find((x) => x.code === gCode);
    const gBefore = JSON.stringify(store.loadDb().orders.find((o) => o.orderCode === gCode));
    const gBad = await req('/api/admin/disputes/order/' + gRow.id, { method: 'PATCH', headers: admH, body: JSON.stringify({ disputeId: gRow.dispute.id, resolution: 'REFUNDED', refundAmount: 999999999, paymentVerified: true, receivedAmount: 1000, paymentRef: 'FT-QA-9', note: 'Sai số tiền' }) });
    const gAfter = JSON.stringify(store.loadDb().orders.find((o) => o.orderCode === gCode));
    const gReuse = await req('/api/admin/disputes/order/' + gRow.id, { method: 'PATCH', headers: admH, body: JSON.stringify({ disputeId: gRow.dispute.id, resolution: 'REFUNDED', refundAmount: 1000, paymentVerified: true, receivedAmount: 1000, paymentRef: 'ft-qa-3', note: 'Dùng lại mã GD' }) });
    assert(gBad.data.code === 'REFUND_AMOUNT_INVALID' && gBefore === gAfter && gReuse.data.code === 'PAYMENT_REF_USED', '157. A rejected refund changes nothing; one bank transaction reference cannot prove payment for two orders');

    const yErr = await post('/api/errands', { ...errBase, customerPhone: '0911000090', items: [{ name: 'Nước mắm', quantity: 1 }] });
    const yq = await req('/api/shops/me/errands/' + yErr.data.errand.id + '/quote', { method: 'PATCH', headers: v44H, body: JSON.stringify({ lines: [{ unitPrice: 40000 }], shippingFee: 10000 }) });
    await post('/api/errands/' + yErr.data.errand.code + '/accept', { quoteVersion: yq.data.errand.quoteVersion }, { 'x-tracking-token': yErr.data.trackingToken });
    await req('/api/shops/me/errands/' + yErr.data.errand.id + '/status', { method: 'PATCH', headers: v44H, body: JSON.stringify({ status: 'BUYING' }) });
    const photo = 'data:image/png;base64,' + bigPng.toString('base64');
    const y1 = await req('/api/shops/me/errands/' + yErr.data.errand.id + '/receipt', { method: 'PATCH', headers: v44H, body: JSON.stringify({ actualAmounts: [38000], receiptImage: photo }) });
    const y2 = await req('/api/shops/me/errands/' + yErr.data.errand.id + '/receipt', { method: 'PATCH', headers: v44H, body: JSON.stringify({ actualAmounts: [40000], receiptImage: photo }) });
    assert(y1.status === 200 && y2.data.code === 'ERRAND_RECEIPT_REUSED', '158. The same receipt photo cannot back different amounts (or another request)');

    const zOrd = await mkOrder({}, '0911000092', 2);
    await complete(zOrd.data.order.orderCode);
    await post('/api/orders/' + zOrd.data.order.orderCode + '/dispute', { type: 'DAMAGED', reason: 'Hàng bể hết khi nhận' }, { 'x-tracking-token': zOrd.data.trackingToken });
    const zRow = (await req('/api/admin/disputes', { headers: admH })).data.disputes.find((x) => x.code === zOrd.data.order.orderCode);
    await req('/api/admin/disputes/order/' + zRow.id, { method: 'PATCH', headers: admH, body: JSON.stringify({ disputeId: zRow.dispute.id, resolution: 'REFUNDED', refundAmount: zOrd.data.order.totalAmount, note: 'Hoàn toàn bộ' }) });
    const promo = require('../server/promo');
    const zAvail = promo.pointsBalance(store.loadDb(), v44Shop, '0911000092');
    await req('/api/admin/shops/' + v44Shop + '/verification', { method: 'PATCH', headers: admH, body: JSON.stringify({ verificationStatus: 'suspended', reason: 'QA V4.6.6' }) });
    const susOrders = await req('/api/shops/me/orders', { headers: v44H });
    const susMe = await req('/api/shops/me', { headers: v44H });
    await req('/api/admin/shops/' + v44Shop + '/verification', { method: 'PATCH', headers: admH, body: JSON.stringify({ verificationStatus: 'approved' }) });
    assert(zAvail === 0 && susOrders.data.code === 'SHOP_SUSPENDED' && susMe.status === 200, '159. Reversing pending points never makes the spendable balance negative; a suspended shop only sees its profile (no customer order data)');

    // V4.6.7
    const raceImg = 'data:image/png;base64,' + (await sharp({ create: { width: 2000, height: 2000, channels: 3, background: '#eeeeee' } }).png().toBuffer()).toString('base64');
    const buyingErrand = async (phone) => {
      const x = await post('/api/errands', { ...errBase, customerPhone: phone, items: [{ name: 'Muối', quantity: 1 }] });
      const q = await req('/api/shops/me/errands/' + x.data.errand.id + '/quote', { method: 'PATCH', headers: v44H, body: JSON.stringify({ lines: [{ unitPrice: 20000 }], shippingFee: 10000 }) });
      await post('/api/errands/' + x.data.errand.code + '/accept', { quoteVersion: q.data.errand.quoteVersion }, { 'x-tracking-token': x.data.trackingToken });
      await req('/api/shops/me/errands/' + x.data.errand.id + '/status', { method: 'PATCH', headers: v44H, body: JSON.stringify({ status: 'BUYING' }) });
      return x.data.errand.id;
    };
    const ra = await buyingErrand('0911000093');
    const rb = await buyingErrand('0911000094');
    const twin = await Promise.all([ra, rb].map((id) => req('/api/shops/me/errands/' + id + '/receipt', { method: 'PATCH', headers: v44H, body: JSON.stringify({ actualAmounts: [20000], receiptImage: raceImg }) })));
    assert(twin.filter((r) => r.status === 200).length === 1 && twin.filter((r) => r.data.code === 'ERRAND_RECEIPT_REUSED').length === 1, '160. Two parallel uploads of the same receipt photo: exactly one is accepted');

    const tOrd = await mkOrder({ paymentMethod: 'TRANSFER_ON_DELIVERY' }, '0911000095', 1);
    const tCode = tOrd.data.order.orderCode;
    await setStatus(tCode, 'CONFIRMED');
    await setStatus(tCode, 'SHIPPING');
    await req('/api/orders/' + tCode + '/status', { method: 'PATCH', headers: v44H, body: JSON.stringify({ status: 'COMPLETED', paymentStatus: 'PAID', receivedAmount: tOrd.data.order.totalAmount, paymentRef: 'FT-T161' }) });
    const tPaid = store.loadDb().orders.find((o) => o.orderCode === tCode).paymentStatus === 'PAID';
    await post('/api/orders/' + tCode + '/dispute', { type: 'DAMAGED', reason: 'Hàng hỏng khi nhận' }, { 'x-tracking-token': tOrd.data.trackingToken });
    const tRow = (await req('/api/admin/disputes', { headers: admH })).data.disputes.find((x) => x.code === tCode);
    const tNoRef = await req('/api/admin/disputes/order/' + tRow.id, { method: 'PATCH', headers: admH, body: JSON.stringify({ disputeId: tRow.dispute.id, resolution: 'REFUNDED', refundAmount: 1000, note: 'Hoàn một phần' }) });
    const anonStatus = await req('/api/orders/' + tCode + '/status', { method: 'PATCH', body: JSON.stringify({ status: 'CANCELLED' }) });
    assert(tPaid && tRow.needsReconciliation === true && tNoRef.data.code === 'REFUND_RECEIPT_REQUIRED' && anonStatus.status === 401, '161. A transfer marked PAID still needs the bank statement amount + reference before a refund; dispute state is not revealed before authentication');

    // V4.6.8
    const mOrd = await mkOrder({ paymentMethod: 'VIETQR_NOW' }, '0911000096', 1);
    const mCode = mOrd.data.order.orderCode;
    const mId = mOrd.data.order.id;
    const mTotal = mOrd.data.order.totalAmount;
    const mHalf = Math.floor(mTotal / 2);
    const brUrl = '/api/admin/payments/order/' + mId + '/bank-receipts';
    const r1 = await post(brUrl, { amount: mHalf, paymentRef: 'ft multi 1' }, admH);
    const r2 = await post(brUrl, { amount: mTotal - mHalf + 20000, paymentRef: 'FT-MULTI-2' }, admH);
    const rDup = await post(brUrl, { amount: 1000, paymentRef: 'FTMULTI1' }, admH);
    const rHomo = await post(brUrl, { amount: 1000, paymentRef: 'FT\u2010MULTI\u20103' }, admH);
    const rHuge = await post(brUrl, { amount: mTotal * 2, paymentRef: 'FT-MULTI-4' }, admH);
    await post('/api/orders/' + mCode + '/dispute', { type: 'PAYMENT', reason: 'Chuyển hai lần, bị thừa tiền' }, { 'x-tracking-token': mOrd.data.trackingToken });
    const mRow = (await req('/api/admin/disputes', { headers: admH })).data.disputes.find((x) => x.code === mCode);
    const mRefund = await req('/api/admin/disputes/order/' + mRow.id, { method: 'PATCH', headers: admH, body: JSON.stringify({ disputeId: mRow.dispute.id, resolution: 'REFUNDED', refundAmount: mTotal + 20000, paymentVerified: true, note: 'Hoàn toàn bộ gồm phần chuyển thừa' }) });
    const mView = await req('/api/orders/' + mCode, { headers: { 'x-tracking-token': mOrd.data.trackingToken } });
    assert(r1.status === 201 && r2.data.receivedTotal === mTotal + 20000 && rDup.data.code === 'PAYMENT_REF_USED' && rHomo.data.code === 'PAYMENT_REF_INVALID' && rHuge.data.code === 'RECEIPT_TOTAL_TOO_HIGH' && mRefund.status === 200 && mView.status === 200 && !/FTMULTI|FT-MULTI|bankReceipts|verifiedReceivedAmount|paymentRef/.test(JSON.stringify(mView.data)), '162. Several transfers and overpayment are summed per order and refundable; refs are canonical, unique and ASCII-only; customers never see them');

    const scratch = { meta: {} };
    ai.settleBudget(scratch, { inputPricePerM: 1, outputPricePerM: 1 }, 'no-such-reservation', { input: 10, output: 10 });
    const anonTransfer = await post('/api/orders/' + tCode + '/confirm-transfer', {});
    await req('/api/admin/shops/' + v44Shop + '/verification', { method: 'PATCH', headers: admH, body: JSON.stringify({ verificationStatus: 'suspended', reason: 'QA V4.6.8' }) });
    const susLogin = await post('/api/auth/login', { login: '0905777044', password: 'Matkhau-v44shop' });
    const susAuthMe = await req('/api/auth/me', { headers: v44H });
    await req('/api/admin/shops/' + v44Shop + '/verification', { method: 'PATCH', headers: admH, body: JSON.stringify({ verificationStatus: 'approved' }) });
    const minimal = (x) => x && !x.products && !x.bankAccountNo && !x.phone;
    assert(scratch.meta.aiBudget.halted && scratch.meta.aiBudget.halted.reason === 'UNKNOWN_RESERVATION' && anonTransfer.data.code === 'ORDER_NOT_FOUND' && (susLogin.status === 403 || minimal(susLogin.data.shop)) && minimal(susAuthMe.data.shop), '163. Unknown AI reservation halts paid AI; dispute state hidden before auth; a suspended shop only gets a minimal profile from login and /api/auth/me');

    }
    {
      const o = await mkOrder({ paymentMethod: 'VIETQR_NOW' }, '0911000097', 1);
      const code = o.data.order.orderCode;
      const total = o.data.order.totalAmount;
      const url = '/api/orders/' + code + '/status';
      const pay = (b) => req(url, { method: 'PATCH', headers: v44H, body: JSON.stringify({ paymentStatus: 'PAID', ...b }) });
      const p0 = await pay({});
      const p1 = await pay({ receivedAmount: total - 1000, paymentRef: 'FT164A' });
      const p2 = await pay({ receipts: [{ amount: total - 1000, paymentRef: 'ft 164a' }, { amount: 1000, paymentRef: 'FT164B' }] });
      const brUrl = '/api/admin/payments/order/' + o.data.order.id + '/bank-receipts';
      const cBad = await post(brUrl, { amount: 999, paymentRef: 'ft164b' }, admH);
      const cOk = await post(brUrl, { amount: 1000, paymentRef: 'ft164b' }, admH);
      const over = await post(brUrl, { amount: total * 3, paymentRef: 'FT164C', allowOverCap: true }, admH);
      const overOk = await post(brUrl, { amount: total * 3, paymentRef: 'FT164C', allowOverCap: true, note: 'Khách chuyển nhầm, đã gọi xác nhận' }, admH);
      const cfg = { inputPricePerM: 1, outputPricePerM: 1, dailyBudgetUsd: 1, monthlyBudgetUsd: 1 };
      const sc = { meta: {} };
      const rv = ai.reserveBudget(sc, cfg, 10);
      ai.settleBudget(sc, cfg, rv.id, { input: 5, output: 1, cached: 9 });
      const sc2 = { meta: {} };
      const rv2 = ai.reserveBudget(sc2, cfg, 10);
      ai.settleBudget(sc2, cfg, rv2.id, { input: '5', output: 1 });
      assert(
        p0.data.code === 'PAYMENT_RECEIPT_REQUIRED' && p1.data.code === 'PAYMENT_SHORT' && p2.status === 200 &&
          store.loadDb().orders.find((x) => x.orderCode === code).paymentStatus === 'PAID' &&
          cBad.data.code === 'PAYMENT_REF_USED' && cOk.status === 201 && cOk.data.receivedTotal === 1000 &&
          over.data.code === 'OVERRIDE_NOTE_REQUIRED' && overOk.status === 201 && overOk.data.receivedTotal === 1000 + total * 3 &&
          sc.meta.aiBudget.halted && sc.meta.aiBudget.halted.reason === 'BAD_USAGE' && sc2.meta.aiBudget.halted && sc2.meta.aiBudget.halted.reason === 'BAD_USAGE',
        '164. Transfer PAID needs shop statement receipts covering the order (short/missing rejected); Admin confirms a shop receipt only at the same amount; over-cap needs a note; AI cached>input or string tokens halt'
      );
    }
    {
      const o = await mkOrder({ paymentMethod: 'VIETQR_NOW' }, '0911000098', 1);
      const code = o.data.order.orderCode;
      const oid = o.data.order.id;
      const total = o.data.order.totalAmount;
      const pay = (b) => req('/api/orders/' + code + '/status', { method: 'PATCH', headers: v44H, body: JSON.stringify({ paymentStatus: 'PAID', ...b }) });
      const paid1 = await pay({ receivedAmount: total, paymentRef: 'FT165A' });
      const listed = (await req('/api/admin/payments/declared', { headers: admH })).data.payments.find((p) => p.id === oid);
      const rejUrl = '/api/admin/payments/order/' + oid + '/bank-receipts/FT165A/reject';
      const rejNoNote = await post(rejUrl, {}, admH);
      const rej = await post(rejUrl, { note: 'Không thấy trên sao kê' }, admH);
      const afterRej = store.loadDb().orders.find((x) => x.id === oid).paymentStatus;
      const paid2 = await pay({ receivedAmount: total, paymentRef: 'ft165a' });
      const conf = await post('/api/admin/payments/order/' + oid + '/bank-receipts', { amount: total, paymentRef: 'FT165A' }, admH);
      const rejVerified = await post(rejUrl, { note: 'Thử từ chối lại' }, admH);
      await setStatus(code, 'CONFIRMED');
      await setStatus(code, 'SHIPPING');
      await post('/api/orders/' + code + '/dispute', { type: 'PAYMENT', reason: 'Shop hết hàng, xin hoàn tiền' }, { 'x-tracking-token': o.data.trackingToken });
      const row = (await req('/api/admin/disputes', { headers: admH })).data.disputes.find((x) => x.code === code);
      const full = await req('/api/admin/disputes/order/' + oid, { method: 'PATCH', headers: admH, body: JSON.stringify({ disputeId: row.dispute.id, resolution: 'REFUNDED', refundAmount: total, note: 'Hoàn toàn bộ' }) });
      const afterFull = store.loadDb().orders.find((x) => x.id === oid);
      const repay = await pay({ receivedAmount: total, paymentRef: 'FT165B' });
      const finish = await req('/api/orders/' + code + '/status', { method: 'PATCH', headers: v44H, body: JSON.stringify({ status: 'COMPLETED' }) });
      const noOut = ai.parseUsage('openai', { usage: { prompt_tokens: 10 } });
      assert(
        paid1.status === 200 && listed && listed.receivedVerified === 0 && listed.receivedDeclared === total &&
          rejNoNote.data.code === 'REJECT_NOTE_REQUIRED' && rej.status === 200 && rej.data.revoked === true && afterRej === 'UNPAID' &&
          paid2.status === 200 && conf.status === 201 && conf.data.receivedTotal === total && rejVerified.data.code === 'RECEIPT_ALREADY_VERIFIED' &&
          full.status === 200 && afterFull.paymentStatus === 'REFUNDED' && repay.data.code === 'PAYMENT_REFUNDED' && finish.data.code === 'ORDER_REFUNDED' && noOut === null,
        '165. Admin rejects a declared transfer (note required): ref released, order back to UNPAID; verified receipts cannot be rejected; full refund closes payment as REFUNDED (no re-PAID, no completion); missing AI output tokens = unknown usage'
      );
      // 166: a fully refunded order is closed for payment: no customer transfer claim, no QR, only cancelling
      const tokH = { 'x-tracking-token': o.data.trackingToken };
      const claim = await post('/api/orders/' + code + '/confirm-transfer', { transferNote: 'đã chuyển' }, tokH);
      const view = await req('/api/orders/' + code, { headers: tokH });
      const viewOrder = view.data.order || view.data;
      const cancel = await req('/api/orders/' + code + '/status', { method: 'PATCH', headers: v44H, body: JSON.stringify({ status: 'CANCELLED', note: 'Đã hoàn tiền' }) });
      // fully refunded errand that is out for delivery can be cancelled (and nothing else)
      const sdb = store.loadDb();
      const srcE = sdb.errands.find((x) => x.shopId === v44Shop);
      sdb.errands.push({ ...JSON.parse(JSON.stringify(srcE)), id: 'err_t166', code: 'MH-T166', status: 'DELIVERING', paymentStatus: 'REFUNDED', dispute: null });
      store.saveDb(sdb);
      const eUrl = '/api/shops/me/errands/err_t166/status';
      const eDone = await req(eUrl, { method: 'PATCH', headers: v44H, body: JSON.stringify({ status: 'COMPLETED', paymentReceived: true }) });
      const eCancel = await req(eUrl, { method: 'PATCH', headers: v44H, body: JSON.stringify({ status: 'CANCELLED', reason: 'Đã hoàn tiền cho khách' }) });
      // overpaid transfer: refunding the whole order value closes the payment, the overpayment stays refundable
      const o2 = await mkOrder({ paymentMethod: 'VIETQR_NOW' }, '0911000097', 1);
      const id2 = o2.data.order.id;
      const t2 = o2.data.order.totalAmount;
      await post('/api/admin/payments/order/' + id2 + '/bank-receipts', { amount: t2, paymentRef: 'FT166A' }, admH);
      await post('/api/admin/payments/order/' + id2 + '/bank-receipts', { amount: 20000, paymentRef: 'FT166B' }, admH);
      await post('/api/orders/' + o2.data.order.orderCode + '/dispute', { type: 'PAYMENT', reason: 'Shop hết hàng, xin hoàn tiền' }, { 'x-tracking-token': o2.data.trackingToken });
      const row2 = (await req('/api/admin/disputes', { headers: admH })).data.disputes.find((x) => x.id === id2);
      const ref2 = await req('/api/admin/disputes/order/' + id2, { method: 'PATCH', headers: admH, body: JSON.stringify({ disputeId: row2.dispute.id, resolution: 'REFUNDED', refundAmount: t2, note: 'Hoàn giá trị đơn' }) });
      const o2db = store.loadDb().orders.find((x) => x.id === id2);
      // strict receipt data: odd `by`, string amounts, legacy above the order value; strict amount input
      const recon = require('../server/utils/recon');
      const promo = require('../server/promo');
      const loose = recon.receivedTotal({ bankReceipts: [{ ref: 'A1', amount: 100 }, { ref: 'A2', amount: 100, by: 'ADMIN' }, { ref: 'A3', amount: '100', by: 'admin' }, { ref: 'A4', amount: 100, by: 'admin', verifiedBy: 'x', status: 'DECLARED' }] }, 1000);
      const legacy = recon.receivedTotal({ bankReceipts: [{ ref: 'L1', amount: 5000, by: 'admin', status: 'VERIFIED', legacy: true }] }, 1000);
      const badAmts = [true, '0x10', '1e5', [5], '12.5', ' '].map((a) => recon.checkReceipt({ orders: [], errands: [] }, { bankReceipts: [] }, 1000, a, 'FT166X').error.code);
      const goodAmt = recon.checkReceipt({ orders: [], errands: [] }, { bankReceipts: [] }, 1000, ' 900 ', 'FT166X').receipt;
      const deep = recon.stripRecon({ id: 'x', dispute: { snapshot: { paymentRefs: ['A'], bankReceipts: [{ ref: 'A' }], paymentRef: 'A' } }, disputeHistory: [{ refunds: [{ id: 'r', amount: 1, paymentRef: 'A' }] }] });
      // points: revoke then pay again nets to the entitlement, pending points stay pending
      const pdb = { pointsLedger: [{ eventKey: 'EARN:o166', type: 'EARN', orderId: 'o166', points: 10, verified: true, shopId: 's166', customerPhone: 'p' }, { eventKey: 'EARN:o167', type: 'EARN', orderId: 'o167', points: 7, verified: false, shopId: 's166', customerPhone: 'p' }] };
      const po = { id: 'o166', status: 'COMPLETED', paymentStatus: 'UNPAID', paymentMethod: 'VIETQR_NOW', totalAmount: 100000, pointsToEarn: 10 };
      const pq = { id: 'o167', status: 'COMPLETED', paymentStatus: 'UNPAID', paymentMethod: 'VIETQR_NOW', totalAmount: 100000, pointsToEarn: 7 };
      const d1 = promo.syncOrderPoints(pdb, po, 'k1');
      const d1b = promo.syncOrderPoints(pdb, po, 'k1b');
      const d2 = promo.syncOrderPoints(pdb, pq, 'k2');
      const bal0 = [promo.pointsBalance(pdb, 's166', 'p'), promo.pendingPoints(pdb, 's166', 'p')];
      po.paymentStatus = 'PAID';
      const d3 = promo.syncOrderPoints(pdb, po, 'k3');
      const bal1 = promo.pointsBalance(pdb, 's166', 'p');
      assert(
        claim.data.code === 'PAYMENT_REFUNDED' && view.status === 200 && viewOrder.vietqr === null && cancel.status === 200 &&
          eDone.data.code === 'ORDER_REFUNDED' && eCancel.status === 200 && ref2.status === 200 && o2db.paymentStatus === 'REFUNDED' &&
          loose === 0 && legacy === 1000 && badAmts.every((c) => c === 'REFUND_RECEIPT_REQUIRED') && goodAmt && goodAmt.amount === 900 &&
          !JSON.stringify(deep).includes('"A"') && deep.disputeHistory[0].refunds[0].amount === 1 &&
          d1 === -10 && d1b === 0 && d2 === -7 && bal0[0] === 0 && bal0[1] === 0 && d3 === 10 && bal1 === 10,
        '166. Fully refunded order: no transfer claim, no QR, cancel only (errand out for delivery too); refunding the order value of an overpaid transfer closes the payment; only explicit Admin receipts count, legacy capped, strict amounts, deep strip; points net over the ledger (revoke → re-pay restores once, pending stays pending)'
      );
      // 167: refunds outside a dispute, goods vs overpayment, refunded errands frozen, account masked, VERIFIED needs an Admin stamp
      const o3 = await mkOrder({ paymentMethod: 'VIETQR_NOW' }, '0911000096', 1);
      const id3 = o3.data.order.id;
      const t3 = o3.data.order.totalAmount;
      await post('/api/admin/payments/order/' + id3 + '/bank-receipts', { amount: t3, paymentRef: 'FT167A' }, admH);
      await post('/api/admin/payments/order/' + id3 + '/bank-receipts', { amount: 30000, paymentRef: 'FT167B' }, admH);
      await post('/api/orders/' + o3.data.order.orderCode + '/dispute', { type: 'PAYMENT', reason: 'Shop hết hàng, xin hoàn tiền' }, { 'x-tracking-token': o3.data.trackingToken });
      const row3 = (await req('/api/admin/disputes', { headers: admH })).data.disputes.find((x) => x.id === id3);
      const looseRefund = await req('/api/admin/disputes/order/' + id3, { method: 'PATCH', headers: admH, body: JSON.stringify({ disputeId: row3.dispute.id, resolution: 'REFUNDED', refundAmount: String(t3) + '.5', note: 'Hoàn' }) });
      const goods3 = await req('/api/admin/disputes/order/' + id3, { method: 'PATCH', headers: admH, body: JSON.stringify({ disputeId: row3.dispute.id, resolution: 'REFUNDED', refundAmount: t3, note: 'Hoàn tiền hàng' }) });
      const o3a = JSON.parse(JSON.stringify(store.loadDb().orders.find((x) => x.id === id3)));
      const rfUrl = '/api/admin/payments/order/' + id3 + '/refund';
      const rfK = (k) => ({ refundType: 'OVERPAY', idempotencyKey: 'test167-' + k });
      const rfNoNote = await post(rfUrl, { amount: 30000, ...rfK('a') }, admH);
      const rfBad = await post(rfUrl, { amount: '3e4', note: 'Hoàn tiền thừa', ...rfK('b') }, admH);
      const rfOver = await post(rfUrl, { amount: 40000, note: 'Hoàn tiền thừa', ...rfK('c') }, admH);
      const rfOk = await post(rfUrl, { amount: '30000', note: 'Hoàn tiền thừa', ...rfK('d') }, admH);
      const rfReplay = await post(rfUrl, { amount: '30000', note: 'Hoàn tiền thừa', ...rfK('d') }, admH);
      const rfMore = await post(rfUrl, { amount: 1, note: 'Hoàn tiền thừa', ...rfK('e') }, admH);
      const ent0 = promo.entitledPoints({ status: 'COMPLETED', paymentStatus: 'REFUNDED', totalAmount: 100000, pointsToEarn: 10, refunds: [{ amount: 50000, goodsAmount: 50000, overpayAmount: 0 }] });
      const ent1 = promo.entitledPoints({ status: 'COMPLETED', paymentStatus: 'PAID', totalAmount: 100000, pointsToEarn: 10, refunds: [{ amount: 50000, goodsAmount: 0, overpayAmount: 50000 }] });
      const edb = store.loadDb();
      edb.errands.push({ ...JSON.parse(JSON.stringify(srcE)), id: 'err_t167', code: 'MH-T167', status: 'BUYING', paymentStatus: 'REFUNDED', dispute: null });
      store.saveDb(edb);
      const eQuote = await req('/api/shops/me/errands/err_t167/quote', { method: 'PATCH', headers: v44H, body: JSON.stringify({ quotedPrices: [1000] }) });
      const eRcpt = await req('/api/shops/me/errands/err_t167/receipt', { method: 'PATCH', headers: v44H, body: JSON.stringify({ actualAmounts: [1000] }) });
      const view2 = await req('/api/orders/' + code, { headers: tokH });
      const acct = (store.loadDb().shops.find((x) => x.id === v44Shop) || {}).bankAccountNo;
      const shown = ((view2.data.order || view2.data).shop || {}).bankAccountNo;
      const stampless = recon.receivedTotal({ bankReceipts: [{ ref: 'V1', amount: 100, status: 'VERIFIED' }, { ref: 'V2', amount: 50, status: 'VERIFIED', by: 'shop', verifiedBy: 'admin' }, { ref: 'V3', amount: 7, status: 'VERIFIED', by: 'shop', verifiedBy: 'x' }] }, 1000);
      assert(
        looseRefund.data.code === 'REFUND_AMOUNT_INVALID' && goods3.status === 200 && o3a.paymentStatus === 'REFUNDED' && o3a.refunds[0].goodsAmount === t3 && o3a.refunds[0].overpayAmount === 0 &&
          rfNoNote.data.code === 'REFUND_NOTE_REQUIRED' && rfBad.data.code === 'REFUND_AMOUNT_INVALID' && rfOver.data.code === 'REFUND_AMOUNT_INVALID' &&
          rfOk.status === 201 && rfOk.data.refund.overpayAmount === 30000 && rfOk.data.refundedAmount === t3 + 30000 && rfMore.data.code === 'REFUND_AMOUNT_INVALID' && rfReplay.status === 200 && rfReplay.data.idempotent === true && rfReplay.data.refundedAmount === t3 + 30000 &&
          ent0 === 0 && ent1 === 10 && eQuote.data.code === 'ORDER_REFUNDED' && eRcpt.data.code === 'ORDER_REFUNDED' &&
          (!acct || (shown && shown !== acct)) && stampless === 50,
        '167. Admin refunds outside a dispute (overpayment after the dispute closed; note + strict integer amount; capped by the overpayment); refund rows split goods / overpayment and points follow the goods part; refunded errands cannot be re-quoted or re-receipted; closed orders mask the bank account; VERIFIED needs an Admin stamp'
      );
      // 168: QR only while payable; refunded orders cannot be confirmed received; COD refunds ignore bank receipts; refund type is explicit, GOODS only on closed records
      const o4 = await mkOrder({ paymentMethod: 'VIETQR_NOW' }, '0911000095', 1);
      const c4 = o4.data.order.orderCode;
      const tok4 = { 'x-tracking-token': o4.data.trackingToken };
      const qrOpen = (await req('/api/orders/' + c4, { headers: tok4 })).data;
      await req('/api/orders/' + c4 + '/status', { method: 'PATCH', headers: v44H, body: JSON.stringify({ paymentStatus: 'PAID', receivedAmount: o4.data.order.totalAmount, paymentRef: 'FT168A' }) });
      const qrPaid = (await req('/api/orders/' + c4, { headers: tok4 })).data;
      await post('/api/admin/payments/order/' + o4.data.order.id + '/bank-receipts', { amount: o4.data.order.totalAmount, paymentRef: 'FT168A' }, admH);
      const noType = await post('/api/admin/payments/order/' + o4.data.order.id + '/refund', { amount: 1000, note: 'Hoàn tiền hàng', idempotencyKey: 'test168-a' }, admH);
      const goodsActive = await post('/api/admin/payments/order/' + o4.data.order.id + '/refund', { amount: 1000, refundType: 'GOODS', note: 'Hoàn tiền hàng', idempotencyKey: 'test168-b' }, admH);
      const noKey = await post('/api/admin/payments/order/' + o4.data.order.id + '/refund', { amount: 1000, refundType: 'OVERPAY', note: 'Hoàn tiền thừa' }, admH);
      const o5 = await mkOrder({ paymentMethod: 'VIETQR_NOW' }, '0911000094', 1);
      await req('/api/orders/' + o5.data.order.orderCode + '/status', { method: 'PATCH', headers: v44H, body: JSON.stringify({ status: 'CANCELLED', note: 'Hết hàng' }) });
      const qrCancelled = (await req('/api/orders/' + o5.data.order.orderCode, { headers: { 'x-tracking-token': o5.data.trackingToken } })).data;
      const pick = (d) => (d.order || d).vietqr;
      const recvRefunded = await post('/api/orders/' + code + '/confirm-received', {}, tokH);
      const o6 = await mkOrder({}, '0911000093', 1);
      const c6 = o6.data.order.orderCode;
      await setStatus(c6, 'CONFIRMED');
      await setStatus(c6, 'SHIPPING');
      await setStatus(c6, 'COMPLETED');
      await post('/api/orders/' + c6 + '/dispute', { type: 'DAMAGED', reason: 'Bia móp hết cả thùng' }, { 'x-tracking-token': o6.data.trackingToken });
      const row6 = (await req('/api/admin/disputes', { headers: admH })).data.disputes.find((x) => x.code === c6);
      const codRefund = await req('/api/admin/disputes/order/' + row6.id, { method: 'PATCH', headers: admH, body: JSON.stringify({ disputeId: row6.dispute.id, resolution: 'REFUNDED', refundAmount: o6.data.order.totalAmount + 50000, receivedAmount: 50000, paymentRef: 'FT168COD', note: 'Hoàn' }) });
      const refundable = (await req('/api/admin/payments/refundable', { headers: admH })).data.refundable;
      assert(
        pick(qrOpen) && pick(qrPaid) === null && pick(qrCancelled) === null &&
          noType.data.code === 'REFUND_TYPE_REQUIRED' && goodsActive.data.code === 'REFUND_GOODS_NEEDS_DISPUTE' && noKey.data.code === 'IDEMPOTENCY_KEY_REQUIRED' &&
          recvRefunded.data.code === 'ORDER_REFUNDED' && codRefund.data.code === 'CASH_REF_NOT_ALLOWED' && Array.isArray(refundable) && !refundable.some((r) => r.id === id3),
        '168. VietQR only while the order is payable (hidden once PAID / cancelled); refunded orders cannot be confirmed received; a COD refund cannot add a bank receipt on top of the cash; out-of-dispute refunds need an explicit type, an idempotency key, and GOODS only on closed records; refundable list'
      );
      // 169: refund racing the receipt photo, QR re-priced to what is still due, idempotency fingerprint
      const r9 = await post('/api/errands', { ...errBase, customerPhone: '0911000092', items: [{ name: 'Gạo ST25', quantity: 1 }] });
      const r9Id = r9.data.errand.id;
      const r9q = await req('/api/shops/me/errands/' + r9Id + '/quote', { method: 'PATCH', headers: v44H, body: JSON.stringify({ lines: [{ unitPrice: 100000 }], shippingFee: 15000 }) });
      await post('/api/errands/' + r9.data.errand.code + '/accept', { quoteVersion: r9q.data.errand.quoteVersion }, { 'x-tracking-token': r9.data.trackingToken });
      await req('/api/shops/me/errands/' + r9Id + '/status', { method: 'PATCH', headers: v44H, body: JSON.stringify({ status: 'BUYING' }) });
      const v45mod = require('../server/routes-v45');
      v45mod.setReceiptHook(async (eid) => {
        const hdb = store.loadDb();
        hdb.errands.find((x) => x.id === eid).paymentStatus = 'REFUNDED';
        store.saveDb(hdb);
      });
      const png9 = await require('sharp')({ create: { width: 12, height: 9, channels: 3, background: '#a1b2c3' } }).png().toBuffer();
      const raceRf = await req('/api/shops/me/errands/' + r9Id + '/receipt', { method: 'PATCH', headers: v44H, body: JSON.stringify({ actualAmounts: [90000], receiptImage: 'data:image/png;base64,' + png9.toString('base64') }) });
      v45mod.setReceiptHook(null);
      const r9After = store.loadDb().errands.find((x) => x.id === r9Id);
      const o7 = await mkOrder({ paymentMethod: 'VIETQR_NOW' }, '0911000091', 1);
      const t7 = o7.data.order.totalAmount;
      await post('/api/admin/payments/order/' + o7.data.order.id + '/bank-receipts', { amount: 10000, paymentRef: 'FT169PART' }, admH);
      const qr7 = pick((await req('/api/orders/' + o7.data.order.orderCode, { headers: { 'x-tracking-token': o7.data.trackingToken } })).data);
      const fpMismatch = await post(rfUrl, { amount: '29999', note: 'Hoàn tiền thừa', ...rfK('d') }, admH);
      assert(
        raceRf.status === 409 && raceRf.data.code === 'ORDER_REFUNDED' && !r9After.receiptImage &&
          qr7 && qr7.amount === t7 - 10000 && (qr7.qrImageUrl === null || qr7.qrImageUrl.includes('amount=' + (t7 - 10000) + '&')) &&
          require('../server/utils/vietqr').withAmount({ bankBin: '970436', accountNo: '0123456789', accountName: 'NGUYEN A', transferContent: 'A' }, 3, 'A').qrImageUrl.includes('amount=3&addInfo=A') &&
          require('../server/utils/vietqr').withAmount({ bankBin: '97', accountNo: 'x' }, 3, 'A').qrImageUrl === null &&
          fpMismatch.status === 409 && fpMismatch.data.code === 'IDEMPOTENCY_KEY_MISMATCH',
        '169. Admin refund while the receipt photo is processed: receipt rejected (ORDER_REFUNDED); VietQR re-priced to the amount still due after a partial transfer; same idempotency key with a different refund is rejected (409)'
      );
      // 170: refund intent lifecycle: normalised replay, replay answered before the dispute check, duplicate guard across keys, legacy rows, QR ignores unverified money, test hook gated
      const o8 = await mkOrder({ paymentMethod: 'VIETQR_NOW' }, '0911000090', 1);
      const id8 = o8.data.order.id;
      const t8 = o8.data.order.totalAmount;
      await post('/api/admin/payments/order/' + id8 + '/bank-receipts', { amount: t8, paymentRef: 'FT170A' }, admH);
      await post('/api/admin/payments/order/' + id8 + '/bank-receipts', { amount: 40000, paymentRef: 'FT170B' }, admH);
      const u8 = '/api/admin/payments/order/' + id8 + '/refund';
      const k8a = { refundType: 'OVERPAY', idempotencyKey: 'test170-aaaa' };
      const k8b = { refundType: 'OVERPAY', idempotencyKey: 'test170-bbbb' };
      const f1 = await post(u8, { amount: 10000, note: 'Hoàn tiền thừa', ...k8a }, admH);
      const f1norm = await post(u8, { amount: '010000', note: '  Hoàn   tiền thừa ', ...k8a }, admH);
      const twinB = await post(u8, { amount: 10000, note: 'Hoàn tiền thừa lần 2', ...k8b }, admH);
      const twinBool = await post(u8, { amount: 10000, note: 'Hoàn tiền thừa lần 2', confirmDuplicate: true, ...k8b }, admH);
      const twinOk = await post(u8, { amount: 10000, note: 'Hoàn tiền thừa lần 2', confirmDuplicate: twinB.data.twinId, ...k8b }, admH);
      await post('/api/orders/' + o8.data.order.orderCode + '/dispute', { type: 'PAYMENT', reason: 'Chưa nhận đủ tiền hoàn' }, { 'x-tracking-token': o8.data.trackingToken });
      const replayInDispute = await post(u8, { amount: 10000, note: 'Hoàn tiền thừa lần 2', ...k8b }, admH);
      const newInDispute = await post(u8, { amount: 5000, note: 'Hoàn tiền thừa lần 3', refundType: 'OVERPAY', idempotencyKey: 'test170-cccc' }, admH);
      const ldb = store.loadDb();
      delete ldb.orders.find((x) => x.id === id8).refunds.find((r) => r.idempotencyKey === 'test170-aaaa').idempotencyFingerprint;
      store.saveDb(ldb);
      const legacyReplay = await post(u8, { amount: 10000, note: 'Hoàn tiền thừa', ...k8a }, admH);
      const o9 = await mkOrder({ paymentMethod: 'VIETQR_NOW' }, '0911000089', 1);
      const ddb = store.loadDb();
      ddb.orders.find((x) => x.id === o9.data.order.id).bankReceipts = [{ ref: 'FT170DECL', amount: 10000, status: 'DECLARED', by: 'shop' }];
      store.saveDb(ddb);
      const qr9 = pick((await req('/api/orders/' + o9.data.order.orderCode, { headers: { 'x-tracking-token': o9.data.trackingToken } })).data);
      let hookGated = false;
      process.env.NODE_ENV = 'production';
      try {
        require('../server/routes-v45').setReceiptHook(() => {});
      } catch (_) {
        hookGated = true;
      }
      process.env.NODE_ENV = 'test';
      assert(
        f1.status === 201 && f1norm.status === 200 && f1norm.data.idempotent === true && f1norm.data.refundedAmount === 10000 &&
          twinB.status === 409 && twinB.data.code === 'REFUND_DUPLICATE_SUSPECT' && twinBool.data.code === 'REFUND_DUPLICATE_SUSPECT' && twinOk.status === 201 && twinOk.data.refundedAmount === 20000 &&
          replayInDispute.status === 200 && replayInDispute.data.idempotent === true && replayInDispute.data.refundedAmount === 20000 && newInDispute.data.code === 'DISPUTE_OPEN' &&
          legacyReplay.status === 409 && legacyReplay.data.code === 'IDEMPOTENCY_KEY_MISMATCH' && qr9 && qr9.amount === o9.data.order.totalAmount && hookGated,
        '170. Refund replays are normalised (amount / spaces) and answered with the original result before any new check (even with a dispute opened since); the same amount under another key needs confirmDuplicate; legacy rows without a fingerprint never replay; the QR ignores unverified (DECLARED) money; the race hook only works under NODE_ENV=test'
      );
      // 171: no QR once the customer reported the transfer, net paid / due returned, one owed formula for QR and PAID gate, v4.6.14 fingerprints still replay
      const o10 = await mkOrder({ paymentMethod: 'VIETQR_NOW' }, '0911000088', 1);
      const tok10 = { 'x-tracking-token': o10.data.trackingToken };
      await post('/api/orders/' + o10.data.order.orderCode + '/confirm-transfer', {}, tok10);
      const v10 = (await req('/api/orders/' + o10.data.order.orderCode, { headers: tok10 })).data;
      const v7 = (await req('/api/orders/' + o7.data.order.orderCode, { headers: { 'x-tracking-token': o7.data.trackingToken } })).data;
      const due7 = (v7.order || v7).paymentDue;
      const pgRec = { paymentMethod: 'VIETQR_NOW', bankReceipts: [{ ref: 'FT171X', amount: 50000, status: 'VERIFIED', by: 'admin' }], refunds: [{ amount: 30000, goodsAmount: 30000, overpayAmount: 0 }], refundedAmount: 30000 };
      const pgDue = recon.amountDue(pgRec, 100000).due;
      const pgOk = recon.payGate(store.loadDb(), pgRec, 100000, { receipts: [{ amount: 50000, paymentRef: 'FT171PG' }] });
      const pgShort = recon.payGate(store.loadDb(), pgRec, 100000, { receipts: [{ amount: 49999, paymentRef: 'FT171PG2' }] });
      const fpOld = require('crypto').createHash('sha256').update(JSON.stringify(['7000', 'OVERPAY', 'Hoàn tiền cũ v1'])).digest('hex').slice(0, 32);
      const vdb = store.loadDb();
      vdb.orders.find((x) => x.id === id8).refunds.push({ id: 'rf_legacyv1', amount: 7000, goodsAmount: 0, overpayAmount: 7000, idempotencyKey: 'test171-v1v1', idempotencyFingerprint: fpOld, at: new Date(Date.now() - 3600e3).toISOString() });
      vdb.orders.find((x) => x.id === id8).refundedAmount += 7000;
      store.saveDb(vdb);
      const v1Replay = await post(u8, { amount: '7000', note: 'Hoàn tiền cũ v1', refundType: 'OVERPAY', idempotencyKey: 'test171-v1v1' }, admH);
      assert(
        pick(v10) === null && (v10.order || v10).paymentDue === null && due7 && due7.paid === 10000 && due7.due === t7 - 10000 &&
          pgDue === 50000 && !pgOk.error && pgShort.error && pgShort.error.code === 'PAYMENT_SHORT' &&
          v1Replay.status === 200 && v1Replay.data.idempotent === true,
        '171. No QR from the server once the customer reported the transfer; tracking returns net paid / still due; QR and the PAID gate share one owed formula (refunded goods no longer owed); v4.6.14 fingerprints still replay'
      );
      // 172: short transfer re-opens the QR, server-issued refund intents, fail-closed money data, known-BIN QR, encrypted backup
      const o11 = await mkOrder({ paymentMethod: 'VIETQR_NOW' }, '0911000087', 1);
      const c11 = o11.data.order.orderCode;
      const tok11 = { 'x-tracking-token': o11.data.trackingToken };
      const t11 = o11.data.order.totalAmount;
      await post('/api/orders/' + c11 + '/confirm-transfer', {}, tok11);
      const part11 = await post('/api/admin/payments/order/' + o11.data.order.id + '/bank-receipts', { amount: 10000, paymentRef: 'FT172SHORT' }, admH);
      const v11 = (await req('/api/orders/' + c11, { headers: tok11 })).data;
      const o11v = v11.order || v11;
      const shortOk = part11.status === 201 && part11.data.reopened === true && part11.data.due === t11 - 10000 && o11v.paymentStatus === 'UNPAID' && pick(v11) && pick(v11).amount === t11 - 10000 && o11v.paymentDue.short === true;
      // intents: same request → same pending intent from "another device"; recorded once; identical request later is flagged as twin
      const o13 = await mkOrder({ paymentMethod: 'VIETQR_NOW' }, '0911000085', 1);
      const id13 = o13.data.order.id;
      const ib = '/api/admin/payments/order/' + id13;
      await post(ib + '/bank-receipts', { amount: o13.data.order.totalAmount + 9000, paymentRef: 'FT172OVER' }, admH);
      const body12 = { amount: '3000', refundType: 'OVERPAY', note: 'Hoàn theo intent 172' };
      const i1 = await post(ib + '/refund-intents', body12, admH);
      const i2 = await post(ib + '/refund-intents', { ...body12, amount: '03000', note: ' Hoàn theo  intent 172 ' }, admH);
      const wrong = await post(ib + '/refund', { ...body12, amount: '3001', intentId: i1.data.intent.id }, admH);
      const r1 = await post(ib + '/refund', { ...body12, intentId: i1.data.intent.id, confirmDuplicate: i1.data.twins.map((x) => x.id), refundRef: 'FT172OUT' }, admH);
      const r1again = await post(ib + '/refund', { ...body12, intentId: i2.data.intent.id }, admH);
      const vdb2 = store.loadDb();
      // look-alike refund is older than 30 minutes: the identical request is still flagged
      vdb2.orders.find((x) => x.id === id13).refunds.forEach((r) => (r.at = new Date(Date.now() - 2 * 3600e3).toISOString()));
      store.saveDb(vdb2);
      const i3 = await post(ib + '/refund-intents', body12, admH);
      const r3 = await post(ib + '/refund', { ...body12, intentId: i3.data.intent.id }, admH);
      const refUsed = await post(ib + '/refund', { amount: '1', refundType: 'OVERPAY', note: 'Trùng mã hoàn 172', idempotencyKey: 'test172-refused', refundRef: 'ft172out' }, admH);
      const hist = await req(ib + '/refund-intents', { headers: admH });
      if (process.env.DBG) console.log('DBG172', JSON.stringify([i1.status, i2.status, wrong.data, r1.status, r1.data, r1again.status, r1again.data, i3.status, i3.data, r3.status, r3.data, refUsed.data, hist.data]).slice(0, 3000));
      const intentsOk =
        i1.status === 201 && i2.status === 200 && i2.data.intent.id === i1.data.intent.id && wrong.data.code === 'IDEMPOTENCY_KEY_MISMATCH' &&
        r1.status === 201 && r1again.status === 200 && r1again.data.idempotent === true &&
        i3.status === 201 && i3.data.intent.id !== i1.data.intent.id && i3.data.twins.some((x) => x.id === r1.data.refund.id) &&
        r3.status === 409 && r3.data.code === 'REFUND_DUPLICATE_SUSPECT' && r3.data.twinIds.includes(r1.data.refund.id) &&
        refUsed.status === 409 && refUsed.data.code === 'REFUND_REF_USED' &&
        hist.data.intents.find((x) => x.id === i1.data.intent.id).status === 'RECORDED' && !JSON.stringify(hist.data).includes('fingerprint');
      // corrupted money data: locked, listed, no QR
      const o12 = await mkOrder({ paymentMethod: 'VIETQR_NOW' }, '0911000086', 1);
      const vdb3 = store.loadDb();
      vdb3.orders.find((x) => x.id === o12.data.order.id).refundedAmount = -50000;
      store.saveDb(vdb3);
      const badAdd = await post('/api/admin/payments/order/' + o12.data.order.id + '/bank-receipts', { amount: 1000, paymentRef: 'FT172BAD' }, admH);
      const badRefund = await post('/api/admin/payments/order/' + o12.data.order.id + '/refund', { amount: '1', refundType: 'OVERPAY', note: 'Dữ liệu sai 172', idempotencyKey: 'test172-baddata' }, admH);
      const badList = await req('/api/admin/payments/data-problems', { headers: admH });
      const v12 = (await req('/api/orders/' + o12.data.order.orderCode, { headers: { 'x-tracking-token': o12.data.trackingToken } })).data;
      const badGate = recon.payGate(store.loadDb(), { paymentMethod: 'VIETQR_NOW', bankReceipts: [{ ref: 'X172', amount: 1.5, status: 'VERIFIED', by: 'admin' }] }, 1000, {});
      const badOk = badAdd.data.code === 'PAYMENT_DATA_INVALID' && badRefund.data.code === 'PAYMENT_DATA_INVALID' && badList.data.problems.some((x) => x.id === o12.data.order.id) && pick(v12) === null && badGate.error.code === 'PAYMENT_DATA_INVALID';
      const vdb4 = store.loadDb();
      vdb4.orders.find((x) => x.id === o12.data.order.id).refundedAmount = 0;
      store.saveDb(vdb4);
      const wa = require('../server/utils/vietqr').withAmount;
      const binOk = wa({ bankBin: '999999', accountNo: '0123456789', accountName: 'A' }, 5, 'A').qrImageUrl === null && !!wa({ bankBin: '970436', accountNo: '0123456789', accountName: 'A' }, 5, 'A').qrImageUrl;
      // encrypted backup: decrypts to a valid database; wrong key / tampered file refused
      const fsx = require('fs');
      const ops = require('../server/ops');
      process.env.BACKUP_KEY = 'ab'.repeat(32);
      const bdir = require('path').join(require('os').tmpdir(), 'qa-enc-' + Date.now());
      const bk = await ops.backupDb(store.DB_PATH, bdir, 3);
      delete process.env.BACKUP_KEY;
      const raw = fsx.readFileSync(bk.encrypted);
      const plainOut = bk.encrypted + '.out';
      ops.decryptFile(bk.encrypted, plainOut, Buffer.from('ab'.repeat(32), 'hex'));
      let wrongKey = false, tampered = false;
      try { ops.decryptFile(bk.encrypted, plainOut + '2', Buffer.from('cd'.repeat(32), 'hex')); } catch (_) { wrongKey = true; }
      raw[raw.length - 40] ^= 1;
      fsx.writeFileSync(bk.encrypted + '.bad', raw);
      try { ops.decryptFile(bk.encrypted + '.bad', plainOut + '3', Buffer.from('ab'.repeat(32), 'hex')); } catch (_) { tampered = true; }
      const encOk = !raw.subarray(0, 64).includes('SQLite format') && ops.verifyBackup(plainOut).tables > 0 && wrongKey && tampered && !fsx.existsSync(plainOut + '2') && (fsx.statSync(bk.encrypted).mode & 0o077) === 0;
      fsx.rmSync(bdir, { recursive: true, force: true });
      assert(
        shortOk && intentsOk && badOk && binOk && encOk,
        '172. Short transfer after "I paid": order back to UNPAID, QR re-opened for the amount due; server-issued refund intents (same request = same intent, replay, identical request flagged at any age, refund bank ref unique); invalid money data locks money operations; QR only for known bank BINs; encrypted backup round-trip, wrong key / tampering refused' + JSON.stringify([shortOk, intentsOk, badOk, binOk, encOk])
      );
      // 173: V4.7.0 quick price / stock update (atomic, strict, conflict-safe), attention flags, Admin inbox173, pilot refund-ref rule, backup off-site check
      const patchB = (items) => req('/api/shops/me/products/bulk', { method: 'PATCH', headers: v44H, body: JSON.stringify({ items }) });
      const extra173 = await req('/api/shops/me/products', { method: 'POST', headers: v44H, body: JSON.stringify({ name: 'Nước mắm QA 173', price: 40000, unit: 'chai', stockQty: 3 }) });
      const pid2 = extra173.data.product.id;
      const sdb173 = store.loadDb();
      sdb173.products.find((x) => x.id === pid2).priceUpdatedAt = new Date(Date.now() - 40 * 86400e3).toISOString();
      sdb173.products.find((x) => x.id === pid2).createdAt = new Date(Date.now() - 40 * 86400e3).toISOString();
      store.saveDb(sdb173);
      const l1 = await req('/api/shops/me/products', { headers: v44H });
      const p2 = l1.data.products.find((x) => x.id === pid2);
      const p1 = l1.data.products.find((x) => x.id === pid);
      const badBulk = await patchB([{ id: pid2, price: 45000 }, { id: pid, price: '12.5' }]);
      const afterBad = (await req('/api/shops/me/products', { headers: v44H })).data.products.find((x) => x.id === pid2);
      const foreign = await patchB([{ id: 'prod_not_mine', price: 1 }]);
      const stale173 = await patchB([{ id: pid2, price: 45000, expectedUpdatedAt: '2000-01-01T00:00:00.000Z' }]);
      const okBulk = await patchB([{ id: pid2, price: '45000', stockQty: '0', expectedStockVersion: p2.attention.stockVersion, expectedUpdatedAt: p2.updatedAt || null }, { id: pid, priceConfirmed: true, expectedUpdatedAt: p1.updatedAt || null }]);
      const a2 = okBulk.data.products.find((x) => x.id === pid2);
      const back173 = await patchB([{ id: pid2, stockQty: 2.5, expectedStockVersion: a2.attention.stockVersion }]);
      const b2 = back173.data.products[0];
      const bulkOk =
        p2.attention.lowStock === true && p2.attention.stalePrice === true && l1.data.attention.stalePrice >= 1 &&
        badBulk.status === 400 && badBulk.data.code === 'BULK_INVALID' && afterBad.price === 40000 && foreign.status === 400 &&
        stale173.status === 409 && stale173.data.code === 'BULK_CONFLICT' &&
        okBulk.status === 200 && okBulk.data.updatedCount === 2 && a2.price === 45000 && a2.stockQty === 0 && a2.inStock === false && a2.attention.outOfStock === true && a2.attention.stalePrice === false &&
        b2.stockQty === 2.5 && b2.inStock === true && b2.attention.lowStock === true;
      const inbox173 = await req('/api/admin/inbox', { headers: admH });
      const types173 = (inbox173.data.items || []).flatMap((x) => x.issues.map((i) => i.type));
      const inboxNoAuth = await req('/api/admin/inbox');
      const inboxOk = inbox173.status === 200 && types173.includes('PAYMENT_SHORT') && types173.includes('DISPUTE_OPEN') && types173.includes('REFUND_DUE') && inbox173.data.items.some((x) => x.code === c11 && x.issues.some((i) => i.type === 'PAYMENT_SHORT' && i.amount > 0)) &&
        inbox173.data.system.some((x) => x.type === 'BACKUP_NOT_ENCRYPTED') && inboxNoAuth.status === 401;
      process.env.REQUIRE_REFUND_REF = '1';
      const needRef = await post(ib + '/refund', { amount: '1', refundType: 'OVERPAY', note: 'Thiếu mã hoàn 173', idempotencyKey: 'test173-needref' }, admH);
      delete process.env.REQUIRE_REFUND_REF;
      process.env.BACKUP_KEY = 'ab'.repeat(32);
      process.env.BACKUP_OFFSITE_DIR = '/nonexistent-offsite-173';
      let offsiteRefused = false;
      const bdir3 = require('path').join(require('os').tmpdir(), 'qa-off-' + Date.now());
      try { await ops.backupDb(store.DB_PATH, bdir3, 3); } catch (_) { offsiteRefused = true; }
      delete process.env.BACKUP_KEY;
      delete process.env.BACKUP_OFFSITE_DIR;
      const noLocalLeft = !fsx.existsSync(bdir3) || fsx.readdirSync(bdir3).length === 0;
      const wq = require('../server/utils/vietqr').buildVietQr({ bankAccountNo: '0123456789', shopName: 'A' }, 5, 'A');
      const dp = recon.dataProblem({ refundedAmount: 5, refunds: [{ amount: 5, goodsAmount: 2, overpayAmount: 2 }] }) && recon.dataProblem({ refundedAmount: null }) && recon.dataProblem({ bankReceipts: [{ ref: 'AB12', amount: 5 }, { ref: 'ab12', amount: 6 }] }) && !recon.dataProblem({ refundedAmount: 5, refunds: [{ amount: 5, goodsAmount: 5, overpayAmount: 0 }] });
      assert(
        bulkOk && inboxOk && needRef.data.code === 'REFUND_REF_REQUIRED' && offsiteRefused && noLocalLeft && wq.qrImageUrl === null && !!dp,
        '173. V4.7.0: quick price/stock update is all-or-nothing, strict and conflict-safe; low-stock / out-of-stock / stale-price flags; Admin inbox lists short payments, disputes, refunds due and backup warnings; REQUIRE_REFUND_REF; unmounted off-site folder fails the backup before writing; no default bank for QR; stricter money-data checks' + JSON.stringify([bulkOk, inboxOk, needRef.data.code, offsiteRefused, noLocalLeft, wq.qrImageUrl, !!dp])
      );
      // 174: V4.7.1 stock version: an order placed while the quick-update screen is open cannot be overwritten by the stale stock
      const seen = (await req('/api/shops/me/products', { headers: v44H })).data.products.find((x) => x.id === pid);
      const sold = await mkOrder({}, '0911000174', 1);
      const nowP = (await req('/api/shops/me/products', { headers: v44H })).data.products.find((x) => x.id === pid);
      const overwrite = await patchB([{ id: pid, stockQty: seen.stockQty, expectedStockVersion: seen.attention.stockVersion }]);
      const still = (await req('/api/shops/me/products', { headers: v44H })).data.products.find((x) => x.id === pid);
      const noVersion = await patchB([{ id: pid, stockQty: 5 }]);
      const contradiction = await patchB([{ id: pid, stockQty: 0, inStock: true, expectedStockVersion: still.attention.stockVersion }]);
      const priceOnly = await patchB([{ id: pid, price: still.price + 1000, expectedUpdatedAt: still.updatedAt || null }]);
      const fresh = await patchB([{ id: pid, stockQty: still.stockQty + 10, expectedStockVersion: still.attention.stockVersion }]);
      const stockOk =
        sold.status === 201 && nowP.stockQty === seen.stockQty - 1 && nowP.attention.stockVersion > seen.attention.stockVersion &&
        overwrite.status === 409 && overwrite.data.code === 'BULK_CONFLICT' && overwrite.data.conflicts[0].stockQty === nowP.stockQty && still.stockQty === nowP.stockQty &&
        noVersion.status === 400 && contradiction.status === 400 && priceOnly.status === 200 && priceOnly.data.products[0].stockQty === nowP.stockQty &&
        fresh.status === 200 && fresh.data.products[0].stockQty === nowP.stockQty + 10 && fresh.data.products[0].attention.stockVersion > still.attention.stockVersion;
      // inbox: one row per order, filter by type, counts per issue
      const in174 = await req('/api/admin/inbox', { headers: admH });
      const keys174 = in174.data.items.map((x) => x.kind + x.id);
      const only = await req('/api/admin/inbox?type=DISPUTE_OPEN', { headers: admH });
      const inbox174 = new Set(keys174).size === keys174.length && in174.data.items.every((x) => x.issues.length >= 1 && typeof x.ageMin === 'number') && in174.data.truncated === false &&
        only.data.items.length >= 1 && only.data.items.every((x) => x.issues.some((i) => i.type === 'DISPUTE_OPEN')) && !in174.data.items.some((x) => x.issues.some((i) => i.type === 'PAYMENT_SHORT' && !(i.amount > 0)));
      // a refund decided inside a dispute follows the same bank-reference rule
      const d174 = store.loadDb();
      const r174 = d174.orders.find((o) => o.id === id13);
      const hadDispute = r174.dispute;
      r174.dispute = { id: 'dsp_174', status: 'OPEN', type: 'PAYMENT', reason: 'QA 174', createdAt: new Date().toISOString() };
      store.saveDb(d174);
      process.env.REQUIRE_REFUND_REF = '1';
      const dspNoRef = await req('/api/admin/disputes/order/' + id13, { method: 'PATCH', headers: admH, body: JSON.stringify({ disputeId: 'dsp_174', resolution: 'REFUNDED', refundAmount: 1, refundType: 'OVERPAY', note: 'QA 174 thiếu mã' }) });
      delete process.env.REQUIRE_REFUND_REF;
      const d174b = store.loadDb();
      const r174b = d174b.orders.find((o) => o.id === id13);
      const stillOpen = r174b.dispute && r174b.dispute.status === 'OPEN';
      if (hadDispute) r174b.dispute = hadDispute; else delete r174b.dispute;
      store.saveDb(d174b);
      process.env.BACKUP_OFFSITE_DIR = require('os').tmpdir();
      let plainOffsiteRefused = false;
      try { await ops.backupDb(store.DB_PATH, require('path').join(require('os').tmpdir(), 'qa-off174-' + Date.now()), 3); } catch (_) { plainOffsiteRefused = true; }
      delete process.env.BACKUP_OFFSITE_DIR;
      const nb = store.normalizeBankFields({ bankAccountNo: '0123456789' }, {});
      assert(
        stockOk && inbox174 && dspNoRef.data.code === 'REFUND_REF_REQUIRED' && stillOpen && plainOffsiteRefused && !nb.bankBin,
        '174. V4.7.1: stockVersion blocks a stale stock save after an order (prices still save); stock edits need a version; "in stock" with 0 refused; inbox has one row per order and a type filter; dispute refunds need the bank reference when REQUIRE_REFUND_REF=1; off-site folder without key refused; no default bank in the shop profile' + JSON.stringify([stockOk, inbox174, dspNoRef.data, stillOpen, plainOffsiteRefused, nb.bankBin, sold.status, overwrite.status, noVersion.status, contradiction.status, priceOnly.status, fresh.status])
      );
      // 175: V4.7.2 the ordinary product form and the one-touch switch follow the same stock rules
      const putP = (body) => req('/api/shops/me/products/' + pid, { method: 'PUT', headers: v44H, body: JSON.stringify(body) });
      const fa175 = (await req('/api/shops/me/products', { headers: v44H })).data.products.find((x) => x.id === pid);
      const sold175 = await mkOrder({}, '0911000175', 1);
      const staleForm = await putP({ name: fa175.name, price: fa175.price, unit: fa175.unit, stockQty: fa175.stockQty, inStock: true, expectedStockVersion: fa175.attention.stockVersion });
      const noVerForm = await putP({ name: fa175.name, price: fa175.price, unit: fa175.unit, stockQty: fa175.stockQty, inStock: true });
      const fb175 = (await req('/api/shops/me/products', { headers: v44H })).data.products.find((x) => x.id === pid);
      const okForm = await putP({ name: fa175.name, price: fa175.price, unit: fa175.unit, stockQty: fb175.stockQty + 3, inStock: true, expectedStockVersion: staleForm.data.product && staleForm.data.product.stockVersion });
      const oldForm = await putP({ name: fa175.name, price: fa175.price + 1000, unit: fa175.unit, expectedUpdatedAt: fa175.updatedAt });
      const newAtZero = await req('/api/shops/me/products', { method: 'POST', headers: v44H, body: JSON.stringify({ name: 'Hang thu 175', price: 5000, unit: 'cái', stockQty: 0, inStock: true }) });
      const reTok = { 'x-tracking-token': sold175.data.trackingToken || (sold175.data.order && sold175.data.order.trackingToken) };
      const rePrice = await patchB([{ id: pid, price: fa175.price + 500, expectedUpdatedAt: require('../server/store').loadDb().products.find((x) => x.id === pid).updatedAt || null }]);
      const ordersBefore176 = require('../server/store').loadDb().orders.length;
      const re1 = await req('/api/orders/' + sold175.data.order.orderCode + '/reorder', { headers: reTok });
      const reNoTok = await req('/api/orders/' + sold175.data.order.orderCode + '/reorder');
      const reNoOrder = await req('/api/orders/VP-NOSUCH1/reorder', { headers: reTok });
      const za175 = (await req('/api/shops/me/products', { headers: v44H })).data.products.find((x) => x.id === pid2);
      await patchB([{ id: pid2, stockQty: 0, expectedStockVersion: za175.attention.stockVersion }]);
      const onAtZero = await req('/api/shops/me/products/' + pid2 + '/toggle-stock', { method: 'PATCH', headers: v44H, body: JSON.stringify({ inStock: true, expectedStockVersion: (await req('/api/shops/me/products', { headers: v44H })).data.products.find((x) => x.id === pid2).attention.stockVersion }) });
      const zb175 = (await req('/api/shops/me/products', { headers: v44H })).data.products.find((x) => x.id === pid2);
      await patchB([{ id: pid2, stockQty: za175.stockQty, expectedStockVersion: zb175.attention.stockVersion }]);
      assert(
        sold175.status === 201 && staleForm.status === 409 && staleForm.data.code === 'STOCK_CONFLICT' && staleForm.data.product.stockQty === fa175.stockQty - 1 && noVerForm.status === 409 &&
          fb175.stockQty === fa175.stockQty - 1 && okForm.status === 200 && okForm.data.product.stockQty === fb175.stockQty + 3 && onAtZero.status === 400 && onAtZero.data.code === 'STOCK_EMPTY' && zb175.inStock === false && re1.status === 200 && re1.data.lines.length === 1 && re1.data.lines[0].quantity === 1 && re1.data.lines[0].status === 'PRICE_CHANGED' && rePrice.status === 200 && re1.data.lines[0].oldUnitPrice === fa175.price && re1.data.lines[0].newUnitPrice === fa175.price + 500 && re1.data.shop.products.some((x) => x.id === pid) && reNoTok.status === 404 && reNoOrder.status === 404 && reNoTok.data.error === reNoOrder.data.error && require('../server/store').loadDb().orders.length === ordersBefore176 && oldForm.status === 409 && oldForm.data.code === 'PRODUCT_CONFLICT' && newAtZero.status === 201 && newAtZero.data.product.inStock === false,
        '175. V4.7.2: the product form (PUT) cannot overwrite stock deducted by an order (STOCK_CONFLICT with the real stock), with or without a version; one-touch "in stock" is refused at stock 0; V4.7.3: a form opened before another edit gets PRODUCT_CONFLICT, a new product with stock 0 is never in stock; reorder returns today\'s price and stock for the device that placed the order only, without creating an order' + JSON.stringify([sold175.status, staleForm.status, staleForm.data.code, noVerForm.status, okForm.status, onAtZero.status, zb175.inStock])
      );
      // 176: V4.7.4 toggle with target state + version, price edits need expectedUpdatedAt, server-owned price clock, no default stock, reorder wholesale by orderable quantity, checkout re-confirms a changed total
      const prods176 = async () => (await req('/api/shops/me/products', { headers: v44H })).data.products;
      const tog = (id, body) => req('/api/shops/me/products/' + id + '/toggle-stock', { method: 'PATCH', headers: v44H, body: JSON.stringify(body) });
      const t0 = (await prods176()).find((x) => x.id === pid2);
      const togBare = await tog(pid2, {});
      const togStr = await tog(pid2, { inStock: 'false', expectedStockVersion: t0.attention.stockVersion });
      const togStale = await tog(pid2, { inStock: false, expectedStockVersion: t0.attention.stockVersion - 1 });
      const togOk = await tog(pid2, { inStock: false, expectedStockVersion: t0.attention.stockVersion });
      const togOld = await tog(pid2, { inStock: true, expectedStockVersion: t0.attention.stockVersion });
      const t1 = (await prods176()).find((x) => x.id === pid2);
      await tog(pid2, { inStock: true, expectedStockVersion: t1.attention.stockVersion });
      const togAudit = store.loadDb().auditLogs.some((a) => a.action === 'PRODUCT_STOCK_TOGGLED' && a.shopId === v44Shop && a.actor.startsWith('shop:'));
      const toggleOk = togBare.status === 400 && togStr.status === 400 && togStale.status === 409 && togStale.data.code === 'STOCK_CONFLICT' && togOk.status === 200 && togOk.data.product.inStock === false && togOld.status === 409 && t1.inStock === false && togAudit;
      const put2 = (body) => req('/api/shops/me/products/' + pid2, { method: 'PUT', headers: v44H, body: JSON.stringify(body) });
      const u0 = (await prods176()).find((x) => x.id === pid2);
      const putNoAt = await put2({ name: u0.name, price: u0.price + 500, unit: u0.unit });
      const bulkNoAt = await patchB([{ id: pid2, price: u0.price + 500 }]);
      const bulkConfNoAt = await patchB([{ id: pid2, priceConfirmed: true }]);
      const putSame = await put2({ name: u0.name, price: u0.price, unit: u0.unit, priceUpdatedAt: '2001-01-01T00:00:00.000Z', expectedUpdatedAt: u0.updatedAt });
      const u1 = (await prods176()).find((x) => x.id === pid2);
      const putStock = await put2({ name: u0.name, price: u0.price, unit: u0.unit, stockQty: u0.stockQty + 1, expectedStockVersion: u1.attention.stockVersion, expectedUpdatedAt: u1.updatedAt });
      const u2 = store.loadDb().products.find((x) => x.id === pid2);
      const u1raw = putSame.data.product || {};
      const putOk = putNoAt.status === 400 && putNoAt.data.code === 'EXPECTED_UPDATED_AT_REQUIRED' && bulkNoAt.status === 400 && bulkConfNoAt.status === 400 && u1.price === u0.price && putSame.status === 200 && u1.updatedAt === u0.updatedAt && u1.attention.stockVersion === u0.attention.stockVersion && u1raw.priceUpdatedAt !== '2001-01-01T00:00:00.000Z' && putStock.status === 200 && u2.stockVersion === u0.attention.stockVersion + 1 && u2.priceUpdatedAt === u1raw.priceUpdatedAt && store.loadDb().auditLogs.some((a) => a.action === 'PRODUCT_UPDATED' && a.shopId === v44Shop);
      const noStockNew = await req('/api/shops/me/products', { method: 'POST', headers: v44H, body: JSON.stringify({ name: 'Khong ton 176', price: 5000, unit: 'cái' }) });
      const tplList176 = await req('/api/catalog-templates');
      const tplId176 = ((tplList176.data.templates || tplList176.data || [])[0] || {}).id;
      const noStockTpl = await req('/api/shops/me/products/from-template', { method: 'POST', headers: v44H, body: JSON.stringify({ templateId: tplId176, price: 20000 }) });
      const noDefault = noStockNew.status === 400 && noStockNew.data.code === 'STOCK_REQUIRED' && !!tplId176 && noStockTpl.status === 400 && noStockTpl.data.code === 'STOCK_REQUIRED';
      const w176 = await req('/api/shops/me/products', { method: 'POST', headers: v44H, body: JSON.stringify({ name: 'Si le 176', price: 10000, wholesalePrice: 8000, wholesaleMinQty: 5, unit: 'gói', stockQty: 10 }) });
      const wid = w176.data.product.id;
      const wOrd = await mkOrder({ items: [{ productId: wid, quantity: 6 }] }, '0911000176', 6);
      const w1 = (await prods176()).find((x) => x.id === wid);
      await patchB([{ id: wid, stockQty: 3, expectedStockVersion: w1.attention.stockVersion }]);
      const wRe = await req('/api/orders/' + wOrd.data.order.orderCode + '/reorder', { headers: { 'x-tracking-token': wOrd.data.trackingToken || wOrd.data.order.trackingToken } });
      const wl = (wRe.data.lines || [])[0] || {};
      const wholesaleOk = wOrd.status === 201 && wOrd.data.order.items[0].unitPrice === 8000 && wRe.status === 200 && wl.status === 'REDUCED' && wl.quantity === 3 && wl.newUnitPrice === 10000 && wl.priceChanged === true;
      const before176 = store.loadDb().orders.length;
      const moved = await mkOrder({ items: [{ productId: wid, quantity: 2 }], expectedSubtotal: 16000 }, '0911000177', 2);
      const afterMoved = store.loadDb().orders.length;
      const agreed = await mkOrder({ items: [{ productId: wid, quantity: 2 }], expectedSubtotal: 20000 }, '0911000177', 2);
      const totalOk = moved.status === 409 && moved.data.code === 'SUBTOTAL_CHANGED' && moved.data.subtotal === 20000 && afterMoved === before176 && agreed.status === 201;
      assert(
        toggleOk && putOk && noDefault && wholesaleOk && totalOk,
        '176. V4.7.4: one-touch stock needs a boolean target + current stock version (old tab refused, audited); price edits need expectedUpdatedAt (form and quick update); an untouched save moves no version or clock and the client cannot set the price clock; new products need a stock number; reorder prices by the quantity still orderable; checkout refuses a total the customer has not seen' + JSON.stringify([toggleOk, putOk, noDefault, wholesaleOk, totalOk])
      );

      // ---- V4.7.5 (one behaviour per assert) ----
      const postO = (body, extra = {}) => req('/api/orders', { method: 'POST', ...extra, body: JSON.stringify({ shopId: v44Shop, customerName: 'Khách 475', customerPhone: '0911000475', customerLat: 15.661, customerLng: 108.411, paymentMethod: 'CASH_COD', ...body }) });
      const cnt = () => store.loadDb().orders.length;
      const q177 = await postO({ items: [{ productId: wid, quantity: 1 }], quoteOnly: true });
      const n0 = cnt();
      const noTotal = await postO({ items: [{ productId: wid, quantity: 1 }] }, { noAutoTotal: true });
      const strTotal = await postO({ items: [{ productId: wid, quantity: 1 }], expectedTotalAmount: String(q177.data.quote.totalAmount) });
      assert(
        q177.status === 200 && noTotal.status === 400 && noTotal.data.code === 'EXPECTED_TOTAL_REQUIRED' && strTotal.status === 400 && strTotal.data.code === 'EXPECTED_TOTAL_REQUIRED' && cnt() === n0,
        '177. V4.7.5: an order without the total the customer saw (or with a non-integer one) is refused and nothing is created'
      );

      const wrongTotal = await postO({ items: [{ productId: wid, quantity: 1 }], expectedTotalAmount: q177.data.quote.totalAmount - 1000 });
      const rightTotal = await postO({ items: [{ productId: wid, quantity: 1 }], expectedTotalAmount: wrongTotal.data.quote && wrongTotal.data.quote.totalAmount });
      assert(
        wrongTotal.status === 409 && wrongTotal.data.code === 'TOTAL_CHANGED' && wrongTotal.data.quote.totalAmount === q177.data.quote.totalAmount && wrongTotal.data.quote.shippingFee === q177.data.quote.shippingFee && cnt() === n0 + 1 && rightTotal.status === 201 && rightTotal.data.order.totalAmount === q177.data.quote.totalAmount,
        '178. V4.7.5: a different total (delivery fee / voucher / points included) returns 409 TOTAL_CHANGED with the current breakdown; the order goes through only at that total'
      );

      const gone = await postO({ items: [{ productId: wid, quantity: 1, selectedUnit: 'thùng không còn bán' }] });
      assert(
        gone.status === 409 && gone.data.code === 'UNIT_REMOVED' && gone.data.productId === wid && cnt() === n0 + 1,
        '179. V4.7.5: a selling unit the shop removed is refused (UNIT_REMOVED), never replaced by the base unit'
      );

      const getW = async () => (await prods176()).find((x) => x.id === wid);
      const putW = (body) => req('/api/shops/me/products/' + wid, { method: 'PUT', headers: v44H, body: JSON.stringify(body) });
      const w0 = await getW();
      const minNoAt = await putW({ name: w0.name, price: w0.price, unit: w0.unit, wholesaleMinQty: 7 });
      await new Promise((r) => setTimeout(r, 15));
      const minOk = await putW({ name: w0.name, price: w0.price, unit: w0.unit, wholesaleMinQty: 7, expectedUpdatedAt: w0.updatedAt });
      const w1b = await getW();
      const minStale = await putW({ name: w0.name, price: w0.price, unit: w0.unit, wholesaleMinQty: 9, expectedUpdatedAt: w0.updatedAt });
      await new Promise((r) => setTimeout(r, 15));
      const wpOk = await putW({ name: w0.name, price: w0.price, unit: w0.unit, wholesalePrice: 7500, expectedUpdatedAt: w1b.updatedAt });
      const w2b = await getW();
      assert(
        minNoAt.status === 400 && minNoAt.data.code === 'EXPECTED_UPDATED_AT_REQUIRED' && minOk.status === 200 && w1b.wholesaleMinQty === 7 && w1b.priceUpdatedAt > w0.priceUpdatedAt && minStale.status === 409 && minStale.data.code === 'PRODUCT_CONFLICT' && wpOk.status === 200 && w2b.wholesalePrice === 7500 && w2b.priceUpdatedAt > w1b.priceUpdatedAt && w2b.attention.stockVersion === w0.attention.stockVersion,
        '180. V4.7.5: changing only the wholesale minimum needs expectedUpdatedAt (stale form refused); wholesale price / minimum changes refresh the price clock and leave the stock version alone'
      );

      const badStock = [];
      for (const v of [null, true, [], [5], 'abc', '-1', '1e3', ' ', {}, 1e20, 1.23456, 1e-7, 1234567890, '1234567890']) {
        badStock.push((await req('/api/shops/me/products', { method: 'POST', headers: v44H, body: JSON.stringify({ name: 'Ton sai 181', price: 5000, unit: 'cái', stockQty: v }) })).status);
      }
      const badTpl = await req('/api/shops/me/products/from-template', { method: 'POST', headers: v44H, body: JSON.stringify({ templateId: tplId176, price: 20000, stockQty: true }) });
      const w3 = await getW();
      const putBadQty = await putW({ name: w3.name, price: w3.price, unit: w3.unit, stockQty: [4], expectedStockVersion: w3.attention.stockVersion, expectedUpdatedAt: w3.updatedAt });
      const putBadFlag = await putW({ name: w3.name, price: w3.price, unit: w3.unit, inStock: 'FALSE', expectedStockVersion: w3.attention.stockVersion, expectedUpdatedAt: w3.updatedAt });
      const postBadFlag = await req('/api/shops/me/products', { method: 'POST', headers: v44H, body: JSON.stringify({ name: 'Co sai 181', price: 5000, unit: 'cái', stockQty: 3, inStock: 'false' }) });
      const goodStr = await req('/api/shops/me/products', { method: 'POST', headers: v44H, body: JSON.stringify({ name: 'Ton chuoi 181', price: 5000, unit: 'cái', stockQty: '2.5' }) });
      const goodBig = await req('/api/shops/me/products', { method: 'POST', headers: v44H, body: JSON.stringify({ name: 'Ton lon 181', price: 5000, unit: 'cái', stockQty: 123456789.1234 }) });
      const w4 = await getW();
      assert(
        goodBig.status === 201 && goodBig.data.product.stockQty === 123456789.1234 && badStock.every((st) => st === 400) && badTpl.status === 400 && putBadQty.status === 400 && putBadQty.data.code === 'STOCK_INVALID' && putBadFlag.status === 400 && postBadFlag.status === 400 && goodStr.status === 201 && goodStr.data.product.stockQty === 2.5 && w4.stockQty === w3.stockQty && w4.inStock === w3.inStock && w4.updatedAt === w3.updatedAt,
        '181. V4.7.5: stock must be a plain non-negative number and inStock a boolean on create / template / edit (null, true, arrays, "abc", "FALSE" refused, nothing saved)' + JSON.stringify(badStock)
      );

      const auditRows = store.loadDb().auditLogs.filter((a) => a.shopId === v44Shop && ['PRODUCT_UPDATED', 'PRODUCT_STOCK_TOGGLED', 'PRODUCTS_BULK_UPDATED'].includes(a.action));
      const v44Phone = store.loadDb().shops.find((x) => x.id === v44Shop).phone;
      const minRow = auditRows.find((a) => a.action === 'PRODUCT_UPDATED' && a.detail.includes('SL sỉ 5→7'));
      const wpRow = auditRows.find((a) => a.action === 'PRODUCT_UPDATED' && a.detail.includes('giá sỉ 8000→7500'));
      assert(
        auditRows.length > 0 && !!minRow && !!wpRow && auditRows.every((a) => a.actor === 'shop:' + v44Shop && !a.actor.includes(v44Phone) && a.detail.length <= 1500),
        '182. V4.7.5: the audit log records old → new for wholesale price / minimum too, and names the shop by id, not by phone number'
      );

      const pubShop = (await req('/api/shops/' + v44Shop)).data.shop;
      const rawDb = store.loadDb();
      rawDb.shops.find((x) => x.id === v44Shop).internalRiskNote = 'chi noi bo 183';
      store.saveDb(rawDb);
      const pubShop2 = (await req('/api/shops/' + v44Shop)).data.shop;
      const listed183 = ((await req('/api/shops')).data.shops || []).find((x) => x.id === v44Shop) || {};
      const hidden = ['internalRiskNote', 'tokenVersion', 'verificationNote', 'mustChangePassword', 'businessCode', 'passwordHash', 'pendingBankChange', 'createdAt', 'updatedAt'];
      const ownShop = (await req('/api/shops/me', { headers: v44H })).data.shop;
      assert(
        !!pubShop && !!pubShop.shopName && typeof pubShop.lat === 'number' && hidden.every((k) => pubShop2[k] === undefined && listed183[k] === undefined) && ownShop.internalRiskNote === 'chi noi bo 183',
        '183. V4.7.5: public shop data is an allowlist: a field added to the shop record stays private (the owner still sees its own record)'
      );

      const before184 = JSON.stringify(store.loadDb().products);
      const wPre = await getW();
      await patchB([{ id: wid, stockQty: 10, inStock: true, expectedStockVersion: wPre.attention.stockVersion }]);
      const fav = await req('/api/favorites/lookup', { method: 'POST', body: JSON.stringify({ productIds: [wid, 'khong-co-184', wid, 42], shopIds: [v44Shop, 'shop-khong-co'] }) });
      const fp = (fav.data.products || []).find((x) => x.id === wid) || {};
      const fMissing = (fav.data.products || []).find((x) => x.id === 'khong-co-184') || {};
      const wNow = await getW();
      await tog(wid, { inStock: false, expectedStockVersion: wNow.attention.stockVersion });
      const fav2 = await req('/api/favorites/lookup', { method: 'POST', body: JSON.stringify({ productIds: [wid] }) });
      const favBig = await req('/api/favorites/lookup', { method: 'POST', body: JSON.stringify({ productIds: Array.from({ length: 500 }, (_, i) => 'x' + i) }) });
      const favKeys = Object.keys(fp).sort().join(',');
      assert(
        fav.status === 200 && fav.data.products.length === 2 && fp.status === 'OK' && fp.price === wNow.price && fp.wholesalePrice === 7500 && fp.shopId === v44Shop && fMissing.status === 'REMOVED' && favKeys === 'id,inStock,name,price,priceUpdatedAt,shopId,shopName,status,unit,wholesaleMinQty,wholesalePrice' && fav.data.shops[0].status === 'OK' && fav.data.shops[1].status === 'REMOVED' && fav2.data.products[0].status === 'OUT_OF_STOCK' && fav2.data.products[0].inStock === false && favBig.data.products.length === 60,
        '184. V4.7.5: favourites lookup returns today\'s public price / stock for saved ids only (no stock numbers, removed ids flagged, capped at 60)'
      );
      const wOff = await getW();
      await tog(wid, { inStock: true, expectedStockVersion: wOff.attention.stockVersion });
      void before184;
    }
    ai.setAiFetcher(null);
    await putAi({ enabled: false });
    }

    {
      // V4.7.8: cart rules the page uses, run here without a browser
      const L = require('../public/cartlogic.js');
      const prod = (o) => Object.assign({ id: 'p1', unit: 'Lon', inStock: true, stockQty: 30, unitOptions: [{ unit: 'Thùng', conversionFactor: 24 }, { unit: 'Lon', conversionFactor: 1 }] }, o);
      const line = (unit, quantity, productId) => ({ productId: productId || 'p1', name: 'Bia', selectedUnit: unit, quantity });
      const run = (lines, products, fail) => {
        const added = [];
        const changes = L.fitCartToStock(lines, products, (it, p, q) => (fail && fail(it) ? false : (added.push([it.selectedUnit, q]), true)));
        return { added, changes };
      };
      const a = run([line('Thùng', 1), line('Lon', 10)], [prod()]);
      const b = run([line('Thùng', 2), line('Lon', 3)], [prod()]);
      const c = run([line('Thùng', 1), line('Lon', 10)], [prod()], (it) => it.selectedUnit === 'Thùng');
      const d = run([line('Lon', 999), line('Hộp', 1), line('Lon', 1, 'gone'), line('Lon', 2, 'p2')], [prod({ stockQty: undefined }), prod({ id: 'p2', inStock: false })]);
      const e = run([line('Lon', 2.5)], [prod({ stockQty: 2.5 })]);
      assert(
        JSON.stringify(a.added) === '[["Thùng",1],["Lon",6]]' && a.changes.length === 1 && /giảm từ 10 xuống 6/.test(a.changes[0]) &&
          JSON.stringify(b.added) === '[["Thùng",1],["Lon",3]]' && /giảm từ 2 xuống 1/.test(b.changes[0]) &&
          JSON.stringify(c.added) === '[["Lon",10]]' && c.changes.length === 1 && /không đưa lại vào giỏ được/.test(c.changes[0]) &&
          run([line('Lon', 3)], [prod({ stockQty: null })]).added.length === 1 &&
          JSON.stringify(d.added) === '[["Lon",999]]' && d.changes.length === 3 && /đơn vị này/.test(d.changes[0]) && /không còn bán/.test(d.changes[1]) && /hết hàng/.test(d.changes[2]) &&
          JSON.stringify(e.added) === '[["Lon",2.5]]' && e.changes.length === 0,
        '185. V4.7.8: reloading the cart shares one stock across every unit of a product, in cart order, and only counts lines that went back in'
      );
      const q = { shopId: 's', items: [line('Lon', 1)], subtotal: 100000, lat: 1, lng: 2, shippingFee: 10000, voucherCode: 'A', voucherDiscount: 5000, shippingDiscount: 0, points: 3, pointsDiscount: 3000, localTotal: 102000 };
      const k = L.quoteKey(q);
      const differs = (o) => L.quoteKey(Object.assign({}, q, o)) !== k;
      const loss = L.promoLoss({ voucherCode: 'A', points: 5 }, { voucherCode: '', points: 0 });
      const loss2 = L.promoLoss({ voucherCode: 'A', points: 5 }, { voucherCode: 'A', points: 2 });
      assert(
        L.quoteKey(Object.assign({}, q)) === k && differs({ shippingFee: 12000 }) && differs({ voucherDiscount: 4000 }) && differs({ shippingDiscount: 10000 }) && differs({ pointsDiscount: 1500 }) && differs({ points: 2 }) && differs({ voucherCode: 'B' }) && differs({ lat: 3 }) && differs({ items: [line('Lon', 2)] }) && differs({ localTotal: 1 }) &&
          loss.length === 2 && /Voucher A/.test(loss[0]) && loss2.length === 1 && /từ 5 xuống 2/.test(loss2[0]) && L.promoLoss({ voucherCode: '', points: 0 }, { voucherCode: '', points: 0 }).length === 0 &&
          /giảm ít hơn: 20.000đ → 5.000đ/.test(L.promoLoss({ voucherCode: 'A', voucherDiscount: 20000, points: 0 }, { voucherCode: 'A', voucherDiscount: 5000, points: 0 })[0]) &&
          /Điểm thưởng giảm ít hơn/.test(L.promoLoss({ voucherCode: '', points: 4, pointsDiscount: 4000 }, { voucherCode: '', points: 4, pointsDiscount: 2000 })[0]) &&
          L.promoLoss({ voucherCode: 'A', voucherDiscount: 5000, points: 4, pointsDiscount: 4000 }, { voucherCode: 'A', voucherDiscount: 5000, points: 4, pointsDiscount: 4000 }).length === 0 &&
          L.promoContext('s1', '0901 234 567') === L.promoContext('s1', '0901234567') && L.promoContext('s1', '0901234567') !== L.promoContext('s2', '0901234567') && L.promoContext('s1', '0901234567') !== L.promoContext('s1', '0901234568'),
        '186. V4.7.8: an agreed total is void once shipping fee, voucher or points terms change; lost promotions are named'
      );
    }

    // 187. V4.8.0: the customer's tracking token expires 90 days after a closed order went quiet; every refusal looks the same
    {
      const T = require('../server/utils/tracking');
      const dbT = require('../server/store').loadDb();
      const closed = dbT.orders.find((o) => ['COMPLETED', 'CANCELLED'].includes(o.status) && o.trackingToken && !(o.dispute && o.dispute.status === 'OPEN'));
      const open = dbT.orders.find((o) => ['PENDING', 'CONFIRMED', 'SHIPPING'].includes(o.status) && o.trackingToken);
      const tk = (o) => ({ headers: { 'x-tracking-token': o.trackingToken } });
      const before = await req(`/api/orders/${closed.orderCode}`, tk(closed));
      const unknown = await req('/api/orders/DH-NO-SUCH-ORDER', tk(closed));
      const wrong = await req(`/api/orders/${closed.orderCode}`, { headers: { 'x-tracking-token': 'f'.repeat(24) } });
      const realNow = Date.now;
      let late, lateNotif, lateReorder, lateTransfer, openLate, at89;
      try {
        Date.now = () => realNow() + 89 * 86400000;
        at89 = await req(`/api/orders/${closed.orderCode}`, tk(closed));
        Date.now = () => realNow() + 91 * 86400000;
        late = await req(`/api/orders/${closed.orderCode}`, tk(closed));
        lateNotif = await req(`/api/orders/${closed.orderCode}/notifications`, tk(closed));
        lateReorder = await req(`/api/orders/${closed.orderCode}/reorder`, tk(closed));
        lateTransfer = await req(`/api/orders/${closed.orderCode}/confirm-transfer`, { method: 'POST', headers: tk(closed).headers, body: JSON.stringify({}) });
        openLate = await req(`/api/orders/${open.orderCode}`, tk(open));
      } finally {
        Date.now = realNow;
      }
      const recent = new Date(realNow() - 2 * 86400000).toISOString();
      const P = require('../server/promo');
      const paid = Object.assign({}, closed, { status: 'COMPLETED', paymentStatus: 'PAID', customerPhone: '0911000187' });
      const proofDb = { orders: [paid] };
      const proof = { orderCode: paid.orderCode, trackingToken: paid.trackingToken };
      const proofLive = P.verifyLoyaltyProof(proofDb, paid.shopId, '0911000187', proof);
      let proofLate;
      try {
        Date.now = () => realNow() + 91 * 86400000;
        proofLate = P.verifyLoyaltyProof(proofDb, paid.shopId, '0911000187', proof);
      } finally {
        Date.now = realNow;
      }
      const daysFor = (v) => {
        process.env.TRACKING_TOKEN_DAYS = v;
        const d = T.tokenDays();
        delete process.env.TRACKING_TOKEN_DAYS;
        return d;
      };
      const daysOk = daysFor('30') === 30 && daysFor('0') === 90 && daysFor('1.5') === 90 && daysFor('99999') === 90 && daysFor('abc') === 90 && T.tokenDays() === 90;
      const same = (r) => r.status === 404 && JSON.stringify(r.data) === JSON.stringify(T.NOT_FOUND);
      const old = new Date(realNow() - 200 * 86400000).toISOString();
      assert(
        before.status === 200 && at89.status === 200 && same(unknown) && same(wrong) && same(late) && same(lateNotif) && same(lateReorder) && same(lateTransfer) &&
          openLate.status === 200 &&
          T.trackingLive({ status: 'COMPLETED', createdAt: old, dispute: { status: 'OPEN', openedAt: old } }) === true &&
          T.trackingLive({ status: 'COMPLETED', createdAt: old, refunds: [{ at: new Date(realNow() - 5 * 86400000).toISOString() }] }) === true &&
          T.trackingLive({ status: 'CANCELLED', createdAt: old, note: new Date(realNow() + 9e9).toISOString() }) === false &&
          T.trackingLive({ status: 'SHIPPING', createdAt: old }) === true &&
          // V4.8.1: fail closed, and only server-written timestamps count
          T.trackingLive({ status: 'COMPLETED' }) === false &&
          T.trackingLive({ createdAt: old }) === false &&
          T.trackingLive({ status: 'SOMETHING_ELSE', createdAt: old }) === false &&
          T.trackingLive({ status: 'COMPLETED', createdAt: old, note: recent, customerNote: recent, items: [{ note: recent, at: recent }], shop: { updatedAt: recent } }) === false &&
          T.trackingLive({ status: 'COMPLETED', createdAt: old, history: [{ at: recent.replace('Z', '+00:00') }] }) === true &&
          proofLive === true && proofLate === false && daysOk,
        '187. V4.8.0: tracking token of a closed order expires after 90 quiet days; unknown order, wrong token and expired token get the identical 404; open orders and open disputes never expire; only server timestamps count, records without one are expired, the points-wallet proof expires too'
      );
    }

    // 188. V4.8.0: backup folders may not overlap the database folder or each other
    {
      const ops = require('../server/ops');
      const fsx = require('fs');
      const pth = require('path');
      const store = require('../server/store');
      const dbFolder = pth.dirname(store.DB_PATH);
      const root = pth.join(__dirname, '.qa-overlap-' + Date.now()); // outside the database folder
      const local = pth.join(root, 'local');
      const apart = pth.join(root, 'apart');
      fsx.mkdirSync(pth.join(local, 'inner'), { recursive: true });
      fsx.mkdirSync(apart, { recursive: true });
      const refused = async (dir, offsite, make) => {
        process.env.BACKUP_KEY = 'ab'.repeat(32);
        if (make) fsx.mkdirSync(offsite, { recursive: true });
        if (offsite) process.env.BACKUP_OFFSITE_DIR = offsite;
        try {
          await ops.backupDb(store.DB_PATH, dir, 3);
          return '';
        } catch (e) {
          return String(e.message);
        } finally {
          delete process.env.BACKUP_KEY;
          delete process.env.BACKUP_OFFSITE_DIR;
          if (make) fsx.rmSync(offsite, { recursive: true, force: true });
        }
      };
      const r1 = await refused(dbFolder);
      const r2 = await refused(local, local);
      const r3 = await refused(local, pth.join(local, 'inner'));
      const r4 = await refused(local, root);
      const r5 = await refused(local, dbFolder);
      const r6 = await refused(local, pth.join(dbFolder, 'backups-off-' + Date.now()), true);
      const leftovers = fsx.readdirSync(local).filter((f) => f !== 'inner').length + fsx.readdirSync(pth.join(local, 'inner')).length + fsx.readdirSync(root).filter((f) => !['local', 'apart'].includes(f)).length;
      const ok = await refused(local, apart);
      const wrote = fsx.readdirSync(apart).some((f) => f.endsWith('.enc')) && fsx.readdirSync(local).some((f) => f.endsWith('.sqlite'));
      fsx.rmSync(root, { recursive: true, force: true });
      assert(
        /BACKUP_DIR must not/.test(r1) && /same as BACKUP_DIR/.test(r2) && /same as BACKUP_DIR/.test(r3) && /same as BACKUP_DIR/.test(r4) && /database folder/.test(r5) && /database folder/.test(r6) && leftovers === 0 && ok === '' && wrote,
        '188. V4.8.0: a backup is refused, with nothing written, when BACKUP_DIR is the database folder or BACKUP_OFFSITE_DIR overlaps the database folder or BACKUP_DIR; separate folders still work'
      );
    }

    // 189. V4.8.2: Telegram new-order alerts: one-time link code, outbox written with the order, retries, no customer data
    {
      const tg = require('../server/telegram');
      const store = require('../server/store');
      const ops = require('../server/ops');
      const offStatus = await req('/api/shops/me/telegram', { headers: v44H });
      const offCode = await req('/api/shops/me/telegram/link-code', { method: 'POST', headers: v44H });
      const calls = [];
      let script = [];
      tg.setTransport(async (method, payload) => {
        if (method === 'getMe') return { status: 200, data: { ok: true, result: { username: 'qa_siri_bot' } } };
        if (method === 'deleteWebhook' || method === 'setWebhook') return { status: 200, data: { ok: true, result: true } };
        calls.push({ method, payload });
        const next = script.shift();
        if (next === 'throw') throw Object.assign(new Error('network down'), { cause: { code: 'ECONNREFUSED' } }); // refused before sending: retried
        return next || { status: 200, data: { ok: true, result: { message_id: calls.length } } };
      });
      const noAuthCode = await req('/api/shops/me/telegram/link-code', { method: 'POST' });
      const code1 = await req('/api/shops/me/telegram/link-code', { method: 'POST', headers: v44H });
      const upd = (id, chat, text, type = 'private') => ({ update_id: id, message: { chat: { id: chat, type }, text } });
      const group = tg.applyUpdates([upd(101, -500, '/start ' + code1.data.code, 'group')]);
      const wrongCode = tg.applyUpdates([upd(102, 777, '/start 0000000000')]);
      const linkedReply = tg.applyUpdates([upd(103, 777, '/start ' + code1.data.code.toLowerCase())]);
      const replay = tg.applyUpdates([upd(103, 888, '/start ' + code1.data.code)]);
      const reuse = tg.applyUpdates([upd(104, 888, code1.data.code)]);
      const st1 = await req('/api/shops/me/telegram', { headers: v44H });
      const linkRow = JSON.parse(JSON.stringify(store.loadDb().telegramLinks.find((l) => l.shopId === v44Shop)));
      const box = () => store.loadDb().telegramOutbox || [];
      const due = (row) => { row.nextAt = new Date(Date.now() - 1000).toISOString(); };

      // order placed while Telegram is down: the order succeeds, the alert waits in the outbox
      script = ['throw'];
      const o1 = await mkOrder({}, '0911000189');
      const row1 = box().find((m) => m.orderCode === o1.data.order.orderCode);
      const callsNoSend = calls.length === 0;
      const again = tg.enqueueForNotification(store.loadDb(), { recipientType: 'SHOP', recipientId: v44Shop, type: 'ORDER_CREATED', orderId: o1.data.order.id });
      const r1 = await tg.processOutbox();
      const afterThrow = { status: row1.status, attempts: row1.attempts, waits: Date.parse(row1.nextAt) > Date.now() };
      const idle = await tg.processOutbox();
      due(row1);
      script = [{ status: 429, data: { ok: false, parameters: { retry_after: 7 } } }];
      await tg.processOutbox();
      const wait429 = Date.parse(row1.nextAt) - Date.now();
      const after429 = row1.attempts;
      due(row1);
      const beforeCool = calls.length;
      const cool = await tg.processOutbox();
      const coolOk = cool.sent === 0 && calls.length === beforeCool && !!(await req('/api/admin/telegram', { headers: admH })).data.cooldownUntil;
      store.loadDb().meta.telegramCooldownUntil = null;
      const r3 = await tg.processOutbox();
      const sentCall = calls[calls.length - 1];
      const text = sentCall.payload.text;
      const clean = text.includes(o1.data.order.orderCode) && !/Khách V44|0911000189|Ướp lạnh/.test(text) && !text.includes(o1.data.trackingToken) && sentCall.payload.parse_mode === undefined && sentCall.payload.chat_id === 777;

      // suspended shop: nothing is sent
      const o2 = await mkOrder({}, '0911000189');
      const row2 = box().find((m) => m.orderCode === o2.data.order.orderCode);
      const shopRec = store.loadDb().shops.find((x) => x.id === v44Shop);
      const prevStatus = shopRec.verificationStatus;
      shopRec.verificationStatus = 'suspended';
      const beforeSusp = calls.length;
      const r4 = await tg.processOutbox();
      shopRec.verificationStatus = prevStatus;
      const suspOk = r4.cancelled === 1 && row2.status === 'CANCELLED' && calls.length === beforeSusp;

      // repeated server errors: gives up after MAX_ATTEMPTS and shows up for the Admin
      const o3 = await mkOrder({}, '0911000189');
      const row3 = box().find((m) => m.orderCode === o3.data.order.orderCode);
      for (let k = 0; k < tg.MAX_ATTEMPTS; k++) {
        script = [{ status: 500, data: { ok: false, description: 'Internal' } }];
        due(row3);
        await tg.processOutbox();
      }
      const gaveUp = row3.status === 'DEAD' && row3.attempts === tg.MAX_ATTEMPTS;
      const admTg = await req('/api/admin/telegram', { headers: admH });
      const inbox189 = await req('/api/admin/inbox', { headers: admH });
      const admNoAuth = await req('/api/admin/telegram');
      const admOk = admTg.status === 200 && admTg.data.dead >= 1 && admTg.data.failures.some((f) => f.orderCode === o3.data.order.orderCode) && !/chatId|777|"text"/.test(JSON.stringify(admTg.data)) && inbox189.data.system.some((x) => x.type === 'TELEGRAM_FAILED') && admNoAuth.status === 401;

      // a message older than 24 hours is dropped, not sent late
      const o5 = await mkOrder({}, '0911000189');
      const row5 = box().find((m) => m.orderCode === o5.data.order.orderCode);
      row5.createdAt = new Date(Date.now() - 25 * 3600 * 1000).toISOString();
      const beforeOld = calls.length;
      await tg.processOutbox();
      const oldDropped = row5.status === 'DEAD' && row5.lastError === 'EXPIRED' && calls.length === beforeOld;

      // test message: once a minute
      const test1 = await req('/api/shops/me/telegram/test', { method: 'POST', headers: v44H });
      const test2 = await req('/api/shops/me/telegram/test', { method: 'POST', headers: v44H });
      await tg.processOutbox();

      // owner blocked the bot: stop at once, unlink, later orders queue nothing
      const o4 = await mkOrder({}, '0911000189');
      const row4 = box().find((m) => m.orderCode === o4.data.order.orderCode);
      script = [{ status: 403, data: { ok: false, description: 'Forbidden: bot was blocked by the user' } }];
      await tg.processOutbox();
      const st2 = await req('/api/shops/me/telegram', { headers: v44H });
      const before6 = box().length;
      const o6 = await mkOrder({}, '0911000189');
      const blockedOk = row4.status === 'DEAD' && row4.attempts === 1 && st2.data.linked === false && st2.data.unlinkedReason === 'BLOCKED' && o6.status === 201 && box().length === before6;

      // webhook: needs the secret header; /stop unlinks; an expired code is refused
      const hook = (hdr, body) => req('/api/telegram/webhook', { method: 'POST', headers: hdr, body: JSON.stringify(body) });
      const hookOff = await hook({ 'x-telegram-bot-api-secret-token': 'x' }, upd(200, 777, 'hi'));
      process.env.TELEGRAM_WEBHOOK_SECRET = 'qa-webhook-secret-189';
      const code2 = await req('/api/shops/me/telegram/link-code', { method: 'POST', headers: v44H });
      const hookBad = await hook({ 'x-telegram-bot-api-secret-token': 'wrong-secret-value' }, upd(201, 777, code2.data.code));
      const stBad = await req('/api/shops/me/telegram', { headers: v44H });
      const hookGood = await hook({ 'x-telegram-bot-api-secret-token': 'qa-webhook-secret-189' }, upd(202, 777, code2.data.code));
      const stGood = await req('/api/shops/me/telegram', { headers: v44H });
      await hook({ 'x-telegram-bot-api-secret-token': 'qa-webhook-secret-189' }, upd(203, 777, '/stop'));
      const stStop = await req('/api/shops/me/telegram', { headers: v44H });
      const code3 = await req('/api/shops/me/telegram/link-code', { method: 'POST', headers: v44H });
      store.loadDb().telegramLinks.find((l) => l.shopId === v44Shop).codeExpiresAt = new Date(Date.now() - 1000).toISOString();
      await hook({ 'x-telegram-bot-api-secret-token': 'qa-webhook-secret-189' }, upd(204, 777, code3.data.code));
      const stExpired = await req('/api/shops/me/telegram', { headers: v44H });
      delete process.env.TELEGRAM_WEBHOOK_SECRET;
      const hookOk = hookOff.status === 404 && hookBad.status === 404 && stBad.data.linked === false && hookGood.status === 200 && stGood.data.linked === true && stStop.data.linked === false && stExpired.data.linked === false;

      // restore: alerts waiting in the backup are not sent again
      store.saveDb(store.loadDb());
      const bk189 = await ops.backupDb(store.DB_PATH, path.join(os.tmpdir(), `qa-tg-bk-${process.pid}`), 3);
      const rdb = path.join(os.tmpdir(), `qa-tg-restore-${process.pid}`, 'db.sqlite');
      fs.mkdirSync(path.dirname(rdb), { recursive: true });
      await ops.restoreDb(bk189.path, rdb);
      const Database = require('better-sqlite3');
      const rd = new Database(rdb, { readonly: true });
      const restoredOutbox = rd.prepare('SELECT COUNT(*) AS n FROM telegram_outbox').get().n;
      const restoredLinks = rd.prepare('SELECT COUNT(*) AS n FROM telegram_links').get().n;
      const liveLinks = store.loadDb().telegramLinks.length;
      rd.close();
      tg.setTransport(null);

      assert(
        offStatus.status === 200 && offStatus.data.available === false && offCode.status === 503 && noAuthCode.status === 401 &&
          code1.status === 201 && /^[0-9A-F]{10}$/.test(code1.data.code) && group.length === 0 && /không đúng/.test(wrongCode[0].text) && /Đã liên kết/.test(linkedReply[0].text) &&
          replay.length === 0 && /không đúng/.test(reuse[0].text) && st1.data.linked === true && !('chatId' in st1.data) && linkRow.chatId === 777 && !linkRow.codeHash &&
          !JSON.stringify(linkRow).includes(code1.data.code) &&
          o1.status === 201 && row1 && callsNoSend && again === row1 && box().filter((m) => m.orderCode === o1.data.order.orderCode).length === 1 &&
          r1.retried === 1 && afterThrow.status === 'PENDING' && afterThrow.attempts === 1 && afterThrow.waits && idle.sent + idle.retried === 0 &&
          wait429 > 5000 && wait429 <= 7000 && after429 === 1 && coolOk && r3.sent === 1 && row1.status === 'SENT' && clean &&
          suspOk && gaveUp && admOk && oldDropped && test1.status === 202 && test2.status === 429 && blockedOk && hookOk && restoredOutbox === 0 && restoredLinks === 0 && liveLinks >= 1,
        '189. V4.8.2: Telegram alerts: one-time private-chat link code stored as a hash, alert queued once with the order and sent later (order never waits), 429/5xx retried, 403 unlinks, suspended shop and stale alerts dropped, message has no customer data, webhook needs its secret, a 429 pauses the whole bot, restore drops waiting alerts and all links'
      );
    }

    // 190. V4.8.2: a customer's live notification stream ends when the tracking token expires; unknown statuses get no access
    {
      const T = require('../server/utils/tracking');
      const dbS = require('../server/store').loadDb();
      const done = dbS.orders.find((o) => ['COMPLETED', 'CANCELLED'].includes(o.status) && o.trackingToken && !(o.dispute && o.dispute.status === 'OPEN') && T.trackingLive(o));
      const realNow = Date.now;
      let ended = false;
      let connected = false;
      const sse = require('http').get(`${base}/api/notifications/stream?orderCode=${done.orderCode}`, { headers: { 'x-tracking-token': done.trackingToken } }, (r) => {
        connected = r.statusCode === 200;
        r.on('data', () => {});
        r.on('end', () => { ended = true; });
      });
      sse.on('error', () => {});
      await new Promise((r) => setTimeout(r, 500));
      const stillOpen = connected && !ended;
      try {
        Date.now = () => realNow() + 91 * 86400000;
        await new Promise((r) => setTimeout(r, 500));
      } finally {
        Date.now = realNow;
      }
      sse.destroy();
      const recentIso = new Date(realNow() - 86400000).toISOString();
      assert(
        stillOpen && ended && T.trackingLive({ status: 'WEIRD', updatedAt: recentIso }) === false && T.trackingLive({ updatedAt: recentIso }) === false &&
          ['PENDING', 'CONFIRMED', 'SHIPPING', 'REQUESTED', 'QUOTED', 'ACCEPTED', 'BUYING', 'DELIVERING'].every((st) => T.trackingLive({ status: st }) === true) &&
          ['COMPLETED', 'CANCELLED', 'REJECTED'].every((st) => T.trackingLive({ status: st, updatedAt: recentIso }) === true) &&
          T.trackingLive({ status: 'COMPLETED', createdAt: '2020-01-01T00:00:00Z', voucher: { updatedAt: recentIso }, vietqr: { createdAt: recentIso } }) === false &&
          T.trackingLive({ status: 'COMPLETED', createdAt: '2020-01-01T00:00:00Z', updatedAt: new Date(realNow() + 86400000).toISOString() }) === false,
        '190. V4.8.2: the customer notification stream is closed at the next heartbeat once the tracking token expires; unknown or missing statuses get no access; voucher/vietqr and future timestamps do not extend the token'
      );
    }

    // 191. V4.8.3: Telegram hardening from the V4.8.2 review
    {
      const tg = require('../server/telegram');
      const store = require('../server/store');
      const calls = [];
      let script = [];
      tg.setTransport(async (method, payload) => {
        if (method === 'getMe') return { status: 200, data: { ok: true, result: { username: 'qa_siri_bot' } } };
        if (method === 'deleteWebhook' || method === 'setWebhook') return { status: 200, data: { ok: true, result: true } };
        calls.push({ method, payload });
        const next = script.shift();
        if (typeof next === 'function') return next();
        return next || { status: 200, data: { ok: true, result: method === 'getUpdates' ? [] : { message_id: calls.length } } };
      });
      const upd = (id, chat, text) => ({ update_id: id, message: { chat: { id: chat, type: 'private' }, text } });
      const code = async () => (await req('/api/shops/me/telegram/link-code', { method: 'POST', headers: v44H })).data.code;
      const status = async () => (await req('/api/shops/me/telegram', { headers: v44H })).data;
      const box = () => store.loadDb().telegramOutbox || [];

      // an update with a lower id than one already handled is still accepted; the same id twice is not
      tg.applyUpdates([upd(900500, 4242, 'hello')]);
      const lowId = tg.applyUpdates([upd(900100, 111, '/start ' + (await code()))]);
      const lowLinked = (await status()).linked;
      const sameId = tg.applyUpdates([upd(900100, 111, '/stop')]);

      // the shop re-links to another chat while a send to the old chat is in flight: the old chat's 403 must not unlink the new one
      const oA = await mkOrder({}, '0911000191');
      const rowA = box().find((m) => m.orderCode === oA.data.order.orderCode);
      const c2 = await code();
      script = [() => {
        tg.applyUpdates([upd(900101, 222, '/start ' + c2)]);
        return { status: 403, data: { ok: false, description: 'Forbidden: bot was blocked by the user' } };
      }];
      await tg.processOutbox();
      const stRelink = await status();
      const relinkOk = rowA.status === 'CANCELLED' && rowA.lastError === 'LINK_CHANGED' && stRelink.linked === true && store.loadDb().telegramLinks.find((l) => l.shopId === v44Shop).chatId === 222;

      // the shop is suspended between two sends of the same round: the second alert is cancelled, not sent
      const oB = await mkOrder({}, '0911000191');
      const oC = await mkOrder({}, '0911000191');
      const rowB = box().find((m) => m.orderCode === oB.data.order.orderCode);
      const rowC = box().find((m) => m.orderCode === oC.data.order.orderCode);
      const shopRec = () => store.loadDb().shops.find((x) => x.id === v44Shop);
      const prev = shopRec().verificationStatus;
      script = [() => {
        shopRec().verificationStatus = 'suspended';
        return { status: 200, data: { ok: true, result: { message_id: 1 } } };
      }];
      const n0 = calls.length;
      await tg.processOutbox();
      shopRec().verificationStatus = prev;
      const midOk = rowB.status === 'SENT' && rowC.status === 'CANCELLED' && calls.length === n0 + 1;

      // polling refused by Telegram (webhook still registered): Admin sees it; it clears when polling works again
      script = [{ status: 409, data: { ok: false, description: 'Conflict: terminated by other getUpdates request' } }];
      await tg.pollOnce();
      const adm1 = (await req('/api/admin/telegram', { headers: admH })).data;
      const inbox1 = (await req('/api/admin/inbox', { headers: admH })).data;
      await tg.pollOnce();
      const adm2 = (await req('/api/admin/telegram', { headers: admH })).data;
      const pollOk = /^409/.test(adm1.pollError.error) && inbox1.system.some((x) => x.type === 'TELEGRAM_FAILED' && /409/.test(x.detail)) && adm2.pollError === null;

      // pilot list and the off switch
      process.env.TELEGRAM_PILOT_SHOPS = 'some-other-shop';
      const pilotSt = await status();
      const pilotCode = await req('/api/shops/me/telegram/link-code', { method: 'POST', headers: v44H });
      process.env.TELEGRAM_PILOT_SHOPS = '*';
      process.env.TELEGRAM_ENABLED = '0';
      const offSt = await status();
      const offTest = await req('/api/shops/me/telegram/test', { method: 'POST', headers: v44H });
      const oD = await mkOrder({}, '0911000191');
      const n1 = calls.length;
      const offRound = await tg.processOutbox();
      delete process.env.TELEGRAM_ENABLED;
      const switchOk = pilotSt.available === false && pilotCode.status === 503 && offSt.available === false && offTest.status === 503 && oD.status === 201 && offRound.sent === 0 && calls.length === n1;

      await req('/api/shops/me/telegram', { method: 'DELETE', headers: v44H });
      tg.setTransport(null);
      assert(
        /Đã liên kết/.test(lowId[0].text) && lowLinked === true && sameId.length === 0 && relinkOk && midOk && pollOk && switchOk,
        '191. V4.8.3: Telegram: out-of-order updates are handled and repeats ignored; a 403 from a chat that is no longer linked does not unlink the new chat; shop state is rechecked before every send; a polling error reaches the Admin; pilot list and TELEGRAM_ENABLED=0 switch linking and sending off'
      );
    }


    // 192. V4.8.3: bot identity check, nothing queued while sending is off, admin requeue, longer retry waits, audit trail
    {
      const tg = require('../server/telegram');
      const store = require('../server/store');
      let me = { status: 200, data: { ok: true, result: { username: 'qa_siri_bot' } } };
      let script = [];
      const sent = [];
      tg.setTransport(async (method, payload) => {
        if (method === 'getMe') return me;
        const next = script.shift();
        if (method === 'sendMessage' && !next) sent.push(payload);
        return next || { status: 200, data: { ok: true, result: { message_id: 1 } } };
      });
      const codeReq = () => req('/api/shops/me/telegram/link-code', { method: 'POST', headers: v44H });
      const box = () => store.loadDb().telegramOutbox || [];

      // the configured username is not the token's bot: no code is handed out and the Admin is told
      process.env.TELEGRAM_BOT_USERNAME = 'someone_elses_bot';
      const wrongBot = await codeReq();
      await tg.ensureBot(true);
      const admWrong = (await req('/api/admin/telegram', { headers: admH })).data;
      process.env.TELEGRAM_BOT_USERNAME = '@QA_Siri_Bot';
      await tg.ensureBot(true);
      const okBot = await codeReq();
      delete process.env.TELEGRAM_BOT_USERNAME;
      me = { status: 401, data: { ok: false, description: 'Unauthorized' } };
      await tg.ensureBot(true);
      const deadToken = await codeReq();
      me = { status: 200, data: { ok: true, result: { username: 'qa_siri_bot' } } };
      await tg.ensureBot(true);
      const botOk = wrongBot.status === 503 && wrongBot.data.code === 'TELEGRAM_BOT_UNVERIFIED' && /TELEGRAM_BOT_USERNAME/.test(admWrong.botError) && okBot.status === 201 && okBot.data.botUsername === 'qa_siri_bot' && deadToken.status === 503;

      tg.applyUpdates([{ update_id: 910001, message: { chat: { id: 771100553, type: 'private' }, text: okBot.data.code } }]);

      // sending switched off: the order goes through and nothing is queued for later
      process.env.TELEGRAM_ENABLED = '0';
      const n0 = box().length;
      const oOff = await mkOrder({}, '0911000192');
      const noQueue = oOff.status === 201 && box().length === n0;
      delete process.env.TELEGRAM_ENABLED;

      // the alert names the shop and is keyed by shop + order code
      const o1 = await mkOrder({}, '0911000192');
      const row1 = box().find((m) => m.orderCode === o1.data.order.orderCode);
      const shopName = store.loadDb().shops.find((x) => x.id === v44Shop).shopName;
      const named = row1.text.includes(shopName) && row1.dedupeKey === `ORDER_NEW:telegram:${v44Shop}:${o1.data.order.orderCode}` && !/0911000192/.test(row1.text);

      // a refused message is dead at once; after the fix the Admin puts it back in the queue and it is sent
      script = [{ status: 400, data: { ok: false, description: 'Bad Request: message is too long' } }];
      await tg.processOutbox();
      const dead = row1.status === 'DEAD';
      const noAuth = await req('/api/admin/telegram/requeue', { method: 'POST' });
      const rq = await req('/api/admin/telegram/requeue', { method: 'POST', headers: admH });
      const r2 = await tg.processOutbox();
      const requeueOk = dead && noAuth.status === 401 && rq.status === 200 && rq.data.requeued >= 1 && r2.sent >= 1 && row1.status === 'SENT' && sent.some((x) => x.chat_id === 771100553 && x.text === row1.text);

      const waits = [1, 2, 3, 4, 5, 6, 7].map((k) => tg.backoffMs(k));
      const total = waits.reduce((a, b) => a + b, 0);
      const backoffOk = waits[0] >= 10000 && waits[6] >= 3 * 3600 * 1000 && total > 4 * 3600 * 1000 && total < 24 * 3600 * 1000;

      tg.applyUpdates([{ update_id: 910002, message: { chat: { id: 771100553, type: 'private' }, text: '/stop' } }]);
      const acts = store.loadDb().auditLogs.filter((a) => a.shopId === v44Shop || a.action === 'TELEGRAM_REQUEUE').map((a) => a.action);
      const auditOk = ['TELEGRAM_LINKED', 'TELEGRAM_UNLINKED', 'TELEGRAM_LINK_CODE', 'TELEGRAM_REQUEUE'].every((a) => acts.includes(a)) && !/771100553/.test(JSON.stringify(store.loadDb().auditLogs.filter((a) => /^TELEGRAM/.test(a.action))));
      tg.setTransport(null);
      // printed when it fails: this test failed once on GitHub without a known cause
      if (process.env.QA_DBG || !(botOk && noQueue && named && requeueOk && backoffOk && auditOk)) console.log('DBG192', JSON.stringify({ botOk, noQueue, named, requeueOk, backoffOk, auditOk, w: [wrongBot.status, wrongBot.data, admWrong.botError, okBot.status, okBot.data, deadToken.status], rq: [dead, noAuth.status, rq.status, rq.data && rq.data.requeued, r2, row1.status, row1.lastError] }));
      assert(
        botOk && noQueue && named && requeueOk && backoffOk && auditOk,
        '192. V4.8.3: Telegram: link codes are issued only after getMe confirms the bot and its username; nothing is queued while sending is off; the alert names the shop; the Admin can requeue failed alerts; retries stretch over hours; link, unlink and requeue are audited without the chat id'
      );
    }

    // 193. V4.8.4: pilot list on every path, links tied to the password, alerts tied to their link, channel gate, cooldown for replies, admin unlink
    {
      const tg = require('../server/telegram');
      const store = require('../server/store');
      let me = { status: 200, data: { ok: true, result: { username: 'qa_siri_bot' } } };
      let hook = { status: 200, data: { ok: true, result: true } };
      let script = [];
      const calls = [];
      tg.setTransport(async (method, payload) => {
        calls.push({ method, payload });
        if (method === 'getMe') return me;
        if (method === 'deleteWebhook' || method === 'setWebhook') return hook;
        return script.shift() || { status: 200, data: { ok: true, result: method === 'getUpdates' ? [] : { message_id: 9 } } };
      });
      const sends = () => calls.filter((c) => c.method === 'sendMessage').length;
      let H = v44H;
      const codeReq = () => req('/api/shops/me/telegram/link-code', { method: 'POST', headers: H });
      const status = async () => (await req('/api/shops/me/telegram', { headers: H })).data;
      const box = () => store.loadDb().telegramOutbox || [];
      const rowOf = (o) => box().find((m) => m.orderCode === o.data.order.orderCode);
      const upd = (id, chat, text) => ({ update_id: id, message: { chat: { id: chat, type: 'private' }, text } });
      const linkTo = async (id, chat) => tg.applyUpdates([upd(id, chat, (await codeReq()).data.code)]);

      // a code for another chat does not change which chat is linked, and the old chat's block still unlinks
      await linkTo(930001, 501);
      const v0 = store.loadDb().telegramLinks.find((l) => l.shopId === v44Shop).version;
      const c2 = await codeReq();
      const keepVersion = store.loadDb().telegramLinks.find((l) => l.shopId === v44Shop).version === v0 && c2.data.linked === true && c2.data.codePending === true;
      const oBlk = await mkOrder({}, '0911000193');
      script = [{ status: 403, data: { ok: false, description: 'Forbidden: bot was blocked by the user' } }];
      await tg.processOutbox();
      const blockUnlinks = keepVersion && rowOf(oBlk).status === 'DEAD' && (await status()).unlinkedReason === 'BLOCKED';

      // removed from the pilot list after linking: nothing queued, nothing sent, no test message
      await linkTo(930002, 502);
      const oP = await mkOrder({}, '0911000193');
      process.env.TELEGRAM_PILOT_SHOPS = 'some-other-shop';
      const n0 = box().length;
      const oP2 = await mkOrder({}, '0911000193');
      const s0 = sends();
      const rPilot = await tg.processOutbox();
      const pilotTest = await req('/api/shops/me/telegram/test', { method: 'POST', headers: H });
      const pilotSt = await status();
      process.env.TELEGRAM_PILOT_SHOPS = '*';
      const pilotOk = oP2.status === 201 && box().length === n0 && rowOf(oP).status === 'CANCELLED' && rPilot.sent === 0 && sends() === s0 && pilotTest.status === 503 && pilotSt.linked === false && pilotSt.available === false;

      // an alert belongs to the link it was written for: after a move to another chat it is cancelled, not sent there
      const oMove = await mkOrder({}, '0911000193');
      await linkTo(930003, 503);
      const s1 = sends();
      await tg.processOutbox();
      const moveOk = rowOf(oMove).status === 'CANCELLED' && rowOf(oMove).lastError === 'LINK_CHANGED' && sends() === s1 && rowOf(oMove).linkVersion !== store.loadDb().telegramLinks.find((l) => l.shopId === v44Shop).version;

      // the bot is not confirmed, or the update channel is not set up: nothing is sent, polled or requeued; it recovers by itself
      const oGate = await mkOrder({}, '0911000193');
      me = { status: 500, data: { ok: false, description: 'Internal' } };
      await tg.ensureBot(true);
      const s2 = calls.length;
      const gate1 = await tg.processOutbox();
      await tg.pollOnce();
      const gatedBot = gate1.sent === 0 && calls.length === s2 && rowOf(oGate).status === 'PENDING';
      me = { status: 200, data: { ok: true, result: { username: 'qa_siri_bot' } } };
      await tg.ensureBot(true);
      hook = { status: 0, data: { description: 'NETWORK' } };
      await tg.setupUpdates(true);
      const s3 = sends();
      const gate2 = await tg.processOutbox();
      const polled = calls.filter((c) => c.method === 'getUpdates').length;
      await tg.pollOnce();
      const admGate = (await req('/api/admin/telegram', { headers: admH })).data;
      const inboxGate = (await req('/api/admin/inbox', { headers: admH })).data;
      const rqGate = await req('/api/admin/telegram/requeue', { method: 'POST', headers: admH });
      const gatedHook = gate2.sent === 0 && sends() === s3 && calls.filter((c) => c.method === 'getUpdates').length === polled && admGate.ready === false && /deleteWebhook/.test(admGate.hookError) && inboxGate.system.some((x) => x.type === 'TELEGRAM_FAILED' && /deleteWebhook/.test(x.detail)) && rqGate.status === 409;
      hook = { status: 200, data: { ok: true, result: true } };
      await tg.setupUpdates(true);
      const gate3 = await tg.processOutbox();
      const gateOk = gatedBot && gatedHook && gate3.sent === 1 && rowOf(oGate).status === 'SENT';

      // a revoked token stops the channel; the alert waits instead of dying
      const oHalt = await mkOrder({}, '0911000193');
      script = [{ status: 401, data: { ok: false, description: 'Unauthorized' } }];
      await tg.processOutbox();
      const admHalt = (await req('/api/admin/telegram', { headers: admH })).data;
      const haltOk = rowOf(oHalt).status === 'PENDING' && rowOf(oHalt).attempts === 0 && admHalt.ready === false && /401/.test(admHalt.botError);
      await tg.ensureBot(true);
      await tg.setupUpdates(true);
      rowOf(oHalt).nextAt = new Date(Date.now() - 1000).toISOString();
      await tg.processOutbox();

      // a 429 on a reply pauses the whole bot, for as long as Telegram says (more than an hour here)
      const sendsBefore429 = sends();
      script = [{ status: 429, data: { ok: false, parameters: { retry_after: 7200 } } }];
      process.env.TELEGRAM_WEBHOOK_SECRET = 'qa-webhook-secret-193';
      const prevBase = process.env.PUBLIC_BASE_URL;
      const noHttps = !(await tg.setupUpdates(true)) && sends() === sendsBefore429;
      process.env.PUBLIC_BASE_URL = 'https://qa.example';
      await tg.setupUpdates(true);
      await req('/api/telegram/webhook', { method: 'POST', headers: { 'x-telegram-bot-api-secret-token': 'qa-webhook-secret-193' }, body: JSON.stringify(upd(930010, 999, 'hello')) });
      await new Promise((r) => setTimeout(r, 100));
      const oCool = await mkOrder({}, '0911000193');
      const s4 = sends();
      await req('/api/telegram/webhook', { method: 'POST', headers: { 'x-telegram-bot-api-secret-token': 'qa-webhook-secret-193' }, body: JSON.stringify(upd(930011, 999, 'hello again')) });
      await new Promise((r) => setTimeout(r, 100));
      const rCool = await tg.processOutbox();
      const until = Date.parse(store.loadDb().meta.telegramCooldownUntil) - Date.now();
      const coolOk = noHttps && rCool.sent === 0 && sends() === s4 && until > 3600 * 1000 && until <= 7200 * 1000 && rowOf(oCool).status === 'PENDING';
      store.loadDb().meta.telegramCooldownUntil = null;
      store.saveDb(store.loadDb());
      delete process.env.TELEGRAM_WEBHOOK_SECRET;
      if (prevBase === undefined) delete process.env.PUBLIC_BASE_URL; else process.env.PUBLIC_BASE_URL = prevBase;
      await tg.setupUpdates(true);

      // Admin cuts one shop off
      const admList = (await req('/api/admin/telegram', { headers: admH })).data;
      const cutNoAuth = await req('/api/admin/telegram/links/' + v44Shop, { method: 'DELETE' });
      const cut = await req('/api/admin/telegram/links/' + v44Shop, { method: 'DELETE', headers: admH });
      const cutSt = await status();
      const cutOk = admList.links.some((l) => l.shopId === v44Shop && l.active) && !/chatId|503/.test(JSON.stringify(admList.links)) && cutNoAuth.status === 401 && cut.status === 200 && cutSt.linked === false && cutSt.unlinkedReason === 'ADMIN' && rowOf(oCool).status === 'CANCELLED';

      // password change: the link and a code issued before it both end
      await linkTo(930004, 504);
      const oldCode = await codeReq();
      const pw = await req('/api/shops/me', { method: 'PATCH', headers: H, body: JSON.stringify({ password: 'Matkhau-v44-moi', currentPassword: 'Matkhau-v44shop' }) });
      H = { Authorization: 'Bearer ' + pw.data.token };
      const pwSt = await status();
      const oldCodeReply = tg.applyUpdates([upd(930005, 505, oldCode.data.code)]);
      const n1 = box().length;
      const oPw = await mkOrder({}, '0911000193');
      const pwOk = pw.status === 200 && pwSt.linked === false && pwSt.unlinkedReason === 'PASSWORD' && /không đúng/.test(oldCodeReply[0].text) && (await status()).linked === false && oPw.status === 201 && box().length === n1;

      // suspension: the link is removed, and stays removed after the shop is approved again
      await linkTo(930006, 506);
      const verify = (st) => req('/api/admin/shops/' + v44Shop + '/verification', { method: 'PATCH', headers: admH, body: JSON.stringify({ verificationStatus: st, reason: 'qa' }) });
      await verify('suspended');
      await verify('approved');
      const suspSt = await status();
      const suspOk = suspSt.linked === false && suspSt.unlinkedReason === 'SUSPENDED';
      const acts = store.loadDb().auditLogs.filter((x) => x.shopId === v44Shop && x.action === 'TELEGRAM_UNLINKED').map((x) => x.detail);
      const auditOk = ['by admin', 'password changed', 'shop suspended or rejected'].every((d) => acts.includes(d));

      // restore forgets what the server remembered about the bot
      store.saveDb(store.loadDb());
      const ops = require('../server/ops');
      const bk = await ops.backupDb(store.DB_PATH, path.join(os.tmpdir(), `qa-tg-bk193-${process.pid}`), 3);
      const rdb = path.join(os.tmpdir(), `qa-tg-restore193-${process.pid}`, 'db.sqlite');
      fs.mkdirSync(path.dirname(rdb), { recursive: true });
      await ops.restoreDb(bk.path, rdb);
      const Database = require('better-sqlite3');
      const rd = new Database(rdb, { readonly: true });
      const metaLeft = rd.prepare("SELECT COUNT(*) AS n FROM meta WHERE key LIKE 'telegram%'").get().n;
      rd.close();
      const liveMeta = Object.keys(store.loadDb().meta).filter((k) => /^telegram/.test(k)).length;
      tg.setTransport(null);
      assert(
        blockUnlinks && pilotOk && moveOk && gateOk && haltOk && coolOk && cutOk && pwOk && suspOk && auditOk && metaLeft === 0 && liveMeta > 0,
        '193. V4.8.4: Telegram: the pilot list stops queueing, sending and test messages; an alert is never sent to a chat linked after it was written; nothing is sent or polled until getMe and the update channel both pass, and a revoked token pauses instead of killing alerts; a 429 on a reply pauses the bot for the full time; Admin can unlink one shop; a password change or suspension ends the link and any code; restore clears Telegram state'
      );
    }

    // 194 + 195. V4.8.5: review fixes for the shared core, and the Zalo channel
    {
      const tg = require('../server/telegram');
      const zl = require('../server/zalo');
      const notify = require('../server/notify');
      const store = require('../server/store');
      const ops = require('../server/ops');
      const login = await req('/api/auth/login', { method: 'POST', body: JSON.stringify({ login: '0905777044', password: 'Matkhau-v44-moi' }) });
      const H = { Authorization: 'Bearer ' + login.data.token };
      let seq = 0;
      const order = async () => {
        const o = await mkOrder({}, '09110' + String(19500 + (seq += 1)), 1);
        if (!o.data || !o.data.order) throw new Error('order failed: ' + o.status + ' ' + JSON.stringify(o.data).slice(0, 200));
        return o;
      };
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      // one fake service per app
      const fake = (ch, meOk, sentOk, empty) => {
        const f = { me: meOk, hook: { status: 200, data: { ok: true, result: true } }, script: [], calls: [], slow: 0 };
        ch.setTransport(async (method, payload) => {
          f.calls.push({ method, payload });
          if (f.slow) await sleep(f.slow);
          if (method === 'getMe') return f.me;
          if (method === 'setWebhook') f.hookUrl = payload.url;
          if (method === 'deleteWebhook' || method === 'setWebhook') return f.hook;
          if (method === 'getWebhookInfo') return f.info || { status: 200, data: { ok: true, result: { url: f.hookUrl || '' } } };
          if (method === 'getUpdates') return empty;
          const nx = f.script.shift();
          if (nx instanceof Error) throw nx;
          return nx || sentOk;
        });
        f.n = (m) => f.calls.filter((c) => c.method === m).length;
        f.texts = () => f.calls.filter((c) => c.method === 'sendMessage').map((c) => c.payload.text);
        return f;
      };
      const tgMe = (id, name) => ({ status: 200, data: { ok: true, result: { id, username: name } } });
      const zlMe = (id, name) => ({ status: 200, data: { ok: true, result: { id, account_name: name, account_type: 'BASIC', can_join_groups: false } } });
      const T = fake(tg, tgMe(7001, 'qa_siri_bot'), { status: 200, data: { ok: true, result: { message_id: 9 } } }, { status: 200, data: { ok: true, result: [] } });
      const Z = fake(zl, zlMe('zbot-1', 'Siri Nono QA'), { status: 200, data: { ok: true, result: { message_id: 'zm-1', date: 1 } } }, { status: 200, data: { ok: false, error_code: 408, description: 'timeout' } });
      const box = (c) => (store.loadDb().telegramOutbox || []).filter((m) => (m.channel || 'telegram') === c);
      const rowOf = (c, o) => box(c).find((m) => m.orderCode === o.data.order.orderCode);
      const st = async (c) => (await req('/api/shops/me/' + c, { headers: H })).data;
      const codeReq = (c) => req('/api/shops/me/' + c + '/link-code', { method: 'POST', headers: H });
      const tgUpd = (id, chat, text) => ({ update_id: id, message: { chat: { id: chat, type: 'private' }, text } });
      const zlUpd = (mid, chat, text, extra = {}) => ({ event_name: 'message.text.received', message: { message_id: mid, date: 1, from: { id: chat, display_name: 'Chủ shop', is_bot: false }, chat: { id: chat, chat_type: 'PRIVATE' }, text, ...extra } });
      const setMeta = (fn) => { const d = store.loadDb(); d.meta = d.meta || {}; fn(d.meta, d); store.saveDb(d); };
      const adm = async (c) => (await req('/api/admin/' + c, { headers: admH })).data;
      await tg.ensureBot(true);
      await tg.setupUpdates(true);

      // ---- 194: Telegram / shared core ----
      // an empty pilot list lets nobody in; a listed shop or "*" does
      process.env.TELEGRAM_PILOT_SHOPS = '';
      const closed = await st('telegram');
      const closedCode = await codeReq('telegram');
      const closedAdm = await adm('telegram');
      process.env.TELEGRAM_PILOT_SHOPS = v44Shop;
      const listed = await st('telegram');
      process.env.TELEGRAM_PILOT_SHOPS = '*';
      const pilotOk = closed.available === false && closedCode.status !== 201 && closedAdm.pilotShops === 0 && listed.available === true && (await adm('telegram')).pilotShops === '*';

      // a code issued for one bot opens nothing on another; a link made with one bot ends when the bot changes
      const c1 = await codeReq('telegram');
      T.me = tgMe(7002, 'qa_other_bot');
      await tg.ensureBot(true);
      const otherBot = tg.applyUpdates([tgUpd(940001, 601, c1.data.code)]);
      const notLinked = (await st('telegram')).linked === false;
      T.me = tgMe(7001, 'qa_siri_bot');
      await tg.ensureBot(true);
      tg.applyUpdates([tgUpd(940002, 602, (await codeReq('telegram')).data.code)]);
      const linkRow = store.loadDb().telegramLinks.find((l) => l.shopId === v44Shop && (l.channel || 'telegram') === 'telegram');
      const linkedA = (await st('telegram')).linked === true && linkRow.botId === '7001';
      const oBot = await order();
      T.me = tgMe(7002, 'qa_other_bot');
      await tg.ensureBot(true);
      const s0 = T.n('sendMessage');
      const rBot = await tg.processOutbox();
      const botOk = /không đúng/.test(otherBot[0].text) && notLinked && linkedA && rBot.sent === 0 && T.n('sendMessage') === s0 && rowOf('telegram', oBot).status === 'DEAD' && rowOf('telegram', oBot).lastError === 'BOT_CHANGED' && (await st('telegram')).linked === false && (await adm('telegram')).linkedShops === 0;
      T.me = tgMe(7001, 'qa_siri_bot');
      await tg.ensureBot(true);

      // strangers writing to the bot: one help answer per chat in a while; after five wrong codes one notice, then silence
      const help1 = tg.applyUpdates([tgUpd(940010, 700, 'xin chào')]);
      const help2 = tg.applyUpdates([tgUpd(940011, 700, 'xin chào lần nữa'), tgUpd(940012, 700, '/stop')]);
      let answers = 0;
      let notices = 0;
      for (let i = 0; i < 12; i += 1) {
        const r = tg.applyUpdates([tgUpd(940020 + i, 701, 'ABCDE' + String(10000 + i))]);
        answers += r.length;
        notices += r.filter((x) => /quá nhiều lần/.test(x.text)).length;
      }
      const floodOk = help1.length === 1 && help2.length === 0 && answers <= 2 && notices <= 1;

      // getMe and the update channel are asked once however many callers arrive together
      T.slow = 30;
      const g0 = T.n('getMe');
      const h0 = T.n('deleteWebhook');
      await Promise.all([tg.ensureBot(true), tg.ensureBot(true), tg.ensureBot(true)]);
      const oneGetMe = T.n('getMe') - g0 === 1;
      await Promise.all([tg.setupUpdates(true), tg.processOutbox(), tg.pollOnce()]);
      T.slow = 0;
      const flightOk = oneGetMe && T.n('deleteWebhook') - h0 <= 2;

      // a reply refused with 401 stops the channel; the webhook takes nothing while the bot is not confirmed
      tg.applyUpdates([tgUpd(940040, 603, (await codeReq('telegram')).data.code)]);
      const prevBase = process.env.PUBLIC_BASE_URL;
      process.env.PUBLIC_BASE_URL = 'https://qa.example.vn';
      process.env.TELEGRAM_WEBHOOK_SECRET = 'qa-webhook-secret-0123456789';
      await tg.setupUpdates(true);
      const hookH = { 'x-telegram-bot-api-secret-token': 'qa-webhook-secret-0123456789' };
      T.script = [{ status: 401, data: { ok: false, description: 'Unauthorized' } }];
      T.me = { status: 401, data: { ok: false, description: 'Unauthorized' } };
      const hk1 = await req('/api/telegram/webhook', { method: 'POST', headers: hookH, body: JSON.stringify(tgUpd(940041, 603, '/stop')) });
      await sleep(150);
      const haltedAdm = await adm('telegram');
      const hk2 = await req('/api/telegram/webhook', { method: 'POST', headers: hookH, body: JSON.stringify(tgUpd(940042, 604, 'ABCDE12345')) });
      const testWhenDown = await req('/api/shops/me/telegram/test', { method: 'POST', headers: H });
      const haltOk = hk1.status === 200 && /401/.test(String(haltedAdm.botError)) && hk2.status === 503 && testWhenDown.status === 503 && !(store.loadDb().meta.telegramSeenUpdates || []).some((x) => x.id === 940042);
      delete process.env.TELEGRAM_WEBHOOK_SECRET;
      if (prevBase === undefined) delete process.env.PUBLIC_BASE_URL; else process.env.PUBLIC_BASE_URL = prevBase;
      T.me = tgMe(7001, 'qa_siri_bot');
      await tg.ensureBot(true);
      await tg.setupUpdates(true);

      // the queue is swept while the bot is down; requeue does not give an alert a second 24 hours; unlinking twice is a 404
      tg.applyUpdates([tgUpd(940050, 605, (await codeReq('telegram')).data.code)]);
      const oOld = await order();
      T.script = [{ status: 400, data: { ok: false, description: 'Bad Request: x' } }];
      await tg.processOutbox();
      setMeta((m, d) => { d.telegramOutbox.find((x) => x.orderCode === oOld.data.order.orderCode).createdAt = new Date(Date.now() - 23.9 * 3600 * 1000).toISOString(); });
      const rq = await req('/api/admin/telegram/requeue', { method: 'POST', headers: admH });
      setMeta((m, d) => { d.telegramOutbox.find((x) => x.orderCode === oOld.data.order.orderCode).createdAt = new Date(Date.now() - 24.1 * 3600 * 1000).toISOString(); });
      T.me = { status: 500, data: { ok: false } };
      await tg.ensureBot(true);
      const s1 = T.n('sendMessage');
      const sweep = await tg.processOutbox();
      T.me = tgMe(7001, 'qa_siri_bot');
      await tg.ensureBot(true);
      const sweepOk = rq.data.requeued >= 1 && sweep.dead >= 1 && T.n('sendMessage') === s1 && rowOf('telegram', oOld).status === 'DEAD' && rowOf('telegram', oOld).lastError === 'EXPIRED';
      const cutA = await req('/api/admin/telegram/links/' + v44Shop, { method: 'DELETE', headers: admH });
      const cutB = await req('/api/admin/telegram/links/' + v44Shop, { method: 'DELETE', headers: admH });
      const cutOk = cutA.status === 200 && cutB.status === 404;

      // a shop waiting for approval is not sent to; restore names its keys
      const keysOk = JSON.stringify(notify.metaKeys().slice().sort()) === JSON.stringify(ops.RESTORE_META_KEYS.slice().sort());

      if (process.env.QA_DBG) console.log('DBG194', JSON.stringify({ pilotOk, botOk, floodOk, flightOk, haltOk, sweepOk, cutOk, keysOk }));
      assert(
        pilotOk && botOk && floodOk && flightOk && haltOk && sweepOk && cutOk && keysOk,
        '194. V4.8.5: chat-app alerts: an empty pilot list admits no shop; codes and links belong to the confirmed bot and end when the bot changes; strangers get one answer, then silence; getMe and webhook setup run once for callers arriving together; a refused reply stops the channel and the webhook takes nothing from an unconfirmed bot; expired alerts are swept while the bot is down and requeue keeps the original 24 hours; a second admin unlink is a 404; restore removes exactly the keys the channels keep'
      );

      // ---- 195: Zalo ----
      await zl.ensureBot(true);
      await zl.setupUpdates(true);
      const zAdm0 = await adm('zalo');
      // linking: private text from a person only; ids are strings; the Telegram code does not work here
      const tCode = (await codeReq('telegram')).data.code;
      const zc = await codeReq('zalo');
      const wrongApp = zl.applyUpdates([zlUpd('m-1', 'u-900', tCode)]);
      const group = zl.applyUpdates([zlUpd('m-2', 'g-1', zc.data.code, { chat: { id: 'g-1', chat_type: 'GROUP' } })]);
      const fromBot = zl.applyUpdates([zlUpd('m-3', 'u-901', zc.data.code, { from: { id: 'u-901', is_bot: true } })]);
      const sticker = zl.applyUpdates([{ event_name: 'message.sticker.received', message: { message_id: 'm-4', from: { id: 'u-901', is_bot: false }, chat: { id: 'u-901', chat_type: 'PRIVATE' }, sticker: 'x' } }]);
      const hello = zl.applyUpdates([zlUpd('m-5', 'u-902', 'alo shop ơi')]);
      const stillNot = (await st('zalo')).linked === false;
      const good = zl.applyUpdates([zlUpd('m-6', 'u-777', zc.data.code)]);
      const again = zl.applyUpdates([zlUpd('m-6', 'u-777', zc.data.code)]);
      const zLink = store.loadDb().telegramLinks.find((l) => l.channel === 'zalo' && l.shopId === v44Shop);
      const zSt = await st('zalo');
      const linkOk = zAdm0.botUsername === 'Siri Nono QA' && zc.status === 201 && zc.data.botUsername === 'Siri Nono QA' && wrongApp.length <= 1 && !group.length && !fromBot.length && !sticker.length && hello.length === 0 && stillNot && good.length === 1 && again.length === 0 && zLink.chatId === 'u-777' && zLink.botId === 'zbot-1' && zLink.id === 'zalo:' + v44Shop && zSt.linked === true && !/u-777/.test(JSON.stringify(zSt));

      // linked on Zalo only: the alert goes to Zalo, as a string chat id, plain text, no customer data
      tg.unlink(store.loadDb(), v44Shop, 'SHOP');
      setMeta((m, d) => { tg.unlink(d, v44Shop, 'SHOP'); });
      const o1 = await order();
      await zl.processOutbox();
      const z1 = rowOf('zalo', o1);
      const lastSend = Z.calls.filter((c) => c.method === 'sendMessage').pop();
      const sendOk = z1.status === 'SENT' && z1.messageId === 'zm-1' && lastSend.payload.chat_id === 'u-777' && Object.keys(lastSend.payload).sort().join() === 'chat_id,text' && lastSend.payload.text.length <= 2000 && !/09110195/.test(z1.text) && !/Khách V44/.test(z1.text) && z1.dedupeKey === `ORDER_NEW:zalo:${v44Shop}:${o1.data.order.orderCode}` && !rowOf('telegram', o1);

      // both apps linked: one alert, on the app the shop chose; "both" sends two
      tg.applyUpdates([tgUpd(950001, 606, (await codeReq('telegram')).data.code)]);
      const setMode = (mode) => req('/api/shops/me/alerts', { method: 'PUT', headers: H, body: JSON.stringify({ mode }) });
      const badMode = await setMode('sms');
      const viewMode = (await req('/api/shops/me/alerts', { headers: H })).data;
      const oAuto = await order();
      await setMode('zalo');
      const oZ = await order();
      await setMode('both');
      const oBoth = await order();
      await setMode('zalo');
      await zl.processOutbox();
      await tg.processOutbox();
      const modeOk = badMode.status === 400 && viewMode.mode === 'auto' && viewMode.channels.every((c) => c.linked) && !!rowOf('telegram', oAuto) && !rowOf('zalo', oAuto) && !!rowOf('zalo', oZ) && !rowOf('telegram', oZ) && !!rowOf('zalo', oBoth) && !!rowOf('telegram', oBoth);

      // every message counts; the last fifth of the month is kept for orders; test messages are rationed
      const used0 = (await adm('zalo')).quota.used;
      const t1 = await req('/api/shops/me/zalo/test', { method: 'POST', headers: H });
      const t2 = await req('/api/shops/me/zalo/test', { method: 'POST', headers: H });
      await zl.processOutbox();
      const used1 = (await adm('zalo')).quota.used;
      process.env.ZALO_MONTHLY_LIMIT = String(Math.ceil(used1 / 0.8));
      const tight = await adm('zalo');
      const sT = Z.n('sendMessage');
      const wrongWhenTight = zl.applyUpdates([zlUpd('m-20', 'u-950', 'ABCDE99999')]);
      for (const r of wrongWhenTight) await zl.sendReply(r);
      const oTight = await order();
      await zl.processOutbox();
      const tightOk = t1.status === 202 && t2.status === 429 && used1 > used0 && tight.quota.tight === true && Z.n('sendMessage') === sT + 1 && rowOf('zalo', oTight).status === 'SENT';
      // the server's own limit reached: nothing more goes to Zalo, the alert goes to Telegram
      process.env.ZALO_MONTHLY_LIMIT = String((await adm('zalo')).quota.used);
      const sG = Z.n('sendMessage');
      const oGone = await order();
      await zl.processOutbox();
      const inbox = (await req('/api/admin/inbox', { headers: admH })).data;
      const goneOk = Z.n('sendMessage') === sG && !rowOf('zalo', oGone) && !!rowOf('telegram', oGone) && (inbox.system || []).some((x) => x.type === 'ZALO_FAILED');
      delete process.env.ZALO_MONTHLY_LIMIT;

      // Zalo says the quota is used up (429, here inside an HTTP 200 body): the channel pauses, the waiting
      // alerts move to Telegram once, and only Admin reopens it
      const oQ1 = await order();
      const oQ2 = await order();
      Z.script = [{ status: 200, data: { ok: false, error_code: 429, description: 'quota exceeded' } }];
      const sQ = Z.n('sendMessage');
      await zl.processOutbox();
      await zl.processOutbox();
      const paused = await adm('zalo');
      const moved = rowOf('zalo', oQ1).status === 'CANCELLED' && rowOf('zalo', oQ2).status === 'CANCELLED' && rowOf('telegram', oQ1).failoverOf === 'zalo' && !!rowOf('telegram', oQ2) && box('telegram').filter((m) => m.orderCode === oQ1.data.order.orderCode).length === 1;
      const oQ3 = await order();
      const testPaused = await req('/api/shops/me/zalo/test', { method: 'POST', headers: H });
      const noAuthResume = await req('/api/admin/zalo/resume', { method: 'POST' });
      const resume = await req('/api/admin/zalo/resume', { method: 'POST', headers: admH });
      const resume2 = await req('/api/admin/zalo/resume', { method: 'POST', headers: admH });
      const oQ4 = await order();
      await zl.processOutbox();
      const quotaOk = Z.n('sendMessage') === sQ + 2 && paused.paused && paused.paused.reason === 'QUOTA' && moved && !rowOf('zalo', oQ3) && !!rowOf('telegram', oQ3) && [429, 503].includes(testPaused.status) && noAuthResume.status === 401 && resume.status === 200 && resume.data.paused === null && resume2.status === 409 && rowOf('zalo', oQ4).status === 'SENT' && store.loadDb().auditLogs.some((x) => x.action === 'ZALO_PAUSED') && store.loadDb().auditLogs.some((x) => x.action === 'ZALO_RESUMED');
      await tg.processOutbox();

      // 423: the text is refused; once more without the shop name, then given up and handed to Telegram
      const o423 = await order();
      const shopName = store.loadDb().shops.find((x) => x.id === v44Shop).shopName;
      Z.script = [{ status: 423, data: { ok: false, error_code: 423, description: 'content blocked' } }];
      await zl.processOutbox();
      await zl.processOutbox();
      const twoTexts = Z.texts().slice(-2);
      const o423b = await order();
      Z.script = [{ status: 423, data: { ok: false, error_code: 423 } }, { status: 423, data: { ok: false, error_code: 423 } }];
      await zl.processOutbox();
      await zl.processOutbox();
      const contentOk = twoTexts[0].includes(shopName) && !twoTexts[1].includes(shopName) && twoTexts[1].includes(o423.data.order.orderCode) && rowOf('zalo', o423).status === 'SENT' && rowOf('zalo', o423b).status === 'DEAD' && rowOf('telegram', o423b).failoverOf === 'zalo';

      // 503 is retried; 422 (the owner no longer lets the bot write) ends the link and Telegram takes over
      const o503 = await order();
      Z.script = [{ status: 503, data: { ok: false, error_code: 503 } }];
      const r503 = await zl.processOutbox();
      setMeta((m, d) => { d.telegramOutbox.find((x) => x.channel === 'zalo' && x.orderCode === o503.data.order.orderCode).nextAt = new Date().toISOString(); });
      Z.script = [{ status: 200, data: { ok: false, error_code: 422, description: 'not allowed' } }];
      await zl.processOutbox();
      const z422 = await st('zalo');
      const errOk = r503.retried === 1 && rowOf('zalo', o503).status === 'DEAD' && z422.linked === false && z422.unlinkedReason === 'BLOCKED' && rowOf('telegram', o503).failoverOf === 'zalo' && (await st('telegram')).linked === true;

      // 401: the channel stops and says so; polling 408 is not an error
      zl.applyUpdates([zlUpd('m-30', 'u-778', (await codeReq('zalo')).data.code)]);
      await zl.pollOnce();
      const quiet = (await adm('zalo')).pollError == null;
      await setMode('zalo');
      const o401 = await order();
      Z.script = [{ status: 401, data: { ok: false, error_code: 401, description: 'Unauthorized' } }];
      Z.me = { status: 401, data: { ok: false, error_code: 401 } };
      await zl.processOutbox();
      const down = await adm('zalo');
      const haltZ = quiet && /401/.test(String(down.botError)) && rowOf('zalo', o401).status === 'CANCELLED' && rowOf('telegram', o401).failoverOf === 'zalo';
      Z.me = zlMe('zbot-1', 'Siri Nono QA');
      await zl.ensureBot(true);
      await zl.setupUpdates(true);

      // webhook: https and a secret; Zalo's own verification result is read; the secret is compared; a repeat is ignored
      const prevB = process.env.PUBLIC_BASE_URL;
      process.env.PUBLIC_BASE_URL = 'https://qa.example.vn';
      process.env.ZALO_WEBHOOK_SECRET = 'qa-zalo-secret-0123456789';
      Z.hook = { status: 200, data: { ok: true, result: { url: 'https://qa.example.vn/api/zalo/webhook', verification: { ok: false, status: 500 } } } };
      const badVerify = await zl.setupUpdates(true);
      Z.hook = { status: 200, data: { ok: true, result: { url: 'https://qa.example.vn/api/zalo/webhook', verification: { ok: true, status: 200 } } } };
      const goodVerify = await zl.setupUpdates(true);
      const hookCall = Z.calls.filter((c) => c.method === 'setWebhook').pop();
      const zHook = (secret, body) => req('/api/zalo/webhook', { method: 'POST', headers: secret ? { 'x-bot-api-secret-token': secret } : {}, body: JSON.stringify(body) });
      const w0 = await zHook('', zlUpd('m-40', 'u-778', '/stop'));
      const w1 = await zHook('wrong-secret-0123456789', zlUpd('m-40', 'u-778', '/stop'));
      const stillLinked = (await st('zalo')).linked === true;
      const w2 = await zHook('qa-zalo-secret-0123456789', zlUpd('m-40', 'u-778', '/stop'));
      await sleep(100);
      const stopped = (await st('zalo')).linked === false;
      const hookOk = badVerify === false && goodVerify === true && hookCall.payload.url === 'https://qa.example.vn/api/zalo/webhook' && hookCall.payload.secret_token === 'qa-zalo-secret-0123456789' && w0.status === 404 && w1.status === 404 && stillLinked && w2.status === 200 && stopped;
      delete process.env.ZALO_WEBHOOK_SECRET;
      // production: polling only when asked for by name
      const savedEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = 'production';
      const prodNoHook = await zl.setupUpdates(true);
      process.env.ZALO_ALLOW_POLLING = '1';
      const prodPoll = await zl.setupUpdates(true);
      delete process.env.ZALO_ALLOW_POLLING;
      process.env.NODE_ENV = savedEnv;
      if (prevB === undefined) delete process.env.PUBLIC_BASE_URL; else process.env.PUBLIC_BASE_URL = prevB;
      await zl.setupUpdates(true);
      const prodOk = prodNoHook === false && prodPoll === true;

      // pilot list of its own, password change ends both links, restore forgets Zalo state too
      zl.applyUpdates([zlUpd('m-50', 'u-779', (await codeReq('zalo')).data.code)]);
      process.env.ZALO_PILOT_SHOPS = '';
      const zClosed = (await st('zalo')).available === false && (await st('telegram')).available === true;
      process.env.ZALO_PILOT_SHOPS = '*';
      const admZ = await adm('zalo');
      const admOk = admZ.links.some((l) => l.shopId === v44Shop) && !/u-779|chatId/.test(JSON.stringify(admZ)) && admZ.quota.used > 0 && !/u-77\d/.test(JSON.stringify(store.loadDb().auditLogs.filter((x) => /^ZALO/.test(x.action))));
      store.saveDb(store.loadDb());
      const bk = await ops.backupDb(store.DB_PATH, path.join(os.tmpdir(), `qa-zl-bk195-${process.pid}`), 3);
      const rdb = path.join(os.tmpdir(), 'qa-zl-restore-' + Date.now() + '.sqlite');
      await ops.restoreDb(bk.path, rdb);
      const Database = require('better-sqlite3');
      const rd = new Database(rdb, { readonly: true });
      const restoredPause = JSON.parse((rd.prepare("SELECT value FROM meta WHERE key = 'zaloPaused'").get() || { value: 'null' }).value);
      const keptQuota = !!rd.prepare("SELECT 1 FROM meta WHERE key = 'zaloQuota'").get();
      const left = rd.prepare("SELECT COUNT(*) AS n FROM meta WHERE (key LIKE 'zalo%' OR key LIKE 'telegram%') AND key NOT IN ('zaloQuota', 'zaloPaused')").get().n + rd.prepare('SELECT COUNT(*) AS n FROM telegram_links').get().n + rd.prepare('SELECT COUNT(*) AS n FROM telegram_outbox').get().n;
      rd.close();
      const pw = await req('/api/shops/me', { method: 'PATCH', headers: H, body: JSON.stringify({ password: 'Matkhau-v44-moi2', currentPassword: 'Matkhau-v44-moi' }) });
      const H2 = { Authorization: 'Bearer ' + pw.data.token };
      const afterPw = [(await req('/api/shops/me/zalo', { headers: H2 })).data, (await req('/api/shops/me/telegram', { headers: H2 })).data];
      const lifeOk = zClosed && admOk && left === 0 && keptQuota && restoredPause && restoredPause.reason === 'RESTORED' && afterPw.every((x) => x.linked === false && x.unlinkedReason === 'PASSWORD');
      tg.setTransport(null);
      zl.setTransport(null);

      if (process.env.QA_DBG) console.log('DBG195', JSON.stringify({ linkOk, sendOk, modeOk, tightOk, goneOk, quotaOk, contentOk, errOk, haltZ, hookOk, prodOk, lifeOk }));
      assert(
        linkOk && sendOk && modeOk && tightOk && goneOk && quotaOk && contentOk && errOk && haltZ && hookOk && prodOk && lifeOk,
        '195. V4.8.5: Zalo Bot alerts: private text from a person links with a Zalo-only code, ids kept as strings, repeats ignored, strangers get no answer; one alert per order on the chosen app, both only when asked; every message is counted, the last fifth of the monthly budget is kept for orders; 429 pauses the channel until Admin reopens it and waiting alerts move to Telegram once; 423 is retried once without the shop name; 503 retried, 422 ends the link, 401 stops the channel; webhook needs https, its secret and a passed verification, and production does not poll unless told to; pilot list, password change and restore cover Zalo'
      );

      // ---- 196: V4.8.6 review fixes ----
      {
        const H6 = H2;
        const st6 = async (c) => (await req('/api/shops/me/' + c, { headers: H6 })).data;
        const code6 = async (c) => (await req('/api/shops/me/' + c + '/link-code', { method: 'POST', headers: H6 })).data.code;
        const setMode6 = (mode) => req('/api/shops/me/alerts', { method: 'PUT', headers: H6, body: JSON.stringify({ mode }) });
        const bad400 = () => ({ status: 400, data: { ok: false, error_code: 400, description: 'bad request' } });
        const T6 = fake(tg, tgMe(7001, 'qa_siri_bot'), { status: 200, data: { ok: true, result: { message_id: 9 } } }, { status: 200, data: { ok: true, result: [] } });
        const Z6 = fake(zl, zlMe('zbot-1', 'Siri Nono QA'), { status: 200, data: { ok: true, result: { message_id: 'zm-6' } } }, { status: 200, data: { ok: false, error_code: 408 } });
        await tg.ensureBot(true);
        await tg.setupUpdates(true);
        await zl.ensureBot(true);
        await zl.setupUpdates(true);
        tg.applyUpdates([tgUpd(960001, 6061, await code6('telegram'))]);
        zl.applyUpdates([zlUpd('m-600', 'u-600', await code6('zalo'))]);
        await setMode6('zalo');
        const linked6 = (await st6('zalo')).linked === true && (await st6('telegram')).linked === true;

        // HTTP 200 with ok:false and no error number is not "sent"; accepted without a message id may have arrived:
        // neither retried, nor handed to Telegram, nor requeued
        const oA = await order();
        Z6.script = [{ status: 200, data: { ok: false } }];
        await zl.processOutbox();
        const rA = rowOf('zalo', oA);
        const notSent = rA.status === 'PENDING' && rA.attempts === 1;
        setMeta((m, d) => { d.telegramOutbox.find((x) => x.id === rA.id).nextAt = new Date().toISOString(); });
        Z6.script = [{ status: 200, data: { ok: true, result: {} } }];
        await zl.processOutbox();
        const rqA = await req('/api/admin/zalo/requeue', { method: 'POST', headers: admH });
        const rA2 = rowOf('zalo', oA);
        const classOk = linked6 && notSent && rA2.status === 'DEAD' && rA2.maybeSent === true && !rowOf('telegram', oA) && rqA.status === 200 && (await adm('zalo')).failures.some((f) => f.orderCode === oA.data.order.orderCode && f.maybeSent);

        // the 10-minute recheck: a 503 keeps the bot; a 401 (here inside an HTTP 200 body) stops it
        const realNow = Date.now;
        Z6.me = { status: 503, data: { ok: false, error_code: 503, description: 'maintenance' } };
        Date.now = () => realNow() + 11 * 60 * 1000;
        const keep = await zl.ensureBot();
        Date.now = realNow;
        const keptAdm = await adm('zalo');
        Z6.me = { status: 200, data: { ok: false, error_code: 401, description: 'Unauthorized' } };
        Date.now = () => realNow() + 22 * 60 * 1000;
        await zl.ensureBot();
        Date.now = realNow;
        const refusedAdm = await adm('zalo');
        Z6.me = zlMe('zbot-1', 'Siri Nono QA');
        await zl.ensureBot(true);
        await zl.setupUpdates(true);
        const recheckOk = keep === true && keptAdm.ready === true && !keptAdm.botError && /401/.test(String(refusedAdm.botError)) && (await adm('zalo')).ready === true;

        // webhook registered but Zalo's own check of it failed (or is missing): Zalo is not the app for new alerts,
        // and what waits there goes to Telegram
        const oW = await order();
        const prevB6 = process.env.PUBLIC_BASE_URL;
        process.env.PUBLIC_BASE_URL = 'https://qa.example.vn';
        process.env.ZALO_WEBHOOK_SECRET = 'qa-zalo-secret-0123456789';
        Z6.hook = { status: 200, data: { ok: true, result: { url: 'https://qa.example.vn/api/zalo/webhook' } } };
        const noVer = await zl.setupUpdates(true);
        const verErr = (await adm('zalo')).hookError;
        Z6.hook = { status: 200, data: { ok: true, result: { url: 'https://qa.example.vn/api/zalo/webhook', verification: { ok: false, url: 'https://qa.example.vn/api/zalo/webhook', outcome: 'webhook.http.403', hint: 'Your server or CDN rejected the request with 403.' } } } };
        await zl.setupUpdates(true);
        const hookErr = (await adm('zalo')).hookError;
        const oH = await order();
        const sH = Z6.n('sendMessage');
        await zl.processOutbox();
        await tg.processOutbox();
        const hookFailOk = noVer === false && /verification/.test(String(verErr)) && /webhook\.http\.403/.test(String(hookErr)) && !rowOf('zalo', oH) && rowOf('telegram', oH).status === 'SENT' && rowOf('zalo', oW).status === 'CANCELLED' && rowOf('telegram', oW).status === 'SENT' && Z6.n('sendMessage') === sH;
        delete process.env.ZALO_WEBHOOK_SECRET;
        if (prevB6 === undefined) delete process.env.PUBLIC_BASE_URL; else process.env.PUBLIC_BASE_URL = prevB6;
        Z6.hook = { status: 200, data: { ok: true, result: true } };
        await zl.setupUpdates(true);

        // handed to Telegram: never requeued on Zalo
        const oF = await order();
        Z6.script = [bad400()];
        await zl.processOutbox();
        await tg.processOutbox();
        const rqF = await req('/api/admin/zalo/requeue', { method: 'POST', headers: admH });
        const failOk = rqF.status === 200 && rowOf('zalo', oF).status === 'DEAD' && rowOf('zalo', oF).failedOver === true && rowOf('telegram', oF).status === 'SENT' && Z6.n('sendMessage') === sH + 1;

        // Telegram re-linked to another chat after the order: the alert is not handed to that chat
        const oS = await order();
        tg.applyUpdates([tgUpd(960002, 6062, await code6('telegram'))]);
        Z6.script = [bad400()];
        await zl.processOutbox();
        const snapOk = rowOf('zalo', oS).status === 'DEAD' && !rowOf('telegram', oS) && !rowOf('zalo', oS).failedOver;

        // the same alert already ended on Telegram: it is not counted as handed over
        await setMode6('both');
        const oD = await order();
        await setMode6('zalo');
        T6.script = [{ status: 400, data: { ok: false, description: 'Bad Request: x' } }];
        await tg.processOutbox();
        Z6.script = [bad400()];
        await zl.processOutbox();
        const dupOk = rowOf('telegram', oD).status === 'DEAD' && rowOf('zalo', oD).status === 'DEAD' && !rowOf('zalo', oD).failedOver && box('telegram').filter((m) => m.orderCode === oD.data.order.orderCode).length === 1;

        // the last message of the month is taken by one sender only, even when two send at once
        const u0 = (await adm('zalo')).quota.used;
        process.env.ZALO_MONTHLY_LIMIT = String(u0 + 1);
        Z6.slow = 50;
        const s0 = Z6.n('sendMessage');
        await Promise.all([zl.sendReply({ chatId: 'u-600', text: 'a' }), zl.sendReply({ chatId: 'u-600', text: 'b' })]);
        Z6.slow = 0;
        const qAdm = await adm('zalo');
        delete process.env.ZALO_MONTHLY_LIMIT;
        const reserveOk = Z6.n('sendMessage') === s0 + 1 && qAdm.quota.used === u0 + 1;

        // another bot behind the token: what the old one had waiting goes to Telegram
        const oB = await order();
        Z6.me = zlMe('zbot-2', 'Siri Nono QA');
        await zl.ensureBot(true);
        await zl.processOutbox();
        const botChOk = rowOf('zalo', oB).status === 'CANCELLED' && rowOf('zalo', oB).lastError === 'BOT_CHANGED · FAILOVER' && !!rowOf('telegram', oB) && rowOf('telegram', oB).failoverOf === 'zalo';

        // a person's message without is_bot still links
        const noFlag = zl.applyUpdates([zlUpd('m-610', 'u-610', await code6('zalo'), { from: { id: 'u-610', display_name: 'Chủ shop' } })]);
        const flagOk = noFlag.length === 1 && (await st6('zalo')).linked === true;

        tg.setTransport(null);
        zl.setTransport(null);
        if (process.env.QA_DBG || !(classOk && recheckOk && hookFailOk && failOk && snapOk && dupOk && reserveOk && botChOk && flagOk)) console.log('DBG196', JSON.stringify({ classOk, recheckOk, hookFailOk, failOk, snapOk, dupOk, reserveOk, botChOk, flagOk, verErr, hookErr }));
        assert(
          classOk && recheckOk && hookFailOk && failOk && snapOk && dupOk && reserveOk && botChOk && flagOk,
          '196. V4.8.6: Zalo: an HTTP 200 without ok:true is never "sent", and one without a message id is neither resent, handed over nor requeued; a 503 on the bot recheck keeps the bot, a 401 stops it; a webhook Zalo could not reach (or did not confirm) keeps new and waiting alerts on Telegram; alerts handed to the other app are not requeued; nothing is handed to a chat linked after the order or onto an alert that already ended there; the last message of the month goes to one sender only; a changed bot hands its waiting alerts over; a person without is_bot links'
        );
      }
      // ---- 197: V4.8.7 review fixes ----
      {
        const H7 = H2;
        setMeta((m, d) => { const p = d.products.find((x) => x.id === pid); p.stockQty = 500; p.inStock = true; });
        const st7 = async (c) => (await req('/api/shops/me/' + c, { headers: H7 })).data;
        const code7 = async (c) => (await req('/api/shops/me/' + c + '/link-code', { method: 'POST', headers: H7 })).data.code;
        const setMode7 = (mode) => req('/api/shops/me/alerts', { method: 'PUT', headers: H7, body: JSON.stringify({ mode }) });
        const T7 = fake(tg, tgMe(7001, 'qa_siri_bot'), { status: 200, data: { ok: true, result: { message_id: 9 } } }, { status: 200, data: { ok: true, result: [] } });
        const Z7 = fake(zl, zlMe('zbot-2', 'Siri Nono QA'), { status: 200, data: { ok: true, result: { message_id: 'zm-7' } } }, { status: 200, data: { ok: false, error_code: 408 } });
        await tg.ensureBot(true);
        await tg.setupUpdates(true);
        await zl.ensureBot(true);
        await zl.setupUpdates(true);
        tg.applyUpdates([tgUpd(970001, 6071, await code7('telegram'))]);
        zl.applyUpdates([zlUpd('m-700', 'u-700', await code7('zalo'))]);
        await setMode7('zalo');
        const linked7 = (await st7('zalo')).linked === true && (await st7('telegram')).linked === true;
        const realNow = Date.now;

        // no answer in time or a cut connection may have arrived: not sent again, not handed over, not requeued;
        // a connection refused before sending is tried again
        const sendOnce = async (ch, step) => {
          const o = await order();
          (ch === 'zalo' ? Z7 : T7).script = [step];
          await (ch === 'zalo' ? zl : tg).processOutbox();
          return o;
        };
        const oT = await sendOnce('zalo', Object.assign(new Error('aborted'), { name: 'AbortError' }));
        const oN = await sendOnce('zalo', new Error('socket hang up'));
        const oC = await sendOnce('zalo', { status: 200, data: { ok: false, error_code: 200, result: { message_id: 'zm-x' } } });
        const oU = await sendOnce('zalo', { status: 200, data: {} });
        const oR = await sendOnce('zalo', Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNREFUSED' } }));
        const o502 = await sendOnce('zalo', { status: 502, data: {} });
        const o503 = await sendOnce('zalo', { status: 503, data: { ok: false, error_code: 503, description: 'maintenance' } });
        // stopped mid-send: the lease ran out with the row still marked as being sent
        const oK = await order();
        setMeta((m, d) => { const x = d.telegramOutbox.find((y) => y.orderCode === oK.data.order.orderCode && y.channel === 'zalo'); x.sendingAt = new Date(Date.now() - 120000).toISOString(); x.leaseUntil = new Date(Date.now() - 1000).toISOString(); x.attempts = 1; });
        const sK = Z7.n('sendMessage');
        await zl.processOutbox();
        const crashOk = Z7.n('sendMessage') === sK && rowOf('zalo', oK).status === 'DEAD' && rowOf('zalo', oK).maybeSent === true && rowOf('zalo', oK).lastError === 'UNSURE 0 RESTART' && !rowOf('telegram', oK);
        await req('/api/admin/zalo/requeue', { method: 'POST', headers: admH });
        await zl.processOutbox();
        const unsure = (o, re) => { const r = rowOf('zalo', o); return r.status === 'DEAD' && r.maybeSent === true && r.attempts === 1 && re.test(r.lastError) && !rowOf('telegram', o); };
        const rR = rowOf('zalo', oR);
        await setMode7('telegram');
        const oG = await sendOnce('telegram', { status: 200, data: { ok: true, result: {} } });
        const rG = rowOf('telegram', oG);
        await setMode7('zalo');
        const unsureOk = linked7 && unsure(oT, /UNSURE 0 TIMEOUT/) && unsure(oN, /UNSURE 0 NETWORK/) && unsure(oU, /UNSURE 200 unclear/) && rowOf('zalo', oC).status === 'PENDING' && rowOf('zalo', oC).attempts === 1 && unsure(o502, /UNSURE 502 gateway/) && rowOf('zalo', o503).status === 'PENDING' && crashOk && !rowOf('zalo', oR).sendingAt && rR.status === 'PENDING' && rR.attempts === 1 && !rR.maybeSent &&
          rG.status === 'DEAD' && rG.maybeSent === true && !rowOf('zalo', oG);
        setMeta((m, d) => { d.telegramOutbox.find((x) => x.id === rR.id).nextAt = new Date().toISOString(); });
        await zl.processOutbox();
        let retriedOk = rowOf('zalo', oR).status === 'SENT';
        // still mid-send while Zalo is paused: not handed to Telegram, and closed as maybe-sent once the lease ends
        const oP = await order();
        const rowP = (d) => d.telegramOutbox.find((y) => y.orderCode === oP.data.order.orderCode && y.channel === 'zalo');
        setMeta((m, d) => { const x = rowP(d); x.sendingAt = new Date(Date.now() - 5000).toISOString(); x.leaseUntil = new Date(Date.now() + 60000).toISOString(); x.attempts = 1; d.telegramOutbox.forEach((y) => { if (y !== x && y.status === 'PENDING') y.status = 'CANCELLED'; }); m.zaloPaused = { reason: 'QUOTA', since: new Date().toISOString(), detail: 'qa' }; });
        await zl.processOutbox();
        const midKept = rowOf('zalo', oP).status === 'PENDING' && !rowOf('telegram', oP);
        setMeta((m, d) => { rowP(d).leaseUntil = new Date(Date.now() - 1000).toISOString(); m.zaloPaused = null; });
        await zl.processOutbox();
        const midOk = midKept && rowOf('zalo', oP).status === 'DEAD' && rowOf('zalo', oP).lastError === 'UNSURE 0 RESTART' && !rowOf('telegram', oP);
        retriedOk = retriedOk && midOk;

        // after a restore Admin enters the month's count from the bot manager before Zalo sends again
        setMeta((m) => { m.zaloPaused = { reason: 'RESTORED', since: new Date().toISOString(), detail: 'qa' }; });
        const rs0 = await req('/api/admin/zalo/resume', { method: 'POST', headers: admH, body: '{}' });
        const rs1 = await req('/api/admin/zalo/resume', { method: 'POST', headers: admH, body: JSON.stringify({ used: 'abc' }) });
        const rsBad = [];
        for (const used of ['', '   ', [], true, null, '12a', -1, 1.5, '1e3']) {
          rsBad.push((await req('/api/admin/zalo/resume', { method: 'POST', headers: admH, body: JSON.stringify({ used }) })).status);
        }
        const rs2 = await req('/api/admin/zalo/resume', { method: 'POST', headers: admH, body: JSON.stringify({ used: ' 12 ' }) });
        const resumeLog = store.loadDb().auditLogs.find((l) => l.action === 'ZALO_RESUMED' && /used \d+ -> 12/.test(l.detail));
        const resumeOk = rsBad.every((x) => x === 400) && rs0.status === 400 && rs0.data.code === 'ZALO_USED_REQUIRED' && rs1.status === 400 && rs2.status === 200 && rs2.data.quota.used === 12 && !rs2.data.paused && !!resumeLog;

        // Admin asks for a check now; a Telegram 401 inside the body stops the bot like an HTTP 401
        const rc = await req('/api/admin/zalo/recheck', { method: 'POST', headers: admH });
        const rcLog = store.loadDb().auditLogs.find((l) => l.action === 'ZALO_RECHECK');
        T7.me = { status: 200, data: { ok: false, error_code: 401, description: 'Unauthorized' } };
        Date.now = () => realNow() + 11 * 60 * 1000;
        const tgKeep = await tg.ensureBot();
        Date.now = realNow;
        const tgRefused = (await adm('telegram')).botError;
        T7.me = tgMe(7001, 'qa_siri_bot');
        await tg.ensureBot(true);
        await tg.setupUpdates(true);
        const adminOk = rc.status === 200 && rc.data.ready === true && rcLog && rcLog.detail === 'ready' && tgKeep === false && /getMe 200 Unauthorized/.test(String(tgRefused)) && (await adm('telegram')).ready === true;

        // Zalo's setWebhook answer as documented (verification.ok and/or outcome "webhook.ok") is accepted;
        // an outcome other than webhook.ok is refused
        const prevB7 = process.env.PUBLIC_BASE_URL;
        process.env.PUBLIC_BASE_URL = 'https://qa.example.vn';
        process.env.ZALO_WEBHOOK_SECRET = 'qa-zalo-secret-0123456789';
        const url7 = 'https://qa.example.vn/api/zalo/webhook';
        const ver = (v) => ({ status: 200, data: { ok: true, result: { url: url7, updated_at: 1749538250568, verification: v } } });
        Z7.hook = ver({ ok: true, url: url7, outcome: 'webhook.ok', hint: 'Your endpoint responded successfully.' });
        const vOfficial = await zl.setupUpdates(true);
        Z7.hook = ver({ url: url7, outcome: 'webhook.ok', hint: 'Your endpoint responded successfully.' });
        const vOutcome = await zl.setupUpdates(true);
        Z7.hook = ver({ url: url7, outcome: 'webhook.http.403', hint: 'rejected' });
        const vBad = await zl.setupUpdates(true);
        const vBadErr = (await adm('zalo')).hookError;
        Z7.hook = ver({ ok: true, url: url7, outcome: 'webhook.ok', hint: 'ok' });
        await zl.setupUpdates(true);
        const verOk = vOfficial === true && vOutcome === true && vBad === false && /webhook\.http\.403 rejected/.test(String(vBadErr)) && (await adm('zalo')).ready === true;

        // every 30 minutes the registered webhook is asked about: changed outside, it is registered again;
        // no clear answer keeps it
        const sw0 = Z7.n('setWebhook');
        Z7.info = { status: 200, data: { ok: true, result: { url: 'https://other.example/hook' } } };
        Date.now = () => realNow() + 31 * 60 * 1000;
        const ttl1 = await zl.setupUpdates();
        Date.now = realNow;
        const sw1 = Z7.n('setWebhook');
        Z7.info = { status: 0, data: { description: 'TIMEOUT' } };
        Date.now = () => realNow() + 62 * 60 * 1000;
        const ttl2 = await zl.setupUpdates();
        Date.now = realNow;
        Z7.info = null;
        const ttlAdm = await adm('zalo');
        const ttlOk = ttl1 === true && sw1 === sw0 + 1 && ttl2 === true && Z7.n('setWebhook') === sw1 && Z7.n('getWebhookInfo') >= 2 && ttlAdm.hookChanged >= 1 && ttlAdm.ready === true && !!ttlAdm.hookCheckedAt;

        // the webhook takes nothing from a bot the service has not confirmed for 20 minutes, even while
        // temporary errors keep it from being refused
        const hookPost = () => req('/api/zalo/webhook', { method: 'POST', headers: { 'x-bot-api-secret-token': 'qa-zalo-secret-0123456789' }, body: JSON.stringify(zlUpd('m-790', 'u-790', 'xin chao')) });
        const fresh = await hookPost();
        Z7.me = { status: 503, data: { ok: false, error_code: 503, description: 'maintenance' } };
        T7.me = Z7.me;
        Date.now = () => realNow() + 11 * 60 * 1000;
        await zl.ensureBot();
        await tg.ensureBot();
        Date.now = () => realNow() + 22 * 60 * 1000;
        await zl.ensureBot();
        await tg.ensureBot();
        const staleHook = await hookPost();
        const staleCode = await req('/api/shops/me/zalo/link-code', { method: 'POST', headers: H7 });
        // polling (Telegram here) follows the same rule
        const gu0 = T7.n('getUpdates');
        await tg.pollOnce();
        const gu1 = T7.n('getUpdates');
        Date.now = realNow;
        Z7.me = zlMe('zbot-2', 'Siri Nono QA');
        T7.me = tgMe(7001, 'qa_siri_bot');
        await zl.ensureBot(true);
        await tg.ensureBot(true);
        await tg.pollOnce();
        const pollOk = gu1 === gu0 && T7.n('getUpdates') === gu1 + 1;
        const freshAgain = await hookPost();
        const freshOk = fresh.status === 200 && staleHook.status === 503 && staleCode.status === 503 && staleCode.data.code === 'ZALO_BOT_UNVERIFIED' && freshAgain.status === 200 && pollOk;
        delete process.env.ZALO_WEBHOOK_SECRET;
        if (prevB7 === undefined) delete process.env.PUBLIC_BASE_URL; else process.env.PUBLIC_BASE_URL = prevB7;
        Z7.hook = { status: 200, data: { ok: true, result: true } };
        await zl.setupUpdates(true);

        // another bot with nowhere to hand the alert to: kept as failed for Admin, not silently cancelled
        setMeta((m, d) => { d.telegramLinks = d.telegramLinks.filter((l) => (l.channel || 'telegram') !== 'telegram'); });
        const oX = await order();
        Z7.me = zlMe('zbot-3', 'Siri Nono QA');
        await zl.ensureBot(true);
        await zl.processOutbox();
        const rX = rowOf('zalo', oX);
        const keepOk = rX.status === 'DEAD' && rX.lastError === 'BOT_CHANGED' && !rowOf('telegram', oX) && (await adm('zalo')).failures.some((f) => f.orderCode === oX.data.order.orderCode);

        tg.setTransport(null);
        zl.setTransport(null);
        if (process.env.QA_DBG || !(unsureOk && retriedOk && resumeOk && adminOk && verOk && ttlOk && freshOk && keepOk)) console.log('DBG197', JSON.stringify({ crashOk, midOk, unsureOk, retriedOk, resumeOk, adminOk, verOk, ttlOk, freshOk, keepOk, rs2q: rs2.data.quota, resumeLog, rc: rc.status, rcReady: rc.data.ready, rcLog, tgKeep, tgRefused, rs0: rs0.data, rs2: rs2.status, vBadErr, sw0, sw1, ttlAdm: { c: ttlAdm.hookChanged, r: ttlAdm.ready }, fresh: fresh.status, staleHook: staleHook.status, gu0, gu1, rX }));
        assert(
          unsureOk && retriedOk && resumeOk && adminOk && verOk && ttlOk && freshOk && keepOk,
          '197. V4.8.7: a send that may have arrived (timeout, cut connection, unclear HTTP 200, accepted without message id, on Zalo and Telegram) is neither resent, handed over nor requeued, while a refused connection is retried; Admin enters the month\'s Zalo count to resume after a restore (audited) and can recheck bot and webhook; a 401 in a Telegram body stops the bot; Zalo\'s documented setWebhook answer is accepted and other outcomes refused; the webhook is re-asked every 30 minutes and registered again when changed outside; the webhook refuses updates when the bot has not been confirmed for 20 minutes; an alert of a replaced bot with no other app stays failed for Admin'
        );
      }

      // ---- 198: V4.9.0 browser notifications (Web Push) ----
      {
        const wp = require('../server/webpush');
        const wpLib = require('web-push');
        const cr = require('crypto');
        const vk = wpLib.generateVAPIDKeys();
        const FCM = 'https://fcm.googleapis.com/fcm/send/';
        const ecdh = () => { const e = cr.createECDH('prime256v1'); e.generateKeys(); return e.getPublicKey().toString('base64url'); };
        const authKey = () => cr.randomBytes(16).toString('base64url');
        const subOf = (ep) => ({ endpoint: ep, keys: { p256dh: ecdh(), auth: authKey() } });
        const W = (p, o = {}) => req('/api/shops/me/webpush' + p, { headers: H2, ...o });
        const sub = (sb, label, h = H2) => req('/api/shops/me/webpush', { method: 'POST', headers: h, body: JSON.stringify({ subscription: sb, label }) });
        const wbox = () => (store.loadDb().telegramOutbox || []).filter((m) => m.channel === 'webpush');
        const wrow = (o, sb) => { const sid = (subsDb().find((x) => x.endpoint === sb.endpoint) || {}).id; return wbox().find((m) => m.orderCode === o.data.order.orderCode && (!sid || m.subId === sid)); };
        const rowsOf = (o) => wbox().filter((m) => m.orderCode === o.data.order.orderCode);
        const subsDb = () => store.loadDb().pushSubscriptions || [];
        const cancelLeft = () => setMeta((m, d) => { for (const x of d.telegramOutbox || []) if (x.channel === 'webpush' && x.status === 'PENDING') x.status = 'CANCELLED'; });
        const setKeys = (k) => { process.env.WEBPUSH_VAPID_PUBLIC = k.publicKey; process.env.WEBPUSH_VAPID_PRIVATE = k.privateKey; process.env.WEBPUSH_SUBJECT = 'mailto:qa@sirinono.vn'; };
        const err = (code, message) => Object.assign(new Error(message || code), { code });
        cancelLeft();

        // no keys: off, no public key handed out
        const off = await sub(subOf(FCM + 'a0'), 'x');
        const offOk = off.status === 503 && off.data.code === 'WEBPUSH_OFF' && (await W('')).data.publicKey === null && rowsOf(await order()).length === 0;

        setKeys(vk);
        const sent = [];
        const plan = new Map();
        const fakeT = async (target, payload, opts) => {
          sent.push({ ep: target.endpoint, payload: JSON.parse(payload), opts });
          const q = plan.get(target.endpoint);
          const nx = q && q.shift();
          if (nx instanceof Error) throw nx;
          if (nx && nx.statusCode >= 300) throw new wpLib.WebPushError('Received unexpected response code', nx.statusCode, nx.headers || {}, '', target.endpoint);
          return nx || { statusCode: 201 };
        };
        wp.setTransport(fakeT);
        const sentTo = (sb) => sent.filter((x) => x.ep === sb.endpoint).length;
        process.env.WEBPUSH_PILOT_SHOPS = '';
        const np = await sub(subOf(FCM + 'p0'), 'x');
        const pilotOk = np.status === 403 && np.data.code === 'WEBPUSH_NOT_IN_PILOT';
        process.env.WEBPUSH_PILOT_SHOPS = v44Shop;

        // only the push services' hosts, https on 443, no user, no IP, no tricks; keys of the right size
        const badEps = ['http://fcm.googleapis.com/fcm/send/x', 'https://fcm.googleapis.com:8443/fcm/send/x', 'https://fcm.googleapis.com:443/fcm/send/x', 'https://user:pw@fcm.googleapis.com/fcm/send/x', 'https://169.254.169.254/latest', 'https://127.0.0.1/x', 'https://[::1]/x', 'https://push.apple.com.evil.example/x', 'https://evilpush.apple.com/x', 'https://push.apple.com/x', 'https://fcm.googleapis.com./fcm/send/x', 'https://FCM.googleapis.com/fcm/send/x', 'https://localhost/x', 'https://fcm.googleapis.com/' + 'a'.repeat(1100), 'https://fcm.googleapis.com/fcm/send/x#f', 'https://fcm.googleapis.com\\@evil.example/x', 'https://fcm.googleapis.com', 'https://evil.example/?fcm.googleapis.com/'];
        const badSt = [];
        for (const ep of badEps) badSt.push((await sub(subOf(ep), 'x')).status);
        for (const sb of [{ endpoint: FCM + 'k1', keys: { p256dh: authKey(), auth: authKey() } }, { endpoint: FCM + 'k2', keys: { p256dh: ecdh(), auth: ecdh() } }, { endpoint: FCM + 'k3', keys: { p256dh: Buffer.alloc(65, 5).toString('base64url'), auth: authKey() } }, { endpoint: FCM + 'k4' }, [FCM + 'k5']]) badSt.push((await sub(sb, 'x')).status);
        const hostsOk = ['https://web.push.apple.com/QGuQyavXutnMH', 'https://updates.push.services.mozilla.com/wpush/v2/gAAAA', 'https://wns2-par02p.notify.windows.com/w/?token=BQYAAA', FCM + 'eXyZ:APA91b', 'https://jmt17.google.com/fcm/send/cCx:APA91b'].every((e) => wp.endpointOk(e)) && ['https://jmt18.google.com/fcm/send/x', 'https://evil.google.com/fcm/send/x', 'https://google.com/fcm/send/x', 'https://jmt17.google.com.evil.example/x'].every((e) => !wp.endpointOk(e));
        const ipOk = ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.1.1', '0.0.0.0', '224.0.0.1', '::1', '::', 'fc00::1', 'fd12::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '64:ff9b::a00:1', 'not-an-ip'].every((a) => !wp.isPublicIp(a)) && ['142.250.66.10', '17.57.144.10', '2a00:1450:4001::200e'].every((a) => wp.isPublicIp(a));
        const lk = await new Promise((r) => wp.safeLookup('evil.example.com', {}, (e) => r(e && e.code)));
        const validOk = badSt.every((x) => x === 400) && hostsOk && ipOk && lk === 'UNSAFE_ADDRESS' && subsDb().length === 0;

        // two devices; endpoints and keys never come back out
        const A = subOf(FCM + 'devA-secret');
        const B = subOf('https://web.push.apple.com/devB-secret');
        const rA = await sub(A, 'Điện thoại <b>chủ</b>');
        const rB = await sub(B, 'iPad');
        const rA2 = await sub({ endpoint: A.endpoint, keys: { p256dh: ecdh(), auth: authKey() } }, 'Điện thoại chủ');
        A.keys = subsDb().find((x) => x.endpoint === A.endpoint).p256dh ? { p256dh: subsDb().find((x) => x.endpoint === A.endpoint).p256dh, auth: subsDb().find((x) => x.endpoint === A.endpoint).auth } : A.keys;
        const answers = JSON.stringify([rA.data, rB.data, rA2.data, (await W('')).data, (await req('/api/admin/webpush', { headers: admH })).data]);
        const logs = JSON.stringify(store.loadDb().auditLogs.slice(0, 40));
        const hideOk = rA.status === 200 && rB.status === 200 && rA2.data.devices.length === 2 && rB.data.publicKey === vk.publicKey && !/secret/.test(answers) && !answers.includes(A.keys.auth) && !answers.includes(A.keys.p256dh) && !answers.includes(vk.privateKey) && !rA.data.devices.some((d) => /[<>]/.test(d.label)) && logs.includes('WEBPUSH_SUBSCRIBED') && !/secret/.test(logs) && !logs.includes(A.keys.auth);

        // an order: one row per device; the lock screen says "new order" only (no code, total, customer)
        const o1 = await order();
        const r1 = rowsOf(o1);
        await wp.processOutbox();
        const p1 = sent.slice(-2);
        const code1 = o1.data.order.orderCode;
        const minimalOk = r1.length === 2 && new Set(r1.map((m) => m.dedupeKey)).size === 2 && rowsOf(o1).every((m) => m.status === 'SENT') && p1.length === 2 && new Set(p1.map((x) => x.ep)).size === 2 && p1.every((x) => x.payload.body === 'Cửa hàng có đơn mới. Mở Kênh Chủ Shop để xem.' && x.payload.url === '/?merchant=1' && !JSON.stringify(x.payload).includes(code1) && !JSON.stringify(x.payload).includes(o1.data.order.customerPhone) && x.opts.urgency === 'high' && x.opts.TTL > 86000 && x.opts.TTL <= 86400 && /^[A-Za-z0-9_-]{1,32}$/.test(x.opts.topic)) && p1[0].opts.topic === p1[1].opts.topic && !rowsOf(o1).some((m) => m.failoverOf);

        // the shop may choose to show the order code and total; the link is a same-site path without any token
        const badSet = await W('/settings', { method: 'PUT', body: JSON.stringify({ showDetails: 'yes' }) });
        await W('/settings', { method: 'PUT', body: JSON.stringify({ showDetails: true }) });
        const o2 = await order();
        await wp.processOutbox();
        const p2 = sent.slice(-2);
        const c2 = o2.data.order.orderCode;
        const detailOk = badSet.status === 400 && p2.length === 2 && p2.every((x) => x.payload.body.includes('#' + c2) && x.payload.url === '/?merchantOrder=' + encodeURIComponent(c2) && !/token|Bearer|https?:/i.test(x.payload.url) && !JSON.stringify(x.payload).includes(o2.data.order.customerPhone) && !JSON.stringify(x.payload).includes('Khách V44'));
        await W('/settings', { method: 'PUT', body: JSON.stringify({ showDetails: false }) });

        // 410: the device is gone and removed; 503 with Retry-After waits as told
        plan.set(A.endpoint, [{ statusCode: 410 }]);
        plan.set(B.endpoint, [{ statusCode: 503, headers: { 'retry-after': '120' } }]);
        const o3 = await order();
        const r3B = () => wrow(o3, B);
        const r3A = rowsOf(o3).find((m) => m.subId !== r3B().subId);
        await wp.processOutbox();
        const a3 = wbox().find((m) => m.id === r3A.id);
        const goneOk = a3.status === 'CANCELLED' && /410/.test(a3.lastError) && !subsDb().some((x) => x.endpoint === A.endpoint) && r3B().status === 'PENDING' && Date.parse(r3B().nextAt) - Date.now() > 100000 && store.loadDb().auditLogs.slice(0, 10).some((l) => l.action === 'WEBPUSH_DEVICE_REMOVED');
        cancelLeft();
        await sub(A, 'Điện thoại chủ');

        // no answer in time or a gateway error may have arrived: not sent again
        plan.set(A.endpoint, [err('', 'Socket timeout')]);
        plan.set(B.endpoint, [{ statusCode: 502 }]);
        const o4 = await order();
        await wp.processOutbox();
        const n4 = sent.length;
        await wp.processOutbox();
        const unsureOk = rowsOf(o4).length === 2 && rowsOf(o4).every((m) => m.status === 'DEAD' && m.maybeSent === true && /^UNSURE/.test(m.lastError)) && sent.length === n4;

        // refused before sending and 429 are tried again later (429 as told by Retry-After); 403/413 are final
        plan.set(A.endpoint, [err('ECONNREFUSED')]);
        plan.set(B.endpoint, [{ statusCode: 429, headers: { 'retry-after': '90' } }]);
        const o5 = await order();
        await wp.processOutbox();
        const n5 = sent.length;
        await wp.processOutbox();
        const w5A = wrow(o5, A);
        const w5B = wrow(o5, B);
        const waitOk = sent.length === n5 && w5A.status === 'PENDING' && /NOT_SENT/.test(w5A.lastError) && w5B.status === 'PENDING' && Date.parse(w5B.nextAt) - Date.now() > 80000;
        setMeta((m, d) => { for (const x of d.telegramOutbox) if (x.id === w5A.id) x.nextAt = new Date(Date.now() - 1000).toISOString(); });
        await wp.processOutbox();
        const retryOk = waitOk && wrow(o5, A).status === 'SENT' && wrow(o5, B).status === 'PENDING';
        cancelLeft();
        plan.set(A.endpoint, [{ statusCode: 403 }]);
        plan.set(B.endpoint, [{ statusCode: 413 }]);
        const o6 = await order();
        await wp.processOutbox();
        const termOk = rowsOf(o6).every((m) => m.status === 'DEAD' && !m.maybeSent) && subsDb().filter((x) => x.shopId === v44Shop).length === 2;

        // the server stopped while sending: may have arrived, not sent again
        const o7 = await order();
        const w7A = wrow(o7, A);
        setMeta((m, d) => { const x = d.telegramOutbox.find((y) => y.id === w7A.id); x.sendingAt = new Date(Date.now() - 120000).toISOString(); x.leaseUntil = new Date(Date.now() - 1000).toISOString(); x.attempts = 1; });
        const nA = sentTo(A);
        await wp.processOutbox();
        const restartOk = sentTo(A) === nA && wrow(o7, A).status === 'DEAD' && wrow(o7, A).maybeSent === true && wrow(o7, A).lastError === 'UNSURE 0 RESTART' && wrow(o7, B).status === 'SENT';

        // at most 5 devices
        for (let i = 3; i <= 5; i += 1) await sub(subOf(FCM + 'more' + i), 'Máy ' + i);
        const six = await sub(subOf(FCM + 'more6'), 'Máy 6');
        const maxOk = six.status === 409 && six.data.code === 'WEBPUSH_MAX_DEVICES' && subsDb().filter((x) => x.shopId === v44Shop).length === 5;

        // a shared phone: another shop registering the same browser takes it; the first shop's waiting alert is not sent there
        const s22 = await req('/api/auth/login', { method: 'POST', body: JSON.stringify({ login: '0905822022', password: '123456' }) });
        const H22 = { Authorization: 'Bearer ' + s22.data.token };
        process.env.WEBPUSH_PILOT_SHOPS = v44Shop + ',' + s22.data.shop.id;
        const o8 = await order();
        const w8A = wrow(o8, A);
        const mv = await sub(A, 'Máy chung', H22);
        const nA8 = sentTo(A);
        await wp.processOutbox();
        const w8 = wbox().find((m) => m.id === w8A.id);
        const moveOk = mv.status === 200 && subsDb().filter((x) => x.endpoint === A.endpoint).length === 1 && subsDb().find((x) => x.endpoint === A.endpoint).shopId === s22.data.shop.id && w8.status === 'CANCELLED' && w8.lastError === 'DEVICE_REMOVED' && sentTo(A) === nA8 && (await W('')).data.devices.length === 4;

        // test message, removing a device by id and by this browser's endpoint
        const tst0 = await W('/test', { method: 'POST', body: '{}' });
        const tst = await W('/test', { method: 'POST', body: JSON.stringify({ id: (await W('')).data.devices[0].id }) });
        await wp.processOutbox();
        const testOk = tst0.status === 400 && tst.status === 200 && tst.data.queued === 1 && sent.slice(-1).every((x) => /Thông báo thử/.test(x.payload.body) && x.opts.urgency === 'normal') && store.loadDb().auditLogs.slice(0, 5).some((l) => l.action === 'WEBPUSH_TEST');
        const devs = (await W('')).data.devices;
        const rmId = await W('/remove', { method: 'POST', body: JSON.stringify({ id: devs[devs.length - 1].id }) });
        const rmEp = await W('/remove', { method: 'POST', body: JSON.stringify({ endpoint: B.endpoint }) });
        const rmOther = await W('/remove', { method: 'POST', body: JSON.stringify({ endpoint: A.endpoint }) });
        const removeOk = rmId.data.removed === 1 && rmEp.data.removed === 1 && rmOther.data.removed === 0 && subsDb().some((x) => x.endpoint === A.endpoint) && (await W('')).data.devices.length === 2;

        // a new VAPID key: old registrations stop at once
        const k2 = wpLib.generateVAPIDKeys();
        setKeys(k2);
        const o9 = await order();
        const keyOk = rowsOf(o9).length === 0 && (await W('')).data.devices.every((d) => d.active === false) && (await W('')).data.publicKey === k2.publicKey;
        setKeys(vk);

        // switched off: nothing queued
        process.env.WEBPUSH_ENABLED = '0';
        const o10 = await order();
        const offOk2 = rowsOf(o10).length === 0 && (await sub(subOf(FCM + 'z'), 'z')).status === 503;
        delete process.env.WEBPUSH_ENABLED;

        // Admin: counts without endpoints; removes a shop's devices
        const ad = (await req('/api/admin/webpush', { headers: admH })).data;
        const rv = await req('/api/admin/webpush/shops/' + encodeURIComponent(s22.data.shop.id) + '/revoke', { method: 'POST', headers: admH });
        const adminOk = ad.configured === true && ad.devices === 3 && ad.shops.length === 2 && !/secret|fcm\.googleapis|push\.apple/.test(JSON.stringify(ad)) && rv.data.removed === 1 && !subsDb().some((x) => x.shopId === s22.data.shop.id);

        // a restore brings back no device and no waiting alert
        await sub(subOf(FCM + 'restore'), 'r');
        const o11 = await order();
        const bk = await req('/api/admin/backups', { method: 'POST', headers: admH, body: '{}' });
        const bkPath = path.join(ops.backupDir(store.DB_PATH), bk.data.backup.file);
        const rp = tempSqlitePath.replace(/\.sqlite$/, '-restored198.sqlite');
        await ops.restoreDb(bkPath, rp);
        const Database = require('better-sqlite3');
        const rd = new Database(rp, { readonly: true });
        const restoreOk = rowsOf(o11).length >= 1 && rd.prepare('SELECT COUNT(*) AS n FROM push_subscriptions').get().n === 0 && rd.prepare('SELECT COUNT(*) AS n FROM telegram_outbox').get().n === 0;
        rd.close();
        for (const f of [rp, rp + '-wal', rp + '-shm']) fs.rmSync(f, { force: true });
        fs.rmSync(ops.backupDir(store.DB_PATH), { recursive: true, force: true });

        // a password change ends the shop's registrations
        const pw3 = await req('/api/shops/me', { method: 'PATCH', headers: H2, body: JSON.stringify({ password: 'Matkhau-v44-moi3', currentPassword: 'Matkhau-v44-moi2' }) });
        const pwOk = pw3.status === 200 && !subsDb().some((x) => x.shopId === v44Shop) && store.loadDb().auditLogs.slice(0, 10).some((l) => l.action === 'WEBPUSH_REVOKED');


        // ---- 199: V4.9.1 fixes from B and C ----
        const H3 = { Authorization: 'Bearer ' + pw3.data.token };
        const W3 = (p, o = {}) => req('/api/shops/me/webpush' + p, { headers: H3, ...o });
        const auditN = (a) => store.loadDb().auditLogs.filter((l) => l.action === a).length;
        const rowOfSub = (o, sb) => { const sid = (subsDb().find((x) => x.endpoint === sb.endpoint) || {}).id; return wbox().find((m) => m.orderCode === o.data.order.orderCode && m.subId === sid); };
        cancelLeft();

        // a key that is not a point on the curve is refused when registering
        const zeroKey = Buffer.concat([Buffer.from([4]), Buffer.alloc(64)]).toString('base64url');
        const curveOk = (await sub({ endpoint: FCM + 'zero', keys: { p256dh: zeroKey, auth: authKey() } }, 'z', H3)).status === 400 && !wp.subscriptionOk({ endpoint: FCM + 'zero', keys: { p256dh: zeroKey, auth: authKey() } });

        // a shop with 5 devices registering another shop's browser is refused and changes nothing
        for (let i = 1; i <= 5; i += 1) await sub(subOf(FCM + 's22-' + i), 'B' + i, H22);
        const X = subOf(FCM + 'shared-X');
        await sub(X, 'Máy X', H3);
        const movedBefore = auditN('WEBPUSH_DEVICE_MOVED');
        const full = await sub(X, 'Máy X', H22);
        const fullOk = full.status === 409 && full.data.code === 'WEBPUSH_MAX_DEVICES' && subsDb().find((x) => x.endpoint === X.endpoint).shopId === v44Shop && auditN('WEBPUSH_DEVICE_MOVED') === movedBefore;

        // after a new server key the old registrations do not take a place
        const k3 = wpLib.generateVAPIDKeys();
        setKeys(k3);
        const freed = await sub(subOf(FCM + 's22-new'), 'B new', H22);
        const freeOk = freed.status === 200 && subsDb().filter((x) => x.shopId === s22.data.shop.id).length === 1 && auditN('WEBPUSH_DEVICE_EXPIRED') >= 1;
        setKeys(vk);

        // registered again with new keys: the waiting alert is not sent with them
        const oR = await order();
        const before = sentTo(X);
        X.keys = { p256dh: ecdh(), auth: authKey() };
        await sub(X, 'Máy X', H3);
        await wp.processOutbox();
        const renewOk = rowOfSub(oR, X).status === 'CANCELLED' && rowOfSub(oR, X).lastError === 'DEVICE_RENEWED' && sentTo(X) === before && subsDb().find((x) => x.endpoint === X.endpoint).sv === 1;

        // a 410 answering the old registration does not remove the one registered meanwhile
        const oG = await order();
        wp.setTransport(async (target, payload, opts) => {
          sent.push({ ep: target.endpoint, payload: JSON.parse(payload), opts });
          X.keys = { p256dh: ecdh(), auth: authKey() };
          await sub(X, 'Máy X', H3);
          throw new wpLib.WebPushError('Received unexpected response code', 410, {}, '', target.endpoint);
        });
        await wp.processOutbox();
        wp.setTransport(fakeT);
        const xNow = subsDb().find((x) => x.endpoint === X.endpoint);
        const g = wbox().find((m) => m.orderCode === oG.data.order.orderCode);
        const keepOk = g.status === 'CANCELLED' && /410/.test(g.lastError) && !!xNow && xNow.sv === 2 && xNow.p256dh === X.keys.p256dh;

        // the shop's choice at sending time decides what the phone shows; the stored row never has the code or total
        await W3('/settings', { method: 'PUT', body: JSON.stringify({ showDetails: true }) });
        const oP = await order();
        const storedP = rowOfSub(oP, X).payload;
        await W3('/settings', { method: 'PUT', body: JSON.stringify({ showDetails: false }) });
        await wp.processOutbox();
        const pOff = sent[sent.length - 1].payload;
        await W3('/settings', { method: 'PUT', body: JSON.stringify({ showDetails: true }) });
        const oP2 = await order();
        await wp.processOutbox();
        const pOn = sent[sent.length - 1].payload;
        await W3('/settings', { method: 'PUT', body: JSON.stringify({ showDetails: false }) });
        const privOk = !storedP.includes(oP.data.order.orderCode) && pOff.url === '/?merchant=1' && !JSON.stringify(pOff).includes(oP.data.order.orderCode) && pOn.body.includes('#' + oP2.data.order.orderCode) && rowOfSub(oP, X).status === 'SENT';

        // keys the encryption refuses: nothing sent, final, not "may have arrived"
        const oC = await order();
        setMeta((m, d) => { d.pushSubscriptions.find((x) => x.endpoint === X.endpoint).p256dh = zeroKey; });
        const nC = sentTo(X);
        await wp.processOutbox();
        const rc = rowOfSub(oC, X);
        const cryptoOk = rc.status === 'DEAD' && !rc.maybeSent && /ERR_CRYPTO/.test(rc.lastError) && sentTo(X) === nC;
        X.keys = { p256dh: ecdh(), auth: authKey() };
        await sub(X, 'Máy X', H3);

        // the 24-hour limit is checked right before sending
        const oE = await order();
        setMeta((m, d) => { const x = d.telegramOutbox.find((y) => y.id === rowOfSub(oE, X).id); x.createdAt = new Date(Date.now() - 24 * 3600 * 1000 + 10000).toISOString(); });
        const nE = sentTo(X);
        await wp.processOutbox();
        const expOk = rowOfSub(oE, X).status === 'DEAD' && rowOfSub(oE, X).lastError === 'EXPIRED' && sentTo(X) === nE;

        // switched off in the middle of a round: the rest waits
        const Y = subOf(FCM + 'second-Y');
        await sub(Y, 'Máy Y', H3);
        const oM = await order();
        let calls = 0;
        wp.setTransport(async (target, payload, opts) => { calls += 1; process.env.WEBPUSH_ENABLED = '0'; return fakeT(target, payload, opts); });
        await wp.processOutbox();
        const midRows = rowsOf(oM).map((m) => m.status).sort().join(',');
        delete process.env.WEBPUSH_ENABLED;
        wp.setTransport(fakeT);
        await wp.processOutbox();
        const midOk = calls === 1 && midRows === 'PENDING,SENT' && rowsOf(oM).every((m) => m.status === 'SENT');

        // a private key from another pair: off, and Admin is told
        setKeys({ publicKey: vk.publicKey, privateKey: k2.privateKey });
        const adBad = (await req('/api/admin/webpush', { headers: admH })).data;
        const pairOk = adBad.configured === false && adBad.keyProblem === true && (await W3('')).data.publicKey === null;
        setKeys(vk);
        const adGood = (await req('/api/admin/webpush', { headers: admH })).data;

        // old IPv4-compatible IPv6 addresses are refused too
        const ip6Ok = !wp.isPublicIp('::127.0.0.1') && !wp.isPublicIp('::a00:1') && wp.isPublicIp('142.250.66.10') && wp.isPublicIp('2a00:1450:4001::200e');

        const all199 = { curveOk, fullOk, freeOk, renewOk, keepOk, privOk, cryptoOk, expOk, midOk, pairOk: pairOk && adGood.keyProblem === false, ip6Ok };
        if (process.env.QA_DBG || !Object.values(all199).every(Boolean)) console.log('DBG199', JSON.stringify(all199));
        assert(
          Object.values(all199).every(Boolean),
          '199. V4.9.1 Web Push fixes: keys off the curve refused; a full shop cannot take another shop\'s browser; old-key devices free their place; re-registering cancels alerts written for the old keys and an old 410 does not remove the new registration; lock-screen details follow the shop\'s choice at sending time; refused encryption is final and not "may have arrived"; 24-hour limit and switch-off checked before each send; mismatched VAPID pair is off and shown to Admin; IPv4-compatible IPv6 refused'
        );

        // ---- 200: V4.9.2 service worker, manifest, alert links, VAPID pair check, Admin inbox ----
        {
          const swRes = await fetch(base + '/sw.js');
          const swSrc = await swRes.text();
          const swOk = swRes.status === 200 && /javascript/.test(swRes.headers.get('content-type') || '') && /no-cache/.test(swRes.headers.get('cache-control') || '') && swRes.headers.get('service-worker-allowed') === '/' && !/addEventListener\(\s*['"]fetch/.test(swSrc) && !/caches\./.test(swSrc) && /addEventListener\('push'/.test(swSrc) && /notificationclick/.test(swSrc);
          const sm = /const SAFE_URL = \/(.+)\/;/.exec(swSrc);
          const SAFE = sm && new RegExp(sm[1]);
          const mfRes = await fetch(base + '/manifest.webmanifest');
          const mf = await mfRes.json().catch(() => null);
          let iconsOk = !!mf && Array.isArray(mf.icons) && mf.icons.length >= 2;
          for (const ic of (mf && mf.icons) || []) {
            const r = await fetch(base + ic.src);
            const b = Buffer.from(await r.arrayBuffer());
            const [w, h] = ic.sizes.split('x').map(Number);
            iconsOk = iconsOk && r.status === 200 && b.length > 24 && b.readUInt32BE(16) === w && b.readUInt32BE(20) === h;
          }
          const page = await (await fetch(base + '/')).text();
          const mfOk = mfRes.status === 200 && /manifest\+json/.test(mfRes.headers.get('content-type') || '') && mf.display === 'standalone' && mf.start_url === '/' && iconsOk && /rel="manifest" href="\/manifest\.webmanifest"/.test(page) && /id="webpushBox"/.test(page);

          // the link in an alert is always one of the shop's own pages, and the service worker opens nothing else
          await W3('/settings', { method: 'PUT', body: JSON.stringify({ showDetails: true }) });
          const oL = await order();
          await wp.processOutbox();
          const pL = sent[sent.length - 1].payload;
          await W3('/settings', { method: 'PUT', body: JSON.stringify({ showDetails: false }) });
          const swSays = async (payload, device, wins) => {
            const L = {};
            const shown = [];
            const posted = [];
            let opened = null;
            const later = (f) => setTimeout(f, 0);
            const idb = { open() { const r = {}; later(() => { r.result = { close() {}, transaction() { return { objectStore() { return { get() { const g = {}; later(() => { g.result = device; if (g.onsuccess) g.onsuccess(); }); return g; } }; } }; } }; if (r.onsuccess) r.onsuccess(); }); return r; } };
            const self = { addEventListener: (n, f) => (L[n] = f), skipWaiting() {}, location: { origin: 'https://sirinono.vn' }, registration: { showNotification: async (t, o) => shown.push({ t, o }) }, clients: { claim: async () => {}, matchAll: async () => (wins || []).map((w) => ({ ...w, postMessage: (m) => posted.push({ to: w.url, m }), focus: async () => {} })), openWindow: async (u) => (opened = u) } };
            require('vm').runInNewContext(swSrc, { self, indexedDB: idb, URL, setTimeout, clearTimeout });
            let wait;
            L.push({ data: { json: () => payload }, waitUntil: (x) => (wait = x) });
            await wait;
            if (wins) {
              L.notificationclick({ notification: { close() {}, data: shown[0].o.data }, waitUntil: (x) => (wait = x) });
              await wait;
            }
            return { shown: shown[0], posted, opened };
          };
          const mineSw = await swSays(pL, pL.d);
          const otherSw = await swSays(pL, 'wps_other');
          const noneSw = await swSays({ ...pL, d: undefined }, pL.d);
          const clickAdm = await swSays(pL, pL.d, [{ url: 'https://sirinono.vn/admin', focused: true }, { url: 'https://sirinono.vn/', visibilityState: 'visible' }]);
          const clickOnlyAdm = await swSays(pL, pL.d, [{ url: 'https://sirinono.vn/admin', focused: true }]);
          const swOwnerOk = typeof pL.d === 'string' && (store.loadDb().pushSubscriptions || []).some((x) => x.id === pL.d) && mineSw.shown.o.body === pL.body && mineSw.shown.o.data.url === pL.url && [otherSw, noneSw].every((x) => !x.shown.o.body.includes(oL.data.order.orderCode) && x.shown.o.data.url === '/?merchant=1' && x.shown.t === 'Siri Nono') && clickAdm.posted.length === 1 && clickAdm.posted[0].to === 'https://sirinono.vn/' && clickAdm.posted[0].m.url === pL.url && clickOnlyAdm.posted.length === 0 && clickOnlyAdm.opened === pL.url && /"id": "\/"/.test(JSON.stringify(mf, null, 1));
          const linkOk = swOwnerOk && !!SAFE && pL.url === '/?merchantOrder=' + oL.data.order.orderCode && SAFE.test(pL.url) && SAFE.test('/?merchant=1') && !SAFE.test('https://evil.example/') && !SAFE.test('//evil.example/?merchant=1') && !SAFE.test('/?merchantOrder=x&token=1') && !SAFE.test('/?merchant=1#x') && !SAFE.test('/?merchantOrder=a"b');

          // two different public keys never share the cached answer of the pair check (bytes, not text)
          let pa = null;
          for (let i = 0; i < 300 && !pa; i++) {
            const k = wpLib.generateVAPIDKeys();
            const b = Buffer.from(k.publicKey, 'base64url');
            const j = [...b].findIndex((x, idx) => idx > 0 && (x === 0xfe || x === 0xff));
            if (j > 0) {
              b[j] = b[j] === 0xfe ? 0xff : 0xfe;
              pa = { good: k, bad: { publicKey: b.toString('base64url'), privateKey: k.privateKey } };
            }
          }
          setKeys(pa.good);
          const g1 = wp.adminSummary(store.loadDb()).configured;
          setKeys(pa.bad);
          const g2 = wp.adminSummary(store.loadDb()).configured;
          const inboxBad = (await req('/api/admin/inbox', { headers: admH })).data;
          setKeys(vk);
          const inboxGood = (await req('/api/admin/inbox', { headers: admH })).data;
          const vapidItem = (d) => (d.system || []).find((x) => x.type === 'WEBPUSH_FAILED' && /VAPID/.test(x.detail || ''));
          const pairHexOk = g1 === true && g2 === false;
          const inboxOk = !!vapidItem(inboxBad) && vapidItem(inboxBad).severity === 'high' && !vapidItem(inboxGood);

          const all200 = { swOk, mfOk, linkOk, pairHexOk, inboxOk };
          if (process.env.QA_DBG || !Object.values(all200).every(Boolean)) console.log('DBG200', JSON.stringify({ all200, pL, swOwnerOk, ct: swRes.headers.get('content-type') }));
          assert(
            Object.values(all200).every(Boolean),
            '200. V4.9.2: /sw.js served fresh (no-cache, scope /) and caches nothing; manifest with real 192/512 icons linked from the page; alert links are the shop\'s own pages and the service worker refuses any other link; an alert written for another device id shows only the plain text and link; a click goes to the shop page, never the Admin page; the VAPID pair check compares bytes so a changed public key is never taken as the checked one; a bad VAPID pair is a high item in the Admin inbox'
          );
        }

        wp.setTransport(null);
        for (const k of ['VAPID_PUBLIC', 'VAPID_PRIVATE', 'SUBJECT', 'PILOT_SHOPS']) delete process.env['WEBPUSH_' + k];
        const all = { offOk, pilotOk, validOk, hideOk, minimalOk, detailOk, goneOk, unsureOk, retryOk, termOk, restartOk, maxOk, moveOk, testOk, removeOk, keyOk, offOk2, adminOk, restoreOk, pwOk };
        if (process.env.QA_DBG || !Object.values(all).every(Boolean)) console.log('DBG198', JSON.stringify({ all, badSt, ad }));
        assert(
          Object.values(all).every(Boolean),
          '198. V4.9.0 Web Push: off without VAPID keys or outside the pilot; only push-service hosts over https:443 with valid keys (no IPs, ports, users, private addresses); endpoints and keys never leave the server; one alert per device with a lock-screen-safe text unless the shop opts in; 410 removes the device, 429/503 wait, timeout/502/restart may have arrived and are not resent, 403/413 final; max 5 devices; a shared browser moves to the shop that registered it last; new key, switch-off, Admin, restore and password change end registrations'
        );
      }
    }

    {
      const put = (b) => req('/api/admin/ai-config', { method: 'PUT', headers: admH, body: JSON.stringify(b) });
      const before = (await req('/api/admin/ai-config', { headers: admH })).data.config;
      const key2 = 'sk-gw-' + 'y'.repeat(24) + 'QRST';
      const bad = await Promise.all(['http://api.xingchiapi.com/v1', 'https://127.0.0.1/v1', 'https://localhost/v1', 'https://gw.example.com:8443/v1', 'https://u:p@gw.example.com/v1', 'https://10.0.0.5/v1'].map((baseUrl) => put({ provider: 'custom', baseUrl, model: 'gpt-4o-mini', apiKey: key2 })));
      const noUrl = await put({ provider: 'custom', baseUrl: '', model: 'gpt-4o-mini', apiKey: key2, enabled: true });
      const set = await put({ provider: 'custom', baseUrl: 'https://API.xingchiapi.com/v1/chat/completions/', model: 'gpt-4o-mini', apiKey: key2, enabled: true, inputPricePerM: 0.15, outputPricePerM: 0.6, dailyBudgetUsd: 10000, monthlyBudgetUsd: 100000 });
      let call = null;
      ai.setAiFetcher(async (url, opts) => {
        call = { url, opts, body: JSON.parse(opts.body) };
        return { ok: true, json: async () => ({ choices: [{ message: { content: 'Có bia Tiger.' } }], usage: { prompt_tokens: 100, completion_tokens: 10 } }) };
      });
      const chat = await req('/api/chat', { method: 'POST', body: JSON.stringify({ message: 'bia tiger' }) });
      ai.setAiFetcher(null);
      const moved = await put({ baseUrl: 'https://other-gw.example.com/v1', enabled: false });
      const back = await put({ provider: before.provider, model: before.model, baseUrl: '', enabled: false, dailyBudgetUsd: before.dailyBudgetUsd, monthlyBudgetUsd: before.monthlyBudgetUsd });
      const all = {
        badOk: bad.every((r) => r.status === 400),
        noUrlOk: noUrl.status === 400,
        setOk: set.status === 200 && set.data.config.baseUrl === 'https://api.xingchiapi.com/v1' && set.data.config.providers.some((p) => p.id === 'custom' && p.needsBaseUrl) && !JSON.stringify(set.data).includes(key2),
        callOk: chat.data.mode === 'ai' && call && call.url === 'https://api.xingchiapi.com/v1/chat/completions' && call.opts.redirect === 'error' && call.opts.headers.Authorization === 'Bearer ' + key2 && call.body.model === 'gpt-4o-mini',
        movedOk: moved.status === 200 && moved.data.config.hasKey === false && moved.data.config.priceKnown === false,
        backOk: back.status === 200 && back.data.config.baseUrl === '' && ai.normalizeBaseUrl('https://openrouter.ai/api/v1') === 'https://openrouter.ai/api/v1'
      };
      if (process.env.QA_DBG || !Object.values(all).every(Boolean)) console.log('DBG201', JSON.stringify({ all, set: set.data, chat: chat.data, url: call && call.url }));
      assert(Object.values(all).every(Boolean), '201. V4.9.8: custom OpenAI-compatible AI provider: Admin enters an https base URL on a public host (no http, IP, localhost, port or user), the key goes only to <base>/chat/completions without following redirects, a new URL clears the stored key and token prices, plus OpenRouter and Groq presets');
    }

    const EXPECTED_ASSERTS = 201;
    if (passedCount !== EXPECTED_ASSERTS) throw new Error(`ASSERT COUNT MISMATCH: ${passedCount} passed, expected ${EXPECTED_ASSERTS}`);
    console.log(`=== ALL ${passedCount}/${EXPECTED_ASSERTS} SELF-CONTAINED P0 QA TESTS PASSED ===`);
  } finally {
    await new Promise((resolve) => srv.close(resolve));
    try {
      for (const f of [tempDbPath, tempSqlitePath, tempSqlitePath + '-wal', tempSqlitePath + '-shm']) {
        if (fs.existsSync(f)) fs.unlinkSync(f);
      }
    } catch (_) {}
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});

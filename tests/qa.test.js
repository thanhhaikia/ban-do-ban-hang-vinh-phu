'use strict';

/**
 * Self-contained Automated P0 QA Suite (V4.1.2 Security Finalization)
 * Usage: npm test (starts its own ephemeral Express server + isolated temp DB)
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const tempDbPath = path.join(os.tmpdir(), `vinhphu-qa-${process.pid}-${Date.now()}.json`);
process.env.DB_PATH = tempDbPath;
process.env.AUTH_SECRET = 'qa-ephemeral-secret-' + Date.now();
process.env.ADMIN_USER = 'admin';
process.env.ADMIN_PASS = 'admin123';

const { startServer } = require('../server/index');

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
    const { headers: h, ...rest } = opts;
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
        password: '123456',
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
        password: '123456',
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
      unauthTrack.status === 403 && unauthConfirm.status === 403,
      '12. Order lookup & confirm-transfer reject unauthenticated requests (403)'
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
      body: JSON.stringify({ status: 'CONFIRMED', paymentStatus: 'PAID' })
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
        oldOrderAfterApprove.data.vietqr.accountNo === origAcc,
      '20. Admin approves bank change for new orders while old order VietQR snapshot stays immutable'
    );

    // 21. Editing product unitOptions preserves existing conversionFactor & clamps <1 to >=1
    const editProd = await req('/api/shops/me/products/prod-22-duabd', {
      method: 'PUT',
      headers: { Authorization: 'Bearer ' + s22Login.data.token },
      body: JSON.stringify({
        price: 15000,
        unitOptions: 'trái:15000, chục 10:135000, bao 30:380000'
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
      custNoTok.status === 403 &&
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
      body: JSON.stringify({ status: 'CONFIRMED', paymentStatus: 'PAID' })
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
      queryTokOrder.status === 403 && queryTokNotif.status === 403,
      '50. Query-string ?token= rejected (403) on order lookup & notifications (header-only)'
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

    console.log(`=== ALL ${passedCount}/${passedCount} SELF-CONTAINED P0 QA TESTS PASSED ===`);
  } finally {
    await new Promise((resolve) => srv.close(resolve));
    try {
      if (fs.existsSync(tempDbPath)) fs.unlinkSync(tempDbPath);
    } catch (_) {}
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});

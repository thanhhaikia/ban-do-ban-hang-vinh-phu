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

function assert(cond, msg) {
  if (!cond) throw new Error('ASSERT FAIL: ' + msg);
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

    // 12-13. Order tracking & confirm-transfer require trackingToken or customerPhone
    const unauthTrack = await req('/api/orders/' + ord1.data.order.orderCode);
    const unauthConfirm = await req('/api/orders/' + ord1.data.order.orderCode + '/confirm-transfer', {
      method: 'POST',
      body: JSON.stringify({ transferNote: 'Fake' })
    });
    assert(
      unauthTrack.status === 403 && unauthConfirm.status === 403,
      '12. Order lookup & confirm-transfer reject unauthenticated requests (403)'
    );
    const authTrack = await req(
      `/api/orders/${ord1.data.order.orderCode}?token=${encodeURIComponent(ord1.data.order.trackingToken)}`
    );
    assert(authTrack.status === 200 && authTrack.data.vietqr === null, '13. Valid trackingToken retrieves order with VietQR still locked while PENDING');

    // 14-15. Unlock at SHIPPING, cancel restores stock to 600, State Machine blocks reopening CANCELLED
    const s22Login = await req('/api/auth/login', { method: 'POST', body: JSON.stringify({ login: '0905822022', password: '123456' }) });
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
      body: JSON.stringify({ trackingToken: qrOrd.data.order.trackingToken, transferNote: 'Da CK' })
    });
    assert(markRes.data.order.paymentStatus === 'CUSTOMER_MARKED_PAID', '17. Authorized customer transfer claim -> CUSTOMER_MARKED_PAID');

    const s23Login = await req('/api/auth/login', { method: 'POST', body: JSON.stringify({ login: '0905823023', password: '123456' }) });
    await req('/api/orders/' + qrOrd.data.order.id + '/status', {
      method: 'PATCH',
      headers: { Authorization: 'Bearer ' + s23Login.data.token },
      body: JSON.stringify({ status: 'CONFIRMED', paymentStatus: 'PAID' })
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
    const bankApprove = await req('/api/admin/shops/shop-23/bank-approval', {
      method: 'PATCH',
      headers: { Authorization: 'Bearer ' + adm.data.token },
      body: JSON.stringify({ approve: true })
    });
    const oldOrderAfterApprove = await req(
      `/api/orders/${qrOrd.data.order.orderCode}?token=${encodeURIComponent(qrOrd.data.order.trackingToken)}`
    );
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

    console.log('=== ALL 22/22 SELF-CONTAINED P0 QA TESTS PASSED ===');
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

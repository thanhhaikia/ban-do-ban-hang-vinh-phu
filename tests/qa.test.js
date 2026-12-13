'use strict';

/**
 * Automated P0 QA Suite (V4.1.1) — Covers Swarm Round 1, 2 & 3 Code Review findings
 * Usage: npm test (requires server running on http://localhost:3000)
 */
const base = process.env.QA_BASE_URL || 'http://localhost:3000';

async function req(path, opts = {}) {
  const { headers: h, ...rest } = opts;
  const r = await fetch(base + path, {
    ...rest,
    headers: { 'Content-Type': 'application/json', ...(h || {}) }
  });
  const d = await r.json().catch(() => ({}));
  return { status: r.status, data: d };
}

function assert(cond, msg) {
  if (!cond) throw new Error('ASSERT FAIL: ' + msg);
  console.log('PASS:', msg);
}

(async () => {
  // 1. Boundary >50km rejected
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
  assert(out.status === 400 && out.data.code === 'OUT_OF_COVERAGE_RADIUS', '1. Boundary >50km rejected by backend');

  // 2-3. Register within 50km -> pending & hidden from public map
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
  assert(reg.status === 201 && reg.data.shop.verificationStatus === 'pending', '2. New shop defaults to pending');
  const pub1 = await req('/api/shops?radiusKm=50');
  assert(!pub1.data.shops.some((s) => s.id === reg.data.shop.id), '3. Pending shop hidden from public /api/shops');

  // 4. RBAC blocks guest & shop from Admin API
  const unauthAdm = await req('/api/admin/shops');
  const shopAsAdm = await req('/api/admin/shops', { headers: { Authorization: 'Bearer ' + reg.data.token } });
  assert(unauthAdm.status === 401 && shopAsAdm.status === 403, '4. RBAC blocks guest (401) & shop (403) from Admin API');

  // 5-7. Admin approve -> visible without businessCode -> suspend -> hidden
  const adm = await req('/api/admin/login', {
    method: 'POST',
    body: JSON.stringify({ username: process.env.ADMIN_USER || 'admin', password: process.env.ADMIN_PASS || 'admin123' })
  });
  const appRes = await req('/api/admin/shops/' + reg.data.shop.id + '/verification', {
    method: 'PATCH',
    headers: { Authorization: 'Bearer ' + adm.data.token },
    body: JSON.stringify({ verificationStatus: 'approved' })
  });
  assert(appRes.status === 200, '5. Admin approves shop');
  const pub2 = await req('/api/shops?radiusKm=50');
  const foundPub = pub2.data.shops.find((s) => s.id === reg.data.shop.id);
  assert(Boolean(foundPub) && foundPub.businessCode === undefined, '6. Approved shop visible publicly & businessCode stripped');
  await req('/api/admin/shops/' + reg.data.shop.id + '/verification', {
    method: 'PATCH',
    headers: { Authorization: 'Bearer ' + adm.data.token },
    body: JSON.stringify({ verificationStatus: 'suspended', reason: 'QA suspend' })
  });
  const pub3 = await req('/api/shops?radiusKm=50');
  assert(!pub3.data.shops.some((s) => s.id === reg.data.shop.id), '7. Suspended shop removed from public map');

  // 8. Multi-line same-product aggregate oversell blocked (300 + 330 = 630 > 600)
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
  assert(multiOversell.status === 400 && multiOversell.data.code === 'INSUFFICIENT_STOCK', '8. Multi-line aggregate oversell (630 > 600) blocked');

  // 9. Idempotency key prevents duplicate orders & double stock deduction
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
      ord1Replay.status === 200 &&
      ord1Replay.data.idempotentReplay === true &&
      ord1Replay.data.order.id === ord1.data.order.id &&
      pDua.stockQty === 555,
    '9. Idempotency replay returns same order & stock deducted once (600->555)'
  );

  // 10. Locked VietQR not exposed on GET /api/orders/:orderCode before SHIPPING
  const trackLocked = await req('/api/orders/' + ord1.data.order.orderCode);
  assert(trackLocked.data.vietqr === null && trackLocked.data.order.vietqrUnlocked === false, '10. TRANSFER_ON_DELIVERY hides VietQR via API while PENDING');

  // 11. Unlock at SHIPPING, cancel restores stock to 600, and CANCELLED -> CONFIRMED blocked by State Machine
  const s22Login = await req('/api/auth/login', { method: 'POST', body: JSON.stringify({ login: '0905822022', password: '123456' }) });
  const shipRes = await req('/api/orders/' + ord1.data.order.id + '/status', {
    method: 'PATCH',
    headers: { Authorization: 'Bearer ' + s22Login.data.token },
    body: JSON.stringify({ status: 'SHIPPING' })
  });
  assert(shipRes.data.order.vietqrUnlocked === true, '11. TRANSFER_ON_DELIVERY unlocks VietQR at SHIPPING');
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
    '12. Cancel restores stock to 600 & State Machine blocks reopening CANCELLED order'
  );

  // 13-15. VIETQR_NOW 3-step payment, cannot revert PAID, cannot cancel COMPLETED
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
  assert(qrOrd.data.order.paymentStatus === 'UNPAID' && qrOrd.data.order.vietqrUnlocked === true, '13. VIETQR_NOW starts UNPAID with QR unlocked');
  const markRes = await req('/api/orders/' + qrOrd.data.order.orderCode + '/confirm-transfer', {
    method: 'POST',
    body: JSON.stringify({ transferNote: 'Da CK' })
  });
  assert(markRes.data.order.paymentStatus === 'CUSTOMER_MARKED_PAID', '14. Customer transfer claim -> CUSTOMER_MARKED_PAID');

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
    '15. State Machine blocks cancelling COMPLETED & reverting PAID'
  );

  // 16. VietQR bank snapshot preserved even if shop edits bank account later
  const origAcc = qrOrd.data.order.vietqr.bankAccountNo;
  await req('/api/shops/me', {
    method: 'PUT',
    headers: { Authorization: 'Bearer ' + s23Login.data.token },
    body: JSON.stringify({ bankAccountNo: '999988887777' })
  });
  const afterBankEdit = await req('/api/orders/' + qrOrd.data.order.orderCode);
  assert(afterBankEdit.data.vietqr.bankAccountNo === origAcc, '16. Order VietQR preserves bank snapshot after shop edits bank account');

  // 17. Catalog templates has 115 items including coconut & snacks
  const catRes = await req('/api/catalog-templates');
  assert(catRes.data.templates.length === 115, '17. Catalog templates loaded cleanly (115 templates)');

  console.log('=== ALL 17/17 P0 QA TESTS PASSED ===');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});

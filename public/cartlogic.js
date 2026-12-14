// Cart rules shared by the page and the test suite (tests/qa.test.js loads this file in Node).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SiriCartLogic = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const same = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();

  // Re-checks every cart line against today's shop record. All lines of one product draw from the same stock,
  // counted in the base unit, in cart order. `tryAdd(line, product, qty)` puts the line back in the cart; stock is
  // only taken for a line that really went back in. Returns the messages to show the customer.
  function fitCartToStock(lines, products, tryAdd) {
    const changes = [];
    const left = {};
    for (const it of lines) {
      const product = products.find((p) => p.id === it.productId);
      const label = `${it.name} (${it.selectedUnit})`;
      if (!product) {
        changes.push(`Đã bỏ khỏi giỏ: ${label} — shop không còn bán hoặc đang hết hàng.`);
        continue;
      }
      const opts = Array.isArray(product.unitOptions) && product.unitOptions.length ? product.unitOptions : [{ unit: product.unit }];
      // a unit the shop removed is never swapped for another one: the item leaves the cart and the customer picks again
      const opt = opts.find((u) => same(u.unit, it.selectedUnit));
      if (!opt) {
        changes.push(`Đã bỏ khỏi giỏ: ${label} — shop không còn bán theo đơn vị này.`);
        continue;
      }
      const stock = product.stockQty == null ? null : Number(product.stockQty) || 0;
      if (product.inStock === false || (stock !== null && stock <= 0)) {
        changes.push(`Đã bỏ khỏi giỏ: ${label} — shop đang hết hàng.`);
        continue;
      }
      const factor = Number(opt.conversionFactor) > 0 ? Number(opt.conversionFactor) : 1;
      if (stock !== null && left[product.id] === undefined) left[product.id] = stock;
      const free = stock === null ? null : left[product.id];
      let qty = it.quantity;
      let cut = '';
      if (free !== null && qty * factor > free + 1e-9) {
        qty = Math.floor((free + 1e-9) / factor);
        if (qty < 1) {
          changes.push(`Đã bỏ khỏi giỏ: ${label} — shop không còn đủ hàng.`);
          continue;
        }
        cut = `${label}: shop chỉ còn đủ ${qty}, số lượng giảm từ ${it.quantity} xuống ${qty}.`;
      }
      const note = tryAdd(it, product, qty);
      if (note === false) {
        changes.push(`Đã bỏ khỏi giỏ: ${label} — không đưa lại vào giỏ được, hãy chọn lại món này.`);
        continue;
      }
      if (free !== null) left[product.id] = free - qty * factor;
      if (cut) changes.push(cut);
      if (typeof note === 'string' && note) changes.push(note);
    }
    return changes;
  }

  // Everything the customer agreed to when the server corrected the total. If any part changes, that agreement is void.
  function quoteKey(q) {
    return JSON.stringify([
      q.shopId,
      (q.items || []).map((it) => [it.productId, it.quantity, it.selectedUnit]),
      q.subtotal,
      q.lat,
      q.lng,
      q.shippingFee,
      q.voucherCode || '',
      q.voucherDiscount || 0,
      q.shippingDiscount || 0,
      q.points || 0,
      q.pointsDiscount || 0,
      q.localTotal
    ]);
  }

  // What the customer loses when the promotions they picked no longer apply after the cart was reloaded.
  function promoLoss(before, after) {
    const out = [];
    const vnd = (n) => `${Number(n || 0).toLocaleString('vi-VN')}đ`;
    if (before.voucherCode && before.voucherCode !== after.voucherCode) out.push(`Voucher ${before.voucherCode} không còn áp dụng cho giỏ hàng này.`);
    else if (before.voucherCode && (before.voucherDiscount || 0) > (after.voucherDiscount || 0)) out.push(`Voucher ${before.voucherCode} giảm ít hơn: ${vnd(before.voucherDiscount)} → ${vnd(after.voucherDiscount)}.`);
    if (before.points > 0 && !(after.points > 0)) out.push('Điểm thưởng không còn dùng được cho giỏ hàng này.');
    else if (before.points > after.points) out.push(`Số điểm dùng được giảm từ ${before.points} xuống ${after.points}.`);
    else if (before.points > 0 && (before.pointsDiscount || 0) > (after.pointsDiscount || 0)) out.push(`Điểm thưởng giảm ít hơn: ${vnd(before.pointsDiscount)} → ${vnd(after.pointsDiscount)}.`);
    return out;
  }

  // A points balance is only valid for the shop and phone number it was read for.
  function promoContext(shopId, phone) {
    return `${shopId || ''}|${String(phone || '').replace(/\D/g, '')}`;
  }

  return { fitCartToStock, quoteKey, promoLoss, promoContext };
});

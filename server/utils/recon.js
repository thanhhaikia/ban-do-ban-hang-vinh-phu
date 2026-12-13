// Bank-payment reconciliation: every amount Admin finds on the bank statement is one receipt
// { ref, amount } with a globally unique, canonical transaction reference.
const REF_RE = /^[A-Z0-9._/-]{4,80}$/;
const canonRef = (v) =>
  String(v || '')
    .normalize('NFKC')
    .replace(/[\s\u200B-\u200D\u2060\uFEFF]/g, '')
    .toUpperCase();

function refsInUse(db) {
  const used = new Set();
  for (const r of [...(db.orders || []), ...(db.errands || [])]) {
    for (const ref of r.paymentRefs || []) used.add(canonRef(ref));
    for (const x of r.bankReceipts || []) used.add(canonRef(x.ref));
  }
  return used;
}

// legacy records (before bankReceipts) only kept one verified amount: clamp it to the order value
function receivedTotal(rec, orderValue) {
  if (Array.isArray(rec.bankReceipts) && rec.bankReceipts.length) {
    return rec.bankReceipts.reduce((s, x) => s + (Number.isFinite(Number(x.amount)) && Number(x.amount) > 0 ? Number(x.amount) : 0), 0);
  }
  return Math.min(Math.max(0, Number(rec.verifiedReceivedAmount) || 0), orderValue);
}

// returns { error, status } or { receipt } without touching the record
function checkReceipt(db, rec, orderValue, amountRaw, refRaw) {
  const amount = Math.round(Number(amountRaw));
  const ref = canonRef(refRaw);
  if (!Number.isFinite(amount) || amount <= 0 || !ref) {
    return { status: 400, error: { error: 'Nhập số tiền thực nhận trên sao kê và mã giao dịch ngân hàng.', code: 'REFUND_RECEIPT_REQUIRED' } };
  }
  if (!REF_RE.test(ref)) {
    return { status: 400, error: { error: 'Mã giao dịch chỉ gồm chữ A-Z, số, dấu . _ / - (4–80 ký tự).', code: 'PAYMENT_REF_INVALID' } };
  }
  if (refsInUse(db).has(ref)) {
    return { status: 409, error: { error: 'Mã giao dịch này đã được ghi nhận rồi (cho đơn này hoặc đơn khác).', code: 'PAYMENT_REF_USED' } };
  }
  // overpayment is allowed (and refundable) up to twice the order value, which also catches typos
  if (receivedTotal(rec, orderValue) + amount > orderValue * 2) {
    return { status: 400, error: { error: `Tổng tiền thực nhận không được vượt ${(orderValue * 2).toLocaleString('vi-VN')}đ (gấp đôi giá trị đơn).`, code: 'RECEIPT_TOTAL_TOO_HIGH' } };
  }
  return { receipt: { ref, amount } };
}

function addReceipt(rec, orderValue, receipt, meta) {
  rec.bankReceipts = Array.isArray(rec.bankReceipts) ? rec.bankReceipts : [];
  if (!rec.bankReceipts.length && Number(rec.verifiedReceivedAmount) > 0) {
    rec.bankReceipts.push({ ref: canonRef((rec.paymentRefs || [])[0] || 'LEGACY'), amount: receivedTotal(rec, orderValue), legacy: true });
  }
  rec.bankReceipts.push({ ...receipt, ...meta, at: new Date().toISOString() });
  rec.paymentRefs = [...new Set([...(rec.paymentRefs || []), receipt.ref])];
  rec.verifiedReceivedAmount = receivedTotal(rec, orderValue);
}

// customers and shops never see bank references, statement amounts or receipt hashes
function stripRecon(rec) {
  const { verifiedReceivedAmount, paymentRefs, bankReceipts, receiptHashes, refunds, ...rest } = rec;
  if (Array.isArray(refunds)) rest.refunds = refunds.map((r) => ({ id: r.id, disputeId: r.disputeId, amount: r.amount, at: r.at }));
  return rest;
}

module.exports = { canonRef, refsInUse, receivedTotal, checkReceipt, addReceipt, stripRecon };

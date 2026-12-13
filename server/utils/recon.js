// Bank-payment reconciliation: every amount found on a bank statement is one receipt
// { ref, amount, by } with a globally unique, canonical transaction reference.
// Shops declare receipts from their own statement when they mark a transfer order PAID;
// only Admin-recorded (or Admin-confirmed) receipts count for refunds.
const REF_RE = /^[A-Z0-9._/-]{4,80}$/;
const MAX_RECEIPTS_PER_CALL = 5;
const canonRef = (v) =>
  String(v || '')
    .normalize('NFKC')
    .replace(/[\s\u200B-\u200D\u2060\uFEFF]/g, '')
    .toUpperCase();
const isCashMethod = (rec) => rec.paymentMethod === 'CASH_COD';
// receipt status: DECLARED (shop, from its own statement) → VERIFIED by Admin, or REJECTED (ignored, ref released)
const live = (x) => x.status !== 'REJECTED';
// only an explicit Admin record counts as verified; a receipt with a missing/odd `by` or status is just a declaration
const adminOk = (x) => live(x) && ((x.status === 'VERIFIED' && (x.by === 'admin' || x.verifiedBy === 'admin')) || (x.status === undefined && x.by === 'admin'));
// plain decimal đồng only: no booleans, arrays, hex, exponents or fractions
const parseAmount = (v) => (typeof v === 'number' ? (Number.isSafeInteger(v) ? v : NaN) : typeof v === 'string' && /^\d{1,12}$/.test(v.trim()) ? Number(v.trim()) : NaN);
const posAmount = (x) => (Number.isSafeInteger(x.amount) && x.amount > 0 ? x.amount : 0);
const blank = (v) => v === undefined || v === null || v === '';

// money fields that are not plain non-negative đồng (hand-edited / legacy / corrupted rows) are never
// guessed or treated as 0: the record is locked for money operations until Admin repairs it
const okMoney = (v) => v === undefined || (Number.isSafeInteger(v) && v >= 0);
const okDate = (v) => v === undefined || v === null || !Number.isNaN(Date.parse(v));
const RECEIPT_STATUS = [undefined, 'DECLARED', 'VERIFIED', 'REJECTED'];
function dataProblem(rec) {
  if (!okMoney(rec.refundedAmount)) return 'refundedAmount';
  if (!okMoney(rec.verifiedReceivedAmount)) return 'verifiedReceivedAmount';
  if (rec.refunds !== undefined && !Array.isArray(rec.refunds)) return 'refunds';
  if (rec.bankReceipts !== undefined && !Array.isArray(rec.bankReceipts)) return 'bankReceipts';
  for (const r of rec.refunds || []) {
    if (!r || typeof r !== 'object' || !Number.isSafeInteger(r.amount) || r.amount <= 0 || !okMoney(r.goodsAmount) || !okMoney(r.overpayAmount) || !okDate(r.at)) return 'refunds[]';
    // rows written since v4.6.12 carry the goods / overpayment split: it must add up
    if (r.goodsAmount !== undefined && r.overpayAmount !== undefined && r.goodsAmount + r.overpayAmount !== r.amount) return 'refunds[] goods+overpay ≠ amount';
  }
  const refundRefs = (rec.refunds || []).map((r) => r.refundRef).filter(Boolean);
  if (new Set(refundRefs).size !== refundRefs.length) return 'refunds[] duplicate refundRef';
  if ((rec.refunds || []).reduce((s, r) => s + r.amount, 0) > (rec.refundedAmount || 0)) return 'refundedAmount < refunds[]';
  for (const x of rec.bankReceipts || []) {
    if (!x || typeof x !== 'object' || typeof x.ref !== 'string' || !canonRef(x.ref) || !Number.isSafeInteger(x.amount) || x.amount <= 0 || !RECEIPT_STATUS.includes(x.status)) return 'bankReceipts[]';
  }
  const liveRefs = (rec.bankReceipts || []).filter(live).map((x) => canonRef(x.ref));
  if (new Set(liveRefs).size !== liveRefs.length) return 'bankReceipts[] duplicate ref';
  const sum = (rec.bankReceipts || []).reduce((s, x) => s + x.amount, 0) + (rec.refundedAmount || 0);
  if (!Number.isSafeInteger(sum)) return 'totals overflow';
  for (const k of ['totalAmount', 'goodsTotal', 'serviceFee', 'shippingFee']) {
    if (rec[k] !== undefined && rec[k] !== null && !(typeof rec[k] === 'number' && Number.isFinite(rec[k]) && rec[k] >= 0)) return k;
  }
  return null;
}
const DATA_INVALID = { status: 409, error: { error: 'Dữ liệu tiền của đơn này không hợp lệ: đã khóa thao tác thanh toán / hoàn tiền, chờ Admin kiểm tra.', code: 'PAYMENT_DATA_INVALID' } };

function refOwners(db) {
  const owners = new Map();
  for (const r of [...(db.orders || []), ...(db.errands || [])]) {
    for (const ref of r.paymentRefs || []) if (!owners.has(canonRef(ref))) owners.set(canonRef(ref), { rec: r, entry: null });
    for (const x of r.bankReceipts || []) if (live(x)) owners.set(canonRef(x.ref), { rec: r, entry: x });
  }
  return owners;
}

// all=false: only Admin-verified money (refund cap); all=true: also shop-declared receipts (PAID gate)
// legacy records (before bankReceipts) only kept one Admin-verified amount: clamp it to the order value
function receivedTotal(rec, orderValue, { all = false } = {}) {
  if (Array.isArray(rec.bankReceipts) && rec.bankReceipts.length) {
    return rec.bankReceipts.filter((x) => (all ? live(x) : adminOk(x))).reduce((s, x) => s + (x.legacy ? Math.min(posAmount(x), orderValue) : posAmount(x)), 0);
  }
  return Math.min(Number.isSafeInteger(rec.verifiedReceivedAmount) && rec.verifiedReceivedAmount > 0 ? rec.verifiedReceivedAmount : 0, orderValue);
}

// returns { error, status } or { receipt, confirm } without touching the record
function checkReceipt(db, rec, orderValue, amountRaw, refRaw, { by = 'admin', allowOverCap = false, pending = [] } = {}) {
  const amount = parseAmount(amountRaw);
  const ref = canonRef(refRaw);
  if (!Number.isSafeInteger(amount) || amount <= 0 || !ref) {
    return { status: 400, error: { error: 'Nhập số tiền thực nhận trên sao kê (số nguyên, đồng) và mã giao dịch ngân hàng.', code: 'REFUND_RECEIPT_REQUIRED' } };
  }
  if (!REF_RE.test(ref)) {
    return { status: 400, error: { error: 'Mã giao dịch chỉ gồm chữ A-Z, số, dấu . _ / - (4–80 ký tự).', code: 'PAYMENT_REF_INVALID' } };
  }
  const owner = refOwners(db).get(ref);
  if (owner || pending.some((p) => p.ref === ref)) {
    // Admin confirming the very transaction the shop declared for this record, same amount
    if (by === 'admin' && owner && owner.rec === rec && owner.entry && owner.entry.by === 'shop' && !adminOk(owner.entry) && posAmount(owner.entry) === amount) {
      return { receipt: { ref, amount }, confirm: true };
    }
    return { status: 409, error: { error: 'Mã giao dịch này đã được ghi nhận rồi (cho đơn này hoặc đơn khác).', code: 'PAYMENT_REF_USED' } };
  }
  // overpayment is allowed (and refundable) up to twice the order value, which also catches typos;
  // Admin may record a larger real transfer with an explicit override and a note
  const soFar = receivedTotal(rec, orderValue, { all: true }) + pending.reduce((s, p) => s + p.amount, 0);
  if (!allowOverCap && soFar + amount > orderValue * 2) {
    return { status: 400, error: { error: `Tổng tiền thực nhận không được vượt ${(orderValue * 2).toLocaleString('vi-VN')}đ (gấp đôi giá trị đơn). Admin có thể ghi nhận ngoại lệ kèm ghi chú.`, code: 'RECEIPT_TOTAL_TOO_HIGH' } };
  }
  return { receipt: { ref, amount }, confirm: false };
}

function addReceipt(rec, orderValue, receipt, meta, confirm = false) {
  rec.bankReceipts = Array.isArray(rec.bankReceipts) ? rec.bankReceipts : [];
  const now = new Date().toISOString();
  if (confirm) {
    const e = rec.bankReceipts.find((x) => live(x) && canonRef(x.ref) === receipt.ref);
    e.status = 'VERIFIED';
    e.verifiedBy = meta.by;
    e.verifiedAt = now;
    if (meta.note) e.verifyNote = meta.note;
  } else {
    if (!rec.bankReceipts.length && Number(rec.verifiedReceivedAmount) > 0) {
      rec.bankReceipts.push({ ref: canonRef((rec.paymentRefs || [])[0] || `LEGACY-${rec.id}`), amount: receivedTotal(rec, orderValue), by: 'admin', status: 'VERIFIED', legacy: true });
    }
    rec.bankReceipts.push({ ...receipt, ...meta, status: meta.by === 'shop' ? 'DECLARED' : 'VERIFIED', at: now });
    rec.paymentRefs = [...new Set([...(rec.paymentRefs || []), receipt.ref])];
  }
  rec.verifiedReceivedAmount = receivedTotal(rec, orderValue);
}

// Shop marks a transfer order PAID: its receipts (net of refunds) must cover the order value.
// returns { error, status } or { receipts } (to be added after all other validation)
const goodsRefunded = (rec) => (rec.refunds || []).reduce((s, r) => s + (Number.isSafeInteger(r.goodsAmount) ? r.goodsAmount : Number(r.amount) || 0), 0);
// one formula for what the customer still owes (QR and the shop's PAID gate): refunded goods are no longer owed, refunded money is owed again
function amountDue(rec, orderValue, { all = false, extra = 0 } = {}) {
  const net = receivedTotal(rec, orderValue, { all }) + extra - (Number(rec.refundedAmount) || 0);
  const owed = Math.max(0, orderValue - goodsRefunded(rec));
  return { owed, net, due: Math.max(0, owed - net) };
}

function payGate(db, rec, orderValue, body) {
  if (dataProblem(rec)) return DATA_INVALID;
  if (isCashMethod(rec)) return { receipts: [] };
  const b = body || {};
  const list = Array.isArray(b.receipts) ? b.receipts : blank(b.paymentRef) && blank(b.receivedAmount) ? [] : [{ amount: b.receivedAmount, paymentRef: b.paymentRef }];
  if (list.length > MAX_RECEIPTS_PER_CALL) {
    return { status: 400, error: { error: `Tối đa ${MAX_RECEIPTS_PER_CALL} giao dịch mỗi lần.`, code: 'TOO_MANY_RECEIPTS' } };
  }
  const pending = [];
  for (const x of list) {
    const chk = checkReceipt(db, rec, orderValue, x && x.amount, x && x.paymentRef, { by: 'shop', pending });
    if (chk.error) return chk;
    pending.push(chk.receipt);
  }
  const { owed, net } = amountDue(rec, orderValue, { all: true, extra: pending.reduce((s, p) => s + p.amount, 0) });
  if (net < owed) {
    return {
      status: 400,
      error: {
        error: pending.length || net > 0
          ? `Sao kê mới ghi nhận ${Math.max(0, net).toLocaleString('vi-VN')}đ, còn thiếu ${(owed - net).toLocaleString('vi-VN')}đ. Nhập đủ các giao dịch khách đã chuyển.`
          : 'Đơn chuyển khoản: nhập số tiền và mã giao dịch trên sao kê ngân hàng của shop trước khi xác nhận đã thu tiền.',
        code: pending.length || net > 0 ? 'PAYMENT_SHORT' : 'PAYMENT_RECEIPT_REQUIRED'
      }
    };
  }
  return { receipts: pending };
}

// Admin rejects a shop-declared receipt that is not on the statement: it stops counting and its ref is released
function rejectReceipt(rec, orderValue, refRaw, note) {
  const ref = canonRef(refRaw);
  const e = (rec.bankReceipts || []).find((x) => live(x) && canonRef(x.ref) === ref);
  if (!e) return { status: 404, error: { error: 'Không thấy giao dịch này trong đơn.', code: 'RECEIPT_NOT_FOUND' } };
  if (adminOk(e)) return { status: 409, error: { error: 'Giao dịch đã được Admin xác nhận, không từ chối được.', code: 'RECEIPT_ALREADY_VERIFIED' } };
  Object.assign(e, { status: 'REJECTED', rejectedAt: new Date().toISOString(), rejectNote: note });
  rec.paymentRefs = (rec.paymentRefs || []).filter((r) => canonRef(r) !== ref);
  rec.verifiedReceivedAmount = receivedTotal(rec, orderValue);
  return { entry: e };
}

const declaredReceipts = (rec) => (rec.bankReceipts || []).filter((x) => live(x) && !adminOk(x));
const netReceived = (rec, orderValue) => receivedTotal(rec, orderValue, { all: true }) - (Number(rec.refundedAmount) || 0);

const applyShopReceipts = (rec, orderValue, receipts) => receipts.forEach((r) => addReceipt(rec, orderValue, r, { by: 'shop' }));

// money above the order value (refunding it is not a refund of goods)
const overpaid = (rec, orderValue) => Math.max(0, receivedTotal(rec, orderValue) - orderValue);

// customers and shops never see bank references, statement amounts or receipt hashes
// (recursively: dispute snapshots and history entries may carry copies)
const RECON_KEYS = new Set(['verifiedReceivedAmount', 'paymentRefs', 'bankReceipts', 'receiptHashes', 'paymentRef', 'receipts', 'refundIntents']);
function stripDeep(v, depth) {
  if (Array.isArray(v)) return depth > 6 ? [] : v.map((x) => stripDeep(x, depth + 1));
  if (!v || typeof v !== 'object') return v;
  if (depth > 6) return {};
  const out = {};
  for (const [k, x] of Object.entries(v)) {
    if (RECON_KEYS.has(k)) continue;
    out[k] = k === 'refunds' && Array.isArray(x) ? x.map((r) => ({ id: r && r.id, disputeId: r && r.disputeId, amount: r && r.amount, at: r && r.at })) : stripDeep(x, depth + 1);
  }
  return out;
}
const stripRecon = (rec) => stripDeep(rec, 0);

module.exports = { dataProblem, DATA_INVALID, parseAmount, amountDue, goodsRefunded, canonRef, refOwners, receivedTotal, checkReceipt, addReceipt, payGate, applyShopReceipts, rejectReceipt, declaredReceipts, netReceived, overpaid, stripRecon, isCashMethod };

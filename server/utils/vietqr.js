'use strict';

const { findBank } = require('../config');
const { toUpperAsciiName } = require('./text');

function buildVietQr(shop, totalAmount, orderCode) {
  const bankInfo = findBank(shop.bankBin) || findBank(shop.bankShortName);
  // never fall back to a default bank: an unknown bank simply has no QR
  const bankBin = String(shop.bankBin || (bankInfo ? bankInfo.bin : '')).trim();
  const bankShortName = shop.bankShortName || (bankInfo ? bankInfo.shortName : '');
  const bankName = bankInfo ? bankInfo.name : bankShortName;
  const accountNo = String(shop.bankAccountNo || '').replace(/\s+/g, '');
  const accountName = toUpperAsciiName(shop.bankAccountName || shop.ownerName || shop.shopName);
  const amount = Math.max(0, Math.round(Number(totalAmount) || 0));
  const transferContent = String(orderCode).trim();

  const qrImageUrl =
    bankInfo && bankBin && accountNo
      ? `https://img.vietqr.io/image/${encodeURIComponent(bankBin)}-${encodeURIComponent(accountNo)}-compact2.png?amount=${amount}&addInfo=${encodeURIComponent(transferContent)}&accountName=${encodeURIComponent(accountName)}`
      : null;

  return {
    bankBin,
    bankShortName,
    bankName,
    accountNo,
    accountName,
    amount,
    addInfo: transferContent,
    transferContent,
    template: 'compact2',
    qrImageUrl,
    imageUrl: qrImageUrl
  };
}

// same QR, re-priced (e.g. to what the customer still owes after a partial transfer)
// rebuilt from the validated bank fields of the order's snapshot, never by editing the stored URL
function withAmount(qr, amount, orderCode) {
  if (!qr) return qr;
  // only a bank from the known (versioned) list gets a QR; its name comes from the BIN, never from stored text
  const bank = /^\d{6}$/.test(String(qr.bankBin || '')) ? findBank(String(qr.bankBin)) : null;
  const ok = !!bank && String(bank.bin) === String(qr.bankBin) && /^\d{4,20}$/.test(String(qr.accountNo || ''));
  const out = buildVietQr({ bankBin: qr.bankBin, bankShortName: bank ? bank.shortName : qr.bankShortName, bankAccountNo: qr.accountNo, bankAccountName: qr.accountName }, amount, orderCode || qr.transferContent || '');
  return ok ? out : { ...out, qrImageUrl: null, imageUrl: null, bankUnknown: true };
}

module.exports = {
  buildVietQr,
  withAmount
};

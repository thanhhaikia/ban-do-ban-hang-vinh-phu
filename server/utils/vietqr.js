'use strict';

const { findBank } = require('../config');
const { toUpperAsciiName } = require('./text');

function buildVietQr(shop, totalAmount, orderCode) {
  const bankInfo = findBank(shop.bankBin) || findBank(shop.bankShortName);
  const bankBin = String(shop.bankBin || (bankInfo ? bankInfo.bin : '970436')).trim();
  const bankShortName =
    shop.bankShortName || (bankInfo ? bankInfo.shortName : 'Vietcombank');
  const bankName = bankInfo ? bankInfo.name : bankShortName;
  const accountNo = String(shop.bankAccountNo || '').replace(/\s+/g, '');
  const accountName = toUpperAsciiName(shop.bankAccountName || shop.ownerName || shop.shopName);
  const amount = Math.max(0, Math.round(Number(totalAmount) || 0));
  const transferContent = String(orderCode).trim();

  const qrImageUrl =
    bankBin && accountNo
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
  const ok = /^\d{6}$/.test(String(qr.bankBin || '')) && /^\d{4,20}$/.test(String(qr.accountNo || ''));
  const out = buildVietQr({ bankBin: qr.bankBin, bankShortName: qr.bankShortName, bankAccountNo: qr.accountNo, bankAccountName: qr.accountName }, amount, orderCode || qr.transferContent || '');
  return ok ? out : { ...out, qrImageUrl: null, imageUrl: null };
}

module.exports = {
  buildVietQr,
  withAmount
};

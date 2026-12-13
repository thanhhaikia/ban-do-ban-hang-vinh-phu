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

module.exports = {
  buildVietQr
};

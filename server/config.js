'use strict';

const CENTER = {
  name: 'Vinh Phú, Bình Trung, Thăng Bình, Quảng Nam',
  shortName: 'Vinh Phú, Bình Trung',
  village: 'Thôn Vinh Phú',
  commune: 'Xã Bình Trung',
  district: 'Huyện Thăng Bình',
  province: 'Tỉnh Quảng Nam',
  lat: 15.6566664,
  lng: 108.4103258
};

const MAX_RADIUS_KM = 50;
const RADIUS_FILTERS = [3, 5, 10, 30, 50];
const VERIFICATION_STATUSES = ['pending', 'approved', 'rejected', 'suspended'];
const IS_PROD = process.env.NODE_ENV === 'production';
const ADMIN_CREDENTIALS = {
  username: process.env.ADMIN_USER || (IS_PROD ? '' : 'admin'),
  password: process.env.ADMIN_PASS || (IS_PROD ? '' : 'admin123')
};

const CATEGORIES = [
  {
    id: 'tap_hoa',
    code: 'tap_hoa',
    name: 'Tạp hóa & Đại lý Bia - Nước ngọt',
    shortName: 'Tạp hóa & Bia',
    icon: '🏪',
    color: '#e11d48',
    description: 'Tạp hóa tổng hợp, đại lý bia Tiger, Larue, nước giải khát, nhu yếu phẩm gia đình'
  },
  {
    id: 'cafe',
    code: 'cafe',
    name: 'Quán Cà phê & Đồ uống',
    shortName: 'Cafe & Đồ uống',
    icon: '☕',
    color: '#d97706',
    description: 'Cà phê rang xay, cà phê pha sẵn, trà, sinh tố, nước ép giao tận nơi'
  },
  {
    id: 'dien_nuoc',
    code: 'dien_nuoc',
    name: 'Điện nước & Kim khí',
    shortName: 'Điện nước',
    icon: '🔧',
    color: '#0284c7',
    description: 'Ống nhựa PVC, phụ kiện nước, dây điện Cadivi, bóng đèn LED, thiết bị vệ sinh, kim khí'
  },
  {
    id: 'vat_tu',
    code: 'vat_tu',
    name: 'Vật tư Xây dựng & Thiết bị',
    shortName: 'Vật tư XD',
    icon: '🧱',
    color: '#4f46e5',
    description: 'Xi măng, sắt thép, gạch ốp lát, sơn chống thấm, vật tư công trình dân dụng'
  },
  {
    id: 'nuoc_dua',
    code: 'nuoc_dua',
    name: 'Nước dừa & Trái dừa (Bình Định, Miền Tây)',
    shortName: 'Nước dừa & Trái dừa',
    icon: '🥥',
    color: '#059669',
    description: 'Dừa tươi Bình Định, dừa xiêm xanh Miền Tây, nước dừa tươi đóng chai, sỉ lẻ cho tạp hóa & quán nước'
  },
  {
    id: 'an_vat_tra_sua',
    code: 'an_vat_tra_sua',
    name: 'Ăn vặt & Trà sữa',
    shortName: 'Ăn vặt & Trà sữa',
    icon: '🧋',
    color: '#ec4899',
    description: 'Trà sữa trân châu, cà phê mang đi, cá viên chiên, xiên que, bánh tráng trộn, bánh tráng nướng, trà đào'
  },
  {
    id: 'ho_kinh_doanh',
    code: 'ho_kinh_doanh',
    name: 'Hộ kinh doanh Nông sản & Gia dụng',
    shortName: 'Nông sản & Hộ KD',
    icon: '🌾',
    color: '#16a34a',
    description: 'Gạo quê Quảng Nam, dầu phụng ép nguyên chất, nông sản sạch, gas & đồ gia dụng'
  }
];

const BANKS = [
  { bin: '970436', shortName: 'Vietcombank', code: 'VCB', name: 'Ngân hàng TMCP Ngoại thương Việt Nam (Vietcombank)' },
  { bin: '970415', shortName: 'VietinBank', code: 'ICB', name: 'Ngân hàng TMCP Công Thương Việt Nam (VietinBank)' },
  { bin: '970422', shortName: 'MBBank', code: 'MB', name: 'Ngân hàng TMCP Quân Đội (MBBank)' },
  { bin: '970418', shortName: 'BIDV', code: 'BIDV', name: 'Ngân hàng TMCP Đầu tư và Phát triển Việt Nam (BIDV)' },
  { bin: '970405', shortName: 'Agribank', code: 'VBA', name: 'Ngân hàng Nông nghiệp và Phát triển Nông thôn Việt Nam (Agribank)' },
  { bin: '970407', shortName: 'Techcombank', code: 'TCB', name: 'Ngân hàng TMCP Kỹ thương Việt Nam (Techcombank)' },
  { bin: '970416', shortName: 'ACB', code: 'ACB', name: 'Ngân hàng TMCP Á Châu (ACB)' },
  { bin: '970432', shortName: 'VPBank', code: 'VPB', name: 'Ngân hàng TMCP Việt Nam Thịnh Vượng (VPBank)' },
  { bin: '970423', shortName: 'TPBank', code: 'TPB', name: 'Ngân hàng TMCP Tiên Phong (TPBank)' },
  { bin: '970403', shortName: 'Sacombank', code: 'STB', name: 'Ngân hàng TMCP Sài Gòn Thương Tín (Sacombank)' }
];

const PAYMENT_METHODS = [
  {
    id: 'CASH_COD',
    code: 'CASH_COD',
    name: 'Tiền mặt khi nhận hàng (COD)',
    description: 'Thanh toán tiền mặt trực tiếp cho người giao hàng khi kiểm nhận đủ hàng'
  },
  {
    id: 'TRANSFER_ON_DELIVERY',
    code: 'TRANSFER_ON_DELIVERY',
    name: 'Chuyển khoản sau khi nhận hàng',
    description: 'Nhận hàng, kiểm tra xong mới quét mã QR chuyển khoản vào tài khoản chủ shop'
  },
  {
    id: 'VIETQR_NOW',
    code: 'VIETQR_NOW',
    name: 'Thanh toán chuyển khoản mã QR luôn',
    description: 'Quét mã VietQR động đúng số tiền và mã đơn hàng ngay khi đặt mua'
  }
];

const ORDER_STATUSES = ['PENDING', 'CONFIRMED', 'SHIPPING', 'COMPLETED', 'CANCELLED'];
const PAYMENT_STATUSES = ['UNPAID', 'CUSTOMER_MARKED_PAID', 'PAID'];

const QUICK_SUGGESTIONS = [
  'Bia Tiger',
  'Dừa tươi Bình Định',
  'Trà sữa trân châu',
  'Cá viên chiên',
  'Bánh tráng trộn',
  'Cà phê sữa đá',
  'Ống nhựa PVC phi 21',
  'Gạo tẻ',
  'Phân NPK',
  'Đổi bình gas'
];

function findBank(binOrShortName) {
  if (!binOrShortName) return null;
  const key = String(binOrShortName).trim().toLowerCase();
  return (
    BANKS.find(
      (b) =>
        b.bin === key ||
        b.shortName.toLowerCase() === key ||
        b.code.toLowerCase() === key
    ) || null
  );
}

function findCategory(categoryId) {
  if (!categoryId) return null;
  const key = String(categoryId).trim().toLowerCase();
  return CATEGORIES.find((c) => c.id === key || c.code === key) || null;
}

module.exports = {
  CENTER,
  MAX_RADIUS_KM,
  RADIUS_FILTERS,
  VERIFICATION_STATUSES,
  ADMIN_CREDENTIALS,
  CATEGORIES,
  BANKS,
  PAYMENT_METHODS,
  ORDER_STATUSES,
  PAYMENT_STATUSES,
  QUICK_SUGGESTIONS,
  findBank,
  findCategory
};

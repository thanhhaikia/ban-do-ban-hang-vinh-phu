'use strict';

const CENTER = {
  appName: 'Bản Đồ Bán Hàng Xã Thăng Điền',
  brandName: 'Siri Nono',
  name: 'Xã Thăng Điền, TP. Đà Nẵng (tâm Vĩnh Phú)',
  shortName: 'Xã Thăng Điền, TP. Đà Nẵng',
  village: 'Khu vực Vĩnh Phú',
  commune: 'Xã Thăng Điền',
  communeCode: '20848',
  district: null,
  province: 'TP. Đà Nẵng',
  provinceCode: '48',
  legacyAliases: ['Vĩnh Phú', 'Bình Trung', 'Bình An', 'Bình Tú', 'Thăng Bình', 'Quảng Nam'],
  lat: 15.6566664,
  lng: 108.4103258
};

// Danh mục đơn vị hành chính cấp xã mới sau sáp nhập 01/07/2025 (NQ 1659/NQ-UBTVQH15, QĐ 19/2025/QĐ-TTg)
// trong vùng phủ 50km quanh tâm Xã Thăng Điền, TP. Đà Nẵng (bỏ cấp huyện)
const ADMIN_UNITS_50KM = [
  { name: 'Xã Thăng Điền', code: '20848', legacy: ['Bình Trung', 'Bình An', 'Bình Tú', 'Vĩnh Phú', 'Thăng Bình'] },
  { name: 'Xã Thăng Bình', code: '20791', legacy: ['Hà Lam', 'Bình Nguyên', 'Bình Quý', 'Bình Phục', 'Thăng Bình'] },
  { name: 'Xã Thăng An', code: '20794', legacy: ['Bình Triều', 'Bình Giang', 'Bình Đào', 'Bình Minh', 'Bình Dương'] },
  { name: 'Xã Thăng Trường', code: '20836', legacy: ['Bình Nam', 'Bình Hải', 'Bình Sa'] },
  { name: 'Xã Thăng Phú', code: '20827', legacy: ['Bình Phú', 'Bình Quế'] },
  { name: 'Xã Đồng Dương', code: '20818', legacy: ['Bình Lãnh', 'Bình Trị', 'Bình Định'] },
  { name: 'Phường Tam Kỳ', code: '', legacy: ['Tam Kỳ', 'An Mỹ', 'An Xuân', 'Trường Xuân'] },
  { name: 'Phường Quảng Phú', code: '', legacy: ['Tam Phú', 'Tam Thanh', 'An Phú', 'Tam Kỳ'] },
  { name: 'Phường Hương Trà', code: '', legacy: ['An Sơn', 'Hòa Hương', 'Tam Ngọc', 'Tam Kỳ'] },
  { name: 'Phường Bàn Thạch', code: '', legacy: ['Tân Thạnh', 'Hòa Thuận', 'Tam Thăng', 'Tam Kỳ'] },
  { name: 'Xã Tây Hồ', code: '', legacy: ['Phú Ninh', 'Tam Phước', 'Tam An', 'Tam Thành'] },
  { name: 'Xã Chiên Đàn', code: '', legacy: ['Phú Thịnh', 'Tam Đàn', 'Tam Thái', 'Phú Ninh'] },
  { name: 'Xã Phú Ninh', code: '', legacy: ['Tam Dân', 'Tam Đại', 'Tam Lãnh', 'Phú Ninh'] },
  { name: 'Xã Quế Sơn', code: '', legacy: ['Đông Phú', 'Quế Minh', 'Quế An', 'Quế Long', 'Quế Phong'] },
  { name: 'Xã Quế Sơn Trung', code: '', legacy: ['Quế Thuận', 'Quế Hiệp', 'Quế Châu', 'Quế Mỹ'] },
  { name: 'Xã Xuân Phú', code: '', legacy: ['Hương An', 'Quế Xuân 1', 'Quế Xuân 2', 'Quế Phú'] },
  { name: 'Xã Nam Phước', code: '', legacy: ['Nam Phước', 'Duy Phước', 'Duy Vinh', 'Duy Xuyên'] },
  { name: 'Xã Duy Nghĩa', code: '', legacy: ['Duy Nghĩa', 'Duy Hải', 'Duy Thành', 'Duy Xuyên'] },
  { name: 'Xã Duy Xuyên', code: '', legacy: ['Duy Trung', 'Duy Sơn', 'Duy Trinh', 'Duy Xuyên'] },
  { name: 'Phường Hội An', code: '', legacy: ['Minh An', 'Cẩm Phô', 'Sơn Phong', 'Cẩm Nam', 'Hội An'] },
  { name: 'Phường Hội An Đông', code: '', legacy: ['Cẩm Châu', 'Cửa Đại', 'Cẩm Thanh', 'Hội An'] },
  { name: 'Phường Hội An Tây', code: '', legacy: ['Thanh Hà', 'Tân An', 'Cẩm An', 'Cẩm Hà', 'Hội An'] },
  { name: 'Phường Điện Bàn', code: '', legacy: ['Vĩnh Điện', 'Điện Phương', 'Điện Minh', 'Điện Bàn'] },
  { name: 'Phường Điện Bàn Đông', code: '', legacy: ['Điện Ngọc', 'Điện Dương', 'Điện Nam', 'Điện Bàn'] },
  { name: 'Phường An Thắng', code: '', legacy: ['Điện An', 'Điện Thắng', 'Điện Bàn'] },
  { name: 'Xã Gò Nổi', code: '', legacy: ['Điện Phong', 'Điện Trung', 'Điện Quang', 'Điện Bàn'] },
  { name: 'Xã Núi Thành', code: '', legacy: ['Núi Thành', 'Tam Quang', 'Tam Nghĩa', 'Tam Hiệp', 'Tam Giang'] },
  { name: 'Xã Tam Xuân', code: '', legacy: ['Tam Xuân 1', 'Tam Xuân 2', 'Tam Tiến', 'Núi Thành'] },
  { name: 'Xã Tam Anh', code: '', legacy: ['Tam Anh Bắc', 'Tam Anh Nam', 'Tam Hòa', 'Núi Thành'] },
  { name: 'Xã Tiên Phước', code: '', legacy: ['Tiên Kỳ', 'Tiên Mỹ', 'Tiên Phong', 'Tiên Thọ', 'Tiên Phước'] },
  { name: 'Xã Hiệp Đức', code: '', legacy: ['Tân Bình', 'Quế Tân', 'Quế Lưu', 'Hiệp Đức'] },
  { name: 'Xã Đại Lộc', code: '', legacy: ['Ái Nghĩa', 'Đại Hiệp', 'Đại Hòa', 'Đại An', 'Đại Nghĩa'] },
  { name: 'Phường Ngũ Hành Sơn', code: '', legacy: ['Mỹ An', 'Khuê Mỹ', 'Hòa Hải', 'Hòa Quý', 'Đà Nẵng'] },
  { name: 'Phường Hòa Xuân', code: '', legacy: ['Hòa Xuân', 'Hòa Châu', 'Hòa Phước', 'Đà Nẵng'] },
  { name: 'Phường Cẩm Lệ', code: '', legacy: ['Hòa Thọ Đông', 'Hòa Thọ Tây', 'Khuê Trung', 'Đà Nẵng'] },
  { name: 'Phường Hải Châu', code: '', legacy: ['Hải Châu', 'Thạch Thang', 'Phước Ninh', 'Đà Nẵng'] }
];

const MAX_RADIUS_KM = 50;
const RADIUS_FILTERS = [3, 5, 10, 30, 50];
const VERIFICATION_STATUSES = ['pending', 'approved', 'rejected', 'suspended'];

function isDevMode() {
  const env = String(process.env.NODE_ENV || '').trim().toLowerCase();
  return env === 'development' || env === 'test';
}

function getAdminCredentials() {
  const dev = isDevMode();
  return {
    username: String(process.env.ADMIN_USER || (dev ? 'admin' : '')).trim(),
    password: String(process.env.ADMIN_PASS || (dev ? 'admin123' : ''))
  };
}

const ADMIN_CREDENTIALS = getAdminCredentials();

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
  ADMIN_UNITS_50KM,
  MAX_RADIUS_KM,
  RADIUS_FILTERS,
  VERIFICATION_STATUSES,
  isDevMode,
  ADMIN_CREDENTIALS,
  getAdminCredentials,
  CATEGORIES,
  BANKS,
  PAYMENT_METHODS,
  ORDER_STATUSES,
  PAYMENT_STATUSES,
  QUICK_SUGGESTIONS,
  findBank,
  findCategory
};

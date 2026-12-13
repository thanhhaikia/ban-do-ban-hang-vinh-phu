'use strict';

/**
 * Seed Dataset: Bản Đồ Bán Hàng Thực Tế Khu Vực Vinh Phú - Bình Trung (Bán kính 30km)
 * Tâm bản đồ: Thôn Vinh Phú, Xã Bình Trung, Huyện Thăng Bình, Tỉnh Quảng Nam
 * Tọa độ chuẩn: lat 15.6566664, lng 108.4103258
 *
 * Tài khoản Chủ Shop Thành Viên Demo (mật khẩu chung cho toàn bộ 17 shop: "123456"):
 *  - Shop 01 (0.22km, Demo chính): 0905111222 / minhtam.vinhphu@gmail.com   | Đại Lý Bia & Tạp Hóa Minh Tâm
 *  - Shop 02 (0.29km, Cafe):       0905222333 / cafe.huongque.vp@gmail.com  | Quán Cafe & Rang Xay Hương Quê Vinh Phú
 *  - Shop 03 (0.55km, Nông sản):   0935333444 / nongsan.babay@gmail.com     | Hộ Kinh Doanh Gạo Quê & Nông Sản Bà Bảy
 *  - Shop 04 (0.93km, Điện nước):  0905444555 / diennuoc.tuanphat@gmail.com | Cửa Hàng Điện Nước & Kim Khí Tuấn Phát
 *  - Shop 05 (1.26km, Đại lý bia): 0905555666 / dailybia.thanhhoa@gmail.com | Tạp Hóa & Phân Phối Bia Nước Ngọt Thanh Hòa
 *  - Shop 06 (1.76km, Vật tư XD):  0914666777 / vlxd.hoanglong.bt@gmail.com | Cửa Hàng VLXD & Thiết Bị Xây Dựng Hoàng Long
 *  - Shop 07 (8.23km, Điện nước):  0905777888 / quangthinh.led@gmail.com    | Trung Tâm Điện Nước & Đèn LED Quang Thịnh
 *  - Shop 08 (8.35km, Đại lý bia): 0935888999 / daily.phuocloc.bp@gmail.com | Đại Lý Bia Nước Ngọt Phước Lộc (Bình Phục)
 *  - Shop 09 (9.82km, Hộ KD):      0983112233 / conam.binhquy@gmail.com     | Hộ Kinh Doanh Nông Sản & Gia Dụng Cô Năm
 *  - Shop 10 (11.10km, Hà Lam):    0905999111 / tongdaily.hungthinh.halam@gmail.com | Tổng Đại Lý Bia & Tạp Hóa Hưng Thịnh
 *  - Shop 11 (11.48km, Tam Kỳ):    0914223344 / diennuoc.tamkypro@gmail.com | NPP Điện Nước Cadivi - Bình Minh Tam Kỳ
 *  - Shop 12 (13.08km, Bình Minh): 0905345678 / nuocmam.cuakhe.bm@gmail.com | HKD Nước Mắm Cửa Khe & Tạp Hóa Biển Bình Minh
 *  - Shop 13 (13.09km, Phú Ninh):  0983456789 / vattu.phuthinh.pn@gmail.com | Tổng Kho Vật Tư XD & Sắt Thép Phú Thịnh
 *  - Shop 14 (20.45km, Quế Sơn):   0935678910 / dacsan.queson@gmail.com     | HKD Nông Sản & Phở Sắn Đông Phú
 *  - Shop 15 (23.91km, Tiên Phước):0914789123 / nongsan.tienphuoc@gmail.com | HKD Tiêu Quê & Nông Sản Tiên Kỳ
 *  - Shop 16 (25.07km, Nam Phước): 0905891234 / tongkho.namphuoc@gmail.com  | Tổng Kho Đồ Uống & Cafe Nam Phước
 *  - Shop 17 (26.05km, Hội An):    0935912345 / caferangmoc.phohoi@gmail.com| Xưởng Cafe Rang Mộc & Trà Thảo Mộc Phố Hội
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { CENTER, MAX_RADIUS_KM } = require('../config');
const { hashPassword } = require('../utils/auth');
const { haversineKm, roundKm, buildGoogleMapsUrl, buildGoogleDirectionsUrl } = require('../utils/geo');
const { parseKeywordList } = require('../utils/text');
const { buildVietQr } = require('../utils/vietqr');

const DEMO_PASSWORD = '123456';

const RAW_SHOPS = [
  {
    id: 'shop-01',
    shopName: 'Đại Lý Bia & Tạp Hóa Minh Tâm',
    ownerName: 'Nguyễn Minh Tâm',
    phone: '0905111222',
    email: 'minhtam.vinhphu@gmail.com',
    businessCode: '33F8001201',
    category: 'tap_hoa',
    description:
      'Đại lý bia Tiger, Larue, nước giải khát & tạp hóa tổng hợp ngay trung tâm Thôn Vinh Phú. Giao tận nhà nhanh 15 phút, hỗ trợ bia ướp lạnh cho tiệc gia đình.',
    address: 'Tổ 2, Thôn Vinh Phú, Xã Thăng Điền, TP. Đà Nẵng (Bình Trung cũ)',
    commune: 'Xã Thăng Điền', communeOld: 'Xã Bình Trung (Thăng Bình cũ)',
    lat: 15.6582,
    lng: 108.4116,
    openHours: '06:00 - 22:00',
    deliveryRadiusKm: 10,
    baseShipFee: 0,
    shipFeePerKm: 3000,
    freeShipMinOrder: 300000,
    bankBin: '970436',
    bankShortName: 'Vietcombank',
    bankAccountNo: '0651000889123',
    bankAccountName: 'NGUYEN MINH TAM',
    products: [
      {
        id: 'prod-01-tg24',
        sku: 'TG-24L',
        name: 'Thùng Bia Tiger 24 lon 330ml',
        keywords: 'bia tiger, thung bia tiger, bia lon, tiger nau, do uong tiec',
        category: 'tap_hoa',
        brand: 'Tiger',
        unit: 'Thùng 24 lon',
        unitOptions: [
          { unit: 'Thùng 24 lon', price: 348000 },
          { unit: 'Lốc 6 lon', price: 90000 },
          { unit: 'Lon 330ml', price: 15500 }
        ],
        price: 348000,
        wholesalePrice: 343000,
        wholesaleMinQty: 5,
        stockQty: 85,
        inStock: true,
        spec: 'Thùng carton 24 lon x 330ml, nồng độ cồn 5.0%, date mới chính hãng',
        deliveryNote: 'Giao siêu tốc 15 phút tại Vinh Phú - Bình Trung, có sẵn bia ướp lạnh'
      },
      {
        id: 'prod-01-tgc24',
        sku: 'TGC-24L',
        name: 'Thùng Bia Tiger Crystal (Tiger Bạc) 24 lon 330ml',
        keywords: 'bia tiger, tiger bac, tiger crystal, thung bia tiger bac',
        category: 'tap_hoa',
        brand: 'Tiger',
        unit: 'Thùng 24 lon',
        unitOptions: [
          { unit: 'Thùng 24 lon', price: 365000 },
          { unit: 'Lốc 6 lon', price: 94000 },
          { unit: 'Lon 330ml', price: 16500 }
        ],
        price: 365000,
        wholesalePrice: 360000,
        wholesaleMinQty: 5,
        stockQty: 60,
        inStock: true,
        spec: 'Thùng 24 lon cao 330ml, vị êm đằm dễ uống',
        deliveryNote: 'Miễn phí giao trong thôn Vinh Phú'
      },
      {
        id: 'prod-01-lr24',
        sku: 'LR-24L',
        name: 'Thùng Bia Larue Xanh 24 lon 330ml',
        keywords: 'bia larue, thung bia larue, bia quang nam, larue xanh',
        category: 'tap_hoa',
        brand: 'Larue',
        unit: 'Thùng 24 lon',
        unitOptions: [
          { unit: 'Thùng 24 lon', price: 265000 },
          { unit: 'Lốc 6 lon', price: 69000 }
        ],
        price: 265000,
        wholesalePrice: 260000,
        wholesaleMinQty: 5,
        stockQty: 110,
        inStock: true,
        spec: 'Thùng 24 lon x 330ml chuẩn vị miền Trung',
        deliveryNote: 'Hỗ trợ đổi trả vỏ thùng nguyên niêm'
      },
      {
        id: 'prod-01-cc24',
        sku: 'CC-24L',
        name: 'Thùng Nước Ngọt Coca-Cola 24 lon 320ml',
        keywords: 'coca cola, nuoc ngot, thung coca, nuoc giai khat',
        category: 'tap_hoa',
        brand: 'Coca-Cola',
        unit: 'Thùng 24 lon',
        unitOptions: [
          { unit: 'Thùng 24 lon', price: 195000 },
          { unit: 'Lốc 6 lon', price: 52000 }
        ],
        price: 195000,
        wholesalePrice: 190000,
        wholesaleMinQty: 5,
        stockQty: 70,
        inStock: true,
        spec: 'Thùng 24 lon x 320ml chính hãng',
        deliveryNote: 'Có sẵn lon ướp lạnh giao ngay'
      },
      {
        id: 'prod-01-mn30',
        sku: 'MN-30G',
        name: 'Thùng Mì Hảo Hảo Tôm Chua Cay 30 gói',
        keywords: 'mi tom, mi hao hao, thung mi, tap hoa',
        category: 'tap_hoa',
        brand: 'Acecook',
        unit: 'Thùng 30 gói',
        unitOptions: [
          { unit: 'Thùng 30 gói', price: 118000 },
          { unit: 'Lốc 10 gói', price: 41000 }
        ],
        price: 118000,
        wholesalePrice: 114000,
        wholesaleMinQty: 10,
        stockQty: 95,
        inStock: true,
        spec: '30 gói x 75g hương vị tôm chua cay',
        deliveryNote: 'Giao kèm đơn tạp hóa tận nhà'
      }
    ]
  },
  {
    id: 'shop-02',
    shopName: 'Quán Cafe & Rang Xay Hương Quê Vinh Phú',
    ownerName: 'Trần Thị Thu Hương',
    phone: '0905222333',
    email: 'cafe.huongque.vp@gmail.com',
    businessCode: '33F8001202',
    category: 'cafe',
    description:
      'Cà phê hạt rang mộc nguyên chất tại chỗ, cà phê pha phin truyền thống, trà đào cam sả giao tận nơi khu vực Bình Trung - Thăng Bình.',
    address: 'Ngã tư Thôn Vinh Phú, Xã Thăng Điền, TP. Đà Nẵng (Bình Trung cũ)',
    commune: 'Xã Thăng Điền', communeOld: 'Xã Bình Trung (Thăng Bình cũ)',
    lat: 15.6548,
    lng: 108.4084,
    openHours: '05:30 - 21:30',
    deliveryRadiusKm: 8,
    baseShipFee: 5000,
    shipFeePerKm: 3000,
    freeShipMinOrder: 100000,
    bankBin: '970422',
    bankShortName: 'MBBank',
    bankAccountNo: '0905222333',
    bankAccountName: 'TRAN THI THU HUONG',
    products: [
      {
        id: 'prod-02-cfxay',
        sku: 'CF-XAY-500',
        name: 'Cà Phê Rang Mộc Nguyên Chất Robusta - Arabica (Gói 500g)',
        keywords: 'ca phe, cafe, cafe rang xay, ca phe bot, cafe nguyen chat',
        category: 'cafe',
        brand: 'Hương Quê Vinh Phú',
        unit: 'Gói 500g',
        unitOptions: [
          { unit: 'Gói 500g', price: 95000 },
          { unit: 'Kg (2 gói)', price: 185000 }
        ],
        price: 95000,
        wholesalePrice: 85000,
        wholesaleMinQty: 10,
        stockQty: 50,
        inStock: true,
        spec: 'Phối trộn 80% Robusta Đắk Lắk & 20% Arabica Cầu Đất, không tẩm bơ hương liệu',
        deliveryNote: 'Hỗ trợ xay mịn pha phin hoặc pha máy theo yêu cầu'
      },
      {
        id: 'prod-02-cfsua',
        sku: 'CF-SUA-LY',
        name: 'Cà Phê Sữa Đá Pha Phin Truyền Thống',
        keywords: 'ca phe, cafe, ca phe sua da, cafe pha phin, do uong',
        category: 'cafe',
        brand: 'Hương Quê Vinh Phú',
        unit: 'Ly 500ml',
        unitOptions: [
          { unit: 'Ly 500ml', price: 18000 },
          { unit: 'Chai 500ml pha sẵn (4-5 ly)', price: 55000 }
        ],
        price: 18000,
        wholesalePrice: 16000,
        wholesaleMinQty: 10,
        stockQty: 200,
        inStock: true,
        spec: 'Pha phin đậm vị, để riêng đá nếu giao xa trên 3km',
        deliveryNote: 'Giao nóng/lạnh trong vòng 15 phút quanh Vinh Phú'
      },
      {
        id: 'prod-02-tradao',
        sku: 'TD-CAMSA',
        name: 'Trà Đào Cam Sả Mật Ong',
        keywords: 'tra dao, tra cam sa, nuoc giai khat, cafe, do uong',
        category: 'cafe',
        brand: 'Hương Quê Vinh Phú',
        unit: 'Ly 500ml',
        unitOptions: [{ unit: 'Ly 500ml', price: 25000 }],
        price: 25000,
        wholesalePrice: 22000,
        wholesaleMinQty: 10,
        stockQty: 150,
        inStock: true,
        spec: 'Trà ủ tươi kèm miếng đào giòn, cam vàng và sả tươi',
        deliveryNote: 'Đóng nắp ép màng giữ nhiệt sạch sẽ'
      }
    ]
  },
  {
    id: 'shop-03',
    shopName: 'Hộ Kinh Doanh Gạo Quê & Nông Sản Bà Bảy',
    ownerName: 'Lê Thị Bảy',
    phone: '0935333444',
    email: 'nongsan.babay@gmail.com',
    businessCode: '33F8001203',
    category: 'ho_kinh_doanh',
    description:
      'Chuyên gạo quê Bình Trung xát dối mới mỗi tuần, gạo ST25, dầu ăn, đổi bình gas Petrolimex chính hãng tận bếp cho bà con.',
    address: 'Thôn Vinh Phú (gần Nhà văn hóa thôn), Xã Thăng Điền, TP. Đà Nẵng (Bình Trung cũ)',
    commune: 'Xã Thăng Điền', communeOld: 'Xã Bình Trung (Thăng Bình cũ)',
    lat: 15.6605,
    lng: 108.4071,
    openHours: '06:00 - 20:00',
    deliveryRadiusKm: 12,
    baseShipFee: 5000,
    shipFeePerKm: 2500,
    freeShipMinOrder: 250000,
    bankBin: '970405',
    bankShortName: 'Agribank',
    bankAccountNo: '4206205198721',
    bankAccountName: 'LE THI BAY',
    products: [
      {
        id: 'prod-03-gaobt',
        sku: 'GAO-BT-10',
        name: 'Gạo Thơm Quê Bình Trung Xát Dối (Bao 10kg)',
        keywords: 'gao, gao que, gao binh trung, luong thuc, nong san',
        category: 'ho_kinh_doanh',
        brand: 'Gạo Quê Bình Trung',
        unit: 'Bao 10kg',
        unitOptions: [
          { unit: 'Bao 10kg', price: 175000 },
          { unit: 'Bao 25kg', price: 425000 },
          { unit: 'Kg lẻ', price: 18000 }
        ],
        price: 175000,
        wholesalePrice: 168000,
        wholesaleMinQty: 5,
        stockQty: 80,
        inStock: true,
        spec: 'Lúa vụ mới cánh đồng Bình Trung, cơm dẻo thơm tự nhiên không chất bảo quản',
        deliveryNote: 'Chở tận nhà miễn phí từ 2 bao quanh xã Bình Trung'
      },
      {
        id: 'prod-03-st25',
        sku: 'GAO-ST25-5',
        name: 'Gạo Ông Cua ST25 Chính Hãng (Túi 5kg)',
        keywords: 'gao, gao st25, gao thom, gao ngon',
        category: 'ho_kinh_doanh',
        brand: 'ST25 Sóc Trăng',
        unit: 'Túi 5kg',
        unitOptions: [{ unit: 'Túi 5kg', price: 185000 }],
        price: 185000,
        wholesalePrice: 178000,
        wholesaleMinQty: 10,
        stockQty: 45,
        inStock: true,
        spec: 'Túi hút chân không 5kg tem chống giả chính hãng',
        deliveryNote: 'Giao trong ngày'
      },
      {
        id: 'prod-03-dauta',
        sku: 'DAU-TA-5L',
        name: 'Dầu Ăn Tường An Cooking Oil Can 5 Lít',
        keywords: 'dau an, tuong an, gia vi, nhu yeu pham',
        category: 'ho_kinh_doanh',
        brand: 'Tường An',
        unit: 'Can 5 lít',
        unitOptions: [
          { unit: 'Can 5 lít', price: 235000 },
          { unit: 'Chai 1 lít', price: 49000 }
        ],
        price: 235000,
        wholesalePrice: 228000,
        wholesaleMinQty: 4,
        stockQty: 35,
        inStock: true,
        spec: 'Can nhựa 5 lít nguyên niêm phong',
        deliveryNote: 'Giao kèm đơn gạo tiện lợi'
      },
      {
        id: 'prod-03-gas12',
        sku: 'GAS-PLX-12',
        name: 'Đổi Bình Gas Petrolimex 12kg Chính Hãng (Kèm kiểm tra van)',
        keywords: 'gas, binh gas, doi gas, gas petrolimex, gia dung',
        category: 'ho_kinh_doanh',
        brand: 'Petrolimex',
        unit: 'Bình 12kg',
        unitOptions: [{ unit: 'Bình 12kg', price: 430000 }],
        price: 430000,
        wholesalePrice: 420000,
        wholesaleMinQty: 3,
        stockQty: 25,
        inStock: true,
        spec: 'Bình 12kg niêm màng co & tem QR chống giả Petrolimex',
        deliveryNote: 'Thợ lắp đặt tận bếp, kiểm tra rò rỉ van dây miễn phí'
      }
    ]
  },
  {
    id: 'shop-04',
    shopName: 'Cửa Hàng Điện Nước & Kim Khí Tuấn Phát',
    ownerName: 'Phạm Anh Tuấn',
    phone: '0905444555',
    email: 'diennuoc.tuanphat@gmail.com',
    businessCode: '33F8001204',
    category: 'dien_nuoc',
    description:
      'Phân phối ống nhựa PVC Bình Minh, phụ kiện cấp thoát nước, dây điện Cadivi, bóng đèn LED Rạng Đông, kim khí tổng hợp tại Chợ Kế Xuyên.',
    address: 'Chợ Kế Xuyên, Xã Thăng Điền, TP. Đà Nẵng (Bình Trung cũ)',
    commune: 'Xã Thăng Điền', communeOld: 'Xã Bình Trung (Thăng Bình cũ)',
    lat: 15.6631,
    lng: 108.4048,
    openHours: '06:30 - 19:30',
    deliveryRadiusKm: 15,
    baseShipFee: 10000,
    shipFeePerKm: 3000,
    freeShipMinOrder: 500000,
    bankBin: '970415',
    bankShortName: 'VietinBank',
    bankAccountNo: '104872635119',
    bankAccountName: 'PHAM ANH TUAN',
    products: [
      {
        id: 'prod-04-pvc27',
        sku: 'PVC-BM-27',
        name: 'Ống Nhựa PVC Bình Minh Ø27 Dày 1.8mm (Cây 4m)',
        keywords: 'ong nhua, ong nuoc, ong nhua pvc, pvc binh minh, ong 27',
        category: 'dien_nuoc',
        brand: 'Nhựa Bình Minh',
        unit: 'Cây 4m',
        unitOptions: [
          { unit: 'Cây 4m', price: 46000 },
          { unit: 'Bó 10 cây (40m)', price: 445000 }
        ],
        price: 46000,
        wholesalePrice: 43000,
        wholesaleMinQty: 20,
        stockQty: 240,
        inStock: true,
        spec: 'Ống uPVC cấp nước Ø27mm dày 1.8mm dài 4m chính hãng Bình Minh',
        deliveryNote: 'Hỗ trợ cắt đôi 2m nếu chở xe máy hoặc chở nguyên cây 4m bằng xe ba gác'
      },
      {
        id: 'prod-04-pvc90',
        sku: 'PVC-BM-90',
        name: 'Ống Nhựa Thoát Nước PVC Bình Minh Ø90 (Cây 4m)',
        keywords: 'ong nhua pvc, ong nuoc, ong thoat nuoc, ong 90 binh minh',
        category: 'dien_nuoc',
        brand: 'Nhựa Bình Minh',
        unit: 'Cây 4m',
        unitOptions: [{ unit: 'Cây 4m', price: 182000 }],
        price: 182000,
        wholesalePrice: 174000,
        wholesaleMinQty: 10,
        stockQty: 90,
        inStock: true,
        spec: 'Ống uPVC Ø90mm thoát nước công trình dân dụng, dài 4m',
        deliveryNote: 'Giao bằng xe ba gác tận chân công trình'
      },
      {
        id: 'prod-04-cdv25',
        sku: 'CDV-25-100',
        name: 'Dây Điện Đơn Cadivi CV 2.5mm² (Cuộn 100m)',
        keywords: 'day dien, cadivi, day dien 2.5, thiet bi dien',
        category: 'dien_nuoc',
        brand: 'Cadivi',
        unit: 'Cuộn 100m',
        unitOptions: [
          { unit: 'Cuộn 100m', price: 695000 },
          { unit: 'Mét lẻ', price: 7500 }
        ],
        price: 695000,
        wholesalePrice: 675000,
        wholesaleMinQty: 5,
        stockQty: 40,
        inStock: true,
        spec: 'Ruột đồng tinh khiết 99.9%, vỏ cách điện PVC tiêu chuẩn TCVN',
        deliveryNote: 'Đủ màu đỏ / xanh / vàng cho thợ điện đi âm tường'
      },
      {
        id: 'prod-04-led20',
        sku: 'LED-RD-20W',
        name: 'Bóng Đèn LED Bulb Rạng Đông 20W Ánh Sáng Trắng',
        keywords: 'bong den, den led, bong den led, rang dong, bong den 20w',
        category: 'dien_nuoc',
        brand: 'Rạng Đông',
        unit: 'Bóng',
        unitOptions: [
          { unit: 'Bóng', price: 72000 },
          { unit: 'Hộp 10 bóng', price: 660000 }
        ],
        price: 72000,
        wholesalePrice: 66000,
        wholesaleMinQty: 10,
        stockQty: 120,
        inStock: true,
        spec: 'Đui xoáy E27 thông dụng, quang thông cao, tiết kiệm 85% điện năng',
        deliveryNote: 'Bảo hành đổi mới 24 tháng tại cửa hàng'
      }
    ]
  },
  {
    id: 'shop-05',
    shopName: 'Tạp Hóa & Phân Phối Bia Nước Ngọt Thanh Hòa',
    ownerName: 'Võ Thanh Hòa',
    phone: '0905555666',
    email: 'dailybia.thanhhoa@gmail.com',
    businessCode: '33F8001205',
    category: 'tap_hoa',
    description:
      'Chuyên cung cấp sỉ & lẻ bia Tiger, Larue Special, nước suối Vĩnh Hảo cho đám tiệc, liên hoan trên trục QL1A Kế Xuyên - Bình Trung.',
    address: 'Quốc lộ 1A, Ngã ba Kế Xuyên, Xã Thăng Điền, TP. Đà Nẵng (Bình Trung cũ)',
    commune: 'Xã Thăng Điền', communeOld: 'Xã Bình Trung (Thăng Bình cũ)',
    lat: 15.6654,
    lng: 108.4029,
    openHours: '06:00 - 22:30',
    deliveryRadiusKm: 15,
    baseShipFee: 8000,
    shipFeePerKm: 3000,
    freeShipMinOrder: 400000,
    bankBin: '970418',
    bankShortName: 'BIDV',
    bankAccountNo: '56210001928374',
    bankAccountName: 'VO THANH HOA',
    products: [
      {
        id: 'prod-05-tg24',
        sku: 'TG-24L-TH',
        name: 'Thùng Bia Tiger 24 lon 330ml (Date mới)',
        keywords: 'bia tiger, thung bia tiger, bia tiec cuoi, bia lon',
        category: 'tap_hoa',
        brand: 'Tiger',
        unit: 'Thùng 24 lon',
        unitOptions: [
          { unit: 'Thùng 24 lon', price: 345000 },
          { unit: 'Lốc 6 lon', price: 89000 }
        ],
        price: 345000,
        wholesalePrice: 340000,
        wholesaleMinQty: 5,
        stockQty: 150,
        inStock: true,
        spec: 'Thùng 24 lon x 330ml lô mới nhập kho tuần này',
        deliveryNote: 'Hỗ trợ ký gửi & nhận lại thùng dư nguyên đai cho đám tiệc'
      },
      {
        id: 'prod-05-lrs24',
        sku: 'LRS-24L',
        name: 'Thùng Bia Larue Special 24 lon 330ml',
        keywords: 'bia larue, larue special, thung bia, bia lon',
        category: 'tap_hoa',
        brand: 'Larue',
        unit: 'Thùng 24 lon',
        unitOptions: [{ unit: 'Thùng 24 lon', price: 275000 }],
        price: 275000,
        wholesalePrice: 269000,
        wholesaleMinQty: 5,
        stockQty: 130,
        inStock: true,
        spec: 'Thùng 24 lon 330ml dòng Larue Special êm mượt',
        deliveryNote: 'Giao tận nơi trong 20 phút'
      },
      {
        id: 'prod-05-vh24',
        sku: 'VH-24C',
        name: 'Thùng Nước Khoáng Vĩnh Hảo 24 chai 500ml',
        keywords: 'nuoc suoi, nuoc khoang vinh hao, nuoc uong dong chai',
        category: 'tap_hoa',
        brand: 'Vĩnh Hảo',
        unit: 'Thùng 24 chai',
        unitOptions: [{ unit: 'Thùng 24 chai', price: 98000 }],
        price: 98000,
        wholesalePrice: 92000,
        wholesaleMinQty: 10,
        stockQty: 100,
        inStock: true,
        spec: '24 chai x 500ml nước khoáng thiên nhiên',
        deliveryNote: 'Phù hợp tiếp khách hội họp, đám tiệc'
      }
    ]
  },
  {
    id: 'shop-06',
    shopName: 'Cửa Hàng VLXD & Thiết Bị Xây Dựng Hoàng Long',
    ownerName: 'Đặng Hoàng Long',
    phone: '0914666777',
    email: 'vlxd.hoanglong.bt@gmail.com',
    businessCode: '33F8001206',
    category: 'vat_tu',
    description:
      'Tổng bãi vật liệu xây dựng Bình Trung: xi măng Sông Gianh, gạch ống Đại Hiệp, cát vàng sông Thu Bồn, chống thấm Kova. Có xe ben nhỏ 2.5 tấn vô tận đường bê tông thôn.',
    address: 'Km 972 Quốc lộ 1A, Xã Thăng Điền, TP. Đà Nẵng (Bình Trung cũ)',
    commune: 'Xã Thăng Điền', communeOld: 'Xã Bình Trung (Thăng Bình cũ)',
    lat: 15.6688,
    lng: 108.3998,
    openHours: '06:00 - 18:30',
    deliveryRadiusKm: 20,
    baseShipFee: 30000,
    shipFeePerKm: 5000,
    freeShipMinOrder: 3000000,
    bankBin: '970407',
    bankShortName: 'Techcombank',
    bankAccountNo: '19036829104015',
    bankAccountName: 'DANG HOANG LONG',
    products: [
      {
        id: 'prod-06-xmsg',
        sku: 'XM-SG-50',
        name: 'Xi Măng Sông Gianh PCB40 (Bao 50kg)',
        keywords: 'xi mang, xi mang song gianh, vat tu xay dung, vlxd',
        category: 'vat_tu',
        brand: 'Sông Gianh',
        unit: 'Bao 50kg',
        unitOptions: [
          { unit: 'Bao 50kg', price: 86000 },
          { unit: 'Tấn (20 bao)', price: 1660000 }
        ],
        price: 86000,
        wholesalePrice: 83000,
        wholesaleMinQty: 40,
        stockQty: 600,
        inStock: true,
        spec: 'Xi măng Poóc lăng hỗn hợp PCB40 chuyên đổ mê, xây tô bền chắc',
        deliveryNote: 'Có bốc xếp hạ hàng tận kho công trình'
      },
      {
        id: 'prod-06-gach4lo',
        sku: 'GACH-4LO',
        name: 'Gạch Ống Tuynel 4 Lỗ Đại Hiệp Loại A',
        keywords: 'gach ong, gach xay nha, gach tuynel, vat tu',
        category: 'vat_tu',
        brand: 'Tuynel Đại Hiệp',
        unit: '100 Viên',
        unitOptions: [
          { unit: '100 Viên', price: 135000 },
          { unit: '1.000 Viên', price: 1280000 }
        ],
        price: 135000,
        wholesalePrice: 128000,
        wholesaleMinQty: 10,
        stockQty: 250,
        inStock: true,
        spec: 'Gạch đất sét nung 8x8x18cm vuông vức, ít bể vỡ',
        deliveryNote: 'Xe ben nhỏ giao thẳng vào đường hẻm nông thôn 3m'
      },
      {
        id: 'prod-06-catxd',
        sku: 'CAT-XD-M3',
        name: 'Cát Vàng Xây Tô Sông Thu Bồn Đã Sàng (Khối m³)',
        keywords: 'cat, cat xay dung, cat to, vat lieu xay dung',
        category: 'vat_tu',
        brand: 'Bãi Cát Hoàng Long',
        unit: 'Khối (m³)',
        unitOptions: [
          { unit: 'Khối (m³)', price: 320000 },
          { unit: 'Xe ben 3m³', price: 930000 }
        ],
        price: 320000,
        wholesalePrice: 305000,
        wholesaleMinQty: 5,
        stockQty: 120,
        inStock: true,
        spec: 'Cát sạch không lẫn bùn sét, sàng kỹ dùng cho tô trát & đổ bê tông',
        deliveryNote: 'Đo đúng thể tích thùng xe thực tế khi đổ bãi'
      },
      {
        id: 'prod-06-sonkv',
        sku: 'SON-KV-20',
        name: 'Chất Chống Thấm Kova CT-11A Plus Sàn & Tường (Thùng 20kg)',
        keywords: 'son, son chong tham, kova ct11a, son tuong, vat tu',
        category: 'vat_tu',
        brand: 'Kova',
        unit: 'Thùng 20kg',
        unitOptions: [
          { unit: 'Thùng 20kg', price: 1950000 },
          { unit: 'Lon 4kg', price: 435000 }
        ],
        price: 1950000,
        wholesalePrice: 1890000,
        wholesaleMinQty: 3,
        stockQty: 18,
        inStock: true,
        spec: 'Chống thấm pha xi măng chuyên dụng chịu mưa bão miền Trung',
        deliveryNote: 'Hàng chính hãng Kova có mã cào xác thực'
      }
    ]
  },
  {
    id: 'shop-07',
    shopName: 'Trung Tâm Điện Nước & Đèn LED Quang Thịnh (Bình Nguyên)',
    ownerName: 'Ngô Quang Thịnh',
    phone: '0905777888',
    email: 'quangthinh.led@gmail.com',
    businessCode: '33F8001207',
    category: 'dien_nuoc',
    description:
      'Chuyên thiết bị chiếu sáng LED âm trần Panasonic, ống nước Bình Minh, bồn nước Inox Sơn Hà phục vụ nhà mới khu vực Bình Nguyên - Thăng Bình.',
    address: 'Quốc lộ 1A, Thôn Thanh Ly, Xã Thăng Bình, TP. Đà Nẵng (Bình Nguyên cũ)',
    commune: 'Xã Thăng Bình', communeOld: 'Xã Bình Nguyên (Thăng Bình cũ)',
    lat: 15.7185,
    lng: 108.368,
    openHours: '07:00 - 20:00',
    deliveryRadiusKm: 18,
    baseShipFee: 15000,
    shipFeePerKm: 3000,
    freeShipMinOrder: 800000,
    bankBin: '970436',
    bankShortName: 'Vietcombank',
    bankAccountNo: '0651000741952',
    bankAccountName: 'NGO QUANG THINH',
    products: [
      {
        id: 'prod-07-ledpns',
        sku: 'LED-PNS-12W',
        name: 'Đèn LED Âm Trần Panasonic 12W Đổi 3 Màu',
        keywords: 'bong den, den led, den led am tran, panasonic, thiet bi dien',
        category: 'dien_nuoc',
        brand: 'Panasonic',
        unit: 'Bộ',
        unitOptions: [{ unit: 'Bộ', price: 135000 }],
        price: 135000,
        wholesalePrice: 125000,
        wholesaleMinQty: 20,
        stockQty: 180,
        inStock: true,
        spec: 'Lỗ khoét Ø110mm, đổi màu Trắng - Trung tính - Vàng, bảo hành 2 năm',
        deliveryNote: 'Giao miễn phí đơn trọn gói đèn nhà mới'
      },
      {
        id: 'prod-07-pvc21',
        sku: 'PVC-BM-21',
        name: 'Ống Nhựa Cấp Nước PVC Bình Minh Ø21 (Cây 4m)',
        keywords: 'ong nhua pvc, ong nuoc, ong nuoc 21, binh minh',
        category: 'dien_nuoc',
        brand: 'Nhựa Bình Minh',
        unit: 'Cây 4m',
        unitOptions: [{ unit: 'Cây 4m', price: 31000 }],
        price: 31000,
        wholesalePrice: 28500,
        wholesaleMinQty: 30,
        stockQty: 350,
        inStock: true,
        spec: 'Ống cấp nước nhánh gia đình Ø21mm dày 1.6mm',
        deliveryNote: 'Tặng kèm keo dán Bình Minh cho đơn từ 30 cây'
      },
      {
        id: 'prod-07-bon1000',
        sku: 'BON-SH-1000',
        name: 'Bồn Nước Inox Sơn Hà Ngang 1000 Lít SUS304',
        keywords: 'bon nuoc, bon nuoc inox, son ha, bon nuoc 1000l, dien nuoc',
        category: 'dien_nuoc',
        brand: 'Sơn Hà',
        unit: 'Bồn',
        unitOptions: [{ unit: 'Bồn', price: 3450000 }],
        price: 3450000,
        wholesalePrice: 3350000,
        wholesaleMinQty: 2,
        stockQty: 8,
        inStock: true,
        spec: 'Inox SUS304 siêu bền kèm chân đế inox, bảo hành chính hãng 12 năm',
        deliveryNote: 'Miễn phí vận chuyển & hỗ trợ kéo lên mái tầng 1-2'
      }
    ]
  },
  {
    id: 'shop-08',
    shopName: 'Đại Lý Bia Nước Ngọt Phước Lộc (Bình Phục)',
    ownerName: 'Huỳnh Phước Lộc',
    phone: '0935888999',
    email: 'daily.phuocloc.bp@gmail.com',
    businessCode: '33F8001208',
    category: 'tap_hoa',
    description:
      'Đại lý phân phối bia Tiger, Heineken Silver, Pepsi tại Ngã tư Bình Phục. Nguồn hàng lớn ổn định phục vụ quán nhậu & tạp hóa khu vực Thăng Bình.',
    address: 'Ngã tư Bình Phục, Quốc lộ 1A, Xã Thăng Bình, TP. Đà Nẵng (Bình Phục cũ)',
    commune: 'Xã Thăng Bình', communeOld: 'Xã Bình Phục (Thăng Bình cũ)',
    lat: 15.728,
    lng: 108.3861,
    openHours: '06:00 - 21:30',
    deliveryRadiusKm: 20,
    baseShipFee: 15000,
    shipFeePerKm: 2500,
    freeShipMinOrder: 1000000,
    bankBin: '970422',
    bankShortName: 'MBBank',
    bankAccountNo: '0935888999',
    bankAccountName: 'HUYNH PHUOC LOC',
    products: [
      {
        id: 'prod-08-tg24',
        sku: 'TG-24L-PL',
        name: 'Thùng Bia Tiger 24 lon 330ml',
        keywords: 'bia tiger, thung bia tiger, dai ly bia, bia lon',
        category: 'tap_hoa',
        brand: 'Tiger',
        unit: 'Thùng 24 lon',
        unitOptions: [
          { unit: 'Thùng 24 lon', price: 344000 },
          { unit: 'Lốc 6 lon', price: 88000 }
        ],
        price: 344000,
        wholesalePrice: 338000,
        wholesaleMinQty: 10,
        stockQty: 260,
        inStock: true,
        spec: 'Thùng 24 lon 330ml hàng kho mát, bao bì nguyên đẹp',
        deliveryNote: 'Giao xe tải nhỏ dọc trục QL1A Bình Phục - Bình Trung'
      },
      {
        id: 'prod-08-hnk24',
        sku: 'HNK-SV-24',
        name: 'Thùng Bia Heineken Silver (Heineken Bạc) 24 lon 330ml',
        keywords: 'bia heineken, ken bac, thung bia, bia lon',
        category: 'tap_hoa',
        brand: 'Heineken',
        unit: 'Thùng 24 lon',
        unitOptions: [{ unit: 'Thùng 24 lon', price: 445000 }],
        price: 445000,
        wholesalePrice: 438000,
        wholesaleMinQty: 5,
        stockQty: 90,
        inStock: true,
        spec: 'Thùng 24 lon cao 330ml chính hãng',
        deliveryNote: 'Có xuất phiếu giao hàng chi tiết cho nhà hàng, tiệc cưới'
      },
      {
        id: 'prod-08-ps24',
        sku: 'PS-24L',
        name: 'Thùng Nước Ngọt Pepsi Cola 24 lon 320ml',
        keywords: 'pepsi, nuoc ngot, thung pepsi, giai khat',
        category: 'tap_hoa',
        brand: 'Pepsi',
        unit: 'Thùng 24 lon',
        unitOptions: [{ unit: 'Thùng 24 lon', price: 190000 }],
        price: 190000,
        wholesalePrice: 184000,
        wholesaleMinQty: 10,
        stockQty: 120,
        inStock: true,
        spec: '24 lon x 320ml chính hãng Suntory PepsiCo',
        deliveryNote: 'Giao tận nơi từ 2 thùng'
      }
    ]
  },
  {
    id: 'shop-09',
    shopName: 'Hộ Kinh Doanh Nông Sản & Gia Dụng Cô Năm (Bình Quý)',
    ownerName: 'Phan Thị Năm',
    phone: '0983112233',
    email: 'conam.binhquy@gmail.com',
    businessCode: '33F8001209',
    category: 'ho_kinh_doanh',
    description:
      'Đặc sản dầu phộng ép nguyên chất Thăng Bình, trứng gà ta thả vườn Bình Quý và đồ điện gia dụng thiết yếu tại Chợ Bình Quý.',
    address: 'Chợ Bình Quý, ĐT612, Xã Thăng Bình, TP. Đà Nẵng (Bình Quý cũ)',
    commune: 'Xã Thăng Bình', communeOld: 'Xã Bình Quý (Thăng Bình cũ)',
    lat: 15.7133,
    lng: 108.3399,
    openHours: '05:30 - 19:00',
    deliveryRadiusKm: 15,
    baseShipFee: 10000,
    shipFeePerKm: 3000,
    freeShipMinOrder: 400000,
    bankBin: '970405',
    bankShortName: 'Agribank',
    bankAccountNo: '4206205334455',
    bankAccountName: 'PHAN THI NAM',
    products: [
      {
        id: 'prod-09-dauphong',
        sku: 'DAU-PHONG-1L',
        name: 'Dầu Phộng Ép Nguyên Chất Quê Thăng Bình (Chai 1 Lít)',
        keywords: 'dau phong, dau phung, dau an que, nong san thang binh',
        category: 'ho_kinh_doanh',
        brand: 'Làng Nghề Bình Quý',
        unit: 'Chai 1 lít',
        unitOptions: [
          { unit: 'Chai 1 lít', price: 135000 },
          { unit: 'Can 5 lít', price: 650000 }
        ],
        price: 135000,
        wholesalePrice: 125000,
        wholesaleMinQty: 10,
        stockQty: 65,
        inStock: true,
        spec: '100% đậu phộng sẻ quê rang củi ép cơ học thơm lừng, lắng trong tự nhiên',
        deliveryNote: 'Đóng chai PET dày an toàn khi vận chuyển xa'
      },
      {
        id: 'prod-09-trungga',
        sku: 'TRUNG-GA-10',
        name: 'Trứng Gà Ta Thả Vườn Bình Quý (Chục 10 quả)',
        keywords: 'trung ga, trung ga ta, thuc pham sach, nong san',
        category: 'ho_kinh_doanh',
        brand: 'Vườn Nhà Bình Quý',
        unit: 'Chục 10 quả',
        unitOptions: [
          { unit: 'Chục 10 quả', price: 45000 },
          { unit: 'Vỉ 30 quả', price: 130000 }
        ],
        price: 45000,
        wholesalePrice: 41000,
        wholesaleMinQty: 10,
        stockQty: 50,
        inStock: true,
        spec: 'Trứng gà ta ăn bắp lúa lòng đỏ đậm, thu gom mới mỗi sáng',
        deliveryNote: 'Đóng khay giấy chống vỡ'
      },
      {
        id: 'prod-09-noicom',
        sku: 'NOI-COM-SH',
        name: 'Nồi Cơm Điện Sunhouse 1.8 Lít SHD8602',
        keywords: 'noi com dien, do gia dung, sunhouse',
        category: 'ho_kinh_doanh',
        brand: 'Sunhouse',
        unit: 'Chiếc',
        unitOptions: [{ unit: 'Chiếc', price: 590000 }],
        price: 590000,
        wholesalePrice: 555000,
        wholesaleMinQty: 3,
        stockQty: 14,
        inStock: true,
        spec: 'Dung tích 1.8L cho gia đình 4-6 người, lòng nồi chống dính Whitford',
        deliveryNote: 'Bảo hành chính hãng 12 tháng'
      }
    ]
  },
  {
    id: 'shop-10',
    shopName: 'Tổng Đại Lý Bia & Tạp Hóa Hưng Thịnh (TT. Hà Lam)',
    ownerName: 'Trương Hưng Thịnh',
    phone: '0905999111',
    email: 'tongdaily.hungthinh.halam@gmail.com',
    businessCode: '33F8001210',
    category: 'tap_hoa',
    description:
      'Tổng đại lý phân phối bia Tiger, Larue, sữa Vinamilk cấp 1 tại trung tâm Thị trấn Hà Lam (Huyện Thăng Bình). Giá sỉ cực tốt, xe tải giao tận nơi toàn huyện.',
    address: '145 Tiểu La, Chợ Hà Lam, Xã Thăng Bình, TP. Đà Nẵng (Hà Lam cũ)',
    commune: 'Xã Thăng Bình', communeOld: 'Thị trấn Hà Lam (Thăng Bình cũ)',
    lat: 15.7398,
    lng: 108.3529,
    openHours: '06:00 - 22:00',
    deliveryRadiusKm: 25,
    baseShipFee: 15000,
    shipFeePerKm: 2500,
    freeShipMinOrder: 1500000,
    bankBin: '970415',
    bankShortName: 'VietinBank',
    bankAccountNo: '108867891234',
    bankAccountName: 'TRUONG HUNG THINH',
    products: [
      {
        id: 'prod-10-tg24',
        sku: 'TG-24L-HL',
        name: 'Thùng Bia Tiger 24 lon 330ml (Giá đại lý cấp 1 Hà Lam)',
        keywords: 'bia tiger, thung bia tiger, bia gia si, ha lam, bia lon',
        category: 'tap_hoa',
        brand: 'Tiger',
        unit: 'Thùng 24 lon',
        unitOptions: [
          { unit: 'Thùng 24 lon', price: 342000 },
          { unit: 'Combo 5 thùng', price: 1700000 }
        ],
        price: 342000,
        wholesalePrice: 336000,
        wholesaleMinQty: 10,
        stockQty: 520,
        inStock: true,
        spec: 'Thùng 24 lon 330ml nguồn trực tiếp nhà máy Heineken Việt Nam',
        deliveryNote: 'Xe tải giao toàn tuyến Hà Lam - Bình Trung - Bình Minh'
      },
      {
        id: 'prod-10-tgc24',
        sku: 'TGC-24L-HL',
        name: 'Thùng Bia Tiger Crystal 24 lon 330ml',
        keywords: 'bia tiger, tiger bac, tiger crystal, thung bia tiger',
        category: 'tap_hoa',
        brand: 'Tiger',
        unit: 'Thùng 24 lon',
        unitOptions: [{ unit: 'Thùng 24 lon', price: 360000 }],
        price: 360000,
        wholesalePrice: 354000,
        wholesaleMinQty: 10,
        stockQty: 340,
        inStock: true,
        spec: 'Thùng 24 lon 330ml Tiger Bạc chính hãng',
        deliveryNote: 'Giá ưu đãi cho đại lý tạp hóa & tiệc cưới'
      },
      {
        id: 'prod-10-lr24',
        sku: 'LR-24L-HL',
        name: 'Thùng Bia Larue Xanh 24 lon 330ml',
        keywords: 'bia larue, thung bia larue, bia lon',
        category: 'tap_hoa',
        brand: 'Larue',
        unit: 'Thùng 24 lon',
        unitOptions: [{ unit: 'Thùng 24 lon', price: 258000 }],
        price: 258000,
        wholesalePrice: 253000,
        wholesaleMinQty: 10,
        stockQty: 410,
        inStock: true,
        spec: 'Thùng 24 lon 330ml chiết khấu cao',
        deliveryNote: 'Giao trong ngày toàn huyện Thăng Bình'
      },
      {
        id: 'prod-10-suavnm',
        sku: 'SUA-VNM-48',
        name: 'Thùng Sữa Tươi Tiệt Trùng Vinamilk Có Đường 48 bịch 220ml',
        keywords: 'sua, sua tuoi, vinamilk, tap hoa',
        category: 'tap_hoa',
        brand: 'Vinamilk',
        unit: 'Thùng 48 bịch',
        unitOptions: [{ unit: 'Thùng 48 bịch', price: 332000 }],
        price: 332000,
        wholesalePrice: 325000,
        wholesaleMinQty: 5,
        stockQty: 80,
        inStock: true,
        spec: '48 bịch x 220ml hạn sử dụng xa',
        deliveryNote: 'Giao kèm đơn tạp hóa gia đình'
      }
    ]
  },
  {
    id: 'shop-11',
    shopName: 'Nhà Phân Phối Điện Nước Cadivi - Bình Minh Tam Kỳ',
    ownerName: 'Nguyễn Quốc Bảo',
    phone: '0914223344',
    email: 'diennuoc.tamkypro@gmail.com',
    businessCode: '33A8004511',
    category: 'dien_nuoc',
    description:
      'Nhà phân phối vật tư điện nước công trình tại TP. Tam Kỳ: ống nhựa Bình Minh đủ quy cách, cáp điện Cadivi, máy bơm nước Panasonic chính hãng.',
    address: '268 Phan Bội Châu, Phường Bàn Thạch, TP. Đà Nẵng (Tân Thạnh, Tam Kỳ cũ)',
    commune: 'Phường Bàn Thạch', communeOld: 'Phường Tân Thạnh (TP. Tam Kỳ cũ)',
    lat: 15.5736,
    lng: 108.474,
    openHours: '07:00 - 19:00',
    deliveryRadiusKm: 28,
    baseShipFee: 20000,
    shipFeePerKm: 3000,
    freeShipMinOrder: 1500000,
    bankBin: '970418',
    bankShortName: 'BIDV',
    bankAccountNo: '56210008877665',
    bankAccountName: 'NGUYEN QUOC BAO',
    products: [
      {
        id: 'prod-11-pvc60',
        sku: 'PVC-BM-60',
        name: 'Ống Nhựa PVC Bình Minh Ø60 Dày 2.0mm (Cây 4m)',
        keywords: 'ong nhua pvc, ong nuoc, ong nuoc binh minh, ong 60',
        category: 'dien_nuoc',
        brand: 'Nhựa Bình Minh',
        unit: 'Cây 4m',
        unitOptions: [{ unit: 'Cây 4m', price: 104000 }],
        price: 104000,
        wholesalePrice: 98000,
        wholesaleMinQty: 20,
        stockQty: 300,
        inStock: true,
        spec: 'Ống PVC Ø60 dày 2.0mm chịu áp tốt cho tưới tiêu & thoát nước',
        deliveryNote: 'Giao tuyến Tam Kỳ - Bình Trung mỗi sáng & chiều'
      },
      {
        id: 'prod-11-cdv215',
        sku: 'CDV-CVV-215',
        name: 'Dây Cáp Điện Đôi Cadivi CVV 2x1.5mm² (Cuộn 100m)',
        keywords: 'day dien, day dien cadivi, cap dien doi, thiet bi dien',
        category: 'dien_nuoc',
        brand: 'Cadivi',
        unit: 'Cuộn 100m',
        unitOptions: [{ unit: 'Cuộn 100m', price: 1080000 }],
        price: 1080000,
        wholesalePrice: 1035000,
        wholesaleMinQty: 5,
        stockQty: 55,
        inStock: true,
        spec: 'Cáp đồng bọc 2 lớp PVC chịu tải chiếu sáng & ổ cắm gia đình',
        deliveryNote: 'Có chứng chỉ xuất xưởng CO/CQ cho thầu xây dựng'
      },
      {
        id: 'prod-11-bompns',
        sku: 'BOM-PNS-200',
        name: 'Máy Bơm Nước Đẩy Cao Panasonic GP-200JXK 200W',
        keywords: 'may bom, may bom nuoc, panasonic, thiet bi nuoc',
        category: 'dien_nuoc',
        brand: 'Panasonic',
        unit: 'Máy',
        unitOptions: [{ unit: 'Máy', price: 1490000 }],
        price: 1490000,
        wholesalePrice: 1430000,
        wholesaleMinQty: 3,
        stockQty: 15,
        inStock: true,
        spec: 'Công suất 200W, hút sâu 9m, đẩy cao 21m lên bồn mái nhà 2-3 tầng',
        deliveryNote: 'Bảo hành chính hãng Panasonic Việt Nam 24 tháng'
      }
    ]
  },
  {
    id: 'shop-12',
    shopName: 'Hộ Kinh Doanh Nước Mắm Cửa Khe & Tạp Hóa Biển Bình Minh',
    ownerName: 'Mai Văn Hải',
    phone: '0905345678',
    email: 'nuocmam.cuakhe.bm@gmail.com',
    businessCode: '33F8001212',
    category: 'ho_kinh_doanh',
    description:
      'Làng nghề nước mắm nhĩ cá cơm Cửa Khe truyền thống, hải sản khô biển Bình Minh và đại lý bia nước giải khát ven biển Thăng Bình.',
    address: 'Chợ Bình Minh, ĐT613, Xã Thăng An, TP. Đà Nẵng (Bình Minh cũ)',
    commune: 'Xã Thăng An', communeOld: 'Xã Bình Minh (Thăng Bình cũ)',
    lat: 15.7734,
    lng: 108.4252,
    openHours: '05:30 - 21:00',
    deliveryRadiusKm: 25,
    baseShipFee: 15000,
    shipFeePerKm: 3000,
    freeShipMinOrder: 600000,
    bankBin: '970405',
    bankShortName: 'Agribank',
    bankAccountNo: '4206205778899',
    bankAccountName: 'MAI VAN HAI',
    products: [
      {
        id: 'prod-12-nmck',
        sku: 'NM-CK-2L',
        name: 'Nước Mắm Nhĩ Cá Cơm Truyền Thống Cửa Khe - Bình Minh (Cặp 2 chai 1L)',
        keywords: 'nuoc mam, nuoc mam cua khe, dac san binh minh, gia vi',
        category: 'ho_kinh_doanh',
        brand: 'Làng Nghề Cửa Khe',
        unit: 'Cặp 2 lít',
        unitOptions: [
          { unit: 'Cặp 2 lít', price: 170000 },
          { unit: 'Chai 1 lít', price: 88000 }
        ],
        price: 170000,
        wholesalePrice: 155000,
        wholesaleMinQty: 10,
        stockQty: 120,
        inStock: true,
        spec: 'Ủ chượp cá cơm than tươi 12 tháng tự nhiên, đạm nguyên chất thơm dịu',
        deliveryNote: 'Đóng hộp quà biếu lịch sự, giao tận nhà'
      },
      {
        id: 'prod-12-muckho',
        sku: 'MUC-KHO-500',
        name: 'Mực Khô Câu Bình Minh Loại 1 (Túi 500g)',
        keywords: 'muc kho, hai san binh minh, dac san bien',
        category: 'ho_kinh_doanh',
        brand: 'Hải Sản Bình Minh',
        unit: 'Túi 500g',
        unitOptions: [
          { unit: 'Túi 500g', price: 540000 },
          { unit: 'Kg (2 túi)', price: 1060000 }
        ],
        price: 540000,
        wholesalePrice: 515000,
        wholesaleMinQty: 5,
        stockQty: 30,
        inStock: true,
        spec: 'Mực câu phơi nắng ghe về trong ngày, thịt dày ngọt, phấn trắng tự nhiên',
        deliveryNote: 'Hút chân không sạch sẽ bảo quản lâu'
      },
      {
        id: 'prod-12-tg24',
        sku: 'TG-24L-BM',
        name: 'Thùng Bia Tiger 24 lon 330ml (Giao nhanh khu biển Bình Minh)',
        keywords: 'bia tiger, thung bia tiger, bia bien binh minh, bia lon',
        category: 'tap_hoa',
        brand: 'Tiger',
        unit: 'Thùng 24 lon',
        unitOptions: [{ unit: 'Thùng 24 lon', price: 355000 }],
        price: 355000,
        wholesalePrice: 349000,
        wholesaleMinQty: 5,
        stockQty: 75,
        inStock: true,
        spec: 'Thùng 24 lon 330ml luôn có sẵn đá lạnh phục vụ du lịch biển',
        deliveryNote: 'Giao nhanh dọc ĐT613 & bãi biển Bình Minh'
      }
    ]
  },
  {
    id: 'shop-13',
    shopName: 'Tổng Kho Vật Tư Xây Dựng & Sắt Thép Phú Thịnh (Phú Ninh)',
    ownerName: 'Bùi Văn Sơn',
    phone: '0983456789',
    email: 'vattu.phuthinh.pn@gmail.com',
    businessCode: '33G8002313',
    category: 'vat_tu',
    description:
      'Cung ứng sắt thép Hòa Phát, xi măng Kim Đỉnh, máy khoan cầm tay Bosch cho thợ thầu khu vực Phú Ninh - Nam Thăng Bình.',
    address: 'ĐT615, Xã Chiên Đàn, TP. Đà Nẵng (Phú Thịnh, Phú Ninh cũ)',
    commune: 'Xã Chiên Đàn', communeOld: 'Thị trấn Phú Thịnh (Phú Ninh cũ)',
    lat: 15.5414,
    lng: 108.3853,
    openHours: '06:30 - 18:00',
    deliveryRadiusKm: 28,
    baseShipFee: 35000,
    shipFeePerKm: 4500,
    freeShipMinOrder: 5000000,
    bankBin: '970407',
    bankShortName: 'Techcombank',
    bankAccountNo: '19037748291011',
    bankAccountName: 'BUI VAN SON',
    products: [
      {
        id: 'prod-13-xmkd',
        sku: 'XM-KD-50',
        name: 'Xi Măng Kim Đỉnh PCB40 (Bao 50kg)',
        keywords: 'xi mang, kim dinh, vat tu xay dung, vlxd',
        category: 'vat_tu',
        brand: 'Kim Đỉnh',
        unit: 'Bao 50kg',
        unitOptions: [{ unit: 'Bao 50kg', price: 84000 }],
        price: 84000,
        wholesalePrice: 81000,
        wholesaleMinQty: 50,
        stockQty: 800,
        inStock: true,
        spec: 'Xi măng PCB40 độ dẻo cao, cường độ ổn định',
        deliveryNote: 'Xe tải cẩu giao tận công trình'
      },
      {
        id: 'prod-13-thephp',
        sku: 'THEP-HP-D10',
        name: 'Thép Cây Vằn Hòa Phát Ø10 Dài 11.7m',
        keywords: 'sat thep, thep hoa phat, thep phi 10, vat tu xay dung',
        category: 'vat_tu',
        brand: 'Hòa Phát',
        unit: 'Cây 11.7m',
        unitOptions: [{ unit: 'Cây 11.7m', price: 118000 }],
        price: 118000,
        wholesalePrice: 114000,
        wholesaleMinQty: 50,
        stockQty: 450,
        inStock: true,
        spec: 'Thép thanh vằn CB300-V chính hãng dập nổi logo Hòa Phát',
        deliveryNote: 'Hỗ trợ uốn gấp đôi khi vận chuyển'
      },
      {
        id: 'prod-13-bosch',
        sku: 'KHOAN-BOSCH',
        name: 'Máy Khoan Động Lực Cầm Tay Bosch GSB 550 550W',
        keywords: 'may khoan, bosch, thiet bi cam tay, kim khi, vat tu',
        category: 'vat_tu',
        brand: 'Bosch',
        unit: 'Bộ',
        unitOptions: [{ unit: 'Bộ', price: 980000 }],
        price: 980000,
        wholesalePrice: 940000,
        wholesaleMinQty: 3,
        stockQty: 16,
        inStock: true,
        spec: 'Khoan tường, gỗ, sắt đa năng 550W chính hãng kèm tay cầm phụ',
        deliveryNote: 'Bảo hành điện tử Bosch 12 tháng'
      }
    ]
  },
  {
    id: 'shop-14',
    shopName: 'Hộ Kinh Doanh Nông Sản & Phở Sắn Đông Phú (Quế Sơn)',
    ownerName: 'Đỗ Thị Mai',
    phone: '0935678910',
    email: 'dacsan.queson@gmail.com',
    businessCode: '33E8003114',
    category: 'ho_kinh_doanh',
    description:
      'Làng nghề phở sắn Đông Phú truyền thống và mật ong rừng nguyên chất Đèo Le - Quế Sơn, nhận gửi hàng tận nơi về Thăng Bình, Tam Kỳ.',
    address: 'Chợ Đông Phú, ĐT611, Xã Quế Sơn, TP. Đà Nẵng (Đông Phú, Quế Sơn cũ)',
    commune: 'Xã Quế Sơn', communeOld: 'Thị trấn Đông Phú (Quế Sơn cũ)',
    lat: 15.6736,
    lng: 108.2201,
    openHours: '06:00 - 19:30',
    deliveryRadiusKm: 30,
    baseShipFee: 20000,
    shipFeePerKm: 2500,
    freeShipMinOrder: 800000,
    bankBin: '970436',
    bankShortName: 'Vietcombank',
    bankAccountNo: '0651000629184',
    bankAccountName: 'DO THI MAI',
    products: [
      {
        id: 'prod-14-phosan',
        sku: 'PHOSAN-QS-500',
        name: 'Phở Sắn Truyền Thống Đông Phú - Quế Sơn (Gói 500g)',
        keywords: 'pho san, pho kho que son, dac san quang nam, nong san',
        category: 'ho_kinh_doanh',
        brand: 'Làng Nghề Đông Phú',
        unit: 'Gói 500g',
        unitOptions: [
          { unit: 'Gói 500g', price: 48000 },
          { unit: 'Combo 5 gói (2.5kg)', price: 225000 }
        ],
        price: 48000,
        wholesalePrice: 42000,
        wholesaleMinQty: 20,
        stockQty: 160,
        inStock: true,
        spec: 'Chế biến từ 100% củ sắn quê giàu chất xơ, sợi dai ngon chuẩn OCOP 4 sao',
        deliveryNote: 'Giao tận nơi trong ngày khu vực Quế Sơn - Thăng Bình'
      },
      {
        id: 'prod-14-matong',
        sku: 'MATONG-QS-1L',
        name: 'Mật Ong Rừng Nguyên Chất Đèo Le - Quế Sơn (Chai 1 Lít)',
        keywords: 'mat ong, mat ong rung, nong san que son',
        category: 'ho_kinh_doanh',
        brand: 'Nông Sản Đèo Le',
        unit: 'Chai 1 lít',
        unitOptions: [
          { unit: 'Chai 1 lít', price: 380000 },
          { unit: 'Chai 500ml', price: 195000 }
        ],
        price: 380000,
        wholesalePrice: 350000,
        wholesaleMinQty: 5,
        stockQty: 28,
        inStock: true,
        spec: 'Mật ong hoa rừng tự nhiên sánh đặc, thơm ngọt thanh',
        deliveryNote: 'Chai thủy tinh bọc xốp kỹ càng'
      }
    ]
  },
  {
    id: 'shop-15',
    shopName: 'Hộ Kinh Doanh Tiêu Quê & Nông Sản Tiên Kỳ (Tiên Phước)',
    ownerName: 'Lương Văn Kiệt',
    phone: '0914789123',
    email: 'nongsan.tienphuoc@gmail.com',
    businessCode: '33H8001915',
    category: 'ho_kinh_doanh',
    description:
      'Chuyên hạt tiêu Tiên Phước chính gốc, chuối ép dẻo và nông sản vườn đồi Tiên Phước giao liên huyện về Bình Trung - Thăng Bình.',
    address: 'Quốc lộ 40B, Xã Tiên Phước, TP. Đà Nẵng (Tiên Kỳ cũ)',
    commune: 'Xã Tiên Phước', communeOld: 'Thị trấn Tiên Kỳ (Tiên Phước cũ)',
    lat: 15.4964,
    lng: 108.2615,
    openHours: '06:30 - 19:00',
    deliveryRadiusKm: 30,
    baseShipFee: 20000,
    shipFeePerKm: 2000,
    freeShipMinOrder: 700000,
    bankBin: '970418',
    bankShortName: 'BIDV',
    bankAccountNo: '56210004561239',
    bankAccountName: 'LUONG VAN KIET',
    products: [
      {
        id: 'prod-15-tieu',
        sku: 'TIEU-TP-500',
        name: 'Tiêu Tiên Phước Hạt Đen Phơi Nắng Tự Nhiên (Hũ 500g)',
        keywords: 'tieu, tieu tien phuoc, hat tieu, gia vi, nong san',
        category: 'ho_kinh_doanh',
        brand: 'Đặc Sản Tiên Phước',
        unit: 'Hũ 500g',
        unitOptions: [
          { unit: 'Hũ 500g', price: 165000 },
          { unit: 'Hũ 250g', price: 88000 }
        ],
        price: 165000,
        wholesalePrice: 150000,
        wholesaleMinQty: 10,
        stockQty: 75,
        inStock: true,
        spec: 'Giống tiêu sẻ bản địa Tiên Phước hạt chắc, cay nồng thơm đặc trưng',
        deliveryNote: 'Giao tuyến Tiên Kỳ - Tam Kỳ - Bình Trung mỗi ngày'
      },
      {
        id: 'prod-15-chuoiep',
        sku: 'CHUOI-EP-500',
        name: 'Chuối Ép Dẻo Tiên Phước Đặc Sản Quảng Nam (Gói 500g)',
        keywords: 'chuoi ep, dac san tien phuoc, an vat que',
        category: 'ho_kinh_doanh',
        brand: 'Đặc Sản Tiên Phước',
        unit: 'Gói 500g',
        unitOptions: [{ unit: 'Gói 500g', price: 65000 }],
        price: 65000,
        wholesalePrice: 58000,
        wholesaleMinQty: 10,
        stockQty: 90,
        inStock: true,
        spec: 'Chuối mốc chín cây phơi nắng tự nhiên không đường hóa học',
        deliveryNote: 'Hút chân không giữ độ dẻo ngọt'
      }
    ]
  },
  {
    id: 'shop-16',
    shopName: 'Tổng Kho Đồ Uống & Cafe Nam Phước (Duy Xuyên)',
    ownerName: 'Hà Minh Đức',
    phone: '0905891234',
    email: 'tongkho.namphuoc@gmail.com',
    businessCode: '33D8005416',
    category: 'tap_hoa',
    description:
      'Tổng kho sỉ đồ uống lớn trục Quốc lộ 1A Nam Phước: giá thùng Bia Tiger, Huda, Coca-Cola cạnh tranh nhất cho đại lý nhỏ & đơn số lượng lớn.',
    address: 'Quốc lộ 1A, Ngã ba Nam Phước, Xã Nam Phước, TP. Đà Nẵng (Duy Xuyên cũ)',
    commune: 'Xã Nam Phước', communeOld: 'Thị trấn Nam Phước (Duy Xuyên cũ)',
    lat: 15.8277,
    lng: 108.2577,
    openHours: '06:00 - 21:00',
    deliveryRadiusKm: 30,
    baseShipFee: 25000,
    shipFeePerKm: 2000,
    freeShipMinOrder: 2500000,
    bankBin: '970422',
    bankShortName: 'MBBank',
    bankAccountNo: '0905891234',
    bankAccountName: 'HA MINH DUC',
    products: [
      {
        id: 'prod-16-tg24',
        sku: 'TG-24L-NP',
        name: 'Thùng Bia Tiger 24 lon 330ml (Giá tổng kho sỉ QL1A)',
        keywords: 'bia tiger, thung bia tiger, tong kho bia, bia lon',
        category: 'tap_hoa',
        brand: 'Tiger',
        unit: 'Thùng 24 lon',
        unitOptions: [{ unit: 'Thùng 24 lon', price: 340000 }],
        price: 340000,
        wholesalePrice: 334000,
        wholesaleMinQty: 20,
        stockQty: 850,
        inStock: true,
        spec: 'Giá kho sỉ cạnh tranh nhất khu vực, lô sản xuất mới nhất',
        deliveryNote: 'Chuyến xe tải QL1A Nam Phước - Hà Lam - Bình Trung lúc 9h & 15h'
      },
      {
        id: 'prod-16-cc24',
        sku: 'CC-24L-NP',
        name: 'Thùng Nước Ngọt Coca-Cola 24 lon 320ml',
        keywords: 'coca cola, nuoc ngot, thung coca',
        category: 'tap_hoa',
        brand: 'Coca-Cola',
        unit: 'Thùng 24 lon',
        unitOptions: [{ unit: 'Thùng 24 lon', price: 186000 }],
        price: 186000,
        wholesalePrice: 181000,
        wholesaleMinQty: 20,
        stockQty: 500,
        inStock: true,
        spec: 'Thùng 24 lon 320ml giá sỉ tận gốc',
        deliveryNote: 'Nhận ghép đơn đại lý dọc QL1A'
      },
      {
        id: 'prod-16-huda24',
        sku: 'HUDA-24L',
        name: 'Thùng Bia Huda 24 lon 330ml',
        keywords: 'bia huda, thung bia, bia mien trung',
        category: 'tap_hoa',
        brand: 'Huda',
        unit: 'Thùng 24 lon',
        unitOptions: [{ unit: 'Thùng 24 lon', price: 255000 }],
        price: 255000,
        wholesalePrice: 249000,
        wholesaleMinQty: 20,
        stockQty: 400,
        inStock: true,
        spec: 'Thùng 24 lon 330ml đậm tình miền Trung',
        deliveryNote: 'Luôn sẵn hàng số lượng lớn'
      }
    ]
  },
  {
    id: 'shop-17',
    shopName: 'Xưởng Cafe Rang Mộc & Trà Thảo Mộc Phố Hội (TP. Hội An)',
    ownerName: 'Trần Quốc Việt',
    phone: '0935912345',
    email: 'caferangmoc.phohoi@gmail.com',
    businessCode: '33B8006717',
    category: 'cafe',
    description:
      'Xưởng rang cà phê hạt Arabica Cầu Đất & trà thảo mộc sả chanh sen đặc sản Hội An, cung cấp sỉ cho quán cafe và khách lẻ tuyến Hội An - Bình Minh - Thăng Bình.',
    address: '112 Lý Thường Kiệt, Phường Hội An Đông, TP. Đà Nẵng (Cẩm Châu, Hội An cũ)',
    commune: 'Phường Hội An Đông', communeOld: 'Phường Cẩm Châu (TP. Hội An cũ)',
    lat: 15.8794,
    lng: 108.335,
    openHours: '07:00 - 21:30',
    deliveryRadiusKm: 30,
    baseShipFee: 20000,
    shipFeePerKm: 2000,
    freeShipMinOrder: 500000,
    bankBin: '970415',
    bankShortName: 'VietinBank',
    bankAccountNo: '105889912345',
    bankAccountName: 'TRAN QUOC VIET',
    products: [
      {
        id: 'prod-17-cfarb',
        sku: 'CF-ARB-500',
        name: 'Cà Phê Hạt Rang Mộc Arabica Cầu Đất Đặc Biệt (Túi Valve 500g)',
        keywords: 'ca phe, cafe, cafe hat, arabica, cafe hoi an',
        category: 'cafe',
        brand: 'Phố Hội Roastery',
        unit: 'Túi 500g',
        unitOptions: [
          { unit: 'Túi 500g', price: 165000 },
          { unit: 'Gói 1kg', price: 315000 }
        ],
        price: 165000,
        wholesalePrice: 148000,
        wholesaleMinQty: 10,
        stockQty: 110,
        inStock: true,
        spec: '100% hạt Arabica Cầu Đất rang vừa (Medium Roast), túi zip van 1 chiều giữ hương',
        deliveryNote: 'Nhận xay miễn phí theo cỡ Pha Phin hoặc Espresso'
      },
      {
        id: 'prod-17-tramot',
        sku: 'TRA-MOT-10',
        name: 'Set Trà Thảo Mộc Sả Chanh Sen Phố Hội (Hộp 10 túi lọc)',
        keywords: 'tra, tra thao moc, tra hoi an, do uong, cafe',
        category: 'cafe',
        brand: 'Phố Hội Roastery',
        unit: 'Hộp 10 gói',
        unitOptions: [{ unit: 'Hộp 10 gói', price: 85000 }],
        price: 85000,
        wholesalePrice: 75000,
        wholesaleMinQty: 10,
        stockQty: 140,
        inStock: true,
        spec: 'Thảo mộc tự nhiên gồm tâm sen, sả, vỏ cam chanh, cam thảo thanh nhiệt',
        deliveryNote: 'Giao nhanh tuyến biển ĐT613 về Thăng Bình'
      }
    ]
  },
  {
    id: 'shop-18',
    ownerName: 'Trần Quang Minh',
    phone: '0905818018',
    email: 'vattu.dienban@quangnam.vn',
    shopName: '[Mẫu] Vật Tư Điện Nước & Nông Nghiệp Vĩnh Điện',
    businessCode: '4001818018',
    category: 'dien_nuoc',
    description: 'Đại lý ống nước Bình Minh, dây điện Cadivi, phân bón NPK và vật tư nông nghiệp khu vực Điện Bàn (vùng phủ 50km).',
    address: 'QL1A, Phường Điện Bàn, TP. Đà Nẵng (Vĩnh Điện cũ)',
    landmark: 'Cách cầu Câu Lâu cũ 400m về phía Bắc, đối diện bến xe Vĩnh Điện',
    commune: 'Phường Điện Bàn', communeOld: 'Phường Vĩnh Điện (Điện Bàn cũ)',
    lat: 15.8895,
    lng: 108.2512,
    openHours: '06:30 - 18:30',
    deliveryRadiusKm: 35,
    baseShipFee: 15000,
    shipFeePerKm: 3000,
    freeShipMinOrder: 1000000,
    bankBin: '970418',
    bankShortName: 'BIDV',
    bankAccountNo: '56110001818018',
    bankAccountName: 'TRAN QUANG MINH',
    products: [
      {
        id: 'prod-18-pvc21',
        sku: 'PVC-21-BM',
        name: 'Ống nhựa PVC phi 21 (Cây 4m)',
        keywords: 'ong nuoc phi 21, ong pvc 21, ong 21, ong binh minh',
        category: 'dien_nuoc',
        brand: 'Nhựa Bình Minh',
        unit: 'cây 4m',
        unitOptions: [
          { unit: 'cây 4m', price: 38000, conversionFactor: 1 },
          { unit: 'mét', price: 10000, conversionFactor: 0.25 }
        ],
        price: 38000,
        wholesalePrice: 35000,
        wholesaleMinQty: 20,
        stockQty: 180,
        inStock: true,
        spec: 'Ống uPVC phi 21 dày 1.6mm, tiêu chuẩn cấp thoát nước dân dụng',
        deliveryNote: 'Hỗ trợ xe ba gác giao công trình khu vực Điện Bàn – Duy Xuyên – Thăng Bình'
      },
      {
        id: 'prod-18-npk',
        sku: 'NPK-50KG',
        name: 'Phân NPK bao 50kg',
        keywords: 'phan npk, npk, phan bon, nong nghiep',
        category: 'vat_tu',
        brand: 'Đầu Trâu',
        unit: 'bao',
        unitOptions: [
          { unit: 'bao', price: 760000, conversionFactor: 1 },
          { unit: 'kg', price: 16500, conversionFactor: 0.02 }
        ],
        price: 760000,
        wholesalePrice: 735000,
        wholesaleMinQty: 5,
        stockQty: 90,
        inStock: true,
        spec: 'NPK 20-20-15+TE chính hãng cho lúa, hoa màu và cây ăn trái',
        deliveryNote: 'Giao tận ruộng/nhà cho đơn từ 3 bao'
      }
    ]
  },
  {
    id: 'shop-19',
    ownerName: 'Lê Thị Thu Hà',
    phone: '0905819019',
    email: 'daily.nuithanh@quangnam.vn',
    shopName: '[Mẫu] Đại Lý Bia – Gas & Nhu Yếu Phẩm Núi Thành',
    businessCode: '4001819019',
    category: 'tap_hoa',
    description: 'Phân phối sỉ lẻ Bia Tiger, Larue, nước ngọt, đổi bình gas 12kg và gạo tẻ khu vực Núi Thành – Chu Lai (vùng 50km).',
    address: 'QL1A, Xã Núi Thành, TP. Đà Nẵng (Núi Thành cũ)',
    landmark: 'Gần ngã tư đèn đỏ Núi Thành, sát chợ Núi Thành',
    commune: 'Xã Núi Thành', communeOld: 'Thị trấn Núi Thành (Núi Thành cũ)',
    lat: 15.4215,
    lng: 108.6458,
    openHours: '06:00 - 21:30',
    deliveryRadiusKm: 30,
    baseShipFee: 12000,
    shipFeePerKm: 2500,
    freeShipMinOrder: 500000,
    bankBin: '970436',
    bankShortName: 'Vietcombank',
    bankAccountNo: '0651000819019',
    bankAccountName: 'LE THI THU HA',
    products: [
      {
        id: 'prod-19-tg',
        sku: 'TG-LON-330',
        name: 'Bia Tiger lon 330ml',
        keywords: 'tiger, bia tiger, tiger lon, thung bia tiger',
        category: 'tap_hoa',
        brand: 'Tiger',
        unit: 'lon',
        unitOptions: [
          { unit: 'lon', price: 15500, conversionFactor: 1 },
          { unit: 'lốc 6', price: 90000, conversionFactor: 6 },
          { unit: 'thùng 24', price: 345000, conversionFactor: 24 }
        ],
        price: 15500,
        wholesalePrice: 14500,
        wholesaleMinQty: 24,
        stockQty: 480,
        inStock: true,
        spec: 'Bia Tiger nguyên bản 330ml, có sẵn hàng ướp lạnh giao nhanh',
        deliveryNote: 'Miễn phí ship nội thị Núi Thành từ 2 thùng'
      },
      {
        id: 'prod-19-gas',
        sku: 'GAS-12KG',
        name: 'Đổi bình gas 12kg',
        keywords: 'gas, binh gas, doi gas, gas 12kg',
        category: 'ho_kinh_doanh',
        brand: 'Petrolimex Gas',
        unit: 'bình',
        unitOptions: [{ unit: 'bình', price: 435000, conversionFactor: 1 }],
        price: 435000,
        wholesalePrice: null,
        wholesaleMinQty: null,
        stockQty: 35,
        inStock: true,
        spec: 'Bình gas dân dụng 12kg nguyên niêm phong, kiểm tra rò rỉ miễn phí',
        deliveryNote: 'Lắp đặt tận bếp trong 20 phút quanh Núi Thành'
      }
    ]
  },
  {
    id: 'shop-20',
    ownerName: 'Nguyễn Hữu Phước',
    phone: '0905820020',
    email: 'vlxd.namdanang@gmail.com',
    shopName: '[Mẫu] Kho Vật Tư & Điện Nước Nam Đà Nẵng – Hòa Phước',
    businessCode: '0401820020',
    category: 'vat_tu',
    description: 'Kho tổng xi măng, sơn nước, thiết bị điện nước phục vụ tuyến Nam Đà Nẵng – Điện Bàn – Thăng Bình trong bán kính 50km.',
    address: 'QL1A, Phường Hòa Xuân, TP. Đà Nẵng (Hòa Phước cũ)',
    landmark: 'Cách trạm thu phí cũ Hòa Phước 300m, đối diện cây xăng Hòa Phước',
    commune: 'Phường Hòa Xuân', communeOld: 'Xã Hòa Phước (Hòa Vang cũ)',
    lat: 15.9685,
    lng: 108.2115,
    openHours: '06:30 - 18:00',
    deliveryRadiusKm: 45,
    baseShipFee: 25000,
    shipFeePerKm: 4000,
    freeShipMinOrder: 2000000,
    bankBin: '970422',
    bankShortName: 'MBBank',
    bankAccountNo: '0905820020',
    bankAccountName: 'NGUYEN HUU PHUOC',
    products: [
      {
        id: 'prod-20-xm',
        sku: 'XM-50KG',
        name: 'Xi măng bao 50kg',
        keywords: 'xi mang, xi mang bao, xi mang song gianh, vat tu xay dung',
        category: 'vat_tu',
        brand: 'Sông Gianh',
        unit: 'bao',
        unitOptions: [
          { unit: 'bao', price: 89000, conversionFactor: 1 },
          { unit: 'tấn', price: 1740000, conversionFactor: 20 }
        ],
        price: 89000,
        wholesalePrice: 86000,
        wholesaleMinQty: 20,
        stockQty: 600,
        inStock: true,
        spec: 'Xi măng PCB40 đa dụng, phù hợp đổ bê tông và xây trát',
        deliveryNote: 'Đơn từ 1 tấn báo phí xe tải theo tuyến đường thực tế'
      },
      {
        id: 'prod-20-led20',
        sku: 'LED-20W-RD',
        name: 'Bóng đèn LED 20W',
        keywords: 'bong den 20w, den led, bong den led, dien nuoc',
        category: 'dien_nuoc',
        brand: 'Rạng Đông',
        unit: 'cái',
        unitOptions: [{ unit: 'cái', price: 54000, conversionFactor: 1 }],
        price: 54000,
        wholesalePrice: 49000,
        wholesaleMinQty: 10,
        stockQty: 120,
        inStock: true,
        spec: 'LED Bulb trụ 20W ánh sáng trắng 6500K, đui E27, bảo hành 24 tháng',
        deliveryNote: 'Đóng gói chống vỡ khi giao xa'
      }
    ]
  },
  {
    id: 'shop-21-pending',
    ownerName: 'Phạm Thị Bé Tư',
    phone: '0905821021',
    email: 'taphoa.betu@gmail.com',
    shopName: '[Mẫu - Chờ duyệt] Tạp Hóa & Cà Phê Bé Tư Bình Trung',
    businessCode: '4001821021',
    category: 'cafe',
    description: 'Quán cà phê mang đi và tạp hóa nhỏ tại ngã ba Bình Trung (mẫu chờ Admin duyệt thành viên để lên bản đồ).',
    address: 'Thôn Vĩnh Phú, Xã Thăng Điền, TP. Đà Nẵng (Bình Trung cũ)',
    landmark: 'Đối diện nhà văn hóa thôn Vĩnh Phú, gần sân bóng xã',
    commune: 'Xã Thăng Điền', communeOld: 'Xã Bình Trung (Thăng Bình cũ)',
    lat: 15.6589,
    lng: 108.4142,
    openHours: '05:30 - 20:00',
    deliveryRadiusKm: 8,
    baseShipFee: 5000,
    shipFeePerKm: 2000,
    freeShipMinOrder: 100000,
    bankBin: '970422',
    bankShortName: 'MBBank',
    bankAccountNo: '0905821021',
    bankAccountName: 'PHAM THI BE TU',
    verificationStatus: 'pending',
    products: [
      {
        id: 'prod-21-cfsua',
        sku: 'CF-SUA-DA',
        name: 'Cà phê sữa đá',
        keywords: 'cafe sua, ca phe sua, cf sua, ca phe',
        category: 'cafe',
        brand: 'Bé Tư Coffee',
        unit: 'ly',
        unitOptions: [{ unit: 'ly', price: 15000, conversionFactor: 1 }],
        price: 15000,
        wholesalePrice: null,
        wholesaleMinQty: null,
        stockQty: 80,
        inStock: true,
        spec: 'Cà phê phin truyền thống pha sữa đặc Ông Thọ, ly 500ml',
        deliveryNote: 'Giao nóng/đá riêng quanh Bình Trung trong 15 phút'
      }
    ]
  },
  {
    id: 'shop-22',
    ownerName: 'Nguyễn Thanh Hải',
    phone: '0905822022',
    email: 'vuadua.vinhphu@quangnam.vn',
    shopName: '[Mẫu] Vựa Dừa Tươi Bình Định – Miền Tây Vĩnh Phú',
    businessCode: '4001822022',
    category: 'nuoc_dua',
    description: 'Tổng kho phân phối sỉ & lẻ dừa tươi Bình Định, dừa xiêm xanh Miền Tây, nước dừa tươi đóng chai cho tạp hóa, quán cafe và hộ gia đình vùng 50km.',
    address: 'Thôn Vĩnh Phú, Xã Thăng Điền, TP. Đà Nẵng (Bình Trung cũ)',
    landmark: 'Ngay ngã ba Vĩnh Phú – Bình Trung, sát tuyến ĐT615 đi Hà Lam',
    commune: 'Xã Thăng Điền', communeOld: 'Xã Bình Trung (Thăng Bình cũ)',
    lat: 15.6548,
    lng: 108.4085,
    openHours: '06:00 - 20:30',
    deliveryRadiusKm: 45,
    baseShipFee: 10000,
    shipFeePerKm: 2500,
    freeShipMinOrder: 400000,
    bankBin: '970436',
    bankShortName: 'Vietcombank',
    bankAccountNo: '0651000822022',
    bankAccountName: 'NGUYEN THANH HAI',
    customCategories: [
      { id: 'ccat_dua_bd', name: 'Dừa Bình Định sỉ & lẻ', parentCategoryId: 'nuoc_dua' },
      { id: 'ccat_dua_mt', name: 'Dừa Xiêm Miền Tây', parentCategoryId: 'nuoc_dua' }
    ],
    products: [
      {
        id: 'prod-22-duabd',
        sku: 'DUA-BD-01',
        name: 'Dừa tươi Bình Định nguyên trái',
        keywords: 'dua binh dinh, dua tuoi binh dinh, trai dua, nuoc dua, dua tuoi',
        category: 'nuoc_dua',
        customCategoryId: 'ccat_dua_bd',
        customCategoryName: 'Dừa Bình Định sỉ & lẻ',
        origin: 'Bình Định',
        storageType: 'Thường / Ướp lạnh theo yêu cầu',
        brand: 'Vựa Dừa Vĩnh Phú',
        unit: 'trái',
        unitOptions: [
          { unit: 'trái', price: 14000, conversionFactor: 1 },
          { unit: 'chục 10', price: 130000, conversionFactor: 10 },
          { unit: 'bao 30', price: 360000, conversionFactor: 30 },
          { unit: 'bao 50', price: 575000, conversionFactor: 50 }
        ],
        price: 14000,
        wholesalePrice: 11500,
        wholesaleMinQty: 30,
        stockQty: 600,
        inStock: true,
        spec: 'Dừa tươi hái mới từ Hoài Nhơn – Bình Định, nước ngọt thanh, hỗ trợ chặt sẵn hoặc để nguyên trái',
        deliveryNote: 'Đơn từ 1 bao 30–50 trái hỗ trợ xe tải/ba gác giao cho tiệm tạp hóa trong bán kính 50km'
      },
      {
        id: 'prod-22-duamt',
        sku: 'DUA-MT-01',
        name: 'Dừa xiêm xanh Miền Tây',
        keywords: 'dua xiem, dua xiem xanh, dua mien tay, trai dua, nuoc dua',
        category: 'nuoc_dua',
        customCategoryId: 'ccat_dua_mt',
        customCategoryName: 'Dừa Xiêm Miền Tây',
        origin: 'Miền Tây (Bến Tre)',
        storageType: 'Ướp lạnh / Thường',
        brand: 'Vựa Dừa Vĩnh Phú',
        unit: 'trái',
        unitOptions: [
          { unit: 'trái', price: 16000, conversionFactor: 1 },
          { unit: 'chục 10', price: 150000, conversionFactor: 10 },
          { unit: 'bao 30', price: 420000, conversionFactor: 30 },
          { unit: 'bao 50', price: 675000, conversionFactor: 50 }
        ],
        price: 16000,
        wholesalePrice: 13500,
        wholesaleMinQty: 30,
        stockQty: 500,
        inStock: true,
        spec: 'Dừa xiêm xanh Bến Tre tuyển chọn, có tùy chọn gọt trọc / khoen nắp kèm ống hút',
        deliveryNote: 'Giao lẻ quanh Bình Trung – Hà Lam trong 20 phút, giao sỉ toàn vùng 50km'
      },
      {
        id: 'prod-22-nuocduachai',
        sku: 'NDUA-500ML',
        name: 'Nước dừa tươi đóng chai 500ml',
        keywords: 'nuoc dua, nuoc dua chai, nuoc dua tuoi, nuoc giai khat',
        category: 'nuoc_dua',
        customCategoryId: 'ccat_dua_bd',
        customCategoryName: 'Dừa Bình Định sỉ & lẻ',
        origin: 'Bình Định / Miền Tây',
        storageType: 'Ướp lạnh 4°C',
        brand: 'Vựa Dừa Vĩnh Phú',
        unit: 'chai',
        unitOptions: [
          { unit: 'chai', price: 15000, conversionFactor: 1 },
          { unit: 'lốc 6', price: 84000, conversionFactor: 6 },
          { unit: 'thùng 24', price: 312000, conversionFactor: 24 }
        ],
        price: 15000,
        wholesalePrice: 13000,
        wholesaleMinQty: 24,
        stockQty: 240,
        inStock: true,
        spec: '100% nước dừa tươi nguyên chất đóng chai trong ngày, không chất bảo quản',
        deliveryNote: 'Giao kèm thùng đá giữ lạnh cho quán cafe và tiệm tạp hóa'
      }
    ]
  },
  {
    id: 'shop-23',
    ownerName: 'Trần Thị Na',
    phone: '0905823023',
    email: 'anvat.nhana@quangnam.vn',
    shopName: '[Mẫu] Trà Sữa & Ăn Vặt Nhà Na – Ngã Tư Hà Lam',
    businessCode: '4001823023',
    category: 'an_vat_tra_sua',
    description: 'Chuyên trà sữa trân châu, trà đào, cà phê mang đi, cá viên chiên, xiên que thập cẩm, bánh tráng trộn – giao nóng/lạnh trong 20 phút.',
    address: 'Đường Tiểu La, Xã Thăng Bình, TP. Đà Nẵng (Hà Lam cũ)',
    landmark: 'Đối diện cổng Trường THPT Tiểu La, cách ngã tư Hà Lam 150m',
    commune: 'Xã Thăng Bình', communeOld: 'Thị trấn Hà Lam (Thăng Bình cũ)',
    lat: 15.6762,
    lng: 108.3748,
    openHours: '10:00 - 22:00',
    deliveryRadiusKm: 12,
    baseShipFee: 8000,
    shipFeePerKm: 2500,
    freeShipMinOrder: 150000,
    bankBin: '970422',
    bankShortName: 'MBBank',
    bankAccountNo: '0905823023',
    bankAccountName: 'TRAN THI NA',
    customCategories: [
      { id: 'ccat_ts_nhana', name: 'Trà sữa & Trà trái cây', parentCategoryId: 'an_vat_tra_sua' },
      { id: 'ccat_xien_nhana', name: 'Xiên que & Bánh tráng', parentCategoryId: 'an_vat_tra_sua' }
    ],
    products: [
      {
        id: 'prod-23-ts',
        sku: 'AV-TS-01',
        name: 'Trà sữa trân châu đường đen',
        keywords: 'tra sua, tra sua tran chau, tra sua duong den, milk tea',
        category: 'an_vat_tra_sua',
        customCategoryId: 'ccat_ts_nhana',
        customCategoryName: 'Trà sữa & Trà trái cây',
        storageType: 'Lạnh (đá riêng theo yêu cầu)',
        brand: 'Nhà Na',
        unit: 'ly M',
        unitOptions: [
          { unit: 'ly M', price: 22000, conversionFactor: 1 },
          { unit: 'ly L', price: 28000, conversionFactor: 1 }
        ],
        price: 22000,
        wholesalePrice: null,
        wholesaleMinQty: null,
        stockQty: 120,
        inStock: true,
        spec: 'Chọn mức đường 0/50/100%, ít đá/vừa đá, thêm trân châu/pudding/kem cheese trong ghi chú',
        deliveryNote: 'Đóng gói chống đổ, giao nhanh trong 20 phút quanh Hà Lam – Bình Trung'
      },
      {
        id: 'prod-23-cvc',
        sku: 'AV-CVC-01',
        name: 'Cá viên chiên & Xiên que thập cẩm',
        keywords: 'ca vien chien, ca vien, xien que, combo xien, do chien, xuc xich',
        category: 'an_vat_tra_sua',
        customCategoryId: 'ccat_xien_nhana',
        customCategoryName: 'Xiên que & Bánh tráng',
        storageType: 'Chiên nóng mới giao',
        brand: 'Nhà Na',
        unit: 'xiên',
        unitOptions: [
          { unit: 'xiên', price: 7000, conversionFactor: 1 },
          { unit: 'combo 5', price: 32000, conversionFactor: 5 },
          { unit: 'combo 10', price: 60000, conversionFactor: 10 }
        ],
        price: 7000,
        wholesalePrice: null,
        wholesaleMinQty: null,
        stockQty: 300,
        inStock: true,
        spec: 'Cá viên, bò viên, tôm viên, xúc xích chiên kèm tương ớt/tương đen và dưa leo',
        deliveryNote: 'Chiên nóng khi có đơn, giữ giòn trong hộp giấy'
      },
      {
        id: 'prod-23-btt',
        sku: 'AV-BTT-01',
        name: 'Bánh tráng trộn bò khô trứng cút',
        keywords: 'banh trang tron, btt, banh trang, an vat',
        category: 'an_vat_tra_sua',
        customCategoryId: 'ccat_xien_nhana',
        customCategoryName: 'Xiên que & Bánh tráng',
        storageType: 'Trộn mới theo đơn',
        brand: 'Nhà Na',
        unit: 'phần',
        unitOptions: [
          { unit: 'phần', price: 20000, conversionFactor: 1 },
          { unit: 'phần lớn', price: 30000, conversionFactor: 1 }
        ],
        price: 20000,
        wholesalePrice: null,
        wholesaleMinQty: null,
        stockQty: 90,
        inStock: true,
        spec: 'Xoài bào, khô bò, trứng cút, rau răm, đậu phộng, nước sốt tắc (chọn không cay / cay vừa / cay nhiều)',
        deliveryNote: 'Có thể đóng gói sốt riêng để bánh không bị mềm'
      }
    ]
  }
];

function buildInitialDatabase() {
  const now = '2026-12-13T11:42:00.000Z';
  const sharedPasswordHash = hashPassword(DEMO_PASSWORD);
  const shops = [];
  const products = [];

  for (const rawShop of RAW_SHOPS) {
    const dist = haversineKm(CENTER.lat, CENTER.lng, rawShop.lat, rawShop.lng);
    if (dist > MAX_RADIUS_KM) {
      throw new Error(
        `Seed shop "${rawShop.shopName}" exceeds ${MAX_RADIUS_KM}km coverage (${roundKm(dist)}km)`
      );
    }

    const { products: rawProducts, ...shopInfo } = rawShop;
    const verificationStatus = shopInfo.verificationStatus || 'approved';
    const isFreeDefault = Number(shopInfo.baseShipFee) === 0 && Number(shopInfo.shipFeePerKm) === 0;
    const shippingMode = shopInfo.shippingMode || (isFreeDefault ? 'FREE' : 'PAID');
    const shippingFee =
      shippingMode === 'FREE'
        ? 0
        : Number(shopInfo.shippingFee) > 0
          ? Number(shopInfo.shippingFee)
          : Math.max(5000, Number(shopInfo.baseShipFee) || 10000);
    shops.push({
      ...shopInfo,
      zaloPhone: shopInfo.zaloPhone || shopInfo.phone,
      showPhone: true,
      showZalo: true,
      shippingMode,
      shippingFee,
      landmark: shopInfo.landmark || `Gần trung tâm ${shopInfo.commune || 'địa phương'}`,
      customCategories: Array.isArray(shopInfo.customCategories) ? shopInfo.customCategories : [],
      passwordHash: sharedPasswordHash,
      demoPasswordHint: DEMO_PASSWORD,
      isMember: true,
      isDemo: true,
      verificationStatus,
      verifiedMember: verificationStatus === 'approved',
      active: true,
      createdAt: now,
      updatedAt: now
    });

    for (const p of rawProducts) {
      const pCat = p.category || rawShop.category;
      const defaultWarrantyMonths =
        p.warrantyMonths !== undefined
          ? p.warrantyMonths
          : pCat === 'dien_nuoc' || pCat === 'vat_tu'
            ? 12
            : 0;
      const defaultWarrantyTerms =
        p.warrantyTerms ||
        (defaultWarrantyMonths > 0
          ? `Bảo hành chính hãng ${defaultWarrantyMonths} tháng cho lỗi kỹ thuật từ nhà sản xuất`
          : '');
      const defaultReturnType =
        p.returnPolicyType ||
        (pCat === 'dien_nuoc' || pCat === 'vat_tu'
          ? 'EXCHANGE'
          : 'DEFECT');
      const defaultReturnDays =
        p.returnDays !== undefined
          ? p.returnDays
          : pCat === 'dien_nuoc' || pCat === 'vat_tu'
            ? 7
            : pCat === 'tap_hoa' || pCat === 'ho_kinh_doanh'
              ? 3
              : 1;
      const defaultReturnText =
        p.returnPolicyText ||
        (pCat === 'dien_nuoc' || pCat === 'vat_tu'
          ? 'Đổi mới trong 7 ngày nếu lỗi kỹ thuật, nứt vỡ hoặc giao sai quy cách'
          : pCat === 'nuoc_dua' || pCat === 'an_vat_tra_sua' || pCat === 'cafe'
            ? 'Đổi trả miễn phí trong ngày nếu sản phẩm hư hỏng, lên men hoặc giao nhầm món'
            : 'Đổi trả trong 3 ngày nếu hàng lỗi bao bì, hết hạn hoặc giao sai sản phẩm');
      products.push({
        id: p.id,
        shopId: rawShop.id,
        sku: p.sku,
        name: p.name,
        keywords: p.keywords,
        keywordList: parseKeywordList(p.keywords),
        category: pCat,
        customCategoryId: p.customCategoryId || '',
        customCategoryName: p.customCategoryName || '',
        origin: p.origin || '',
        storageType: p.storageType || '',
        brand: p.brand || '',
        unit: p.unit,
        baseUnit: p.baseUnit || p.unit,
        unitOptions: (p.unitOptions || [{ unit: p.unit, price: p.price }]).map((u) => ({
          unit: u.unit,
          price: u.price,
          conversionFactor: u.conversionFactor || 1,
          note: u.note || ''
        })),
        price: p.price,
        wholesalePrice: p.wholesalePrice ?? null,
        wholesaleMinQty: p.wholesaleMinQty ?? null,
        stockQty: p.stockQty ?? 50,
        inStock: p.inStock !== false,
        imageUrl: p.imageUrl || '',
        spec: p.spec || '',
        deliveryNote: p.deliveryNote || '',
        warrantyMonths: defaultWarrantyMonths,
        warrantyTerms: defaultWarrantyTerms,
        returnPolicyType: defaultReturnType,
        returnDays: defaultReturnDays,
        returnPolicyText: defaultReturnText,
        priceUpdatedAt: now,
        createdAt: now,
        updatedAt: now
      });
    }
  }

  // Create 2 realistic sample orders on Shop 01 (0905111222) for instant Merchant Portal demo
  const shop01 = shops[0];
  const sampleCust1 = { lat: 15.6566664, lng: 108.4103258 };
  const sampleDist1 = roundKm(haversineKm(sampleCust1.lat, sampleCust1.lng, shop01.lat, shop01.lng));
  const sampleOrder1Code = 'VP-DEMO01';
  const sampleOrder1Total = 696000;

  const sampleCust2 = { lat: 15.6612, lng: 108.4065 };
  const sampleDist2 = roundKm(haversineKm(sampleCust2.lat, sampleCust2.lng, shop01.lat, shop01.lng));
  const sampleOrder2Code = 'VP-DEMO02';
  const sampleOrder2Total = 543000;

  const orders = [
    {
      id: 'ord_demo_01',
      orderCode: sampleOrder1Code,
      shopId: shop01.id,
      shop: {
        id: shop01.id,
        shopName: shop01.shopName,
        ownerName: shop01.ownerName,
        phone: shop01.phone,
        email: shop01.email,
        address: shop01.address,
        commune: shop01.commune,
        lat: shop01.lat,
        lng: shop01.lng,
        bankBin: shop01.bankBin,
        bankShortName: shop01.bankShortName,
        bankAccountNo: shop01.bankAccountNo,
        bankAccountName: shop01.bankAccountName,
        googleMapsUrl: buildGoogleMapsUrl(shop01.lat, shop01.lng)
      },
      customerName: 'Nguyễn Văn Hùng',
      customerPhone: '0905686868',
      customerEmail: 'hung.vinhphu@gmail.com',
      customerAddress: 'Tổ 1, Thôn Vinh Phú, Xã Bình Trung, Thăng Bình, Quảng Nam',
      customerLat: sampleCust1.lat,
      customerLng: sampleCust1.lng,
      note: 'Giao 2 thùng Tiger ướp lạnh giúp mình trước 17h chiều nay nhé',
      items: [
        {
          productId: 'prod-01-tg24',
          sku: 'TG-24L',
          name: 'Thùng Bia Tiger 24 lon 330ml',
          quantity: 2,
          unit: 'Thùng 24 lon',
          selectedUnit: 'Thùng 24 lon',
          unitPrice: 348000,
          price: 348000,
          appliedWholesale: false,
          lineTotal: 696000
        }
      ],
      subtotal: 696000,
      distanceKm: sampleDist1,
      canDeliverToCustomer: true,
      isFreeShip: true,
      shippingFee: 0,
      totalAmount: sampleOrder1Total,
      paymentMethod: 'VIETQR_NOW',
      paymentMethodLabel: 'Thanh toán chuyển khoản mã QR luôn',
      paymentStatus: 'CUSTOMER_MARKED_PAID',
      status: 'CONFIRMED',
      vietqr: buildVietQr(shop01, sampleOrder1Total, sampleOrder1Code),
      directionsUrl: buildGoogleDirectionsUrl(
        shop01.lat,
        shop01.lng,
        sampleCust1.lat,
        sampleCust1.lng
      ),
      statusHistory: [
        {
          status: 'PENDING',
          paymentStatus: 'UNPAID',
          note: 'Khách hàng tạo đơn hàng thành công',
          at: '2026-12-13T10:15:00.000Z'
        },
        {
          status: 'PENDING',
          paymentStatus: 'CUSTOMER_MARKED_PAID',
          note: 'Khách hàng xác nhận đã chuyển khoản VietQR',
          at: '2026-12-13T10:16:30.000Z'
        },
        {
          status: 'CONFIRMED',
          paymentStatus: 'CUSTOMER_MARKED_PAID',
          note: 'Chủ shop đã xác nhận đơn, đang chuẩn bị hàng',
          at: '2026-12-13T10:20:00.000Z'
        }
      ],
      createdAt: '2026-12-13T10:15:00.000Z',
      updatedAt: '2026-12-13T10:20:00.000Z'
    },
    {
      id: 'ord_demo_02',
      orderCode: sampleOrder2Code,
      shopId: shop01.id,
      shop: {
        id: shop01.id,
        shopName: shop01.shopName,
        ownerName: shop01.ownerName,
        phone: shop01.phone,
        email: shop01.email,
        address: shop01.address,
        commune: shop01.commune,
        lat: shop01.lat,
        lng: shop01.lng,
        bankBin: shop01.bankBin,
        bankShortName: shop01.bankShortName,
        bankAccountNo: shop01.bankAccountNo,
        bankAccountName: shop01.bankAccountName,
        googleMapsUrl: buildGoogleMapsUrl(shop01.lat, shop01.lng)
      },
      customerName: 'Trần Thị Bích Ngọc',
      customerPhone: '0935797979',
      customerEmail: '',
      customerAddress: 'Xóm Chợ Kế Xuyên, Xã Bình Trung, Thăng Bình, Quảng Nam',
      customerLat: sampleCust2.lat,
      customerLng: sampleCust2.lng,
      note: 'Nhận hàng kiểm tra xong mình chuyển khoản nha shop',
      items: [
        {
          productId: 'prod-01-tg24',
          sku: 'TG-24L',
          name: 'Thùng Bia Tiger 24 lon 330ml',
          quantity: 1,
          unit: 'Thùng 24 lon',
          selectedUnit: 'Thùng 24 lon',
          unitPrice: 348000,
          price: 348000,
          appliedWholesale: false,
          lineTotal: 348000
        },
        {
          productId: 'prod-01-cc24',
          sku: 'CC-24L',
          name: 'Thùng Nước Ngọt Coca-Cola 24 lon 320ml',
          quantity: 1,
          unit: 'Thùng 24 lon',
          selectedUnit: 'Thùng 24 lon',
          unitPrice: 195000,
          price: 195000,
          appliedWholesale: false,
          lineTotal: 195000
        }
      ],
      subtotal: 543000,
      distanceKm: sampleDist2,
      canDeliverToCustomer: true,
      isFreeShip: true,
      shippingFee: 0,
      totalAmount: sampleOrder2Total,
      paymentMethod: 'TRANSFER_ON_DELIVERY',
      paymentMethodLabel: 'Chuyển khoản sau khi nhận hàng',
      paymentStatus: 'UNPAID',
      status: 'PENDING',
      vietqr: buildVietQr(shop01, sampleOrder2Total, sampleOrder2Code),
      directionsUrl: buildGoogleDirectionsUrl(
        shop01.lat,
        shop01.lng,
        sampleCust2.lat,
        sampleCust2.lng
      ),
      statusHistory: [
        {
          status: 'PENDING',
          paymentStatus: 'UNPAID',
          note: 'Khách hàng tạo đơn hàng thành công',
          at: '2026-12-13T11:10:00.000Z'
        }
      ],
      createdAt: '2026-12-13T11:10:00.000Z',
      updatedAt: '2026-12-13T11:10:00.000Z'
    }
  ];

  return {
    meta: {
      version: 2,
      seededAt: now,
      updatedAt: now,
      center: CENTER,
      maxRadiusKm: MAX_RADIUS_KM,
      authSecret: crypto.randomBytes(32).toString('hex')
    },
    shops,
    products,
    orders,
    notifications: [],
    searchMisses: [
      { query: 'bình phun thuốc 16l', count: 4, lastSearchedAt: now },
      { query: 'cám heo 25kg', count: 3, lastSearchedAt: now },
      { query: 'keo dán ống pvc', count: 2, lastSearchedAt: now },
      { query: 'dừa xiêm gọt trọc sỉ', count: 5, lastSearchedAt: now }
    ],
    auditLogs: [
      {
        id: 'audit_seed_01',
        actor: 'system',
        action: 'SHOP_REGISTERED',
        shopId: 'shop-21',
        shopName: '[Mẫu - Chờ duyệt] Tạp Hóa & Cà Phê Bé Tư Bình Trung',
        detail: 'Đăng ký mới chờ Admin phê duyệt hiển thị bản đồ',
        at: now
      }
    ]
  };
}

if (require.main === module) {
  const dbPath = path.join(__dirname, 'db.json');
  const db = buildInitialDatabase();
  fs.writeFileSync(dbPath, JSON.stringify(db, null, 2), 'utf8');
  console.log(
    `[seed] Seeded ${db.shops.length} member shops, ${db.products.length} products, ${db.orders.length} demo orders -> ${dbPath}`
  );
  console.log(`[seed] Primary demo login: 0905111222 / ${DEMO_PASSWORD}`);
}

module.exports = {
  DEMO_PASSWORD,
  RAW_SHOPS,
  buildInitialDatabase
};

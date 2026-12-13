# Nghiên Cứu Địa Lý, Bộ Dữ Liệu Cửa Hàng Thực Tế & Chuẩn Hóa Bảng Khai Kê Mặt Hàng (Bán Kính 30km Vinh Phú - Bình Trung)

## 1. Tọa Độ Tâm Bản Đồ & Ranh Giới Phủ Sóng 30km

- **Tâm bản đồ (Anchor Center):** Thôn Vinh Phú, Xã Bình Trung, Huyện Thăng Bình, Tỉnh Quảng Nam
- **Tọa độ chuẩn WGS84:** `lat: 15.6566664`, `lng: 108.4103258`
- **Bán kính hoạt động tối đa (`maxRadiusKm`):** `30.0 km` (tính theo khoảng cách đường chim bay Haversine từ tâm Vinh Phú).
- **Quy tắc kiểm soát đăng ký thành viên:**
  - Mọi yêu cầu `POST /api/auth/register` hoặc `PUT /api/shops/me` bắt buộc kiểm tra `haversineKm(15.6566664, 108.4103258, shop.lat, shop.lng) <= 30.0`.
  - Lưu ý địa hình ven biển Quảng Nam: Từ kinh độ `~108.43°E` (ở vĩ độ Bình Minh `15.77°N`) đến `~108.49°E` (ở vĩ độ Tam Thanh `15.59°N`) về phía Đông là Biển Đông — không đặt ghim cửa hàng vượt ra ngoài đường bờ biển.

### Công thức Haversine chuẩn (đồng bộ Backend & Frontend)

```js
function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371.0;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Number((R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))).toFixed(2));
}
```

---

## 2. Bảng Tọa Độ Thực Tế Các Xã / Thị Trấn / Đô Thị Trong Bán Kính 30km

Tất cả tọa độ dưới đây đã được đối chiếu theo hệ quy chiếu WGS84 trên trục Quốc lộ 1A, ĐT613, ĐT612, ĐT615, QL14E và kiểm chứng khoảng cách Haversine `<= 30km` từ tâm Vinh Phú (`15.6566664, 108.4103258`):

| STT | Khu vực / Đơn vị hành chính | Huyện / Thị xã / TP | Vĩ độ (`lat`) | Kinh độ (`lng`) | Khoảng cách từ Vinh Phú | Trục giao thông chính |
|---:|---|---|---:|---:|---:|---|
| 1 | **Thôn Vinh Phú, Xã Bình Trung** *(Tâm)* | H. Thăng Bình | `15.6566664` | `108.4103258` | `0.00 km` | Trục liên thôn Vinh Phú - QL1A |
| 2 | **Trung tâm Xã Bình Trung (Chợ Kế Xuyên)** | H. Thăng Bình | `15.6628` | `108.4035` | `1.00 km` | Quốc lộ 1A |
| 3 | **Xã Bình Nguyên** | H. Thăng Bình | `15.7185` | `108.3680` | `8.23 km` | Quốc lộ 1A |
| 4 | **Xã Bình Phục** | H. Thăng Bình | `15.7280` | `108.3861` | `8.35 km` | Quốc lộ 1A - Ngã tư Bình Phục |
| 5 | **Xã Bình Quý** | H. Thăng Bình | `15.7133` | `108.3399` | `9.82 km` | ĐT612 - Chợ Bình Quý |
| 6 | **Thị trấn Hà Lam** | H. Thăng Bình | `15.7398` | `108.3529` | `11.10 km` | QL1A & QL14E (Ngã tư Hà Lam) |
| 7 | **Thành phố Tam Kỳ (Trung tâm)** | TP. Tam Kỳ | `15.5736` | `108.4740` | `11.48 km` | Phan Bội Châu - Hùng Vương - QL1A |
| 8 | **Xã Bình Minh (Ven biển)** | H. Thăng Bình | `15.7734` | `108.4252` | `13.08 km` | ĐT613 - Chợ Bình Minh / Cửa Khe |
| 9 | **Thị trấn Phú Thịnh** | H. Phú Ninh | `15.5414` | `108.3853` | `13.09 km` | ĐT615 - Tam Dân / Phú Thịnh |
| 10 | **Thị trấn Đông Phú** | H. Quế Sơn | `15.6736` | `108.2201` | `20.45 km` | ĐT611 - Chợ Đông Phú |
| 11 | **Thị trấn Tiên Kỳ** | H. Tiên Phước | `15.4964` | `108.2615` | `23.91 km` | QL40B - Trung tâm Tiên Kỳ |
| 12 | **Thị trấn Nam Phước** | H. Duy Xuyên | `15.8277` | `108.2577` | `25.07 km` | Quốc lộ 1A - Ngã ba Nam Phước |
| 13 | **Thành phố Hội An (Cẩm Châu / Lý Thường Kiệt)** | TP. Hội An | `15.8794` | `108.3350` | `26.05 km` | ĐT608 / Hùng Vương - Hội An |
| 14 | **Nam Vĩnh Điện / Cầu Câu Lâu** | TX. Điện Bàn | `15.8620` | `108.2680` | `27.45 km` | Quốc lộ 1A *(lưu ý: Bắc Vĩnh Điện >30.5km sẽ vượt ranh 30km)* |

---

## 3. Danh Mục Ngành Hàng & Ngân Hàng Hỗ Trợ VietQR

### 3.1. 5 Nhóm ngành hàng chuẩn (`categories`)

| Mã (`id`) | Tên hiển thị (`name`) | Màu ghim gợi ý | Mô tả thực tế tại địa phương |
|---|---|---|---|
| `tap_hoa` | Tạp hóa & Đại lý bia nước ngọt | `#dc2626` (Đỏ cam) | Đại lý bia Tiger/Larue/Heineken, nước ngọt, sữa, bánh kẹo, nhu yếu phẩm |
| `cafe` | Quán cafe & Đồ uống | `#92400e` (Nâu cafe) | Cafe pha phin, cafe rang xay nguyên chất, trà trái cây, nước giải khát giao tận nơi |
| `dien_nuoc` | Điện nước & Kim khí | `#0284c7` (Xanh dương) | Ống nhựa PVC Bình Minh, dây điện Cadivi, bóng đèn LED Rạng Đông, vòi khóa, ốc vít |
| `vat_tu` | Vật tư xây dựng & Thiết bị | `#475569` (Xám thép) | Xi măng, gạch ống, cát đá, sắt thép Hòa Phát, sơn chống thấm, máy cầm tay |
| `ho_kinh_doanh` | Hộ kinh doanh nông sản / thực phẩm / gia dụng | `#16a34a` (Xanh lá) | Gạo quê, dầu ăn, nước mắm Cửa Khe, đặc sản Quế Sơn - Tiên Phước, gas, đồ gia dụng |

### 3.2. Danh sách BIN Ngân hàng chuẩn NAPAS / VietQR (`banks`)

| Ngân hàng | `bankShortName` | `bankBin` | Cú pháp URL ảnh QR động (`compact2`) |
|---|---|---|---|
| Vietcombank | `VCB` | `970436` | `https://img.vietqr.io/image/970436-<STK>-compact2.png?amount=<TIEN>&addInfo=<MA_DON>&accountName=<TEN_TK>` |
| VietinBank | `VietinBank` | `970415` | `https://img.vietqr.io/image/970415-<STK>-compact2.png?amount=<TIEN>&addInfo=<MA_DON>&accountName=<TEN_TK>` |
| MBBank | `MB` | `970422` | `https://img.vietqr.io/image/970422-<STK>-compact2.png?amount=<TIEN>&addInfo=<MA_DON>&accountName=<TEN_TK>` |
| BIDV | `BIDV` | `970418` | `https://img.vietqr.io/image/970418-<STK>-compact2.png?amount=<TIEN>&addInfo=<MA_DON>&accountName=<TEN_TK>` |
| Agribank | `Agribank` | `970405` | `https://img.vietqr.io/image/970405-<STK>-compact2.png?amount=<TIEN>&addInfo=<MA_DON>&accountName=<TEN_TK>` |
| Techcombank | `Techcombank` | `970407` | `https://img.vietqr.io/image/970407-<STK>-compact2.png?amount=<TIEN>&addInfo=<MA_DON>&accountName=<TEN_TK>` |

---

## 4. Bộ Dữ Liệu Seed 16 Cửa Hàng Thành Viên Thực Tế (`0.22 km` – `26.05 km`)

> **Tài khoản Demo dùng chung mật khẩu:** `123456` (Chủ shop có thể đăng nhập bằng `phone` hoặc `email`).  
> **Kịch bản kiểm thử từ khóa `"bia tiger"` / `"thùng bia tiger"`:** Có **6 cửa hàng** ở các cự ly `0.22 km`, `1.26 km`, `8.35 km`, `11.10 km`, `13.08 km`, `25.07 km` cùng niêm yết **Thùng Bia Tiger 24 lon 330ml** với mức giá cạnh tranh từ `340.000đ` đến `355.000đ`, giúp kiểm chứng tức thì cả 2 chế độ sắp xếp **Gần nhất (`sort=nearest`)** và **Giá thấp nhất (`sort=price_asc`)**.

### Shop 1 (`0.22 km`) — Đại Lý Bia & Tạp Hóa Minh Tâm *(Tài khoản Demo chính)*
- **Mã / Ngành:** `shop-01` | `tap_hoa` | ĐKKD: `33F8001201`
- **Chủ hộ:** Nguyễn Minh Tâm | **SĐT (Login):** `0905111222` | **Email:** `minhtam.vinhphu@gmail.com` | **Mật khẩu demo:** `123456`
- **Địa chỉ:** Tổ 2, Thôn Vinh Phú, Xã Bình Trung, Huyện Thăng Bình, Quảng Nam
- **Tọa độ:** `lat: 15.6582`, `lng: 108.4116` *(cách tâm Vinh Phú `0.22 km`)*
- **Giờ mở cửa:** `06:00 - 22:00`
- **Giao hàng:** Bán kính `10 km` | Phí mở cửa `0đ` (dưới 2km), `3.000đ/km` | Miễn phí ship từ `300.000đ`
- **VietQR:** `970436` (`VCB`) | STK: `0651000889123` | Chủ TK: `NGUYEN MINH TAM`
- **Mặt hàng khai kê tiêu biểu:**
  1. `TG-24L` — **Thùng Bia Tiger 24 lon 330ml** | Giá lẻ: `348.000đ` / `Thùng 24 lon` | Giá sỉ (>=5 thùng): `343.000đ` | Tồn: `85` | `unitOptions`: `[{ unit: "Thùng 24 lon", price: 348000 }, { unit: "Lốc 6 lon", price: 90000 }, { unit: "Lon 330ml", price: 15500 }]` | Từ khóa: `bia tiger, thung bia tiger, bia lon, tiger nâu`
  2. `TGC-24L` — **Thùng Bia Tiger Crystal (Tiger Bạc) 24 lon 330ml** | Giá lẻ: `365.000đ` / `Thùng 24 lon` | Giá sỉ (>=5 thùng): `360.000đ` | Tồn: `60` | Từ khóa: `bia tiger, tiger bac, tiger crystal`
  3. `LR-24L` — **Thùng Bia Larue Xanh 24 lon 330ml** | Giá lẻ: `265.000đ` / `Thùng 24 lon` | Giá sỉ (>=5 thùng): `260.000đ` | Tồn: `110` | Từ khóa: `bia larue, thung bia larue, bia quang nam`
  4. `CC-24L` — **Thùng Nước Ngọt Coca-Cola 24 lon 320ml** | Giá lẻ: `195.000đ` / `Thùng 24 lon` | Giá sỉ (>=5 thùng): `190.000đ` | Tồn: `70` | Từ khóa: `coca cola, nuoc ngot, thung coca`
  5. `MN-30G` — **Thùng Mì Hảo Hảo Tôm Chua Cay 30 gói** | Giá lẻ: `118.000đ` / `Thùng 30 gói` | Giá sỉ (>=10 thùng): `114.000đ` | Tồn: `95` | Từ khóa: `mi tom, mi hao hao, thung mi`

### Shop 2 (`0.29 km`) — Quán Cafe & Rang Xay Hương Quê Vinh Phú
- **Mã / Ngành:** `shop-02` | `cafe` | ĐKKD: `33F8001202`
- **Chủ hộ:** Trần Thị Thu Hương | **SĐT:** `0905222333` | **Email:** `cafe.huongque.vp@gmail.com` | **Mật khẩu demo:** `123456`
- **Địa chỉ:** Ngã tư Thôn Vinh Phú, Xã Bình Trung, Huyện Thăng Bình, Quảng Nam
- **Tọa độ:** `lat: 15.6548`, `lng: 108.4084` *(cách tâm Vinh Phú `0.29 km`)*
- **Giờ mở cửa:** `05:30 - 21:30`
- **Giao hàng:** Bán kính `8 km` | Phí cơ bản `5.000đ`, `3.000đ/km` | Miễn phí ship từ `100.000đ`
- **VietQR:** `970422` (`MB`) | STK: `0905222333` | Chủ TK: `TRAN THI THU HUONG`
- **Mặt hàng khai kê tiêu biểu:**
  1. `CF-XAY-500` — **Cà Phê Rang Mộc Nguyên Chất Robusta - Arabica (Gói 500g)** | Giá lẻ: `95.000đ` / `Gói 500g` | Giá sỉ (>=10 gói): `85.000đ` | Tồn: `50` | `unitOptions`: `[{ unit: "Gói 500g", price: 95000 }, { unit: "Kg (2 gói)", price: 185000 }]` | Từ khóa: `ca phe, cafe rang xay, ca phe bot, cafe nguyen chat`
  2. `CF-SUA-LY` — **Cà Phê Sữa Đá Pha Phin Truyền Thống** | Giá lẻ: `18.000đ` / `Ly 500ml` | Giá sỉ (>=10 ly): `16.000đ` | Tồn: `200` | Từ khóa: `ca phe sua da, cafe pha phin, do uong`
  3. `TD-CAMSA` — **Trà Đào Cam Sả Mật Ong** | Giá lẻ: `25.000đ` / `Ly 500ml` | Giá sỉ (>=10 ly): `22.000đ` | Tồn: `150` | Từ khóa: `tra dao, tra cam sa, nuoc giai khat`

### Shop 3 (`0.55 km`) — Hộ Kinh Doanh Gạo Quê & Nông Sản Bà Bảy
- **Mã / Ngành:** `shop-03` | `ho_kinh_doanh` | ĐKKD: `33F8001203`
- **Chủ hộ:** Lê Thị Bảy | **SĐT:** `0935333444` | **Email:** `nongsan.babay@gmail.com` | **Mật khẩu demo:** `123456`
- **Địa chỉ:** Thôn Vinh Phú (gần Nhà văn hóa thôn), Xã Bình Trung, Huyện Thăng Bình, Quảng Nam
- **Tọa độ:** `lat: 15.6605`, `lng: 108.4071` *(cách tâm Vinh Phú `0.55 km`)*
- **Giờ mở cửa:** `06:00 - 20:00`
- **Giao hàng:** Bán kính `12 km` | Phí cơ bản `5.000đ`, `2.500đ/km` | Miễn phí ship từ `250.000đ`
- **VietQR:** `970405` (`Agribank`) | STK: `4206205198721` | Chủ TK: `LE THI BAY`
- **Mặt hàng khai kê tiêu biểu:**
  1. `GAO-BT-10` — **Gạo Thơm Quê Bình Trung Xát Dối (Bao 10kg)** | Giá lẻ: `175.000đ` / `Bao 10kg` | Giá sỉ (>=5 bao): `168.000đ` | Tồn: `80` | `unitOptions`: `[{ unit: "Bao 10kg", price: 175000 }, { unit: "Bao 25kg", price: 425000 }, { unit: "Kg lẻ", price: 18000 }]` | Từ khóa: `gao, gao que, gao binh trung, luong thuc`
  2. `GAO-ST25-5` — **Gạo Ông Cua ST25 Chính Hãng (Túi 5kg)** | Giá lẻ: `185.000đ` / `Túi 5kg` | Giá sỉ (>=10 túi): `178.000đ` | Tồn: `45` | Từ khóa: `gao st25, gao thom, gao ngon`
  3. `DAU-TA-5L` — **Dầu Ăn Tường An Cooking Oil Can 5 Lít** | Giá lẻ: `235.000đ` / `Can 5 lít` | Giá sỉ (>=4 can): `228.000đ` | Tồn: `35` | Từ khóa: `dau an, tuong an, gia vi`
  4. `GAS-PLX-12` — **Đổi Bình Gas Petrolimex 12kg Chính Hãng (Kèm kiểm tra van)** | Giá lẻ: `430.000đ` / `Bình 12kg` | Giá sỉ (>=3 bình): `420.000đ` | Tồn: `25` | Từ khóa: `binh gas, doi gas, gas petrolimex`

### Shop 4 (`0.93 km`) — Cửa Hàng Điện Nước & Kim Khí Tuấn Phát
- **Mã / Ngành:** `shop-04` | `dien_nuoc` | ĐKKD: `33F8001204`
- **Chủ hộ:** Phạm Anh Tuấn | **SĐT:** `0905444555` | **Email:** `diennuoc.tuanphat@gmail.com` | **Mật khẩu demo:** `123456`
- **Địa chỉ:** Chợ Kế Xuyên, Xã Bình Trung, Huyện Thăng Bình, Quảng Nam
- **Tọa độ:** `lat: 15.6631`, `lng: 108.4048` *(cách tâm Vinh Phú `0.93 km`)*
- **Giờ mở cửa:** `06:30 - 19:30`
- **Giao hàng:** Bán kính `15 km` | Phí cơ bản `10.000đ`, `3.000đ/km` | Miễn phí ship từ `500.000đ`
- **VietQR:** `970415` (`VietinBank`) | STK: `104872635119` | Chủ TK: `PHAM ANH TUAN`
- **Mặt hàng khai kê tiêu biểu:**
  1. `PVC-BM-27` — **Ống Nhựa PVC Bình Minh Ø27 Dày 1.8mm (Cây 4m)** | Giá lẻ: `46.000đ` / `Cây 4m` | Giá sỉ (>=20 cây): `43.000đ` | Tồn: `240` | Từ khóa: `ong nhua, ong nuoc, pvc binh minh, ong 27`
  2. `PVC-BM-90` — **Ống Nhựa Thoát Nước PVC Bình Minh Ø90 (Cây 4m)** | Giá lẻ: `182.000đ` / `Cây 4m` | Giá sỉ (>=10 cây): `174.000đ` | Tồn: `90` | Từ khóa: `ong nhua pvc, ong thoat nuoc, ong 90 binh minh`
  3. `CDV-25-100` — **Dây Điện Đơn Cadivi CV 2.5mm² (Cuộn 100m)** | Giá lẻ: `695.000đ` / `Cuộn 100m` | Giá sỉ (>=5 cuộn): `675.000đ` | Tồn: `40` | `unitOptions`: `[{ unit: "Cuộn 100m", price: 695000 }, { unit: "Mét lẻ", price: 7500 }]` | Từ khóa: `day dien, cadivi, day dien 2.5`
  4. `LED-RD-20W` — **Bóng Đèn LED Bulb Rạng Đông 20W Ánh Sáng Trắng** | Giá lẻ: `72.000đ` / `Bóng` | Giá sỉ (>=10 bóng): `66.000đ` | Tồn: `120` | Từ khóa: `bong den, den led, rang dong, bong den 20w`

### Shop 5 (`1.26 km`) — Tạp Hóa & Phân Phối Bia Nước Ngọt Thanh Hòa
- **Mã / Ngành:** `shop-05` | `tap_hoa` | ĐKKD: `33F8001205`
- **Chủ hộ:** Võ Thanh Hòa | **SĐT:** `0905555666` | **Email:** `dailybia.thanhhoa@gmail.com` | **Mật khẩu demo:** `123456`
- **Địa chỉ:** Quốc lộ 1A, Ngã ba Kế Xuyên, Xã Bình Trung, Huyện Thăng Bình, Quảng Nam
- **Tọa độ:** `lat: 15.6654`, `lng: 108.4029` *(cách tâm Vinh Phú `1.26 km`)*
- **Giờ mở cửa:** `06:00 - 22:30`
- **Giao hàng:** Bán kính `15 km` | Phí cơ bản `8.000đ`, `3.000đ/km` | Miễn phí ship từ `400.000đ`
- **VietQR:** `970418` (`BIDV`) | STK: `56210001928374` | Chủ TK: `VO THANH HOA`
- **Mặt hàng khai kê tiêu biểu:**
  1. `TG-24L-TH` — **Thùng Bia Tiger 24 lon 330ml (Date mới)** | Giá lẻ: `345.000đ` / `Thùng 24 lon` | Giá sỉ (>=5 thùng): `340.000đ` | Tồn: `150` | `unitOptions`: `[{ unit: "Thùng 24 lon", price: 345000 }, { unit: "Lốc 6 lon", price: 89000 }]` | Từ khóa: `bia tiger, thung bia tiger, bia tiec cuoi`
  2. `LRS-24L` — **Thùng Bia Larue Special 24 lon 330ml** | Giá lẻ: `275.000đ` / `Thùng 24 lon` | Giá sỉ (>=5 thùng): `269.000đ` | Tồn: `130` | Từ khóa: `bia larue, larue special, thung bia`
  3. `VH-24C` — **Thùng Nước Khoáng Vĩnh Hảo 24 chai 500ml** | Giá lẻ: `98.000đ` / `Thùng 24 chai` | Giá sỉ (>=10 thùng): `92.000đ` | Tồn: `100` | Từ khóa: `nuoc suoi, nuoc khoang vinh hao`

### Shop 6 (`1.76 km`) — Cửa Hàng VLXD & Thiết Bị Xây Dựng Hoàng Long
- **Mã / Ngành:** `shop-06` | `vat_tu` | ĐKKD: `33F8001206`
- **Chủ hộ:** Đặng Hoàng Long | **SĐT:** `0914666777` | **Email:** `vlxd.hoanglong.bt@gmail.com` | **Mật khẩu demo:** `123456`
- **Địa chỉ:** Km 972 Quốc lộ 1A, Xã Bình Trung, Huyện Thăng Bình, Quảng Nam
- **Tọa độ:** `lat: 15.6688`, `lng: 108.3998` *(cách tâm Vinh Phú `1.76 km`)*
- **Giờ mở cửa:** `06:00 - 18:30`
- **Giao hàng:** Bán kính `20 km` (xe tải ben 2.5 tấn) | Phí cơ bản `30.000đ`, `5.000đ/km` | Miễn phí ship từ `3.000.000đ`
- **VietQR:** `970407` (`Techcombank`) | STK: `19036829104015` | Chủ TK: `DANG HOANG LONG`
- **Mặt hàng khai kê tiêu biểu:**
  1. `XM-SG-50` — **Xi Măng Sông Gianh PCB40 (Bao 50kg)** | Giá lẻ: `86.000đ` / `Bao 50kg` | Giá sỉ (>=40 bao / 2 tấn): `83.000đ` | Tồn: `600` | Từ khóa: `xi mang, xi mang song gianh, vat tu xay dung`
  2. `GACH-4LO` — **Gạch Ống Tuynel 4 Lỗ Đại Hiệp Loại A** | Giá lẻ: `1.350đ` / `Viên` | Giá sỉ (>=1000 viên): `1.280đ` | Tồn: `25000` | `unitOptions`: `[{ unit: "100 Viên", price: 135000 }, { unit: "1.000 Viên", price: 1280000 }]` | Từ khóa: `gach ong, gach xay nha, gach tuynel`
  3. `CAT-XD-M3` — **Cát Vàng Xây Tô Sông Thu Bồn Đã Sàng (Khối m³)** | Giá lẻ: `320.000đ` / `Khối (m³)` | Giá sỉ (>=5 m³): `305.000đ` | Tồn: `120` | Từ khóa: `cat xay dung, cat to, vat lieu xay dung`
  4. `SON-KV-20` — **Chất Chống Thấm Kova CT-11A Plus Sàn & Tường (Thùng 20kg)** | Giá lẻ: `1.950.000đ` / `Thùng 20kg` | Giá sỉ (>=3 thùng): `1.890.000đ` | Tồn: `18` | `unitOptions`: `[{ unit: "Lon 4kg", price: 435000 }, { unit: "Thùng 20kg", price: 1950000 }]` | Từ khóa: `son chong tham, kova ct11a, son tuong`

### Shop 7 (`8.23 km`) — Trung Tâm Điện Nước & Đèn LED Quang Thịnh (Bình Nguyên)
- **Mã / Ngành:** `shop-07` | `dien_nuoc` | ĐKKD: `33F8001207`
- **Chủ hộ:** Ngô Quang Thịnh | **SĐT:** `0905777888` | **Email:** `quangthinh.led@gmail.com` | **Mật khẩu demo:** `123456`
- **Địa chỉ:** Quốc lộ 1A, Thôn Thanh Ly, Xã Bình Nguyên, Huyện Thăng Bình, Quảng Nam
- **Tọa độ:** `lat: 15.7185`, `lng: 108.3680` *(cách tâm Vinh Phú `8.23 km`)*
- **Giờ mở cửa:** `07:00 - 20:00`
- **Giao hàng:** Bán kính `18 km` | Phí cơ bản `15.000đ`, `3.000đ/km` | Miễn phí ship từ `800.000đ`
- **VietQR:** `970436` (`VCB`) | STK: `0651000741952` | Chủ TK: `NGO QUANG THINH`
- **Mặt hàng khai kê tiêu biểu:**
  1. `LED-PNS-12W` — **Đèn LED Âm Trần Panasonic 12W Đổi 3 Màu** | Giá lẻ: `135.000đ` / `Bộ` | Giá sỉ (>=20 bộ): `125.000đ` | Tồn: `180` | Từ khóa: `bong den, den led am tran, panasonic`
  2. `PVC-BM-21` — **Ống Nhựa Cấp Nước PVC Bình Minh Ø21 (Cây 4m)** | Giá lẻ: `31.000đ` / `Cây 4m` | Giá sỉ (>=30 cây): `28.500đ` | Tồn: `350` | Từ khóa: `ong nhua pvc, ong nuoc 21, binh minh`
  3. `BON-SH-1000` — **Bồn Nước Inox Sơn Hà Ngang 1000 Lít SUS304** | Giá lẻ: `3.450.000đ` / `Bồn` | Giá sỉ (>=2 bồn): `3.350.000đ` | Tồn: `8` | Từ khóa: `bon nuoc inox, son ha, bon nuoc 1000l`

### Shop 8 (`8.35 km`) — Đại Lý Bia Nước Ngọt Phước Lộc (Bình Phục)
- **Mã / Ngành:** `shop-08` | `tap_hoa` | ĐKKD: `33F8001208`
- **Chủ hộ:** Huỳnh Phước Lộc | **SĐT:** `0935888999` | **Email:** `daily.phuocloc.bp@gmail.com` | **Mật khẩu demo:** `123456`
- **Địa chỉ:** Ngã tư Bình Phục, Quốc lộ 1A, Xã Bình Phục, Huyện Thăng Bình, Quảng Nam
- **Tọa độ:** `lat: 15.7280`, `lng: 108.3861` *(cách tâm Vinh Phú `8.35 km`)*
- **Giờ mở cửa:** `06:00 - 21:30`
- **Giao hàng:** Bán kính `20 km` | Phí cơ bản `15.000đ`, `2.500đ/km` | Miễn phí ship từ `1.000.000đ`
- **VietQR:** `970422` (`MB`) | STK: `0935888999` | Chủ TK: `HUYNH PHUOC LOC`
- **Mặt hàng khai kê tiêu biểu:**
  1. `TG-24L-PL` — **Thùng Bia Tiger 24 lon 330ml** | Giá lẻ: `344.000đ` / `Thùng 24 lon` | Giá sỉ (>=10 thùng): `338.000đ` | Tồn: `260` | Từ khóa: `bia tiger, thung bia tiger, dai ly bia`
  2. `HNK-SV-24` — **Thùng Bia Heineken Silver (Heineken Bạc) 24 lon 330ml** | Giá lẻ: `445.000đ` / `Thùng 24 lon` | Giá sỉ (>=5 thùng): `438.000đ` | Tồn: `90` | Từ khóa: `bia heineken, ken bac, thung bia`
  3. `PS-24L` — **Thùng Nước Ngọt Pepsi Cola 24 lon 320ml** | Giá lẻ: `190.000đ` / `Thùng 24 lon` | Giá sỉ (>=10 thùng): `184.000đ` | Tồn: `120` | Từ khóa: `pepsi, nuoc ngot, thung pepsi`

### Shop 9 (`9.82 km`) — Hộ Kinh Doanh Nông Sản & Gia Dụng Cô Năm (Bình Quý)
- **Mã / Ngành:** `shop-09` | `ho_kinh_doanh` | ĐKKD: `33F8001209`
- **Chủ hộ:** Phan Thị Năm | **SĐT:** `0983112233` | **Email:** `conam.binhquy@gmail.com` | **Mật khẩu demo:** `123456`
- **Địa chỉ:** Chợ Bình Quý, ĐT612, Xã Bình Quý, Huyện Thăng Bình, Quảng Nam
- **Tọa độ:** `lat: 15.7133`, `lng: 108.3399` *(cách tâm Vinh Phú `9.82 km`)*
- **Giờ mở cửa:** `05:30 - 19:00`
- **Giao hàng:** Bán kính `15 km` | Phí cơ bản `10.000đ`, `3.000đ/km` | Miễn phí ship từ `400.000đ`
- **VietQR:** `970405` (`Agribank`) | STK: `4206205334455` | Chủ TK: `PHAN THI NAM`
- **Mặt hàng khai kê tiêu biểu:**
  1. `DAU-PHONG-1L` — **Dầu Phộng Ép Nguyên Chất Quê Thăng Bình (Chai 1 Lít)** | Giá lẻ: `135.000đ` / `Chai 1 lít` | Giá sỉ (>=10 chai): `125.000đ` | Tồn: `65` | Từ khóa: `dau phong, dau an que, nong san thang binh`
  2. `TRUNG-GA-10` — **Trứng Gà Ta Thả Vườn Bình Quý (Chục 10 quả)** | Giá lẻ: `45.000đ` / `Chục 10 quả` | Giá sỉ (>=10 chục): `41.000đ` | Tồn: `50` | Từ khóa: `trung ga ta, thuc pham sach`
  3. `NOI-COM-SH` — **Nồi Cơm Điện Sunhouse 1.8 Lít SHD8602** | Giá lẻ: `590.000đ` / `Chiếc` | Giá sỉ (>=3 chiếc): `555.000đ` | Tồn: `14` | Từ khóa: `noi com dien, do gia dung, sunhouse`

### Shop 10 (`11.10 km`) — Tổng Đại Lý Bia & Tạp Hóa Hưng Thịnh (TT. Hà Lam)
- **Mã / Ngành:** `shop-10` | `tap_hoa` | ĐKKD: `33F8001210`
- **Chủ hộ:** Trương Hưng Thịnh | **SĐT:** `0905999111` | **Email:** `tongdaily.hungthinh.halam@gmail.com` | **Mật khẩu demo:** `123456`
- **Địa chỉ:** 145 Tiểu La, Chợ Hà Lam, Thị trấn Hà Lam, Huyện Thăng Bình, Quảng Nam
- **Tọa độ:** `lat: 15.7398`, `lng: 108.3529` *(cách tâm Vinh Phú `11.10 km`)*
- **Giờ mở cửa:** `06:00 - 22:00`
- **Giao hàng:** Bán kính `25 km` (có xe tải giao đại lý & đám tiệc) | Phí cơ bản `15.000đ`, `2.500đ/km` | Miễn phí ship từ `1.500.000đ`
- **VietQR:** `970415` (`VietinBank`) | STK: `108867891234` | Chủ TK: `TRUONG HUNG THINH`
- **Mặt hàng khai kê tiêu biểu:**
  1. `TG-24L-HL` — **Thùng Bia Tiger 24 lon 330ml (Giá đại lý cấp 1 Hà Lam)** | Giá lẻ: `342.000đ` / `Thùng 24 lon` | Giá sỉ (>=10 thùng): `336.000đ` | Tồn: `520` | Từ khóa: `bia tiger, thung bia tiger, bia gia si, ha lam`
  2. `TGC-24L-HL` — **Thùng Bia Tiger Crystal 24 lon 330ml** | Giá lẻ: `360.000đ` / `Thùng 24 lon` | Giá sỉ (>=10 thùng): `354.000đ` | Tồn: `340` | Từ khóa: `bia tiger, tiger bac, tiger crystal`
  3. `LR-24L-HL` — **Thùng Bia Larue Xanh 24 lon 330ml** | Giá lẻ: `258.000đ` / `Thùng 24 lon` | Giá sỉ (>=10 thùng): `253.000đ` | Tồn: `410` | Từ khóa: `bia larue, thung bia larue`
  4. `SUA-VNM-48` — **Thùng Sữa Tươi Tiệt Trùng Vinamilk Có Đường 48 bịch 220ml** | Giá lẻ: `332.000đ` / `Thùng 48 bịch` | Giá sỉ (>=5 thùng): `325.000đ` | Tồn: `80` | Từ khóa: `sua tuoi, vinamilk, tap hoa`

### Shop 11 (`11.48 km`) — Nhà Phân Phối Điện Nước Cadivi - Bình Minh Tam Kỳ
- **Mã / Ngành:** `shop-11` | `dien_nuoc` | ĐKKD: `33A8004511`
- **Chủ hộ:** Nguyễn Quốc Bảo | **SĐT:** `0914223344` | **Email:** `diennuoc.tamkypro@gmail.com` | **Mật khẩu demo:** `123456`
- **Địa chỉ:** 268 Phan Bội Châu, Phường Tân Thạnh, TP. Tam Kỳ, Quảng Nam
- **Tọa độ:** `lat: 15.5736`, `lng: 108.4740` *(cách tâm Vinh Phú `11.48 km`)*
- **Giờ mở cửa:** `07:00 - 19:00`
- **Giao hàng:** Bán kính `28 km` | Phí cơ bản `20.000đ`, `3.000đ/km` | Miễn phí ship từ `1.500.000đ`
- **VietQR:** `970418` (`BIDV`) | STK: `56210008877665` | Chủ TK: `NGUYEN QUOC BAO`
- **Mặt hàng khai kê tiêu biểu:**
  1. `PVC-BM-60` — **Ống Nhựa PVC Bình Minh Ø60 Dày 2.0mm (Cây 4m)** | Giá lẻ: `104.000đ` / `Cây 4m` | Giá sỉ (>=20 cây): `98.000đ` | Tồn: `300` | Từ khóa: `ong nhua pvc, ong nuoc binh minh, ong 60`
  2. `CDV-CVV-215` — **Dây Cáp Điện Đôi Cadivi CVV 2x1.5mm² (Cuộn 100m)** | Giá lẻ: `1.080.000đ` / `Cuộn 100m` | Giá sỉ (>=5 cuộn): `1.035.000đ` | Tồn: `55` | Từ khóa: `day dien cadivi, cap dien doi`
  3. `BOM-PNS-200` — **Máy Bơm Nước Đẩy Cao Panasonic GP-200JXK 200W** | Giá lẻ: `1.490.000đ` / `Máy` | Giá sỉ (>=3 máy): `1.430.000đ` | Tồn: `15` | Từ khóa: `may bom nuoc, panasonic, thiet bi nuoc`

### Shop 12 (`13.08 km`) — Hộ Kinh Doanh Nước Mắm Cửa Khe & Tạp Hóa Biển Bình Minh
- **Mã / Ngành:** `shop-12` | `ho_kinh_doanh` | ĐKKD: `33F8001212`
- **Chủ hộ:** Mai Văn Hải | **SĐT:** `0905345678` | **Email:** `nuocmam.cuakhe.bm@gmail.com` | **Mật khẩu demo:** `123456`
- **Địa chỉ:** Chợ Bình Minh, ĐT613, Xã Bình Minh, Huyện Thăng Bình, Quảng Nam
- **Tọa độ:** `lat: 15.7734`, `lng: 108.4252` *(cách tâm Vinh Phú `13.08 km`)*
- **Giờ mở cửa:** `05:30 - 21:00`
- **Giao hàng:** Bán kính `25 km` | Phí cơ bản `15.000đ`, `3.000đ/km` | Miễn phí ship từ `600.000đ`
- **VietQR:** `970405` (`Agribank`) | STK: `4206205778899` | Chủ TK: `MAI VAN HAI`
- **Mặt hàng khai kê tiêu biểu:**
  1. `NM-CK-2L` — **Nước Mắm Nhĩ Cá Cơm Truyền Thống Cửa Khe - Bình Minh (Cặp 2 chai 1L)** | Giá lẻ: `170.000đ` / `Cặp 2 lít` | Giá sỉ (>=10 cặp): `155.000đ` | Tồn: `120` | Từ khóa: `nuoc mam, nuoc mam cua khe, dac san binh minh`
  2. `MUC-KHO-500` — **Mực Khô Câu Bình Minh Loại 1 (Túi 500g)** | Giá lẻ: `540.000đ` / `Túi 500g` | Giá sỉ (>=5 túi): `515.000đ` | Tồn: `30` | Từ khóa: `muc kho, hai san binh minh`
  3. `TG-24L-BM` — **Thùng Bia Tiger 24 lon 330ml (Giao nhanh khu biển Bình Minh)** | Giá lẻ: `355.000đ` / `Thùng 24 lon` | Giá sỉ (>=5 thùng): `349.000đ` | Tồn: `75` | Từ khóa: `bia tiger, thung bia tiger, bia bien binh minh`

### Shop 13 (`13.09 km`) — Tổng Kho Vật Tư Xây Dựng & Sắt Thép Phú Thịnh (Phú Ninh)
- **Mã / Ngành:** `shop-13` | `vat_tu` | ĐKKD: `33G8002313`
- **Chủ hộ:** Bùi Văn Sơn | **SĐT:** `0983456789` | **Email:** `vattu.phuthinh.pn@gmail.com` | **Mật khẩu demo:** `123456`
- **Địa chỉ:** ĐT615, Thị trấn Phú Thịnh, Huyện Phú Ninh, Quảng Nam
- **Tọa độ:** `lat: 15.5414`, `lng: 108.3853` *(cách tâm Vinh Phú `13.09 km`)*
- **Giờ mở cửa:** `06:30 - 18:00`
- **Giao hàng:** Bán kính `28 km` | Phí cơ bản `35.000đ`, `4.500đ/km` | Miễn phí ship từ `5.000.000đ`
- **VietQR:** `970407` (`Techcombank`) | STK: `19037748291011` | Chủ TK: `BUI VAN SON`
- **Mặt hàng khai kê tiêu biểu:**
  1. `XM-KD-50` — **Xi Măng Kim Đỉnh PCB40 (Bao 50kg)** | Giá lẻ: `84.000đ` / `Bao 50kg` | Giá sỉ (>=50 bao): `81.000đ` | Tồn: `800` | Từ khóa: `xi mang, kim dinh, vat tu xay dung`
  2. `THEP-HP-D10` — **Thép Cây Vằn Hòa Phát Ø10 Dài 11.7m** | Giá lẻ: `118.000đ` / `Cây 11.7m` | Giá sỉ (>=50 cây): `114.000đ` | Tồn: `450` | Từ khóa: `sat thep, thep hoa phat, thep phi 10`
  3. `KHOAN-BOSCH` — **Máy Khoan Động Lực Cầm Tay Bosch GSB 550 550W** | Giá lẻ: `980.000đ` / `Bộ` | Giá sỉ (>=3 bộ): `940.000đ` | Tồn: `16` | Từ khóa: `may khoan, bosch, thiet bi cam tay`

### Shop 14 (`20.45 km`) — Hộ Kinh Doanh Nông Sản & Phở Sắn Đông Phú (Quế Sơn)
- **Mã / Ngành:** `shop-14` | `ho_kinh_doanh` | ĐKKD: `33E8003114`
- **Chủ hộ:** Đỗ Thị Mai | **SĐT:** `0935678910` | **Email:** `dacsan.queson@gmail.com` | **Mật khẩu demo:** `123456`
- **Địa chỉ:** Chợ Đông Phú, ĐT611, Thị trấn Đông Phú, Huyện Quế Sơn, Quảng Nam
- **Tọa độ:** `lat: 15.6736`, `lng: 108.2201` *(cách tâm Vinh Phú `20.45 km`)*
- **Giờ mở cửa:** `06:00 - 19:30`
- **Giao hàng:** Bán kính `30 km` | Phí cơ bản `20.000đ`, `2.500đ/km` | Miễn phí ship từ `800.000đ`
- **VietQR:** `970436` (`VCB`) | STK: `0651000629184` | Chủ TK: `DO THI MAI`
- **Mặt hàng khai kê tiêu biểu:**
  1. `PHOSAN-QS-500` — **Phở Sắn Truyền Thống Đông Phú - Quế Sơn (Gói 500g)** | Giá lẻ: `48.000đ` / `Gói 500g` | Giá sỉ (>=20 gói): `42.000đ` | Tồn: `160` | Từ khóa: `pho san, pho kho que son, dac san quang nam`
  2. `MATONG-QS-1L` — **Mật Ong Rừng Nguyên Chất Đèo Le - Quế Sơn (Chai 1 Lít)** | Giá lẻ: `380.000đ` / `Chai 1 lít` | Giá sỉ (>=5 chai): `350.000đ` | Tồn: `28` | Từ khóa: `mat ong, nong san que son`

### Shop 15 (`23.91 km`) — Hộ Kinh Doanh Tiêu Quê & Nông Sản Tiên Kỳ (Tiên Phước)
- **Mã / Ngành:** `shop-15` | `ho_kinh_doanh` | ĐKKD: `33H8001915`
- **Chủ hộ:** Lương Văn Kiệt | **SĐT:** `0914789123` | **Email:** `nongsan.tienphuoc@gmail.com` | **Mật khẩu demo:** `123456`
- **Địa chỉ:** Quốc lộ 40B, Thị trấn Tiên Kỳ, Huyện Tiên Phước, Quảng Nam
- **Tọa độ:** `lat: 15.4964`, `lng: 108.2615` *(cách tâm Vinh Phú `23.91 km`)*
- **Giờ mở cửa:** `06:30 - 19:00`
- **Giao hàng:** Bán kính `30 km` | Phí cơ bản `20.000đ`, `2.000đ/km` | Miễn phí ship từ `700.000đ`
- **VietQR:** `970418` (`BIDV`) | STK: `56210004561239` | Chủ TK: `LUONG VAN KIET`
- **Mặt hàng khai kê tiêu biểu:**
  1. `TIEU-TP-500` — **Tiêu Tiên Phước Hạt Đen Phơi Nắng Tự Nhiên (Hũ 500g)** | Giá lẻ: `165.000đ` / `Hũ 500g` | Giá sỉ (>=10 hũ): `150.000đ` | Tồn: `75` | Từ khóa: `tieu tien phuoc, hat tieu, gia vi`
  2. `CHUOI-EP-500` — **Chuối Ép Dẻo Tiên Phước Đặc Sản Quảng Nam (Gói 500g)** | Giá lẻ: `65.000đ` / `Gói 500g` | Giá sỉ (>=10 gói): `58.000đ` | Tồn: `90` | Từ khóa: `chuoi ep, dac san tien phuoc`

### Shop 16 (`25.07 km`) — Tổng Kho Đồ Uống & Cafe Nam Phước (Duy Xuyên)
- **Mã / Ngành:** `shop-16` | `tap_hoa` | ĐKKD: `33D8005416`
- **Chủ hộ:** Hà Minh Đức | **SĐT:** `0905891234` | **Email:** `tongkho.namphuoc@gmail.com` | **Mật khẩu demo:** `123456`
- **Địa chỉ:** Quốc lộ 1A, Ngã ba Nam Phước, Thị trấn Nam Phước, Huyện Duy Xuyên, Quảng Nam
- **Tọa độ:** `lat: 15.8277`, `lng: 108.2577` *(cách tâm Vinh Phú `25.07 km`)*
- **Giờ mở cửa:** `06:00 - 21:00`
- **Giao hàng:** Bán kính `30 km` (xe tải tuyến QL1A Nam Phước - Hà Lam - Bình Trung) | Phí cơ bản `25.000đ`, `2.000đ/km` | Miễn phí ship từ `2.500.000đ`
- **VietQR:** `970422` (`MB`) | STK: `0905891234` | Chủ TK: `HA MINH DUC`
- **Mặt hàng khai kê tiêu biểu:**
  1. `TG-24L-NP` — **Thùng Bia Tiger 24 lon 330ml (Giá tổng kho sỉ QL1A)** | Giá lẻ: `340.000đ` / `Thùng 24 lon` | Giá sỉ (>=20 thùng): `334.000đ` | Tồn: `850` | Từ khóa: `bia tiger, thung bia tiger, tong kho bia`
  2. `CC-24L-NP` — **Thùng Nước Ngọt Coca-Cola 24 lon 320ml** | Giá lẻ: `186.000đ` / `Thùng 24 lon` | Giá sỉ (>=20 thùng): `181.000đ` | Tồn: `500` | Từ khóa: `coca cola, nuoc ngot`
  3. `HUDA-24L` — **Thùng Bia Huda 24 lon 330ml** | Giá lẻ: `255.000đ` / `Thùng 24 lon` | Giá sỉ (>=20 thùng): `249.000đ` | Tồn: `400` | Từ khóa: `bia huda, thung bia`

### Shop 17 (`26.05 km`) — Xưởng Cafe Rang Mộc & Trà Thảo Mộc Phố Hội (TP. Hội An)
- **Mã / Ngành:** `shop-17` | `cafe` | ĐKKD: `33B8006717`
- **Chủ hộ:** Trần Quốc Việt | **SĐT:** `0935912345` | **Email:** `caferangmoc.phohoi@gmail.com` | **Mật khẩu demo:** `123456`
- **Địa chỉ:** 112 Lý Thường Kiệt, Phường Cẩm Châu, TP. Hội An, Quảng Nam
- **Tọa độ:** `lat: 15.8794`, `lng: 108.3350` *(cách tâm Vinh Phú `26.05 km`)*
- **Giờ mở cửa:** `07:00 - 21:30`
- **Giao hàng:** Bán kính `30 km` (giao tuyến Hội An - Bình Minh - Thăng Bình) | Phí cơ bản `20.000đ`, `2.000đ/km` | Miễn phí ship từ `500.000đ`
- **VietQR:** `970415` (`VietinBank`) | STK: `105889912345` | Chủ TK: `TRAN QUOC VIET`
- **Mặt hàng khai kê tiêu biểu:**
  1. `CF-ARB-500` — **Cà Phê Hạt Rang Mộc Arabica Cầu Đất Đặc Biệt (Túi Valve 500g)** | Giá lẻ: `165.000đ` / `Túi 500g` | Giá sỉ (>=10 túi): `148.000đ` | Tồn: `110` | Từ khóa: `ca phe, cafe hat, arabica, cafe hoi an`
  2. `TRA-MOT-10` — **Set Trà Thảo Mộc Sả Chanh Sen Phố Hội (Hộp 10 túi lọc)** | Giá lẻ: `85.000đ` / `Hộp 10 gói` | Giá sỉ (>=10 hộp): `75.000đ` | Tồn: `140` | Từ khóa: `tra thao moc, tra hoi an, do uong`

---

## 5. Thiết Kế Chuẩn Bảng Khai Kê Mặt Hàng (`Inventory Catalog Schema`)

Mỗi cửa hàng thành viên đã đăng nhập (`Bearer <token>`) quản lý danh mục hàng hóa đa quy cách theo cấu trúc chuẩn sau:

```json
{
  "id": "prod-tg-24l-01",
  "shopId": "shop-01",
  "sku": "TG-24L",
  "name": "Thùng Bia Tiger 24 lon 330ml",
  "keywords": "bia tiger, thung bia tiger, bia lon, tiger nau, do uong tiec",
  "category": "tap_hoa",
  "brand": "Tiger",
  "unit": "Thùng 24 lon",
  "unitOptions": [
    { "unit": "Thùng 24 lon", "price": 348000 },
    { "unit": "Lốc 6 lon", "price": 90000 },
    { "unit": "Lon 330ml", "price": 15500 }
  ],
  "price": 348000,
  "wholesalePrice": 343000,
  "wholesaleMinQty": 5,
  "stockQty": 85,
  "inStock": true,
  "imageUrl": "",
  "spec": "Thùng carton 24 lon x 330ml, nồng độ cồn 5.0%, hàng mới chính hãng",
  "deliveryNote": "Giao tận nhà trong 15 phút khu vực Vinh Phú - Bình Trung, hỗ trợ ướp lạnh theo yêu cầu",
  "updatedAt": "2026-12-13T11:42:00.000Z"
}
```

### Chuẩn hóa tìm kiếm Tiếng Việt không dấu (`normalizeVi`)
Để người dân gõ `"bia tiger"`, `"thung bia"`, `"ống nước"`, `"xi mang"`, `"ca phe"` hay `"cà phê"` đều khớp chính xác:
```js
function normalizeVi(str = '') {
  return String(str)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}
```
- **Thuật toán khớp & xếp hạng:**
  1. Tách truy vấn `q` sau chuẩn hóa thành các token từ khóa; sản phẩm khớp khi chuỗi gộp `normalizeVi([p.name, p.keywords, p.brand, p.spec, p.sku, shop.shopName].join(' '))` chứa toàn bộ token (hoặc khớp cụm từ chính xác được ưu tiên đầu danh sách `matchedProducts` của shop).
  2. Tính `distanceKm = haversineKm(customerLat, customerLng, shop.lat, shop.lng)`.
  3. Tính `canDeliverToCustomer = distanceKm <= shop.deliveryRadiusKm` và `estimatedShipFee`:
     - Nếu `subtotal >= shop.freeShipMinOrder` (khi đặt hàng): `0đ`.
     - Ngược lại: `distanceKm <= 1.5 ? shop.baseShipFee : shop.baseShipFee + Math.ceil(distanceKm - 1.5) * shop.shipFeePerKm`.
  4. Sắp xếp:
     - `sort === 'nearest'` *(mặc định)*: `distanceKm ASC`, nếu bằng nhau thì giá sản phẩm khớp thấp nhất `ASC`.
     - `sort === 'price_asc'`: Giá sản phẩm khớp thấp nhất `ASC`, nếu bằng nhau thì `distanceKm ASC`.

---

## 6. Best Practices Cho Bản Đồ Thực Tế Mã Nguồn Mở (Leaflet) & Thanh Toán VietQR

1. **Đa lớp bản đồ thực tế (Street + Satellite Hybrid không cần API Key trả phí):**
   - **Lớp Bản đồ Đường phố (OSM Standard):** `https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png` (`maxZoom: 19`, rõ từng trục QL1A, ĐT613, đường liên xã Thăng Bình).
   - **Lớp Vệ tinh Thực tế (Esri World Imagery):** `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}` kết hợp lớp nhãn địa danh trong suốt `https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}` để bà con nhìn rõ mái nhà, ngã tư thôn xóm Vinh Phú - Bình Trung.
   - **Vòng tròn ranh giới 30km:** Vẽ bằng `L.circle([15.6566664, 108.4103258], { radius: 30000, dashArray: '8 6', fillOpacity: 0.04 })` để trực quan vùng phủ sóng đăng ký thành viên.
2. **Liên kết điều hướng thực tế cho Shipper / Chủ shop:**
   - Tạo nút mở trực tiếp chỉ đường Google Maps từ tọa độ Shop đến tọa độ Khách hàng:  
     `https://www.google.com/maps/dir/?api=1&origin=${shop.lat},${shop.lng}&destination=${order.customerLat},${order.customerLng}&travelmode=driving`
3. **Chuẩn tích hợp 3 phương thức thanh toán & VietQR QuickLink:**
   - `CASH_COD`: Tiền mặt khi nhận hàng (`paymentStatus: "UNPAID"` -> chủ shop thu tiền khi giao xong chuyển `"PAID"`).
   - `TRANSFER_ON_DELIVERY`: Chuyển khoản sau khi nhận hàng (shipper mang hàng tới nơi, khách kiểm hàng rồi quét mã VietQR của đơn hàng ngay trên điện thoại).
   - `VIETQR_NOW`: Thanh toán chuyển khoản mã QR luôn ngay khi tạo đơn:
     - Sinh URL chuẩn `https://img.vietqr.io/image/${bankBin}-${bankAccountNo}-compact2.png?amount=${totalAmount}&addInfo=${encodeURIComponent(orderCode)}&accountName=${encodeURIComponent(bankAccountName)}`.
     - Cung cấp nút sao chép nhanh STK, số tiền, nội dung chuyển khoản (`orderCode`) và nút **"Tôi đã chuyển khoản"** (`POST /api/orders/:orderCode/confirm-transfer` -> `CUSTOMER_MARKED_PAID`) để chủ shop đối soát trên kênh quản lý đơn.

# SWARM V4.0 — MINDMAP & PROMPT TRIỂN KHAI BẢN ĐỒ BÁN HÀNG THỰC TẾ (50 KM)

- **Chủ trì**: A (Devin – Leader)
- **Hội ý Swarm**: B (Gemini) → C (ChatGPT, vòng 1) | D (Muse.ai) → C (ChatGPT, vòng 2)
- **Tâm bản đồ**: Vĩnh Phú, Bình Trung, Thăng Bình, Quảng Nam (`15.6566664, 108.4103258`)
- **Phạm vi**: **Bán kính 50 km** (phủ Thăng Bình, Tam Kỳ, Hội An, Điện Bàn, Duy Xuyên, Quế Sơn, Núi Thành, Nam Đà Nẵng)
- **Chiến lược kỹ thuật**: Nâng cấp trực tiếp trên nền mã nguồn sẵn có (`Express 4 + Vanilla JS + Leaflet 2D + db.json`), KHÔNG viết lại từ đầu.

## 1. Mindmap Tổng Hợp Swarm V4.0

```mermaid
mindmap
  root((Bản Đồ Bán Hàng 50km<br/>Vĩnh Phú – Bình Trung))
    1. Bản đồ & Phạm vi 50km
      Tâm 15.6566664, 108.4103258
      Bộ lọc 3 / 5 / 10 / 30 / 50 km
      Tách bán kính tìm kiếm vs phạm vi giao hàng
      Price Pin hiển thị giá đúng quy cách
      Shop mẫu ghi nhãn demo phủ 50km
    2. Danh mục 98 Mặt hàng CSV & Tồn kho
      6 nhóm ngành chuẩn hóa
      Aliases tiếng Việt không dấu
      Quy đổi đơn vị pack_units (lon/lốc/thùng, cây/mét)
      1 tồn kho cơ sở chung (baseStockQty)
      Chọn nhanh 1 chạm & Import CSV
    3. Trải nghiệm Khách hàng (UX Bình dân)
      Không cần đăng nhập để tìm/đặt
      Ô tìm kiếm lớn + Tìm giọng nói vi-VN
      5 thông tin quyết định: Shop, Km, Giá, Tồn, Gọi/Đặt
      Mốc chỉ đường (landmark: đối diện chợ/gần cầu)
      Cảnh báo giá cập nhật cũ (priceUpdatedAt)
    4. Cổng Shop Thành viên
      Đăng ký thành viên + Ghim vị trí <= 50km
      Thêm từ 98 mẫu CSV trong 1 phút
      Nút gạt Còn/Hết hàng 1 chạm
      Cập nhật giá hàng loạt (Bulk Price Edit)
      Quản lý đơn 4 tab + Xác nhận tiền về
    5. Admin Duyệt Thành viên
      Approval Queue: pending / approved / rejected / suspended
      Chỉ shop approved mới hiện trên bản đồ & nhận đơn
      Thống kê từ khóa tìm không có kết quả (Search Heatmap)
      Kiểm soát nhóm hàng hạn chế
    6. Ba Phương Thức Thanh Toán Chuẩn
      COD: Tiền mặt + gợi ý mệnh giá tiền thối
      Chuyển khoản khi nhận: Hiện VietQR lúc bàn giao
      VietQR trả luôn: Chờ chuyển -> Khách báo đã chuyển -> Shop xác nhận tiền thực nhận
```

## 2. Prompt Triển Khai Nâng Cấp Trực Tiếp (P0 + P1)

1. **Config & Phạm vi 50 km (`server/config.js`, `server/utils/geo.js`, `server/data/seed.js`)**:
   - Đổi `MAX_RADIUS_KM = 50`.
   - Chuẩn hóa 6 nhóm ngành khớp file `danh-muc-mat-hang-mau.csv`: `bia_nuoc_ngot` / `tap_hoa` / `cafe` / `dien_nuoc` / `nong_nghiep_vat_tu` / `dich_vu_dia_phuong` (giữ tương thích ngược các mã cũ).
   - Nạp trực tiếp 98 mặt hàng chuẩn từ `server/data/danh-muc-mat-hang-mau.csv` thành Catalog API (`/api/catalog-templates`).
   - Bổ sung shop mẫu (ghi nhãn `[Mẫu]`) phủ đều bán kính 50 km: Vĩnh Phú – Bình Trung, Hà Lam (Thăng Bình), Tam Kỳ, Hội An, Duy Xuyên, Quế Sơn, Điện Bàn, Núi Thành, Nam Đà Nẵng.
2. **Schema & Tồn kho Quy đổi Chung (`server/store.js`, `server/index.js`)**:
   - Thêm trường `landmark` (mốc chỉ đường) cho cả Shop và Đơn hàng.
   - Thêm trường `verificationStatus` (`pending`, `approved`, `rejected`, `suspended`) cho Shop; shop đăng ký mới mặc định `pending` (chờ Admin duyệt mới hiện công khai trên bản đồ).
   - Thêm trường `priceUpdatedAt`, `baseUnit`, `baseStockQty` (tồn kho cơ sở chung) và `conversionFactor` trong `unitOptions` để mua thùng/lốc/lon cùng trừ 1 tồn kho cơ sở, hoàn tồn khi hủy đơn.
   - Thêm API Bulk Price Update (`PATCH /api/shops/me/products/bulk`), 1-tap toggle stock (`PATCH /api/shops/me/products/:id/toggle-stock`), thêm nhanh từ 98 mẫu CSV (`POST /api/shops/me/products/from-template`), và Import CSV (`POST /api/shops/me/products/import-csv`).
3. **Admin Approval Queue & Search Insights (`server/index.js`, `public/index.html`, `public/app.js`)**:
   - Thêm đăng nhập Admin (`admin` / `admin123` cho bản demo local, header `x-admin-token` / Bearer admin token).
   - API `/api/admin/shops`, `/api/admin/shops/:id/verification`, `/api/admin/stats` (gồm top từ khóa tìm kiếm không có kết quả).
   - Tab/Modal **Quản trị Admin** cho phép duyệt/từ chối/tạm khóa shop thành viên ngay trên giao diện.
4. **UX Bình dân + Tìm Giọng nói + Chuẩn hóa 3 Thanh toán (`public/index.html`, `public/app.js`, `public/styles.css`)**:
   - Nút tìm kiếm bằng giọng nói (`SpeechRecognition` `vi-VN`) ngay trong ô tìm kiếm lớn.
   - Bộ lọc bán kính nhanh: `3 km`, `5 km`, `10 km`, `30 km`, `50 km`.
   - Hiển thị rõ `landmark` (mốc chỉ đường), badge `Giá cập nhật ngày ...` (cảnh báo nếu > 7 ngày), và Price Pin trên bản đồ Leaflet.
   - Thanh toán:
     - **COD**: hiển thị gợi ý mệnh giá tiền khách đưa & tiền thối dự kiến.
     - **Chuyển khoản sau khi nhận hàng**: thông báo rõ chỉ quét VietQR khi giao/nhận hàng (nút mở mã QR khi nhận hàng).
     - **VietQR trả luôn**: hiển thị mã VietQR động đúng số tiền + mã đơn, tách rõ 3 bước `Chờ chuyển khoản` → `Khách báo đã chuyển` → `Shop xác nhận đã nhận tiền`.

# Tổng Hợp Hội Ý Đa Mô Hình (Swarm Consultation V3.0), Mindmap Kiến Trúc & Master Prompt Triển Khai

> **Dự án:** Bản Đồ Bán Hàng Thực Tế Vinh Phú - Bình Trung (Bán kính 30km)  
> **Tâm tọa độ chuẩn:** Thôn Vinh Phú, Xã Bình Trung, Huyện Thăng Bình, Tỉnh Quảng Nam (`lat: 15.6566664, lng: 108.4103258`)  
> **Slogan cốt lõi:** *"Hàng thật – Shop thật – Giá thật – Vị trí thật – Giao hàng tận nơi."*

---

## Phần 1: Sơ Đồ Luồng Hội Ý Swarm Đa Mô Hình & Tóm Tắt 4 Lượt Phản Biện Thực Tế

### 1.1. Sơ đồ Mermaid luồng hội ý Swarm đã thực thi

```mermaid
flowchart TD
    A["Leader A: Đề bài gốc Vinh Phú - Bình Trung (15.6566664, 108.4103258 - Bán kính 30km)"]

    subgraph Branch1["Nhánh Hội Ý 1: Thiết kế nền tảng & Phản biện thực địa"]
        B["Bạn B (Gemini - linhkixin@gmail.com): Kiến trúc V1.0 Mobile-first & Ghim giá bản đồ"]
        C1["Bạn C (ChatGPT - Lượt 1): Phản biện thực địa & Nâng cấp Kiến trúc V2.0"]
    end

    subgraph Branch2["Nhánh Hội Ý 2: Độc lập giải đề & Tổng hợp Best-of-Both"]
        D["Bạn D (Muse.ai): Kiến trúc PWA, Đa đơn vị quy đổi & Chống đơn ảo"]
        C2["Bạn C (ChatGPT - Lượt 2): Đối chiếu B vs D & Chốt Kiến trúc Best-of-Both V3.0"]
    end

    subgraph Execution["Swarm Thi Công & Kiểm Chứng End-to-End"]
        G["geo-researcher: Tọa độ thực 14 xã/thị trấn & Seed 17 shop Quảng Nam"]
        BE["backend-api: Node/Express API, Guard 30km, Auth Member-only & VietQR"]
        FE["frontend-ui: Bản đồ Leaflet OSM/Vệ tinh, Tìm kiếm gần nhất & Kênh Chủ Shop"]
        VF["verifier: Kiểm thử API, Bảo mật, Luồng Bia Tiger & Giao diện thực tế"]
    end

    A -->|"Giao đề gốc"| B
    B -->|"Chuyển bản thiết kế V1.0"| C1
    A -->|"Giao nguyên đề bài gốc độc lập"| D
    C1 -->|"Đầu vào phản biện V2.0"| C2
    D -->|"Đầu vào kiến trúc PWA & Đa đơn vị"| C2
    C2 -->|"Chốt đặc tả V3.0 Best-of-Both"| G
    C2 -->|"Chốt đặc tả V3.0 Best-of-Both"| BE
    C2 -->|"Chốt đặc tả V3.0 Best-of-Both"| FE
    G --> VF
    BE --> VF
    FE --> VF
```

### 1.2. Tóm tắt cốt lõi từ 4 lượt hội ý thực tế

1. **Lượt 1 — Bạn B (`Gemini - linhkixin@gmail.com`) khởi tạo Kiến trúc V1.0:**
   - **Trải nghiệm Mobile-first:** Ưu tiên khung bản đồ chiếm `65–70%` màn hình kết hợp ngăn kéo trượt (`Bottom Sheet`) trên di động và bố cục chia đôi (`Split-pane`) trên máy tính; hiển thị ghim giá trực tiếp ngay trên bản đồ.
   - **Cấu trúc dữ liệu 4 bảng cốt lõi:** `users`, `shops` (tích hợp `payment_config` lưu `bank_bin`, `account_number`, `account_holder`), `products` (có mảng `keywords[]` và `stock_status`), `orders / order_items` (tách đơn độc lập theo từng cửa hàng để chủ shop tự giao và tự thu tiền).
   - **Tìm kiếm & Thanh toán:** Chuẩn hóa bỏ dấu tiếng Việt, lọc phạm vi Haversine `<= 30km` ưu tiên đại lý gần nhất; hỗ trợ đủ 3 phương thức thanh toán (`cod`, `transfer_after_delivery`, `vietqr` sinh mã QR động theo tài khoản ngân hàng của từng shop).

2. **Lượt 2 — Bạn C (`ChatGPT`) phản biện Bạn B & nâng cấp lên Kiến trúc V2.0:**
   - **Chỉ ra sai số đường chim bay vs đường bộ thực địa:** Khu vực Thăng Bình – Tam Kỳ – Duy Xuyên – Hội An bị chia cắt bởi sông Trường Giang, sông Thu Bồn và các trục cầu/quốc lộ; do đó phải tách rõ **3 điều kiện địa lý độc lập**:
     1. Vị trí Shop nằm trong vùng dự án (`distance(VinhPhu, Shop) <= 30km`).
     2. Vị trí nhận hàng của Khách nằm trong vùng hỗ trợ của hệ thống.
     3. Khoảng cách từ Shop tới Khách nằm trong bán kính nhận giao của chính Shop đó (`distance(Shop, Customer) <= shop.deliveryRadiusKm`).
   - **Minh bạch phí giao hàng & Tổng chi phí thực trả:** Đề xuất công thức phí ship rõ ràng (ví dụ mốc cơ bản `0–3km = 15.000đ + 4.000đ/km` phát sinh, miễn phí khi đạt ngưỡng đơn tối thiểu, hàng vật tư xây dựng nặng/cồng kềnh có ghi chú báo giá xe tải riêng) và bổ sung chế độ so sánh theo **Tổng chi phí = Tiền hàng + Phí ship**.
   - **Thực tế hóa dữ liệu nông thôn – thị trấn:** Thêm trường `landmark` (mốc dễ nhớ như *"Gần chợ Kế Xuyên"*, *"Ngã tư Hà Lam"*), `zalo_phone`, `preparation_minutes`.
   - **Khớp cứng thông số kỹ thuật:** Khi tìm đồ điện nước, kim khí, vật tư (`Ø27`, `Ø90`, `20W`, `220V`, `PCB40`), bộ tìm kiếm bắt buộc khớp chính xác thông số kỹ thuật, tuyệt đối không fuzzy nhầm ống `Ø21` sang `Ø27`.
   - **Tách bạch đối soát & Pháp lý:** Tách riêng trạng thái vận hành đơn (`order_status`) và trạng thái tiền (`payment_status`); lưu ý tuân thủ Luật TMĐT, cảnh báo mặt hàng hạn chế độ tuổi (`18+` đối với bia rượu) và bảo vệ dữ liệu cá nhân.

3. **Lượt 3 — Bạn D (`Muse.ai`) giải đề độc lập với góc nhìn Vận hành Tiểu thương & Đa đơn vị:**
   - **Không rào cản cho người mua:** Kiến trúc Web/PWA mở bản đồ và tìm kiếm giá ngay lập tức mà **không bắt khách mua đăng nhập**; chỉ bắt buộc đăng ký/đăng nhập nghiêm ngặt đối với **Chủ Shop Thành Viên** muốn ghim cửa hàng và đăng bảng giá.
   - **Chuẩn hóa đa đơn vị tính & quy đổi giá cơ sở:** Thiết kế `shop_products` đi kèm danh sách quy cách `shop_product_units` có hệ số `qty_in_base_unit` (ví dụ Bia Tiger: `Lon = 1`, `Lốc = 6`, `Thùng = 24`) và tính **giá quy đổi trên 1 đơn vị cơ sở** để hệ thống không bao giờ xếp nhầm *"Lốc 6 lon giá 90.000đ"* lên trước *"Thùng 24 lon giá 345.000đ"* khi lọc giá rẻ.
   - **Tối ưu thao tác cho chủ tiệm tạp hóa:** Hỗ trợ nhập nhanh sản phẩm, nhập bảng giá hàng loạt (CSV/Excel), và nút gạt 1 chạm `Còn hàng / Sắp hết / Hết hàng`.
   - **Chống đơn ảo & An toàn chuyển khoản:** Giới hạn tần suất đơn chờ theo SĐT, dùng khóa chống gửi trùng (`idempotency`), và quy định nút `"Tôi đã chuyển khoản"` chỉ đẩy trạng thái sang `waiting_verification` (`CUSTOMER_MARKED_PAID`) chờ chủ shop kiểm tra biến động số dư thực tế.

4. **Lượt 4 — Bạn C (`ChatGPT`) đối chiếu B vs D & chốt Kiến trúc Best-of-Both V3.0:**
   - **Giữ mặc định xếp hạng "Gần nhất" của Bạn B, bác bỏ điểm tổng hợp `40/30/10` của Bạn D làm mặc định:** Người dân nông thôn và thị trấn cần sự minh bạch tuyệt đối — khi tìm `"bia tiger"`, đại lý cách `0.22 km` phải hiện ngay đầu tiên kèm cự ly và giá rõ ràng; việc trộn trọng số ẩn `40% khoảng cách + 30% giá + 10% đánh giá` sẽ làm khó hiểu và dễ đẩy tổng kho xa 25km đè lên tiệm tạp hóa ngay đầu ngõ.
   - **Hợp nhất tinh hoa 3 bên:** Lấy **đa đơn vị quy đổi + tìm kiếm không cần login + thao tác tồn kho 1 chạm + chống đơn ảo** của Bạn D + **bản đồ ghim giá trực quan + tách đơn từng shop + xếp hạng gần nhất mặc định** của Bạn B + **3 vòng kiểm soát bán kính + tính tổng tiền hàng & ship + khớp cứng quy cách kỹ thuật + tách luồng đối soát VietQR** của Bạn C.

---

## Phần 2: Mindmap Kiến Trúc Tổng Thể Hệ Thống & Sơ Đồ Dữ Liệu V3.0

### 2.1. Mindmap Kiến trúc 5 Nhánh Cốt Lõi (`flowchart LR`)

```mermaid
flowchart LR
    ROOT["Bản Đồ Bán Hàng Thực Tế Vinh Phú - Bình Trung 30km (Kiến trúc V3.0)"]

    ROOT --> M1["1. Bản Đồ Thực Tế 30km Vinh Phú"]
    M1 --> M1A["Tâm chuẩn: 15.6566664, 108.4103258 (Thôn Vinh Phú, Xã Bình Trung)"]
    M1 --> M1B["Đa lớp Leaflet: Đường phố OSM + Vệ tinh Esri Hybrid rõ mái nhà"]
    M1 --> M1C["Vòng ranh giới 30km + Ghim màu 5 ngành hàng + Nhãn giá trực tiếp"]
    M1 --> M1D["Ghim nhận hàng của Khách (GPS / Kéo thả) + Mở chỉ đường Google Maps"]

    ROOT --> M2["2. Thành Viên & Bảo Mật Chủ Shop"]
    M2 --> M2A["Chính sách cứng: Chỉ Shop đăng ký thành viên mới được ghim & đăng hàng"]
    M2 --> M2B["Kiểm tra Haversine <= 30km từ tâm Vinh Phú khi Đăng ký & Cập nhật tọa độ"]
    M2 --> M2C["Xác thực SĐT/Email, mật khẩu băm scrypt, phiên Bearer Token HMAC"]
    M2 --> M2D["Hồ sơ thực địa: Mã ĐKKD, địa chỉ thôn/xã, mốc Landmark, SĐT/Zalo, VietQR"]

    ROOT --> M3["3. Schema Khai Kê Mặt Hàng Đa Đơn Vị"]
    M3 --> M3A["Thông tin gốc: SKU, Tên chuẩn, Thương hiệu, Danh mục, Từ khóa tìm kiếm"]
    M3 --> M3B["Đa quy cách unitOptions: Lon (1) - Lốc (6) - Thùng (24) & Giá quy đổi cơ sở"]
    M3 --> M3C["Giá bán lẻ + Giá sỉ tự động theo ngưỡng số lượng wholesaleMinQty"]
    M3 --> M3D["Thông số kỹ thuật cứng (Ø27, 20W, PCB40) & Nút gạt tồn kho 1 chạm"]

    ROOT --> M4["4. Tìm Kiếm & Xếp Hạng 3 Chế Độ"]
    M4 --> M4A["Người mua tìm ngay không cần đăng nhập - Chuẩn hóa Tiếng Việt bỏ dấu"]
    M4 --> M4B["Kiểm soát 3 vòng địa lý: Shop <= 30km tâm + Khách hợp lệ + Trong bán kính giao"]
    M4 --> M4C["Mặc định: Đại lý gần nhất (distanceKm ASC) hiển thị rõ cự ly & phí ship"]
    M4 --> M4D["Chế độ phụ: Giá quy đổi thấp nhất & Tổng chi phí (Tiền hàng + Phí ship)"]

    ROOT --> M5["5. Đặt Hàng & 3 Phương Thức Thanh Toán VietQR"]
    M5 --> M5A["Giỏ hàng tách đơn theo từng Shop + Công thức phí ship theo km & Freeship"]
    M5 --> M5B["PT1 - CASH_COD: Tiền mặt khi nhận hàng"]
    M5 --> M5C["PT2 - TRANSFER_ON_DELIVERY: Nhận & kiểm hàng xong mới chuyển khoản"]
    M5 --> M5D["PT3 - VIETQR_NOW: Mã QR động img.vietqr.io gắn số tiền & mã đơn VP-..."]
    M5 --> M5E["Đối soát tách biệt: UNPAID -> CUSTOMER_MARKED_PAID -> Chủ shop xác nhận PAID"]
```

### 2.2. Sơ đồ Thực thể Quan hệ Dữ liệu (`erDiagram`)

```mermaid
erDiagram
    SHOPS ||--o{ PRODUCTS : "niêm yết bảng khai kê"
    PRODUCTS ||--o{ PRODUCT_UNIT_OPTIONS : "quy đổi đa đơn vị"
    SHOPS ||--o{ ORDERS : "tiếp nhận & giao hàng"
    ORDERS ||--|{ ORDER_ITEMS : "bao gồm mặt hàng"
    PRODUCTS ||--o{ ORDER_ITEMS : "tham chiếu khi đặt"

    SHOPS {
        string id PK
        string ownerName
        string phone UK
        string email UK
        string passwordHash
        string shopName
        string businessCode
        string category
        string commune
        string address
        string landmark
        float lat
        float lng
        string openHours
        float deliveryRadiusKm
        int baseShipFee
        int shipFeePerKm
        int freeShipMinOrder
        string bankBin
        string bankShortName
        string bankAccountNo
        string bankAccountName
        boolean verifiedMember
    }

    PRODUCTS {
        string id PK
        string shopId FK
        string sku
        string name
        string keywords
        string category
        string brand
        string unit
        int price
        int wholesalePrice
        int wholesaleMinQty
        int stockQty
        boolean inStock
        string spec
        string deliveryNote
        string updatedAt
    }

    PRODUCT_UNIT_OPTIONS {
        string productId FK
        string unit
        int qtyInBaseUnit
        int price
    }

    ORDERS {
        string id PK
        string orderCode UK
        string shopId FK
        string customerName
        string customerPhone
        string customerEmail
        string customerAddress
        float customerLat
        float customerLng
        float distanceKm
        int subtotal
        int shippingFee
        int totalAmount
        string paymentMethod
        string paymentStatus
        string status
        json vietqr
        string createdAt
    }

    ORDER_ITEMS {
        string orderId FK
        string productId FK
        string productName
        string selectedUnit
        int quantity
        int unitPrice
        int lineTotal
    }
```

---

## Phần 3: Bảng Đối Chiếu Đóng Góp B (Gemini) vs D (Muse.ai) vs C (ChatGPT) & Quyết Định Chốt Của Leader A

| Hạng mục kiến trúc | Đề xuất của Bạn B (Gemini) | Đề xuất của Bạn D (Muse.ai) | Phản biện & Tổng hợp của Bạn C (ChatGPT) | Quyết định chốt thực thi của Leader A (V3.0) |
|---|---|---|---|---|
| **1. Giao diện & Trải nghiệm Bản đồ** | Mobile-first (65–70% bản đồ + Bottom Sheet), ghim giá trực tiếp trên Leaflet. | PWA nhẹ, tải nhanh trên sóng 4G nông thôn, ưu tiên thanh tìm kiếm nổi. | Kết hợp bản đồ Đường phố + Vệ tinh Hybrid để dân địa phương nhận diện mái nhà, ngã ba thôn xóm. | **Áp dụng cả 3:** Split-pane trên Desktop, Bottom-sheet trên Mobile, Leaflet OSM + Esri Satellite Hybrid + nhãn giá trên ghim. |
| **2. Quyền đăng ký & Tiếp cận người mua** | Phân vai Buyer / Seller trong bảng `users`. | **Người mua không cần đăng nhập** vẫn tìm giá và đặt hàng ngay; chỉ Chủ Shop bắt buộc tài khoản thành viên. | Đồng thuận hoàn toàn với D để xóa rào cản cho bà con mua lẻ; siết chặt xác thực phía Chủ Shop. | **Chốt theo D & C:** Khách mua tra cứu & đặt hàng tự do; **100% API đăng/sửa shop & mặt hàng bắt buộc Bearer Token thành viên**. |
| **3. Kiểm soát địa lý 30km** | Lọc khoảng cách Haversine `<= 30km` từ tâm Vinh Phú. | Kiểm tra tọa độ khi shop ghim vị trí trên bản đồ. | Tách rõ **3 vòng địa lý**: (1) Shop `<= 30km` từ Vinh Phú, (2) Tọa độ khách hợp lệ, (3) Khoảng cách giao `<= deliveryRadiusKm` của shop. | **Chốt theo C:** Chặn cứng `OUT_OF_COVERAGE_RADIUS` nếu Shop `> 30km` từ `(15.6566664, 108.4103258)` và tính `canDeliverToCustomer` theo bán kính giao từng shop. |
| **4. Bảng khai kê & Đa đơn vị tính** | Bảng `products` phẳng với `price`, `unit`, `keywords[]`. | Tách quy cách đa đơn vị (`lon=1`, `lốc=6`, `thùng=24`) kèm giá quy đổi cơ sở để tránh so giá lốc với giá thùng. | Giữ cấu trúc gọn dễ nhập nhưng bắt buộc hỗ trợ `unitOptions` và giá sỉ theo số lượng (`wholesaleMinQty`). | **Chốt Best-of-Both:** Mỗi mặt hàng có đơn vị chuẩn + mảng `unitOptions` (`Thùng 24 lon`, `Lốc 6 lon`, `Lon lẻ`) + giá sỉ tự động khi mua số lượng lớn. |
| **5. Tìm kiếm Tiếng Việt & Thông số kỹ thuật** | Chuẩn hóa bỏ dấu tiếng Việt (`bia tiger`, `ong nuoc`). | Gợi ý chip từ khóa phổ biến & từ đồng nghĩa địa phương (`cà phê`/`cafe`, `ống nhựa`/`ống nước`). | Cảnh báo **không được fuzzy sai thông số kỹ thuật cứng** (`Ø27` khác `Ø21`, `20W` khác `12W`, `PCB40`). | **Chốt theo C & D:** Chuẩn hóa NFD bỏ dấu + mở rộng từ đồng nghĩa + ưu tiên khớp chính xác token mã quy cách (`27`, `90`, `20w`, `st25`). |
| **6. Thuật toán Xếp hạng Mặc định** | **Mặc định xếp theo khoảng cách gần nhất (`distanceKm ASC`)**. | Đề xuất điểm tổng hợp `40% khoảng cách + 30% giá + 10% tồn kho + ...`. | **Bác bỏ điểm tổng hợp ẩn của D làm mặc định**; giữ mặc định `Gần nhất` của B và thêm tùy chọn `Giá thấp nhất` / `Tổng tiền hàng + ship`. | **Chốt theo B & C:** Mặc định `sort=nearest` (hiển thị rõ `0.22 km` -> `25.07 km`), hỗ trợ chuyển nhanh sang `sort=price_asc` và hiển thị rõ phí ship ước tính. |
| **7. Công thức Phí giao hàng** | Phí ship cơ bản theo shop. | Hiển thị nhãn miễn phí giao hàng gần. | Công thức minh bạch theo cự ly + ngưỡng `freeShipMinOrder` + ghi chú xe tải cho vật tư nặng (xi măng, cát, gạch). | **Chốt theo C:** Mỗi shop cấu hình `baseShipFee`, `shipFeePerKm`, `freeShipMinOrder` và `deliveryNote` theo mặt hàng; tính tự động ở cả Search & Checkout. |
| **8. Mô hình Giỏ hàng & Tách đơn** | Tách đơn độc lập theo từng cửa hàng (`1 đơn = 1 shop`). | Giỏ hàng khóa theo shop đang chọn hoặc tách đơn rõ ràng để tránh lẫn tiền VietQR giữa các shop. | Khẳng định **bắt buộc 1 đơn = 1 tài khoản VietQR của đúng chủ shop đó**, nền tảng không giữ tiền hộ trung gian. | **Chốt đồng thuận B-C-D:** Mỗi đơn hàng gắn trực tiếp 1 `shopId` và sinh mã VietQR thẳng về STK ngân hàng của chủ shop đó. |
| **9. Ba Phương thức Thanh toán** | `cod`, `transfer_after_delivery`, `vietqr`. | `CASH_COD`, `TRANSFER_ON_DELIVERY`, `VIETQR_NOW`. | Chuẩn hóa URL VietQR QuickLink (`img.vietqr.io`) tự điền `amount`, `addInfo = orderCode`, `accountName`. | **Chốt chuẩn hóa:** Hỗ trợ đủ 3 phương thức `CASH_COD`, `TRANSFER_ON_DELIVERY`, `VIETQR_NOW` với ảnh QR động `compact2` và nút sao chép nhanh STK/nội dung. |
| **10. Đối soát chuyển khoản an toàn** | Khách bấm xác nhận đã thanh toán. | Nút `"Tôi đã chuyển khoản"` chỉ chuyển sang `waiting_verification`, không tự động coi là đã thu tiền. | Tách hoàn toàn `paymentStatus` (`UNPAID` -> `CUSTOMER_MARKED_PAID` -> `PAID`) khỏi `status` giao hàng (`PENDING` -> `COMPLETED`). | **Chốt theo C & D:** Khách bấm `"Tôi đã chuyển khoản"` cập nhật `CUSTOMER_MARKED_PAID`; chỉ Chủ Shop đăng nhập mới có quyền xác nhận `PAID` sau khi nhận tiền. |
| **11. Vận hành Chủ Shop & Chống đơn ảo** | CRUD sản phẩm và quản lý đơn cơ bản. | Bật/tắt tồn kho 1 chạm, điền nhanh tài khoản demo, kiểm tra dữ liệu đầu vào SĐT Việt Nam. | Bổ sung luồng trạng thái giao hàng thực tế (`Xác nhận` -> `Đang giao` -> `Hoàn tất`) kèm vẽ tuyến giao Shop -> Khách trên bản đồ. | **Chốt đầy đủ:** Kênh Chủ Shop có ghim tọa độ trực quan trên bản đồ, CRUD bảng khai kê đa đơn vị, nút tồn kho, quản lý đơn & vẽ đường giao hàng. |
| **12. Lưu ý Pháp lý & Địa phương** | Thông tin liên hệ shop công khai. | Minh bạch giá niêm yết và thời gian cập nhật. | Hiển thị mã ĐKKD hộ kinh doanh, SĐT/Email liên hệ trực tiếp, lưu ý `18+` với đồ uống có cồn. | **Chốt theo C:** Hồ sơ shop có `businessCode` (ĐKKD), huy hiệu Thành viên xác thực, công khai SĐT/Email/Địa chỉ rõ ràng. |

---

## Phần 4: Master Prompt Triển Khai Thực Hiện Công Việc (Chuẩn Hóa V3.0)

Dưới đây là bản **Master Prompt** hoàn chỉnh (đã kết tinh toàn bộ tọa độ thực địa Quảng Nam và kiến trúc Best-of-Both V3.0 từ chuỗi hội ý `A -> B -> C` và `A -> D -> C`) để dùng triển khai, bảo trì hoặc mở rộng hệ thống:

````markdown
# MASTER PROMPT: XÂY DỰNG WEB APP BẢN ĐỒ BÁN HÀNG THỰC TẾ ĐỊA PHƯƠNG (KIẾN TRÚC V3.0)

## 1. MỤC TIÊU & PHẠM VI ĐỊA LÝ CỐ ĐỊNH
Xây dựng ứng dụng Web hoàn chỉnh (Full-stack Node.js/Express + Frontend Leaflet.js Tiếng Việt chuẩn UX Mobile-first & Desktop Split-pane) mang tên **"Bản Đồ Bán Hàng Thực Tế Vinh Phú - Bình Trung 30km"** với triết lý vận hành:
> **"Hàng thật – Shop thật – Giá thật – Vị trí thật – Giao hàng tận nơi."**

- **Tâm bản đồ cố định (Anchor Center):** Thôn Vinh Phú, Xã Bình Trung, Huyện Thăng Bình, Tỉnh Quảng Nam.
- **Tọa độ chuẩn WGS84:** `lat: 15.6566664`, `lng: 108.4103258`.
- **Bán kính phủ sóng tối đa (`maxRadiusKm`):** `30.0 km` (bao phủ Bình Trung, TT. Hà Lam, Bình Nguyên, Bình Phục, Bình Quý, Bình Minh - Thăng Bình; TP. Tam Kỳ; Phú Ninh; Đông Phú - Quế Sơn; Tiên Kỳ - Tiên Phước; Nam Phước - Duy Xuyên; TP. Hội An / Nam Vĩnh Điện).

## 2. QUY TẮC NGHIỆP VỤ BẮT BUỘC (NON-NEGOTIABLE RULES)
1. **Chính sách Thành viên Chủ Shop (`Member-Only Publishing`):**
   - Người dân/khách mua hàng truy cập bản đồ, tìm kiếm từ khóa, xem giá, xem SĐT/địa chỉ và đặt hàng **không cần đăng nhập**.
   - **CHỈ cửa hàng đã đăng ký tài khoản thành viên và đăng nhập (`Bearer Token`)** mới được phép ghim vị trí shop lên bản đồ, cập nhật hồ sơ cửa hàng và thêm/sửa/xóa mặt hàng trong `Bảng khai kê mặt hàng`. Mọi request ghi dữ liệu không có token hợp lệ phải trả về `401 Unauthorized`.
2. **Kiểm soát 3 Vòng Địa lý (3-Ring Geo Guard):**
   - **Vòng 1 (Ranh giới dự án 30km):** Khi đăng ký shop (`POST /api/auth/register`) hoặc cập nhật tọa độ shop (`PUT /api/shops/me`), bắt buộc tính khoảng cách Haversine từ `(15.6566664, 108.4103258)`. Nếu `> 30.0 km` -> từ chối với mã lỗi `400 OUT_OF_COVERAGE_RADIUS`. Không đặt tọa độ shop lấn ra ngoài đường bờ biển Quảng Nam.
   - **Vòng 2 (Tọa độ khách hàng):** Hỗ trợ khách chấm chọn vị trí nhận hàng trên bản đồ hoặc lấy GPS thực tế, hiển thị khoảng cách trực tiếp từ khách tới từng shop.
   - **Vòng 3 (Phạm vi giao hàng của từng shop):** Tính `canDeliverToCustomer = distanceKm <= shop.deliveryRadiusKm` và phí ship ước tính minh bạch theo cấu hình từng shop (`baseShipFee`, `shipFeePerKm`, `freeShipMinOrder`).
3. **Bảng Khai Kê Mặt Hàng Đa Đơn Vị & Khớp Thông Số Kỹ Thuật:**
   - Mỗi sản phẩm lưu đầy đủ: `sku`, `name`, `keywords`, `category` (`tap_hoa`, `cafe`, `dien_nuoc`, `vat_tu`, `ho_kinh_doanh`), `brand`, `unit`, mảng đa quy cách `unitOptions` (`[{ unit, price, qtyInBaseUnit }]` — ví dụ Bia Tiger có `Thùng 24 lon`, `Lốc 6 lon`, `Lon 330ml`), `price`, `wholesalePrice`, `wholesaleMinQty`, `stockQty`, `inStock`, `spec`, `deliveryNote`.
   - Bộ máy tìm kiếm phải chuẩn hóa Tiếng Việt không dấu (`normalizeVi`: `đ -> d`, NFD bỏ dấu), hỗ trợ từ đồng nghĩa địa phương (`cà phê`/`cafe`, `ống nước`/`ống nhựa pvc`), nhưng **bảo toàn khớp chính xác token thông số kỹ thuật** (`27`, `60`, `90`, `20w`, `pcb40`, `st25`).
   - Mặc định sắp xếp kết quả theo **Đại lý gần khách hàng nhất (`sort=nearest`, `distanceKm ASC`)**, đồng thời hỗ trợ sắp xếp theo **Giá thấp nhất (`sort=price_asc`)** kèm hiển thị rõ tiền hàng + phí ship ước tính.
4. **Đặt Hàng Tách Đơn Theo Shop & 3 Phương Thức Thanh Toán + Đối Soát VietQR:**
   - Mỗi đơn hàng thuộc về đúng 1 cửa hàng thành viên (`1 đơn = 1 shop`) để tiền thanh toán chuyển thẳng về tài khoản ngân hàng của chủ shop đó.
   - Bắt buộc hỗ trợ đủ 3 phương thức thanh toán:
     1. `CASH_COD`: Tiền mặt khi nhận hàng.
     2. `TRANSFER_ON_DELIVERY`: Chuyển khoản sau khi nhận và kiểm hàng tại nơi giao.
     3. `VIETQR_NOW`: Thanh toán chuyển khoản mã QR luôn ngay khi đặt — tự động sinh ảnh QR chuẩn NAPAS qua `https://img.vietqr.io/image/<bankBin>-<bankAccountNo>-compact2.png?amount=<totalAmount>&addInfo=<urlEncodedOrderCode>&accountName=<urlEncodedAccountName>`.
   - Tách rời trạng thái đơn hàng (`PENDING -> CONFIRMED -> SHIPPING -> COMPLETED / CANCELLED`) và trạng thái thanh toán (`UNPAID -> CUSTOMER_MARKED_PAID -> PAID`). Nút `"Tôi đã chuyển khoản"` của khách chỉ chuyển trạng thái sang `CUSTOMER_MARKED_PAID` để chủ shop kiểm tra sao kê và bấm xác nhận `PAID`.

## 3. ĐẶC TẢ API BACKEND (`http://localhost:3000/api`)
- `GET /api/config`: Trả về tọa độ tâm Vinh Phú, `maxRadiusKm: 30`, danh sách 5 ngành hàng, danh sách BIN ngân hàng VietQR (`970436` VCB, `970415` VietinBank, `970422` MB, `970418` BIDV, `970405` Agribank, `970407` Techcombank...), 3 phương thức thanh toán và gợi ý tài khoản demo.
- `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me`, `PUT /api/shops/me`: Đăng ký/đăng nhập chủ shop (`crypto.scryptSync` + Bearer token) & cập nhật hồ sơ/tọa độ (`<= 30km` guard).
- `GET /api/shops`, `GET /api/shops/:id`: Danh sách shop thành viên kèm khoảng cách Haversine & chi tiết bảng khai kê mặt hàng.
- `POST /api/shops/me/products`, `PUT /api/shops/me/products/:productId`, `DELETE /api/shops/me/products/:productId`: Quản trị bảng khai kê mặt hàng (yêu cầu Bearer token).
- `GET /api/search?q=&lat=&lng=&radiusKm=30&category=&sort=nearest|price_asc`: Tìm kiếm mặt hàng theo từ khóa, trả về danh sách shop khớp kèm `distanceKm`, `estimatedShipFee`, `canDeliverToCustomer`, `matchedProducts`.
- `POST /api/orders`, `GET /api/orders/:orderCode`, `POST /api/orders/:orderCode/confirm-transfer`, `GET /api/shops/me/orders`, `PATCH /api/orders/:id/status`: Đặt hàng, sinh VietQR động, khách báo đã chuyển khoản, tra cứu hành trình đơn và chủ shop xử lý giao hàng.

## 4. DỮ LIỆU KHỞI TẠO THỰC TẾ (SEED DATA)
Khởi tạo sẵn tối thiểu 15–17 cửa hàng thành viên có tọa độ thực tế từ `0.22 km` đến `26.05 km` quanh Vinh Phú - Bình Trung (Vinh Phú, Chợ Kế Xuyên, Bình Nguyên, Bình Phục, Bình Quý, TT. Hà Lam, Bình Minh, TP. Tam Kỳ, Phú Thịnh - Phú Ninh, Đông Phú - Quế Sơn, Tiên Kỳ - Tiên Phước, Nam Phước - Duy Xuyên, TP. Hội An). Bắt buộc có ít nhất 5–6 đại lý ở các cự ly khác nhau cùng bán **"Thùng Bia Tiger 24 lon 330ml"** (giá cạnh tranh `340.000đ – 355.000đ`) để kiểm chứng trực quan tính năng tìm `"bia tiger"` ra ngay đại lý gần nhất kèm giá, SĐT, email, địa chỉ.
````

---

### Checklist Nghiệm Thu 23 Điểm (Production Acceptance Checklist)

1. **[Địa lý 01]** Bản đồ mở lên lấy đúng tâm Thôn Vinh Phú, Xã Bình Trung, Huyện Thăng Bình, Quảng Nam (`15.6566664, 108.4103258`) và vẽ rõ vòng tròn ranh giới `30km`.
2. **[Địa lý 02]** Chuyển đổi mượt giữa lớp **Bản đồ Đường phố (OpenStreetMap)** và lớp **Vệ tinh Thực tế (Esri World Imagery + nhãn địa danh)** không lỗi tile, không đòi API key trả phí.
3. **[Địa lý 03]** Toàn bộ cửa hàng seed nằm trên đất liền dọc các trục giao thông thực tế của Quảng Nam (không có ghim rơi xuống Biển Đông) và có khoảng cách Haversine `<= 30.0 km`.
4. **[Địa lý 04]** Khách hàng có thể kéo thả hoặc chấm chọn vị trí nhận hàng trên bản đồ (hoặc bấm định vị GPS), khoảng cách `km` và phí ship tự động tính lại tức thì.
5. **[Bảo mật 05]** Khách vãng lai chưa đăng nhập gọi `POST/PUT/DELETE` vào `/api/shops/me*` đều bị chặn cứng với HTTP `401`.
6. **[Bảo mật 06]** Đăng ký cửa hàng mới hoặc dời ghim cửa hàng ra ngoài phạm vi `30km` từ tâm Vinh Phú (ví dụ Đà Nẵng hoặc Núi Thành >35km) bị chặn cứng với HTTP `400` (`OUT_OF_COVERAGE_RADIUS`).
7. **[Bảo mật 07]** Mật khẩu chủ shop được băm an toàn bằng `crypto.scryptSync` (không lưu plaintext), đăng nhập được bằng cả Số điện thoại hoặc Email.
8. **[Khai kê 08]** Chủ shop đăng nhập thêm mới được mặt hàng với đầy đủ trường: SKU, tên, từ khóa, danh mục, thương hiệu, đơn vị chuẩn, quy cách đa đơn vị (`unitOptions`), giá lẻ, giá sỉ, ngưỡng sỉ, tồn kho, ghi chú giao hàng.
9. **[Khai kê 09]** Mặt hàng vừa được chủ shop thêm/cập nhật/bật-tắt tồn kho xuất hiện (hoặc cập nhật giá) ngay lập tức trên bản đồ và trong kết quả tìm kiếm công khai.
10. **[Khai kê 10]** Hỗ trợ chọn đơn vị mua đa quy cách (ví dụ chọn `Thùng 24 lon`, `Lốc 6 lon`, hoặc `Lon lẻ`) và tự động áp dụng `wholesalePrice` khi số lượng đặt đạt `wholesaleMinQty`.
11. **[Tìm kiếm 11]** Gõ `"bia tiger"` hoặc `"thung bia tiger"` (có dấu hoặc không dấu) trả về ngay các đại lý bán Bia Tiger kèm khoảng cách chính xác (`0.22 km`, `1.26 km`, `8.35 km`, `11.10 km`...), giá bán, tồn kho, SĐT, Email, Địa chỉ.
12. **[Tìm kiếm 12]** Chế độ mặc định `Gần nhất` xếp đúng thứ tự `distanceKm` tăng dần; chuyển sang `Giá thấp nhất` xếp đúng từ đại lý giá thấp (`340.000đ`) tới cao (`355.000đ`).
13. **[Tìm kiếm 13]** Tìm kiếm các mặt hàng thiết yếu khác (`"cà phê"` / `"cafe"`, `"ống nhựa pvc"` / `"ống nước"`, `"dây điện"`, `"bóng đèn"`, `"xi măng"`, `"gạo"`) đều trả về đúng cửa hàng chuyên ngành gần nhất.
14. **[Tìm kiếm 14]** Tìm kiếm kèm thông số kỹ thuật (`"ống nhựa 27"`, `"20w"`, `"st25"`) ưu tiên khớp đúng mặt hàng mang quy cách đó, không trả kết quả sai kích cỡ.
15. **[Bản đồ UX 15]** Khi tìm kiếm từ khóa, bản đồ tự động làm nổi bật các shop khớp, hiển thị nhãn giá và vẽ đường nối trực quan từ vị trí khách tới các đại lý gần nhất.
16. **[Liên hệ 16]** Mỗi thẻ cửa hàng hiển thị đầy đủ huy hiệu Thành viên xác thực, SĐT bấm gọi ngay (`tel:`), Email, giờ mở cửa, địa chỉ và nút mở chỉ đường Google Maps thực tế.
17. **[Đặt hàng 17]** Giỏ hàng tính đúng `Tạm tính + Phí giao hàng theo km (hoặc 0đ nếu đạt ngưỡng Freeship) = Tổng thanh toán` khớp đồng nhất giữa Frontend và Backend.
18. **[Thanh toán 18]** Đặt hàng với phương thức `CASH_COD` (Tiền mặt khi nhận hàng) tạo mã đơn `VP-...` thành công với `paymentStatus: "UNPAID"`.
19. **[Thanh toán 19]** Đặt hàng với phương thức `TRANSFER_ON_DELIVERY` (Chuyển khoản sau khi nhận hàng) tạo đơn thành công và cung cấp sẵn thông tin tài khoản/QR của shop để quét khi nhận hàng.
20. **[Thanh toán 20]** Đặt hàng với phương thức `VIETQR_NOW` (Thanh toán chuyển khoản mã QR luôn) hiển thị ngay ảnh mã QR động hợp lệ từ `img.vietqr.io` chứa đúng BIN ngân hàng của shop, STK, tổng tiền và nội dung chuyển khoản là mã đơn `VP-...`.
21. **[Đối soát 21]** Khi khách bấm `"Tôi đã chuyển khoản"`, đơn hàng chuyển sang `CUSTOMER_MARKED_PAID` (chờ đối soát), tuyệt đối không tự động ghi nhận `PAID` nếu chủ shop chưa xác nhận.
22. **[Vận hành 22]** Trong Kênh Chủ Shop, đơn hàng mới hiển thị đầy đủ thông tin khách, tọa độ giao, tuyến đường trên bản đồ và cho phép chuyển trạng thái tuần tự `PENDING -> CONFIRMED -> SHIPPING -> COMPLETED` cùng nút xác nhận `PAID`.
23. **[Chất lượng 23]** Ứng dụng khởi chạy sạch bằng `npm start` trên cổng `3000`, giao diện đáp ứng tốt trên cả Desktop và Mobile, không phát sinh lỗi JavaScript Console hay lỗi HTTP `500`.

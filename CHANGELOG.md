# Changelog — Bản Đồ Bán Hàng Xã Thăng Điền (Siri Nono)

Mỗi phiên bản đều có Git tag và GitHub Release cùng tên.

## v4.6.2 — Sửa 4 lỗi P0 Swarm D và 2 điểm Swarm C nêu ở v4.6.1
- **Tài khoản shop**: mật khẩu tối thiểu 10 ký tự khi đăng ký và khi đổi. Sai mật khẩu 5 lần trong 15 phút khóa đăng nhập tài khoản đó 15 phút (`LOGIN_LOCKED`). Giới hạn theo IP cho đăng nhập, đăng ký và tạo đơn. Đổi mật khẩu thu hồi mọi phiên cũ (`tokenVersion`, `TOKEN_REVOKED`), thiết bị vừa đổi nhận phiên mới. Tài khoản cũ mật khẩu ngắn vẫn đăng nhập được, nên đổi trước khi chạy thật.
- **Đi chợ hộ**: chưa xác minh OTP thì tiền hàng tối đa 300.000đ (shop chỉnh được, `unverifiedMaxValue`); có OTP mới được hạn mức khách mới/khách quen. Yêu cầu gửi bằng SĐT chưa xác minh không chiếm hạn mức 2 yêu cầu đang mở của chủ số thật khi họ xác minh OTP.
- **Khiếu nại & hoàn tiền**: khách bấm "Tôi đã nhận hàng" hoặc "Báo sự cố" trên màn hình theo dõi đơn thường và đơn mua hộ (cần mã theo dõi). Khi có khiếu nại đang mở, shop không thể hoàn tất đơn. Admin xử lý tại `/admin` (Hoàn tiền + số tiền / Đã giải quyết / Từ chối, bắt buộc ghi chú), khách và shop đều nhận thông báo, có ghi nhật ký.
- **Sao lưu / khôi phục SQLite**: tự sao lưu mỗi 24 giờ khi chạy production (giữ 14 bản, kiểm tra `integrity_check`), nút "Sao lưu ngay" trong `/admin`, lệnh `npm run backup` và `npm run restore -- <file>` (dừng máy chủ trước khi khôi phục; file hỏng bị từ chối).
- **Proxy**: biến `TRUST_PROXY` để giới hạn theo IP nhận đúng IP khách khi chạy sau nginx/Cloudflare (mặc định tắt).
- **Ngân sách AI**: nếu chi phí thật vượt phần giữ trước thì AI tự ngắt ngay (`AI_BUDGET_HALTED`), chatbox chuyển sang tìm kiếm thường cho tới khi Admin kiểm tra giá và bấm Lưu. Giữ trước theo giá đắt hơn giữa giá thường và giá cache. Gemini 2.5+ gửi `thinkingBudget` cố định (0, bản Pro 128).
- **Ảnh hóa đơn**: sau khi xử lý ảnh, kiểm tra lại shop có bị Admin tạm khóa không; nếu có thì không ghi (403 `SHOP_SUSPENDED`).
- QA: 140/140 (thêm test 131–140).

## v4.6.1 — Hotfix 5 lỗi P0 Swarm C nêu ở v4.6
- **Ảnh hóa đơn**: ghi lại `quoteVersion` trước khi xử lý ảnh; sau khi Sharp xong, đọc lại đơn từ database hiện tại và trả 409 `ERRAND_CHANGED` nếu shop đã sửa báo giá hoặc đổi trạng thái.
- **Ngân sách AI**: ước lượng token theo số byte UTF-8 (chặn trên cho tiếng Việt/Trung), cộng dư 1024 token "thinking" cho Gemini. Chỉ lỗi 400/401/403/404/422 coi là không tính tiền; 429/5xx/timeout tính đủ phần giữ trước. Phần giữ trước nhớ ngày/tháng để cuộc gọi qua nửa đêm không cộng sai. Đổi model là xóa toàn bộ giá token.
- **Ghi đè dữ liệu cũ**: sau mọi lệnh chờ (AI, SMS, Sharp) máy chủ đọc lại database hiện tại rồi mới ghi, không ghi đè bằng bản cũ trong bộ nhớ.
- **Điểm thưởng**: điểm từ đơn đặt không có phiên OTP chỉ ở trạng thái "chờ" (`pendingPoints`), không dùng được kể cả khi số điện thoại xác minh sau.
- **SMS**: nút gửi SMS thử của Admin dùng chung hạn mức SMS/ngày với OTP khách. Gửi mã OTP mới thì mã cũ hết hiệu lực.
- QA: 130/130 (thêm test 126–130).

## v4.6 — Xác minh OTP, ảnh hóa đơn an toàn, ngân sách AI theo tiền
- **OTP qua SMS**: mã 6 số (crypto), hiệu lực 5 phút, dùng 1 lần, gửi lại sau 60 giây, tối đa 3 mã/giờ và 5 mã/ngày mỗi số, 10 lần/giờ mỗi IP; sai 5 lần khóa 30 phút. Mã và phiên chỉ lưu dạng HMAC. Phiên xác minh SĐT 24 giờ, gửi qua header `x-phone-token`, có đăng xuất.
- **Điểm thưởng** chỉ xem và dùng được khi đã xác minh OTP đúng số điện thoại (bỏ cách chứng minh bằng mã đơn cũ).
- **Đi chợ hộ**: hạn mức "khách quen" chỉ áp dụng khi có phiên OTP của số điện thoại đó.
- **Admin › SMS**: SpeedSMS / eSMS / Twilio, key mã hóa, giới hạn SMS/ngày, giá tin, gửi tin thử. Chưa cấu hình SMS: production khóa OTP (mua hàng vẫn bình thường); development/test hiện mã trên màn hình.
- **Ảnh hóa đơn**: giải mã thật bằng Sharp, xoay theo EXIF, giới hạn 20 MP, thu nhỏ tối đa 2048 px, nén lại JPEG, xóa EXIF/GPS và dữ liệu thừa; tối đa 5 MB; xử lý tối đa 2 ảnh cùng lúc; kiểm tra lại báo giá sau khi xử lý ảnh.
- **Ngân sách AI theo tiền**: Admin nhập giá token (USD/1 triệu token) và ngân sách ngày/tháng; giữ trước chi phí tối đa trước khi gọi, trừ theo token thực tế (nano-USD), lỗi 5xx/timeout tính đủ phần giữ trước, 4xx không tính; cảnh báo 50/80/100% vào nhật ký; nút "Kiểm tra kết nối" dùng chung ngân sách; sổ chi phí `ai_usage_ledger`.
- Bỏ khóa mã hóa mặc định cố định của AI; dọn hàng đợi thông báo mỗi request; phí nền tảng trên trang chủ lấy từ cấu hình.
- QA: 125/125.

## v4.5.3 — Ảnh JPEG điện thoại, khóa idempotency ngẫu nhiên, AI không ghi số tiền voucher
## v4.5.2 — Bảo vệ mã theo dõi/idempotency, kiểm tra cấu trúc ảnh, AI không tự ghi giá
## v4.5.1 — Sửa 6 lỗi P0 Swarm: trần báo giá, ảnh hóa đơn, tiền từng món, thông báo, kiểm tra giá AI, lưu quota
## v4.5 — Trang chủ, 3 ngôn ngữ (VI/EN/中文), chatbox AI, Đi chợ hộ
## v4.4.1 — Vá ví điểm, điểm chỉ cộng khi đơn hoàn tất và đã thanh toán
## v4.4 — SQLite, lộ trình đường bộ OSRM, ghi chú món, voucher, tích điểm, đổi thưởng, nhập hộ kinh doanh
## v4.3.1 – v4.3.3 — Cứng hóa thông báo, thanh toán, trạng thái đơn, quyền riêng tư, môi trường production
## v4.3 — Đơn giá, phí ship do shop quyết định, SĐT/Zalo, bảo hành/đổi trả, thông báo đơn kiểu Shopee
## v4.2.1 — Cứng hóa production, QA 35/35
## v4.2 — Đổi tên Xã Thăng Điền (TP. Đà Nẵng), thương hiệu Siri Nono, bản đồ 2D/Vệ tinh/3D
## v4.1.2 — Bảo mật mã theo dõi, khóa shop bị đình chỉ, duyệt đổi ngân hàng
## v4.1.1 — Chống đặt trùng, kiểm tồn kho, máy trạng thái đơn, VietQR
## v4.1 — Bản đồ, tìm kiếm, bán kính 50 km, đặt hàng, Admin

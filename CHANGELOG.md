# Changelog — Bản Đồ Bán Hàng Xã Thăng Điền (Siri Nono)

Mỗi phiên bản đều có Git tag và GitHub Release cùng tên.

## V4.9.8

- Trợ lý AI có thêm nhà cung cấp: OpenRouter, Groq và **Tùy chỉnh (API tương thích OpenAI)**. Loại Tùy chỉnh có ô Base URL (ví dụ `https://api.xingchiapi.com/v1`). Hệ thống tự thêm `/chat/completions` và bắt buộc phải nhập Model.
- Base URL chỉ nhận https trên tên miền công khai: không nhận http, địa chỉ IP, localhost, cổng riêng hay user:pass. API key không đi theo chuyển hướng (redirect). Đổi Base URL thì key cũ và giá token bị xóa, phải nhập lại.
- Test 201 bao các trường hợp trên.

## V4.9.7

Lỗi tìm ra khi chạy thử V4.9.6 bằng trình duyệt Chrome thật với dịch vụ thông báo thật của Google (không phải bản giả lập).

- Bật thông báo bị từ chối trên Chrome bản thử nghiệm: các bản Chrome không phải bản chính thức (Beta, Dev, Canary, Chrome for Testing) nhận địa chỉ thông báo trên máy chủ `jmt17.google.com`, trong khi danh sách máy chủ được phép chỉ có `fcm.googleapis.com`. Chủ shop dùng các bản này bấm "Bật thông báo trên máy này" thì nhận lỗi "Đăng ký thông báo không hợp lệ". Đã thêm đúng một tên máy chủ này (không mở cho mọi `*.google.com`), có test cho cả chiều được phép và chiều bị từ chối.
- Đính chính: bản ghi chú đầu tiên của V4.9.7 viết rằng "Chrome hiện cấp địa chỉ này", là sai. Theo mã nguồn Chromium (`components/push_messaging/push_messaging_utils.cc`), Chrome bản chính thức trên điện thoại và máy tính của người dùng vẫn dùng `fcm.googleapis.com`, nên V4.9.6 không bị lỗi này với Chrome bản chính thức. Máy dùng để thử chạy Chrome for Testing 156.
- Sau khi sửa, thử lại trên Chrome for Testing (máy tính Linux): bật thông báo, gửi thử, đơn giả lúc đã đóng trang, bấm thông báo mở đúng trang đơn hàng của shop đều đạt. Thông báo chỉ ghi "Cửa hàng có đơn mới", không có thông tin khách. Bật "hiện chi tiết" thì thông báo có mã đơn, tổng tiền, hình thức thanh toán. Đăng xuất thì trình duyệt hủy đăng ký và đơn sau đó không còn thông báo.
- Chưa thử: Chrome bản chính thức, Chrome Android và Safari iPhone thật.

## V4.9.6

Sửa các điểm nhỏ B và C nêu khi duyệt V4.9.5 (B và C đều đã duyệt V4.9.5 cho thử điện thoại thật với đơn giả).

- **Ghi IndexedDB không thể tới muộn (C)**: lần ghi mã máy quá 1,5 giây bị hủy hẳn (abort), bước đang giữ khóa chờ lần ghi xong hoặc bị hủy rồi mới nhả khóa. Hàng đợi ghi có bắt lỗi (B).
- **Máy chủ đã quên máy này (C)**: cùng shop đăng nhập lại hoặc tải trạng thái, nếu máy chủ không còn đăng ký của trình duyệt (đổi mật khẩu, Admin gỡ, đổi khóa VAPID) thì trình duyệt hủy luôn đăng ký và mã máy.
- **Khóa giữa các tab (B)**: chỉ dùng Web Locks trên trang an toàn (HTTPS/localhost).
- **Hẹn giờ (B, C)**: hẹn giờ chờ IndexedDB ở trang và service worker được xóa khi xong.
- **Đăng nhập/đăng ký (B)**: kiểm chủ sở hữu trình duyệt sau khi đã gán shop mới.

## V4.9.5

Sửa góp ý của C cho V4.9.4 (2 P1, 1 P2). C duyệt V4.9.4 cho thử điện thoại thật với đơn giả; các điểm dưới đây C yêu cầu xử lý trước khi mở rộng thương mại.

- **Ghi IndexedDB theo đúng thứ tự (C, P1)**: các lần ghi mã máy nối nhau, lần ghi cũ chạy chậm không thể ghi đè chủ sở hữu mới. Thời gian chờ 1,5 giây chỉ giới hạn việc đợi, không đổi thứ tự.
- **Kiểm lại khi tới lượt (C, P1)**: bước đã xếp hàng chạy khi bối cảnh đã đổi thì không làm gì. Đăng xuất không hủy đăng ký nếu trình duyệt đã thuộc shop khác. Bước đổi shop chỉ hủy khi tab vẫn là shop đó. "Tắt trên máy này" bỏ qua nếu phiên đã đổi.
- **Link Đi chợ hộ (B, C, P2)**: dùng lại lần tải danh sách của tab Đi chợ hộ, không tải 2 lần.

## V4.9.4

Sửa góp ý của C (1 P0, 3 P1, 2 P2) và B (2 P2) cho V4.9.3. B duyệt V4.9.3; C duyệt có điều kiện. Cả hai đồng ý thử trên điện thoại thật với 1 shop thử và đơn giả.

- **Xóa dữ liệu shop khỏi trang khi đổi phiên (C, P0)**: đăng xuất, tab khác đổi shop, hoặc đăng nhập shop khác thì danh sách đơn, sản phẩm, voucher, Đi chợ hộ, danh sách máy nhận thông báo bị xóa khỏi trang ngay, không chờ dữ liệu mới.
- **Khóa chung giữa các tab (C, P1)**: bật/tắt/đăng xuất/đổi shop dùng Web Locks (`navigator.locks`, khóa `siri-push`), các tab của cùng trình duyệt chạy lần lượt.
- **Đăng ký về muộn khi phiên đã đổi (C, P1; B, P2)**: hủy đăng ký trong trình duyệt trước, rồi mới báo máy chủ (keepalive, tối đa 4 giây).
- **Thông báo đang hiện trên màn hình (C, P1)**: đăng xuất, tắt hoặc đổi shop thì đóng các thông báo đang hiện, vì chúng có thể có mã đơn.
- **Nhỏ**: đăng ký tạo bằng khóa VAPID cũ được tính là mất đăng ký (C); IndexedDB chậm quá 1,5 giây thì service worker hiện chữ chung (C); "đã mất đăng ký" và nút "Tắt trên máy này" chỉ hiện khi máy còn trên máy chủ hoặc trình duyệt còn đăng ký (B).
- **B15** kiểm thêm: đăng xuất xóa danh sách đơn và danh sách máy khỏi trang, đóng thông báo đang hiện. Mutation bỏ bước xóa thì B15 lỗi.
- **Chưa làm**: link Đi chợ hộ trong thông báo tải danh sách 2 lần (B, P2, chỉ thừa một yêu cầu).

## V4.9.3

Sửa các điểm C nêu ở V4.9.2 (1 P0, 4 P1, 3 P2). Phía trình duyệt vẫn chỉ kiểm bằng Chromium tự động, Web Push thật vẫn tắt.

- **Câu trả lời của phiên cũ không hiện cho phiên mới (C, P0)**: mọi yêu cầu của chủ shop ghi lại phiên lúc gửi; câu trả lời về khi phiên đã đổi (đăng xuất, tab khác đổi shop) bị bỏ, không ghi vào danh sách đơn, sản phẩm, khuyến mãi, Đi chợ hộ hay khung thông báo, không hiện lỗi.
- **Bật, tắt, đăng xuất, đổi shop chạy lần lượt (C, P1)**: bước cũ không hủy được đăng ký mới. Bật thông báo chỉ dùng lại địa chỉ của đúng shop đó với đúng khóa máy chủ; địa chỉ khác phải hủy được thì mới tạo địa chỉ mới.
- **Đăng ký xong mà phiên đã đổi (C, P1)**: không ghi máy này cho shop cũ; máy chủ gỡ máy đó và trình duyệt hủy địa chỉ vừa tạo.
- **Service worker kiểm máy nhận (C, P1)**: mỗi thông báo mang mã máy đăng ký; trang ghi mã máy hiện tại vào IndexedDB khi bật và xóa khi tắt/đăng xuất. Thông báo viết cho máy khác chỉ hiện "Cửa hàng có thông báo mới" và mở `/?merchant=1`, không có mã đơn hay tổng tiền.
- **Trạng thái "đang nhận" đối chiếu trình duyệt (C, P1)**: máy chủ còn máy này nhưng trình duyệt đã mất đăng ký thì báo "đã mất đăng ký" và hiện nút bật lại.
- **Theo B (V4.9.2)**: đăng xuất hủy đăng ký trong trình duyệt trước, rồi mới báo máy chủ (có `keepalive`); "Máy này đang nhận" chỉ hiện khi trình duyệt vẫn cho phép thông báo; nút "Tắt trên máy này" khóa trong lúc gửi; link Đi chợ hộ trong thông báo tô viền đúng yêu cầu, yêu cầu của shop khác thì báo không thuộc cửa hàng.
- **Nhỏ (C)**: manifest có `id`; nút gửi thử báo "Đã đưa thông báo thử vào hàng chờ"; bấm thông báo mở trang của shop, không chọn nhầm tab `/admin`.
- **Test 200 và B15** kiểm thêm các điểm trên (câu trả lời trễ của phiên cũ, mã máy trong IndexedDB, service worker với máy khác và tab Admin). Mutation: bỏ kiểm phiên hoặc bỏ kiểm mã máy thì test lỗi.

## V4.9.2

Chủ shop tự bật thông báo đơn mới trên điện thoại (Web Push) trong Kênh Chủ Shop > Hồ sơ. B và C đã duyệt V4.9.1 và cho làm bản này. Phía trình duyệt mới kiểm bằng Chromium tự động; chưa thử trên Chrome Android, Safari iPhone thật và chưa gửi qua dịch vụ thông báo thật.

- **Service worker `/sw.js`**: chỉ hiện thông báo và mở trang khi bấm vào. Không lưu đệm trang, giá hay đơn hàng. Máy chủ trả kèm `Cache-Control: no-cache` để luôn dùng bản mới.
- **Manifest** `/manifest.webmanifest` với biểu tượng 192/512 và biểu tượng cho iPhone, để thêm vào màn hình chính.
- **Khung "Thông báo đơn mới trên điện thoại"** trong Kênh Chủ Shop > Hồ sơ:
  - Bật / tắt trên máy này, danh sách máy (tối đa 5), gửi thử từng máy, gỡ từng máy.
  - Chọn có hiện mã đơn và tổng tiền trên màn hình khóa (mặc định không).
  - Hướng dẫn riêng khi mở trong Zalo / Facebook (mở bằng trình duyệt), iPhone chưa thêm vào màn hình chính, trình duyệt không hỗ trợ, trang không phải https, hoặc đã chặn thông báo.
- **Một trình duyệt thuộc một shop (C)**:
  - Đăng xuất: máy chủ gỡ máy này rồi trình duyệt hủy địa chỉ nhận thông báo. Mất mạng thì địa chỉ vẫn bị hủy, máy chủ tự gỡ khi dịch vụ thông báo báo không còn.
  - Đăng nhập shop khác trên cùng trình duyệt: hủy địa chỉ cũ, lần bật sau tạo địa chỉ mới. Thông báo đã gửi cho shop cũ không tới được người dùng shop mới.
  - Nhiều tab: tab khác đăng xuất hoặc đổi shop thì tab này theo, không giữ phiên cũ.
- **Bấm vào thông báo**: chỉ mở các trang của Kênh Chủ Shop (`/?merchant=1`, `/?merchantOrder=…`, `/?merchantErrand=…`); link khác bị thay bằng `/?merchant=1`. Trang không tin link: chưa đăng nhập thì mời đăng nhập rồi mới mở; đơn chỉ được tìm trong danh sách đơn của shop đang đăng nhập, không có thì báo "không thuộc cửa hàng". Link được xóa khỏi thanh địa chỉ.
- **Góp ý nhỏ của B**: kiểm cặp khóa VAPID so theo byte (trước đây đổi sang chuỗi có thể làm hai khóa khác nhau bị coi là một); khóa VAPID hỏng hiện ở mục "Việc cần xử lý" của `/admin`.
- **Chưa làm (B, C đồng ý để sau chạy thử)**: ràng buộc UNIQUE trong SQLite cho `endpointHash` / `dedupeKey`.
- **Test 200** (máy chủ) và **B15** (trình duyệt, màn hình điện thoại) kiểm các điểm trên. `package-lock.json` sửa lại số phiên bản (trước đây vẫn ghi 4.8.9).

## V4.9.1

Sửa các điểm B và C nêu ở V4.9.0 (Web Push, phần máy chủ). Nút bật trên Kênh Chủ Shop, hướng dẫn iPhone và thử trên điện thoại thật chuyển sang V4.9.2. Vẫn chỉ kiểm bằng dịch vụ thông báo giả lập.

- **Đủ 5 máy không lấy được máy của shop khác (B, C)**: kiểm mọi điều kiện trước khi sửa dữ liệu. Shop đã đủ 5 máy đăng ký trùng trình duyệt của shop khác thì bị từ chối và shop kia giữ nguyên máy.
- **Máy đăng ký trước khi đổi khóa VAPID hoặc đổi mật khẩu không còn chiếm chỗ (B)**: được dọn khi shop đăng ký máy mới.
- **Khóa trình duyệt phải là điểm thật trên đường cong P-256 (B)**. Mã hóa bị từ chối thì tin dừng hẳn, ghi "chưa gửi", không còn ghi "có thể đã tới".
- **Phiên bản đăng ký (C)**: đăng ký lại cùng trình duyệt với khóa mới thì tin đang chờ của lần đăng ký cũ bị hủy (`DEVICE_RENEWED`). Dịch vụ thông báo trả 404/410 cho lần gửi cũ không xóa đăng ký mới.
- **Hiện chi tiết trên màn hình khóa theo lựa chọn lúc gửi (C)**: hàng chờ chỉ lưu nội dung "Cửa hàng có đơn mới". Mã đơn, tổng tiền được thêm lúc gửi, chỉ khi shop còn bật hiện chi tiết.
- **Kiểm ngay trước mỗi lần gửi (C)**: công tắc tắt, khóa VAPID và hạn 24 giờ. Còn dưới 30 giây thì tin hết hạn, không gửi với thời hạn tối thiểu 60 giây như trước.
- **Khóa VAPID (B, C)**: khóa riêng không khớp khóa công khai thì Web Push tắt, `/admin` báo rõ.
- **Nhỏ**: gửi thử phải chọn một máy, có ghi nhật ký `WEBPUSH_TEST` (B, C); chặn địa chỉ IPv6 dạng `::a.b.c.d` (B); `/admin` ghi "Dịch vụ thông báo đã nhận" thay cho "Đã gửi" (C).
- **Chưa làm**: ràng buộc UNIQUE trong SQLite cho `endpointHash` / `dedupeKey` (C). Cách ghi hiện tại thêm dòng mới trước khi xóa dòng cũ trong cùng giao dịch, nên ràng buộc này sẽ làm hỏng việc chuyển máy giữa hai shop. Mã ứng dụng đã bảo đảm không trùng, Test 198 có kiểm.
- **Test 199** kiểm các điểm trên.

## V4.9.0

Thông báo đơn mới trên trình duyệt (Web Push) cho chủ shop, phần máy chủ và Admin. Thiết kế theo góp ý của B và C. Nút bật trên Kênh Chủ Shop, hướng dẫn iPhone và thử trên điện thoại thật nằm ở V4.9.1. Mới kiểm bằng dịch vụ thông báo giả lập.

- **Bật bằng khóa VAPID**: `WEBPUSH_VAPID_PUBLIC`, `WEBPUSH_VAPID_PRIVATE`, `WEBPUSH_SUBJECT` (tạo bằng `npm run vapid-keys`, không đưa vào git). Thiếu khóa thì tắt. `WEBPUSH_PILOT_SHOPS` trống thì không shop nào dùng được, `*` mở cho mọi shop đã duyệt; `WEBPUSH_ENABLED=0` tắt nhanh.
- **Mỗi shop tối đa 5 máy**. Một trình duyệt chỉ thuộc một shop: shop khác bật trên cùng máy thì shop cũ mất máy đó, tin đang chờ của shop cũ không gửi tới máy này nữa.
- **Mất hiệu lực khi**: đổi mật khẩu, shop bị tạm ngưng/từ chối, Admin gỡ, đổi khóa VAPID, khôi phục dữ liệu, dịch vụ thông báo báo máy không còn (404/410).
- **Chống lợi dụng máy chủ**: chỉ gửi tới máy chủ thông báo của Google, Apple, Mozilla, Microsoft qua HTTPS cổng 443; không chấp nhận địa chỉ IP, cổng khác, tên đăng nhập trong địa chỉ; kiểm địa chỉ IP thật ngay lúc kết nối (từ chối mạng nội bộ); không đi theo chuyển hướng. Khóa `p256dh` phải đúng 65 byte, `auth` đúng 16 byte.
- **Màn hình khóa**: mặc định chỉ hiện "Cửa hàng có đơn mới". Shop tự chọn hiện mã đơn, tổng tiền, hình thức thanh toán. Không bao giờ có tên, số điện thoại, địa chỉ khách. Liên kết khi bấm là đường dẫn nội bộ, không chứa mã đăng nhập.
- **Gửi**: dùng chung hàng chờ với Telegram/Zalo, mỗi máy một dòng. Không tham gia tự chuyển kênh. 429/500/503 thử lại (theo `Retry-After`); hết thời gian chờ, 502/504, máy chủ tắt giữa lúc gửi thì ghi "có thể đã tới" và không gửi lại; 400/403/413 dừng.
- **Không lộ dữ liệu**: địa chỉ đăng ký và khóa của trình duyệt không trả về trong API, `/admin` hay nhật ký.
- **API cho V4.9.1**: `GET/POST /api/shops/me/webpush`, `POST /api/shops/me/webpush/remove`, `PUT /api/shops/me/webpush/settings`, `POST /api/shops/me/webpush/test`.
- **`/admin`**: mục Web Push (số máy, đã gửi, đang chờ, lỗi 24 giờ, gỡ mọi máy của một shop); hộp thư Admin báo khi gửi lỗi hoặc chờ quá 10 phút.
- **Test 198** kiểm các trường hợp trên.

## V4.8.9

Sửa 2 điểm B và C nêu ở V4.8.8. Vẫn chỉ kiểm bằng bot giả lập.

- **Tin đang gửi dở không chuyển sang ứng dụng kia (B, C)**: máy chủ chạy lại khi tin còn dấu "đang gửi" mà kênh chính đang lỗi, tạm dừng, hết hạn mức hoặc vừa đổi bot thì tin không chuyển sang Telegram/Zalo; hết thời gian giữ chỗ thì thành "có thể đã tới" như V4.8.8.
- **Bot chưa xác nhận lại thì không đọc tin (C)**: chế độ hỏi tin định kỳ (polling) cũng chờ bot được nhà cung cấp xác nhận trong 20 phút, giống webhook và cấp mã liên kết.
- **Nhỏ (B)**: mã tin nhắn rỗng tính là "có thể đã tới"; trạng thái bot luôn có `verifiedAt`.
- **Test 197** thêm: tin đang gửi dở khi Zalo tạm dừng, polling khi bot quá hạn xác nhận. Đã thử bỏ từng chỗ sửa thì test báo lỗi.

## V4.8.8

Sửa các điểm B và C nêu ở V4.8.7. Vẫn chỉ kiểm bằng bot giả lập, chưa gửi tin thật.

- **Số tin khi mở lại Zalo (B, C)**: chỉ nhận số nguyên không âm (số, hoặc chuỗi chỉ gồm chữ số). Ô trống, khoảng trắng, chữ, số âm, số lẻ, mảng, `true` đều bị từ chối (400). `/admin` gửi đúng chuỗi Admin nhập, không tự đổi ô trống thành 0.
- **HTTP 502/504 (C)**: cổng trung gian lỗi có thể đã chuyển tin tới nhà cung cấp, nên ghi "có thể đã tới", không gửi lại. 500/503 vẫn thử lại.
- **Máy chủ dừng giữa lúc gửi (C)**: tin được đánh dấu "đang gửi" trước khi gọi nhà cung cấp. Máy chủ dừng rồi chạy lại mà dấu đó còn, hết thời gian giữ chỗ thì tin thành "có thể đã tới" (`UNSURE 0 RESTART`), không gửi lại, không chuyển sang ứng dụng kia.
- **Cấp mã liên kết (C)**: không cấp mã khi bot chưa được nhà cung cấp xác nhận trong 20 phút (cùng điều kiện với webhook), tránh shop gửi mã vào lúc webhook đang từ chối tin.
- **`getWebhookInfo` (B)**: câu trả lời không có trường `url` không bị coi là "webhook đã bị xóa"; cần đối chiếu với bot thật.
- **Nhỏ (B)**: đổi bot không chuyển được thì đếm vào số lỗi thay vì số hủy; trạng thái webhook luôn có `botId`.
- **Test 197** thêm: các giá trị nhập sai khi mở lại, 502 và 503, máy chủ dừng giữa lúc gửi, cấp mã khi bot quá hạn xác nhận.

## V4.8.7

Sửa các lỗi B, C, D nêu ở V4.8.6 cho thông báo Zalo/Telegram. Vẫn chỉ kiểm bằng bot giả lập, chưa gửi tin thật.

**Tin có thể đã tới: không gửi lại (sửa sai lệch giữa code và ghi chú V4.8.6)**
- Không trả lời kịp, mất kết nối giữa chừng, HTTP 200 không nói rõ được/không được, hoặc nhận tin mà không trả mã tin nhắn (cả Zalo và Telegram): ghi "có thể đã tới", không gửi lại, không chuyển sang ứng dụng kia, Admin không đưa lại hàng chờ. Shop vẫn thấy đơn trong Kênh Chủ Shop.
- Chỉ lỗi chắc chắn chưa gửi đi (từ chối kết nối, không tìm thấy máy chủ, HTTP 5xx, `ok: false`) mới được thử lại.
- Zalo trả `error_code: 200` kèm `ok: false` không còn bị tính là đã gửi.

**Webhook**
- Kết quả `setWebhook` của Zalo được chấp nhận khi `verification.ok` là `true` hoặc `verification.outcome` là `webhook.ok` (đúng mẫu trong tài liệu Zalo); `ok: false` hoặc outcome khác thì từ chối, Admin thấy outcome và gợi ý của Zalo.
- Webhook đã đăng ký được hỏi lại 30 phút một lần (`getWebhookInfo`). Bị đổi hoặc xóa bên ngoài thì đăng ký lại ngay, `/admin` đếm số lần; không hỏi được thì giữ nguyên và hỏi lại sau 1 phút.
- Webhook chỉ tính là sẵn sàng cho đúng bot đã đăng ký nó.
- Webhook từ chối tin khi bot chưa được nhà cung cấp xác nhận trong 20 phút (lỗi tạm thời không còn kéo dài hạn xác nhận). Gọi webhook sai khóa bí mật có giới hạn tần suất riêng.
- `/admin` có nút "Kiểm tra lại bot và webhook" (ghi nhật ký `*_RECHECK`) và hiện lần kiểm webhook gần nhất.

**Bot, hạn mức, đổi bot**
- Telegram trả mã lỗi 401/404 trong nội dung (không chỉ mã HTTP) cũng dừng kênh. Dừng kênh xong không hỏi `getMe` thêm lần nữa.
- Mở lại Zalo sau khôi phục dữ liệu: Admin phải nhập số tin đã dùng trong tháng (xem trong Zalo Bot Manager); khi tạm dừng vì hạn mức thì có thể sửa số này. Ghi nhật ký số cũ → số mới.
- Đổi bot: tin đang chờ chỉ bị hủy khi đã chuyển được sang ứng dụng kia; không chuyển được thì giữ là "lỗi" (`BOT_CHANGED`) để Admin thấy.
- Kết quả hỏi tin (`getUpdates`) của bot cũ không còn làm tính lỗi cho bot mới; Telegram yêu cầu chờ lâu được tôn trọng tới 24 giờ.
- Hộp thư Admin bỏ qua kênh máy chủ không dùng (khôi phục dữ liệu không còn báo "Zalo tạm dừng" khi Zalo chưa bật).

**Kiểm thử**: thêm test 197 (gửi không chắc chắn, mẫu `setWebhook` chính thức, hỏi lại webhook, hạn xác nhận bot, nhập số tin khi mở lại, đổi bot không có ứng dụng dự phòng). Test 189 dùng lỗi "từ chối kết nối" cho trường hợp thử lại.

**Chưa làm**: phân biệt 429 quá tải chung với hết hạn mức tháng của Zalo (cần phản hồi thật); ràng buộc duy nhất ở mức database; chạy nhiều máy chủ.

## V4.8.6

Sửa các lỗi B, C, D nêu ở V4.8.5 cho thông báo Zalo/Telegram. Vẫn chỉ kiểm bằng bot giả lập, chưa gửi tin thật.

**Kết quả gửi Zalo**
- Chỉ tính là đã gửi khi Zalo trả HTTP 200, `ok: true` và có mã tin nhắn. HTTP 200 kèm `ok: false` mà không có mã lỗi thì thử lại, không còn bị tính là đã gửi.
- Zalo nhận tin nhưng không trả mã tin nhắn, hoặc không trả lời kịp: ghi "có thể đã tới". Tin này không gửi lại, không chuyển sang Telegram, Admin không đưa lại vào hàng chờ được; `/admin` ghi rõ "(có thể đã tới, không gửi lại)".
- Lỗi hiện ở Admin dùng mã lỗi trong nội dung trả về của Zalo (ví dụ 401 nằm trong HTTP 200).

**Bot và webhook**
- Kiểm tra lại bot mỗi 10 phút: chỉ dừng kênh khi Zalo/Telegram báo token sai hoặc không có bot (401/404), hoặc token đã thuộc bot khác. Bảo trì, lỗi mạng, 403/429/503 giữ nguyên bot và hỏi lại sau 1 phút.
- `setWebhook` của Zalo phải có `result.verification.ok = true`. Thiếu kết quả hoặc thất bại thì kênh chưa sẵn sàng; Admin thấy `outcome` và `hint` Zalo trả về (ví dụ `webhook.http.403`).
- Kênh chưa sẵn sàng (bot chưa xác nhận, webhook lỗi) không được chọn làm kênh chính cho đơn mới; tin đang chờ ở kênh đó chuyển sang ứng dụng kia. Tin thử cũng bị từ chối khi kênh chưa sẵn sàng.
- Webhook kiểm mã bí mật trước giới hạn tần suất (yêu cầu sai mã không chiếm phần của Zalo), và chỉ xử lý khi bot đã được xác nhận trong 20 phút gần nhất.
- Đổi sang bot khác: tin đang chờ của bot cũ chuyển sang ứng dụng kia (trước đây bị hủy).
- `ZALO_BOT_LINK` chỉ hiện cho shop khi có khai `ZALO_BOT_USERNAME` (máy chủ đã đối chiếu tên này với `getMe`). Người khai phải mở link một lần để thấy đúng tên bot.

**Chuyển sang ứng dụng dự phòng**
- Mỗi tin ghi lại liên kết của shop trên ứng dụng kia tại lúc có đơn. Shop liên kết lại sang chat khác sau đó thì tin không chuyển sang chat mới.
- Tin cùng đơn đã kết thúc (lỗi, hủy) ở ứng dụng kia thì không coi là đã chuyển; dòng gốc giữ trạng thái lỗi để Admin thấy.
- Tin đã chuyển sang ứng dụng kia được đánh dấu và không bị Admin "gửi lại" ở ứng dụng gốc.

**Hạn mức tháng Zalo**
- Mỗi lần gọi `sendMessage` được đếm ngay trước khi gọi (cả lần lỗi và hết giờ chờ, vì tài liệu Zalo tính mọi lần gọi). Kiểm hạn mức và đếm cùng một bước, nên hai tin gửi cùng lúc không thể cùng lấy tin cuối của tháng.
- Khôi phục dữ liệu giữ bộ đếm tháng trong bản sao lưu và tạm dừng Zalo với lý do "sau khi khôi phục dữ liệu"; Admin kiểm số tin đã dùng với Zalo rồi bấm "Mở lại kênh".

**Khác**
- Polling: Zalo trả 404 cũng dừng kênh. Lỗi polling liên tiếp thì chờ 5 giây, gấp đôi dần tới 10 phút (Telegram 429 chờ đúng `retry_after`). Kết quả polling về sau khi bot đã đổi thì bỏ qua.
- Giới hạn tin thử mỗi ngày tính theo ngày giờ Việt Nam (UTC+7).
- Báo "nhập sai mã quá nhiều lần" chỉ được ghi là đã báo khi tin đó thật sự được gửi.
- Tin Zalo của người dùng không có trường `is_bot` vẫn liên kết được (chỉ bỏ qua tin có `is_bot: true`).
- Test 192 (từng lỗi một lần trên GitHub ở V4.8.4) giờ in chi tiết từng điều kiện khi lỗi, để tìm nguyên nhân nếu lặp lại. Chạy lại nhiều lần trên máy vẫn chưa tái hiện.

**Kiểm thử**: 196 test máy chủ (thêm test 196 cho các sửa trên), 14 test trình duyệt.

**Chưa làm**: gửi tin Zalo/Telegram thật; chạy nhiều máy chủ; Zalo OA/ZNS; ràng buộc duy nhất ở mức database cho (kênh, shop) và `dedupeKey`; đổi tên bảng `telegram_links`/`telegram_outbox`; lưu giới hạn trả lời/tin thử vào database (vẫn mất khi khởi động lại); kiểm lại webhook định kỳ khi webhook bị đổi từ bên ngoài; kiểu dữ liệu `timeout` của `getUpdates` và cách Zalo đếm tin lỗi cần xác nhận khi thử bot thật.

## V4.8.5

Thêm kênh **Zalo** (Zalo Bot Platform, chưa phải Zalo OA/ZNS) để báo đơn mới cho chủ shop, và sửa các điểm B, C, D nêu ở V4.8.4. Zalo và Telegram đều mới kiểm bằng bot giả lập; chưa gửi tin thật.

**Zalo**
- Kênh Chủ Shop > Hồ sơ có khung "Thông báo đơn mới qua Zalo": lấy mã (dùng một lần, 10 phút), gửi mã cho bot Zalo của hệ thống. Khung hiện tên bot do Zalo xác nhận để shop đối chiếu. Mã của Telegram không dùng được cho Zalo và ngược lại.
- Chỉ nhận tin nhắn chữ từ người thật trong chat riêng; bỏ qua nhóm, bot, sticker/ảnh. Tin lặp lại (cùng `message_id`) bị bỏ qua. Mọi mã chat/bot/tin nhắn lưu dạng chuỗi.
- Bot Zalo không trả lời người lạ (mỗi tin trả lời đều trừ vào hạn mức tháng); chỉ trả lời khi liên kết thành công, `/stop`, hoặc báo mã sai (tối đa 1 lần/phút mỗi chat, 30 lần/giờ cả bot).
- Hạn mức tháng: máy chủ tự đếm mọi tin đã gửi. Khai `ZALO_MONTHLY_LIMIT` thì tới 80% sẽ tắt tin thử và câu trả lời của bot, tới 100% thì ngừng gửi qua Zalo. Zalo báo hết hạn mức (429) thì kênh tạm dừng tới khi Admin bấm "Mở lại kênh". Máy chủ không tự đoán ngày Zalo mở lại hạn mức.
- Lỗi Zalo: 401/404 dừng kênh và báo Admin; 410/422 tắt liên kết của shop; 423 (nội dung bị chặn) gửi lại một lần bản rút gọn không có tên shop; 503 và lỗi mạng thử lại; 408 khi hỏi tin mới là bình thường.
- Webhook `/api/zalo/webhook`: cần https, khóa bí mật, và kết quả kiểm tra của Zalo khi đăng ký phải đạt. Chạy thật (production) bắt buộc dùng webhook, trừ khi đặt `ZALO_ALLOW_POLLING=1`.
- Tin thử qua Zalo: 5 phút một lần, tối đa 3 lần/ngày mỗi shop.
- `/admin`: mục Zalo có số tin đã gửi trong tháng, trạng thái tạm dừng, tắt liên kết từng shop, gửi lại tin lỗi. Hộp thư Admin cảnh báo khi Zalo dừng hoặc sắp hết hạn mức.

**Shop liên kết cả hai ứng dụng**
- Mỗi đơn chỉ báo qua một ứng dụng: ứng dụng shop chọn, hoặc ứng dụng liên kết sau cùng. Ứng dụng kia chỉ nhận khi ứng dụng chính chắc chắn không gửi được (bot bị dừng, hết hạn mức, bị chặn, nội dung bị từ chối). Mỗi tin chỉ chuyển một lần, giữ nguyên hạn 24 giờ tính từ lúc có đơn.
- Shop có thể chọn "Cả hai ứng dụng".
- Thông báo trong Kênh Chủ Shop vẫn luôn có, không phụ thuộc Zalo/Telegram.

**Sửa cho cả hai kênh (từ góp ý V4.8.4)**
- Danh sách shop chạy thử để trống thì **không shop nào** được liên kết hay nhận tin (trước đây: mọi shop). Mở cho mọi shop đã duyệt phải ghi rõ `*`. **Lưu ý khi nâng cấp**: máy chủ đang bật Telegram mà để trống `TELEGRAM_PILOT_SHOPS` sẽ ngừng gửi cho tới khi khai danh sách.
- Liên kết và mã liên kết gắn với đúng bot đã được xác nhận. Đổi sang bot khác thì liên kết cũ hết hiệu lực, tin đang chờ bị hủy. Liên kết Telegram tạo từ V4.8.4 trở về trước phải liên kết lại.
- Chỉ shop đã được duyệt mới nhận tin (shop đang chờ duyệt thì không).
- Người lạ nhắn liên tục vào bot: hướng dẫn và báo mã sai bị giới hạn theo từng chat và theo giờ; sai mã quá 5 lần thì báo một lần rồi im lặng 10 phút.
- Kiểm tra bot và đăng ký webhook chỉ chạy một lần khi nhiều yêu cầu tới cùng lúc; bot được xác nhận lại mỗi 10 phút.
- Bot bị từ chối (401/404) khi đang trả lời cũng dừng kênh. Webhook không xử lý gì khi bot chưa được xác nhận.
- Tin quá 24 giờ vẫn được dọn khi bot đang dừng; "gửi lại tin lỗi" không còn cho tin thêm 24 giờ mới.
- Admin tắt liên kết lần hai cho cùng shop trả về "chưa liên kết". Số "shop đã liên kết" chỉ đếm liên kết còn hiệu lực.
- Khôi phục dữ liệu xóa đúng danh sách khóa của từng kênh (Telegram và Zalo), không còn xóa theo mẫu tên.
- Kênh Chủ Shop: lời báo "liên kết cũ đã hết hiệu lực" không còn ghi nhầm là do đổi mật khẩu.

**Kiểm thử**: 195 test máy chủ, 14 test trình duyệt (B14: khung Zalo và lựa chọn ứng dụng trên màn hình điện thoại).

**Chưa làm**: gửi tin Zalo/Telegram thật; chạy nhiều máy chủ; Zalo OA/ZNS; ràng buộc duy nhất ở mức database cho (kênh, shop); đổi tên bảng `telegram_links`/`telegram_outbox` (đang chứa cả hai kênh, phân biệt bằng trường `channel`); giới hạn khi Telegram trả 429 cho lệnh hỏi tin mới; test 192 từng lỗi một lần trên GitHub ở V4.8.4 rồi đạt khi chạy lại, chưa tìm ra nguyên nhân.

## V4.8.4

Sửa các điểm B, C và D nêu ở V4.8.3, và tách phần dùng chung để bản sau thêm kênh Zalo. Bản này chưa có Zalo.

- **Danh sách chạy thử** (`TELEGRAM_PILOT_SHOPS`): shop ngoài danh sách không được liên kết, không được ghi tin vào hàng chờ, không được gửi tin và không gửi được tin thử, kể cả shop đã liên kết từ trước.
- **Đổi mật khẩu**: liên kết Telegram và mã liên kết đang chờ của shop bị hủy; shop liên kết lại. Mã lấy trước khi đổi mật khẩu không dùng được.
- **Shop bị tạm ngưng hoặc từ chối**: liên kết bị hủy, không tự có lại khi shop được duyệt lại.
- **Admin tắt liên kết từng shop**: `/admin` > Telegram có danh sách shop đang liên kết và nút "Tắt liên kết".
- **Tin chờ gắn với liên kết lúc ghi**: shop chuyển sang chat Telegram khác thì tin đang chờ bị hủy, không gửi sang chat mới. "Gửi lại tin lỗi" cũng chỉ gửi lại tin của liên kết còn nguyên.
- **Bot chưa được xác nhận thì không làm gì**: máy chủ không gửi tin, không hỏi tin mới, không đăng ký hay gỡ webhook cho tới khi Telegram xác nhận đúng bot. Bước nào lỗi được thử lại mỗi phút; lỗi hiện ở `/admin` và trong "Việc cần xử lý".
- **Mã bot bị thu hồi (401 / 404)**: cả kênh dừng và báo Admin; tin đang chờ được giữ lại (trong 24 giờ) thay vì bị đánh dấu lỗi hàng loạt.
- **Quá tải (429)**: áp dụng cho cả tin trả lời của bot, và nghỉ đúng thời gian Telegram báo (trước đây tối đa 1 giờ).
- **Gửi lại tin lỗi**: chỉ chạy khi kênh đang sẵn sàng; tin được gửi lại có thêm 24 giờ.
- **Lấy mã để chuyển sang Telegram khác**: không còn làm 403 của chat cũ bị bỏ qua; mã mới không bị ẩn sau 5 giây trên màn hình shop.
- **Kênh Chủ Shop**: bấm "Lấy mã" hai lần nhanh chỉ gửi một yêu cầu; câu trả lời đến sau khi đăng xuất không hiện cho shop đăng nhập sau; shop thấy lý do liên kết bị tắt (đổi mật khẩu, Ban quản trị tắt, bị tạm ngưng).
- **Khôi phục dữ liệu**: xóa thêm phần máy chủ ghi nhớ về bot (tin đã nhận, thời gian nghỉ, lỗi).
- **Mã liên kết** gắn với kênh và với shop.
- **Cấu trúc**: `server/notify.js` chứa phần dùng chung (liên kết, hàng chờ, gửi lại, nhật ký, Admin); `server/telegram.js` chỉ còn phần riêng của Telegram.
- **Thay đổi hành vi**: khóa chống trùng của tin đổi thành `SỰ_KIỆN:telegram:shop:mã đơn`; liên kết tạo ở V4.8.3 phải liên kết lại.
- **Test**: 193 kiểm tra máy chủ, 13 kiểm tra trình duyệt. Kiểm tra trình duyệt mới (B13) chạy trên màn hình điện thoại với mã liên kết thật do máy chủ cấp.
- **Chưa làm**: kênh Zalo (bản sau), chạy nhiều máy chủ. Telegram vẫn chỉ kiểm bằng bot giả lập, chưa gửi tin thật.

## V4.8.3

Sửa các điểm B, C và D nêu ở V4.8.2 trước khi bật bot Telegram thật, và một lỗi giao diện trên điện thoại.

- **Lỗi trên điện thoại (có từ trước)**: ở màn hình hẹp (390px), thanh trên cùng đẩy nút Giỏ hàng, Kênh Chủ Shop ra ngoài mép phải, trang rộng gấp đôi màn hình. Nay các nút xuống dòng, trang vừa màn hình.
- **Xác nhận bot**: máy chủ hỏi Telegram (getMe) bot của mã bot là bot nào. `TELEGRAM_BOT_USERNAME` khác với bot đó, hoặc mã bot sai, thì shop không lấy được mã liên kết và `/admin` báo lý do. Tên bot hiện cho shop luôn lấy từ Telegram.
- **Cách nhận tin từ Telegram**: khi khởi động, máy chủ tự đăng ký webhook (có `TELEGRAM_WEBHOOK_SECRET` và `PUBLIC_BASE_URL` https) hoặc tự gỡ webhook cũ rồi tự hỏi Telegram. Lỗi 401 / 409 / mất mạng khi hỏi Telegram hiện ở `/admin` và trong "Việc cần xử lý".
- **Quá tải (429)**: cả bot nghỉ đúng thời gian Telegram báo, không chỉ riêng tin vừa lỗi.
- **Gửi lại**: các lần thử giãn ra 10 giây, 30 giây, 2 phút, 10 phút, 30 phút, 1 giờ, 3 giờ (khoảng 5 giờ, trước đây khoảng 11 phút). `/admin` có nút "Gửi lại các tin lỗi trong 24 giờ qua" dùng sau khi đã sửa nguyên nhân.
- **Không dồn tin cũ**: khi chưa có mã bot, đang tắt, hoặc máy chủ chạy thử thì không ghi tin vào hàng chờ; nút "Gửi tin thử" báo rõ là chưa gửi được.
- **Trước mỗi lần gửi**: kiểm lại shop còn hoạt động và còn liên kết. Shop vừa liên kết sang chat khác thì lỗi "bị chặn" của chat cũ không hủy liên kết mới.
- **Tin Telegram đến lệch thứ tự hoặc lặp lại**: máy chủ nhớ các tin đã xử lý trong 8 ngày gần nhất (tối đa 1000 tin) thay vì chỉ nhớ số lớn nhất.
- **Khôi phục dữ liệu**: xóa cả liên kết Telegram, mã đang chờ và tin chờ gửi; shop liên kết lại sau khi khôi phục.
- **Tin nhắn** có thêm tên cửa hàng (chủ nhiều shop biết đơn của shop nào). Vẫn không có thông tin khách.
- **Tắt nhanh và chạy thử theo danh sách**: `TELEGRAM_ENABLED=0` tắt toàn bộ mà không cần gỡ mã bot; `TELEGRAM_PILOT_SHOPS` giới hạn các shop được liên kết.
- **Kênh Chủ Shop**: mã liên kết biến mất khi đã liên kết xong, khi đăng xuất và khi đổi shop; trong lúc mã đang hiện, trang tự kiểm 5 giây một lần xem đã liên kết chưa.
- **Nhật ký thao tác**: ghi liên kết thành công, `/stop`, bot bị chặn, gửi tin thử, Admin gửi lại. Không ghi mã chat.
- **Test**: 192 test máy chủ (thêm 191, 192) và 12 test trình duyệt. B12 chạy trên màn hình điện thoại, chỉ bằng thao tác bấm thật: shop đăng nhập, mở từng tab, thêm mặt hàng, đóng / mở lại, đăng xuất rồi đăng nhập shop khác. B11 không còn tự gỡ trạng thái ẩn của cửa sổ.

Chưa làm: chạy nhiều máy chủ cùng lúc (vẫn chỉ 1 máy chủ), Admin hủy liên kết từng shop, hủy liên kết khi shop đổi mật khẩu hoặc bị đình chỉ rồi mở lại, tin đang chờ ghi sẵn chat đích. Telegram vẫn chỉ kiểm bằng bot giả lập, chưa gửi tin thật.

## V4.8.2

Thông báo đơn mới cho chủ shop qua Telegram (bước 2 trong thứ tự B, C, D đã thống nhất), kèm hai lỗi nhỏ của V4.8.1.

- **Liên kết**: trong Kênh Chủ Shop > Hồ sơ có khung "Thông báo đơn mới qua Telegram". Shop bấm "Lấy mã liên kết", gửi mã đó cho bot. Mã dùng một lần, hết hạn sau 10 phút, máy chủ chỉ lưu dạng băm. Chỉ nhận chat riêng, không nhận nhóm. Có nút "Gửi tin thử" (mỗi phút một lần) và "Hủy liên kết"; gửi `/stop` cho bot cũng hủy.
- **Nội dung tin**: chỉ có mã đơn, tổng tiền, hình thức thanh toán. Không có tên, số điện thoại, địa chỉ khách, không có mã theo dõi. Tin là chữ thường, không dùng HTML/Markdown.
- **Hàng chờ gửi**: tin được ghi vào database cùng lúc với đơn, mỗi đơn một tin. Việc đặt hàng không chờ Telegram và không lỗi theo Telegram. Tin có thể đến hai lần nếu máy chủ tắt đúng lúc vừa gửi xong.
- **Gửi lại**: lỗi mạng / lỗi máy chủ Telegram thì thử lại giãn dần, tối đa 8 lần; Telegram báo quá tải (429) thì chờ đúng thời gian được báo; chủ shop chặn bot (403) thì dừng ngay và tắt liên kết. Tin quá 24 giờ bị bỏ, không gửi trễ. Shop bị khóa thì không gửi.
- **Admin**: `/admin` có mục "Thông báo Telegram cho chủ shop" (số shop đã liên kết, đang chờ, gửi lỗi, danh sách lỗi); "Việc cần xử lý" cảnh báo khi có tin gửi lỗi hoặc chờ quá 10 phút.
- **Khôi phục sao lưu**: các tin đang chờ trong bản sao lưu bị xóa, không gửi lại thông báo cũ.
- **Cấu hình**: `TELEGRAM_BOT_TOKEN` (bắt buộc để bật), `TELEGRAM_BOT_USERNAME`, `TELEGRAM_WEBHOOK_SECRET` (đặt thì nhận qua webhook `/api/telegram/webhook`, không đặt thì máy chủ tự hỏi Telegram 3 giây một lần), `PUBLIC_BASE_URL`. Ở chế độ thử (development/test) máy chủ không gửi tin thật.
- **Kênh Chủ Shop không hiện sau khi đăng nhập (lỗi nghiêm trọng, có từ trước)**: form đăng ký shop thiếu một thẻ đóng `</div>` nên bảng điều khiển của shop nằm lọt trong khung đăng nhập và bị ẩn cùng khung đó khi shop đã đăng nhập: cửa sổ Kênh Chủ Shop mở ra trống. Kiểm lại bằng trình duyệt tự động thì các bản V4.5, V4.6.17, V4.7.1, V4.7.4 và V4.8.1 đều bị. Đã thêm thẻ đóng và test trình duyệt B11 (shop đăng nhập, thấy bảng điều khiển, đi hết khung Telegram) để lỗi này không lọt lại.
- **Lỗi nhỏ của V4.8.1**: trạng thái đơn lạ không còn được xem đơn (C); thêm test tự động cho việc đóng kênh thông báo trực tiếp của khách khi mã theo dõi hết hạn (C, D).

Chưa làm: sửa tin đã gửi thay vì gửi lại (D), thông báo Telegram cho các sự kiện khác (khách hủy, khách báo chuyển khoản), giao diện Telegram bằng tiếng Anh / tiếng Trung. Chưa thử với bot Telegram thật: mới kiểm bằng Telegram giả lập trong test.

QA 190/190 và 11/11 test trình duyệt, 3 lần liên tiếp.

## V4.8.1

Đóng kín thời hạn mã theo dõi đơn theo góp ý của B, C, D ở V4.8.0 (D chưa duyệt V4.8.0 vì hai điểm đầu).

- **Mở ví điểm bằng đơn cũ (D, C)**: mã theo dõi đã hết hạn không còn mở được ví điểm. Khách vẫn mở ví bằng OTP số điện thoại.
- **Cách tính thời hạn (B, C, D)**: chỉ đọc các mốc thời gian do máy chủ ghi (lịch sử trạng thái, thanh toán, hoàn tiền, khiếu nại). Ghi chú, địa chỉ, tên món do khách hoặc shop gõ không còn kéo dài được thời hạn. Đơn đã đóng mà không có mốc thời gian đọc được, hoặc có trạng thái lạ, được coi là hết hạn. `TRACKING_TOKEN_DAYS` phải là số nguyên 1–3650, sai thì dùng 90.
- **Thông báo trực tiếp của khách (C)**: kết nối đang mở tự đóng khi mã theo dõi hết hạn. Phần này chưa có test tự động.

QA 188/188 và 10/10 test trình duyệt, 3 lần liên tiếp.

## V4.8.0

Ba mục gia cố B, C, D thống nhất, cùng các lỗi nhỏ của V4.7.10.

- **Thời hạn mã theo dõi đơn**: mã theo dõi lưu trên máy khách hết hiệu lực 90 ngày sau lần thay đổi cuối cùng của đơn đã hoàn tất / đã hủy (đổi bằng `TRACKING_TOKEN_DAYS`). Đơn đang xử lý và đơn có khiếu nại đang mở không hết hạn. Áp dụng cho đơn hàng và yêu cầu Đi chợ hộ: xem đơn, thông báo, đặt lại, báo chuyển khoản, xác nhận nhận hàng, khiếu nại, đổi thưởng. Đăng nhập của shop và Admin không bị ảnh hưởng. Bằng chứng mở ví điểm bằng đơn cũ chưa áp thời hạn này.
- **Một câu trả lời 404**: mã đơn không tồn tại, sai mã theo dõi, thiếu mã theo dõi và mã hết hạn đều trả đúng một nội dung `ORDER_NOT_FOUND` (trước đây là 403 hoặc 404 tùy trường hợp, để lộ mã đơn có tồn tại).
- **Thư mục sao lưu**: từ chối sao lưu, không ghi file nào, khi `BACKUP_DIR` là chính thư mục database, hoặc `BACKUP_OFFSITE_DIR` trùng / nằm trong / chứa thư mục database hay `BACKUP_DIR`.
- **Điểm thưởng (B, C, D)**: máy chủ trả lỗi khi đọc số dư thì số dư và lựa chọn "dùng điểm" bị xóa; chỉ mất mạng mới giữ. Đổi số điện thoại thì lựa chọn "dùng điểm" bị bỏ.
- **Giỏ nạp lại (C, D)**: khách sửa giỏ trong lúc đọc lại khuyến mãi thì không hiện cảnh báo của giỏ cũ.

**Cần kiểm khi nâng cấp**: nếu `BACKUP_OFFSITE_DIR` đang đặt bên trong thư mục database hoặc trong `BACKUP_DIR`, sao lưu sẽ báo lỗi cho tới khi chuyển sang thư mục riêng.

QA 188/188 và 10/10 test trình duyệt, 3 lần liên tiếp. Test trình duyệt vẫn dùng voucher / điểm giả lập.

Chưa làm: thông báo đơn mới cho chủ shop (Telegram rồi Web Push), sao chép link theo dõi đơn, liên kết hộp thư Admin mở đúng đơn, test trình duyệt cho Yêu thích và hủy báo giá, đo trên điện thoại thật.

## V4.7.10

Sửa các lỗi nhỏ B và D nêu ở V4.7.9, thêm test chạy trên trình duyệt thật.

- **Giỏ khôi phục sau khi tải lại trang (D, B)**: khách chọn voucher / dùng điểm ở shop A rồi thêm món của shop B thì cả hai lựa chọn bị xóa, kể cả khi giỏ được khôi phục từ máy và shop B có voucher trùng mã.
- **Số dư điểm (B)**: phiên xác minh số điện thoại hết hạn, hoặc shop tắt tích điểm, thì số dư cũ bị xóa. Chỉ lỗi mạng mới giữ số dư đang hiện.
- **Giỏ nạp lại (B)**: khách đổi shop trong lúc đang đọc lại khuyến mãi thì kết quả bị bỏ.
- **Test trình duyệt thật (D yêu cầu)**: `npm run test:browser` chạy Chromium không giao diện bằng Playwright, 8 kiểm tra: giỏ lưu trên máy và khôi phục, bấm chọn voucher + điểm, sang shop khác thì xóa, đổi số điện thoại thì bỏ số dư cũ, sửa giỏ trong lúc nạp lại không bị ghi đè, nạp lại giữ voucher đã chọn. Voucher và điểm trong test do test tự trả lời, không tạo dữ liệu shop. CI chạy cả hai bộ test.

QA 186/186 và 8/8 test trình duyệt, 3 lần liên tiếp. Bỏ bản sửa thì test B5 báo lỗi.

Chưa làm: thời hạn mã theo dõi đơn, 404 thống nhất, chặn thư mục sao lưu trùng nhau, sao chép link theo dõi đơn, thông báo đơn mới cho chủ shop (Telegram rồi Web Push), đo trên điện thoại thật, và các mục tồn đọng khác ở V4.7.8.

## V4.7.9

Sửa các lỗi nhỏ B, C, D nêu ở V4.7.8.

- **Điểm thưởng theo đúng shop và số điện thoại (D, C)**: số dư điểm chỉ dùng cho đúng shop và đúng số điện thoại đã đọc. Khách đổi shop, đổi số điện thoại, hoặc hai lần đọc chồng nhau thì kết quả cũ bị bỏ.
- **Đổi shop (D)**: mã voucher và lựa chọn dùng điểm không đi theo sang shop khác. Giỏ nạp lại mà rỗng thì khuyến mãi được xóa.
- **Giỏ nạp lại (D)**: khách sửa giỏ trong lúc đang chờ máy chủ thì kết quả nạp lại không ghi đè giỏ khách vừa sửa. Lỗi giữa chừng thì giữ nguyên giỏ cũ.
- **Báo khuyến mãi giảm (D)**: báo cả khi mã voucher còn nhưng giảm ít hơn, và khi số điểm giữ nguyên nhưng giá trị giảm.
- **Món không đưa lại vào giỏ được (C)**: có dòng báo riêng.
- **Yêu thích (D, B)**: xóa hết mục đã lưu thì trạng thái "dữ liệu cũ" cũng được xóa.

QA 186/186 (test 185, 186 mở rộng). Đã bấm thử tay trên Chrome máy tính: nạp lại giỏ, sửa giỏ trong lúc đang nạp lại, đổi shop khi đang chọn voucher và điểm.

Chưa làm: test tự động trên trình duyệt thật (hiện quy tắc giỏ được test bằng Node qua `public/cartlogic.js`), thời hạn mã theo dõi đơn, 404 thống nhất, chặn thư mục sao lưu trùng nhau, sao chép link theo dõi đơn, thông báo đơn mới cho chủ shop (Telegram rồi Web Push), và các mục tồn đọng khác ở V4.7.8.

## V4.7.8

Sửa các lỗi nhỏ C và D nêu ở V4.7.7.

- **Giỏ nạp lại giữ khuyến mãi (D)**: voucher và điểm khách đã chọn được giữ và đọc lại từ máy chủ. Cái nào không còn áp dụng thì báo rõ ("Voucher X không còn áp dụng", "Số điểm dùng được giảm từ A xuống B").
- **Tổng đã đồng ý (D)**: shop đổi phí giao, giá trị voucher hoặc giá trị điểm thì tổng khách đã đồng ý bị hủy, màn hình tính lại.
- **Số tồn kho (D)**: số và chuỗi số dùng chung một quy tắc, tối đa 9 chữ số phần nguyên và 4 chữ số thập phân. `123456789.1234` được nhận, `1234567890` bị từ chối.
- **Trừ dồn tồn kho (C)**: chỉ trừ tồn cho dòng thật sự được đưa lại vào giỏ.
- **Yêu thích (C, B)**: xóa hết mục đã lưu thì kết quả tra cứu đang chờ cũng bị bỏ.
- **Test tự động cho giỏ hàng (D)**: quy tắc giỏ hàng tách ra `public/cartlogic.js`, trang web và bộ test dùng chung một file. Thêm 2 test (185, 186). Test chạy bằng Node, không mở trình duyệt thật.

QA 186/186. Đã bấm thử tay trên Chrome máy tính: giỏ 80 thùng + 10 lốc với tồn 85 và một voucher đã bị shop gỡ → còn 80 thùng + 5 lốc, có báo voucher không còn áp dụng.

Chưa làm: thời hạn mã theo dõi đơn, 404 thống nhất, chặn thư mục sao lưu trùng nhau, sao chép link theo dõi đơn, thông báo đơn mới cho chủ shop (Telegram rồi Web Push), kiểm tra dữ liệu tồn kho cũ, gộp dòng trùng khi đặt lại, liên kết hộp thư Admin, QR đơn đã hoàn tất chuyển thiếu, test trên trình duyệt thật và đo trên điện thoại thật.

## V4.7.7

Sửa các lỗi nhỏ B, C, D nêu ở V4.7.6.

- **Giỏ nạp lại tồn kho (D chặn duyệt vì lỗi này)**: tồn kho được trừ dồn qua mọi dòng cùng một mặt hàng (thùng + lốc + lon). Dòng sau chỉ được phần còn lại; thiếu thì giảm số lượng hoặc bỏ, có báo rõ.
- **Bảng tính đặt hàng**: sau khi máy chủ báo tổng mới, tiền hàng, giảm voucher, giảm điểm, phí giao và tổng đều hiện theo số của máy chủ.
- **Yêu thích**: món đã hết hàng lúc lưu, sau đó đổi giá mà vẫn hết hàng thì vẫn hiện nhãn "Đang hết hàng". Hai lần làm mới chạy cùng lúc: kết quả cũ không ghi đè kết quả mới.
- **Số tồn kho dạng số**: kiểm 4 chữ số thập phân bằng phép tính an toàn với số lớn.

QA 184/184. Phần giỏ hàng là mã phía trình duyệt, kiểm bằng bấm thử tay (tồn 85: 80 thùng + 10 lốc + 3 lon → 80 thùng + 5 lốc, bỏ dòng lon), chưa có test tự động.

Chưa làm: thông báo đơn mới ngoài trình duyệt cho chủ shop, thời hạn mã theo dõi đơn, 404 thống nhất, chặn thư mục sao lưu trùng nhau, sao chép link theo dõi đơn, kiểm tra dữ liệu tồn kho cũ, gộp dòng trùng khi đặt lại, liên kết hộp thư Admin, QR đơn đã hoàn tất chuyển thiếu, đo trên điện thoại thật.

## V4.7.6

Sửa theo góp ý của B, C, D cho V4.7.5. Không thêm tính năng lớn.

**Đặt hàng (lỗi nghiêm trọng C nêu)**
- Màn hình đặt hàng và yêu cầu gửi đi dùng chung một bảng tính. Sau khi máy chủ báo tổng mới, màn hình hiện đúng tổng và phí giao của máy chủ, nút đổi thành "Đồng ý tổng mới và đặt hàng"; đổi giỏ, địa chỉ, voucher hoặc điểm thì bảng tính đó bị hủy. Tổng trên màn hình chưa kịp cập nhật thì không gửi đơn, vẽ lại rồi yêu cầu khách bấm lần nữa.
- Báo "Tổng cũ → tổng mới (tăng/giảm ...)"; câu báo của máy chủ có thêm phần giảm voucher / điểm.
- `expectedTotalAmount` sai kiểu (chuỗi, null, số lẻ, số âm) → 400.
- Giỏ nạp lại giá: món hết hàng bị bỏ có ghi lý do; số lượng vượt tồn kho được giảm xuống mức còn đủ và báo rõ.
- Thêm vào giỏ một món đã có trong giỏ: dòng đó nhận luôn giá lẻ, giá sỉ, đơn vị bán hiện tại.

**Yêu thích**
- Đơn vị bán đổi (ví dụ lon → thùng): báo "Đơn vị bán đã đổi", không so giá hai đơn vị khác nhau.
- Mất mạng: ghi rõ đây là giá lần xem trước, ẩn "Thêm vào giỏ" và "Đã biết giá mới"; hiện giờ cập nhật gần nhất.
- Đầu bảng ghi số mặt hàng có thay đổi, nút "Chỉ xem mục có thay đổi", nút "Mở giỏ hàng"; hiện % tăng giảm.
- Món hết hàng / shop không còn bán có nút "Tìm shop khác bán món này".
- Số trên nút Yêu thích luôn là tổng số mục, kèm 🔔 số thay đổi. Vừa giảm giá vừa hết hàng thì ưu tiên nhãn hết hàng.
- Dữ liệu lưu trên máy được kiểm tra và giới hạn khi tải; "Đã biết giá mới" cập nhật cả tên shop.

**Khác**
- Số tồn kho dạng số: tối đa 999.999.999 và 4 chữ số thập phân (như dạng chuỗi).
- Nhật ký đăng ký shop, đổi mật khẩu ghi shop theo mã shop, không ghi số điện thoại.

QA 184/184.

Chưa làm: thông báo đơn mới ngoài trình duyệt cho chủ shop (B đề xuất), thời hạn mã theo dõi đơn, 404 thống nhất, chặn thư mục sao lưu trùng nhau, kiểm tra dữ liệu tồn kho cũ, gộp dòng trùng khi đặt lại, liên kết hộp thư Admin, QR đơn đã hoàn tất chuyển thiếu, đo trên điện thoại thật.

## V4.7.5

Sửa các lỗi nhỏ C và D nêu ở V4.7.4, thêm Yêu thích và cảnh báo đổi giá.

**Yêu thích (lưu trên thiết bị của khách)**
- Nút ♡ ở shop và từng mặt hàng trong trang shop; nút "♥ Yêu thích" trên thanh điều hướng.
- Màn hình Yêu thích lấy giá và tồn kho mới mỗi lần mở (`POST /api/favorites/lookup`, chỉ đọc, tối đa 60 mặt hàng / 30 shop, không trả số tồn): hiện giá lúc lưu → giá hiện tại, nhãn Giảm / Tăng / Có hàng trở lại / Đang hết hàng / Shop không còn bán. Số trên nút là số mặt hàng có thay đổi.
- "Thêm vào giỏ" luôn lấy giá hiện tại; "Đã xem" ghi nhận giá mới làm mốc. Có 3 ngôn ngữ.

**Đặt hàng**
- Đơn chỉ được tạo đúng với tổng tiền khách đã xem (`expectedTotalAmount`, gồm phí giao, voucher, điểm). Thiếu → 400 `EXPECTED_TOTAL_REQUIRED`; lệch → 409 `TOTAL_CHANGED` kèm tiền hàng, phí giao, tổng mới, khách bấm đồng ý mới đặt.
- Đơn vị bán shop đã xóa: 409 `UNIT_REMOVED`, không tự đổi sang đơn vị gốc.
- Giỏ nạp lại giá: liệt kê từng món đổi giá và từng món bị bỏ khỏi giỏ (shop ngừng bán, hết hàng, bỏ đơn vị).

**Chủ shop**
- Đổi riêng số lượng sỉ tối thiểu cũng phải kèm `expectedUpdatedAt`; đổi giá sỉ / số lượng sỉ làm mới ngày cập nhật giá.
- Tồn kho phải là số không âm, trạng thái còn hàng phải là true/false ở tạo mới, tạo từ mẫu, sửa (`null`, `true`, mảng, "abc", "FALSE" bị từ chối).
- Nhật ký thao tác ghi cũ → mới cho tên, đơn vị, đơn vị bán, giá sỉ, số lượng sỉ; ghi shop theo mã shop, không ghi số điện thoại.

**Thông tin shop công khai**: chỉ trả các trường trong danh sách cho phép; trường mới thêm vào hồ sơ shop mặc định không công khai. Email shop vẫn công khai (thông tin liên hệ).

QA 184/184 (177–184 mỗi test một hành vi).

Chưa làm: 404 thống nhất cho các route đơn khác, thời hạn mã theo dõi đơn, gộp dòng trùng khi đặt lại, bản nháp theo người dùng, chặn thư mục sao lưu trùng nhau, kiểm tra dữ liệu tồn kho cũ, liên kết hộp thư Admin mở đúng đơn, QR cho đơn đã hoàn tất chuyển thiếu, đo KPI trên điện thoại thật.

## V4.7.4

Sửa các lỗi nhỏ C và D nêu ở V4.7.3.

- **Bật/tắt "Còn hàng" một chạm**: gửi trạng thái muốn đổi và phiên bản tồn kho đang xem. Tab cũ bấm sau khi mặt hàng đã thay đổi thì nhận 409 `STOCK_CONFLICT`, không đảo ngược thay đổi mới; bảng tự nạp lại số thật.
- **Đổi giá phải kèm `expectedUpdatedAt`**: form sửa mặt hàng (đổi giá, tên, đơn vị, giá sỉ) và cập nhật nhanh (đổi giá, "Giá vẫn đúng") thiếu trường này thì bị từ chối.
- **Đồng hồ giá do máy chủ giữ**: bỏ qua `priceUpdatedAt` client gửi. Lưu form mà không đổi gì thì không tăng phiên bản tồn kho, không đổi `updatedAt`, không làm mới ngày cập nhật giá.
- **Nhật ký thao tác**: sửa mặt hàng, bật/tắt còn hàng, cập nhật nhanh đều ghi ai sửa và giá / tồn kho cũ → mới.
- **Bỏ tồn kho mặc định 50**: tạo mặt hàng (form và từ mẫu) phải nhập số tồn kho (`STOCK_REQUIRED`); mặt hàng cũ thiếu số tồn mở form ra ô trống.
- **Đặt lại đơn cũ**: giá sỉ tính theo số lượng còn đặt được. Mã đơn sai và mã theo dõi sai trả cùng một lỗi 404. So mã theo dõi bằng phép so thời gian cố định.
- **Giá đổi khi hàng đang trong giỏ**: khách bấm đặt mà tiền hàng khác số đang hiện thì không tạo đơn (409 `SUBTOTAL_CHANGED`), giỏ nạp lại giá mới và khách bấm đặt lần nữa.
- **Thông tin shop công khai**: bỏ `tokenVersion`, `verificationNote`, `mustChangePassword`.
- QA 176/176.

Chưa làm: giới hạn thời hạn mã theo dõi đơn, gộp dòng trùng khi đặt lại, bản nháp theo người dùng và hạn dùng, chặn thư mục sao lưu trùng nhau, kiểm tra dữ liệu tồn kho cũ, liên kết hộp thư Admin mở đúng đơn, QR cho đơn đã hoàn tất chuyển thiếu, đo KPI trên điện thoại thật.

## V4.7.3

Sửa lỗi C nêu ở V4.7.2 và thêm "Đặt lại đơn này" cho khách.

- **Đặt lại đơn cũ**: trong màn hình theo dõi đơn có nút "🔁 Đặt lại đơn này" (chỉ trên thiết bị đã đặt đơn). `GET /api/orders/:orderCode/reorder` so đơn cũ với giá, tồn kho, đơn vị bán hiện tại; khách được báo mặt hàng hết, bị giảm số lượng, đổi giá, rồi các mặt hàng còn bán được đưa vào giỏ kèm ghi chú cũ. Không tự tạo đơn, không tự thanh toán: khách xem lại phí giao và bấm đặt như bình thường.
- **Bản nháp cập nhật nhanh**: dòng nháp cũ hơn dữ liệu thật giữ nguyên cảnh báo đỏ qua mọi lần tải lại trang. Không lưu được cho tới khi shop bấm "Đã kiểm tra, dùng số tôi nhập" ở từng dòng.
- **Form sửa mặt hàng**: gửi `expectedUpdatedAt`; mặt hàng đã được sửa ở nơi khác (ví dụ đổi giá ở màn hình cập nhật nhanh) thì trả 409 `PRODUCT_CONFLICT`, không ghi giá cũ đè lên.
- **Tồn kho 0**: tạo hoặc sửa mặt hàng với tồn kho 0 luôn lưu là "Hết hàng".
- QA 175/175.

Chưa làm: shop yêu thích, cảnh báo đổi giá, liên kết hộp thư Admin mở đúng đơn, QR cho đơn đã hoàn tất chuyển thiếu, chặn thư mục sao lưu trùng nhau, đo KPI trên điện thoại thật.

## V4.7.2

Sửa các lỗi C nêu ở V4.7.1 (tồn kho).

- **Bản nháp cập nhật nhanh**: mỗi dòng nháp lưu kèm phiên bản tồn kho và thời điểm sửa của mặt hàng lúc shop bắt đầu gõ. Tải lại trang mà mặt hàng đã đổi (có đơn mới, sửa ở máy khác) thì dòng đó bị tô đỏ, hiện số tồn thật, và shop phải xem lại trước khi Lưu. Khi lưu, máy chủ so với phiên bản lúc bắt đầu gõ chứ không phải phiên bản vừa tải lại.
- **Form sửa mặt hàng (PUT)**: gửi `expectedStockVersion`; lệch phiên bản thì trả 409 `STOCK_CONFLICT` kèm tồn kho thật, không ghi gì. Yêu cầu không gửi phiên bản mà đổi tồn kho của mặt hàng đã có biến động cũng bị từ chối.
- **Bật "Còn hàng"**: nút một chạm và form sửa không bật được khi tồn kho bằng 0.
- **Hộp thư Admin**: đơn đã hủy / từ chối mà shop đã khai giao dịch chuyển khoản vẫn hiện để đối chiếu và hoàn tiền.
- QA 175/175.

Chưa làm: đặt lại đơn cũ, shop yêu thích, đo KPI trên điện thoại thật, màn hình sửa dữ liệu tiền lỗi.

## v4.7.1 — Chống ghi đè tồn kho, hộp thư Admin gộp theo đơn (sửa theo góp ý C và D ở V4.7.0)
- **Tồn kho có số phiên bản (`stockVersion`)**: đặt hàng, hủy đơn, bật/tắt còn hàng, sửa mặt hàng đều tăng phiên bản.
  - Lưu hàng loạt có sửa tồn kho phải gửi `expectedStockVersion`; lệch thì `BULK_CONFLICT`, không lưu dòng nào. Sửa riêng giá vẫn lưu được.
  - "Còn hàng" với tồn kho 0 bị từ chối.
- **Màn hình cập nhật nhanh** (`public/v47.js`):
  - Khóa ô nhập trong lúc đang lưu.
  - Bị xung đột: tải lại số thật, giữ số shop đã nhập, tô đỏ dòng và ghi rõ "hiện còn X".
  - Gõ số tồn kho thì nút Còn / Hết đổi theo. Thay đổi chưa lưu được giữ lại khi tải lại trang (trong cùng tab).
  - Đổi giá mặt hàng có đơn vị thùng / bao: nhắc kiểm tra giá các đơn vị đó (chưa tự tính lại).
- **Hộp thư Admin** (`GET /api/admin/inbox`): mỗi đơn một dòng gồm mọi việc của đơn đó, thời gian chờ, lọc theo loại việc, phân trang, liên kết tới mục xử lý.
  - Bỏ đơn đã hủy / từ chối, bỏ dòng "còn thiếu 0đ"; hiện cả đơn đã hoàn tất còn thiếu tiền.
  - Cảnh báo thêm khi `BACKUP_KEY` sai định dạng hoặc thư mục `BACKUP_OFFSITE_DIR` không truy cập được.
- **Hoàn tiền trong khiếu nại**: cùng quy tắc mã giao dịch với hoàn tiền thường (`REQUIRE_REFUND_REF=1` thì bắt buộc, không trùng mã).
- **Đơn đã hoàn tất còn thiếu tiền**: trang theo dõi vẫn hiện số tiền thiếu và mã QR.
- **Sao lưu**: đặt `BACKUP_OFFSITE_DIR` mà thiếu `BACKUP_KEY` thì từ chối sao lưu, không ghi bản chưa mã hóa.
- **Hồ sơ shop**: không còn ngân hàng mặc định Vietcombank; shop phải tự chọn ngân hàng.
- Chưa làm: màn hình sửa dữ liệu tiền lỗi, phân công việc trong hộp thư, xoay khóa sao lưu, đo "10 mặt hàng / 60 giây" trên điện thoại thật.
- QA: 174/174.

## v4.7.0 — Cập nhật nhanh giá / tồn kho cho shop, hộp thư việc cần xử lý cho Admin (ưu tiên 1 Swarm thống nhất)
- **Kênh Chủ Shop, nút "⚡ Cập nhật nhanh giá / tồn kho"** (`public/v47.js`):
  - Một màn hình sửa giá, tồn kho, bật/tắt còn hàng cho nhiều mặt hàng, lưu một lần.
  - Tìm theo tên không dấu; lọc Sắp hết / Hết hàng / Giá cũ / Đang sửa.
  - Mặt hàng giá quá 14 ngày chưa cập nhật (`STALE_PRICE_DAYS`) được đánh dấu, có nút "Giá vẫn đúng".
- **`PATCH /api/shops/me/products/bulk`**:
  - Kiểm tra cả lô: một dòng sai (`BULK_INVALID`) hoặc vừa bị sửa ở máy khác (`BULK_CONFLICT`) thì không lưu dòng nào.
  - Nhập tồn kho lớn hơn 0 thì tự bật còn hàng, nhập 0 thì tự tắt. Tối đa 200 dòng mỗi lần.
- **`GET /api/shops/me/products`** trả thêm cờ `attention` (hết hàng, sắp hết, giá cũ) cho từng mặt hàng và tổng số.
- **/admin, mục "📥 Việc cần xử lý"** (`GET /api/admin/inbox`):
  - Đơn chưa được shop nhận quá 15 phút, khách chuyển thiếu, khách báo đã chuyển chưa có giao dịch, giao dịch shop khai chờ đối chiếu.
  - Tiền cần hoàn, khiếu nại đang mở, dữ liệu tiền lỗi, cảnh báo sao lưu (lỗi, quá cũ, chưa mã hóa, chưa chép ra ngoài).
  - Mỗi dòng có nút gọi và Zalo cho shop và khách.
- **Lỗi nhỏ C và D nêu ở v4.6.17**:
  - Trang theo dõi đơn kiểm tra dữ liệu tiền trước khi tính công nợ; khách không bấm "đã chuyển khoản" được trên đơn có dữ liệu lỗi.
  - Kiểm tra dữ liệu tiền chặt hơn: tiền hàng + tiền thừa phải bằng số tiền hoàn, không trùng mã giao dịch, không nhận giá trị null, ngày phải hợp lệ.
  - Admin từ chối giao dịch làm đơn về chưa thanh toán: khách nhận thông báo còn thiếu, QR mở lại. Từ chối giao dịch duy nhất cũng mở lại QR.
  - Intent hoàn tiền đã ghi được giữ vĩnh viễn; không cấp intent khi đơn đang có khiếu nại.
  - `REQUIRE_REFUND_REF=1`: bắt buộc mã giao dịch chuyển khoản hoàn tiền.
  - QR không còn mặc định Vietcombank khi thiếu ngân hàng; đơn đã hoàn tất hoặc bị từ chối không hiện QR.
  - Sao lưu: kiểm tra khóa và thư mục ngoài máy trước khi ghi; thư mục chưa gắn thì sao lưu báo lỗi.
- QA: 173/173.

## v4.6.17 — Thiết kế đã thống nhất với Swarm (C, D): dữ liệu tiền fail-closed, chuyển thiếu mở lại QR, intent hoàn tiền do máy chủ cấp, BIN đã biết, sao lưu mã hóa
- **Dữ liệu tiền sai** (số âm, số lẻ, mảng sai kiểu, trạng thái lạ, tổng hoàn lệch): `recon.dataProblem()`.
  - Không tự coi là 0: khóa ghi nhận thanh toán, đối soát, hoàn tiền và ẩn QR (`PAYMENT_DATA_INVALID`).
  - `/admin` hiện danh sách đơn bị khóa (`GET /api/admin/payments/data-problems`). Sửa dữ liệu vẫn làm tay.
- **Từ chối chứng từ**: chỉ thu hồi PAID khi `amountDue().due > 0` (tiền hàng đã hoàn không còn bị tính là nợ).
- **Khách báo đã chuyển nhưng chuyển thiếu**: khi Admin đối soát xong và không còn chứng từ chờ, đơn về UNPAID, khách nhận thông báo "còn thiếu X đ", QR mở lại đúng số còn thiếu.
- **Intent hoàn tiền do máy chủ cấp** (`POST/GET /api/admin/payments/:kind/:id/refund-intents`):
  - Cùng yêu cầu (đơn + số tiền + loại + lý do) từ tab/máy nào cũng nhận lại cùng một intent trong 24 giờ, nên gửi lại không ghi trùng.
  - Trình duyệt không còn lưu intent; dữ liệu intent cũ bị xóa khi mở `/admin`.
  - Nghi trùng: phải xác nhận đúng toàn bộ danh sách khoản hoàn giống (cùng số tiền trong 30 phút, hoặc cùng yêu cầu ở bất kỳ thời điểm nào).
  - Mã giao dịch chuyển khoản hoàn tiền (tùy chọn) chỉ ghi được một lần trên toàn hệ thống (`REFUND_REF_USED`).
- **QR**: chỉ hiện khi mã BIN thuộc danh sách ngân hàng của hệ thống; tên ngân hàng lấy theo BIN.
- **Sao lưu mã hóa**: đặt `BACKUP_KEY` (64 ký tự hex) thì mỗi bản sao lưu có thêm bản `.enc` (AES-256-GCM).
  - Bản `.enc` được giải mã thử và kiểm tra ngay sau khi tạo; `BACKUP_OFFSITE_DIR` là thư mục ngoài máy chủ để chứa bản này.
  - `npm run restore -- <file>.sqlite.enc` giải mã rồi khôi phục. Sai khóa hoặc file bị sửa thì từ chối.
- QA: 172/172.

## v4.6.16 — Công nợ thống nhất, QR dựng lại an toàn, nhập tiền chặt, quyền file dữ liệu (P1 của C và D ở v4.6.15)
- **Công nợ**: `recon.amountDue()` dùng chung cho QR và bước shop xác nhận PAID.
  - Tiền hàng đã hoàn thì khách không còn nợ; tiền đã hoàn trả lại khách thì tính lại thành nợ.
  - Theo dõi đơn trả thêm `paymentDue {owed, paid, due}`.
- **QR**:
  - Máy chủ ngừng trả QR khi khách đã báo chuyển khoản (`CUSTOMER_MARKED_PAID`).
  - QR dựng lại từ số tài khoản và mã ngân hàng đã kiểm tra (không sửa URL bằng regex). Dữ liệu ngân hàng sai thì không có ảnh QR.
- **/admin, ô nhập tiền hoàn**:
  - Chỉ nhận chữ số liền hoặc có dấu nghìn (`30000`, `30.000`). Nhập khác thì báo lỗi, không tự đoán.
  - Hiện số tiền đã định dạng để Admin xác nhận trước khi gửi.
- **/admin, lưu ý định hoàn tiền**: ý định lưu dạng băm (không còn ghi chú dạng rõ), hết hạn sau 24 giờ, xóa khi đăng xuất.
- **Máy chủ**:
  - Xác nhận nghi trùng phải gửi đúng `twinId` của khoản hoàn nghi trùng.
  - Dấu nội dung kiểu v4.6.14 vẫn gửi lại được.
  - `IDEMPOTENCY_KEY_MISMATCH` thì bỏ ý định và báo Admin kiểm tra tay.
- **Đi chợ hộ**:
  - Sau khi xử lý ảnh, so toàn bộ trạng thái liên quan (trạng thái, báo giá, món, phí, hoàn tiền, khiếu nại).
  - Hook giả lập race bị khóa cả lúc gọi.
- **Dữ liệu**:
  - Khi chạy production, thư mục DB là symlink, cho mọi người ghi hoặc thuộc user khác thì máy chủ từ chối chạy.
  - File DB/WAL/SHM được đặt quyền 0600.
  - File sao lưu được tạo sẵn với quyền 0600 trước khi ghi dữ liệu.
- QA: 171/171.

## v4.6.15 — Vòng đời ý định hoàn tiền, QR chỉ trừ tiền đã xác minh (P0 của D, P1 của C/D ở v4.6.14)
- **Gửi lại yêu cầu hoàn tiền** (cùng `idempotencyKey`): xử lý trước mọi kiểm tra mới (kể cả khi khách vừa mở khiếu nại) và trả đúng kết quả lúc ghi lần đầu.
  - Dấu nội dung được chuẩn hóa: số tiền theo giá trị số (`030000` = `30000`), lý do gộp khoảng trắng.
  - Dòng hoàn cũ chưa có dấu nội dung thì không được gửi lại (409).
- **Chống hoàn trùng khi đổi tab, đổi máy hoặc mất mã**: trong 30 phút, hoàn cùng số tiền trên cùng đơn bằng mã khác → 409 `REFUND_DUPLICATE_SUSPECT`. Admin phải xác nhận (`confirmDuplicate`) mới hoàn thêm được.
- **/admin**:
  - Mỗi ý định hoàn tiền lưu trong `localStorage`, chuẩn hóa giống máy chủ.
  - Chỉ xóa mã khi máy chủ báo lỗi kiểm tra dữ liệu (400/404/422) hoặc hoàn thành công.
  - Hết phiên (401/403), 409, 429, lỗi 5xx và mất mạng đều giữ mã.
  - Gặp nghi trùng thì hỏi Admin xác nhận.
- **QR**: số còn thiếu = tổng − tiền hàng đã hoàn − (tiền Admin đã xác minh − tiền đã hoàn). Giao dịch shop khai chưa xác minh không được trừ. QR luôn dựng lại theo tổng hiện tại.
- **Trang khách**:
  - Đơn chuyển khoản chưa mở QR hiện "🔒 chưa mở", không còn báo shop chưa cấu hình ngân hàng.
  - Khách đã báo chuyển khoản thì ẩn hẳn QR.
  - Trả một phần thì hiện cả số đã nhận và số còn thiếu.
  - Chỉ nhận link QR `https`.
- **Đi chợ hộ**: sau khi xử lý ảnh hóa đơn, nếu đơn đã được hoàn một phần thì báo 409 `ERRAND_CHANGED`. Hook giả lập race chỉ chạy khi `NODE_ENV=test`.
- **Dữ liệu**: thư mục database được tạo/ép quyền 0700 (bỏ qua thư mục dùng chung như /tmp).
- QA: 170/170.

## v4.6.14 — Hoàn tiền chống ghi trùng khi mất mạng, QR theo số tiền còn thiếu (P1 của C và D ở v4.6.13)
- **Hoàn tiền ngoài khiếu nại**: lưu dấu nội dung (số tiền, loại, lý do) theo `idempotencyKey`. Cùng mã mà khác nội dung → 409 `IDEMPOTENCY_KEY_MISMATCH`. Trang /admin giữ nguyên mã cho mỗi lần hoàn tới khi máy chủ trả lời chắc chắn; mất mạng thì bấm lại vẫn dùng mã cũ, không ghi trùng.
- **VietQR**: QR và số tiền tính theo phần khách còn thiếu, sau khi trừ các giao dịch shop đã khai và Admin đã đối soát. Hết nợ thì ẩn QR.
- **Trang khách**: đơn đã thanh toán, đã hoàn tiền hoặc đã hủy không còn hiện khung QR. Khách đã báo chuyển khoản thì QR được thu gọn.
- **Hoàn tiền COD đã thu qua khiếu nại**: kèm mã giao dịch ngân hàng thì bị từ chối rõ ràng (`CASH_REF_NOT_ALLOWED`), không còn bỏ qua im lặng. Trường hợp trả một phần COD, một phần chuyển khoản thì xử lý tay.
- **Admin thêm giao dịch**: tìm đơn qua `findPayRec`, ưu tiên khớp đúng id.
- **Test**: thêm test tái hiện Admin hoàn tiền đúng lúc máy chủ đang xử lý ảnh hóa đơn Đi chợ hộ (dùng hook chỉ có trong test).
- QA: 169/169.

## v4.6.13 — Khóa QR khi không còn phải trả, hoàn tiền chống gửi trùng, danh sách tiền cần hoàn (P0/P1 của C và D ở v4.6.12)
- **VietQR / số tài khoản** chỉ hiện khi khách còn phải trả: ẩn khi PAID, REFUNDED hoặc CANCELLED.
- **Đi chợ hộ**: sau khi xử lý ảnh hóa đơn, kiểm tra lại REFUNDED trước khi ghi.
- **Khách bấm "đã nhận hàng"** trên đơn REFUNDED: báo `ORDER_REFUNDED` trước mọi lỗi khác.
- **Hoàn tiền COD đã thu**: không cộng thêm giao dịch ngân hàng vào hạn mức hoàn.
- **Điểm**: đơn REFUNDED luôn 0 điểm.
- **Hoàn tiền ngoài khiếu nại** (`/api/admin/payments/:kind/:id/refund`): bắt buộc `idempotencyKey` (gửi lại cùng mã trả về kết quả cũ, không ghi lần hai) và `refundType` rõ ràng (OVERPAY/GOODS). GOODS chỉ dùng cho đơn đã hủy, đã hoàn tiền hoặc hết lượt khiếu nại.
- **/admin**: mục mới "Tiền còn phải hoàn" (`GET /api/admin/payments/refundable`) có nút riêng cho từng loại hoàn; nút bị khóa trong lúc gửi; bấm Hủy thì không hoàn.
- `verifiedBy` phải đúng là `'admin'`; đơn giá trị 0 không tự chuyển REFUNDED; tìm đơn ưu tiên khớp đúng id.
- QA: 168/168.

## v4.6.12 — Hoàn tiền ngoài khiếu nại, tách tiền hàng / tiền chuyển thừa, khóa Đi chợ hộ đã hoàn tiền (P0/P1 của C và D ở v4.6.11)
- **Hoàn tiền ngoài khiếu nại**: `POST /api/admin/payments/:kind/:id/refund` (bắt buộc ghi lý do, số tiền nguyên). Mặc định hoàn tiền chuyển thừa (OVERPAY), không vượt phần thừa còn lại. Dùng được cả khi đơn đã hủy, đã hoàn tiền hoặc hết lượt khiếu nại. Trong /admin, khiếu nại đã đóng có nút "Hoàn phần còn lại".
- **Tách tiền hàng / tiền chuyển thừa**: mỗi lần hoàn ghi `goodsAmount` và `overpayAmount`. Hoàn qua khiếu nại tính vào tiền hàng trước. Điểm thưởng chỉ giảm theo phần tiền hàng. Hoàn hết tiền hàng thì đơn chuyển REFUNDED.
- **refundAmount** dùng cùng bộ kiểm tra số nguyên chặt với giao dịch ngân hàng (`recon.parseAmount`).
- **Đi chợ hộ REFUNDED**: chặn báo giá, nhập hóa đơn và khách chấp nhận báo giá (`ORDER_REFUNDED`).
- **Theo dõi đơn**: đơn đã hoàn tiền hoặc đã hủy thì che số tài khoản. Bấm "đã chuyển khoản" trên đơn REFUNDED báo `PAYMENT_REFUNDED` trước mọi lỗi khác.
- **Giao dịch VERIFIED** phải có dấu Admin (`by: 'admin'` hoặc `verifiedBy`); bản ghi cũ `verifiedReceivedAmount` chỉ nhận số nguyên.
- **Điểm**: Admin ghi thêm giao dịch thì tính lại điểm. Mỗi lần điều chỉnh có eventKey ngẫu nhiên, không trùng.
- QA: 167/167.

## v4.6.11 — Đơn đã hoàn tiền bị khóa thanh toán, giao dịch chỉ tính khi Admin ghi rõ, điểm thưởng tính ròng (P0/P1 của C và D ở v4.6.10)
- **Đơn REFUNDED**: khách không bấm "đã chuyển khoản" được (`PAYMENT_REFUNDED`), mã QR bị ẩn; shop chỉ còn hủy đơn (`ORDER_REFUNDED` cho mọi trạng thái khác). Đơn mua hộ đang giao mà đã hoàn tiền toàn bộ thì hủy được.
- **Hoàn tiền khi khách chuyển thừa**: hoàn đủ giá trị đơn là chuyển `REFUNDED`, phần chuyển thừa vẫn hoàn tiếp được.
- **Giao dịch**: chỉ tính là Admin xác nhận khi `status: VERIFIED` hoặc bản ghi cũ có `by: 'admin'`; thiếu/sai `by` thì coi là shop khai. Số tiền phải là số nguyên (không nhận true, mảng, hex, 1e5, số lẻ); bản ghi LEGACY không vượt giá trị đơn.
- **Ẩn dữ liệu đối soát**: bỏ mã giao dịch / sao kê ở mọi tầng lồng nhau (khiếu nại, lịch sử).
- **Điểm thưởng**: một hàm `syncOrderPoints` đưa tổng điểm ròng của đơn về đúng mức được hưởng sau mỗi lần hoàn tiền, thu hồi thanh toán hoặc thanh toán lại. Không trừ hai lần, thanh toán lại thì cộng lại đúng một lần, điểm "chờ" vẫn ở trạng thái chờ.
- **AI**: khoản giữ trước bị hỏng (không phải số nguyên) được tính như hết ngân sách, không làm tổng thành NaN.
- **Khóa database**: dùng đường dẫn thật (realpath), symlink hay đường dẫn tương đối tới cùng database dùng chung một khóa.
- QA: 166/166.

## v4.6.10 — Admin từ chối giao dịch shop khai, đóng đơn hoàn tiền toàn bộ (2 P0 + 2 P1 của C ở v4.6.9)
- **Trạng thái giao dịch**: DECLARED (shop khai) → VERIFIED (Admin xác nhận đúng mã + số tiền) hoặc REJECTED. Giao dịch bị từ chối không còn được tính và mã giao dịch được trả lại để dùng đúng chỗ.
- **Admin từ chối**: `POST /api/admin/payments/:kind/:id/bank-receipts/:ref/reject`, bắt buộc ghi lý do. Nếu sau khi từ chối đơn không còn đủ tiền thì đơn chuyển về "chưa thanh toán" (UNPAID) và thu hồi điểm đã cộng. Shop nhận thông báo, nhật ký ghi `BANK_RECEIPT_REJECTED`. Giao dịch đã xác nhận thì không từ chối được.
- **Mục mới trong /admin**: "Đối soát chuyển khoản shop khai" (`GET /api/admin/payments/declared`), mỗi giao dịch có nút Xác nhận / Từ chối.
- **Hoàn tiền toàn bộ**: khi đã hoàn hết số tiền nhận được, trạng thái thanh toán chuyển thành `REFUNDED`. Shop không đổi lại thành đã thanh toán được (`PAYMENT_REFUNDED`), không hoàn tất được đơn (`ORDER_REFUNDED`), chỉ hủy được. Đơn mua hộ cũng vậy.
- **Điểm thưởng khi hoàn tất đơn**: hoàn phần chuyển thừa trước khi hoàn tất cũng không trừ điểm (cùng công thức với API hoàn tiền).
- **AI**: thiếu số token bắt buộc (đầu vào hoặc đầu ra) thì coi như không có số liệu và tính đủ số tiền đã giữ trước.
- QA: 165/165.

## v4.6.9 — Trạng thái PAID gắn với sổ đối soát (P0 của C ở v4.6.8)
- **Đơn chuyển khoản / VietQR**: shop chỉ đánh dấu "đã thanh toán" (đơn hàng) hoặc hoàn tất đơn mua hộ chuyển khoản khi nhập các giao dịch trên sao kê ngân hàng của shop (`receipts: [{amount, paymentRef}]`, tối đa 5, hoặc `receivedAmount` + `paymentRef`). Tổng giao dịch trừ tiền đã hoàn phải ≥ giá trị đơn, nếu thiếu thì báo `PAYMENT_SHORT`, chưa nhập thì `PAYMENT_RECEIPT_REQUIRED`. Tiền mặt COD không đổi.
- **Shop khai, Admin xác nhận**: giao dịch shop khai không tính vào hạn mức hoàn tiền. Admin xác nhận bằng cách nhập lại đúng mã và đúng số tiền; lệch số tiền thì bị từ chối (`PAYMENT_REF_USED`).
- **Vượt gấp đôi giá trị đơn**: Admin ghi nhận ngoại lệ bằng `allowOverCap: true` kèm ghi chú bắt buộc; nhật ký ghi `BANK_RECEIPT_RECORDED_OVER_CAP`.
- **Điểm thưởng**: hoàn phần chuyển thừa không trừ điểm của hàng đã mua.
- **AI**: số token phải là số không âm đúng kiểu; chuỗi, NaN, âm, hoặc token cache lớn hơn token đầu vào thì tự ngắt AI trả phí (`BAD_USAGE`).
- Giao diện: chủ shop nhập từng giao dịch khi bấm "đã thanh toán" (đơn chuyển khoản) và khi hoàn tất đơn mua hộ chuyển khoản.
- QA: 164/164.

## v4.6.8 — Sổ đối soát chuyển khoản (P0 của C) và các P1 của C, D ở v4.6.7
- **Sổ đối soát chuyển khoản** (`server/utils/recon.js`): mỗi khoản tiền trên sao kê là một dòng `{mã GD, số tiền}` của đơn. Khách chuyển nhiều lần thì cộng dồn; chuyển thừa thì hoàn được phần thừa (tổng tối đa gấp đôi giá trị đơn để chặn gõ nhầm). Admin ghi nhận ở API `POST /api/admin/payments/:kind/:id/bank-receipts` hoặc nút "+ Chuyển khoản trên sao kê" trong mục khiếu nại.
- **Mã giao dịch**: NFKC, bỏ khoảng trắng/ký tự vô hình, viết hoa, chỉ nhận A-Z 0-9 . _ / - (4–80 ký tự, chặn ký tự Unicode giả dạng). Mã đã ghi ở bất kỳ đơn nào, kể cả chính đơn đó, đều bị từ chối. Mã cũ cũng được chuẩn hóa trước khi so.
- **Dữ liệu cũ**: số tiền đối soát trước đây được giới hạn theo giá trị đơn và chuyển vào sổ khi ghi thêm giao dịch.
- **Dữ liệu trả cho khách và shop**: bỏ toàn bộ `bankReceipts`, `paymentRefs`, `verifiedReceivedAmount`, `receiptHashes`; lịch sử hoàn tiền chỉ còn số tiền và thời gian.
- **Shop bị khóa**: đăng nhập và `/api/auth/me` cũng chỉ trả id, tên, trạng thái, lý do.
- **Khiếu nại**: kiểm tra đơn có khiếu nại sau khi xác thực và kiểm quyền sở hữu, không lộ trạng thái cho người lạ. Đổi thưởng (khách gửi, shop duyệt) bị khóa khi đơn có khiếu nại.
- **AI**: quyết toán mã giữ chỗ lạ, số token hỏng/âm hoặc mã giữ chỗ hỏng thì tự ngắt AI trả phí.
- **Khóa**: file ghi tên tiến trình giữ khóa tạo bằng O_EXCL.
- QA: 163/163.

## v4.6.7 — Sửa 2 P0 còn lại của C và một số P1 của D ở v4.6.6
- **Ảnh hóa đơn chạy song song**: kiểm tra lại SHA-256 trên dữ liệu mới nhất ngay trước khi lưu. Hai lần tải cùng một ảnh đồng thời thì chỉ một lần được nhận (test 160).
- **Đối soát chuyển khoản**: tiền đi qua ngân hàng (VietQR, chuyển khoản khi nhận) dù đã ghi `PAID` vẫn phải nhập số tiền thực nhận trên sao kê và mã giao dịch trước khi hoàn. Chỉ tiền mặt COD mới tính đủ theo tổng đơn (test 161). Trang Admin hỏi đối soát theo cờ `needsReconciliation`.
- **Mã giao dịch**: chuẩn hóa NFKC, bỏ mọi khoảng trắng/ký tự vô hình, viết hoa; dài quá 80 ký tự bị từ chối.
- **Khiếu nại**: bỏ middleware chạy trước xác thực (lộ trạng thái khiếu nại); chỉ còn kiểm tra trong handler sau xác thực.
- **Báo giá**: báo giá hết hạn không còn tính vào giới hạn 2 yêu cầu đang mở của khách; báo giá thiếu thời gian hoặc thời gian ở tương lai coi như hết hạn.
- **Dữ liệu trả cho khách**: không trả `receiptHashes`, `paymentRefs`, `verifiedReceivedAmount`.
- **Shop bị khóa**: `/api/shops/me` chỉ trả id, tên, trạng thái, lý do.
- **AI**: sổ quyết toán riêng (`settled`, giữ 35 ngày), không phụ thuộc giới hạn 5.000 dòng ledger; bộ đếm chi phí hỏng/NaN thì coi như hết ngân sách.
- **Epoch**: file tạm tên ngẫu nhiên, tạo bằng O_EXCL.
- QA: 161/161.

## v4.6.6 — Sửa P0 của C và D ở v4.6.5
- **Khóa database bằng khóa của hệ điều hành**: máy chủ và lệnh khôi phục giữ khóa file độc quyền của OS (SQLite `BEGIN EXCLUSIVE` trên `<db>.lock.sqlite`) suốt thời gian chạy. Tiến trình chết thì OS tự nhả khóa, không còn bước dọn khóa cũ nên hết race. Từ chối symlink/file lạ ở chỗ khóa. Kết nối giữ khóa được giữ tham chiếu để không bị thu gom bộ nhớ làm rơi khóa (lỗi này do test mới phát hiện). Test 6 tiến trình tranh khóa cùng lúc: đúng 1 tiến trình thắng.
- **Khóa khiếu nại nằm trong từng handler**: đổi trạng thái đơn, xác nhận chuyển khoản, khách nhận/hủy đơn mua hộ, mọi thao tác của shop trên đơn mua hộ đều kiểm `DISPUTE_OPEN` sau khi tìm đúng bản ghi. Middleware chỉ là lớp phụ, đã không phân biệt hoa/thường và chấp nhận dấu `/` cuối.
- **Hoàn tiền**: kiểm tra hết mới ghi; yêu cầu bị từ chối không làm đổi dữ liệu. Một mã giao dịch ngân hàng chỉ dùng cho một đơn (`PAYMENT_REF_USED`).
- **Khôi phục**: epoch token mới được ghi nguyên tử (fsync) trước khi thay database; phiên OTP và mã OTP trong bản sao lưu bị xóa trước khi thay; file tạm chmod 600.
- **Ảnh hóa đơn**: lưu SHA-256 ảnh; cùng một ảnh không dùng lại được cho số tiền khác hay đơn khác (`ERRAND_RECEIPT_REUSED`).
- **Shop bị đình chỉ/từ chối**: chỉ xem được hồ sơ, không xem danh sách đơn (thông tin khách) hay thao tác gì khác.
- **Điểm thưởng**: đảo điểm đang chờ không làm số điểm dùng được bị âm.
- **Đi chợ hộ**: báo giá quá 48 giờ thì khách không chấp nhận được nữa (`ERRAND_QUOTE_EXPIRED`) và không còn tính vào trần của shop.
- **AI**: quyết toán không bao giờ tính trùng (theo mã giữ trước); thông tin giữ trước hết hạn được giữ 35 ngày.
- QA: 159/159 (thêm 155–159, cập nhật 141, 149).

## v4.6.5 — Sửa P0 của C và D ở v4.6.4
- **Khóa database không còn race**: file khóa được ghi đủ `pid:label` dưới tên tạm rồi `link()` vào chỗ (không ai thấy khóa trống). Khóa của tiến trình chết được dời sang tên khác một cách nguyên tử, nếu hóa ra là khóa sống thì trả lại và từ chối. Máy chủ lấy khóa ngay khi nạp module, trước khi mở database.
- **Epoch token theo database**: mỗi lần khôi phục tạo epoch ngẫu nhiên mới (`<db>.epoch`), mọi token (shop, Admin) từ trước khi khôi phục mất hiệu lực.
- **Khôi phục**: bản an toàn `*.pre-restore-*` được chmod 600 và kiểm tra; rollback dùng file tạm + rename + kiểm tra lại. `BACKUP_KEEP` được truyền nguyên giá trị (cả `npm run backup`).
- **Hoàn tiền theo tiền thực nhận**: đơn chưa ghi nhận thu tiền thì Admin phải nhập số tiền thực nhận trên sao kê và mã giao dịch ngân hàng (`REFUND_RECEIPT_REQUIRED`); trần hoàn = tiền thực nhận trừ phần đã hoàn. Hoàn tiền cũng đảo điểm đang chờ (SĐT chưa xác minh).
- **Khiếu nại đang mở khóa mọi thay đổi**: trạng thái đơn, xác nhận chuyển khoản, khách nhận/hủy đơn mua hộ, trạng thái/báo giá/hóa đơn mua hộ đều trả `DISPUTE_OPEN`.
- **Hóa đơn mua hộ**: mỗi lần nhập/sửa số tiền thực tế phải kèm ảnh hóa đơn mới (`ERRAND_RECEIPT_IMAGE_REQUIRED`).
- **Tài khoản**: shop bị đình chỉ/từ chối không mở được luồng thông báo hay tra đơn bằng token; heartbeat SSE ngắt khi token hết hạn. Production: shop mật khẩu yếu chỉ gửi được `password` + `currentPassword`.
- **Đi chợ hộ**: trần tổng giá trị đơn đang mở của khách chưa OTP theo từng shop (mặc định 3.000.000đ, `ERRAND_SHOP_UNVERIFIED_OPEN_MAX`, tối đa 10.000.000đ).
- **AI**: phần giữ trước hết hạn lưu giá, ngày/tháng và ghi sổ `EXPIRED_CHARGED`; quyết toán muộn dùng đúng giá và kỳ.
- QA: 154/154 (thêm 149–154, cập nhật 96, 136, 145).

## v4.6.4 — Sửa P0 của C và D ở v4.6.3
- **Khóa độc quyền database**: máy chủ và lệnh khôi phục cùng tạo `<db>.lock` bằng O_EXCL. Máy chủ thứ hai hoặc khôi phục khi máy chủ đang chạy đều bị từ chối; máy chủ không khởi động được giữa lúc khôi phục. Khóa của tiến trình đã chết tự được dọn.
- **Khôi phục an toàn hơn**: kiểm tra bản tạm trước khi thay, fsync thư mục, kiểm tra lại sau khi thay, lỗi thì tự quay về bản `*.pre-restore-*`. `BACKUP_KEEP` sai thì không xóa bản nào.
- **Thu hồi token cũ**: lần đầu chạy V4.6.4, mọi shop phải đăng nhập lại (một lần). Production: shop còn mật khẩu ngắn chỉ xem được hồ sơ và đổi mật khẩu; token đó cũng không dùng được cho thông báo (SSE) hay tra đơn.
- **Đổi SĐT/email đăng nhập** cũng phải nhập mật khẩu hiện tại. Thông báo đổi mật khẩu được gửi trước khi ngắt các thiết bị. Admin đình chỉ shop thì luồng thông báo của shop bị ngắt ngay.
- **Khiếu nại/hoàn tiền**: Admin phải gửi đúng `disputeId` đang xem (`DISPUTE_CHANGED`). Đang khiếu nại thì khách không bấm "đã nhận", shop không sửa báo giá hay nộp hóa đơn mua hộ (`DISPUTE_OPEN`). Khiếu nại thanh toán trước khi shop xác nhận chỉ cho đơn VietQR trả trước. Admin tự tick "đã đối chiếu" được ghi nhật ký riêng.
- **Điểm thưởng**: tiền đã hoàn trước khi hoàn tất làm giảm điểm được cộng theo tỷ lệ; hoàn sau khi cộng thì trừ đúng phần chênh (không trừ trùng).
- **Ảnh hóa đơn**: tokenVersion được chụp trước khi xử lý ảnh rồi mới so lại.
- **Đi chợ hộ**: biến môi trường chỉ hạ được trần chưa OTP (tối đa 1.000.000đ tiền hàng, 100.000đ phí).
- **AI**: phần giữ trước hết hạn chỉ tính vào đúng ngày/tháng tạo; quyết toán muộn mà chi phí thật vượt phần đã tính thì tính phần vượt và tự ngắt AI. Sổ AI ghi riêng `chargedNano`.
- QA: 148/148, bộ test tự kiểm tra đúng số assert mong đợi (thêm 145–148, cập nhật 136, 141–143).

## v4.6.3 — Sửa 5 P0 của C và các P1 của D ở v4.6.2
- **Đổi mật khẩu**: bắt buộc nhập mật khẩu hiện tại (`CURRENT_PASSWORD_REQUIRED`), ghi nhật ký `PASSWORD_CHANGED` và gửi thông báo bảo mật cho shop. Đổi xong thì đóng ngay mọi luồng thông báo (SSE) đang mở của shop; mỗi nhịp heartbeat SSE kiểm tra lại shop bị khóa / đổi mật khẩu thì ngắt.
- **Đăng nhập**: khóa sai mật khẩu theo tài khoản (SĐT hay email đều chung một khóa). Login không tồn tại vẫn so hash giả để không lộ tài khoản qua thời gian phản hồi. Tài khoản còn mật khẩu ngắn được đánh dấu `mustChangePassword`; ở production chỉ được xem và đổi mật khẩu (`PASSWORD_CHANGE_REQUIRED`). Token Admin còn 12 giờ.
- **Hoàn tiền**: chỉ hoàn khi đơn đã ghi nhận thu tiền hoặc Admin xác nhận đã đối chiếu sao kê. Số tiền phải từ 1đ tới giá trị đơn trừ phần đã hoàn (không hoàn trùng). Mỗi lần hoàn lưu bản ghi riêng `refunds[]`. Điểm thưởng đơn đã tích bị trừ theo tỷ lệ tiền hoàn. Tổng tiền đơn mua hộ tính đúng từ hóa đơn/báo giá.
- **Khiếu nại**: khiếu nại đã đóng được giữ trong `disputeHistory`, tối đa 3 lần mỗi đơn. Khách chuyển khoản trước có thể khiếu nại "thanh toán" kể cả khi shop chưa xác nhận đơn (không áp dụng COD).
- **Khôi phục**: kiểm tra đúng bảng của ứng dụng (`BACKUP_SCHEMA_MISMATCH`), từ chối khi máy chủ đang chạy (file khóa `<db>.lock` + pid), tự lưu bản hiện tại `*.pre-restore-*` trước khi thay, ghi file tạm độc quyền + fsync. `BACKUP_KEEP` sai không bao giờ xóa bản sao lưu. Sao lưu tự động lỗi thì ghi nhật ký và hiện cảnh báo đỏ ở `/admin`.
- **Proxy**: `TRUST_PROXY=true` bị từ chối khi khởi động; subnet sai làm máy chủ không khởi động.
- **Đi chợ hộ**: trần nền tảng cho hạn mức chưa OTP 1.000.000đ (shop không vượt được); khách chưa OTP thì tổng phí mua hộ + phí giao tối đa 100.000đ. Đơn cũ không lưu hạn mức dùng hạn mức chưa OTP. "Khách quen" chỉ tính đơn trước đã xác minh OTP và đã thanh toán. Sau xử lý ảnh hóa đơn kiểm tra lại phiên (tokenVersion) và khiếu nại đang mở.
- **AI**: lưu cấu hình không tự mở lại AI đã ngắt; Admin phải bấm "Mở lại AI". Quyết toán dùng giá chụp lúc giữ trước. Phần giữ trước đã hết hạn (đã tính đủ) không bị tính lần hai.
- QA: 144/144 (thêm 141–144, cập nhật 132, 136–139, 117).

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

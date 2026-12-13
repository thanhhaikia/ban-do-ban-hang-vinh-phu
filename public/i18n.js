/* Siri Nono UI translations: fixed interface text only. Shop names, product names,
   addresses and notes typed by shops/customers are never machine-translated. */
(function () {
  'use strict';
  const DICT = {
    vi: {
      'nav.home': 'Trang chủ', 'nav.map': 'Bản đồ', 'nav.track': 'Tra cứu đơn', 'nav.cart': 'Giỏ hàng', 'nav.merchant': 'Kênh Chủ Shop', 'nav.errand': 'Đi chợ hộ',
      'search.placeholder': 'Tìm mặt hàng (VD: bia tiger, dừa bình định, trà sữa, cá viên chiên...)', 'search.submit': 'Tìm ngay',
      'layer.street': '🗺️ 2D Đường phố', 'layer.satellite': '🛰️ Vệ tinh', 'layer.3d': '🏔️ 3D Thực tế',
      'home.badge': 'Siri Nono · Bán kính 50 km quanh Xã Thăng Điền',
      'home.title': 'Mua bán quanh Xã Thăng Điền — Gần nhà, rõ giá, giao tận nơi',
      'home.subtitle': 'Tìm đúng món cần mua, xem đơn giá, phí ship và đặt thẳng với cửa hàng thành viên đã được xác thực.',
      'home.searchPlaceholder': 'Bạn cần mua gì? VD: bia Tiger, dừa xiêm, ống nước 21...',
      'home.searchBtn': 'Tìm quanh đây', 'home.openMap': '🗺️ Mở bản đồ tìm hàng', 'home.openErrand': '🛒 Đi chợ hộ', 'home.registerShop': '🏪 Đăng ký mở Shop miễn phí',
      'home.stat.shops': 'cửa hàng đã xác thực', 'home.stat.products': 'mặt hàng niêm yết giá', 'home.stat.radius': 'bán kính phục vụ', 'home.stat.fee': 'phí trung gian cho khách',
      'home.categories': 'Ngành hàng', 'home.vouchers': 'Mã giảm giá đang chạy', 'home.nearby': 'Cửa hàng gần bạn', 'home.bestsellers': 'Bán chạy (theo đơn đã giao)',
      'home.seeAll': 'Xem trên bản đồ →', 'home.save': 'Lưu mã', 'home.saved': 'Đã lưu ✓', 'home.shopsCount': 'shop', 'home.sold': 'Đã bán',
      'home.steps': 'Mua hàng 3 bước', 'home.step1': 'Tìm món quanh nhà, so sánh giá và khoảng cách', 'home.step2': 'Đặt hàng, không cần tạo tài khoản', 'home.step3': 'Nhận hàng, trả tiền mặt hoặc chuyển khoản, theo dõi đơn 4 bước',
      'home.errandTitle': 'Đi chợ hộ', 'home.errandText': 'Bạn gửi danh sách — Cửa hàng báo giá, bạn đồng ý mới mua — Giao tận nhà kèm hóa đơn.', 'home.errandBtn': 'Gửi danh sách mua hộ',
      'home.shopTitle': 'Dành cho chủ cửa hàng', 'home.shop1': 'Ghim cửa hàng trên bản đồ 2D / Vệ tinh / 3D', 'home.shop2': 'Tiền VietQR về thẳng tài khoản của bạn', 'home.shop3': 'Chuông báo đơn mới, tự đặt phí ship, voucher, tích điểm',
      'home.faq': 'Hỏi đáp nhanh',
      'home.q1': 'Có mất phí khi đặt hàng không?', 'home.a1': 'Không. Bạn chỉ trả tiền hàng và phí ship do cửa hàng công bố.',
      'home.q2': 'Cửa hàng trên bản đồ có đáng tin không?', 'home.a2': 'Chỉ cửa hàng được Admin duyệt hồ sơ mới nhận đơn. Hộ kinh doanh tham khảo được ghi rõ "Chưa xác thực".',
      'home.q3': 'Thanh toán thế nào?', 'home.a3': 'Tiền mặt khi nhận, chuyển khoản sau khi nhận, hoặc quét VietQR ngay.',
      'home.q4': 'Đổi trả, bảo hành ra sao?', 'home.a4': 'Mỗi mặt hàng hiện chính sách bảo hành / đổi trả của cửa hàng trước khi đặt.',
      'home.q5': 'Làm sao để mở shop?', 'home.a5': 'Bấm "Đăng ký mở Shop", ghim vị trí, khai mặt hàng; Admin duyệt xong là lên bản đồ.',
      'home.footer': 'Bản Đồ Bán Hàng Xã Thăng Điền · TP. Đà Nẵng · vận hành bởi Siri Nono',
      'chat.fab': '💬 Hỏi Siri Nono', 'chat.title': 'Trợ lý mua hàng Siri Nono', 'chat.placeholder': 'Hỏi món cần mua, giá, shop gần nhất...', 'chat.send': 'Gửi',
      'chat.hello': 'Chào bạn! Bạn cần mua gì? Mình sẽ tìm cửa hàng gần nhất và giá từ dữ liệu thật của bản đồ.',
      'chat.modeAi': 'Trợ lý AI · trả lời theo dữ liệu cửa hàng', 'chat.modeBasic': 'Trợ lý tìm hàng (AI chưa bật)', 'chat.open': 'Xem shop',
      'chat.q1': 'Bia Tiger gần nhất', 'chat.q2': 'Mã giảm giá', 'chat.q3': 'Cách mua 3 bước', 'chat.q4': 'Đi chợ hộ', 'chat.error': 'Chưa gửi được, bạn thử lại sau ít phút.',
      'chat.howto': 'Cách mua: 1) Gõ tên món ở ô tìm kiếm  2) Chọn cửa hàng, bấm Đặt mua  3) Nhập SĐT, địa chỉ, chọn thanh toán và theo dõi đơn ở "Tra cứu đơn".',
      'chat.noVoucher': 'Hiện chưa có mã giảm giá nào đang chạy.',
      'errand.title': 'Đi chợ hộ', 'errand.subtitle': 'Gửi danh sách, cửa hàng báo giá, bạn đồng ý mới mua. Tiền hàng tính theo hóa đơn thật.',
      'errand.tabNew': 'Gửi danh sách', 'errand.tabMine': 'Đơn mua hộ của tôi', 'errand.shop': 'Cửa hàng nhận mua hộ', 'errand.noShop': 'Chưa có cửa hàng nào gần bạn bật dịch vụ Đi chợ hộ.',
      'errand.items': 'Danh sách cần mua', 'errand.itemName': 'Tên món', 'errand.qty': 'SL', 'errand.unit': 'Đơn vị', 'errand.note': 'Ghi chú (size, độ tươi, hãng...)', 'errand.maxPrice': 'Giá tối đa/đv',
      'errand.addItem': '+ Thêm món', 'errand.budget': 'Ngân sách tối đa (đ)', 'errand.deliverAt': 'Muốn nhận lúc', 'errand.name': 'Họ tên', 'errand.phone': 'Số điện thoại', 'errand.address': 'Địa chỉ nhận hàng',
      'errand.receiveNote': 'Hướng dẫn nhận hàng', 'errand.payment': 'Thanh toán khi nhận', 'errand.cod': 'Tiền mặt', 'errand.transfer': 'Chuyển khoản', 'errand.location': 'Vị trí nhận hàng đang ghim',
      'errand.rules': 'Không nhận mua hộ thuốc kê đơn, vàng bạc, đồ điện tử giá trị cao, hàng cấm. Shop gửi báo giá trước; chỉ khi bạn đồng ý shop mới đi mua. Tiền hàng thực tế không vượt báo giá bạn đã chốt.',
      'otp.title': 'Xác minh số điện thoại', 'otp.desc': 'Mã 6 số sẽ được gửi qua SMS tới', 'otp.send': 'Gửi mã', 'otp.resend': 'Gửi lại mã', 'otp.confirm': 'Xác nhận', 'otp.cancel': 'Để sau', 'otp.sent': 'Đã gửi mã, hiệu lực 5 phút.', 'otp.dev': 'Chế độ thử nghiệm (chưa cấu hình SMS), mã là:', 'otp.ok': 'Đã xác minh số điện thoại.', 'otp.badPhone': 'Nhập số điện thoại 10 số trước khi xác minh.', 'errand.verifyPhone': '🔐 Xác minh SĐT (khách quen được hạn mức cao hơn)', 'errand.phoneVerified': '✅ Đã xác minh SĐT', 'errand.submit': 'Gửi yêu cầu mua hộ', 'errand.sent': 'Đã gửi danh sách! Shop sẽ báo giá sớm.', 'errand.none': 'Bạn chưa có đơn mua hộ nào trên thiết bị này.',
      'errand.accept': '✅ Đồng ý báo giá', 'errand.cancel': 'Hủy yêu cầu', 'errand.refresh': '🔄 Làm mới', 'errand.receipt': 'Xem ảnh hóa đơn',
      'errand.quoted': 'Giá shop báo', 'errand.actual': 'Thực tế', 'errand.unavailable': 'Không mua được', 'errand.goods': 'Tiền hàng', 'errand.serviceFee': 'Phí mua hộ', 'errand.shipFee': 'Phí giao',
      'errand.total': 'Tổng', 'errand.overMax': 'vượt giá tối đa', 'errand.overBudget': 'Báo giá vượt ngân sách của bạn',
      'errand.st.REQUESTED': 'Chờ báo giá', 'errand.st.QUOTED': 'Đã báo giá', 'errand.st.ACCEPTED': 'Đã chốt', 'errand.st.BUYING': 'Đang mua', 'errand.st.DELIVERING': 'Đang giao', 'errand.st.COMPLETED': 'Hoàn tất', 'errand.st.CANCELLED': 'Đã hủy', 'errand.st.REJECTED': 'Shop từ chối'
    },
    en: {
      'nav.home': 'Home', 'nav.map': 'Map', 'nav.track': 'Track order', 'nav.cart': 'Cart', 'nav.merchant': 'Shop owners', 'nav.errand': 'Personal shopping',
      'search.placeholder': 'Search products (e.g. Tiger beer, coconut, milk tea...)', 'search.submit': 'Search',
      'layer.street': '🗺️ 2D Street', 'layer.satellite': '🛰️ Satellite', 'layer.3d': '🏔️ 3D Terrain',
      'home.badge': 'Siri Nono · 50 km around Thang Dien Commune',
      'home.title': 'Shop around Thang Dien — Nearby, clear prices, delivered',
      'home.subtitle': 'Find what you need, compare unit prices and delivery fees, and order directly from verified member shops.',
      'home.searchPlaceholder': 'What do you need? e.g. Tiger beer, coconut, PVC pipe...',
      'home.searchBtn': 'Search nearby', 'home.openMap': '🗺️ Open the map', 'home.openErrand': '🛒 Personal shopping', 'home.registerShop': '🏪 Open a shop for free',
      'home.stat.shops': 'verified shops', 'home.stat.products': 'priced products', 'home.stat.radius': 'service radius', 'home.stat.fee': 'platform fee for buyers',
      'home.categories': 'Categories', 'home.vouchers': 'Active vouchers', 'home.nearby': 'Shops near you', 'home.bestsellers': 'Best sellers (delivered orders)',
      'home.seeAll': 'See on map →', 'home.save': 'Save', 'home.saved': 'Saved ✓', 'home.shopsCount': 'shops', 'home.sold': 'Sold',
      'home.steps': 'Buy in 3 steps', 'home.step1': 'Find items nearby, compare price and distance', 'home.step2': 'Place the order, no account needed', 'home.step3': 'Receive and pay cash or transfer, track 4 order steps',
      'home.errandTitle': 'Personal shopping', 'home.errandText': 'Send your list — the shop quotes, buys only after you agree — delivered with the receipt.', 'home.errandBtn': 'Send a shopping list',
      'home.shopTitle': 'For shop owners', 'home.shop1': 'Pin your shop on 2D / satellite / 3D maps', 'home.shop2': 'VietQR payments go straight to your account', 'home.shop3': 'New-order alerts, your own shipping fees, vouchers and points',
      'home.faq': 'FAQ',
      'home.q1': 'Is there a fee to order?', 'home.a1': 'No. You pay only the goods and the shipping fee published by the shop.',
      'home.q2': 'Can I trust the shops?', 'home.a2': 'Only shops approved by the Admin accept orders. Reference households are labelled "Unverified".',
      'home.q3': 'How do I pay?', 'home.a3': 'Cash on delivery, transfer after delivery, or VietQR right away.',
      'home.q4': 'Returns and warranty?', 'home.a4': 'Each product shows the shop\'s warranty / return policy before you order.',
      'home.q5': 'How do I open a shop?', 'home.a5': 'Tap "Open a shop", pin your location and list products; once approved you appear on the map.',
      'home.footer': 'Thang Dien Sales Map · Da Nang City · operated by Siri Nono',
      'chat.fab': '💬 Ask Siri Nono', 'chat.title': 'Siri Nono shopping assistant', 'chat.placeholder': 'Ask about a product, price, nearest shop...', 'chat.send': 'Send',
      'chat.hello': 'Hi! What do you need? I will find the nearest shops and prices from the map\'s real data.',
      'chat.modeAi': 'AI assistant · answers from shop data', 'chat.modeBasic': 'Product finder (AI not enabled)', 'chat.open': 'View shop',
      'chat.q1': 'Nearest Tiger beer', 'chat.q2': 'Vouchers', 'chat.q3': 'How to buy', 'chat.q4': 'Personal shopping', 'chat.error': 'Could not send, please try again shortly.',
      'chat.howto': 'How to buy: 1) Type a product in the search box  2) Pick a shop and tap Order  3) Enter phone, address, payment and track it under "Track order".',
      'chat.noVoucher': 'No active vouchers right now.',
      'errand.title': 'Personal shopping', 'errand.subtitle': 'Send a list, the shop quotes, it buys only after you agree. Goods are charged by the real receipt.',
      'errand.tabNew': 'New list', 'errand.tabMine': 'My requests', 'errand.shop': 'Shop offering the service', 'errand.noShop': 'No shop near you offers personal shopping yet.',
      'errand.items': 'Shopping list', 'errand.itemName': 'Item', 'errand.qty': 'Qty', 'errand.unit': 'Unit', 'errand.note': 'Note (size, freshness, brand...)', 'errand.maxPrice': 'Max price/unit',
      'errand.addItem': '+ Add item', 'errand.budget': 'Max budget (VND)', 'errand.deliverAt': 'Deliver at', 'errand.name': 'Full name', 'errand.phone': 'Phone', 'errand.address': 'Delivery address',
      'errand.receiveNote': 'Receiving instructions', 'errand.payment': 'Pay on delivery', 'errand.cod': 'Cash', 'errand.transfer': 'Bank transfer', 'errand.location': 'Pinned delivery location',
      'errand.rules': 'No prescription medicine, gold/jewellery, expensive electronics or prohibited goods. The shop quotes first and buys only after you agree. Real goods cost never exceeds the quote you accepted.',
      'otp.title': 'Verify phone number', 'otp.desc': 'A 6-digit code will be sent by SMS to', 'otp.send': 'Send code', 'otp.resend': 'Resend code', 'otp.confirm': 'Confirm', 'otp.cancel': 'Later', 'otp.sent': 'Code sent, valid for 5 minutes.', 'otp.dev': 'Test mode (SMS not configured), code:', 'otp.ok': 'Phone number verified.', 'otp.badPhone': 'Enter a 10-digit phone number first.', 'errand.verifyPhone': '🔐 Verify phone (returning customers get a higher limit)', 'errand.phoneVerified': '✅ Phone verified', 'errand.submit': 'Send request', 'errand.sent': 'List sent! The shop will quote soon.', 'errand.none': 'No personal-shopping requests on this device yet.',
      'errand.accept': '✅ Accept quote', 'errand.cancel': 'Cancel request', 'errand.refresh': '🔄 Refresh', 'errand.receipt': 'View receipt photo',
      'errand.quoted': 'Quoted', 'errand.actual': 'Actual', 'errand.unavailable': 'Not available', 'errand.goods': 'Goods', 'errand.serviceFee': 'Service fee', 'errand.shipFee': 'Delivery fee',
      'errand.total': 'Total', 'errand.overMax': 'above your max price', 'errand.overBudget': 'Quote is above your budget',
      'errand.st.REQUESTED': 'Awaiting quote', 'errand.st.QUOTED': 'Quoted', 'errand.st.ACCEPTED': 'Accepted', 'errand.st.BUYING': 'Buying', 'errand.st.DELIVERING': 'Delivering', 'errand.st.COMPLETED': 'Completed', 'errand.st.CANCELLED': 'Cancelled', 'errand.st.REJECTED': 'Declined'
    },
    zh: {
      'nav.home': '首页', 'nav.map': '地图', 'nav.track': '查询订单', 'nav.cart': '购物车', 'nav.merchant': '商家入口', 'nav.errand': '代购',
      'search.placeholder': '搜索商品（例如：Tiger 啤酒、椰子、奶茶……）', 'search.submit': '搜索',
      'layer.street': '🗺️ 2D 街道', 'layer.satellite': '🛰️ 卫星', 'layer.3d': '🏔️ 3D 地形',
      'home.badge': 'Siri Nono · 升田乡（Thăng Điền）周边 50 公里',
      'home.title': '升田乡周边购物 —— 离家近、价格清楚、送货上门',
      'home.subtitle': '找到所需商品，查看单价和运费，直接向已认证的会员商店下单。',
      'home.searchPlaceholder': '您想买什么？例如：Tiger 啤酒、椰子、水管……',
      'home.searchBtn': '搜索附近', 'home.openMap': '🗺️ 打开地图', 'home.openErrand': '🛒 代购', 'home.registerShop': '🏪 免费开店',
      'home.stat.shops': '家已认证商店', 'home.stat.products': '件标价商品', 'home.stat.radius': '服务半径', 'home.stat.fee': '买家平台费',
      'home.categories': '商品分类', 'home.vouchers': '进行中的优惠券', 'home.nearby': '附近商店', 'home.bestsellers': '热销（按已送达订单）',
      'home.seeAll': '在地图上查看 →', 'home.save': '领取', 'home.saved': '已领取 ✓', 'home.shopsCount': '家', 'home.sold': '已售',
      'home.steps': '三步购物', 'home.step1': '查找附近商品，比较价格和距离', 'home.step2': '直接下单，无需注册', 'home.step3': '收货时付现金或转账，四步跟踪订单',
      'home.errandTitle': '代购服务', 'home.errandText': '发送购物清单 —— 商店报价，您同意后才购买 —— 附发票送货上门。', 'home.errandBtn': '发送代购清单',
      'home.shopTitle': '商家专区', 'home.shop1': '在 2D / 卫星 / 3D 地图上标记店铺', 'home.shop2': 'VietQR 货款直达您的账户', 'home.shop3': '新订单提醒，自定运费、优惠券和积分',
      'home.faq': '常见问题',
      'home.q1': '下单要收费吗？', 'home.a1': '不收费。您只需支付货款和商店公布的运费。',
      'home.q2': '地图上的商店可靠吗？', 'home.a2': '只有经管理员审核的商店才能接单。参考商户会标注“未认证”。',
      'home.q3': '如何付款？', 'home.a3': '货到付现、收货后转账，或立即扫 VietQR。',
      'home.q4': '退换货和保修？', 'home.a4': '每件商品下单前都会显示商店的保修 / 退换政策。',
      'home.q5': '如何开店？', 'home.a5': '点击“免费开店”，标记位置并录入商品，审核通过后即显示在地图上。',
      'home.footer': '升田乡销售地图 · 岘港市 · 由 Siri Nono 运营',
      'chat.fab': '💬 问 Siri Nono', 'chat.title': 'Siri Nono 购物助手', 'chat.placeholder': '询问商品、价格、最近的商店……', 'chat.send': '发送',
      'chat.hello': '您好！您想买什么？我会根据地图的真实数据查找最近的商店和价格。',
      'chat.modeAi': 'AI 助手 · 根据商店数据回答', 'chat.modeBasic': '商品查找助手（AI 未启用）', 'chat.open': '查看商店',
      'chat.q1': '最近的 Tiger 啤酒', 'chat.q2': '优惠券', 'chat.q3': '如何购买', 'chat.q4': '代购', 'chat.error': '发送失败，请稍后再试。',
      'chat.howto': '购买方式：1）在搜索框输入商品  2）选择商店并点击下单  3）填写电话、地址和付款方式，在“查询订单”中跟踪。',
      'chat.noVoucher': '目前没有进行中的优惠券。',
      'errand.title': '代购', 'errand.subtitle': '发送清单，商店报价，您同意后才购买。货款按实际发票计算。',
      'errand.tabNew': '发送清单', 'errand.tabMine': '我的代购', 'errand.shop': '提供代购的商店', 'errand.noShop': '附近暂无商店提供代购服务。',
      'errand.items': '购物清单', 'errand.itemName': '商品', 'errand.qty': '数量', 'errand.unit': '单位', 'errand.note': '备注（规格、新鲜度、品牌……）', 'errand.maxPrice': '最高单价',
      'errand.addItem': '+ 添加商品', 'errand.budget': '最高预算（越南盾）', 'errand.deliverAt': '期望送达时间', 'errand.name': '姓名', 'errand.phone': '电话', 'errand.address': '收货地址',
      'errand.receiveNote': '收货说明', 'errand.payment': '收货时付款', 'errand.cod': '现金', 'errand.transfer': '转账', 'errand.location': '已标记的收货位置',
      'errand.rules': '不代购处方药、金银珠宝、高价电子产品及违禁品。商店先报价，您同意后才购买。实际货款不会超过您确认的报价。',
      'otp.title': '验证手机号', 'otp.desc': '6位验证码将通过短信发送至', 'otp.send': '发送验证码', 'otp.resend': '重新发送', 'otp.confirm': '确认', 'otp.cancel': '稍后', 'otp.sent': '验证码已发送，5分钟内有效。', 'otp.dev': '测试模式（未配置短信），验证码：', 'otp.ok': '手机号已验证。', 'otp.badPhone': '请先输入10位手机号。', 'errand.verifyPhone': '🔐 验证手机号（老客户额度更高）', 'errand.phoneVerified': '✅ 手机号已验证', 'errand.submit': '发送代购请求', 'errand.sent': '清单已发送！商店将尽快报价。', 'errand.none': '此设备上还没有代购请求。',
      'errand.accept': '✅ 同意报价', 'errand.cancel': '取消请求', 'errand.refresh': '🔄 刷新', 'errand.receipt': '查看发票照片',
      'errand.quoted': '报价', 'errand.actual': '实际', 'errand.unavailable': '买不到', 'errand.goods': '货款', 'errand.serviceFee': '代购费', 'errand.shipFee': '运费',
      'errand.total': '合计', 'errand.overMax': '超过最高价', 'errand.overBudget': '报价超出您的预算',
      'errand.st.REQUESTED': '等待报价', 'errand.st.QUOTED': '已报价', 'errand.st.ACCEPTED': '已确认', 'errand.st.BUYING': '采购中', 'errand.st.DELIVERING': '配送中', 'errand.st.COMPLETED': '已完成', 'errand.st.CANCELLED': '已取消', 'errand.st.REJECTED': '商店已拒绝'
    }
  };
  const KEY = 'siri_lang';
  let lang = localStorage.getItem(KEY);
  if (!DICT[lang]) lang = 'vi';

  function t(key) {
    return (DICT[lang] && DICT[lang][key]) || DICT.vi[key] || key;
  }
  function apply(root) {
    const scope = root || document;
    scope.querySelectorAll('[data-i18n]').forEach((el) => {
      el.textContent = t(el.getAttribute('data-i18n'));
    });
    scope.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
      el.setAttribute('placeholder', t(el.getAttribute('data-i18n-placeholder')));
    });
    document.documentElement.lang = lang === 'zh' ? 'zh-Hans' : lang;
  }
  function setLang(next) {
    if (!DICT[next]) return;
    lang = next;
    localStorage.setItem(KEY, next);
    apply();
    document.dispatchEvent(new CustomEvent('siri:lang', { detail: { lang } }));
  }
  window.SiriI18n = { t, apply, setLang, get lang() { return lang; }, languages: [['vi', 'Tiếng Việt'], ['en', 'English'], ['zh', '中文']] };
})();

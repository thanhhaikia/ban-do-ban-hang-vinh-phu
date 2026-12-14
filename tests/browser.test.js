'use strict';

/**
 * Real-browser checks (Playwright, headless Chromium) for the cart / promotions wiring that lives in the page:
 * localStorage, DOM clicks and requests that overlap. Usage: npm run test:browser (own server + temp DB).
 * Vouchers and points are answered by the test itself, so no shop data is changed.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const tempDbPath = path.join(os.tmpdir(), `vinhphu-browser-${process.pid}-${Date.now()}.json`);
const tempSqlitePath = tempDbPath.replace(/\.json$/, '.sqlite');
process.env.DB_PATH = tempDbPath;
process.env.AUTH_SECRET = 'browser-ephemeral-secret-' + Date.now();
process.env.TELEGRAM_PILOT_SHOPS = '*';
process.env.ZALO_PILOT_SHOPS = '*';
process.env.WEBPUSH_PILOT_SHOPS = '*';
{
  const vk = require('web-push').generateVAPIDKeys();
  process.env.WEBPUSH_VAPID_PUBLIC = vk.publicKey;
  process.env.WEBPUSH_VAPID_PRIVATE = vk.privateKey;
  process.env.WEBPUSH_SUBJECT = 'mailto:qa@sirinono.vn';
}
process.env.ADMIN_USER = 'admin';
process.env.ADMIN_PASS = 'admin123';

const { startServer } = require('../server/index');
const { chromium } = require('playwright');

let passed = 0;
function assert(cond, msg) {
  if (!cond) throw new Error('ASSERT FAIL: ' + msg);
  passed++;
  console.log('PASS:', msg);
}

const VOUCHER = { code: 'SAME10', state: 'RUNNING', minOrder: 0, type: 'FIXED_AMOUNT', value: 10000, maxDiscount: 0, summary: 'Giảm 10.000đ', startAt: Date.now() - 1e6, endAt: Date.now() + 1e9, remaining: null };
const LOYALTY = { enabled: true, earnPerVnd: 10000, pointValueVnd: 1000, minRedeemPoints: 1, maxRedeemPercent: 50 };

(async () => {
  const srv = await startServer(0);
  const base = `http://127.0.0.1:${srv.address().port}`;
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ locale: 'vi-VN' });
    const page = await ctx.newPage();
    let shopDelay = 0;
    const balances = { '0901234567': 40, '0907654321': 7 };
    await page.route('**/api/shops/*/vouchers', (r) => r.fulfill({ json: { vouchers: [VOUCHER], loyalty: LOYALTY } }));
    await page.route('**/api/loyalty/balance', (r) => {
      const phone = JSON.parse(r.request().postData() || '{}').customerPhone;
      return r.fulfill({ json: { verified: true, balance: balances[phone] || 0, pendingPoints: 0 } });
    });
    await page.route(/\/api\/shops\/[^/]+$/, async (r) => {
      if (shopDelay) await new Promise((res) => setTimeout(res, shopDelay));
      return r.continue();
    });
    const boot = async () => {
      await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.SiriApp && window.SiriCartLogic && window.SiriOtp);
      await page.evaluate(() => (window.SiriOtp.token = () => 'test-token'));
    };
    await boot();

    // two shops that each sell something in stock
    const shops = await page.evaluate(async () => {
      const out = [];
      for (let i = 1; i <= 9 && out.length < 2; i++) {
        try {
          const d = await window.SiriApp.apiRequest('/api/shops/shop-0' + i);
          const p = (d.products || d.shop.products || []).find((x) => x.inStock !== false && Number(x.stockQty) >= 5);
          if (p) out.push({ id: d.shop.id, productId: p.id });
        } catch (_) {}
      }
      return out;
    });
    assert(shops.length === 2, 'B1. two seeded shops with stock are available to the browser test');
    const [A, B] = shops;

    const add = (shop, qty) =>
      page.evaluate(
        async ({ shop, qty }) => {
          const d = await window.SiriApp.apiRequest('/api/shops/' + shop.id);
          const p = (d.products || d.shop.products).find((x) => x.id === shop.productId);
          return window.SiriApp.addProductToCart(d.shop, p, qty, null, { silent: true, forceSwitchShop: true });
        },
        { shop, qty }
      );
    const promo = () => page.evaluate(() => JSON.parse(JSON.stringify(window.SiriApp.state.checkoutPromo)));

    // 1) cart of shop A saved on the device, page loaded again, voucher + points picked, then an item of shop B
    await add(A, 2);
    assert(await page.evaluate(() => JSON.parse(localStorage.getItem('vp_cart_v1')).items.length === 1), 'B2. the cart is saved on the device');
    await boot();
    assert(await page.evaluate((id) => window.SiriApp.state.cart.shopId === id, A.id), 'B3. after a page load the cart of shop A is back from the device');
    await page.evaluate(() => window.SiriApp.openCheckoutModal());
    await page.fill('#custPhone', '0901234567');
    await page.dispatchEvent('#custPhone', 'change');
    await page.click('[data-voucher-code="SAME10"]');
    await page.waitForSelector('#chkUsePoints');
    await page.check('#chkUsePoints');
    const picked = await promo();
    assert(picked.voucherCode === 'SAME10' && picked.usePoints === true && picked.balance === 40, 'B4. voucher and points are picked by clicking in the checkout of the restored cart');
    await add(B, 1);
    const moved = await promo();
    assert(
      moved.voucherCode === '' && moved.usePoints === false && moved.balance === null && (await page.evaluate((id) => window.SiriApp.state.cart.shopId === id, B.id)),
      'B5. adding an item of shop B clears the voucher and the points choice (same voucher code exists at B)'
    );

    // 2) another phone number never shows the balance of the first one
    await page.evaluate(() => window.SiriApp.openCheckoutModal());
    await page.fill('#custPhone', '0901234567');
    await page.dispatchEvent('#custPhone', 'change');
    await page.waitForFunction(() => window.SiriApp.state.checkoutPromo.balance === 40);
    let release;
    const hold = new Promise((res) => (release = res));
    await page.unroute('**/api/loyalty/balance');
    await page.route('**/api/loyalty/balance', async (r) => {
      await hold;
      const phone = JSON.parse(r.request().postData() || '{}').customerPhone;
      return r.fulfill({ json: { verified: true, balance: balances[phone] || 0, pendingPoints: 0 } });
    });
    await page.fill('#custPhone', '0907654321');
    await page.dispatchEvent('#custPhone', 'change');
    const whileWaiting = await promo();
    release();
    await page.waitForFunction(() => window.SiriApp.state.checkoutPromo.balance === 7);
    assert(whileWaiting.balance === null, 'B6. changing the phone number drops the old balance at once; the new number gets its own balance');

    // 3) the customer edits the cart while a reload is waiting for the server
    shopDelay = 600;
    const edited = await page.evaluate(async () => {
      const A = window.SiriApp;
      const pending = A.reloadCartPrices();
      A.state.cart.items[0].quantity = 4;
      const changes = await pending;
      return { changes, qty: A.state.cart.items[0].quantity, lines: A.state.cart.items.length };
    });
    shopDelay = 0;
    assert(Array.isArray(edited.changes) && edited.changes.length === 0 && edited.qty === 4 && edited.lines === 1, 'B7. a cart edited during a reload is not overwritten by that reload');

    // 4) a reload of an untouched cart keeps the voucher the customer picked
    await page.click('[data-voucher-code="SAME10"]');
    const kept = await page.evaluate(async () => {
      const A = window.SiriApp;
      const changes = await A.reloadCartPrices();
      return { changes, code: A.state.checkoutPromo.voucherCode, shown: document.getElementById('checkoutVoucherDiscount').textContent };
    });
    assert(kept.code === 'SAME10' && kept.changes.length === 0 && /10\.000/.test(kept.shown), 'B8. reloading the cart keeps the picked voucher and still shows its discount');

    // 5) "use my points" ticked for one phone number is not carried to the next number
    await page.unroute('**/api/loyalty/balance');
    await page.route('**/api/loyalty/balance', (r) => {
      const phone = JSON.parse(r.request().postData() || '{}').customerPhone;
      return r.fulfill({ json: { verified: true, balance: balances[phone] || 0, pendingPoints: 0 } });
    });
    await page.waitForSelector('#chkUsePoints');
    await page.check('#chkUsePoints');
    const ticked = (await promo()).usePoints;
    await page.fill('#custPhone', '0901234567');
    await page.dispatchEvent('#custPhone', 'change');
    await page.waitForFunction(() => window.SiriApp.state.checkoutPromo.balance === 40);
    assert(ticked === true && (await promo()).usePoints === false && !(await page.isChecked('#chkUsePoints')), 'B9. after the phone number changes the new number\'s points are not used until the customer ticks again');

    // 6) the server answers with an error: the balance leaves the screen; no answer at all (offline) keeps it
    await page.check('#chkUsePoints');
    await page.unroute('**/api/loyalty/balance');
    await page.route('**/api/loyalty/balance', (r) => r.abort());
    await page.evaluate(() => window.SiriApp.reloadCartPrices());
    const offline = await promo();
    await page.unroute('**/api/loyalty/balance');
    await page.route('**/api/loyalty/balance', (r) => r.fulfill({ status: 500, json: { error: 'x' } }));
    await page.evaluate(() => window.SiriApp.reloadCartPrices());
    const failed = await promo();
    assert(offline.balance === 40 && offline.usePoints === true && failed.balance === null && failed.usePoints === false && (await page.$('#chkUsePoints')) === null, 'B10. an error answer from the server removes the balance and the points choice; being offline keeps them');

    // 7) a shop owner signs in: the dashboard is on screen and the Telegram box walks through link, test, unlink
    let tgLinked = false;
    const tgState = () => ({ available: true, botUsername: 'sirinono_bot', linked: tgLinked, linkedAt: tgLinked ? new Date().toISOString() : null, unlinkedReason: null, codePending: false, pending: 0, failed: 0 });
    await page.route('**/api/shops/me/telegram', (r) => {
      if (r.request().method() === 'DELETE') tgLinked = false;
      return r.fulfill({ json: tgState() });
    });
    await page.route('**/api/shops/me/telegram/link-code', (r) => r.fulfill({ status: 201, json: { code: 'AB12CD34EF', ...tgState() } }));
    await page.route('**/api/shops/me/telegram/test', (r) => r.fulfill({ status: 202, json: { queued: true } }));
    page.on('dialog', (d) => d.accept());
    await boot();
    await page.evaluate(() => document.getElementById('merchantBtnLabel').closest('button').click());
    await page.fill('#loginIdentifier', '0905111222');
    await page.fill('#loginPassword', '123456');
    await page.evaluate(() => document.getElementById('merchantLoginForm').requestSubmit());
    await page.waitForSelector('#merchantDashboardView', { state: 'visible' });
    await page.click('[data-dash-tab="profile"]');
    await page.waitForFunction(() => /Chưa liên kết/.test(document.getElementById('telegramStatus').textContent));
    await page.click('#btnTelegramCode');
    await page.waitForSelector('#telegramCodeBox', { state: 'visible' });
    const codeText = await page.textContent('#telegramCodeBox');
    const codeHref = await page.getAttribute('#telegramCodeBox a', 'href');
    tgLinked = true;
    await page.click('#btnTelegramReload');
    await page.waitForFunction(() => /Đã liên kết/.test(document.getElementById('telegramStatus').textContent));
    const linkedButtons = (await page.isVisible('#btnTelegramTest')) && (await page.isVisible('#btnTelegramUnlink'));
    await page.click('#btnTelegramUnlink');
    await page.waitForFunction(() => /Chưa liên kết/.test(document.getElementById('telegramStatus').textContent));
    assert(/AB12CD34EF/.test(codeText) && codeHref === 'https://t.me/sirinono_bot?start=AB12CD34EF' && linkedButtons && !/chatId/i.test(await page.textContent('#telegramBox')), 'B11. a signed-in shop sees its dashboard; the Telegram box shows the one-time code, the linked state and unlinks');

    // 8) the shop channel through real clicks only, on a phone-sized screen: no internal function is called, nothing is un-hidden by the test
    {
      const phone = await browser.newContext({ locale: 'vi-VN', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
      const p2 = await phone.newPage();
      p2.on('dialog', (d) => d.accept());
      const errors = [];
      p2.on('pageerror', (e) => errors.push(String(e)));
      await p2.goto(base + '/');
      const login = async (id) => {
        if (!(await p2.isVisible('#merchantLoginForm'))) await p2.click('#btnOpenMerchant');
        await p2.waitForSelector('#merchantLoginForm', { state: 'visible' });
        await p2.fill('#loginIdentifier', id);
        await p2.fill('#loginPassword', '123456');
        await p2.click('#merchantLoginForm button[type="submit"]');
        await p2.waitForSelector('#merchantDashboardView', { state: 'visible' });
      };
      await login('0905111222');
      const guestHidden = !(await p2.isVisible('#merchantLoginForm'));
      const panes = {};
      for (const [tab, pane] of [['orders', '#dashTabOrders'], ['promo', '#dashTabPromo'], ['errands', '#dashTabErrands'], ['profile', '#dashTabProfile'], ['products', '#dashTabProducts']]) {
        await p2.click(`[data-dash-tab="${tab}"]`);
        await p2.waitForSelector(pane, { state: 'visible' });
        panes[tab] = await p2.isVisible(pane);
      }
      const shop1 = await p2.inputValue('#profShopName');
      const tgBox = await p2.textContent('#telegramStatus');
      // add a product through the form
      const before = Number(await p2.textContent('#dashProductCount'));
      await p2.click('#btnToggleAddProduct');
      await p2.waitForSelector('#productCrudForm', { state: 'visible' });
      await p2.fill('#prodName', 'Mặt hàng kiểm thử B12');
      await p2.fill('#prodUnit', 'Cái');
      await p2.fill('#prodPrice', '12000');
      await p2.fill('#prodStockQty', '7');
      await p2.click('#productCrudForm button[type="submit"]');
      await p2.waitForFunction((n) => Number(document.getElementById('dashProductCount').textContent) === n + 1, before);
      const listed = /Mặt hàng kiểm thử B12/.test(await p2.textContent('#dashProductsList'));
      // close, reopen: still signed in and on the dashboard
      await p2.click('#merchantModalBackdrop .btn-icon-close');
      await p2.waitForSelector('#merchantDashboardView', { state: 'hidden' });
      await p2.click('#btnOpenMerchant');
      await p2.waitForSelector('#merchantDashboardView', { state: 'visible' });
      // sign out, sign in as another shop: its own name, no leftover Telegram code
      await p2.click('[data-dash-tab="profile"]');
      await p2.click('#btnMerchantLogout');
      await p2.waitForSelector('#merchantDashboardView', { state: 'hidden' });
      await login('0905222333');
      await p2.click('[data-dash-tab="profile"]');
      await p2.waitForSelector('#dashTabProfile', { state: 'visible' });
      const shop2 = await p2.inputValue('#profShopName');
      const codeHidden = !(await p2.isVisible('#telegramCodeBox'));
      const fits = await p2.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2);
      await phone.close();
      assert(
        guestHidden && Object.values(panes).every(Boolean) && shop1 && shop2 && shop1 !== shop2 && /chưa bật|Chưa liên kết/.test(tgBox) && listed && codeHidden && fits && errors.length === 0,
        'B12. on a phone screen, by real clicks only: shop signs in and sees the dashboard, every tab opens, a product is added through the form, the window closes and reopens, sign-out then another shop shows that shop with no leftover Telegram code, no page error, no sideways scroll'
      );
    }

    // 9) the same box against the real server (the chat app is faked in-process): a real code, a move to another chat, a late answer
    {
      const tg = require('../server/telegram');
      tg.setTransport(async (method) => {
        if (method === 'getMe') return { status: 200, data: { ok: true, result: { username: 'b13_bot' } } };
        return { status: 200, data: { ok: true, result: method === 'getUpdates' ? [] : { message_id: 1 } } };
      });
      const phone = await browser.newContext({ locale: 'vi-VN', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
      const p3 = await phone.newPage();
      const errors = [];
      p3.on('pageerror', (e) => errors.push(String(e)));
      await p3.goto(base + '/');
      const login = async (id) => {
        if (!(await p3.isVisible('#merchantLoginForm'))) await p3.click('#btnOpenMerchant');
        await p3.waitForSelector('#merchantLoginForm', { state: 'visible' });
        await p3.fill('#loginIdentifier', id);
        await p3.fill('#loginPassword', '123456');
        await p3.click('#merchantLoginForm button[type="submit"]');
        await p3.waitForSelector('#merchantDashboardView', { state: 'visible' });
        await p3.click('[data-dash-tab="profile"]');
        await p3.waitForSelector('#dashTabProfile', { state: 'visible' });
      };
      const reload = async () => {
        const done = p3.waitForResponse((r) => /\/api\/shops\/me\/telegram$/.test(r.url()) && r.request().method() === 'GET');
        await p3.click('#btnTelegramReload');
        await done;
        await p3.waitForTimeout(100);
      };
      const shownCode = async () => ((await p3.isVisible('#telegramCodeBox')) ? (await p3.textContent('#telegramCodeBox strong')).trim() : '');
      const getCode = async () => {
        const done = p3.waitForResponse((r) => /telegram\/link-code$/.test(r.url()));
        await p3.click('#btnTelegramCode');
        await done;
        await p3.waitForSelector('#telegramCodeBox strong', { state: 'visible' });
        return shownCode();
      };
      await login('0905111222');
      await p3.waitForFunction(() => /Chưa liên kết/.test(document.getElementById('telegramStatus').textContent));
      const code1 = await getCode();
      await reload();
      const staysWhileWaiting = (await shownCode()) === code1;
      tg.applyUpdates([{ update_id: 7001, message: { chat: { id: 4101, type: 'private' }, text: code1 } }]);
      await reload();
      await p3.waitForFunction(() => /Đã liên kết/.test(document.getElementById('telegramStatus').textContent));
      const goneOnceLinked = (await shownCode()) === '';
      // move to another chat: the new code stays on screen across status checks, until it is used
      const code2 = await getCode();
      await reload();
      await reload();
      const staysWhenLinked = (await shownCode()) === code2 && code2 !== code1;
      tg.applyUpdates([{ update_id: 7002, message: { chat: { id: 4102, type: 'private' }, text: code2 } }]);
      await reload();
      const goneAfterMove = (await shownCode()) === '';
      // a late answer: the shop asks for a code, signs out before it arrives, and another shop signs in
      await p3.route('**/api/shops/me/telegram/link-code', async (r) => {
        await new Promise((res) => setTimeout(res, 1500));
        await r.continue();
      });
      await p3.click('#btnTelegramCode');
      await p3.click('#btnMerchantLogout');
      await p3.waitForSelector('#merchantDashboardView', { state: 'hidden' });
      await login('0905222333');
      await p3.waitForTimeout(2200);
      const lateNotShown = (await shownCode()) === '';
      await p3.unroute('**/api/shops/me/telegram/link-code');
      const code3 = await getCode();
      const ownCode = /^[0-9A-F]{10}$/.test(code3) && code3 !== code2;
      const fits = await p3.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2);
      await phone.close();
      tg.setTransport(null);
      assert(
        /^[0-9A-F]{10}$/.test(code1) && staysWhileWaiting && goneOnceLinked && staysWhenLinked && goneAfterMove && lateNotShown && ownCode && fits && errors.length === 0,
        'B13. on a phone screen against the real server: a real link code is shown and stays while waiting, disappears once linked; a code to move to another chat stays until used; a code answered after sign-out is not shown to the next shop'
      );
    }

    // 10) the Zalo box and the "which app first" choice, against the real server with both chat apps faked
    {
      const tg = require('../server/telegram');
      const zl = require('../server/zalo');
      tg.setTransport(async (method) => {
        if (method === 'getMe') return { status: 200, data: { ok: true, result: { id: 14, username: 'b14_bot' } } };
        return { status: 200, data: { ok: true, result: method === 'getUpdates' ? [] : { message_id: 1 } } };
      });
      zl.setTransport(async (method) => {
        if (method === 'getMe') return { status: 200, data: { ok: true, result: { id: 'zb14', account_name: 'Siri Nono B14' } } };
        if (method === 'getUpdates') return { status: 200, data: { ok: false, error_code: 408 } };
        return { status: 200, data: { ok: true, result: { message_id: 'z1' } } };
      });
      const phone = await browser.newContext({ locale: 'vi-VN', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
      const p4 = await phone.newPage();
      const errors = [];
      p4.on('pageerror', (e) => errors.push(String(e)));
      await p4.goto(base + '/');
      await p4.click('#btnOpenMerchant');
      await p4.waitForSelector('#merchantLoginForm', { state: 'visible' });
      await p4.fill('#loginIdentifier', '0905444555');
      await p4.fill('#loginPassword', '123456');
      await p4.click('#merchantLoginForm button[type="submit"]');
      await p4.waitForSelector('#merchantDashboardView', { state: 'visible' });
      await p4.click('[data-dash-tab="profile"]');
      await p4.waitForFunction(() => /Chưa liên kết/.test(document.getElementById('zaloStatus').textContent) && /Chưa liên kết/.test(document.getElementById('telegramStatus').textContent));
      const modeHiddenFirst = !(await p4.isVisible('#alertModeBox'));
      const codeFor = async (app, Btn) => {
        const done = p4.waitForResponse((r) => new RegExp(app + '/link-code$').test(r.url()));
        await p4.click(`#btn${Btn}Code`);
        await done;
        await p4.waitForSelector(`#${app}CodeBox strong`, { state: 'visible' });
        return (await p4.textContent(`#${app}CodeBox strong`)).trim();
      };
      const zCode = await codeFor('zalo', 'Zalo');
      const zText = await p4.textContent('#zaloCodeBox');
      const tgUntouched = !(await p4.isVisible('#telegramCodeBox'));
      zl.applyUpdates([{ event_name: 'message.text.received', message: { message_id: 'b14-1', from: { id: 'zu1', is_bot: false }, chat: { id: 'zu1', chat_type: 'PRIVATE' }, text: zCode } }]);
      await p4.click('#btnZaloReload');
      await p4.waitForFunction(() => /Đã liên kết/.test(document.getElementById('zaloStatus').textContent));
      const zLinked = !(await p4.isVisible('#zaloCodeBox')) && (await p4.isVisible('#btnZaloTest')) && !(await p4.isVisible('#alertModeBox'));
      const tCode = await codeFor('telegram', 'Telegram');
      tg.applyUpdates([{ update_id: 7101, message: { chat: { id: 4201, type: 'private' }, text: tCode } }]);
      await p4.click('#btnTelegramReload');
      await p4.waitForSelector('#alertModeBox', { state: 'visible' });
      const saved = p4.waitForResponse((r) => /\/api\/shops\/me\/alerts$/.test(r.url()) && r.request().method() === 'PUT');
      await p4.selectOption('#alertMode', 'zalo');
      const savedOk = (await saved).status() === 200;
      await p4.reload();
      await p4.click('#btnOpenMerchant');
      await p4.waitForSelector('#merchantDashboardView', { state: 'visible' });
      await p4.click('[data-dash-tab="profile"]');
      await p4.waitForSelector('#alertModeBox', { state: 'visible' });
      await p4.waitForFunction(() => document.getElementById('alertMode').value === 'zalo');
      const fits = await p4.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2);
      await phone.close();
      tg.setTransport(null);
      zl.setTransport(null);
      assert(
        modeHiddenFirst && /^[0-9A-F]{10}$/.test(zCode) && /Siri Nono B14/.test(zText) && tgUntouched && zLinked && tCode !== zCode && savedOk && fits && errors.length === 0,
        'B14. on a phone screen against the real server: the Zalo box shows its own code and the bot name, links, and leaves the Telegram box alone; once both apps are linked the shop chooses which comes first and the choice is kept after a reload; no page error, no sideways scroll'
      );
    }

    // 11) Web Push on a phone screen: guidance for Zalo and iPhone, turn on and test, an alert link checks the shop,
    // signing out ends the registration on the server and in the browser, another tab follows
    {
      const wp = require('../server/webpush');
      const store = require('../server/store');
      const cr = require('crypto');
      const sent = [];
      wp.setTransport(async (target, payload) => {
        sent.push({ ep: target.endpoint, payload: JSON.parse(payload) });
        return { statusCode: 201 };
      });
      const ec = cr.createECDH('prime256v1');
      ec.generateKeys();
      const fakeSub = { endpoint: 'https://fcm.googleapis.com/fcm/send/b15-' + Date.now(), keys: { p256dh: ec.getPublicKey().toString('base64url'), auth: cr.randomBytes(16).toString('base64url') } };
      const mobile = (extra = {}) => browser.newContext({ locale: 'vi-VN', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, ...extra });
      const signIn = async (pg) => {
        await pg.waitForSelector('#merchantLoginForm', { state: 'visible' });
        await pg.fill('#loginIdentifier', '0905444555');
        await pg.fill('#loginPassword', '123456');
        await pg.click('#merchantLoginForm button[type="submit"]');
        await pg.waitForSelector('#merchantDashboardView', { state: 'visible' });
      };
      const guideFor = async (userAgent) => {
        const c = await mobile({ userAgent });
        const pg = await c.newPage();
        await pg.goto(base + '/');
        await pg.click('#btnOpenMerchant');
        await signIn(pg);
        await pg.click('[data-dash-tab="profile"]');
        await pg.waitForFunction(() => !document.getElementById('webpushGuide').classList.contains('hidden'));
        const r = { guide: await pg.textContent('#webpushGuide'), on: await pg.isVisible('#btnWebpushOn') };
        await c.close();
        return r;
      };
      const zalo = await guideFor('Mozilla/5.0 (Linux; Android 13; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36 Zalo android/12345 ZaloTheme/light');
      const iph = await guideFor('Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1');
      const guidesOk = /Mở bằng trình duyệt/.test(zalo.guide) && !zalo.on && /Thêm vào MH chính/.test(iph.guide) && !iph.on;

      const phone = await mobile();
      // headless Chromium has no push service: the browser's push address is played by the test, the server is real
      await phone.addInitScript((fs) => {
        // headless Chromium answers "denied" for notifications whatever is granted: the shop's "Allow" is played too
        Object.defineProperty(Notification, 'permission', { get: () => 'granted' });
        Notification.requestPermission = async () => 'granted';
        let current = null;
        const make = (key) => ({
          endpoint: fs.endpoint,
          options: { applicationServerKey: key },
          toJSON: () => ({ endpoint: fs.endpoint, expirationTime: null, keys: fs.keys }),
          unsubscribe: async () => {
            current = null;
            window.__unsubs = (window.__unsubs || 0) + 1;
            return true;
          }
        });
        PushManager.prototype.getSubscription = async function () {
          return current;
        };
        PushManager.prototype.subscribe = async function (o) {
          const k = o.applicationServerKey;
          current = make(k instanceof ArrayBuffer ? k : k.buffer.slice(k.byteOffset, k.byteOffset + k.byteLength));
          return current;
        };
      }, fakeSub);
      const p5 = await phone.newPage();
      const errors = [];
      p5.on('pageerror', (e) => errors.push(String(e)));
      // opened from an alert while signed out: sign-in first, the link leaves the address bar, nothing from it is shown
      await p5.goto(base + '/?merchantOrder=NOPE123');
      await p5.waitForSelector('#merchantLoginForm', { state: 'visible' });
      const cleaned = new URL(p5.url()).search === '';
      await signIn(p5);
      await p5.waitForFunction(() => !document.getElementById('dashTabOrders').classList.contains('hidden') && /không thuộc cửa hàng/.test(document.getElementById('toastContainer').textContent));

      await p5.click('[data-dash-tab="profile"]');
      await p5.waitForSelector('#btnWebpushOn', { state: 'visible' });
      const reg = p5.waitForResponse((r) => /\/api\/shops\/me\/webpush$/.test(r.url()) && r.request().method() === 'POST');
      await p5.click('#btnWebpushOn');
      const regOk = (await reg).status() === 200;
      await p5.waitForFunction(() => /máy này/.test(document.getElementById('webpushDevices').textContent));
      const owner = await p5.evaluate(() => JSON.parse(localStorage.getItem('vp_push_owner_v1') || 'null'));
      const subsNow = () => (store.loadDb().pushSubscriptions || []).filter((s) => s.endpoint === fakeSub.endpoint);
      const onServer = subsNow().length === 1 && !!owner && subsNow()[0].shopId === owner.shopId && subsNow()[0].id === owner.deviceId;
      const swOk = await p5.evaluate(async () => !!(await navigator.serviceWorker.getRegistration('/')));
      const offShown = await p5.isVisible('#btnWebpushOff');
      // the service worker reads this to decide whether an alert may show order details
      const idbOn = (await p5.evaluate(() => new Promise((res) => { const r = indexedDB.open('siri-push', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => { const g = r.result.transaction('kv').objectStore('kv').get('device'); g.onsuccess = () => { r.result.close(); res(g.result || null); }; }; }))) === owner.deviceId;

      await p5.click(`[data-webpush-test="${owner.deviceId}"]`);
      await p5.waitForFunction(() => /Đã đưa thông báo thử vào hàng chờ/.test(document.getElementById('toastContainer').textContent));
      await wp.processOutbox();
      const testOk = sent.some((x) => x.ep === fakeSub.endpoint && x.payload.url === '/?merchant=1');

      // the server forgets this device behind the page's back (Admin removal, password change): the browser lets it go too
      await p5.evaluate((id) => fetch('/api/shops/me/webpush/remove', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + localStorage.getItem('vp_merchant_token_v1') }, body: JSON.stringify({ id }) }), owner.deviceId);
      await p5.click('#btnWebpushReload');
      await p5.waitForFunction(() => window.__unsubs >= 1 && !localStorage.getItem('vp_push_owner_v1'));
      const idbGone = (await p5.evaluate(() => new Promise((res) => { const r = indexedDB.open('siri-push', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => { const g = r.result.transaction('kv').objectStore('kv').get('device'); g.onsuccess = () => { r.result.close(); res(g.result || null); }; }; }))) === null;
      await p5.waitForSelector('#btnWebpushOn', { state: 'visible' });
      const reg2 = p5.waitForResponse((r) => /\/api\/shops\/me\/webpush$/.test(r.url()) && r.request().method() === 'POST');
      await p5.click('#btnWebpushOn');
      const forgottenOk = idbGone && (await reg2).status() === 200;
      await p5.waitForFunction(() => /máy này/.test(document.getElementById('webpushDevices').textContent) && !!localStorage.getItem('vp_push_owner_v1'));
      await p5.evaluate(() => (window.__unsubs = 0));

      // a second tab of the same shop, then sign-out in the first one
      const p6 = await phone.newPage();
      await p6.goto(base + '/');
      await p6.waitForFunction(() => /^Shop:/.test(document.getElementById('merchantBtnLabel').textContent));
      // the second tab asks for its orders, the answer comes late: by then the first tab has signed out
      await p6.route('**/api/shops/me/orders', async (route) => {
        await new Promise((r) => setTimeout(r, 2500));
        const late = { id: 'ord_late', orderCode: 'VP-LATE01', shopId: owner.shopId, status: 'PENDING', paymentStatus: 'UNPAID', paymentMethod: 'COD', customerName: 'Khach Tre', customerPhone: '0900000001', deliveryAddress: 'Thon Tre', items: [], subtotal: 1000, shippingFee: 0, totalAmount: 1000, createdAt: new Date().toISOString() };
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ orders: [late] }) }).catch(() => {});
      });
      const ordersAsked = p6.waitForRequest((r) => /\/api\/shops\/me\/orders$/.test(r.url()));
      await p6.click('#btnOpenMerchant');
      await p6.waitForSelector('#merchantDashboardView', { state: 'visible' });
      await p6.click('[data-dash-tab="orders"]');
      await ordersAsked;
      const listBefore = await p6.textContent('#dashOrdersList');
      const lateAnswer = p6.waitForResponse((r) => /\/api\/shops\/me\/orders$/.test(r.url()));
      // an alert already on screen (it may show the order) is closed on sign-out
      await p5.evaluate(() => {
        ServiceWorkerRegistration.prototype.getNotifications = async () => [{ close: () => (window.__closedAlerts = (window.__closedAlerts || 0) + 1) }];
      });
      const hadList = (await p5.innerHTML('#dashOrdersList')).trim() !== '';
      await p5.click('#btnMerchantLogout');
      await p5.waitForFunction(() => window.__unsubs >= 1 && !localStorage.getItem('vp_push_owner_v1'));
      const pageCleared = hadList && (await p5.evaluate(() => document.getElementById('dashOrdersList').innerHTML === '' && document.getElementById('webpushDevices').innerHTML === '' && window.__closedAlerts >= 1));
      const idbOff = (await p5.evaluate(() => new Promise((res) => { const r = indexedDB.open('siri-push', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => { const g = r.result.transaction('kv').objectStore('kv').get('device'); g.onsuccess = () => { r.result.close(); res(g.result || null); }; }; }))) === null;
      for (let i = 0; i < 50 && subsNow().length; i++) await new Promise((r) => setTimeout(r, 100));
      const goneOnServer = subsNow().length === 0;
      await p6.waitForFunction(() => document.getElementById('merchantBtnLabel').textContent === 'Kênh Chủ Shop');
      await lateAnswer;
      await p6.waitForTimeout(300);
      const lateIgnored = !/VP-LATE01|Khach Tre/.test(await p6.textContent('#dashOrdersList')) && (await p6.textContent('#dashOrdersList')) === listBefore && (await p6.textContent('#dashOrderCount')) !== '1';
      const fits = await p5.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2);
      await phone.close();
      wp.setTransport(null);
      const all = { guidesOk, cleaned, regOk, onServer, swOk, offShown, idbOn, testOk, forgottenOk, idbOff, pageCleared, goneOnServer, lateIgnored, fits, noErr: errors.length === 0 };
      if (!Object.values(all).every(Boolean)) console.log('DBG B15', JSON.stringify({ all, zalo, iph, errors }));
      assert(
        Object.values(all).every(Boolean),
        'B15. Web Push on a phone screen against the real server: Zalo and iPhone (not on the home screen) get their own steps and no button; an alert link opened signed out asks to sign in and, once in, says the order is not this shop\'s; turning on registers this browser for this shop and "Gửi thử" reaches it; a device the server forgot is dropped by the browser too; signing out removes it on the server and in the browser (and the device id the service worker checks), the shop\'s orders and devices leave the page and alerts on screen close, a second tab signs out too and a late order list of the old session is not shown'
      );
    }

    console.log(`=== ALL ${passed}/15 BROWSER TESTS PASSED ===`);
    if (passed !== 15) throw new Error('ASSERT COUNT MISMATCH');
  } finally {
    await browser.close();
    await new Promise((resolve) => srv.close(resolve));
    try {
      for (const f of [tempDbPath, tempSqlitePath, tempSqlitePath + '-wal', tempSqlitePath + '-shm', tempSqlitePath + '.epoch', tempSqlitePath + '.lock.sqlite', tempSqlitePath + '.lock.sqlite-wal', tempSqlitePath + '.lock.sqlite-shm']) if (fs.existsSync(f)) fs.unlinkSync(f);
    } catch (_) {}
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});

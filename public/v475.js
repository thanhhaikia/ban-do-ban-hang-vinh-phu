/* V4.7.5 favourites: shops and products saved on this device, compared with today's price and stock. */
(function () {
  'use strict';
  const A = () => window.SiriApp;
  const KEY = 'vp_favorites_v1';
  const MAX_PRODUCTS = 60;
  const MAX_SHOPS = 30;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const vnd = (n) => (Number(n) || 0).toLocaleString('vi-VN') + 'đ';
  const lang = () => (window.SiriI18n && window.SiriI18n.lang) || 'vi';
  const TEXT = {
    vi: { unitNow: 'Đơn vị bán đã đổi', stale: 'Chưa lấy được giá mới. Đây là giá của lần xem trước', at: 'Cập nhật lúc', other: 'Tìm shop khác bán món này', cart: 'Mở giỏ hàng', changedN: 'mặt hàng vừa đổi giá hoặc tồn kho', close: 'Đóng', onlyChanged: 'Chỉ xem mục có thay đổi', all: 'Xem tất cả', nav: 'Yêu thích', title: 'Shop và mặt hàng yêu thích', empty: 'Chưa có mục nào. Mở một shop rồi bấm ♡ ở shop hoặc mặt hàng để lưu.', shops: 'Shop đã lưu', products: 'Mặt hàng đã lưu', open: 'Xem shop', add: 'Thêm vào giỏ', remove: 'Bỏ lưu', ack: 'OK, đã biết giá mới', down: 'Giảm', up: 'Tăng', back: 'Có hàng trở lại', out: 'Đang hết hàng', gone: 'Shop không còn bán', shopGone: 'Shop tạm ngừng hoạt động', saved: 'Giá lúc lưu', now: 'Giá hiện tại', same: 'Giá không đổi', savedToast: 'Đã lưu vào Yêu thích', removedToast: 'Đã bỏ khỏi Yêu thích', full: 'Danh sách yêu thích đã đầy. Bỏ bớt mục cũ rồi lưu tiếp.', offline: 'Chưa lấy được giá hiện tại. Đang hiện giá lúc lưu.', note: 'Danh sách lưu trên thiết bị này. Giá và tồn kho lấy mới mỗi lần mở.', addedCart: 'Đã thêm vào giỏ theo giá hiện tại' },
    en: { unitNow: 'Selling unit changed', stale: 'Could not get new prices. These are from the last check', at: 'Updated at', other: 'Find other shops selling this', cart: 'Open cart', changedN: 'item(s) changed price or stock', close: 'Close', onlyChanged: 'Show changes only', all: 'Show all', nav: 'Favourites', title: 'Favourite shops and products', empty: 'Nothing saved yet. Open a shop and tap ♡ on the shop or a product.', shops: 'Saved shops', products: 'Saved products', open: 'View shop', add: 'Add to cart', remove: 'Remove', ack: 'Seen', down: 'Down', up: 'Up', back: 'Back in stock', out: 'Out of stock', gone: 'No longer sold', shopGone: 'Shop is not active', saved: 'Price when saved', now: 'Price now', same: 'Price unchanged', savedToast: 'Saved to Favourites', removedToast: 'Removed from Favourites', full: 'Favourites list is full. Remove an item first.', offline: 'Could not get current prices. Showing saved prices.', note: 'Saved on this device. Prices and stock are refreshed each time you open this.', addedCart: 'Added to cart at the current price' },
    zh: { unitNow: '销售单位已更改', stale: '无法获取最新价格，以下为上次查看的价格', at: '更新时间', other: '查找其他有售店铺', cart: '打开购物车', changedN: '个商品价格或库存有变化', close: '关闭', onlyChanged: '只看有变化的', all: '查看全部', nav: '收藏', title: '收藏的店铺和商品', empty: '还没有收藏。打开店铺后点 ♡ 收藏店铺或商品。', shops: '已收藏店铺', products: '已收藏商品', open: '查看店铺', add: '加入购物车', remove: '取消收藏', ack: '已查看', down: '降价', up: '涨价', back: '重新有货', out: '暂时缺货', gone: '已下架', shopGone: '店铺暂停营业', saved: '收藏时价格', now: '当前价格', same: '价格未变', savedToast: '已加入收藏', removedToast: '已取消收藏', full: '收藏已满，请先删除旧项目。', offline: '无法获取当前价格，显示收藏时价格。', note: '收藏保存在本设备。每次打开都会更新价格和库存。', addedCart: '已按当前价格加入购物车' }
  };
  const T = (k) => (TEXT[lang()] || TEXT.vi)[k] || TEXT.vi[k];

  // what is on the device is not trusted: wrong shapes are dropped, texts and counts are capped
  function load() {
    const out = { shops: {}, products: {} };
    try {
      const d = JSON.parse(localStorage.getItem(KEY) || '{}') || {};
      const str = (v, n) => String(v == null ? '' : v).slice(0, n);
      const rows = (o, max) => (o && typeof o === 'object' && !Array.isArray(o) ? Object.keys(o).filter((id) => id.length <= 80 && o[id] && typeof o[id] === 'object').slice(0, max) : []);
      rows(d.products, MAX_PRODUCTS).forEach((id) => {
        const r = d.products[id];
        if (typeof r.shopId !== 'string' || !r.shopId || r.shopId.length > 80) return;
        out.products[id] = { shopId: r.shopId, shopName: str(r.shopName, 120), name: str(r.name, 160), unit: str(r.unit, 40), price: Math.max(0, Math.round(Number(r.price) || 0)), inStock: r.inStock !== false, at: Number(r.at) || 0 };
      });
      rows(d.shops, MAX_SHOPS).forEach((id) => {
        out.shops[id] = { shopName: str(d.shops[id].shopName, 120), at: Number(d.shops[id].at) || 0 };
      });
    } catch (_) {}
    return out;
  }
  let fav = load();
  let live = null; // last lookup: { products: {id: row}, shops: {id: row} }
  let liveAt = 0; // when that lookup succeeded
  let stale = false; // the last lookup failed: what is shown is not today's price
  let onlyChanged = false;
  let refreshSeq = 0;
  const save = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify(fav));
    } catch (_) {}
  };

  // what changed for one saved product since it was saved (or since the customer last acknowledged)
  function changeOf(id) {
    const s = fav.products[id];
    const n = live && live.products[id];
    if (!s || !n) return null;
    if (n.status === 'REMOVED') return { kind: 'gone', text: T('gone') };
    const out = [];
    let kind = '';
    const unitChanged = String(n.unit || '') !== String(s.unit || '');
    if (unitChanged) {
      // a price per crate cannot be compared with a price per bottle
      kind = 'up';
      out.push(`${T('unitNow')}: ${s.unit || '?'} → ${n.unit || '?'}`);
    } else if (n.price !== s.price) {
      const diff = n.price - s.price;
      kind = diff < 0 ? 'down' : 'up';
      const pct = s.price > 0 ? ` (${Math.round((Math.abs(diff) / s.price) * 100)}%)` : '';
      out.push(`${T(kind)} ${vnd(Math.abs(diff))}${pct}`);
    }
    if (s.inStock === false && n.inStock) {
      kind = kind || 'back';
      out.push(T('back'));
    }
    if (!n.inStock) {
      // out of stock always shows, also for an item that was already out when it was saved
      kind = 'out';
      if (s.inStock !== false || out.length) out.push(T('out'));
    }
    return out.length ? { kind, text: out.join(' · ') } : null;
  }
  const alertCount = () => Object.keys(fav.products).filter((id) => changeOf(id)).length;

  async function refresh() {
    const productIds = Object.keys(fav.products);
    const shopIds = Object.keys(fav.shops);
    const mine = ++refreshSeq; // also when nothing is saved, so a lookup still on its way is dropped
    if (!productIds.length && !shopIds.length) {
      live = { products: {}, shops: {} };
      stale = false; // nothing saved, so nothing shown can be out of date
      return true;
    }
    try {
      const r = await A().apiRequest('/api/favorites/lookup', { method: 'POST', body: { productIds, shopIds } });
      if (mine !== refreshSeq) return !stale; // a newer lookup is on its way: this answer is old
      live = { products: {}, shops: {} };
      (r.products || []).forEach((p) => (live.products[p.id] = p));
      (r.shops || []).forEach((s) => (live.shops[s.id] = s));
      liveAt = Date.now();
      stale = false;
      return true;
    } catch (_) {
      if (mine !== refreshSeq) return !stale;
      stale = true;
      return false;
    }
  }

  function badge() {
    const b = document.getElementById('favBadge');
    if (!b) return;
    const alerts = alertCount();
    const total = Object.keys(fav.products).length + Object.keys(fav.shops).length;
    b.textContent = alerts > 0 ? `${total} 🔔${alerts}` : String(total);
    b.classList.toggle('hidden', !total);
    b.classList.toggle('badge-accent', alerts > 0);
    b.title = alerts > 0 ? `${alerts} ${T('changedN')}` : '';
  }

  function toggleShop(shop) {
    if (fav.shops[shop.id]) {
      delete fav.shops[shop.id];
      A().showToast(T('removedToast'));
    } else {
      if (Object.keys(fav.shops).length >= MAX_SHOPS) return A().showToast(T('full'), 'error');
      fav.shops[shop.id] = { shopName: shop.shopName, at: Date.now() };
      A().showToast(T('savedToast'));
    }
    save();
    badge();
  }
  function toggleProduct(shop, p) {
    if (fav.products[p.id]) {
      delete fav.products[p.id];
      A().showToast(T('removedToast'));
    } else {
      if (Object.keys(fav.products).length >= MAX_PRODUCTS) return A().showToast(T('full'), 'error');
      const inStock = p.inStock !== false && (p.stockQty === undefined || Number(p.stockQty) > 0);
      fav.products[p.id] = { shopId: shop.id, shopName: shop.shopName, name: p.name, unit: p.unit, price: Number(p.price) || 0, inStock, at: Date.now() };
      if (live) live.products[p.id] = { id: p.id, status: inStock ? 'OK' : 'OUT_OF_STOCK', price: Number(p.price) || 0, inStock, name: p.name, unit: p.unit, shopId: shop.id, shopName: shop.shopName };
      A().showToast(T('savedToast'));
    }
    save();
    badge();
  }

  function css() {
    if (document.getElementById('v475css')) return;
    const st = document.createElement('style');
    st.id = 'v475css';
    st.textContent = `
      .fav-heart{border:1px solid #fecdd3;background:#fff;color:#e11d48;border-radius:999px;min-width:40px;min-height:40px;font-size:18px;line-height:1;cursor:pointer;}
      .fav-heart.on{background:#e11d48;color:#fff;border-color:#e11d48;}
      .fav-heart-shop{margin-left:8px;vertical-align:middle;}
      #favPanel{position:fixed;inset:0;z-index:5000;background:rgba(15,23,42,.55);display:flex;justify-content:center;align-items:flex-start;padding:12px;overflow:auto;}
      #favPanel .fav-box{background:#fff;border-radius:14px;max-width:640px;width:100%;padding:14px;}
      #favPanel h2{font-size:17px;margin:0;flex:1;}
      #favPanel h3{font-size:14px;margin:14px 0 6px;color:#334155;}
      #favPanel .fav-row{border:1px solid #e2e8f0;border-radius:10px;padding:10px;margin-bottom:8px;}
      #favPanel .fav-row.changed{border-color:#f59e0b;background:#fffbeb;}
      #favPanel .fav-name{font-weight:700;}
      #favPanel .fav-sub{font-size:12px;color:#64748b;}
      #favPanel .fav-chip{display:inline-block;border-radius:999px;padding:2px 8px;font-size:12px;font-weight:700;margin-top:4px;}
      #favPanel .fav-chip.down,#favPanel .fav-chip.back{background:#dcfce7;color:#166534;}
      #favPanel .fav-chip.up{background:#fee2e2;color:#991b1b;}
      #favPanel .fav-chip.out,#favPanel .fav-chip.gone{background:#e2e8f0;color:#334155;}
      #favPanel .fav-actions{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px;}
      #favPanel .fav-actions button{min-height:38px;}
    `;
    document.head.appendChild(st);
  }

  function render() {
    const offline = stale;
    const box = document.querySelector('#favPanel .fav-body');
    if (!box) return;
    const alerts = alertCount();
    if (!alerts) onlyChanged = false;
    const pIds = Object.keys(fav.products).filter((id) => !onlyChanged || changeOf(id)).sort((a, b) => (changeOf(b) ? 1 : 0) - (changeOf(a) ? 1 : 0) || fav.products[b].at - fav.products[a].at);
    const sIds = Object.keys(fav.shops).sort((a, b) => fav.shops[b].at - fav.shops[a].at);
    if (!pIds.length && !sIds.length) {
      box.innerHTML = `<p class="text-muted">${esc(T('empty'))}</p>`;
      return;
    }
    const prodHtml = pIds
      .map((id) => {
        const s = fav.products[id];
        const n = (live && live.products[id]) || null;
        const ch = changeOf(id);
        const gone = n && n.status === 'REMOVED';
        const canBuy = n && n.status === 'OK' && !offline;
        const unitChanged = n && !gone && String(n.unit || '') !== String(s.unit || '');
        const priceLine = !n || gone
          ? `${esc(T('saved'))}: <strong>${vnd(s.price)}</strong> / ${esc(s.unit || '')}`
          : unitChanged
            ? `${esc(T('saved'))}: ${vnd(s.price)} / ${esc(s.unit || '')} → ${esc(T('now'))}: <strong>${vnd(n.price)}</strong> / ${esc(n.unit || '')}`
          : n.price !== s.price
            ? `${esc(T('saved'))}: <s>${vnd(s.price)}</s> → ${esc(T('now'))}: <strong>${vnd(n.price)}</strong> / ${esc(n.unit || '')}`
            : `${esc(T('now'))}: <strong>${vnd(n.price)}</strong> / ${esc(n.unit || '')} · ${esc(T('same'))}`;
        return `<div class="fav-row ${ch ? 'changed' : ''}" data-fav-prod="${esc(id)}">
          <div class="fav-name">${esc((n && n.name) || s.name)}</div>
          <div class="fav-sub">${esc((n && n.shopName) || s.shopName || '')}</div>
          <div>${priceLine}</div>
          ${ch ? `<span class="fav-chip ${esc(ch.kind)}">${esc(ch.text)}</span>` : n && !n.inStock && !gone ? `<span class="fav-chip out">${esc(T('out'))}</span>` : ''}
          <div class="fav-actions">
            ${canBuy ? `<button type="button" class="btn btn-sm btn-primary" data-fav-add="${esc(id)}">🛒 ${esc(T('add'))}</button>` : ''}
            ${!gone ? `<button type="button" class="btn btn-sm btn-outline" data-fav-open="${esc(s.shopId)}">${esc(T('open'))}</button>` : ''}
            ${n && (gone || !n.inStock) ? `<button type="button" class="btn btn-sm btn-outline" data-fav-other="${esc(id)}">🔎 ${esc(T('other'))}</button>` : ''}
            ${ch && !gone && !offline ? `<button type="button" class="btn btn-sm btn-outline" data-fav-ack="${esc(id)}">✓ ${esc(T('ack'))}</button>` : ''}
            <button type="button" class="btn btn-sm btn-outline" data-fav-del="${esc(id)}">${esc(T('remove'))}</button>
          </div>
        </div>`;
      })
      .join('');
    const shopHtml = sIds
      .map((id) => {
        const s = fav.shops[id];
        const n = (live && live.shops[id]) || null;
        const gone = n && n.status === 'REMOVED';
        return `<div class="fav-row">
          <div class="fav-name">${esc((n && n.categoryIcon) || '🏪')} ${esc((n && n.shopName) || s.shopName)}</div>
          <div class="fav-sub">${gone ? esc(T('shopGone')) : esc(n ? `${n.address || ''}${n.openHours ? ' · ' + n.openHours : ''}` : '')}</div>
          <div class="fav-actions">
            ${!gone ? `<button type="button" class="btn btn-sm btn-primary" data-fav-open="${esc(id)}">${esc(T('open'))}</button>` : ''}
            <button type="button" class="btn btn-sm btn-outline" data-fav-delshop="${esc(id)}">${esc(T('remove'))}</button>
          </div>
        </div>`;
      })
      .join('');
    box.innerHTML = `
      ${offline ? `<p class="fav-chip up">${esc(live ? T('stale') : T('offline'))}</p>` : ''}
      <p class="fav-sub">${esc(T('note'))}${liveAt ? ` · ${esc(T('at'))} ${new Date(liveAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}` : ''}</p>
      ${alerts ? `<p class="fav-chip up" style="font-size:14px;">🔔 ${alerts} ${esc(T('changedN'))}</p> <button type="button" class="btn btn-sm btn-outline" data-fav-filter="1">${esc(onlyChanged ? T('all') : T('onlyChanged'))}</button>` : ''}
      <div class="fav-actions"><button type="button" class="btn btn-sm btn-accent" data-fav-cart="1">🛒 ${esc(T('cart'))}</button></div>
      ${pIds.length ? `<h3>${esc(T('products'))} (${pIds.length})</h3>${prodHtml}` : ''}
      ${sIds.length ? `<h3>${esc(T('shops'))} (${sIds.length})</h3>${shopHtml}` : ''}`;
  }

  function closePanel() {
    const el = document.getElementById('favPanel');
    if (el) el.remove();
  }

  async function addToCart(id, btn) {
    const s = fav.products[id];
    if (!s) return;
    btn.disabled = true;
    try {
      // the cart always takes today's product record, never the saved price
      const detail = await A().apiRequest(`/api/shops/${encodeURIComponent(s.shopId)}`);
      const prods = Array.isArray(detail.products) ? detail.products : (detail.shop && detail.shop.products) || [];
      const p = prods.find((x) => x.id === id);
      if (!p || p.inStock === false || (p.stockQty !== undefined && !(Number(p.stockQty) > 0))) {
        await refresh();
        render();
        badge();
        return A().showToast(T('out'), 'error');
      }
      if (A().addProductToCart(detail.shop, p, 1, p.unit, { silent: true })) A().showToast(`${T('addedCart')}: ${p.name} — ${vnd(p.price)}`);
    } catch (err) {
      A().showToast(err.message, 'error');
      // the shop may just have been hidden: show today's state
      await refresh();
      render();
      badge();
    } finally {
      btn.disabled = false;
    }
  }

  async function openPanel() {
    css();
    closePanel();
    const el = document.createElement('div');
    el.id = 'favPanel';
    el.innerHTML = `<div class="fav-box" role="dialog" aria-modal="true" aria-label="${esc(T('title'))}">
      <div style="display:flex;align-items:center;gap:8px;"><h2>♥ ${esc(T('title'))}</h2><button type="button" class="btn-icon-close" data-fav-close aria-label="${esc(T('close'))}">×</button></div>
      <div class="fav-body"><p class="text-muted">…</p></div>
    </div>`;
    document.body.appendChild(el);
    el.addEventListener('click', async (e) => {
      const t = e.target.closest('button');
      if (e.target === el || (t && t.hasAttribute('data-fav-close'))) return closePanel();
      if (!t) return;
      const d = t.dataset;
      if (d.favAdd) return addToCart(d.favAdd, t);
      if (d.favCart) {
        closePanel();
        return A().openCheckoutModal();
      }
      if (d.favOther) {
        const name = (fav.products[d.favOther] || {}).name || '';
        closePanel();
        return A().searchFor(name);
      }
      if (d.favFilter) onlyChanged = !onlyChanged;
      if (d.favOpen) {
        closePanel();
        return A().openShopDetailDrawer(d.favOpen);
      }
      if (d.favAck) {
        const n = live && live.products[d.favAck];
        if (n && fav.products[d.favAck]) Object.assign(fav.products[d.favAck], { price: n.price, inStock: n.inStock, name: n.name, unit: n.unit, shopId: n.shopId || fav.products[d.favAck].shopId, shopName: n.shopName || fav.products[d.favAck].shopName });
      }
      if (d.favDel) delete fav.products[d.favDel];
      if (d.favDelshop) delete fav.shops[d.favDelshop];
      save();
      badge();
      render();
    });
    await refresh();
    render();
    badge();
  }

  // hearts inside the shop drawer (rendered by app.js)
  function decorateDrawer() {
    const st = A() && A().state;
    const shop = st && st.activeDrawerShop;
    if (!shop) return;
    const title = document.getElementById('drawerShopName');
    if (title) {
      let h = document.getElementById('favShopHeart');
      if (!h) {
        h = document.createElement('button');
        h.type = 'button';
        h.id = 'favShopHeart';
        h.className = 'fav-heart fav-heart-shop';
        title.insertAdjacentElement('afterend', h);
        h.addEventListener('click', () => {
          const cur = A().state.activeDrawerShop;
          if (cur) toggleShop(cur);
          decorateDrawer();
        });
      }
      const on = !!fav.shops[shop.id];
      h.classList.toggle('on', on);
      h.textContent = on ? '♥' : '♡';
      h.setAttribute('aria-pressed', String(on));
      h.setAttribute('aria-label', on ? T('remove') : T('nav'));
    }
    document.querySelectorAll('#drawerProductList [data-drawer-prod]').forEach((card) => {
      const id = card.getAttribute('data-drawer-prod');
      let h = card.querySelector('.fav-heart');
      if (!h) {
        h = document.createElement('button');
        h.type = 'button';
        h.className = 'fav-heart';
        h.dataset.favHeart = id;
        (card.querySelector('.catalog-item-controls') || card).appendChild(h);
      }
      const on = !!fav.products[id];
      h.classList.toggle('on', on);
      h.textContent = on ? '♥' : '♡';
      h.setAttribute('aria-pressed', String(on));
      h.setAttribute('aria-label', on ? T('remove') : T('nav'));
    });
  }

  function init() {
    if (!A()) return setTimeout(init, 200);
    css();
    const cartBtn = document.getElementById('btnOpenCart');
    if (cartBtn && !document.getElementById('btnOpenFav')) {
      const b = document.createElement('button');
      b.type = 'button';
      b.id = 'btnOpenFav';
      b.className = 'btn btn-sm btn-secondary';
      b.innerHTML = `♥ <span class="hide-sm" id="favNavText">${esc(T('nav'))}</span> <span class="badge-pill hidden" id="favBadge">0</span>`;
      cartBtn.insertAdjacentElement('beforebegin', b);
      b.addEventListener('click', openPanel);
    }
    const list = document.getElementById('drawerProductList');
    if (list) {
      new MutationObserver(() => decorateDrawer()).observe(list, { childList: true });
      list.addEventListener('click', (e) => {
        const h = e.target.closest('[data-fav-heart]');
        if (!h) return;
        const st = A().state;
        const p = (st.activeDrawerProducts || []).find((x) => x.id === h.dataset.favHeart);
        if (p && st.activeDrawerShop) toggleProduct(st.activeDrawerShop, p);
        decorateDrawer();
      });
    }
    const langSel = document.getElementById('langSelect');
    if (langSel) langSel.addEventListener('change', () => setTimeout(() => {
      const n = document.getElementById('favNavText');
      if (n) n.textContent = T('nav');
    }, 50));
    badge();
    refresh().then(badge);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

/* V4.5 front-end: homepage, language switcher, AI chat widget, Đi chợ hộ (customer + shop). */
(function () {
  'use strict';
  const I = () => window.SiriI18n;
  const t = (k) => (window.SiriI18n ? window.SiriI18n.t(k) : k);
  const A = () => window.SiriApp;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const vnd = (n) => `${Math.round(Number(n) || 0).toLocaleString('vi-VN')}đ`;
  const loadLs = (k, d) => {
    try {
      return JSON.parse(localStorage.getItem(k)) || d;
    } catch (_) {
      return d;
    }
  };
  const saveLs = (k, v) => localStorage.setItem(k, JSON.stringify(v));
  async function api(path, opts = {}) {
    return A().apiRequest(path, opts);
  }
  function loc() {
    const st = A() && A().state;
    return (st && st.customerLoc) || null;
  }

  // ------------------------------------------------------------------ phone OTP (V4.6)
  const PS_KEY = 'siri_phone_session';
  const normPhone = (p) => String(p || '').trim().replace(/[\s.\-()]/g, '').replace(/^\+84/, '0');
  function phoneToken(phone) {
    const s = loadLs(PS_KEY, null);
    return s && s.phone === normPhone(phone) && Date.parse(s.expiresAt) > Date.now() ? s.token : null;
  }
  function verifyPhone(rawPhone) {
    const phone = normPhone(rawPhone);
    if (!/^0\d{9}$/.test(phone)) {
      A().showToast(t('otp.badPhone'), 'error');
      return Promise.resolve(null);
    }
    return new Promise((resolve) => {
      const box = document.createElement('div');
      box.className = 'otp-backdrop';
      box.innerHTML = `<div class="otp-box" role="dialog" aria-modal="true">
        <h3>🔐 ${esc(t('otp.title'))}</h3>
        <p>${esc(t('otp.desc'))} <b>${esc(phone)}</b></p>
        <button type="button" class="btn btn-primary" data-otp="send">${esc(t('otp.send'))}</button>
        <div class="otp-row"><input type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="••••••" data-otp="code" />
        <button type="button" class="btn btn-primary" data-otp="ok" disabled>${esc(t('otp.confirm'))}</button></div>
        <small data-otp="msg"></small>
        <button type="button" class="btn btn-link" data-otp="cancel">${esc(t('otp.cancel'))}</button></div>`;
      document.body.appendChild(box);
      const q = (n) => box.querySelector(`[data-otp="${n}"]`);
      let challengeId = null;
      let timer = null;
      const close = (tok) => {
        clearInterval(timer);
        box.remove();
        resolve(tok);
      };
      const countdown = (sec) => {
        const b = q('send');
        b.disabled = true;
        clearInterval(timer);
        timer = setInterval(() => {
          sec -= 1;
          b.textContent = sec > 0 ? `${t('otp.resend')} (${sec}s)` : t('otp.resend');
          if (sec <= 0) {
            clearInterval(timer);
            b.disabled = false;
          }
        }, 1000);
      };
      q('cancel').onclick = () => close(null);
      q('send').onclick = async () => {
        q('msg').textContent = '';
        try {
          const r = await api('/api/otp/request', { method: 'POST', body: { phone } });
          challengeId = r.challengeId;
          q('ok').disabled = false;
          q('msg').textContent = r.devCode ? `${t('otp.dev')} ${r.devCode}` : t('otp.sent');
          if (r.devCode) q('code').value = r.devCode;
          q('code').focus();
          countdown(r.resendInSec || 60);
        } catch (err) {
          q('msg').textContent = err.message;
        }
      };
      q('ok').onclick = async () => {
        try {
          const r = await api('/api/otp/verify', { method: 'POST', body: { phone, challengeId, code: q('code').value.trim() } });
          saveLs(PS_KEY, { phone: r.phone, token: r.phoneToken, expiresAt: r.expiresAt });
          A().showToast(t('otp.ok'), 'success');
          close(r.phoneToken);
        } catch (err) {
          q('msg').textContent = err.message;
        }
      };
    });
  }
  window.SiriOtp = { token: phoneToken, verify: verifyPhone };

  // ------------------------------------------------------------------ views
  const VIEW_KEY = 'siri_view';
  function setView(view) {
    const home = view === 'home';
    document.body.classList.toggle('view-home', home);
    $('homeView').classList.toggle('hidden', !home);
    document.querySelectorAll('.view-btn').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
    localStorage.setItem(VIEW_KEY, view);
    if (home) loadHome();
    else if (A()) A().invalidateMap();
    window.scrollTo(0, 0);
  }

  // ------------------------------------------------------------------ home
  let homeData = null;
  let homeNearby = [];
  async function loadHome() {
    const l = loc() || {};
    try {
      homeData = await api('/api/home');
    } catch (_) {
      homeData = homeData || { stats: { shops: 0, products: 0, radiusKm: 50 }, categoryShops: {}, bestSellers: [] };
    }
    try {
      const q = new URLSearchParams({ q: '', lat: l.lat || '', lng: l.lng || '', radiusKm: '50', sort: 'nearest' });
      homeNearby = (await api(`/api/search?${q}`)).results || [];
    } catch (_) {
      homeNearby = [];
    }
    renderHome();
    loadHomeVouchers();
  }
  function renderHome() {
    if (!homeData) return;
    const s = homeData.stats;
    $('homeStats').innerHTML = [
      [s.shops, t('home.stat.shops')],
      [s.products, t('home.stat.products')],
      [`${s.radiusKm} km`, t('home.stat.radius')],
      [vnd(s.platformFeeVnd || 0), t('home.stat.fee')]
    ]
      .map(([v, l]) => `<div class="home-stat"><strong>${esc(v)}</strong><span>${esc(l)}</span></div>`)
      .join('');
    const cats = ((A() && A().state.config && A().state.config.categories) || []).slice();
    cats.sort((a, b) => (homeData.categoryShops[b.id] || 0) - (homeData.categoryShops[a.id] || 0));
    $('homeCategories').innerHTML = cats
      .map((c) => {
        const n = homeData.categoryShops[c.id] || 0;
        return `<button type="button" class="home-cat" data-cat="${esc(c.id)}" style="--cat:${esc(c.color || '#0f766e')}">
          <span class="home-cat-icon">${esc(c.icon || '🏪')}</span><span class="home-cat-name">${esc(c.shortName || c.name)}</span>
          <span class="home-cat-count">${n} ${esc(t('home.shopsCount'))}</span></button>`;
      })
      .join('');
    const shops = homeNearby.slice(0, 6);
    $('homeShops').innerHTML = shops.length
      ? shops
          .map((r) => {
            const sh = r.shop || {};
            const meta = A().getCategoryMeta(sh.category);
            const p = (r.matchedProducts || [])[0];
            return `<button type="button" class="home-shop" data-shop="${esc(sh.id)}">
              <span class="home-shop-icon" style="background:${esc(meta.color)}">${esc(meta.icon)}</span>
              <span class="home-shop-body"><strong>${esc(sh.shopName)}</strong>
              <small>${esc(meta.shortName || meta.name)} · ${esc(r.distanceKm)} km</small>
              ${p ? `<small class="home-shop-price">${esc(p.name)} — ${vnd(p.price)}/${esc(p.unit || '')}</small>` : ''}</span></button>`;
          })
          .join('')
      : '<div class="empty-state-compact">…</div>';
    const best = homeData.bestSellers || [];
    $('homeBestSection').classList.toggle('hidden', !best.length);
    $('homeBestSellers').innerHTML = best
      .map(
        (b) => `<button type="button" class="home-shop" data-shop="${esc(b.shopId)}"><span class="home-shop-icon">🔥</span>
        <span class="home-shop-body"><strong>${esc(b.name)}</strong><small>${esc(b.shopName)}</small>
        <small class="home-shop-price">${vnd(b.price)}/${esc(b.unit || '')} · ${esc(t('home.sold'))} ${esc(b.soldQty)}</small></span></button>`
      )
      .join('');
  }
  async function loadHomeVouchers() {
    let list = [];
    try {
      list = (await api('/api/vouchers/featured')).vouchers || [];
    } catch (_) {
      /* optional section */
    }
    const saved = loadLs('siri_saved_vouchers', []);
    $('homeVoucherSection').classList.toggle('hidden', !list.length);
    $('homeVouchers').innerHTML = list
      .slice(0, 10)
      .map((v) => {
        const key = `${v.shopId}:${v.code}`;
        const isSaved = saved.includes(key);
        const end = v.endAt ? new Date(v.endAt) : null;
        const days = end ? Math.ceil((end - Date.now()) / 86400000) : null;
        return `<div class="home-voucher">
          <div class="home-voucher-main"><strong>${esc(v.summary || v.title || v.code)}</strong>
          <small>${esc(v.shopName)}</small><code>${esc(v.code)}</code>
          ${days !== null && days >= 0 ? `<small class="home-voucher-end">⏳ ${days <= 0 ? '< 1' : days} ${I().lang === 'en' ? 'day(s) left' : I().lang === 'zh' ? '天后结束' : 'ngày nữa hết hạn'}</small>` : ''}</div>
          <button type="button" class="btn btn-sm ${isSaved ? 'btn-secondary' : 'btn-accent'}" data-save-voucher="${esc(key)}" data-shop="${esc(v.shopId)}">${esc(isSaved ? t('home.saved') : t('home.save'))}</button></div>`;
      })
      .join('');
  }
  function openShop(shopId) {
    setView('map');
    setTimeout(() => A().openShopDetailDrawer(shopId), 120);
  }

  // ------------------------------------------------------------------ chat
  const chat = { history: [], mode: 'basic', busy: false };
  function chatBubble(role, html) {
    const div = document.createElement('div');
    div.className = `chat-msg chat-${role}`;
    div.innerHTML = html;
    $('chatMessages').appendChild(div);
    $('chatMessages').scrollTop = $('chatMessages').scrollHeight;
    return div;
  }
  function renderChatIntro() {
    $('chatMessages').innerHTML = '';
    chatBubble('bot', esc(t('chat.hello')));
    $('chatQuick').innerHTML = ['chat.q1', 'chat.q2', 'chat.q3', 'chat.q4'].map((k) => `<button type="button" data-q="${k}">${esc(t(k))}</button>`).join('');
    $('chatMode').textContent = chat.mode === 'ai' ? t('chat.modeAi') : t('chat.modeBasic');
  }
  async function sendChat(text) {
    const msg = String(text || '').trim().slice(0, 300);
    if (!msg || chat.busy) return;
    chat.busy = true;
    chatBubble('user', esc(msg));
    const typing = chatBubble('bot', '<span class="chat-typing">•••</span>');
    try {
      const l = loc() || {};
      const data = await api('/api/chat', { method: 'POST', body: { message: msg, lang: I().lang, lat: l.lat, lng: l.lng, history: chat.history.slice(-6) } });
      chat.history.push({ role: 'user', content: msg }, { role: 'assistant', content: data.reply });
      typing.innerHTML =
        esc(data.reply).replace(/\n/g, '<br>') +
        (data.cards && data.cards.length
          ? `<div class="chat-cards">${data.cards
              .map(
                (c) => `<button type="button" class="chat-card" data-shop="${esc(c.shopId)}"><strong>${esc(c.productName)}</strong>
                <span>${vnd(c.price)}/${esc(c.unit || '')}${c.inStock ? '' : ' · ⛔'}</span><small>${esc(c.shopName)} · ${esc(c.distanceKm)} km</small>
                <em>${esc(t('chat.open'))} →</em></button>`
              )
              .join('')}</div>`
          : '');
      if (data.mode !== chat.mode) {
        chat.mode = data.mode;
        $('chatMode').textContent = chat.mode === 'ai' ? t('chat.modeAi') : t('chat.modeBasic');
      }
    } catch (err) {
      typing.textContent = err.status === 429 ? err.message : t('chat.error');
    } finally {
      chat.busy = false;
      $('chatMessages').scrollTop = $('chatMessages').scrollHeight;
    }
  }
  async function quickChat(key) {
    if (key === 'chat.q1') return sendChat('bia tiger');
    if (key === 'chat.q3') {
      chatBubble('user', esc(t(key)));
      return chatBubble('bot', esc(t('chat.howto')));
    }
    if (key === 'chat.q4') return openErrand();
    chatBubble('user', esc(t(key)));
    try {
      const list = ((await api('/api/vouchers/featured')).vouchers || []).slice(0, 5);
      chatBubble('bot', list.length ? list.map((v) => `🎟️ <code>${esc(v.code)}</code> ${esc(v.summary || '')} — ${esc(v.shopName)}`).join('<br>') : esc(t('chat.noVoucher')));
    } catch (_) {
      chatBubble('bot', esc(t('chat.error')));
    }
  }
  async function initChat() {
    try {
      const st = await api('/api/chat/status');
      chat.mode = st.mode;
      if (st.mode === 'hidden') return;
    } catch (_) {
      /* show basic */
    }
    $('chatFab').classList.remove('hidden');
    renderChatIntro();
  }

  // ------------------------------------------------------------------ errand (customer)
  const ERR_KEY = 'siri_errands';
  let errandIdem = null;
  let currentErrand = null;
  const lastErrandStatus = {};
  const lastErrandSeq = {};
  let errandShops = [];
  let selectedErrandShop = null;
  function itemRow(it = {}) {
    return `<div class="errand-item">
      <input type="text" class="ei-name" maxlength="100" placeholder="${esc(t('errand.itemName'))}" value="${esc(it.name || '')}" />
      <input type="number" class="ei-qty" min="0.1" step="0.1" placeholder="${esc(t('errand.qty'))}" value="${esc(it.quantity || 1)}" />
      <input type="text" class="ei-unit" maxlength="20" placeholder="${esc(t('errand.unit'))}" value="${esc(it.unit || '')}" />
      <input type="number" class="ei-max" min="0" step="1000" placeholder="${esc(t('errand.maxPrice'))}" value="${esc(it.maxPrice || '')}" />
      <input type="text" class="ei-note" maxlength="200" placeholder="${esc(t('errand.note'))}" value="${esc(it.note || '')}" />
      <button type="button" class="btn-icon-close ei-del" aria-label="x">×</button></div>`;
  }
  async function loadErrandShops() {
    const l = loc() || {};
    try {
      errandShops = (await api(`/api/errand-shops?lat=${encodeURIComponent(l.lat || '')}&lng=${encodeURIComponent(l.lng || '')}`)).shops || [];
    } catch (_) {
      errandShops = [];
    }
    const ok = errandShops.filter((s) => s.canDeliver);
    if (!ok.some((s) => s.id === selectedErrandShop)) selectedErrandShop = ok.length ? ok[0].id : null;
    $('errandShopList').innerHTML = errandShops.length
      ? errandShops
          .map(
            (s) => `<label class="errand-shop ${s.canDeliver ? '' : 'disabled'}"><input type="radio" name="errShop" value="${esc(s.id)}" ${s.id === selectedErrandShop ? 'checked' : ''} ${s.canDeliver ? '' : 'disabled'} />
            <span><strong>${esc(s.shopName)}</strong> · ${esc(s.distanceKm)} km<br><small>${esc(t('errand.serviceFee'))}: ${vnd(s.serviceFee)} · ${esc(t('errand.shipFee'))}: ${vnd(s.estimatedShipFee)}${s.markets ? ` · 🧺 ${esc(s.markets)}` : ''}${s.note ? `<br>${esc(s.note)}` : ''}</small></span></label>`
          )
          .join('')
      : `<div class="empty-state-compact">${esc(t('errand.noShop'))}</div>`;
    const lc = loc();
    $('errandLocText').textContent = lc ? `📍 ${t('errand.location')}: ${Number(lc.lat).toFixed(5)}, ${Number(lc.lng).toFixed(5)}${lc.label ? ` (${lc.label})` : ''}` : '';
  }
  function openErrand(tab) {
    A().openModal('errandModalBackdrop');
    if (!$('errandItems').children.length) $('errandItems').innerHTML = itemRow() + itemRow({ quantity: 1 });
    const saved = loadLs('siri_errand_contact', {});
    if (saved.name && !$('errName').value) $('errName').value = saved.name;
    if (saved.phone && !$('errPhone').value) $('errPhone').value = saved.phone;
    if (saved.address && !$('errAddress').value) $('errAddress').value = saved.address;
    switchErrandTab(tab || 'new');
  }
  function switchErrandTab(tab) {
    document.querySelectorAll('[data-errand-tab]').forEach((b) => b.classList.toggle('active', b.dataset.errandTab === tab));
    $('errandForm').classList.toggle('hidden', tab !== 'new');
    $('errandMine').classList.toggle('hidden', tab !== 'mine');
    if (tab === 'new') loadErrandShops();
    else renderMyErrands();
  }
  async function submitErrand(ev) {
    ev.preventDefault();
    const errBox = $('errandFormError');
    errBox.classList.add('hidden');
    const items = [...document.querySelectorAll('#errandItems .errand-item')]
      .map((r) => ({
        name: r.querySelector('.ei-name').value.trim(),
        quantity: Number(r.querySelector('.ei-qty').value) || 1,
        unit: r.querySelector('.ei-unit').value.trim(),
        maxPrice: r.querySelector('.ei-max').value,
        note: r.querySelector('.ei-note').value.trim()
      }))
      .filter((x) => x.name);
    const shopEl = document.querySelector('input[name="errShop"]:checked');
    const l = loc() || {};
    if (!errandIdem) errandIdem = window.crypto && crypto.randomUUID ? crypto.randomUUID() : Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
    const body = {
      idempotencyKey: errandIdem,
      shopId: shopEl ? shopEl.value : '',
      items,
      budget: $('errBudget').value,
      deliverAt: $('errDeliverAt').value ? new Date($('errDeliverAt').value).toISOString() : '',
      customerName: $('errName').value,
      customerPhone: $('errPhone').value,
      address: $('errAddress').value,
      receiveNote: $('errReceiveNote').value,
      paymentMethod: (document.querySelector('input[name="errPay"]:checked') || {}).value,
      lat: l.lat,
      lng: l.lng
    };
    try {
      const ptok = phoneToken(body.customerPhone);
      const data = await api('/api/errands', { method: 'POST', body, headers: ptok ? { 'x-phone-token': ptok } : undefined });
      const list = loadLs(ERR_KEY, []);
      list.unshift({ code: data.errand.code, token: data.trackingToken, shopName: data.errand.shopName, createdAt: data.errand.createdAt });
      saveLs(ERR_KEY, list.slice(0, 20));
      saveLs('siri_errand_contact', { name: body.customerName, phone: body.customerPhone, address: body.address });
      errandIdem = null;
      $('errandItems').innerHTML = itemRow();
      A().showToast(t('errand.sent'), 'success');
      switchErrandTab('mine');
      showMyErrand(data.errand.code);
    } catch (err) {
      errBox.textContent = err.message;
      errBox.classList.remove('hidden');
    }
  }
  function renderMyErrands() {
    const list = loadLs(ERR_KEY, []);
    $('errandMine').innerHTML = list.length
      ? `<div class="recent-orders-chips">${list
          .map((e) => `<button type="button" class="chip" data-my-errand="${esc(e.code)}">#${esc(e.code)} · ${esc(e.shopName)}</button>`)
          .join('')}</div><div id="errandDetail" class="errand-detail"></div>`
      : `<div class="empty-state-compact">${esc(t('errand.none'))}</div>`;
    if (list.length) showMyErrand(list[0].code);
  }
  function errandTable(e, forShop) {
    const rows = e.items
      .map((it) => {
        const quoted = it.quotedUnitPrice != null ? (it.available === false ? `<em>${esc(t('errand.unavailable'))}</em>` : vnd(it.quotedUnitPrice)) : '—';
        return `<tr><td><strong>${esc(it.name)}</strong>${it.note ? `<br><small>📝 ${esc(it.note)}</small>` : ''}${it.substitute ? `<br><small>↪ ${esc(it.substitute)}</small>` : ''}</td>
        <td>${esc(it.quantity)} ${esc(it.unit || '')}</td><td>${it.maxPrice ? vnd(it.maxPrice) : '—'}</td>
        <td>${quoted}${it.overMaxPrice ? ` <span class="badge-warn">${esc(t('errand.overMax'))}</span>` : ''}</td>
        <td>${it.actualAmount != null ? vnd(it.actualAmount) : '—'}</td></tr>`;
      })
      .join('');
    return `<table class="errand-table"><thead><tr><th>${esc(t('errand.itemName'))}</th><th>${esc(t('errand.qty'))}</th><th>${esc(t('errand.maxPrice'))}</th><th>${esc(t('errand.quoted'))}</th><th>${esc(t('errand.actual'))}</th></tr></thead><tbody>${rows}</tbody></table>
      <div class="errand-sum">
        <span>${esc(t('errand.goods'))}: <b>${vnd(e.receipt ? e.actualGoods : e.quotedGoods)}</b></span>
        <span>${esc(t('errand.serviceFee'))}: <b>${vnd(e.serviceFee)}</b></span>
        <span>${esc(t('errand.shipFee'))}: <b>${vnd(e.shippingFee)}</b></span>
        <span class="errand-total">${esc(t('errand.total'))}: <b>${vnd(e.receipt ? e.actualTotal : e.quotedTotal)}</b></span>
      </div>${e.overBudget && !forShop ? `<div class="alert alert-warn">${esc(t('errand.overBudget'))} (${vnd(e.budget)})</div>` : ''}`;
  }
  const FLOW = ['REQUESTED', 'QUOTED', 'ACCEPTED', 'BUYING', 'DELIVERING', 'COMPLETED'];
  function stepper(status) {
    if (status === 'CANCELLED' || status === 'REJECTED') return `<div class="errand-closed">${esc(t('errand.st.' + status))}</div>`;
    const idx = FLOW.indexOf(status);
    return `<ol class="errand-steps">${FLOW.map((s, i) => `<li class="${i < idx ? 'done' : i === idx ? 'current' : ''}">${esc(t('errand.st.' + s))}</li>`).join('')}</ol>`;
  }
  async function showMyErrand(code) {
    const entry = loadLs(ERR_KEY, []).find((x) => x.code === code);
    const box = $('errandDetail');
    if (!entry || !box) return;
    document.querySelectorAll('[data-my-errand]').forEach((b) => b.classList.toggle('active', b.dataset.myErrand === code));
    currentErrand = code;
    try {
      const { errand: e } = await api(`/api/errands/${encodeURIComponent(code)}`, { headers: { 'x-tracking-token': entry.token } });
      lastErrandStatus[code] = e.status;
      box.innerHTML = `<div class="errand-head"><strong>#${esc(e.code)} · ${esc(e.shopName)}</strong><span class="errand-status st-${esc(e.status)}">${esc(t('errand.st.' + e.status))}</span></div>
        ${stepper(e.status)}${errandTable(e, false)}
        ${e.shopNote ? `<div class="errand-shopnote">💬 ${esc(e.shopNote)}</div>` : ''}
        ${window.SiriDispute ? window.SiriDispute.html(e, ['DELIVERING', 'COMPLETED'].includes(e.status), ['ACCEPTED', 'BUYING', 'DELIVERING', 'COMPLETED'].includes(e.status), 'errand' + e.code) : ''}
        <div class="errand-actions">
          ${e.status === 'QUOTED' ? `<button type="button" class="btn btn-accent" data-errand-accept="${esc(e.code)}" data-version="${esc(e.quoteVersion)}">${esc(t('errand.accept'))}</button>` : ''}
          ${['REQUESTED', 'QUOTED'].includes(e.status) ? `<button type="button" class="btn btn-outline" data-errand-cancel="${esc(e.code)}">${esc(t('errand.cancel'))}</button>` : ''}
          ${e.hasReceiptImage ? `<button type="button" class="btn btn-outline" data-errand-receipt="${esc(e.code)}">🧾 ${esc(t('errand.receipt'))}</button>` : ''}
          <button type="button" class="btn btn-ghost" data-my-errand="${esc(e.code)}">${esc(t('errand.refresh'))}</button>
        </div>
        <ul class="errand-history">${(e.history || [])
          .slice()
          .reverse()
          .map((h) => `<li><small>${esc(new Date(h.at).toLocaleString('vi-VN'))}</small> ${esc(h.note)}</li>`)
          .join('')}</ul>`;
      const rb = document.getElementById('errand' + e.code + 'Received');
      if (rb) rb.addEventListener('click', () => errandCustomerAction('received', e.code));
      const db = document.getElementById('errand' + e.code + 'Dispute');
      if (db) db.addEventListener('click', () => errandCustomerAction('dispute', e.code));
    } catch (err) {
      box.innerHTML = `<div class="alert alert-error">${esc(err.message)}</div>`;
    }
  }
  async function errandCustomerAction(kind, code, version) {
    const entry = loadLs(ERR_KEY, []).find((x) => x.code === code);
    if (!entry) return;
    const headers = { 'x-tracking-token': entry.token };
    try {
      if (kind === 'accept') await api(`/api/errands/${code}/accept`, { method: 'POST', headers, body: { quoteVersion: Number(version) } });
      if (kind === 'cancel') {
        if (!window.confirm(t('errand.cancel') + '?')) return;
        await api(`/api/errands/${code}/cancel`, { method: 'POST', headers, body: {} });
      }
      if (kind === 'received') await api(`/api/errands/${code}/confirm-received`, { method: 'POST', headers, body: {} });
      if (kind === 'dispute') {
        const d = window.SiriDispute && window.SiriDispute.ask();
        if (!d) return;
        await api(`/api/errands/${code}/dispute`, { method: 'POST', headers, body: d });
      }
      if (kind === 'receipt') {
        const d = await api(`/api/errands/${code}/receipt-image`, { headers });
        return showImage(d.receiptImage);
      }
    } catch (err) {
      A().showToast(err.message, 'error');
    }
    showMyErrand(code);
  }
  function showImage(src) {
    if (!src || !/^data:image\//.test(src)) return;
    const w = window.open('', '_blank');
    if (w) w.document.write(`<title>Receipt</title><img src="${src}" style="max-width:100%">`);
  }

  // ------------------------------------------------------------------ errand (shop)
  async function loadShopErrands() {
    const listBox = $('dashErrandList');
    try {
      const data = await api('/api/shops/me/errands', { auth: true });
      const s = data.settings;
      $('errEnabled').checked = s.enabled;
      $('errServiceFee').value = s.serviceFee;
      $('errLead').value = s.leadMinutes;
      $('errNewMax').value = s.newCustomerMaxValue;
      if ($('errUnverifiedMax')) $('errUnverifiedMax').value = s.unverifiedMaxValue;
      $('errMaxGoods').value = s.maxGoodsValue;
      $('errMarkets').value = s.markets;
      $('errNote').value = s.note;
      listBox.innerHTML = data.errands.length ? data.errands.map(shopErrandCard).join('') : '<div class="empty-state-compact">Chưa có yêu cầu mua hộ nào.</div>';
    } catch (err) {
      if (err.sessionChanged) return;
      listBox.innerHTML = `<div class="alert alert-error">${esc(err.message)}</div>`;
    }
  }
  const VI_ST = { REQUESTED: 'Chờ báo giá', QUOTED: 'Chờ khách xác nhận', ACCEPTED: 'Khách đã chốt', BUYING: 'Đang đi mua', DELIVERING: 'Đang giao', COMPLETED: 'Hoàn tất', CANCELLED: 'Đã hủy', REJECTED: 'Đã từ chối' };
  function shopErrandCard(e) {
    const canQuote = ['REQUESTED', 'QUOTED', 'BUYING'].includes(e.status);
    const quoteRows = e.items
      .map(
        (it, i) => `<div class="eq-row" data-i="${i}"><span class="eq-name">${esc(it.name)} × ${esc(it.quantity)} ${esc(it.unit || '')}${it.note ? ` <small>📝 ${esc(it.note)}</small>` : ''}${it.maxPrice ? ` <small>≤ ${vnd(it.maxPrice)}</small>` : ''}</span>
        <label class="eq-av"><input type="checkbox" class="eq-available" ${it.available === false ? '' : 'checked'} /> có</label>
        <input type="number" class="eq-price" min="0" step="500" placeholder="Đơn giá" value="${esc(it.quotedUnitPrice || '')}" />
        <input type="text" class="eq-sub" maxlength="120" placeholder="Thay thế (nếu có)" value="${esc(it.substitute || '')}" /></div>`
      )
      .join('');
    const receiptRows = e.items
      .map(
        (it, i) => `<div class="eq-row" data-i="${i}"><span class="eq-name">${esc(it.name)}${it.available === false ? ' <em>(không mua)</em>' : ` — báo ${vnd((it.quotedUnitPrice || 0) * it.quantity)}`}</span>
        <input type="number" class="er-amount" min="0" step="500" placeholder="Tiền thực tế" value="${esc(it.actualAmount != null ? it.actualAmount : '')}" ${it.available === false ? 'disabled' : ''} /></div>`
      )
      .join('');
    return `<div class="errand-card" data-errand-id="${esc(e.id)}" data-errand-code="${esc(e.code)}" data-payment="${esc(e.paymentMethod || 'CASH_COD')}">
      <div class="errand-head"><strong>#${esc(e.code)} · ${esc(e.customerName)}</strong><span class="errand-status st-${esc(e.status)}">${esc(VI_ST[e.status] || e.status)}</span></div>
      <div class="errand-meta">📞 <a href="tel:${esc(e.customerPhone)}">${esc(e.customerPhone)}</a> · 📍 ${esc(e.address)} (${esc(e.distanceKm)} km)
        ${e.deliverAt ? `<br>⏰ Nhận lúc ${esc(new Date(e.deliverAt).toLocaleString('vi-VN'))}` : ''}${e.receiveNote ? `<br>📝 ${esc(e.receiveNote)}` : ''}
        ${e.budget ? `<br>💰 Ngân sách khách: ${vnd(e.budget)}` : ''} · Thanh toán: ${e.paymentMethod === 'TRANSFER_ON_DELIVERY' ? 'Chuyển khoản khi nhận' : 'Tiền mặt'}</div>
      ${errandTable(e, true)}
      ${
        canQuote && !(e.status === 'BUYING' && e.receipt)
          ? `<details ${e.status === 'REQUESTED' ? 'open' : ''}><summary>${e.status === 'BUYING' ? '⚠️ Giá thực tế cao hơn? Gửi báo giá điều chỉnh để khách đồng ý lại' : '🧾 Báo giá'}</summary>
            <div class="eq-box">${quoteRows}
            <div class="eq-fees"><label>Phí mua hộ <input type="number" class="eq-service" min="0" step="1000" value="${esc(e.serviceFee)}" /></label>
            <label>Phí giao <input type="number" class="eq-ship" min="0" step="1000" value="${esc(e.shippingFee)}" /></label>
            <input type="text" class="eq-note" maxlength="300" placeholder="Lời nhắn cho khách" value="${esc(e.shopNote || '')}" /></div>
            <button type="button" class="btn btn-primary btn-sm" data-shop-errand="quote">Gửi báo giá cho khách</button></div></details>`
          : ''
      }
      ${
        e.status === 'BUYING'
          ? `<details open><summary>🧾 Hóa đơn / giá thực tế (bắt buộc trước khi giao)</summary><div class="eq-box">${receiptRows}
            <input type="text" class="er-note" maxlength="300" placeholder="Ghi chú (nơi mua, ...)" value="${esc((e.receipt && e.receipt.note) || '')}" />
            <label class="er-file">📷 Ảnh hóa đơn <input type="file" accept="image/*" class="er-image" /></label>
            <button type="button" class="btn btn-primary btn-sm" data-shop-errand="receipt">Lưu hóa đơn</button></div></details>`
          : ''
      }
      <div class="errand-actions">
        ${e.status === 'REQUESTED' ? '<button type="button" class="btn btn-outline btn-sm" data-shop-errand="REJECTED">Từ chối</button>' : ''}
        ${e.status === 'ACCEPTED' ? '<button type="button" class="btn btn-accent btn-sm" data-shop-errand="BUYING">🛒 Bắt đầu đi mua</button>' : ''}
        ${e.status === 'BUYING' && e.receipt && e.hasReceiptImage ? '<button type="button" class="btn btn-accent btn-sm" data-shop-errand="DELIVERING">🚚 Giao hàng</button>' : ''}
        ${e.status === 'BUYING' && !(e.receipt && e.hasReceiptImage) ? '<small class="errand-hint">Cần lưu giá thực tế + ảnh hóa đơn trước khi giao.</small>' : ''}
        ${e.status === 'DELIVERING' ? '<button type="button" class="btn btn-accent btn-sm" data-shop-errand="COMPLETED">✅ Đã giao xong</button>' : ''}
        ${['ACCEPTED', 'BUYING'].includes(e.status) ? '<button type="button" class="btn btn-ghost btn-sm" data-shop-errand="CANCELLED">Hủy</button>' : ''}
        ${e.hasReceiptImage ? '<button type="button" class="btn btn-ghost btn-sm" data-shop-errand="view-receipt">Xem ảnh hóa đơn</button>' : ''}
      </div></div>`;
  }
  function resizeImage(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = reject;
      reader.onload = () => {
        const img = new Image();
        img.onerror = reject;
        img.onload = () => {
          const scale = Math.min(1, 1000 / Math.max(img.width, img.height));
          const c = document.createElement('canvas');
          c.width = Math.round(img.width * scale);
          c.height = Math.round(img.height * scale);
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          resolve(c.toDataURL('image/jpeg', 0.7));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }
  async function shopErrandAction(btn) {
    const card = btn.closest('.errand-card');
    const id = card.dataset.errandId;
    const kind = btn.dataset.shopErrand;
    try {
      if (kind === 'quote') {
        const lines = [...card.querySelectorAll('.eq-box .eq-row')]
          .filter((r) => r.querySelector('.eq-price'))
          .map((r) => ({ available: r.querySelector('.eq-available').checked, unitPrice: r.querySelector('.eq-price').value, substitute: r.querySelector('.eq-sub').value }));
        await api(`/api/shops/me/errands/${id}/quote`, {
          method: 'PATCH',
          auth: true,
          body: { lines, serviceFee: card.querySelector('.eq-service').value, shippingFee: card.querySelector('.eq-ship').value, shopNote: card.querySelector('.eq-note').value }
        });
        A().showToast('Đã gửi báo giá, chờ khách xác nhận.', 'success');
      } else if (kind === 'receipt') {
        const amounts = [...card.querySelectorAll('.er-amount')].map((i) => (i.disabled ? 0 : i.value));
        const file = card.querySelector('.er-image').files[0];
        const receiptImage = file ? await resizeImage(file) : undefined;
        await api(`/api/shops/me/errands/${id}/receipt`, { method: 'PATCH', auth: true, body: { actualAmounts: amounts, note: card.querySelector('.er-note').value, receiptImage } });
        A().showToast('Đã lưu hóa đơn.', 'success');
      } else if (kind === 'view-receipt') {
        const d = await api(`/api/shops/me/errands/${id}/receipt-image`, { auth: true });
        return showImage(d.receiptImage);
      } else {
        let reason = '';
        let paymentReceived;
        let receipts;
        if (kind === 'CANCELLED' || kind === 'REJECTED') {
          reason = window.prompt('Lý do (khách sẽ nhận được):', '');
          if (!reason) return;
        }
        if (kind === 'COMPLETED') {
          const total = card.querySelector('.errand-total b');
          if (!window.confirm(`Xác nhận đã giao hàng và đã nhận đủ ${total ? total.textContent : ''} của khách?`)) return;
          paymentReceived = true;
          if (card.dataset.payment === 'TRANSFER_ON_DELIVERY') {
            receipts = [];
            const due = Number(String(total ? total.textContent : '0').replace(/\D/g, ''));
            let sum = 0;
            while (receipts.length < 5) {
              const amount = Number(window.prompt(`Giao dịch ${receipts.length + 1}: số tiền trên sao kê ngân hàng (đ), đã nhập ${sum.toLocaleString('vi-VN')}đ:`, String(Math.max(0, due - sum))));
              const paymentRef = amount ? window.prompt('Mã giao dịch ngân hàng (chữ A-Z, số, . _ / -):', '') : '';
              if (!amount || !paymentRef) return;
              receipts.push({ amount, paymentRef });
              sum += amount;
              if (sum >= due || !window.confirm('Chưa đủ tiền. Khách chuyển thêm giao dịch khác?')) break;
            }
          }
        }
        await api(`/api/shops/me/errands/${id}/status`, { method: 'PATCH', auth: true, body: { status: kind, reason, paymentReceived, receipts } });
      }
    } catch (err) {
      A().showToast(err.message, 'error');
    }
    loadShopErrands();
  }

  // ------------------------------------------------------------------ init
  function init() {
    const sel = $('langSelect');
    sel.innerHTML = I().languages.map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
    sel.value = I().lang;
    sel.addEventListener('change', () => I().setLang(sel.value));
    I().apply();
    document.addEventListener('siri:lang', () => {
      renderHome();
      loadHomeVouchers();
      if (!$('chatPanel').classList.contains('hidden') || $('chatMessages').children.length <= 1) renderChatIntro();
      if (!$('errandModalBackdrop').classList.contains('hidden')) switchErrandTab(document.querySelector('[data-errand-tab].active').dataset.errandTab);
    });

    document.querySelectorAll('.view-btn').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));
    $('homeOpenMap').addEventListener('click', () => setView('map'));
    $('homeSeeAllShops').addEventListener('click', () => setView('map'));
    ['homeOpenErrand', 'homeErrandBtn', 'btnOpenErrand'].forEach((id) => $(id).addEventListener('click', () => openErrand()));
    ['homeRegisterShop', 'homeRegisterShop2'].forEach((id) => $(id).addEventListener('click', () => A().openMerchantPortal('register')));
    $('homeSearchForm').addEventListener('submit', (ev) => {
      ev.preventDefault();
      const q = $('homeSearchInput').value.trim();
      setView('map');
      if (q) A().searchFor(q);
    });
    $('homeView').addEventListener('click', (ev) => {
      const cat = ev.target.closest('[data-cat]');
      if (cat) {
        setView('map');
        return A().filterCategory(cat.dataset.cat);
      }
      const sv = ev.target.closest('[data-save-voucher]');
      if (sv) {
        const saved = loadLs('siri_saved_vouchers', []);
        if (!saved.includes(sv.dataset.saveVoucher)) saved.push(sv.dataset.saveVoucher);
        saveLs('siri_saved_vouchers', saved.slice(-50));
        sv.textContent = t('home.saved');
        sv.className = 'btn btn-sm btn-secondary';
        return;
      }
      const shop = ev.target.closest('[data-shop]');
      if (shop) openShop(shop.dataset.shop);
    });

    $('chatFab').addEventListener('click', () => {
      $('chatPanel').classList.remove('hidden');
      $('chatFab').classList.add('hidden');
      $('chatInput').focus();
    });
    $('chatClose').addEventListener('click', () => {
      $('chatPanel').classList.add('hidden');
      $('chatFab').classList.remove('hidden');
    });
    $('chatForm').addEventListener('submit', (ev) => {
      ev.preventDefault();
      const v = $('chatInput').value;
      $('chatInput').value = '';
      sendChat(v);
    });
    $('chatQuick').addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-q]');
      if (b) quickChat(b.dataset.q);
    });
    $('chatMessages').addEventListener('click', (ev) => {
      const c = ev.target.closest('[data-shop]');
      if (c) openShop(c.dataset.shop);
    });

    document.querySelectorAll('[data-errand-tab]').forEach((b) => b.addEventListener('click', () => switchErrandTab(b.dataset.errandTab)));
    $('btnErrandAddItem').addEventListener('click', () => {
      if ($('errandItems').children.length < 30) $('errandItems').insertAdjacentHTML('beforeend', itemRow());
    });
    $('errandItems').addEventListener('click', (ev) => {
      const del = ev.target.closest('.ei-del');
      if (del && $('errandItems').children.length > 1) del.closest('.errand-item').remove();
    });
    $('errandShopList').addEventListener('change', (ev) => {
      if (ev.target.name === 'errShop') selectedErrandShop = ev.target.value;
    });
    $('errandForm').addEventListener('submit', submitErrand);
    $('errandMine').addEventListener('click', (ev) => {
      const my = ev.target.closest('[data-my-errand]');
      if (my) return showMyErrand(my.dataset.myErrand);
      const acc = ev.target.closest('[data-errand-accept]');
      if (acc) return errandCustomerAction('accept', acc.dataset.errandAccept, acc.dataset.version);
      const can = ev.target.closest('[data-errand-cancel]');
      if (can) return errandCustomerAction('cancel', can.dataset.errandCancel);
      const rc = ev.target.closest('[data-errand-receipt]');
      if (rc) errandCustomerAction('receipt', rc.dataset.errandReceipt);
    });

    $('errandSettingsForm').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      try {
        await api('/api/shops/me/errand-settings', {
          method: 'PUT',
          auth: true,
          body: {
            enabled: $('errEnabled').checked,
            serviceFee: $('errServiceFee').value,
            leadMinutes: $('errLead').value,
            newCustomerMaxValue: $('errNewMax').value,
            unverifiedMaxValue: $('errUnverifiedMax') ? $('errUnverifiedMax').value : undefined,
            maxGoodsValue: $('errMaxGoods').value,
            markets: $('errMarkets').value,
            note: $('errNote').value
          }
        });
        A().showToast('Đã lưu cài đặt Đi chợ hộ.', 'success');
      } catch (err) {
        A().showToast(err.message, 'error');
      }
    });
    $('btnRefreshErrands').addEventListener('click', loadShopErrands);
    $('dashErrandList').addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-shop-errand]');
      if (b) shopErrandAction(b);
    });

    const view = localStorage.getItem(VIEW_KEY) || 'home';
    setView(view === 'map' ? 'map' : 'home');
    initChat();
    pollErrands();
  }

  // Customer-side notifications for personal-shopping requests (polling every 20s)
  async function pollErrands() {
    const list = loadLs(ERR_KEY, []).slice(0, 15);
    for (const entry of list) {
      const prev = lastErrandStatus[entry.code];
      if (prev === 'COMPLETED' || prev === 'CANCELLED' || prev === 'REJECTED') continue;
      const prevSeq = lastErrandSeq[entry.code];
      try {
        const d = await api(`/api/errands/${encodeURIComponent(entry.code)}/notifications`, { headers: { 'x-tracking-token': entry.token } });
        const top = d.notifications[0];
        const topSeq = top ? Number(top.seq) || 0 : 0;
        const changed = prevSeq !== undefined && topSeq > prevSeq;
        if (changed) A().showToast(`🛒 ${top.title}`, 'success');
        lastErrandSeq[entry.code] = topSeq;
        lastErrandStatus[entry.code] = d.status;
        if (changed && currentErrand === entry.code && !$('errandModalBackdrop').classList.contains('hidden')) showMyErrand(entry.code);
      } catch (_) {
        /* ignore transient errors */
      }
    }
  }
  setInterval(pollErrands, 20000);

  window.SiriV45 = { loadShopErrands, openErrand, setView };
  document.addEventListener('siri:ready', () => {
    if (document.body.classList.contains('view-home')) renderHome();
  });
  document.addEventListener('DOMContentLoaded', init);
  document.addEventListener('click', async (ev) => {
    const b = ev.target.closest('#btnErrVerifyPhone');
    if (!b) return;
    const tok = await verifyPhone($('errPhone').value);
    if (tok) b.textContent = t('errand.phoneVerified');
  });
})();

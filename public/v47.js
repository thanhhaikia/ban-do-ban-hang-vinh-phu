/* V4.7 shop channel: quick price / stock update (one screen, one save). */
(function () {
  'use strict';
  const A = () => window.SiriApp;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const fold = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();
  // "30000", "30.000" or "30,000" only; anything else is refused, never guessed
  const parseMoney = (raw) => {
    const s = String(raw).replace(/\s/g, '');
    if (/^\d{1,3}([.,]\d{3})+$/.test(s)) return Number(s.replace(/[.,]/g, ''));
    return /^\d{1,10}$/.test(s) ? Number(s) : NaN;
  };
  const parseQty = (raw) => {
    const s = String(raw).replace(/\s/g, '').replace(',', '.');
    return /^\d{1,7}(\.\d{1,3})?$/.test(s) ? Number(s) : NaN;
  };
  let products = [];
  let edits = {}; // id -> { price, stockQty, inStock, priceConfirmed }
  let filter = 'all';
  let query = '';
  let staleDays = 14;
  let saving = false;
  let conflictIds = {}; // id -> message shown on the row
  const draftKey = () => 'quickStockDraft:' + ((A().state.merchantShop || {}).id || '');
  const keepDraft = () => {
    try {
      const d = {};
      for (const p of dirtyList()) d[p.id] = edits[p.id];
      Object.keys(d).length ? sessionStorage.setItem(draftKey(), JSON.stringify(d)) : sessionStorage.removeItem(draftKey());
    } catch (_) {}
  };

  function css() {
    if (document.getElementById('v47css')) return;
    const st = document.createElement('style');
    st.id = 'v47css';
    st.textContent = `
      #quickStock{position:fixed;inset:0;z-index:5000;background:#f8fafc;display:flex;flex-direction:column;}
      #quickStock header{background:#0f172a;color:#fff;padding:10px 12px;display:flex;gap:8px;align-items:center;}
      #quickStock header strong{flex:1;font-size:15px;}
      #quickStock .qs-tools{padding:8px 12px;display:flex;gap:6px;flex-wrap:wrap;background:#fff;border-bottom:1px solid #e2e8f0;}
      #quickStock .qs-tools input{flex:1 1 180px;min-width:0;padding:9px 10px;border:1px solid #cbd5e1;border-radius:8px;font-size:15px;}
      #quickStock .qs-chip{border:1px solid #cbd5e1;background:#fff;border-radius:999px;padding:7px 11px;font-size:13px;cursor:pointer;}
      #quickStock .qs-chip.on{background:#0f172a;color:#fff;border-color:#0f172a;}
      #quickStock .qs-list{flex:1;overflow:auto;padding:8px 12px 90px;}
      #quickStock .qs-row{background:#fff;border:1px solid #e2e8f0;border-radius:10px;padding:8px 10px;margin-bottom:6px;display:grid;grid-template-columns:1fr 104px 80px 74px;gap:6px;align-items:center;}
      #quickStock .qs-row.dirty{border-color:#f59e0b;background:#fffbeb;}
      #quickStock .qs-row.bad{border-color:#dc2626;background:#fef2f2;}
      #quickStock .qs-name{font-size:14px;font-weight:600;line-height:1.25;}
      #quickStock .qs-sub{font-size:11.5px;color:#64748b;}
      #quickStock .qs-tag{display:inline-block;border-radius:6px;padding:1px 6px;font-size:11px;margin-right:4px;}
      #quickStock .qs-row input{width:100%;padding:9px 6px;border:1px solid #cbd5e1;border-radius:8px;font-size:15px;text-align:right;}
      #quickStock .qs-toggle{border:none;border-radius:8px;padding:9px 4px;font-size:13px;font-weight:600;cursor:pointer;}
      #quickStock .qs-toggle.in{background:#dcfce7;color:#166534;}
      #quickStock .qs-toggle.out{background:#fee2e2;color:#991b1b;}
      #quickStock .qs-ok{border:1px dashed #94a3b8;background:#fff;border-radius:6px;font-size:11px;padding:2px 6px;cursor:pointer;margin-top:3px;}
      #quickStock footer{position:fixed;left:0;right:0;bottom:0;background:#fff;border-top:1px solid #e2e8f0;padding:10px 12px;display:flex;gap:8px;align-items:center;}
      #quickStock footer .qs-msg{flex:1;font-size:13px;color:#475569;}
      #quickStock footer button{padding:12px 16px;border-radius:10px;border:none;background:#ea580c;color:#fff;font-weight:700;font-size:15px;cursor:pointer;}
      #quickStock footer button:disabled{background:#cbd5e1;cursor:default;}
      @media (max-width:520px){#quickStock .qs-row{grid-template-columns:1fr 92px 64px 62px;}}
    `;
    document.head.appendChild(st);
  }

  const cur = (p) => {
    const e = edits[p.id] || {};
    const c = Object.assign({ price: p.price, stockQty: p.stockQty, inStock: p.inStock !== false }, e);
    // a typed stock decides "còn / hết" unless the shop pressed the button after typing
    if (e.stockQty !== undefined && e.inStock === undefined) {
      const q = parseQty(e.stockQty);
      if (!Number.isNaN(q)) c.inStock = q > 0;
    }
    return c;
  };
  // what the shop was looking at when it started typing: a draft is only valid against these
  const baseOf = (p) => ({ v: (p.attention || {}).stockVersion || 0, u: p.updatedAt || null });
  const editOf = (p) => (edits[p.id] = edits[p.id] || { base: baseOf(p) });
  // a draft typed against older numbers stays flagged, through any number of reloads, until the shop confirms that row
  const isStale = (p) => {
    const e = edits[p.id];
    const now = baseOf(p);
    return !!e && !(e.base && e.base.v === now.v && e.base.u === now.u);
  };
  const staleList = () => dirtyList().filter(isStale);
  const staleMsg = (p) => `Vừa thay đổi: hiện còn ${p.stockQty}, giá ${Number(p.price).toLocaleString('vi-VN')}đ. Kiểm tra lại số bạn nhập rồi bấm "Đã kiểm tra".`;
  const isDirty = (p) => {
    const e = edits[p.id];
    return !!e && (e.priceConfirmed || (e.price !== undefined && String(e.price) !== String(p.price)) || (e.stockQty !== undefined && String(e.stockQty) !== String(p.stockQty)) || (e.inStock !== undefined && e.inStock !== (p.inStock !== false)));
  };
  const dirtyList = () => products.filter(isDirty);

  function visible() {
    const q = fold(query);
    return products.filter((p) => {
      const a = p.attention || {};
      if (filter === 'low' && !a.lowStock) return false;
      if (filter === 'out' && !a.outOfStock) return false;
      if (filter === 'stale' && !a.stalePrice) return false;
      if (filter === 'dirty' && !isDirty(p)) return false;
      return !q || fold(`${p.name} ${p.sku || ''} ${p.brand || ''} ${p.keywords || ''}`).includes(q);
    });
  }

  function rowHtml(p) {
    const c = cur(p);
    const a = p.attention || {};
    const tags = [
      a.outOfStock ? '<span class="qs-tag" style="background:#fee2e2;color:#991b1b;">Hết hàng</span>' : '',
      a.lowStock ? '<span class="qs-tag" style="background:#fef3c7;color:#92400e;">Sắp hết</span>' : '',
      a.stalePrice ? `<span class="qs-tag" style="background:#e0e7ff;color:#3730a3;">Giá ${a.priceAgeDays} ngày chưa cập nhật</span>` : '',
      a.packPricesToCheck ? '<span class="qs-tag" style="background:#ffedd5;color:#9a3412;">Kiểm tra giá thùng / bao</span>' : ''
    ].join('');
    const stale = isDirty(p) && isStale(p);
    const msg = stale ? staleMsg(p) : conflictIds[p.id];
    const warn = msg ? `<div class="qs-sub" style="color:#b91c1c;font-weight:600;">${esc(msg)}${stale ? ` <button type="button" class="qs-ok" data-ack="1" ${saving ? 'disabled' : ''}>Đã kiểm tra, dùng số tôi nhập</button>` : ''}</div>` : '';
    const dis = saving ? 'disabled' : '';
    const confirmed = edits[p.id] && edits[p.id].priceConfirmed;
    return `<div class="qs-row ${msg ? 'bad' : isDirty(p) ? 'dirty' : ''}" data-id="${esc(p.id)}">
      <div>
        <div class="qs-name">${esc(p.name)}</div>
        <div class="qs-sub">${esc(p.unit || '')}${p.brand ? ' · ' + esc(p.brand) : ''}</div>
        <div>${tags}${a.stalePrice ? `<button type="button" class="qs-ok" data-ok="1">${confirmed ? '✓ Đã xác nhận giá' : 'Giá vẫn đúng'}</button>` : ''}</div>${warn}
      </div>
      <input type="text" inputmode="numeric" ${dis} data-f="price" value="${esc(c.price)}" aria-label="Giá bán (đ)">
      <input type="text" inputmode="decimal" ${dis} data-f="stockQty" value="${esc(c.stockQty == null ? '' : c.stockQty)}" aria-label="Tồn kho">
      <button type="button" ${dis} class="qs-toggle ${c.inStock ? 'in' : 'out'}" data-toggle="1">${c.inStock ? 'Còn' : 'Hết'}</button>
    </div>`;
  }

  function render() {
    const box = document.getElementById('quickStock');
    if (!box) return;
    const n = (k) => products.filter((p) => (p.attention || {})[k]).length;
    const chips = [
      ['all', `Tất cả (${products.length})`],
      ['low', `Sắp hết (${n('lowStock')})`],
      ['out', `Hết hàng (${n('outOfStock')})`],
      ['stale', `Giá cũ ≥${staleDays} ngày (${n('stalePrice')})`],
      ['dirty', `Đang sửa (${dirtyList().length})`]
    ];
    box.querySelector('.qs-chips').innerHTML = chips.map(([k, l]) => `<button type="button" class="qs-chip ${filter === k ? 'on' : ''}" data-chip="${k}">${l}</button>`).join('');
    const list = visible();
    box.querySelector('.qs-list').innerHTML =
      `<div class="qs-sub" style="display:grid;grid-template-columns:1fr 104px 80px 74px;gap:6px;padding:0 10px 4px;"><span>Mặt hàng</span><span style="text-align:right;">Giá (đ)</span><span style="text-align:right;">Tồn kho</span><span style="text-align:center;">Bán</span></div>` +
      (list.length ? list.map(rowHtml).join('') : '<div class="qs-sub" style="padding:20px;text-align:center;">Không có mặt hàng nào.</div>');
    foot();
  }

  function foot(msg) {
    const box = document.getElementById('quickStock');
    const d = dirtyList().length;
    box.querySelector('footer button').disabled = !d || saving;
    keepDraft();
    box.querySelector('footer button').textContent = d ? `💾 Lưu ${d} thay đổi` : 'Chưa có thay đổi';
    box.querySelector('.qs-msg').textContent = msg || 'Sửa giá, tồn kho rồi bấm Lưu một lần.';
  }

  async function load(keepEdits) {
    const res = await A().apiRequest('/api/shops/me/products', { auth: true });
    products = (res.products || []).slice().sort((a, b) => {
      const w = (p) => (p.attention.outOfStock ? 0 : p.attention.lowStock ? 1 : p.attention.stalePrice ? 2 : 3);
      return w(a) - w(b) || String(a.name).localeCompare(String(b.name), 'vi');
    });
    staleDays = (res.attention && res.attention.stalePriceDays) || 14;
    if (!keepEdits) edits = {};
    for (const id of Object.keys(edits)) if (!products.some((p) => p.id === id)) delete edits[id];
    render();
  }

  async function save() {
    if (saving) return;
    const box = document.getElementById('quickStock');
    const items = [];
    const bad = [];
    conflictIds = {};
    for (const p of dirtyList()) {
      const e = edits[p.id];
      const base = e.base || baseOf(p);
      const it = { id: p.id, expectedUpdatedAt: base.u };
      if (e.price !== undefined && String(e.price) !== String(p.price)) {
        it.price = parseMoney(e.price);
        if (Number.isNaN(it.price)) bad.push(p.id);
      }
      if (e.stockQty !== undefined && String(e.stockQty) !== String(p.stockQty)) {
        it.stockQty = parseQty(e.stockQty);
        if (Number.isNaN(it.stockQty)) bad.push(p.id);
      }
      if (e.inStock !== undefined) it.inStock = e.inStock;
      // "còn hàng" with a stock of 0 is a contradiction: ask for a number instead of guessing
      if (it.inStock === true && Number(it.stockQty !== undefined ? it.stockQty : p.stockQty) <= 0) {
        bad.push(p.id);
        conflictIds[p.id] = 'Đang bật "Còn" nhưng tồn kho là 0: nhập số tồn kho.';
      }
      if (it.stockQty !== undefined || it.inStock !== undefined) it.expectedStockVersion = base.v;
      if (e.priceConfirmed) it.priceConfirmed = true;
      items.push(it);
    }
    if (bad.length) {
      filter = 'dirty';
      render();
      box.querySelectorAll('.qs-row').forEach((r) => r.classList.toggle('bad', bad.includes(r.dataset.id)));
      return foot('Dòng tô đỏ chưa đúng: giá chỉ nhập chữ số (30000 hoặc 30.000), tồn kho là số không âm.');
    }
    const unchecked = staleList();
    if (unchecked.length) {
      filter = 'dirty';
      render();
      return foot(`Chưa lưu: ${unchecked.length} mặt hàng đã thay đổi từ lúc bạn nhập (dòng tô đỏ). Xem số thật rồi bấm "Đã kiểm tra" ở từng dòng.`);
    }
    if (items.length > 200) return foot(`Đang sửa ${items.length} mặt hàng: mỗi lần lưu tối đa 200. Lưu bớt rồi sửa tiếp.`);
    saving = true;
    render();
    foot('Đang lưu...');
    try {
      const out = await A().apiRequest('/api/shops/me/products/bulk', { method: 'PATCH', auth: true, body: { items } });
      saving = false;
      filter = 'all';
      await load();
      const packs = (out.packWarnings || []).map((w) => w.name);
      foot(`Đã lưu ${out.updatedCount} mặt hàng.` + (packs.length ? ` Nhớ kiểm tra giá thùng / bao của: ${packs.slice(0, 4).join(', ')}${packs.length > 4 ? '…' : ''}.` : ''));
      A().showToast(`Đã cập nhật ${out.updatedCount} mặt hàng.`);
      if (A().refreshMerchant) A().refreshMerchant();
    } catch (err) {
      saving = false;
      const list = (err.payload && err.payload.conflicts) || [];
      if (list.length) {
        // nothing was saved: reload the real numbers, keep what the shop typed, and point at the rows to re-check
        await load(true).catch(() => {});
        filter = 'dirty';
        render();
        return foot(`Chưa lưu: ${list.length} mặt hàng vừa thay đổi (có đơn mới hoặc sửa ở máy khác). Xem dòng tô đỏ rồi Lưu lại.`);
      }
      render();
      foot(err.message);
    }
  }

  function open() {
    css();
    let box = document.getElementById('quickStock');
    if (!box) {
      box = document.createElement('div');
      box.id = 'quickStock';
      box.innerHTML = `
        <header><strong>⚡ Cập nhật nhanh giá / tồn kho</strong><button type="button" class="btn btn-xs btn-outline" data-close="1" style="color:#fff;border-color:#fff;">Đóng</button></header>
        <div class="qs-tools"><input type="search" placeholder="Tìm mặt hàng..." aria-label="Tìm mặt hàng"><div class="qs-chips" style="display:flex;gap:6px;flex-wrap:wrap;"></div></div>
        <div class="qs-list"></div>
        <footer><span class="qs-msg"></span><button type="button" data-save="1"></button></footer>`;
      document.body.appendChild(box);
      box.addEventListener('click', (ev) => {
        const t = ev.target;
        if (t.dataset.close) {
          if (saving) return;
          if (dirtyList().length && !confirm('Còn thay đổi chưa lưu. Đóng và bỏ các thay đổi?')) return;
          edits = {};
          keepDraft();
          box.remove();
        } else if (t.dataset.chip) {
          filter = t.dataset.chip;
          render();
        } else if (t.dataset.save) {
          save();
        } else if (t.dataset.ack) {
          if (saving) return;
          const p = products.find((x) => x.id === t.closest('.qs-row').dataset.id);
          edits[p.id].base = baseOf(p);
          delete conflictIds[p.id];
          keepDraft();
          render();
        } else if (t.dataset.toggle || t.dataset.ok) {
          const row = t.closest('.qs-row');
          const p = products.find((x) => x.id === row.dataset.id);
          const e = editOf(p);
          if (saving) return;
          delete conflictIds[p.id];
          if (t.dataset.toggle) e.inStock = !cur(p).inStock;
          else e.priceConfirmed = !e.priceConfirmed;
          row.outerHTML = rowHtml(p);
          foot();
        }
      });
      box.addEventListener('input', (ev) => {
        const t = ev.target;
        if (t.type === 'search') {
          query = t.value;
          const pos = t.selectionStart;
          render();
          const s = box.querySelector('input[type=search]');
          s.focus();
          s.setSelectionRange(pos, pos);
          return;
        }
        const row = t.closest('.qs-row');
        if (!row || !t.dataset.f) return;
        const p = products.find((x) => x.id === row.dataset.id);
        const e = editOf(p);
        e[t.dataset.f] = t.value.trim();
        if (t.dataset.f === 'stockQty') {
          // the number typed now decides còn / hết
          delete e.inStock;
          const c = cur(p);
          const btn = row.querySelector('.qs-toggle');
          btn.className = 'qs-toggle ' + (c.inStock ? 'in' : 'out');
          btn.textContent = c.inStock ? 'Còn' : 'Hết';
        }
        row.classList.toggle('dirty', isDirty(p));
        if (!isStale(p)) row.classList.remove('bad');
        foot();
      });
    }
    box.querySelector('.qs-list').innerHTML = '<div class="qs-sub" style="padding:20px;text-align:center;">Đang tải...</div>';
    conflictIds = {};
    try {
      edits = JSON.parse(sessionStorage.getItem(draftKey()) || '{}') || {};
    } catch (_) {
      edits = {};
    }
    const restored = Object.keys(edits).length;
    load(true)
      .then(() => {
        if (!restored || !dirtyList().length) return;
        const stale = staleList().length;
        if (stale) filter = 'dirty';
        render();
        foot(`Đã khôi phục ${dirtyList().length} thay đổi chưa lưu từ lần trước.` + (stale ? ` ${stale} mặt hàng đã thay đổi từ lúc đó (dòng tô đỏ): kiểm tra lại trước khi Lưu.` : ''));
      })
      .catch((err) => (box.querySelector('.qs-list').textContent = err.message));
  }

  function mount() {
    const anchor = document.getElementById('btnToggleTemplatePicker');
    if (!anchor || document.getElementById('btnQuickStock')) return;
    const b = document.createElement('button');
    b.type = 'button';
    b.id = 'btnQuickStock';
    b.className = 'btn btn-primary';
    b.textContent = '⚡ Cập nhật nhanh giá / tồn kho';
    b.addEventListener('click', open);
    anchor.parentNode.insertBefore(b, anchor);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();
  window.SiriQuickStock = { open, parseMoney, parseQty };
})();

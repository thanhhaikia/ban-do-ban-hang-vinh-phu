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

  const cur = (p) => Object.assign({ price: p.price, stockQty: p.stockQty, inStock: p.inStock !== false }, edits[p.id] || {});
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
      a.stalePrice ? `<span class="qs-tag" style="background:#e0e7ff;color:#3730a3;">Giá ${a.priceAgeDays} ngày chưa cập nhật</span>` : ''
    ].join('');
    const confirmed = edits[p.id] && edits[p.id].priceConfirmed;
    return `<div class="qs-row ${isDirty(p) ? 'dirty' : ''}" data-id="${esc(p.id)}">
      <div>
        <div class="qs-name">${esc(p.name)}</div>
        <div class="qs-sub">${esc(p.unit || '')}${p.brand ? ' · ' + esc(p.brand) : ''}</div>
        <div>${tags}${a.stalePrice ? `<button type="button" class="qs-ok" data-ok="1">${confirmed ? '✓ Đã xác nhận giá' : 'Giá vẫn đúng'}</button>` : ''}</div>
      </div>
      <input type="text" inputmode="numeric" data-f="price" value="${esc(c.price)}" aria-label="Giá bán (đ)">
      <input type="text" inputmode="decimal" data-f="stockQty" value="${esc(c.stockQty == null ? '' : c.stockQty)}" aria-label="Tồn kho">
      <button type="button" class="qs-toggle ${c.inStock ? 'in' : 'out'}" data-toggle="1">${c.inStock ? 'Còn' : 'Hết'}</button>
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
    box.querySelector('footer button').disabled = !d;
    box.querySelector('footer button').textContent = d ? `💾 Lưu ${d} thay đổi` : 'Chưa có thay đổi';
    box.querySelector('.qs-msg').textContent = msg || 'Sửa giá, tồn kho rồi bấm Lưu một lần.';
  }

  async function load() {
    const res = await A().apiRequest('/api/shops/me/products', { auth: true });
    products = (res.products || []).slice().sort((a, b) => {
      const w = (p) => (p.attention.outOfStock ? 0 : p.attention.lowStock ? 1 : p.attention.stalePrice ? 2 : 3);
      return w(a) - w(b) || String(a.name).localeCompare(String(b.name), 'vi');
    });
    staleDays = (res.attention && res.attention.stalePriceDays) || 14;
    edits = {};
    render();
  }

  async function save() {
    const box = document.getElementById('quickStock');
    const items = [];
    let bad = null;
    for (const p of dirtyList()) {
      const e = edits[p.id];
      const it = { id: p.id, expectedUpdatedAt: p.updatedAt || null };
      if (e.price !== undefined && String(e.price) !== String(p.price)) {
        it.price = parseMoney(e.price);
        if (Number.isNaN(it.price)) bad = bad || p.id;
      }
      if (e.stockQty !== undefined && String(e.stockQty) !== String(p.stockQty)) {
        it.stockQty = parseQty(e.stockQty);
        if (Number.isNaN(it.stockQty)) bad = bad || p.id;
      }
      if (e.inStock !== undefined) it.inStock = e.inStock;
      if (e.priceConfirmed) it.priceConfirmed = true;
      items.push(it);
    }
    const mark = (ids) => box.querySelectorAll('.qs-row').forEach((r) => r.classList.toggle('bad', ids.includes(r.dataset.id)));
    if (bad) {
      filter = 'dirty';
      render();
      mark([bad]);
      return foot('Dòng tô đỏ chưa đúng: giá chỉ nhập chữ số (30000 hoặc 30.000), tồn kho là số không âm.');
    }
    const btn = box.querySelector('footer button');
    btn.disabled = true;
    try {
      const out = await A().apiRequest('/api/shops/me/products/bulk', { method: 'PATCH', auth: true, body: { items } });
      await load();
      foot(`Đã lưu ${out.updatedCount} mặt hàng.`);
      A().showToast(`Đã cập nhật ${out.updatedCount} mặt hàng.`);
      if (A().refreshMerchant) A().refreshMerchant();
    } catch (err) {
      foot(err.message);
      btn.disabled = false;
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
          if (dirtyList().length && !confirm('Còn thay đổi chưa lưu. Đóng và bỏ các thay đổi?')) return;
          box.remove();
        } else if (t.dataset.chip) {
          filter = t.dataset.chip;
          render();
        } else if (t.dataset.save) {
          save();
        } else if (t.dataset.toggle || t.dataset.ok) {
          const row = t.closest('.qs-row');
          const p = products.find((x) => x.id === row.dataset.id);
          const e = (edits[p.id] = edits[p.id] || {});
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
        (edits[p.id] = edits[p.id] || {})[t.dataset.f] = t.value.trim();
        row.classList.toggle('dirty', isDirty(p));
        row.classList.remove('bad');
        foot();
      });
    }
    box.querySelector('.qs-list').innerHTML = '<div class="qs-sub" style="padding:20px;text-align:center;">Đang tải...</div>';
    load().catch((err) => (box.querySelector('.qs-list').textContent = err.message));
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

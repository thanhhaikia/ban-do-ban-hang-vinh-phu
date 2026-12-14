/* ==========================================================================
   BẢN ĐỒ BÁN HÀNG THỰC TẾ VINH PHÚ - BÌNH TRUNG (BÁN KÍNH 30KM)
   Frontend Application (Leaflet + Real-time Search + Dynamic VietQR + Member Portal)
   ========================================================================== */

(function () {
  'use strict';

  // --------------------------------------------------------------------------
  // Constants & Fallback Configuration
  // --------------------------------------------------------------------------
  const DEFAULT_CENTER = {
    name: 'Xã Thăng Điền, TP. Đà Nẵng (tâm Vĩnh Phú)',
    shortName: 'Xã Thăng Điền, TP. Đà Nẵng',
    lat: 15.6566664,
    lng: 108.4103258
  };

  const DEFAULT_CATEGORIES = [
    { id: 'tap_hoa', name: 'Tạp hóa & Đại lý Bia - Nước ngọt', shortName: 'Tạp hóa & Bia', icon: '🏪', color: '#e11d48' },
    { id: 'cafe', name: 'Quán Cà phê & Đồ uống', shortName: 'Cafe & Đồ uống', icon: '☕', color: '#d97706' },
    { id: 'dien_nuoc', name: 'Điện nước & Kim khí', shortName: 'Điện nước', icon: '🔧', color: '#0284c7' },
    { id: 'vat_tu', name: 'Vật tư Xây dựng & Thiết bị', shortName: 'Vật tư XD', icon: '🧱', color: '#4f46e5' },
    { id: 'ho_kinh_doanh', name: 'Hộ kinh doanh Nông sản & Gia dụng', shortName: 'Nông sản & Hộ KD', icon: '🌾', color: '#16a34a' }
  ];

  const DEFAULT_BANKS = [
    { bin: '970436', shortName: 'Vietcombank', code: 'VCB', name: 'Vietcombank' },
    { bin: '970415', shortName: 'VietinBank', code: 'ICB', name: 'VietinBank' },
    { bin: '970422', shortName: 'MBBank', code: 'MB', name: 'MBBank' },
    { bin: '970418', shortName: 'BIDV', code: 'BIDV', name: 'BIDV' },
    { bin: '970405', shortName: 'Agribank', code: 'VBA', name: 'Agribank' },
    { bin: '970407', shortName: 'Techcombank', code: 'TCB', name: 'Techcombank' },
    { bin: '970416', shortName: 'ACB', code: 'ACB', name: 'ACB' },
    { bin: '970432', shortName: 'VPBank', code: 'VPB', name: 'VPBank' },
    { bin: '970423', shortName: 'TPBank', code: 'TPB', name: 'TPBank' },
    { bin: '970403', shortName: 'Sacombank', code: 'STB', name: 'Sacombank' }
  ];

  const STATUS_LABELS = {
    PENDING: 'Chờ xác nhận',
    CONFIRMED: 'Đã xác nhận',
    SHIPPING: 'Đang giao hàng',
    COMPLETED: 'Hoàn tất',
    CANCELLED: 'Đã hủy'
  };

  const PAYMENT_STATUS_LABELS = {
    UNPAID: 'Chưa thanh toán',
    CUSTOMER_MARKED_PAID: 'Khách đã báo chuyển khoản',
    PAID: 'Đã thanh toán',
    REFUNDED: 'Đã hoàn tiền'
  };

  const PAYMENT_METHOD_LABELS = {
    CASH_COD: 'Tiền mặt khi nhận hàng (COD)',
    TRANSFER_ON_DELIVERY: 'Chuyển khoản sau khi nhận hàng',
    VIETQR_NOW: 'Thanh toán chuyển khoản mã QR luôn (VietQR)'
  };

  const STORAGE_KEYS = {
    CUSTOMER_LOC: 'vp_customer_loc_v1',
    CUSTOMER_PROFILE: 'vp_customer_profile_v1',
    CART: 'vp_cart_v1',
    RECENT_ORDERS: 'vp_recent_orders_v1',
    MERCHANT_TOKEN: 'vp_merchant_token_v1'
  };

  // --------------------------------------------------------------------------
  // Application State
  // --------------------------------------------------------------------------
  const state = {
    checkoutPromo: { voucherCode: '', usePoints: false, balance: null },
    routeRequestId: 0,
    config: {
      center: { ...DEFAULT_CENTER },
      maxRadiusKm: 50,
      categories: [...DEFAULT_CATEGORIES],
      banks: [...DEFAULT_BANKS],
      adminUnits50km: [],
      demoShops: []
    },
    customerLoc: loadJson(STORAGE_KEYS.CUSTOMER_LOC, {
      lat: DEFAULT_CENTER.lat,
      lng: DEFAULT_CENTER.lng
    }),
    customerProfile: loadJson(STORAGE_KEYS.CUSTOMER_PROFILE, {
      name: '',
      phone: '',
      email: '',
      address: ''
    }),
    filters: {
      q: '',
      category: '',
      sort: 'nearest',
      radiusKm: 50
    },
    searchResults: [], // [{ shop, distanceKm, estimatedShipFee, canDeliverToCustomer, matchedProducts }]
    activeDrawerShop: null,
    activeDrawerProducts: [],
    cart: loadJson(STORAGE_KEYS.CART, {
      shopId: null,
      shopSnapshot: null,
      items: []
    }),
    recentOrders: loadJson(STORAGE_KEYS.RECENT_ORDERS, []),
    lastCreatedOrder: null,
    trackedOrder: null,

    // Merchant Portal State
    merchantToken: localStorage.getItem(STORAGE_KEYS.MERCHANT_TOKEN) || '',
    merchantShop: null,
    merchantOrders: [],
    merchantOrderFilter: 'ALL',

    // Interactive Map Coordinate Picker State
    pickerMode: null, // null | 'customer' | 'checkout_customer' | 'reg_shop' | 'prof_shop'
    pickerTempCoord: null,
    returnModalAfterPick: null,

    // Map Instances & Layers
    map: null,
    layers: {
      street: null,
      satellite: null,
      activeBase: 'street',
      coverageCircle: null,
      customerRadiusCircle: null,
      centerMarker: null,
      customerMarker: null,
      shopsGroup: null,
      searchLinesGroup: null,
      routeGroup: null,
      pickerMarker: null
    },
    shopMarkerById: new Map()
  };

  // --------------------------------------------------------------------------
  // Utility Helpers
  // --------------------------------------------------------------------------
  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      return parsed !== null && parsed !== undefined ? parsed : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function saveJson(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (_) {}
  }

  function esc(value) {
    if (value === null || value === undefined) return '';
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatVnd(amount) {
    const num = Math.round(Number(amount) || 0);
    return num.toLocaleString('vi-VN') + 'đ';
  }

  function formatKm(km) {
    const val = Number(km) || 0;
    return val < 1 ? val.toFixed(2) + ' km' : val.toFixed(2).replace(/\.00$/, '') + ' km';
  }

  function formatDateTime(iso) {
    if (!iso) return '';
    try {
      const d = new Date(iso);
      return d.toLocaleString('vi-VN', {
        hour: '2-digit',
        minute: '2-digit',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric'
      });
    } catch (_) {
      return String(iso);
    }
  }

  function haversineKm(lat1, lng1, lat2, lng2) {
    const toRad = (deg) => (deg * Math.PI) / 180;
    const R = 6371;
    const dLat = toRad(Number(lat2) - Number(lat1));
    const dLng = toRad(Number(lng2) - Number(lng1));
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(toRad(Number(lat1))) *
        Math.cos(toRad(Number(lat2))) *
        Math.sin(dLng / 2) *
        Math.sin(dLng / 2);
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  }

  function computeShippingClient(shop, distanceKm, subtotal) {
    if (!shop) {
      return {
        shippingMode: 'PAID',
        distanceKm: 0,
        shippingFee: 0,
        estimatedShipFee: 0,
        isFreeShip: false,
        canDeliver: true
      };
    }
    const dist = Math.max(0, Number(distanceKm) || 0);
    const deliveryRadiusKm = Number(shop.deliveryRadiusKm) > 0 ? Number(shop.deliveryRadiusKm) : 15;
    const rawMode = String(shop.shippingMode || '').trim().toUpperCase();
    const explicitFee = Number(shop.shippingFee);
    const baseShipFee = Math.max(0, Number(shop.baseShipFee) || 0);
    const shipFeePerKm = Math.max(0, Number(shop.shipFeePerKm) || 0);
    const freeShipMinOrder = Math.max(0, Number(shop.freeShipMinOrder) || 0);

    const shippingMode =
      rawMode === 'FREE' || rawMode === 'PAID'
        ? rawMode
        : Number.isFinite(explicitFee) && explicitFee === 0 && baseShipFee === 0 && shipFeePerKm === 0
          ? 'FREE'
          : 'PAID';

    let estimatedShipFee = 0;
    if (shippingMode === 'FREE') {
      estimatedShipFee = 0;
    } else if (Number.isFinite(explicitFee) && explicitFee > 0) {
      estimatedShipFee = Math.round(explicitFee);
    } else {
      const extraKm = dist <= 1.5 ? 0 : Math.ceil(dist - 1.5);
      estimatedShipFee = Math.round((baseShipFee + extraKm * shipFeePerKm) / 1000) * 1000;
    }

    let isFreeShip = shippingMode === 'FREE' || estimatedShipFee === 0;
    let shippingFee = isFreeShip ? 0 : estimatedShipFee;
    if (freeShipMinOrder > 0 && Number(subtotal) >= freeShipMinOrder) {
      isFreeShip = true;
      shippingFee = 0;
    }

    return {
      shippingMode,
      distanceKm: Math.round(dist * 100) / 100,
      deliveryRadiusKm,
      canDeliver: dist <= deliveryRadiusKm,
      estimatedShipFee,
      shippingFee,
      isFreeShip,
      freeShipMinOrder
    };
  }

  function renderContactButtonsHtml(shop) {
    if (!shop) return '';
    const phone = shop.showPhone !== false ? String(shop.phone || '').trim() : '';
    const zaloPhone = String(shop.zaloPhone || shop.phone || '').replace(/[^\d]/g, '');
    const zaloUrl =
      shop.showZalo !== false && zaloPhone
        ? shop.zaloUrl || `https://zalo.me/${zaloPhone}`
        : '';
    return `
      <span class="contact-actions">
        ${phone ? `<a class="btn-call" href="tel:${esc(phone)}" title="Gọi trực tiếp ${esc(phone)}">📞 Gọi ${esc(phone)}</a>` : ''}
        ${zaloUrl ? `<a class="btn-zalo" href="${esc(zaloUrl)}" target="_blank" rel="noopener" title="Nhắn Zalo shop">💬 Zalo</a>` : ''}
      </span>
    `;
  }

  function renderShippingBadgeHtml(shop, estimatedFee) {
    const mode = String(shop?.shippingMode || '').toUpperCase();
    const fee = Number(estimatedFee !== undefined ? estimatedFee : shop?.shippingFee || 0);
    if (mode === 'FREE' || fee === 0) {
      return `<span class="ship-badge-free">🚚 Miễn phí ship</span>`;
    }
    return `<span class="ship-badge-paid">🚚 Phí ship: ${formatVnd(fee)}${shop?.freeShipMinOrder ? ` (Freeship ≥ ${formatVnd(shop.freeShipMinOrder)})` : ''}</span>`;
  }

  function renderPolicyBadgesHtml(p) {
    if (!p) return '';
    const parts = [];
    const wMonths = Number(p.warrantyMonths) || 0;
    if (wMonths > 0) {
      parts.push(
        `<span class="policy-pill warranty" title="${esc(p.warrantyTerms || '')}">🛡️ Bảo hành ${wMonths} tháng</span>`
      );
    }
    const rType = String(p.returnPolicyType || 'NONE').toUpperCase();
    const rDays = Number(p.returnDays) || 0;
    if (rType !== 'NONE' && rDays > 0) {
      const label = rType === 'EXCHANGE' ? `Đổi trả ${rDays} ngày` : `Đổi trả ${rDays} ngày nếu lỗi`;
      parts.push(
        `<span class="policy-pill returns" title="${esc(p.returnPolicyText || '')}">🔄 ${esc(label)}</span>`
      );
    } else if (p.returnPolicyText) {
      parts.push(`<span class="policy-pill returns">🔄 ${esc(p.returnPolicyText)}</span>`);
    }
    return parts.length ? `<div class="policy-badges">${parts.join('')}</div>` : '';
  }

  let shopNotifTimer = null;
  let customerTrackTimer = null;
  let shopSseAbort = null;
  let custSseAbort = null;
  let lastShopNotifId = null;
  let lastCustNotifId = null;

  async function connectFetchSse(url, headers, signal, onNotification) {
    let lastEventId = '';
    let backoffMs = 2000;
    while (!signal.aborted) {
      try {
        const reqHeaders = { ...headers };
        if (lastEventId) reqHeaders['Last-Event-ID'] = lastEventId;
        const res = await fetch(url, { headers: reqHeaders, signal });
        if (!res.ok || !res.body) {
          if (res.status === 401 || res.status === 403) return;
          throw new Error(`SSE HTTP ${res.status}`);
        }
        backoffMs = 2000;
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = '';
        while (!signal.aborted) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          const chunks = buf.split('\n\n');
          buf = chunks.pop() || '';
          for (const chunk of chunks) {
            const lines = chunk.split('\n');
            const idLine = lines.find((l) => l.startsWith('id: '));
            if (idLine) lastEventId = idLine.slice(4).trim();
            const dataLine = lines.find((l) => l.startsWith('data: '));
            if (!dataLine) continue;
            try {
              const parsed = JSON.parse(dataLine.slice(6));
              if (parsed && parsed.id && parsed.type) {
                lastEventId = parsed.id;
                onNotification(parsed);
              }
            } catch (_) {}
          }
        }
      } catch (_) {}
      if (signal.aborted) return;
      await new Promise((r) => setTimeout(r, backoffMs));
      backoffMs = Math.min(15000, backoffMs * 2);
    }
  }

  function playNotifChime() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(1175, ctx.currentTime + 0.12);
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.36);
    } catch (_) {}
  }

  async function pollShopNotifications(isInitial = false) {
    if (!state.merchantToken) return;
    try {
      const data = await apiRequest('/api/shops/me/notifications', { auth: true });
      const list = Array.isArray(data.notifications) ? data.notifications : [];
      const unread = Number(data.unreadCount) || 0;
      const badge = document.getElementById('shopNotifBadge');
      if (badge) {
        badge.textContent = unread > 99 ? '99+' : String(unread);
        badge.classList.toggle('hidden', unread <= 0);
      }
      renderShopNotificationsDropdown(list);
      const newest = list[0];
      if (newest && lastShopNotifId && newest.id !== lastShopNotifId && !newest.isRead) {
        playNotifChime();
        showToast(`🔔 ${newest.title}`, 'success');
        loadMerchantOrders();
      }
      if (newest) lastShopNotifId = newest.id;
      else if (isInitial) lastShopNotifId = '__empty__';
    } catch (_) {}
  }

  function renderShopNotificationsDropdown(list) {
    const el = document.getElementById('shopNotifList');
    if (!el) return;
    if (!list.length) {
      el.innerHTML = `<div class="notif-empty">Chưa có thông báo đơn hàng nào.</div>`;
      return;
    }
    el.innerHTML = list
      .map(
        (n) => `
          <div class="notif-item ${n.isRead ? '' : 'unread'}" data-shop-notif-id="${esc(n.id)}" data-order-code="${esc(n.orderCode || '')}">
            <div class="notif-item-title">${n.isRead ? '' : '🔴 '}${esc(n.title)}</div>
            <div class="notif-item-msg">${esc(n.message)}</div>
            <div class="notif-item-time">${esc(formatDateTime(n.createdAt))}</div>
          </div>
        `
      )
      .join('');
  }

  function startShopNotifPolling() {
    stopShopNotifPolling();
    pollShopNotifications(true);
    // Primary channel: Authenticated SSE via fetch stream (no secrets in URL)
    if (state.merchantToken && typeof AbortController !== 'undefined') {
      shopSseAbort = new AbortController();
      connectFetchSse(
        '/api/notifications/stream',
        { Authorization: `Bearer ${state.merchantToken}` },
        shopSseAbort.signal,
        (notif) => {
          if (notif.id !== lastShopNotifId) {
            lastShopNotifId = notif.id;
            playNotifChime();
            showToast(`🔔 ${notif.title}`, 'success');
            pollShopNotifications(false);
            loadMerchantOrders();
          }
        }
      );
    }
    // Fallback channel: 8s polling if SSE disconnects
    shopNotifTimer = setInterval(() => pollShopNotifications(false), 8000);
  }

  function stopShopNotifPolling() {
    if (shopSseAbort) {
      shopSseAbort.abort();
      shopSseAbort = null;
    }
    if (shopNotifTimer) {
      clearInterval(shopNotifTimer);
      shopNotifTimer = null;
    }
    lastShopNotifId = null;
  }

  function stopCustomerOrderPolling() {
    if (custSseAbort) {
      custSseAbort.abort();
      custSseAbort = null;
    }
    if (customerTrackTimer) {
      clearInterval(customerTrackTimer);
      customerTrackTimer = null;
    }
  }

  function startCustomerOrderPolling(orderCode, trackingToken) {
    stopCustomerOrderPolling();
    if (!orderCode || !trackingToken) return;
    lastCustNotifId = null;
    // Primary channel: Header-authenticated SSE (trackingToken in x-tracking-token header, not URL)
    if (typeof AbortController !== 'undefined') {
      custSseAbort = new AbortController();
      connectFetchSse(
        `/api/notifications/stream?orderCode=${encodeURIComponent(orderCode)}`,
        { 'x-tracking-token': trackingToken },
        custSseAbort.signal,
        (notif) => {
          if (notif.id !== lastCustNotifId) {
            lastCustNotifId = notif.id;
            playNotifChime();
            showToast(`🔔 ${notif.title}`, 'success');
            lookupOrderByCode(orderCode, { silent: true });
          }
        }
      );
    }
    const poll = async () => {
      const backdrop = document.getElementById('trackingModalBackdrop');
      if (!backdrop || backdrop.classList.contains('hidden')) {
        stopCustomerOrderPolling();
        return;
      }
      try {
        const res = await apiRequest(
          `/api/orders/${encodeURIComponent(orderCode)}/notifications`,
          { headers: { 'x-tracking-token': trackingToken } }
        );
        const list = Array.isArray(res.notifications) ? res.notifications : [];
        const newest = list[0];
        if (newest && lastCustNotifId && newest.id !== lastCustNotifId) {
          playNotifChime();
          showToast(`🔔 ${newest.title}`, 'success');
          lookupOrderByCode(orderCode, { silent: true });
        }
        if (newest) lastCustNotifId = newest.id;
        else if (!lastCustNotifId) lastCustNotifId = '__empty__';
      } catch (_) {}
    };
    poll();
    customerTrackTimer = setInterval(poll, 8000);
  }

  function getCategoryMeta(catId) {
    const key = String(catId || '').toLowerCase();
    return (
      state.config.categories.find((c) => c.id === key || c.code === key) || {
        id: key || 'tap_hoa',
        name: catId || 'Cửa hàng thành viên',
        shortName: catId || 'Thành viên',
        icon: '🏪',
        color: '#0f766e'
      }
    );
  }

  function buildGoogleMapsPinUrl(lat, lng) {
    return `https://www.google.com/maps/search/?api=1&query=${Number(lat).toFixed(6)},${Number(lng).toFixed(6)}`;
  }

  function buildGoogleDirectionsUrl(fromLat, fromLng, toLat, toLng) {
    return `https://www.google.com/maps/dir/?api=1&origin=${Number(fromLat).toFixed(6)},${Number(fromLng).toFixed(6)}&destination=${Number(toLat).toFixed(6)},${Number(toLng).toFixed(6)}`;
  }

  function showToast(message, type = 'info') {
    const container = document.getElementById('toastContainer');
    if (!container || !message) return;
    const el = document.createElement('div');
    el.className = `toast ${type === 'error' ? 'toast-error' : type === 'warning' ? 'toast-warning' : ''}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, 3800);
  }

  async function copyText(text, label = 'thông tin') {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(String(text));
      } else {
        const ta = document.createElement('textarea');
        ta.value = String(text);
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      showToast(`Đã sao chép ${label}: ${text}`);
    } catch (_) {
      showToast(`Không thể sao chép tự động, vui lòng chép thủ công: ${text}`, 'warning');
    }
  }

  function debounce(fn, waitMs) {
    let timer = null;
    return function (...args) {
      clearTimeout(timer);
      timer = setTimeout(() => fn.apply(this, args), waitMs);
    };
  }

  // --------------------------------------------------------------------------
  // HTTP API Client
  // --------------------------------------------------------------------------
  async function apiRequest(path, options = {}) {
    const headers = Object.assign({ Accept: 'application/json' }, options.headers || {});
    if (options.body && !(options.body instanceof FormData)) {
      headers['Content-Type'] = 'application/json';
    }
    const sentToken = options.auth ? state.merchantToken : null;
    if (options.auth && state.merchantToken) {
      headers['Authorization'] = `Bearer ${state.merchantToken}`;
    }
    // an answer for a shop session that ended or changed meanwhile (sign-out, other tab) never reaches the page
    const stale = () => {
      if (options.auth && state.merchantToken !== sentToken) {
        const err = new Error('');
        err.sessionChanged = true;
        throw err;
      }
    };

    const response = await fetch(path, {
      method: options.method || 'GET',
      headers,
      body:
        options.body && typeof options.body === 'object' && !(options.body instanceof FormData)
          ? JSON.stringify(options.body)
          : options.body
    });

    let data = null;
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      data = await response.json();
    } else {
      const txt = await response.text();
      try {
        data = JSON.parse(txt);
      } catch (_) {
        data = { error: txt || `HTTP ${response.status}` };
      }
    }

    stale();
    if (!response.ok) {
      const err = new Error((data && data.error) || `Lỗi kết nối máy chủ (${response.status})`);
      err.status = response.status;
      err.payload = data;
      throw err;
    }

    return data;
  }

  // --------------------------------------------------------------------------
  // Modal Management
  // --------------------------------------------------------------------------
  function openModal(backdropId) {
    const el = document.getElementById(backdropId);
    if (el) el.classList.remove('hidden');
  }

  function closeModal(backdropId) {
    const el = document.getElementById(backdropId);
    if (el) el.classList.add('hidden');
  }

  function closeAllModals() {
    ['shopDrawerBackdrop', 'checkoutModalBackdrop', 'trackingModalBackdrop', 'merchantModalBackdrop'].forEach(
      closeModal
    );
  }

  // --------------------------------------------------------------------------
  // Leaflet Map Initialization & Layers
  // --------------------------------------------------------------------------
  function initMap() {
    const center = state.config.center || DEFAULT_CENTER;

    const streetLayer = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors'
    });

    const esriImagery = L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      {
        maxZoom: 19,
        attribution: 'Tiles &copy; Esri World Imagery'
      }
    );
    const esriTransport = L.tileLayer(
      'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}',
      {
        maxZoom: 19,
        opacity: 0.9
      }
    );
    const esriLabels = L.tileLayer(
      'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
      {
        maxZoom: 19,
        opacity: 0.95
      }
    );

    const satelliteHybrid = L.layerGroup([esriImagery, esriTransport, esriLabels]);

    const map = L.map('map', {
      center: [center.lat, center.lng],
      zoom: 12,
      zoomControl: true,
      layers: [streetLayer]
    });

    state.map = map;
    state.layers.street = streetLayer;
    state.layers.satellite = satelliteHybrid;

    // 50km Coverage Circle around Vinh Phú, Bình Trung
    state.layers.coverageCircle = L.circle([center.lat, center.lng], {
      radius: (state.config.maxRadiusKm || 50) * 1000,
      color: '#0f766e',
      weight: 2.5,
      dashArray: '10, 7',
      fillColor: '#14b8a6',
      fillOpacity: 0.045,
      interactive: false
    }).addTo(map);

    // Optional Customer Filter Radius Circle
    state.layers.customerRadiusCircle = L.circle([state.customerLoc.lat, state.customerLoc.lng], {
      radius: state.filters.radiusKm * 1000,
      color: '#2563eb',
      weight: 1.5,
      dashArray: '5, 6',
      fillColor: '#3b82f6',
      fillOpacity: 0.02,
      interactive: false
    });

    // Xã Thăng Điền (tâm Vĩnh Phú) Center Anchor Marker with Siri Nono Emblem
    const centerIcon = L.divIcon({
      className: 'custom-map-marker',
      html: `
        <div class="center-hub-pin" title="Tâm Xã Thăng Điền, TP. Đà Nẵng (Vĩnh Phú) · Siri Nono">
          <div class="center-hub-pulse"></div>
          <img src="/assets/siri-nono-emblem.png" alt="Siri Nono" style="width:28px;height:28px;border-radius:50%;border:2px solid #ffffff;box-shadow:0 0 0 2px #0f766e, 0 2px 8px rgba(15,118,110,0.45);position:relative;z-index:2;object-fit:cover;" />
        </div>
      `,
      iconSize: [36, 36],
      iconAnchor: [18, 18]
    });

    state.layers.centerMarker = L.marker([center.lat, center.lng], {
      icon: centerIcon,
      zIndexOffset: 300
    })
      .addTo(map)
      .bindPopup(`
        <div>
          <div class="map-popup-title">🎯 Tâm Bản Đồ: Xã Thăng Điền (Vĩnh Phú)</div>
          <div class="map-popup-meta">
            Thành phố Đà Nẵng (sáp nhập từ Bình Trung, Bình An, Bình Tú)<br/>
            Tọa độ gốc: <strong>${center.lat.toFixed(6)}, ${center.lng.toFixed(6)}</strong><br/>
            Vùng phủ sóng thương mại: <strong>Bán kính ${state.config.maxRadiusKm} km</strong>
          </div>
          <div class="map-popup-btns">
            <a class="btn btn-xs btn-outline" href="${buildGoogleMapsPinUrl(center.lat, center.lng)}" target="_blank" rel="noopener">Google Maps ↗</a>
          </div>
        </div>
      `);

    // Layer Groups for Search Lines, Route Lines, and Member Shop Pins
    state.layers.searchLinesGroup = L.layerGroup().addTo(map);
    state.layers.routeGroup = L.layerGroup().addTo(map);
    state.layers.shopsGroup = L.layerGroup().addTo(map);

    // Draggable Customer Delivery Location Marker
    const customerIcon = L.divIcon({
      className: 'custom-map-marker',
      html: `
        <div class="customer-pin-wrap">
          <div class="customer-pin-label">📍 Vị trí nhận hàng</div>
          <div class="customer-pin-head">★</div>
        </div>
      `,
      iconSize: [120, 52],
      iconAnchor: [60, 42]
    });

    state.layers.customerMarker = L.marker([state.customerLoc.lat, state.customerLoc.lng], {
      icon: customerIcon,
      draggable: true,
      zIndexOffset: 900
    }).addTo(map);

    updateCustomerMarkerPopup();

    state.layers.customerMarker.on('dragend', (ev) => {
      const pos = ev.target.getLatLng();
      setCustomerLocation(pos.lat, pos.lng, { announce: true, refreshSearch: true });
    });

    // Map Click Handler for Interactive Coordinate Picking
    map.on('click', (ev) => {
      if (!state.pickerMode) return;
      handleMapPickerClick(ev.latlng.lat, ev.latlng.lng);
    });
  }

  // --------------------------------------------------------------------------
  // 3D Satellite Terrain Mode (Lazy-loaded MapLibre GL JS + AWS Terrarium DEM)
  // --------------------------------------------------------------------------
  let mapLibrePromise = null;
  function loadMapLibreAssets() {
    if (window.maplibregl) return Promise.resolve(window.maplibregl);
    if (mapLibrePromise) return mapLibrePromise;
    mapLibrePromise = new Promise((resolve, reject) => {
      if (!document.getElementById('maplibre-gl-css')) {
        const link = document.createElement('link');
        link.id = 'maplibre-gl-css';
        link.rel = 'stylesheet';
        link.href = 'https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.css';
        document.head.appendChild(link);
      }
      const script = document.createElement('script');
      script.src = 'https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.js';
      script.async = true;
      script.onload = () => {
        if (window.maplibregl) {
          resolve(window.maplibregl);
        } else {
          mapLibrePromise = null;
          reject(new Error('MapLibre không khởi tạo được'));
        }
      };
      script.onerror = () => {
        mapLibrePromise = null;
        script.remove();
        reject(new Error('Không thể tải thư viện bản đồ 3D (MapLibre GL JS)'));
      };
      document.head.appendChild(script);
    });
    return mapLibrePromise;
  }

  function buildGeoJsonCircle(lat, lng, radiusKm, points = 96) {
    const coords = [];
    const latRad = (lat * Math.PI) / 180;
    const degLat = radiusKm / 110.574;
    const degLng = radiusKm / (111.32 * Math.cos(latRad));
    for (let i = 0; i <= points; i++) {
      const angle = (i / points) * Math.PI * 2;
      coords.push([lng + degLng * Math.cos(angle), lat + degLat * Math.sin(angle)]);
    }
    return {
      type: 'Feature',
      geometry: { type: 'Polygon', coordinates: [coords] },
      properties: {}
    };
  }

  function destroyMap3D() {
    if (state.map3dMarkers && state.map3dMarkers.length) {
      state.map3dMarkers.forEach((m) => m.remove());
      state.map3dMarkers = [];
    }
    if (state.map3d) {
      try {
        const c = state.map3d.getCenter();
        const z = state.map3d.getZoom();
        if (state.map && c) {
          state.map.setView([c.lat, c.lng], Math.round(z), { animate: false });
        }
        state.map3d.remove();
      } catch (_) {}
      state.map3d = null;
    }
    const el3d = document.getElementById('map3d');
    if (el3d) el3d.classList.add('hidden');
    const el2d = document.getElementById('map');
    if (el2d) el2d.classList.remove('hidden');
    if (state.map) {
      setTimeout(() => state.map.invalidateSize(), 50);
    }
  }

  function syncMap3DMarkers() {
    if (!state.map3d || !window.maplibregl) return;
    if (state.map3dMarkers && state.map3dMarkers.length) {
      state.map3dMarkers.forEach((m) => m.remove());
    }
    state.map3dMarkers = [];

    const center = state.config.center;
    // Siri Nono Center Pin
    const centerEl = document.createElement('div');
    centerEl.innerHTML = `<img src="/assets/siri-nono-emblem.png" alt="Tâm Xã Thăng Điền" title="Tâm Xã Thăng Điền, TP. Đà Nẵng (Siri Nono)" style="width:32px;height:32px;border-radius:50%;border:2px solid #fff;box-shadow:0 0 0 2px #0f766e,0 4px 12px rgba(0,0,0,0.4);cursor:pointer;" />`;
    state.map3dMarkers.push(
      new window.maplibregl.Marker({ element: centerEl })
        .setLngLat([center.lng, center.lat])
        .addTo(state.map3d)
    );

    // Customer delivery pin
    if (state.customerLoc) {
      const custEl = document.createElement('div');
      custEl.className = 'map3d-pin';
      custEl.style.borderColor = '#2563eb';
      custEl.innerHTML = `<span>📍</span><span>Vị trí bạn</span>`;
      state.map3dMarkers.push(
        new window.maplibregl.Marker({ element: custEl })
          .setLngLat([state.customerLoc.lng, state.customerLoc.lat])
          .addTo(state.map3d)
      );
    }

    // Approved Shop Pins
    (state.searchResults || []).forEach((item) => {
      const shop = (item && item.shop) || item;
      if (!shop || !Number.isFinite(Number(shop.lat)) || !Number.isFinite(Number(shop.lng))) return;
      const cat = getCategoryMeta(shop.category);
      const shortName = String(shop.shopName || '').slice(0, 22);
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'map3d-pin';
      el.style.borderColor = cat.color || '#0f766e';
      el.innerHTML = `<span style="background:${esc(cat.color || '#0f766e')};color:#fff;width:20px;height:20px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;font-size:11px;">${esc(cat.icon || '🏪')}</span><span>${esc(shortName)}${String(shop.shopName || '').length > 22 ? '…' : ''}</span>`;
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        openShopDetailDrawer(shop.id);
      });
      state.map3dMarkers.push(
        new window.maplibregl.Marker({ element: el })
          .setLngLat([Number(shop.lng), Number(shop.lat)])
          .addTo(state.map3d)
      );
    });
  }

  async function initMap3D() {
    const el3d = document.getElementById('map3d');
    if (!el3d) return;
    const el2d = document.getElementById('map');
    if (el2d) el2d.classList.add('hidden');
    el3d.classList.remove('hidden');

    const maplibregl = await loadMapLibreAssets();
    const center = state.map ? state.map.getCenter() : state.config.center;
    const zoom = state.map ? Math.max(10.5, state.map.getZoom() - 0.5) : 12;

    if (state.map3d) {
      state.map3d.resize();
      syncMap3DMarkers();
      return;
    }

    const map3d = new maplibregl.Map({
      container: 'map3d',
      center: [center.lng, center.lat],
      zoom,
      pitch: 58,
      bearing: -15,
      maxPitch: 68,
      antialias: true,
      style: {
        version: 8,
        sources: {
          esriSat: {
            type: 'raster',
            tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
            tileSize: 256,
            attribution: 'Tiles © Esri, Maxar, Earthstar Geographics'
          },
          esriLabels: {
            type: 'raster',
            tiles: ['https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}'],
            tileSize: 256,
            attribution: 'Labels © Esri'
          },
          esriRoads: {
            type: 'raster',
            tiles: ['https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}'],
            tileSize: 256,
            attribution: 'Roads © Esri'
          },
          terrainDem: {
            type: 'raster-dem',
            tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
            encoding: 'terrarium',
            tileSize: 256,
            maxzoom: 14,
            attribution: 'Terrain © Mapzen / AWS Elevation Tiles'
          }
        },
        layers: [
          { id: 'esri-sat-layer', type: 'raster', source: 'esriSat' },
          { id: 'esri-roads-layer', type: 'raster', source: 'esriRoads', paint: { 'raster-opacity': 0.85 } },
          { id: 'esri-labels-layer', type: 'raster', source: 'esriLabels', paint: { 'raster-opacity': 0.95 } }
        ],
        terrain: { source: 'terrainDem', exaggeration: 1.45 }
      }
    });

    map3d.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');

    map3d.on('load', () => {
      const radiusCircle = buildGeoJsonCircle(
        state.config.center.lat,
        state.config.center.lng,
        state.config.maxRadiusKm || 50
      );
      map3d.addSource('coverage-50km', { type: 'geojson', data: radiusCircle });
      map3d.addLayer({
        id: 'coverage-50km-fill',
        type: 'fill',
        source: 'coverage-50km',
        paint: { 'fill-color': '#14b8a6', 'fill-opacity': 0.06 }
      });
      map3d.addLayer({
        id: 'coverage-50km-line',
        type: 'line',
        source: 'coverage-50km',
        paint: { 'line-color': '#2dd4bf', 'line-width': 2.5, 'line-dasharray': [3, 2] }
      });
      syncMap3DMarkers();
    });

    map3d.on('error', (ev) => {
      const msg = String(ev?.error?.message || '');
      if (msg.toLowerCase().includes('webgl')) {
        showToast('Thiết bị không hỗ trợ WebGL 3D, tự động chuyển về chế độ Vệ tinh 2D.', 'error');
        switchBaseLayer('satellite');
      }
    });

    map3d.on('click', (e) => {
      if (state.pickerMode && e.lngLat) {
        handleMapPickerClick(e.lngLat.lat, e.lngLat.lng);
        syncMap3DMarkers();
      }
    });

    state.map3d = map3d;
  }

  function switchBaseLayer(mode) {
    if (!state.map) return;
    if (mode === '3d') {
      state.layers.activeBase = '3d';
      document.getElementById('btnLayerStreet').classList.remove('active');
      document.getElementById('btnLayerSatellite').classList.remove('active');
      const btn3d = document.getElementById('btnLayer3D');
      if (btn3d) btn3d.classList.add('active');
      showToast('Đang bật bản đồ 3D vệ tinh địa hình (kéo chuột phải hoặc 2 ngón để xoay/nghiêng góc 3D)...');
      initMap3D().catch((err) => {
        showToast(err.message || 'Không thể bật chế độ 3D, quay lại chế độ Vệ tinh 2D.', 'error');
        switchBaseLayer('satellite');
      });
      return;
    }

    destroyMap3D();
    if (mode === 'satellite') {
      if (state.map.hasLayer(state.layers.street)) state.map.removeLayer(state.layers.street);
      if (!state.map.hasLayer(state.layers.satellite)) state.map.addLayer(state.layers.satellite);
      state.layers.activeBase = 'satellite';
    } else {
      if (state.map.hasLayer(state.layers.satellite)) state.map.removeLayer(state.layers.satellite);
      if (!state.map.hasLayer(state.layers.street)) state.map.addLayer(state.layers.street);
      state.layers.activeBase = 'street';
    }

    document.getElementById('btnLayerStreet').classList.toggle('active', state.layers.activeBase === 'street');
    document.getElementById('btnLayerSatellite').classList.toggle('active', state.layers.activeBase === 'satellite');
    const btn3d = document.getElementById('btnLayer3D');
    if (btn3d) btn3d.classList.remove('active');
  }

  function updateCustomerMarkerPopup() {
    if (!state.layers.customerMarker) return;
    const { lat, lng } = state.customerLoc;
    const distCenter = haversineKm(state.config.center.lat, state.config.center.lng, lat, lng);
    state.layers.customerMarker.bindPopup(`
      <div>
        <div class="map-popup-title">📍 Vị trí nhận hàng của bạn</div>
        <div class="map-popup-meta">
          Tọa độ: <strong>${lat.toFixed(6)}, ${lng.toFixed(6)}</strong><br/>
          Cách tâm Xã Thăng Điền: <strong>${formatKm(distCenter)}</strong><br/>
          <em>(Kéo thả ghim này hoặc nhấn "Chọn điểm nhận hàng" để đổi vị trí tính khoảng cách & phí ship)</em>
        </div>
        <div class="map-popup-btns">
          <a class="btn btn-xs btn-outline" href="${buildGoogleMapsPinUrl(lat, lng)}" target="_blank" rel="noopener">Mở Google Maps ↗</a>
        </div>
      </div>
    `);
  }

  function setCustomerLocation(lat, lng, opts = {}) {
    const cleanLat = Number(lat);
    const cleanLng = Number(lng);
    if (!Number.isFinite(cleanLat) || !Number.isFinite(cleanLng)) return;

    state.customerLoc = { lat: cleanLat, lng: cleanLng };
    saveJson(STORAGE_KEYS.CUSTOMER_LOC, state.customerLoc);

    if (state.layers.customerMarker) {
      state.layers.customerMarker.setLatLng([cleanLat, cleanLng]);
      updateCustomerMarkerPopup();
    }

    if (state.layers.customerRadiusCircle) {
      state.layers.customerRadiusCircle.setLatLng([cleanLat, cleanLng]);
    }

    updateCustomerLocationUI();

    if (opts.pan && state.map) {
      state.map.panTo([cleanLat, cleanLng]);
    }

    if (opts.announce) {
      const distCenter = haversineKm(state.config.center.lat, state.config.center.lng, cleanLat, cleanLng);
      showToast(`Đã cập nhật vị trí nhận hàng (cách tâm Xã Thăng Điền ${formatKm(distCenter)})`);
    }

    if (opts.refreshSearch !== false) {
      executeSearch({ fitMap: false });
    }

    // Refresh checkout summary if modal is open
    if (!document.getElementById('checkoutModalBackdrop').classList.contains('hidden')) {
      renderCheckoutCart();
    }
  }

  function updateCustomerLocationUI() {
    const { lat, lng } = state.customerLoc;
    const distCenter = haversineKm(state.config.center.lat, state.config.center.lng, lat, lng);
    const isNearCenter = distCenter < 0.08;
    const labelText = `${lat.toFixed(4)}, ${lng.toFixed(4)} · ${
      isNearCenter ? 'Tâm Xã Thăng Điền (0.0 km)' : `Cách Xã Thăng Điền ${formatKm(distCenter)}`
    }`;

    const headerEl = document.getElementById('headerCustomerCoords');
    if (headerEl) headerEl.textContent = labelText;

    const mobileEl = document.getElementById('mobileCustomerCoords');
    if (mobileEl) {
      mobileEl.textContent = `📍 Nhận hàng: ${
        isNearCenter ? 'Tâm Xã Thăng Điền' : `${lat.toFixed(4)}, ${lng.toFixed(4)} (${formatKm(distCenter)})`
      }`;
    }

    const gmapsLink = document.getElementById('linkCustomerGoogleMaps');
    if (gmapsLink) gmapsLink.href = buildGoogleMapsPinUrl(lat, lng);

    const checkoutCoord = document.getElementById('checkoutCoordReadout');
    if (checkoutCoord) {
      checkoutCoord.innerHTML = `📍 Tọa độ nhận hàng: <strong>${lat.toFixed(6)}, ${lng.toFixed(6)}</strong> (Cách tâm Xã Thăng Điền ${formatKm(distCenter)}) · <a href="${buildGoogleMapsPinUrl(lat, lng)}" target="_blank" rel="noopener">Xem Google Maps ↗</a>`;
    }
  }

  function locateViaGps(onLocated) {
    if (!navigator.geolocation) {
      showToast('Trình duyệt không hỗ trợ định vị GPS. Bạn có thể chấm trực tiếp trên bản đồ.', 'warning');
      return;
    }
    showToast('Đang lấy tọa độ GPS hiện tại...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        onLocated(lat, lng);
      },
      () => {
        showToast('Không lấy được GPS (hãy cấp quyền vị trí hoặc chấm chọn trực tiếp trên bản đồ).', 'warning');
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  }

  // --------------------------------------------------------------------------
  // Interactive Coordinate Picker Mode (Customer Pin & Shop <=30km Pin)
  // --------------------------------------------------------------------------
  function startCoordinatePicker(mode, initialCoord, returnModalId = null) {
    state.pickerMode = mode;
    state.returnModalAfterPick = returnModalId;

    if (returnModalId) {
      closeModal(returnModalId);
    }

    // On mobile, minimize bottom sheet so full map is clickable
    document.getElementById('sidebarPanel').classList.add('sheet-minimized');

    const startLat = initialCoord && Number.isFinite(Number(initialCoord.lat)) ? Number(initialCoord.lat) : state.config.center.lat;
    const startLng = initialCoord && Number.isFinite(Number(initialCoord.lng)) ? Number(initialCoord.lng) : state.config.center.lng;
    state.pickerTempCoord = { lat: startLat, lng: startLng };

    const banner = document.getElementById('mapPickerBanner');
    const titleEl = document.getElementById('pickerBannerTitle');
    const descEl = document.getElementById('pickerBannerDesc');
    const mapBtn = document.getElementById('btnMapPickCustomer');

    banner.classList.remove('hidden');

    if (mode === 'reg_shop' || mode === 'prof_shop') {
      titleEl.textContent = '🏪 Chấm chọn vị trí thực tế của Cửa hàng trên bản đồ';
      descEl.textContent = `Nhấp vào vị trí cửa hàng của bạn (Bắt buộc nằm trong vòng ${state.config.maxRadiusKm}km từ tâm Xã Thăng Điền, TP. Đà Nẵng).`;
    } else {
      titleEl.textContent = '📍 Chọn vị trí nhận hàng của bạn trên bản đồ';
      descEl.textContent = 'Nhấp chuột hoặc chạm lên bản đồ nơi bạn muốn cửa hàng giao tới.';
      if (mapBtn) mapBtn.classList.add('active');
    }

    renderTempPickerMarker(startLat, startLng);
    updatePickerBannerReadout(startLat, startLng);
  }

  function renderTempPickerMarker(lat, lng) {
    if (!state.map) return;
    if (state.layers.pickerMarker) {
      state.layers.pickerMarker.setLatLng([lat, lng]);
      return;
    }
    const icon = L.divIcon({
      className: 'custom-map-marker',
      html: `
        <div class="pin-wrapper matched-pin">
          <div class="pin-callout matched">Điểm đang chọn</div>
          <div class="pin-bubble" style="background:#0d9488;">
            <div class="pin-bubble-inner">✚</div>
          </div>
        </div>
      `,
      iconSize: [44, 56],
      iconAnchor: [22, 46]
    });
    state.layers.pickerMarker = L.marker([lat, lng], { icon, zIndexOffset: 1000 }).addTo(state.map);
  }

  function handleMapPickerClick(lat, lng) {
    state.pickerTempCoord = { lat, lng };
    renderTempPickerMarker(lat, lng);
    updatePickerBannerReadout(lat, lng);
  }

  function updatePickerBannerReadout(lat, lng) {
    const readoutEl = document.getElementById('pickerBannerReadout');
    const confirmBtn = document.getElementById('btnConfirmPickedCoord');
    const dist = haversineKm(state.config.center.lat, state.config.center.lng, lat, lng);
    const maxKm = state.config.maxRadiusKm || 50;
    const isShopPick = state.pickerMode === 'reg_shop' || state.pickerMode === 'prof_shop';

    if (isShopPick && dist > maxKm) {
      readoutEl.classList.add('invalid');
      readoutEl.textContent = `✗ Tọa độ: ${lat.toFixed(5)}, ${lng.toFixed(5)} · Cách Xã Thăng Điền ${formatKm(dist)} (Vượt quá giới hạn ${maxKm}km!)`;
      confirmBtn.disabled = true;
    } else {
      readoutEl.classList.remove('invalid');
      readoutEl.textContent = `✓ Tọa độ: ${lat.toFixed(5)}, ${lng.toFixed(5)} · Cách tâm Xã Thăng Điền: ${formatKm(dist)} ${
        isShopPick ? `(Hợp lệ ≤ ${maxKm}km)` : ''
      }`;
      confirmBtn.disabled = false;
    }
  }

  function confirmCoordinatePicker() {
    const picked = state.pickerTempCoord;
    const mode = state.pickerMode;
    const returnModal = state.returnModalAfterPick;

    stopCoordinatePicker();

    if (!picked) return;

    if (mode === 'customer' || mode === 'checkout_customer') {
      setCustomerLocation(picked.lat, picked.lng, { announce: true, refreshSearch: true, pan: true });
    } else if (mode === 'reg_shop') {
      document.getElementById('regLat').value = picked.lat.toFixed(6);
      document.getElementById('regLng').value = picked.lng.toFixed(6);
      updateShopDistanceBadge('regLat', 'regLng', 'regDistanceValidation');
      showToast('Đã điền tọa độ cửa hàng vào biểu mẫu đăng ký!');
    } else if (mode === 'prof_shop') {
      document.getElementById('profLat').value = picked.lat.toFixed(6);
      document.getElementById('profLng').value = picked.lng.toFixed(6);
      updateShopDistanceBadge('profLat', 'profLng', 'profDistanceValidation');
      showToast('Đã cập nhật tọa độ ghim mới trên biểu mẫu hồ sơ!');
    }

    if (returnModal) {
      openModal(returnModal);
    }
  }

  function stopCoordinatePicker(restoreModal = false) {
    const returnModal = state.returnModalAfterPick;
    state.pickerMode = null;
    state.pickerTempCoord = null;
    state.returnModalAfterPick = null;

    document.getElementById('mapPickerBanner').classList.add('hidden');
    document.getElementById('btnMapPickCustomer').classList.remove('active');
    document.getElementById('sidebarPanel').classList.remove('sheet-minimized');

    if (state.layers.pickerMarker && state.map) {
      state.map.removeLayer(state.layers.pickerMarker);
      state.layers.pickerMarker = null;
    }

    if (restoreModal && returnModal) {
      openModal(returnModal);
    }
  }

  // --------------------------------------------------------------------------
  // Search, Filtering & Rendering Results + Map Pins
  // --------------------------------------------------------------------------
  async function executeSearch(opts = {}) {
    const { q, category, sort, radiusKm } = state.filters;
    const { lat, lng } = state.customerLoc;

    // Update Customer Search Radius Ring on Map
    if (state.map && state.layers.customerRadiusCircle) {
      state.layers.customerRadiusCircle.setLatLng([lat, lng]);
      state.layers.customerRadiusCircle.setRadius(Number(radiusKm) * 1000);
      if (Number(radiusKm) < (state.config.maxRadiusKm || 50)) {
        if (!state.map.hasLayer(state.layers.customerRadiusCircle)) {
          state.map.addLayer(state.layers.customerRadiusCircle);
        }
      } else if (state.map.hasLayer(state.layers.customerRadiusCircle)) {
        state.map.removeLayer(state.layers.customerRadiusCircle);
      }
    }

    const params = new URLSearchParams({
      q: q.trim(),
      lat: String(lat),
      lng: String(lng),
      radiusKm: String(radiusKm),
      sort: sort || 'nearest'
    });
    if (category) params.set('category', category);

    try {
      const data = await apiRequest(`/api/search?${params.toString()}`);
      state.searchResults = Array.isArray(data.results) ? data.results : [];
      renderResultsSummary(data);
      renderResultsCards();
      renderMapShopMarkers({ fitMap: Boolean(opts.fitMap) });
      loadDirectoryLayer();
    } catch (err) {
      document.getElementById('resultsSummaryText').textContent = 'Không tải được kết quả';
      document.getElementById('resultsList').innerHTML = `
        <div class="alert alert-error">${esc(err.message)}</div>
      `;
    }
  }

  function renderResultsSummary(data) {
    const el = document.getElementById('resultsSummaryText');
    const q = state.filters.q.trim();
    const count = state.searchResults.length;

    if (q) {
      el.innerHTML = `Tìm <strong>"${esc(q)}"</strong>: <strong>${count}</strong> cửa hàng thành viên gần nhất (≤ ${state.filters.radiusKm}km)`;
    } else {
      el.innerHTML = `Có <strong>${count}</strong> cửa hàng thành viên đang hoạt động trong <strong>${state.filters.radiusKm}km</strong>`;
    }

    // Highlight matching quick chip
    document.querySelectorAll('#quickChips .chip').forEach((btn) => {
      const chipQ = (btn.getAttribute('data-query') || '').toLowerCase();
      btn.classList.toggle('active', Boolean(q) && chipQ === q.toLowerCase());
    });
  }

  function renderResultsCards() {
    const listEl = document.getElementById('resultsList');
    const hasQuery = state.filters.q.trim().length > 0;

    if (!state.searchResults.length) {
      listEl.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">🔎</div>
          <h3>Không tìm thấy cửa hàng phù hợp</h3>
          <p class="text-muted">Thử mở rộng bán kính tìm kiếm lên <strong>50 km</strong>, chọn danh mục <strong>Tất cả</strong> hoặc thử từ khóa khác như <strong>"Bia Tiger"</strong>, <strong>"Dừa Bình Định"</strong>, <strong>"Trà sữa"</strong>.</p>
          <button type="button" class="btn btn-outline btn-sm mt-2" id="btnResetFiltersEmpty">Đặt lại bộ lọc 50km</button>
        </div>
      `;
      const resetBtn = document.getElementById('btnResetFiltersEmpty');
      if (resetBtn) {
        resetBtn.addEventListener('click', () => {
          resetAllFilters();
        });
      }
      return;
    }

    const html = state.searchResults
      .map((entry, idx) => {
        const shop = entry.shop || {};
        const cat = getCategoryMeta(shop.category);
        const distKm = entry.distanceKm !== undefined ? entry.distanceKm : shop.distanceKm;
        const matched = Array.isArray(entry.matchedProducts) ? entry.matchedProducts : [];
        const rankLabel =
          idx === 0
            ? state.filters.sort === 'price_asc'
              ? '#1 Giá tốt nhất'
              : '#1 Gần bạn nhất'
            : `#${idx + 1}`;

        const topProduct = matched[0] || null;
        const shipBadgeHtml = entry.canDeliverToCustomer
          ? renderShippingBadgeHtml(shop, entry.estimatedShipFee)
          : `<span class="ship-badge-paid">🏪 Bán kính giao: ${shop.deliveryRadiusKm || 15}km</span>`;

        // Matched products block
        let productsHtml = '';
        if (hasQuery && matched.length > 0) {
          const shown = matched.slice(0, 3);
          productsHtml = `
            <div class="matched-products-box">
              <div class="matched-box-label">🎯 Mặt hàng khớp từ khóa (${matched.length} mặt hàng):</div>
              ${shown
                .map((p) => {
                  const inStock = p.inStock !== false && (p.stockQty === undefined || Number(p.stockQty) > 0);
                  const wholesaleText =
                    p.wholesalePrice && p.wholesaleMinQty
                      ? `<span>· Sỉ ≥ ${p.wholesaleMinQty}: <strong>${formatVnd(p.wholesalePrice)}</strong></span>`
                      : '';
                  return `
                    <div class="matched-prod-row">
                      <div class="matched-prod-info">
                        <div class="matched-prod-name">${esc(p.name)}</div>
                        <div class="matched-prod-sub">
                          ${p.brand ? `<span>Hãng: ${esc(p.brand)}</span>` : ''}
                          ${p.spec ? `<span>· ${esc(p.spec)}</span>` : ''}
                          ${wholesaleText}
                        </div>
                        ${renderPolicyBadgesHtml(p)}
                      </div>
                      <div class="matched-prod-right">
                        <div>
                          <span class="text-muted" style="font-size:11px;">Đơn giá:</span>
                          <span class="price-highlight">${formatVnd(p.price)}</span>
                          <span class="price-unit">/ ${esc(p.unit || 'ĐV')}</span>
                        </div>
                        <div style="display:flex;align-items:center;gap:5px;">
                          <span class="stock-tag ${inStock ? 'in-stock' : 'out-stock'}">
                            ${inStock ? `Còn hàng (${p.stockQty ?? 'Sẵn'})` : 'Tạm hết'}
                          </span>
                          ${
                            inStock
                              ? `<button type="button" class="btn btn-xs btn-outline" data-action="quick-add" data-shop-id="${esc(shop.id)}" data-product-id="${esc(p.id)}">+ Giỏ</button>
                                 <button type="button" class="btn btn-xs btn-accent" data-action="quick-buy" data-shop-id="${esc(shop.id)}" data-product-id="${esc(p.id)}">Mua</button>`
                              : ''
                          }
                        </div>
                      </div>
                    </div>
                  `;
                })
                .join('')}
            </div>
          `;
        } else if (matched.length > 0) {
          const previewItems = matched.slice(0, 3);
          productsHtml = `
            <div class="sample-tags-row">
              ${previewItems
                .map(
                  (p) =>
                    `<button type="button" class="sample-tag" data-action="tag-search" data-tag="${esc(p.name)}" title="Nhấn để so sánh giá mặt hàng này">
                      ${esc(p.name)} · <strong>${formatVnd(p.price)}/${esc(p.unit)}</strong>
                    </button>`
                )
                .join('')}
              ${
                shop.productCount > 3
                  ? `<span class="sample-tag" data-action="open-shop" data-shop-id="${esc(shop.id)}">+${shop.productCount - 3} mặt hàng khác</span>`
                  : ''
              }
            </div>
          `;
        }

        return `
          <article class="shop-card" data-shop-card="${esc(shop.id)}">
            <div class="shop-card-top">
              <div>
                <h3 class="shop-card-title" data-action="focus-shop" data-shop-id="${esc(shop.id)}">
                  <span class="shop-rank-badge ${idx === 0 ? 'rank-1' : ''}">${esc(rankLabel)}</span>
                  ${esc(shop.shopName)}
                </h3>
                <div class="shop-badges-row">
                  <span class="verified-badge">✓ Thành viên xác thực</span>
                  <span class="category-tag" style="background:${esc(cat.color)}">${esc(cat.icon)} ${esc(cat.shortName)}</span>
                </div>
              </div>
              <div class="distance-pill" title="Khoảng cách đường chim bay từ vị trí nhận hàng của bạn">
                📍 ${formatKm(distKm)}
              </div>
            </div>

            ${productsHtml}

            <div class="shop-meta-list">
              <div class="shop-meta-item">
                <span>🏠</span>
                <span>${esc(shop.address)}${shop.commune && !String(shop.address).includes(shop.commune) ? `, ${esc(shop.commune)}` : ''}</span>
              </div>
              <div class="shop-meta-item">
                <span>🕒</span>
                <span>Mở cửa: <strong>${esc(shop.openHours || '06:30 - 21:00')}</strong> · ${shipBadgeHtml}</span>
              </div>
              <div class="shop-contact-bar">
                ${renderContactButtonsHtml(shop)}
                ${shop.email ? `<a class="contact-link" href="mailto:${esc(shop.email)}">✉️ ${esc(shop.email)}</a>` : ''}
                <a class="contact-link" href="${buildGoogleMapsPinUrl(shop.lat, shop.lng)}" target="_blank" rel="noopener">🗺️ Google Maps ↗</a>
              </div>
            </div>

            <div class="shop-card-actions">
              <button type="button" class="btn btn-sm btn-outline" data-action="open-shop" data-shop-id="${esc(shop.id)}">
                Xem cửa hàng (${shop.productCount || matched.length})
              </button>
              <button
                type="button"
                class="btn btn-sm btn-accent"
                data-action="buy-now-shop"
                data-shop-id="${esc(shop.id)}"
                data-product-id="${topProduct ? esc(topProduct.id) : ''}"
              >
                Đặt mua ngay
              </button>
              <button
                type="button"
                class="btn btn-sm btn-secondary btn-route"
                data-action="draw-route"
                data-shop-id="${esc(shop.id)}"
                title="Vẽ đường từ cửa hàng tới vị trí nhận hàng trên bản đồ"
              >
                Chỉ đường
              </button>
            </div>
          </article>
        `;
      })
      .join('');

    listEl.innerHTML = html;
  }

  function renderMapShopMarkers(opts = {}) {
    if (state.map3d) syncMap3DMarkers();
    if (!state.map || !state.layers.shopsGroup) return;

    state.layers.shopsGroup.clearLayers();
    state.layers.searchLinesGroup.clearLayers();
    state.shopMarkerById.clear();

    const hasQuery = state.filters.q.trim().length > 0;
    const boundsPoints = [[state.customerLoc.lat, state.customerLoc.lng]];

    state.searchResults.forEach((entry, idx) => {
      const shop = entry.shop || {};
      if (!Number.isFinite(Number(shop.lat)) || !Number.isFinite(Number(shop.lng))) return;

      const cat = getCategoryMeta(shop.category);
      const matched = Array.isArray(entry.matchedProducts) ? entry.matchedProducts : [];
      const topProd = matched[0] || null;

      const calloutHtml =
        hasQuery && topProd
          ? `<div class="pin-callout matched">#${idx + 1} · ${formatVnd(topProd.price)} · ${formatKm(entry.distanceKm)}</div>`
          : idx < 3
            ? `<div class="pin-callout">${esc(shop.shopName.slice(0, 18))}${shop.shopName.length > 18 ? '…' : ''}</div>`
            : '';

      const pinIcon = L.divIcon({
        className: 'custom-map-marker',
        html: `
          <div class="pin-wrapper ${hasQuery ? 'matched-pin' : ''}">
            ${calloutHtml}
            <div class="pin-bubble" style="background:${esc(cat.color)}">
              <div class="pin-bubble-inner">${esc(cat.icon)}</div>
            </div>
          </div>
        `,
        iconSize: [42, 54],
        iconAnchor: [21, 44],
        popupAnchor: [0, -38]
      });

      const marker = L.marker([Number(shop.lat), Number(shop.lng)], {
        icon: pinIcon,
        zIndexOffset: hasQuery ? 600 - idx : 100
      });

      const matchedLine =
        hasQuery && topProd
          ? `<div style="background:#fffbeb;border:1px solid #fde68a;padding:5px 8px;border-radius:6px;margin:6px 0;font-size:12px;">
              <strong>${esc(topProd.name)}</strong><br/>
              Giá: <strong style="color:#c2410c;">${formatVnd(topProd.price)} / ${esc(topProd.unit)}</strong>
            </div>`
          : '';

      marker.bindPopup(`
        <div>
          <div style="display:flex;align-items:center;gap:5px;margin-bottom:3px;">
            <span class="verified-badge">✓ Thành viên</span>
            <span style="font-size:11.5px;font-weight:700;color:#1d4ed8;">Cách bạn ${formatKm(entry.distanceKm)}</span>
          </div>
          <div class="map-popup-title">${esc(shop.shopName)}</div>
          ${matchedLine}
          <div class="map-popup-meta">
            📍 ${esc(shop.address)}<br/>
            📞 <a href="tel:${esc(shop.phone)}"><strong>${esc(shop.phone)}</strong></a> · 🕒 ${esc(shop.openHours || '06:30 - 21:00')}
          </div>
          <div class="map-popup-btns">
            <button type="button" class="btn btn-xs btn-primary" onclick="window.__vpOpenShop('${esc(shop.id)}')">Xem bảng giá</button>
            <button type="button" class="btn btn-xs btn-accent" onclick="window.__vpBuyShop('${esc(shop.id)}', '${topProd ? esc(topProd.id) : ''}')">Đặt mua</button>
            <button type="button" class="btn btn-xs btn-outline" onclick="window.__vpDrawRoute('${esc(shop.id)}')">Đường đi</button>
          </div>
        </div>
      `);

      marker.on('click', () => {
        highlightSidebarCard(shop.id);
      });

      marker.addTo(state.layers.shopsGroup);
      state.shopMarkerById.set(shop.id, marker);
      boundsPoints.push([Number(shop.lat), Number(shop.lng)]);

      // When keyword search is active, draw dashed lines from Customer Pin to top 4 nearest matched shops
      if (hasQuery && idx < 4) {
        L.polyline(
          [
            [state.customerLoc.lat, state.customerLoc.lng],
            [Number(shop.lat), Number(shop.lng)]
          ],
          {
            color: idx === 0 ? '#ea580c' : '#0284c7',
            weight: idx === 0 ? 3 : 2,
            opacity: idx === 0 ? 0.85 : 0.45,
            dashArray: '6, 6',
            interactive: false
          }
        ).addTo(state.layers.searchLinesGroup);
      }
    });

    if (opts.fitMap && boundsPoints.length > 1) {
      fitMapToResults();
    }
  }

  function fitMapToResults() {
    if (!state.map || !state.searchResults.length) return;
    const pts = [[state.customerLoc.lat, state.customerLoc.lng]];
    state.searchResults.forEach((r) => {
      if (r.shop && Number.isFinite(Number(r.shop.lat))) {
        pts.push([Number(r.shop.lat), Number(r.shop.lng)]);
      }
    });
    if (pts.length > 1) {
      state.map.fitBounds(L.latLngBounds(pts), { padding: [46, 46], maxZoom: 15 });
    }
  }

  function highlightSidebarCard(shopId) {
    document.querySelectorAll('.shop-card.highlighted').forEach((el) => el.classList.remove('highlighted'));
    const card = document.querySelector(`[data-shop-card="${CSS.escape(shopId)}"]`);
    if (card) {
      card.classList.add('highlighted');
      card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }

  function focusShopOnMap(shopId) {
    const entry = state.searchResults.find((r) => r.shop && r.shop.id === shopId);
    const marker = state.shopMarkerById.get(shopId);
    if (entry && entry.shop && state.map) {
      state.map.setView([Number(entry.shop.lat), Number(entry.shop.lng)], Math.max(state.map.getZoom(), 14), {
        animate: true
      });
    }
    if (marker) {
      marker.openPopup();
    }
    highlightSidebarCard(shopId);
  }

  function resetAllFilters() {
    state.filters.q = '';
    state.filters.category = '';
    state.filters.sort = 'nearest';
    state.filters.radiusKm = 50;

    document.getElementById('searchInput').value = '';
    document.getElementById('btnClearSearch').classList.add('hidden');
    document.getElementById('sortSelect').value = 'nearest';
    document.getElementById('radiusSlider').value = '50';
    document.getElementById('radiusValueLabel').textContent = '50 km';
    renderCategoryPills();
    executeSearch({ fitMap: true });
  }

  // --------------------------------------------------------------------------
  // Route Drawing (Shop -> Customer Delivery Location)
  // --------------------------------------------------------------------------
  // Draws the delivery line. A dashed straight line is shown instantly as an estimate,
  // then replaced by the real road geometry from /api/route (OSRM) when it arrives.
  function drawRouteOnMap(fromLat, fromLng, fromLabel, toLat, toLng, toLabel) {
    if (!state.map || !state.layers.routeGroup) return;

    const a = [Number(fromLat), Number(fromLng)];
    const b = [Number(toLat), Number(toLng)];
    if (![...a, ...b].every(Number.isFinite)) return;
    const requestId = (state.routeRequestId = (state.routeRequestId || 0) + 1);

    const banner = document.getElementById('mapRouteBanner');
    const textEl = document.getElementById('routeBannerText');
    const gmapsEl = document.getElementById('routeGoogleMapsLink');
    gmapsEl.href = buildGoogleDirectionsUrl(a[0], a[1], b[0], b[1]);
    banner.classList.remove('hidden');

    const render = (route, loading) => {
      state.layers.routeGroup.clearLayers();
      const isRoad = route.routeType === 'road';
      const coords = route.coordinates;
      if (isRoad) {
        L.polyline(coords, { color: '#ffffff', weight: 9, opacity: 0.9, lineJoin: 'round' }).addTo(state.layers.routeGroup);
        L.polyline(coords, { color: '#1d4ed8', weight: 5, opacity: 0.95, lineJoin: 'round' }).addTo(state.layers.routeGroup);
      } else {
        L.polyline(coords, { color: '#64748b', weight: 4, opacity: 0.9, dashArray: '10, 10' }).addTo(state.layers.routeGroup);
      }
      const mid = coords[Math.floor(coords.length / 2)];
      const midPoint = coords.length > 2 ? mid : [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const badgeText = isRoad
        ? `🚚 ${formatKm(route.distanceKm)}${route.durationMin ? ` · ~${route.durationMin} phút` : ''}`
        : `📏 ~${formatKm(route.distanceKm)}`;
      const midIcon = L.divIcon({
        className: 'custom-map-marker',
        html: `<div class="pin-callout" style="background:${isRoad ? '#1d4ed8' : '#64748b'};">${badgeText}</div>`,
        iconSize: [130, 24],
        iconAnchor: [65, 12]
      });
      L.marker(midPoint, { icon: midIcon, interactive: false }).addTo(state.layers.routeGroup);
      state.map.fitBounds(L.latLngBounds(coords), { padding: [70, 70], maxZoom: 16 });

      const kind = isRoad
        ? `đường bộ ${formatKm(route.distanceKm)}${route.durationMin ? `, khoảng ${route.durationMin} phút` : ''}`
        : loading
          ? 'đang tìm đường đi…'
          : `ước tính đường thẳng ${formatKm(route.distanceKm)} — chưa lấy được đường đi thực tế`;
      textEl.textContent = `${fromLabel} → ${toLabel} (${kind})`;
      banner.classList.toggle('route-estimate', !isRoad);
    };

    const straight = {
      routeType: 'straight_fallback',
      distanceKm: haversineKm(a[0], a[1], b[0], b[1]),
      coordinates: [a, b]
    };
    render(straight, true);

    apiRequest(`/api/route?fromLat=${a[0]}&fromLng=${a[1]}&toLat=${b[0]}&toLng=${b[1]}`)
      .then((data) => {
        if (requestId !== state.routeRequestId) return;
        const route = data && data.route;
        if (route && Array.isArray(route.coordinates) && route.coordinates.length >= 2) {
          // Start/end exactly at the pins even when the road snaps a few metres away
          if (route.routeType === 'road') route.coordinates = [a, ...route.coordinates, b];
          render(route, false);
        } else {
          render(straight, false);
        }
      })
      .catch(() => {
        if (requestId === state.routeRequestId) render(straight, false);
      });
  }

  function clearRouteOnMap() {
    state.routeRequestId = (state.routeRequestId || 0) + 1;
    if (state.layers.routeGroup) state.layers.routeGroup.clearLayers();
    document.getElementById('mapRouteBanner').classList.add('hidden');
  }

  // --------------------------------------------------------------------------
  // Shop Detail Drawer & Full Inventory Catalog (Bảng khai kê mặt hàng)
  // --------------------------------------------------------------------------
  async function openShopDetailDrawer(shopId) {
    try {
      const { lat, lng } = state.customerLoc;
      const data = await apiRequest(`/api/shops/${encodeURIComponent(shopId)}?lat=${lat}&lng=${lng}`);
      const shop = data.shop;
      const products = Array.isArray(data.products) ? data.products : shop.products || [];

      state.activeDrawerShop = shop;
      state.activeDrawerProducts = products;

      const cat = getCategoryMeta(shop.category);

      document.getElementById('drawerShopName').textContent = shop.shopName;
      document.getElementById('drawerShopBadges').innerHTML = `
        <span class="verified-badge">✓ Thành viên chính thức</span>
        <span class="category-tag" style="background:${esc(cat.color)};margin-left:5px;">${esc(cat.icon)} ${esc(cat.name)}</span>
      `;

      document.getElementById('drawerShopMeta').innerHTML = `
        <div class="shop-detail-grid">
          <div><strong>👤 Chủ cơ sở:</strong> ${esc(shop.ownerName || 'Chủ shop')}</div>
          <div><strong>📍 Khoảng cách tới bạn:</strong> <span style="color:#1d4ed8;font-weight:800;">${formatKm(shop.distanceKm)}</span> (Cách tâm Xã Thăng Điền ${formatKm(shop.distanceFromCenterKm)})</div>
          <div><strong>📞 Liên hệ shop:</strong> ${renderContactButtonsHtml(shop)}</div>
          <div><strong>✉️ Email:</strong> ${shop.email ? `<a href="mailto:${esc(shop.email)}">${esc(shop.email)}</a>` : 'Đang cập nhật'}</div>
          <div><strong>🏠 Địa chỉ:</strong> ${esc(shop.address)}</div>
          <div><strong>🕒 Giờ mở cửa:</strong> ${esc(shop.openHours || '06:30 - 21:00')}</div>
          <div><strong>🚚 Chính sách giao:</strong> Bán kính ${shop.deliveryRadiusKm || 15}km · ${renderShippingBadgeHtml(shop, shop.shippingFee)}</div>
          <div><strong>🏦 Thanh toán VietQR:</strong> ${esc(shop.bankShortName || 'Ngân hàng')} (${esc(shop.bankAccountNo || 'Hỗ trợ COD/CK')})</div>
        </div>
        ${shop.description ? `<p class="text-muted mt-2">${esc(shop.description)}</p>` : ''}
        <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:10px;">
          <button type="button" class="btn btn-xs btn-outline" id="btnDrawerShowRoute">🗺️ Xem đường giao trên bản đồ</button>
          <a class="btn btn-xs btn-outline" href="${buildGoogleMapsPinUrl(shop.lat, shop.lng)}" target="_blank" rel="noopener">Mở vị trí Google Maps ↗</a>
        </div>
      `;

      const routeBtn = document.getElementById('btnDrawerShowRoute');
      if (routeBtn) {
        routeBtn.addEventListener('click', () => {
          closeModal('shopDrawerBackdrop');
          drawRouteOnMap(
            shop.lat,
            shop.lng,
            shop.shopName,
            state.customerLoc.lat,
            state.customerLoc.lng,
            'Vị trí nhận hàng'
          );
        });
      }

      document.getElementById('drawerProductSearch').value = '';
      renderDrawerProducts('');
      updateDrawerCartFooter();
      openModal('shopDrawerBackdrop');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function renderDrawerProducts(filterText) {
    const container = document.getElementById('drawerProductList');
    const shop = state.activeDrawerShop;
    const q = String(filterText || '').trim().toLowerCase();

    const items = state.activeDrawerProducts.filter((p) => {
      if (!q) return true;
      const hay = `${p.name} ${p.sku || ''} ${p.brand || ''} ${p.keywords || ''} ${p.spec || ''}`.toLowerCase();
      return hay.includes(q);
    });

    document.getElementById('drawerCatalogSubtitle').textContent = `Niêm yết công khai ${items.length} mặt hàng · Chọn đơn vị tính và số lượng để đặt giao`;

    if (!items.length) {
      container.innerHTML = `<div class="empty-state-compact">Không có mặt hàng nào khớp bộ lọc trong cửa hàng này.</div>`;
      return;
    }

    container.innerHTML = items
      .map((p) => {
        const inStock = p.inStock !== false && (p.stockQty === undefined || Number(p.stockQty) > 0);
        const unitOpts =
          Array.isArray(p.unitOptions) && p.unitOptions.length > 0
            ? p.unitOptions
            : [{ unit: p.unit || 'Sản phẩm', price: p.price }];

        const unitSelectHtml =
          unitOpts.length > 1
            ? `<select class="select-sm drawer-unit-select" data-unit-for="${esc(p.id)}">
                ${unitOpts
                  .map(
                    (u) =>
                      `<option value="${esc(u.unit)}" data-unit-price="${Number(u.price) || Number(p.price)}">
                        ${esc(u.unit)} — ${formatVnd(u.price || p.price)}
                      </option>`
                  )
                  .join('')}
              </select>`
            : `<span class="catalog-tag">ĐVT: <strong>${esc(p.unit || 'Sản phẩm')}</strong></span>`;

        return `
          <div class="catalog-item-card" data-drawer-prod="${esc(p.id)}">
            <div class="catalog-item-main">
              <div class="catalog-item-title">${esc(p.name)}</div>
              <div class="catalog-item-tags">
                ${p.sku ? `<span class="catalog-tag">SKU: ${esc(p.sku)}</span>` : ''}
                ${p.brand ? `<span class="catalog-tag">Hãng: ${esc(p.brand)}</span>` : ''}
                ${p.spec ? `<span class="catalog-tag">${esc(p.spec)}</span>` : ''}
                ${
                  p.wholesalePrice && p.wholesaleMinQty
                    ? `<span class="catalog-tag wholesale-tag">Giá sỉ ≥ ${p.wholesaleMinQty} ${esc(p.unit)}: ${formatVnd(p.wholesalePrice)}</span>`
                    : ''
                }
                <span class="stock-tag ${inStock ? 'in-stock' : 'out-stock'}">
                  ${inStock ? `Tồn kho: ${p.stockQty ?? 'Sẵn hàng'}` : 'Hết hàng'}
                </span>
              </div>
              ${renderPolicyBadgesHtml(p)}
              ${p.deliveryNote ? `<div class="text-muted" style="margin-top:4px;">🚚 ${esc(p.deliveryNote)}</div>` : ''}
            </div>

            <div class="catalog-item-controls">
              <div>
                <span class="text-muted" style="font-size:11px;">Đơn giá:</span>
                <span class="price-highlight" id="drawerPrice_${esc(p.id)}">${formatVnd(p.price)}</span>
                <span class="price-unit" id="drawerUnitLbl_${esc(p.id)}">/ ${esc(p.unit || 'ĐV')}</span>
              </div>
              ${unitSelectHtml}
              ${
                inStock
                  ? `<div class="catalog-buy-row">
                      <div class="qty-stepper">
                        <button type="button" data-qty-step="-1" data-target-qty="drawerQty_${esc(p.id)}">−</button>
                        <input type="number" id="drawerQty_${esc(p.id)}" value="1" min="1" max="999" />
                        <button type="button" data-qty-step="1" data-target-qty="drawerQty_${esc(p.id)}">+</button>
                      </div>
                      <button type="button" class="btn btn-sm btn-outline" data-drawer-add="${esc(p.id)}" data-shop-id="${esc(shop.id)}">+ Giỏ</button>
                      <button type="button" class="btn btn-sm btn-accent" data-drawer-buy="${esc(p.id)}" data-shop-id="${esc(shop.id)}">Đặt ngay</button>
                    </div>`
                  : ''
              }
            </div>
          </div>
        `;
      })
      .join('');
  }

  function updateDrawerCartFooter() {
    const textEl = document.getElementById('drawerCartSummaryText');
    const totalQty = state.cart.items.reduce((acc, it) => acc + it.quantity, 0);
    if (!totalQty) {
      textEl.textContent = 'Giỏ hàng chưa có sản phẩm nào';
    } else {
      const sub = computeCartSubtotal();
      textEl.innerHTML = `Giỏ hàng (${esc(state.cart.shopSnapshot?.shopName || '')}): <strong>${totalQty} món · ${formatVnd(sub)}</strong>`;
    }
  }

  // --------------------------------------------------------------------------
  // Cart & Checkout Flow (3 Payment Methods + Dynamic VietQR)
  // --------------------------------------------------------------------------
  function resolveCartItemUnitPrice(item) {
    let price = Number(item.basePrice) || 0;
    if (Array.isArray(item.unitOptions) && item.selectedUnit) {
      const opt = item.unitOptions.find(
        (u) => String(u.unit || '').toLowerCase() === String(item.selectedUnit).toLowerCase()
      );
      if (opt && opt.price !== undefined) {
        price = Number(opt.price);
      }
    }
    if (
      String(item.selectedUnit || '').toLowerCase() === String(item.unit || '').toLowerCase() &&
      item.wholesalePrice &&
      item.wholesaleMinQty &&
      item.quantity >= Number(item.wholesaleMinQty)
    ) {
      price = Number(item.wholesalePrice);
    }
    return price;
  }

  function computeCartSubtotal() {
    return state.cart.items.reduce((sum, item) => {
      const unitPrice = resolveCartItemUnitPrice(item);
      return sum + Math.round(unitPrice * item.quantity);
    }, 0);
  }

  function addProductToCart(shop, product, quantity = 1, selectedUnit = null, opts = {}) {
    if (!shop || !product) return false;

    const cleanQty = Math.max(1, Math.round(Number(quantity) || 1));
    const unitToUse = selectedUnit || product.unit || 'Sản phẩm';

    // Single-shop order check (each order routes & generates VietQR directly for 1 shop)
    if (state.cart.shopId && state.cart.shopId !== shop.id && state.cart.items.length > 0) {
      if (!opts.forceSwitchShop) {
        const ok = window.confirm(
          `Giỏ hàng hiện đang có mặt hàng tại "${state.cart.shopSnapshot?.shopName || 'cửa hàng khác'}".\nMỗi đơn hàng thanh toán VietQR trực tiếp cho từng cửa hàng.\nBạn có muốn chuyển sang tạo đơn mới tại "${shop.shopName}" không?`
        );
        if (!ok) return false;
      }
      state.cart.items = [];
    }

    // a voucher code or a points choice made at one shop never follows the customer to another shop
    // (a cart restored from this device has no promo owner yet, so the cart's own shop counts as the owner)
    const promoOwner = state.checkoutPromo.shopId || state.cart.shopId;
    if (promoOwner && promoOwner !== shop.id) state.checkoutPromo = { voucherCode: '', usePoints: false, balance: null };
    state.checkoutPromo.shopId = shop.id;
    state.cart.shopId = shop.id;
    state.cart.shopSnapshot = {
      id: shop.id,
      shopName: shop.shopName,
      phone: shop.phone,
      address: shop.address,
      lat: Number(shop.lat),
      lng: Number(shop.lng),
      deliveryRadiusKm: shop.deliveryRadiusKm,
      shippingMode: shop.shippingMode,
      shippingFee: shop.shippingFee,
      baseShipFee: shop.baseShipFee,
      shipFeePerKm: shop.shipFeePerKm,
      freeShipMinOrder: shop.freeShipMinOrder,
      bankBin: shop.bankBin,
      bankShortName: shop.bankShortName,
      bankAccountNo: shop.bankAccountNo,
      bankAccountName: shop.bankAccountName
    };

    const key = `${product.id}::${unitToUse.toLowerCase()}`;
    const existing = state.cart.items.find((it) => it.key === key);

    if (existing) {
      existing.quantity += cleanQty;
      // the line takes today's record, so an old price never stays in the cart
      Object.assign(existing, {
        name: product.name,
        unit: product.unit || 'Sản phẩm',
        basePrice: Number(product.price) || 0,
        wholesalePrice: product.wholesalePrice ? Number(product.wholesalePrice) : null,
        wholesaleMinQty: product.wholesaleMinQty ? Number(product.wholesaleMinQty) : null,
        unitOptions:
          Array.isArray(product.unitOptions) && product.unitOptions.length
            ? product.unitOptions
            : [{ unit: product.unit || 'Sản phẩm', price: Number(product.price) || 0 }]
      });
    } else {
      state.cart.items.push({
        key,
        productId: product.id,
        sku: product.sku || '',
        name: product.name,
        unit: product.unit || 'Sản phẩm',
        selectedUnit: unitToUse,
        basePrice: Number(product.price) || 0,
        wholesalePrice: product.wholesalePrice ? Number(product.wholesalePrice) : null,
        wholesaleMinQty: product.wholesaleMinQty ? Number(product.wholesaleMinQty) : null,
        prizePolicy: product.prizePolicy || null,
        note: '',
        unitOptions:
          Array.isArray(product.unitOptions) && product.unitOptions.length
            ? product.unitOptions
            : [{ unit: product.unit || 'Sản phẩm', price: Number(product.price) || 0 }],
        quantity: cleanQty
      });
    }

    persistAndRefreshCartBadges();
    if (!opts.silent) {
      showToast(`Đã thêm "${product.name}" (${cleanQty} ${unitToUse}) vào giỏ hàng`);
    }
    return true;
  }

  function persistAndRefreshCartBadges() {
    saveJson(STORAGE_KEYS.CART, state.cart);
    const totalQty = state.cart.items.reduce((acc, it) => acc + it.quantity, 0);
    const subtotal = computeCartSubtotal();

    document.getElementById('cartCountBadge').textContent = String(totalQty);
    document.getElementById('cartBtnText').textContent = totalQty > 0 ? formatVnd(subtotal) : 'Giỏ hàng';
    updateDrawerCartFooter();
  }

  async function quickShopProductAction(shopId, productId, openCheckoutImmediately) {
    // Look up in current search results first, fallback to API fetch
    let shop = null;
    let product = null;

    const entry = state.searchResults.find((r) => r.shop && r.shop.id === shopId);
    if (entry) {
      shop = entry.shop;
      if (productId && Array.isArray(entry.matchedProducts)) {
        product = entry.matchedProducts.find((p) => p.id === productId) || null;
      }
      if (!product && Array.isArray(entry.matchedProducts) && entry.matchedProducts.length > 0) {
        product = entry.matchedProducts[0];
      }
    }

    if (!shop || !product) {
      try {
        const detail = await apiRequest(`/api/shops/${encodeURIComponent(shopId)}`);
        shop = detail.shop;
        const prods = Array.isArray(detail.products) ? detail.products : [];
        product = productId ? prods.find((p) => p.id === productId) : prods[0];
      } catch (err) {
        showToast(err.message, 'error');
        return;
      }
    }

    if (!product) {
      openShopDetailDrawer(shopId);
      return;
    }

    const added = addProductToCart(shop, product, 1, product.unit, {
      silent: openCheckoutImmediately
    });

    if (added && openCheckoutImmediately) {
      closeModal('shopDrawerBackdrop');
      openCheckoutModal();
    }
  }

  // the shop changed prices while the goods sat in the cart: rebuild the cart from today's prices so the customer sees the new total
  let reloadCartSeq = 0;
  let promoSeq = 0;
  const promoView = (c) => ({
    voucherCode: c.voucher ? c.voucher.code : '',
    voucherDiscount: (c.voucherDiscount || 0) + (c.shippingDiscount || 0),
    points: c.points || 0,
    pointsDiscount: c.pointsDiscount || 0
  });
  async function reloadCartPrices() {
    const old = state.cart.items.slice();
    const shopId = state.cart.shopId;
    if (!shopId || !old.length) return [];
    if (state.checkoutPromo.shopId && state.checkoutPromo.shopId !== shopId) state.checkoutPromo = { voucherCode: '', usePoints: false, balance: null };
    state.checkoutPromo.shopId = shopId; // the rebuild below empties the cart for a moment; the promotions stay with this shop
    const mine = ++reloadCartSeq;
    const sig = () => JSON.stringify([state.cart.shopId, state.cart.items.map((x) => [x.key, x.quantity, x.note || ''])]);
    const sigBefore = sig();
    const prev = state.cart;
    let rebuilt = false;
    try {
      const detail = await apiRequest(`/api/shops/${encodeURIComponent(shopId)}`);
      // the customer edited the cart or another reload started while this one waited: this answer is not applied
      if (mine !== reloadCartSeq || state.cart !== prev || sig() !== sigBefore) return [];
      const prods = Array.isArray(detail.products) ? detail.products : (detail.shop && detail.shop.products) || [];
      // promotions the customer already picked survive the reload; what no longer applies is reported
      const before = currentCheckoutQuote().promoCalc;
      const keep = { vouchers: (state.cart.shopSnapshot || {}).vouchers, loyalty: (state.cart.shopSnapshot || {}).loyalty };
      state.cart = { shopId: null, shopSnapshot: null, items: [] };
      const changes = window.SiriCartLogic.fitCartToStock(old, prods, (it, product, qty) => {
        const was = resolveCartItemUnitPrice(it);
        if (!addProductToCart(detail.shop, product, qty, it.selectedUnit, { silent: true, forceSwitchShop: true })) return false;
        const now = state.cart.items.find((x) => x.key === it.key) || state.cart.items[state.cart.items.length - 1];
        if (now && it.note) now.note = it.note;
        const is = now ? resolveCartItemUnitPrice(now) : was;
        return is !== was ? `${it.name} (${it.selectedUnit}): ${formatVnd(was)} → ${formatVnd(is)}` : true;
      });
      rebuilt = true;
      if (!state.cart.items.length) state.checkoutPromo = { voucherCode: '', usePoints: false, balance: null };
      else if (state.cart.shopSnapshot) {
        if (state.cart.shopSnapshot.vouchers === undefined && keep.vouchers) state.cart.shopSnapshot.vouchers = keep.vouchers;
        if (state.cart.shopSnapshot.loyalty === undefined && keep.loyalty) state.cart.shopSnapshot.loyalty = keep.loyalty;
        const sigRebuilt = sig();
        await refreshCheckoutPromoData({ keepBalance: true });
        // the customer changed the cart while the promotions were read: a notice about the old cart would be wrong
        if (mine !== reloadCartSeq || state.cart.shopId !== shopId || sig() !== sigRebuilt) return [];
        const after = currentCheckoutQuote().promoCalc;
        changes.push(
          ...window.SiriCartLogic.promoLoss(
            promoView(before),
            promoView(after)
          )
        );
      }
      persistAndRefreshCartBadges();
      renderCheckoutCart();
      return changes;
    } catch (_) {
      // a failure half-way never leaves a half-built cart behind
      if (!rebuilt && mine === reloadCartSeq) state.cart = prev;
      return [];
    }
  }

  function openCheckoutModal() {
    document.getElementById('checkoutFormView').classList.remove('hidden');
    document.getElementById('checkoutSuccessView').classList.add('hidden');
    document.getElementById('checkoutErrorBox').classList.add('hidden');

    // Pre-fill saved customer profile
    const p = state.customerProfile || {};
    if (p.name && !document.getElementById('custName').value) {
      document.getElementById('custName').value = p.name;
    }
    if (p.phone && !document.getElementById('custPhone').value) {
      document.getElementById('custPhone').value = p.phone;
    }
    if (p.email && !document.getElementById('custEmail').value) {
      document.getElementById('custEmail').value = p.email;
    }
    if (p.address && !document.getElementById('custAddress').value) {
      document.getElementById('custAddress').value = p.address;
    }

    updateCustomerLocationUI();
    renderCheckoutCart();
    openModal('checkoutModalBackdrop');
    refreshCheckoutPromoData();
  }

  // The one quote both the checkout screen and the order request use. After the server corrected the total,
  // its figures replace the local ones for as long as the cart, address, voucher and points stay the same.
  function currentCheckoutQuote() {
    const shop = state.cart.shopSnapshot || {};
    const distKm = haversineKm(state.customerLoc.lat, state.customerLoc.lng, shop.lat, shop.lng);
    const subtotal = computeCartSubtotal();
    const ship = computeShippingClient(shop, distKm, subtotal);
    const promoCalc = computeCheckoutPromo(shop, subtotal, ship.shippingFee);
    const key = window.SiriCartLogic.quoteKey({
      shopId: state.cart.shopId,
      items: state.cart.items,
      subtotal,
      lat: state.customerLoc.lat,
      lng: state.customerLoc.lng,
      shippingFee: ship.shippingFee,
      voucherCode: promoCalc.voucher ? promoCalc.voucher.code : '',
      voucherDiscount: promoCalc.voucherDiscount,
      shippingDiscount: promoCalc.shippingDiscount,
      points: promoCalc.points,
      pointsDiscount: promoCalc.pointsDiscount,
      localTotal: Math.round(promoCalc.totalAmount)
    });
    if (state.checkoutAgreed && state.checkoutAgreed.key !== key) state.checkoutAgreed = null;
    const server = state.checkoutAgreed ? state.checkoutAgreed.quote : null;
    return { key, shop, subtotal, ship, promoCalc, server, totalAmount: server ? server.totalAmount : Math.round(promoCalc.totalAmount) };
  }

  function renderCheckoutCart() {
    const emptyEl = document.getElementById('emptyCartState');
    const formEl = document.getElementById('checkoutForm');

    if (!state.cart.items.length || !state.cart.shopSnapshot) {
      emptyEl.classList.remove('hidden');
      formEl.classList.add('hidden');
      return;
    }

    emptyEl.classList.add('hidden');
    formEl.classList.remove('hidden');

    const quote = currentCheckoutQuote();
    const { shop, subtotal, ship, promoCalc, totalAmount } = quote;
    state.checkoutShown = { key: quote.key, total: totalAmount };
    renderCheckoutPromoBox(shop, subtotal, promoCalc);

    document.getElementById('checkoutShopBanner').innerHTML = `
      <div><strong>🏪 Đặt mua tại:</strong> ${esc(shop.shopName)} · 📞 ${esc(shop.phone || '')}</div>
      <div class="text-muted">${esc(shop.address || '')}</div>
    `;

    document.getElementById('checkoutItemsList').innerHTML = state.cart.items
      .map((item, index) => {
        const unitPrice = resolveCartItemUnitPrice(item);
        const lineTotal = Math.round(unitPrice * item.quantity);
        const isWholesale =
          String(item.selectedUnit).toLowerCase() === String(item.unit).toLowerCase() &&
          item.wholesalePrice &&
          item.wholesaleMinQty &&
          item.quantity >= item.wholesaleMinQty;

        return `
          <div class="cart-item-row">
            <div class="cart-item-info">
              <div class="cart-item-name">${esc(item.name)}</div>
              <div class="cart-item-sub">
                ${formatVnd(unitPrice)} / ${esc(item.selectedUnit)}
                ${isWholesale ? '<span class="stock-tag in-stock">Đã áp dụng giá sỉ</span>' : ''}
                ${item.prizePolicy && item.prizePolicy.hasPrize ? `<span class="stock-tag prize-tag" title="${esc(item.prizePolicy.prizeDescription || '')}">🎁 ${esc(item.prizePolicy.programName)}</span>` : ''}
              </div>
              <input type="text" class="cart-item-note" maxlength="200" data-cart-note="${index}" value="${esc(item.note || '')}"
                placeholder="Ghi chú cho món này (VD: ướp lạnh, ít đá, chọn trái to...)" aria-label="Ghi chú cho ${esc(item.name)}" />
            </div>
            <div class="qty-stepper">
              <button type="button" data-cart-idx="${index}" data-cart-delta="-1">−</button>
              <input type="number" value="${item.quantity}" min="1" readonly />
              <button type="button" data-cart-idx="${index}" data-cart-delta="1">+</button>
            </div>
            <div style="text-align:right;min-width:85px;">
              <strong>${formatVnd(lineTotal)}</strong><br/>
              <button type="button" class="link-inline text-danger" style="font-size:11.5px;" data-cart-remove="${index}">Xóa</button>
            </div>
          </div>
        `;
      })
      .join('');

    document.getElementById('checkoutSubtotal').textContent = formatVnd(quote.server ? quote.server.subtotal : subtotal);
    document.getElementById('checkoutDistance').textContent = formatKm(ship.distanceKm);
    document.getElementById('checkoutShipFee').textContent = quote.server
      ? formatVnd(quote.server.shippingFee)
      : ship.isFreeShip
      ? '0đ (Miễn phí)'
      : promoCalc.shippingDiscount > 0
        ? '0đ (Voucher miễn phí ship)'
        : formatVnd(ship.shippingFee);
    document.getElementById('checkoutTotalAmount').textContent = formatVnd(totalAmount);

    const ruleNoteEl = document.getElementById('checkoutShipRuleNote');
    if (ship.isFreeShip) {
      ruleNoteEl.textContent = `✓ Đơn hàng đạt mức miễn phí vận chuyển (≥ ${formatVnd(ship.freeShipMinOrder)})`;
    } else if (ship.freeShipMinOrder > 0) {
      ruleNoteEl.textContent = `Mua thêm ${formatVnd(ship.freeShipMinOrder - subtotal)} để được miễn phí vận chuyển.`;
    } else {
      ruleNoteEl.textContent = '';
    }

    // Update VietQR bank preview hint inside VIETQR_NOW card
    const selectedMethod = getSelectedPaymentMethod();
    const hintEl = document.getElementById('checkoutVietqrHint');
    if (shop.bankAccountNo) {
      hintEl.innerHTML = `🏦 Chuyển khoản tới: <strong>${esc(shop.bankShortName || 'Ngân hàng')}</strong> · STK: <strong>${esc(shop.bankAccountNo)}</strong> (${esc(shop.bankAccountName || shop.shopName)}) · Số tiền: <strong>${formatVnd(totalAmount)}</strong>`;
      hintEl.classList.toggle('hidden', selectedMethod !== 'VIETQR_NOW');
    } else {
      hintEl.classList.add('hidden');
    }

    const submitBtn = document.getElementById('btnSubmitOrder');
    submitBtn.textContent = quote.server
      ? `Đồng ý tổng mới và đặt hàng (${formatVnd(totalAmount)})`
      : selectedMethod === 'VIETQR_NOW'
        ? `Đặt hàng & Tạo mã VietQR (${formatVnd(totalAmount)})`
        : `Xác nhận Đặt giao hàng (${formatVnd(totalAmount)})`;
  }

  // --------------------------------------------------------------------------
  // Checkout promotions: voucher + loyalty points (display only; server recomputes)
  // --------------------------------------------------------------------------
  function voucherBlockReason(v, subtotal) {
    if (v.state !== 'RUNNING') return `Bắt đầu ${new Date(v.startAt).toLocaleDateString('vi-VN')}`;
    if (subtotal < v.minOrder) return `Mua thêm ${formatVnd(v.minOrder - subtotal)}`;
    return '';
  }

  function computeCheckoutPromo(shop, subtotal, baseShipFee) {
    const promo = state.checkoutPromo;
    const vouchers = Array.isArray(shop.vouchers) ? shop.vouchers : [];
    let voucher = vouchers.find((v) => v.code === promo.voucherCode) || null;
    if (voucher && voucherBlockReason(voucher, subtotal)) voucher = null;
    let voucherDiscount = 0;
    let shippingDiscount = 0;
    if (voucher) {
      if (voucher.type === 'PERCENT') {
        voucherDiscount = Math.floor((subtotal * voucher.value) / 100);
        if (voucher.maxDiscount > 0) voucherDiscount = Math.min(voucherDiscount, voucher.maxDiscount);
      } else if (voucher.type === 'FIXED_AMOUNT') voucherDiscount = voucher.value;
      else shippingDiscount = baseShipFee;
      voucherDiscount = Math.min(voucherDiscount, subtotal);
    }
    const loyalty = shop.loyalty && shop.loyalty.enabled ? shop.loyalty : null;
    const afterVoucher = subtotal - voucherDiscount;
    let maxPoints = 0;
    let points = 0;
    if (loyalty && Number.isFinite(promo.balance)) {
      maxPoints = Math.min(
        promo.balance,
        Math.floor(Math.floor((afterVoucher * loyalty.maxRedeemPercent) / 100) / loyalty.pointValueVnd)
      );
      if (maxPoints < loyalty.minRedeemPoints) maxPoints = 0;
      points = promo.usePoints ? maxPoints : 0;
    }
    const pointsDiscount = loyalty ? points * loyalty.pointValueVnd : 0;
    const payableGoods = Math.max(0, afterVoucher - pointsDiscount);
    return {
      voucher,
      voucherDiscount,
      shippingDiscount,
      loyalty,
      maxPoints,
      points,
      pointsDiscount,
      pointsToEarn: loyalty ? Math.floor(payableGoods / loyalty.earnPerVnd) : 0,
      totalAmount: payableGoods + Math.max(0, baseShipFee - shippingDiscount)
    };
  }

  function renderCheckoutPromoBox(shop, subtotal, calc) {
    const box = document.getElementById('checkoutPromoBox');
    if (!box) return;
    const vouchers = Array.isArray(shop.vouchers) ? shop.vouchers : [];
    const promo = state.checkoutPromo;
    const parts = [];

    if (vouchers.length) {
      parts.push(`<div class="promo-title">🎟️ Voucher của shop <span class="text-muted">(chọn 1 mã)</span></div>
        <div class="voucher-list">${vouchers
          .map((v) => {
            const reason = voucherBlockReason(v, subtotal);
            const selected = calc.voucher && calc.voucher.code === v.code;
            return `<button type="button" class="voucher-chip${selected ? ' selected' : ''}${reason ? ' disabled' : ''}" data-voucher-code="${esc(v.code)}" ${reason ? 'disabled' : ''}>
              <span class="voucher-chip-main">${esc(v.eventIcon || '🏷️')} ${esc(v.summary)}</span>
              <span class="voucher-chip-sub">${esc(v.code)}${v.minOrder ? ` · đơn từ ${formatVnd(v.minOrder)}` : ''} · HSD ${new Date(v.endAt).toLocaleDateString('vi-VN')}${v.remaining !== null ? ` · còn ${v.remaining} lượt` : ''}</span>
              <span class="voucher-chip-state">${reason ? esc(reason) : selected ? '✓ Đang áp dụng' : 'Bấm để áp dụng'}</span>
            </button>`;
          })
          .join('')}</div>`);
    }

    if (calc.loyalty) {
      const L = calc.loyalty;
      let line;
      if (!Number.isFinite(promo.balance)) {
        line = `Mua ${formatVnd(L.earnPerVnd)} được 1 điểm · 1 điểm = ${formatVnd(L.pointValueVnd)}. Điểm được cộng sau khi đơn hoàn tất. <button type="button" class="btn-link" id="btnVerifyPoints">🔐 Xác minh SĐT bằng mã OTP để xem & dùng điểm</button>`;
      } else if (calc.maxPoints > 0) {
        line = `<label class="points-toggle"><input type="checkbox" id="chkUsePoints" ${promo.usePoints ? 'checked' : ''}/> Dùng <strong>${calc.maxPoints} điểm</strong> giảm <strong>${formatVnd(calc.maxPoints * L.pointValueVnd)}</strong> <span class="text-muted">(bạn có ${promo.balance} điểm)</span></label>${pendingNote(promo)}`;
      } else {
        line = `Bạn có <strong>${promo.balance} điểm</strong> tại shop này (cần tối thiểu ${L.minRedeemPoints} điểm, dùng tối đa ${L.maxRedeemPercent}% tiền hàng).${pendingNote(promo)}`;
      }
      parts.push(`<div class="promo-title">⭐ Tích điểm thành viên</div><div class="points-line">${line}</div>
        ${calc.pointsToEarn > 0 ? `<div class="points-earn">Đơn này được cộng <strong>+${calc.pointsToEarn} điểm</strong> khi hoàn tất.</div>` : ''}`);
    }

    box.innerHTML = parts.join('');
    box.classList.toggle('hidden', !parts.length);

    const setRow = (rowId, valId, amount) => {
      document.getElementById(rowId).classList.toggle('hidden', !(amount > 0));
      document.getElementById(valId).textContent = `−${formatVnd(amount)}`;
    };
    // after the server corrected the total, every row of the summary shows the server's figures
    const sv = state.checkoutAgreed ? state.checkoutAgreed.quote : null;
    setRow('checkoutVoucherRow', 'checkoutVoucherDiscount', sv ? sv.voucherDiscount : calc.voucherDiscount);
    setRow('checkoutPointsRow', 'checkoutPointsDiscount', sv ? sv.pointsDiscount : calc.pointsDiscount);
  }

  async function refreshCheckoutPromoData(opts = {}) {
    const shopId = state.cart.shopId;
    if (!shopId) return;
    const mine = ++promoSeq;
    const phoneNow = () => document.getElementById('custPhone').value.trim();
    const phone = phoneNow();
    const ctx = window.SiriCartLogic.promoContext(shopId, phone);
    if (state.checkoutPromo.shopId && state.checkoutPromo.shopId !== shopId) state.checkoutPromo = { voucherCode: '', usePoints: false, balance: null };
    state.checkoutPromo.shopId = shopId;
    const dropBalance = () => Object.assign(state.checkoutPromo, { balance: null, pending: 0, balanceFor: '' });
    // "use my points" was ticked for one phone number at one shop: it is not carried to another
    if (state.checkoutPromo.ctx && state.checkoutPromo.ctx !== ctx) state.checkoutPromo.usePoints = false;
    state.checkoutPromo.ctx = ctx;
    const noPoints = () => {
      dropBalance();
      state.checkoutPromo.usePoints = false;
    };
    // a points balance belongs to one shop and one phone number; it is only kept across a reload for that same pair
    if (!(opts.keepBalance && state.checkoutPromo.balanceFor === ctx)) dropBalance();
    const current = () => mine === promoSeq && state.cart.shopId === shopId && state.cart.shopSnapshot && phoneNow() === phone;
    try {
      const data = await apiRequest(`/api/shops/${encodeURIComponent(shopId)}/vouchers`);
      if (!current()) return;
      state.cart.shopSnapshot.vouchers = data.vouchers || [];
      state.cart.shopSnapshot.loyalty = data.loyalty || { enabled: false };
      const ptok = window.SiriOtp && window.SiriOtp.token(phone);
      if (data.loyalty && data.loyalty.enabled && ptok && phone) {
        const bal = await apiRequest('/api/loyalty/balance', {
          method: 'POST',
          headers: { 'x-phone-token': ptok },
          body: { shopId, customerPhone: phone }
        });
        if (!current()) return;
        if (bal.verified && window.SiriOtp.token(phone) === ptok) {
          state.checkoutPromo.balance = bal.balance;
          state.checkoutPromo.pending = bal.pendingPoints || 0;
          state.checkoutPromo.balanceFor = ctx;
        } else noPoints();
      } else noPoints(); // points switched off, or the phone is no longer verified
    } catch (err) {
      /* promotions are optional: checkout still works without them */
      // only "no answer at all" (offline) keeps the balance on screen; an answer that is an error does not
      if (current() && err && err.status) noPoints();
    }
    if (current()) renderCheckoutCart();
  }

  function promoSummaryHtml(order) {
    const rows = [];
    if (order.voucher && (order.voucherDiscount > 0 || order.shippingDiscount > 0)) {
      rows.push(`🎟️ Voucher <strong>${esc(order.voucher.code)}</strong> (${esc(order.voucher.summary || '')}): −${formatVnd((order.voucherDiscount || 0) + (order.shippingDiscount || 0))}`);
    }
    if (order.pointsRedeemed > 0) rows.push(`⭐ Dùng ${order.pointsRedeemed} điểm: −${formatVnd(order.pointsDiscount)}`);
    if (order.pointsEarned > 0) rows.push(`⭐ Đã cộng <strong>+${order.pointsEarned} điểm</strong> thành viên`);
    else if (order.pointsToEarn > 0 && order.status !== 'CANCELLED') rows.push(`⭐ Sẽ cộng +${order.pointsToEarn} điểm khi đơn hoàn tất`);
    return rows.length ? `<div class="order-promo-summary">${rows.map((r) => `<div>${r}</div>`).join('')}</div>` : '';
  }

  function itemExtrasHtml(it) {
    return `${it.customerNote ? `<div class="order-item-note">📝 Ghi chú: ${esc(it.customerNote)}</div>` : ''}${
      it.prizePolicy && it.prizePolicy.hasPrize
        ? `<div class="order-item-prize">🎁 ${esc(it.prizePolicy.programName)}${it.prizePolicy.prizeDescription ? `: ${esc(it.prizePolicy.prizeDescription)}` : ''}</div>`
        : ''
    }`;
  }

  function getSelectedPaymentMethod() {
    const checked = document.querySelector('input[name="paymentMethod"]:checked');
    return checked ? checked.value : 'CASH_COD';
  }

  async function submitCheckoutOrder(ev) {
    ev.preventDefault();
    const errBox = document.getElementById('checkoutErrorBox');
    errBox.classList.add('hidden');

    if (!state.cart.shopId || !state.cart.items.length) return;

    const customerName = document.getElementById('custName').value.trim();
    const customerPhone = document.getElementById('custPhone').value.trim();
    const customerEmail = document.getElementById('custEmail').value.trim();
    const customerAddress = document.getElementById('custAddress').value.trim();
    const note = document.getElementById('custNote').value.trim();
    const paymentMethod = getSelectedPaymentMethod();

    const submitBtn = document.getElementById('btnSubmitOrder');
    submitBtn.disabled = true;
    const prevText = submitBtn.textContent;
    submitBtn.textContent = 'Đang xử lý đơn hàng...';

    try {
      if (!state.checkoutIdempotencyKey) {
        state.checkoutIdempotencyKey = `ck_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
      }
      const payload = {
        shopId: state.cart.shopId,
        idempotencyKey: state.checkoutIdempotencyKey,
        customerName,
        customerPhone,
        customerEmail,
        customerAddress,
        customerLat: state.customerLoc.lat,
        customerLng: state.customerLoc.lng,
        note,
        paymentMethod,
        expectedSubtotal: computeCartSubtotal(),
        expectedTotalAmount: 0,
        items: state.cart.items.map((it) => ({
          productId: it.productId,
          quantity: it.quantity,
          selectedUnit: it.selectedUnit,
          note: String(it.note || '').trim().slice(0, 200)
        }))
      };
      // send exactly the total that is on screen; if the screen is out of date, redraw it and let the customer look first
      const quote = currentCheckoutQuote();
      const promoCalc = quote.promoCalc;
      if (!state.checkoutShown || state.checkoutShown.key !== quote.key || state.checkoutShown.total !== quote.totalAmount) {
        renderCheckoutCart();
        const e = new Error(`Tổng tiền trên màn hình vừa được cập nhật thành ${formatVnd(quote.totalAmount)}. Xem lại rồi bấm đặt lần nữa.`);
        e.keepLabel = true;
        throw e;
      }
      state.checkoutLastKey = quote.key;
      payload.expectedTotalAmount = quote.totalAmount;
      state.checkoutSentTotal = quote.totalAmount;
      if (promoCalc.voucher) payload.voucherCode = promoCalc.voucher.code;
      if (promoCalc.points > 0) {
        payload.redeemPoints = promoCalc.points;
      }
      const phoneTok = promoCalc.points > 0 && window.SiriOtp ? window.SiriOtp.token(customerPhone) : null;

      const res = await apiRequest('/api/orders', {
        method: 'POST',
        headers: phoneTok ? { 'x-phone-token': phoneTok } : undefined,
        body: payload
      });
      state.checkoutIdempotencyKey = null;
      state.checkoutAgreed = null;

      const order = res.order || res;
      if (res.vietqr && !order.vietqr) {
        order.vietqr = res.vietqr;
      }
      if (res.trackingToken) {
        order.trackingToken = res.trackingToken;
      }

      // Persist customer profile & recent order
      state.customerProfile = { name: customerName, phone: customerPhone, email: customerEmail, address: customerAddress };
      saveJson(STORAGE_KEYS.CUSTOMER_PROFILE, state.customerProfile);
      saveOrderToRecent(order);

      // Clear cart
      state.cart = { shopId: null, shopSnapshot: null, items: [] };
      state.checkoutPromo = { voucherCode: '', usePoints: false, balance: null };
      persistAndRefreshCartBadges();

      // Draw delivery route on map & refresh inventory counts
      if (order.shop) {
        drawRouteOnMap(
          order.shop.lat,
          order.shop.lng,
          order.shop.shopName,
          order.customerLat,
          order.customerLng,
          order.customerName
        );
      }
      executeSearch({ fitMap: false });

      state.lastCreatedOrder = order;
      renderOrderSuccessScreen(order);
      showToast(`Đặt hàng thành công! Mã đơn: ${order.orderCode}`);
      submitBtn.textContent = prevText;
    } catch (err) {
      const code = err.payload && err.payload.code;
      // the button keeps its old label unless the cart was just re-priced
      if (!err.keepLabel) submitBtn.textContent = prevText;
      let lines = [];
      if (code === 'SUBTOTAL_CHANGED' || code === 'UNIT_REMOVED' || code === 'INSUFFICIENT_STOCK') lines = await reloadCartPrices();
      if (code === 'TOTAL_CHANGED' && err.payload.quote) {
        const q = err.payload.quote;
        state.checkoutAgreed = { key: state.checkoutLastKey, quote: q };
        const dif = q.totalAmount - (state.checkoutSentTotal || 0);
        lines = [`Tổng cũ ${formatVnd(state.checkoutSentTotal)} → tổng mới ${formatVnd(q.totalAmount)} (${dif > 0 ? 'tăng' : 'giảm'} ${formatVnd(Math.abs(dif))})`, `Tiền hàng ${formatVnd(q.subtotal)} + phí giao ${formatVnd(q.shippingFee)}${q.voucherDiscount || q.pointsDiscount ? ` − giảm ${formatVnd((q.voucherDiscount || 0) + (q.pointsDiscount || 0))}` : ''} = ${formatVnd(q.totalAmount)}`];
        renderCheckoutCart();
      }
      errBox.textContent = [err.message].concat(lines).join('\n');
      errBox.style.whiteSpace = 'pre-line';
      errBox.classList.remove('hidden');
    } finally {
      submitBtn.disabled = false;
    }
  }

  function buildVietQrBoxHtml(order, contextPrefix) {
    const qr = order.vietqr || {};
    const rawUrl = qr.qrImageUrl || qr.imageUrl || '';
    const qrUrl = /^https:\/\//.test(rawUrl) ? rawUrl : '';
    const isPaid = order.paymentStatus === 'PAID';
    const isMarked = order.paymentStatus === 'CUSTOMER_MARKED_PAID';

    // the server only sends a QR while money is still due
    if (!order.vietqr) {
      if (isPaid) return `<div class="alert alert-success">✓ Cửa hàng đã xác nhận nhận đủ thanh toán!</div>`;
      if (order.paymentStatus === 'REFUNDED') return `<div class="alert alert-success">Đơn đã được hoàn tiền.</div>`;
      if (order.status === 'CANCELLED') return `<div class="alert alert-error">Đơn đã hủy: không chuyển khoản cho đơn này.</div>`;
      if (isMarked) return `<div class="alert alert-success">✓ Bạn đã báo chuyển khoản. Cửa hàng đang đối soát, không cần chuyển lại.</div>`;
      if (order.vietqrUnlocked) return `<div class="alert alert-success">Cửa hàng đã ghi nhận đủ tiền chuyển khoản, đang chờ xác nhận.</div>`;
      return `<div class="alert">🔒 Mã VietQR chưa mở: cửa hàng sẽ mở khi đơn sẵn sàng thanh toán.</div>`;
    }
    if (!qrUrl) {
      return `<div class="alert alert-error">Cửa hàng chưa cấu hình số tài khoản ngân hàng tạo mã QR. Vui lòng liên hệ SĐT ${esc(order.shop?.phone || '')}.</div>`;
    }

    const partial = Number(qr.amount) > 0 && Number(qr.amount) < Number(order.totalAmount);
    const card = `
      <div class="vietqr-card">
        <div class="vietqr-header-badge">⚡ MÃ THANH TOÁN ĐỘNG VIETQR (NAPAS 247)</div>
        ${partial && order.paymentDue ? `<div class="alert alert-error" style="margin:6px 0;">Đã nhận: <strong>${formatVnd(order.paymentDue.paid)}</strong> · Còn thiếu: <strong>${formatVnd(order.paymentDue.due)}</strong>. Chỉ chuyển số còn thiếu.</div>` : ''}
        <div style="font-size:12.5px;color:#1e3a8a;">Mở ứng dụng Ngân hàng bất kỳ để quét — Tự động điền đúng số tiền & nội dung mã đơn</div>

        <div class="vietqr-img-frame">
          <img src="${esc(qrUrl)}" alt="Mã VietQR thanh toán đơn ${esc(order.orderCode)}" loading="eager" />
        </div>

        <div class="bank-details-table">
          <div class="bank-detail-row">
            <span>Ngân hàng:</span>
            <strong>${esc(qr.bankShortName || qr.bankName)} (${esc(qr.bankBin)})</strong>
          </div>
          <div class="bank-detail-row">
            <span>Chủ tài khoản:</span>
            <strong>${esc(qr.accountName)}</strong>
          </div>
          <div class="bank-detail-row">
            <span>Số tài khoản:</span>
            <span>
              <strong>${esc(qr.accountNo)}</strong>
              <button type="button" class="btn btn-xs btn-outline" data-copy-val="${esc(qr.accountNo)}" data-copy-lbl="số tài khoản">Sao chép</button>
            </span>
          </div>
          <div class="bank-detail-row">
            <span>Số tiền chính xác:</span>
            <span>
              <strong style="color:#c2410c;font-size:15px;">${formatVnd(qr.amount || order.totalAmount)}</strong>
              <button type="button" class="btn btn-xs btn-outline" data-copy-val="${esc(qr.amount || order.totalAmount)}" data-copy-lbl="số tiền">Sao chép</button>
            </span>
          </div>
          <div class="bank-detail-row">
            <span>Nội dung CK:</span>
            <span>
              <strong style="color:#1d4ed8;">${esc(qr.transferContent || order.orderCode)}</strong>
              <button type="button" class="btn btn-xs btn-outline" data-copy-val="${esc(qr.transferContent || order.orderCode)}" data-copy-lbl="nội dung chuyển khoản">Sao chép</button>
            </span>
          </div>
        </div>

        <div id="${esc(contextPrefix)}_payStatusBox">
          ${
            isPaid
              ? `<div class="alert alert-success">✓ Cửa hàng đã xác nhận nhận đủ thanh toán!</div>`
              : isMarked
                ? `<div class="alert alert-success">✓ Bạn đã báo chuyển khoản thành công. Cửa hàng đang đối soát & giao hàng!</div>`
                : `<button type="button" class="btn btn-primary btn-lg btn-block" data-confirm-transfer="${esc(order.orderCode)}" data-context-prefix="${esc(contextPrefix)}">
                    ✓ Tôi đã chuyển khoản xong
                  </button>`
          }
        </div>
      </div>
    `;
    // after the customer reported the transfer, fold the QR away so it is not paid twice
    return isMarked ? `<div class="alert alert-success">✓ Bạn đã báo chuyển khoản. Cửa hàng đang đối soát, không cần chuyển lại.</div>` : card;
  }

  function renderOrderSuccessScreen(order) {
    document.getElementById('checkoutFormView').classList.add('hidden');
    const container = document.getElementById('checkoutSuccessView');
    container.classList.remove('hidden');

    const showQrImmediately = order.paymentMethod === 'VIETQR_NOW';
    const allowPreviewQr = order.paymentMethod === 'TRANSFER_ON_DELIVERY';

    container.innerHTML = `
      <div class="order-success-layout">
        <div class="section-box">
          <div class="verified-badge" style="margin-bottom:8px;">✓ ĐẶT HÀNG THÀNH CÔNG</div>
          <h3 style="font-size:18px;margin-bottom:6px;">
            Mã đơn hàng: <span style="color:#0f766e;">${esc(order.orderCode)}</span>
            <button type="button" class="btn btn-xs btn-outline" data-copy-val="${esc(order.orderCode)}" data-copy-lbl="mã đơn hàng">Sao chép mã</button>
          </h3>
          <p class="text-muted">Cửa hàng <strong>${esc(order.shop?.shopName || '')}</strong> đã nhận được đơn hàng và tọa độ ghim của bạn.</p>

          <div class="bank-details-table" style="margin-top:12px;">
            <div class="bank-detail-row">
              <span>Trạng thái đơn:</span>
              <span class="status-badge status-${esc(order.status)}">${esc(STATUS_LABELS[order.status] || order.status)}</span>
            </div>
            <div class="bank-detail-row">
              <span>Hình thức thanh toán:</span>
              <strong>${esc(PAYMENT_METHOD_LABELS[order.paymentMethod] || order.paymentMethod)}</strong>
            </div>
            <div class="bank-detail-row">
              <span>Trạng thái thanh toán:</span>
              <span class="status-badge pay-${esc(order.paymentStatus)}">${esc(PAYMENT_STATUS_LABELS[order.paymentStatus] || order.paymentStatus)}</span>
            </div>
            <div class="bank-detail-row">
              <span>Người nhận:</span>
              <strong>${esc(order.customerName)} · ${esc(order.customerPhone)}</strong>
            </div>
            <div class="bank-detail-row">
              <span>Địa chỉ giao:</span>
              <span>${esc(order.customerAddress)} (${formatKm(order.distanceKm)})</span>
            </div>
          </div>

          <div style="margin:12px 0;">
            <strong>Chi tiết mặt hàng:</strong>
            ${(order.items || [])
              .map(
                (it) => `
                  <div style="font-size:13px;padding:4px 0;border-bottom:1px dashed #e2e8f0;">
                    <div style="display:flex;justify-content:space-between;">
                      <span>${esc(it.name)} × ${it.quantity} ${esc(it.unit)}</span>
                      <strong>${formatVnd(it.lineTotal)}</strong>
                    </div>
                    ${itemExtrasHtml(it)}
                  </div>
                `
              )
              .join('')}
            <div style="display:flex;justify-content:space-between;font-size:13px;padding-top:6px;">
              <span>Phí giao hàng (${formatKm(order.distanceKm)}):</span>
              <strong>${formatVnd(order.shippingFee)}</strong>
            </div>
            ${promoSummaryHtml(order)}
            <div style="display:flex;justify-content:space-between;font-size:16px;color:#ea580c;padding-top:4px;">
              <strong>Tổng thanh toán:</strong>
              <strong>${formatVnd(order.totalAmount)}</strong>
            </div>
          </div>

          <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:14px;">
            <button type="button" class="btn btn-primary" id="btnSuccessViewMapRoute">🗺️ Xem lộ trình giao trên bản đồ</button>
            <button type="button" class="btn btn-outline" id="btnSuccessOpenTracking">📋 Theo dõi trạng thái đơn</button>
            <button type="button" class="btn btn-secondary" data-close-modal="checkoutModalBackdrop">Đóng</button>
          </div>
        </div>

        <div>
          ${
            showQrImmediately
              ? buildVietQrBoxHtml(order, 'successQr')
              : allowPreviewQr
                ? `<div class="section-box">
                    <h3>📱 Thanh toán chuyển khoản sau khi nhận hàng</h3>
                    ${
                      order.vietqrUnlocked && order.vietqr
                        ? `<p class="text-muted mb-3">Đơn hàng đang giao — bạn có thể quét mã VietQR bên dưới để thanh toán sau khi kiểm tra đủ hàng:</p>${buildVietQrBoxHtml(order, 'deliveryQr')}`
                        : `<p class="text-muted">🔒 Mã VietQR sẽ tự động mở khóa khi cửa hàng xác nhận và giao hàng tới nơi để bạn kiểm tra hàng trước khi chuyển khoản.</p>`
                    }
                  </div>`
                : `<div class="section-box">
                    <h3>💵 Thanh toán tiền mặt khi nhận hàng (COD)</h3>
                    <p class="text-muted">Vui lòng chuẩn bị số tiền <strong>${formatVnd(order.totalAmount)}</strong> để thanh toán khi nhận hàng từ cửa hàng <strong>${esc(order.shop?.shopName || '')}</strong>.</p>
                    <p class="text-muted mt-2">📞 Liên hệ nhanh cửa hàng: <a href="tel:${esc(order.shop?.phone || '')}"><strong>${esc(order.shop?.phone || '')}</strong></a></p>
                  </div>`
          }
        </div>
      </div>
    `;

    document.getElementById('btnSuccessViewMapRoute').addEventListener('click', () => {
      closeModal('checkoutModalBackdrop');
      if (order.shop) {
        drawRouteOnMap(
          order.shop.lat,
          order.shop.lng,
          order.shop.shopName,
          order.customerLat,
          order.customerLng,
          order.customerName
        );
      }
    });

    document.getElementById('btnSuccessOpenTracking').addEventListener('click', () => {
      closeModal('checkoutModalBackdrop');
      openTrackingModal(order.orderCode);
    });
  }

  async function confirmCustomerBankTransfer(orderCode) {
    try {
      const recent = (state.recentOrders || []).find((o) => o.orderCode === orderCode);
      const trackingToken =
        (state.lastCreatedOrder && state.lastCreatedOrder.orderCode === orderCode && state.lastCreatedOrder.trackingToken) ||
        (state.trackedOrder && state.trackedOrder.orderCode === orderCode && state.trackedOrder.trackingToken) ||
        (recent && recent.trackingToken) ||
        '';
      const res = await apiRequest(`/api/orders/${encodeURIComponent(orderCode)}/confirm-transfer`, {
        method: 'POST',
        body: {
          trackingToken,
          customerPhone: state.customerProfile?.phone || '',
          transferNote: 'Khách hàng xác nhận đã chuyển khoản VietQR trên ứng dụng'
        }
      });
      const updated = res.order || res;
      saveOrderToRecent(updated);
      showToast('Đã gửi xác nhận chuyển khoản tới cửa hàng!');

      if (state.lastCreatedOrder && state.lastCreatedOrder.orderCode === updated.orderCode) {
        state.lastCreatedOrder = updated;
        if (!document.getElementById('checkoutSuccessView').classList.contains('hidden')) {
          renderOrderSuccessScreen(updated);
        }
      }
      if (state.trackedOrder && state.trackedOrder.orderCode === updated.orderCode) {
        state.trackedOrder = updated;
        renderTrackedOrderDetail(updated);
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  // --------------------------------------------------------------------------
  // Order Tracking Drawer / Modal
  // --------------------------------------------------------------------------
  function saveOrderToRecent(order) {
    if (!order || !order.orderCode) return;
    const prev = (state.recentOrders || []).find((o) => o.orderCode === order.orderCode);
    const summary = {
      orderCode: order.orderCode,
      trackingToken: order.trackingToken || (prev && prev.trackingToken) || '',
      shopName: order.shop?.shopName || '',
      shopId: order.shopId || (prev && prev.shopId) || '',
      customerPhone: order.customerPhone || (prev && prev.customerPhone) || '',
      totalAmount: order.totalAmount,
      paymentMethod: order.paymentMethod,
      status: order.status,
      paymentStatus: order.paymentStatus,
      createdAt: order.createdAt
    };
    state.recentOrders = [
      summary,
      ...state.recentOrders.filter((o) => o.orderCode !== order.orderCode)
    ].slice(0, 12);
    saveJson(STORAGE_KEYS.RECENT_ORDERS, state.recentOrders);
    updateTrackedOrdersBadge();
  }

  function updateTrackedOrdersBadge() {
    const badge = document.getElementById('trackedOrdersBadge');
    if (!badge) return;
    if (state.recentOrders.length > 0) {
      badge.textContent = String(state.recentOrders.length);
      badge.classList.remove('hidden');
    } else {
      badge.classList.add('hidden');
    }
  }

  function openTrackingModal(orderCodeToLoad = '') {
    renderRecentOrdersChips();
    openModal('trackingModalBackdrop');

    const code = orderCodeToLoad || (state.recentOrders[0] ? state.recentOrders[0].orderCode : '');
    if (code) {
      document.getElementById('trackingCodeInput').value = code;
      lookupOrderByCode(code);
    }
  }

  function renderRecentOrdersChips() {
    const section = document.getElementById('recentOrdersSection');
    const chipsEl = document.getElementById('recentOrdersChips');
    if (!state.recentOrders.length) {
      section.classList.add('hidden');
      return;
    }
    section.classList.remove('hidden');
    chipsEl.innerHTML = state.recentOrders
      .map(
        (o) => `
          <button type="button" class="chip" data-track-code="${esc(o.orderCode)}">
            <strong>${esc(o.orderCode)}</strong> · ${formatVnd(o.totalAmount)} (${esc(STATUS_LABELS[o.status] || o.status)})
          </button>
        `
      )
      .join('');
  }

  function pendingNote(promo) {
    return promo.pending > 0
      ? `<div class="text-muted" style="font-size:12px;">⏳ ${promo.pending} điểm đang chờ: tích từ đơn đặt khi chưa xác minh SĐT nên chưa dùng được. Xác minh OTP trước khi đặt để điểm mới dùng được.</div>`
      : '';
  }

  const DISPUTE_TYPE_LABELS = { NOT_RECEIVED: 'Chưa nhận được hàng', WRONG_ITEM: 'Giao sai hàng', DAMAGED: 'Hàng hỏng / lỗi', OVERCHARGED: 'Thu sai tiền', PAYMENT: 'Vấn đề thanh toán', OTHER: 'Khác' };
  function disputeHtml(rec, canConfirm, canDispute, prefix) {
    const d = rec.dispute;
    const status = d
      ? d.status === 'OPEN'
        ? `<div class="alert alert-warn">⚠️ Khiếu nại đang chờ Admin xử lý: ${esc(DISPUTE_TYPE_LABELS[d.type] || d.type)} — ${esc(d.reason)}</div>`
        : `<div class="alert alert-success">⚖️ Khiếu nại đã xử lý: ${esc({ REFUNDED: 'Hoàn tiền ' + formatVnd(d.refundAmount || 0), RESOLVED: 'Đã giải quyết', REJECTED: 'Không chấp nhận' }[d.resolution] || d.resolution)} — ${esc(d.note || '')}</div>`
      : '';
    const btns = [];
    if (canConfirm && !rec.customerConfirmedAt) btns.push(`<button type="button" class="btn btn-sm btn-primary" id="${prefix}Received">✅ Tôi đã nhận hàng</button>`);
    if (rec.customerConfirmedAt) btns.push(`<span class="text-muted">✅ Bạn đã xác nhận nhận hàng ${esc(formatDateTime(rec.customerConfirmedAt))}</span>`);
    if (canDispute && !(d && d.status === 'OPEN')) btns.push(`<button type="button" class="btn btn-sm btn-outline text-danger" id="${prefix}Dispute">⚠️ Báo sự cố / khiếu nại</button>`);
    return status + (btns.length ? `<div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:8px 0;">${btns.join('')}</div>` : '');
  }
  function askDispute() {
    const keys = Object.keys(DISPUTE_TYPE_LABELS);
    const pick = window.prompt(`Loại sự cố (nhập số):\n${keys.map((k, i) => `${i + 1}. ${DISPUTE_TYPE_LABELS[k]}`).join('\n')}`, '1');
    if (pick === null) return null;
    const type = keys[Math.max(0, Math.min(keys.length - 1, Number(pick) - 1))] || 'OTHER';
    const reason = window.prompt('Mô tả ngắn sự cố (ít nhất 5 ký tự):', '');
    if (!reason) return null;
    return { type, reason };
  }
  window.SiriDispute = { html: disputeHtml, ask: askDispute };

  async function lookupOrderByCode(orderCode, opts = {}) {
    const clean = String(orderCode || '').trim();
    if (!clean) return;
    const box = document.getElementById('trackingResultContainer');
    if (!opts.silent) {
      box.innerHTML = `<div class="empty-state-compact">Đang tải thông tin đơn hàng <strong>${esc(clean)}</strong>...</div>`;
    }

    try {
      const recent = (state.recentOrders || []).find((o) => o.orderCode === clean);
      const reqHeaders = {};
      if (recent && recent.trackingToken) reqHeaders['x-tracking-token'] = recent.trackingToken;
      const qs = new URLSearchParams();
      if (state.customerProfile && state.customerProfile.phone) qs.set('phone', state.customerProfile.phone);
      const suffix = qs.toString() ? `?${qs.toString()}` : '';
      const res = await apiRequest(`/api/orders/${encodeURIComponent(clean)}${suffix}`, { headers: reqHeaders });
      const order = res.order || res;
      if (res.vietqr && !order.vietqr) order.vietqr = res.vietqr;
      state.trackedOrder = order;
      saveOrderToRecent(order);
      renderRecentOrdersChips();
      renderTrackedOrderDetail(order);
      if (recent && recent.trackingToken && !opts.silent) {
        startCustomerOrderPolling(order.orderCode, recent.trackingToken);
      }
    } catch (err) {
      if (!opts.silent) {
        box.innerHTML = `<div class="alert alert-error">${esc(err.message)}</div>`;
      }
    }
  }

  function renderTrackedOrderDetail(order) {
    const box = document.getElementById('trackingResultContainer');
    const stepDefs = [
      { key: 'PENDING', icon: '1', label: 'Đã đặt hàng' },
      { key: 'CONFIRMED', icon: '2', label: 'Shop xác nhận' },
      { key: 'SHIPPING', icon: '3', label: 'Đang giao hàng' },
      { key: 'COMPLETED', icon: '4', label: 'Hoàn tất' }
    ];
    const currentIdx = stepDefs.findIndex((s) => s.key === order.status);
    const historyMap = {};
    (order.statusHistory || []).forEach((h) => {
      if (h.status && !historyMap[h.status]) historyMap[h.status] = h.at;
    });

    const timelineHtml =
      order.status === 'CANCELLED'
        ? `<div class="order-cancelled-banner">❌ Đơn hàng này đã bị hủy.</div>`
        : `<div class="order-stepper">
            ${stepDefs
              .map((st, i) => {
                const cls = i < currentIdx ? 'done' : i === currentIdx ? 'active' : '';
                const t = historyMap[st.key] ? formatDateTime(historyMap[st.key]) : '';
                return `
                  <div class="order-step ${cls}">
                    <div class="order-step-dot">${i < currentIdx ? '✓' : st.icon}</div>
                    <div class="order-step-label">${esc(st.label)}</div>
                    ${t ? `<div class="order-step-time">${esc(t)}</div>` : ''}
                  </div>
                `;
              })
              .join('')}
          </div>`;

    const showQrSection =
      (order.paymentMethod === 'VIETQR_NOW' || order.paymentMethod === 'TRANSFER_ON_DELIVERY') &&
      order.status !== 'CANCELLED';

    box.innerHTML = `
      <div class="section-box" style="margin-bottom:0;">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
          <div>
            <strong style="font-size:16px;">Mã đơn: ${esc(order.orderCode)}</strong>
            <div class="text-muted">Đặt lúc: ${esc(formatDateTime(order.createdAt))} · Tự động cập nhật trạng thái kiểu Shopee</div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <span class="status-badge status-${esc(order.status)}">${esc(STATUS_LABELS[order.status] || order.status)}</span>
            <span class="status-badge pay-${esc(order.paymentStatus)}">${esc(PAYMENT_STATUS_LABELS[order.paymentStatus] || order.paymentStatus)}</span>
          </div>
        </div>

        ${timelineHtml}
        ${disputeHtml(order, ['SHIPPING', 'COMPLETED'].includes(order.status), ['CONFIRMED', 'SHIPPING', 'COMPLETED'].includes(order.status) || (order.status === 'CANCELLED' && order.paymentStatus === 'PAID') || (['PENDING', 'CANCELLED'].includes(order.status) && order.paymentMethod === 'VIETQR_NOW'), 'trackOrder')}

        <div class="bank-details-table">
          <div class="bank-detail-row">
            <span>Cửa hàng:</span>
            <span><strong>${esc(order.shop?.shopName || '')}</strong> ${renderContactButtonsHtml(order.shop)}</span>
          </div>
          <div class="bank-detail-row">
            <span>Giao tới:</span>
            <span>${esc(order.customerName)} · ${esc(order.customerAddress)} (${formatKm(order.distanceKm)})</span>
          </div>
          <div class="bank-detail-row">
            <span>Thanh toán:</span>
            <strong>${esc(PAYMENT_METHOD_LABELS[order.paymentMethod] || order.paymentMethod)}</strong>
          </div>
          <div class="bank-detail-row">
            <span>Phí giao hàng:</span>
            <strong>${order.shippingFee === 0 ? 'Miễn phí (0đ)' : formatVnd(order.shippingFee)}</strong>
          </div>
          <div class="bank-detail-row">
            <span>Tổng thanh toán:</span>
            <strong style="color:#ea580c;font-size:15px;">${formatVnd(order.totalAmount)}</strong>
          </div>
        </div>

        <div style="margin-bottom:12px;">
          ${(order.items || [])
            .map(
              (it) => `
                <div style="font-size:12.5px;padding:3px 0;">
                  <div style="display:flex;justify-content:space-between;">
                    <span>• ${esc(it.name)} × ${it.quantity} ${esc(it.unit)}</span>
                    <strong>${formatVnd(it.lineTotal)}</strong>
                  </div>
                  ${itemExtrasHtml(it)}
                </div>
              `
            )
            .join('')}
          ${promoSummaryHtml(order)}
          <div id="trackPrizeClaimBox"></div>
        </div>

        <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:${showQrSection ? '14px' : '0'};">
          <button type="button" class="btn btn-sm btn-primary" id="btnTrackDrawRoute">🗺️ Xem đường giao trên bản đồ</button>
          ${(state.recentOrders || []).some((o) => o.orderCode === order.orderCode && o.trackingToken) ? '<button type="button" class="btn btn-sm btn-primary" id="trackOrderReorder">🔁 Đặt lại đơn này</button>' : ''}
          <button type="button" class="btn btn-sm btn-outline" id="btnTrackRefresh">🔄 Cập nhật trạng thái mới nhất</button>
        </div>

        ${showQrSection ? buildVietQrBoxHtml(order, 'trackQr') : ''}
      </div>
    `;

    document.getElementById('btnTrackDrawRoute').addEventListener('click', () => {
      closeModal('trackingModalBackdrop');
      if (order.shop) {
        drawRouteOnMap(
          order.shop.lat,
          order.shop.lng,
          order.shop.shopName,
          order.customerLat,
          order.customerLng,
          order.customerName
        );
      }
    });

    document.getElementById('btnTrackRefresh').addEventListener('click', () => {
      lookupOrderByCode(order.orderCode);
    });
    const trackTok = ((state.recentOrders || []).find((o) => o.orderCode === order.orderCode) || {}).trackingToken;
    const orderAction = async (path, body) => {
      try {
        await apiRequest(`/api/orders/${encodeURIComponent(order.orderCode)}/${path}`, { method: 'POST', headers: { 'x-tracking-token': trackTok || '' }, body });
        showToast(path === 'dispute' ? 'Đã gửi khiếu nại, Admin sẽ liên hệ bạn.' : 'Cảm ơn bạn đã xác nhận nhận hàng!');
      } catch (err) {
        showToast(err.message, 'error');
      }
      lookupOrderByCode(order.orderCode, { silent: true });
    };
    const recvBtn = document.getElementById('trackOrderReceived');
    if (recvBtn) recvBtn.addEventListener('click', () => orderAction('confirm-received', {}));
    const dispBtn = document.getElementById('trackOrderDispute');
    if (dispBtn) dispBtn.addEventListener('click', () => {
      const d = askDispute();
      if (d) orderAction('dispute', d);
    });
    const reBtn = document.getElementById('trackOrderReorder');
    if (reBtn) reBtn.addEventListener('click', () => reorderFromOrder(order.orderCode, trackTok, reBtn));
    renderTrackPrizeClaims(order);
  }

  // "Đặt lại đơn này": fills the cart with what is still sold, at today's prices; the customer still confirms the order
  async function reorderFromOrder(orderCode, trackTok, btn) {
    if (btn) btn.disabled = true;
    try {
      const data = await apiRequest(`/api/orders/${encodeURIComponent(orderCode)}/reorder`, { headers: { 'x-tracking-token': trackTok || '' } });
      const ok = data.lines.filter((l) => l.quantity > 0);
      const notes = data.lines
        .map((l) => {
          if (l.status === 'REMOVED') return `✗ ${l.name}: shop không còn bán`;
          if (l.status === 'UNIT_REMOVED') return `✗ ${l.name}: không còn bán theo "${l.unit}"`;
          if (l.status === 'OUT_OF_STOCK') return `✗ ${l.name}: hết hàng`;
          const price = l.priceChanged ? `, giá ${formatVnd(l.oldUnitPrice)} → ${formatVnd(l.newUnitPrice)}/${l.unit}` : '';
          if (l.status === 'REDUCED') return `! ${l.name}: chỉ còn ${l.quantity}/${l.wantedQty} ${l.unit}${price}`;
          if (l.priceChanged) return `! ${l.name}: ${price.slice(2)}`;
          return '';
        })
        .filter(Boolean);
      if (!ok.length) {
        window.alert(`Không đặt lại được đơn ${orderCode}:\n${notes.join('\n')}`);
        return;
      }
      const other = state.cart.items.length && state.cart.shopId !== data.shop.id;
      const same = state.cart.items.length && state.cart.shopId === data.shop.id;
      const lead = notes.length ? `So với đơn cũ có thay đổi:\n${notes.join('\n')}\n\n` : '';
      const tail = other
        ? `Giỏ hàng đang có hàng của "${state.cart.shopSnapshot?.shopName || 'shop khác'}" sẽ bị thay bằng ${ok.length} mặt hàng này. Tiếp tục?`
        : same
          ? `Giỏ hàng hiện tại của shop này sẽ được thay bằng ${ok.length} mặt hàng của đơn cũ. Tiếp tục?`
          : `Đưa ${ok.length} mặt hàng vào giỏ để bạn xem lại trước khi đặt?`;
      if ((notes.length || other || same) && !window.confirm(lead + tail)) return;
      state.cart = { shopId: null, shopSnapshot: null, items: [] };
      for (const l of ok) {
        const product = (data.shop.products || []).find((x) => x.id === l.productId);
        if (!product || !addProductToCart(data.shop, product, l.quantity, l.unit, { silent: true, forceSwitchShop: true })) continue;
        const item = state.cart.items.find((it) => it.productId === l.productId && String(it.selectedUnit).toLowerCase() === String(l.unit).toLowerCase());
        if (item && l.note) item.note = l.note;
      }
      persistAndRefreshCartBadges();
      closeModal('trackingModalBackdrop');
      openCheckoutModal();
      showToast(`Đã đưa ${ok.length} mặt hàng của đơn ${orderCode} vào giỏ. Kiểm tra giá, phí giao rồi bấm đặt hàng.`);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  // --------------------------------------------------------------------------
  // Member Shop Portal ("Kênh Chủ Shop / Đăng ký Thành viên")
  // --------------------------------------------------------------------------
  function updateMerchantHeaderButton() {
    const btn = document.getElementById('btnOpenMerchant');
    const lbl = document.getElementById('merchantBtnLabel');
    if (state.merchantShop) {
      btn.classList.add('logged-in');
      lbl.textContent = `Shop: ${state.merchantShop.shopName.slice(0, 18)}${state.merchantShop.shopName.length > 18 ? '…' : ''}`;
    } else {
      btn.classList.remove('logged-in');
      lbl.textContent = 'Kênh Chủ Shop';
    }
  }

  function openMerchantPortal(preferredAuthTab = null) {
    if (state.merchantShop) {
      document.getElementById('merchantGuestView').classList.add('hidden');
      document.getElementById('merchantDashboardView').classList.remove('hidden');
      renderMerchantDashboard();
      loadMerchantOrders();
    } else {
      document.getElementById('merchantGuestView').classList.remove('hidden');
      document.getElementById('merchantDashboardView').classList.add('hidden');
      renderDemoCredentialButtons();
      updateShopDistanceBadge('regLat', 'regLng', 'regDistanceValidation');
      if (preferredAuthTab) {
        switchAuthTab(preferredAuthTab);
      }
    }
    openModal('merchantModalBackdrop');
  }

  function switchAuthTab(tabName) {
    document.querySelectorAll('[data-auth-tab]').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-auth-tab') === tabName);
    });
    document.getElementById('authTabLogin').classList.toggle('hidden', tabName !== 'login');
    document.getElementById('authTabRegister').classList.toggle('hidden', tabName !== 'register');
  }

  let errandsLoad = Promise.resolve();
  function switchDashTab(tabName) {
    document.querySelectorAll('[data-dash-tab]').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-dash-tab') === tabName);
    });
    document.getElementById('dashTabProducts').classList.toggle('hidden', tabName !== 'products');
    document.getElementById('dashTabOrders').classList.toggle('hidden', tabName !== 'orders');
    document.getElementById('dashTabProfile').classList.toggle('hidden', tabName !== 'profile');
    if (tabName === 'profile') {
      loadAlertStatus();
      loadWebpushStatus();
    }
    document.getElementById('dashTabPromo').classList.toggle('hidden', tabName !== 'promo');
    document.getElementById('dashTabErrands').classList.toggle('hidden', tabName !== 'errands');
    if (tabName === 'errands' && window.SiriV45) errandsLoad = window.SiriV45.loadShopErrands();

    if (tabName === 'orders') {
      loadMerchantOrders();
    }
    if (tabName === 'promo') {
      loadMerchantPromo();
    }
  }

  function renderDemoCredentialButtons() {
    const container = document.getElementById('demoShopButtons');
    const demoBox = container ? container.closest('.demo-credentials-box') : null;
    const demos = Array.isArray(state.config.demoShops) ? state.config.demoShops.slice(0, 4) : [];

    if (!demos.length) {
      if (container) container.innerHTML = '';
      if (demoBox) demoBox.classList.add('hidden');
      return;
    }

    if (demoBox) demoBox.classList.remove('hidden');
    container.innerHTML = demos
      .map(
        (d, i) => `
          <button
            type="button"
            class="btn ${i === 0 ? 'btn-primary' : 'btn-outline'} btn-block"
            style="justify-content:flex-start;text-align:left;"
            data-demo-login="${esc(d.phone)}"
            data-demo-pass=""
          >
            🔑 Chọn nhanh SĐT mẫu #${i + 1}: ${esc(d.shopName)} (${esc(d.phone)})
          </button>
        `
      )
      .join('');
  }

  function updateShopDistanceBadge(latInputId, lngInputId, badgeId) {
    const lat = Number(document.getElementById(latInputId).value);
    const lng = Number(document.getElementById(lngInputId).value);
    const badge = document.getElementById(badgeId);
    const maxKm = state.config.maxRadiusKm || 50;

    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      badge.className = 'distance-validation-badge invalid';
      badge.textContent = '✗ Tọa độ chưa hợp lệ. Hãy nhấn "Chấm chọn vị trí Shop trên bản đồ".';
      return false;
    }

    const dist = haversineKm(state.config.center.lat, state.config.center.lng, lat, lng);
    if (dist > maxKm) {
      badge.className = 'distance-validation-badge invalid';
      badge.textContent = `✗ Cách tâm Xã Thăng Điền ${formatKm(dist)} — Vượt quá bán kính cho phép (${maxKm}km)!`;
      return false;
    }

    badge.className = 'distance-validation-badge valid';
    badge.textContent = `✓ Cách tâm Xã Thăng Điền: ${formatKm(dist)} (Hợp lệ trong phạm vi ≤ ${maxKm}km)`;
    return true;
  }

  async function restoreMerchantSession(fromOtherTab) {
    if (!state.merchantToken) return;
    const token = state.merchantToken;
    try {
      const data = await apiRequest('/api/auth/me', { auth: true });
      if (state.merchantToken !== token) return;
      state.merchantShop = data.shop;
      // another tab already handled this browser's registration for the shop it signed in to
      if (!fromOtherTab) pushOwnerCheck(String(data.shop.id));
      updateMerchantHeaderButton();
    } catch (_) {
      if (state.merchantToken !== token) return;
      if (!fromOtherTab) pushOwnerCheck(null);
      clearAlertCodes();
      state.merchantToken = '';
      state.merchantShop = null;
      localStorage.removeItem(STORAGE_KEYS.MERCHANT_TOKEN);
      updateMerchantHeaderButton();
    }
  }

  async function handleMerchantLogin(ev) {
    ev.preventDefault();
    const errBox = document.getElementById('loginErrorBox');
    errBox.classList.add('hidden');

    const login = document.getElementById('loginIdentifier').value.trim();
    const password = document.getElementById('loginPassword').value;

    try {
      const data = await apiRequest('/api/auth/login', {
        method: 'POST',
        body: { login, password }
      });
      clearAlertCodes();
      clearMerchantPrivateView();
      state.merchantToken = data.token;
      state.merchantShop = data.shop;
      pushOwnerCheck(String(data.shop.id));
      localStorage.setItem(STORAGE_KEYS.MERCHANT_TOKEN, data.token);
      if (data.mustChangePassword) {
        window.alert('Mật khẩu của bạn quá ngắn. Vui lòng vào Hồ sơ cửa hàng để đổi mật khẩu mới (tối thiểu 10 ký tự).');
      }
      updateMerchantHeaderButton();

      document.getElementById('merchantGuestView').classList.add('hidden');
      document.getElementById('merchantDashboardView').classList.remove('hidden');
      renderMerchantDashboard();
      loadMerchantOrders();
      showToast(`Xin chào chủ shop "${data.shop.shopName}"!`);
      applyPendingMerchantLink();
    } catch (err) {
      errBox.textContent = err.message;
      errBox.classList.remove('hidden');
    }
  }

  async function handleMerchantRegister(ev) {
    ev.preventDefault();
    const errBox = document.getElementById('registerErrorBox');
    errBox.classList.add('hidden');

    if (!updateShopDistanceBadge('regLat', 'regLng', 'regDistanceValidation')) {
      errBox.textContent = `Vị trí cửa hàng phải nằm trong phạm vi ≤ ${state.config.maxRadiusKm}km tính từ tâm Xã Thăng Điền, TP. Đà Nẵng.`;
      errBox.classList.remove('hidden');
      return;
    }

    const bankBin = document.getElementById('regBankBin').value;
    const bankObj = state.config.banks.find((b) => b.bin === bankBin);

    const payload = {
      shopName: document.getElementById('regShopName').value.trim(),
      ownerName: document.getElementById('regOwnerName').value.trim(),
      category: document.getElementById('regCategory').value,
      phone: document.getElementById('regPhone').value.trim(),
      zaloPhone: document.getElementById('regZaloPhone')?.value.trim() || '',
      email: document.getElementById('regEmail').value.trim(),
      password: document.getElementById('regPassword').value,
      businessCode: document.getElementById('regBusinessCode').value.trim(),
      commune: document.getElementById('regCommune').value.trim(),
      openHours: document.getElementById('regOpenHours').value.trim(),
      address: document.getElementById('regAddress').value.trim(),
      landmark: document.getElementById('regLandmark')?.value.trim() || '',
      description: document.getElementById('regDescription').value.trim(),
      lat: Number(document.getElementById('regLat').value),
      lng: Number(document.getElementById('regLng').value),
      deliveryRadiusKm: Number(document.getElementById('regDeliveryRadius').value) || 15,
      shippingMode: document.getElementById('regShippingMode')?.value || 'PAID',
      shippingFee:
        document.getElementById('regShippingMode')?.value === 'FREE'
          ? 0
          : Number(document.getElementById('regShippingFee')?.value) || 0,
      baseShipFee: Number(document.getElementById('regBaseShipFee').value) || 10000,
      shipFeePerKm: Number(document.getElementById('regShipFeePerKm').value) || 3000,
      freeShipMinOrder: Number(document.getElementById('regFreeShipMin').value) || 300000,
      bankBin,
      bankShortName: bankObj ? bankObj.shortName : '',
      bankAccountNo: document.getElementById('regBankAccountNo').value.trim(),
      bankAccountName: document.getElementById('regBankAccountName').value.trim()
    };

    try {
      const data = await apiRequest('/api/auth/register', {
        method: 'POST',
        body: payload
      });

      clearAlertCodes();
      clearMerchantPrivateView();
      state.merchantToken = data.token;
      state.merchantShop = data.shop;
      pushOwnerCheck(String(data.shop.id));
      localStorage.setItem(STORAGE_KEYS.MERCHANT_TOKEN, data.token);
      updateMerchantHeaderButton();

      // Refresh public map pins immediately so new member shop is visible!
      await executeSearch({ fitMap: false });

      document.getElementById('merchantGuestView').classList.add('hidden');
      document.getElementById('merchantDashboardView').classList.remove('hidden');
      switchDashTab('products');
      renderMerchantDashboard();
      loadMerchantOrders();

      // Open Add Product form automatically for a brand-new registered shop
      openProductForm(null);
      showToast(`Đăng ký thành công! Cửa hàng "${data.shop.shopName}" đã được ghim lên bản đồ.`);
    } catch (err) {
      errBox.textContent = err.message;
      errBox.classList.remove('hidden');
    }
  }

  // the signed-in shop's orders, products, vouchers, errands and devices leave the page as soon as the session changes
  function clearMerchantPrivateView() {
    ['dashOrdersList', 'dashProductsList', 'dashVoucherList', 'dashErrandList', 'webpushDevices', 'webpushStatus'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.innerHTML = '';
    });
    ['dashOrderCount', 'dashProductCount'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.textContent = '0';
    });
  }

  function handleMerchantLogout() {
    releasePushOnLogout(state.merchantToken, state.merchantShop ? String(state.merchantShop.id) : '');
    clearMerchantPrivateView();
    stopShopNotifPolling();
    clearAlertCodes();
    webpushState = null;
    state.merchantToken = '';
    state.merchantShop = null;
    state.merchantOrders = [];
    localStorage.removeItem(STORAGE_KEYS.MERCHANT_TOKEN);
    updateMerchantHeaderButton();
    document.getElementById('merchantDashboardView').classList.add('hidden');
    document.getElementById('merchantGuestView').classList.remove('hidden');
    renderDemoCredentialButtons();
    showToast('Đã đăng xuất khỏi Kênh Chủ Shop.');
  }

  function renderMerchantDashboard() {
    const shop = state.merchantShop;
    if (!shop) return;
    startShopNotifPolling();

    const cat = getCategoryMeta(shop.category);
    const distCenter = haversineKm(state.config.center.lat, state.config.center.lng, shop.lat, shop.lng);

    document.getElementById('dashShopTitle').textContent = `${cat.icon} ${shop.shopName}`;
    const vStatus = shop.verificationStatus || 'approved';
    const pillEl = document.querySelector('.merchant-verified-pill');
    if (pillEl) {
      if (vStatus === 'pending') {
        pillEl.textContent = '⏳ Chờ Admin duyệt lên bản đồ';
        pillEl.style.background = '#fef3c7';
        pillEl.style.color = '#92400e';
      } else if (vStatus === 'suspended' || vStatus === 'rejected') {
        pillEl.textContent = vStatus === 'suspended' ? '⏸️ Đang tạm khóa' : '❌ Hồ sơ bị từ chối';
        pillEl.style.background = '#fee2e2';
        pillEl.style.color = '#991b1b';
      } else {
        pillEl.textContent = '✓ Thành viên đã duyệt';
        pillEl.style.background = '';
        pillEl.style.color = '';
      }
    }
    document.getElementById('dashShopMeta').textContent = `${shop.address}${shop.landmark ? ` (${shop.landmark})` : ''} · Tọa độ: ${Number(shop.lat).toFixed(5)}, ${Number(shop.lng).toFixed(5)} (Cách Xã Thăng Điền ${formatKm(distCenter)}) · VietQR: ${shop.bankShortName} ${shop.bankAccountNo}`;

    const products = Array.isArray(shop.products) ? shop.products : [];
    document.getElementById('dashProductCount').textContent = String(products.length);

    renderMerchantInventoryTable(products);
    populateMerchantProfileForm(shop);
    if (typeof window.__vpRenderCustomCats === 'function') window.__vpRenderCustomCats();
  }

  // --- Merchant Inventory Catalog CRUD ---
  function renderMerchantInventoryTable(products) {
    const wrap = document.getElementById('dashProductsList');
    if (!products.length) {
      wrap.innerHTML = `
        <div class="empty-state-compact" style="margin:12px;">
          Cửa hàng của bạn chưa khai kê mặt hàng nào. Hãy nhấn <strong>"+ Khai kê mặt hàng mới"</strong> để người dân trong bán kính 30km tìm thấy ngay trên bản đồ!
        </div>
      `;
      return;
    }

    wrap.innerHTML = `
      <table class="inventory-table">
        <thead>
          <tr>
            <th>Mã / Tên mặt hàng</th>
            <th>Đơn vị tính</th>
            <th>Giá bán lẻ / Giá sỉ</th>
            <th>Tồn kho</th>
            <th>Từ khóa tìm kiếm</th>
            <th style="text-align:right;">Thao tác</th>
          </tr>
        </thead>
        <tbody>
          ${products
            .map((p) => {
              const inStock = p.inStock !== false && Number(p.stockQty) > 0;
              const unitList = Array.isArray(p.unitOptions)
                ? p.unitOptions.map((u) => `${u.unit} (${formatVnd(u.price)})`).join(', ')
                : p.unit;
              return `
                <tr>
                  <td>
                    <strong>${esc(p.name)}</strong>
                    <div class="text-muted">SKU: ${esc(p.sku || '—')}${p.brand ? ` · Hãng: ${esc(p.brand)}` : ''}${p.spec ? ` · ${esc(p.spec)}` : ''}</div>
                  </td>
                  <td>
                    <strong>${esc(p.unit)}</strong>
                    <div class="text-muted" style="font-size:11.5px;">${esc(unitList)}</div>
                  </td>
                  <td>
                    <strong style="color:#c2410c;">${formatVnd(p.price)}</strong>
                    ${
                      p.wholesalePrice
                        ? `<div class="text-muted">Sỉ ≥ ${p.wholesaleMinQty || 5}: <strong>${formatVnd(p.wholesalePrice)}</strong></div>`
                        : ''
                    }
                  </td>
                  <td>
                    <button type="button" class="stock-tag ${inStock ? 'in-stock' : 'out-stock'}" data-toggle-stock="${esc(p.id)}" title="Bấm để bật/tắt còn hàng 1 chạm" style="cursor:pointer;border:none;">
                      ${inStock ? `✓ Còn ${p.stockQty}` : '✕ Hết hàng'}
                    </button>
                  </td>
                  <td style="max-width:210px;font-size:12px;color:#475569;">${esc(p.keywords || '')}</td>
                  <td style="text-align:right;white-space:nowrap;">
                    <button type="button" class="btn btn-xs btn-outline" data-edit-prod="${esc(p.id)}">Sửa</button>
                    <button type="button" class="btn btn-xs btn-secondary text-danger" data-del-prod="${esc(p.id)}">Xóa</button>
                  </td>
                </tr>
              `;
            })
            .join('')}
        </tbody>
      </table>
    `;
  }

  function openProductForm(product = null) {
    const form = document.getElementById('productCrudForm');
    const heading = document.getElementById('productFormHeading');
    document.getElementById('productFormError').classList.add('hidden');
    form.classList.remove('hidden');

    if (product) {
      heading.textContent = `Chỉnh sửa mặt hàng: ${product.name}`;
      document.getElementById('prodIdInput').value = product.id;
      document.getElementById('prodName').value = product.name || '';
      document.getElementById('prodSku').value = product.sku || '';
      document.getElementById('prodBrand').value = product.brand || '';
      document.getElementById('prodCategory').value = product.category || state.merchantShop?.category || '';
      document.getElementById('prodUnit').value = product.unit || '';
      document.getElementById('prodUnitOptions').value = Array.isArray(product.unitOptions)
        ? product.unitOptions.map((u) => `${u.unit}:${u.price}`).join(', ')
        : '';
      document.getElementById('prodPrice').value = product.price ?? '';
      document.getElementById('prodWholesalePrice').value = product.wholesalePrice ?? '';
      document.getElementById('prodWholesaleMinQty').value = product.wholesaleMinQty ?? '';
      document.getElementById('prodStockQty').value = product.stockQty ?? '';
      document.getElementById('prodStockQty').dataset.stockVersion = String(Number(product.stockVersion) || 0);
      document.getElementById('prodStockQty').dataset.updatedAt = product.updatedAt || '';
      document.getElementById('prodKeywords').value = product.keywords || '';
      document.getElementById('prodSpec').value = product.spec || '';
      document.getElementById('prodDeliveryNote').value = product.deliveryNote || '';
      if (document.getElementById('prodWarrantyMonths')) {
        document.getElementById('prodWarrantyMonths').value = Number(product.warrantyMonths) || 0;
        document.getElementById('prodWarrantyTerms').value = product.warrantyTerms || '';
        document.getElementById('prodReturnPolicyType').value = product.returnPolicyType || 'NONE';
        document.getElementById('prodReturnDays').value = Number(product.returnDays) || 0;
        document.getElementById('prodReturnPolicyText').value = product.returnPolicyText || '';
      }
      document.getElementById('prodInStock').checked = product.inStock !== false;
    } else {
      heading.textContent = 'Thêm mặt hàng mới vào Bảng khai kê';
      form.reset();
      document.getElementById('prodIdInput').value = '';
      document.getElementById('prodCategory').value = state.merchantShop?.category || 'tap_hoa';
      document.getElementById('prodStockQty').value = '';
      document.getElementById('prodInStock').checked = true;
    }
    document.getElementById('prodName').focus();
    const pp = product && product.prizePolicy && product.prizePolicy.hasPrize ? product.prizePolicy : null;
    document.getElementById('prodHasPrize').checked = Boolean(pp);
    document.getElementById('prodPrizeFields').classList.toggle('hidden', !pp);
    document.getElementById('prodPrizeProgram').value = pp ? pp.programName || '' : '';
    document.getElementById('prodPrizeDesc').value = pp ? pp.prizeDescription || '' : '';
    document.getElementById('prodPrizeCondition').value = pp ? pp.conditionNote || '' : '';
    document.getElementById('prodPrizeValidUntil').value = pp && pp.validUntil ? toVnDateInput(pp.validUntil).slice(0, 10) : '';
  }

  async function handleSaveProduct(ev) {
    ev.preventDefault();
    const errBox = document.getElementById('productFormError');
    errBox.classList.add('hidden');

    const prodId = document.getElementById('prodIdInput').value.trim();
    const payload = {
      name: document.getElementById('prodName').value.trim(),
      sku: document.getElementById('prodSku').value.trim(),
      brand: document.getElementById('prodBrand').value.trim(),
      category: document.getElementById('prodCategory').value.trim(),
      unit: document.getElementById('prodUnit').value.trim(),
      unitOptions: document.getElementById('prodUnitOptions').value.trim(),
      price: Number(document.getElementById('prodPrice').value),
      wholesalePrice: document.getElementById('prodWholesalePrice').value.trim()
        ? Number(document.getElementById('prodWholesalePrice').value)
        : null,
      wholesaleMinQty: document.getElementById('prodWholesaleMinQty').value.trim()
        ? Number(document.getElementById('prodWholesaleMinQty').value)
        : null,
      stockQty: document.getElementById('prodStockQty').value.trim(),
      keywords: document.getElementById('prodKeywords').value.trim(),
      spec: document.getElementById('prodSpec').value.trim(),
      deliveryNote: document.getElementById('prodDeliveryNote').value.trim(),
      warrantyMonths: Number(document.getElementById('prodWarrantyMonths')?.value) || 0,
      warrantyTerms: document.getElementById('prodWarrantyTerms')?.value.trim() || '',
      returnPolicyType: document.getElementById('prodReturnPolicyType')?.value || 'NONE',
      returnDays: Number(document.getElementById('prodReturnDays')?.value) || 0,
      returnPolicyText: document.getElementById('prodReturnPolicyText')?.value.trim() || '',
      prizePolicy: document.getElementById('prodHasPrize').checked
        ? {
            hasPrize: true,
            programName: document.getElementById('prodPrizeProgram').value.trim(),
            prizeDescription: document.getElementById('prodPrizeDesc').value.trim(),
            conditionNote: document.getElementById('prodPrizeCondition').value.trim(),
            validUntil: document.getElementById('prodPrizeValidUntil').value
          }
        : { hasPrize: false },
      inStock: document.getElementById('prodInStock').checked
    };
    if (prodId) {
      payload.expectedStockVersion = Number(document.getElementById('prodStockQty').dataset.stockVersion) || 0;
      payload.expectedUpdatedAt = document.getElementById('prodStockQty').dataset.updatedAt || null;
    }

    try {
      const res = prodId
        ? await apiRequest(`/api/shops/me/products/${encodeURIComponent(prodId)}`, {
            method: 'PUT',
            auth: true,
            body: payload
          })
        : await apiRequest('/api/shops/me/products', {
            method: 'POST',
            auth: true,
            body: payload
          });

      if (res.shop) {
        state.merchantShop = res.shop;
      } else {
        const me = await apiRequest('/api/auth/me', { auth: true });
        state.merchantShop = me.shop;
      }

      document.getElementById('productCrudForm').classList.add('hidden');
      renderMerchantDashboard();
      await executeSearch({ fitMap: false });
      showToast(prodId ? 'Đã cập nhật mặt hàng thành công!' : 'Đã thêm mặt hàng mới lên bản đồ!');
    } catch (err) {
      const now = err.payload && err.payload.code === 'STOCK_CONFLICT' && err.payload.product;
      if (now) {
        // nothing was saved: show the real stock and let the shop decide again
        document.getElementById('prodStockQty').value = now.stockQty;
        document.getElementById('prodStockQty').dataset.stockVersion = String(now.stockVersion);
        document.getElementById('prodInStock').checked = now.inStock;
        apiRequest('/api/auth/me', { auth: true }).then((me) => { state.merchantShop = me.shop; renderMerchantDashboard(); }).catch(() => {});
      }
      errBox.textContent = err.message;
      errBox.classList.remove('hidden');
    }
  }

  async function handleDeleteProduct(productId) {
    const prod = (state.merchantShop?.products || []).find((p) => p.id === productId);
    if (!window.confirm(`Bạn có chắc muốn xóa mặt hàng "${prod ? prod.name : productId}" khỏi bảng khai kê?`)) {
      return;
    }

    try {
      const res = await apiRequest(`/api/shops/me/products/${encodeURIComponent(productId)}`, {
        method: 'DELETE',
        auth: true
      });
      if (res.shop) {
        state.merchantShop = res.shop;
      } else {
        const me = await apiRequest('/api/auth/me', { auth: true });
        state.merchantShop = me.shop;
      }
      renderMerchantDashboard();
      await executeSearch({ fitMap: false });
      showToast('Đã xóa mặt hàng khỏi bảng khai kê.');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  // --- Merchant Orders & Delivery Management ---
  async function loadMerchantOrders() {
    if (!state.merchantToken) return;
    try {
      const res = await apiRequest('/api/shops/me/orders', { auth: true });
      state.merchantOrders = Array.isArray(res.orders) ? res.orders : [];
      document.getElementById('dashOrderCount').textContent = String(state.merchantOrders.length);
      renderMerchantOrdersList();
    } catch (err) {
      if (err.sessionChanged) return;
      document.getElementById('dashOrdersList').innerHTML = `<div class="alert alert-error">${esc(err.message)}</div>`;
    }
  }

  function renderMerchantOrdersList() {
    const container = document.getElementById('dashOrdersList');
    const filter = state.merchantOrderFilter;
    const list =
      filter === 'ALL'
        ? state.merchantOrders
        : state.merchantOrders.filter((o) => o.status === filter);

    if (!list.length) {
      container.innerHTML = `<div class="empty-state-compact">Chưa có đơn hàng nào ở mục này.</div>`;
      return;
    }

    container.innerHTML = list
      .map((order) => {
        const actionBtns = [];
        if (order.status === 'PENDING') {
          actionBtns.push(
            `<button type="button" class="btn btn-sm btn-primary" data-order-id="${esc(order.id)}" data-next-status="CONFIRMED">✓ Xác nhận đơn</button>`
          );
          actionBtns.push(
            `<button type="button" class="btn btn-sm btn-secondary text-danger" data-order-id="${esc(order.id)}" data-next-status="CANCELLED">Hủy đơn</button>`
          );
        } else if (order.status === 'CONFIRMED') {
          actionBtns.push(
            `<button type="button" class="btn btn-sm btn-accent" data-order-id="${esc(order.id)}" data-next-status="SHIPPING">🚚 Bắt đầu giao hàng</button>`
          );
        } else if (order.status === 'SHIPPING') {
          actionBtns.push(
            `<button type="button" class="btn btn-sm btn-primary" data-order-id="${esc(order.id)}" data-next-status="COMPLETED">🏁 Hoàn tất giao hàng</button>`
          );
        }

        if (order.dispute && order.dispute.status === 'OPEN') {
          actionBtns.unshift(`<span class="badge-warn">⚠️ Khách khiếu nại: ${esc(order.dispute.reason)} — chờ Admin xử lý</span>`);
        }
        if (order.paymentStatus !== 'PAID' && order.status !== 'CANCELLED') {
          actionBtns.push(
            `<button type="button" class="btn btn-sm btn-outline" data-order-id="${esc(order.id)}" data-next-pay="PAID">
              💰 Xác nhận đã thu tiền / Nhận CK
            </button>`
          );
        }

        actionBtns.push(
          `<button type="button" class="btn btn-sm btn-outline" data-merchant-route="${esc(order.id)}">
            🗺️ Xem đường giao trên bản đồ
          </button>`
        );

        return `
          <div class="merchant-order-card" data-order-code="${esc(order.orderCode)}">
            <div class="merchant-order-header">
              <div>
                <strong style="font-size:15px;">Mã đơn: ${esc(order.orderCode)}</strong>
                <span class="text-muted" style="margin-left:8px;">${esc(formatDateTime(order.createdAt))}</span>
              </div>
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                <span class="status-badge status-${esc(order.status)}">${esc(STATUS_LABELS[order.status] || order.status)}</span>
                <span class="status-badge pay-${esc(order.paymentStatus)}">${esc(PAYMENT_STATUS_LABELS[order.paymentStatus] || order.paymentStatus)}</span>
              </div>
            </div>

            <div class="shop-detail-grid" style="margin:10px 0;">
              <div><strong>👤 Khách hàng:</strong> ${esc(order.customerName)} · <a href="tel:${esc(order.customerPhone)}"><strong>${esc(order.customerPhone)}</strong></a></div>
              <div><strong>💳 Thanh toán:</strong> ${esc(PAYMENT_METHOD_LABELS[order.paymentMethod] || order.paymentMethod)}</div>
              <div><strong>📍 Địa chỉ nhận:</strong> ${esc(order.customerAddress)} (Cách shop <strong>${formatKm(order.distanceKm)}</strong>)</div>
              <div><strong>💵 Tổng thu:</strong> <strong style="color:#c2410c;font-size:15px;">${formatVnd(order.totalAmount)}</strong> (Hàng: ${formatVnd(order.subtotal)} + Ship: ${formatVnd(order.shippingFee)}${order.voucherDiscount || order.pointsDiscount ? ` − Giảm: ${formatVnd((order.voucherDiscount || 0) + (order.pointsDiscount || 0))}` : ''})</div>
            </div>

            ${order.note ? `<div class="text-muted mb-3">📝 Ghi chú khách: <em>${esc(order.note)}</em></div>` : ''}

            <div style="background:#f8fafc;border-radius:8px;padding:8px 10px;margin-bottom:10px;font-size:12.5px;">
              ${(order.items || [])
                .map(
                  (it) =>
                    `<div style="padding:2px 0;">
                      <div style="display:flex;justify-content:space-between;">
                        <span>• ${esc(it.name)} × <strong>${it.quantity} ${esc(it.unit)}</strong></span>
                        <strong>${formatVnd(it.lineTotal)}</strong>
                      </div>
                      ${itemExtrasHtml(it)}
                    </div>`
                )
                .join('')}
              ${promoSummaryHtml(order)}
            </div>

            <div style="display:flex;flex-wrap:wrap;gap:8px;">
              ${actionBtns.join('')}
            </div>
          </div>
        `;
      })
      .join('');
  }

  // transfer orders: the shop types each transfer seen on its own bank statement
  function collectBankReceipts(total) {
    const receipts = [];
    let sum = 0;
    while (receipts.length < 5) {
      const amount = Number(window.prompt(`Giao dịch ${receipts.length + 1}: số tiền trên sao kê ngân hàng (đ). Đơn ${Number(total).toLocaleString('vi-VN')}đ, đã nhập ${sum.toLocaleString('vi-VN')}đ:`, String(Math.max(0, total - sum))));
      if (!amount) return null;
      const paymentRef = window.prompt('Mã giao dịch ngân hàng (chữ A-Z, số, . _ / -):', '');
      if (!paymentRef) return null;
      receipts.push({ amount, paymentRef });
      sum += amount;
      if (sum >= total || !window.confirm('Chưa đủ tiền đơn. Khách chuyển thêm giao dịch khác?')) break;
    }
    return receipts;
  }

  async function updateMerchantOrderStatus(orderId, patchBody) {
    try {
      await apiRequest(`/api/orders/${encodeURIComponent(orderId)}/status`, {
        method: 'PATCH',
        auth: true,
        body: patchBody
      });
      await loadMerchantOrders();
      showToast('Đã cập nhật trạng thái đơn hàng!');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  // --- Merchant Profile & Map Pin Update ---
  // --- Order alerts over a chat app: Telegram (V4.8.2), Zalo (V4.8.5) ---
  // the one-time code belongs to the shop that asked for it: it leaves the screen on sign-out, on sign-in
  // as another shop, and once the link is made
  const ALERT_APPS = [
    { name: 'telegram', id: 'Telegram', label: 'Telegram' },
    { name: 'zalo', id: 'Zalo', label: 'Zalo' }
  ];
  const alertCodeTimers = {};
  const alertLinked = {};
  function clearAlertCode(app) {
    const codeBox = document.getElementById(app.name + 'CodeBox');
    if (!codeBox) return;
    codeBox.textContent = '';
    codeBox.classList.add('hidden');
    codeBox.dataset.shopId = '';
    clearInterval(alertCodeTimers[app.name]);
    alertCodeTimers[app.name] = null;
  }
  const clearAlertCodes = () => ALERT_APPS.forEach(clearAlertCode);

  function renderAlertStatus(app, t) {
    const L = app.label;
    const box = document.getElementById(app.name + 'Status');
    const show = (id, on) => document.getElementById(id).classList.toggle('hidden', !on);
    const codeBox = document.getElementById(app.name + 'CodeBox');
    // a linked shop may ask for a code to move to another chat: the code stays until it is used or expires
    if (!t.available || !t.codePending || codeBox.dataset.shopId !== String((state.merchantShop && state.merchantShop.id) || '')) clearAlertCode(app);
    show(`btn${app.id}Code`, t.available);
    show(`btn${app.id}Test`, t.linked);
    show(`btn${app.id}Unlink`, t.linked);
    document.getElementById(`btn${app.id}Code`).textContent = t.linked ? `🔗 Liên kết sang ${L} khác` : '🔗 Lấy mã liên kết';
    if (!t.available) {
      box.textContent = `Hệ thống chưa bật thông báo ${L} cho cửa hàng này. Bạn vẫn nhận thông báo đơn mới trong Kênh Chủ Shop.`;
    } else if (t.linked) {
      box.textContent = `✅ Đã liên kết${t.linkedAt ? ' từ ' + new Date(t.linkedAt).toLocaleString('vi-VN') : ''}. Có đơn mới, bạn sẽ nhận tin nhắn ${L} gồm mã đơn, tổng tiền và hình thức thanh toán.${t.failed ? ` Có ${t.failed} tin không gửi được.` : ''}`;
    } else {
      const why = {
        BLOCKED: `⚠️ Liên kết đã tắt vì bot bị chặn trên ${L}. `,
        PASSWORD: '⚠️ Liên kết đã tắt vì mật khẩu cửa hàng vừa được đổi. ',
        RELINK: '⚠️ Liên kết cũ đã hết hiệu lực, vui lòng liên kết lại. ',
        ADMIN: `⚠️ Ban quản trị đã tắt liên kết ${L} của cửa hàng. `,
        SUSPENDED: '⚠️ Liên kết đã tắt khi cửa hàng bị tạm ngưng. '
      };
      box.textContent = (why[t.unlinkedReason] || '') + `Chưa liên kết. Liên kết để nhận tin nhắn ${L} ngay khi có đơn mới, không cần mở sẵn trang web.`;
    }
    alertLinked[app.name] = !!t.linked;
    renderAlertMode();
  }

  // which app comes first: only asked when the shop is linked on both
  let alertModeShown = '';
  function renderAlertMode() {
    const box = document.getElementById('alertModeBox');
    if (!box) return;
    const both = ALERT_APPS.every((x) => alertLinked[x.name]);
    box.classList.toggle('hidden', !both);
    const token = state.merchantToken;
    if (!both || !token || alertModeShown === token) return;
    alertModeShown = token;
    apiRequest('/api/shops/me/alerts', { auth: true })
      .then((r) => {
        if (state.merchantToken === token) document.getElementById('alertMode').value = r.mode;
      })
      .catch(() => {
        alertModeShown = '';
      });
  }

  async function loadAlertStatus() {
    if (!document.getElementById('telegramStatus')) return;
    if (!state.merchantToken) return clearAlertCodes();
    const token = state.merchantToken;
    await Promise.all(
      ALERT_APPS.map(async (app) => {
        try {
          const t = await apiRequest('/api/shops/me/' + app.name, { auth: true });
          if (state.merchantToken !== token) return; // signed out or switched shop while waiting
          renderAlertStatus(app, t);
        } catch (err) {
          if (state.merchantToken !== token) return;
          document.getElementById(app.name + 'Status').textContent = `Không tải được trạng thái ${app.label}: ` + err.message;
        }
      })
    );
  }

  function bindAlertBox(app) {
    const L = app.label;
    const api = '/api/shops/me/' + app.name;
    const codeBox = document.getElementById(app.name + 'CodeBox');
    if (!codeBox) return;
    document.getElementById(`btn${app.id}Reload`).addEventListener('click', loadAlertStatus);
    document.getElementById(`btn${app.id}Code`).addEventListener('click', async () => {
      const token = state.merchantToken;
      const btn = document.getElementById(`btn${app.id}Code`);
      if (btn.disabled) return;
      // one request at a time: a second code would cancel the first while it is still on screen
      btn.disabled = true;
      try {
        const r = await apiRequest(api + '/link-code', { method: 'POST', auth: true });
        // answered after sign-out or for the previous shop: not shown, and whatever the current shop has on screen stays
        if (!token || state.merchantToken !== token) return;
        codeBox.dataset.shopId = String((state.merchantShop && state.merchantShop.id) || '');
        // while the code is on screen, look every 5 seconds whether the link was made (the code lives 10 minutes)
        clearInterval(alertCodeTimers[app.name]);
        const started = Date.now();
        alertCodeTimers[app.name] = setInterval(() => {
          if (Date.now() - started > 10 * 60 * 1000 || state.merchantToken !== token) return clearAlertCode(app);
          loadAlertStatus();
        }, 5000);
        codeBox.classList.remove('hidden');
        codeBox.textContent = '';
        const line = (text) => {
          const d = document.createElement('div');
          d.textContent = text;
          codeBox.appendChild(d);
          return d;
        };
        if (app.name === 'telegram') line(`1. Mở Telegram, tìm ${r.botUsername ? '@' + r.botUsername : 'bot của hệ thống'} và bấm Start.`);
        else line(`1. Mở Zalo và mở cuộc trò chuyện với bot của hệ thống${r.botUsername ? ' (tên bot: ' + r.botUsername + ')' : ''}. Kiểm tra đúng tên bot trước khi gửi mã.`);
        const strong = document.createElement('strong');
        strong.textContent = ' ' + r.code;
        strong.style.cssText = 'font-size:18px;letter-spacing:2px;';
        line('2. Gửi mã này vào cuộc trò chuyện với bot:').appendChild(strong);
        line('Mã dùng được một lần, hết hạn sau 10 phút. Gửi xong bấm "Kiểm tra lại".');
        const link = String(r.botLink || (app.name === 'telegram' && /^\w{3,64}$/.test(String(r.botUsername || '')) ? 'https://t.me/' + r.botUsername : ''));
        if (/^https:\/\/(t\.me|zalo\.me)\//.test(link)) {
          const a = document.createElement('a');
          a.href = app.name === 'telegram' ? `${link}?start=${encodeURIComponent(r.code)}` : link;
          a.target = '_blank';
          a.rel = 'noopener';
          a.textContent = app.name === 'telegram' ? 'Hoặc bấm vào đây để mở Telegram và liên kết luôn' : 'Bấm vào đây để mở bot trên Zalo';
          codeBox.appendChild(a);
        }
      } catch (err) {
        if (state.merchantToken === token) showToast(err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    });
    document.getElementById(`btn${app.id}Test`).addEventListener('click', async () => {
      try {
        await apiRequest(api + '/test', { method: 'POST', auth: true });
        showToast(`Đã đưa tin thử vào hàng chờ gửi. Tin thường tới ${L} của bạn trong vài giây.`, 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
    document.getElementById(`btn${app.id}Unlink`).addEventListener('click', async () => {
      if (!window.confirm(`Hủy liên kết ${L}? Bạn sẽ không còn nhận tin nhắn ${L} khi có đơn mới.`)) return;
      const token = state.merchantToken;
      try {
        const t = await apiRequest(api, { method: 'DELETE', auth: true });
        clearAlertCode(app);
        if (state.merchantToken === token) renderAlertStatus(app, t);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  }

  function bindAlertBoxes() {
    ALERT_APPS.forEach(bindAlertBox);
    bindWebpushBox();
    const sel = document.getElementById('alertMode');
    if (!sel) return;
    sel.addEventListener('change', async () => {
      const token = state.merchantToken;
      try {
        const r = await apiRequest('/api/shops/me/alerts', { method: 'PUT', auth: true, body: { mode: sel.value } });
        if (state.merchantToken === token) showToast('Đã lưu cách nhận thông báo đơn mới.', 'success');
        if (state.merchantToken === token) sel.value = r.mode;
      } catch (err) {
        alertModeShown = '';
        showToast(err.message, 'error');
        renderAlertMode();
      }
    });
  }

  // --- Order alerts on this phone or computer: Web Push (V4.9.2) ---
  // one browser belongs to one shop: signing out or signing in as another shop ends this browser's registration
  const PUSH_OWNER_KEY = 'vp_push_owner_v1';
  const pushOwner = () => {
    try {
      return JSON.parse(localStorage.getItem(PUSH_OWNER_KEY) || 'null') || null;
    } catch (_) {
      return null;
    }
  };
  // the service worker reads the device id from IndexedDB: an alert written for another registration shows no details
  // a write that has not finished within 1.5 s is aborted, so it can never land after a newer one
  function idbDevice(id) {
    return new Promise((resolve) => {
      let tx = null;
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        try {
          if (tx) tx.abort();
        } catch (_) {}
        finish();
      }, 1500);
      try {
        const r = indexedDB.open('siri-push', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('kv');
        r.onerror = r.onblocked = finish;
        r.onsuccess = () => {
          const db = r.result;
          if (done) return db.close();
          try {
            tx = db.transaction('kv', 'readwrite');
            if (id) tx.objectStore('kv').put(id, 'device');
            else tx.objectStore('kv').delete('device');
            tx.oncomplete = tx.onerror = tx.onabort = () => {
              db.close();
              finish();
            };
          } catch (_) {
            db.close();
            finish();
          }
        };
      } catch (_) {
        finish();
      }
    });
  }
  let idbChain = Promise.resolve();
  function setPushOwner(o) {
    if (o) localStorage.setItem(PUSH_OWNER_KEY, JSON.stringify(o));
    else localStorage.removeItem(PUSH_OWNER_KEY);
    if (typeof indexedDB === 'undefined') return Promise.resolve();
    // writes run strictly in order and the step waits for its own write (done or aborted) before giving up the lock
    const write = idbChain.then(() => idbDevice(o ? o.deviceId : null));
    idbChain = write.catch(() => {});
    return idbChain;
  }
  // turning on, turning off, signing out and switching shop run one after another: an older step never undoes a newer one
  // other tabs of this browser too: they share one push address, so the steps also take a browser-wide lock
  let pushChain = Promise.resolve();
  function pushSerial(fn) {
    const locks = window.isSecureContext && navigator.locks && navigator.locks.request ? navigator.locks : null;
    const step = () => (locks ? locks.request('siri-push', () => fn()) : fn());
    const run = pushChain.then(step);
    pushChain = run.catch(() => {});
    return run;
  }
  function pushEnv() {
    const ua = navigator.userAgent || '';
    const ios = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const standalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
    return {
      ios,
      standalone,
      inApp: /Zalo/i.test(ua) ? 'Zalo' : /FBAN|FBAV|FB_IAB|FBIOS|Messenger/i.test(ua) ? 'Facebook' : /Instagram|TikTok|Line\//i.test(ua) ? 'ứng dụng này' : '',
      secure: window.isSecureContext === true,
      supported: 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window,
      permission: 'Notification' in window ? Notification.permission : 'default'
    };
  }
  async function browserPushSub() {
    if (!('serviceWorker' in navigator)) return null;
    try {
      const reg = await navigator.serviceWorker.getRegistration('/');
      return reg && reg.pushManager ? await reg.pushManager.getSubscription() : null;
    } catch (_) {
      return null;
    }
  }
  // a browser address that could not be dropped is never reused: turning on makes a new one (see enableWebpush)
  async function dropBrowserPush() {
    const sub = await browserPushSub();
    await setPushOwner(null);
    webpushHasSub = false;
    if (sub) {
      try {
        await sub.unsubscribe();
      } catch (_) {}
    }
    // alerts already on screen may hold the old shop's order details: they go too
    try {
      const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration('/') : null;
      if (reg && reg.getNotifications) (await reg.getNotifications()).forEach((n) => n.close());
    } catch (_) {}
  }
  // signing out: the server forgets this browser (with the token being signed out) and the browser drops its address,
  // so even an alert already accepted by the push service cannot reach the next person; offline, the address still dies
  function releasePushOnLogout(token, shopId) {
    return pushSerial(() => releasePush(token, shopId));
  }
  async function releasePush(token, shopId) {
    const sub = await browserPushSub();
    const owner = pushOwner();
    if (!sub && !owner) return;
    // by the time this step got its turn, another tab may have given this browser to another shop: leave that one alone
    if (owner && shopId && owner.shopId !== shopId) return;
    const endpoint = sub && sub.endpoint;
    // stop alerts in this browser first; the server copy is removed after, even if the network is slow
    await dropBrowserPush();
    if (endpoint && token) await removeOnServer(token, endpoint);
  }
  // with the token of the session that registered it; a slow network never holds the next step for more than 4 s
  async function removeOnServer(token, endpoint) {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const t = ctrl && setTimeout(() => ctrl.abort(), 4000);
    try {
      await fetch('/api/shops/me/webpush/remove', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ endpoint }),
        keepalive: true,
        signal: ctrl ? ctrl.signal : undefined
      });
    } catch (_) {
    } finally {
      if (t) clearTimeout(t);
    }
  }
  // signed in as another shop on this browser (or the session ended): the old shop's alerts stop here
  function pushOwnerCheck(shopId) {
    const o = pushOwner();
    if (!o || o.shopId === shopId) return;
    // checked again once it is this step's turn: still this tab's shop, and the browser still someone else's
    pushSerial(() => {
      const cur = state.merchantShop ? String(state.merchantShop.id) : null;
      const now = pushOwner();
      if (cur === shopId && now && now.shopId !== shopId) return dropBrowserPush();
    });
  }
  const b64uToBytes = (s) => {
    const pad = '='.repeat((4 - (s.length % 4)) % 4);
    const raw = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(raw, (c) => c.charCodeAt(0));
  };
  const sameKey = (a, b) => !!a && !!b && a.byteLength === b.byteLength && new Uint8Array(a).every((x, i) => x === b[i]);
  function deviceLabel() {
    const ua = navigator.userAgent || '';
    const os = /iPhone/i.test(ua) ? 'iPhone' : /iPad/i.test(ua) ? 'iPad' : /Android/i.test(ua) ? 'Android' : /Windows/i.test(ua) ? 'Windows' : /Mac OS X/i.test(ua) ? 'Mac' : 'Máy tính';
    const br = /Edg\//.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Firefox\//.test(ua) ? 'Firefox' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'trình duyệt';
    return `${os} · ${br}`;
  }

  let webpushState = null;
  let webpushHasSub = null; // does the browser itself still hold a push address (null: not checked)
  function renderWebpush(st) {
    webpushState = st;
    const env = pushEnv();
    const box = document.getElementById('webpushStatus');
    const guide = document.getElementById('webpushGuide');
    const show = (id, on) => document.getElementById(id).classList.toggle('hidden', !on);
    const shopId = String((state.merchantShop && state.merchantShop.id) || '');
    const owner = pushOwner();
    const thisId = owner && owner.shopId === shopId ? owner.deviceId : '';
    // the server keeps the device but the browser lost its address (cleared data, uninstalled): it receives nothing
    const inServer = !!thisId && st.devices.some((d) => d.id === thisId);
    const lost = inServer && webpushHasSub === false;
    const thisOn = !!thisId && !lost && pushEnv().permission === 'granted' && st.devices.some((d) => d.id === thisId && d.active);
    let tip = '';
    let canEnable = false;
    if (!st.available) box.textContent = 'Hệ thống chưa bật thông báo trên điện thoại. Bạn vẫn nhận thông báo đơn mới trong Kênh Chủ Shop.';
    else if (!st.allowed) box.textContent = 'Cửa hàng chưa nằm trong danh sách chạy thử thông báo trên điện thoại. Liên hệ ban quản trị nếu muốn tham gia.';
    else {
      box.textContent = thisOn
        ? '✅ Máy này đang nhận thông báo đơn mới, kể cả khi đã tắt trang web. Hãy bấm "Gửi thử" để chắc chắn điện thoại hiện thông báo.'
        : lost
          ? '⚠️ Trình duyệt này đã mất đăng ký nhận thông báo (có thể do xóa dữ liệu trình duyệt). Bấm "Bật thông báo trên máy này" để bật lại.'
          : 'Máy này chưa nhận thông báo. Bật để điện thoại báo ngay khi có đơn mới, không cần mở sẵn trang web.';
      if (env.inApp) tip = `Bạn đang mở trang trong ${env.inApp}. Trình duyệt bên trong ${env.inApp} không nhận được thông báo. Bấm nút ⋯ (góc trên bên phải) rồi chọn "Mở bằng trình duyệt" (Chrome hoặc Safari), đăng nhập lại và bật ở đó.`;
      else if (env.ios && !env.standalone) tip = 'Trên iPhone/iPad (iOS 16.4 trở lên): mở trang này bằng Safari → bấm nút Chia sẻ (ô vuông có mũi tên lên) → chọn "Thêm vào MH chính" → mở biểu tượng Siri Nono vừa thêm ngoài màn hình chính → đăng nhập Kênh Chủ Shop rồi bật thông báo tại đây.';
      else if (!env.secure) tip = 'Thông báo chỉ hoạt động khi trang được mở bằng địa chỉ https://.';
      else if (!env.supported) tip = 'Trình duyệt này không hỗ trợ thông báo. Hãy mở bằng Chrome (Android, máy tính), Safari (iPhone đã thêm vào màn hình chính), Edge hoặc Firefox.';
      else if (env.permission === 'denied') tip = 'Bạn đã chặn thông báo cho trang này. Bấm biểu tượng ổ khóa cạnh địa chỉ trang (hoặc vào Cài đặt trình duyệt → Cài đặt trang web → Thông báo) → chọn Cho phép, rồi bấm "Bật thông báo trên máy này".';
      else canEnable = true;
    }
    guide.textContent = tip;
    guide.classList.toggle('hidden', !tip);
    show('btnWebpushOn', canEnable && !thisOn);
    show('btnWebpushOff', inServer || webpushHasSub === true);
    show('webpushDetailsRow', st.available && st.allowed);
    document.getElementById('webpushDetails').checked = !!st.showDetails;
    const list = document.getElementById('webpushDevices');
    if (!st.devices.length) {
      list.innerHTML = '';
      return;
    }
    list.innerHTML =
      `<div style="font-weight:600;margin-bottom:4px;">Máy đang nhận thông báo (${st.devices.length}/${st.max}):</div>` +
      st.devices
        .map((d) => {
          const me = d.id === thisId ? (lost ? ' <strong>(máy này, đã mất đăng ký)</strong>' : ' <strong>(máy này)</strong>') : '';
          const when = d.lastOkAt ? ` · lần nhận gần nhất ${new Date(d.lastOkAt).toLocaleString('vi-VN')}` : '';
          const stt = d.active ? '' : ' · ⚠️ hết hiệu lực, cần bật lại trên máy đó';
          return `<div class="webpush-device" data-device="${esc(d.id)}" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:6px 0;border-top:1px solid #e2e8f0;">
            <span style="flex:1;min-width:160px;">${esc(d.label)}${me}<span class="text-muted">${esc(when + stt)}</span></span>
            ${d.active && st.available && st.allowed ? `<button type="button" class="btn btn-outline btn-sm" data-webpush-test="${esc(d.id)}">Gửi thử</button>` : ''}
            <button type="button" class="btn btn-outline btn-sm" data-webpush-remove="${esc(d.id)}">Gỡ</button>
          </div>`;
        })
        .join('');
  }
  async function loadWebpushStatus() {
    if (!document.getElementById('webpushStatus') || !state.merchantToken) return;
    const token = state.merchantToken;
    const ownerBefore = pushOwner();
    try {
      const [st, sub] = await Promise.all([apiRequest('/api/shops/me/webpush', { auth: true }), browserPushSub()]);
      if (state.merchantToken !== token) return;
      // an address made with an older server key receives nothing either
      webpushHasSub = 'serviceWorker' in navigator ? !!sub && (!st.publicKey || sameKey(sub.options && sub.options.applicationServerKey, b64uToBytes(st.publicKey))) : null;
      const shopId = String((state.merchantShop && state.merchantShop.id) || '');
      const owner = pushOwner();
      // the server no longer knows this browser's device (password changed, Admin removed it, new key): the browser drops it too
      // (only a device this browser already had before asking: one registered meanwhile is not in this answer yet)
      if (owner && ownerBefore && ownerBefore.deviceId === owner.deviceId && owner.shopId === shopId && !st.devices.some((d) => d.id === owner.deviceId)) {
        await pushSerial(() => {
          const now = pushOwner();
          if (state.merchantToken === token && now && now.shopId === shopId && now.deviceId === owner.deviceId) return dropBrowserPush();
        });
        if (state.merchantToken !== token) return;
      }
      renderWebpush(st);
    } catch (err) {
      if (state.merchantToken === token && !err.sessionChanged) document.getElementById('webpushStatus').textContent = 'Không tải được trạng thái thông báo: ' + err.message;
    }
  }
  async function enableWebpush() {
    const token = state.merchantToken;
    const shopId = String((state.merchantShop && state.merchantShop.id) || '');
    const st = webpushState;
    if (!token || !st || !st.publicKey) return;
    const btn = document.getElementById('btnWebpushOn');
    btn.disabled = true;
    try {
      // asked first, straight from the tap: Safari only asks inside the tap itself
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        showToast('Bạn chưa cho phép thông báo nên máy này chưa nhận được.', 'error');
        return renderWebpush(st);
      }
      await pushSerial(() => subscribeHere(token, shopId, st));
    } catch (err) {
      showToast(err.message || 'Không bật được thông báo trên máy này.', 'error');
    } finally {
      btn.disabled = false;
    }
  }
  async function subscribeHere(token, shopId, st) {
    if (state.merchantToken !== token) return;
    const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    await navigator.serviceWorker.ready;
    const key = b64uToBytes(st.publicKey);
    let sub = await reg.pushManager.getSubscription();
    const owner = pushOwner();
    // only this shop's own address with the current server key is reused; anything else is dropped first
    if (sub && !(owner && owner.shopId === shopId && sameKey(sub.options && sub.options.applicationServerKey, key))) {
      await setPushOwner(null);
      if (!(await sub.unsubscribe())) throw new Error('Trình duyệt không hủy được đăng ký cũ. Tải lại trang rồi thử lại.');
      sub = null;
    }
    let created = null;
    if (!sub) sub = created = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    // the session ended (or changed) while the browser was asked: the new address dies, the server forgets it
    const giveBack = async () => {
      const endpoint = sub.endpoint;
      await dropBrowserPush();
      await removeOnServer(token, endpoint);
    };
    if (state.merchantToken !== token) return giveBack();
    let r;
    try {
      r = await apiRequest('/api/shops/me/webpush', { method: 'POST', auth: true, body: { subscription: sub.toJSON(), label: deviceLabel() } });
    } catch (err) {
      if (err.sessionChanged) return giveBack();
      if (created) {
        try {
          await created.unsubscribe();
        } catch (_) {}
      }
      throw err;
    }
    await setPushOwner({ shopId, deviceId: r.deviceId });
    if (state.merchantToken !== token) return giveBack();
    webpushHasSub = true;
    renderWebpush(r);
    showToast('Đã bật thông báo đơn mới trên máy này. Bấm "Gửi thử" để kiểm tra.', 'success');
  }
  function disableWebpushHere() {
    const btn = document.getElementById('btnWebpushOff');
    const token = state.merchantToken;
    btn.disabled = true;
    return pushSerial(() => (state.merchantToken === token ? disableHere() : null)).finally(() => (btn.disabled = false));
  }
  async function disableHere() {
    const token = state.merchantToken;
    const sub = await browserPushSub();
    const owner = pushOwner();
    try {
      if (sub) await apiRequest('/api/shops/me/webpush/remove', { method: 'POST', auth: true, body: { endpoint: sub.endpoint } });
      else if (owner && owner.deviceId) await apiRequest('/api/shops/me/webpush/remove', { method: 'POST', auth: true, body: { id: owner.deviceId } });
    } catch (err) {
      if (err.sessionChanged) return;
      showToast(err.message, 'error');
    }
    await dropBrowserPush();
    if (state.merchantToken === token) {
      showToast('Đã tắt thông báo trên máy này.');
      loadWebpushStatus();
    }
  }
  function bindWebpushBox() {
    if (!document.getElementById('webpushBox')) return;
    document.getElementById('btnWebpushOn').addEventListener('click', enableWebpush);
    document.getElementById('btnWebpushOff').addEventListener('click', disableWebpushHere);
    document.getElementById('btnWebpushReload').addEventListener('click', loadWebpushStatus);
    document.getElementById('webpushDetails').addEventListener('change', async (ev) => {
      const token = state.merchantToken;
      try {
        const r = await apiRequest('/api/shops/me/webpush/settings', { method: 'PUT', auth: true, body: { showDetails: ev.target.checked } });
        if (state.merchantToken === token) renderWebpush(r);
      } catch (err) {
        showToast(err.message, 'error');
        loadWebpushStatus();
      }
    });
    document.getElementById('webpushDevices').addEventListener('click', async (ev) => {
      const t = ev.target.closest('[data-webpush-test]');
      const rm = ev.target.closest('[data-webpush-remove]');
      const token = state.merchantToken;
      if (t) {
        try {
          await apiRequest('/api/shops/me/webpush/test', { method: 'POST', auth: true, body: { id: t.getAttribute('data-webpush-test') } });
          showToast('Đã đưa thông báo thử vào hàng chờ gửi tới máy đó. Thường hiện sau vài giây; nếu không thấy, kiểm tra cài đặt thông báo của điện thoại.', 'success');
        } catch (err) {
          showToast(err.message, 'error');
        }
      } else if (rm) {
        const id = rm.getAttribute('data-webpush-remove');
        if (!window.confirm('Gỡ máy này? Máy đó sẽ không còn nhận thông báo đơn mới.')) return;
        try {
          const r = await apiRequest('/api/shops/me/webpush/remove', { method: 'POST', auth: true, body: { id } });
          const owner = pushOwner();
          if (owner && owner.deviceId === id) await pushSerial(dropBrowserPush);
          if (state.merchantToken === token) renderWebpush(r);
        } catch (err) {
          showToast(err.message, 'error');
        }
      }
    });
  }

  // --- Opening an alert: /?merchant=1, /?merchantOrder=CODE, /?merchantErrand=CODE ---
  // nothing is shown from the link itself: the order list comes from the signed-in shop's own orders
  let pendingMerchantLink = null;
  function readMerchantLink(search) {
    const p = new URLSearchParams(search || '');
    const code = (v) => (v && /^[A-Za-z0-9_-]{1,40}$/.test(v) ? v : null);
    if (p.has('merchantOrder')) return code(p.get('merchantOrder')) ? { kind: 'order', code: p.get('merchantOrder') } : { kind: 'portal' };
    if (p.has('merchantErrand')) return code(p.get('merchantErrand')) ? { kind: 'errand', code: p.get('merchantErrand') } : { kind: 'portal' };
    if (p.get('merchant') === '1') return { kind: 'portal' };
    return null;
  }
  async function openMerchantLink(link) {
    if (!link) return;
    if (!state.merchantShop) {
      pendingMerchantLink = link;
      openMerchantPortal('login');
      showToast('Đăng nhập Kênh Chủ Shop để xem đơn mới.');
      return;
    }
    pendingMerchantLink = null;
    openMerchantPortal();
    if (link.kind === 'errand') {
      const token = state.merchantToken;
      switchDashTab('errands');
      if (link.code && window.SiriV45) {
        await errandsLoad;
        if (state.merchantToken !== token) return;
        const card = Array.from(document.querySelectorAll('#dashErrandList [data-errand-code]')).find((el) => el.getAttribute('data-errand-code') === link.code);
        if (!card) {
          showToast(`Yêu cầu #${link.code} không thuộc cửa hàng đang đăng nhập hoặc không còn trong danh sách.`, 'error');
          return;
        }
        card.classList.add('merchant-order-highlight');
        card.scrollIntoView({ block: 'center', behavior: 'smooth' });
        setTimeout(() => card.classList.remove('merchant-order-highlight'), 6000);
      }
      return;
    }
    switchDashTab('orders');
    if (link.kind !== 'order') return;
    const token = state.merchantToken;
    await loadMerchantOrders();
    if (state.merchantToken !== token) return;
    const ord = (state.merchantOrders || []).find((o) => o.orderCode === link.code);
    if (!ord) {
      showToast(`Đơn #${link.code} không thuộc cửa hàng đang đăng nhập hoặc không còn trong danh sách.`, 'error');
      return;
    }
    if (state.merchantOrderFilter !== 'ALL' && ord.status !== state.merchantOrderFilter) {
      state.merchantOrderFilter = 'ALL';
      document.querySelectorAll('[data-order-filter]').forEach((c) => c.classList.toggle('active', c.getAttribute('data-order-filter') === 'ALL'));
      renderMerchantOrdersList();
    }
    const card = Array.from(document.querySelectorAll('#dashOrdersList [data-order-code]')).find((el) => el.getAttribute('data-order-code') === link.code);
    if (card) {
      card.classList.add('merchant-order-highlight');
      card.scrollIntoView({ block: 'center', behavior: 'smooth' });
      setTimeout(() => card.classList.remove('merchant-order-highlight'), 6000);
    }
  }
  function applyPendingMerchantLink() {
    if (pendingMerchantLink && state.merchantShop) openMerchantLink(pendingMerchantLink);
  }
  function bindMerchantLinks() {
    const link = readMerchantLink(location.search);
    if (link || /[?&]merchant/.test(location.search)) history.replaceState(null, '', location.pathname + location.hash);
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', (ev) => {
        const d = ev.data || {};
        if (d.type === 'siri:open' && typeof d.url === 'string') openMerchantLink(readMerchantLink(d.url.replace(/^[^?]*/, '')));
      });
    }
    // another tab signed out or signed in as another shop: this tab follows instead of acting for the old shop
    window.addEventListener('storage', (ev) => {
      if (ev.key !== STORAGE_KEYS.MERCHANT_TOKEN || (ev.newValue || '') === state.merchantToken) return;
      stopShopNotifPolling();
      clearAlertCodes();
      state.merchantToken = ev.newValue || '';
      state.merchantShop = null;
      state.merchantOrders = [];
      webpushState = null;
      clearMerchantPrivateView();
      document.getElementById('merchantDashboardView').classList.add('hidden');
      document.getElementById('merchantGuestView').classList.remove('hidden');
      updateMerchantHeaderButton();
      if (state.merchantToken) restoreMerchantSession(true);
    });
    return link;
  }

  function populateMerchantProfileForm(shop) {
    document.getElementById('profShopName').value = shop.shopName || '';
    document.getElementById('profOwnerName').value = shop.ownerName || '';
    document.getElementById('profCategory').value = shop.category || 'tap_hoa';
    document.getElementById('profPhone').value = shop.phone || '';
    if (document.getElementById('profZaloPhone')) {
      document.getElementById('profZaloPhone').value = shop.zaloPhone || shop.phone || '';
    }
    if (document.getElementById('profShowPhone')) {
      document.getElementById('profShowPhone').checked = shop.showPhone !== false;
    }
    if (document.getElementById('profShowZalo')) {
      document.getElementById('profShowZalo').checked = shop.showZalo !== false;
    }
    document.getElementById('profEmail').value = shop.email || '';
    document.getElementById('profCommune').value = shop.commune || '';
    document.getElementById('profOpenHours').value = shop.openHours || '';
    document.getElementById('profAddress').value = shop.address || '';
    document.getElementById('profDescription').value = shop.description || '';
    document.getElementById('profLat').value = shop.lat ?? '';
    document.getElementById('profLng').value = shop.lng ?? '';
    document.getElementById('profDeliveryRadius').value = shop.deliveryRadiusKm ?? 15;
    if (document.getElementById('profShippingMode')) {
      const sMode = String(shop.shippingMode || 'PAID').toUpperCase();
      document.getElementById('profShippingMode').value = sMode === 'FREE' ? 'FREE' : 'PAID';
      document.getElementById('profShippingFee').value =
        sMode === 'FREE' ? 0 : shop.shippingFee ?? shop.baseShipFee ?? 10000;
      const grp = document.getElementById('profShippingFeeGroup');
      if (grp) grp.style.opacity = sMode === 'FREE' ? '0.45' : '1';
    }
    document.getElementById('profBaseShipFee').value = shop.baseShipFee ?? 10000;
    document.getElementById('profShipFeePerKm').value = shop.shipFeePerKm ?? 3000;
    document.getElementById('profFreeShipMin').value = shop.freeShipMinOrder ?? 300000;
    document.getElementById('profBankBin').value = shop.bankBin || '';
    document.getElementById('profBankAccountNo').value = shop.bankAccountNo || '';
    document.getElementById('profBankAccountName').value = shop.bankAccountName || '';

    updateShopDistanceBadge('profLat', 'profLng', 'profDistanceValidation');
  }

  async function handleSaveMerchantProfile(ev) {
    ev.preventDefault();
    const box = document.getElementById('profileStatusBox');
    box.classList.add('hidden');

    if (!updateShopDistanceBadge('profLat', 'profLng', 'profDistanceValidation')) {
      box.className = 'alert alert-error';
      box.textContent = `Tọa độ ghim vượt quá bán kính ${state.config.maxRadiusKm}km từ tâm Xã Thăng Điền, TP. Đà Nẵng.`;
      box.classList.remove('hidden');
      return;
    }

    const bankBin = document.getElementById('profBankBin').value;
    const bankObj = state.config.banks.find((b) => b.bin === bankBin);

    const payload = {
      shopName: document.getElementById('profShopName').value.trim(),
      ownerName: document.getElementById('profOwnerName').value.trim(),
      category: document.getElementById('profCategory').value,
      phone: document.getElementById('profPhone').value.trim(),
      zaloPhone: document.getElementById('profZaloPhone')?.value.trim() || '',
      showPhone: document.getElementById('profShowPhone') ? document.getElementById('profShowPhone').checked : true,
      showZalo: document.getElementById('profShowZalo') ? document.getElementById('profShowZalo').checked : true,
      email: document.getElementById('profEmail').value.trim(),
      commune: document.getElementById('profCommune').value.trim(),
      openHours: document.getElementById('profOpenHours').value.trim(),
      address: document.getElementById('profAddress').value.trim(),
      description: document.getElementById('profDescription').value.trim(),
      lat: Number(document.getElementById('profLat').value),
      lng: Number(document.getElementById('profLng').value),
      deliveryRadiusKm: Number(document.getElementById('profDeliveryRadius').value) || 15,
      shippingMode: document.getElementById('profShippingMode')?.value || 'PAID',
      shippingFee:
        document.getElementById('profShippingMode')?.value === 'FREE'
          ? 0
          : Number(document.getElementById('profShippingFee')?.value) || 0,
      baseShipFee: Number(document.getElementById('profBaseShipFee').value) || 0,
      shipFeePerKm: Number(document.getElementById('profShipFeePerKm').value) || 0,
      freeShipMinOrder: Number(document.getElementById('profFreeShipMin').value) || 0,
      bankBin,
      bankShortName: bankObj ? bankObj.shortName : '',
      bankAccountNo: document.getElementById('profBankAccountNo').value.trim(),
      bankAccountName: document.getElementById('profBankAccountName').value.trim()
    };
    const newPw = document.getElementById('profNewPassword').value;
    const curPw = document.getElementById('profCurrentPassword').value;
    if (curPw) payload.currentPassword = curPw;
    if (newPw) payload.password = newPw;

    try {
      const res = await apiRequest('/api/shops/me', {
        method: 'PUT',
        auth: true,
        body: payload
      });
      state.merchantShop = res.shop;
      if (res.token) {
        clearAlertCodes();
        state.merchantToken = res.token;
        localStorage.setItem(STORAGE_KEYS.MERCHANT_TOKEN, res.token);
        document.getElementById('profCurrentPassword').value = '';
        document.getElementById('profNewPassword').value = '';
        showToast('Đã đổi mật khẩu; các thiết bị khác đã bị đăng xuất.');
        startShopNotifPolling();
      }
      updateMerchantHeaderButton();
      renderMerchantDashboard();
      await executeSearch({ fitMap: false });

      box.className = 'alert alert-success';
      box.textContent = '✓ Đã lưu hồ sơ cửa hàng, vị trí ghim bản đồ và tài khoản VietQR!';
      box.classList.remove('hidden');
      showToast('Đã cập nhật hồ sơ & vị trí cửa hàng trên bản đồ!');
    } catch (err) {
      box.className = 'alert alert-error';
      box.textContent = err.message;
      box.classList.remove('hidden');
    }
  }

  // --------------------------------------------------------------------------
  // UI Population from Platform Config
  // --------------------------------------------------------------------------
  function renderCategoryPills() {
    const pillsEl = document.getElementById('categoryPills');
    const activeCat = state.filters.category;

    const allPill = `
      <button type="button" class="cat-pill ${activeCat === '' ? 'active' : ''}" data-cat-filter="">
        Tất cả ngành hàng
      </button>
    `;

    const catPills = state.config.categories
      .map(
        (c) => `
          <button type="button" class="cat-pill ${activeCat === c.id ? 'active' : ''}" data-cat-filter="${esc(c.id)}">
            <span class="cat-dot" style="background:${esc(c.color)}"></span>
            <span>${esc(c.shortName || c.name)}</span>
          </button>
        `
      )
      .join('');

    pillsEl.innerHTML = allPill + catPills;

    // Map Legend Categories
    const legendCatsEl = document.getElementById('legendCategories');
    if (legendCatsEl) {
      legendCatsEl.innerHTML = state.config.categories
        .map(
          (c) => `
            <div class="legend-item clickable" data-legend-cat="${esc(c.id)}" title="Lọc theo ${esc(c.name)}">
              <span class="legend-swatch" style="background:${esc(c.color)}"></span>
              <span>${esc(c.icon)} ${esc(c.shortName || c.name)}</span>
            </div>
          `
        )
        .join('');
    }
  }

  function populateSelectOptions() {
    const catOptions = state.config.categories
      .map((c) => `<option value="${esc(c.id)}">${esc(c.icon)} ${esc(c.name)}</option>`)
      .join('');
    document.getElementById('regCategory').innerHTML = catOptions;
    document.getElementById('profCategory').innerHTML = catOptions;

    const bankOptions = state.config.banks
      .map((b) => `<option value="${esc(b.bin)}">${esc(b.shortName)} (${esc(b.bin)}) — ${esc(b.name)}</option>`)
      .join('');
    document.getElementById('regBankBin').innerHTML = bankOptions;
    document.getElementById('profBankBin').innerHTML = '<option value="">— Chọn ngân hàng —</option>' + bankOptions;
  }

  // --------------------------------------------------------------------------
  // Event Listeners Binding
  // --------------------------------------------------------------------------
  // --------------------------------------------------------------------------
  // Merchant: vouchers, event campaigns, loyalty and prize claims
  // --------------------------------------------------------------------------
  function toVnDateInput(iso) {
    // ISO instant -> "YYYY-MM-DDTHH:mm" in Vietnam time for <input type="datetime-local">
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return new Date(d.getTime() + 7 * 3600 * 1000).toISOString().slice(0, 16);
  }

  const VOUCHER_STATE_LABELS = { RUNNING: 'Đang chạy', UPCOMING: 'Sắp diễn ra', EXPIRED: 'Hết hạn', PAUSED: 'Tạm ngưng' };
  const PRIZE_STATUS_LABELS = { PENDING: 'Chờ shop xem', APPROVED: 'Đã chấp nhận', REJECTED: 'Từ chối', REDEEMED: 'Đã trao thưởng' };

  async function loadMerchantPromo() {
    try {
      const [vch, loy, prz] = await Promise.all([
        apiRequest('/api/shops/me/vouchers', { auth: true }),
        apiRequest('/api/shops/me/loyalty', { auth: true }),
        apiRequest('/api/shops/me/prize-claims', { auth: true })
      ]);
      renderEventTemplateChips(vch.eventTemplates || []);
      renderMerchantVouchers(vch.vouchers || []);
      renderMerchantLoyalty(loy);
      renderMerchantPrizeClaims(prz.claims || []);
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function renderEventTemplateChips(templates) {
    state.eventTemplates = templates;
    document.getElementById('eventTemplateChips').innerHTML = templates
      .map(
        (t) => `<button type="button" class="chip" data-event-template="${esc(t.id)}">${esc(t.icon)} ${esc(t.name)}${
          t.eventDay ? ` <span class="text-muted">(${new Date(`${t.eventDay}T00:00:00+07:00`).toLocaleDateString('vi-VN')})</span>` : ''
        }</button>`
      )
      .join('');
  }

  function applyEventTemplate(id) {
    const t = (state.eventTemplates || []).find((x) => x.id === id);
    if (!t) return;
    document.getElementById('vchEventType').value = t.id;
    document.querySelectorAll('[data-event-template]').forEach((b) => b.classList.toggle('active', b.getAttribute('data-event-template') === id));
    if (t.suggestedStartAt) document.getElementById('vchStartAt').value = toVnDateInput(t.suggestedStartAt);
    if (t.suggestedEndAt) document.getElementById('vchEndAt').value = toVnDateInput(t.suggestedEndAt);
    if (t.codePrefix && t.id !== 'NONE') {
      const year = (t.eventDay || toVnDateInput(new Date().toISOString())).slice(0, 4);
      document.getElementById('vchCode').value = `${t.codePrefix}${t.eventDay ? year : ''}`.slice(0, 20);
      document.getElementById('vchTitle').value = `Ưu đãi ${t.name}`;
    }
  }

  function renderMerchantVouchers(list) {
    const el = document.getElementById('dashVoucherList');
    if (!list.length) {
      el.innerHTML = '<p class="text-muted">Chưa có voucher nào.</p>';
      return;
    }
    el.innerHTML = list
      .map(
        (v) => `<div class="dash-voucher-row state-${esc(v.state)}">
          <div>
            <div><strong>${esc(v.eventIcon)} ${esc(v.code)}</strong> · ${esc(v.summary)} <span class="voucher-state">${esc(VOUCHER_STATE_LABELS[v.state] || v.state)}</span></div>
            <div class="text-muted">${esc(v.title)} · ${v.minOrder ? `Đơn từ ${formatVnd(v.minOrder)} · ` : ''}${new Date(v.startAt).toLocaleString('vi-VN')} → ${new Date(v.endAt).toLocaleString('vi-VN')}</div>
            <div class="text-muted">Đã dùng ${v.usedCount}${v.totalLimit ? `/${v.totalLimit}` : ''} lượt · ${v.perCustomerLimit} lượt/khách</div>
          </div>
          <div class="dash-voucher-actions">
            <button type="button" class="btn btn-xs btn-outline" data-voucher-toggle="${esc(v.id)}" data-voucher-status="${v.status === 'PAUSED' ? 'ACTIVE' : 'PAUSED'}">${v.status === 'PAUSED' ? '▶️ Chạy lại' : '⏸️ Tạm ngưng'}</button>
            ${v.usedCount ? '' : `<button type="button" class="btn btn-xs btn-ghost text-danger" data-voucher-delete="${esc(v.id)}">Xóa</button>`}
          </div>
        </div>`
      )
      .join('');
  }

  function renderMerchantLoyalty(data) {
    const L = data.loyalty || {};
    document.getElementById('loyEnabled').checked = Boolean(L.enabled);
    document.getElementById('loyEarnPerVnd').value = L.earnPerVnd || 10000;
    document.getElementById('loyPointValue').value = L.pointValueVnd || 100;
    document.getElementById('loyMinRedeem').value = L.minRedeemPoints || 10;
    document.getElementById('loyMaxPercent').value = L.maxRedeemPercent || 30;
    const t = data.totals || {};
    const members = data.members || [];
    document.getElementById('dashLoyaltyStats').innerHTML = `
      <div class="loyalty-stats">Đã cộng <strong>${t.earned || 0}</strong> điểm · Khách đã dùng <strong>${t.redeemed || 0}</strong> điểm · Hoàn lại <strong>${t.refunded || 0}</strong> điểm</div>
      ${members.length ? `<div class="loyalty-members">${members.slice(0, 20).map((m) => `<span class="chip">${esc(m.phoneMasked)}: ${m.balance} điểm</span>`).join('')}</div>` : ''}`;
  }

  function renderMerchantPrizeClaims(claims) {
    const el = document.getElementById('dashPrizeClaims');
    if (!claims.length) {
      el.innerHTML = '<p class="text-muted">Chưa có yêu cầu đổi thưởng nào. Bật "Mặt hàng có chương trình trúng thưởng" trong form mặt hàng để khách gửi yêu cầu sau khi nhận hàng.</p>';
      return;
    }
    const next = { PENDING: [['APPROVED', '✅ Chấp nhận'], ['REJECTED', '❌ Từ chối']], APPROVED: [['REDEEMED', '🎁 Đã trao thưởng'], ['REJECTED', '❌ Từ chối']] };
    el.innerHTML = claims
      .map(
        (c) => `<div class="dash-voucher-row">
          <div>
            <div><strong>#${esc(c.orderCode)}</strong> · ${esc(c.productName)} · <span class="voucher-state">${esc(PRIZE_STATUS_LABELS[c.status] || c.status)}</span></div>
            <div class="text-muted">${esc(c.programName)} · Khách ${esc(c.customerName)}${c.prizeCodeHint ? ` · Mã kết thúc: <strong>${esc(c.prizeCodeHint)}</strong>` : ''}</div>
            ${c.prizeNote ? `<div class="text-muted">📝 ${esc(c.prizeNote)}</div>` : ''}
          </div>
          <div class="dash-voucher-actions">${(next[c.status] || [])
            .map(([st, label]) => `<button type="button" class="btn btn-xs btn-outline" data-prize-claim="${esc(c.id)}" data-prize-status="${st}">${label}</button>`)
            .join('')}</div>
        </div>`
      )
      .join('');
  }

  async function submitVoucherForm(ev) {
    ev.preventDefault();
    const errBox = document.getElementById('voucherFormError');
    errBox.classList.add('hidden');
    const startVal = document.getElementById('vchStartAt').value;
    const body = {
      code: document.getElementById('vchCode').value.trim().toUpperCase(),
      type: document.getElementById('vchType').value,
      value: Number(document.getElementById('vchValue').value) || 0,
      maxDiscount: Number(document.getElementById('vchMaxDiscount').value) || 0,
      minOrder: Number(document.getElementById('vchMinOrder').value) || 0,
      title: document.getElementById('vchTitle').value.trim(),
      startAt: startVal || undefined,
      endAt: document.getElementById('vchEndAt').value,
      totalLimit: Number(document.getElementById('vchTotalLimit').value) || 0,
      perCustomerLimit: Number(document.getElementById('vchPerCustomer').value) || 1,
      eventType: document.getElementById('vchEventType').value || 'NONE'
    };
    try {
      await apiRequest('/api/shops/me/vouchers', { method: 'POST', auth: true, body });
      document.getElementById('voucherForm').reset();
      document.getElementById('vchEventType').value = 'NONE';
      showToast(`Đã tạo voucher ${body.code}`);
      loadMerchantPromo();
    } catch (err) {
      errBox.textContent = err.message;
      errBox.classList.remove('hidden');
    }
  }

  // --------------------------------------------------------------------------
  // Customer: prize claim on a completed order (needs the order's tracking token)
  // --------------------------------------------------------------------------
  async function renderTrackPrizeClaims(order) {
    const box = document.getElementById('trackPrizeClaimBox');
    if (!box) return;
    const prizeItems = (order.items || []).filter((it) => it.prizePolicy && it.prizePolicy.hasPrize);
    if (!prizeItems.length) return;
    const recent = (state.recentOrders || []).find((o) => o.orderCode === order.orderCode);
    const token = recent && recent.trackingToken;
    if (order.status !== 'COMPLETED' || !token) {
      box.innerHTML = `<div class="prize-claim-box text-muted">🎁 Đơn có mặt hàng trúng thưởng. Bạn gửi yêu cầu đổi thưởng sau khi đơn hoàn tất, trên thiết bị đã đặt đơn.</div>`;
      return;
    }
    let claims = [];
    try {
      const res = await apiRequest(`/api/orders/${encodeURIComponent(order.orderCode)}/prize-claims`, { headers: { 'x-tracking-token': token } });
      claims = res.claims || [];
    } catch (_) {
      /* ignore */
    }
    box.innerHTML = `<div class="prize-claim-box">
      <strong>🎁 Đổi thưởng</strong>
      ${claims.map((c) => `<div class="text-muted">${esc(c.productName)}${c.prizeCodeHint ? ` · ${esc(c.prizeCodeHint)}` : ''}: <strong>${esc(PRIZE_STATUS_LABELS[c.status] || c.status)}</strong>${c.shopNote ? ` · ${esc(c.shopNote)}` : ''}</div>`).join('')}
      <form id="prizeClaimForm" class="prize-claim-form">
        <select id="prizeClaimProduct">${prizeItems.map((it) => `<option value="${esc(it.productId)}">${esc(it.name)} — ${esc(it.prizePolicy.programName)}</option>`).join('')}</select>
        <input type="text" id="prizeClaimCode" maxlength="60" placeholder="Mã trúng thưởng (in trên nắp / thẻ)" />
        <input type="text" id="prizeClaimNote" maxlength="300" placeholder="Mô tả giải (VD: nắp trúng 1 lon)" />
        <button type="submit" class="btn btn-sm btn-accent">Gửi yêu cầu đổi thưởng</button>
      </form>
    </div>`;
    document.getElementById('prizeClaimForm').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      try {
        await apiRequest(`/api/orders/${encodeURIComponent(order.orderCode)}/prize-claims`, {
          method: 'POST',
          headers: { 'x-tracking-token': token },
          body: {
            productId: document.getElementById('prizeClaimProduct').value,
            prizeCode: document.getElementById('prizeClaimCode').value.trim(),
            prizeNote: document.getElementById('prizeClaimNote').value.trim()
          }
        });
        showToast('Đã gửi yêu cầu đổi thưởng tới cửa hàng!');
        renderTrackPrizeClaims(order);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  }

  // --------------------------------------------------------------------------
  // Reference directory (imported business households, not member shops)
  // --------------------------------------------------------------------------
  async function loadDirectoryLayer() {
    if (!state.map) return;
    if (!state.layers.directoryGroup) state.layers.directoryGroup = L.layerGroup();
    const group = state.layers.directoryGroup;
    const show = document.getElementById('chkShowDirectory');
    if (!show || !show.checked) {
      if (state.map.hasLayer(group)) state.map.removeLayer(group);
      return;
    }
    const { lat, lng } = state.customerLoc;
    const params = new URLSearchParams({ lat, lng, radiusKm: state.filters.radiusKm, q: state.filters.q.trim() });
    if (state.filters.category) params.set('category', state.filters.category);
    try {
      const data = await apiRequest(`/api/directory?${params.toString()}`);
      group.clearLayers();
      (data.entries || []).forEach((e) => {
        const icon = L.divIcon({ className: 'custom-map-marker', html: '<div class="directory-pin" title="Chưa xác thực">🏠</div>', iconSize: [22, 22], iconAnchor: [11, 11] });
        L.marker([e.lat, e.lng], { icon })
          .bindPopup(
            `<div class="directory-popup"><strong>${esc(e.name)}</strong><div>${esc(e.businessLine || '')}</div><div class="text-muted">${esc(e.address || '')}</div>
             <div class="directory-badge">Điểm kinh doanh tham khảo · Chưa xác thực · Chưa nhận đặt online</div>
             <div class="text-muted" style="font-size:11px;">Nguồn: ${esc(e.sourceName)}. Chủ cơ sở muốn bán online? Bấm "Kênh Chủ Shop" để đăng ký.</div></div>`
          )
          .addTo(group);
      });
      if (!state.map.hasLayer(group)) group.addTo(state.map);
      const countEl = document.getElementById('directoryCount');
      if (countEl) countEl.textContent = `(${(data.entries || []).length})`;
    } catch (_) {
      /* directory is optional */
    }
  }

  function bindEvents() {
    document.getElementById('prodHasPrize').addEventListener('change', (ev) => {
      document.getElementById('prodPrizeFields').classList.toggle('hidden', !ev.target.checked);
    });
    document.getElementById('voucherForm').addEventListener('submit', submitVoucherForm);
    document.getElementById('eventTemplateChips').addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-event-template]');
      if (b) applyEventTemplate(b.getAttribute('data-event-template'));
    });
    document.getElementById('dashVoucherList').addEventListener('click', async (ev) => {
      const tg = ev.target.closest('[data-voucher-toggle]');
      const del = ev.target.closest('[data-voucher-delete]');
      try {
        if (tg) {
          await apiRequest(`/api/shops/me/vouchers/${encodeURIComponent(tg.getAttribute('data-voucher-toggle'))}`, {
            method: 'PUT', auth: true, body: { status: tg.getAttribute('data-voucher-status') }
          });
        } else if (del) {
          if (!confirm('Xóa voucher này?')) return;
          await apiRequest(`/api/shops/me/vouchers/${encodeURIComponent(del.getAttribute('data-voucher-delete'))}`, { method: 'DELETE', auth: true });
        } else return;
        loadMerchantPromo();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
    document.getElementById('loyaltyForm').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      try {
        await apiRequest('/api/shops/me/loyalty', {
          method: 'PUT',
          auth: true,
          body: {
            enabled: document.getElementById('loyEnabled').checked,
            earnPerVnd: Number(document.getElementById('loyEarnPerVnd').value),
            pointValueVnd: Number(document.getElementById('loyPointValue').value),
            minRedeemPoints: Number(document.getElementById('loyMinRedeem').value),
            maxRedeemPercent: Number(document.getElementById('loyMaxPercent').value)
          }
        });
        showToast('Đã lưu cấu hình tích điểm');
        loadMerchantPromo();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
    document.getElementById('dashPrizeClaims').addEventListener('click', async (ev) => {
      const b = ev.target.closest('[data-prize-claim]');
      if (!b) return;
      const status = b.getAttribute('data-prize-status');
      const shopNote = status === 'REJECTED' ? prompt('Lý do từ chối (khách sẽ thấy):') : '';
      if (shopNote === null) return;
      try {
        await apiRequest(`/api/shops/me/prize-claims/${encodeURIComponent(b.getAttribute('data-prize-claim'))}`, {
          method: 'PATCH', auth: true, body: { status, shopNote }
        });
        loadMerchantPromo();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
    const dirChk = document.getElementById('chkShowDirectory');
    if (dirChk) dirChk.addEventListener('change', loadDirectoryLayer);

    // Global popup bridge functions for Leaflet popup buttons
    window.__vpOpenShop = (shopId) => openShopDetailDrawer(shopId);
    window.__vpBuyShop = (shopId, prodId) => quickShopProductAction(shopId, prodId || '', true);
    window.__vpDrawRoute = (shopId) => {
      const entry = state.searchResults.find((r) => r.shop && r.shop.id === shopId);
      if (entry && entry.shop) {
        drawRouteOnMap(
          entry.shop.lat,
          entry.shop.lng,
          entry.shop.shopName,
          state.customerLoc.lat,
          state.customerLoc.lng,
          'Vị trí nhận hàng'
        );
      }
    };

    // Brand Home -> Fly back to Xã Thăng Điền 50km hub (syncs both 2D & 3D)
    const flyToHub = () => {
      if (state.map3d && state.layers.activeBase === '3d') {
        state.map3d.flyTo({
          center: [state.config.center.lng, state.config.center.lat],
          zoom: 12.2,
          pitch: 58,
          bearing: -15
        });
        return;
      }
      if (!state.map) return;
      state.map.setView([state.config.center.lat, state.config.center.lng], 12, { animate: true });
      if (state.layers.centerMarker) state.layers.centerMarker.openPopup();
    };
    document.getElementById('brandHomeBtn').addEventListener('click', flyToHub);
    document.getElementById('btnResetCenter').addEventListener('click', flyToHub);

    // Map Base Layer Switcher (2D / Satellite / 3D)
    document.getElementById('btnLayerStreet').addEventListener('click', () => switchBaseLayer('street'));
    document.getElementById('btnLayerSatellite').addEventListener('click', () => switchBaseLayer('satellite'));
    const btnLayer3D = document.getElementById('btnLayer3D');
    if (btnLayer3D) btnLayer3D.addEventListener('click', () => switchBaseLayer('3d'));

    // Legend Toggle & Legend Category Filter
    document.getElementById('btnToggleLegend').addEventListener('click', () => {
      const body = document.getElementById('legendBody');
      const hidden = body.classList.toggle('hidden');
      document.getElementById('legendChevron').textContent = hidden ? '▸' : '▾';
    });
    document.getElementById('legendCategories').addEventListener('click', (ev) => {
      const item = ev.target.closest('[data-legend-cat]');
      if (!item) return;
      const cat = item.getAttribute('data-legend-cat');
      state.filters.category = state.filters.category === cat ? '' : cat;
      renderCategoryPills();
      executeSearch({ fitMap: true });
    });

    // Customer Delivery Pin Controls (Header, Map, Mobile, Checkout)
    const triggerPickCustomer = () => {
      startCoordinatePicker('customer', state.customerLoc, null);
    };
    document.getElementById('btnPickCustomerMap').addEventListener('click', triggerPickCustomer);
    document.getElementById('btnMapPickCustomer').addEventListener('click', triggerPickCustomer);
    document.getElementById('btnMobilePickMap').addEventListener('click', (ev) => {
      ev.stopPropagation();
      triggerPickCustomer();
    });
    document.getElementById('btnCheckoutPickMap').addEventListener('click', () => {
      startCoordinatePicker('checkout_customer', state.customerLoc, 'checkoutModalBackdrop');
    });

    const triggerCustomerGps = () => {
      locateViaGps((lat, lng) => {
        setCustomerLocation(lat, lng, { announce: true, refreshSearch: true, pan: true });
      });
    };
    document.getElementById('btnCustomerGps').addEventListener('click', triggerCustomerGps);
    document.getElementById('btnMobileGps').addEventListener('click', (ev) => {
      ev.stopPropagation();
      triggerCustomerGps();
    });
    document.getElementById('btnCheckoutGps').addEventListener('click', triggerCustomerGps);

    // Coordinate Picker Confirm / Cancel
    document.getElementById('btnConfirmPickedCoord').addEventListener('click', confirmCoordinatePicker);
    document.getElementById('btnCancelPickedCoord').addEventListener('click', () => stopCoordinatePicker(true));

    // Route Banner Close
    document.getElementById('btnClearRoute').addEventListener('click', clearRouteOnMap);

    // Mobile Sheet Toggle & FAB
    document.getElementById('mobileSheetToggle').addEventListener('click', () => {
      const sb = document.getElementById('sidebarPanel');
      sb.classList.remove('sheet-minimized');
      sb.classList.toggle('sheet-expanded');
    });
    document.getElementById('btnMobileToggleView').addEventListener('click', () => {
      const sb = document.getElementById('sidebarPanel');
      const isMin = sb.classList.toggle('sheet-minimized');
      sb.classList.remove('sheet-expanded');
      document.getElementById('mobileToggleViewText').textContent = isMin
        ? '📋 Xem danh sách Shop'
        : '🗺️ Xem toàn bản đồ';
    });

    // Search Input, Clear, Form Submit & Quick Chips
    const searchInput = document.getElementById('searchInput');
    const clearBtn = document.getElementById('btnClearSearch');
    const debouncedSearch = debounce(() => {
      state.filters.q = searchInput.value;
      executeSearch({ fitMap: state.filters.q.trim().length > 0 });
    }, 220);

    searchInput.addEventListener('input', () => {
      clearBtn.classList.toggle('hidden', !searchInput.value);
      debouncedSearch();
    });

    clearBtn.addEventListener('click', () => {
      searchInput.value = '';
      clearBtn.classList.add('hidden');
      state.filters.q = '';
      executeSearch({ fitMap: false });
    });

    document.getElementById('searchForm').addEventListener('submit', (ev) => {
      ev.preventDefault();
      state.filters.q = searchInput.value;
      executeSearch({ fitMap: true });
    });

    // Voice Search (vi-VN)
    const voiceBtn = document.getElementById('btnVoiceSearch');
    if (voiceBtn) {
      voiceBtn.addEventListener('click', () => {
        const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SR) {
          showToast('Trình duyệt chưa hỗ trợ tìm kiếm giọng nói.', 'error');
          return;
        }
        const recog = new SR();
        recog.lang = 'vi-VN';
        recog.interimResults = false;
        voiceBtn.textContent = '🔴';
        recog.onresult = (event) => {
          const text = event.results[0][0].transcript || '';
          searchInput.value = text;
          clearBtn.classList.toggle('hidden', !text);
          state.filters.q = text;
          executeSearch({ fitMap: true });
        };
        recog.onerror = () => showToast('Không nhận được giọng nói, hãy thử lại.', 'error');
        recog.onend = () => { voiceBtn.textContent = '🎤'; };
        recog.start();
      });
    }

    // 1-Tap Stock Toggle on Merchant Inventory Table
    document.getElementById('dashProductsList').addEventListener('click', async (ev) => {
      const btn = ev.target.closest('[data-toggle-stock]');
      if (!btn || !state.merchantToken) return;
      const pid = btn.getAttribute('data-toggle-stock');
      try {
        const cur = ((state.merchantShop && state.merchantShop.products) || []).find((p) => p.id === pid) || {};
        await apiRequest(`/api/shops/me/products/${encodeURIComponent(pid)}/toggle-stock`, {
          method: 'PATCH',
          auth: true,
          body: { inStock: cur.inStock === false, expectedStockVersion: Number(cur.stockVersion) || 0 }
        });
        const me = await apiRequest('/api/shops/me', { auth: true });
        state.merchantShop = me.shop;
        renderMerchantDashboard();
        executeSearch({ fitMap: false });
        showToast('Đã đổi trạng thái còn/hết hàng!');
      } catch (err) {
        showToast(err.message, 'error');
        // show what the product really looks like now
        try {
          state.merchantShop = (await apiRequest('/api/shops/me', { auth: true })).shop;
          renderMerchantDashboard();
        } catch (_) {}
      }
    });

    // Standard 115-item Catalog Template Picker & Custom Shop Categories
    let cachedTemplates = [];
    const tplBox = document.getElementById('templatePickerBox');
    const tplList = document.getElementById('templatePickerList');
    const tplSearch = document.getElementById('templateSearchInput');
    const tplCatFilter = document.getElementById('templateCategoryFilter');
    const customCatBox = document.getElementById('customCategoriesBox');
    const customCatParent = document.getElementById('customCatParent');
    const customCatList = document.getElementById('customCategoriesList');

    async function renderTemplatePicker() {
      if (!cachedTemplates.length) {
        const res = await apiRequest('/api/catalog-templates');
        cachedTemplates = res.templates || [];
        if (tplCatFilter && tplCatFilter.options.length <= 1) {
          (state.config.categories || []).forEach((c) => {
            const opt = document.createElement('option');
            opt.value = c.id;
            opt.textContent = `${c.icon} ${c.shortName}`;
            tplCatFilter.appendChild(opt);
          });
        }
      }
      const q = (tplSearch?.value || '').trim().toLowerCase();
      const cat = tplCatFilter?.value || 'all';
      const filtered = cachedTemplates.filter((t) => {
        if (cat !== 'all' && t.category !== cat) return false;
        if (q && !`${t.name} ${t.aliases} ${t.rawCategory}`.toLowerCase().includes(q)) return false;
        return true;
      });
      tplList.innerHTML = filtered.slice(0, 40).map((t) => `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:8px 10px;border:1px solid #e2e8f0;border-radius:8px;background:#fff;">
          <div>
            <strong>${esc(t.name)}</strong>
            <div class="text-muted" style="font-size:12px;">${esc(t.rawCategory)} · ĐVT: <strong>${esc(t.baseUnit)}</strong>${t.packUnits.length > 1 ? ` · Quy đổi: ${t.packUnits.map((u) => u.unit).join(', ')}` : ''}</div>
          </div>
          <button type="button" class="btn btn-xs btn-primary" data-pick-tpl="${esc(t.id)}">+ Chọn & Điền giá</button>
        </div>
      `).join('') || '<p class="text-muted">Không có mẫu chuẩn khớp từ khóa.</p>';
    }

    window.__vpRenderCustomCats = function() {
      if (!customCatParent || !customCatList || !state.merchantShop) return;
      if (customCatParent.options.length === 0) {
        (state.config.categories || []).forEach((c) => {
          const opt = document.createElement('option');
          opt.value = c.id;
          opt.textContent = `${c.icon} ${c.shortName}`;
          customCatParent.appendChild(opt);
        });
      }
      const cats = state.merchantShop.customCategories || [];
      customCatList.innerHTML = cats.length
        ? cats.map((c) => `
            <span class="chip" style="display:inline-flex;align-items:center;gap:6px;">
              🏷️ ${esc(c.name)} <small style="opacity:.7">(${esc(c.parentCategoryId)})</small>
              <button type="button" data-del-ccat="${esc(c.id)}" style="border:none;background:none;cursor:pointer;color:#dc2626;font-weight:700;">×</button>
            </span>
          `).join('')
        : '<span class="text-muted" style="font-size:12px;">Chưa có danh mục riêng nào. Tạp hóa có thể tạo thêm danh mục riêng ở trên!</span>';
    };

    document.getElementById('btnToggleTemplatePicker')?.addEventListener('click', () => {
      tplBox?.classList.toggle('hidden');
      if (tplBox && !tplBox.classList.contains('hidden')) renderTemplatePicker();
    });
    document.getElementById('btnCloseTemplatePicker')?.addEventListener('click', () => tplBox?.classList.add('hidden'));
    tplSearch?.addEventListener('input', renderTemplatePicker);
    tplCatFilter?.addEventListener('change', renderTemplatePicker);
    tplList?.addEventListener('click', async (ev) => {
      const btn = ev.target.closest('[data-pick-tpl]');
      if (!btn) return;
      const tpl = cachedTemplates.find((t) => t.id === btn.getAttribute('data-pick-tpl'));
      if (!tpl) return;
      const priceStr = prompt(`Nhập giá bán lẻ thực tế cho "${tpl.name}" (VNĐ / ${tpl.baseUnit}):`, '20000');
      if (priceStr === null) return;
      const price = Number(priceStr);
      if (!Number.isFinite(price) || price < 0) {
        showToast('Giá bán không hợp lệ.', 'error');
        return;
      }
      const stockStr = prompt(`Hiện có bao nhiêu ${tpl.baseUnit} "${tpl.name}"? (nhập 0 nếu đang hết hàng)`, '');
      if (stockStr === null) return;
      const stockQty = Number(stockStr);
      if (!stockStr.trim() || !Number.isFinite(stockQty) || stockQty < 0) {
        showToast('Số tồn kho không hợp lệ.', 'error');
        return;
      }
      try {
        const res = await apiRequest('/api/shops/me/products/from-template', {
          method: 'POST',
          auth: true,
          body: { templateId: tpl.id, price, stockQty }
        });
        state.merchantShop = res.shop;
        renderMerchantDashboard();
        executeSearch({ fitMap: false });
        showToast(`Đã đăng "${tpl.name}" vào bảng giá shop!`);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    document.getElementById('btnToggleCustomCatBox')?.addEventListener('click', () => {
      customCatBox?.classList.toggle('hidden');
      window.__vpRenderCustomCats();
    });
    document.getElementById('btnCloseCustomCatBox')?.addEventListener('click', () => customCatBox?.classList.add('hidden'));
    document.getElementById('customCategoryForm')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const name = document.getElementById('customCatName').value.trim();
      const parentCategoryId = customCatParent.value;
      if (!name) return;
      try {
        const res = await apiRequest('/api/shops/me/categories', {
          method: 'POST',
          auth: true,
          body: { name, parentCategoryId }
        });
        state.merchantShop.customCategories = res.customCategories;
        document.getElementById('customCatName').value = '';
        window.__vpRenderCustomCats();
        showToast(`Đã tạo danh mục riêng "${name}"!`);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
    customCatList?.addEventListener('click', async (ev) => {
      const btn = ev.target.closest('[data-del-ccat]');
      if (!btn) return;
      try {
        const res = await apiRequest(`/api/shops/me/categories/${encodeURIComponent(btn.getAttribute('data-del-ccat'))}`, {
          method: 'DELETE',
          auth: true
        });
        state.merchantShop.customCategories = res.customCategories;
        window.__vpRenderCustomCats();
        showToast('Đã xóa danh mục riêng.');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    document.getElementById('quickChips').addEventListener('click', (ev) => {
      const chip = ev.target.closest('[data-query]');
      if (!chip) return;
      const q = chip.getAttribute('data-query');
      if (state.filters.q.toLowerCase() === q.toLowerCase()) {
        searchInput.value = '';
        clearBtn.classList.add('hidden');
        state.filters.q = '';
        executeSearch({ fitMap: false });
      } else {
        searchInput.value = q;
        clearBtn.classList.remove('hidden');
        state.filters.q = q;
        executeSearch({ fitMap: true });
      }
    });

    // Category Filter Pills
    document.getElementById('categoryPills').addEventListener('click', (ev) => {
      const pill = ev.target.closest('[data-cat-filter]');
      if (!pill) return;
      state.filters.category = pill.getAttribute('data-cat-filter') || '';
      renderCategoryPills();
      executeSearch({ fitMap: true });
    });

    // Sort & Radius Controls
    document.getElementById('sortSelect').addEventListener('change', (ev) => {
      state.filters.sort = ev.target.value;
      executeSearch({ fitMap: false });
    });

    const radiusSlider = document.getElementById('radiusSlider');
    const debouncedRadius = debounce(() => executeSearch({ fitMap: false }), 160);
    radiusSlider.addEventListener('input', () => {
      state.filters.radiusKm = Number(radiusSlider.value) || 30;
      document.getElementById('radiusValueLabel').textContent = `${state.filters.radiusKm} km`;
      debouncedRadius();
    });

    document.getElementById('btnFitBounds').addEventListener('click', fitMapToResults);

    // Results List Delegated Actions
    document.getElementById('resultsList').addEventListener('click', (ev) => {
      const actionEl = ev.target.closest('[data-action]');
      if (!actionEl) return;
      const action = actionEl.getAttribute('data-action');
      const shopId = actionEl.getAttribute('data-shop-id');
      const prodId = actionEl.getAttribute('data-product-id');

      if (action === 'focus-shop') {
        focusShopOnMap(shopId);
      } else if (action === 'open-shop') {
        focusShopOnMap(shopId);
        openShopDetailDrawer(shopId);
      } else if (action === 'quick-add') {
        quickShopProductAction(shopId, prodId, false);
      } else if (action === 'quick-buy' || action === 'buy-now-shop') {
        quickShopProductAction(shopId, prodId, true);
      } else if (action === 'draw-route') {
        window.__vpDrawRoute(shopId);
      } else if (action === 'tag-search') {
        const tag = actionEl.getAttribute('data-tag') || '';
        searchInput.value = tag;
        clearBtn.classList.remove('hidden');
        state.filters.q = tag;
        executeSearch({ fitMap: true });
      }
    });

    // Shop Drawer Product Filter & Add/Buy Actions
    document.getElementById('drawerProductSearch').addEventListener('input', (ev) => {
      renderDrawerProducts(ev.target.value);
    });

    document.getElementById('drawerProductList').addEventListener('change', (ev) => {
      const sel = ev.target.closest('.drawer-unit-select');
      if (!sel) return;
      const prodId = sel.getAttribute('data-unit-for');
      const opt = sel.options[sel.selectedIndex];
      const uPrice = Number(opt.getAttribute('data-unit-price')) || 0;
      const priceEl = document.getElementById(`drawerPrice_${prodId}`);
      const unitEl = document.getElementById(`drawerUnitLbl_${prodId}`);
      if (priceEl) priceEl.textContent = formatVnd(uPrice);
      if (unitEl) unitEl.textContent = `/ ${sel.value}`;
    });

    document.getElementById('drawerProductList').addEventListener('click', (ev) => {
      const stepBtn = ev.target.closest('[data-qty-step]');
      if (stepBtn) {
        const delta = Number(stepBtn.getAttribute('data-qty-step'));
        const input = document.getElementById(stepBtn.getAttribute('data-target-qty'));
        if (input) {
          input.value = String(Math.max(1, (Number(input.value) || 1) + delta));
        }
        return;
      }

      const addBtn = ev.target.closest('[data-drawer-add]');
      const buyBtn = ev.target.closest('[data-drawer-buy]');
      const targetBtn = addBtn || buyBtn;
      if (!targetBtn || !state.activeDrawerShop) return;

      const prodId = targetBtn.getAttribute(addBtn ? 'data-drawer-add' : 'data-drawer-buy');
      const prod = state.activeDrawerProducts.find((p) => p.id === prodId);
      if (!prod) return;

      const qtyInput = document.getElementById(`drawerQty_${prodId}`);
      const qty = qtyInput ? Math.max(1, Number(qtyInput.value) || 1) : 1;
      const unitSel = document.querySelector(`.drawer-unit-select[data-unit-for="${CSS.escape(prodId)}"]`);
      const selectedUnit = unitSel ? unitSel.value : prod.unit;

      const ok = addProductToCart(state.activeDrawerShop, prod, qty, selectedUnit, {
        silent: Boolean(buyBtn)
      });
      if (ok && buyBtn) {
        closeModal('shopDrawerBackdrop');
        openCheckoutModal();
      }
    });

    document.getElementById('btnDrawerProceedCheckout').addEventListener('click', () => {
      closeModal('shopDrawerBackdrop');
      openCheckoutModal();
    });

    // Topbar Modal Triggers
    document.getElementById('btnOpenCart').addEventListener('click', openCheckoutModal);
    document.getElementById('btnOpenTracking').addEventListener('click', () => openTrackingModal());
    document.getElementById('btnOpenMerchant').addEventListener('click', () => openMerchantPortal());
    document.getElementById('btnBannerRegister').addEventListener('click', () => openMerchantPortal('register'));

    // Checkout Cart Actions & Payment Method Radio Cards
    document.getElementById('btnClearCart').addEventListener('click', () => {
      state.cart = { shopId: null, shopSnapshot: null, items: [] };
      persistAndRefreshCartBadges();
      renderCheckoutCart();
    });

    document.getElementById('checkoutItemsList').addEventListener('input', (ev) => {
      const noteEl = ev.target.closest('[data-cart-note]');
      if (!noteEl) return;
      const item = state.cart.items[Number(noteEl.getAttribute('data-cart-note'))];
      if (item) {
        item.note = noteEl.value.slice(0, 200);
        saveJson(STORAGE_KEYS.CART, state.cart);
      }
    });

    document.getElementById('checkoutPromoBox').addEventListener('click', (ev) => {
      if (ev.target.id === 'btnVerifyPoints' && window.SiriOtp) {
        window.SiriOtp.verify(document.getElementById('custPhone').value).then((tok) => {
          if (tok) refreshCheckoutPromoData();
        });
        return;
      }
      const chip = ev.target.closest('[data-voucher-code]');
      if (!chip) return;
      const code = chip.getAttribute('data-voucher-code');
      state.checkoutPromo.voucherCode = state.checkoutPromo.voucherCode === code ? '' : code;
      renderCheckoutCart();
    });
    document.getElementById('checkoutPromoBox').addEventListener('change', (ev) => {
      if (ev.target.id === 'chkUsePoints') {
        state.checkoutPromo.usePoints = ev.target.checked;
        renderCheckoutCart();
      }
    });
    document.getElementById('custPhone').addEventListener('change', () => refreshCheckoutPromoData());

    document.getElementById('checkoutItemsList').addEventListener('click', (ev) => {
      const stepBtn = ev.target.closest('[data-cart-delta]');
      if (stepBtn) {
        const idx = Number(stepBtn.getAttribute('data-cart-idx'));
        const delta = Number(stepBtn.getAttribute('data-cart-delta'));
        const item = state.cart.items[idx];
        if (item) {
          item.quantity += delta;
          if (item.quantity <= 0) state.cart.items.splice(idx, 1);
          if (!state.cart.items.length) {
            state.cart.shopId = null;
            state.cart.shopSnapshot = null;
          }
          persistAndRefreshCartBadges();
          renderCheckoutCart();
        }
        return;
      }

      const rmBtn = ev.target.closest('[data-cart-remove]');
      if (rmBtn) {
        const idx = Number(rmBtn.getAttribute('data-cart-remove'));
        state.cart.items.splice(idx, 1);
        if (!state.cart.items.length) {
          state.cart.shopId = null;
          state.cart.shopSnapshot = null;
        }
        persistAndRefreshCartBadges();
        renderCheckoutCart();
      }
    });

    document.querySelectorAll('input[name="paymentMethod"]').forEach((radio) => {
      radio.addEventListener('change', () => {
        document.querySelectorAll('.payment-card').forEach((card) => {
          card.classList.toggle('selected', card.getAttribute('data-payment-card') === radio.value);
        });
        renderCheckoutCart();
      });
    });

    document.getElementById('checkoutForm').addEventListener('submit', submitCheckoutOrder);

    // Order Tracking Modal Events
    document.getElementById('trackingSearchForm').addEventListener('submit', (ev) => {
      ev.preventDefault();
      lookupOrderByCode(document.getElementById('trackingCodeInput').value);
    });

    document.getElementById('recentOrdersChips').addEventListener('click', (ev) => {
      const chip = ev.target.closest('[data-track-code]');
      if (!chip) return;
      const code = chip.getAttribute('data-track-code');
      document.getElementById('trackingCodeInput').value = code;
      lookupOrderByCode(code);
    });

    // Merchant Portal Events
    document.querySelectorAll('[data-auth-tab]').forEach((btn) => {
      btn.addEventListener('click', () => switchAuthTab(btn.getAttribute('data-auth-tab')));
    });

    bindAlertBoxes();
    document.querySelectorAll('[data-dash-tab]').forEach((btn) => {
      btn.addEventListener('click', () => switchDashTab(btn.getAttribute('data-dash-tab')));
    });

    document.getElementById('demoShopButtons').addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-demo-login]');
      if (!btn) return;
      document.getElementById('loginIdentifier').value = btn.getAttribute('data-demo-login');
      const passEl = document.getElementById('loginPassword');
      passEl.value = btn.getAttribute('data-demo-pass') || '';
      passEl.focus();
      showToast('Đã điền SĐT cửa hàng mẫu! Nhập mật khẩu của bạn rồi bấm Đăng nhập.');
    });

    // V4.3: Shipping Mode toggles (FREE hides/dims fee input)
    const bindShipModeToggle = (modeId, feeId, groupId) => {
      const modeEl = document.getElementById(modeId);
      const feeEl = document.getElementById(feeId);
      const grpEl = document.getElementById(groupId);
      if (!modeEl || !feeEl) return;
      const sync = () => {
        const isFree = modeEl.value === 'FREE';
        feeEl.disabled = isFree;
        if (isFree) feeEl.value = 0;
        if (grpEl) grpEl.style.opacity = isFree ? '0.45' : '1';
      };
      modeEl.addEventListener('change', sync);
      sync();
    };
    bindShipModeToggle('regShippingMode', 'regShippingFee', 'regShippingFeeGroup');
    bindShipModeToggle('profShippingMode', 'profShippingFee', 'profShippingFeeGroup');

    // V4.3: Shopee-style Shop Notification Bell events
    const bellBtn = document.getElementById('btnShopNotifBell');
    const bellDrop = document.getElementById('shopNotifDropdown');
    if (bellBtn && bellDrop) {
      bellBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        bellDrop.classList.toggle('hidden');
        if (!bellDrop.classList.contains('hidden')) {
          pollShopNotifications(false);
        }
      });
      document.addEventListener('click', (ev) => {
        if (!bellDrop.classList.contains('hidden') && !bellDrop.contains(ev.target) && ev.target !== bellBtn) {
          bellDrop.classList.add('hidden');
        }
      });
    }
    const testChimeBtn = document.getElementById('btnTestNotifChime');
    if (testChimeBtn) {
      testChimeBtn.addEventListener('click', () => {
        playNotifChime();
        showToast('🔊 Đã bật âm báo đơn hàng mới!', 'success');
      });
    }
    const readAllBtn = document.getElementById('btnShopNotifReadAll');
    if (readAllBtn) {
      readAllBtn.addEventListener('click', async () => {
        try {
          await apiRequest('/api/shops/me/notifications/read-all', { method: 'PATCH', auth: true });
          pollShopNotifications(false);
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    }
    const notifListEl = document.getElementById('shopNotifList');
    if (notifListEl) {
      notifListEl.addEventListener('click', async (ev) => {
        const item = ev.target.closest('[data-shop-notif-id]');
        if (!item) return;
        const nId = item.getAttribute('data-shop-notif-id');
        try {
          await apiRequest(`/api/shops/me/notifications/${encodeURIComponent(nId)}/read`, {
            method: 'PATCH',
            auth: true
          });
          pollShopNotifications(false);
        } catch (_) {}
        if (bellDrop) bellDrop.classList.add('hidden');
        switchDashTab('orders');
        loadMerchantOrders();
      });
    }

    document.getElementById('merchantLoginForm').addEventListener('submit', handleMerchantLogin);
    document.getElementById('merchantRegisterForm').addEventListener('submit', handleMerchantRegister);
    document.getElementById('btnMerchantLogout').addEventListener('click', handleMerchantLogout);

    document.getElementById('btnDashFocusMap').addEventListener('click', () => {
      if (!state.merchantShop) return;
      closeModal('merchantModalBackdrop');
      focusShopOnMap(state.merchantShop.id);
    });

    // Registration & Profile Map Coordinate Pickers
    document.getElementById('btnRegPickOnMap').addEventListener('click', () => {
      const lat = Number(document.getElementById('regLat').value) || state.config.center.lat;
      const lng = Number(document.getElementById('regLng').value) || state.config.center.lng;
      startCoordinatePicker('reg_shop', { lat, lng }, 'merchantModalBackdrop');
    });

    document.getElementById('btnRegUseGps').addEventListener('click', () => {
      locateViaGps((lat, lng) => {
        document.getElementById('regLat').value = lat.toFixed(6);
        document.getElementById('regLng').value = lng.toFixed(6);
        updateShopDistanceBadge('regLat', 'regLng', 'regDistanceValidation');
      });
    });

    ['regLat', 'regLng'].forEach((id) => {
      document.getElementById(id).addEventListener('input', () => {
        updateShopDistanceBadge('regLat', 'regLng', 'regDistanceValidation');
      });
    });

    document.getElementById('btnProfPickOnMap').addEventListener('click', () => {
      const lat = Number(document.getElementById('profLat').value) || state.config.center.lat;
      const lng = Number(document.getElementById('profLng').value) || state.config.center.lng;
      startCoordinatePicker('prof_shop', { lat, lng }, 'merchantModalBackdrop');
    });

    ['profLat', 'profLng'].forEach((id) => {
      document.getElementById(id).addEventListener('input', () => {
        updateShopDistanceBadge('profLat', 'profLng', 'profDistanceValidation');
      });
    });

    document.getElementById('merchantProfileForm').addEventListener('submit', handleSaveMerchantProfile);

    // Product CRUD Form Events
    document.getElementById('btnToggleAddProduct').addEventListener('click', () => openProductForm(null));
    document.getElementById('btnCancelProductForm').addEventListener('click', () => {
      document.getElementById('productCrudForm').classList.add('hidden');
    });
    document.getElementById('btnResetProductForm').addEventListener('click', () => {
      document.getElementById('productCrudForm').classList.add('hidden');
    });
    document.getElementById('productCrudForm').addEventListener('submit', handleSaveProduct);

    document.getElementById('dashProductsList').addEventListener('click', (ev) => {
      const editBtn = ev.target.closest('[data-edit-prod]');
      if (editBtn) {
        const id = editBtn.getAttribute('data-edit-prod');
        const prod = (state.merchantShop?.products || []).find((p) => p.id === id);
        if (prod) openProductForm(prod);
        return;
      }
      const delBtn = ev.target.closest('[data-del-prod]');
      if (delBtn) {
        handleDeleteProduct(delBtn.getAttribute('data-del-prod'));
      }
    });

    // Merchant Orders Filter & Status Actions
    document.getElementById('btnRefreshShopOrders').addEventListener('click', loadMerchantOrders);

    document.getElementById('shopOrderFilterPills').addEventListener('click', (ev) => {
      const pill = ev.target.closest('[data-order-filter]');
      if (!pill) return;
      state.merchantOrderFilter = pill.getAttribute('data-order-filter');
      document.querySelectorAll('#shopOrderFilterPills .chip').forEach((c) => {
        c.classList.toggle('active', c.getAttribute('data-order-filter') === state.merchantOrderFilter);
      });
      renderMerchantOrdersList();
    });

    document.getElementById('dashOrdersList').addEventListener('click', (ev) => {
      const statusBtn = ev.target.closest('[data-next-status]');
      if (statusBtn) {
        updateMerchantOrderStatus(statusBtn.getAttribute('data-order-id'), {
          status: statusBtn.getAttribute('data-next-status')
        });
        return;
      }

      const payBtn = ev.target.closest('[data-next-pay]');
      if (payBtn) {
        const oid = payBtn.getAttribute('data-order-id');
        const patch = { paymentStatus: payBtn.getAttribute('data-next-pay') };
        const ord = (state.merchantOrders || []).find((o) => o.id === oid);
        if (patch.paymentStatus === 'PAID' && ord && ord.paymentMethod !== 'CASH_COD') {
          const receipts = collectBankReceipts(ord.totalAmount);
          if (!receipts) return;
          patch.receipts = receipts;
        }
        updateMerchantOrderStatus(oid, patch);
        return;
      }

      const routeBtn = ev.target.closest('[data-merchant-route]');
      if (routeBtn && state.merchantShop) {
        const ord = state.merchantOrders.find((o) => o.id === routeBtn.getAttribute('data-merchant-route'));
        if (ord) {
          closeModal('merchantModalBackdrop');
          drawRouteOnMap(
            state.merchantShop.lat,
            state.merchantShop.lng,
            state.merchantShop.shopName,
            ord.customerLat,
            ord.customerLng,
            `Khách: ${ord.customerName} (${ord.orderCode})`
          );
        }
      }
    });

    // Global Modal Close, Copy & VietQR Transfer Confirmation Delegation
    document.body.addEventListener('click', (ev) => {
      const closeBtn = ev.target.closest('[data-close-modal]');
      if (closeBtn) {
        closeModal(closeBtn.getAttribute('data-close-modal'));
        return;
      }

      if (ev.target.classList.contains('modal-backdrop')) {
        ev.target.classList.add('hidden');
        return;
      }

      const copyBtn = ev.target.closest('[data-copy-val]');
      if (copyBtn) {
        copyText(copyBtn.getAttribute('data-copy-val'), copyBtn.getAttribute('data-copy-lbl') || 'nội dung');
        return;
      }

      const confirmTransferBtn = ev.target.closest('[data-confirm-transfer]');
      if (confirmTransferBtn) {
        confirmCustomerBankTransfer(confirmTransferBtn.getAttribute('data-confirm-transfer'));
      }
    });

    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') {
        if (state.pickerMode) {
          stopCoordinatePicker(true);
        } else {
          closeAllModals();
        }
      }
    });
  }

  // --------------------------------------------------------------------------
  // Bootstrap Application
  // --------------------------------------------------------------------------
  async function bootstrap() {
    window.SiriApp = {
      state,
      apiRequest,
      esc,
      formatVnd,
      showToast,
      openModal,
      closeModal,
      getCategoryMeta,
      openShopDetailDrawer,
      addProductToCart,
      openCheckoutModal,
      reloadCartPrices,
      openMerchantPortal,
      executeSearch,
      searchFor(q) {
        document.getElementById('searchInput').value = q;
        state.filters.q = q;
        return executeSearch({ fitMap: true });
      },
      filterCategory(id) {
        state.filters.category = id;
        renderCategoryPills();
        return executeSearch({ fitMap: true });
      },
      invalidateMap() {
        if (state.map) setTimeout(() => state.map.invalidateSize(), 60);
      },
      async refreshMerchant() {
        const me = await apiRequest('/api/auth/me', { auth: true });
        state.merchantShop = me.shop;
        renderMerchantDashboard();
      }
    };
    try {
      const cfg = await apiRequest('/api/config');
      if (cfg && cfg.center) state.config.center = cfg.center;
      if (cfg && cfg.maxRadiusKm) state.config.maxRadiusKm = cfg.maxRadiusKm;
      if (cfg && Array.isArray(cfg.categories) && cfg.categories.length) state.config.categories = cfg.categories;
      if (cfg && Array.isArray(cfg.banks) && cfg.banks.length) state.config.banks = cfg.banks;
      if (cfg && Array.isArray(cfg.adminUnits50km)) {
        state.config.adminUnits50km = cfg.adminUnits50km;
        const dl = document.getElementById('communeSuggestions');
        if (dl && cfg.adminUnits50km.length) {
          dl.innerHTML = cfg.adminUnits50km
            .map((u) => {
              const label = u.legacyNames && u.legacyNames.length
                ? `${u.name}, TP. Đà Nẵng (${u.legacyNames.slice(0, 3).join(', ')} cũ)`
                : `${u.name}, TP. Đà Nẵng`;
              return `<option value="${esc(label)}"></option>`;
            })
            .join('');
        }
      }
      if (cfg && Array.isArray(cfg.demoShops)) state.config.demoShops = cfg.demoShops;
    } catch (_) {
      // Uses built-in Vinh Phú fallback config if /api/config hasn't responded yet
    }

    renderCategoryPills();
    populateSelectOptions();
    initMap();
    updateCustomerLocationUI();
    persistAndRefreshCartBadges();
    updateTrackedOrdersBadge();
    bindEvents();

    const startLink = bindMerchantLinks();
    await Promise.all([executeSearch({ fitMap: false }), restoreMerchantSession()]);
    document.dispatchEvent(new CustomEvent('siri:ready'));
    if (startLink) openMerchantLink(startLink);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrap);
  } else {
    bootstrap();
  }
})();

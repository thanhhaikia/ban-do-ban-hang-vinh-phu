'use strict';

/**
 * Reference directory of business households imported by Admin (e.g. from hkd.danang.gov.vn).
 * Entries are NOT member shops: they cannot log in, receive orders, show prices or contacts.
 */
const crypto = require('crypto');
const { CENTER, MAX_RADIUS_KM, findCategory } = require('./config');
const { haversineKm, roundKm } = require('./utils/geo');
const { normalizeVi } = require('./utils/text');
const { generateId } = require('./store');
const { cleanText } = require('./promo');

const HEADER_ALIASES = {
  name: ['ten', 'ten ho kinh doanh', 'ten hkd', 'ten co so', 'ten cua hang', 'name', 'ho kinh doanh'],
  address: ['dia chi', 'dia chi kinh doanh', 'dia diem kinh doanh', 'address', 'tru so'],
  businessLine: ['nganh nghe', 'nganh nghe kinh doanh', 'nganh hang', 'linh vuc', 'nganh', 'business line', 'mat hang'],
  commune: ['xa', 'phuong', 'xa phuong', 'phuong xa', 'commune', 'ward'],
  code: ['ma so', 'ma so hkd', 'ma so ho kinh doanh', 'so giay chung nhan', 'ma so thue', 'mst', 'so dkkd', 'code'],
  lat: ['lat', 'latitude', 'vi do'],
  lng: ['lng', 'lon', 'long', 'longitude', 'kinh do'],
  category: ['category', 'danh muc', 'nhom nganh']
};

function parseCsv(text) {
  const src = String(text || '').replace(/^\uFEFF/, '');
  const firstLine = src.split(/\r?\n/)[0] || '';
  const delim = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length
    ? ';'
    : (firstLine.match(/\t/g) || []).length > (firstLine.match(/,/g) || []).length
      ? '\t'
      : ',';
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delim) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      cell = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

function mapHeader(headerRow) {
  const map = {};
  headerRow.forEach((h, idx) => {
    const norm = normalizeVi(String(h || '')).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
    for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
      if (map[field] === undefined && aliases.includes(norm)) map[field] = idx;
    }
  });
  return map;
}

function guessCategory(text) {
  const t = normalizeVi(text || '');
  const rules = [
    ['an_vat_tra_sua', ['tra sua', 'an vat', 'banh trang', 'ca vien']],
    ['cafe', ['ca phe', 'cafe', 'giai khat', 'nuoc uong', 'an uong', 'nha hang', 'quan an']],
    ['dien_nuoc', ['dien nuoc', 'thiet bi dien', 'dien dan dung', 'dien tu', 'dien lanh', 'ong nuoc']],
    ['vat_tu', ['vat lieu xay dung', 'vlxd', 'xi mang', 'sat thep', 'vat tu', 'kim khi', 'son']],
    ['nong_san', ['nong san', 'phan bon', 'thuoc bao ve thuc vat', 'thuc an chan nuoi', 'giong cay', 'lua gao']],
    ['dua', ['dua']],
    ['tap_hoa', ['tap hoa', 'bach hoa', 'bia', 'ruou', 'thuoc la', 'banh keo', 'hang tieu dung', 'thuc pham']]
  ];
  for (const [id, words] of rules) {
    if (words.some((w) => t.includes(w)) && findCategory(id)) return id;
  }
  return '';
}

function importEntries(db, { csvText, rows, sourceName, sourceUrl, actor }) {
  let records = [];
  if (Array.isArray(rows)) {
    records = rows;
  } else {
    const table = parseCsv(csvText);
    if (table.length < 2) return { error: 'File không có dòng dữ liệu nào (cần 1 dòng tiêu đề + các dòng hộ kinh doanh).' };
    const header = mapHeader(table[0]);
    if (header.name === undefined) {
      return { error: 'Không tìm thấy cột tên hộ kinh doanh (đặt tiêu đề cột là "Tên" hoặc "Tên hộ kinh doanh").' };
    }
    records = table.slice(1).map((r) => {
      const o = {};
      for (const [field, idx] of Object.entries(header)) o[field] = r[idx];
      return o;
    });
  }
  if (records.length > 5000) return { error: 'Mỗi lần nhập tối đa 5.000 dòng.' };

  db.directoryEntries = Array.isArray(db.directoryEntries) ? db.directoryEntries : [];
  const batchId = generateId('batch');
  const now = new Date().toISOString();
  const seen = new Set(db.directoryEntries.map((e) => e.dedupeKey));
  const summary = { batchId, total: records.length, imported: 0, withLocation: 0, needsLocation: 0, duplicates: 0, outOfArea: 0, invalid: 0 };

  for (const rec of records) {
    const name = cleanText(rec && rec.name, 150);
    if (!name) {
      summary.invalid++;
      continue;
    }
    const address = cleanText(rec.address, 250);
    const rawCode = String(rec.code || '').replace(/\s+/g, '');
    const dedupeKey = crypto
      .createHash('sha256')
      .update(rawCode ? `code:${rawCode}` : `na:${normalizeVi(name)}|${normalizeVi(address)}`)
      .digest('hex')
      .slice(0, 32);
    if (seen.has(dedupeKey)) {
      summary.duplicates++;
      continue;
    }
    const lat = Number(String(rec.lat === undefined ? '' : rec.lat).replace(',', '.'));
    const lng = Number(String(rec.lng === undefined ? '' : rec.lng).replace(',', '.'));
    const hasCoords = String(rec.lat || '').trim() !== '' && String(rec.lng || '').trim() !== '' && Number.isFinite(lat) && Number.isFinite(lng);
    if (hasCoords && haversineKm(CENTER.lat, CENTER.lng, lat, lng) > MAX_RADIUS_KM) {
      summary.outOfArea++;
      continue;
    }
    const businessLine = cleanText(rec.businessLine, 200);
    const explicitCat = findCategory(String(rec.category || '').trim());
    seen.add(dedupeKey);
    db.directoryEntries.push({
      id: generateId('hkd'),
      batchId,
      dedupeKey,
      name,
      address,
      commune: cleanText(rec.commune, 80),
      businessLine,
      category: explicitCat ? explicitCat.id : guessCategory(`${businessLine} ${name}`),
      lat: hasCoords ? lat : null,
      lng: hasCoords ? lng : null,
      // The registration/tax code is never stored in full nor exposed publicly
      codeHint: rawCode ? `…${rawCode.slice(-3)}` : '',
      sourceName: cleanText(sourceName, 80) || 'hkd.danang.gov.vn',
      sourceUrl: /^https:\/\/[^\s<>"]+$/i.test(String(sourceUrl || '')) ? String(sourceUrl) : '',
      // Imported records stay hidden until Admin reviews the source and publishes the batch
      status: hasCoords ? 'HIDDEN' : 'NEEDS_LOCATION',
      importedBy: actor || 'admin',
      importedAt: now
    });
    summary.imported++;
    if (hasCoords) summary.withLocation++;
    else summary.needsLocation++;
  }
  return { summary };
}

function formatPublic(entry, refLat, refLng) {
  const cat = findCategory(entry.category);
  return {
    id: entry.id,
    name: entry.name,
    address: entry.address,
    commune: entry.commune,
    businessLine: entry.businessLine,
    category: entry.category,
    categoryName: cat ? cat.name : '',
    lat: entry.lat,
    lng: entry.lng,
    distanceKm: roundKm(haversineKm(refLat, refLng, entry.lat, entry.lng)),
    sourceName: entry.sourceName,
    importedAt: entry.importedAt,
    isVerifiedMember: false,
    canOrderOnline: false,
    label: 'Điểm kinh doanh tham khảo · Chưa xác thực · Chưa nhận đặt online'
  };
}

function listPublic(db, { lat, lng, radiusKm, q, category, limit = 300 }) {
  const needle = normalizeVi(q || '');
  return (db.directoryEntries || [])
    .filter((e) => e.status === 'VISIBLE' && Number.isFinite(e.lat) && Number.isFinite(e.lng))
    .filter((e) => !category || e.category === category)
    .filter((e) => !needle || normalizeVi(`${e.name} ${e.businessLine} ${e.address}`).includes(needle))
    .map((e) => formatPublic(e, lat, lng))
    .filter((e) => e.distanceKm <= radiusKm)
    .sort((a, b) => a.distanceKm - b.distanceKm)
    .slice(0, limit);
}

function inCoverage(lat, lng) {
  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 &&
    haversineKm(CENTER.lat, CENTER.lng, lat, lng) <= MAX_RADIUS_KM;
}

module.exports = {
  inCoverage, parseCsv, importEntries, listPublic, formatPublic };

'use strict';

const fs = require('fs');
const path = require('path');
const { normalizeVi } = require('./text');

const CSV_PATH = path.join(__dirname, '..', 'data', 'danh-muc-mat-hang-mau.csv');

const CATEGORY_MAP = {
  'bia - nước ngọt': 'tap_hoa',
  'tạp hóa': 'tap_hoa',
  'nước dừa - trái dừa': 'nuoc_dua',
  'ăn vặt - trà sữa': 'an_vat_tra_sua',
  'cafe - giải khát': 'cafe',
  'điện nước': 'dien_nuoc',
  'nông nghiệp - vật tư': 'vat_tu',
  'dịch vụ địa phương': 'ho_kinh_doanh'
};

const RESTRICTED_PATTERNS = ['thuốc lá', 'thuốc trừ sâu', 'đổ xăng lẻ'];

let cachedTemplates = null;

function parseCsvLine(line) {
  const fields = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      fields.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current.trim());
  return fields;
}

function parsePackUnits(rawPack, baseUnit) {
  const units = [{ unit: baseUnit || 'Cái', conversionFactor: 1 }];
  if (!rawPack) return units;
  const parts = String(rawPack)
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
  for (const part of parts) {
    const [unitName, factorStr] = part.split(':').map((s) => s.trim());
    const factor = Number(factorStr);
    if (unitName && Number.isFinite(factor) && factor > 0) {
      units.push({
        unit: unitName,
        conversionFactor: factor
      });
    }
  }
  return units;
}

function loadCatalogTemplates() {
  if (cachedTemplates) return cachedTemplates;
  if (!fs.existsSync(CSV_PATH)) {
    cachedTemplates = [];
    return cachedTemplates;
  }

  const raw = fs.readFileSync(CSV_PATH, 'utf8').replace(/^\uFEFF/, '');
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    cachedTemplates = [];
    return cachedTemplates;
  }

  const items = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    if (cols.length < 4) continue;
    const [
      csvCategory,
      productName,
      aliasesRaw,
      baseUnit,
      packUnitsRaw = '',
      priceRaw = '',
      priceUpdatedAt = ''
    ] = cols;

    if (!productName) continue;
    const catKey = csvCategory.toLowerCase().trim();
    const category = CATEGORY_MAP[catKey] || 'tap_hoa';
    const aliases = aliasesRaw
      ? aliasesRaw
          .split(';')
          .map((s) => s.trim())
          .filter(Boolean)
      : [];
    const packUnits = parsePackUnits(packUnitsRaw, baseUnit);
    const lowerName = productName.toLowerCase();
    const restricted = RESTRICTED_PATTERNS.some((p) => lowerName.includes(p));
    const parsedPrice = priceRaw && Number.isFinite(Number(priceRaw)) ? Math.round(Number(priceRaw)) : null;

    const tplId = `tpl_${String(i).padStart(3, '0')}`;
    items.push({
      id: tplId,
      templateId: tplId,
      rawCategory: csvCategory,
      csvCategory,
      category,
      name: productName,
      aliases: aliases.join('; '),
      aliasList: aliases,
      keywords: aliases.join(', '),
      baseUnit: baseUnit || 'Cái',
      packUnits,
      defaultPrice: parsedPrice,
      priceUpdatedAt: priceUpdatedAt || null,
      restricted,
      searchNorm: normalizeVi(`${productName} ${aliases.join(' ')} ${csvCategory}`)
    });
  }

  cachedTemplates = items;
  return cachedTemplates;
}

function buildUnitOptionsFromTemplate(template, basePrice) {
  const safeBase = Math.max(0, Math.round(Number(basePrice) || 0));
  return (template.packUnits || [{ unit: template.baseUnit, conversionFactor: 1 }]).map(
    (pu) => {
      const rawPrice = safeBase * pu.conversionFactor;
      const roundedPrice =
        rawPrice >= 1000 ? Math.round(rawPrice / 500) * 500 : Math.round(rawPrice);
      return {
        unit: pu.unit,
        price: roundedPrice,
        conversionFactor: pu.conversionFactor,
        note: pu.conversionFactor !== 1 ? `Quy đổi ${pu.conversionFactor} ${template.baseUnit}` : ''
      };
    }
  );
}

module.exports = {
  CSV_PATH,
  CATEGORY_MAP,
  loadCatalogTemplates,
  parseCsvLine,
  parsePackUnits,
  buildUnitOptionsFromTemplate
};

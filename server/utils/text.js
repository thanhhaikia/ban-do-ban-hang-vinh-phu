'use strict';

function stripAccents(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

function normalizeVi(str) {
  return stripAccents(str)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function toUpperAsciiName(str) {
  return stripAccents(str)
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const SYNONYM_GROUPS = [
  ['cafe', 'ca phe', 'caphe', 'coffee'],
  ['ong nuoc', 'ong nhua', 'ong pvc', 'phu kien nuoc'],
  ['bong den', 'den led', 'den chieu sang'],
  ['nuoc ngot', 'nuoc giai khat', 'giai khat'],
  ['xi mang', 'ximang'],
  ['day dien', 'cap dien'],
  ['thung bia', 'bia thung', 'bia lon'],
  ['dau phung', 'dau lac']
];

function expandSynonyms(normalizedText) {
  if (!normalizedText) return '';
  const padded = ` ${normalizedText} `;
  const extras = [];

  for (const group of SYNONYM_GROUPS) {
    const hit = group.some((term) => padded.includes(` ${term} `));
    if (hit) {
      extras.push(...group);
    }
  }

  return extras.length > 0 ? `${normalizedText} ${extras.join(' ')}` : normalizedText;
}

function tokenizeQuery(query) {
  const norm = normalizeVi(query);
  if (!norm) return { normalizedQuery: '', tokens: [] };
  const tokens = norm.split(' ').filter(Boolean);
  return { normalizedQuery: norm, tokens };
}

function formatKeywordsString(keywords) {
  if (!keywords) return '';
  if (Array.isArray(keywords)) {
    return keywords
      .map((k) => String(k).trim())
      .filter(Boolean)
      .join(', ');
  }
  return String(keywords)
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean)
    .join(', ');
}

function parseKeywordList(keywords) {
  const formatted = formatKeywordsString(keywords);
  if (!formatted) return [];
  return formatted.split(',').map((k) => k.trim()).filter(Boolean);
}

function buildProductSearchIndex(product, shop = null) {
  const unitOptText = Array.isArray(product.unitOptions)
    ? product.unitOptions
        .map((u) => (typeof u === 'string' ? u : u && u.unit ? u.unit : ''))
        .join(' ')
    : '';

  const skuNorm = normalizeVi(product.sku);
  const nameNorm = expandSynonyms(normalizeVi(product.name));
  const keywordsNorm = expandSynonyms(normalizeVi(formatKeywordsString(product.keywords)));
  const brandNorm = normalizeVi(product.brand);
  const categoryNorm = normalizeVi(product.category);
  const unitNorm = normalizeVi(`${product.unit || ''} ${unitOptText}`);
  const specNorm = expandSynonyms(normalizeVi(product.spec));
  const shopNorm = shop
    ? expandSynonyms(normalizeVi(`${shop.shopName || ''} ${shop.category || ''}`))
    : '';

  const fullText = expandSynonyms(
    [skuNorm, nameNorm, keywordsNorm, brandNorm, categoryNorm, unitNorm, specNorm, shopNorm]
      .filter(Boolean)
      .join(' ')
  );

  return {
    skuNorm,
    nameNorm,
    keywordsNorm,
    brandNorm,
    unitNorm,
    fullText
  };
}

function buildShopSearchText(shop) {
  return expandSynonyms(
    normalizeVi(
      [
        shop.shopName,
        shop.description,
        shop.category,
        shop.commune,
        shop.address,
        shop.ownerName
      ]
        .filter(Boolean)
        .join(' ')
    )
  );
}

function matchesAllTokens(haystack, tokens) {
  if (!tokens.length) return true;
  if (!haystack) return false;
  const words = haystack.split(' ').filter(Boolean);
  return tokens.every((token) => {
    const hasDigit = /\d/.test(token);
    if (hasDigit) {
      return words.some((w) => w.includes(token));
    }
    return words.some(
      (w) => w === token || (token.length >= 3 && w.startsWith(token))
    );
  });
}

function scoreProductMatch(product, shop, tokens, normalizedQuery) {
  if (!tokens.length) return 1;
  const idx = buildProductSearchIndex(product, shop);
  if (!matchesAllTokens(idx.fullText, tokens)) {
    return 0;
  }

  let score = 10;
  if (idx.nameNorm.includes(normalizedQuery)) score += 40;
  if (matchesAllTokens(idx.nameNorm, tokens)) score += 25;
  if (idx.keywordsNorm.includes(normalizedQuery)) score += 20;
  if (matchesAllTokens(`${idx.nameNorm} ${idx.unitNorm}`, tokens)) score += 15;
  if (idx.brandNorm && tokens.some((t) => idx.brandNorm.includes(t))) score += 10;
  if (product.inStock !== false && Number(product.stockQty) > 0) score += 5;

  return score;
}

module.exports = {
  stripAccents,
  normalizeVi,
  toUpperAsciiName,
  expandSynonyms,
  tokenizeQuery,
  formatKeywordsString,
  parseKeywordList,
  buildProductSearchIndex,
  buildShopSearchText,
  matchesAllTokens,
  scoreProductMatch
};

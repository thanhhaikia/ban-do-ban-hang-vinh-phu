'use strict';

const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

// Each collection is one SQLite table: indexed control columns + the full record as JSON.
const COLLECTIONS = {
  shops: { table: 'shops', key: (r) => r.id, shopId: (r) => r.id, status: (r) => r.verificationStatus, phone: (r) => r.phone },
  products: { table: 'products', key: (r) => r.id, shopId: (r) => r.shopId, status: (r) => (r.inStock === false ? 'OUT' : 'IN') },
  orders: { table: 'orders', key: (r) => r.id, shopId: (r) => r.shopId, status: (r) => r.status, phone: (r) => r.customerPhone, code: (r) => r.orderCode },
  notifications: { table: 'notifications', key: (r) => r.id, shopId: (r) => (r.recipientType === 'SHOP' ? r.recipientId : null), status: (r) => r.type, code: (r) => r.orderCode },
  searchMisses: { table: 'search_misses', key: (r) => String(r.query || '').toLowerCase(), code: (r) => r.query },
  auditLogs: { table: 'audit_logs', key: (r) => r.id, shopId: (r) => r.shopId, status: (r) => r.action },
  vouchers: { table: 'vouchers', key: (r) => r.id, shopId: (r) => r.shopId, status: (r) => r.status, code: (r) => r.code },
  voucherRedemptions: { table: 'voucher_redemptions', key: (r) => r.id, shopId: (r) => r.shopId, status: (r) => r.status, phone: (r) => r.customerPhone, code: (r) => r.voucherId },
  pointsLedger: { table: 'points_ledger', key: (r) => r.id, shopId: (r) => r.shopId, status: (r) => r.type, phone: (r) => r.customerPhone, code: (r) => r.eventKey },
  directoryEntries: { table: 'directory_entries', key: (r) => r.id, status: (r) => r.status, code: (r) => r.batchId },
  errands: { table: 'errands', key: (r) => r.id, shopId: (r) => r.shopId, status: (r) => r.status, phone: (r) => r.customerPhone, code: (r) => r.code },
  otpChallenges: { table: 'otp_challenges', key: (r) => r.id, status: (r) => (r.consumedAt ? 'CONSUMED' : r.sendStatus), phone: (r) => r.phone, code: (r) => r.purpose },
  phoneSessions: { table: 'phone_sessions', key: (r) => r.id, status: (r) => (r.revokedAt ? 'REVOKED' : 'ACTIVE'), phone: (r) => r.phone },
  aiUsageLedger: { table: 'ai_usage_ledger', key: (r) => r.id, status: (r) => r.status, code: (r) => r.kind },
  prizeClaims: { table: 'prize_claims', key: (r) => r.id, shopId: (r) => r.shopId, status: (r) => r.status, phone: (r) => r.customerPhone, code: (r) => r.orderCode },
  telegramLinks: { table: 'telegram_links', key: (r) => r.id, shopId: (r) => r.shopId, status: (r) => (r.chatId ? 'LINKED' : 'NONE') },
  telegramOutbox: { table: 'telegram_outbox', key: (r) => r.id, shopId: (r) => r.shopId, status: (r) => r.status, code: (r) => r.dedupeKey },
  pushSubscriptions: { table: 'push_subscriptions', key: (r) => r.id, shopId: (r) => r.shopId, status: () => 'ACTIVE', code: (r) => r.endpointHash }
};
const COLLECTION_NAMES = Object.keys(COLLECTIONS);

let conn = null;
let connPath = null;
// table -> Map(key -> serialized row) of what is currently persisted
let persisted = null;

function open(dbPath) {
  if (conn && connPath === dbPath) return conn;
  if (conn) close();
  fs.mkdirSync(path.dirname(dbPath), { recursive: true, mode: 0o700 });
  // the data directory holds customer data: owner-only. In production a shared / symlinked / foreign directory is refused.
  const dir = path.dirname(dbPath);
  const st = fs.lstatSync(dir);
  const shared = st.isSymbolicLink() || (st.mode & 0o002) || (typeof process.getuid === 'function' && st.uid !== process.getuid());
  if (shared && process.env.NODE_ENV === 'production') throw new Error(`DB directory ${dir} must be a private, non-symlinked directory owned by this user`);
  if (!shared && st.mode & 0o077) fs.chmodSync(dir, 0o700);
  conn = new Database(dbPath);
  for (const f of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]) {
    try {
      fs.chmodSync(f, 0o600);
    } catch (_) {}
  }
  connPath = dbPath;
  conn.pragma('journal_mode = WAL');
  conn.pragma('synchronous = FULL');
  conn.pragma('foreign_keys = ON');
  conn.pragma('busy_timeout = 5000');
  conn.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  for (const name of COLLECTION_NAMES) {
    const t = COLLECTIONS[name].table;
    conn.exec(
      `CREATE TABLE IF NOT EXISTS ${t} (
        id TEXT PRIMARY KEY,
        pos INTEGER NOT NULL,
        shop_id TEXT,
        status TEXT,
        phone TEXT,
        code TEXT,
        updated_at TEXT,
        data TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_${t}_shop ON ${t}(shop_id);
      CREATE INDEX IF NOT EXISTS idx_${t}_status ON ${t}(status);
      CREATE INDEX IF NOT EXISTS idx_${t}_phone ON ${t}(phone);
      CREATE INDEX IF NOT EXISTS idx_${t}_code ON ${t}(code);`
    );
  }
  conn.exec(
    `CREATE TABLE IF NOT EXISTS route_cache (
      cache_key TEXT PRIMARY KEY,
      created_at INTEGER NOT NULL,
      data TEXT NOT NULL
    )`
  );
  persisted = null;
  return conn;
}

function close() {
  if (conn) {
    try {
      conn.close();
    } catch (_) {}
  }
  conn = null;
  connPath = null;
  persisted = null;
}

function hasData(dbPath) {
  const c = open(dbPath);
  return Boolean(c.prepare('SELECT 1 FROM meta LIMIT 1').get());
}

function readAll(dbPath) {
  const c = open(dbPath);
  const db = { meta: {} };
  persisted = {};
  for (const row of c.prepare('SELECT key, value FROM meta').all()) {
    db.meta[row.key] = JSON.parse(row.value);
  }
  for (const name of COLLECTION_NAMES) {
    const t = COLLECTIONS[name].table;
    const rows = c.prepare(`SELECT id, pos, data FROM ${t} ORDER BY pos ASC`).all();
    const map = new Map();
    db[name] = rows.map((r) => {
      map.set(r.id, `${r.pos}|${r.data}`);
      return JSON.parse(r.data);
    });
    persisted[t] = map;
  }
  return db;
}

function str(v) {
  return v === undefined || v === null ? null : String(v);
}

// Persist the whole in-memory state in ONE transaction; only changed rows are written.
function writeAll(dbPath, db, metaToWrite) {
  const c = open(dbPath);
  if (!persisted) {
    persisted = {};
    for (const name of COLLECTION_NAMES) {
      const t = COLLECTIONS[name].table;
      const map = new Map();
      for (const r of c.prepare(`SELECT id, pos, data FROM ${t}`).all()) map.set(r.id, `${r.pos}|${r.data}`);
      persisted[t] = map;
    }
  }
  const nextPersisted = {};
  const tx = c.transaction(() => {
    c.prepare('DELETE FROM meta').run();
    const insMeta = c.prepare('INSERT INTO meta (key, value) VALUES (?, ?)');
    for (const [k, v] of Object.entries(metaToWrite || {})) {
      if (v !== undefined) insMeta.run(k, JSON.stringify(v));
    }
    for (const name of COLLECTION_NAMES) {
      const def = COLLECTIONS[name];
      const t = def.table;
      const before = persisted[t] || new Map();
      const after = new Map();
      const upsert = c.prepare(
        `INSERT INTO ${t} (id, pos, shop_id, status, phone, code, updated_at, data)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET pos=excluded.pos, shop_id=excluded.shop_id, status=excluded.status,
           phone=excluded.phone, code=excluded.code, updated_at=excluded.updated_at, data=excluded.data`
      );
      const rows = Array.isArray(db[name]) ? db[name] : [];
      rows.forEach((rec, pos) => {
        if (!rec) return;
        const id = str(def.key(rec));
        if (!id) throw new Error(`Bản ghi ${name} thiếu khóa chính`);
        if (after.has(id)) throw new Error(`Trùng khóa chính ${name}:${id}`);
        const data = JSON.stringify(rec);
        const sig = `${pos}|${data}`;
        after.set(id, sig);
        if (before.get(id) === sig) return;
        upsert.run(
          id,
          pos,
          def.shopId ? str(def.shopId(rec)) : null,
          def.status ? str(def.status(rec)) : null,
          def.phone ? str(def.phone(rec)) : null,
          def.code ? str(def.code(rec)) : null,
          str(rec.updatedAt || rec.createdAt || rec.at || rec.lastSearchedAt),
          data
        );
      });
      const del = c.prepare(`DELETE FROM ${t} WHERE id = ?`);
      for (const id of before.keys()) {
        if (!after.has(id)) del.run(id);
      }
      nextPersisted[t] = after;
    }
  });
  tx();
  persisted = nextPersisted;
}

function routeCacheGet(dbPath, key, maxAgeMs) {
  const c = open(dbPath);
  const row = c.prepare('SELECT created_at, data FROM route_cache WHERE cache_key = ?').get(key);
  if (!row || Date.now() - row.created_at > maxAgeMs) return null;
  try {
    return JSON.parse(row.data);
  } catch (_) {
    return null;
  }
}

function routeCacheSet(dbPath, key, value, maxAgeMs) {
  const c = open(dbPath);
  c.prepare('DELETE FROM route_cache WHERE created_at < ?').run(Date.now() - maxAgeMs);
  c.prepare(
    'INSERT INTO route_cache (cache_key, created_at, data) VALUES (?, ?, ?) ON CONFLICT(cache_key) DO UPDATE SET created_at=excluded.created_at, data=excluded.data'
  ).run(key, Date.now(), JSON.stringify(value));
}

function backup(dbPath, destPath) {
  return open(dbPath).backup(destPath);
}

module.exports = { COLLECTION_NAMES, open, close, hasData, readAll, writeAll, routeCacheGet, routeCacheSet, backup };

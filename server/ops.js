'use strict';

/**
 * V4.6.2 operations helpers: reverse-proxy trust setting and verified SQLite backup / restore.
 */
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

// TRUST_PROXY: unset/false = direct connections; a number = hops of trusted proxies (e.g. 1 behind nginx);
// otherwise a comma list of addresses/subnets ("loopback", "10.0.0.0/8").
function parseTrustProxy(v) {
  if (v === undefined || v === null) return false;
  const s = String(v).trim();
  if (!s || s === 'false' || s === '0') return false;
  if (s === 'true') return true;
  if (/^\d+$/.test(s)) return Number(s);
  return s.split(',').map((x) => x.trim()).filter(Boolean);
}

function verifyBackup(file) {
  const d = new Database(file, { readonly: true, fileMustExist: true });
  try {
    const r = d.pragma('integrity_check', { simple: true });
    if (r !== 'ok') throw new Error(`BACKUP_CORRUPT: ${r}`);
    const tables = d.prepare("SELECT count(*) AS c FROM sqlite_master WHERE type = 'table'").get().c;
    if (!tables) throw new Error('BACKUP_EMPTY');
    return { ok: true, tables };
  } finally {
    d.close();
  }
}

function listBackups(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => /^db-.*\.sqlite$/.test(f))
    .sort()
    .reverse()
    .map((f) => {
      const st = fs.statSync(path.join(dir, f));
      return { file: f, size: st.size, at: st.mtime.toISOString() };
    });
}

// Online backup through SQLite's backup API (consistent even while the server is writing)
async function backupDb(dbPath, dir, keep = 14) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = path.join(dir, `db-${stamp}.sqlite`);
  const src = new Database(dbPath, { readonly: true, fileMustExist: true });
  try {
    await src.backup(dest);
  } finally {
    src.close();
  }
  fs.chmodSync(dest, 0o600);
  const check = verifyBackup(dest);
  for (const old of listBackups(dir).slice(Math.max(1, keep))) fs.rmSync(path.join(dir, old.file), { force: true });
  return { file: path.basename(dest), path: dest, size: fs.statSync(dest).size, tables: check.tables };
}

// Restore must run with the server stopped: verify the copy first, then swap it in atomically
function restoreDb(file, dbPath) {
  verifyBackup(file);
  for (const ext of ['-wal', '-shm']) fs.rmSync(dbPath + ext, { force: true });
  const tmp = `${dbPath}.restore-tmp`;
  fs.copyFileSync(file, tmp);
  fs.renameSync(tmp, dbPath);
  return verifyBackup(dbPath);
}

const backupDir = (dbPath) => process.env.BACKUP_DIR || path.join(path.dirname(dbPath), 'backups');

module.exports = { parseTrustProxy, verifyBackup, listBackups, backupDb, restoreDb, backupDir };

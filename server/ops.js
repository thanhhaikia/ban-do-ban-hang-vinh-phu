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
  // "true" trusts every hop, so any client could fake X-Forwarded-For and dodge the rate limits
  if (s === 'true') throw new Error('TRUST_PROXY=true không an toàn: đặt số proxy (vd 1) hoặc danh sách subnet của proxy.');
  if (/^\d+$/.test(s)) return Number(s);
  return s.split(',').map((x) => x.trim()).filter(Boolean);
}

// tables every application database must have (a valid SQLite file from another app is refused)
const REQUIRED_TABLES = ['shops', 'products', 'orders', 'notifications', 'audit_logs', 'errands', 'points_ledger'];

function verifyBackup(file) {
  const d = new Database(file, { readonly: true, fileMustExist: true });
  try {
    const r = d.pragma('integrity_check', { simple: true });
    if (r !== 'ok') throw new Error(`BACKUP_CORRUPT: ${r}`);
    const names = new Set(d.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((x) => x.name));
    const missing = REQUIRED_TABLES.filter((t) => !names.has(t));
    if (missing.length) throw new Error(`BACKUP_SCHEMA_MISMATCH: thiếu bảng ${missing.join(', ')}`);
    return { ok: true, tables: names.size };
  } finally {
    d.close();
  }
}

// The running server holds <db>.lock with its pid; restore refuses while that process is alive
const lockPath = (dbPath) => `${dbPath}.lock`;
function writeServerLock(dbPath) {
  fs.writeFileSync(lockPath(dbPath), String(process.pid));
  const release = () => {
    try {
      if (fs.readFileSync(lockPath(dbPath), 'utf8') === String(process.pid)) fs.rmSync(lockPath(dbPath), { force: true });
    } catch (_) {
      /* already gone */
    }
  };
  process.once('exit', release);
  for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => process.exit(0));
}
function serverRunning(dbPath) {
  try {
    const pid = Number(fs.readFileSync(lockPath(dbPath), 'utf8'));
    if (!pid) return false;
    process.kill(pid, 0);
    return pid;
  } catch (err) {
    return err && err.code === 'EPERM';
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
async function backupDb(dbPath, dir, keepRaw = 14) {
  const k = Number(keepRaw);
  const keep = Number.isInteger(k) && k >= 1 ? k : 14;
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
  for (const old of listBackups(dir).slice(keep)) fs.rmSync(path.join(dir, old.file), { force: true });
  return { file: path.basename(dest), path: dest, size: fs.statSync(dest).size, tables: check.tables };
}

// Restore: server must be stopped; the backup is verified, the current database is saved first, then swapped atomically
async function restoreDb(file, dbPath) {
  verifyBackup(file);
  const pid = serverRunning(dbPath);
  if (pid) throw new Error(`SERVER_RUNNING: máy chủ (pid ${pid}) đang chạy, hãy dừng trước khi khôi phục`);
  let safety = null;
  if (fs.existsSync(dbPath)) {
    safety = `${dbPath}.pre-restore-${new Date().toISOString().replace(/[:.]/g, '-')}`;
    const cur = new Database(dbPath, { fileMustExist: true });
    try {
      await cur.backup(safety);
    } finally {
      cur.close();
    }
  }
  for (const ext of ['-wal', '-shm']) fs.rmSync(dbPath + ext, { force: true });
  const tmp = `${dbPath}.restore-tmp`;
  fs.rmSync(tmp, { force: true });
  fs.copyFileSync(file, tmp, fs.constants.COPYFILE_EXCL);
  const fd = fs.openSync(tmp, 'r+');
  fs.fsyncSync(fd);
  fs.closeSync(fd);
  fs.renameSync(tmp, dbPath);
  return { ...verifyBackup(dbPath), safety };
}

const backupDir = (dbPath) => process.env.BACKUP_DIR || path.join(path.dirname(dbPath), 'backups');

module.exports = { parseTrustProxy, verifyBackup, listBackups, backupDb, restoreDb, backupDir, writeServerLock, serverRunning, lockPath, REQUIRED_TABLES };

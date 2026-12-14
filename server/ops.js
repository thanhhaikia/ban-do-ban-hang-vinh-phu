const crypto = require('crypto');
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

// Exclusive database lock = an OS file lock (fcntl, taken by SQLite with BEGIN EXCLUSIVE in locking_mode=EXCLUSIVE)
// on <db>.lock.sqlite, held for the whole life of the server/restore. The kernel drops it when the process dies,
// so there is no stale-lock cleanup at all. <db>.lock only records who holds it (informational).
// The lock database is never deleted (deleting it could let two processes lock different inodes).
// one lock per real file: symlinked / relative / aliased paths to the same database share it
function realDb(dbPath) {
  try {
    return fs.realpathSync(dbPath);
  } catch (_) {
    try {
      return path.join(fs.realpathSync(path.dirname(path.resolve(dbPath))), path.basename(dbPath));
    } catch (__) {
      return path.resolve(dbPath);
    }
  }
}
const lockPath = (dbPath) => `${realDb(dbPath)}.lock`;
const lockDbPath = (dbPath) => `${realDb(dbPath)}.lock.sqlite`;
function refuseOddFile(p) {
  try {
    const st = fs.lstatSync(p);
    if (!st.isFile()) throw new Error(`LOCK_UNSAFE: ${p} không phải file thường (symlink?)`);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
}
function lockHolder(dbPath) {
  try {
    const [pid, label] = fs.readFileSync(lockPath(dbPath), 'utf8').split(':');
    return { pid: Number(pid) || -1, label: label || 'unknown' };
  } catch (_) {
    return { pid: -1, label: 'unknown' };
  }
}
// keeps every lock connection reachable: a garbage-collected connection would close and silently drop the OS lock
const heldLocks = new Set();
function acquireLock(dbPath, label) {
  refuseOddFile(lockDbPath(dbPath));
  refuseOddFile(lockPath(dbPath));
  const ldb = new Database(lockDbPath(dbPath), { timeout: 0 });
  try {
    ldb.pragma('locking_mode = EXCLUSIVE');
    ldb.exec('BEGIN EXCLUSIVE');
  } catch (err) {
    ldb.close();
    if (err.code === 'SQLITE_BUSY' || err.code === 'SQLITE_LOCKED') {
      const h = lockHolder(dbPath);
      throw new Error(`SERVER_RUNNING: database đang được dùng bởi pid ${h.pid} (${h.label})`);
    }
    throw err;
  }
  heldLocks.add(ldb);
  const tag = `${process.pid}:${label}`;
  const tmp = `${lockPath(dbPath)}.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
  fs.writeFileSync(tmp, tag, { mode: 0o600, flag: 'wx' });
  fs.renameSync(tmp, lockPath(dbPath));
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    try {
      if (fs.readFileSync(lockPath(dbPath), 'utf8') === tag) fs.rmSync(lockPath(dbPath), { force: true });
    } catch (_) {
      /* already gone */
    }
    try {
      ldb.exec('COMMIT');
    } catch (_) {
      /* nothing to commit */
    }
    ldb.close();
    heldLocks.delete(ldb);
  };
}
function readTokenEpoch(dbPath) {
  const p = `${dbPath}.epoch`;
  try {
    const v = fs.readFileSync(p, 'utf8').trim();
    if (v) return v;
  } catch (_) {
    /* first start */
  }
  return newTokenEpoch(dbPath);
}
function newTokenEpoch(dbPath) {
  const v = crypto.randomBytes(12).toString('hex');
  const p = `${dbPath}.epoch`;
  refuseOddFile(p);
  const tmp = `${p}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  const fd = fs.openSync(tmp, 'wx', 0o600);
  fs.writeSync(fd, v);
  fs.fsyncSync(fd);
  fs.closeSync(fd);
  fs.renameSync(tmp, p);
  fsyncDir(path.dirname(p));
  return v;
}

function writeServerLock(dbPath) {
  const release = acquireLock(dbPath, 'server');
  process.once('exit', release);
  for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => process.exit(0));
  return release;
}
function serverRunning(dbPath) {
  try {
    const release = acquireLock(dbPath, 'probe');
    release();
    return false;
  } catch (err) {
    if (!/SERVER_RUNNING/.test(err.message)) throw err;
    const h = lockHolder(dbPath);
    return h.pid > 0 ? h.pid : true;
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

function fsyncDir(dir) {
  try {
    const fd = fs.openSync(dir, 'r');
    fs.fsyncSync(fd);
    fs.closeSync(fd);
  } catch (_) {
    /* not supported on this platform */
  }
}

// Encrypted copy for off-server storage: AES-256-GCM, fresh random 12-byte nonce per file, 16-byte tag,
// header bound as AAD. BACKUP_KEY = 32 bytes as 64 hex chars (keep it away from the backups).
const ENC_MAGIC = Buffer.from('SNBK1\n');
function backupKey(raw = process.env.BACKUP_KEY) {
  if (!raw) return null;
  if (!/^[0-9a-fA-F]{64}$/.test(raw)) throw new Error('BACKUP_KEY must be 64 hex characters (32 bytes)');
  return Buffer.from(raw, 'hex');
}
function encryptFile(src, dest, key) {
  const nonce = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, nonce);
  c.setAAD(ENC_MAGIC);
  const body = Buffer.concat([c.update(fs.readFileSync(src)), c.final()]);
  const fd = fs.openSync(dest, 'wx', 0o600);
  try {
    fs.writeSync(fd, Buffer.concat([ENC_MAGIC, nonce, body, c.getAuthTag()]));
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  return dest;
}
// a wrong key or a single changed byte fails here; nothing is written unless the whole file authenticates
function decryptFile(src, dest, key) {
  const buf = fs.readFileSync(src);
  const h = ENC_MAGIC.length;
  if (buf.length < h + 28 || !buf.subarray(0, h).equals(ENC_MAGIC)) throw new Error('Not an encrypted backup (bad header)');
  const d = crypto.createDecipheriv('aes-256-gcm', key, buf.subarray(h, h + 12));
  d.setAAD(ENC_MAGIC);
  d.setAuthTag(buf.subarray(buf.length - 16));
  let plain;
  try {
    plain = Buffer.concat([d.update(buf.subarray(h + 12, buf.length - 16)), d.final()]);
  } catch (_) {
    throw new Error('Encrypted backup failed authentication (wrong BACKUP_KEY or damaged file)');
  }
  const fd = fs.openSync(dest, 'wx', 0o600);
  try {
    fs.writeSync(fd, plain);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  return dest;
}

// Online backup through SQLite's backup API (consistent even while the server is writing)
// true when `inner` is a folder below `outer`
const within = (inner, outer) => inner !== outer && (outer.endsWith(path.sep) ? inner.startsWith(outer) : inner.startsWith(outer + path.sep));
const overlap = (a, b) => a === b || within(a, b) || within(b, a);

async function backupDb(dbPath, dir, keepRaw = 14) {
  const k = Number(keepRaw);
  const keepValid = Number.isInteger(k) && k >= 1;
  // key and off-server folder are checked before anything is written: a wrong key or an unmounted
  // folder fails the backup (and shows in /admin) instead of silently leaving only a local copy
  const key = backupKey();
  // an off-server folder only ever receives encrypted copies
  if (!key && process.env.BACKUP_OFFSITE_DIR) throw new Error('BACKUP_OFFSITE_DIR is set but BACKUP_KEY is missing: refusing to write an unencrypted backup');
  const offsite = key && process.env.BACKUP_OFFSITE_DIR ? process.env.BACKUP_OFFSITE_DIR : null;
  if (offsite) {
    if (!fs.existsSync(offsite) || !fs.statSync(offsite).isDirectory()) throw new Error(`BACKUP_OFFSITE_DIR ${offsite} is not available (not mounted?)`);
    fs.accessSync(offsite, fs.constants.W_OK);
  }
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  // folders that overlap would let pruning, restore or one lost disk take the database and its copies together
  const dbFolder = fs.realpathSync(path.dirname(realDb(dbPath)));
  const localReal = fs.realpathSync(dir);
  if (localReal === dbFolder || within(dbFolder, localReal)) throw new Error('BACKUP_DIR must not be the database folder or a folder that contains it');
  if (offsite) {
    const offReal = fs.realpathSync(offsite);
    if (overlap(offReal, dbFolder)) throw new Error('BACKUP_OFFSITE_DIR must not be the database folder, inside it, or a folder that contains it');
    if (overlap(offReal, localReal)) throw new Error('BACKUP_OFFSITE_DIR must not be the same as BACKUP_DIR, inside it, or a folder that contains it');
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = path.join(dir, `db-${stamp}.sqlite`);
  const src = new Database(dbPath, { readonly: true, fileMustExist: true });
  // created owner-only before any byte is written (no window where a copy is world-readable)
  fs.closeSync(fs.openSync(dest, 'wx', 0o600));
  try {
    await src.backup(dest);
  } finally {
    src.close();
  }
  fs.chmodSync(dest, 0o600);
  const check = verifyBackup(dest);
  // an invalid BACKUP_KEEP never prunes anything
  // with BACKUP_KEY every backup also gets an encrypted copy (in BACKUP_OFFSITE_DIR when set: a mounted off-server folder)
  let encrypted = null;
  if (key) {
    const outDir = offsite || dir;
    encrypted = encryptFile(dest, path.join(outDir, `${path.basename(dest)}.enc`), key);
    // prove the copy decrypts to a valid database before trusting it
    const probe = path.join(dir, `.probe-${process.pid}-${Date.now()}.sqlite`);
    try {
      decryptFile(encrypted, probe, key);
      verifyBackup(probe);
    } finally {
      fs.rmSync(probe, { force: true });
    }
    if (keepValid) {
      const encs = fs.readdirSync(outDir).filter((f) => /^db-.*\.sqlite\.enc$/.test(f)).sort().reverse();
      for (const old of encs.slice(k)) fs.rmSync(path.join(outDir, old), { force: true });
    }
  }
  if (keepValid) for (const old of listBackups(dir).slice(k)) fs.rmSync(path.join(dir, old.file), { force: true });
  return { file: path.basename(dest), path: dest, size: fs.statSync(dest).size, tables: check.tables, encrypted, offsite: !!offsite };
}

// Restore holds the exclusive lock (server cannot start meanwhile), verifies the copy, snapshots the current
// database, swaps atomically and rolls back to the snapshot if the result does not verify
// must list every key server/notify.js keeps per channel (a test compares the two)
// (the month's message count is kept: a restored count can only be too low, so channels with a monthly quota
// are paused after a restore until Admin has checked the real count with the service)
const RESTORE_META_KEYS = ['telegram', 'zalo'].flatMap((c) => ['SeenUpdates', 'LastUpdateId', 'LastUpdateAt', 'PollError', 'CooldownUntil', '429', 'Paused'].map((k) => c + k));
const RESTORE_PAUSE_CHANNELS = ['zalo'];

async function restoreDb(file, dbPath) {
  verifyBackup(file);
  const release = acquireLock(dbPath, 'restore');
  try {
    let safety = null;
    if (fs.existsSync(dbPath)) {
      safety = `${dbPath}.pre-restore-${new Date().toISOString().replace(/[:.]/g, '-')}`;
      const cur = new Database(dbPath, { fileMustExist: true });
      try {
        await cur.backup(safety);
      } finally {
        cur.close();
      }
      fs.chmodSync(safety, 0o600);
      verifyBackup(safety);
    }
    const tmp = `${dbPath}.restore-tmp`;
    fs.rmSync(tmp, { force: true });
    fs.copyFileSync(file, tmp, fs.constants.COPYFILE_EXCL);
    const fd = fs.openSync(tmp, 'r+');
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fs.chmodSync(tmp, 0o600);
    verifyBackup(tmp);
    // phone sessions / OTP challenges from the backup must not come back to life, and Telegram alerts that were
    // waiting when the backup was taken must not be sent again. Telegram links are dropped too: a link the shop
    // removed after the backup must not come back, so every shop links again after a restore; the same for browser
    // notification devices (one removed or moved to another shop after the backup must not get alerts again)
    const t = new Database(tmp);
    try {
      for (const table of ['phone_sessions', 'otp_challenges', 'telegram_outbox', 'telegram_links', 'push_subscriptions']) {
        if (t.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table)) t.prepare(`DELETE FROM ${table}`).run();
      }
      // what the server remembered about each bot (updates seen, pauses, errors, messages counted) belongs to the
      // time of the backup; the keys are named one by one so nothing else in meta is touched
      for (const key of RESTORE_META_KEYS) t.prepare('DELETE FROM meta WHERE key = ?').run(key);
      for (const ch of RESTORE_PAUSE_CHANNELS) {
        t.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(ch + 'Paused', JSON.stringify({ reason: 'RESTORED', since: new Date().toISOString(), detail: 'dữ liệu vừa được khôi phục: kiểm tra số tin đã dùng trong tháng với nhà cung cấp rồi mở lại' }));
      }
      t.pragma('wal_checkpoint(TRUNCATE)');
    } finally {
      t.close();
    }
    for (const ext of ['-wal', '-shm']) fs.rmSync(tmp + ext, { force: true });
    // new token epoch first: if anything below fails, old tokens are dead anyway (safe side)
    newTokenEpoch(dbPath);
    for (const ext of ['-wal', '-shm']) fs.rmSync(dbPath + ext, { force: true });
    fs.renameSync(tmp, dbPath);
    fsyncDir(path.dirname(dbPath));
    try {
      return { ...verifyBackup(dbPath), safety };
    } catch (err) {
      if (safety) {
        const back = `${dbPath}.rollback-tmp`;
        fs.rmSync(back, { force: true });
        fs.copyFileSync(safety, back, fs.constants.COPYFILE_EXCL);
        const bfd = fs.openSync(back, 'r+');
        fs.fsyncSync(bfd);
        fs.closeSync(bfd);
        for (const ext of ['-wal', '-shm']) fs.rmSync(dbPath + ext, { force: true });
        fs.renameSync(back, dbPath);
        fsyncDir(path.dirname(dbPath));
        verifyBackup(dbPath);
      }
      throw new Error(`RESTORE_ROLLED_BACK: ${err.message}`);
    }
  } finally {
    release();
  }
}

const backupDir = (dbPath) => process.env.BACKUP_DIR || path.join(path.dirname(dbPath), 'backups');

module.exports = { backupKey, encryptFile, decryptFile, readTokenEpoch, acquireLock, lockDbPath, parseTrustProxy, verifyBackup, listBackups, backupDb, restoreDb, RESTORE_META_KEYS, backupDir, writeServerLock, serverRunning, lockPath, REQUIRED_TABLES };

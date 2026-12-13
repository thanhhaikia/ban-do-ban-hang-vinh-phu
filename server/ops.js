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

// <db>.lock is created exclusively (O_EXCL) by the server and by restore: only one holder at a time
const lockPath = (dbPath) => `${dbPath}.lock`;
function lockHolder(dbPath) {
  try {
    const [pid, label] = fs.readFileSync(lockPath(dbPath), 'utf8').split(':');
    const n = Number(pid);
    if (!n) return null;
    process.kill(n, 0);
    return { pid: n, label: label || 'server' };
  } catch (err) {
    return err && err.code === 'EPERM' ? { pid: -1, label: 'unknown' } : null;
  }
}
// the lock file is written completely under a temp name and then hard-linked into place:
// link() fails if the lock exists, so nobody can ever see a half-written (pid-less) lock
function acquireLock(dbPath, label) {
  const p = lockPath(dbPath);
  const tag = `${process.pid}:${label}`;
  const tmp = `${p}.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
  const fd = fs.openSync(tmp, 'wx', 0o600);
  fs.writeSync(fd, tag);
  fs.fsyncSync(fd);
  fs.closeSync(fd);
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        fs.linkSync(tmp, p);
        return () => {
          try {
            if (fs.readFileSync(p, 'utf8') === tag) fs.rmSync(p, { force: true });
          } catch (_) {
            /* already gone */
          }
        };
      } catch (err) {
        if (err.code !== 'EEXIST') throw err;
        const h = lockHolder(dbPath);
        if (h) throw new Error(`SERVER_RUNNING: database đang được dùng bởi pid ${h.pid} (${h.label})`);
        // stale lock: move it aside atomically, and put it back if it turned out to be someone else's fresh lock
        const aside = `${p}.stale-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
        try {
          fs.renameSync(p, aside);
        } catch (_) {
          continue;
        }
        const pid = Number(String(fs.readFileSync(aside, 'utf8')).split(':')[0]);
        let alive = false;
        try {
          if (pid) process.kill(pid, 0), (alive = true);
        } catch (e) {
          alive = e.code === 'EPERM';
        }
        if (alive) {
          try {
            fs.linkSync(aside, p);
          } catch (_) {
            /* another lock already in place */
          }
          fs.rmSync(aside, { force: true });
          throw new Error(`SERVER_RUNNING: database đang được dùng bởi pid ${pid}`);
        }
        fs.rmSync(aside, { force: true });
      }
    }
    throw new Error('LOCK_FAILED');
  } finally {
    fs.rmSync(tmp, { force: true });
  }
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
  fs.writeFileSync(`${dbPath}.epoch`, v, { mode: 0o600 });
  return v;
}

function writeServerLock(dbPath) {
  const release = acquireLock(dbPath, 'server');
  process.once('exit', release);
  for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => process.exit(0));
  return release;
}
function serverRunning(dbPath) {
  const h = lockHolder(dbPath);
  return h ? h.pid : false;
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

// Online backup through SQLite's backup API (consistent even while the server is writing)
async function backupDb(dbPath, dir, keepRaw = 14) {
  const k = Number(keepRaw);
  const keepValid = Number.isInteger(k) && k >= 1;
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
  // an invalid BACKUP_KEEP never prunes anything
  if (keepValid) for (const old of listBackups(dir).slice(k)) fs.rmSync(path.join(dir, old.file), { force: true });
  return { file: path.basename(dest), path: dest, size: fs.statSync(dest).size, tables: check.tables };
}

// Restore holds the exclusive lock (server cannot start meanwhile), verifies the copy, snapshots the current
// database, swaps atomically and rolls back to the snapshot if the result does not verify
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
    verifyBackup(tmp);
    for (const ext of ['-wal', '-shm']) fs.rmSync(dbPath + ext, { force: true });
    fs.renameSync(tmp, dbPath);
    fsyncDir(path.dirname(dbPath));
    try {
      const out = { ...verifyBackup(dbPath), safety };
      newTokenEpoch(dbPath);
      return out;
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

module.exports = { readTokenEpoch, acquireLock, parseTrustProxy, verifyBackup, listBackups, backupDb, restoreDb, backupDir, writeServerLock, serverRunning, lockPath, REQUIRED_TABLES };

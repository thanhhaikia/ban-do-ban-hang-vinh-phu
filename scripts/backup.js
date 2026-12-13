'use strict';
// Usage: npm run backup   (safe while the server is running)
const { DB_PATH } = require('../server/store');
const ops = require('../server/ops');

ops
  .backupDb(DB_PATH, ops.backupDir(DB_PATH), Number(process.env.BACKUP_KEEP) || 14)
  .then((r) => console.log(`[backup] OK ${r.path} (${r.size} bytes, ${r.tables} tables)`))
  .catch((err) => {
    console.error('[backup] FAILED:', err.message);
    process.exit(1);
  });

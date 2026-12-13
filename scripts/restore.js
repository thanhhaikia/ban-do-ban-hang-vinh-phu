'use strict';
// Usage: STOP THE SERVER, then: npm run restore -- <backup-file>
const path = require('path');
const { DB_PATH } = require('../server/store');
const ops = require('../server/ops');

const arg = process.argv[2];
if (!arg) {
  console.log('Backups:', ops.listBackups(ops.backupDir(DB_PATH)).map((b) => b.file).join('\n') || '(none)');
  console.error('Usage: npm run restore -- <backup-file>');
  process.exit(1);
}
const file = path.isAbsolute(arg) ? arg : path.join(ops.backupDir(DB_PATH), arg);
try {
  const r = ops.restoreDb(file, DB_PATH);
  console.log(`[restore] OK ${file} -> ${DB_PATH} (${r.tables} tables). Start the server again.`);
} catch (err) {
  console.error('[restore] FAILED:', err.message);
  process.exit(1);
}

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
const fs = require('fs');
const given = path.isAbsolute(arg) ? arg : fs.existsSync(arg) ? path.resolve(arg) : path.join(ops.backupDir(DB_PATH), arg);
// *.enc: decrypt (authenticated) next to the database first, restore from that, then remove the plain copy
let file = given;
let tmp = null;
if (given.endsWith('.enc')) {
  const key = ops.backupKey();
  if (!key) {
    console.error('[restore] FAILED: set BACKUP_KEY to restore an encrypted backup');
    process.exit(1);
  }
  tmp = path.join(path.dirname(DB_PATH), `.restore-${process.pid}-${Date.now()}.sqlite`);
  try {
    ops.decryptFile(given, tmp, key);
  } catch (err) {
    console.error('[restore] FAILED:', err.message);
    process.exit(1);
  }
  file = tmp;
}
const cleanup = () => tmp && fs.rmSync(tmp, { force: true });
ops
  .restoreDb(file, DB_PATH)
  .finally(cleanup)
  .then((r) => console.log(`[restore] OK ${file} -> ${DB_PATH} (${r.tables} tables). Previous database saved as ${r.safety || '(none)'}. Start the server again.`))
  .catch((err) => {
    console.error('[restore] FAILED:', err.message);
    process.exit(1);
  });

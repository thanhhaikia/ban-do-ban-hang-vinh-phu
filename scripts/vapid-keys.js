'use strict';

// Prints a new VAPID key pair for browser notifications (Web Push). Put the lines in the server's .env, never in git.
// Changing the keys ends every registered device: each shop turns notifications on again.
const webpush = require('web-push');

const k = webpush.generateVAPIDKeys();
console.log(`WEBPUSH_VAPID_PUBLIC=${k.publicKey}`);
console.log(`WEBPUSH_VAPID_PRIVATE=${k.privateKey}`);
console.log('WEBPUSH_SUBJECT=mailto:admin@your-domain.vn');

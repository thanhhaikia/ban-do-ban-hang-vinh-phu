'use strict';

/**
 * Telegram side of the shop order alerts (see notify.js for everything the channels share).
 * Only what is particular to Telegram is here: addresses, the shape of an update, what each error means.
 */
const notify = require('./notify');

const ok = (res) => !!res && res.status === 200 && !!res.data && res.data.ok === true;

const channel = notify.createChannel({
  name: 'telegram',
  label: 'Telegram',
  idPrefix: 'tg',
  tokenOk: (t) => /^\d+:[\w-]{20,}$/.test(t),
  url: (token, method) => `https://api.telegram.org/bot${token}/${method}`,
  // the numeric bot id is what a link is tied to; the username is what the shop is shown
  botInfo: (res) => (ok(res) && res.data.result && res.data.result.username ? { id: String(res.data.result.id || res.data.result.username), name: String(res.data.result.username) } : null),
  botLink: (username) => `https://t.me/${encodeURIComponent(username)}`,
  authFail: (res) => [401, 404].includes(res.status) || [401, 404].includes(Number(res.data && res.data.error_code)),
  replyEveryMs: 3000,
  repliesPerHour: 600,
  hookPath: '/api/telegram/webhook',
  hookHeader: 'x-telegram-bot-api-secret-token',
  hookPayload: (url, secret) => ({ url, secret_token: secret, allowed_updates: ['message'] }),
  hookOk: ok,
  pollRequest: (meta) => {
    const req = { timeout: 0, allowed_updates: ['message'] };
    // after a week of silence Telegram may restart update ids, so the old offset is not trusted then
    if (Number(meta.telegramLastUpdateId) && Date.now() - Date.parse(meta.telegramLastUpdateAt || '') < 6 * 24 * 3600 * 1000) req.offset = Number(meta.telegramLastUpdateId) + 1;
    return req;
  },
  pollResult: (res) => {
    const good = res.status === 200 && res.data && res.data.ok !== false && Array.isArray(res.data.result);
    return { ok: !!good, list: good ? res.data.result : [], resetHook: res.status === 409, halt: res.status === 401 || res.status === 404, wait: res.status === 429 && res.data && res.data.parameters ? Number(res.data.parameters.retry_after) || 0 : 0 };
  },
  parse: (u) => {
    const id = Number(u && u.update_id);
    if (!Number.isSafeInteger(id)) return null;
    const msg = u.message;
    if (!msg || !msg.chat || typeof msg.text !== 'string' || !Number.isSafeInteger(msg.chat.id)) return { id };
    return { id, chatId: msg.chat.id, text: msg.text, private: msg.chat.type === 'private' };
  },
  sendPayload: (chatId, text) => ({ chat_id: chatId, text, disable_web_page_preview: true }),
  classify: (res) => {
    const d = (res && res.data) || {};
    const desc = String(d.description || '');
    if (res.status === 200 && d.ok) return { kind: 'sent', messageId: d.result && d.result.message_id };
    if (res.status === 429) return { kind: 'rate', wait: d.parameters && d.parameters.retry_after, desc };
    // 401: the token was revoked; 404: no such bot. Not this message's fault: the whole channel stops
    if (res.status === 401 || res.status === 404) return { kind: 'halt', desc };
    if (res.status === 403 || (res.status === 400 && /chat not found/i.test(desc))) return { kind: 'unlink', desc };
    if (res.status === 400) return { kind: 'dead', desc };
    return { kind: 'retry', desc };
  }
});

module.exports = { ...channel, backoffMs: notify.backoffMs, MAX_ATTEMPTS: notify.MAX_ATTEMPTS };

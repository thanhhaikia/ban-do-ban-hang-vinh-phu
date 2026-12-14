'use strict';

/**
 * Zalo Bot Platform side of the shop order alerts (see notify.js for everything the channels share).
 * This is the Bot API (bot-api.zaloplatforms.com), not Zalo OA / ZNS.
 *
 * What differs from Telegram, and is therefore decided here:
 * - every id (bot, chat, message) is a string;
 * - an update carries no number: the message id is what tells a repeat from a new one;
 * - getUpdates hands over one event at a time and answers 408 when nothing came in;
 * - every sendMessage counts against the bot's monthly quota, so the bot answers nobody but a shop
 *   using a code, and 429 means "quota used up", not "slow down";
 * - the error number may come in the JSON body with HTTP 200, so both are read.
 */
const notify = require('./notify');

const codeOf = (res) => {
  const d = (res && res.data) || {};
  if (d.ok === true) return 200;
  return Number(d.error_code) || Number(res && res.status) || 0;
};
const ok = (res) => !!res && res.status === 200 && !!res.data && res.data.ok === true;

const channel = notify.createChannel({
  name: 'zalo',
  label: 'Zalo',
  idPrefix: 'zl',
  tokenOk: (t) => /^[\w:.-]{20,300}$/.test(t),
  url: (token, method) => `https://bot-api.zaloplatforms.com/bot${token}/${method}`,
  botInfo: (res) => (ok(res) && res.data.result && res.data.result.id && res.data.result.account_name ? { id: String(res.data.result.id), name: String(res.data.result.account_name) } : null),
  // Zalo has no address built from the bot name: the link (or QR target) the owner copied from Zalo Bot Manager
  botLink: (_name, env) => (/^https:\/\/zalo\.me\/[\w./?=&%-]{1,200}$/.test(env('BOT_LINK')) ? env('BOT_LINK') : null),
  quota: true,
  maxText: 2000,
  // nobody gets "please send a code" from this bot: each answer is one message off the monthly quota
  helpReply: false,
  replyEveryMs: 60 * 1000,
  repliesPerHour: 30,
  testEveryMs: 5 * 60 * 1000,
  testsPerDay: 3,
  hookRequired: true,
  hookPath: '/api/zalo/webhook',
  hookHeader: 'x-bot-api-secret-token',
  hookPayload: (url, secret) => ({ url, secret_token: secret }),
  // the address is saved even when Zalo's own trial call to it failed, so that result is read too
  hookOk: (res) => ok(res) && !((res.data.result || {}).verification && res.data.result.verification.ok === false),
  pollEveryMs: 1000,
  pollRequest: () => ({ timeout: '5' }),
  pollResult: (res) => {
    const c = codeOf(res);
    if (c === 408) return { ok: true, list: [] }; // nothing came in: the normal answer
    if (c !== 200) return { ok: false, list: [], halt: c === 401 };
    const r = res.data.result;
    return { ok: true, list: Array.isArray(r) ? r : r && typeof r === 'object' ? [r] : [] };
  },
  parse: (u) => {
    const e = u && u.result && typeof u.result === 'object' ? u.result : u;
    const msg = e && e.message;
    const id = msg && typeof msg.message_id === 'string' && msg.message_id ? msg.message_id.slice(0, 100) : null;
    if (!id) return null;
    const chat = msg.chat || {};
    const fromBot = !msg.from || msg.from.is_bot !== false;
    if (e.event_name !== 'message.text.received' || typeof msg.text !== 'string' || typeof chat.id !== 'string' || !chat.id || fromBot) return { id };
    return { id, chatId: chat.id.slice(0, 100), text: msg.text, private: chat.chat_type === 'PRIVATE' };
  },
  sendPayload: (chatId, text) => ({ chat_id: String(chatId), text }),
  classify: (res) => {
    const d = (res && res.data) || {};
    const desc = String(d.description || d.message || '');
    const c = codeOf(res);
    if (c === 200) return { kind: 'sent', messageId: d.result && d.result.message_id };
    if (c === 429) return { kind: 'quota', desc }; // the month's messages are used up; when it opens again is not assumed
    if (c === 401 || c === 404) return { kind: 'halt', desc }; // token refused or no such bot
    if (c === 410 || c === 422) return { kind: 'unlink', desc }; // no such chat, or the owner no longer lets the bot write
    if (c === 423) return { kind: 'content', desc }; // the text was refused
    if (c === 400) return { kind: 'dead', desc };
    return { kind: 'retry', desc }; // 403 (their fault), 408, 5xx, network
  }
});

module.exports = { ...channel };

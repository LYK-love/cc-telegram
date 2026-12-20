import { resolve } from 'node:path';
import { statSync } from 'node:fs';

export function readConfig(env = process.env) {
  const token = env.TELEGRAM_BOT_TOKEN;
  const userId = Number(env.TELEGRAM_USER_ID);
  if (!token || !/^\d+:[A-Za-z0-9_-]+$/.test(token)) {
    throw new Error('Set TELEGRAM_BOT_TOKEN to the token from BotFather.');
  }
  if (!Number.isSafeInteger(userId) || userId <= 0) {
    throw new Error('Set TELEGRAM_USER_ID to your numeric Telegram user ID.');
  }
  if (!env.CC_CWD) throw new Error('Set CC_CWD to the Claude working directory.');
  const cwd = resolve(env.CC_CWD);
  if (!statSync(cwd).isDirectory()) throw new Error('CC_CWD must be a directory.');
  return {
    token, userId, cwd, multi: env.CC_MULTI_SESSION === '1',
    stateDir: resolve(env.CC_STATE_DIR || '.cc-telegram'),
    executable: env.CC_EXECUTABLE || 'claude',
    model: env.CC_MODEL || undefined,
    staleMs: 10 * 60_000,
    approvalMs: 5 * 60_000,
  };
}

export function privateOwner(message, userId) {
  return message?.from?.id === userId && !message.from.is_bot &&
    message.chat?.id === userId && message.chat.type === 'private' &&
    !message.sender_chat && !message.business_connection_id &&
    !message.via_bot && !message.guest_query_id;
}

export function safeError(error, token) {
  return String(error?.message || error).split(token || '\0').join('[redacted]').slice(0, 1500);
}

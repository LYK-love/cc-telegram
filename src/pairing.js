import { privateOwner } from './config.js';

export function pairedUser(updates, code, earliest) {
  for (const update of updates) {
    const message = update.message;
    const id = message?.from?.id;
    if (!Number.isSafeInteger(id) || id <= 0 || !privateOwner(message, id)) continue;
    if (!Number.isFinite(message.date) || message.date < earliest) continue;
    if (message.text?.trim() !== `/pair ${code}`) continue;
    return { id, name: message.from.first_name || '', username: message.from.username || '' };
  }
  return null;
}

export function envText({ token, userId, cwd }) {
  if (!/^\d+:[A-Za-z0-9_-]+$/.test(token)) throw new Error('Invalid bot token.');
  // Use literal single quotes; reject paths that cannot safely fit this format.
  if (/[\r\n']/.test(cwd)) throw new Error('Working directory cannot contain apostrophes or line breaks.');
  return `TELEGRAM_BOT_TOKEN=${token}\nTELEGRAM_USER_ID=${userId}\nCC_CWD='${cwd}'\nCC_STATE_DIR=./.cc-telegram\nCC_EXECUTABLE=claude\n`;
}

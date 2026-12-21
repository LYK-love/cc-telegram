import { setTimeout as sleep } from 'node:timers/promises';

// Keep UTF-16 length under Telegram's limit, without splitting emoji pairs.
export function chunks(text, limit = 3800) {
  const parts = [];
  let part = '';
  for (const character of text) {
    if (part.length + character.length > limit) { parts.push(part); part = ''; }
    part += character;
  }
  if (part) parts.push(part);
  return parts;
}

export class Telegram {
  constructor(token, chatId, fetcher = fetch) {
    this.base = `https://api.telegram.org/bot${token}/`;
    this.chatId = chatId;
    this.fetcher = fetcher;
  }

  async call(method, body, signal) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const timeout = AbortSignal.timeout(method === 'getUpdates' ? 40_000 : 20_000);
      const response = await this.fetcher(this.base + method, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body), signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      const data = await response.json();
      if (data.ok) return data.result;
      if (method === 'editMessageText' && data.description?.includes('message is not modified')) return;
      if (data.error_code === 429 && attempt < 2) {
        await sleep(Math.min(data.parameters?.retry_after || 2, 60) * 1000, undefined, { signal });
        continue;
      }
      const error = new Error(`Telegram ${method} failed (${data.error_code || response.status}).`);
      error.code = data.error_code || response.status;
      throw error;
    }
  }

  async send(text, extra = {}) {
    let result;
    const parts = chunks(text || '（空消息）');
    for (let i = 0; i < parts.length; i++) {
      result = await this.call('sendMessage', {
        chat_id: this.chatId, text: parts[i], message_thread_id: extra.message_thread_id,
        link_preview_options: { is_disabled: true },
        ...(i === parts.length - 1 ? extra : {}),
      });
    }
    return result;
  }

  edit(messageId, text) {
    return this.call('editMessageText', { chat_id: this.chatId, message_id: messageId, text,
      reply_markup: { inline_keyboard: [] },
      link_preview_options: { is_disabled: true } });
  }
}

// Preview is a bounded tail; the final answer is sent separately in full.
export class Preview {
  constructor(telegram, messageId, now = Date.now) {
    this.telegram = telegram;
    this.messageId = messageId;
    this.now = now;
    this.lastAt = 0;
    this.text = '';
    this.pending = Promise.resolve();
    this.busy = false;
  }

  update(text) {
    this.text = text;
    if (this.busy || this.now() - this.lastAt < 1800) return;
    this.lastAt = this.now();
    this.busy = true;
    const tail = [...text].slice(-1500).join('');
    this.pending = this.telegram.edit(this.messageId, `正在回复…\n\n${tail}`)
      .catch(() => {}) // A failed preview must not abort an agent run.
      .finally(() => { this.busy = false; });
  }

  async finish(status) {
    await this.pending;
    await this.telegram.edit(this.messageId, status);
  }
}

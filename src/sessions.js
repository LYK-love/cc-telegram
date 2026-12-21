import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { privateOwner } from './config.js';
import { readJson, writePrivate, permissionMode } from './tui-config.js';
import { State } from './state.js';
import { Bridge } from './bridge.js';

const help = '直接发消息给当前会话。\n/topic 论文 — 新建独立话题\n/new 论文 — 新建并切换\n/sessions — 点按钮切换\n/use 论文 — 按名称切换\n/main — 回到原终端\n/stop — 停止当前副会话的任务\n不同会话共享文件，聊天上下文独立。';
const topicHelp = '本话题独享一个 Claude 会话。直接发消息或附件，/stop 停止任务，/last 查看上次回复。切换话题请用侧边栏，原有会话请回到普通聊天使用 /sessions 或 /main。';

function thread(message) {
  const id = message?.message_thread_id;
  if (id === undefined && !message?.is_topic_message) return 0;
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function inTopic(api, id) {
  if (!id) return api;
  return {
    send: (text, extra) => api.send(text, { ...extra, message_thread_id: id }),
    edit: (...args) => api.edit(...args),
    call: (...args) => api.call(...args),
  };
}

const nameOK = name => /^[\p{L}\p{N}_-]{1,24}$/u.test(name);
const valid = (db, config) => db.owner === config.userId && db.cwd === config.cwd &&
  Array.isArray(db.names) && db.names[0] === 'main' && db.names.every(nameOK) &&
  new Set(db.names).size === db.names.length && db.names.includes(db.current);

// Bind every asynchronous reply to the original conversation, even after /use.
function labelled(api, name) {
  return {
    send: (text, extra) => api.send('【' + name + '】' + text, extra),
    edit: (id, text) => api.edit(id, '【' + name + '】' + text),
    call: (...args) => api.call(...args),
  };
}

export async function mediaPrompt(message, api, config) {
  const media = message.photo?.at(-1) ?? message.document ?? message.voice ?? message.audio ?? message.video ?? message.sticker;
  if (!media) return message.text;
  const limit = 20 * 1024 * 1024;
  if (media.file_size > limit) throw new Error('file too large');
  const file = await api.call('getFile', { file_id: media.file_id });
  if (!/^[\w/-]+(?:\.\w+)?$/.test(file.file_path || '') || file.file_size > limit) throw new Error('bad file');
  const response = await api.fetcher('https://api.telegram.org/file/bot' + config.token + '/' + file.file_path,
    { signal: AbortSignal.timeout(30000), redirect: 'error' });
  if (!response.ok) throw new Error('download failed');
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length > limit) throw new Error('file too large');
  const dir = join(config.stateDir, 'inbox');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, randomUUID() + (file.file_path.match(/\.\w{1,10}$/)?.[0] || ''));
  writeFileSync(path, bytes, { flag: 'wx', mode: 0o600 });
  return (message.caption || '请查看附件') + '\n附件已保存在服务器，请读取：' + path;
}

export class Sessions {
  constructor({ config, api, main, runClaude }) {
    Object.assign(this, { config, api, main, runClaude });
    this.path = join(config.stateDir, 'sessions.json');
    this.db = readJson(this.path, { owner: config.userId, cwd: config.cwd, names: ['main'], current: 'main', offset: 0 });
    if (!valid(this.db, config) || !Number.isSafeInteger(this.db.offset) || this.db.offset < 0) throw new Error('Invalid session index or owner/workspace mismatch.');
    this.bridges = new Map();
  }

  save(update) {
    const next = { ...this.db, ...update };
    writePrivate(this.path, next);
    this.db = next;
  }

  async select(name, create = false) {
    const { names } = this.db;
    if (!nameOK(name)) return this.api.send('名称用 1–24 个汉字、字母、数字、下划线或短横线。');
    if (create && names.includes(name)) return this.api.send('会话已存在，发送 /use ' + name);
    if (!create && !names.includes(name)) return this.api.send('找不到该会话，发送 /sessions 查看。');
    this.save({ current: name, names: create ? [...names, name] : names });
    return this.api.send('当前会话【' + name + '】' + (name === 'main' ? ' · 共享原终端' : '') + '\n直接发送消息即可。');
  }

  async list(page = 0, query) {
    const { names, current } = this.db;
    const start = page * 10;
    if (start >= names.length) return;
    const rows = names.slice(start, start + 10).map((name, i) => [{
      text: (name === current ? '✓ ' : '') + name + (this.bridges.get(name)?.active ? ' · 运行中' : ''),
      callback_data: 'use:' + (start + i),
    }]);
    const nav = [];
    if (start) nav.push({ text: '上一页', callback_data: 'page:' + (page - 1) });
    if (start + 10 < names.length) nav.push({ text: '下一页', callback_data: 'page:' + (page + 1) });
    if (nav.length) rows.push(nav);
    const text = '当前【' + current + '】 · 点选切换\n新建请发送 /new 名称';
    const reply_markup = { inline_keyboard: rows };
    if (query) return this.api.call('editMessageText', { chat_id: this.config.userId, message_id: query.message.message_id, text, reply_markup });
    return this.api.send(text, { reply_markup });
  }

  async callback(q) {
    if (!privateOwner({ ...q.message, from: q.from }, this.config.userId) || q.inline_message_id) return;
    const topic = thread(q.message);
    if (topic === null) return;
    if (topic) {
      const bridge = this.bridges.get('topic:' + topic);
      if (bridge) return bridge.callback(q);
      return this.api.call('answerCallbackQuery', { callback_query_id: q.id, text: '请求已过期' });
    }
    const match = /^(use|page):(\d+)$/.exec(q.data);
    if (match) {
      await this.api.call('answerCallbackQuery', { callback_query_id: q.id }).catch(() => {});
      const i = Number(match[2]);
      if (match[1] === 'page') return this.list(i, q);
      if (this.db.names[i]) return this.select(this.db.names[i]);
      return;
    }
    const id = /^permission:([0-9a-f]+):/.exec(q.data)?.[1];
    for (const [key, bridge] of this.bridges) if (!key.startsWith('topic:') && bridge.pending.has(id)) return bridge.callback(q);
    return this.main.callback(q);
  }

  async createTopic(title, api) {
    if (!title || [...title].length > 128) return api.send('发送 /topic 名称，名称最多 128 个字符。');
    const result = await this.api.call('createForumTopic', { chat_id: this.config.userId, name: title })
      .catch(() => null);
    const id = thread(result);
    if (!id) return api.send('创建失败。请检查 Bot 私聊话题设置，或稍后重试。');
    return inTopic(this.api, id).send('新会话已就绪，直接在这里发消息即可。');
  }

  async handle(update) {
    const q = update.callback_query;
    const m = q ? { ...q.message, from: q.from } : update.message;
    if (!privateOwner(m, this.config.userId)) return;
    const topic = thread(m);
    if (topic === null) return;
    const api = inTopic(this.api, topic);
    try {
      if (q) return await this.callback(q);
      if (Object.keys(m).some(key => key.startsWith('forum_topic_'))) return;
      return await this.route(update, api, topic);
    } catch {
      await api.send('处理失败。请用 /status 确认当前会话，再重试。').catch(() => {});
    }
  }

  async route(update, api, topic) {
    const m = update.message;
    if (!Number.isFinite(m.date) || Date.now() - m.date * 1000 > this.config.staleMs) return api.send('消息过期，请重新发送。');
    const [raw, ...args] = (m.text || '').trim().split(/\s+/);
    const cmd = raw.toLowerCase().replace(/@\w+$/, '');
    if (cmd === '/topic') return this.createTopic(args.join(' '), api);
    if (topic) {
      if (cmd === '/status') return api.send('当前话题 · ' + (this.bridges.get('topic:' + topic)?.active ? '处理中' : '空闲'));
      if (cmd.startsWith('/') && !['/last', '/stop', '/answer'].includes(cmd)) return api.send(topicHelp);
      return this.deliver(m, 'topic:' + topic, api, topic);
    }
    const name = this.db.current;
    if (['/start', '/help'].includes(cmd)) return api.send(help);
    if (cmd === '/sessions') return this.list();
    if (cmd === '/main') return this.select('main');
    if (cmd === '/use') return this.select(args.join(' '));
    if (cmd === '/new') {
      let i = this.db.names.length;
      while (this.db.names.includes('chat' + i)) i++;
      return this.select(args.join(' ') || 'chat' + i, true);
    }
    if (cmd === '/answer') {
      for (const [key, b] of this.bridges) if (!key.startsWith('topic:') && b.pending.has(args[0])) return b.handle(update);
      return api.send('问题不存在或已过期。');
    }
    if (cmd === '/status') return api.send('当前【' + name + '】 · ' + this.db.names.length + ' 个会话\n/sessions 切换会话');
    if (cmd.startsWith('/') && !(name !== 'main' && ['/last', '/stop'].includes(cmd))) return api.send(help);
    return this.deliver(m, name, api, 0);
  }

  async deliver(m, name, api, topic) {
    let prompt;
    try { prompt = await mediaPrompt(m, this.api, this.config); }
    catch { return api.send('附件下载失败，请重试或换用 20 MB 以内的文件。'); }
    if (!prompt) return api.send('请发送文字、图片或文件。');
    if (name === 'main') return this.main.receive(prompt, m);
    if (!this.bridges.has(name)) {
      const state = new State(topic ? join(this.config.stateDir, 'topics', String(topic)) : join(this.config.stateDir, 'sessions', name), this.config.cwd, this.config.userId);
      this.bridges.set(name, new Bridge({ config: this.config, telegram: topic ? api : labelled(api, name), state, runClaude: this.runClaude }));
    }
    const bridge = this.bridges.get(name);
    const mode = permissionMode(this.config);
    if (bridge.state.data.permissionMode !== mode) bridge.state.patch({ permissionMode: mode });
    return bridge.handle({ message: { ...m, text: m.text ? prompt : 'Telegram 附件\n' + prompt } });
  }

  async close() { await Promise.all([...this.bridges.values()].map(b => b.close())); }
}

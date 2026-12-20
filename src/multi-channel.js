// This process speaks MCP over stdio. Never write diagnostics to stdout.
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { readConfig } from './config.js';
import { loadClaude } from './claude.js';
import { Telegram } from './telegram.js';
import { Sessions } from './sessions.js';
import { acquireLock } from './lock.js';

process.chdir(resolve(dirname(fileURLToPath(import.meta.url)), '..'));
process.loadEnvFile('.env');
const config = readConfig();
const api = new Telegram(config.token, config.userId);
const mcp = new Server({ name: 'cc_sessions', version: '0.3.0' }, {
  capabilities: { tools: {}, experimental: { 'claude/channel': {}, 'claude/channel/permission': {} } },
  instructions: 'Messages from cc_sessions come from the Telegram owner in the main conversation. Always use the cc_sessions reply tool to answer these messages. Terminal output is invisible to Telegram. The reply destination is fixed. Read files at attachment paths when asked. Do not use the old plugin:telegram tools.',
});
const pending = new Map();
const main = {
  async receive(content, message) {
    await mcp.notification({ method: 'notifications/claude/channel', params: {
      content, meta: { message_id: String(message.message_id), session: 'main' },
    } });
  },
  async callback(q) {
    const match = /^main:([a-f0-9]+):(allow|deny)$/.exec(q.data);
    const p = match && pending.get(match[1]);
    const valid = p && p.messageId === q.message.message_id && p.until > Date.now();
    if (valid) {
      pending.delete(match[1]);
      await mcp.notification({ method: 'notifications/claude/channel/permission',
        params: { request_id: p.requestId, behavior: match[2] } });
      await api.edit(p.messageId, '【main】' + (match[2] === 'allow' ? '已允许' : '已拒绝')).catch(() => {});
    }
    await api.call('answerCallbackQuery', { callback_query_id: q.id, text: valid ? '已处理' : '请求已过期' });
  },
};
mcp.setNotificationHandler(z.object({
  method: z.literal('notifications/claude/channel/permission_request'),
  params: z.object({ request_id: z.string(), tool_name: z.string(), description: z.string(), input_preview: z.string() }),
}), async ({ params: p }) => {
  const id = randomBytes(12).toString('hex');
  const msg = await api.send('【main】' + p.tool_name + '\n' + p.description + '\n参数预览\n' + p.input_preview, {
    reply_markup: { inline_keyboard: [[{ text: '允许一次', callback_data: 'main:' + id + ':allow' },
      { text: '拒绝', callback_data: 'main:' + id + ':deny' }]] },
  });
  pending.set(id, { requestId: p.request_id, messageId: msg.message_id, until: Date.now() + config.approvalMs });
  setTimeout(() => pending.delete(id), config.approvalMs).unref();
});
mcp.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [{
  name: 'reply', description: 'Send a text reply to the owner in the main Telegram conversation.',
  inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
}] }));
mcp.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
  if (params.name !== 'reply' || typeof params.arguments?.text !== 'string') throw new Error('Expected reply(text)');
  await api.send('【main】' + params.arguments.text);
  return { content: [{ type: 'text', text: 'Sent to Telegram.' }] };
});

const sessions = new Sessions({ config, api, main, runClaude: await loadClaude(config) });
const stop = new AbortController();
const lockDir = join(config.stateDir, 'multi-poller');
mkdirSync(lockDir, { recursive: true, mode: 0o700 });
const release = acquireLock(lockDir);
process.once('exit', release);
process.once('SIGTERM', () => stop.abort());
process.once('SIGINT', () => stop.abort());
mcp.onclose = () => stop.abort();
async function poll() {
  const signal = stop.signal;
  const scope = { type: 'chat', chat_id: config.userId };
  const commands = [
    ['sessions', '查看和切换会话'], ['new', '新建独立会话，可在命令后加名称'],
    ['main', '回到原来的终端会话'], ['use', '按名称切换'], ['status', '查看当前会话'],
    ['stop', '停止当前副会话的任务'], ['help', '使用说明'],
  ].map(([command, description]) => ({ command, description }));
  void api.call('setMyCommands', { scope, commands }, signal).catch(() => console.error('Could not set session menu.'));
  while (!signal.aborted) {
    try {
      const updates = await api.call('getUpdates', { offset: sessions.db.offset, timeout: 25,
        allowed_updates: ['message', 'callback_query'] }, signal);
      for (const update of updates) {
        if (signal.aborted) break;
        if (!Number.isSafeInteger(update.update_id) || update.update_id < sessions.db.offset) continue;
        sessions.save({ offset: update.update_id + 1 });
        try { await sessions.handle(update); }
        catch { await api.send('处理失败。请用 /status 确认当前会话，再重试。').catch(() => {}); }
      }
    } catch (error) {
      if (signal.aborted) break;
      console.error('Telegram polling failed:', error.code || 'network');
      await sleep(3000, undefined, { signal }).catch(() => {});
    }
  }
  await sessions.close();
  await api.call('deleteMyCommands', { scope }, AbortSignal.timeout(2000)).catch(() => {});
  process.exit(0);
}
mcp.oninitialized = () => { void poll(); };
await mcp.connect(new StdioServerTransport());

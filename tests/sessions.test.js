import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { Sessions } from '../src/sessions.js';
import { launchArguments } from '../src/tui-config.js';

function fixture(t) {
  mkdirSync('.test-tmp', { recursive: true });
  const stateDir = mkdtempSync(resolve('.test-tmp/multi-'));
  t.after(() => rmSync(stateDir, { recursive: true, force: true }));
  const messages = [], main = [], runs = [];
  const config = { userId: 42, cwd: '/srv/work', stateDir, staleMs: 600000, approvalMs: 3000, multi: true };
  const opts = {
    config, api: {
      async send(text, extra) { messages.push({ text, extra }); return { message_id: messages.length }; },
      async edit() {}, async call() {},
    },
    main: { receive: text => main.push(text), callback() {} },
    async *runClaude(prompt, { sessionId }) {
      runs.push({ prompt, sessionId });
      yield { type: 'result', subtype: 'success', session_id: sessionId || 'id-' + prompt, result: prompt };
    },
  };
  const message = (text, id = 42) => ({ message: { text, from: { id }, chat: { id, type: 'private' }, date: Date.now() / 1000 } });
  return { opts, message, messages, main, runs };
}

test('switch via menu, resume after a restart and retain the original TUI', async t => {
  const { opts, message, messages, main, runs } = fixture(t);
  let s = new Sessions(opts);
  await s.handle(message('old'));
  for (const name of ['论文', 'code']) {
    await s.handle(message('/new ' + name));
    await s.handle(message(name));
    await s.bridges.get(name).active?.done;
  }
  await s.handle(message('/sessions'));
  const button = messages.at(-1).extra.reply_markup.inline_keyboard[1][0];
  const q = { ...message('').message, from: { id: 11, is_bot: true } };
  await s.handle({ callback_query: { message: q, from: { id: 42 }, data: button.callback_data } });
  s = new Sessions(opts);
  await s.handle(message('continue'));
  await s.bridges.get('论文').active?.done;
  assert.deepEqual(runs.map(r => r.sessionId), [null, null, 'id-论文']);
  await s.handle(message('/main'));
  await s.handle(message('back'));
  assert.deepEqual(main, ['old', 'back']);
  assert.equal(s.db.names.length, 3);
  assert.throws(() => new Sessions({ ...opts, config: { ...opts.config, userId: 8 } }), /mismatch/);
});

test('reject outsiders, stale commands, directory traversal and forged callbacks', async t => {
  const { opts, message } = fixture(t);
  const s = new Sessions(opts);
  await s.handle(message('/new outsider', 5));
  await s.handle({ message: { ...message('/new stale').message, date: 0 } });
  await s.handle(message('/new ../bad'));
  await s.handle(message('/new good'));
  await s.handle({ callback_query: { message: message('').message, from: { id: 5 }, data: 'use:0' } });
  assert.deepEqual(s.db.names, ['main', 'good']);
  assert.equal(s.db.current, 'good');
});

test('simultaneous turns retain their original destinations and permission buttons', async t => {
  const { opts, message, messages } = fixture(t);
  opts.runClaude = async function* (prompt, { canUseTool }) {
    const result = await canUseTool('Edit', { prompt });
    yield { type: 'result', subtype: 'success', result: prompt + result.behavior };
  };
  const s = new Sessions(opts);
  for (const name of ['A', 'B']) {
    await s.handle(message('/new ' + name));
    await s.handle(message(name));
    await new Promise(resolve => setImmediate(resolve));
  }
  await s.handle(message('/main'));
  for (const name of ['B', 'A']) {
    const index = messages.findIndex(m => m.text.startsWith('【' + name + '】Claude 请求'));
    const data = messages[index].extra.reply_markup.inline_keyboard[0][name === 'A' ? 0 : 1].callback_data;
    await s.handle({ callback_query: { message: { ...message('').message, message_id: index + 1 }, from: { id: 42 }, data } });
    await s.bridges.get(name).active?.done;
  }
  assert.ok(messages.some(m => m.text === '【A】Aallow'));
  assert.ok(messages.some(m => m.text === '【B】Bdeny'));
});

test('multi mode keeps resume and loads only one Telegram consumer', t => {
  const { opts: { config } } = fixture(t);
  const args = launchArguments({ config, root: '/srv/repo', node: process.execPath, sessionId: 'original', mode: 'default' });
  assert.equal(args[args.indexOf('--resume') + 1], 'original');
  assert.equal(args.includes('--channels'), false);
  assert.equal(JSON.parse(args[args.indexOf('--settings') + 1]).enabledPlugins['telegram@claude-plugins-official'], false);
  assert.equal(JSON.parse(args[args.indexOf('--mcp-config') + 1]).mcpServers.cc_sessions.args[0], join('/srv/repo', 'src', 'multi-channel.js'));
});

test('private topics resume independently and leave the general chat unchanged', async t => {
  const { opts, message, messages, runs, main } = fixture(t);
  let s = new Sessions(opts);
  const send = (id, text, extra = {}) => s.handle({ message: { ...message(text).message,
    is_topic_message: true, message_thread_id: id, ...extra } });
  await send(undefined, 'bad');
  await send(-1, 'bad');
  await send(12, 'bad', { from: { id: 5 } });
  await send(12, '', { forum_topic_created: { name: 'test' } });
  assert.equal(messages.length, 0);
  for (const id of [12, 23]) {
    await send(id, 'hello' + id);
    await s.bridges.get('topic:' + id).active?.done;
    assert.equal(messages.at(-1).extra.message_thread_id, id);
  }
  s = new Sessions(opts);
  await send(12, '', { forum_topic_edited: { name: 'renamed' } });
  await send(12, '/new other');
  await send(12, 'again');
  await s.bridges.get('topic:12').active?.done;
  await send(23, '/last');
  assert.equal(messages.at(-1).text, 'hello23');
  assert.deepEqual(runs.map(r => r.sessionId), [null, null, 'id-hello12']);
  assert.deepEqual(s.db.names, ['main']);
  await s.handle(message('general'));
  assert.deepEqual(main, ['general']);
  opts.api.call = async (method, body) => {
    assert.equal(method, 'createForumTopic');
    assert.deepEqual(body, { chat_id: 42, name: 'new topic' });
    return { message_thread_id: 34 };
  };
  await s.handle(message('/topic new topic'));
  assert.equal(messages.at(-1).extra.message_thread_id, 34);
});

test('a permission button can only approve the originating topic', async t => {
  const { opts, message, messages } = fixture(t);
  opts.runClaude = async function* (_, { canUseTool }) {
    const result = await canUseTool('Edit', {});
    yield { type: 'result', subtype: 'success', result: result.behavior };
  };
  const s = new Sessions(opts);
  const m = { ...message('hello').message, message_thread_id: 11, is_topic_message: true };
  await s.handle({ message: m });
  await new Promise(resolve => setImmediate(resolve));
  const data = messages.at(-1).extra.reply_markup.inline_keyboard[0][0].callback_data;
  const click = id => s.handle({ callback_query: { from: m.from, data,
    message: { ...m, message_id: messages.length, message_thread_id: id } } });
  await click(22);
  const b = s.bridges.get('topic:11');
  assert.equal(b.pending.size, 1);
  await click(11);
  await b.active?.done;
  assert.equal(messages.at(-1).text, 'allow');
  assert.ok(messages.every(x => x.extra.message_thread_id === 11));
});

test('all chunks stay in the topic with buttons only on the last chunk', async () => {
  const { Telegram } = await import('../src/telegram.js');
  const api = new Telegram('test', 42);
  const parts = [];
  api.call = async (_, body) => parts.push(body);
  await api.send('x'.repeat(8000), { message_thread_id: 12, reply_markup: {} });
  assert.deepEqual(parts.map(p => p.message_thread_id), [12, 12, 12]);
  assert.deepEqual(parts.map(p => !!p.reply_markup), [false, false, true]);
});

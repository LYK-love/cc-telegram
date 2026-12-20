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

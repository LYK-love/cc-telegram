import test from 'node:test';
import assert from 'node:assert/strict';
import { Bridge } from '../src/bridge.js';
import { Transcript, createRunner } from '../src/claude.js';
import { chunks, Telegram } from '../src/telegram.js';
import { privateOwner, safeError } from '../src/config.js';

const SESSION = '12345678-1234-1234-1234-123456789012';
function fixture(runClaude = async function* () {}) {
  const sent = [], calls = [], edits = [];
  const telegram = {
    async send(text, extra) { sent.push({ text, extra }); return { message_id: sent.length }; },
    async call(method, body) { calls.push({ method, body }); },
    async edit(id, text) { edits.push({ id, text }); },
  };
  const state = { data: { sessionId: null, last: '' }, patch(update) { Object.assign(this.data, update); } };
  const config = { userId: 42, token: 'secret', cwd: '.', staleMs: 600_000, approvalMs: 1000 };
  const bridge = new Bridge({ config, telegram, state, runClaude, now: () => 1_000_000, report() {} });
  const message = (text, overrides = {}) => ({ message: {
    from: { id: 42 }, chat: { id: 42, type: 'private' }, date: 1000, text, ...overrides,
  } });
  return { bridge, sent, calls, edits, state, config, message, telegram };
}
const tick = () => new Promise((resolve) => setImmediate(resolve));

test('ignores non-owner, groups, business messages, bots and edited messages', async () => {
  let runs = 0;
  const f = fixture(async function* () { runs++; });
  for (const override of [
    { from: { id: 43 } }, { chat: { id: 42, type: 'group' } },
    { business_connection_id: 'business' }, { from: { id: 42, is_bot: true } },
    { via_bot: { id: 1 } }, { sender_chat: { id: 42 } },
  ]) await f.bridge.handle(f.message('run', override));
  await f.bridge.handle({ edited_message: f.message('run').message });
  assert.equal(runs, 0);
  assert.equal(f.sent.length, 0);
  assert.equal(privateOwner(undefined, 42), false);
});

test('rejects stale messages and attachments without running Claude', async () => {
  const f = fixture(() => { throw new Error('must not run'); });
  await f.bridge.handle(f.message('old', { date: 1 }));
  await f.bridge.handle(f.message(undefined));
  assert.match(f.sent[0].text, /超过/);
  assert.match(f.sent[1].text, /文字/);
});

test('streams, saves session and final result, resumes next turn', async () => {
  const sessions = [];
  const f = fixture(async function* (_prompt, options) {
    sessions.push(options.sessionId);
    yield { type: 'system', session_id: SESSION };
    yield { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: '你好' } } };
    yield { type: 'assistant', message: { content: [{ type: 'text', text: '你好' }] } };
    yield { type: 'result', subtype: 'success', result: '你好，完整回复。', session_id: SESSION };
  });
  await f.bridge.handle(f.message('hello'));
  await f.bridge.active.done;
  assert.equal(f.state.data.sessionId, SESSION);
  assert.equal(f.state.data.last, '你好，完整回复。');
  assert.equal(f.sent.at(-1).text, '你好，完整回复。');
  await f.bridge.handle(f.message('follow up'));
  await f.bridge.active.done;
  assert.deepEqual(sessions, [null, SESSION]);
});

test('busy input is rejected; stop aborts the active turn and retains partial output', async () => {
  const f = fixture(async function* (_prompt, { controller }) {
    yield { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'partial' } } };
    await new Promise((resolve) => {
      if (controller.signal.aborted) resolve();
      else controller.signal.addEventListener('abort', resolve, { once: true });
    });
    throw new Error('aborted');
  });
  await f.bridge.handle(f.message('first'));
  const done = f.bridge.active.done;
  await tick();
  await f.bridge.handle(f.message('second'));
  assert.match(f.sent.at(-1).text, /这条未发送/);
  await f.bridge.handle(f.message('/new'));
  assert.match(f.sent.at(-1).text, /先 \/stop/);
  await f.bridge.handle(f.message('/stop'));
  await done;
  assert.equal(f.bridge.active, null);
  assert.match(f.state.data.last, /partial/);
});

test('approval requires the owner, matching message, and a single-use request', async () => {
  const f = fixture();
  const controller = new AbortController();
  const result = f.bridge.canUseTool('Bash', { command: 'pwd' }, controller.signal);
  await tick();
  const data = f.sent[0].extra.reply_markup.inline_keyboard[0][0].callback_data;
  const callback = (id, messageId = 1) => ({ callback_query: {
    id: 'cb', from: { id }, data, message: { message_id: messageId, chat: { id: 42, type: 'private' } },
  } });
  await f.bridge.handle(callback(99));
  await f.bridge.handle(callback(42, 999));
  assert.equal(f.bridge.pending.size, 1);
  await f.bridge.handle(callback(42));
  assert.deepEqual(await result, { behavior: 'allow', updatedInput: { command: 'pwd' } });
  await f.bridge.handle(callback(42));
  assert.match(f.calls.at(-1).body.text, /过期/);
});

test('approval timeout and stop fail closed', async () => {
  const f = fixture();
  f.config.approvalMs = 10;
  assert.equal((await f.bridge.canUseTool('Write', {}, new AbortController().signal)).behavior, 'deny');
  const controller = new AbortController();
  const result = f.bridge.canUseTool('Write', {}, controller.signal);
  controller.abort();
  assert.equal((await result).behavior, 'deny');
  assert.equal(f.bridge.pending.size, 0);
});

test('answers multiple questions using choices and free text', async () => {
  const f = fixture();
  const input = { questions: [
    { question: 'Format?', options: [{ label: 'Brief' }, { label: 'Long' }] },
    { question: 'Anything else?', options: [] },
  ] };
  const result = f.bridge.canUseTool('AskUserQuestion', input, new AbortController().signal);
  await tick();
  let id = [...f.bridge.pending.keys()][0];
  await f.bridge.handle(f.message(`/answer ${id} 99`));
  assert.equal(f.bridge.pending.size, 1);
  await f.bridge.handle(f.message(`/answer ${id} 2`));
  await tick();
  id = [...f.bridge.pending.keys()][0];
  await f.bridge.handle(f.message(`/answer ${id} 请用中文`));
  assert.deepEqual((await result).updatedInput.answers, { 'Format?': 'Long', 'Anything else?': '请用中文' });
});

test('persists full result when final Telegram delivery fails', async () => {
  const f = fixture(async function* () { yield { type: 'result', subtype: 'success', result: 'saved result' }; });
  const send = f.telegram.send;
  f.telegram.send = async (text, extra) => {
    if (text === 'saved result') throw new Error('network offline');
    return send(text, extra);
  };
  await f.bridge.handle(f.message('hello'));
  await f.bridge.active.done;
  assert.equal(f.state.data.last, 'saved result');
  assert.equal(f.bridge.active, null);
});

test('transcript excludes thinking, subagents and duplicate assistant payloads', () => {
  const t = new Transcript();
  t.accept({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'hidden' } } });
  t.accept({ type: 'stream_event', parent_tool_use_id: 'child', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'child' } } });
  t.accept({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'hello' } } });
  t.accept({ type: 'assistant', message: { content: [{ type: 'text', text: 'hello' }] } });
  assert.equal(t.text, 'hello');
  assert.throws(() => t.final(), /without a result/);
  t.accept({ type: 'result', subtype: 'error_max_turns', is_error: true, errors: ['limit reached'] });
  assert.throws(() => t.final(), /limit reached/);
});

test('splits long Unicode text without corrupting emoji', () => {
  const input = '你好🙂'.repeat(3000);
  const parts = chunks(input);
  assert.equal(parts.join(''), input);
  assert.ok(parts.every((part) => part.length <= 3800 && part.isWellFormed()));
});

test('Telegram does not blindly retry ambiguous sends or leak token URLs', async () => {
  let count = 0;
  const api = new Telegram('secret', 42, async () => {
    count++;
    return { status: 401, json: async () => ({ ok: false, error_code: 401, description: 'secret-url' }) };
  });
  await assert.rejects(api.send('hi'), /Telegram sendMessage failed \(401\)/);
  assert.equal(count, 1);
  assert.equal(safeError(new Error('url/secret/path'), 'secret'), 'url/[redacted]/path');
});

test('Claude adapter uses installed executable, explicit resume, and normal permission mode', () => {
  let request;
  const run = createRunner({ cwd: '.', executable: 'claude', model: 'sonnet' }, (value) => { request = value; });
  const controller = new AbortController();
  const canUseTool = () => {};
  run('hello', { sessionId: SESSION, controller, canUseTool });
  assert.equal(request.prompt, 'hello');
  assert.equal(request.options.pathToClaudeCodeExecutable, 'claude');
  assert.equal(request.options.resume, SESSION);
  assert.equal(request.options.permissionMode, 'default');
  assert.equal(request.options.canUseTool, canUseTool);
  assert.equal(request.options.abortController, controller);
  assert.equal(request.options.includePartialMessages, true);
  assert.equal('TELEGRAM_BOT_TOKEN' in request.options.env, false);
  assert.equal('TELEGRAM_USER_ID' in request.options.env, false);
  run('fresh', { controller, canUseTool });
  assert.equal('resume' in request.options, false);
});

test('oversized approval input is denied without sending a partial review', async () => {
  const f = fixture();
  const decision = await f.bridge.canUseTool('Write', { content: 'a'.repeat(21_000) }, new AbortController().signal);
  assert.equal(decision.behavior, 'deny');
  assert.equal(f.sent.length, 0);
});

test('new and resume select sessions explicitly without executing a task', async () => {
  const f = fixture(() => { throw new Error('must not run'); });
  await f.bridge.handle(f.message(`/resume ${SESSION}`));
  assert.equal(f.state.data.sessionId, SESSION);
  await f.bridge.handle(f.message('/resume bad-id'));
  assert.equal(f.state.data.sessionId, SESSION);
  await f.bridge.handle(f.message('/new'));
  assert.equal(f.state.data.sessionId, null);
  assert.equal(f.bridge.active, null);
});

test('always allows this tool and parallel requests, can be revoked, and is not persisted', async () => {
  const f = fixture();
  const signal = new AbortController().signal;
  const first = f.bridge.canUseTool('WebSearch', { query: 'one' }, signal);
  const second = f.bridge.canUseTool('WebSearch', { query: 'two' }, signal);
  await tick();
  const data = f.sent[0].extra.reply_markup.inline_keyboard[1][0].callback_data;
  const callback = { callback_query: { id: 'cb', from: { id: 42 }, data,
    message: { message_id: 1, chat: { id: 42, type: 'private' } } } };
  await f.bridge.handle(callback);
  assert.equal((await first).behavior, 'allow');
  assert.equal((await second).behavior, 'allow');
  const count = f.sent.length;
  assert.equal((await f.bridge.canUseTool('WebSearch', { query: 'three' }, signal)).behavior, 'allow');
  assert.equal(f.sent.length, count);
  await f.bridge.handle(f.message('/permissions'));
  assert.match(f.sent.at(-1).text, /WebSearch/);
  await f.bridge.handle(f.message('/revoke WebSearch'));
  assert.equal(f.bridge.allowedTools.size, 0);
  // Replaying an already consumed button cannot restore the grant.
  await f.bridge.handle(callback);
  assert.equal(f.bridge.allowedTools.size, 0);
  const controller = new AbortController();
  const again = f.bridge.canUseTool('WebSearch', {}, controller.signal);
  await tick();
  assert.equal(f.bridge.pending.size, 1);
  controller.abort();
  assert.equal((await again).behavior, 'deny');
  const fresh = new Bridge({ config: f.config, telegram: f.telegram, state: f.state, runClaude() {} });
  assert.equal(fresh.allowedTools.size, 0);
});

test('remembered grants respect tool scope, cancellation, and SDK suppression', async () => {
  const f = fixture();
  f.bridge.allowedTools.add('WebSearch');
  f.bridge.allowedTools.add('ExitPlanMode');
  for (const [tool, context] of [['Bash', {}], ['WebSearch', { suppressAlwaysAllowRule: true }], ['ExitPlanMode', {}]]) {
    const controller = new AbortController();
    const result = f.bridge.canUseTool(tool, {}, controller.signal, context);
    await tick();
    assert.equal(f.bridge.pending.size, 1);
    if (tool !== 'Bash') {
      assert.equal(f.sent.at(-1).extra.reply_markup.inline_keyboard.length, 1);
      const id = [...f.bridge.pending.keys()][0];
      await f.bridge.handle({ callback_query: { id: 'forged', from: { id: 42 },
        data: `permission:${id}:always`, message: { message_id: f.sent.length, chat: { id: 42, type: 'private' } } } });
      assert.equal(f.bridge.pending.size, 1);
    }
    controller.abort();
    assert.equal((await result).behavior, 'deny');
  }
  const controller = new AbortController();
  controller.abort();
  assert.equal((await f.bridge.canUseTool('WebSearch', {}, controller.signal)).behavior, 'deny');
  await f.bridge.handle(f.message('/revoke all', { from: { id: 99 } }));
  assert.equal(f.bridge.allowedTools.size, 2);
  await f.bridge.handle(f.message('/revoke all'));
  assert.equal(f.bridge.allowedTools.size, 0);
});

test('global permit is owner-only, persists, reaches Claude and switches back', async () => {
  let received;
  const f = fixture(async function* (_prompt, options) {
    received = options.permissionMode;
    yield { type: 'result', subtype: 'success', result: 'done' };
  });
  await f.bridge.handle(f.message('/permit on', { from: { id: 99 } }));
  assert.equal(f.state.data.permissionMode, undefined);
  await f.bridge.handle(f.message('/permit on'));
  assert.equal(f.state.data.permissionMode, 'bypassPermissions');
  await f.bridge.handle(f.message('run'));
  await f.bridge.active.done;
  assert.equal(received, 'bypassPermissions');
  f.bridge.allowedTools.add('Bash');
  await f.bridge.handle(f.message('/permit off'));
  assert.equal(f.state.data.permissionMode, 'default');
  assert.equal(f.bridge.allowedTools.size, 0);
  await f.bridge.handle(f.message('run again'));
  await f.bridge.active.done;
  assert.equal(received, 'default');
});

test('switching global mode cancels the current turn and pending approvals', async () => {
  const f = fixture(async function* (_prompt, { canUseTool }) {
    const decision = await canUseTool('Bash', { command: 'pwd' });
    assert.equal(decision.behavior, 'deny');
    yield { type: 'result', subtype: 'success', result: 'done' };
  });
  await f.bridge.handle(f.message('start'));
  const done = f.bridge.active.done;
  await tick();
  assert.equal(f.bridge.pending.size, 1);
  await f.bridge.handle(f.message('/permit on'));
  await done;
  assert.equal(f.bridge.active, null);
  assert.equal(f.bridge.pending.size, 0);
  assert.equal(f.state.data.permissionMode, 'bypassPermissions');
});

test('SDK bypass mode is explicitly enabled only for global permit', () => {
  let request;
  const run = createRunner({ cwd: '.', executable: 'claude' }, (r) => { request = r; });
  run('hello', { controller: new AbortController(), permissionMode: 'bypassPermissions' });
  assert.equal(request.options.permissionMode, 'bypassPermissions');
  assert.equal(request.options.allowDangerouslySkipPermissions, true);
  run('hello', { controller: new AbortController() });
  assert.equal(request.options.permissionMode, 'default');
  assert.equal(request.options.allowDangerouslySkipPermissions, false);
});

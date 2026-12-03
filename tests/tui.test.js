import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { prepareChannel, selectedSession, permissionMode, launchArguments, socketName, writePrivate } from '../src/tui-config.js';
import { serviceUnit } from '../src/service-unit.js';

const id = '12345678-1234-1234-1234-123456789012';
function fixture(t) {
  mkdirSync('.test-tmp', { recursive: true });
  const root = mkdtempSync(resolve('.test-tmp/tui-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { root, config: { stateDir: root, cwd: root, userId: 42 } };
}

test('service regression: WorkingDirectory starts with slash, never a quote', () => {
  const unit = serviceUnit({ root: '/srv/cc-telegram', node: '/usr/bin/node', path: '/usr/bin' });
  assert.match(unit, /^WorkingDirectory=\/srv\/cc-telegram$/m);
  assert.match(unit, /^ExecStart="\/usr\/bin\/node" src\/tui.js supervise$/m);
  assert.doesNotMatch(unit, /^WorkingDirectory="/m);
  assert.match(serviceUnit({ root: '/home/a project%name', node: '/usr/bin/node', path: '/bin', legacy: true }),
    /^WorkingDirectory=\/home\/a project%%name$/m);
  assert.throws(() => serviceUnit({ root: '/home/bad\nExecStart=evil', node: '/bin/node', path: '/bin' }));
});

test('unit is accepted by the real systemd parser when available', (t) => {
  if (spawnSync('systemd-analyze', ['--version']).status !== 0) { t.skip('systemd-analyze is unavailable on this host'); return; }
  const { root } = fixture(t);
  const file = join(root, 'cc-telegram.service');
  const special = join(root, 'with spaces%literal');
  mkdirSync(special);
  for (const working of [root, special]) {
    writeFileSync(file, serviceUnit({ root: working, node: process.execPath, path: process.env.PATH }));
    const result = spawnSync('systemd-analyze', ['verify', file], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  }
});

test('channel migration permits only existing owner and leaves unrelated config alone', (t) => {
  const { config } = fixture(t);
  const directory = prepareChannel(config);
  const access = JSON.parse(readFileSync(join(directory, 'access.json'), 'utf8'));
  assert.deepEqual(access, { dmPolicy: 'allowlist', allowFrom: ['42'], groups: {} });
  assert.equal(prepareChannel(config), directory);
  writePrivate(join(directory, 'access.json'), { ...access, allowFrom: ['43'] });
  assert.throws(() => prepareChannel(config), /differs/);
});

test('TUI resumes its own session instead of whichever conversation was most recent', (t) => {
  const { config } = fixture(t);
  writePrivate(join(config.stateDir, 'state.json'), { cwd: config.cwd, owner: 42, sessionId: id, permissionMode: 'bypassPermissions' });
  assert.equal(selectedSession(config), id);
  assert.equal(permissionMode(config), 'bypassPermissions');
  const next = '99999999-1234-1234-1234-123456789012';
  writePrivate(join(config.stateDir, 'tui-session.json'), { cwd: config.cwd, owner: 42, sessionId: next });
  assert.equal(selectedSession(config), next);
  writePrivate(join(config.stateDir, 'tui-session.json'), { cwd: config.cwd, owner: 999, sessionId: id });
  assert.throws(() => selectedSession(config), /different/);
});

test('interactive arguments load official channel and preserve exact session; no print mode', (t) => {
  const { root, config } = fixture(t);
  const args = launchArguments({ config, root, node: process.execPath, sessionId: id, mode: 'bypassPermissions' });
  assert.ok(args.includes('plugin:telegram@claude-plugins-official'));
  assert.equal(args[args.indexOf('--resume') + 1], id);
  assert.ok(args.includes('--dangerously-skip-permissions'));
  assert.ok(!args.includes('-p') && !args.includes('--continue'));
  assert.ok(JSON.parse(args[args.indexOf('--settings') + 1]).hooks.SessionStart.length);
  assert.equal(socketName(root), socketName(root));
  assert.notEqual(socketName(root), socketName(root + '-other'));
});

test('session hook tracks a TUI clear/resume without printing conversation data', (t) => {
  const { config } = fixture(t);
  const result = spawnSync(process.execPath, ['src/tui-session-hook.js', config.stateDir, '42', config.cwd], {
    input: JSON.stringify({ hook_event_name: 'SessionStart', source: 'clear', session_id: id }), encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, '');
  assert.equal(selectedSession(config), id);
});

test('new session uses explicit UUID and manual permissions unless explicitly enabled', (t) => {
  const { root, config } = fixture(t);
  assert.equal(selectedSession(config), null);
  assert.equal(permissionMode(config), 'default');
  const args = launchArguments({ config, root, node: process.execPath, sessionId: null, mode: 'default' });
  assert.ok(!args.includes('--resume') && !args.includes('--dangerously-skip-permissions'));
  assert.match(args[args.indexOf('--session-id') + 1], /^[a-f0-9-]{36}$/);
  const persisted = JSON.parse(readFileSync(join(config.stateDir, 'tui-settings.json'), 'utf8'));
  assert.equal(persisted.permissionMode, 'default');
});

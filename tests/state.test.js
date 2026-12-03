import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { State } from '../src/state.js';

function directory(t) {
  const base = resolve('.test-tmp');
  mkdirSync(base, { recursive: true });
  const path = mkdtempSync(join(base, 'state-'));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}

test('state survives restart and refuses workspace/owner mixups', (t) => {
  const dir = directory(t);
  new State(dir, 'workspace-a', 42).patch({ offset: 123, sessionId: 'id', last: 'answer' });
  const restored = new State(dir, 'workspace-a', 42);
  assert.equal(restored.data.offset, 123);
  assert.equal(restored.data.last, 'answer');
  assert.throws(() => new State(dir, 'workspace-b', 42), /mismatch/);
  assert.throws(() => new State(dir, 'workspace-a', 43), /mismatch/);
  assert.equal(statSync(join(dir, 'state.json')).mode & 0o777, 0o600);
});

test('one process per state directory; corrupt state is not reset silently', (t) => {
  const dir = directory(t);
  const state = new State(dir, '.', 42);
  const unlock = state.lock();
  assert.throws(() => state.lock(), /bridge.lock exists/);
  unlock();
  state.lock()();
  writeFileSync(join(dir, 'state.json'), '{');
  assert.throws(() => new State(dir, '.', 42), SyntaxError);
});

test('permission mode persists, old state defaults to manual, invalid modes fail', (t) => {
  const dir = directory(t);
  const state = new State(dir, '.', 42);
  state.patch({ permissionMode: 'bypassPermissions' });
  assert.equal(new State(dir, '.', 42).data.permissionMode, 'bypassPermissions');
  const legacy = { ...state.data };
  delete legacy.permissionMode;
  writeFileSync(join(dir, 'state.json'), JSON.stringify(legacy));
  assert.equal(new State(dir, '.', 42).data.permissionMode, 'default');
  writeFileSync(join(dir, 'state.json'), JSON.stringify({ ...legacy, permissionMode: 'unknown' }));
  assert.throws(() => new State(dir, '.', 42), /mismatch/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { acquireLock, checkLock } from '../src/lock.js';
import { diagnosePane } from '../src/health.js';

function fixture(t) {
  const base = resolve('.test-tmp');
  mkdirSync(base, { recursive: true });
  const dir = mkdtempSync(join(base, 'lock-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { dir, lock: join(dir, 'bridge.lock') };
}
const dead = () => { throw Object.assign(new Error('dead'), { code: 'ESRCH' }); };

test('dead PID is recovered on startup and release is idempotent', (t) => {
  const { dir, lock } = fixture(t);
  writeFileSync(lock, '12345');
  const release = acquireLock(dir, dead);
  assert.equal(readFileSync(lock, 'utf8'), String(process.pid));
  release(); release();
  assert.equal(existsSync(lock), false);
});
test('installer recovers stale lock but never deletes live or unverifiable locks', (t) => {
  const { dir, lock } = fixture(t);
  writeFileSync(lock, '12345');
  assert.throws(() => checkLock(dir, () => {}), /is running/);
  assert.throws(() => checkLock(dir, () => { throw Object.assign(new Error(), { code: 'EPERM' }); }), /leaving it untouched/);
  assert.equal(readFileSync(lock, 'utf8'), '12345');
  checkLock(dir, dead);
  assert.equal(existsSync(lock), false);
});
test('invalid PID and concurrent recovery are conservative', (t) => {
  const { dir, lock } = fixture(t);
  for (const value of ['', '0', '-1', '1', 'oops', '999999999999999999999']) {
    writeFileSync(lock, value);
    assert.throws(() => acquireLock(dir, dead), /invalid PID/);
    assert.equal(readFileSync(lock, 'utf8'), value);
  }
  mkdirSync(join(dir, 'bridge.lock.guard'));
  assert.throws(() => acquireLock(dir, dead), /Another process/);
});
test('release does not remove a different owner lock', (t) => {
  const { dir, lock } = fixture(t);
  const release = acquireLock(dir);
  writeFileSync(lock, '12345');
  release();
  assert.equal(readFileSync(lock, 'utf8'), '12345');
});
test('diagnostics distinguish trust and tool prompts without claiming readiness', () => {
  assert.match(diagnosePane('Yes, I trust this folder'), /目录信任/);
  assert.match(diagnosePane('Do you want to proceed?'), /工具授权/);
  assert.match(diagnosePane('Login required'), /登录/);
  assert.match(diagnosePane(''), /不能据此确认/);
});

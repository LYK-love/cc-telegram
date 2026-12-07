import { mkdirSync, rmdirSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

// Serialize recovery and acquisition so two starters cannot remove each other's lock.
function guarded(directory, action) {
  const guard = join(directory, 'bridge.lock.guard');
  try { mkdirSync(guard, { mode: 0o700 }); }
  catch (error) {
    if (error.code === 'EEXIST') throw new Error('Another process is checking bridge.lock. Retry shortly; if this persists, run npm run doctor.');
    throw error;
  }
  try { return action(); } finally { rmdirSync(guard); }
}

function clearDeadLock(directory, probe) {
  const path = join(directory, 'bridge.lock');
  let value;
  try { value = readFileSync(path, 'utf8').trim(); }
  catch (error) { if (error.code === 'ENOENT') return; throw error; }
  const pid = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(pid) || pid <= 1) {
    throw new Error('bridge.lock contains an invalid PID; leaving it untouched. Run npm run doctor.');
  }
  try { probe(pid, 0); }
  catch (error) {
    if (error.code !== 'ESRCH') throw new Error(`Cannot verify bridge.lock PID ${pid}; leaving it untouched (${error.code}).`);
    unlinkSync(path);
    return;
  }
  throw new Error(`bridge.lock exists (PID ${pid} is running). Exit the foreground CC with /exit, or stop its service, then retry. Run npm run doctor for status.`);
}

export function checkLock(directory, probe = process.kill) {
  return guarded(directory, () => clearDeadLock(directory, probe));
}

export function acquireLock(directory, probe = process.kill) {
  const path = join(directory, 'bridge.lock');
  guarded(directory, () => {
    clearDeadLock(directory, probe);
    writeFileSync(path, String(process.pid), { flag: 'wx', mode: 0o600 });
  });
  let released = false;
  return () => {
    if (released) return;
    guarded(directory, () => {
      try {
        if (readFileSync(path, 'utf8') === String(process.pid)) unlinkSync(path);
      } catch (error) { if (error.code !== 'ENOENT') throw error; }
    });
    released = true;
  };
}

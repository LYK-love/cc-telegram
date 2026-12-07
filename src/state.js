import { mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { acquireLock } from './lock.js';

export class State {
  constructor(directory, cwd, owner) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    this.directory = directory;
    this.path = join(directory, 'state.json');
    this.data = { version: 1, cwd, owner, offset: 0, sessionId: null, last: '', permissionMode: 'default' };
    try {
      const saved = JSON.parse(readFileSync(this.path, 'utf8'));
      if (saved.version !== 1 || saved.cwd !== cwd || saved.owner !== owner ||
          !Number.isSafeInteger(saved.offset) || saved.offset < 0 ||
          (saved.sessionId !== null && typeof saved.sessionId !== 'string') ||
          typeof saved.last !== 'string' ||
          (saved.permissionMode !== undefined && !['default', 'bypassPermissions'].includes(saved.permissionMode))) {
        throw new Error('State configuration mismatch. Use a separate CC_STATE_DIR for this owner/workspace.');
      }
      this.data = { ...this.data, ...saved };
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }

  patch(update) {
    const data = { ...this.data, ...update };
    const temporary = `${this.path}.tmp`;
    writeFileSync(temporary, JSON.stringify(data, null, 2), { mode: 0o600 });
    renameSync(temporary, this.path);
    this.data = data;
  }

  lock() {
    return acquireLock(this.directory);
  }
}

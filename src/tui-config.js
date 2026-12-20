import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const PLUGIN = 'telegram@claude-plugins-official';
export const SESSION = 'claude';
export const shellQuote = (value) => "'" + value.replaceAll("'", "'\\''") + "'";
export const socketName = (root) => 'cc-telegram-' + createHash('sha256').update(resolve(root)).digest('hex').slice(0, 12);

export function readJson(path, fallback = null) {
  try { return JSON.parse(readFileSync(path, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return fallback; throw error; }
}
export function writePrivate(path, data) {
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
  renameSync(temporary, path);
}

export function prepareChannel(config) {
  const directory = join(config.stateDir, 'official-telegram');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  // This instance uses its own plugin state, leaving global plugin access alone.
  const accessPath = join(directory, 'access.json');
  if (existsSync(accessPath)) {
    const access = readJson(accessPath);
    if (access.dmPolicy !== 'allowlist' || !Array.isArray(access.allowFrom) ||
        access.allowFrom.length !== 1 || String(access.allowFrom[0]) !== String(config.userId) ||
        !access.groups || Object.keys(access.groups).length) {
      throw new Error('Channel access differs from the configured single owner. Review official-telegram/access.json before starting.');
    }
  } else {
    writeFileSync(accessPath, JSON.stringify({ dmPolicy: 'allowlist', allowFrom: [String(config.userId)], groups: {} }, null, 2),
      { flag: 'wx', mode: 0o600 });
  }
  return directory;
}

export function selectedSession(config) {
  const current = readJson(join(config.stateDir, 'tui-session.json'));
  const legacy = current ? null : readJson(join(config.stateDir, 'state.json'));
  const saved = current || legacy;
  if (saved && (saved.cwd !== config.cwd || saved.owner !== config.userId)) {
    throw new Error('Saved session belongs to a different workspace or owner.');
  }
  const id = saved?.sessionId;
  if (id && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    throw new Error('Invalid saved Claude session ID.');
  }
  return id || null;
}

export function permissionMode(config) {
  const path = join(config.stateDir, 'tui-settings.json');
  let saved = readJson(path);
  if (!saved) {
    const legacy = readJson(join(config.stateDir, 'state.json'));
    if (legacy && (legacy.cwd !== config.cwd || legacy.owner !== config.userId)) throw new Error('Legacy state owner/workspace mismatch.');
    saved = { permissionMode: legacy?.permissionMode || 'default' };
    writePrivate(path, saved);
  }
  if (!['default', 'bypassPermissions'].includes(saved.permissionMode)) throw new Error('Invalid TUI permission mode.');
  return saved.permissionMode;
}

export function launchArguments({ config, root, node, sessionId, mode }) {
  const hook = [node, join(root, 'src', 'tui-session-hook.js'), config.stateDir,
    String(config.userId), config.cwd].map(shellQuote).join(' ');
  const channel = config.multi ? ['--mcp-config', JSON.stringify({ mcpServers: {
    cc_sessions: { command: node, args: [join(root, 'src', 'multi-channel.js')] },
  } }), '--dangerously-load-development-channels', 'server:cc_sessions'] : ['--channels', `plugin:${PLUGIN}`];
  const args = [...channel, '--settings', JSON.stringify({
    ...(config.multi ? { enabledPlugins: { [PLUGIN]: false } } : {}),
    hooks: { SessionStart: [{ hooks: [{ type: 'command', command: hook, timeout: 10 }] }] },
  }), '--permission-mode', mode, '--allow-dangerously-skip-permissions'];
  if (mode === 'bypassPermissions') args.push('--dangerously-skip-permissions');
  if (sessionId) args.push('--resume', sessionId);
  else args.push('--session-id', randomUUID());
  if (config.model) args.push('--model', config.model);
  return args;
}

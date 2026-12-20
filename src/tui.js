#!/usr/bin/env node
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { readConfig, safeError } from './config.js';
import { State } from './state.js';
import { checkLock } from './lock.js';
import { PLUGIN, SESSION, socketName, shellQuote, prepareChannel, selectedSession,
  permissionMode, launchArguments, writePrivate } from './tui-config.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const tmuxArgs = ['-L', socketName(root)];
const tmux = (...args) => execFileSync('tmux', [...tmuxArgs, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const sessionExists = () => spawnSync('tmux', [...tmuxArgs, 'has-session', '-t', SESSION], { stdio: 'ignore' }).status === 0;

function checkCommand(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8', stdio: 'pipe' });
  if (result.error || result.status !== 0) throw new Error(`Cannot run ${command}. Install it or fix PATH before starting TUI mode.`);
}

async function runInteractive(config) {
  if (!process.stdin.isTTY) throw new Error('Claude TUI requires a terminal. Use the tmux supervisor for background operation.');
  const state = new State(config.stateDir, config.cwd, config.userId);
  const unlock = state.lock();
  const handlers = new Map();
  try {
    const channelDir = prepareChannel(config);
    const args = launchArguments({ config, root, node: process.execPath,
      sessionId: selectedSession(config), mode: permissionMode(config) });
    const env = { ...process.env, TELEGRAM_STATE_DIR: channelDir, TELEGRAM_ACCESS_MODE: 'static' };
    if (config.multi) delete env.TELEGRAM_BOT_TOKEN;
    const child = spawn(config.executable, args, {
      cwd: config.cwd, stdio: 'inherit',
      env,
    });
    // The foreground Claude receives terminal SIGINT too. Let it cancel a turn
    // or exit itself instead of terminating this wrapper and stranding the lock.
    const interrupt = () => {};
    handlers.set('SIGINT', interrupt);
    process.on('SIGINT', interrupt);
    for (const signal of ['SIGTERM', 'SIGHUP']) {
      const handler = () => child.kill('SIGTERM');
      handlers.set(signal, handler);
      process.on(signal, handler);
    }
    await new Promise((done, reject) => {
      child.once('error', reject);
      child.once('exit', (code, signal) => code === 0 ? done()
        : reject(new Error(`Claude TUI exited (${signal || code}). Inspect the terminal for its error.`)));
    });
  } finally {
    for (const [signal, handler] of handlers) process.removeListener(signal, handler);
    unlock();
  }
}

async function supervise(config) {
  checkCommand('tmux', ['-V']);
  if (sessionExists()) throw new Error('The dedicated TUI tmux session already exists. Attach instead of starting another supervisor.');
  const stop = new AbortController();
  const shutdown = () => stop.abort();
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  const command = ['exec', shellQuote(process.execPath), shellQuote(join(root, 'src', 'tui.js')), 'inside'].join(' ');
  try {
    tmux('-f', '/dev/null', 'new-session', '-d', '-s', SESSION, '-x', '160', '-y', '48', '-c', root,
      command, ';', 'set-option', '-w', '-t', SESSION, 'remain-on-exit', 'on');
    console.error('Claude TUI running. Attach with: npm run tui:attach');
    while (!stop.signal.aborted) {
      if (!sessionExists()) throw new Error('TUI tmux session disappeared.');
      const status = tmux('display-message', '-p', '-t', SESSION, '#{pane_dead} #{pane_dead_status}').trim();
      if (status.startsWith('1 ')) throw new Error(`TUI pane exited (${status}). Check journalctl --user -u cc-telegram.`);
      await sleep(2000, undefined, { signal: stop.signal }).catch(() => {});
    }
  } finally {
    if (sessionExists()) {
      const dead = tmux('display-message', '-p', '-t', SESSION, '#{pane_dead}').trim() === '1';
      if (!dead) {
        const pid = Number(tmux('display-message', '-p', '-t', SESSION, '#{pane_pid}').trim());
        if (Number.isSafeInteger(pid) && pid > 1) {
          try { process.kill(pid, 'SIGTERM'); } catch (error) { if (error.code !== 'ESRCH') throw error; }
        }
        for (let i = 0; i < 30 && existsSync(join(config.stateDir, 'bridge.lock')); i++) await sleep(1000);
      }
      try { tmux('kill-session', '-t', SESSION); } catch {}
    }
    process.removeListener('SIGTERM', shutdown);
    process.removeListener('SIGINT', shutdown);
  }
}

async function main() {
  const command = process.argv[2] || 'run';
  if (['--help', '-h'].includes(command)) {
    console.log(`cc-telegram TUI mode (official Telegram Channel)
prepare        Install official plugin and migrate owner access; requires Bun
run            Open the full Claude TUI in this terminal
attach         Attach to systemd-managed tmux TUI; Ctrl+B then D detaches
supervise      Run the tmux supervisor (used by systemd)
permit on|off  Persist the next TUI startup's permission mode; restart to apply
The existing .env and selected Claude conversation are reused.`);
    return;
  }
  if (!['prepare', 'run', 'inside', 'attach', 'supervise', 'permit'].includes(command)) throw new Error('Unknown TUI command; use --help.');
  process.chdir(root);
  process.loadEnvFile(join(root, '.env'));
  const config = readConfig();
  if (command === 'attach') {
    if (!process.stdin.isTTY) throw new Error('Attach from an interactive SSH terminal.');
    const result = spawnSync('tmux', [...tmuxArgs, 'attach-session', '-t', SESSION], { stdio: 'inherit' });
    if (result.error || result.status !== 0) throw new Error('没有可接入的 TUI。先运行 npm run doctor；若尚未安装服务，运行 npm run service:install 并确认成功。不要在安装失败后继续 attach。');
    return;
  }
  mkdirSync(config.stateDir, { recursive: true, mode: 0o700 });
  if (command === 'permit') {
    const value = process.argv[3];
    if (!['on', 'off'].includes(value)) throw new Error('Usage: npm run tui:permit -- on|off');
    writePrivate(join(config.stateDir, 'tui-settings.json'), { permissionMode: value === 'on' ? 'bypassPermissions' : 'default' });
    console.log('Saved for the next TUI startup. Restart cc-telegram.service to apply; this does not change the running TUI.');
    return;
  }
  checkCommand(config.executable, ['--version']);
  checkCommand('bun', ['--version']);
  if (command === 'prepare') {
    checkLock(config.stateDir);
    selectedSession(config);
    prepareChannel(config);
    permissionMode(config);
    const installed = spawnSync(config.executable, ['plugin', 'install', PLUGIN, '--scope', 'user'], {
      cwd: config.cwd, stdio: 'inherit',
    });
    if (installed.error || installed.status !== 0) throw new Error('Official plugin installation failed. Check the Claude marketplace and retry.');
    writePrivate(join(config.stateDir, 'tui-ready.json'), { plugin: PLUGIN });
    console.log('Prepared. Run npm run tui once to complete terminal trust/consent and test Telegram; then /exit and install the service.');
    return;
  }
  if (!existsSync(join(config.stateDir, 'tui-ready.json'))) throw new Error('Run npm run tui:prepare first.');
  if (command === 'supervise') return supervise(config);
  return runInteractive(config);
}

main().catch((error) => { console.error(safeError(error, process.env.TELEGRAM_BOT_TOKEN)); process.exitCode = 1; });

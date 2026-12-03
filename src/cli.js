#!/usr/bin/env node
import { setTimeout as sleep } from 'node:timers/promises';
import { readConfig, safeError } from './config.js';
import { State } from './state.js';
import { Telegram } from './telegram.js';
import { loadClaude } from './claude.js';
import { Bridge } from './bridge.js';

async function main() {
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    console.log(`cc-telegram — personal Telegram bridge for Claude Code

Usage: node --env-file=.env src/cli.js
       node src/cli.js --help

Required: TELEGRAM_BOT_TOKEN, TELEGRAM_USER_ID, CC_CWD
Optional: CC_EXECUTABLE (claude), CC_MODEL, CC_STATE_DIR (.cc-telegram)
Run with the same OS account that has logged into Claude Code.
One bot token and state directory per bridge process. See README.md.`);
    return;
  }
  if (process.argv.length > 2) throw new Error('Unknown argument. Use --help.');
  const config = readConfig();
  const state = new State(config.stateDir, config.cwd, config.userId);
  const unlock = state.lock();
  let bridge;
  const stop = new AbortController();
  const shutdown = () => { stop.abort(); bridge?.active?.controller.abort(); };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  try {
    const runClaude = await loadClaude(config);
    const telegram = new Telegram(config.token, config.userId);
    const hook = await telegram.call('getWebhookInfo', {}, stop.signal);
    if (hook.url) throw new Error('This bot has an active webhook. Use a separate bot for cc-telegram.');
    await telegram.call('getMe', {}, stop.signal);
    bridge = new Bridge({ config, telegram, state, runClaude });
    console.error('cc-telegram started. Waiting for messages from the configured owner.');
    while (!stop.signal.aborted) {
      try {
        const updates = await telegram.call('getUpdates', {
          offset: state.data.offset, timeout: 30, allowed_updates: ['message', 'callback_query'],
        }, stop.signal);
        for (const update of updates) {
          if (stop.signal.aborted) break;
          if (!Number.isSafeInteger(update.update_id) || update.update_id < state.data.offset) continue;
          // At-most-once dispatch: never silently replay a command after a crash.
          state.patch({ offset: update.update_id + 1 });
          await bridge.handle(update);
        }
      } catch (error) {
        if (stop.signal.aborted) break;
        if ([401, 403, 409].includes(error.code)) throw error;
        console.error(safeError(error, config.token));
        await sleep(3000, undefined, { signal: stop.signal }).catch(() => {});
      }
    }
  } finally {
    await bridge?.close();
    unlock();
    process.removeListener('SIGINT', shutdown);
    process.removeListener('SIGTERM', shutdown);
  }
}

main().catch((error) => {
  console.error(safeError(error, process.env.TELEGRAM_BOT_TOKEN));
  process.exitCode = 1;
});

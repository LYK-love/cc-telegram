#!/usr/bin/env node
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { randomBytes } from 'node:crypto';
import { existsSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { homedir } from 'node:os';
import { Telegram } from './telegram.js';
import { pairedUser, envText } from './pairing.js';
import { safeError } from './config.js';

let token;
async function main() {
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    console.log('Usage: node src/setup.js\nInteractive setup: hidden bot token, private-chat pairing, then a private .env file.\nRun in the repository on the server. Defaults to ~/claude-workspace (created if needed).');
    return;
  }
  if (process.argv.length > 2) throw new Error('Unknown argument. Use --help.');
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('Run setup in an interactive server terminal.');
  if (existsSync('.env')) throw new Error('.env already exists; edit it manually. Setup will not overwrite it.');
  let hidden = false;
  const output = new Writable({ write(chunk, encoding, done) {
    if (!hidden) process.stdout.write(chunk, encoding);
    done();
  } });
  const rl = createInterface({ input: process.stdin, output, terminal: true });
  // Hidden input includes cursor movement and pasted token text.
  process.stdout.write('粘贴 BotFather 给你的 Bot Token（输入不显示）：');
  hidden = true;
  try {
    token = (await rl.question('')).trim();
    hidden = false;
    process.stdout.write('\n');
    if (!/^\d+:[A-Za-z0-9_-]+$/.test(token)) throw new Error('Token 格式不正确。');
    const telegram = new Telegram(token, 0);
    const bot = await telegram.call('getMe', {});
    const hook = await telegram.call('getWebhookInfo', {});
    if (hook.url) throw new Error('这个 Bot 已有 webhook，请创建一个专用 Bot。');
    const code = randomBytes(8).toString('hex');
    const earliest = Math.floor(Date.now() / 1000);
    console.log(`\n打开 Telegram 中的 @${bot.username}，在私聊里发送：\n\n/pair ${code}\n\n等待配对，最多 3 分钟。`);
    const deadline = AbortSignal.timeout(180_000);
    let offset = 0;
    let owner;
    while (!owner) {
      const updates = await telegram.call('getUpdates', {
        offset, timeout: 25, allowed_updates: ['message'],
      }, deadline);
      owner = pairedUser(updates, code, earliest);
      for (const update of updates) offset = Math.max(offset, update.update_id + 1);
    }
    console.log(`收到配对：${owner.name} ${owner.username ? '@' + owner.username : ''}，用户 ID：${owner.id}`);
    const confirm = await rl.question('确认这是你自己的 Telegram 账户？输入 yes：');
    if (confirm.trim().toLowerCase() !== 'yes') throw new Error('配对已取消，没有写入配置。');
    const defaultWorkspace = resolve(homedir(), 'claude-workspace');
    const answer = await rl.question(`Claude 工作目录 [${defaultWorkspace}，不存在时创建]：`);
    const cwd = resolve(answer.trim() || defaultWorkspace);
    if (cwd === defaultWorkspace) mkdirSync(cwd, { recursive: true, mode: 0o700 });
    if (!statSync(cwd).isDirectory()) throw new Error('工作目录必须是已有文件夹。');
    writeFileSync('.env', envText({ token, userId: owner.id, cwd }), { flag: 'wx', mode: 0o600 });
    if (cwd === homedir()) console.log('注意：HOME 的信任确认可能只对本次 CC 会话有效；后台重启后需接入 TUI 再次确认。专用项目目录更适合后台运行。');
    console.log('\n配置已保存到 .env（权限 600）。运行 claude auth status 检查登录，然后 npm run tui:prepare 和 npm run tui。首次验证完成后 /exit，再运行 npm run service:install。');
  } finally {
    hidden = false;
    rl.close();
  }
}

main().catch((error) => {
  // Do not print error causes or request objects, which can contain the token URL.
  console.error(safeError(error, token));
  token = undefined;
  process.exitCode = 1;
});

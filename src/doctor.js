#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readConfig, safeError } from './config.js';
import { socketName, SESSION } from './tui-config.js';
import { diagnosePane } from './health.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const run = (command, args) => spawnSync(command, args, { encoding: 'utf8', timeout: 5000 });
try {
  process.chdir(root);
  process.loadEnvFile(join(root, '.env'));
  const config = readConfig();
  console.log('cc-telegram 检查（只读，不发送 TG 消息、不打印 Token 或聊天内容）');
  if (existsSync(join(config.stateDir, 'bridge.lock.guard'))) console.log('WARN 锁检查正在进行或曾中断。稍后重试；若持续存在，确认所有桥接器及其 Claude 子进程停止后再清理 bridge.lock.guard 目录。');
  for (const [cmd, args] of [['tmux', ['-V']], ['bun', ['--version']], [config.executable, ['--version']]]) {
    const result = run(cmd, args);
    console.log(`${result.status === 0 ? 'OK' : 'FAIL'} 可执行程序：${cmd}`);
  }
  try {
    const value = readFileSync(join(config.stateDir, 'bridge.lock'), 'utf8').trim();
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) <= 1) {
      console.log('WARN 锁文件 PID 无效，需要检查，程序不会自动删除。');
    } else {
      try { process.kill(Number(value), 0); console.log(`OK 锁进程 ${value} 存在（不等于 TG 已就绪）。`); }
      catch (error) { console.log(error.code === 'ESRCH' ? 'WARN 失效锁，下次启动或安装会自动清理。' : 'WARN 无法核实锁进程，保留锁。'); }
    }
  } catch (error) { if (error.code === 'ENOENT') console.log('INFO 当前没有锁文件。'); else throw error; }
  const service = run('systemctl', ['--user', 'show', 'cc-telegram.service', '-p', 'LoadState', '-p', 'ActiveState', '-p', 'SubState', '-p', 'NRestarts']);
  console.log(service.status === 0 ? service.stdout.trim() : 'WARN 无法查询 systemd 用户服务。');
  if (/LoadState=(not-found|bad-setting|error)/.test(service.stdout || '')) console.log('NEXT 运行 npm run service:install 修复服务配置，并确认成功。');
  const linger = run('loginctl', ['show-user', String(process.getuid?.() ?? ''), '-p', 'Linger']);
  if (linger.status === 0) console.log(linger.stdout.trim());
  if (/Linger=no/.test(linger.stdout || '')) console.log('NEXT 注销后保持运行：sudo loginctl enable-linger "$USER"');
  const tmux = ['-L', socketName(root)];
  const pane = run('tmux', [...tmux, 'display-message', '-p', '-t', SESSION, '#{pane_dead}']);
  if (pane.status !== 0) {
    console.log('FAIL 没有受管 TUI。服务尚未安装时运行 npm run service:install；已安装时查看 journalctl --user -u cc-telegram -n 30。');
    process.exitCode = 1;
  } else if (pane.stdout.trim() === '1') {
    console.log('FAIL TUI 已退出。npm run tui:attach 查看保留的错误画面。');
    process.exitCode = 1;
  } else {
    console.log('OK tmux TUI 存活。');
    const screen = run('tmux', [...tmux, 'capture-pane', '-p', '-t', SESSION]);
    console.log(diagnosePane(screen.status === 0 ? screen.stdout : ''));
  }
  if (config.cwd === homedir()) console.log('WARN 工作目录为 HOME，信任确认可能在重启后再次出现。接入 TUI 确认；不要为消除提示而直接迁移已有会话目录。');
  console.log('检查结束。Telegram 是否可用仍需实际发送消息验证；诊断不会自动批准权限。');
} catch (error) {
  console.error(safeError(error, process.env.TELEGRAM_BOT_TOKEN));
  process.exitCode = 1;
}

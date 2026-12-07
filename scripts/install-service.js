#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serviceUnit } from '../src/service-unit.js';
import { readConfig, safeError } from '../src/config.js';
import { checkLock } from '../src/lock.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const systemctl = (...args) => execFileSync('systemctl', ['--user', ...args], { stdio: 'inherit' });
try {
  if (process.argv.includes('--help')) {
    console.log('Install/start the systemd user service in TUI mode. Pass --legacy for the old headless bridge. The unit is verified before replacing the installed file.');
  } else {
    const legacy = process.argv.includes('--legacy');
    if (process.platform !== 'linux') throw new Error('Run this installer on the Linux server.');
    if (process.argv.slice(2).some((arg) => arg !== '--legacy')) throw new Error('Unknown argument. Use --help.');
    process.chdir(root);
    process.loadEnvFile(join(root, '.env'));
    const config = readConfig();
    if (Number(process.versions.node.split('.')[0]) < 22) throw new Error('Node.js 22+ is required.');
    execFileSync('systemctl', ['--user', 'show-environment'], { stdio: 'pipe' });
    if (!legacy) {
      for (const [cmd, args] of [['tmux', ['-V']], ['bun', ['--version']], [config.executable, ['--version']]]) {
        const result = spawnSync(cmd, args, { stdio: 'pipe' });
        if (result.error || result.status !== 0) throw new Error(`Cannot run ${cmd}. Install it/fix PATH first.`);
      }
      if (!existsSync(join(config.stateDir, 'tui-ready.json')) || !existsSync(join(config.stateDir, 'tui-session.json'))) {
        throw new Error('Run npm run tui:prepare, then npm run tui to complete initial dialogs and test it; /exit before installing the service.');
      }
    }
    const directory = join(homedir(), '.config', 'systemd', 'user');
    const staging = join(config.stateDir, 'unit-check');
    mkdirSync(staging, { recursive: true, mode: 0o700 });
    mkdirSync(directory, { recursive: true });
    const staged = join(staging, 'cc-telegram.service');
    writeFileSync(staged, serviceUnit({ root, node: process.execPath, path: process.env.PATH, legacy }), { mode: 0o600 });
    execFileSync('systemd-analyze', ['--user', 'verify', staged], { stdio: 'inherit' });
    const active = spawnSync('systemctl', ['--user', 'is-active', '--quiet', 'cc-telegram.service']);
    if (active.status === 0) systemctl('stop', 'cc-telegram.service');
    checkLock(config.stateDir);
    const destination = join(directory, 'cc-telegram.service');
    if (existsSync(destination)) writeFileSync(destination + '.bak', readFileSync(destination), { mode: 0o600 });
    writeFileSync(destination + '.tmp', readFileSync(staged), { mode: 0o600 });
    renameSync(destination + '.tmp', destination);
    systemctl('daemon-reload');
    spawnSync('systemctl', ['--user', 'reset-failed', 'cc-telegram.service'], { stdio: 'ignore' });
    systemctl('enable', '--now', 'cc-telegram.service');
    systemctl('--no-pager', 'status', 'cc-telegram.service');
    console.log('\nCheck logout persistence: loginctl show-user "$USER" -p Linger');
    console.log('If Linger=no: sudo loginctl enable-linger "$USER"');
    if (!legacy) console.log('Open the same TUI: npm run tui:attach (detach with Ctrl+B then D)');
    if (!legacy && config.cwd === homedir()) console.log('注意：CC_CWD 是 HOME。Claude 可能在每次重启后重新询问信任，请接入 TUI 确认。新部署建议使用专用项目目录。');
    console.log('服务运行不代表 Telegram 已就绪。运行 npm run doctor 检查；首次启动后接入 TUI 查看授权提示。');
    console.log('Logs: journalctl --user -u cc-telegram -f');
  }
} catch (error) {
  console.error(safeError(error, process.env.TELEGRAM_BOT_TOKEN));
  process.exitCode = 1;
}

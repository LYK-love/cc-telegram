import { isAbsolute } from 'node:path';

function clean(value) {
  if (typeof value !== 'string' || /[\r\n\0]/.test(value)) throw new Error('Invalid unit value.');
  return value;
}
export function unitQuote(value) {
  return '"' + clean(value).replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('%', '%%') + '"';
}
export function serviceUnit({ root, node, path, legacy = false }) {
  if (!isAbsolute(root) || !isAbsolute(node)) throw new Error('Service paths must be absolute.');
  // WorkingDirectory is a path directive, not an ExecStart argument list.
  // In particular, surrounding quotes become literal path characters.
  const workingDirectory = clean(root).replaceAll('%', '%%');
  if (root.includes('\\')) throw new Error('Backslashes in the repository path are not supported.');
  const executable = unitQuote(node.replaceAll('$', '$$'));
  return `[Unit]
Description=Claude Code ${legacy ? 'Telegram bridge (legacy)' : 'TUI with Telegram channel'}
After=network-online.target
StartLimitIntervalSec=120
StartLimitBurst=3

[Service]
Type=simple
WorkingDirectory=${workingDirectory}
ExecStart=${executable} ${legacy ? '--env-file=.env src/cli.js' : 'src/tui.js supervise'}
Environment=${unitQuote('PATH=' + path)}
Restart=on-failure
RestartSec=5
TimeoutStopSec=90
UMask=0077

[Install]
WantedBy=default.target
`;
}

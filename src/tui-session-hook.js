// SessionStart runs for startup/resume/clear, keeping restart on this exact session.
import { join } from 'node:path';
import { writePrivate } from './tui-config.js';

try {
  const [directory, owner, cwd] = process.argv.slice(2);
  let input = '';
  for await (const chunk of process.stdin) {
    input += chunk;
    if (input.length > 1_000_000) throw new Error('Hook input too large.');
  }
  const event = JSON.parse(input);
  if (event.hook_event_name !== 'SessionStart' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(event.session_id)) {
    throw new Error('Invalid SessionStart event.');
  }
  writePrivate(join(directory, 'tui-session.json'), {
    sessionId: event.session_id, cwd, owner: Number(owner), updatedAt: new Date().toISOString(),
  });
} catch (error) {
  console.error('cc-telegram session tracking failed: ' + error.message);
  process.exitCode = 1;
}

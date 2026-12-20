// Dynamic loading keeps unit tests and --help independent of SDK installation.
export async function loadClaude(config) {
  const { query } = await import('@anthropic-ai/claude-agent-sdk');
  return createRunner(config, query);
}

export function createRunner(config, query) {
  const env = { ...process.env };
  delete env.TELEGRAM_BOT_TOKEN;
  delete env.TELEGRAM_USER_ID;
  return (prompt, { sessionId, controller, canUseTool, permissionMode = 'default' }) => query({
    prompt,
    options: {
      cwd: config.cwd,
      ...(config.multi ? { settings: { enabledPlugins: { 'telegram@claude-plugins-official': false } } } : {}),
      env,
      ...(config.model ? { model: config.model } : {}),
      ...(config.executable ? { pathToClaudeCodeExecutable: config.executable } : {}),
      ...(sessionId ? { resume: sessionId } : {}),
      abortController: controller,
      includePartialMessages: true,
      permissionMode,
      allowDangerouslySkipPermissions: permissionMode === 'bypassPermissions',
      settingSources: ['user', 'project', 'local'],
      systemPrompt: { type: 'preset', preset: 'claude_code' },
      canUseTool,
    },
  });
}

export class Transcript {
  constructor() { this.text = ''; this.result = null; }

  accept(message) {
    if (message.parent_tool_use_id) return;
    if (message.type === 'stream_event') {
      const event = message.event;
      if (event.type === 'content_block_start' && event.content_block?.type === 'text') {
        if (this.text && !this.text.endsWith('\n\n')) this.text += '\n\n';
        this.text += event.content_block.text || '';
      }
      if (event.type === 'content_block_delta' && event.delta?.type === 'text_delta') {
        this.text += event.delta.text;
      }
    }
    if (message.type === 'result') this.result = message;
  }

  final() {
    const result = this.result;
    if (!result) throw new Error('Claude ended without a result. Check server authentication and logs.');
    if (result.is_error || result.subtype !== 'success') {
      throw new Error((result.errors || [result.result || result.subtype]).join('\n'));
    }
    return result.result || this.text || '本轮已结束，没有文本回复。';
  }
}

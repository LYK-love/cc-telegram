import { randomBytes } from 'node:crypto';
import { privateOwner, safeError } from './config.js';
import { Preview } from './telegram.js';
import { Transcript } from './claude.js';

export const HELP = `直接发文字即可与服务器上的 Claude Code 对话。
/new — 开始新会话（不删除旧记录）
/resume <session-id> — 恢复已有会话
/status — 当前会话和状态
/stop — 中断当前回复
/last — 重发上次结果
/answer <id> <回答> — 回答 Claude 的问题
/permit on|off — 开关全局免确认（重启后仍有效；切换会中断当前轮）
/permissions — 查看本次运行记住的工具授权
/revoke <工具名|all> — 撤销记住的授权
/help — 帮助
同一时间处理一条消息；忙碌时的新消息不会排队。`;

export function parseAnswer(text, question) {
  if (!/^\d+(\s*,\s*\d+)*$/.test(text)) return text;
  const indexes = text.split(',').map(Number);
  if ((!question.multiSelect && indexes.length !== 1) ||
      indexes.some((index) => index < 1 || index > (question.options?.length || 0))) {
    throw new Error('选项编号无效，请重新回答。');
  }
  return [...new Set(indexes)].map((index) => question.options[index - 1].label).join(', ');
}

export class Bridge {
  constructor({ config, telegram, state, runClaude, now = Date.now, report = console.error }) {
    Object.assign(this, { config, telegram, state, runClaude, now, report });
    this.active = null;
    this.pending = new Map();
    this.allowedTools = new Set();
  }

  async handle(update) {
    if (update.callback_query) return this.callback(update.callback_query);
    const message = update.message;
    if (!privateOwner(message, this.config.userId)) return;
    if (!Number.isFinite(message.date) || this.now() - message.date * 1000 > this.config.staleMs) {
      await this.telegram.send('这条消息已超过 10 分钟，未执行。请重新发送。');
      return;
    }
    if (!message.text) {
      await this.telegram.send('第一版仅支持文字消息，请把内容以文字发给我。');
      return;
    }
    const text = message.text.trim();
    const [command, ...args] = text.split(/\s+/);
    switch (command.toLowerCase().replace(/@\w+$/, '')) {
      case '/start': case '/help': return this.telegram.send(HELP);
      case '/status': return this.telegram.send(
        `状态：${this.active ? (this.pending.size ? '等待你的回答' : '正在处理') : '空闲'}\n` +
        `全局免确认：${this.state.data.permissionMode === 'bypassPermissions' ? '开启' : '关闭'}\n` +
        `会话：${this.state.data.sessionId || '尚未开始'}\n目录：${this.config.cwd}`);
      case '/last': return this.telegram.send(this.state.data.last || '还没有结果。');
      case '/permit': {
        if (args.length !== 1 || !['on', 'off'].includes(args[0].toLowerCase())) {
          return this.telegram.send('用法：/permit on 开启全局免确认，/permit off 关闭。设置会保存；切换会中断当前轮，从下一条消息生效。');
        }
        const mode = args[0].toLowerCase() === 'on' ? 'bypassPermissions' : 'default';
        const changed = (this.state.data.permissionMode || 'default') !== mode;
        this.state.patch({ permissionMode: mode });
        if (mode === 'default') this.allowedTools.clear();
        const interrupted = changed && this.active;
        if (interrupted) this.active.controller.abort();
        return this.telegram.send(
          (mode === 'bypassPermissions'
            ? '全局免确认已开启：包括命令执行和文件修改。设置已保存，切换会话和重启后仍有效。/permit off 可关闭。'
            : '全局免确认已关闭，逐工具桥接授权也已清空。Claude 自身已有规则不变。') +
          (interrupted ? '\n已请求中断当前轮；等收到中断通知后，请重新发送任务，新模式从下一轮生效。已执行的操作不会撤回。' : ''));
      }
      case '/permissions': return this.telegram.send(
        `全局免确认：${this.state.data.permissionMode === 'bypassPermissions' ? '开启（/permit off 关闭）' : '关闭'}\n` + (this.allowedTools.size
        ? `本次服务运行期间始终允许（该工具的所有参数）：\n${[...this.allowedTools].sort().join('\n')}\n/revoke 工具名 或 /revoke all 撤销；重启后清空。`
        : '没有记住的工具授权。Claude 自身已有的权限规则不在此列表中。'));
      case '/revoke': {
        if (args.length !== 1) return this.telegram.send('用法：/revoke <工具名|all>');
        if (args[0].toLowerCase() === 'all') this.allowedTools.clear();
        else this.allowedTools.delete(args[0]);
        return this.telegram.send('已撤销对应的逐工具桥接授权。全局免确认需 /permit off 关闭；已放行的操作不会被取消，Claude 自身的规则不变。');
      }
      case '/stop':
        if (!this.active) return this.telegram.send('当前没有运行中的任务。');
        this.active.controller.abort();
        return this.telegram.send('已请求中断，正在等待 Claude 结束。');
      case '/new': case '/resume': {
        if (this.active) return this.telegram.send('请先 /stop，等待本轮结束后再切换会话。');
        const resume = command.toLowerCase().startsWith('/resume');
        if (resume && (args.length !== 1 || !/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(args[0]))) {
          return this.telegram.send('用法：/resume <完整的 session-id>');
        }
        this.state.patch({ sessionId: resume ? args[0] : null, last: '' });
        return this.telegram.send(resume ? '已选择会话；发送下一条消息时恢复。' : '已开始新会话，直接发送消息即可。');
      }
      case '/answer': {
        const match = /^\/answer(?:@\w+)?\s+(\S+)\s+([\s\S]+)$/i.exec(text);
        const pending = match && this.pending.get(match[1]);
        if (!pending || pending.kind !== 'question') return this.telegram.send('问题不存在或已过期。');
        try {
          const answer = parseAnswer(match[2].trim(), pending.question);
          pending.finish(answer);
          return this.telegram.send('已收到回答。');
        } catch (error) { return this.telegram.send(error.message); }
      }
      default:
        if (text.startsWith('/')) return this.telegram.send('不支持这个命令，发送 /help 查看。');
    }
    if (!text) return;
    if (this.active) return this.telegram.send('Claude 正在处理上一条消息。这条未发送；请等回复完成，或先 /stop。');
    const active = { controller: new AbortController(), done: null };
    this.active = active; // Reserve before the first network await.
    active.done = this.run(text, active).catch((error) => {
      this.report(safeError(error, this.config.token));
    });
  }

  async callback(callback) {
    const message = callback.message;
    if (!privateOwner({ ...message, from: callback.from }, this.config.userId) || callback.inline_message_id) return;
    const match = /^permission:([a-f0-9]+):(allow|deny|always)$/.exec(callback.data || '');
    const pending = match && this.pending.get(match[1]);
    const valid = pending?.kind === 'permission' && pending.messageId === message.message_id &&
      (match[2] !== 'always' || pending.canRemember);
    if (valid) {
      if (match[2] === 'always') {
        this.allowedTools.add(pending.tool);
        // Parallel requests already displayed for this tool are covered too.
        for (const entry of this.pending.values()) {
          if (entry.kind === 'permission' && entry.tool === pending.tool && entry.canRemember) entry.finish(true);
        }
      } else pending.finish(match[2] === 'allow');
    }
    await this.telegram.call('answerCallbackQuery', {
      callback_query_id: callback.id, text: valid ? '已处理' : '该请求已过期或已处理',
    });
  }

  async waitFor(kind, detail, signal, buildMessage) {
    if (signal.aborted) return null;
    const id = randomBytes(8).toString('hex');
    let finish;
    const answer = new Promise((resolve) => { finish = resolve; });
    const entry = { kind, ...detail, finish: (value) => {
      if (!this.pending.delete(id)) return;
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      finish(value);
    } };
    const onAbort = () => entry.finish(null);
    const timer = setTimeout(onAbort, this.config.approvalMs);
    this.pending.set(id, entry);
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      const { text, extra } = buildMessage(id);
      const sent = await this.telegram.send(text, extra);
      entry.messageId = sent.message_id;
    } catch (error) {
      entry.finish(null);
      this.report(safeError(error, this.config.token));
    }
    const decision = await answer;
    if (kind === 'permission' && entry.messageId) {
      const status = decision === true
        ? (this.allowedTools.has(entry.tool) ? '已允许（本次服务运行期间始终允许此工具）' : '已允许这一次')
        : (decision === false ? '已拒绝' : '已取消或过期');
      void this.telegram.edit(entry.messageId, `${entry.tool}：${status}。`).catch(() => {});
    }
    return decision;
  }

  async canUseTool(tool, input, signal, context = {}) {
    if (signal.aborted) return { behavior: 'deny', message: 'Operation cancelled.' };
    if (tool === 'AskUserQuestion') {
      const answers = {};
      for (const question of input.questions || []) {
        const answer = await this.waitFor('question', { question }, signal, (id) => ({
          text: `${question.question}\n\n${(question.options || []).map((option, i) =>
            `${i + 1}. ${option.label} — ${option.description || ''}`).join('\n')}\n\n` +
            `请发送 /answer ${id} 你的答案\n可填选项编号${question.multiSelect ? '（逗号分隔多选）' : ''}或自由文字；5 分钟内有效。`,
        }));
        if (answer === null) return { behavior: 'deny', message: 'The user did not answer before cancellation or timeout.' };
        answers[question.question] = answer;
      }
      return { behavior: 'allow', updatedInput: { ...input, answers } };
    }
    const canRemember = !context.suppressAlwaysAllowRule && tool !== 'ExitPlanMode' && tool !== 'EnterPlanMode';
    if (canRemember && this.allowedTools.has(tool)) return { behavior: 'allow', updatedInput: input };
    // Never show an approval button for incomplete tool arguments.
    const details = JSON.stringify(input, null, 2);
    if (details.length > 20_000) return { behavior: 'deny', message: 'Input too long to review in Telegram. Ask for a smaller operation.' };
    const allowed = await this.waitFor('permission', { tool, canRemember }, signal, (id) => ({
      text: `Claude 请求使用 ${tool}：\n\n${details}\n\n请求 5 分钟内有效。` +
        (canRemember ? `\n“始终允许此工具”适用于 ${tool} 的所有参数，直到撤销或服务重启；包括切换会话。` : ''),
      extra: { reply_markup: { inline_keyboard: [[
        { text: '允许这一次', callback_data: `permission:${id}:allow` },
        { text: '拒绝', callback_data: `permission:${id}:deny` },
      ], ...(canRemember ? [[{ text: '始终允许此工具（本次运行）', callback_data: `permission:${id}:always` }]] : [])] } },
    }));
    return allowed === true
      ? { behavior: 'allow', updatedInput: input }
      : { behavior: 'deny', message: 'User denied the operation, or the permission request expired.' };
  }

  async run(prompt, active) {
    let preview;
    const transcript = new Transcript();
    try {
      const sent = await this.telegram.send('已收到，Claude 正在处理…');
      preview = new Preview(this.telegram, sent.message_id);
      for await (const message of this.runClaude(prompt, {
        permissionMode: this.state.data.permissionMode || 'default',
        sessionId: this.state.data.sessionId, controller: active.controller,
        canUseTool: (tool, input, context = {}) => this.canUseTool(tool, input,
          context.signal ? AbortSignal.any([context.signal, active.controller.signal]) : active.controller.signal, context),
      })) {
        if (!message.parent_tool_use_id && message.session_id && message.session_id !== this.state.data.sessionId) {
          this.state.patch({ sessionId: message.session_id });
        }
        transcript.accept(message);
        if (transcript.text) preview.update(transcript.text);
      }
      if (active.controller.signal.aborted) throw new Error('已中断。');
      const text = transcript.final();
      this.state.patch({ last: text }); // Recover with /last if delivery fails.
      await preview.finish('回复完成 ↓').catch(() => {});
      await this.telegram.send(text);
    } catch (error) {
      const stopped = active.controller.signal.aborted;
      const text = stopped ? '本轮已中断。' : `本轮未完成：${safeError(error, this.config.token)}`;
      if (stopped && transcript.text) this.state.patch({ last: `[中断前的部分回复]\n${transcript.text}` });
      await preview?.finish(text).catch(() => {});
      await this.telegram.send(text).catch((failure) => this.report(safeError(failure, this.config.token)));
    } finally {
      active.controller.abort();
      if (this.active === active) this.active = null;
    }
  }

  async close() {
    const active = this.active;
    if (!active) return;
    active.controller.abort();
    await active.done;
  }
}

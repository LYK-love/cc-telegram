// Heuristics only: terminal text is not an official readiness API.
export function diagnosePane(screen) {
  if (/WARNING: Loading development channels/i.test(screen)) {
    return 'WAIT 多会话 Channel 等待确认。运行 npm run tui:attach，核对 server:cc_sessions。';
  }
  if (/Yes, I trust this folder|trust (this|the) (folder|workspace)/i.test(screen)) {
    return 'WAIT CC 正在等待目录信任确认。运行 npm run tui:attach，在终端确认。';
  }
  if (/Do you want to proceed\?|Allow this tool|Tool use/i.test(screen)) {
    return 'WAIT CC 可能正在等待工具授权。查看 Telegram 授权或 npm run tui:attach。';
  }
  if (/Sign in|Please log in|Login required/i.test(screen)) {
    return 'WAIT CC 可能需要登录。运行 npm run tui:attach 检查。';
  }
  return 'INFO 未识别到常见授权提示，但不能据此确认 TG 就绪。用 Telegram 发送消息验证。';
}

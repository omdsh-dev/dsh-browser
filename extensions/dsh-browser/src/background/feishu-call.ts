/**
 * Feishu call classification for the opt-in `browser_feishu` tool.
 *
 * Earlier names stay recognized so a leftover call is still refused when the
 * switch is off, and so approvals can tell a read from a write.
 *
 * @module
 */

/** Whether this name belongs to the Feishu tool group. */
export function isFeishuToolName(name: string): boolean {
  return name === 'browser_feishu' || name === 'browser_feishu_markdown' || name === 'browser_feishu_table'
}

/** Whether this Feishu call only reads page content. */
export function isFeishuReadCall(call: { name: string; args: Record<string, unknown> }): boolean {
  if (!isFeishuToolName(call.name)) return false
  const action = call.args.action
  if (call.name === 'browser_feishu_table') return action === 'read' || action === 'read_table' || action === undefined
  if (call.name === 'browser_feishu_markdown') return action !== 'write'
  return action === 'read' || action === 'read_table' || action === undefined
}

/** Whether this Feishu call changes the document or a table. */
export function isFeishuWriteCall(call: { name: string; args: Record<string, unknown> }): boolean {
  if (!isFeishuToolName(call.name)) return false
  return !isFeishuReadCall(call) && typeof call.args.action === 'string'
}

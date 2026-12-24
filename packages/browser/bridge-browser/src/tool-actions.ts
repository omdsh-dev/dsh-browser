/** Public tool actions mapped to the existing extension operations and approval boundaries. */
export const TOOL_ACTIONS = {
  browser_navigate: {
    goto: 'browser_navigate',
    back: 'browser_back',
    forward: 'browser_forward',
    reload: 'browser_reload',
  },
  browser_tabs: {
    list: 'browser_list_tabs',
    open: 'browser_open_tab',
    follow: 'browser_follow_tab',
    close: 'browser_close_tab',
  },
  browser_devtools_network: {
    start: 'browser_devtools_network',
    stop: 'browser_devtools_network',
    status: 'browser_devtools_network',
    list: 'browser_devtools_list_requests',
    get: 'browser_devtools_get_request',
    body: 'browser_devtools_request_body',
  },
} as const

/** Also used by the panel to display the precise action in live and stored turns. */
export function browserOperation(name: string, action: unknown): string | undefined {
  if (!Object.hasOwn(TOOL_ACTIONS, name)) return undefined
  const actions: Record<string, string> = TOOL_ACTIONS[name as keyof typeof TOOL_ACTIONS]
  return typeof action === 'string' && Object.hasOwn(actions, action) ? actions[action] : undefined
}

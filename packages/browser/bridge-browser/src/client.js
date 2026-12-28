/**
 * Browser half of `@yuxianglin/dsh-bridge-browser`.
 *
 * When the host plugin is active, this client registers a General-settings row
 * that shows the pasteable bridge WebSocket URL for the Chrome extension, and
 * an update check on this plugin's page in the plugin manager.
 */
window.__ModuleLoader__.load({
  id: '@yuxianglin/dsh-bridge-browser',
  factory: (require) => {
    const module = { exports: {} }
    const React = require('react')

    const BRIDGE_PATH = '/ext/bridge'
    const BRIDGE_CONFIG_PATH = '/ext/bridge-config'
    const BRIDGE_BROWSER_PAGES_PATH = '/ext/browser-pages'
    const BRIDGE_BROWSER_READ_PATH = '/ext/browser-read'
    const BRIDGE_UPDATE_CHECK_PATH = '/ext/bridge-update-check'
    const PACKAGE_NAME = '@yuxianglin/dsh-bridge-browser'
    const LOCALE_NS = 'bridge-browser'
    const STYLE_ID = '@yuxianglin/dsh-bridge-browser/BridgeAddressRow'
    const inject = ['slots', 'locale', 'inputTriggers']

    const dictionaries = {
      zh: {
        'bridgeAddress.title': '浏览器桥地址',
        'bridgeAddress.help': '粘贴到 Chrome 扩展「桥地址」设置；本机一般无需 Token。',
        'bridgeAddress.copy': '复制',
        'bridgeAddress.copied': '已复制',
        'bridgeAddress.loading': '正在读取…',
        'bridgeAddress.unavailable': '暂时无法读取桥地址',
        'updateCheck.title': '更新',
        'updateCheck.help': '检查 GitHub 上是否有比当前安装更新的版本。',
        'updateCheck.action': '检查更新',
        'updateCheck.retry': '重新检查',
        'updateCheck.checking': '正在检查…',
        'updateCheck.upToDate': '已是最新',
        'updateCheck.available': '发现新版本。重新运行安装命令即可更新。',
        'updateCheck.checkout': '当前从源码 checkout 安装，请在该目录中更新。',
        'updateCheck.noRecord': '没有找到安装记录。重新运行安装命令后即可检查更新。',
        'updateCheck.unavailable': '暂时无法检查更新',
        'updateCheck.compare': '查看变更',
      },
      en: {
        'bridgeAddress.title': 'Browser bridge address',
        'bridgeAddress.help': 'Paste into the Chrome extension Bridge address setting. Loopback needs no token.',
        'bridgeAddress.copy': 'Copy',
        'bridgeAddress.copied': 'Copied',
        'bridgeAddress.loading': 'Loading…',
        'bridgeAddress.unavailable': 'Bridge address unavailable',
        'updateCheck.title': 'Updates',
        'updateCheck.help': 'Check whether GitHub has a newer version than this installation.',
        'updateCheck.action': 'Check for updates',
        'updateCheck.retry': 'Check again',
        'updateCheck.checking': 'Checking…',
        'updateCheck.upToDate': 'Up to date',
        'updateCheck.available': 'A newer version is available. Rerun the install command to update.',
        'updateCheck.checkout': 'Installed from a source checkout. Update it from that directory.',
        'updateCheck.noRecord': 'No install record was found. Rerun the install command to enable update checks.',
        'updateCheck.unavailable': 'Could not check for updates',
        'updateCheck.compare': 'View changes',
      },
    }

    function bridgeWsUrlFromLocation(location) {
      const wsProtocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
      const hostname = location.hostname === 'localhost' ? '127.0.0.1' : location.hostname
      const host = location.port === '' ? hostname : `${hostname}:${location.port}`
      return `${wsProtocol}//${host}${BRIDGE_PATH}`
    }

    async function resolveBridgeWsUrl(location) {
      const fallback = bridgeWsUrlFromLocation(location)
      try {
        const response = await fetch(`${location.origin}${BRIDGE_CONFIG_PATH}`, {
          signal: AbortSignal.timeout(1_500),
        })
        if (!response.ok) return fallback
        const body = await response.json()
        if (typeof body?.wsUrl === 'string'
          && (body.wsUrl.startsWith('ws://') || body.wsUrl.startsWith('wss://'))) {
          return body.wsUrl
        }
      } catch {
        // Fall through to the reconstructed URL.
      }
      return fallback
    }

    function installStyle() {
      if (typeof document === 'undefined') return () => {}
      if (document.querySelector(`style[data-plugin-css=${JSON.stringify(STYLE_ID)}]`) !== null) {
        return () => {}
      }
      const style = document.createElement('style')
      style.dataset.plugin = '@yuxianglin/dsh-bridge-browser'
      style.dataset.pluginCss = STYLE_ID
      style.textContent = [
        '.dshBridgeAddressRow{border-bottom:1px solid var(--dsw-alias-border-l2);display:flex;flex-direction:column;gap:8px;padding:16px 0}',
        '.dshBridgeAddressTitle{color:var(--dsw-alias-label-primary);font-size:14px;font-weight:400;line-height:22px}',
        '.dshBridgeAddressHelp{color:var(--dsw-alias-label-tertiary);font-size:12px;font-weight:400;line-height:18px}',
        '.dshBridgeAddressBody{display:flex;align-items:center;gap:8px;min-width:0}',
        '.dshBridgeAddressValue{flex:1;min-width:0;margin:0;padding:8px 12px;border-radius:10px;background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-primary);font:400 12px/18px ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;user-select:all;-webkit-user-select:all;overflow-x:auto;white-space:nowrap}',
        '.dshBridgeAddressCopy{flex:none;height:32px;padding:0 12px;border:none;border-radius:16px;background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:18px;cursor:pointer}',
        '.dshBridgeAddressCopy:hover{background:var(--dsw-alias-interactive-bg-hover)}',
        '.dshBridgeAddressCopy:disabled{cursor:default;opacity:0.6}',
        '.dshBridgeUpdateCheck{display:flex;flex-direction:column;gap:8px;padding:16px 0;border-top:1px solid var(--dsw-alias-border-l2);min-width:0}',
        '.dshBridgeUpdateCheck .dshBridgeAddressHelp{margin:0}',
        '.dshBridgeUpdateCheckBody{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;min-width:0}',
        '.dshBridgeUpdateCheckStatus{color:var(--dsw-alias-label-secondary);font-size:13px;line-height:20px;min-width:0}',
        '.dshBridgeUpdateCheckLink{color:var(--dsw-alias-label-primary);font-size:13px;line-height:20px;text-decoration:underline;text-underline-offset:2px}',
      ].join('')
      document.head.append(style)
      return () => style.remove()
    }

    function BridgeAddressRow({ t }) {
      const [address, setAddress] = React.useState('')
      const [status, setStatus] = React.useState('loading')
      const [copied, setCopied] = React.useState(false)

      React.useEffect(() => {
        let cancelled = false
        void resolveBridgeWsUrl(window.location).then((url) => {
          if (cancelled) return
          setAddress(url)
          setStatus('ready')
        }).catch(() => {
          if (cancelled) return
          setStatus('error')
        })
        return () => { cancelled = true }
      }, [])

      React.useEffect(() => {
        if (!copied) return undefined
        const timer = window.setTimeout(() => setCopied(false), 1_500)
        return () => window.clearTimeout(timer)
      }, [copied])

      const onCopy = React.useCallback(async () => {
        if (address === '') return
        try {
          await navigator.clipboard.writeText(address)
          setCopied(true)
        } catch {
          const selection = window.getSelection()
          const node = document.querySelector('.dshBridgeAddressValue')
          if (selection !== null && node instanceof HTMLElement) {
            const range = document.createRange()
            range.selectNodeContents(node)
            selection.removeAllRanges()
            selection.addRange(range)
          }
        }
      }, [address])

      const value = status === 'loading'
        ? t('bridgeAddress.loading')
        : status === 'error'
          ? t('bridgeAddress.unavailable')
          : address

      return React.createElement(
        'div',
        { className: 'dshBridgeAddressRow' },
        React.createElement('div', { className: 'dshBridgeAddressTitle' }, t('bridgeAddress.title')),
        React.createElement('p', { className: 'dshBridgeAddressHelp' }, t('bridgeAddress.help')),
        React.createElement(
          'div',
          { className: 'dshBridgeAddressBody' },
          React.createElement(
            'code',
            {
              className: 'dshBridgeAddressValue',
              title: address || undefined,
            },
            value,
          ),
          React.createElement(
            'button',
            {
              type: 'button',
              className: 'dshBridgeAddressCopy',
              disabled: status !== 'ready' || address === '',
              onClick: () => { void onCopy() },
            },
            copied ? t('bridgeAddress.copied') : t('bridgeAddress.copy'),
          ),
        ),
      )
    }

    function updateCheckMessage(result) {
      if (result.status === 'up-to-date') return 'updateCheck.upToDate'
      if (result.status === 'update-available') return 'updateCheck.available'
      if (result.reason === 'checkout') return 'updateCheck.checkout'
      if (result.reason === 'no-install-info' || result.reason === 'no-commit') return 'updateCheck.noRecord'
      return 'updateCheck.unavailable'
    }

    function BridgeUpdateCheck({ t }) {
      const [checking, setChecking] = React.useState(false)
      const [result, setResult] = React.useState(null)

      const onCheck = React.useCallback(async () => {
        setChecking(true)
        setResult(null)
        try {
          const response = await fetch(bridgeHttpUrl(BRIDGE_UPDATE_CHECK_PATH), {
            signal: AbortSignal.timeout(12_000),
            cache: 'no-store',
            credentials: 'same-origin',
          })
          if (!response.ok) throw new Error('update check failed')
          const body = await response.json()
          setResult(body !== null && typeof body === 'object' ? body : { status: 'unavailable' })
        } catch {
          setResult({ status: 'unavailable' })
        } finally {
          setChecking(false)
        }
      }, [])

      const status = checking ? t('updateCheck.checking') : result === null ? '' : t(updateCheckMessage(result))
      const compareUrl = result?.status === 'update-available'
        && typeof result.compareUrl === 'string'
        && result.compareUrl.startsWith('https://github.com/')
        ? result.compareUrl
        : undefined

      return React.createElement(
        'section',
        { className: 'dshBridgeUpdateCheck' },
        React.createElement('div', { className: 'dshBridgeAddressTitle' }, t('updateCheck.title')),
        React.createElement('p', { className: 'dshBridgeAddressHelp' }, t('updateCheck.help')),
        React.createElement(
          'div',
          { className: 'dshBridgeUpdateCheckBody' },
          React.createElement(
            'button',
            {
              type: 'button',
              className: 'dshBridgeAddressCopy',
              disabled: checking,
              onClick: () => { void onCheck() },
            },
            result === null ? t('updateCheck.action') : t('updateCheck.retry'),
          ),
          React.createElement('span', { className: 'dshBridgeUpdateCheckStatus', role: 'status' }, status),
          compareUrl === undefined
            ? null
            : React.createElement(
              'a',
              { className: 'dshBridgeUpdateCheckLink', href: compareUrl, target: '_blank', rel: 'noreferrer' },
              t('updateCheck.compare'),
            ),
        ),
      )
    }

    function BridgeDetailSection({ t, subject }) {
      if (subject?.kind !== 'bundle' || subject.pkg?.name !== PACKAGE_NAME) return null
      return React.createElement(BridgeUpdateCheck, { t })
    }

    function browserSectionLabel() {
      const language = typeof navigator === 'undefined' ? '' : String(navigator.language || '')
      return language.toLowerCase().startsWith('zh') ? '浏览器页面' : 'Browser pages'
    }

    function readableTab(value) {
      if (typeof value !== 'object' || value === null) return null
      if (!Number.isInteger(value.tabId) || typeof value.title !== 'string' || typeof value.url !== 'string') return null
      return { tabId: value.tabId, title: value.title, url: value.url }
    }

    function pageLabel(tab) {
      const title = tab.title.trim()
      if (title !== '') return title
      try { return new URL(tab.url).host || tab.url } catch { return tab.url || ('#' + tab.tabId) }
    }

    function bridgeHttpUrl(path) {
      const origin = typeof window === 'undefined' ? '' : window.location.origin
      return origin === '' || origin === 'null' ? path : origin + path
    }

    function registerBrowserMentionSource(ctx) {
      const pickedSessions = new Map()
      const source = {
        trigger: '@',
        name: 'browser-page',
        order: -20,
        showGroupTitle: false,
        async candidates(session, req) {
          let response
          try {
            response = await fetch(bridgeHttpUrl(BRIDGE_BROWSER_PAGES_PATH), {
              signal: req.signal,
              cache: 'no-store',
              credentials: 'same-origin',
            })
          } catch {
            return []
          }
          if (!response.ok) return []
          let body
          try { body = await response.json() } catch { return [] }
          if (body?.connected !== true || !Array.isArray(body.tabs)) return []
          const query = String(req.query || '').trim().toLowerCase()
          const section = browserSectionLabel()
          return body.tabs.flatMap((item) => {
            const tab = readableTab(item)
            if (tab === null) return []
            const label = pageLabel(tab)
            const haystack = (label + '\n' + tab.url).toLowerCase()
            if (query !== '' && !haystack.includes(query)) return []
            return [{
              name: 'browser-' + tab.tabId,
              label,
              description: tab.url,
              section,
              value: JSON.stringify({
                tabId: tab.tabId,
                title: label,
                url: tab.url,
                sessionId: session.sessionId,
              }),
            }]
          })
        },
        onPick(pick) {
          const value = typeof pick.candidate.value === 'string' ? pick.candidate.value : ''
          if (value === '') return undefined
          pickedSessions.set(value, pick.session.sessionId)
          let page
          try { page = JSON.parse(value) } catch { return undefined }
          const label = typeof page?.title === 'string' && page.title !== '' ? page.title : pick.candidate.label
          return {
            insert: {
              source: 'browser-page',
              ref: value,
              label: label || 'Browser page',
              clipboardText: 'Read the browser page “' + (label || 'Browser page') + '”.',
            },
          }
        },
        codec: {
          clipboardText(ref) {
            try {
              const page = JSON.parse(ref)
              return 'Read the browser page “' + (page.title || 'Browser page') + '”.'
            } catch {
              return ref
            }
          },
          async serialize(ref, signal) {
            const page = JSON.parse(ref)
            const sessionId = typeof page?.sessionId === 'string' && page.sessionId !== ''
              ? page.sessionId
              : pickedSessions.get(ref)
            if (typeof sessionId !== 'string' || sessionId === '') {
              throw new Error('The browser page mention lost its session.')
            }
            const response = await fetch(bridgeHttpUrl(BRIDGE_BROWSER_READ_PATH), {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              credentials: 'same-origin',
              body: JSON.stringify({ sessionId, tabId: page.tabId }),
              signal,
            })
            const body = await response.json().catch(() => ({}))
            if (!response.ok || body?.ok !== true) {
              throw new Error(typeof body?.error === 'string' ? body.error : 'Could not read that browser page.')
            }
            return 'Read the browser page “' + (page.title || 'Browser page') + '” (' + (page.url || '') + ').'
          },
        },
      }
      ctx.effect(() => ctx.inputTriggers.registerSource(source), 'bridge-browser: composer @ browser pages')
    }

    function apply(ctx) {
      ctx.effect(() => installStyle(), 'bridge-browser: settings row styles')
      ctx.effect(
        () => ctx.locale.register(LOCALE_NS, dictionaries),
        'bridge-browser: settings dictionaries',
      )
      ctx.slots.inject('settings.general.item', () => ctx.slots.register({
        name: 'settings.general.item',
        id: 'bridge-browser-address',
        order: 100,
        locale: LOCALE_NS,
      }, BridgeAddressRow))
      ctx.slots.inject('plugins.detail.section', () => ctx.slots.register({
        name: 'plugins.detail.section',
        id: 'bridge-browser-update-check',
        order: 20,
        locale: LOCALE_NS,
      }, BridgeDetailSection))
      registerBrowserMentionSource(ctx)
    }

    module.exports.apply = apply
    module.exports.inject = inject
    return module.exports
  },
})

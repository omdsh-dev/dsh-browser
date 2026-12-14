import { parseBridgeConfigPayload, type BridgeConfigPayload } from '@yuxianglin/dsh-bridge-browser/src/protocol.ts'

export const NATIVE_HOST_NAME = 'com.dsh.browser_host'

export interface HostResult {
  ok: boolean
  running?: boolean
  spawned?: boolean
  stopped?: boolean
  beacon?: BridgeConfigPayload
  error?: string
}

/** 原生错误直接返回菜单调用者展示；服务状态只接受经过验证的响应。 */
function ask(message: Record<string, unknown>): Promise<HostResult> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ ok: false, error: 'Native host timed out' }), 30_000)
    chrome.runtime.sendNativeMessage(NATIVE_HOST_NAME, message, (response: unknown) => {
      clearTimeout(timer)
      const error = chrome.runtime.lastError
      if (error) { resolve({ ok: false, error: error.message }); return }
      if (typeof response !== 'object' || response === null || !('ok' in response) || typeof response.ok !== 'boolean') {
        resolve({ ok: false, error: 'Invalid native host response' }); return
      }
      const result = response as HostResult
      if (result.beacon !== undefined) {
        const beacon = parseBridgeConfigPayload(result.beacon)
        if (beacon === undefined) { resolve({ ok: false, error: 'Invalid native bridge address' }); return }
        result.beacon = beacon
      }
      resolve(result)
    })
  })
}

export function requestHostStart(): Promise<HostResult> {
  return ask({ type: 'ensure-host' })
}

export function requestHostStop(bridgeUrl: string | undefined): Promise<HostResult> {
  return ask({ type: 'stop-host', bridgeUrl })
}

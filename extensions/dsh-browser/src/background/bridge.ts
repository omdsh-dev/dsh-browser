/**
 * Bridge WebSocket client (background side): connects to the dsh bridge,
 * authenticates with the bearer token, keeps the connection alive with
 * exponential-backoff reconnects, and answers protocol pings.
 *
 * The reconnect policy mirrors the dsh GUI's own ConnectionController: base
 * 500ms, ×2 per attempt, capped at 10s, jittered 0.5–1×.
 *
 * @module
 */

import type { BridgeCaps, ClientFrame, ServerFrame } from '@yuxianglin/dsh-bridge-browser/src/protocol.ts'
import {
  DEFAULT_SNAPSHOT_MAX_CHARS,
  BRIDGE_IDLE_PATH,
  isServerFrame,
  parseBridgeFrame,
} from '@yuxianglin/dsh-bridge-browser/src/protocol.ts'

/** Coarse connection state for the UI. */
export type BridgeState = 'connecting' | 'connected' | 'reconnecting' | 'stopped'
export type BridgeClaim = 'replace' | 'if-idle'
export type BridgeStopReason = 'replaced' | 'occupied' | 'upgrade-required' | 'authentication-failed'

/** Frame/state sinks owned by the background assembly. */
export interface BridgeSinks {
  onStateChange(state: BridgeState): void
  onFrame(frame: ServerFrame): void
  onHelloOk(caps: BridgeCaps): void
  onAddressResolved?(url: string): void
  onStopped?(reason: BridgeStopReason): void
}

/** Resolve whether opening a WebSocket is expected to succeed. */
export type BridgeProbeResult = boolean | 'upgrade-required' | { url: string }
type BridgeProbe = (url: string, claim: BridgeClaim) => Promise<BridgeProbeResult>

const BACKOFF_BASE_MS = 500
const BACKOFF_MAX_MS = 10_000
const HELLO_ACK_TIMEOUT_MS = 5_000
/**
 * The bridge pings every 20s. A socket that stays OPEN without any server
 * frame for this long is half-open: the host has already dropped it, but the
 * close never reached this client, so the panel still looks connected.
 */
export const BRIDGE_LIVENESS_TIMEOUT_MS = 60_000

/**
 * Owns one WebSocket connection generation and the reconnect loop.
 */
export class BridgeClient {
  private ws: WebSocket | null = null
  private attempt = 0
  private running = false
  /** Per-start generation token: a new start() invalidates any in-flight loop. */
  private generation = 0
  private url = ''
  private token = ''
  private claim: BridgeClaim = 'replace'
  private reconnectClaim: BridgeClaim = 'replace'
  private ackTimer: ReturnType<typeof setTimeout> | undefined
  private livenessTimer: ReturnType<typeof setTimeout> | undefined
  private wakeConnected: (() => void) | undefined

  constructor(
    readonly sinks: BridgeSinks,
    private readonly probe: BridgeProbe = async () => true,
    /** Whether a disconnected client still has an active user-owned lease. */
    private readonly shouldReconnect: () => boolean = () => true,
    /** Effective permissions, advertised on hello and whenever settings change. */
    private capabilities: Pick<BridgeCaps, 'devTools' | 'pageContent' | 'feishu'> = {},
  ) {}

  private clientCaps(): BridgeCaps {
    return { textOnly: true, snapshotMaxChars: DEFAULT_SNAPSHOT_MAX_CHARS, maxInteractiveItems: 60, ...this.capabilities }
  }

  /** Replace, never merge: an omitted capability is a revocation. */
  updateCapabilities(next: Pick<BridgeCaps, 'devTools' | 'pageContent' | 'feishu'>): void {
    if (next.devTools?.version === this.capabilities.devTools?.version
      && next.pageContent === this.capabilities.pageContent
      && next.feishu?.version === this.capabilities.feishu?.version) return
    this.capabilities = next
    if (this.state === 'connected') this.send({ t: 'caps.update', caps: this.clientCaps() })
  }

  /** Current coarse state (mirrors the last emitted sink value). */
  state: BridgeState = 'stopped'

  /**
   * Connect (or reconnect) to the bridge. Idempotent: calling again with the
   * same url/token restarts the loop from attempt 0.
   * @param url - bridge WebSocket URL (e.g. ws://127.0.0.1:3080/ext/bridge).
   * @param token - bearer token from settings.
   */
  start(url: string, token: string, claim: BridgeClaim = 'replace', reconnectClaim: BridgeClaim = claim): void {
    this.stop()
    this.url = url
    this.token = token
    this.claim = claim
    this.reconnectClaim = reconnectClaim
    this.running = true
    this.attempt = 0
    this.generation += 1
    void this.loop(this.generation)
  }

  /** Stop the loop and close the current socket. */
  stop(): void {
    this.running = false
    this.clearAckTimer()
    this.clearLivenessTimer()
    this.wakeConnected?.()
    this.wakeConnected = undefined
    this.ws?.close()
    this.ws = null
    this.emitState('stopped')
  }

  /**
   * Drop an in-progress reconnect when its UI lease disappears, while keeping
   * an authenticated socket alive for background approvals already enabled by
   * the user. A later socket loss will still consult shouldReconnect().
   */
  suspendReconnect(): void {
    if (this.state === 'connected') return
    this.stop()
  }

  /** 更新后续连接的申请方式，保留当前连接和进行中的工具调用。 */
  setReconnectClaim(claim: BridgeClaim): void {
    this.claim = claim
    this.reconnectClaim = claim
  }

  /** Whether a frame can be sent right now. */
  get connected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN
  }

  /**
   * Send one client frame.
   * @param frame - frame to send.
   * @returns false when no live socket exists.
   */
  send(frame: ClientFrame): boolean {
    const socket = this.ws
    if (socket === null || socket.readyState !== WebSocket.OPEN) return false
    socket.send(JSON.stringify(frame))
    return true
  }

  private async loop(generation: number): Promise<void> {
    while (this.running && generation === this.generation) {
      if (!this.retryAllowed()) return
      const reachable = await this.probe(this.url, this.claim)
      if (!this.running || generation !== this.generation) return
      if (!this.retryAllowed()) return
      if (reachable === 'upgrade-required') {
        this.running = false
        this.sinks.onStopped?.('upgrade-required')
        this.emitState('stopped')
        return
      }
      if (!reachable) {
        this.emitState('reconnecting')
        await this.waitBeforeRetry()
        continue
      }

      if (typeof reachable === 'object') {
        this.url = reachable.url
        this.sinks.onAddressResolved?.(this.url)
      }

      const target = new URL(this.url)
      if (this.claim === 'if-idle') target.pathname = BRIDGE_IDLE_PATH
      const socket = new WebSocket(target.href)
      // 主动接管只用于此次尝试，后续后台恢复仍须等待空闲。
      this.claim = this.reconnectClaim
      this.ws = socket
      // 替换和占用结束本轮连接；后台策略决定何时再次申请空闲服务。
      socket.addEventListener('close', (event) => {
        if (this.ws !== socket || !this.running) return
        const reason = event.code === 4000 ? 'replaced'
          : event.code === 4003 ? 'occupied'
          : event.code === 4002 ? 'authentication-failed' : undefined
        if (reason === undefined) return
        this.running = false
        this.clearAckTimer()
        this.ws = null
        this.sinks.onStopped?.(reason)
        this.emitState('stopped')
      }, { once: true })
      this.emitState('connecting')

      await new Promise<void>((resolve) => {
        socket.addEventListener('open', () => { resolve() }, { once: true })
        socket.addEventListener('close', () => { resolve() }, { once: true })
        socket.addEventListener('error', () => { resolve() }, { once: true })
      })
      if (!this.running || generation !== this.generation) {
        socket.close()
        return
      }
      if (socket.readyState !== WebSocket.OPEN) {
        await this.fail(socket)
        continue
      }

      // Remember the advertisement across the asynchronous handshake.
      const advertised = this.capabilities
      socket.send(JSON.stringify({
        t: 'hello',
        token: this.token,
        caps: this.clientCaps(),
      } satisfies ClientFrame))

      let authed = false
      const accepted = await new Promise<boolean>((resolve) => {
        const onMessage = (event: MessageEvent): void => {
          if (this.ws !== socket || !this.running || generation !== this.generation) return
          const frame = parseBridgeFrame(String(event.data))
          if (frame === undefined) return
          if (!authed) {
            if (frame.t === 'hello.ok') {
              authed = true
              this.clearAckTimer()
              resolve(true)
              this.sinks.onHelloOk(frame.caps)
            } else if (frame.t === 'error' || frame.t === 'rpc.result' || frame.t === 'event') {
              this.sinks.onFrame(frame)
            }
            return
          }
          this.touchLiveness(socket)
          if (frame.t === 'ping') {
            socket.send(JSON.stringify({ t: 'pong' } satisfies ClientFrame))
            return
          }
          if (isServerFrame(frame)) this.sinks.onFrame(frame)
        }
        socket.addEventListener('message', onMessage)
        socket.addEventListener('close', () => {
          if (this.ws === socket) this.clearAckTimer()
          resolve(false)
        }, { once: true })
        this.ackTimer = setTimeout(() => resolve(false), HELLO_ACK_TIMEOUT_MS)
      })
      if (!this.running || generation !== this.generation) {
        socket.close()
        return
      }
      if (!accepted) {
        await this.fail(socket)
        continue
      }

      this.attempt = 0
      if (advertised !== this.capabilities) this.send({ t: 'caps.update', caps: this.clientCaps() })
      this.emitState('connected')
      this.touchLiveness(socket)

      await new Promise<void>((resolve) => {
        const done = (): void => {
          this.wakeConnected = undefined
          resolve()
        }
        this.wakeConnected = done
        socket.addEventListener('close', done, { once: true })
        socket.addEventListener('error', done, { once: true })
      })
      this.clearLivenessTimer()
      if (!this.running || generation !== this.generation) {
        socket.close()
        return
      }
      await this.fail(socket)
    }
  }

  private async fail(socket: WebSocket): Promise<void> {
    if (this.ws === socket) this.ws = null
    if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
      socket.close()
    }
    if (!this.running) return
    if (!this.retryAllowed()) return
    this.emitState('reconnecting')
    await this.waitBeforeRetry()
  }

  private retryAllowed(): boolean {
    if (this.shouldReconnect()) return true
    this.running = false
    this.emitState('stopped')
    return false
  }

  private async waitBeforeRetry(): Promise<void> {
    this.attempt += 1
    const cap = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** Math.max(0, this.attempt - 1))
    const delay = cap / 2 + Math.random() * (cap / 2)
    await new Promise<void>((resolve) => { setTimeout(resolve, delay) })
  }

  private clearAckTimer(): void {
    if (this.ackTimer !== undefined) {
      clearTimeout(this.ackTimer)
      this.ackTimer = undefined
    }
  }

  /** Restart the half-open watchdog for the authenticated socket. */
  private touchLiveness(socket: WebSocket): void {
    if (this.ws !== socket || !this.running) return
    this.clearLivenessTimer()
    this.livenessTimer = setTimeout(() => {
      this.livenessTimer = undefined
      if (this.ws !== socket || !this.running) return
      // Closing starts teardown, and waking the wait ensures reconnect does not
      // stall if a half-open socket never emits a close event.
      socket.close()
      this.wakeConnected?.()
    }, BRIDGE_LIVENESS_TIMEOUT_MS)
  }

  private clearLivenessTimer(): void {
    if (this.livenessTimer !== undefined) {
      clearTimeout(this.livenessTimer)
      this.livenessTimer = undefined
    }
  }

  private emitState(state: BridgeState): void {
    this.state = state
    this.sinks.onStateChange(state)
  }
}

/**
 * Compare the commit recorded by the managed installer with the tip of the
 * branch it was installed from.
 *
 * @module @yuxianglin/dsh-bridge-browser/src/update-check
 */

import { readFile } from 'node:fs/promises'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'

/** Route the plugin page calls to check for an update. */
export const BRIDGE_UPDATE_CHECK_PATH = '/ext/bridge-update-check'

const REPOSITORY_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/u
const REF_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/u
const COMMIT_PATTERN = /^[0-9a-f]{40}$/u
const GITHUB_TIMEOUT_MS = 8_000

/** Why an update check could not produce an answer. */
export type UpdateCheckUnavailableReason =
  | 'no-install-info'
  | 'checkout'
  | 'no-commit'
  | 'invalid-source'
  | 'network'
  | 'http'
  | 'invalid-response'

/** Outcome of one update check. */
export type UpdateCheckResult =
  | { status: 'up-to-date'; commit: string }
  | { status: 'update-available'; commit: string; compareUrl: string }
  | { status: 'unavailable'; reason: UpdateCheckUnavailableReason }

/** Source recorded for a managed installation. */
export interface UpdateSource {
  repository: string
  ref: string
  commit: string
}

function unavailable(reason: UpdateCheckUnavailableReason): UpdateCheckResult {
  return { status: 'unavailable', reason }
}

/**
 * Read the update source from parsed install metadata.
 * @param info - parsed `install-info.json`.
 * @returns the validated source, or why there is none.
 */
export function parseUpdateSource(info: unknown): UpdateSource | UpdateCheckUnavailableReason {
  if (typeof info !== 'object' || info === null) return 'no-install-info'
  const record = info as Record<string, unknown>
  if (record.mode === 'checkout') return 'checkout'
  if (record.mode !== 'managed') return 'no-install-info'
  const source = record.source
  if (typeof source !== 'object' || source === null) return 'no-commit'
  const { repository, ref, commit } = source as Record<string, unknown>
  if (typeof commit !== 'string' || !COMMIT_PATTERN.test(commit)) return 'no-commit'
  if (typeof repository !== 'string' || !REPOSITORY_PATTERN.test(repository)) return 'invalid-source'
  const name = repository.slice(repository.indexOf('/') + 1)
  if (name === '.' || name === '..') return 'invalid-source'
  if (typeof ref !== 'string' || !REF_PATTERN.test(ref) || ref.includes('..') || ref.includes('//') || ref.endsWith('/')) {
    return 'invalid-source'
  }
  return { repository, ref, commit }
}

/**
 * Check whether the installed branch has moved past the recorded commit.
 * @param options - optional metadata path and fetch implementation for tests.
 */
export async function checkForUpdate(options: {
  installInfoFile?: string
  fetchImpl?: typeof fetch
} = {}): Promise<UpdateCheckResult> {
  let info: unknown
  try {
    info = JSON.parse(await readFile(options.installInfoFile ?? dshHomePath('browser-extension', 'install-info.json'), 'utf8'))
  } catch {
    return unavailable('no-install-info')
  }
  const source = parseUpdateSource(info)
  if (typeof source === 'string') return unavailable(source)

  const range = `${source.commit}...${encodeURIComponent(source.ref)}`
  let response: Response
  try {
    response = await (options.fetchImpl ?? fetch)(
      `https://api.github.com/repos/${source.repository}/compare/${range}?per_page=1`,
      {
        headers: {
          accept: 'application/vnd.github+json',
          'user-agent': 'dsh-bridge-browser-update-check',
          'x-github-api-version': '2022-11-28',
        },
        signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
      },
    )
  } catch {
    return unavailable('network')
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {})
    return unavailable('http')
  }
  let body: unknown
  try {
    body = await response.json()
  } catch {
    return unavailable('invalid-response')
  }
  const status = typeof body === 'object' && body !== null ? (body as { status?: unknown }).status : undefined
  if (status === 'identical' || status === 'behind') return { status: 'up-to-date', commit: source.commit }
  if (status === 'ahead' || status === 'diverged') {
    return {
      status: 'update-available',
      commit: source.commit,
      compareUrl: `https://github.com/${source.repository}/compare/${range}`,
    }
  }
  return unavailable('invalid-response')
}

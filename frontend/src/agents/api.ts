import { createNdjsonParser } from '../clinical/api'
import { aiApi, ApiError } from '../services/aiApi'
import { acceptEnvelope, parseEvent } from './state'
import type { AgentCatalog, AgentEnvelope, AgentEvent, AgentLocale, AgentRunBody, AgentStatus, AgentStreamLine, SavedRunDetail, SavedRunSummary } from './types'

export const STORAGE_CONSENT_VERSION = 'agent-run-storage-v1'
export const RUN_TIMEOUT_MS = 90_000

function csrfHeader(): Record<string, string> {
  const token = typeof document === 'undefined' ? undefined : document.cookie.split('; ').find(item => item.startsWith('XSRF-TOKEN='))?.slice(11)
  return token ? { 'X-XSRF-TOKEN': decodeURIComponent(token) } : {}
}

function accept(value: unknown, sessionId: string): AgentEnvelope {
  try { return acceptEnvelope(value, sessionId) } catch { throw new ApiError('An invalid service response was rejected.') }
}

export interface RunHandlers { onStage?: (stage: string) => void; onEvent?: (event: AgentEvent) => void }

/**
 * POST one run and stream the team's progress. Progress lines carry identifiers and timings only; a line
 * in any other shape is ignored. Falls back to a single JSON envelope when the server does not stream.
 */
export async function streamRun(sessionId: string, body: AgentRunBody, handlers: RunHandlers = {}, signal?: AbortSignal): Promise<AgentEnvelope> {
  const timeout = new AbortController()
  const timer = setTimeout(() => timeout.abort(), RUN_TIMEOUT_MS)
  try {
    const response = await fetch(`/api/agents/sessions/${encodeURIComponent(sessionId)}/runs`, {
      method: 'POST', credentials: 'include', cache: 'no-store', body: JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, timeout.signal]) : timeout.signal,
      headers: { Accept: 'application/x-ndjson, application/json', 'Content-Type': 'application/json', ...csrfHeader() },
    })
    const type = response.headers.get('content-type') || ''
    if (!response.ok || !type.includes('ndjson') || !response.body) {
      const json = await response.json().catch(() => null)
      if (!response.ok) throw new ApiError(response.status === 401 ? 'Sign in to continue.' : response.status === 419 ? 'Your session expired. Sign in again.' : typeof json?.message === 'string' ? json.message : 'The request could not be completed.', response.status)
      if (!json) throw new ApiError('The service returned an invalid response.')
      return accept(json, sessionId)
    }
    let envelope: AgentEnvelope | null = null
    let failure: ApiError | null = null
    const parser = createNdjsonParser(value => {
      const line = value as unknown as AgentStreamLine
      if (line.type === 'stage') { if (typeof line.stage === 'string' && /^[a-z_]{2,24}$/.test(line.stage)) handlers.onStage?.(line.stage) }
      else if (line.type === 'event') { const event = parseEvent('event' in line ? line.event : line); if (event) handlers.onEvent?.(event) }
      else if (line.type === 'final') envelope = accept(line.envelope, sessionId)
      else if (line.type === 'error') failure = new ApiError(typeof line.message === 'string' && line.message ? line.message : 'The run could not be completed.', typeof line.status === 'number' ? line.status : 0)
    })
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      parser.push(decoder.decode(value, { stream: true }))
    }
    parser.push(decoder.decode())
    parser.end()
    if (failure) throw failure
    if (!envelope) throw new ApiError('The care-team stream ended without a result. Your message was not lost; retry.')
    return envelope
  } catch (error) {
    if (error instanceof ApiError || signal?.aborted) throw error
    throw new ApiError('The service is unavailable or timed out. For severe or sudden symptoms, seek urgent medical help.')
  } finally { clearTimeout(timer) }
}

export const agentsApi = {
  status: () => aiApi.get<AgentStatus>('/agents/status'),
  catalog: () => aiApi.get<AgentCatalog>('/agents/catalog'),
  start: (body: { locale: AgentLocale; processing_acknowledged: true }, signal?: AbortSignal) => aiApi.post<AgentEnvelope>('/agents/sessions', body, signal, 45_000),
  run: streamRun,
  save: (id: string, token: string) => aiApi.post<{ id: string; saved: true; created_at: string }>(`/agents/sessions/${encodeURIComponent(id)}/save`, { token, consent: true, consent_version: STORAGE_CONSENT_VERSION }, undefined, 45_000),
  discard: (id: string) => aiApi.delete(`/agents/sessions/${encodeURIComponent(id)}`),
  list: () => aiApi.get<{ runs: SavedRunSummary[] }>('/agents/runs'),
  show: (id: string) => aiApi.get<SavedRunDetail>(`/agents/runs/${encodeURIComponent(id)}`),
  remove: (id: string) => aiApi.delete(`/agents/runs/${encodeURIComponent(id)}`),
}

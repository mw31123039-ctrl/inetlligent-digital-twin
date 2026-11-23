import { afterEach, describe, expect, it, vi } from 'vitest'
import { agentsApi, streamRun } from '../../src/agents/api'
import { strings, translate, translateId } from '../../src/agents/i18n'
import {
  acceptEnvelope, appendTimeline, buildTwinContext, consentGate, createRoster, effectiveBrain, emptyConsents, exportRun, groupFindings, isKnownModality, isRunResult,
  parseEvent, reduceEvent, rosterFromRun, runConsents, safeSourceUrl, settleRoster, stickyUrgency, urgencyTone, withConsent,
} from '../../src/agents/state'
import type { Roster } from '../../src/agents/state'
import { AGENT_IDS, AGENT_TOOLS, CONSENT_SCOPES, TOOL_NAMES } from '../../src/agents/types'
import type { AgentEnvelope, AgentEvent, AgentId, AgentRunBody, AgentRunResult } from '../../src/agents/types'
import { useAgentSession } from '../../src/agents/useAgentSession'
import { ApiError } from '../../src/services/aiApi'
import { syntheticExample } from '../../src/twin/model'
import type { TwinDocument } from '../../src/twin/model'

const IMAGE = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0a'
const event = (kind: AgentEvent['kind'], agent: AgentId, patch: Partial<AgentEvent> = {}): AgentEvent => ({ type: 'event', seq: 0, kind, agent, tool: null, status: null, ms: null, ...patch })
const entry = (roster: Roster, id: AgentId) => roster.find(item => item.id === id)!
const play = (events: AgentEvent[], roster = createRoster()) => events.reduce(reduceEvent, roster)

function runFixture(patch: Partial<AgentRunResult> = {}): AgentRunResult {
  return {
    schema_version: 'humantwin-agent-run-v1', run_id: 'run-0001-test', locale: 'en', direction: 'ltr', status: 'completed', reply: 'Synthetic reply for a software test.',
    urgency: { level: 'routine', action: 'Arrange a routine review.', reasons: ['No warning sign was reported.'], rule_ids: [], screened: true, persisted_from_prior: false },
    plan: [{ id: 'p1', agent: 'safety', tool: 'safety_screen', intent: 'Screen first', status: 'done' }, { id: 'p2', agent: 'evidence', tool: 'evidence_search', intent: 'Find sources', status: 'done' }],
    trace: [
      { seq: 0, agent: 'orchestrator', kind: 'plan', tool: null, status: 'ok', label: 'Planned 2 steps', duration_ms: 1 },
      { seq: 1, agent: 'safety', kind: 'tool', tool: 'safety_screen', status: 'ok', label: 'Screen complete', duration_ms: 4 },
      { seq: 2, agent: 'evidence', kind: 'tool', tool: 'evidence_search', status: 'ok', label: '1 source', duration_ms: 12 },
      { seq: 3, agent: 'critic', kind: 'guard', tool: null, status: 'blocked', label: '1 claim blocked', duration_ms: 2 },
      { seq: 4, agent: 'reporter', kind: 'report', tool: null, status: 'ok', label: 'Brief written', duration_ms: 1 },
    ],
    findings: [
      { id: 'f1', agent: 'evidence', tool: 'evidence_search', kind: 'evidence', title: 'Source text', detail: 'Quoted text.', basis: 'approved_source', citation_ids: ['c1'], caveats: [], data: {} },
      { id: 'f2', agent: 'safety', tool: 'safety_screen', kind: 'urgency', title: 'Screen', detail: 'No warning sign.', basis: 'rule', citation_ids: [], caveats: [], data: {} },
      { id: 'f3', agent: 'evidence', tool: 'cancer_knowledge_search', kind: 'evidence', title: 'More source text', detail: 'Quoted text.', basis: 'approved_source', citation_ids: [], caveats: ['General information only.'], data: {} },
    ],
    citations: [{ id: 'c1', title: 'Synthetic source', publisher: 'Test publisher', url: 'https://example.test/page', quote: 'Verbatim text.', source_id: 's1', review_overdue: false }],
    questions: [], consent_requests: [],
    brief: { headline: 'Synthetic brief', summary_points: ['One point.'], next_steps: ['One step.'], not_determined: ['Cancer stage: not determined.'], disclaimers: ['Research prototype.'] },
    guard: { claims_blocked: 1, findings_dropped: 0, injection_flags: 0, notes: [] },
    brain: { kind: 'local', model: null, external_requests: false, fell_back_to_local: false, reason: null },
    usage: { tool_calls: 2, model_calls: 0, input_tokens: 0, output_tokens: 0, duration_ms: 20 },
    agents_used: ['orchestrator', 'safety', 'evidence', 'critic', 'reporter'], versions: { agents: 'test' }, clinical_review_required: true, disclaimer: 'Not a diagnosis.', ...patch,
  }
}
const envelopeFixture = (patch: Partial<AgentEnvelope> = {}): AgentEnvelope => ({ id: 'session-1', revision: 1, token: 'opaque-token', locale: 'en', turns: [{ role: 'user', text: 'Synthetic goal' }, { role: 'assistant', text: 'Synthetic reply for a software test.' }], run: runFixture(), ...patch })

function streamResponse(lines: unknown[], chunk = 11) {
  const bytes = new TextEncoder().encode(lines.map(line => JSON.stringify(line)).join('\n') + '\n')
  const body = new ReadableStream<Uint8Array>({ start(controller) { for (let index = 0; index < bytes.length; index += chunk) controller.enqueue(bytes.slice(index, index + chunk)); controller.close() } })
  return new Response(body, { status: 200, headers: { 'content-type': 'application/x-ndjson' } })
}
const body = (): AgentRunBody => ({ token: 'opaque-token', goal: 'Synthetic goal' })
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('care-team i18n', () => {
  it('has every UI string in English, Arabic and Sorani Kurdish with matching placeholders', () => {
    for (const [key, value] of Object.entries(strings)) {
      for (const locale of ['en', 'ar', 'ckb'] as const) expect((value as Record<string, string>)[locale]?.trim(), `${key}.${locale}`).toBeTruthy()
      const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort()
      expect(placeholders(value.ar), key).toEqual(placeholders(value.en))
      expect(placeholders(value.ckb), key).toEqual(placeholders(value.en))
    }
    expect(translate('ckb', 'goal_count', { n: 30 })).toContain('30')
  })

  it('names every agent, tool, state, basis, consent scope and urgency level', () => {
    for (const id of AGENT_IDS) { expect(strings).toHaveProperty(`agent_${id}`); expect(strings).toHaveProperty(`role_${id}`) }
    for (const tool of TOOL_NAMES) expect(strings).toHaveProperty(`tool_${tool}`)
    for (const scope of CONSENT_SCOPES) { expect(strings).toHaveProperty(`consent_${scope}`); expect(strings).toHaveProperty(`consent_${scope}_note`) }
    for (const state of ['idle', 'working', 'done', 'needs_consent', 'blocked', 'failed']) expect(strings).toHaveProperty(`state_${state}`)
    for (const basis of ['approved_source', 'research_model_output', 'patient_reported', 'rule', 'system']) expect(strings).toHaveProperty(`basis_${basis}`)
    for (const level of ['not_established', 'routine', 'soon', 'same_day', 'emergency']) expect(strings).toHaveProperty(`lvl_${level}`)
    for (const status of ['ok', 'skipped', 'needs_consent', 'unavailable', 'failed', 'blocked', 'timeout']) expect(strings).toHaveProperty(`st_${status}`)
    expect(Object.values(AGENT_TOOLS).flat().sort()).toEqual([...TOOL_NAMES].sort())
    expect(translateId('en', 'tool_', 'future_tool')).toBe('future tool')
    expect(translateId('ar', 'agent_', 'safety')).toBe(strings.agent_safety.ar)
  })

  it('never presents the output as a diagnosis, a stage, a grade or a personal probability', () => {
    for (const [key, value] of Object.entries(strings)) {
      const text = value.en.toLowerCase()
      expect(text, key).not.toMatch(/detects? cancer|you have cancer|diagnos(es|ed|ing)|your (risk|chance|probability) (is|of)|\d\s?%/)
      if (text.includes('diagnosis')) expect(text, key).toMatch(/not a diagnosis/)
      if (/\b(stage|grade)\b/.test(text)) expect(text, key).toMatch(/not determined|never determin|never determines/)
    }
    expect(strings.basis_research_model_output.en).toBe('Research model output')
    expect(strings.research_output_note.en).toMatch(/unconfirmed research output/i)
  })
})

describe('roster reducer', () => {
  it('starts with nine idle agents and never mutates its input', () => {
    const roster = createRoster()
    expect(roster.map(item => item.id)).toEqual([...AGENT_IDS])
    const next = reduceEvent(roster, event('agent_started', 'safety'))
    expect(entry(roster, 'safety').status).toBe('idle')
    expect(entry(next, 'safety').status).toBe('working')
    expect(next).not.toBe(roster)
  })

  it('follows an agent through its tools to done', () => {
    let roster = play([event('run_started', 'orchestrator'), event('agent_started', 'safety'), event('tool_started', 'safety', { tool: 'safety_screen' })])
    expect(entry(roster, 'orchestrator').status).toBe('working')
    expect(entry(roster, 'safety')).toMatchObject({ status: 'working', tools: [{ tool: 'safety_screen', status: 'running', ms: null, calls: 1 }] })
    roster = play([event('tool_finished', 'safety', { tool: 'safety_screen', status: 'ok', ms: 7.4 })], roster)
    expect(entry(roster, 'safety')).toMatchObject({ status: 'working', tools: [{ tool: 'safety_screen', status: 'ok', ms: 7.4 }] })
    roster = play([event('agent_finished', 'safety', { status: 'ok', ms: 9 })], roster)
    expect(entry(roster, 'safety')).toMatchObject({ status: 'done', ms: 9, active: false })
  })

  it('settles an agent whose runtime only reports tool events', () => {
    const roster = play([event('tool_started', 'evidence', { tool: 'evidence_search' }), event('tool_finished', 'evidence', { tool: 'evidence_search', status: 'ok', ms: 3 })])
    expect(entry(roster, 'evidence').status).toBe('done')
    const again = play([event('tool_started', 'evidence', { tool: 'evidence_search' })], roster)
    expect(entry(again, 'evidence')).toMatchObject({ status: 'working', tools: [{ tool: 'evidence_search', status: 'running', calls: 2 }] })
  })

  it('keeps needs-consent, blocked and failed visible after the agent finishes', () => {
    const consent = play([event('agent_started', 'imaging'), event('tool_started', 'imaging', { tool: 'image_type' }), event('tool_finished', 'imaging', { tool: 'image_type', status: 'needs_consent' }), event('agent_finished', 'imaging', { status: 'ok' })])
    expect(entry(consent, 'imaging')).toMatchObject({ status: 'needs_consent', tools: [{ tool: 'image_type', status: 'needs_consent' }] })
    expect(entry(play([event('consent_required', 'twin', { tool: 'memory_review' })]), 'twin')).toMatchObject({ status: 'needs_consent', tools: [{ tool: 'memory_review', status: 'needs_consent' }] })
    expect(entry(play([event('tool_started', 'imaging', { tool: 'image_classify' }), event('tool_finished', 'imaging', { tool: 'image_classify', status: 'unavailable' })]), 'imaging').status).toBe('blocked')
    expect(entry(play([event('tool_started', 'dental', { tool: 'dental_reference' }), event('tool_finished', 'dental', { tool: 'dental_reference', status: 'timeout' })]), 'dental').status).toBe('failed')
    expect(entry(play([event('agent_started', 'intake'), event('agent_finished', 'intake', { status: 'blocked' })]), 'intake').status).toBe('blocked')
    expect(entry(play([event('agent_started', 'dental'), event('agent_finished', 'dental', { status: 'skipped' })]), 'dental').status).toBe('idle')
  })

  it('treats a guard that blocked a claim as the critic finishing its job, and flags urgent guidance', () => {
    const roster = play([event('guard', 'critic', { status: 'blocked', ms: 2 }), event('urgent', 'safety', { status: 'emergency' }), event('handoff', 'reporter'), event('brain', 'orchestrator', { status: 'local' })])
    expect(entry(roster, 'critic').status).toBe('done')
    expect(entry(roster, 'safety').urgent).toBe(true)
    expect(entry(roster, 'reporter').status).toBe('working')
    expect(entry(roster, 'orchestrator').status).toBe('working')
  })

  it('resets on a new run and stops pulsing when a stream ends early', () => {
    const first = play([event('tool_started', 'evidence', { tool: 'evidence_search' }), event('consent_required', 'twin', { tool: 'twin_trends' })])
    const restarted = reduceEvent(first, event('run_started', 'orchestrator'))
    expect(entry(restarted, 'twin')).toMatchObject({ status: 'idle', tools: [] })
    const settled = settleRoster(first)
    expect(entry(settled, 'evidence')).toMatchObject({ status: 'idle', tools: [{ status: 'skipped' }] })
    expect(entry(settled, 'twin').status).toBe('needs_consent')
  })

  it('accepts progress lines only as identifiers and timings', () => {
    expect(parseEvent({ type: 'event', seq: 3, kind: 'tool_finished', agent: 'safety', tool: 'safety_screen', status: 'ok', ms: 5 })).toEqual({ type: 'event', seq: 3, kind: 'tool_finished', agent: 'safety', tool: 'safety_screen', status: 'ok', ms: 5 })
    expect(parseEvent({ seq: 0, kind: 'run_started', agent: 'orchestrator' })).toMatchObject({ tool: null, status: null, ms: null })
    for (const bad of [null, [], { seq: 0, kind: 'tool_started', agent: 'nurse' }, { seq: 0, kind: 'diagnosed', agent: 'safety' }, { seq: -1, kind: 'handoff', agent: 'safety' },
      { seq: 0, kind: 'tool_started', agent: 'safety', tool: 'Chest pain since Monday' }, { seq: 0, kind: 'guard', agent: 'critic', status: 'Patient reports chest pain' },
      { seq: 0, kind: 'guard', agent: 'critic', text: 'free text' }, { seq: 0, kind: 'guard', agent: 'critic', ms: -4 }]) expect(parseEvent(bad)).toBeNull()
    const timeline = [1, 2, 3].reduce((list, seq) => appendTimeline(list, event('handoff', 'orchestrator', { seq }), 2), appendTimeline([], event('run_started', 'orchestrator')))
    expect(timeline.map(item => item.seq)).toEqual([2, 3])
    expect(new Set(timeline.map(item => item.key)).size).toBe(2)
  })

  it('rebuilds the roster of a finished run from its trace', () => {
    const roster = rosterFromRun(runFixture({ consent_requests: [{ scope: 'use_twin', agent: 'twin', tool: 'twin_trends', reason: 'Twin trends need permission.' }], urgency: { ...runFixture().urgency, level: 'emergency' } }))
    expect(entry(roster, 'safety')).toMatchObject({ status: 'done', urgent: true, tools: [{ tool: 'safety_screen', status: 'ok', ms: 4 }] })
    expect(entry(roster, 'critic').status).toBe('done')
    expect(entry(roster, 'twin')).toMatchObject({ status: 'needs_consent', tools: [{ tool: 'twin_trends', status: 'needs_consent' }] })
    expect(entry(roster, 'imaging').status).toBe('idle')
    expect(roster.some(item => item.status === 'working')).toBe(false)
  })
})

describe('care-team run stream', () => {
  it('delivers stage and event lines, then resolves with the final envelope', async () => {
    const fetchMock = vi.fn(async () => streamResponse([
      { type: 'stage', stage: 'received' },
      { type: 'event', event: { seq: 0, kind: 'run_started', agent: 'orchestrator', tool: null, status: null, ms: null } },
      { type: 'event', event: { seq: 1, kind: 'tool_started', agent: 'safety', tool: 'safety_screen', status: null, ms: null } },
      { type: 'event', event: { seq: 2, kind: 'tool_finished', agent: 'safety', tool: 'safety_screen', status: 'ok', ms: 4.2 } },
      { type: 'event', event: { seq: 3, kind: 'tool_finished', agent: 'safety', tool: 'safety_screen', status: 'ok', ms: 1, note: 'Chest pain since Monday' } },
      { type: 'final', envelope: envelopeFixture() },
    ]))
    vi.stubGlobal('fetch', fetchMock)
    const stages: string[] = [], events: AgentEvent[] = []
    const result = await streamRun('session-1', body(), { onStage: stage => stages.push(stage), onEvent: item => events.push(item) })
    expect(stages).toEqual(['received'])
    expect(events.map(item => `${item.seq}:${item.kind}`)).toEqual(['0:run_started', '1:tool_started', '2:tool_finished'])
    expect(result.run?.run_id).toBe('run-0001-test')
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/agents/sessions/session-1/runs')
    expect(init).toMatchObject({ method: 'POST', credentials: 'include' })
    expect((init.headers as Record<string, string>).Accept).toContain('application/x-ndjson')
    expect(JSON.parse(String(init.body))).toEqual(body())
  })

  it('rejects with the status and message of an error line', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => streamResponse([{ type: 'stage', stage: 'received' }, { type: 'error', status: 503, message: 'The care-team service is unavailable.' }])))
    const failure = await streamRun('session-1', body()).catch(error => error)
    expect(failure).toBeInstanceOf(ApiError)
    expect(failure).toMatchObject({ status: 503, message: 'The care-team service is unavailable.' })
  })

  it('falls back to a single JSON envelope and reports HTTP errors', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(envelopeFixture()), { status: 200, headers: { 'content-type': 'application/json' } })))
    const events: AgentEvent[] = []
    expect((await streamRun('session-1', body(), { onEvent: item => events.push(item) })).id).toBe('session-1')
    expect(events).toEqual([])
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ message: 'This conversation expired.' }), { status: 410, headers: { 'content-type': 'application/json' } })))
    await expect(streamRun('session-1', body())).rejects.toMatchObject({ status: 410, message: 'This conversation expired.' })
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 401, headers: { 'content-type': 'application/json' } })))
    await expect(streamRun('session-1', body())).rejects.toMatchObject({ status: 401, message: 'Sign in to continue.' })
  })

  it('rejects a stream without a result, a result for another session and an invalid run', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => streamResponse([{ type: 'stage', stage: 'received' }])))
    await expect(streamRun('session-1', body())).rejects.toBeInstanceOf(ApiError)
    vi.stubGlobal('fetch', vi.fn(async () => streamResponse([{ type: 'final', envelope: envelopeFixture({ id: 'someone-else' }) }])))
    await expect(streamRun('session-1', body())).rejects.toThrow(/invalid service response/i)
    vi.stubGlobal('fetch', vi.fn(async () => streamResponse([{ type: 'final', envelope: { ...envelopeFixture(), run: { ...runFixture(), schema_version: 'other' } } }])))
    await expect(streamRun('session-1', body())).rejects.toThrow(/invalid service response/i)
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('network down') }))
    await expect(streamRun('session-1', body())).rejects.toThrow(/unavailable or timed out/i)
  })

  it('validates envelopes and run results structurally', () => {
    expect(isRunResult(runFixture())).toBe(true)
    expect(isRunResult({ ...runFixture(), clinical_review_required: false })).toBe(false)
    expect(isRunResult({ ...runFixture(), urgency: { ...runFixture().urgency, level: 'none' } })).toBe(false)
    expect(isRunResult({ ...runFixture(), findings: [{ ...runFixture().findings[0], agent: 'surgeon' }] })).toBe(false)
    expect(acceptEnvelope({ id: 's', revision: 0, token: 't', locale: 'ckb', turns: [], run: null })).toMatchObject({ locale: 'ckb', run: null })
    expect(() => acceptEnvelope({ id: 's', token: '', turns: [], run: null })).toThrow()
    expect(() => acceptEnvelope({ id: 's', token: 't', turns: [{ role: 'system', text: 'x' }], run: null })).toThrow()
  })
})

describe('research-twin context', () => {
  it('maps active observations to the wire shape and returns null without a document', () => {
    expect(buildTwinContext(null)).toBeNull()
    expect(buildTwinContext(undefined)).toBeNull()
    const document = syntheticExample('2026-11-20T10:00:00.000Z')
    const context = buildTwinContext(document)!
    expect(context).toMatchObject({ subject_id: 'SYNTHETIC-001', synthetic: true })
    expect(context.observations).toHaveLength(document.observations.length)
    expect(context.observations[0]).toEqual({ metric: 'resting_heart_rate', label: 'Resting heart rate', value: 76, unit: 'bpm', observed_at: document.observations[0]!.observed_at })
    expect(Object.keys(context.observations[0]!).sort()).toEqual(['label', 'metric', 'observed_at', 'unit', 'value'])
    for (const item of context.observations) { expect(item.metric).toMatch(/^[a-z0-9_.-]+$/); expect(item.label.length).toBeLessThanOrEqual(120); expect(item.unit.length).toBeLessThanOrEqual(24) }
  })

  it('keeps the newest 120 readings, drops superseded ones and labels pain with its body area', () => {
    const start = Date.parse('2026-01-01T00:00:00.000Z')
    const reading = (index: number, patch: Record<string, unknown> = {}) => ({ id: `o-${index}`, subject_id: 'SUBJECT-9', metric: 'resting_heart_rate', value: 60 + (index % 20), unit: 'bpm', region: 'systemic', side: 'unspecified',
      method: 'manual-pulse', observed_at: new Date(start + index * 3600000).toISOString(), recorded_at: new Date(start + index * 3600000).toISOString(), source: { kind: 'manual', label: 'Synthetic' }, ...patch })
    const observations = Array.from({ length: 150 }, (_, index) => reading(index))
    observations.push(reading(150, { id: 'correction', supersedes: 'o-149', observed_at: observations[149]!.observed_at, value: 99 }))
    observations.push(reading(151, { id: 'pain', metric: 'pain', value: 4, unit: '/10', region: 'chest', side: 'left', method: 'self-report' }))
    const document = { schema_version: 'humantwin-longitudinal-v1', use: 'synthetic-research', subject_id: 'SUBJECT-9', created_at: new Date(start).toISOString(), observations } as unknown as TwinDocument
    const context = buildTwinContext(document)!
    expect(context.observations).toHaveLength(120)
    expect(context.observations.at(-1)).toMatchObject({ metric: 'pain', label: 'Self-reported pain · chest (left)', value: 4, unit: '/10' })
    expect(context.observations.filter(item => item.observed_at === observations[149]!.observed_at).map(item => item.value)).toEqual([99])
    expect(context.observations[0]!.observed_at > observations[0]!.observed_at).toBe(true)
    expect(buildTwinContext({ ...document, subject_id: 'bad subject!' })).toBeNull()
  })
})

describe('run export', () => {
  it('never contains image data, even if an image leaked into the envelope', () => {
    const run = runFixture()
    const leaky = { ...envelopeFixture(), image: IMAGE, image_data_url: IMAGE, turns: [{ role: 'user' as const, text: 'Synthetic goal', image_data_url: IMAGE }, { role: 'assistant' as const, text: `Pasted ${IMAGE}` }],
      run: { ...run, thumbnail: IMAGE, findings: [{ ...run.findings[0]!, data: { preview: IMAGE, note: 'kept' }, detail: `Inline ${IMAGE}` }] } as unknown as AgentRunResult }
    const exported = exportRun(leaky, '2026-11-23T08:00:00.000Z')
    const json = JSON.stringify(exported)
    expect(json).not.toMatch(/data:image/i)
    expect(json).not.toContain('base64')
    expect(json).not.toContain('/9j/4AAQ')
    expect(json).not.toContain('opaque-token')
    expect(exported).toMatchObject({ schema_version: 'humantwin-agent-run-export-v1', exported_at: '2026-11-23T08:00:00.000Z', image_included: false, clinical_review_required: true, locale: 'en' })
    expect(exported.turns[0]).toEqual({ role: 'user', text: 'Synthetic goal' })
    expect(exported.run?.findings[0]?.data).toEqual({ note: 'kept' })
    expect(exported.notice).toMatch(/not a diagnosis/i)
  })

  it('keeps the validated run intact and leaves the source untouched', () => {
    const envelope = envelopeFixture()
    const exported = exportRun(envelope, '2026-11-23T08:00:00.000Z')
    expect(exported.run).toEqual(envelope.run)
    expect(exported.run).not.toBe(envelope.run)
    expect(envelope.token).toBe('opaque-token')
    expect(exportRun({ locale: 'ar', turns: [], run: null }).run).toBeNull()
  })
})

describe('consent gating', () => {
  const context = { hasImage: false, hasTwin: false, brain: 'local' as const, claudeAvailable: false }

  it('requires the processing acknowledgement before anything is sent', () => {
    expect(consentGate(emptyConsents(), context)).toEqual({ allowed: false, missing: ['processing'] })
    expect(consentGate(withConsent(emptyConsents(), 'processing'), context)).toEqual({ allowed: true, missing: [] })
  })

  it('never lets an attached image leave the browser without the image-analysis permission', () => {
    const consents = withConsent(emptyConsents(), 'processing')
    expect(consentGate(consents, { ...context, hasImage: true })).toEqual({ allowed: false, missing: ['image_processing'] })
    expect(consentGate(withConsent(consents, 'image_processing'), { ...context, hasImage: true }).allowed).toBe(true)
  })

  it('requests the external planner only when selected, available and consented', () => {
    const consents = withConsent(emptyConsents(), 'processing')
    const external = { ...context, brain: 'claude' as const, claudeAvailable: true }
    expect(consentGate(consents, external).missing).toEqual(['external_ai'])
    expect(effectiveBrain(consents, external)).toBe('local')
    const agreed = withConsent(consents, 'external_ai')
    expect(effectiveBrain(agreed, external)).toBe('claude')
    expect(runConsents(agreed, external).external_ai).toBe(true)
    expect(effectiveBrain(agreed, { ...external, claudeAvailable: false })).toBe('local')
    expect(runConsents(agreed, { ...external, claudeAvailable: false }).external_ai).toBe(false)
    expect(runConsents(agreed, context).external_ai).toBe(false)
    expect(consentGate(consents, { ...external, claudeAvailable: false }).allowed).toBe(true)
  })

  it('sends twin consent only while a research twin is open and never sends the processing flag', () => {
    const all = CONSENT_SCOPES.reduce((consents, scope) => withConsent(consents, scope), emptyConsents())
    expect(runConsents(all, context)).toEqual({ image_processing: true, research_use: true, use_memory: true, use_twin: false, external_ai: false })
    expect(runConsents(all, { ...context, hasTwin: true }).use_twin).toBe(true)
    expect(runConsents(emptyConsents(), { ...context, hasTwin: true })).toEqual({ image_processing: false, research_use: false, use_memory: false, use_twin: false, external_ai: false })
    expect(withConsent(emptyConsents(), 'not_a_scope' as never)).toEqual(emptyConsents())
  })
})

describe('result helpers', () => {
  it('groups findings by agent in team order', () => {
    const groups = groupFindings(runFixture())
    expect(groups.map(group => group.agent)).toEqual(['safety', 'evidence'])
    expect(groups[1]!.findings.map(finding => finding.id)).toEqual(['f1', 'f3'])
    expect(groupFindings({ findings: [] })).toEqual([])
  })

  it('tones urgency by level and never lowers it within a conversation', () => {
    expect((['not_established', 'routine', 'soon', 'same_day', 'emergency'] as const).map(urgencyTone)).toEqual(['neutral', 'ok', 'warn', 'danger', 'danger'])
    const emergency = { ...runFixture().urgency, level: 'emergency' as const, action: 'Call emergency services now.' }
    const routine = runFixture().urgency
    expect(stickyUrgency(null, routine)).toBe(routine)
    expect(stickyUrgency(routine, emergency)).toBe(emergency)
    expect(stickyUrgency(emergency, routine)).toMatchObject({ level: 'emergency', action: 'Call emergency services now.', persisted_from_prior: true })
  })

  it('links only https sources and confirms only supported image kinds', () => {
    expect(safeSourceUrl('https://example.test/page')).toBe('https://example.test/page')
    for (const bad of ['http://example.test', 'javascript:alert(1)', 'https://example.test/"onclick', '', null]) expect(safeSourceUrl(bad)).toBeNull()
    expect(isKnownModality('dermoscopy')).toBe(true)
    for (const bad of ['none', 'dental_xray', '', null]) expect(isKnownModality(bad)).toBe(false)
  })
})

describe('care-team session', () => {
  function session(twin: TwinDocument | null = null) {
    const value = useAgentSession({ twin: () => twin })
    const start = vi.spyOn(agentsApi, 'start').mockResolvedValue(envelopeFixture({ revision: 0, turns: [], run: null }))
    const run = vi.spyOn(agentsApi, 'run').mockResolvedValue(envelopeFixture())
    vi.spyOn(agentsApi, 'discard').mockResolvedValue(undefined)
    return { value, start, run, sent: (index = 0) => run.mock.calls[index]![1] }
  }

  it('does not create a session or send anything before the processing acknowledgement', async () => {
    const { value, start, run } = session()
    expect(await value.send('Synthetic goal')).toBe(false)
    expect(start).not.toHaveBeenCalled()
    expect(run).not.toHaveBeenCalled()
    expect(value.state.error).toBeTruthy()
  })

  it('keeps an attached image in the browser until image analysis is allowed, then sends it with the run only', async () => {
    const { value, run, sent } = session()
    value.setConsent('processing', true)
    value.state.image = { dataUrl: IMAGE, width: 64, height: 64, name: 'synthetic.jpg', resized: false }
    expect(await value.send('Synthetic goal')).toBe(false)
    expect(run).not.toHaveBeenCalled()
    value.setConsent('image_processing', true)
    expect(await value.send('Synthetic goal')).toBe(true)
    expect(sent()).toMatchObject({ token: 'opaque-token', goal: 'Synthetic goal', image_data_url: IMAGE, brain: 'local', consents: { image_processing: true, external_ai: false } })
    expect(sent()).not.toHaveProperty('confirmed_modality')
    expect(JSON.stringify(value.state.envelope)).not.toContain('data:image')
    expect(JSON.stringify(exportRun({ locale: value.state.locale, turns: value.turns.value, run: value.run.value }))).not.toContain('data:image')
    value.reset(true)
    expect(value.state.image).toBeNull()
    expect(value.state.consents).toEqual(emptyConsents())
    expect(agentsApi.discard).toHaveBeenCalledWith('session-1')
  })

  it('applies an image kind only after the user confirms a supported one', async () => {
    const { value, run, sent } = session()
    value.setConsent('processing', true); value.setConsent('image_processing', true)
    value.state.image = { dataUrl: IMAGE, width: 64, height: 64, name: '', resized: false }
    await value.send('Synthetic goal')
    const question = { id: 'q-kind', agent: 'imaging' as const, kind: 'confirm_image_type' as const, text: 'Which kind of image is this?', purpose: '', options: [{ code: 'dermoscopy', label: 'Skin dermoscopy' }, { code: 'none', label: 'None of these' }], multi_select: false, free_text: false }
    await value.answer(question, question.options[1]!)
    expect(sent(1)).not.toHaveProperty('confirmed_modality')
    expect(sent(1)).toMatchObject({ goal: 'None of these', question_id: 'q-kind', answer_codes: ['none'] })
    await value.answer(question, question.options[0]!)
    expect(sent(2)).toMatchObject({ goal: 'Synthetic goal', confirmed_modality: 'dermoscopy', question_id: 'q-kind', answer_codes: ['dermoscopy'], image_data_url: IMAGE })
    expect(value.state.confirmedModality).toBe('dermoscopy')
    await value.send('A later question')
    expect(sent(3)).toMatchObject({ confirmed_modality: 'dermoscopy' })
    value.removeImage()
    expect(value.state.confirmedModality).toBe('')
    await value.send('Without the image')
    expect(sent(4)).not.toHaveProperty('image_data_url')
    expect(sent(4)).not.toHaveProperty('confirmed_modality')
    expect(run).toHaveBeenCalledTimes(5)
  })

  it('grants a requested consent and runs the last goal again, with twin data only when allowed', async () => {
    const twin = syntheticExample('2026-11-20T10:00:00.000Z')
    const { value, run, sent } = session(twin)
    value.setConsent('processing', true)
    await value.send('Summarise my twin')
    expect(sent()).not.toHaveProperty('twin_context')
    expect(sent().consents).toMatchObject({ use_twin: false })
    expect(await value.grantConsent('use_twin')).toBe(true)
    expect(run).toHaveBeenCalledTimes(2)
    expect(sent(1)).toMatchObject({ goal: 'Summarise my twin', consents: { use_twin: true }, twin_context: { subject_id: 'SYNTHETIC-001', synthetic: true } })
    expect(sent(1)).not.toHaveProperty('question_id')
    const noTwin = session(null)
    noTwin.value.setConsent('processing', true)
    await noTwin.value.send('Summarise my twin')
    expect(await noTwin.value.grantConsent('use_twin')).toBe(false)
    expect(noTwin.value.state.consents.use_twin).toBe(false)
  })

  it('keeps urgent guidance on screen when a later reply reports a lower level', async () => {
    const { value, run } = session()
    value.setConsent('processing', true)
    run.mockResolvedValueOnce(envelopeFixture({ run: runFixture({ status: 'urgent', urgency: { ...runFixture().urgency, level: 'emergency', action: 'Call emergency services now.' } }) }))
    await value.send('Synthetic urgent goal')
    expect(value.urgency.value?.level).toBe('emergency')
    await value.send('Synthetic follow-up')
    expect(value.urgency.value).toMatchObject({ level: 'emergency', action: 'Call emergency services now.', persisted_from_prior: true })
    expect(value.roster.value.find(item => item.id === 'safety')?.status).toBe('done')
  })

  it('reports failures without leaving agents pulsing and saves only with explicit consent', async () => {
    const { value, run } = session()
    const save = vi.spyOn(agentsApi, 'save').mockResolvedValue({ id: 'saved-1', saved: true, created_at: '2026-11-23T08:00:00Z' })
    vi.spyOn(agentsApi, 'list').mockResolvedValue({ runs: [] })
    value.setConsent('processing', true)
    run.mockImplementationOnce(async (_id, _body, handlers) => { handlers?.onEvent?.(event('tool_started', 'evidence', { tool: 'evidence_search' })); throw new ApiError('This conversation expired.', 410) })
    expect(await value.send('Synthetic goal')).toBe(false)
    expect(value.state.error).toBe('This conversation expired.')
    expect(value.state.notice).toBeTruthy()
    expect(value.state.pending).toBe(false)
    expect(value.state.roster.some(item => item.status === 'working')).toBe(false)
    await value.send('Synthetic goal')
    expect(await value.save(false)).toBeNull()
    expect(save).not.toHaveBeenCalled()
    expect(await value.save(true)).toBe('saved-1')
    expect(save).toHaveBeenCalledWith('session-1', 'opaque-token')
  })
})

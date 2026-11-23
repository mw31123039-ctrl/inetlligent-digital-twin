"""Twin tools: a plain summary of consented saved records and descriptive trends of research-twin observations.

Both are pure Python over data the request already carries. Records are listed as saved, grouped by kind,
with nothing inferred from them. Trends are arithmetic only (count, first and latest value, change,
direction, range, mean): no forecast, no reference range, no judgement of whether a value is good or bad.
"""
from __future__ import annotations

from datetime import datetime, timezone

from pydantic import BaseModel, ConfigDict

from ..core import ToolContext, ToolOutput
from .common import clip, coerce, finding, limitation

MEMORY = 'memory_review'
TRENDS = 'twin_trends'
KINDS = {'condition': 'conditions', 'medication': 'medications', 'allergy': 'allergies', 'procedure': 'procedures', 'risk_factor': 'risk factors'}
PROVENANCE = {'patient_memory': 'saved by the patient', 'document_extract': 'extracted from a document', 'clinician_confirmed': 'confirmed by a clinician'}
RECORD_CAVEATS = ('Listed as saved. Nothing is inferred beyond these records.',
                  'Saved records can be incomplete or out of date; a clinician should confirm them.')
SYNTHETIC_CAVEAT = 'The inputs are synthetic research data, not measurements of a real person.'
UNVERIFIED_CAVEAT = 'The inputs were supplied by the browser and are not verified measurements.'
TWIN_CAVEAT = 'The research twin is not a validated physiological model. A trend here is arithmetic on the supplied values and predicts nothing.'
DIRECTIONS = {'up': 'higher than the first value', 'down': 'lower than the first value', 'steady': 'unchanged from the first value', 'single': 'a single observation (no trend)'}
MAX_METRICS = 8


class MemoryReviewInput(BaseModel):
    """No arguments: the consented saved records come from the run."""
    model_config = ConfigDict(extra='forbid')


class TwinTrendsInput(BaseModel):
    """No arguments: the research-twin observations come from the run."""
    model_config = ConfigDict(extra='forbid')


# ------------------------------------------------------------------------------------------- saved records
async def memory_review(arguments, ctx: ToolContext) -> ToolOutput:
    coerce(MemoryReviewInput, arguments)
    request = ctx.request
    if not request.consents.use_memory:
        return ToolOutput(label='Saved records not used', data={'records': 0, 'reason': 'consent'}, findings=[
            limitation(MEMORY, 'twin', 'no-consent', 'Saved records not used', 'Saved records are read only with consent to use memory for this run. None were read.')])
    if not request.patient_context:
        return ToolOutput(label='No saved records shared', data={'records': 0, 'reason': 'empty'}, findings=[
            limitation(MEMORY, 'twin', 'empty', 'No saved records were shared', 'No saved records were shared for this run, so there is nothing to summarise.')])
    from ...clinical.untrusted import clean
    findings, counts = [], {}
    for kind, plural in KINDS.items():
        items = [item for item in request.patient_context if item.kind == kind]
        if not items:
            continue
        counts[kind] = len(items)
        lines = []
        for item in items:
            notes = [item.status, PROVENANCE[item.provenance]] + ([f'recorded {clean(item.recorded_at)}'] if item.recorded_at else [])
            lines.append(f"{clean(item.label)} ({'; '.join(notes)})")
        findings.append(finding(MEMORY, 'twin', 'record_summary', kind, f'Saved records: {plural} ({len(items)})', '; '.join(lines) + '.', 'patient_reported', caveats=RECORD_CAVEATS,
                                data={'kind': kind, 'count': len(items), 'active': sum(item.status == 'active' for item in items),
                                      'resolved': sum(item.status == 'resolved' for item in items), 'status_unknown': sum(item.status == 'unknown' for item in items),
                                      'clinician_confirmed': sum(item.provenance == 'clinician_confirmed' for item in items),
                                      'document_extract': sum(item.provenance == 'document_extract' for item in items),
                                      'patient_memory': sum(item.provenance == 'patient_memory' for item in items)}))
    return ToolOutput(label=f'Saved records summarised: {len(request.patient_context)}', findings=findings,
                      data={'records': len(request.patient_context), 'by_kind': counts})


# ------------------------------------------------------------------------------------------- twin trends
def _moment(text: str):
    """An observation time as an aware datetime, or None when it is not ISO 8601."""
    try:
        value = datetime.fromisoformat(text.strip())
    except ValueError:
        return None
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


def _ordered(observations: list) -> list:
    """Oldest first. ISO timestamps sort by time; anything else keeps the order it was supplied in."""
    moments = [_moment(item.observed_at) for item in observations]
    if all(moment is not None for moment in moments):
        return [item for _moment_value, _index, item in sorted(zip(moments, range(len(observations)), observations), key=lambda entry: entry[:2])]
    return list(observations)


def _number(value: float) -> str:
    return f'{round(float(value), 4):g}'


def describe(observations: list) -> dict:
    """Descriptive statistics of one metric's observations (already for a single metric)."""
    series = _ordered(observations)
    values = [float(item.value) for item in series]
    first, latest = series[0], series[-1]
    change = values[-1] - values[0]
    tolerance = 1e-9 * max(1.0, abs(values[0]), abs(values[-1]))
    direction = 'single' if len(values) == 1 else 'steady' if abs(change) <= tolerance else 'up' if change > 0 else 'down'
    return {'metric': first.metric, 'label': latest.label, 'unit': latest.unit, 'count': len(values), 'first_value': values[0], 'first_at': first.observed_at,
            'latest_value': values[-1], 'latest_at': latest.observed_at, 'change': change, 'direction': direction, 'minimum': min(values), 'maximum': max(values),
            'mean': sum(values) / len(values)}


async def twin_trends(arguments, ctx: ToolContext) -> ToolOutput:
    coerce(TwinTrendsInput, arguments)
    request = ctx.request
    if not request.consents.use_twin:
        return ToolOutput(label='Research twin not used', data={'metrics': 0, 'reason': 'consent'}, findings=[
            limitation(TRENDS, 'twin', 'no-consent', 'Research twin not used', 'Research-twin observations are read only with consent to use the twin for this run. None were read.')])
    twin = request.twin_context
    if twin is None or not twin.observations:
        return ToolOutput(label='No twin observations shared', data={'metrics': 0, 'reason': 'empty'}, findings=[
            limitation(TRENDS, 'twin', 'empty', 'No research-twin observations were shared', 'No research-twin observations were shared for this run, so there is no trend to describe.')])
    groups: dict[str, list] = {}
    for item in twin.observations:
        groups.setdefault(item.metric, []).append(item)
    caveats = [SYNTHETIC_CAVEAT if twin.synthetic else UNVERIFIED_CAVEAT, TWIN_CAVEAT]
    findings, summary = [], []
    for metric, items in list(groups.items())[:MAX_METRICS]:
        stats = describe(items)
        unit = f" {stats['unit']}" if stats['unit'] else ''
        if stats['count'] == 1:
            detail = f"One observation on {stats['latest_at']}: {_number(stats['latest_value'])}{unit}. A single value shows no trend."
        else:
            detail = (f"{stats['count']} observations from {stats['first_at']} to {stats['latest_at']}. First {_number(stats['first_value'])}{unit}, latest {_number(stats['latest_value'])}{unit}; "
                      f"change {_number(stats['change'])}{unit}. Lowest {_number(stats['minimum'])}{unit}, highest {_number(stats['maximum'])}{unit}, mean {_number(stats['mean'])}{unit}.")
        findings.append(finding(TRENDS, 'twin', 'twin_trend', metric, f"{clip(stats['label'], 120)}: {DIRECTIONS[stats['direction']]}", detail, 'system', caveats=caveats,
                                data={**{key: (round(value, 6) if isinstance(value, float) else value) for key, value in stats.items()}, 'synthetic': twin.synthetic}))
        summary.append({'metric': metric, 'count': stats['count'], 'direction': stats['direction'], 'change': round(stats['change'], 6)})
    return ToolOutput(label=f'Twin trends described: {len(findings)} metric(s)', findings=findings,
                      data={'metrics': len(findings), 'metrics_total': len(groups), 'observations': len(twin.observations), 'synthetic': twin.synthetic, 'trends': summary})

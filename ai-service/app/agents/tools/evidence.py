"""Evidence tools: verbatim passages from the approved clinical snapshot and the local cancer knowledge library.

`evidence_search` returns sentences exactly as the approved source pages state them. `cancer_knowledge_search`
returns records of the project's curated oncology reference: each record is an educational summary that links
to its source page, so its citation quotes the approved record and names the reference as the publisher - it
never presents a summary as the wording of the linked page.
"""
from __future__ import annotations

import asyncio
import json
import threading
from pathlib import Path
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, Field

from ..config import AgentSettings
from ..core import Availability, ToolContext, ToolOutput
from ..schemas import UrgencyResult
from .common import citation, clip, coerce, finding, limitation, never_lower

EVIDENCE = 'evidence_search'
KNOWLEDGE = 'cancer_knowledge_search'
# Documented failure modes of the local retrieval: artifacts missing or unreadable, a contract or fingerprint
# mismatch (ValueError, which includes pydantic validation), or an optional runtime that is not installed.
RETRIEVAL_ERRORS = (OSError, ValueError, KeyError, ImportError)
PASSAGE_CAVEAT = 'A verbatim passage from an approved source page, found by keyword relevance. It is general information; whether it applies to an individual is not established.'
SUMMARY_CAVEATS = ('A curated educational summary that links to its source page. It is not a verbatim quotation of that page and not advice about an individual.',
                   'Found by local text similarity to the question. Similarity is a search score, not a clinical probability.',
                   'Educational reference only; not clinically validated.')
URGENT_REASON = 'The question contains wording that can describe a situation needing urgent or emergency care.'

_lock = threading.Lock()
_corpus_cache: dict = {}


class EvidenceSearchInput(BaseModel):
    model_config = ConfigDict(extra='forbid')
    query: str = Field(min_length=2, max_length=300, description='Plain-language topic to look up, for example a symptom or condition name.')
    anatomy_id: str | None = Field(default=None, min_length=3, max_length=64, pattern=r'^[a-z0-9.\-]+$',
                                   description='Optional body-area identifier that limits the search to pages about that area.')


class CancerKnowledgeInput(BaseModel):
    model_config = ConfigDict(extra='forbid')
    question: str = Field(min_length=3, max_length=600, description='A general question about a cancer type, tests, treatment choice or what model scores mean.')


# ------------------------------------------------------------------------------------------- approved snapshot
async def evidence_search(arguments, ctx: ToolContext) -> ToolOutput:
    args = coerce(EvidenceSearchInput, arguments)
    from ...clinical import i18n
    from ...clinical.extract import extract
    from ...clinical.retrieval import retrieve
    from ...clinical.untrusted import clean
    from .clinical import KB_ERRORS, shared_engine
    try:
        kb = shared_engine().kb
    except KB_ERRORS:
        return ToolOutput(label='Approved sources unavailable', data={'matches': 0}, findings=[
            limitation(EVIDENCE, 'evidence', 'unavailable', 'Approved sources unavailable', 'The approved source snapshot could not be loaded, so no passage was retrieved.')])
    request = ctx.request
    text = clean(args.query)
    selected = args.anatomy_id if args.anatomy_id in kb.anatomy else request.anatomy.id if request.anatomy and request.anatomy.id in kb.anatomy else None
    # Retrieval is keyed on canonical English labels, so Arabic and Kurdish wording finds the same passages.
    concepts, mentioned = [text], set()
    for item in extract(kb, text):
        if item.kind == 'symptom' and item.key in kb.symptoms:
            concepts.append(kb.symptoms[item.key]['label']['en'])
        elif item.kind == 'anatomy':
            concepts.append(kb.label(item.key, 'en'))
            mentioned.add(kb.region(item.key))
    regions = ({kb.region(selected)} | mentioned) if selected else (mentioned or {identifier for identifier, node in kb.anatomy.items() if not node['parent']})
    findings, citations = [], []
    for item in retrieve(kb, list(dict.fromkeys(concepts)), regions, set(), limit=3):
        chunk = kb.chunks[item.chunk_id]
        unit = chunk['units'][item.unit_index]
        source = kb.source(chunk['source_id'])
        overdue = kb.review_overdue(chunk['source_id'])
        cited = citation(EVIDENCE, chunk['source_id'], source['title'], source['publisher'], source['url'], unit['text'], review_overdue=overdue)
        if cited is None:
            continue
        citations.append(cited)
        findings.append(finding(EVIDENCE, 'evidence', 'evidence', f'{item.chunk_id}#{item.unit_index}', f"{source['title']}: {chunk['heading']}",
                                ' '.join(part for part in (unit.get('lead'), unit['text']) if part), 'approved_source', citation_ids=[cited.id],
                                caveats=[PASSAGE_CAVEAT, i18n.t('limit_overdue', request.locale) if overdue else None],
                                data={'source_id': chunk['source_id'], 'chunk_id': item.chunk_id, 'relevance': item.score, 'care_level': chunk.get('care_level'),
                                      'last_reviewed': source.get('last_reviewed'), 'review_overdue': overdue}))
    if not findings:
        findings.append(limitation(EVIDENCE, 'evidence', 'no-match', 'No matching passage in the approved sources',
                                   'The approved source snapshot has no passage that matches this search for the body area in question. Nothing was added from outside the approved sources.'))
    return ToolOutput(label=f'Approved-source search: {len(citations)} passage(s)', findings=findings, citations=citations,
                      data={'matches': len(citations), 'source_ids': [item.source_id for item in citations], 'regions': sorted(regions) if selected or mentioned else [],
                            'snapshot': kb.snapshot['version']})


# ------------------------------------------------------------------------------------------- cancer knowledge library
def knowledge_available(settings: AgentSettings):
    """A cheap artifact check for the catalog; the encoder itself is verified when the tool runs."""
    def check() -> Availability:
        try:
            root = Path(settings.cancer_knowledge_model_dir)
            if all((root / name).is_file() for name in ('manifest.json', 'model.onnx', 'tokenizer.json')):
                return Availability(True)
        except Exception:
            pass
        return Availability(False, 'The local cancer knowledge encoder is not installed.')
    return check


def _corpus() -> dict:
    """The approved oncology reference, indexed by record id (cached until the file changes)."""
    from ...cancer_knowledge import CORPUS_PATH
    stamp = CORPUS_PATH.stat().st_mtime_ns
    with _lock:
        if _corpus_cache.get('stamp') != stamp:
            corpus = json.loads(CORPUS_PATH.read_text(encoding='utf-8'))
            records = {item['id']: {**item, 'record': 'topic'} for item in corpus['topics']}
            records.update((item['id'], {**item, 'record': 'faq'}) for item in corpus['faqs'])
            _corpus_cache.update(stamp=stamp, version=corpus['version'], records=records)
        return _corpus_cache


def _reference(version: str, url: str) -> str:
    return f'HumanTwin oncology reference {version} (curated summary; source page: {urlsplit(url).hostname or "unknown"})'


def _record_finding(record: dict, version: str, similarity: float):
    """One library record as a finding with its citations. Returns (finding, citations)."""
    identifier = record['id']
    if record['record'] == 'topic':
        title = record['name']
        parts = [record['overview'], 'Symptoms listed in the reference: ' + '; '.join(record['symptoms']) + '.',
                 'Investigations: ' + '; '.join(record['investigations']) + '.', 'Treatment in general terms: ' + '; '.join(record['treatment']) + '.',
                 'Usual specialist team: ' + record['specialist'] + '.']
        cited = [citation(KNOWLEDGE, f'cancer-knowledge:{identifier}', f'{title} (curated reference summary)', _reference(version, record['source']), record['source'], record['overview'])]
        if record.get('symptomSource'):
            cited.append(citation(KNOWLEDGE, f'cancer-knowledge:{identifier}:symptoms', f'{title}: symptoms (curated reference summary)',
                                  _reference(version, record['symptomSource']), record['symptomSource'], '; '.join(record['symptoms'])))
        detail = ' '.join(parts)
    else:
        title, detail = record['title'], record['text']
        cited = [citation(KNOWLEDGE, f'cancer-knowledge:{identifier}:{index}', f'{title} (curated reference summary)', _reference(version, url), url, record['text'])
                 for index, url in enumerate(record.get('sources', [])[:3])]
    cited = [item for item in cited if item is not None]
    caveats = SUMMARY_CAVEATS if cited else ('Help text of this application; it has no external source.', SUMMARY_CAVEATS[1])
    made = finding(KNOWLEDGE, 'evidence', 'evidence', identifier, title, detail, 'approved_source' if cited else 'system', citation_ids=[item.id for item in cited], caveats=caveats,
                   data={'record_id': identifier, 'record_kind': record.get('kind', 'cancer-topic'), 'retrieval_similarity': round(float(similarity), 4), 'corpus_version': version})
    return made, cited


def _urgent_action(level: str, locale: str, fallback: str) -> str:
    from .clinical import KB_ERRORS, PRIOR_PATHWAY, shared_engine
    try:
        action = shared_engine().kb.knowledge['pathways'][PRIOR_PATHWAY[level]]['action']
        return action.get(locale) or action['en']
    except KB_ERRORS:
        return fallback


async def cancer_knowledge_search(arguments, ctx: ToolContext) -> ToolOutput:
    args = coerce(CancerKnowledgeInput, arguments)
    request = ctx.request
    try:
        from ...cancer_knowledge import KnowledgeQuestion, retrieve_knowledge
        payload = KnowledgeQuestion(question=args.question, consent_local=request.consents.processing)
        answer = await asyncio.to_thread(retrieve_knowledge, Path(ctx.settings.cancer_knowledge_model_dir), payload)
        corpus = _corpus()
    except RETRIEVAL_ERRORS:
        return ToolOutput(label='Cancer knowledge search unavailable', data={'matches': [], 'available': False}, findings=[
            limitation(KNOWLEDGE, 'evidence', 'unavailable', 'Cancer knowledge search unavailable',
                       'The local cancer knowledge search could not run (the encoder is not installed, failed its checks, or the question was too short). No answer was generated.')])
    records, version = corpus['records'], corpus['version']
    findings, citations = [], {}
    for match in answer.matches:
        record = records.get(match.record_id)
        if record is None:
            continue
        made, cited = _record_finding(record, version, match.similarity)
        findings.append(made)
        citations.update((item.id, item) for item in cited)
    if not findings:
        findings.append(limitation(KNOWLEDGE, 'evidence', 'no-match', 'No matching record in the cancer knowledge library',
                                   'No record of the local oncology reference is similar enough to this question. Nothing was added from outside the approved library.'))
    urgency = None
    if answer.safety_notice != 'none':
        level = 'emergency' if answer.safety_notice == 'emergency-terms' else 'same_day'
        urgent = records.get('urgent-concerns')
        made, cited = _record_finding(urgent, version, 0.0) if urgent else (None, [])
        citations.update((item.id, item) for item in cited)
        action = _urgent_action(level, request.locale, urgent['text'] if urgent else URGENT_REASON)
        urgency = UrgencyResult(level=level, action=clip(action, 600), reasons=[URGENT_REASON], rule_ids=[f'cancer-knowledge:{answer.safety_notice}'], screened=True)
        findings.insert(0, finding(KNOWLEDGE, 'evidence', 'urgency', 'urgency', 'Urgent wording in the question', ' '.join([action, urgent['text'] if urgent else URGENT_REASON]), 'rule',
                                   citation_ids=[item.id for item in cited], data={'level': level, 'safety_notice': answer.safety_notice},
                                   caveats=['Raised by a wording check on the question. It is guidance to seek care, not a diagnosis.',
                                            'Do not wait for a search result or an image analysis if this describes the current situation.']))
        urgency = never_lower(urgency, request.prior_urgency, lambda prior_level: _urgent_action(prior_level, request.locale, action))
    return ToolOutput(label=f'Cancer knowledge search: {len(answer.matches)} record(s)', findings=findings, citations=list(citations.values()), urgency=urgency,
                      data={'matches': [{'record_id': match.record_id, 'similarity': round(float(match.similarity), 4)} for match in answer.matches],
                            'safety_notice': answer.safety_notice, 'corpus_version': version, 'model_version': answer.model_version, 'available': True,
                            'external_requests': False})

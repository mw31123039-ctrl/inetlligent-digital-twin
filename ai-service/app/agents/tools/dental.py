"""Dental reference lookup over the reference data that exists on the Python side.

Two sources, kept apart by their basis:
- tooth and mouth conditions of the clinical knowledge base, each bound to verbatim sentences of approved
  source pages (basis `approved_source`, with citations);
- the orthodontic screening taxonomy used by app/dental_screening.py: project-authored educational
  definitions with reference links, orthodontist review pending (basis `system`, no quotation is claimed).

No orthodontic or dental condition classifier exists ("No condition classifier is supplied or run"), and every
output says so: this tool looks terms up, it never assesses a photograph or a person.
"""
from __future__ import annotations

import re
from pathlib import Path

from pydantic import BaseModel, ConfigDict, Field

from ..core import Availability, ToolContext, ToolOutput
from .common import citation, coerce, finding, limitation

DENTAL = 'dental_reference'
TAXONOMY_PATH = Path(__file__).resolve().parents[4] / 'contracts/dental/screening-taxonomy.v1.json'
NO_CLASSIFIER = 'No dental or orthodontic condition classifier exists in this project: nothing here was detected in a photograph or assessed for an individual.'
TAXONOMY_CAVEAT = 'A project-authored educational definition with reference links, not a quotation of a source; orthodontist review is pending.'
SOURCE_CAVEAT = 'General wording from an approved source page. It is not an assessment of your teeth or mouth.'
NOT_DETERMINED = 'Dental or orthodontic condition: not determined (no condition classifier exists)'
SCOPES = {'visible_photographic_finding': 'a visible appearance in standard photographs', 'combined_photos_and_records': 'photographs together with clinical records',
          'clinical_records_required': 'clinical records and an examination'}
STOP = set('a an and are as at be by can for from has have how i if in into is it its may me my of on or that the their they this to was were what when where which why will with you your '
           'tooth teeth dental mouth'.split())
# The wrapped data's documented failure modes: a contract file is missing or unreadable, or has an unsupported shape.
DATA_ERRORS = (OSError, ValueError, KeyError, ImportError)


class DentalReferenceInput(BaseModel):
    model_config = ConfigDict(extra='forbid')
    query: str = Field(min_length=2, max_length=300, description='A dental or orthodontic term or plain description to look up, for example "crowded teeth" or "open bite".')


def dental_available() -> Availability:
    try:
        if TAXONOMY_PATH.is_file():
            return Availability(True)
    except Exception:
        pass
    return Availability(False, 'The dental reference taxonomy is not installed.')


def stems(text: str) -> set[str]:
    """Lower-case word stems for matching a query against names and definitions (English reference text)."""
    out = set()
    for word in re.findall(r'[a-z]+', text.lower()):
        if word in STOP or len(word) < 3:
            continue
        for suffix in ('ing', 'ed', 'es', 's'):
            if word.endswith(suffix) and len(word) - len(suffix) >= 3:
                word = word[:-len(suffix)]
                break
        out.add(word)
    return out


def _taxonomy():
    try:
        from ...dental_screening import TAXONOMY
        return TAXONOMY
    except DATA_ERRORS:
        return None


def _taxonomy_findings(taxonomy: dict, wanted: set[str]) -> list:
    sources = {item['id']: item for item in taxonomy['sources']}
    entries = [('screening_concept', item) for item in taxonomy['conditions']] + [('clinician_classification', item) for item in taxonomy['dental_classifications']]
    ranked = []
    for order, (record, item) in enumerate(entries):
        definition = item.get('user_definition') or item.get('definition') or ''
        score = 3 * len(wanted & stems(f"{item['name']} {item['id'].replace('_', ' ')}")) + len(wanted & stems(f"{definition} {item['simple_explanation']}"))
        if score >= 2:
            ranked.append((-score, order, record, item, definition))
    findings = []
    for _score, _order, record, item, definition in sorted(ranked, key=lambda entry: entry[:2])[:3]:
        reference = next((sources[source_id] for source_id in item['source_ids'] if source_id in sources), None)
        needs = SCOPES.get(item['evidence_scope'], item['evidence_scope'].replace('_', ' '))
        detail = f"{definition} {item['simple_explanation']} Assessing it needs {needs}."
        if record == 'clinician_classification':
            detail += ' This classification is entered by a clinician only.'
        findings.append(finding(DENTAL, 'dental', 'dental_reference', f"taxonomy:{item['id']}", item['name'], detail, 'system',
                                caveats=[*item['limitations'][:2], TAXONOMY_CAVEAT, NO_CLASSIFIER],
                                data={'concept_id': item['id'], 'record': record, 'category': item.get('category'), 'evidence_scope': item['evidence_scope'],
                                      'taxonomy_version': taxonomy['version'], 'orthodontist_review_status': taxonomy.get('orthodontist_review_status'),
                                      'reference_title': reference['title'] if reference else None, 'reference_publisher': reference['publisher'] if reference else None,
                                      'reference_url': reference['url'] if reference else None}))
    return findings


def _condition_findings(kb, wanted: set[str], symptom_keys: set[str], locale: str):
    """Tooth and mouth conditions of the clinical knowledge base, quoted from their approved source pages."""
    ranked = []
    for order, condition in enumerate(kb.conditions):
        if not any(kb.region(anatomy) == 'body.mouth' for anatomy in condition['anatomy']):
            continue
        features = [feature for feature in condition['features'] if feature['binding'] is not None]
        named = [feature for feature in features if feature['match'].startswith('sym:') and feature['match'][4:].split('@')[0] in symptom_keys]
        score = 3 * len(wanted & stems(f"{condition['name']['en']} {condition['id'].replace('_', ' ')}")) + 2 * len(named)
        if score >= 2 and features:
            ranked.append((-score, order, condition, (named + [feature for feature in features if feature not in named])[:2]))
    findings, citations = [], {}
    for _score, _order, condition, features in sorted(ranked, key=lambda entry: entry[:2])[:3]:
        cited = []
        for feature in features:
            binding = feature['binding']
            source = kb.source(binding.source_id)
            made = citation(DENTAL, binding.source_id, source['title'], source['publisher'], source['url'], binding.text, review_overdue=kb.review_overdue(binding.source_id)) if source else None
            if made is not None and made.id not in {item.id for item in cited}:
                cited.append(made)
        if not cited:
            continue
        pathway = kb.knowledge['pathways'].get(condition['pathway'])
        scope_note = condition['scope_note'].get(locale) if condition.get('scope_note') else None
        detail = ' '.join(f'{item.publisher}, {item.title}: “{item.quote}”' for item in cited)
        findings.append(finding(DENTAL, 'dental', 'dental_reference', f"condition:{condition['id']}", condition['name'].get(locale) or condition['name']['en'], detail, 'approved_source',
                                citation_ids=[item.id for item in cited], caveats=[scope_note, SOURCE_CAVEAT, NO_CLASSIFIER],
                                data={'condition_id': condition['id'], 'record': 'clinical_condition', 'pathway': condition['pathway'],
                                      'pathway_label': (pathway['label'].get(locale) or pathway['label']['en']) if pathway else None,
                                      'urgent_condition': bool(condition.get('urgent_condition')), 'review_status': condition.get('review_status')}))
        citations.update((item.id, item) for item in cited)
    return findings, list(citations.values())


async def dental_reference(arguments, ctx: ToolContext) -> ToolOutput:
    args = coerce(DentalReferenceInput, arguments)
    from ...clinical.untrusted import clean
    from .clinical import KB_ERRORS, shared_engine
    text = clean(args.query)
    wanted, symptom_keys = stems(text), set()
    try:
        kb = shared_engine().kb
    except KB_ERRORS:
        kb = None
    if kb is not None:
        from ...clinical.extract import extract
        # The multilingual lexicon turns Arabic or Kurdish wording into canonical English symptom labels.
        for item in extract(kb, text):
            if item.kind == 'symptom' and item.key in kb.symptoms:
                symptom_keys.add(item.key)
                wanted |= stems(kb.symptoms[item.key]['label']['en'])
    taxonomy = _taxonomy()
    findings, citations = _condition_findings(kb, wanted, symptom_keys, ctx.request.locale) if kb is not None else ([], [])
    findings += _taxonomy_findings(taxonomy, wanted) if taxonomy is not None else []
    matches = [{'id': item.id, 'record': item.data.get('record')} for item in findings]
    if not findings:
        missing = 'The dental reference data could not be loaded.' if kb is None and taxonomy is None else 'No entry of the dental reference data matches this term.'
        findings.append(limitation(DENTAL, 'dental', 'no-match', 'No matching dental reference entry', f'{missing} {NO_CLASSIFIER}'))
    return ToolOutput(label=f'Dental reference lookup: {len(matches)} entr{"y" if len(matches) == 1 else "ies"}', findings=findings, citations=citations,
                      not_determined=[NOT_DETERMINED],
                      data={'matches': matches, 'classifier_available': False, 'taxonomy_version': taxonomy['version'] if taxonomy else None,
                            'taxonomy_concepts': len(taxonomy['conditions']) if taxonomy else 0, 'clinical_conditions_searched': kb is not None})

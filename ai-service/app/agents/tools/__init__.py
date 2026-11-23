"""Typed tools of the HumanTwin agent system: thin wrappers around the project's existing local capabilities.

`build_default_registry(settings)` registers the ten tools. Importing this package loads no model, no OpenCV
and no knowledge base: every handler and availability check imports what it wraps when it is called.
Nothing here contacts a service outside this machine.
"""
from __future__ import annotations

from ..config import AgentSettings
from ..core import ToolRegistry, ToolSpec
from .clinical import ClinicalInterviewInput, SafetyScreenInput, clinical_available, clinical_interview, safety_screen
from .dental import DentalReferenceInput, dental_available, dental_reference
from .evidence import CancerKnowledgeInput, EvidenceSearchInput, cancer_knowledge_search, evidence_search, knowledge_available
from .imaging import (IMAGE_CONSENTS, ImageClassifyInput, ImageLocalizeInput, ImageTypeInput, classifier_available, image_classify, image_localize, image_type,
                      image_type_available, localizer_available)
from .records import MemoryReviewInput, TwinTrendsInput, memory_review, twin_trends

TOOL_NAMES = ('safety_screen', 'clinical_interview', 'evidence_search', 'cancer_knowledge_search', 'image_type', 'image_classify', 'image_localize',
              'memory_review', 'twin_trends', 'dental_reference')

__all__ = ['TOOL_NAMES', 'build_default_registry']


def build_default_registry(settings: AgentSettings) -> ToolRegistry:
    registry = ToolRegistry()
    registry.register(ToolSpec(
        name='safety_screen', agent='safety', title='Warning-sign screen', input_model=SafetyScreenInput, handler=safety_screen, consents=('processing',),
        available=clinical_available, timeout_seconds=15.0,
        description='Screens the user\'s own words for warning signs with the local clinical red-flag rules, for the selected body area or, without one, for the areas '
                    'the user named. Always call it first. Returns the urgency level and guidance; an earlier urgent level is never lowered. Takes no arguments.'))
    registry.register(ToolSpec(
        name='clinical_interview', agent='intake', title='Clinical interview step', input_model=ClinicalInterviewInput, handler=clinical_interview, consents=('processing',),
        available=clinical_available, timeout_seconds=15.0,
        description='Runs one step of the adaptive clinical interview for the selected body area: records what the user reported, returns the next most useful question, '
                    'and lists source-bound possible explanations once enough is known (never a diagnosis). Without a body area it asks the user to choose one. '
                    'Saved history is used only with memory consent. Takes no arguments.'))
    registry.register(ToolSpec(
        name='evidence_search', agent='evidence', title='Approved-source search', input_model=EvidenceSearchInput, handler=evidence_search, consents=('processing',),
        available=clinical_available, timeout_seconds=10.0,
        description='Finds up to three verbatim passages in the approved clinical source snapshot for a symptom or condition topic and returns them as quoted, linked '
                    'evidence. Use it to back general health information. `query` is the topic in plain words; `anatomy_id` optionally limits the search to one body area.'))
    registry.register(ToolSpec(
        name='cancer_knowledge_search', agent='evidence', title='Cancer knowledge library search', input_model=CancerKnowledgeInput, handler=cancer_knowledge_search,
        consents=('processing',), available=knowledge_available(settings), timeout_seconds=30.0,
        description='Searches the local curated oncology reference (16 cancer topics plus guidance on tests, treatment choice, model scores and urgent symptoms) by meaning '
                    'and returns the closest source-linked summaries. Use it for general cancer questions. It never assesses an individual. `question` is the question in plain words.'))
    registry.register(ToolSpec(
        name='image_type', agent='imaging', title='Image kind suggestion', input_model=ImageTypeInput, handler=image_type, consents=IMAGE_CONSENTS,
        available=image_type_available(settings), timeout_seconds=40.0,
        description='Suggests what kind of image is attached (for example dermoscopy, oral photograph, chest CT slice) or reports that it is unrelated. Call it first '
                    'whenever an image is attached. The suggestion is never applied: unless the user already confirmed an image kind it returns a question asking them to '
                    'confirm one. It says nothing about disease. Takes no arguments.'))
    registry.register(ToolSpec(
        name='image_classify', agent='imaging', title='Research image classifier', input_model=ImageClassifyInput, handler=image_classify, consents=IMAGE_CONSENTS,
        available=classifier_available(settings), timeout_seconds=45.0,
        description='Runs the installed research classifier for the image kind the user confirmed and returns an unconfirmed research output (closest learned category, '
                    'model confidence level). Call it only after the user confirmed the image kind. It is never a diagnosis and never determines stage or grade. '
                    'Takes no arguments.'))
    registry.register(ToolSpec(
        name='image_localize', agent='imaging', title='Supervised outline', input_model=ImageLocalizeInput, handler=image_localize, consents=IMAGE_CONSENTS,
        available=localizer_available(settings), timeout_seconds=40.0,
        description='Runs a supervised outline model for the confirmed image kind, when one is installed, and reports whether a region was proposed and how large it is. '
                    'Call it after the user confirmed the image kind. An outline does not establish that cancer is present. Takes no arguments.'))
    registry.register(ToolSpec(
        name='memory_review', agent='twin', title='Saved records summary', input_model=MemoryReviewInput, handler=memory_review, consents=('processing', 'use_memory'),
        timeout_seconds=5.0,
        description='Summarises the saved records the user shared for this run (conditions, medications, allergies, procedures, risk factors), grouped by kind and listed '
                    'as saved, with nothing inferred. Use it when the user consented to memory and shared records. Takes no arguments.'))
    registry.register(ToolSpec(
        name='twin_trends', agent='twin', title='Research-twin trends', input_model=TwinTrendsInput, handler=twin_trends, consents=('processing', 'use_twin'),
        timeout_seconds=5.0,
        description='Describes each metric of the research twin\'s observations with simple arithmetic: count, first and latest value, change and direction. Use it when the '
                    'user consented to the twin and shared observations. The inputs are synthetic research data and nothing is predicted. Takes no arguments.'))
    registry.register(ToolSpec(
        name='dental_reference', agent='dental', title='Dental reference lookup', input_model=DentalReferenceInput, handler=dental_reference, consents=('processing',),
        available=dental_available, timeout_seconds=10.0,
        description='Looks up a dental or orthodontic term in the local reference data: tooth and mouth conditions quoted from approved sources, and the orthodontic '
                    'screening taxonomy. Use it to explain a term. No dental condition classifier exists, so it never assesses a photograph or a person. '
                    '`query` is the term or plain description.'))
    return registry

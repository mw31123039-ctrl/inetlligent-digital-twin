"""The default planner: deterministic, local, no model and no external request.

It reads the run state and returns the next tool calls. It only chooses tools; the reporter writes every
user-facing sentence. Keyword lists are small on purpose: a missed keyword only means a tool is not
planned, and the runtime then asks the user to pick a body area or clarify the goal.
"""
from __future__ import annotations

import re

from ..clinical.text import Normalised, normalise_pattern
from .core import Availability, Decision, RunState, ToolCall, ToolSpec
from .schemas import AgentRunRequest


def _lexicon(english: str, arabic_script: str) -> re.Pattern:
    """English stems start at a word boundary; Arabic-script words may carry a one-letter prefix or the article."""
    return re.compile(normalise_pattern(rf'\b(?:{english})|(?<!\w)[وفبلك]?(?:ال)?(?:{arabic_script})'), re.I)


SYMPTOM = _lexicon(
    r'pain|hurt|ach(?:e|es|ing)\b|sore|swell|swollen|fever|cough|rash|itch|bleed|dizz|nause|vomit|headache|numb|tingl|lump|burning|breathless|short(?:ness)? of breath|fatigue|cramp|stiff|blurr|discharge',
    r'ألم\b|آلام|وجع|يؤلم|تورم|انتفاخ|حمى|سعال|كحة|طفح|حكة|نزيف|دوخة|غثيان|قيء|صداع|تنميل|كتلة'
    r'|ئازار|ئێش|ژان|ئاوسان|کۆکە|خوران|خوێنبەربوون|سەرئێشە|گێژ|هێڵنج|ڕشانەوە|سڕبوون')
QUESTION = _lexicon(
    r'what|why|how|explain|tell me|information|learn about|causes? of|treatment|prevent|risk factors?|meaning of|difference between',
    r'ما\b|ماذا|لماذا|كيف|هل\b|متى|اشرح|معلومات|أسباب|علاج|الوقاية|چی\b|چییە|چۆن|بۆچی|ئایا|کەی\b|ڕوونی بکەرەوە|زانیاری|هۆکار|چارەسەر')
QUESTION_START = re.compile(r'^\s*(?:when|which|who|should|could|can|does|do|is|are)\b|[?؟]', re.I)
CANCER = _lexicon(
    r'cancer|tumou?r|melanoma|carcinoma|lymphoma|leuka?emia|sarcoma|malignan|metasta|oncolog|biopsy|chemo|neoplas',
    r'سرطان|ورم\b|أورام|خبيث|خزعة|كيميائي|شێرپەنجە|وەرەم|شیمیایی')
DENTAL = _lexicon(
    r'tooth|teeth|dental|dentist|gums?\b|braces|orthodont|molar|cavit|caries|enamel',
    r'أسنان|سن\b|ضرس|أضراس|لثة|تقويم الأسنان|ددان|پووک|کاکیلە')
DENTAL_ANATOMY = ('tooth', 'teeth', 'mouth', 'dental', 'gum')
# Question ids written by the agent system itself (image-kind confirmation, body-area choice, goal
# clarification). Every other id belongs to the clinical interview engine.
NOT_INTERVIEW = ('image_type:', 'agent:', 'clinical_interview:')

# Neutral purposes shown in the plan. They describe the step, never the user's health.
INTENTS = {
    'safety_screen': 'Screen for urgent warning signs first',
    'image_type': 'Suggest the image kind for you to confirm',
    'image_classify': 'Run the research classifier for the image kind you confirmed',
    'image_localize': 'Draw a supervised outline if a matching localizer is installed',
    'clinical_interview': 'Continue the adaptive clinical interview',
    'evidence_search': 'Find verbatim quotes in approved sources',
    'cancer_knowledge_search': 'Search the local cancer knowledge library',
    'memory_review': 'Review the saved history you shared',
    'twin_trends': 'Summarise trends of the research twin you shared',
    'dental_reference': 'Look up the dental reference library',
}


def _text_limit(field) -> int | None:
    return next((item.max_length for item in field.metadata if getattr(item, 'max_length', None)), None)


def fit_arguments(spec: ToolSpec, request: AgentRunRequest) -> dict:
    """Arguments for a tool, built from the request and limited to the fields the tool's input model declares.

    Tools read the image, the history and consented context from ToolContext; arguments only carry the
    short routing values (the query text, the body area, the confirmed image kind, the locale)."""
    goal = request.goal.strip()
    values = {'query': goal, 'question': goal, 'text': goal, 'goal': goal, 'locale': request.locale}
    if request.anatomy is not None:
        values.update(anatomy_id=request.anatomy.id, side=request.anatomy.side)
    if request.image is not None and request.image.confirmed_modality:
        values.update(modality=request.image.confirmed_modality, confirmed_modality=request.image.confirmed_modality)
    arguments = {}
    for name, field in getattr(spec.input_model, 'model_fields', {}).items():
        value = values.get(name)
        if value is None:
            continue
        limit = _text_limit(field)
        arguments[name] = value[:limit] if limit and isinstance(value, str) else value
    return arguments


def planned_call(spec: ToolSpec, request: AgentRunRequest, call_id: str = '') -> ToolCall:
    return ToolCall(tool=spec.name, arguments=fit_arguments(spec, request), call_id=call_id, intent=INTENTS.get(spec.name, spec.title))


class LocalBrain:
    """Rule-based planner over RunState. Same input, same plan."""
    kind = 'local'
    model = None
    external = False

    def availability(self) -> Availability:
        return Availability(True)

    def wanted(self, state: RunState) -> list[str]:
        """Tool names this run calls for, in order, given everything known so far."""
        request = state.request
        text = Normalised(request.goal).text
        anatomy = request.anatomy.id if request.anatomy is not None else ''
        # Only an interview question counts: confirming an image kind or choosing a body area starts no interview.
        interview_running = any(turn.question_id and not turn.question_id.startswith(NOT_INTERVIEW) for turn in request.history)
        has_citations = any(result.output is not None and result.output.citations for result in state.results)
        asks = bool(QUESTION.search(text) or QUESTION_START.search(text))
        names: list[str] = []
        if request.image is not None:
            # The image-kind check runs on every image run, also after the user confirmed a kind: a picture it
            # finds unrelated is never routed to a research model, whatever was confirmed.
            names.extend(['image_type', 'image_classify', 'image_localize'] if request.image.confirmed_modality else ['image_type'])
        if anatomy or interview_running or SYMPTOM.search(text):
            names.append('clinical_interview')
        # Sources are searched for a question, and as a follow-up when an interview produced no citation.
        if asks or (state.ok('clinical_interview') and not has_citations):
            names.append('evidence_search')
        if CANCER.search(text):
            names.append('cancer_knowledge_search')
        if request.consents.use_memory and request.patient_context:
            names.append('memory_review')
        if request.consents.use_twin and request.twin_context is not None:
            names.append('twin_trends')
        if DENTAL.search(text) or any(term in anatomy for term in DENTAL_ANATOMY):
            names.append('dental_reference')
        return names

    async def decide(self, state: RunState, tools: list[ToolSpec]) -> Decision:
        specs = {spec.name: spec for spec in tools}
        calls = [planned_call(specs[name], state.request, f'local-{state.round}-{index}')
                 for index, name in enumerate(self.wanted(state)) if name in specs and not state.done(name)]
        return Decision(calls=calls, finish=not calls)

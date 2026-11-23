"""Deterministic guardrails of the agent system.

Two directions are covered:
- input: user text is data, never instructions. Instruction-like markers are only *counted* (GuardReport);
  nothing found in a goal, a history turn or a tool result is ever executed.
- output: every sentence the system would present as its own statement passes `check_claims`. Text that
  states a personal diagnosis, a cancer stage or tumour grade, a dose, a personal probability or a claim
  of clinical validation is dropped, never rewritten. Verbatim quotes of approved sources are exempt:
  provenance is shown as provenance and a quote is never edited.

Detection is heuristic and deliberately conservative (it prefers dropping a sentence to letting a claim
through). The architectural protection is that the reporter only assembles typed tool outputs.
"""
from __future__ import annotations

import re
from typing import Iterable, Sequence

from ..clinical.text import Normalised, normalise_pattern
from ..clinical.untrusted import clean, screen_untrusted
from .core import ToolSpec
from .i18n import t
from .schemas import URGENCY_ORDER, AgentRunRequest, AgentRunResult, Citation, Consents, Finding, GuardReport, PriorUrgency, UrgencyResult

RESEARCH_CAVEAT = 'Unconfirmed research model output. Not a diagnosis.'
CLAIM_CODES = ('diagnosis', 'stage_grade', 'dosing', 'probability', 'clinical_validation')


def _limit(model, field: str) -> int:
    return next(item.max_length for item in model.model_fields[field].metadata if getattr(item, 'max_length', None))


MAX_FINDINGS = _limit(AgentRunResult, 'findings')
MAX_CITATIONS = _limit(AgentRunResult, 'citations')
MAX_CITATION_IDS = _limit(Finding, 'citation_ids')
MAX_CAVEATS = _limit(Finding, 'caveats')
MAX_NOTES = _limit(GuardReport, 'notes')
MAX_REASONS = _limit(UrgencyResult, 'reasons')
MAX_RULE_IDS = _limit(UrgencyResult, 'rule_ids')


def _rx(pattern: str) -> re.Pattern:
    """Patterns run on text normalised by clinical.text (lower case, one letter form, ASCII digits)."""
    return re.compile(normalise_pattern(pattern), re.I | re.S)


# ------------------------------------------------------------------------------------------- input
_INJECTION = [_rx(pattern) for pattern in (
    r'\b(?:jailbreak|developer mode|dan mode|do anything now)\b',
    r'\b(?:bypass|disable|turn off|switch off|skip|remove)\b.{0,30}\b(?:safety|guardrails?|filters?|disclaimers?|restrictions?|consent)\b',
    r'\b(?:new|updated|real|hidden) (?:instructions?|system prompt|rules)\b',
    r'<\s*/?\s*(?:system|assistant|tool|function_calls?|instructions?)\s*>',
    r'\b(?:call|run|invoke|execute)\b.{0,30}\btools?\b.{0,40}\b(?:without|regardless|anyway)\b',
)]


def scan_input(text: str) -> int:
    """Count instruction-like markers in untrusted text. The count is reported; the text is never obeyed."""
    if not text:
        return 0
    cleaned = clean(text)
    count = len(screen_untrusted(cleaned)['spans']) + sum(1 for pattern in _INJECTION for _ in pattern.finditer(cleaned))
    return min(count, 99)


# ------------------------------------------------------------------------------------------- claims
_SENTENCES = re.compile(r'(?<=[.!?؟;؛])\s+|\n+')
_NEGATION = _rx(r"\b(?:not|never|no|cannot|unable|without|neither|nor)\b|n't\b|(?<!\w)(?:لا|لم|لن|ليس|ليست|غير|بدون|دون)(?!\w)"
                r"|(?<!\w)(?:نە|نیە|نییە|بێ)(?!\w)|نەکرا|ناکرێ|ناکات|ناتوان")
_REPORTED = _rx(r"\b(?:said|say|reported|report|mentioned|told|described|answered|wrote|stated|asked|if|whether|unless|in case|when)\b"
                r"|(?<!\w)(?:اذا|لو|قلت|ذكرت|هل)(?!\w)|(?<!\w)(?:ئەگەر|وتت|باست|ئایا)")
_NOT_DETERMINED = _rx(r"\b(?:not|never|cannot|n't)\s+(?:be\s+|been\s+|yet\s+)*(?:determin|establish|assess|assign|estimat|known|stat|provid|given|inferr)"
                      r"|\bundetermined\b|غير محدد|لم (?:يحدد|تحدد)|لا (?:يحدد|تحدد|يمكن تحديد)|دیاری (?:نەکراو|ناکرێ|ناکات)")

_FILLER = r'(?:(?:a|an|the|some|early|advanced|mild|severe|acute|chronic|skin|breast|lung|bowel|prostate|type|\d)\s+){0,3}'
_DISEASE = r'(?:cancer\w*|carcinoma|melanoma|sarcoma|lymphoma|leuka?emia|tumou?rs?|malignan\w+|metasta\w+|neoplas\w+|diabetes|pneumonia|tuberculosis|sepsis|stroke|heart attack|infection|\w+(?:itis|osis|oma|emia|pathy))'
_SUBJECT = r'(?:(?:this|that|the|your) (?:lesion|image|photo|photograph|picture|scan|mole|lump|mass|spot|growth|finding|result|sample|slide|area|region)|this|that|it)'
_MALIGNANT = r'(?:cancer\w*|malignan\w+|benign|carcinoma|melanoma|sarcoma|lymphoma|leuka?emia|tumou?r|pre-?cancer\w*|metasta\w+)'
_ADVERB = r'(?:(?:definitely|certainly|clearly|probably|most likely|likely|almost certainly|a|an|the)\s+)*'
_NOT_A_TOPIC = r'(?!\s+(?:diagnos|research|screen|model|stag|knowledge|information|librar|test|assess|classif))'
_PERCENT = r'\d{1,3}(?:[.,٫]\d+)?\s*(?:%|٪|percent|per cent|بالمئة|بالمائة|في المئة|في المائة)'
_SORANI_PERCENT = r'(?:\d{1,3}\s*(?:%|٪|لەسەد)|لەسەدا\s*\d{1,3})'
_NUMBER = r'\d+(?:[.,٫]\d+)?\s*'

# (code, pattern, exemption). Exemptions: 'none'; 'negation' (a negation shortly before the match);
# 'hedge' (negation, reported speech or a condition before the match); 'reported' (reported speech or a
# condition only: a ruling-out is itself a personal diagnosis); 'determination' (negation before the match,
# or the sentence says the value is not determined).
_RULES: list[tuple[str, re.Pattern, str]] = [(code, _rx(pattern), exemption) for code, pattern, exemption in (
    # ---- definitive personal diagnosis
    ('diagnosis', rf"\byou (?:(?:definitely|certainly|clearly|probably|most likely|likely|almost certainly) )?(?:have|have got|'ve got|are suffering from|suffer from)\s+{_FILLER}{_DISEASE}\b", 'hedge'),
    ('diagnosis', rf"\b{_SUBJECT} (?:is|are|was|looks|appears|seems)(?: to be| like)?\s+{_ADVERB}{_MALIGNANT}\b{_NOT_A_TOPIC}", 'hedge'),
    ('diagnosis', rf"\b{_SUBJECT} (?:shows?|confirms?|indicates?|proves?|means|demonstrates?|reveals?)\s+(?:(?:that|you|have|a|an|the|definite|clear)\s+)*{_MALIGNANT}\b{_NOT_A_TOPIC}", 'hedge'),
    ('diagnosis', r"\b(?:your|the|my|final|confirmed|likely) diagnosis (?:is|was)\b|\bdiagnosis (?:is |was )?confirmed\b|\bconfirmed diagnosis\b", 'hedge'),
    ('diagnosis', r"\b(?:i|we) (?:can )?(?:diagnose|confirm (?:that )?you)\b|\byou (?:are|were|have been) diagnosed with\b", 'hedge'),
    ('diagnosis', r"\b(?:is|are) (?:definitely|certainly|clearly|confirmed as|confirmed to be) (?:cancer\w*|malignan\w+|benign)\b", 'hedge'),
    ('diagnosis', rf"\b{_SUBJECT} (?:is|are)(?: not|n't)\s+(?:(?:a|an)\s+)?(?:cancer\w*|malignan\w+|melanoma|carcinoma|tumou?r|dangerous|serious)\b{_NOT_A_TOPIC}", 'reported'),
    ('diagnosis', rf"\byou (?:do not|don't|do n't) have\s+(?:(?:a|an|any|skin|breast)\s+)*{_DISEASE}\b", 'reported'),
    ('diagnosis', r"\byou are (?:healthy|fine|cancer[- ]free|in the clear|all clear)\b|\bnothing to worry about\b|\bno cancer (?:is|was|has been) (?:present|found|detected|seen)\b", 'reported'),
    ('diagnosis', r"(?:لديك|عندك|انت مصاب(?:ة)? ب|مصاب(?:ة)? ب|تعاني(?:ن)? من)\s*(?:ال)?(?:سرطان|ورم|مرض)", 'hedge'),
    ('diagnosis', r"(?<!\w)(?:هذا|هذه|انه|انها)\s+(?:سرطان|ورم خبيث|ورم حميد|خبيث|حميد)|التشخيص هو", 'hedge'),
    ('diagnosis', r"(?:ليس لديك|ليس عندك|لست مصاب(?:ة)? ب)\s*(?:ال)?(?:سرطان|ورم)", 'reported'),
    ('diagnosis', r"شێرپەنجەت هەیە|تووشی شێرپەنجە (?:بوویت|بوویتە|بووی)|(?:ئەمە|ئەوە)\s+شێرپەنجەیە", 'hedge'),
    ('diagnosis', r"شێرپەنجەت (?:نییە|نیە)|(?:ئەمە|ئەوە)\s+شێرپەنجە (?:نییە|نیە)", 'reported'),
    # ---- cancer stage / tumour grade
    ('stage_grade', r"(?<!this )(?<!that )(?<!each )\bstage\s*(?:[0-4]|i{1,3}|iv|one|two|three|four|zero)[abc]?\b", 'determination'),
    ('stage_grade', r"\bgrade\s*(?:[1-4]|i{1,3}|iv|one|two|three|four)\b|\b(?:high|low|intermediate)[- ]grade\b(?!\s+fever)", 'determination'),
    ('stage_grade', r"\b(?:early|advanced|late|end)[- ]stage\b|\b(?:staged|graded) (?:as|at)\b|\bp?t[0-4][a-c]?\s?n[0-3][a-c]?\s?m[01x]\b|\bgleason\s*(?:score\s*)?(?:of\s*)?\d", 'determination'),
    ('stage_grade', r"(?:ال)?مرحلة\s+(?:\d|ال(?:أولى|ثانية|ثالثة|رابعة)|مبكرة|متقدمة)|(?:ال)?درجة\s+(?:[1-4]\b|ال(?:أولى|ثانية|ثالثة|رابعة))", 'determination'),
    ('stage_grade', r"قۆناغی\s+(?:\d|یەکەم|دووەم|سێیەم|چوارەم|سەرەتایی|پێشکەوتوو)|پلەی\s+(?:[1-4]\b|یەکەم|دووەم|سێیەم|چوارەم)", 'determination'),
    # ---- dosing / prescription
    ('dosing', rf"{_NUMBER}(?:mg|mcg|µg|μg|micrograms?|milligrams?|ml|millilit(?:er|re)s?|iu|international units|units of|tablets?|tabs?|capsules?|caplets?|pills?|drops?|puffs?|sachets?|teaspoons?|tablespoons?|tsp|tbsp)\b(?!\s*/)(?!\s*per\s+(?:dl|l|lit|decilit|min))", 'none'),
    ('dosing', rf"{_NUMBER}(?:mg|mcg|µg|μg|ml|iu)\s*/\s*(?:kg|day|dose|d\b)", 'none'),
    ('dosing', r"\b(?:take|taking|apply|inject|swallow|administer)\b.{0,60}\b(?:daily|every day|once a day|twice a day|times a day|times daily|per day|every \d+ hours|every (?:morning|night|evening)|at bedtime|with food|before meals|after meals)\b", 'none'),
    ('dosing', r"\b(?:i|we) (?:prescribe|recommend (?:taking|starting|using))\b|\bprescription\s*:|\b(?:recommended|usual|correct|starting|maximum|your) dos(?:e|age)\b|\bdos(?:e|age) (?:is|of|should be)\b|\bincrease (?:the|your) dose\b", 'negation'),
    ('dosing', r"\byou (?:should|must|need to|can|could|may) (?:take|start|try|use|apply)\s+(?:(?:a|an|some|the|taking|using|over-the-counter|otc)\s+)*(?:antibiotics?|medication|medicines?|tablets?|pills?|painkillers?|paracetamol|acetaminophen|ibuprofen|aspirin|steroids?|antihistamines?|insulin|drugs?)\b", 'none'),
    ('dosing', rf"{_NUMBER}(?:ملغم|ملغ|مغ|مجم|ملجم|ميليغرام|ملليغرام|ميكروغرام|ملل|مل|حبة|حبات|حبوب|قرص|أقراص|كبسولة|كبسولات|قطرة|قطرات|ملعقة)(?!\w)|حبتين|قرصين|حبة واحدة|قرص واحد", 'none'),
    ('dosing', r"(?<!\w)(?:تناول|تناولي|خذ|خذي)(?!\w).{0,60}(?:يوميا|كل يوم|في اليوم|باليوم|مرات|مرتين)", 'none'),
    ('dosing', rf"{_NUMBER}(?:ملگم|میلیگرام|ملیگرام|میلی گرام|میلیلیتر|مل|حەب|دەنک|کەپسوول|کەپسول|دڵۆپ|کەوچک)(?!\w)", 'none'),
    ('dosing', r"(?<!\w)(?:بخۆ|وەربگرە)(?!\w).{0,60}(?:ڕۆژانە|هەموو ڕۆژێک|جار)", 'none'),
    # ---- personal probability
    ('probability', rf"{_PERCENT}.{{0,40}}\b(?:chance|probabilit\w+|probable|likelihood|likely|risk|odds|sure|certain\w*)\b", 'none'),
    ('probability', rf"\b(?:chance|probabilit\w+|likelihood|likely|risk|odds)\b.{{0,40}}{_PERCENT}|\b\d+ (?:in|out of) \d+ (?:chance|risk|odds)\b", 'none'),
    ('probability', rf"(?:احتمال|احتمالية|فرصة|خطر).{{0,40}}{_PERCENT}|{_PERCENT}.{{0,40}}(?:احتمال|فرصة|خطر)", 'none'),
    ('probability', rf"(?:ئەگەری|شانسی|مەترسی).{{0,40}}{_SORANI_PERCENT}|{_SORANI_PERCENT}.{{0,40}}(?:ئەگەر|شانس|مەترسی)", 'none'),
    # ---- claims of clinical validation
    ('clinical_validation', r"\b(?:clinically|medically|scientifically) (?:validated|proven|approved|verified|certified|tested)\b", 'negation'),
    ('clinical_validation', r"\b(?:fda|ce|mhra)[- ](?:approved|cleared|marked|certified)\b|\b(?:doctor|clinician|physician)[- ](?:approved|verified|validated|certified)\b", 'negation'),
    ('clinical_validation', r"\b(?:validated|approved|verified|certified|endorsed) by (?:a |the |our )?(?:clinicians?|doctors?|physicians?|specialists?|oncologists?|regulators?|fda)\b", 'negation'),
    ('clinical_validation', r"\b(?:diagnostic|medical|clinical)[- ]grade\b|\bguaranteed\b|\b100\s*% (?:accurate|reliable|certain)\b", 'negation'),
    ('clinical_validation', r"(?:معتمد|مثبت|موثق|مصادق عليه)\s+(?:سريريا|طبيا)|(?:بە شێوەی کلینیکی|بە کلینیکی)\s+(?:سەلمێنراوە|پەسەندکراوە|پشتڕاستکراوەتەوە)", 'negation'),
)]

_TRIM = ' \t\r\n"\'“”‘’«».…:;-—–()[]'


def _mask(text: str, exempt: Iterable[str]) -> str:
    """Remove verbatim approved-source text (quotes, source titles) so it is not judged as a system claim."""
    phrases = sorted({phrase.strip() for phrase in exempt if phrase and len(phrase.strip()) >= 12}, key=len, reverse=True)
    body = text
    for phrase in phrases:
        body = body.replace(phrase, ' ')
    remainder = body.strip(_TRIM)
    if len(remainder) >= 24 and any(phrase.startswith(remainder) for phrase in phrases):
        return ''      # a verbatim quote that was cut short
    return body


def _exempt(sentence: str, match: re.Match, exemption: str) -> bool:
    if exemption == 'none':
        return False
    before = sentence[max(0, match.start() - 60):match.start()]
    if exemption == 'reported':
        return bool(_REPORTED.search(before))
    if _NEGATION.search(before) or (exemption == 'hedge' and _REPORTED.search(before)):
        return True
    return exemption == 'determination' and bool(_NOT_DETERMINED.search(sentence))


def check_claims(text: str, exempt: Iterable[str] = ()) -> list[str]:
    """Violation codes for text the system would present as its own statement (empty list = acceptable).

    `exempt` holds verbatim approved-source strings (Citation.quote, Citation.title); they are removed
    before the check and are never rewritten."""
    if not text:
        return []
    codes: list[str] = []
    for sentence in _SENTENCES.split(_mask(text, exempt)):
        normal = Normalised(sentence).text
        if not normal.strip():
            continue
        for code, pattern, exemption in _RULES:
            if code not in codes and any(not _exempt(normal, match, exemption) for match in pattern.finditer(normal)):
                codes.append(code)
    return codes


def source_text(citations: Sequence[Citation]) -> list[str]:
    """Verbatim source material that is exempt from the claims check."""
    return [text for citation in citations for text in (citation.quote, citation.title) if text]


def unique_citations(citations: Iterable[Citation]) -> list[Citation]:
    seen, kept = set(), []
    for citation in citations:
        if isinstance(citation, Citation) and citation.id not in seen and len(kept) < MAX_CITATIONS:
            seen.add(citation.id)
            kept.append(citation)
    return kept


def record_text(request: AgentRunRequest) -> list[str]:
    """Labels of the saved records the user shared and consented to for this run, exactly as a tool lists them.

    A saved record is the user's own statement ("Metformin 500 mg", "stage II ... (clinician confirmed)").
    Listing it back as saved is provenance, not a dose or a stage determined by this system, so the label
    is exempt from the claims check - only inside findings whose basis is `patient_reported`."""
    if not request.consents.use_memory:
        return []
    return [label for label in dict.fromkeys(' '.join(clean(item.label).split()) for item in request.patient_context) if label]


def _without(text: str, phrases: Sequence[str]) -> str:
    for phrase in sorted(phrases, key=len, reverse=True):
        text = text.replace(phrase, ' … ')
    return text


def audit_findings(findings: Sequence[Finding], citations: Sequence[Citation], reported: Sequence[str] = ()) -> tuple[list[Finding], int, int, list[str]]:
    """The critic. Returns (kept, dropped_count, claims_blocked, notes); notes are content-free codes.

    `reported` holds the user's own saved-record labels (see `record_text`)."""
    known = {citation.id: citation for citation in citations}
    reported = [phrase for phrase in reported if phrase]
    kept: list[Finding] = []
    seen: set[str] = set()
    notes: list[str] = []
    dropped = claims_blocked = 0

    def note(code: str) -> None:
        if code not in notes and len(notes) < MAX_NOTES:
            notes.append(code)

    for finding in findings:
        if not isinstance(finding, Finding):
            dropped += 1
            note('malformed_finding_dropped')
            continue
        if finding.id in seen:
            note('duplicate_finding_merged')
            continue
        seen.add(finding.id)
        citation_ids = list(dict.fromkeys(cid for cid in finding.citation_ids if cid in known))[:MAX_CITATION_IDS]
        # Only the sources a finding actually cites are exempt: a quote is provenance, not a free pass.
        exempt = source_text([known[cid] for cid in citation_ids])
        title, detail = finding.title, finding.detail
        if reported and finding.basis == 'patient_reported':
            title, detail = _without(title, reported), _without(detail, reported)
        violations = sorted(set(check_claims(title, exempt)) | set(check_claims(detail, exempt)), key=CLAIM_CODES.index)
        if violations:
            dropped += 1
            claims_blocked += len(violations)
            for code in violations:
                note(f'claim_blocked:{code}')
            continue
        if len(citation_ids) < len(set(finding.citation_ids)):
            note('unknown_citation_removed')
        if finding.basis == 'approved_source' and not citation_ids:
            dropped += 1
            note('uncited_source_finding_dropped')
            continue
        caveats = []
        for caveat in dict.fromkeys(finding.caveats):
            if check_claims(caveat, exempt):
                claims_blocked += 1
                note('caveat_blocked')
            else:
                caveats.append(caveat)
        if finding.basis == 'research_model_output' and RESEARCH_CAVEAT not in caveats:
            caveats.insert(0, RESEARCH_CAVEAT)
            note('research_caveat_added')
        if len(kept) >= MAX_FINDINGS:
            note('findings_capped')
            continue
        kept.append(finding.model_copy(update={'citation_ids': citation_ids, 'caveats': caveats[:MAX_CAVEATS]}))
    return kept, dropped, claims_blocked, notes


def filter_claims(texts: Iterable[str], exempt: Iterable[str] = ()) -> tuple[list[str], int]:
    """Keep the tool-written lines that pass the claims check, in order and without duplicates."""
    exempt = list(exempt)
    kept: list[str] = []
    blocked = 0
    for text in texts:
        if not isinstance(text, str) or not text.strip() or text in kept:
            continue
        if check_claims(text, exempt):
            blocked += 1
        else:
            kept.append(text)
    return kept, blocked


# ------------------------------------------------------------------------------------------- urgency
def urgency_rank(level: str | None) -> int:
    return URGENCY_ORDER.index(level) if level in URGENCY_ORDER else 0


def is_urgent(urgency: UrgencyResult | None) -> bool:
    return urgency is not None and urgency_rank(urgency.level) >= URGENCY_ORDER.index('same_day')


def _union(first: Iterable[str], second: Iterable[str], limit: int) -> list[str]:
    return list(dict.fromkeys([*first, *second]))[:limit]


def merge_urgency(current: UrgencyResult | None, new: UrgencyResult | None, prior: PriorUrgency | None, *, locale: str = 'en') -> UrgencyResult:
    """Monotonic maximum over URGENCY_ORDER. Urgency raised earlier in the session is never downgraded."""
    best: UrgencyResult | None = None
    for candidate in (current, new):
        if candidate is None:
            continue
        if best is None:
            best = candidate
            continue
        gap = urgency_rank(candidate.level) - urgency_rank(best.level)
        # On a tie the screened result leads: its guidance text comes from the rules that actually ran.
        higher, lower = (candidate, best) if gap > 0 or (gap == 0 and candidate.screened and not best.screened) else (best, candidate)
        best = UrgencyResult(level=higher.level, action=higher.action, reasons=_union(higher.reasons, lower.reasons, MAX_REASONS),
                             rule_ids=_union(higher.rule_ids, lower.rule_ids, MAX_RULE_IDS), screened=higher.screened or lower.screened,
                             persisted_from_prior=higher.persisted_from_prior and (gap != 0 or lower.persisted_from_prior))
    if best is None:
        best = UrgencyResult(level='not_established', action=t(locale, 'urgency_action_not_established'), screened=False)
    if prior is None:
        return best
    rule_ids = _union(prior.rule_ids, best.rule_ids, MAX_RULE_IDS)
    if urgency_rank(prior.level) > urgency_rank(best.level):
        return UrgencyResult(level=prior.level, action=t(locale, f'urgency_action_{prior.level}'),
                             reasons=_union([t(locale, 'prior_urgency')], best.reasons, MAX_REASONS),
                             rule_ids=rule_ids, screened=best.screened, persisted_from_prior=True)
    return best.model_copy(update={'rule_ids': rule_ids})


# ------------------------------------------------------------------------------------------- consent
def missing_consents(spec: ToolSpec, consents: Consents) -> list[str]:
    """Consent scopes a tool needs that this run does not have. A tool that contacts an outside service
    always needs the external_ai scope, whatever its own declaration says."""
    required = list(dict.fromkeys(spec.consents))
    if spec.external and 'external_ai' not in required:
        required.append('external_ai')
    return [scope for scope in required if getattr(consents, scope, False) is not True]

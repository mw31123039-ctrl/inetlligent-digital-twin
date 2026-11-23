"""Helpers shared by the agent tools: stable identifiers, bounded text, findings, citations and urgency order.

Nothing here imports a model, OpenCV or the clinical knowledge base, so the tools package stays import-light.
Text written by the tools themselves is plain English; clinical wording in Arabic and Sorani always comes
from the clinical engine's own reviewed-as-draft templates, never from here (except the two short questions
a user must be able to answer: choosing a body area and confirming an image kind).
"""
from __future__ import annotations

import hashlib
import re
from typing import Any

from pydantic import BaseModel, ValidationError

from ..schemas import URGENCY_ORDER, AgentId, Citation, Finding, Option, Question, UrgencyResult

RANK = {level: index for index, level in enumerate(URGENCY_ORDER)}
URGENT_FROM = RANK['same_day']

# Lines every imaging output repeats: a research model output never determines these.
STAGE_NOT_DETERMINED = 'Cancer stage: not determined'
GRADE_NOT_DETERMINED = 'Tumour grade: not determined'
PRESENCE_NOT_DETERMINED = 'Whether cancer is present: not determined'

QUESTION_TEXT = {
    'choose_anatomy': {
        'text': {'en': 'Which part of the body is this about?', 'ar': 'أي جزء من الجسم يتعلق به هذا؟', 'ckb': 'ئەمە پەیوەندی بە کام بەشی جەستەوە هەیە؟'},
        'purpose': {'en': 'The clinical interview and its warning-sign checks are specific to a body area.',
                    'ar': 'المقابلة السريرية وفحص علامات الخطر يعتمدان على منطقة الجسم.',
                    'ckb': 'چاوپێکەوتنی کلینیکی و پشکنینی نیشانە مەترسیدارەکان بە پێی ناوچەی جەستە دەگۆڕێن.'},
    },
    'confirm_image_type': {
        'text': {'en': 'What kind of image is this? Please confirm before any research model runs.',
                 'ar': 'ما نوع هذه الصورة؟ يرجى التأكيد قبل تشغيل أي نموذج بحثي.',
                 'ckb': 'ئەم وێنەیە چ جۆرێکە؟ تکایە پێش کارکردنی هەر مۆدێلێکی توێژینەوە پشتڕاستی بکەرەوە.'},
        'purpose': {'en': 'A suggested image kind is never applied automatically. A research classifier only runs on the image kind you confirm.',
                    'ar': 'لا يُطبَّق نوع الصورة المقترح تلقائياً. يعمل المصنِّف البحثي فقط على نوع الصورة الذي تؤكده.',
                    'ckb': 'جۆری وێنەی پێشنیارکراو هەرگیز خۆکارانە جێبەجێ ناکرێت. پۆلێنکەری توێژینەوە تەنها لەسەر ئەو جۆرە وێنەیە کاردەکات کە تۆ پشتڕاستی دەکەیتەوە.'},
    },
}


def coerce(model: type[BaseModel], arguments: Any):
    """Accept an already validated input model or a plain mapping. Validation errors never echo the input."""
    if isinstance(arguments, model):
        return arguments
    try:
        return model.model_validate(arguments or {})
    except ValidationError:
        raise ValueError('Invalid tool arguments.') from None


def clip(text: Any, limit: int) -> str:
    """Single-spaced text no longer than `limit`. Used for text the tools author, never for verbatim quotes."""
    value = ' '.join(str(text).split())
    return value if len(value) <= limit else value[:limit - 1].rstrip() + '…'


def make_id(tool: str, *parts: Any) -> str:
    """A stable identifier that starts with the tool name, so it is unique across tools within a run."""
    raw = ':'.join([tool, *(str(part) for part in parts)])
    safe = re.sub(r'[^A-Za-z0-9_.:#\-]', '-', raw)
    if len(safe) <= 96:
        return safe
    return safe[:83] + '-' + hashlib.sha256(raw.encode('utf-8')).hexdigest()[:12]


def finding(tool: str, agent: AgentId, kind: str, key: Any, title: str, detail: str, basis: str, *, citation_ids=(), caveats=(), data=None) -> Finding:
    scalars = {name: value for name, value in (data or {}).items() if value is None or isinstance(value, (str, int, float, bool))}
    return Finding(id=make_id(tool, key), agent=agent, tool=tool, kind=kind, title=clip(title, 200) or kind, detail=clip(detail, 1500), basis=basis,
                   citation_ids=list(dict.fromkeys(citation_ids))[:12], caveats=[clip(item, 300) for item in caveats if item][:6], data=scalars)


def limitation(tool: str, agent: AgentId, key: Any, title: str, detail: str, *, caveats=(), data=None) -> Finding:
    """An honest statement that something could not be done or established. Never routed, never a result."""
    return finding(tool, agent, 'limitation', key, title, detail, 'system', caveats=caveats, data=data)


def citation(tool: str, source_id: str, title: str, publisher: str, url: str, quote: str, *, review_overdue: bool = False) -> Citation | None:
    """A citation only exists for an https source and a quote that fits unshortened; nothing is invented or trimmed."""
    if not isinstance(url, str) or not url.startswith('https://') or len(url) > 600 or not quote or len(quote) > 2000:
        return None
    digest = hashlib.sha256(f'{source_id}|{quote}'.encode('utf-8')).hexdigest()[:10]
    return Citation(id=make_id(tool, source_id[:60], digest), title=clip(title, 300), publisher=clip(publisher, 160), url=url, quote=quote,
                    source_id=source_id[:120], review_overdue=bool(review_overdue))


def question_text(kind: str, field: str, locale: str) -> str:
    return QUESTION_TEXT[kind][field].get(locale) or QUESTION_TEXT[kind][field]['en']


def question(agent: AgentId, kind: str, identifier: str, text: str, purpose: str, options=(), *, multi_select: bool = False, free_text: bool = True) -> Question:
    return Question(id=identifier[:120], agent=agent, kind=kind, text=clip(text, 600), purpose=clip(purpose, 600),
                    options=[Option(code=str(code)[:80], label=clip(label, 200)) for code, label in list(options)[:24]],
                    multi_select=multi_select, free_text=free_text)


def never_lower(urgency: UrgencyResult, prior, action_for) -> UrgencyResult:
    """Urgency raised earlier in a conversation is never downgraded by later input.

    `action_for(level)` supplies the guidance text of the persisted level. The earlier rule identifiers are
    kept so the reason for the guidance is not lost."""
    if prior is None or RANK[prior.level] <= RANK[urgency.level]:
        return urgency
    rule_ids = list(dict.fromkeys([*urgency.rule_ids, *prior.rule_ids]))[:40]
    return UrgencyResult(level=prior.level, action=clip(action_for(prior.level), 600), reasons=urgency.reasons, rule_ids=rule_ids,
                         screened=urgency.screened, persisted_from_prior=True)


def is_urgent(level: str) -> bool:
    return RANK[level] >= URGENT_FROM

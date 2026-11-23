"""The care team: nine fixed agents, the consent scopes and the planner labels shown in the catalog.

An agent here is a role with a set of typed tools, not a free-running model. The orchestrator plans, the
safety agent always goes first, the critic audits every statement and the reporter writes the brief
deterministically. Descriptions are product copy only; they contain no patient data.
"""
from dataclasses import dataclass

from .core import ToolRegistry
from .schemas import AgentId, AgentInfo, BrainKind, ConsentInfo, ConsentScope


@dataclass(frozen=True)
class Specialist:
    id: AgentId
    name: str
    role: str
    description: str
    always_on: bool = False


SPECIALISTS: tuple[Specialist, ...] = (
    Specialist('orchestrator', 'Orchestrator', 'Plans the run and hands off to specialists',
               'Reads the goal as data, chooses which typed tools to call and in what order, and hands each step to the matching specialist. '
               'It only chooses tool calls; it never writes clinical text.', True),
    Specialist('safety', 'Safety', 'Screens for urgent warning signs before anything else',
               'Always runs first. Urgent guidance is never delayed by other work, and urgency raised earlier in a conversation is never downgraded.', True),
    Specialist('intake', 'Intake', 'Runs the adaptive clinical interview',
               'Asks one focused question at a time through the clinical engine and records what you report. It offers possibilities to discuss with a clinician, not a diagnosis.'),
    Specialist('evidence', 'Evidence', 'Finds verbatim quotes in approved sources',
               'Searches the approved source snapshot and the local cancer knowledge library and returns exact quotes with links. A link shows provenance, not that a quote applies to you.'),
    Specialist('imaging', 'Imaging', 'Reviews one image with research models',
               'Suggests an image kind for you to confirm, then runs the matching research classifier and a supervised outline if one is installed. '
               'Outputs are unconfirmed research output; cancer stage and tumour grade are not determined.'),
    Specialist('dental', 'Dental', 'Looks up the dental reference library',
               'Returns source-linked dental and orthodontic reference material for a tooth or mouth question. It does not examine teeth or plan treatment.'),
    Specialist('twin', 'Twin', 'Reads consented memory and research-twin trends',
               'Summarises the saved history you chose to share and the trends of the on-screen research twin. It only uses what you consented to for this run.'),
    Specialist('critic', 'Critic', 'Audits every statement before it is shown',
               'Drops any finding that states a diagnosis, a stage or grade, a dose, a personal probability or clinical validation, and any source claim without a citation.', True),
    Specialist('reporter', 'Reporter', 'Writes the brief deterministically',
               'Assembles the reply, the brief and the trace from the outputs that passed the critic, using fixed sentence templates in English, Arabic and Sorani.', True),
)

AGENT_IDS: tuple[str, ...] = tuple(specialist.id for specialist in SPECIALISTS)
AGENT_NAMES: dict[str, str] = {specialist.id: specialist.name for specialist in SPECIALISTS}

CONSENTS: tuple[ConsentInfo, ...] = (
    ConsentInfo(scope='processing', label='Process this request', required=True,
                description='Your goal and answers are processed for this run only. Nothing is saved unless you separately choose to save it.'),
    ConsentInfo(scope='image_processing', label='Analyse the attached image', required=False,
                description='The image is processed in memory only. It is never stored, logged or sent to an external model.'),
    ConsentInfo(scope='research_use', label='Run research models', required=False,
                description='Research models give unconfirmed output that is not a diagnosis. Cancer stage and tumour grade are not determined.'),
    ConsentInfo(scope='use_memory', label='Use my saved history', required=False,
                description='Lets the Twin agent read the saved history items sent with this run.'),
    ConsentInfo(scope='use_twin', label='Use the research twin', required=False,
                description='Lets the Twin agent read the research-twin observations shown on screen.'),
    ConsentInfo(scope='external_ai', label='Allow an external planner', required=False,
                description='Lets an external model choose which steps to run, if the server allows it. It never receives image pixels and writes none of the reply.'),
)
CONSENT_SCOPES: tuple[ConsentScope, ...] = tuple(consent.scope for consent in CONSENTS)

BRAIN_LABELS: dict[BrainKind, str] = {
    'local': 'Local planner (deterministic, no external requests)',
    'claude': 'Claude planner (external, optional)',
}


def agent_infos(registry: ToolRegistry) -> list[AgentInfo]:
    return [AgentInfo(id=specialist.id, name=specialist.name, role=specialist.role, description=specialist.description,
                      tools=[spec.name for spec in registry.for_agent(specialist.id)], always_on=specialist.always_on)
            for specialist in SPECIALISTS]

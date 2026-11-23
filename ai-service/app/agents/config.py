"""Settings of the agent system. Local and deterministic by default; nothing external is enabled here."""
from pydantic_settings import BaseSettings, SettingsConfigDict


class AgentSettings(BaseSettings):
    model_config = SettingsConfigDict(env_file='.env', extra='ignore')

    # Shared switch with the rest of the service: no external model is contacted unless this is true.
    allow_external_ai: bool = False
    # Optional Claude planning brain. Used only when the key is present, ALLOW_EXTERNAL_AI is true and the
    # user consented to external AI for that run. It never receives image pixels.
    anthropic_api_key: str = ''
    agent_claude_model: str = 'claude-opus-5-5'
    agent_claude_effort: str = 'medium'
    agent_claude_timeout_seconds: float = 40.0

    agent_max_rounds: int = 6
    agent_max_tool_calls: int = 10
    agent_run_timeout_seconds: float = 75.0

    # Model/knowledge locations reused by the tools (same variables as the existing endpoints).
    cancer_model_dir: str = 'models/cancer'
    cancer_localization_model_dir: str = 'models/cancer-localization'
    cancer_image_type_model_dir: str = 'models/cancer-image-type'
    cancer_knowledge_model_dir: str = 'models/cancer-knowledge'
    cancer_calibration_path: str = 'calibration/cancer-calibration.json'

    @property
    def claude_configured(self) -> bool:
        return bool(self.allow_external_ai and self.anthropic_api_key)

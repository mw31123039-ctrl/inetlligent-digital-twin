import asyncio
import logging
import secrets
import re
from pathlib import Path
from contextlib import asynccontextmanager
from fastapi import FastAPI, Header, HTTPException, Depends
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic_settings import BaseSettings, SettingsConfigDict
from .schemas import AssessRequest, Assessment
from .engine import AssessmentEngine
from .evidence import EvidenceRetriever
from .provider import OpenAIProvider, DisabledProvider, LocalProvider
from .local_llm import LocalModel
from .dental_photo import PhotoDetectionRequest
from .dental_local import LocalSegmentRequest, detect_local_crowns, local_status, refine_local_outline
from .dental_local import TrainingExample
from .dental_public import public_status, detect_public_crowns
from .dental_learning import LearningConflict, LocalDentalLearning, TrainRequest
from .dental_screening import ScreeningRecord
from .dental_screening_store import list_screening_cases, save_screening_case, read_screening_case, remove_screening_case
from .cancer import CancerRequest, CancerResult, cancer_status, infer_cancer
from .cancer_localization import LocalizationRequest, LocalizationResult, localization_status, infer_localization
from .cancer_image_type import ImageTypeRequest, ImageTypeResult, image_type_status, identify_image_type
from .cancer_knowledge import KnowledgeQuestion, KnowledgeAnswer, knowledge_status, retrieve_knowledge
from .clinical import api as clinical_api
from .clinical.kb import load_kb
from .clinical.language_model import DisabledLanguageModel, GuidedExtractionModel, OpenAIExtractionModel, LocalExtractionModel, is_trained_extraction_model
from .agents import api as agents_api

class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file='.env', extra='ignore')
    service_key: str = ''
    ai_provider: str = 'disabled'
    openai_api_key: str = ''
    openai_model: str = ''
    allow_external_ai: bool = False
    ai_timeout_seconds: float = 18
    retrieval_timeout_seconds: float = 4
    dental_local_model_dir: str = 'models/dental-local'
    dental_public_model_dir: str = 'models/dental-public'
    dental_learning_dir: str = 'training-data/app'
    cancer_model_dir: str = 'models/cancer'
    cancer_localization_model_dir: str = 'models/cancer-localization'
    cancer_image_type_model_dir: str = 'models/cancer-image-type'
    cancer_knowledge_model_dir: str = 'models/cancer-knowledge'
    cancer_calibration_path: str = 'calibration/cancer-calibration.json'
    # Clinical v2 runs fully locally by default. An external model is only used for closed-vocabulary
    # symptom extraction, and only when every one of these is set.
    clinical_lm_provider: str = 'disabled'
    clinical_lm_model: str = ''
    # Free local model through Ollama (AI_PROVIDER=local / CLINICAL_LM_PROVIDER=local). Loopback only, so
    # nothing leaves this computer and ALLOW_EXTERNAL_AI is not needed.
    local_llm_url: str = 'http://127.0.0.1:11434'
    local_llm_model: str = ''
    local_llm_context: int = 16384

settings = Settings()
local_wanted = 'local' in (settings.ai_provider, settings.clinical_lm_provider) and bool(settings.local_llm_model)
local_llm = LocalModel(settings.local_llm_url, settings.local_llm_model, settings.ai_timeout_seconds, settings.local_llm_context) if local_wanted else None
if settings.ai_provider == 'local' and local_llm:
    configured, provider = True, LocalProvider(local_llm)
elif settings.ai_provider == 'openai' and settings.openai_api_key and settings.openai_model and settings.allow_external_ai:
    configured, provider = True, OpenAIProvider(settings.openai_api_key, settings.openai_model, settings.ai_timeout_seconds)
else:
    configured, provider = False, DisabledProvider()
engine = AssessmentEngine(provider, EvidenceRetriever(settings.retrieval_timeout_seconds), settings.ai_timeout_seconds)
learning = LocalDentalLearning(Path(settings.dental_learning_dir))
extraction_llm = None
if settings.clinical_lm_provider == 'local' and is_trained_extraction_model(settings.clinical_lm_model):
    # A model fine-tuned for extraction (research/clinical-lm): its own short prompt and a small context.
    extraction_llm = LocalModel(settings.local_llm_url, settings.clinical_lm_model, settings.ai_timeout_seconds, 4096)
    clinical_lm_configured, clinical_language_model = True, GuidedExtractionModel(extraction_llm, load_kb(), trained=True)
elif settings.clinical_lm_provider == 'local' and local_llm:
    clinical_lm_configured, clinical_language_model = True, LocalExtractionModel(local_llm)
elif settings.clinical_lm_provider == 'openai' and settings.openai_api_key and settings.clinical_lm_model and settings.allow_external_ai:
    clinical_lm_configured = True
    clinical_language_model = OpenAIExtractionModel(settings.openai_api_key, settings.clinical_lm_model, settings.ai_timeout_seconds)
else:
    clinical_lm_configured, clinical_language_model = False, DisabledLanguageModel()
clinical_api.configure(clinical_language_model)

@asynccontextmanager
async def lifespan(_app):
    warming = [asyncio.create_task(llm.warm()) for llm in (local_llm, extraction_llm) if llm]
    yield
    for task in warming:
        task.cancel()
    for llm in (local_llm, extraction_llm):
        if llm:
            await llm.close()
    if isinstance(provider, OpenAIProvider):
        await provider.client.close()
    if isinstance(clinical_language_model, OpenAIExtractionModel):
        await clinical_language_model.client.close()

app = FastAPI(title='HumanTwin private AI service', docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
# Suppress HTTP/provider debug logs even if a parent process enables DEBUG.
for name in ['openai', 'httpx', 'httpcore']:
    logger = logging.getLogger(name)
    logger.handlers = [logging.NullHandler()]
    logger.propagate = False

def authorize(x_service_key: str = Header(default='')):
    if len(settings.service_key) < 32 or not secrets.compare_digest(x_service_key, settings.service_key):
        raise HTTPException(status_code=401, detail='Unauthorized service request.')

@app.exception_handler(RequestValidationError)
async def invalid_request(_request, _error):
    # FastAPI's default validation response echoes rejected health input.
    return JSONResponse(status_code=422, content={'detail': 'Invalid assessment request.'}, headers={'Cache-Control': 'no-store'})

@app.middleware('http')
async def private_response(request, call_next):
    try:
        response = await call_next(request)
    except Exception:
        response = JSONResponse(status_code=503, content={'detail': 'Assessment service unavailable.'})
    response.headers['Cache-Control'] = 'no-store, private'
    response.headers['X-Content-Type-Options'] = 'nosniff'
    return response

@app.get('/health', dependencies=[Depends(authorize)])
def health():
    return {'available': True, 'provider_configured': configured, 'clinical_review_required': True,
            'provider': ('local' if isinstance(provider, LocalProvider) else 'openai') if configured else None,
            'model': getattr(provider, 'model', None) if configured else None,
            'clinical_v2': True, 'clinical_language_model_configured': clinical_lm_configured, 'agents': True}

app.include_router(clinical_api.router, dependencies=[Depends(authorize)])
app.include_router(agents_api.router, dependencies=[Depends(authorize)])

@app.post('/v1/assess', response_model=Assessment, dependencies=[Depends(authorize)])
async def assess(request: AssessRequest):
    return await engine.assess(request)


@app.get('/v1/cancer/status', dependencies=[Depends(authorize)])
def cancer_model_status():
    current = Settings()
    return cancer_status(Path(current.cancer_model_dir), Path(current.cancer_calibration_path))


@app.get('/v1/cancer/localization/status', dependencies=[Depends(authorize)])
def cancer_localization_status():
    return localization_status(Path(Settings().cancer_localization_model_dir))


@app.get('/v1/cancer/image-type/status', dependencies=[Depends(authorize)])
def cancer_image_type_status():
    return image_type_status(Path(Settings().cancer_image_type_model_dir))


@app.post('/v1/cancer/image-type/identify', response_model=ImageTypeResult, dependencies=[Depends(authorize)])
def cancer_identify_image(request: ImageTypeRequest):
    try:
        return identify_image_type(Path(Settings().cancer_image_type_model_dir), request)
    except Exception:
        return JSONResponse(status_code=503, content={'detail': 'Image type could not be suggested. No cancer assessment was made.'})


@app.post('/v1/cancer/localization/analyze', response_model=LocalizationResult, dependencies=[Depends(authorize)])
def cancer_localization_analyze(request: LocalizationRequest):
    try:
        return infer_localization(Path(Settings().cancer_localization_model_dir), request)
    except Exception:
        return JSONResponse(status_code=503, content={'detail': 'No lesion or cell mask was generated. A trained, matching supervised localizer is required.'})


@app.post('/v1/cancer/analyze', response_model=CancerResult, dependencies=[Depends(authorize)])
def cancer_analyze(request: CancerRequest):
    try:
        current = Settings()
        return infer_cancer(Path(current.cancer_model_dir), request, Path(current.cancer_calibration_path), Path(current.cancer_image_type_model_dir),
                            Path(current.cancer_localization_model_dir))
    except Exception:
        return JSONResponse(status_code=503, content={'detail': 'No research result was generated. Check the model installation and the supported JPEG input.'})


@app.get('/v1/cancer/knowledge-status', dependencies=[Depends(authorize)])
def cancer_knowledge_status():
    return knowledge_status(Path(Settings().cancer_knowledge_model_dir))


@app.post('/v1/cancer/knowledge', response_model=KnowledgeAnswer, dependencies=[Depends(authorize)])
def cancer_knowledge(request: KnowledgeQuestion):
    try:
        return retrieve_knowledge(Path(Settings().cancer_knowledge_model_dir), request)
    except Exception:
        return JSONResponse(status_code=503, content={'detail': 'The local evidence search is unavailable. You can still browse the source-linked knowledge library.'})

@app.post('/v1/dental/review', dependencies=[Depends(authorize)])
async def dental_review():
    raise HTTPException(status_code=503, detail='External dental AI is disabled. Use the local sourced learning library.')

@app.post('/v1/dental/detect', dependencies=[Depends(authorize)])
def dental_detect(request: PhotoDetectionRequest, x_dental_owner: str = Header(default='')):
    try:
        directory = learning.model_path(x_dental_owner) if x_dental_owner else Path(Settings().dental_local_model_dir)
        if local_status(directory)['provider_configured']:
            return detect_local_crowns(directory, request)
        return detect_public_crowns(Path(Settings().dental_public_model_dir), request)
    except Exception:
        return JSONResponse(status_code=503, content={'detail': 'The local model is not trained or could not return a draft. Use assisted or manual outlining.'})

@app.post('/v1/dental/segment', dependencies=[Depends(authorize)])
def dental_segment(request: LocalSegmentRequest):
    try:
        return refine_local_outline(request)
    except Exception:
        return JSONResponse(status_code=422, content={'detail': 'The local outline could not be refined. Try a clearer rough outline.'})

@app.get('/v1/dental/detection-status', dependencies=[Depends(authorize)])
def dental_detection_status(x_dental_owner: str = Header(default='')):
    directory = learning.model_path(x_dental_owner) if x_dental_owner else Path(Settings().dental_local_model_dir)
    personal = local_status(directory)
    if personal['provider_configured']:
        return personal
    return public_status(Path(Settings().dental_public_model_dir)) or personal

def learning_owner(x_dental_owner: str = Header(default='')):
    if not re.fullmatch('[a-f0-9]{64}', x_dental_owner):
        raise HTTPException(status_code=401, detail='An authenticated teaching-set owner is required.')
    return x_dental_owner

@app.get('/v1/dental/learning', dependencies=[Depends(authorize)])
def dental_learning_status(owner: str = Depends(learning_owner)):
    return learning.status(owner)

@app.post('/v1/dental/learning/examples', dependencies=[Depends(authorize)])
def dental_learning_save(request: TrainingExample, owner: str = Depends(learning_owner)):
    try:
        return learning.save(owner, request)
    except LearningConflict as error:
        raise HTTPException(status_code=409, detail=str(error)) from None
    except ValueError:
        raise HTTPException(status_code=422, detail='Check the JPEG photograph and distinct crown outlines with sufficient foreground and background.') from None

@app.delete('/v1/dental/learning/examples/{example_id}', dependencies=[Depends(authorize)])
def dental_learning_remove(example_id: str, owner: str = Depends(learning_owner)):
    try:
        return learning.remove(owner, example_id)
    except KeyError:
        raise HTTPException(status_code=404, detail='Teaching example not found.') from None
    except LearningConflict as error:
        raise HTTPException(status_code=422, detail=str(error)) from None

@app.post('/v1/dental/learning/train', dependencies=[Depends(authorize)])
def dental_learning_train(request: TrainRequest, owner: str = Depends(learning_owner)):
    try:
        return learning.start(owner)
    except LearningConflict as error:
        raise HTTPException(status_code=409, detail=str(error)) from None

@app.get('/v1/dental/screening/cases', dependencies=[Depends(authorize)])
def dental_screening_cases(owner: str = Depends(learning_owner)):
    return list_screening_cases(learning, owner)

@app.post('/v1/dental/screening/cases', dependencies=[Depends(authorize)])
def dental_screening_save(request: ScreeningRecord, owner: str = Depends(learning_owner)):
    try:
        return save_screening_case(learning, owner, request)
    except LearningConflict:
        raise HTTPException(status_code=409, detail='Check explicit storage permission, patient/visit assignments and patient-level partitions.') from None

@app.get('/v1/dental/screening/cases/{case_id}', dependencies=[Depends(authorize)])
def dental_screening_read(case_id: str, owner: str = Depends(learning_owner)):
    if not re.fullmatch('[a-f0-9]{64}', case_id):
        raise HTTPException(status_code=404, detail='Screening visit not found.')
    try:
        return read_screening_case(learning, owner, case_id)
    except KeyError:
        raise HTTPException(status_code=404, detail='Screening visit not found.') from None

@app.delete('/v1/dental/screening/cases/{case_id}', dependencies=[Depends(authorize)])
def dental_screening_remove(case_id: str, owner: str = Depends(learning_owner)):
    if not re.fullmatch('[a-f0-9]{64}', case_id):
        raise HTTPException(status_code=404, detail='Screening visit not found.')
    try:
        return remove_screening_case(learning, owner, case_id)
    except KeyError:
        raise HTTPException(status_code=404, detail='Screening visit not found.') from None

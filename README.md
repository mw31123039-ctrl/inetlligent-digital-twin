# Intelligent Digital Twin of the Human Body

**Twin simulator (living virtual patient):** open `/#sim`, or **Twin simulator** in the sidebar. Pick one of nine made-up patients (a healthy adult as a free laboratory, a cut, low blood sugar, asthma, a severe allergic reaction, an opioid overdose, a collapsed lung, appendicitis, internal bleeding), then examine, test, give medicines, fluids and oxygen, and operate. The body reacts minute by minute: heart rate, blood pressure, oxygen, breathing, temperature, pain, consciousness and blood sugar all follow from one model of blood volume, drug levels, infection and lung function (`frontend/src/sim/physiology.ts`). Time can be paused, sped up or skipped. **Guided** mode explains every change ("Why?" lists each cause and how much it moves the sign), stops dangerous steps and suggests the next one; **Try it on the twin first** runs two copies of the patient forward, with and without the treatment, and compares them before anything is given. **Exam** mode gives no help and lets mistakes cause harm. The debrief scores the case and then runs the twin on for hours or days to show whether the treatment lasted. Appendix removal and wound stitching can be done by hand in the Operating theatre game; its complications are carried back into the twin.

The assistant is rule-based (`frontend/src/sim/assistant.ts`): it reads the model's own cause-by-cause numbers, so its explanations cannot disagree with what the patient does. No language model and no network call is involved, and the same actions at the same times always give the same patient. **It is a simplified teaching model: the doses, times and thresholds are illustrative, not a dosing guide, not validated physiology and not medical advice.**

**Apple Watch:** the intro page of the simulator has two links, both inside the browser with nothing uploaded. (1) *Apple Health export*: on the iPhone, Health app → profile picture → **Export All Health Data**, then choose the `export.zip` (or `export.xml`) in the simulator. The file is read as a stream (`frontend/src/sim/appleHealth.ts`), and the twin starts from the person's own age, sex, weight and resting heart rate (and blood pressure, oxygen, breathing rate, temperature or glucose where another device recorded them); only that short summary can optionally be remembered in this browser. (2) *Live heart rate*: an Apple Watch does not broadcast its heart rate by itself, so a relay app on the watch has to rebroadcast it as a standard Bluetooth heart-rate sensor; Chrome or Edge can then connect with Web Bluetooth (`frontend/src/sim/heartRateSensor.ts`), as they can to any chest strap. The export reader is tested with synthetic export files and the Bluetooth parser with standard measurement packets; neither has been tried with a real watch yet. A direct HealthKit connection needs a native iOS app built on a Mac and is not part of this project.

Verification: `npx vitest run tests/unit/sim.test.ts tests/unit/sim-watch.test.ts tests/unit/sim-i18n.test.ts` from `frontend` (the body model, every case untreated and treated, wrong treatments, cardiac arrest, the forecast, the debrief, the Apple Health reader, and Sorani Kurdish and Arabic for every text), and `node scripts/smoke-sim.mjs` with only the Vite dev server running (a browser walk-through with screenshots in `frontend/test-results/sim`). After `npm run build`, `A11Y_PAGES=sim node scripts/test-a11y.mjs` runs the accessibility check on the page in the light and dark themes and in Arabic. The Kurdish and Arabic texts are drafts that still need a native-speaker and medical review.

**Single-upload cancer image review:** in `/#cancer`, attach one image, acknowledge local processing/research use, and select **AI: recognize image type**. A locally installed [CLIP image encoder](https://huggingface.co/openai/clip-vit-base-patch32) compares it with fixed acquisition descriptions and unrelated-image categories. It suggests image kinds, never cancer diagnoses. Confirm a suggested type; ambiguous results offer candidate types for explicit user selection and unrelated inputs are not automatically sent to a cancer model. Input confirmation remains necessary because neither anatomy nor image-type recognition accuracy is clinically validated. No universal cancer recognition is claimed.

After **Analyse image**, a supported classifier and, where installed, a separate supervised localizer use the same prepared image. The report brings together the unconfirmed model category, source-linked explanation and an available lesion outline. **Cancer stage and tumour grade remain not determined** in the interface, PDF and JSON. Model confidence, an image category and the size of a coloured mask are never converted into a stage or grade. Staging needs cancer-specific clinical information about tumour extent and spread; grading needs tissue/pathology assessment. See [NCI staging](https://www.cancer.gov/about-cancer/diagnosis-staging/staging) and [tumour grading](https://www.cancer.gov/about-cancer/diagnosis-staging/diagnosis/tumor-grade). An unsupported image cannot be used to invent a diagnosis, location or level.

Install the image-kind model from `ai-service` with `python scripts/install-cancer-image-type.py`, using the existing optional `cancer-models` dependencies. Its official source revision is pinned, source bytes are fingerprinted, weights are loaded with `weights_only=True`, and the float ONNX export must reproduce the official preprocessing and learned reference features. Quantization was rejected when it failed that parity check. The actual model is a general research encoder, not a medically validated image router; cosine/margin gates are development heuristics and do not establish routing accuracy. Inference uses local ONNX Runtime, downloads nothing, saves no images and makes no provider calls. Set `CANCER_IMAGE_TYPE_MODEL_DIR` to change its ignored local artifact directory. If Windows blocks the virtual-environment interpreter, see [Windows Smart App Control](#windows-smart-app-control).

Current PDF/JSON exports include the separate outline when available; History retains the existing classifier report. `frontend/scripts/smoke-cancer-auto-review.mjs` checks the real image encoder, input confirmation, same-image classification and segmentation, stage/grade deferral, structured export, a synthetic unrelated chart and the mobile layout. It uses a downloaded public validation image and a disposable local test account; it does not measure clinical accuracy.

**Supervised lesion outlines:** open `/#cancer` → **Locate lesions & cells**. Separate local segmentation models are trained on BUSI breast-ultrasound masks and ISIC 2016 dermoscopy masks. Compare the original image, a green outline and the filled mask; export the mask and provenance as JSON. The classifier heatmap remains an explanation of model attention and is never converted into a claimed tumour location. Outlines include source-labelled benign lesions and cannot establish cancer or diagnose an individual cell.

The registry also covers ordinary skin photographs, oral photographs, lung CT slices, mammograms, breast MRI slices and H&E microscopy. Those inputs remain unavailable for localization until a matching supervised model is trained and installed. Microscopy specifically requires tumour-nuclei reference masks at a matching stain and image scale; ordinary photographs and CT scans cannot supply cell-level training labels. Uploading an inference image never saves it or trains any model. Account authentication and three explicit acknowledgements are required for processing.

The [BUSI source](https://pmc.ncbi.nlm.nih.gov/articles/PMC6906728/) is attributed to Al-Dhabyani, Gomaa, Khaled and Fahmy (CC BY 4.0); [ISIC 2016 Task 1](https://challenge.isic-archive.com/data/) is CC0, attributed to Gutman et al. Source archives are pinned by SHA-256. Preparation excludes contradictory exact-image annotations and keeps known near-duplicate groups in one partition. The eligible official ISIC test images remain outside training and validation. Neither export establishes reliable per-image patient separation. Scores are image-level mask overlap on the model's resized grid, not diagnostic accuracy or independent patient validation.

Reproduction, from `ai-service` with the existing optional `cancer-models` dependency group:

```powershell
python scripts/train-cancer-localizer.py --busi
python scripts/prepare-isic-localization.py
python scripts/train-cancer-localizer.py --dataset training-data/cancer-localization-isic2016/cohort.json
```

On this Windows machine, `powershell -File scripts/train-cancer-localizer.ps1 -Busi` from the project root uses the managed Python interpreter with the project packages. Use `-Dataset <cohort.json>` for other image types. An existing installed model is preserved: use `-Output <new-candidate-directory>` for further experiments. Public data, models, source/split audit records, actual training history and evaluation reports stay in the ignored `ai-service/training-data` and `ai-service/models` directories. Set `CANCER_LOCALIZATION_MODEL_DIR` to change the inference registry root.

A custom cohort JSON declares `schema_version: "humantwin-localizer-cohort-v1"`, one exact `modality`, `source_label`, HTTPS `source_url`, `license`, `input_description`, and `records`. Every record supplies relative `image` and `mask` paths, `split` (`train`, `validation`, `test`), a known duplicate `group_id`, and a pseudonymous `patient_id` or explicit `null` when unknown. Masks must be reviewed binary PNGs with exactly the image geometry: background 0, the declared target 1 or 255. Each partition needs at least ten distinct images and a positive reference mask; this software minimum is not a clinically justified sample size. Repeated patients, pixels or known groups across partitions, conflicting masks, EXIF misalignment and paths outside the cohort directory are rejected. Checkpoint and threshold selection use validation only; test images measure the selected model afterward. The development overlap check and ONNX parity check do not certify clinical accuracy.

Verification: Python `tests/test_cancer_localization.py`, Laravel `CancerLocalizationTest`, frontend `cancer-localization.test.ts`, and `node scripts/smoke-cancer-localization.mjs` from `frontend` with all services running and the BUSI model installed. The browser check uses an explicitly downloaded public validation image and a disposable local login; it is a functionality check, not a clinical evaluation.

**Clinical assistant (v2)** runs locally by default. Open `/#assistant` to select anatomy, answer an adaptive interview and review possible explanations with evidence from 64 approved NHS/NEI/NIDCR pages. Findings appear as illustrative 3D markers. Saving, patient memory and report extraction each need separate consent. [Optional AI](#online-and-offline-ai) helps identify symptoms in typed answers. English, Arabic and Sorani (RTL). The rules and translations are drafts and have not been clinically validated. Read [setup and architecture](docs/clinical-ai/README.md), the [capability report](docs/clinical-ai/CAPABILITY_REPORT.md) and the [synthetic evaluation](research/clinical-eval/REPORT.md).

**Expanded cancer care workspace:** open `/#cancer`. A prominent upload button, drag and drop, safe resizing for larger JPEG/PNG images, licensed oral examples and a fixed action bar make image review easier. The new logo and larger default text are shared across the workspace; A+ offers a larger type setting. Alongside the four working image models, a real local MiniLM encoder searches a shared library of 16 cancer topics and four source/help records. The care view turns reported context into a source-linked review checklist, not a diagnosis or prescription. Read [the clinical-source and implementation review](research/CANCER_CARE_REVIEW.md).

**Real local cancer AI:** open `/#cancer` or **Cancer research**. This computer now has four working learned classifiers: a seven-class dermoscopy EfficientNetV2-S (trained locally; replaced the earlier ViT on 2026-12-07), a benign/malignant/normal breast-ultrasound EfficientNetV2-S (trained locally; replaced the earlier ViT on 2026-12-07, with an image-type check that stops other kinds of image), a four-class lung-CT-slice EfficientNet-B0, and an oral-lesion ResNet18 actually trained locally from licensed public original photographs. The workflow is: choose an area on the body map, upload a matching image, review a report. Input checks reject images that do not fit the selected area (for example a colour photo sent to the CT model) and mark blurred, blank or unfamiliar images as inconclusive. The report shows the finding in plain language, temperature-calibrated confidence against a per-model threshold, a Grad-CAM heatmap, a suggested next step and the matching knowledge guide; it can be saved to History (encrypted, per account) or exported as a PDF. Heatmaps show model behaviour, not tumour boundaries. Held-out evaluation, calibration and model cards: [research/CANCER_EVALUATION.md](research/CANCER_EVALUATION.md). Symptoms/history are optional unverified reviewer notes and are not analyzed by the image classifier. Exports can link the matching coded twin subject and exclude image pixels.

**Research models, not clinically validated cancer diagnosis.** Local trained artifacts and public training data are ignored by Git; the reproducible installer/training scripts and source fingerprints are included in the source. Patient separation is unknown for these models and is represented as unknown, without invented validation claims. Ordinary phone skin photos, mammograms and MRI still need their own models; they remain unavailable. CT support is a single prepared 8-bit slice, not full-volume screening or staging. Inference requires sign-in plus explicit input/processing acknowledgements, does not save images or train on account data, and calls no external AI provider. See [model sources, measured oral evaluation and reproduction instructions](ai-service/README.md#cancer-research-models).

**Orthodontic screening annotations:** open `/#dental-cases` → **Orthodontic screening**. This new local research workflow covers all 41 supplied conditions with stable snake_case labels, four assessment states, standardized view/quality/bite records, manually established locations and separate clinician-entered dental classifications. It provides a reviewer-entered summary, a clearly separate synthetic demonstration, and a per-condition evaluation tool for actual imported held-out model outputs. No orthodontic condition classifier is bundled or trained; taxonomy definitions remain pending independent orthodontist review. Explicit local saves and optional reviewed photo bundles are separate from crown-outline training. See [the dental module review](DENTAL_MODULE_REVIEW.md).
**Local dental simulator:** open `/#dental-cases` and attach a photo. The before/mock-up panels use that photograph. Draw a rough crown outline and use **Refine selected outline locally**, then review it before moving the actual crown pixels. This runs OpenCV assisted segmentation on this computer with no external AI provider or API key. Full-photo **Detect teeth with local model** uses your separately trained local random forest. It remains disabled until reviewed training data and a model exist. Eight sourced care pathways explain methods, potential advantages, disadvantages and clinician checks. The visual result is a 2D educational mock-up, not a treatment prediction.

**Dental case room:** open `/#dental-cases`, or **Dental studio → Cases & practice**. Attach up to six local patient photos, label views and teeth, record findings, explore 26 source-linked orthodontic topics and take randomized student tests. The study coach searches the local reference library. External dental AI review is disabled. Ordinary case exports exclude images; a separate explicitly consented **Teach your local model** export includes the re-encoded photo and dentist-reviewed crown polygons. No upload or automatic training occurs. See [the dental module review](DENTAL_MODULE_REVIEW.md).

**Dental and orthodontic workspace:** open `/#dental` for a selectable 32-tooth atlas and tooth-specific pain intake, `/#orthodontics` for bracket and archwire visualization, or `/#dental-data` for research scans, X-rays and measurement charts. Dental pain and Braces & bite replace the Arms/Legs area launchers. Includes licensed public STL casts, a cephalogram with expert landmarks and historical growth measurements, plus local research-file imports. See [DENTAL_MODULE_REVIEW.md](DENTAL_MODULE_REVIEW.md) for sources, limits and verification.

**3D visual update:** Patient twin now displays the textured, rigged human with higher-resolution face and normal maps. The eye starts with a lifelike surface view using a licensed reference iris, shaped lids and clear cornea. Regional close-ups use bundled anatomical mesh geometry: BodyParts3D plus a Z-Anatomy chest organ-surface view, with a separate vessels-and-ribs view. Read [asset provenance and licenses](frontend/ASSET_ATTRIBUTIONS.md). These are reference representations, not a reconstruction of the study subject.

**Patient-specific research twin:** select **Patient twin** in the sidebar, or open `/#twin`. The new workspace updates an individual model from time-stamped observations, keeps corrections and source provenance, plots a personal reference, and provides an experimental statistical projection with retrospective comparison and JSON exports. Read [PATIENT_TWIN_RESEARCH.md](PATIENT_TWIN_RESEARCH.md) for the model, assumptions and local running instructions. Synthetic research inputs only; this is not a validated physiological or clinical twin.

Research review and reproducible evaluation: [research/README.md](research/README.md). Run `node research/run-eye-benchmark.mjs` from the project root to produce an offline interactive report, JSON traces and CSV for 90 synthetic eye scenarios in English, Iraqi Arabic and Sorani. The benchmark compares retained conversation context with explicit software ablations, preserves disagreements and records source fingerprints. Draft fixture agreement is not clinical accuracy; patient-specific updating and prediction remain future research work.

The detailed eye explorer is documented in [EYE_MODULE_REVIEW.md](EYE_MODULE_REVIEW.md). It includes an educational anatomy atlas, adaptive synthetic symptom interview, source-linked condition library and protected eye-record API. Clinical use remains disabled pending review. An optional native-free frontend build/preview is available through `npm run build:portable` and `npm run preview:eye` in `frontend/`.

Vue/Three.js human explorer with an authenticated Laravel API and private Python symptom-assistant service.

**Development prototype. Use synthetic symptom inputs.** The general symptom assistant offers limited rule-based intake if no model is configured. The original questionnaire remains under **Scripted demo**. The dental data viewer also supports licensed public and de-identified research references.

## Local setup

Requirements: Node.js 22.12+, PHP 8.4+ with SQLite/OpenSSL/mbstring/DOM/curl/ZIP, Composer, and [uv](https://docs.astral.sh/uv/) for Python 3.12. The Composer lock uses Symfony 8 and requires PHP 8.4+.

```powershell
powershell -File scripts/setup.ps1
```

The setup script installs dependencies, preserves existing environments, generates matching internal service secrets without printing them, and migrates SQLite. It does not configure or enable a paid AI provider. Use `-SkipInstall` for existing dependencies. Run these commands in three separate terminals, starting from the project root:

```powershell
# Terminal 1
cd ai-service
.venv/Scripts/python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8001 --no-access-log
# Terminal 2
cd backend
php artisan serve --host=127.0.0.1 --port=8000 --no-reload
# Terminal 3
cd frontend
npm run dev
```

### Windows Smart App Control

Smart App Control blocks unsigned programs. The `python.exe` that uv copies into `ai-service/.venv/Scripts` is unsigned, so Windows shows "Part of this app has been blocked" and the service cannot start. Fix it once by using the signed launcher from the python.org Python 3.12 install (`winget install Python.Python.3.12 --scope user`):

```powershell
$base = "$env:LOCALAPPDATA\Programs\Python\Python312"
Copy-Item "$base\Lib\venv\scripts\nt\python.exe","$base\Lib\venv\scripts\nt\pythonw.exe" ai-service\.venv\Scripts\ -Force
# then set "home = <that $base path>" in ai-service\.venv\pyvenv.cfg
```

The packages already in the environment keep working. The other `.exe` tools in `.venv\Scripts` (`uvicorn.exe`, `pytest.exe`) stay unsigned, so call them as `python -m uvicorn` and `python -m pytest`. Recreating the environment with uv brings back the unsigned launcher.

Open http://127.0.0.1:5173. Create an account using a test email and a password of at least 12 characters. Acknowledge processing, select a body area and describe a synthetic symptom. Correct answer edits an earlier answer and removes derived later answers. Changing region or side starts fresh intake. Start over clears the on-screen draft. Save with consent is optional. Assessments/History show only the authenticated owner's saved records; deletion removes the saved record and invalidates the draft token.

## Teach and train a local dental outline model inside the app

Open `/#dental-cases` and **Teach your local model** to train an account-specific outline model. A separate public-data tooth detector can provide initial drafts before you create a personal teaching set. Your personal model takes precedence; it is never shared with other accounts.

The public detector is trained locally with YOLO11n on the [DentalMate6v RGB tooth-box dataset](https://universe.roboflow.com/dentalmate6v/intraoral-tooth-numbering-fdi/dataset/1), attributed under CC BY 4.0, using a fingerprinted [public mirror](https://huggingface.co/datasets/Frallex/FDI_Intraoral). Its 34 numbering labels are collapsed to one visible-tooth class. The pinned export has 2,541 training images (including supplied augmentations), 246 validation images and 120 test images. Patient identities, patient separation and independent annotation quality are unverified. This is experimental tooth localization, not a trained orthodontic-condition classifier. YOLO software/base weights use AGPL-3.0; preserve the applicable notices when distributing them.

To reproduce this training from `ai-service`, run `uv sync --group dental-training`, then `uv run --group dental-training python scripts/train-dental-public.py --download --epochs 30`. The optional group uses CUDA 12.8 PyTorch on Windows; ordinary inference needs only the existing OpenCV runtime. The script checks the dataset and official base-checkpoint SHA-256, checks exact/source-image overlap across the published splits, trains, evaluates boxes on the test split, and exports a single-class ONNX model. It does not use any app account photos. The completed model and actual run report are local ignored files at `ai-service/models/dental-public/detector.onnx` and `report.json`; trained weights/data are not bundled in Git. Set `DENTAL_PUBLIC_MODEL_DIR` to change this model directory. Missing or corrupted artifacts keep detection unavailable.

Inference runs offline in OpenCV: candidate tooth boxes seed per-image GrabCut boundaries. Those boundaries have **no supervised crown-mask validation** and need manual correction. The app does not present box scores as mask Dice or medical accuracy. Uploaded inference photos are not saved or used to update the detector. The shared baseline is separate from all account teaching data and models.

On Windows with the training dependencies already installed, `powershell -File scripts/train-dental-public.ps1 -Epochs 30 -Download` uses the managed Python interpreter with the project packages. This also supports machines whose application-control policy prevents starting the copied virtual-environment interpreter. Recent epoch progress appears through **Check local model**; detection remains disabled until the completed ONNX model and report are available. For a real-model browser integration check after training, run `node scripts/smoke-dental-public.mjs` from `frontend` while all services are running. It uses the downloaded public validation photo and creates a disposable test login, without saving the image to a teaching set.

1. Attach a permitted RGB dental photograph, outline every visible crown and have a dentist correct/review each boundary. Local refinement can help fit a rough boundary.
2. Sign in, enter coded subject/reviewer IDs and choose Training, Validation or Test. Keep all photographs and visits of one patient in the same partition.
3. Confirm complete annotation and explicit local photo-storage permission, then click **Save reviewed example locally**. A correction saved for the same re-encoded photo replaces its prior annotation.
4. Save examples from at least two training subjects and a different validation subject. This minimum exercises the software; it cannot establish medical accuracy. Reserve additional independent patients for testing.
5. Confirm training and click **Train local model**. The app shows checking, learning, validation and saving stages, then activates the account's model for draft detection. No terminal or API key is needed.

The teaching set remains available after reload, even with no photo attached. Its list supports removal. Removing or changing an example invalidates the account's saved model versions; retrain using the remaining/current examples. Changes during training discard that run's result. Training continues when the browser panel closes, but a service restart does not resume an interrupted run. Run one Python service process for this local background-job implementation.

Explicitly saved photos and labels persist in an account-scoped SQLite file under the ignored `ai-service/training-data/app` directory. They are local private files, not encrypted cloud storage. Set `DENTAL_LEARNING_DIR` on the private Python service to change this root. Laravel derives a scoped owner token from the authenticated account; browser-supplied owner IDs/paths are ignored. Account emails and raw user IDs are not forwarded to Python. Job/status responses contain only metadata and aggregate metrics, never image bytes. Inference does not save photos or update weights. Dataset examples and models are excluded from Git.

The CPU OpenCV random forest learns background, crown interiors and edges from colour/texture features. It checks subject separation, exact/near duplicates, photo fingerprints and polygon overlap; fits only training examples; and reports foreground Dice on separate validation/optional test images. This does not establish per-crown mask quality, diagnostic accuracy or treatment feasibility. It can miss or merge teeth, include non-tooth areas and cannot verify image type. Use ordinary dental RGB photos, correct every outline and assign its arch manually.

**Optional offline export:** the separate JSON export still includes an explicitly consented photo and reviewed polygons. For standalone research, `scripts/train-dental-local.ps1` and `ai-service/scripts/train-dental-local.py` remain available. Their operator model directory (`DENTAL_LOCAL_MODEL_DIR`, default `models/dental-local`) is separate from app accounts' teaching sets/models; the in-app button manages the account-specific model automatically.

## Online and offline AI

The general symptom assistant and clinical interview can each use `auto`, `local`, `openai` or `disabled`. These settings do not change dental tools, image models, the simulator or agent planning. To use automatic switching, install Ollama on the Python service computer and download the model once with `ollama pull qwen3:8b`. Check `ollama list` before downloading. Set these values only in **`ai-service/.env`** and restart the Python service.

```dotenv
AI_PROVIDER=auto
CLINICAL_LM_PROVIDER=auto
LOCAL_LLM_MODEL=qwen3:8b
LOCAL_LLM_URL=http://127.0.0.1:11434
LOCAL_LLM_CONTEXT=8192
AI_TIMEOUT_SECONDS=45
AUTO_ONLINE_TIMEOUT_SECONDS=7
OPENAI_API_KEY=
OPENAI_MODEL=
ALLOW_EXTERNAL_AI=false
```

**Enable online AI** by providing an OpenAI API key, setting `OPENAI_MODEL` to a model available to your account that supports structured outputs, and setting `ALLOW_EXTERNAL_AI=true` after reviewing the provider's data processing terms. Restart Python and reload the app. Keep keys out of Vue and `VITE_` variables. Keep Python `SERVICE_KEY` equal to Laravel `AI_SERVICE_KEY`. These internal credentials are separate from the OpenAI key.

Auto mode tries OpenAI on each eligible request. If the request times out, the connection fails or verification fails, it tries Ollama within the same deadline. The next request tries OpenAI again. Missing online settings leave the downloaded model available. Without either model, built-in intake rules remain available. Offline operation requires the web app, Laravel, Python and Ollama running locally or on a reachable network. The general assistant uses bundled NHS references if live retrieval fails.

The status shows which provider answered. An online attempt may have sent text even if Ollama supplied the result. After acknowledgement, a later online request can include earlier answers from the same interview. Clinical extraction sends active free-text answers and symptom identifiers, excluding saved patient context and document files. In auto mode it uses `OPENAI_MODEL` unless `CLINICAL_LM_MODEL` overrides it. A `humantwin-extract` tag selects a dedicated local extractor. Explicit clinical `openai` mode requires `CLINICAL_LM_MODEL`. The OpenAI adapters use the official SDK with [structured outputs](https://developers.openai.com/api/docs/guides/structured-outputs) and `store=False`.

## Architecture and privacy

```text
Vue chatbot -> Laravel /api -> private Python /v1/assess -> validated structured assessment
frontend/     dashboard, real rigged human, AI chat, explicit scripted demo
backend/      Laravel 13, Sanctum cookie auth/CSRF, owner-scoped encrypted records
ai-service/   FastAPI, Pydantic, independent triage rules, NHS retrieval, official SDK adapter
contracts/    shared assessment JSON Schema independently checked by Laravel
```

The full-stack repository is [mw31123039-ctrl/inetlligent-digital-twin](https://github.com/mw31123039-ctrl/inetlligent-digital-twin), including `frontend/`, `backend/`, `ai-service/`, `contracts/` and setup/review files. The root `.gitignore` excludes local credentials, databases, dependencies and generated archives.

The general symptom pipeline keeps drafts out of the Python database; explicitly saved dental teaching examples use the separate local SQLite store described above. Laravel passes no account email/name to Python or the provider. Draft health content stays in browser memory and an authenticated encrypted client-held token. Before save consent, Laravel stores only random session ID, owner ID, revision and expiry in `conversation_sessions`, without symptoms/body region. Tokens are owner-bound, expire after one hour, reject stale revisions, and are revoked by deletion. A lost network reply can leave a stale token; the UI asks for a new assessment rather than replaying an answer.

Saving requires consent and policy version `health-storage-v1`. Only then is a Laravel encrypted-array payload stored in `health_assessments`. Account email/password hashes, auth sessions and rate-limit metadata are separate. No active transcript/result is written to browser storage. Only the chat-mode preference is in sessionStorage; explicitly consented scripted-demo saves remain browser-local. Saved snapshots are read-only; start a new conversation for further answers.

Application deletion removes primary records and clears the current screen; it does not promise deletion from external-provider retention, backups or user exports. `store=False` is not a zero-retention guarantee. Review provider processing terms before external AI is enabled. Laravel reports API exception class only, without request/SQL/upstream content; Python HTTP/provider debug and access logs are suppressed. Infrastructure logging/APM still needs review.

The Vite development proxy forwards `/api` and `/sanctum` to Laravel. Production needs HTTPS, secure cookies, the correct Sanctum first-party domains, an equivalent reverse proxy, and private access to Python. Run Laravel's scheduler (`schedule:run`) to prune expired non-health session metadata hourly.

## Safety and evidence

- `ai-service/app/rules/triage.v1.json` contains **draft, unvalidated English rules**, separately versioned and linked to NHS references. Screening runs throughout the conversation before retrieval/model calls. Urgent matches stop normal questions and return immediate guidance. Corrections cannot silently downgrade previously raised urgent guidance.
- Facts require exact user-message quotes. AI explanations are constrained to current-region allowlisted NHS pages actually retrieved, with verified excerpts and a reported-symptom overlap check. These checks establish provenance, **not clinical entailment or validation**. Retrieval failure is explicit; no sources are invented. Urgent guidance bypasses retrieval so it is not delayed.
- The model selects relevant question fields and uncertain explanation candidates. It cannot inject unrestricted diagnostic prose, personal probability percentages, prescriptions or dosages. The app formats conservative uncertainty and next actions. Reported diagnoses remain user-reported facts.
- Pydantic validates decisions and results; Laravel validates the final result against the shared schema. Provider refusal, timeout, malformed data, source failure and missing credentials lead to honest limited-intake/unavailable states.

Read [CLINICAL_REVIEW.md](CLINICAL_REVIEW.md) before considering real patient use.

## Tests

```powershell
cd ai-service
.venv/Scripts/python.exe -m pytest -q
cd ../backend
php artisan test --compact
cd ../frontend
npm run build
npm test
npm run test:e2e
```

Install Chromium with `npx playwright install chromium` if needed. Full-stack browser tests require all three services and run only with AI disabled; no paid calls occur. Unit tests use test-only provider/source doubles. Tests cover context, follow-ups, corrections, urgency, insufficient information, unsupported explanations, malformed outputs, failures, consent, encryption, deletion, isolation and the existing body viewer. Passing software tests does not establish clinical performance.

Human model/license: [asset attribution](frontend/ASSET_ATTRIBUTIONS.md). All required reference models and textures are bundled. Existing zip/tar deployment archives remain older frontend snapshots, not updated releases.

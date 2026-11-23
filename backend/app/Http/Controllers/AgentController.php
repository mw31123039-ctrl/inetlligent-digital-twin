<?php

namespace App\Http\Controllers;

use App\Models\AgentRun;
use App\Services\AgentService;
use App\Services\AgentSessionTokens;
use App\Services\AuditLog;
use App\Services\ClinicalAiService;
use App\Services\PatientMemory;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Symfony\Component\HttpFoundation\StreamedResponse;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;
use Throwable;

/**
 * HumanTwin agent sessions: a goal (optionally with a body area, one JPEG and consented context) is handed
 * to the private agent runtime, and only a validated, source-linked run is returned. Drafts live in an
 * encrypted client token; an image is forwarded in memory for one run and never kept anywhere.
 */
class AgentController extends Controller
{
    public const CONSENT_VERSION = 'agent-run-storage-v1';

    private const LOCALES = ['en', 'ar', 'ckb'];

    private const SIDES = ['left', 'right', 'both', 'midline', 'unknown'];

    private const CONSENTS = ['image_processing', 'research_use', 'use_memory', 'use_twin', 'external_ai'];

    private const URGENCY_ORDER = ['not_established', 'routine', 'soon', 'same_day', 'emergency'];

    private const MAX_TURNS = 40;

    private const MAX_TOKEN = 450000;

    public function __construct(private AgentService $agents, private AgentSessionTokens $tokens, private ClinicalAiService $clinical, private PatientMemory $memory, private AuditLog $audit) {}

    public function status(): array
    {
        return [...$this->agents->status(), 'clinical_review_required' => true];
    }

    public function catalog(): array
    {
        return $this->agents->catalog();
    }

    public function store(Request $request): JsonResponse
    {
        $data = $request->validate([
            'locale' => ['required', Rule::in(self::LOCALES)],
            'processing_acknowledged' => 'required|accepted',
        ]);
        $userId = $request->user()->id;
        $state = [
            'kind' => AgentSessionTokens::KIND, 'id' => (string) Str::uuid(), 'user_id' => $userId, 'revision' => 0, 'locale' => $data['locale'],
            'turns' => [], 'prior_urgency' => null, 'run' => null,
        ];
        DB::table('agent_sessions')->insert(['id' => $state['id'], 'user_id' => $userId, 'revision' => 0, 'expires_at' => now()->addMinutes(config('ai.conversation_minutes'))]);
        $this->audit->record('agent.session_started', $userId, $userId, 'agent_session', $state['id']);

        return response()->json($this->envelope($state), 201);
    }

    public function run(Request $request, string $id): JsonResponse|StreamedResponse
    {
        $data = $request->validate([
            'token' => 'required|string|max:450000',
            'goal' => 'required|string|min:1|max:2000',
            'anatomy' => 'sometimes|nullable|array',
            'anatomy.id' => ['required_with:anatomy', 'string', Rule::in($this->clinical->anatomyIds())],
            'anatomy.side' => ['sometimes', 'nullable', Rule::in(self::SIDES)],
            'image_data_url' => ['sometimes', 'nullable', 'string', 'max:1500000', 'regex:/\Adata:image\/jpeg;base64,[A-Za-z0-9+\/=]+\z/'],
            'confirmed_modality' => ['sometimes', 'nullable', 'string', 'min:2', 'max:40', 'regex:/\A[a-z0-9_\-]+\z/'],
            'consents' => 'sometimes|nullable|array',
            'consents.image_processing' => 'sometimes|boolean',
            'consents.research_use' => 'sometimes|boolean',
            'consents.use_memory' => 'sometimes|boolean',
            'consents.use_twin' => 'sometimes|boolean',
            'consents.external_ai' => 'sometimes|boolean',
            'twin_context' => 'sometimes|nullable|array',
            'twin_context.subject_id' => ['required_with:twin_context', 'string', 'max:80', 'regex:/\A[A-Za-z0-9_.\-]+\z/'],
            'twin_context.synthetic' => 'sometimes|boolean',
            'twin_context.observations' => 'sometimes|array|list|max:120',
            'twin_context.observations.*' => 'array',
            'twin_context.observations.*.metric' => ['required', 'string', 'max:60', 'regex:/\A[a-z0-9_.\-]+\z/'],
            'twin_context.observations.*.label' => 'required|string|max:120',
            'twin_context.observations.*.value' => 'required|numeric|between:-1000000000,1000000000',
            'twin_context.observations.*.unit' => 'nullable|string|max:24',
            'twin_context.observations.*.observed_at' => 'required|string|min:4|max:40',
            'brain' => ['sometimes', 'nullable', Rule::in(['local', 'claude'])],
            'question_id' => 'sometimes|nullable|string|max:120',
            'answer_codes' => 'sometimes|nullable|array|max:20',
            'answer_codes.*' => ['string', 'max:80', 'regex:/\A[A-Za-z0-9_.:\-]{1,80}\z/'],
            'locale' => ['sometimes', Rule::in(self::LOCALES)],
        ]);
        if (isset($data['image_data_url'])) {
            $raw = base64_decode(substr($data['image_data_url'], strlen('data:image/jpeg;base64,')), true);
            abort_if($raw === false || strlen($raw) < 100 || ! str_starts_with($raw, "\xff\xd8\xff") || ! str_ends_with($raw, "\xff\xd9"), 422, 'Use a prepared JPEG image.');
        }
        $state = $this->tokens->decode($data['token'], $request->user()->id, $id);
        if (isset($data['locale'])) {
            $state['locale'] = $data['locale'];
        }
        // Each run adds the user's turn and the assistant's reply; the cap is checked before any processing.
        abort_if(count($state['turns']) + 2 > self::MAX_TURNS, 422, 'This session has reached its limit. Save it or start a new session.');
        $turn = ['role' => 'user', 'text' => trim($data['goal']), 'question_id' => $data['question_id'] ?? null, 'answer_codes' => array_values(array_unique($data['answer_codes'] ?? []))];
        $payload = $this->payload($state, $data, $turn['text']);

        if (str_contains((string) $request->header('Accept'), 'application/x-ndjson')) {
            return response()->stream(function () use ($state, $turn, $payload) {
                $emit = function (array $event): void {
                    echo json_encode($event, JSON_UNESCAPED_UNICODE)."\n";
                    if (ob_get_level() > 0) {
                        ob_flush();
                    }
                    flush();
                };
                $emit(['type' => 'stage', 'stage' => 'received']);
                try {
                    $run = $this->agents->streamRun($payload, fn (array $event) => $emit(['type' => 'event', 'event' => $event]));
                    $emit(['type' => 'final', 'envelope' => $this->complete($state, $turn, $run)]);
                } catch (HttpExceptionInterface $exception) {
                    $emit(['type' => 'error', 'status' => $exception->getStatusCode(), 'message' => $exception->getMessage()]);
                } catch (Throwable $exception) {
                    // The stream has started, so the failure is reported in-band; only its type is logged.
                    Log::error('API operation failed', ['type' => $exception::class]);
                    $emit(['type' => 'error', 'status' => 503, 'message' => 'The service could not complete this request. Please retry.']);
                }
            }, 200, ['Content-Type' => 'application/x-ndjson; charset=utf-8', 'X-Accel-Buffering' => 'no', 'Cache-Control' => 'no-store, private']);
        }

        return response()->json($this->complete($state, $turn, $this->agents->run($payload)));
    }

    public function save(Request $request, string $id): JsonResponse
    {
        $data = $request->validate([
            'token' => 'required|string|max:450000',
            'consent' => 'required|accepted',
            'consent_version' => ['required', Rule::in([self::CONSENT_VERSION])],
        ]);
        $userId = $request->user()->id;
        $state = $this->tokens->decode($data['token'], $userId, $id);
        abort_unless(is_array($state['run']), 422, 'Complete at least one run before saving.');
        // The stored copy comes from the server-issued token: a validated run and its turns, never an image.
        $record = AgentRun::updateOrCreate(['id' => $id, 'user_id' => $userId], [
            'payload' => ['turns' => $this->turns($state['turns']), 'run' => $state['run'], 'locale' => $state['locale']],
            'consent_version' => $data['consent_version'],
            'consented_at' => now(),
        ]);
        $this->audit->record('agent.run_saved', $userId, $userId, 'agent_run', $record->id, ['status' => $state['run']['status']]);

        return response()->json(['id' => $record->id, 'saved' => true, 'created_at' => $record->created_at->toIso8601String()]);
    }

    public function destroy(Request $request, string $id): Response
    {
        $userId = $request->user()->id;
        $deleted = DB::table('agent_sessions')->where('id', $id)->where('user_id', $userId)->delete();
        abort_unless($deleted === 1, 404);
        $this->audit->record('agent.session_deleted', $userId, $userId, 'agent_session', $id);

        return response()->noContent();
    }

    public function index(Request $request): JsonResponse
    {
        $records = AgentRun::where('user_id', $request->user()->id)->latest()->limit(100)->get();

        return response()->json(['runs' => $records->map(fn (AgentRun $record) => $this->summary($record))->values()]);
    }

    public function show(Request $request, string $id): JsonResponse
    {
        $record = AgentRun::where('user_id', $request->user()->id)->findOrFail($id);
        $this->audit->record('agent.run_viewed', $record->user_id, $request->user()->id, 'agent_run', $record->id);

        return response()->json(['id' => $record->id, 'created_at' => $record->created_at->toIso8601String(), 'locale' => $record->payload['locale'],
            'turns' => $record->payload['turns'], 'run' => $this->presentable($record->payload['run'])]);
    }

    public function destroyRun(Request $request, string $id): Response
    {
        $record = AgentRun::where('user_id', $request->user()->id)->findOrFail($id);
        $record->delete();
        $this->audit->record('agent.run_deleted', $request->user()->id, $request->user()->id, 'agent_run', $id);

        return response()->noContent();
    }

    /**
     * The request sent to the agent runtime. Consented context is attached only for the scopes the user
     * granted for this run, and an external planner is requested only with external-AI consent.
     *
     * @param  array<string, mixed>  $state
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    private function payload(array $state, array $data, string $goal): array
    {
        $consents = ['processing' => true];
        foreach (self::CONSENTS as $scope) {
            $consents[$scope] = (bool) ($data['consents'][$scope] ?? false);
        }
        $consents['use_memory'] = $consents['use_memory'] && $this->memory->consent($state['user_id']) !== null;
        $twin = $data['twin_context'] ?? null;

        return [
            'run_id' => (string) Str::uuid(),
            'locale' => $state['locale'],
            'goal' => $goal,
            'history' => $state['turns'],
            'anatomy' => isset($data['anatomy']['id']) ? ['id' => $data['anatomy']['id'], 'side' => $data['anatomy']['side'] ?? 'unknown'] : null,
            'image' => isset($data['image_data_url']) ? ['image_data_url' => $data['image_data_url'], 'confirmed_modality' => $data['confirmed_modality'] ?? null] : null,
            'consents' => $consents,
            'patient_context' => $consents['use_memory'] ? $this->memory->context($state['user_id']) : [],
            'twin_context' => $consents['use_twin'] && isset($twin['subject_id']) ? [
                'subject_id' => $twin['subject_id'],
                'synthetic' => (bool) ($twin['synthetic'] ?? true),
                'observations' => array_map(fn (array $item) => [
                    'metric' => $item['metric'], 'label' => $item['label'], 'value' => (float) $item['value'],
                    'unit' => (string) ($item['unit'] ?? ''), 'observed_at' => $item['observed_at'],
                ], array_values($twin['observations'] ?? [])),
            ] : null,
            'prior_urgency' => $state['prior_urgency'],
            'brain' => ($data['brain'] ?? 'local') === 'claude' && $consents['external_ai'] ? 'claude' : 'local',
        ];
    }

    /**
     * Accept a validated run into the session: record both turns, carry urgency forward and advance the revision.
     *
     * @param  array<string, mixed>  $state
     * @param  array{role: string, text: string, question_id: string|null, answer_codes: array<int, string>}  $turn
     * @param  array<string, mixed>  $run
     * @return array<string, mixed>
     */
    private function complete(array $state, array $turn, array $run): array
    {
        $state['turns'][] = $turn;
        // A pending interview question travels with the assistant turn so the interview engine knows what was asked.
        // Other question kinds (image kind, body area) are not interview questions and are not recorded as such.
        $question = collect($run['questions'] ?? [])->firstWhere('kind', 'clinical');
        $reply = trim($run['reply']) !== '' ? trim($run['reply']) : trim($run['questions'][0]['text'] ?? '');
        if ($reply !== '') {
            $state['turns'][] = ['role' => 'assistant', 'text' => mb_substr($reply, 0, 2000), 'question_id' => $question['id'] ?? null, 'answer_codes' => []];
        }
        $state['prior_urgency'] = $this->carriedUrgency($state['prior_urgency'], $run['urgency']);
        $state['run'] = $run;
        $state['revision']++;
        $envelope = $this->envelope($state);
        abort_if(strlen($envelope['token']) > self::MAX_TOKEN, 422, 'This session reached its safe size limit. Save it or start a new session.');
        abort_unless($this->tokens->advance($state['id'], $state['user_id'], $state['revision'] - 1), 409, 'Another reply changed this session. Reload or start a new session.');
        $this->audit->record('agent.run_completed', $state['user_id'], $state['user_id'], 'agent_session', $state['id'], [
            'status' => $run['status'], 'brain' => $run['brain']['kind'], 'agents_used' => implode(',', $run['agents_used'] ?? []), 'tool_calls' => $run['usage']['tool_calls'],
        ]);

        return $envelope;
    }

    /**
     * Urgency carried into the next run. An earlier, higher level is kept even if a later result reports less.
     *
     * @param  array{level: string, rule_ids: array<int, string>}|null  $prior
     * @param  array<string, mixed>  $urgency
     * @return array{level: string, rule_ids: array<int, string>}
     */
    private function carriedUrgency(?array $prior, array $urgency): array
    {
        $current = ['level' => $urgency['level'], 'rule_ids' => array_slice(array_values($urgency['rule_ids'] ?? []), 0, 40)];
        $rank = fn (string $level): int => (int) array_search($level, self::URGENCY_ORDER, true);

        return $prior !== null && $rank($prior['level']) > $rank($current['level']) ? $prior : $current;
    }

    /**
     * @param  array<string, mixed>  $state
     * @return array{id: string, revision: int, token: string, locale: string, turns: array<int, array{role: string, text: string}>, run: array<string, mixed>|null}
     */
    private function envelope(array $state): array
    {
        return ['id' => $state['id'], 'revision' => $state['revision'], 'token' => $this->tokens->encode($state), 'locale' => $state['locale'],
            'turns' => $this->turns($state['turns']), 'run' => $state['run'] === null ? null : $this->presentable($state['run'])];
    }

    /**
     * @param  array<int, array<string, mixed>>  $turns
     * @return array<int, array{role: string, text: string}>
     */
    private function turns(array $turns): array
    {
        return array_map(fn (array $turn) => ['role' => $turn['role'], 'text' => $turn['text']], $turns);
    }

    /**
     * Decoding a run into PHP arrays loses the difference between an empty JSON object and an empty list;
     * the contract's free-form maps are restored as objects before a run is returned.
     *
     * @param  array<string, mixed>  $run
     * @return array<string, mixed>
     */
    private function presentable(array $run): array
    {
        $run['versions'] = (object) ($run['versions'] ?? []);
        foreach ($run['findings'] ?? [] as $index => $finding) {
            $run['findings'][$index]['data'] = (object) ($finding['data'] ?? []);
        }

        return $run;
    }

    /**
     * @return array{id: string, created_at: string, headline: string, status: string, urgency_level: string, agents_used: array<int, string>}
     */
    private function summary(AgentRun $record): array
    {
        $run = $record->payload['run'];

        return ['id' => $record->id, 'created_at' => $record->created_at->toIso8601String(), 'headline' => $run['brief']['headline'],
            'status' => $run['status'], 'urgency_level' => $run['urgency']['level'], 'agents_used' => array_values($run['agents_used'] ?? [])];
    }
}

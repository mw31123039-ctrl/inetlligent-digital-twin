<?php

namespace Tests\Feature;

use App\Models\AgentRun;
use App\Models\User;
use App\Services\AgentSessionTokens;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request as ClientRequest;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use Opis\JsonSchema\Validator;
use Tests\TestCase;

class AgentsTest extends TestCase
{
    use RefreshDatabase;

    private const REPLY = 'SYNTHETIC reply: a source-linked brief is ready.';

    /** @var array<int, array<string, mixed>> */
    private array $sent = [];

    /** @var (callable(array<string, mixed>, ClientRequest): array<string, mixed>)|null */
    private $mutate = null;

    /** @var array<int, array<string, mixed>>|null lines that replace the default stream (events, then the result) */
    private ?array $streamLines = null;

    /** @var array<string, mixed> */
    private array $catalogChanges = [];

    private bool $online = true;

    private int $runtimeStatus = 200;

    private int $offContract = 0;

    protected function assertPostConditions(): void
    {
        $this->assertSame(0, $this->offContract, 'every request forwarded to the runtime matches the shared request contract');
    }

    protected function setUp(): void
    {
        parent::setUp();
        $this->withHeaders(['Origin' => 'http://127.0.0.1:5173']);
        Http::preventStrayRequests();
        Http::fake(function (ClientRequest $request) {
            $path = parse_url($request->url(), PHP_URL_PATH);
            if ($path === '/health') {
                return $this->online ? Http::response(['available' => true, 'agents' => true]) : Http::response([], 503);
            }
            if ($path === '/v1/agents/catalog') {
                return Http::response([...$this->catalogFixture(), ...$this->catalogChanges]);
            }
            $this->sent[] = $request->data();
            $contract = json_decode(file_get_contents(base_path('../contracts/agents/agent-run-request.schema.json')));
            $this->offContract += (new Validator)->validate(json_decode($request->body()), $contract)->isValid() ? 0 : 1;
            if ($this->runtimeStatus !== 200) {
                return Http::response(['detail' => 'UPSTREAM detail that must not be relayed'], $this->runtimeStatus);
            }
            $result = $this->runResult($request->data());
            $result = $this->mutate ? ($this->mutate)($result, $request) : $result;
            if ($path === '/v1/agents/run/stream') {
                $lines = $this->streamLines ?? [...$this->events(), ['type' => 'result', 'run' => $result]];

                return Http::response(implode("\n", array_map(fn (array $line) => json_encode($line), $lines))."\n", 200, ['Content-Type' => 'application/x-ndjson']);
            }

            return Http::response($result);
        });
    }

    /**
     * @return array<string, mixed>
     */
    private function catalogFixture(): array
    {
        return ['schema_version' => 'humantwin-agent-catalog-v1', 'version' => 'humantwin-agents-2026-11-23',
            'agents' => [['id' => 'safety', 'name' => 'Safety', 'role' => 'Red-flag screening', 'description' => 'Always runs first.', 'tools' => ['safety_screen'], 'always_on' => true]],
            'tools' => [['name' => 'safety_screen', 'agent' => 'safety', 'title' => 'Urgency screening', 'description' => 'Screens for red flags.',
                'consents' => ['processing'], 'available' => true, 'unavailable_reason' => null, 'external' => false]],
            'brains' => [
                ['kind' => 'local', 'label' => 'Local planner', 'available' => true, 'reason' => null, 'external' => false, 'model' => null],
                ['kind' => 'claude', 'label' => 'External planner', 'available' => false, 'reason' => 'External AI is disabled on this server.', 'external' => true, 'model' => null],
            ],
            'consents' => [['scope' => 'processing', 'label' => 'Process this request', 'description' => 'Required for every run.', 'required' => true]],
            'limits' => ['max_steps' => 6, 'max_tool_calls' => 10, 'run_timeout_seconds' => 75.0],
            'clinical_review_required' => true];
    }

    /**
     * A schema-valid AgentRunResult bound to the request that asked for it. All text is synthetic.
     *
     * @param  array<string, mixed>  $request
     * @return array<string, mixed>
     */
    private function runResult(array $request): array
    {
        return ['schema_version' => 'humantwin-agent-run-v1', 'run_id' => $request['run_id'], 'locale' => $request['locale'], 'direction' => 'ltr',
            'status' => 'completed', 'reply' => self::REPLY,
            'urgency' => ['level' => 'routine', 'action' => 'SYNTHETIC routine advice.', 'reasons' => [], 'rule_ids' => [], 'screened' => true, 'persisted_from_prior' => false],
            'plan' => [['id' => 'step-1', 'agent' => 'safety', 'tool' => 'safety_screen', 'intent' => 'Screen for red flags first', 'status' => 'done']],
            'trace' => [['seq' => 0, 'agent' => 'safety', 'kind' => 'tool', 'tool' => 'safety_screen', 'status' => 'ok', 'label' => 'Screening finished', 'duration_ms' => 3.5]],
            'findings' => [['id' => 'finding-1', 'agent' => 'evidence', 'tool' => 'evidence_search', 'kind' => 'evidence', 'title' => 'SYNTHETIC finding',
                'detail' => 'SYNTHETIC detail for software testing.', 'basis' => 'approved_source', 'citation_ids' => ['citation-1'], 'caveats' => [], 'data' => (object) []]],
            'citations' => [['id' => 'citation-1', 'title' => 'SYNTHETIC source title', 'publisher' => 'NHS', 'url' => 'https://www.nhs.uk/conditions/red-eye/',
                'quote' => 'SYNTHETIC quote for software testing.', 'source_id' => 'synthetic-source', 'review_overdue' => false]],
            'questions' => [], 'consent_requests' => [],
            'brief' => ['headline' => 'SYNTHETIC headline', 'summary_points' => ['SYNTHETIC point'], 'next_steps' => [], 'not_determined' => ['Cancer stage: not determined'], 'disclaimers' => []],
            'guard' => ['claims_blocked' => 0, 'findings_dropped' => 0, 'injection_flags' => 0, 'notes' => []],
            'brain' => ['kind' => 'local', 'model' => null, 'external_requests' => false, 'fell_back_to_local' => false, 'reason' => null],
            'usage' => ['tool_calls' => 2, 'model_calls' => 0, 'input_tokens' => 0, 'output_tokens' => 0, 'duration_ms' => 12.5],
            'agents_used' => ['orchestrator', 'safety', 'evidence', 'critic', 'reporter'],
            'versions' => ['agents' => 'humantwin-agents-2026-11-23'],
            'clinical_review_required' => true, 'disclaimer' => 'SYNTHETIC: this is not a diagnosis.'];
    }

    /**
     * @return array<int, array<string, mixed>>
     */
    private function events(): array
    {
        return [
            ['type' => 'event', 'seq' => 0, 'kind' => 'run_started', 'agent' => 'orchestrator', 'tool' => null, 'status' => null, 'ms' => null],
            ['type' => 'event', 'seq' => 1, 'kind' => 'tool_started', 'agent' => 'safety', 'tool' => 'safety_screen', 'status' => null, 'ms' => null],
            ['type' => 'event', 'seq' => 2, 'kind' => 'tool_finished', 'agent' => 'safety', 'tool' => 'safety_screen', 'status' => 'ok', 'ms' => 4.2],
        ];
    }

    private function image(): string
    {
        return 'data:image/jpeg;base64,'.base64_encode("\xff\xd8\xff".str_repeat('7', 400)."\xff\xd9");
    }

    /**
     * @return array<string, mixed>
     */
    private function begin(User $user, string $locale = 'en'): array
    {
        return $this->actingAs($user)->postJson('/api/agents/sessions', ['locale' => $locale, 'processing_acknowledged' => true])->assertCreated()->json();
    }

    /**
     * @param  array<string, mixed>  $session
     * @param  array<string, mixed>  $extra
     */
    private function ask(array $session, string $goal, array $extra = []): TestResponse
    {
        return $this->postJson('/api/agents/sessions/'.$session['id'].'/runs', ['token' => $session['token'], 'goal' => $goal, ...$extra]);
    }

    /**
     * @param  array<string, mixed>  $session
     * @return array<int, array<string, mixed>>
     */
    private function stream(array $session, string $goal): array
    {
        $response = $this->withHeaders(['Accept' => 'application/x-ndjson'])->post('/api/agents/sessions/'.$session['id'].'/runs', ['token' => $session['token'], 'goal' => $goal]);
        $response->assertOk();

        return array_values(array_map(fn ($line) => json_decode($line, true), array_filter(explode("\n", $response->streamedContent()))));
    }

    public function test_status_and_catalog_are_public_and_never_invent_availability(): void
    {
        $this->getJson('/api/agents/status')->assertOk()->assertJsonPath('available', true)->assertJsonPath('clinical_review_required', true)
            ->assertJsonPath('brains.0.kind', 'local')->assertJsonPath('brains.1.available', false);
        $this->getJson('/api/agents/catalog')->assertOk()->assertJsonPath('schema_version', 'humantwin-agent-catalog-v1')->assertJsonPath('tools.0.name', 'safety_screen');

        $this->online = false;
        $this->getJson('/api/agents/status')->assertOk()->assertExactJson(['available' => false, 'brains' => [], 'clinical_review_required' => true]);

        $this->online = true;
        Cache::forget('agent-catalog');
        $this->catalogChanges = ['brains' => [['kind' => 'remote', 'label' => 'Unknown planner', 'available' => true, 'external' => true]]];
        $this->getJson('/api/agents/catalog')->assertStatus(502)->assertJsonMissingPath('brains');
        $this->getJson('/api/agents/status')->assertOk()->assertJsonPath('available', false)->assertJsonPath('brains', []);
    }

    public function test_authentication_and_the_processing_acknowledgement_are_required(): void
    {
        $id = (string) Str::uuid();
        $this->postJson('/api/agents/sessions', ['locale' => 'en', 'processing_acknowledged' => true])->assertUnauthorized();
        $this->postJson("/api/agents/sessions/{$id}/runs", ['token' => 'x', 'goal' => 'hello'])->assertUnauthorized();
        $this->postJson("/api/agents/sessions/{$id}/save", [])->assertUnauthorized();
        $this->deleteJson("/api/agents/sessions/{$id}")->assertUnauthorized();
        $this->getJson('/api/agents/runs')->assertUnauthorized();
        $this->getJson("/api/agents/runs/{$id}")->assertUnauthorized();
        $this->deleteJson("/api/agents/runs/{$id}")->assertUnauthorized();

        $this->actingAs(User::factory()->create());
        $this->postJson('/api/agents/sessions', ['locale' => 'en'])->assertUnprocessable();
        $this->postJson('/api/agents/sessions', ['locale' => 'en', 'processing_acknowledged' => false])->assertUnprocessable();
        $this->postJson('/api/agents/sessions', ['locale' => 'fr', 'processing_acknowledged' => true])->assertUnprocessable();
        $this->assertDatabaseCount('agent_sessions', 0);
        Http::assertNothingSent();
    }

    public function test_a_session_starts_empty_and_keeps_no_draft_in_the_database(): void
    {
        $user = User::factory()->create();
        $session = $this->begin($user, 'ckb');
        $this->assertSame(['id', 'revision', 'token', 'locale', 'turns', 'run'], array_keys($session));
        $this->assertSame([0, 'ckb', [], null], [$session['revision'], $session['locale'], $session['turns'], $session['run']]);
        $this->assertSame(['id', 'user_id', 'revision', 'expires_at'], array_keys((array) DB::table('agent_sessions')->first()));
        $this->assertDatabaseHas('audit_events', ['action' => 'agent.session_started', 'owner_id' => $user->id, 'target_id' => $session['id']]);
        Http::assertNothingSent();

        $this->deleteJson('/api/agents/sessions/'.$session['id'])->assertNoContent();
        $this->assertDatabaseCount('agent_sessions', 0);
        $this->ask($session, 'SYNTHETIC goal')->assertStatus(410);
        $this->deleteJson('/api/agents/sessions/'.$session['id'])->assertNotFound();
    }

    public function test_a_run_forwards_the_expected_payload_and_returns_a_validated_envelope(): void
    {
        $session = $this->begin(User::factory()->create());
        $response = $this->ask($session, 'SYNTHETIC my left eye is red', [
            'anatomy' => ['id' => 'body.eyes', 'side' => 'left'],
            'consents' => ['research_use' => true, 'use_memory' => true, 'use_twin' => true, 'processing' => false],
            'brain' => 'claude', 'question_id' => 'complaint', 'answer_codes' => ['side:left', 'side:left'],
        ])->assertOk()->assertHeader('Cache-Control', 'no-store, private');

        $sent = $this->sent[0];
        $this->assertSame(['run_id', 'locale', 'goal', 'history', 'anatomy', 'image', 'consents', 'patient_context', 'twin_context', 'prior_urgency', 'brain'], array_keys($sent));
        $this->assertTrue(Str::isUuid($sent['run_id']));
        $this->assertSame(['en', 'SYNTHETIC my left eye is red', []], [$sent['locale'], $sent['goal'], $sent['history']]);
        $this->assertSame(['id' => 'body.eyes', 'side' => 'left'], $sent['anatomy']);
        $this->assertSame(['processing' => true, 'image_processing' => false, 'research_use' => true, 'use_memory' => false, 'use_twin' => true, 'external_ai' => false], $sent['consents']);
        $this->assertSame([null, [], null, null], [$sent['image'], $sent['patient_context'], $sent['twin_context'], $sent['prior_urgency']]);
        $this->assertSame('local', $sent['brain'], 'an external planner is never requested without external-AI consent');
        Http::assertSent(fn (ClientRequest $request) => $request->hasHeader('X-Service-Key') && str_ends_with($request->url(), '/v1/agents/run'));

        $envelope = $response->json();
        $this->assertSame(['id', 'revision', 'token', 'locale', 'turns', 'run'], array_keys($envelope));
        $this->assertSame(1, $envelope['revision']);
        $this->assertSame([['role' => 'user', 'text' => 'SYNTHETIC my left eye is red'], ['role' => 'assistant', 'text' => self::REPLY]], $envelope['turns']);
        $this->assertSame($sent['run_id'], $envelope['run']['run_id']);
        $this->assertSame('Cancer stage: not determined', $envelope['run']['brief']['not_determined'][0]);
        $this->assertStringContainsString('"data":{}', $response->getContent(), 'an empty map stays a JSON object');

        $this->mutate = function (array $result) {
            $result['status'] = 'needs_input';
            $result['questions'] = [
                ['id' => 'confirm-image', 'agent' => 'imaging', 'kind' => 'confirm_image_type', 'text' => 'SYNTHETIC confirm?', 'purpose' => 'SYNTHETIC', 'options' => [], 'multi_select' => false, 'free_text' => false],
                ['id' => 'sym:contact_lens', 'agent' => 'intake', 'kind' => 'clinical', 'text' => 'SYNTHETIC question?', 'purpose' => 'SYNTHETIC', 'options' => [['code' => 'yes', 'label' => 'Yes']], 'multi_select' => false, 'free_text' => true],
            ];

            return $result;
        };
        $second = $this->ask($envelope, 'SYNTHETIC it started yesterday', ['locale' => 'ar'])->assertOk()->assertJsonPath('revision', 2)->assertJsonPath('locale', 'ar')->json();
        $this->assertSame('ar', $this->sent[1]['locale']);
        $this->assertSame([
            ['role' => 'user', 'text' => 'SYNTHETIC my left eye is red', 'question_id' => 'complaint', 'answer_codes' => ['side:left']],
            ['role' => 'assistant', 'text' => self::REPLY, 'question_id' => null, 'answer_codes' => []],
        ], $this->sent[1]['history']);
        $this->mutate = function (array $result) {
            $result['status'] = 'needs_input';
            $result['questions'] = [['id' => 'clinical_interview:choose_anatomy', 'agent' => 'intake', 'kind' => 'choose_anatomy', 'text' => 'SYNTHETIC which area?', 'purpose' => 'SYNTHETIC',
                'options' => [['code' => 'body.eyes', 'label' => 'Eyes']], 'multi_select' => false, 'free_text' => false]];

            return $result;
        };
        $third = $this->ask($second, 'SYNTHETIC yes', ['question_id' => 'sym:contact_lens', 'answer_codes' => ['yes']])->assertOk()->json();
        $this->assertSame('sym:contact_lens', $this->sent[2]['history'][3]['question_id'], 'the interview engine is told which question was asked');
        $this->mutate = null;
        $this->ask($third, 'SYNTHETIC eyes', ['question_id' => 'clinical_interview:choose_anatomy', 'answer_codes' => ['body.eyes']])->assertOk();
        $this->assertSame(['yes'], $this->sent[3]['history'][4]['answer_codes']);
        $this->assertNull($this->sent[3]['history'][5]['question_id'], 'only interview questions are recorded as asked');

        $audit = DB::table('audit_events')->where('action', 'agent.run_completed')->orderBy('id')->first();
        $this->assertSame(['status' => 'completed', 'brain' => 'local', 'agents_used' => 'orchestrator,safety,evidence,critic,reporter', 'tool_calls' => 2], json_decode($audit->meta, true));
        $this->assertStringNotContainsString('SYNTHETIC', json_encode(DB::table('audit_events')->get()));
        $this->assertSame(['id', 'user_id', 'revision', 'expires_at'], array_keys((array) DB::table('agent_sessions')->first()));
    }

    public function test_memory_twin_data_and_an_external_planner_are_shared_only_with_consent(): void
    {
        $twin = ['subject_id' => 'HT-0001', 'synthetic' => true, 'observations' => [
            ['metric' => 'heart_rate', 'label' => 'Resting heart rate', 'value' => 72, 'unit' => 'bpm', 'observed_at' => '2026-11-20T10:00:00Z'],
            ['metric' => 'steps', 'label' => 'Daily steps', 'value' => '8100', 'observed_at' => '2026-11-20'],
        ]];
        $user = User::factory()->create();
        $session = $this->begin($user);
        $session = $this->ask($session, 'SYNTHETIC first', ['consents' => ['use_memory' => true], 'twin_context' => $twin])->assertOk()->json();
        $this->assertFalse($this->sent[0]['consents']['use_memory'], 'memory cannot be shared before the user turned patient memory on');
        $this->assertSame([[], null], [$this->sent[0]['patient_context'], $this->sent[0]['twin_context']]);

        $this->postJson('/api/clinical/memory/consent', ['consent' => true, 'consent_version' => 'patient-memory-v1', 'retention_days' => 365])->assertOk();
        $this->postJson('/api/clinical/memory/facts', ['kind' => 'allergy', 'label' => 'Penicillin'])->assertCreated();
        $session = $this->ask($session, 'SYNTHETIC second')->assertOk()->json();
        $this->assertSame([false, []], [$this->sent[1]['consents']['use_memory'], $this->sent[1]['patient_context']]);

        $this->ask($session, 'SYNTHETIC third', ['consents' => ['use_memory' => true, 'use_twin' => true, 'external_ai' => true], 'twin_context' => $twin, 'brain' => 'claude'])->assertOk();
        $sent = $this->sent[2];
        $this->assertTrue($sent['consents']['use_memory']);
        $this->assertSame(['Penicillin', 'patient_memory'], [$sent['patient_context'][0]['label'], $sent['patient_context'][0]['provenance']]);
        $this->assertSame('HT-0001', $sent['twin_context']['subject_id']);
        $this->assertSame(['metric' => 'heart_rate', 'label' => 'Resting heart rate', 'value' => 72.0, 'unit' => 'bpm', 'observed_at' => '2026-11-20T10:00:00Z'], $sent['twin_context']['observations'][0]);
        $this->assertSame([8100.0, ''], [$sent['twin_context']['observations'][1]['value'], $sent['twin_context']['observations'][1]['unit']]);
        $this->assertSame('claude', $sent['brain']);
        $this->assertTrue($sent['consents']['external_ai']);
    }

    public function test_invalid_requests_are_rejected_before_the_runtime_is_contacted(): void
    {
        $session = $this->begin(User::factory()->create());
        $invalid = [
            'empty goal' => ['goal' => '   '],
            'long goal' => ['goal' => str_repeat('a', 2001)],
            'unknown anatomy' => ['anatomy' => ['id' => 'body.spleen-of-doom', 'side' => 'left']],
            'unknown side' => ['anatomy' => ['id' => 'body.eyes', 'side' => 'upwards']],
            'png image' => ['image_data_url' => 'data:image/png;base64,'.base64_encode(str_repeat('0', 200))],
            'not a jpeg' => ['image_data_url' => 'data:image/jpeg;base64,'.base64_encode(str_repeat('0', 200))],
            'modality text' => ['image_data_url' => $this->image(), 'confirmed_modality' => 'Skin Photo!'],
            'consent text' => ['consents' => ['use_memory' => 'yes please']],
            'unknown brain' => ['brain' => 'gpt'],
            'answer text' => ['answer_codes' => ['I have chest pain']],
            'too many answers' => ['answer_codes' => array_fill(0, 21, 'yes')],
            'unknown locale' => ['locale' => 'fr'],
            'twin metric text' => ['twin_context' => ['subject_id' => 'HT-1', 'observations' => [['metric' => 'Heart Rate', 'label' => 'x', 'value' => 1, 'observed_at' => '2026']]]],
            'twin value text' => ['twin_context' => ['subject_id' => 'HT-1', 'observations' => [['metric' => 'hr', 'label' => 'x', 'value' => 'high', 'observed_at' => '2026']]]],
            'too many observations' => ['twin_context' => ['subject_id' => 'HT-1', 'observations' => array_fill(0, 121, ['metric' => 'hr', 'label' => 'x', 'value' => 1, 'observed_at' => '2026'])]],
        ];
        foreach ($invalid as $case => $changes) {
            $this->ask($session, 'SYNTHETIC goal', $changes)->assertUnprocessable();
            $this->assertSame([], $this->sent, $case);
        }
        $this->postJson('/api/agents/sessions/'.$session['id'].'/runs', ['token' => 'not-a-token', 'goal' => 'SYNTHETIC goal'])->assertUnprocessable();
        $this->assertSame(0, DB::table('agent_sessions')->value('revision'));
        Http::assertNothingSent();
    }

    public function test_invalid_or_unapproved_runtime_output_is_never_accepted(): void
    {
        $session = $this->begin(User::factory()->create());
        $image = $this->image();
        $invalid = 'The agent run failed validation. No result was accepted.';
        $unapproved = 'The agent run cited an unapproved source. No result was accepted.';
        $pictured = 'The agent run returned image data. No result was accepted.';
        $rejected = [
            'missing urgency' => [$invalid, function (array $result) {
                unset($result['urgency']);

                return $result;
            }],
            'generated diagnosis field' => [$invalid, fn (array $result) => [...$result, 'diagnosis' => 'cancer']],
            'cancer stage field' => [$invalid, fn (array $result) => [...$result, 'stage' => 'IV']],
            'unknown agent' => [$invalid, fn (array $result) => [...$result, 'agents_used' => ['oracle']]],
            'review not required' => [$invalid, fn (array $result) => [...$result, 'clinical_review_required' => false]],
            'not an object' => [$invalid, fn () => ['plain text']],
            'another run' => [$invalid, fn (array $result) => [...$result, 'run_id' => (string) Str::uuid()]],
            'another locale' => [$invalid, fn (array $result) => [...$result, 'locale' => 'ar']],
            'insecure source' => [$invalid, fn (array $result) => [...$result, 'citations' => [[...$result['citations'][0], 'url' => 'http://www.nhs.uk/conditions/red-eye/']]]],
            'unapproved host' => [$unapproved, fn (array $result) => [...$result, 'citations' => [[...$result['citations'][0], 'url' => 'https://evil.example/page']]]],
            'look-alike host' => [$unapproved, fn (array $result) => [...$result, 'citations' => [[...$result['citations'][0], 'url' => 'https://www.nhs.uk.evil.example/page']]]],
            'credentials in url' => [$unapproved, fn (array $result) => [...$result, 'citations' => [[...$result['citations'][0], 'url' => 'https://evil.example\\@www.nhs.uk/page']]]],
            'external processing without consent' => ['The agent run reported external processing that was not permitted. No result was accepted.',
                fn (array $result) => [...$result, 'brain' => [...$result['brain'], 'kind' => 'claude', 'external_requests' => true]]],
            'embedded image' => [$pictured, fn (array $result) => [...$result, 'reply' => 'SYNTHETIC data:image/png;base64,AAAA']],
            'echoed upload' => [$pictured, fn (array $result) => [...$result, 'reply' => substr($image, 23)]],
        ];
        foreach ($rejected as $case => [$message, $mutation]) {
            $this->mutate = $mutation;
            $response = $this->ask($session, 'SYNTHETIC goal', ['image_data_url' => $image, 'consents' => ['image_processing' => true]]);
            $this->assertSame([502, $message], [$response->status(), $response->json('message')], $case);
            $response->assertJsonMissingPath('run')->assertJsonMissingPath('token');
        }
        $this->assertSame(0, DB::table('agent_sessions')->value('revision'), 'a rejected result does not advance the session');
        $this->assertDatabaseMissing('audit_events', ['action' => 'agent.run_completed']);

        $this->mutate = fn (array $result) => [...$result, 'citations' => [[...$result['citations'][0], 'url' => 'https://www.cancer.gov/about-cancer/diagnosis-staging/diagnosis']]];
        $this->ask($session, 'SYNTHETIC goal')->assertOk()->assertJsonPath('run.citations.0.url', 'https://www.cancer.gov/about-cancer/diagnosis-staging/diagnosis');
    }

    public function test_every_source_of_the_approved_registries_can_be_cited(): void
    {
        $registry = json_decode(file_get_contents(base_path('../contracts/clinical/sources.v1.json')), true);
        $library = json_decode(file_get_contents(base_path('../contracts/cancer-knowledge.v1.json')), true);
        $urls = array_column($registry['sources'], 'url');
        foreach ($library['topics'] as $topic) {
            array_push($urls, ...array_filter([$topic['source'] ?? null, $topic['symptomSource'] ?? null]));
        }
        foreach ($library['faqs'] as $entry) {
            array_push($urls, ...$entry['sources']);
        }
        $urls = array_values(array_unique($urls));
        $this->assertGreaterThan(60, count($urls));

        $session = $this->begin(User::factory()->create());
        foreach (array_chunk($urls, 30) as $chunk) {
            $this->mutate = fn (array $result) => [...$result, 'findings' => [],
                'citations' => array_map(fn (string $url, int $index) => [...$result['citations'][0], 'id' => "citation-{$index}", 'url' => $url], $chunk, array_keys($chunk))];
            $session = $this->ask($session, 'SYNTHETIC goal')->assertOk()->json();
            $this->assertCount(count($chunk), $session['run']['citations']);
        }
    }

    public function test_runtime_failures_return_no_result_and_no_upstream_text(): void
    {
        $session = $this->begin(User::factory()->create());
        foreach ([422 => 422, 500 => 503, 503 => 503] as $upstream => $expected) {
            $this->runtimeStatus = $upstream;
            $response = $this->ask($session, 'SYNTHETIC goal');
            $this->assertSame($expected, $response->status());
            $response->assertJsonMissingPath('run');
            $this->assertStringNotContainsString('UPSTREAM', $response->getContent());
        }
        $this->runtimeStatus = 200;
        $this->ask($session, 'SYNTHETIC goal')->assertOk()->assertJsonPath('revision', 1);
    }

    public function test_stale_tokens_conflict_and_other_users_are_refused(): void
    {
        $owner = User::factory()->create();
        $session = $this->begin($owner);
        $next = $this->ask($session, 'SYNTHETIC first')->assertOk()->json();
        $this->ask($session, 'SYNTHETIC replay')->assertStatus(409);
        $this->assertCount(1, $this->sent, 'a stale token is refused before any processing');

        $intruder = User::factory()->create();
        $own = $this->begin($intruder);
        $this->ask($next, 'SYNTHETIC intrusion')->assertNotFound();
        $this->ask([...$next, 'id' => $own['id']], 'SYNTHETIC intrusion')->assertNotFound();
        $this->postJson('/api/agents/sessions/'.$next['id'].'/save', ['token' => $next['token'], 'consent' => true, 'consent_version' => 'agent-run-storage-v1'])->assertNotFound();
        $this->deleteJson('/api/agents/sessions/'.$next['id'])->assertNotFound();
        $this->assertCount(1, $this->sent);
        $this->assertDatabaseCount('agent_runs', 0);

        $this->actingAs($owner)->ask($next, 'SYNTHETIC second')->assertOk()->assertJsonPath('revision', 2);
    }

    public function test_urgency_is_carried_into_later_runs_and_is_never_lowered(): void
    {
        $session = $this->begin(User::factory()->create());
        $this->mutate = function (array $result) {
            $result['status'] = 'urgent';
            $result['urgency'] = ['level' => 'emergency', 'action' => 'SYNTHETIC call emergency services now.', 'reasons' => ['SYNTHETIC reason'], 'rule_ids' => ['rf.synthetic_red_flag'], 'screened' => true, 'persisted_from_prior' => false];

            return $result;
        };
        $session = $this->ask($session, 'SYNTHETIC first')->assertOk()->assertJsonPath('run.urgency.level', 'emergency')->json();

        $this->mutate = null; // a later result that reports a lower level must not lower what is carried forward
        $session = $this->ask($session, 'SYNTHETIC second')->assertOk()->json();
        $this->assertSame(['level' => 'emergency', 'rule_ids' => ['rf.synthetic_red_flag']], $this->sent[1]['prior_urgency']);
        $this->ask($session, 'SYNTHETIC third')->assertOk();
        $this->assertSame(['level' => 'emergency', 'rule_ids' => ['rf.synthetic_red_flag']], $this->sent[2]['prior_urgency']);
    }

    public function test_an_image_is_forwarded_for_one_run_only_and_never_kept(): void
    {
        $user = User::factory()->create();
        $base64 = substr($this->image(), 23);
        $session = $this->ask($this->begin($user), 'SYNTHETIC what is this image', [
            'image_data_url' => $this->image(), 'confirmed_modality' => 'dermoscopy', 'consents' => ['image_processing' => true, 'research_use' => true],
        ])->assertOk()->json();
        $this->assertSame(['image_data_url' => $this->image(), 'confirmed_modality' => 'dermoscopy'], $this->sent[0]['image']);
        $this->assertTrue($this->sent[0]['consents']['image_processing']);

        $state = Crypt::decryptString($session['token']);
        $this->assertStringNotContainsString(substr($base64, 0, 60), $state);
        $this->assertStringNotContainsString('data:image', $state);
        $this->assertSame(['kind', 'id', 'user_id', 'revision', 'locale', 'turns', 'prior_urgency', 'run'], array_keys(json_decode($state, true)));
        $this->assertStringNotContainsString(substr($base64, 0, 60), json_encode($session));
        $this->assertStringNotContainsString('data:image', json_encode(DB::table('audit_events')->get()));

        $this->postJson('/api/agents/sessions/'.$session['id'].'/save', ['token' => $session['token'], 'consent' => true, 'consent_version' => 'agent-run-storage-v1'])->assertOk();
        $stored = json_encode(AgentRun::firstOrFail()->payload);
        $this->assertStringNotContainsString(substr($base64, 0, 60), $stored);
        $this->assertStringNotContainsString('data:image', $stored);

        $this->ask($session, 'SYNTHETIC follow-up', ['confirmed_modality' => 'dermoscopy'])->assertOk();
        $this->assertNull($this->sent[1]['image'], 'the image is not replayed from the session');
        $this->assertStringNotContainsString(substr($base64, 0, 60), json_encode($this->sent[1]));
    }

    public function test_saving_requires_consent_and_keeps_an_encrypted_owner_scoped_copy(): void
    {
        $owner = User::factory()->create();
        $session = $this->begin($owner);
        $save = fn (array $session, array $changes = []) => $this->postJson('/api/agents/sessions/'.$session['id'].'/save',
            [...['token' => $session['token'], 'consent' => true, 'consent_version' => 'agent-run-storage-v1'], ...$changes]);
        $save($session)->assertUnprocessable()->assertJsonPath('message', 'Complete at least one run before saving.');

        $session = $this->ask($session, 'SYNTHETIC my left eye is red')->assertOk()->json();
        $save($session, ['consent' => false])->assertUnprocessable();
        $save($session, ['consent_version' => 'clinical-storage-v1'])->assertUnprocessable();
        $this->assertDatabaseCount('agent_runs', 0);

        $calls = count($this->sent);
        $saved = $save($session)->assertOk()->assertJsonPath('saved', true)->assertJsonPath('id', $session['id'])->json();
        $this->assertSame(['id', 'saved', 'created_at'], array_keys($saved));
        $this->assertCount($calls, $this->sent, 'saving stores the validated run without another runtime call');
        $record = AgentRun::firstOrFail();
        $this->assertSame([$owner->id, 'agent-run-storage-v1'], [$record->user_id, $record->consent_version]);
        $this->assertSame(['turns', 'run', 'locale'], array_keys($record->payload));
        $raw = DB::table('agent_runs')->value('payload');
        $this->assertStringNotContainsString('SYNTHETIC', $raw, 'payload is encrypted at rest');
        $this->assertStringNotContainsString('eye', $raw);
        $this->assertDatabaseHas('audit_events', ['action' => 'agent.run_saved', 'owner_id' => $owner->id, 'target_id' => $record->id]);
        $save($session)->assertOk();
        $this->assertDatabaseCount('agent_runs', 1);

        $this->getJson('/api/agents/runs')->assertOk()->assertExactJson(['runs' => [['id' => $record->id, 'created_at' => $record->created_at->toIso8601String(),
            'headline' => 'SYNTHETIC headline', 'status' => 'completed', 'urgency_level' => 'routine', 'agents_used' => ['orchestrator', 'safety', 'evidence', 'critic', 'reporter']]]]);
        $shown = $this->getJson('/api/agents/runs/'.$record->id)->assertOk()->assertJsonPath('locale', 'en')
            ->assertJsonPath('turns', [['role' => 'user', 'text' => 'SYNTHETIC my left eye is red'], ['role' => 'assistant', 'text' => self::REPLY]])
            ->assertJsonPath('run.brief.headline', 'SYNTHETIC headline');
        $this->assertSame(['id', 'created_at', 'locale', 'turns', 'run'], array_keys($shown->json()));
        $this->assertStringContainsString('"data":{}', $shown->getContent());

        $intruder = User::factory()->create();
        $this->actingAs($intruder)->getJson('/api/agents/runs')->assertOk()->assertExactJson(['runs' => []]);
        $this->getJson('/api/agents/runs/'.$record->id)->assertNotFound();
        $this->deleteJson('/api/agents/runs/'.$record->id)->assertNotFound();
        $this->assertDatabaseCount('agent_runs', 1);

        $this->actingAs($owner)->deleteJson('/api/agents/runs/'.$record->id)->assertNoContent();
        $this->assertDatabaseCount('agent_runs', 0);
        $this->assertDatabaseHas('audit_events', ['action' => 'agent.run_deleted', 'owner_id' => $owner->id]);
        $this->getJson('/api/agents/runs/'.$record->id)->assertNotFound();
    }

    public function test_streaming_forwards_checked_events_then_one_validated_envelope(): void
    {
        $session = $this->begin(User::factory()->create());
        $lines = $this->stream($session, 'SYNTHETIC my left eye is red');
        $this->assertSame(['stage', 'event', 'event', 'event', 'final'], array_column($lines, 'type'));
        $this->assertSame(['type' => 'stage', 'stage' => 'received'], $lines[0]);
        $this->assertSame(['seq' => 0, 'kind' => 'run_started', 'agent' => 'orchestrator', 'tool' => null, 'status' => null, 'ms' => null], $lines[1]['event']);
        $this->assertSame(['seq' => 2, 'kind' => 'tool_finished', 'agent' => 'safety', 'tool' => 'safety_screen', 'status' => 'ok', 'ms' => 4.2], $lines[3]['event']);
        $envelope = $lines[4]['envelope'];
        $this->assertSame([1, 'humantwin-agent-run-v1', $this->sent[0]['run_id']], [$envelope['revision'], $envelope['run']['schema_version'], $envelope['run']['run_id']]);
        $this->assertSame(self::REPLY, $envelope['turns'][1]['text']);
        Http::assertSent(fn (ClientRequest $request) => str_ends_with($request->url(), '/v1/agents/run/stream'));

        $this->ask($envelope, 'SYNTHETIC follow-up')->assertOk()->assertJsonPath('revision', 2);
    }

    public function test_a_stream_with_unchecked_content_or_no_valid_result_ends_in_an_error_line(): void
    {
        $session = $this->begin(User::factory()->create());
        $event = $this->events()[2];
        $cases = [
            'unknown agent' => [503, [[...$event, 'agent' => 'intruder']]],
            'free text status' => [503, [[...$event, 'status' => 'SECRET chest pain']]],
            'free text tool' => [503, [[...$event, 'tool' => 'SECRET tool name']]],
            'free text kind' => [503, [[...$event, 'kind' => 'SECRET kind']]],
            'extra field' => [503, [[...$event, 'label' => 'SECRET symptom text']]],
            'negative sequence' => [503, [[...$event, 'seq' => -1]]],
            'unknown line' => [503, [['type' => 'note', 'text' => 'SECRET note']]],
            'no result' => [503, $this->events()],
            'upstream failure' => [503, [['type' => 'error', 'status' => 503, 'message' => 'SECRET upstream text']]],
            'rejected request' => [422, [['type' => 'error', 'status' => 422, 'message' => 'SECRET upstream text']]],
            'invalid result' => [502, [['type' => 'result', 'run' => ['run_id' => 'SECRET-run', 'reply' => 'SECRET reply']]]],
        ];
        foreach ($cases as $case => [$status, $lines]) {
            $this->streamLines = $lines;
            $received = $this->stream($session, 'SYNTHETIC goal');
            $last = end($received);
            $this->assertSame(['error', $status], [$last['type'], $last['status']], $case);
            $this->assertNotContains('final', array_column($received, 'type'), $case);
            $this->assertStringNotContainsString('SECRET', json_encode($received), $case);
        }
        $this->assertSame(0, DB::table('agent_sessions')->value('revision'), 'a failed stream does not advance the session');
    }

    public function test_a_session_stops_at_the_turn_limit_before_any_processing(): void
    {
        $session = $this->begin(User::factory()->create());
        $state = json_decode(Crypt::decryptString($session['token']), true);
        $state['turns'] = array_fill(0, 38, ['role' => 'user', 'text' => 'SYNTHETIC earlier turn', 'question_id' => null, 'answer_codes' => []]);
        $session['token'] = app(AgentSessionTokens::class)->encode($state);

        $session = $this->ask($session, 'SYNTHETIC last allowed')->assertOk()->json();
        $this->assertCount(38, $this->sent[0]['history']);
        $this->assertCount(40, $session['turns']);
        $this->ask($session, 'SYNTHETIC one too many')->assertUnprocessable()->assertJsonPath('message', 'This session has reached its limit. Save it or start a new session.');
        $this->assertCount(1, $this->sent);
    }
}

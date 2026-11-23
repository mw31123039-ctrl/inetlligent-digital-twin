<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class CancerImageTypeTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->withHeaders(['Origin' => 'http://127.0.0.1:5173']);
        Http::preventStrayRequests();
    }

    private function payload(): array
    {
        return ['image_data_url' => 'data:image/jpeg;base64,'.base64_encode("\xff\xd8\xff".str_repeat('0', 100)."\xff\xd9"),
            'consent_local' => true, 'research_only_acknowledged' => true];
    }

    private function fixture(): array
    {
        return ['schema_version' => 'humantwin-image-type-result-v1', 'model_version' => 'synthetic-software-fixture',
            'weights_sha256' => str_repeat('a', 64), 'input_sha256' => hash('sha256', base64_decode(explode(',', $this->payload()['image_data_url'])[1])),
            'outcome' => 'suggestion', 'suggested_modality' => 'breast_ultrasound',
            'candidates' => [
                ['kind' => 'breast_ultrasound', 'label' => 'Breast ultrasound', 'modality' => 'breast_ultrasound', 'similarity' => .5],
                ['kind' => 'dermoscopy', 'label' => 'Skin dermoscopy', 'modality' => 'dermoscopy', 'similarity' => .3],
                ['kind' => 'skin_photo', 'label' => 'Ordinary skin photograph', 'modality' => 'skin_photo', 'similarity' => .2],
            ], 'method' => 'clip-image-text-similarity', 'interpretation' => 'image-kind-only-not-cancer-risk',
            'user_confirmation_required' => true, 'cancer_diagnosis' => null, 'stage' => null, 'grade' => null,
            'clinical_validation' => false, 'image_saved' => false, 'external_requests' => false];
    }

    public function test_image_kind_processing_requires_authentication_and_acknowledgements(): void
    {
        $this->postJson('/api/cancer/image-type/identify', $this->payload())->assertUnauthorized();
        $this->actingAs(User::factory()->create());
        foreach (['consent_local', 'research_only_acknowledged'] as $key) {
            $this->postJson('/api/cancer/image-type/identify', [...$this->payload(), $key => false])->assertUnprocessable();
        }
        Http::assertNothingSent();
    }

    public function test_the_encoder_suggests_an_input_type_without_making_any_cancer_or_stage_claim(): void
    {
        $this->actingAs(User::factory()->create());
        Http::fake(['*/v1/cancer/image-type/identify' => Http::response($this->fixture())]);
        $this->postJson('/api/cancer/image-type/identify', $this->payload())->assertOk()
            ->assertJsonPath('suggested_modality', 'breast_ultrasound')->assertJsonPath('stage', null)
            ->assertJsonPath('grade', null)->assertJsonPath('cancer_diagnosis', null)->assertJsonPath('user_confirmation_required', true);
        $this->assertDatabaseCount('cancer_reports', 0);
    }

    public function test_forged_staging_diagnosis_and_mismatched_images_are_rejected(): void
    {
        $this->actingAs(User::factory()->create());
        $changes = [['stage' => 'IV'], ['grade' => 3], ['cancer_diagnosis' => 'melanoma'], ['clinical_validation' => true],
            ['input_sha256' => str_repeat('c', 64)], ['suggested_modality' => 'oral_photo'], ['user_confirmation_required' => false]];
        $sequence = Http::sequence();
        foreach ($changes as $change) {
            $sequence->push([...$this->fixture(), ...$change]);
        }
        Http::fake(['*' => $sequence]);
        foreach ($changes as $change) {
            $this->postJson('/api/cancer/image-type/identify', $this->payload())->assertStatus(502);
        }
        Http::assertSentCount(count($changes));
    }

    public function test_ambiguous_scores_cannot_be_forced_into_a_model_suggestion(): void
    {
        $this->actingAs(User::factory()->create());
        $result = $this->fixture();
        $result['candidates'][0]['similarity'] = .31;
        $invalid = $result;
        $result['outcome'] = 'uncertain';
        $result['suggested_modality'] = null;
        Http::fake(['*' => Http::sequence()->push($invalid)->push($result)]);
        $this->postJson('/api/cancer/image-type/identify', $this->payload())->assertStatus(502);
        $this->postJson('/api/cancer/image-type/identify', $this->payload())->assertOk()->assertJsonPath('suggested_modality', null);
    }

    public function test_a_kind_label_cannot_be_replaced_with_a_cancer_diagnosis(): void
    {
        $this->actingAs(User::factory()->create());
        $result = $this->fixture();
        $result['candidates'][0]['label'] = 'Confirmed stage IV cancer';
        Http::fake(['*' => Http::response($result)]);
        $this->postJson('/api/cancer/image-type/identify', $this->payload())->assertStatus(502);
    }

    public function test_missing_image_type_model_is_unavailable(): void
    {
        Http::fake(['*' => Http::response([], 503)]);
        $this->getJson('/api/cancer/image-type/status')->assertOk()->assertJsonPath('configured', false);
    }
}

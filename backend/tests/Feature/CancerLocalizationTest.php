<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class CancerLocalizationTest extends TestCase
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
        return ['modality' => 'breast_ultrasound',
            'image_data_url' => 'data:image/jpeg;base64,'.base64_encode("\xff\xd8\xff".str_repeat('0', 100)."\xff\xd9"),
            'consent_local' => true, 'modality_confirmed' => true, 'research_only_acknowledged' => true];
    }

    private function resultFixture(): array
    {
        return ['schema_version' => 'humantwin-localization-result-v1', 'modality' => 'breast_ultrasound',
            'model_version' => 'synthetic-software-fixture', 'weights_sha256' => str_repeat('a', 64),
            'input_sha256' => hash('sha256', base64_decode(explode(',', $this->payload()['image_data_url'])[1])),
            'target' => 'lesion', 'source_label' => 'Synthetic software fixture, not tissue',
            'outcome' => 'regions-proposed', 'mask' => ['width' => 2, 'height' => 2, 'encoding' => 'rle-background-first', 'counts' => [1, 2, 1]],
            'area_fraction' => .5,
            'image_checks' => ['width' => 160, 'height' => 320, 'brightness' => 100, 'contrast' => 30, 'sharpness' => 30,
                'colored_fraction' => 0, 'overexposed_fraction' => 0, 'decision' => 'accepted', 'findings' => []],
            'evaluation' => ['reference' => 'Synthetic software fixture only', 'validation_images' => 10, 'test_images' => 10,
                'validation_dice' => .7, 'test_dice' => .6, 'test_iou' => .5, 'patient_disjoint' => null, 'independent_clinical_validation' => false],
            'source_url' => 'https://example.invalid/software-test', 'license' => 'CC0 software fixture', 'input_description' => 'Synthetic pixels only',
            'clinical_validation' => false, 'cancer_confirmed' => false, 'individual_cell_diagnosis' => false, 'external_requests' => false];
    }

    public function test_localization_requires_authentication_and_all_processing_acknowledgements(): void
    {
        $this->postJson('/api/cancer/localization/analyze', $this->payload())->assertUnauthorized();
        $this->actingAs(User::factory()->create());
        foreach (['consent_local', 'modality_confirmed', 'research_only_acknowledged'] as $key) {
            $this->postJson('/api/cancer/localization/analyze', [...$this->payload(), $key => false])->assertUnprocessable();
        }
        $this->postJson('/api/cancer/localization/analyze', [...$this->payload(), 'modality' => 'unknown'])->assertUnprocessable();
        Http::assertNothingSent();
    }

    public function test_valid_regions_are_forwarded_without_storing_images(): void
    {
        $this->actingAs(User::factory()->create());
        Http::fake(['*/v1/cancer/localization/analyze' => Http::response($this->resultFixture())]);
        $this->postJson('/api/cancer/localization/analyze', $this->payload())->assertOk()
            ->assertJsonPath('mask.counts', [1, 2, 1])->assertJsonPath('cancer_confirmed', false);
        Http::assertSentCount(1);
        $this->assertDatabaseCount('cancer_reports', 0);
    }

    public function test_mismatched_and_malformed_masks_and_cancer_claims_are_rejected(): void
    {
        $this->actingAs(User::factory()->create());
        $invalid = [
            ['input_sha256' => str_repeat('c', 64)], ['modality' => 'oral_photo'], ['target' => 'tumour-nuclei'],
            ['area_fraction' => .9], ['cancer_confirmed' => true], ['individual_cell_diagnosis' => true],
            ['outcome' => 'no-region'], ['diagnosis' => 'cancer'],
            ['mask' => ['width' => 2, 'height' => 2, 'encoding' => 'rle-background-first', 'counts' => [1, 3, 1]]],
        ];
        $sequence = Http::sequence();
        foreach ($invalid as $changes) {
            $sequence->push([...$this->resultFixture(), ...$changes]);
        }
        Http::fake(['*/v1/cancer/localization/analyze' => $sequence]);
        foreach ($invalid as $changes) {
            $this->postJson('/api/cancer/localization/analyze', $this->payload())->assertStatus(502);
        }
        Http::assertSentCount(count($invalid));
    }

    public function test_unavailable_service_cannot_produce_an_overlay_or_ready_models(): void
    {
        Http::fake(['*' => Http::response([], 503)]);
        $this->getJson('/api/cancer/localization/status')->assertOk()->assertJsonPath('available', false)
            ->assertJsonCount(8, 'models')->assertJsonPath('models.0.configured', false);
        $this->actingAs(User::factory()->create());
        $this->postJson('/api/cancer/localization/analyze', $this->payload())->assertStatus(503);
    }

    public function test_public_registry_accepts_real_model_evidence_with_unknown_patient_separation(): void
    {
        $fixture = $this->resultFixture();
        $models = [];
        foreach (['skin_photo', 'dermoscopy', 'oral_photo', 'lung_ct_slice', 'breast_ultrasound', 'mammogram', 'breast_mri_slice', 'histology_he'] as $modality) {
            $item = ['modality' => $modality, 'label' => $modality, 'target' => $modality === 'histology_he' ? 'tumour-nuclei' : 'lesion',
                'configured' => false, 'state' => 'not-trained'];
            if ($modality === 'breast_ultrasound') {
                $item['configured'] = true;
                $item['state'] = 'research-ready';
                foreach (['model_version', 'weights_sha256', 'source_label', 'input_description', 'evaluation', 'source_url', 'license'] as $key) {
                    $item[$key] = $fixture[$key];
                }
            }
            $models[] = $item;
        }
        Http::fake(['*' => Http::response(['schema_version' => 'humantwin-localization-status-v1', 'available' => true,
            'clinical_validation' => false, 'external_requests' => false, 'models' => $models])]);
        $this->getJson('/api/cancer/localization/status')->assertOk()->assertJsonPath('available', true)
            ->assertJsonPath('models.4.configured', true)->assertJsonPath('models.4.evaluation.patient_disjoint', null);
    }

    public function test_limited_images_cannot_carry_proposed_regions(): void
    {
        $this->actingAs(User::factory()->create());
        $result = $this->resultFixture();
        $result['image_checks']['findings'] = [['code' => 'severe-blur', 'severity' => 'limiting', 'message' => 'Blurred.']];
        Http::fake(['*' => Http::response($result)]);
        $this->postJson('/api/cancer/localization/analyze', $this->payload())->assertStatus(502);
    }
}

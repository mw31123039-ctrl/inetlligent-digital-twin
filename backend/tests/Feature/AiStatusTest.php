<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class AiStatusTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        Http::preventStrayRequests();
    }

    public function test_status_names_the_local_model(): void
    {
        Http::fake([config('ai.url').'/health' => Http::response(['provider_configured' => true, 'provider' => 'local', 'model' => 'qwen3:8b', 'secret' => 'PRIVATE'])]);

        $this->getJson('/api/status')->assertOk()->assertExactJson([
            'available' => true, 'provider_configured' => true, 'provider' => 'local', 'model' => 'qwen3:8b', 'clinical_review_required' => true,
        ]);
    }

    public function test_status_drops_unexpected_provider_and_model_values(): void
    {
        Http::fake([config('ai.url').'/health' => Http::response(['provider_configured' => true, 'provider' => 'elsewhere', 'model' => '<script>alert(1)</script>'])]);

        $this->getJson('/api/status')->assertOk()->assertJsonPath('provider_configured', true)->assertJsonPath('provider', null)->assertJsonPath('model', null);
    }

    public function test_an_unconfigured_service_reports_no_model(): void
    {
        Http::fake([config('ai.url').'/health' => Http::response(['provider_configured' => false, 'provider' => 'local', 'model' => 'qwen3:8b'])]);

        $this->getJson('/api/status')->assertOk()->assertJsonPath('provider_configured', false)->assertJsonPath('provider', null)->assertJsonPath('model', null);
    }
}

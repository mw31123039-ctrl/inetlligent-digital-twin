<?php

namespace App\Http\Controllers;

use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Http;
use Opis\JsonSchema\Validator;
use Throwable;

class CancerImageTypeController extends Controller
{
    public function status(): JsonResponse
    {
        try {
            $response = Http::timeout(15)->connectTimeout(3)->withHeaders(['X-Service-Key' => config('ai.key')])
                ->acceptJson()->get(config('ai.url').'/v1/cancer/image-type/status');
            if ($response->successful() && strlen($response->body()) < 5000 && $response->json('configured') === true
                && $response->json('clinical_validation') === false && $response->json('external_requests') === false
                && $response->json('purpose') === 'suggest-image-kind-only'
                && is_string($response->json('model_version')) && preg_match('/\A[A-Za-z0-9][A-Za-z0-9._-]{0,79}\z/', $response->json('model_version'))
                && is_string($response->json('weights_sha256')) && preg_match('/\A[a-f0-9]{64}\z/', $response->json('weights_sha256'))) {
                return response()->json(['configured' => true, 'model_version' => $response->json('model_version'),
                    'weights_sha256' => $response->json('weights_sha256'), 'clinical_validation' => false,
                    'external_requests' => false, 'purpose' => 'suggest-image-kind-only']);
            }
        } catch (Throwable) {
        }

        return response()->json(['configured' => false, 'clinical_validation' => false, 'external_requests' => false, 'purpose' => 'suggest-image-kind-only']);
    }

    public function identify(Request $request): JsonResponse
    {
        $data = $request->validate([
            'image_data_url' => ['required', 'string', 'max:1500000', 'regex:/\Adata:image\/jpeg;base64,[A-Za-z0-9+\/=]+\z/'],
            'consent_local' => 'required|accepted', 'research_only_acknowledged' => 'required|accepted',
        ]);
        $raw = base64_decode(substr($data['image_data_url'], strlen('data:image/jpeg;base64,')), true);
        abort_if($raw === false || strlen($raw) < 100 || ! str_starts_with($raw, "\xff\xd8\xff") || ! str_ends_with($raw, "\xff\xd9"), 422, 'Use a prepared JPEG image.');
        $data['consent_local'] = true;
        $data['research_only_acknowledged'] = true;
        try {
            $response = Http::timeout(45)->connectTimeout(3)->withHeaders(['X-Service-Key' => config('ai.key')])
                ->acceptJson()->post(config('ai.url').'/v1/cancer/image-type/identify', $data);
            if (! $response->successful() || strlen($response->body()) > 12000) {
                return response()->json(['message' => 'Image type could not be suggested. No cancer assessment was made.'], 503);
            }
            $schema = json_decode(file_get_contents(base_path('../contracts/cancer-image-type-result.schema.json')));
            if (! (new Validator)->validate(json_decode($response->body()), $schema)->isValid()) {
                return response()->json(['message' => 'The image-type response failed validation. No input type was selected.'], 502);
            }
            $result = $response->json();
            $candidates = $result['candidates'];
            $consistent = $result['input_sha256'] === hash('sha256', $raw)
                && count(array_unique(array_column($candidates, 'kind'))) === count($candidates);
            $labels = json_decode(file_get_contents(base_path('../contracts/cancer-image-type-labels.v1.json')), true);
            foreach ($candidates as $candidate) {
                $expectedLabel = $labels[$candidate['kind']] ?? null;
                $consistent = $consistent && $expectedLabel !== null && $candidate['label'] === $expectedLabel['label']
                    && $candidate['modality'] === $expectedLabel['modality'];
            }
            if ($result['outcome'] === 'unusable-image') {
                $consistent = $consistent && count($candidates) === 0 && $result['suggested_modality'] === null;
            } else {
                $consistent = $consistent && count($candidates) === 3;
                if (count($candidates) === 3) {
                    $consistent = $consistent && $candidates[0]['similarity'] >= $candidates[1]['similarity']
                        && $candidates[1]['similarity'] >= $candidates[2]['similarity'];
                    $decisive = $candidates[0]['similarity'] >= .24 && $candidates[0]['similarity'] - $candidates[1]['similarity'] >= .015;
                    $expected = ! $decisive ? 'uncertain' : ($candidates[0]['modality'] === null ? 'unsupported' : 'suggestion');
                    $consistent = $consistent && $result['outcome'] === $expected
                        && $result['suggested_modality'] === ($expected === 'suggestion' ? $candidates[0]['modality'] : null);
                }
            }
            if (! $consistent) {
                return response()->json(['message' => 'The suggestion did not match this image or its uncertainty. No input type was selected.'], 502);
            }

            return response()->json($result);
        } catch (Throwable) {
            return response()->json(['message' => 'The image-type service is unavailable. No cancer assessment was made.'], 503);
        }
    }
}

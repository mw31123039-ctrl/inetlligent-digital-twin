<?php

namespace App\Http\Controllers;

use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Http;
use Illuminate\Validation\Rule;
use Opis\JsonSchema\Validator;
use Throwable;

class CancerLocalizationController extends Controller
{
    private const INPUTS = [
        'skin_photo' => 'Skin photograph',
        'dermoscopy' => 'Skin dermoscopy',
        'oral_photo' => 'Oral photograph',
        'lung_ct_slice' => 'Lung CT slice',
        'breast_ultrasound' => 'Breast ultrasound',
        'mammogram' => 'Mammogram',
        'breast_mri_slice' => 'Breast MRI slice',
        'histology_he' => 'H&E tissue microscopy',
    ];

    public function status(): JsonResponse
    {
        try {
            $response = Http::timeout(12)->connectTimeout(3)->withHeaders(['X-Service-Key' => config('ai.key')])
                ->acceptJson()->get(config('ai.url').'/v1/cancer/localization/status');
            if ($response->successful() && strlen($response->body()) <= 40000
                && $this->validSchema($response->body(), 'status')) {
                $status = $response->json();
                $modalities = array_column($status['models'], 'modality');
                $consistent = count(array_unique($modalities)) === count(self::INPUTS)
                    && count(array_diff(array_keys(self::INPUTS), $modalities)) === 0;
                foreach ($status['models'] as $model) {
                    $consistent = $consistent && $model['configured'] === ($model['state'] === 'research-ready')
                        && $model['target'] === ($model['modality'] === 'histology_he' ? 'tumour-nuclei' : 'lesion');
                    if ($model['configured']) {
                        $consistent = $consistent && $status['available'] && isset($model['model_version'], $model['weights_sha256'],
                            $model['evaluation'], $model['source_label'], $model['input_description'], $model['source_url'], $model['license']);
                    }
                }
                if ($consistent) {
                    return response()->json($status);
                }
            }
        } catch (Throwable) {
        }

        $models = [];
        foreach (self::INPUTS as $modality => $label) {
            $models[] = ['modality' => $modality, 'label' => $label, 'target' => $modality === 'histology_he' ? 'tumour-nuclei' : 'lesion',
                'configured' => false, 'state' => 'service-unavailable'];
        }

        return response()->json(['schema_version' => 'humantwin-localization-status-v1', 'available' => false,
            'clinical_validation' => false, 'external_requests' => false, 'models' => $models]);
    }

    public function analyze(Request $request): JsonResponse
    {
        $data = $request->validate([
            'modality' => ['required', Rule::in(array_keys(self::INPUTS))],
            'image_data_url' => ['required', 'string', 'max:1500000', 'regex:/\Adata:image\/jpeg;base64,[A-Za-z0-9+\/=]+\z/'],
            'consent_local' => 'required|accepted',
            'modality_confirmed' => 'required|accepted',
            'research_only_acknowledged' => 'required|accepted',
        ]);
        $raw = base64_decode(substr($data['image_data_url'], strlen('data:image/jpeg;base64,')), true);
        abort_if($raw === false || strlen($raw) < 100 || ! str_starts_with($raw, "\xff\xd8\xff") || ! str_ends_with($raw, "\xff\xd9"), 422, 'Use a prepared JPEG image.');
        foreach (['consent_local', 'modality_confirmed', 'research_only_acknowledged'] as $acknowledgement) {
            $data[$acknowledgement] = true;
        }
        try {
            $response = Http::timeout(45)->connectTimeout(3)->withHeaders(['X-Service-Key' => config('ai.key')])
                ->acceptJson()->post(config('ai.url').'/v1/cancer/localization/analyze', $data);
            if (! $response->successful() || strlen($response->body()) > 1500000) {
                return response()->json(['message' => 'No region was generated. A trained localizer matching this image type is required.'], 503);
            }
            if (! $this->validSchema($response->body(), 'result')) {
                return response()->json(['message' => 'The localization response failed validation. No overlay was accepted.'], 502);
            }
            $result = $response->json();
            $consistent = $result['input_sha256'] === hash('sha256', $raw) && $result['modality'] === $data['modality']
                && $result['target'] === ($data['modality'] === 'histology_he' ? 'tumour-nuclei' : 'lesion');
            $proposed = $result['outcome'] === 'regions-proposed';
            $rejected = $result['image_checks']['decision'] === 'rejected';
            $consistent = $consistent && ($result['outcome'] === 'input-rejected') === $rejected;
            if ($proposed) {
                $mask = $result['mask'];
                $consistent = $consistent && is_array($mask) && $result['area_fraction'] > 0;
                if (is_array($mask)) {
                    $foreground = 0;
                    foreach ($mask['counts'] as $index => $count) {
                        $consistent = $consistent && ($index === 0 || $count > 0);
                        if ($index % 2 === 1) {
                            $foreground += $count;
                        }
                    }
                    $pixels = $mask['width'] * $mask['height'];
                    $consistent = $consistent && array_sum($mask['counts']) === $pixels
                        && abs($foreground / $pixels - $result['area_fraction']) <= .000001;
                }
            } else {
                $consistent = $consistent && $result['mask'] === null && $result['area_fraction'] == 0;
            }
            foreach ($result['image_checks']['findings'] as $finding) {
                if ($finding['severity'] === 'limiting') {
                    $consistent = $consistent && in_array($result['outcome'], ['input-rejected', 'inconclusive'], true);
                }
            }
            if (! $consistent) {
                return response()->json(['message' => 'The region mask did not match this image. No overlay was accepted.'], 502);
            }

            return response()->json($result);
        } catch (Throwable) {
            return response()->json(['message' => 'The local outline model is unavailable. No region was generated.'], 503);
        }
    }

    private function validSchema(string $body, string $kind): bool
    {
        $schema = json_decode(file_get_contents(base_path('../contracts/cancer-localization-'.$kind.'.schema.json')));

        return (new Validator)->validate(json_decode($body), $schema)->isValid();
    }
}

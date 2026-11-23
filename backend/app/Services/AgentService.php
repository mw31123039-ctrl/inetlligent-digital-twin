<?php

namespace App\Services;

use Illuminate\Http\Client\PendingRequest;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Opis\JsonSchema\Validator;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Throwable;

/**
 * Client for the private HumanTwin agent runtime. Every run result is checked against the shared JSON
 * Schema, bound to the request that produced it and limited to approved source hosts before it can reach
 * a browser or the database. Progress events carry identifiers and timings only.
 */
class AgentService
{
    public const UNAVAILABLE = 'The agent service is unavailable. No result was generated. For severe or sudden symptoms, seek urgent medical help.';

    public const REJECTED = 'The request was rejected. Check the selected body area and the attachment.';

    public const AGENTS = ['orchestrator', 'safety', 'intake', 'evidence', 'imaging', 'dental', 'twin', 'critic', 'reporter'];

    private const INVALID = 'The agent run failed validation. No result was accepted.';

    private const EVENT_KEYS = ['type', 'seq', 'kind', 'agent', 'tool', 'status', 'ms'];

    private const MAX_RESULT_BYTES = 400000;

    private function client(?float $timeout = null): PendingRequest
    {
        return Http::timeout($timeout ?? config('ai.timeout'))->connectTimeout(3)
            ->withHeaders(['X-Service-Key' => config('ai.key')])->acceptJson();
    }

    /**
     * @return array{available: bool, brains: array<int, array<string, mixed>>}
     */
    public function status(): array
    {
        try {
            $response = $this->client(3)->get(config('ai.url').'/health');
            if ($response->successful() && $response->json('agents') === true) {
                return ['available' => true, 'brains' => $this->catalog()['brains']];
            }
        } catch (Throwable) {
        }

        return ['available' => false, 'brains' => []];
    }

    /**
     * @return array<string, mixed>
     */
    public function catalog(): array
    {
        return Cache::remember('agent-catalog', 60, function () {
            try {
                $response = $this->client(8)->get(config('ai.url').'/v1/agents/catalog');
            } catch (Throwable) {
                abort(503, 'The agent catalogue is unavailable.');
            }
            abort_if(! $response->successful() || strlen($response->body()) > 200000, 503, 'The agent catalogue is unavailable.');
            $schema = json_decode(file_get_contents(base_path('../contracts/agents/agent-catalog.schema.json')));
            $decoded = json_decode($response->body());
            abort_unless(is_object($decoded) && (new Validator)->setMaxErrors(1)->validate($decoded, $schema)->isValid(), 502, 'The agent catalogue failed validation.');

            return $response->json();
        });
    }

    /**
     * @param  array<string, mixed>  $payload
     * @return array<string, mixed>
     */
    public function run(array $payload): array
    {
        $this->extendTimeLimit();
        try {
            $response = $this->client((float) config('ai.agent_run_timeout'))->post(config('ai.url').'/v1/agents/run', $payload);
        } catch (Throwable) {
            abort(503, self::UNAVAILABLE);
        }
        abort_if($response->status() === 422, 422, self::REJECTED);
        abort_if(! $response->successful() || strlen($response->body()) > self::MAX_RESULT_BYTES, 503, self::UNAVAILABLE);

        return $this->validated(json_decode($response->body()), $payload);
    }

    /**
     * Stream progress events from the runtime. Only the final, validated run is returned; events carry
     * no health content and are forwarded only after every field passed a strict check.
     *
     * @param  array<string, mixed>  $payload
     * @param  callable(array{seq: int, kind: string, agent: string, tool: string|null, status: string|null, ms: int|float|null}): void  $onEvent
     * @return array<string, mixed>
     */
    public function streamRun(array $payload, callable $onEvent): array
    {
        $this->extendTimeLimit();
        try {
            $response = $this->client((float) config('ai.agent_run_timeout'))->withOptions(['stream' => true])->accept('application/x-ndjson')
                ->post(config('ai.url').'/v1/agents/run/stream', $payload);
        } catch (Throwable) {
            abort(503, self::UNAVAILABLE);
        }
        abort_if($response->status() === 422, 422, self::REJECTED);
        abort_unless($response->successful(), 503, self::UNAVAILABLE);
        $body = $response->toPsrResponse()->getBody();
        $buffer = '';
        $size = 0;
        try {
            while (! $body->eof()) {
                $chunk = $body->read(8192);
                $size += strlen($chunk);
                abort_if($size > 500000, 503, self::UNAVAILABLE);
                $buffer .= $chunk;
                while (($position = strpos($buffer, "\n")) !== false) {
                    $line = substr($buffer, 0, $position);
                    $buffer = substr($buffer, $position + 1);
                    $result = $this->handleLine($line, $payload, $onEvent);
                    if ($result !== null) {
                        return $result;
                    }
                }
            }
            $result = $this->handleLine($buffer, $payload, $onEvent);
        } catch (HttpException $exception) {
            throw $exception;
        } catch (Throwable) {
            abort(503, self::UNAVAILABLE);
        }
        abort_if($result === null, 503, self::UNAVAILABLE);

        return $result;
    }

    /**
     * @param  array<string, mixed>  $payload
     * @param  callable(array<string, mixed>): void  $onEvent
     * @return array<string, mixed>|null
     */
    private function handleLine(string $line, array $payload, callable $onEvent): ?array
    {
        if (trim($line) === '') {
            return null;
        }
        // Decoded as objects so an empty JSON object in the run is not mistaken for an empty list.
        $event = json_decode($line);
        abort_unless(is_object($event) && is_string($event->type ?? null), 503, self::UNAVAILABLE);
        if ($event->type === 'event') {
            $onEvent($this->event(get_object_vars($event)));

            return null;
        }
        if ($event->type === 'result' && is_object($event->run ?? null)) {
            return $this->validated($event->run, $payload);
        }
        abort_if($event->type === 'error' && ($event->status ?? 0) === 422, 422, self::REJECTED);
        abort(503, self::UNAVAILABLE);
    }

    /**
     * Only identifiers and timings that match the event contract are forwarded; anything else ends the run.
     *
     * @param  array<string, mixed>  $event
     * @return array{seq: int, kind: string, agent: string, tool: string|null, status: string|null, ms: int|float|null}
     */
    private function event(array $event): array
    {
        $seq = $event['seq'] ?? null;
        $kind = $event['kind'] ?? null;
        $agent = $event['agent'] ?? null;
        $tool = $event['tool'] ?? null;
        $status = $event['status'] ?? null;
        $ms = $event['ms'] ?? null;
        $accepted = array_diff(array_keys($event), self::EVENT_KEYS) === []
            && is_int($seq) && $seq >= 0
            && is_string($kind) && preg_match('/\A[a-z_]{3,24}\z/', $kind) === 1
            && in_array($agent, self::AGENTS, true)
            && ($tool === null || (is_string($tool) && preg_match('/\A[a-z][a-z0-9_]{1,47}\z/', $tool) === 1))
            && ($status === null || (is_string($status) && preg_match('/\A[a-z_]{2,24}\z/', $status) === 1))
            && ($ms === null || ((is_int($ms) || is_float($ms)) && $ms >= 0));
        abort_unless($accepted, 503, self::UNAVAILABLE);

        return ['seq' => $seq, 'kind' => $kind, 'agent' => $agent, 'tool' => $tool, 'status' => $status, 'ms' => $ms];
    }

    /**
     * @param  array<string, mixed>  $payload
     * @return array<string, mixed>
     */
    private function validated(mixed $decoded, array $payload): array
    {
        $schema = json_decode(file_get_contents(base_path('../contracts/agents/agent-run-result.schema.json')));
        if (! is_object($decoded) || ! (new Validator)->setMaxErrors(1)->validate($decoded, $schema)->isValid()) {
            abort(502, self::INVALID);
        }
        $body = json_encode($decoded, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        abort_if(strlen($body) > self::MAX_RESULT_BYTES, 502, self::INVALID);
        $data = json_decode($body, true, flags: JSON_THROW_ON_ERROR);
        abort_unless($data['run_id'] === $payload['run_id'] && $data['locale'] === $payload['locale'], 502, self::INVALID);
        // An image is processed in memory for one run only: a result must never carry one back.
        $image = $payload['image']['image_data_url'] ?? null;
        abort_if(stripos($body, 'data:image') !== false || (is_string($image) && str_contains($body, substr($image, 23, 96))), 502, 'The agent run returned image data. No result was accepted.');
        abort_if($payload['brain'] === 'local' && ($data['brain']['kind'] !== 'local' || $data['brain']['external_requests'] !== false), 502, 'The agent run reported external processing that was not permitted. No result was accepted.');
        $hosts = $this->allowedHosts();
        foreach ($data['citations'] ?? [] as $citation) {
            // Strict shape first: no credentials, port, backslash or whitespace that parsers could read differently.
            $approved = preg_match('#\Ahttps://([a-z0-9.\-]+)(?:[/?\#][^\s\\\\\x00-\x1f\x7f]*)?\z#', $citation['url'], $match) === 1 && in_array($match[1], $hosts, true);
            abort_unless($approved, 502, 'The agent run cited an unapproved source. No result was accepted.');
        }

        return $data;
    }

    /**
     * Hosts of the approved clinical source registry plus the sources of the curated cancer reference library.
     *
     * @return array<int, string>
     */
    private function allowedHosts(): array
    {
        $registry = base_path('../contracts/clinical/sources.v1.json');
        $library = base_path('../contracts/cancer-knowledge.v1.json');

        return Cache::rememberForever('agent-citation-hosts:'.filemtime($registry).':'.filemtime($library), function () use ($registry, $library) {
            $hosts = json_decode(file_get_contents($registry), true)['policy']['allowed_hosts'];
            $knowledge = json_decode(file_get_contents($library), true);
            $urls = [];
            foreach ($knowledge['topics'] as $topic) {
                array_push($urls, $topic['source'] ?? null, $topic['symptomSource'] ?? null);
            }
            foreach ($knowledge['faqs'] as $entry) {
                array_push($urls, ...array_values($entry['sources'] ?? []));
            }
            foreach ($urls as $url) {
                $parts = is_string($url) ? parse_url($url) : false;
                if (is_array($parts) && ($parts['scheme'] ?? '') === 'https' && isset($parts['host'])) {
                    $hosts[] = $parts['host'];
                }
            }

            return array_values(array_unique($hosts));
        });
    }

    /**
     * A run may legitimately outlast PHP's default request time limit (image models, an optional planner).
     */
    private function extendTimeLimit(): void
    {
        if (! app()->runningInConsole() && function_exists('set_time_limit')) {
            set_time_limit((int) config('ai.agent_run_timeout') + 30);
        }
    }
}

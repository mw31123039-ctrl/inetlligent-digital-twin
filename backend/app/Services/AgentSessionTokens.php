<?php

namespace App\Services;

use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Throwable;

/**
 * Draft agent sessions live in an encrypted, owner-bound client token. The database keeps only the
 * session id, owner, revision and expiry, so no draft health content is stored before consent.
 */
class AgentSessionTokens
{
    public const KIND = 'agent-v1';

    /**
     * @param  array<string, mixed>  $state
     */
    public function encode(array $state): string
    {
        return Crypt::encryptString(json_encode($state, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
    }

    /**
     * @return array<string, mixed>
     */
    public function decode(string $token, int $userId, string $id): array
    {
        try {
            $state = json_decode(Crypt::decryptString($token), true, flags: JSON_THROW_ON_ERROR);
        } catch (Throwable) {
            abort(422, 'Invalid session token. Start a new session.');
        }
        abort_unless(is_array($state) && ($state['user_id'] ?? null) === $userId && ($state['id'] ?? null) === $id && ($state['kind'] ?? null) === self::KIND, 404);
        $session = DB::table('agent_sessions')->where('id', $id)->where('user_id', $userId)->first();
        abort_unless($session && now()->lt($session->expires_at), 410, 'This session expired or was deleted. Start a new session.');
        abort_unless((int) $session->revision === $state['revision'], 409, 'This session has changed. Start a new session if the last reply was lost.');

        return $state;
    }

    public function advance(string $id, int $userId, int $revision): bool
    {
        return DB::table('agent_sessions')->where('id', $id)->where('user_id', $userId)->where('revision', $revision)
            ->update(['revision' => $revision + 1]) === 1;
    }
}

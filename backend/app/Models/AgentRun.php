<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;

/**
 * A consented snapshot of an agent session: its turns and the last validated run. Never contains an image.
 *
 * @property array{turns: array<int, array{role: string, text: string}>, run: array<string, mixed>, locale: string} $payload
 */
class AgentRun extends Model
{
    use HasUuids;

    protected $guarded = [];

    protected function casts(): array
    {
        return ['payload' => 'encrypted:array', 'consented_at' => 'datetime'];
    }
}

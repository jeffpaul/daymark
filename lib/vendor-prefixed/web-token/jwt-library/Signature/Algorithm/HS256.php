<?php

declare(strict_types=1);

namespace Daymark\Vendor\Jose\Component\Signature\Algorithm;

use Daymark\Vendor\Jose\Component\Core\Exception\InvalidKeyException;
use Daymark\Vendor\Jose\Component\Core\JWK;
use Override;
use function strlen;

final readonly class HS256 extends HMAC
{
    #[Override]
    public function name(): string
    {
        return 'HS256';
    }

    #[Override]
    protected function getHashAlgorithm(): string
    {
        return 'sha256';
    }

    #[Override]
    protected function getKey(JWK $key): string
    {
        $k = parent::getKey($key);
        if (strlen($k) < 32) {
            throw new InvalidKeyException('Invalid key length.');
        }

        return $k;
    }
}

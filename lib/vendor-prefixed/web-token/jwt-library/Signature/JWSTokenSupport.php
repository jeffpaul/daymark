<?php

declare(strict_types=1);

namespace Daymark\Vendor\Jose\Component\Signature;

use Daymark\Vendor\Jose\Component\Checker\TokenTypeSupport;
use Daymark\Vendor\Jose\Component\Core\Exception\InvalidArgumentException;
use Daymark\Vendor\Jose\Component\Core\JWT;
use Override;

final class JWSTokenSupport implements TokenTypeSupport
{
    #[Override]
    public function supports(JWT $jwt): bool
    {
        return $jwt instanceof JWS;
    }

    /**
     * @param array<string, mixed> $protectedHeader
     * @param array<string, mixed> $unprotectedHeader
     */
    #[Override]
    public function retrieveTokenHeaders(JWT $jwt, int $index, array &$protectedHeader, array &$unprotectedHeader): void
    {
        if (! $jwt instanceof JWS) {
            return;
        }

        if ($index > $jwt->countSignatures()) {
            throw new InvalidArgumentException('Unknown signature index.');
        }
        $protectedHeader = $jwt->getSignature($index)
            ->getProtectedHeader();
        $unprotectedHeader = $jwt->getSignature($index)
            ->getHeader();
    }
}

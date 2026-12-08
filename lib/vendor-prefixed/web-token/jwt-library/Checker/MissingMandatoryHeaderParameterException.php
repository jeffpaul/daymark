<?php

declare(strict_types=1);

namespace Daymark\Vendor\Jose\Component\Checker;

use Exception;
use Daymark\Vendor\Jose\Component\Core\Exception\JoseException;

class MissingMandatoryHeaderParameterException extends Exception implements JoseException
{
    /**
     * @param string[] $parameters
     */
    public function __construct(
        string $message,
        private readonly array $parameters
    ) {
        parent::__construct($message);
    }

    /**
     * @return string[]
     */
    public function getParameters(): array
    {
        return $this->parameters;
    }
}

<?php
/**
 * Photo looks: the composer's filters.
 *
 * A look is one short recipe of colour steps, written once here. GD runs
 * the steps as they are. Imagick and the app use the same recipe folded
 * into colour matrices, so the preview on the phone and the photo the site
 * makes come from one definition.
 *
 * In code this is a "look", because "filter" already means a hook in
 * WordPress. The word a person reads is "Filter".
 *
 * @package Daymark
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * The looks, and the maths that turns a recipe into matrices. No image work.
 */
class Daymark_Image_Looks {

	/**
	 * The look that means "no look": the photo as it is.
	 */
	const NONE = 'original';

	/**
	 * Each look's recipe, in the order the app shows them.
	 *
	 * Steps work on a colour's red, green and blue from 0 to 1, with
	 * L = 0.299 r + 0.587 g + 0.114 b:
	 *
	 * - gray( p ): c = ( 1 - p/100 ) c + ( p/100 ) L
	 * - vivid( p, k ): x = ( 1 - p/100 ) c + ( p/100 )( 1 - L ), then contrast( k ) on x
	 * - tint( R, G, B ): c = c * ( R, G, B ) / 255
	 * - contrast( k ): c = K ( c - 0.5 ) + 0.5, with K = ( ( 100 - k ) / 100 ) squared
	 * - offset( R, G, B ): c = c + ( R, G, B ) / 255
	 * - gamma( g ): c = c ^ ( 1 / g )
	 *
	 * Every setting but gamma's is a whole number, because these are the
	 * steps GD does natively. A step that clips (contrast) comes late in a
	 * recipe, or GD's result drifts from the folded matrices.
	 *
	 * @var array<string, array<int, array>>
	 */
	const RECIPES = array(
		'vivid'  => array(
			array( 'vivid', 22, -38 ),
			array( 'offset', 4, 4, 4 ),
		),
		'warm'   => array(
			array( 'tint', 255, 230, 188 ),
			array( 'offset', 14, 10, 6 ),
			array( 'contrast', -6 ),
		),
		'cool'   => array(
			array( 'tint', 198, 226, 255 ),
			array( 'offset', 6, 8, 12 ),
			array( 'contrast', -5 ),
		),
		'bright' => array(
			array( 'gamma', 1.4 ),
			array( 'vivid', 8, -10 ),
			array( 'offset', 3, 3, 3 ),
		),
		'fade'   => array(
			array( 'gray', 30 ),
			array( 'contrast', 18 ),
			array( 'offset', 24, 24, 24 ),
		),
		'bold'   => array(
			array( 'gray', 15 ),
			array( 'gamma', 0.86 ),
			array( 'contrast', -18 ),
		),
		'mono'   => array(
			array( 'gray', 100 ),
			array( 'contrast', -12 ),
		),
	);

	/**
	 * How many settings each step takes.
	 *
	 * @var array<string, int>
	 */
	const STEP_SETTINGS = array(
		'gray'     => 1,
		'vivid'    => 2,
		'tint'     => 3,
		'contrast' => 1,
		'offset'   => 3,
		'gamma'    => 1,
	);

	/**
	 * The weights GD's grayscale gives red, green and blue.
	 *
	 * @var float[]
	 */
	const LUMA = array( 0.299, 0.587, 0.114 );

	/**
	 * Tidy a look id: one this site knows, or "original".
	 *
	 * @param mixed $raw What a save sent, or what was stored.
	 * @return string
	 */
	public static function sanitize( $raw ): string {
		return is_string( $raw ) && isset( self::RECIPES[ $raw ] ) ? $raw : self::NONE;
	}

	/**
	 * A look's recipe.
	 *
	 * @param string $look Look id.
	 * @return array<int, array> Steps; empty for "original" or an unknown id.
	 */
	public static function steps( string $look ): array {
		return self::RECIPES[ $look ] ?? array();
	}

	/**
	 * Whether every step is one a recipe may hold, with the settings it needs.
	 *
	 * Both image editors check a recipe with this before they touch a photo.
	 *
	 * @param array $steps A recipe.
	 * @return bool
	 */
	public static function steps_are_known( array $steps ): bool {
		foreach ( $steps as $step ) {
			if ( ! is_array( $step ) || ! isset( $step[0], self::STEP_SETTINGS[ $step[0] ] ) ) {
				return false;
			}

			$settings = array_slice( $step, 1 );

			if ( count( $settings ) !== self::STEP_SETTINGS[ $step[0] ] || array_filter( $settings, 'is_numeric' ) !== $settings ) {
				return false;
			}

			if ( 'gamma' === $step[0] && $step[1] <= 0 ) {
				return false;
			}
		}

		return true;
	}

	/**
	 * A look's recipe, folded.
	 *
	 * @param string $look Look id.
	 * @return array<int, array> See fold().
	 */
	public static function segments( string $look ): array {
		return self::fold( self::steps( $look ) );
	}

	/**
	 * The looks as the app needs them: an id and the folded recipe each.
	 *
	 * @return array<int, array{id: string, segments: array}>
	 */
	public static function app_config(): array {
		$looks = array();

		foreach ( array_keys( self::RECIPES ) as $look ) {
			$looks[] = array(
				'id'       => $look,
				'segments' => self::segments( $look ),
			);
		}

		return $looks;
	}

	/**
	 * Fold a recipe into colour matrices.
	 *
	 * Every step but gamma is a straight-line change, c' = A c + o, so a
	 * run of them is one 3 by 4 matrix (three coefficients and an offset
	 * per row). Gamma is a curve, so it ends the run before it and stands
	 * on its own.
	 *
	 * @param array<int, array> $steps A recipe.
	 * @return array<int, array> A list of array( 'matrix', float[3][4] ) and
	 *                           array( 'gamma', float ), where the float is
	 *                           the exponent, 1 / g. Rounded to 6 places.
	 */
	public static function fold( array $steps ): array {
		$segments = array();
		$matrix   = null;

		foreach ( $steps as $step ) {
			if ( 'gamma' === $step[0] ) {
				if ( null !== $matrix ) {
					$segments[] = array( 'matrix', self::rounded( $matrix ) );
					$matrix     = null;
				}

				$segments[] = array( 'gamma', round( 1 / $step[1], 6 ) );
				continue;
			}

			list( $a, $o ) = self::step_matrix( $step );
			$matrix        = self::then( $matrix ?? self::identity(), $a, $o );
		}

		if ( null !== $matrix ) {
			$segments[] = array( 'matrix', self::rounded( $matrix ) );
		}

		return $segments;
	}

	/**
	 * One straight-line step as c' = A c + o.
	 *
	 * @param array $step A step other than gamma.
	 * @return array{0: float[][], 1: float[]} A (3 by 3) and o.
	 */
	private static function step_matrix( array $step ): array {
		$a = array( array( 1.0, 0.0, 0.0 ), array( 0.0, 1.0, 0.0 ), array( 0.0, 0.0, 1.0 ) );
		$o = array( 0.0, 0.0, 0.0 );

		switch ( $step[0] ) {
			case 'gray':
				$p = $step[1] / 100;

				for ( $row = 0; $row < 3; $row++ ) {
					for ( $col = 0; $col < 3; $col++ ) {
						$a[ $row ][ $col ] = ( 1 - $p ) * $a[ $row ][ $col ] + $p * self::LUMA[ $col ];
					}
				}
				break;

			case 'vivid':
				$p = $step[1] / 100;
				$k = self::contrast_factor( $step[2] );

				for ( $row = 0; $row < 3; $row++ ) {
					for ( $col = 0; $col < 3; $col++ ) {
						$a[ $row ][ $col ] = $k * ( ( 1 - $p ) * $a[ $row ][ $col ] - $p * self::LUMA[ $col ] );
					}

					$o[ $row ] = $k * $p + 0.5 * ( 1 - $k );
				}
				break;

			case 'tint':
				for ( $row = 0; $row < 3; $row++ ) {
					$a[ $row ][ $row ] = $step[ $row + 1 ] / 255;
				}
				break;

			case 'contrast':
				$k = self::contrast_factor( $step[1] );

				for ( $row = 0; $row < 3; $row++ ) {
					$a[ $row ][ $row ] = $k;
					$o[ $row ]         = 0.5 * ( 1 - $k );
				}
				break;

			case 'offset':
				for ( $row = 0; $row < 3; $row++ ) {
					$o[ $row ] = $step[ $row + 1 ] / 255;
				}
				break;
		}

		return array( $a, $o );
	}

	/**
	 * What GD's contrast setting multiplies a colour's distance from mid gray by.
	 *
	 * @param int|float $k GD's contrast setting; negative means more contrast.
	 * @return float
	 */
	private static function contrast_factor( $k ): float {
		$factor = ( 100 - $k ) / 100;

		return $factor * $factor;
	}

	/**
	 * The matrix that changes nothing.
	 *
	 * @return float[][] 3 by 4.
	 */
	private static function identity(): array {
		return array(
			array( 1.0, 0.0, 0.0, 0.0 ),
			array( 0.0, 1.0, 0.0, 0.0 ),
			array( 0.0, 0.0, 1.0, 0.0 ),
		);
	}

	/**
	 * A matrix followed by one more step.
	 *
	 * @param float[][] $matrix 3 by 4, what has been folded so far.
	 * @param float[][] $a      The step's 3 by 3 part.
	 * @param float[]   $o      The step's offset.
	 * @return float[][] 3 by 4.
	 */
	private static function then( array $matrix, array $a, array $o ): array {
		$out = array();

		for ( $row = 0; $row < 3; $row++ ) {
			for ( $col = 0; $col < 4; $col++ ) {
				$sum = 0.0;

				for ( $i = 0; $i < 3; $i++ ) {
					$sum += $a[ $row ][ $i ] * $matrix[ $i ][ $col ];
				}

				$out[ $row ][ $col ] = $sum;
			}

			$out[ $row ][3] += $o[ $row ];
		}

		return $out;
	}

	/**
	 * A matrix with each value rounded to 6 places.
	 *
	 * @param float[][] $matrix 3 by 4.
	 * @return float[][]
	 */
	private static function rounded( array $matrix ): array {
		foreach ( $matrix as $row => $values ) {
			foreach ( $values as $col => $value ) {
				// Adding 0.0 turns a rounded "-0.0" into 0.0, so the app's copy has no minus zero.
				$matrix[ $row ][ $col ] = round( $value, 6 ) + 0.0;
			}
		}

		return $matrix;
	}
}

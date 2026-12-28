<?php
/**
 * WordPress's GD image editor, plus one method that gives a photo a look.
 *
 * Loaded only from Daymark_Image_Edit::look_editors(), after WordPress's
 * own editor classes, so nothing here runs on a request that edits no photo.
 *
 * @package Daymark
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Runs a look's recipe with GD's own steps, keeping a photo's transparency.
 */
class Daymark_Image_Editor_GD extends WP_Image_Editor_GD {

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
	 * Whether this server's GD can run a recipe.
	 *
	 * @param array $args What the editor is wanted for.
	 * @return bool
	 */
	public static function test( $args = array() ) {
		return parent::test( $args )
			&& function_exists( 'imagefilter' )
			&& function_exists( 'imagecopymerge' )
			&& function_exists( 'imagegammacorrect' )
			&& function_exists( 'imagelayereffect' )
			&& defined( 'IMG_EFFECT_MULTIPLY' );
	}

	/**
	 * Give the loaded photo a look.
	 *
	 * The recipe is run on a copy, which takes the photo's place only when
	 * every step worked, so a failure leaves the photo as it was.
	 *
	 * @param array<int, array> $steps A recipe from Daymark_Image_Looks::steps().
	 * @return true|WP_Error
	 */
	public function daymark_look( array $steps ) {
		if ( ! $this->image || ! self::steps_are_known( $steps ) ) {
			return new WP_Error( 'daymark_look_failed', __( 'The filter could not be added to this photo.', 'daymark' ) );
		}

		if ( ! $steps ) {
			return true;
		}

		// A recipe needs every colour to be free to change, which a palette can't give.
		if ( ! imageistruecolor( $this->image ) ) {
			imagepalettetotruecolor( $this->image );
			imagealphablending( $this->image, false );
			imagesavealpha( $this->image, true );
		}

		$width  = imagesx( $this->image );
		$height = imagesy( $this->image );
		$work   = $this->plain_copy( $width, $height );

		if ( ! $work || ! self::run( $work, $steps, $width, $height ) ) {
			return new WP_Error( 'daymark_look_failed', __( 'The filter could not be added to this photo.', 'daymark' ) );
		}

		// GD's blend and multiply steps need solid colours, so the copy had
		// its transparency dropped. Put each pixel's own back.
		if ( 'image/jpeg' !== $this->mime_type ) {
			self::copy_transparency( $this->image, $work, $width, $height );
		}

		imagealphablending( $work, false );
		imagesavealpha( $work, true );

		$this->image = $work;

		return true;
	}

	/**
	 * Whether every step is one this class can run, with the settings it needs.
	 *
	 * @param array $steps A recipe.
	 * @return bool
	 */
	private static function steps_are_known( array $steps ): bool {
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
	 * A copy of the photo's colours with every pixel solid.
	 *
	 * @param int $width  Photo width.
	 * @param int $height Photo height.
	 * @return GdImage|false
	 */
	private function plain_copy( int $width, int $height ) {
		$copy = imagecreatetruecolor( $width, $height );

		if ( ! $copy ) {
			return false;
		}

		imagealphablending( $copy, false );

		// GD's copy skips pixels of a photo's declared see-through colour,
		// so start from that colour and the copy still matches everywhere.
		$clear = imagecolortransparent( $this->image );

		if ( $clear >= 0 ) {
			imagefilledrectangle( $copy, 0, 0, $width - 1, $height - 1, $clear & 0xFFFFFF );
		}

		if ( ! imagecopy( $copy, $this->image, 0, 0, 0, 0, $width, $height ) ) {
			return false;
		}

		// Colorize by nothing, with the alpha pushed to solid: GD's own way to drop transparency.
		if ( ! imagefilter( $copy, IMG_FILTER_COLORIZE, 0, 0, 0, -127 ) ) {
			return false;
		}

		return $copy;
	}

	/**
	 * Run a recipe on a solid image.
	 *
	 * @param GdImage $image  The image to change.
	 * @param array   $steps  A recipe already checked by steps_are_known().
	 * @param int     $width  Image width.
	 * @param int     $height Image height.
	 * @return bool False when GD refused a step.
	 */
	private static function run( $image, array $steps, int $width, int $height ): bool {
		foreach ( $steps as $step ) {
			switch ( $step[0] ) {
				case 'gray':
				case 'vivid':
					$gray = imagecreatetruecolor( $width, $height );

					if ( ! $gray
						|| ! imagecopy( $gray, $image, 0, 0, 0, 0, $width, $height )
						|| ! imagefilter( $gray, IMG_FILTER_GRAYSCALE )
						|| ( 'vivid' === $step[0] && ! imagefilter( $gray, IMG_FILTER_NEGATE ) )
						|| ! imagecopymerge( $image, $gray, 0, 0, 0, 0, $width, $height, (int) $step[1] )
					) {
						return false;
					}

					unset( $gray );

					if ( 'vivid' === $step[0] && ! imagefilter( $image, IMG_FILTER_CONTRAST, (int) $step[2] ) ) {
						return false;
					}
					break;

				case 'tint':
					imagelayereffect( $image, IMG_EFFECT_MULTIPLY );
					$filled = imagefilledrectangle( $image, 0, 0, $width - 1, $height - 1, imagecolorallocate( $image, (int) $step[1], (int) $step[2], (int) $step[3] ) );
					imagelayereffect( $image, IMG_EFFECT_REPLACE );

					if ( ! $filled ) {
						return false;
					}
					break;

				case 'contrast':
					if ( ! imagefilter( $image, IMG_FILTER_CONTRAST, (int) $step[1] ) ) {
						return false;
					}
					break;

				case 'offset':
					if ( ! imagefilter( $image, IMG_FILTER_COLORIZE, (int) $step[1], (int) $step[2], (int) $step[3] ) ) {
						return false;
					}
					break;

				case 'gamma':
					if ( ! imagegammacorrect( $image, 1.0, (float) $step[1] ) ) {
						return false;
					}
					break;
			}
		}

		return true;
	}

	/**
	 * Give each pixel of one image the transparency the same pixel has in another.
	 *
	 * Reads every pixel, so a photo with no transparency costs one pass
	 * and changes nothing.
	 *
	 * @param GdImage $from   The photo as it was, true colour.
	 * @param GdImage $to     The solid copy with the look.
	 * @param int     $width  Width of both.
	 * @param int     $height Height of both.
	 */
	private static function copy_transparency( $from, $to, int $width, int $height ): void {
		imagealphablending( $to, false );

		for ( $y = 0; $y < $height; $y++ ) {
			for ( $x = 0; $x < $width; $x++ ) {
				$alpha = imagecolorat( $from, $x, $y ) & 0x7F000000;

				if ( $alpha ) {
					imagesetpixel( $to, $x, $y, ( imagecolorat( $to, $x, $y ) & 0xFFFFFF ) | $alpha );
				}
			}
		}
	}
}

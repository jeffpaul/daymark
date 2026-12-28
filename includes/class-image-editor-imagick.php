<?php
/**
 * WordPress's Imagick image editor, plus one method that gives a photo a look.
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
 * Runs a look's recipe as colour matrices, which keep a photo's transparency.
 */
class Daymark_Image_Editor_Imagick extends WP_Image_Editor_Imagick {

	/**
	 * Whether this server's Imagick can run a recipe.
	 *
	 * @param array $args What the editor is wanted for.
	 * @return bool
	 */
	public static function test( $args = array() ) {
		return parent::test( $args )
			&& method_exists( 'Imagick', 'colorMatrixImage' )
			&& method_exists( 'Imagick', 'gammaImage' );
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
		if ( ! $this->image instanceof Imagick || ! Daymark_Image_Looks::steps_are_known( $steps ) ) {
			return new WP_Error( 'daymark_look_failed', __( 'The filter could not be added to this photo.', 'daymark' ) );
		}

		if ( ! $steps ) {
			return true;
		}

		try {
			$work = clone $this->image;

			// A one-channel or print-colour photo has no red, green and blue to change yet.
			if ( Imagick::COLORSPACE_SRGB !== $work->getImageColorspace() ) {
				$work->transformImageColorspace( Imagick::COLORSPACE_SRGB );
			}

			foreach ( Daymark_Image_Looks::fold( $steps ) as $segment ) {
				if ( 'gamma' === $segment[0] ) {
					// The segment holds the exponent, c ^ e. Imagick takes the gamma, c ^ ( 1 / gamma ).
					$work->gammaImage( 1 / $segment[1], Imagick::CHANNEL_RED | Imagick::CHANNEL_GREEN | Imagick::CHANNEL_BLUE );
					continue;
				}

				// Six by six: red, green, blue, black, alpha, then what is added.
				$matrix = array();

				foreach ( $segment[1] as $row ) {
					array_push( $matrix, $row[0], $row[1], $row[2], 0, 0, $row[3] );
				}

				// Black, alpha and the last row stay as they are.
				array_push( $matrix, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1 );

				$work->colorMatrixImage( $matrix );
			}
		} catch ( Exception $e ) {
			return new WP_Error( 'daymark_look_failed', __( 'The filter could not be added to this photo.', 'daymark' ) );
		}

		$this->image->clear();
		$this->image = $work;

		return true;
	}
}

<?php
/**
 * Photo looks (the composer's filters): the recipes, and how one recipe
 * folds into the colour matrices Imagick and the app use.
 *
 * @package Daymark
 */

/**
 * Daymark_Image_Looks.
 */
class Test_Image_Looks extends WP_UnitTestCase {

	public function test_a_look_is_tidied_to_a_known_id(): void {
		$this->assertSame( 'vivid', Daymark_Image_Looks::sanitize( 'vivid' ) );
		$this->assertSame( 'original', Daymark_Image_Looks::sanitize( 'sepia' ) );
		$this->assertSame( 'original', Daymark_Image_Looks::sanitize( array( 'vivid' ) ) );
		$this->assertSame( 'original', Daymark_Image_Looks::sanitize( null ) );
	}

	public function test_looks_are_listed_in_display_order(): void {
		$this->assertSame( array( 'vivid', 'warm', 'cool', 'bright', 'fade', 'bold', 'mono' ), array_keys( Daymark_Image_Looks::RECIPES ) );
		$this->assertSame( array(), Daymark_Image_Looks::steps( 'original' ) );
		$this->assertSame( array( array( 'gray', 100 ), array( 'contrast', -12 ) ), Daymark_Image_Looks::steps( 'mono' ) );
	}

	public function test_a_recipe_folds_into_matrices(): void {
		$vivid = Daymark_Image_Looks::segments( 'vivid' );
		$this->assertCount( 1, $vivid );
		$this->assertSame( 'matrix', $vivid[0][0] );
		$this->assertEqualsWithDelta( array( 1.360161, -0.245934, -0.047762, -0.017546 ), $vivid[0][1][0], 0.00001 );
		$this->assertEqualsWithDelta( array( -0.125271, -0.245934, 1.43767, -0.017546 ), $vivid[0][1][2], 0.00001 );

		$bright = Daymark_Image_Looks::segments( 'bright' );
		$this->assertSame( array( 'gamma', 'matrix' ), array_column( $bright, 0 ) );
		$this->assertEqualsWithDelta( 1 / 1.4, $bright[0][1], 0.00001 );
		$this->assertSame( array(), Daymark_Image_Looks::segments( 'original' ) );
		$this->assertSame( $vivid, Daymark_Image_Looks::fold( Daymark_Image_Looks::steps( 'vivid' ) ) );
	}

	public function test_a_gamma_step_in_the_middle_splits_the_recipe(): void {
		$bold = Daymark_Image_Looks::segments( 'bold' );
		$this->assertSame( array( 'matrix', 'gamma', 'matrix' ), array_column( $bold, 0 ) );
		$this->assertEqualsWithDelta( 1 / 0.86, $bold[1][1], 0.00001 );
		// The closing contrast(-18): K = 1.3924 on the diagonal, offset 0.5 * (1 - K).
		$this->assertEqualsWithDelta( array( 1.3924, 0.0, 0.0, -0.1962 ), $bold[2][1][0], 0.00001 );
	}

	public function test_the_app_gets_every_look(): void {
		$config = Daymark_Image_Looks::app_config();
		$this->assertSame( array_keys( Daymark_Image_Looks::RECIPES ), array_column( $config, 'id' ) );
		$this->assertSame( Daymark_Image_Looks::segments( 'fade' ), $config[4]['segments'] );
	}
}

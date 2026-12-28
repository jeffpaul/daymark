<?php
/**
 * Photo looks made on the site: each image library gives a photo the
 * colours its recipe says, keeps a see-through photo see-through, and
 * leaves the photo alone when it can't do a step.
 *
 * @package Daymark
 */

require_once ABSPATH . WPINC . '/class-wp-image-editor.php';
require_once ABSPATH . WPINC . '/class-wp-image-editor-gd.php';
require_once ABSPATH . WPINC . '/class-wp-image-editor-imagick.php';
require_once dirname( __DIR__ ) . '/includes/class-image-editor-gd.php';
require_once dirname( __DIR__ ) . '/includes/class-image-editor-imagick.php';

/**
 * Daymark_Image_Editor_GD and Daymark_Image_Editor_Imagick.
 */
class Test_Image_Editor_Looks extends WP_UnitTestCase {

	/**
	 * The four colours every look is checked on: an orange, a near black,
	 * a near white and a blue.
	 */
	const INPUT = array(
		array( 200, 120, 40 ),
		array( 10, 10, 10 ),
		array( 250, 250, 250 ),
		array( 30, 90, 200 ),
	);

	/**
	 * Temp files to remove afterwards.
	 *
	 * @var string[]
	 */
	private array $files = array();

	public function tear_down(): void {
		foreach ( $this->files as $file ) {
			wp_delete_file( $file );
		}

		parent::tear_down();
	}

	/**
	 * A fresh temp path ending .png.
	 *
	 * @return string
	 */
	private function temp_png(): string {
		$file          = wp_tempnam( 'daymark-look-' );
		$this->files[] = $file;
		$this->files[] = $file . '.png';

		return $file . '.png';
	}

	/**
	 * A true-colour PNG of 8 by 8 blocks in a row, one per colour.
	 *
	 * @param array $colors Each block's red, green and blue.
	 * @param int[] $alphas Each block's GD alpha, 0 (solid) to 127 (clear); solid when left out.
	 * @return string Path.
	 */
	private function strip_png( array $colors, array $alphas = array() ): string {
		$path  = $this->temp_png();
		$image = imagecreatetruecolor( 8 * count( $colors ), 8 );

		imagealphablending( $image, false );
		imagesavealpha( $image, true );

		foreach ( $colors as $i => $color ) {
			$fill = imagecolorallocatealpha( $image, $color[0], $color[1], $color[2], $alphas[ $i ] ?? 0 );
			imagefilledrectangle( $image, 8 * $i, 0, 8 * $i + 7, 7, $fill );
		}

		imagepng( $image, $path );

		return $path;
	}

	/**
	 * An 8-bit palette PNG, 8 by 8, of one gray.
	 *
	 * @param int $gray 0 to 255.
	 * @return string Path.
	 */
	private function palette_png( int $gray ): string {
		$path  = $this->temp_png();
		$image = imagecreate( 8, 8 );

		imagefilledrectangle( $image, 0, 0, 7, 7, imagecolorallocate( $image, $gray, $gray, $gray ) );
		imagepng( $image, $path );

		return $path;
	}

	/**
	 * The centre of each 8 by 8 block of a saved PNG.
	 *
	 * @param string $path A PNG.
	 * @return array[] Each block as array( red, green, blue, alpha ).
	 */
	private function pixels( string $path ): array {
		$image  = imagecreatefrompng( $path );
		$width  = imagesx( $image );
		$pixels = array();

		for ( $x = 4; $x < $width; $x += 8 ) {
			$color    = imagecolorsforindex( $image, imagecolorat( $image, $x, 4 ) );
			$pixels[] = array( $color['red'], $color['green'], $color['blue'], $color['alpha'] );
		}

		return $pixels;
	}

	/**
	 * Each look with what it makes of INPUT's four colours, worked out
	 * from the recipe's own maths.
	 *
	 * @return array[]
	 */
	public function looks(): array {
		return array(
			'vivid'  => array( 'vivid', array( array( 219, 120, 21 ), array( 9, 9, 9 ), array( 255, 255, 255 ), array( 18, 93, 229 ) ) ),
			'warm'   => array( 'warm', array( array( 215, 120, 34 ), array( 9, 8, 7 ), array( 255, 253, 223 ), array( 31, 90, 178 ) ) ),
			'cool'   => array( 'cool', array( array( 183, 117, 41 ), array( 8, 9, 9 ), array( 230, 246, 255 ), array( 26, 88, 211 ) ) ),
			'bright' => array( 'bright', array( array( 215, 141, 55 ), array( 22, 22, 22 ), array( 252, 252, 252 ), array( 46, 113, 217 ) ) ),
			'fade'   => array( 'fade', array( array( 191, 138, 84 ), array( 46, 46, 46 ), array( 241, 241, 241 ), array( 70, 110, 183 ) ) ),
			'bold'   => array( 'bold', array( array( 200, 111, 27 ), array( 0, 0, 0 ), array( 255, 255, 255 ), array( 11, 72, 192 ) ) ),
			'mono'   => array( 'mono', array( array( 135, 135, 135 ), array( 0, 0, 0 ), array( 255, 255, 255 ), array( 81, 81, 81 ) ) ),
		);
	}

	/**
	 * @dataProvider looks
	 *
	 * @param string $look     Look id.
	 * @param array  $expected What each of INPUT's colours becomes.
	 */
	public function test_gd_makes_each_look( string $look, array $expected ): void {
		$editor = new Daymark_Image_Editor_GD( $this->strip_png( self::INPUT ) );
		$this->assertTrue( $editor->load() );
		$this->assertTrue( $editor->daymark_look( Daymark_Image_Looks::steps( $look ) ) );
		$saved = $editor->save( $this->temp_png() );

		foreach ( $this->pixels( $saved['path'] ) as $i => $pixel ) {
			$this->assertEqualsWithDelta( $expected[ $i ], array_slice( $pixel, 0, 3 ), 4, "$look block $i" );
		}
	}

	public function test_gd_keeps_transparency(): void {
		$editor = new Daymark_Image_Editor_GD( $this->strip_png( self::INPUT, array( 0, 127, 64, 0 ) ) );
		$editor->load();
		$this->assertTrue( $editor->daymark_look( Daymark_Image_Looks::steps( 'vivid' ) ) );
		$saved  = $editor->save( $this->temp_png() );
		$pixels = $this->pixels( $saved['path'] );

		$this->assertEqualsWithDelta( array( 0, 127, 64, 0 ), array_column( $pixels, 3 ), 1 );
		$this->assertEqualsWithDelta( array( 219, 120, 21 ), array_slice( $pixels[0], 0, 3 ), 4 );
		$this->assertEqualsWithDelta( array( 18, 93, 229 ), array_slice( $pixels[3], 0, 3 ), 4 );
	}

	public function test_gd_gives_a_half_clear_colour_the_look_too(): void {
		$editor = new Daymark_Image_Editor_GD( $this->strip_png( self::INPUT, array( 64, 64, 64, 64 ) ) );
		$editor->load();
		$this->assertTrue( $editor->daymark_look( Daymark_Image_Looks::steps( 'mono' ) ) );
		$pixel = $this->pixels( $editor->save( $this->temp_png() )['path'] )[0];

		// The orange, half clear, comes out the same gray a solid orange would.
		$this->assertEqualsWithDelta( array( 135, 135, 135 ), array_slice( $pixel, 0, 3 ), 4 );
		$this->assertEqualsWithDelta( 64, $pixel[3], 1 );
	}

	public function test_gd_tints_a_half_clear_colour_like_a_solid_one(): void {
		// Warm starts with a tint, the step GD gets wrong on a see-through pixel.
		$editor = new Daymark_Image_Editor_GD( $this->strip_png( self::INPUT, array( 64, 64, 64, 64 ) ) );
		$editor->load();
		$this->assertTrue( $editor->daymark_look( Daymark_Image_Looks::steps( 'warm' ) ) );
		$pixels = $this->pixels( $editor->save( $this->temp_png() )['path'] );

		$this->assertEqualsWithDelta( array( 215, 120, 34 ), array_slice( $pixels[0], 0, 3 ), 4 );
		$this->assertEqualsWithDelta( array( 31, 90, 178 ), array_slice( $pixels[3], 0, 3 ), 4 );
		$this->assertEqualsWithDelta( array( 64, 64, 64, 64 ), array_column( $pixels, 3 ), 1 );
	}

	public function test_gd_keeps_a_colour_the_photo_declares_see_through(): void {
		// An older kind of PNG: no alpha, one colour named as the see-through one.
		$path  = $this->temp_png();
		$image = imagecreatetruecolor( 16, 8 );
		imagefilledrectangle( $image, 0, 0, 7, 7, imagecolorallocate( $image, 200, 120, 40 ) );
		imagefilledrectangle( $image, 8, 0, 15, 7, imagecolorallocate( $image, 30, 90, 200 ) );
		imagecolortransparent( $image, imagecolorallocate( $image, 200, 120, 40 ) );
		imagepng( $image, $path );

		$editor = new Daymark_Image_Editor_GD( $path );
		$editor->load();
		$this->assertTrue( $editor->daymark_look( Daymark_Image_Looks::steps( 'mono' ) ) );
		$pixels = $this->pixels( $editor->save( $this->temp_png() )['path'] );

		// The named colour takes the look like any other; it is not left black.
		$this->assertEqualsWithDelta( array( 135, 135, 135 ), array_slice( $pixels[0], 0, 3 ), 4 );
		$this->assertEqualsWithDelta( array( 81, 81, 81 ), array_slice( $pixels[1], 0, 3 ), 4 );
	}

	public function test_gd_tints_a_palette_photo(): void {
		// An 8-bit palette PNG of one mid gray, (128,128,128).
		$editor = new Daymark_Image_Editor_GD( $this->palette_png( 128 ) );
		$editor->load();
		$this->assertTrue( $editor->daymark_look( Daymark_Image_Looks::steps( 'warm' ) ) );
		$pixel = $this->pixels( $editor->save( $this->temp_png() )['path'] )[0];

		$this->assertGreaterThan( $pixel[2] + 10, $pixel[0] ); // Red above blue: it is tinted.
	}

	public function test_gd_refuses_a_step_it_does_not_know(): void {
		$editor = new Daymark_Image_Editor_GD( $this->strip_png( self::INPUT ) );
		$editor->load();

		$refused = $editor->daymark_look( array( array( 'gray', 100 ), array( 'blur', 3 ) ) );
		$this->assertWPError( $refused );
		$this->assertSame( 'daymark_look_failed', $refused->get_error_code() );
		$this->assertSame( array( 200, 120, 40 ), array_slice( $this->pixels( $editor->save( $this->temp_png() )['path'] )[0], 0, 3 ) );
	}

	public function test_gd_can_make_looks_here(): void {
		$this->assertTrue( Daymark_Image_Editor_GD::test() );
	}

	/**
	 * The Imagick tests need Imagick; a server without it never loads that editor.
	 */
	private function need_imagick(): void {
		if ( ! extension_loaded( 'imagick' ) ) {
			$this->markTestSkipped( 'Imagick is not loaded.' );
		}
	}

	/**
	 * @dataProvider looks
	 *
	 * @param string $look     Look id.
	 * @param array  $expected What each of INPUT's colours becomes.
	 */
	public function test_imagick_makes_each_look( string $look, array $expected ): void {
		$this->need_imagick();

		$editor = new Daymark_Image_Editor_Imagick( $this->strip_png( self::INPUT ) );
		$this->assertTrue( $editor->load() );
		$this->assertTrue( $editor->daymark_look( Daymark_Image_Looks::steps( $look ) ) );
		$saved = $editor->save( $this->temp_png() );

		foreach ( $this->pixels( $saved['path'] ) as $i => $pixel ) {
			$this->assertEqualsWithDelta( $expected[ $i ], array_slice( $pixel, 0, 3 ), 4, "$look block $i" );
		}
	}

	public function test_imagick_keeps_transparency(): void {
		$this->need_imagick();

		$editor = new Daymark_Image_Editor_Imagick( $this->strip_png( self::INPUT, array( 0, 127, 64, 0 ) ) );
		$editor->load();
		$this->assertTrue( $editor->daymark_look( Daymark_Image_Looks::steps( 'bright' ) ) );
		$saved  = $editor->save( $this->temp_png() );
		$pixels = $this->pixels( $saved['path'] );

		// Bright has a gamma curve and a matrix, so both kinds of step leave the alpha alone.
		$this->assertEqualsWithDelta( array( 0, 127, 64, 0 ), array_column( $pixels, 3 ), 1 );
		$this->assertEqualsWithDelta( array( 215, 141, 55 ), array_slice( $pixels[0], 0, 3 ), 4 );
		$this->assertEqualsWithDelta( array( 252, 252, 252 ), array_slice( $pixels[2], 0, 3 ), 4 );
		$this->assertEqualsWithDelta( array( 46, 113, 217 ), array_slice( $pixels[3], 0, 3 ), 4 );
	}

	public function test_imagick_tints_a_grayscale_photo(): void {
		$this->need_imagick();

		// A one-channel JPEG of mid gray.
		$path          = wp_tempnam( 'daymark-look-' ) . '.jpg';
		$this->files[] = $path;
		$gray          = new Imagick();
		$gray->newImage( 8, 8, new ImagickPixel( 'rgb(128,128,128)' ) );
		$gray->setImageType( Imagick::IMGTYPE_GRAYSCALE );
		$gray->setImageFormat( 'jpeg' );
		$gray->writeImage( $path );

		$editor = new Daymark_Image_Editor_Imagick( $path );
		$editor->load();
		$this->assertTrue( $editor->daymark_look( Daymark_Image_Looks::steps( 'warm' ) ) );
		$pixel = $this->pixels( $editor->save( $this->temp_png() )['path'] )[0];

		$this->assertGreaterThan( $pixel[2] + 10, $pixel[0] ); // Red above blue: it is tinted.
	}

	public function test_imagick_gives_a_print_colour_photo_the_look(): void {
		$this->need_imagick();

		// A CMYK JPEG of the orange: its channels are inks, not red, green and blue.
		$path          = wp_tempnam( 'daymark-look-' ) . '.jpg';
		$this->files[] = $path;
		$cmyk          = new Imagick();
		$cmyk->newImage( 8, 8, new ImagickPixel( 'rgb(200,120,40)' ) );
		$cmyk->transformImageColorspace( Imagick::COLORSPACE_CMYK );
		$cmyk->setImageFormat( 'jpeg' );
		$cmyk->setImageCompressionQuality( 100 );
		$cmyk->writeImage( $path );

		$editor = new Daymark_Image_Editor_Imagick( $path );
		$editor->load();
		$this->assertTrue( $editor->daymark_look( Daymark_Image_Looks::steps( 'mono' ) ) );
		$pixel = $this->pixels( $editor->save( $this->temp_png() )['path'] )[0];

		$this->assertEqualsWithDelta( array( 135, 135, 135 ), array_slice( $pixel, 0, 3 ), 4 );
	}

	public function test_imagick_tints_a_palette_photo(): void {
		$this->need_imagick();

		$editor = new Daymark_Image_Editor_Imagick( $this->palette_png( 128 ) );
		$editor->load();
		$this->assertTrue( $editor->daymark_look( Daymark_Image_Looks::steps( 'warm' ) ) );
		$pixel = $this->pixels( $editor->save( $this->temp_png() )['path'] )[0];

		$this->assertGreaterThan( $pixel[2] + 10, $pixel[0] );
	}

	public function test_imagick_refuses_a_step_it_does_not_know(): void {
		$this->need_imagick();

		$editor = new Daymark_Image_Editor_Imagick( $this->strip_png( self::INPUT ) );
		$editor->load();

		$refused = $editor->daymark_look( array( array( 'gray', 100 ), array( 'blur', 3 ) ) );
		$this->assertWPError( $refused );
		$this->assertSame( 'daymark_look_failed', $refused->get_error_code() );
		$this->assertSame( array( 200, 120, 40 ), array_slice( $this->pixels( $editor->save( $this->temp_png() )['path'] )[0], 0, 3 ) );
	}

	public function test_imagick_can_make_looks_here(): void {
		$this->need_imagick();

		$this->assertTrue( Daymark_Image_Editor_Imagick::test() );
	}

	public function test_a_recipe_is_checked_before_it_is_run(): void {
		$this->assertTrue( Daymark_Image_Looks::steps_are_known( Daymark_Image_Looks::steps( 'bold' ) ) );
		$this->assertTrue( Daymark_Image_Looks::steps_are_known( array() ) );
		$this->assertFalse( Daymark_Image_Looks::steps_are_known( array( array( 'blur', 3 ) ) ) );
		$this->assertFalse( Daymark_Image_Looks::steps_are_known( array( array( 'tint', 255, 240 ) ) ) );
		$this->assertFalse( Daymark_Image_Looks::steps_are_known( array( array( 'gamma', 0 ) ) ) );
		$this->assertFalse( Daymark_Image_Looks::steps_are_known( array( 'gray' ) ) );
	}
}

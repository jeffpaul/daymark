<?php
/**
 * A stand-in for an image library Daymark has no look-making version of.
 *
 * WordPress can turn, crop and save with it, as it can with any editor a
 * plugin adds, but it is neither WordPress's GD editor nor its Imagick one,
 * so Daymark_Image_Edit::look_editors() drops it. It hands the work to a GD
 * editor it holds, and does not extend WP_Image_Editor_GD, because an
 * editor that extends it would be given a look-making version.
 *
 * Required only by the test that needs it, after WordPress's editor classes.
 *
 * @package Daymark
 */

/**
 * An image editor that is not GD or Imagick as far as `is_a()` can tell.
 */
class Daymark_Test_Plain_Image_Editor extends WP_Image_Editor {

	/**
	 * The GD editor doing the work.
	 *
	 * @var WP_Image_Editor_GD
	 */
	private $inner;

	public static function test( $args = array() ) {
		return WP_Image_Editor_GD::test( $args );
	}

	public static function supports_mime_type( $mime_type ) {
		return WP_Image_Editor_GD::supports_mime_type( $mime_type );
	}

	public function load() {
		$this->inner = new WP_Image_Editor_GD( $this->file );
		$loaded      = $this->inner->load();

		if ( true === $loaded ) {
			$this->size      = $this->inner->get_size();
			$this->mime_type = 'image/png';
		}

		return $loaded;
	}

	public function get_size() {
		return $this->inner->get_size();
	}

	public function resize( $max_w, $max_h, $crop = false ) {
		return $this->inner->resize( $max_w, $max_h, $crop );
	}

	public function multi_resize( $sizes ) {
		return $this->inner->multi_resize( $sizes );
	}

	public function make_subsize( $size_data ) {
		return $this->inner->make_subsize( $size_data );
	}

	public function crop( $src_x, $src_y, $src_w, $src_h, $dst_w = null, $dst_h = null, $src_abs = false ) {
		return $this->inner->crop( $src_x, $src_y, $src_w, $src_h, $dst_w, $dst_h, $src_abs );
	}

	public function rotate( $angle ) {
		return $this->inner->rotate( $angle );
	}

	public function flip( $horz, $vert ) {
		return $this->inner->flip( $horz, $vert );
	}

	public function save( $destfilename = null, $mime_type = null ) {
		return $this->inner->save( $destfilename, $mime_type );
	}

	public function stream( $mime_type = null ) {
		return $this->inner->stream( $mime_type );
	}
}

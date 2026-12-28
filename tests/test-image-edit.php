<?php
/**
 * Crop and rotate from the composer's photo sheet: the edit a Mark save
 * names for one of its photos is made on the site, from the original file,
 * which is kept.
 *
 * @package Daymark
 */

/**
 * Daymark_Image_Edit, and how a Mark save uses it.
 */
class Test_Image_Edit extends WP_UnitTestCase {

	/**
	 * The saving author.
	 *
	 * @var int
	 */
	private int $author;

	public function set_up(): void {
		parent::set_up();

		$this->author = (int) self::factory()->user->create( array( 'role' => 'author' ) );
		wp_set_current_user( $this->author );
	}

	/**
	 * A 400 x 200 PNG: left half red, right half blue.
	 *
	 * @return string Temp path.
	 */
	private function wide_png(): string {
		$tmp   = wp_tempnam( 'daymark-edit-' ) . '.png';
		$image = imagecreatetruecolor( 400, 200 );

		imagefilledrectangle( $image, 0, 0, 199, 199, imagecolorallocate( $image, 255, 0, 0 ) );
		imagefilledrectangle( $image, 200, 0, 399, 199, imagecolorallocate( $image, 0, 0, 255 ) );
		imagepng( $image, $tmp );

		return $tmp;
	}

	/**
	 * A $_FILES-style `files[]` array holding one PNG.
	 *
	 * @param string $path Temp path.
	 * @return array<string, array<string, mixed>>
	 */
	private function files_array( string $path ): array {
		return array(
			'files' => array(
				'name'     => array( 'photo.png' ),
				'type'     => array( 'image/png' ),
				'tmp_name' => array( $path ),
				'error'    => array( UPLOAD_ERR_OK ),
				'size'     => array( (int) filesize( $path ) ),
			),
		);
	}

	/**
	 * A draft Mark with the 400 x 200 photo; returns [ post ID, attachment ID ].
	 *
	 * @return int[]
	 */
	private function draft_with_photo(): array {
		$post_id = Daymark_Plugin::instance()->publisher->publish(
			array(
				'caption' => 'A wide photo',
				'status'  => 'draft',
			),
			$this->files_array( $this->wide_png() )
		);

		$this->assertIsInt( $post_id );

		$media = json_decode( (string) get_post_meta( $post_id, '_daymark_media_ids', true ), true );

		return array( $post_id, (int) $media[0] );
	}

	/**
	 * Save the draft again, naming an edit for its photo.
	 *
	 * @param int                  $post_id       The Mark.
	 * @param int                  $attachment_id Its photo.
	 * @param array<string, mixed> $edit          The edit.
	 * @return void
	 */
	private function save_with_edit( int $post_id, int $attachment_id, array $edit ): void {
		$result = Daymark_Plugin::instance()->publisher->update(
			$post_id,
			array(
				'caption'     => 'A wide photo',
				'status'      => 'draft',
				'media_edits' => wp_json_encode( array( (string) $attachment_id => $edit ) ),
			)
		);

		$this->assertSame( $post_id, $result );
	}

	/**
	 * The attachment's current width and height.
	 *
	 * @param int $attachment_id Attachment ID.
	 * @return int[]
	 */
	private function size_of( int $attachment_id ): array {
		$meta = wp_get_attachment_metadata( $attachment_id );
		$real = getimagesize( (string) get_attached_file( $attachment_id ) );

		// What WordPress says and what the file is must agree.
		$this->assertSame( array( (int) $meta['width'], (int) $meta['height'] ), array( $real[0], $real[1] ) );

		return array( (int) $meta['width'], (int) $meta['height'] );
	}

	/**
	 * Whether the pixel at a point of the attachment's file is mostly red
	 * or mostly blue.
	 *
	 * @param int $attachment_id Attachment ID.
	 * @param int $x             X.
	 * @param int $y             Y.
	 * @return string 'red' or 'blue'.
	 */
	private function color_at( int $attachment_id, int $x, int $y ): string {
		$image = imagecreatefrompng( (string) get_attached_file( $attachment_id ) );
		$rgb   = imagecolorsforindex( $image, imagecolorat( $image, $x, $y ) );

		return $rgb['red'] > $rgb['blue'] ? 'red' : 'blue';
	}

	/**
	 * The red, green and blue at a point of the attachment's file.
	 *
	 * @param int $attachment_id Attachment ID.
	 * @param int $x             X.
	 * @param int $y             Y.
	 * @return int[]
	 */
	private function rgb_at( int $attachment_id, int $x, int $y ): array {
		$image = imagecreatefrompng( (string) get_attached_file( $attachment_id ) );
		$rgb   = imagecolorsforindex( $image, imagecolorat( $image, $x, $y ) );

		return array( $rgb['red'], $rgb['green'], $rgb['blue'] );
	}

	/** An edit is tidied to a known shape and a quarter turn. */
	public function test_an_edit_is_tidied_to_a_known_shape_and_quarter_turn(): void {
		$this->assertSame(
			array(
				'shape'  => 'square',
				'rotate' => 90,
				'look'   => 'original',
			),
			Daymark_Image_Edit::sanitize(
				array(
					'shape'  => 'square',
					'rotate' => '90',
				)
			)
		);
		$this->assertSame(
			array(
				'shape'  => 'original',
				'rotate' => 0,
				'look'   => 'original',
			),
			Daymark_Image_Edit::sanitize(
				array(
					'shape'  => 'circle',
					'rotate' => 45,
				)
			)
		);
		$this->assertSame(
			array(
				'shape'  => 'tall',
				'rotate' => 270,
				'look'   => 'original',
			),
			Daymark_Image_Edit::sanitize(
				array(
					'shape'  => 'tall',
					'rotate' => 630,
				)
			)
		);
		$this->assertSame(
			array(
				'shape'  => 'original',
				'rotate' => 0,
				'look'   => 'original',
			),
			Daymark_Image_Edit::sanitize( 'nonsense' )
		);
	}

	/** Each shape is cut from the middle of the photo. */
	public function test_each_shape_is_cut_from_the_middle(): void {
		$this->assertSame( array( 100, 0, 200, 200 ), Daymark_Image_Edit::crop_box( 400, 200, 'square' ) );
		$this->assertSame( array( 120, 0, 160, 200 ), Daymark_Image_Edit::crop_box( 400, 200, 'tall' ) );
		$this->assertSame( array( 22, 0, 356, 200 ), Daymark_Image_Edit::crop_box( 400, 200, 'wide' ) );
		$this->assertSame( array( 0, 143, 200, 113 ), Daymark_Image_Edit::crop_box( 200, 400, 'wide' ) );
		$this->assertNull( Daymark_Image_Edit::crop_box( 400, 200, 'original' ) );
		$this->assertNull( Daymark_Image_Edit::crop_box( 200, 200, 'square' ) );
	}

	/** Square keeps the middle of a wide photo, and the Mark shows the new file. */
	public function test_square_keeps_the_middle_and_the_mark_shows_it(): void {
		list( $post_id, $attachment_id ) = $this->draft_with_photo();

		$original_file = (string) get_attached_file( $attachment_id );
		$original_url  = (string) wp_get_attachment_url( $attachment_id );

		$this->save_with_edit( $post_id, $attachment_id, array( 'shape' => 'square' ) );

		$this->assertSame( array( 200, 200 ), $this->size_of( $attachment_id ) );
		// The middle of the photo: red to the left of center, blue to the right.
		$this->assertSame( 'red', $this->color_at( $attachment_id, 50, 100 ) );
		$this->assertSame( 'blue', $this->color_at( $attachment_id, 150, 100 ) );

		$edited_url = (string) wp_get_attachment_url( $attachment_id );
		$content    = (string) get_post_field( 'post_content', $post_id );

		$this->assertNotSame( $original_url, $edited_url );
		$this->assertStringContainsString( $edited_url, $content );
		$this->assertStringNotContainsString( $original_url, $content );

		// The original stays on the site, where WordPress's own "Restore
		// original image" looks for it.
		$this->assertFileExists( $original_file );
		$backup = get_post_meta( $attachment_id, '_wp_attachment_backup_sizes', true );
		$this->assertSame( basename( $original_file ), $backup['full-orig']['file'] );
		$this->assertSame( array( 400, 200 ), array( (int) $backup['full-orig']['width'], (int) $backup['full-orig']['height'] ) );
	}

	/** Rotate turns the photo a quarter turn clockwise. */
	public function test_rotate_turns_the_photo_clockwise(): void {
		list( $post_id, $attachment_id ) = $this->draft_with_photo();

		$this->save_with_edit( $post_id, $attachment_id, array( 'rotate' => 90 ) );

		$this->assertSame( array( 200, 400 ), $this->size_of( $attachment_id ) );
		// What was on the left is now on top.
		$this->assertSame( 'red', $this->color_at( $attachment_id, 100, 50 ) );
		$this->assertSame( 'blue', $this->color_at( $attachment_id, 100, 350 ) );
	}

	/** A shape is cut from the photo as it stands after turning. */
	public function test_shape_is_cut_after_turning(): void {
		list( $post_id, $attachment_id ) = $this->draft_with_photo();

		$this->save_with_edit(
			$post_id,
			$attachment_id,
			array(
				'shape'  => 'wide',
				'rotate' => 90,
			)
		);

		$this->assertSame( array( 200, 113 ), $this->size_of( $attachment_id ) );
	}

	/** Saving the same edit again leaves the file alone. */
	public function test_same_edit_again_leaves_the_file_alone(): void {
		list( $post_id, $attachment_id ) = $this->draft_with_photo();

		$this->save_with_edit( $post_id, $attachment_id, array( 'shape' => 'square' ) );
		$first = (string) get_attached_file( $attachment_id );

		$this->save_with_edit( $post_id, $attachment_id, array( 'shape' => 'square' ) );

		$this->assertSame( $first, (string) get_attached_file( $attachment_id ) );
	}

	/** A second edit starts from the original, and the first edit's file goes. */
	public function test_second_edit_starts_from_the_original(): void {
		list( $post_id, $attachment_id ) = $this->draft_with_photo();

		$original_file = (string) get_attached_file( $attachment_id );

		$this->save_with_edit( $post_id, $attachment_id, array( 'shape' => 'square' ) );
		$square_file = (string) get_attached_file( $attachment_id );

		$this->save_with_edit( $post_id, $attachment_id, array( 'shape' => 'wide' ) );

		// 356 wide can only come from the 400-wide original, not the square.
		$this->assertSame( array( 356, 200 ), $this->size_of( $attachment_id ) );
		$this->assertFileDoesNotExist( $square_file );
		$this->assertFileExists( $original_file );
	}

	/** Back to Original with no turn puts the original file back. */
	public function test_original_puts_the_original_back(): void {
		list( $post_id, $attachment_id ) = $this->draft_with_photo();

		$original_file = (string) get_attached_file( $attachment_id );
		$original_url  = (string) wp_get_attachment_url( $attachment_id );

		$this->save_with_edit( $post_id, $attachment_id, array( 'shape' => 'square' ) );
		$square_file = (string) get_attached_file( $attachment_id );

		$this->save_with_edit(
			$post_id,
			$attachment_id,
			array(
				'shape'  => 'original',
				'rotate' => 0,
			)
		);

		$this->assertSame( $original_file, (string) get_attached_file( $attachment_id ) );
		$this->assertSame( array( 400, 200 ), $this->size_of( $attachment_id ) );
		$this->assertFileDoesNotExist( $square_file );
		$this->assertSame( '', (string) get_post_meta( $attachment_id, Daymark_Image_Edit::META, true ) );
		$this->assertStringContainsString( $original_url, (string) get_post_field( 'post_content', $post_id ) );
	}

	/** A photo nobody edited is never touched, whatever a save says about "original". */
	public function test_unedited_photo_is_left_alone(): void {
		list( $post_id, $attachment_id ) = $this->draft_with_photo();

		$original_file = (string) get_attached_file( $attachment_id );

		$this->save_with_edit(
			$post_id,
			$attachment_id,
			array(
				'shape'  => 'original',
				'rotate' => 0,
			)
		);

		$this->assertSame( $original_file, (string) get_attached_file( $attachment_id ) );
		$this->assertSame( '', (string) get_post_meta( $attachment_id, '_wp_attachment_backup_sizes', true ) );
	}

	/** The photo's date and camera details survive an edit. */
	public function test_camera_details_survive_an_edit(): void {
		list( $post_id, $attachment_id ) = $this->draft_with_photo();

		$meta                                    = wp_get_attachment_metadata( $attachment_id );
		$meta['image_meta']['camera']            = 'Test Camera';
		$meta['image_meta']['created_timestamp'] = 1700000000;
		wp_update_attachment_metadata( $attachment_id, $meta );

		$this->save_with_edit(
			$post_id,
			$attachment_id,
			array(
				'rotate' => 180,
				'look'   => 'vivid',
			)
		);

		$after = wp_get_attachment_metadata( $attachment_id );

		$this->assertSame( 'Test Camera', $after['image_meta']['camera'] );
		$this->assertSame( 1700000000, (int) $after['image_meta']['created_timestamp'] );
	}

	/** An edit can only name the Mark's own photos. */
	public function test_edit_cannot_reach_another_posts_photo(): void {
		list( $post_id )    = $this->draft_with_photo();
		list( , $other_id ) = $this->draft_with_photo();

		$other_file = (string) get_attached_file( $other_id );

		$this->save_with_edit( $post_id, $other_id, array( 'shape' => 'square' ) );

		$this->assertSame( $other_file, (string) get_attached_file( $other_id ) );
		$this->assertSame( array( 400, 200 ), $this->size_of( $other_id ) );
	}

	/** A photo uploaded ahead of the save is edited when the Mark is first made. */
	public function test_staged_upload_is_edited_when_the_mark_is_made(): void {
		$attachment_id = (int) self::factory()->attachment->create_upload_object( $this->wide_png() );
		wp_update_post(
			array(
				'ID'          => $attachment_id,
				'post_author' => $this->author,
			)
		);
		update_post_meta( $attachment_id, Daymark_Uploads::STAGED_META, $this->author );
		update_post_meta( $attachment_id, Daymark_Uploads::STAGED_AT_META, time() );

		$post_id = Daymark_Plugin::instance()->publisher->publish(
			array(
				'caption'     => 'Staged and squared',
				'status'      => 'draft',
				'media_ids'   => array( $attachment_id ),
				'media_edits' => array( $attachment_id => array( 'shape' => 'square' ) ),
			)
		);

		$this->assertIsInt( $post_id );
		$this->assertSame( array( 200, 200 ), $this->size_of( $attachment_id ) );
		$this->assertStringContainsString( (string) wp_get_attachment_url( $attachment_id ), (string) get_post_field( 'post_content', $post_id ) );
	}

	/** An animated-capable GIF is never offered for editing or edited. */
	public function test_a_gif_is_not_edited(): void {
		$this->assertNotContains( 'image/gif', Daymark_Image_Edit::editable_types() );
		$this->assertContains( 'image/png', Daymark_Image_Edit::editable_types() );
		$this->assertNotContains( 'image/gif', Daymark_Image_Edit::lookable_types() );

		$tmp   = wp_tempnam( 'daymark-edit-' ) . '.gif';
		$image = imagecreatetruecolor( 20, 20 );
		imagegif( $image, $tmp );
		$gif = (int) self::factory()->attachment->create_upload_object( $tmp );

		$this->assertFalse( Daymark_Image_Edit::can_look( $gif ) );
	}

	/** The composer is told each photo's edit and where its original is. */
	public function test_composer_gets_each_photos_edit_and_original(): void {
		list( $post_id, $attachment_id ) = $this->draft_with_photo();

		$original_url = (string) wp_get_attachment_url( $attachment_id );

		$request = new WP_REST_Request( 'POST', '/daymark/v1/marks/' . $post_id );
		$request->set_header( 'X-WP-Nonce', wp_create_nonce( 'wp_rest' ) );
		$request->set_body_params(
			array(
				'caption'     => 'A wide photo',
				'status'      => 'draft',
				'media_edits' => wp_json_encode(
					array(
						(string) $attachment_id => array(
							'shape'  => 'tall',
							'rotate' => 0,
						),
					)
				),
			)
		);
		$this->assertSame( 200, rest_get_server()->dispatch( $request )->get_status() );
		$this->assertSame( array( 160, 200 ), $this->size_of( $attachment_id ) );

		$request = new WP_REST_Request( 'GET', '/daymark/v1/marks/' . $post_id );
		$request->set_header( 'X-WP-Nonce', wp_create_nonce( 'wp_rest' ) );
		$media = rest_get_server()->dispatch( $request )->get_data()['media'][0];

		$this->assertTrue( $media['editable'] );
		$this->assertSame(
			array(
				'shape'  => 'tall',
				'rotate' => 0,
				'look'   => 'original',
			),
			$media['edit']
		);
		$this->assertSame( $original_url, $media['original'] );
	}

	/** A photo with no edit says so, and names no original. */
	public function test_composer_gets_no_edit_for_an_unedited_photo(): void {
		list( $post_id ) = $this->draft_with_photo();

		$request = new WP_REST_Request( 'GET', '/daymark/v1/marks/' . $post_id );
		$request->set_header( 'X-WP-Nonce', wp_create_nonce( 'wp_rest' ) );
		$media = rest_get_server()->dispatch( $request )->get_data()['media'][0];

		$this->assertTrue( $media['editable'] );
		$this->assertArrayNotHasKey( 'edit', $media );
		$this->assertArrayNotHasKey( 'original', $media );
	}

	/** The app is told which photo types the site can edit. */
	public function test_app_config_lists_editable_types(): void {
		$this->assertSame( Daymark_Image_Edit::editable_types(), Daymark_Routes::build_app_config()['imageEdit']['types'] );
	}

	/** An edit's look is tidied to one this site knows. */
	public function test_an_edit_is_tidied_to_a_known_look(): void {
		$this->assertSame( 'vivid', Daymark_Image_Edit::sanitize( array( 'look' => 'vivid' ) )['look'] );
		$this->assertSame( 'original', Daymark_Image_Edit::sanitize( array( 'look' => 'sepia' ) )['look'] );
		$this->assertSame( 'original', Daymark_Image_Edit::sanitize( array( 'shape' => 'square' ) )['look'] );
	}

	/** A look changes the photo's colours and nothing else; Original undoes it. */
	public function test_a_look_changes_the_photo_and_original_puts_it_back(): void {
		list( $post_id, $photo ) = $this->draft_with_photo();
		$before                  = get_attached_file( $photo );

		$this->save_with_edit( $post_id, $photo, array( 'look' => 'mono' ) );
		list( $r, $g, $b ) = $this->rgb_at( $photo, 100, 100 ); // Was pure red.
		$this->assertEqualsWithDelta( $r, $g, 2 );
		$this->assertEqualsWithDelta( $r, $b, 2 );
		$this->assertSame( array( 400, 200 ), $this->size_of( $photo ) );
		$this->assertSame( array(), Daymark_Image_Edit::looks_not_made() );
		$this->assertSame( 'mono', get_post_meta( $photo, Daymark_Image_Edit::META, true )['look'] );

		$this->save_with_edit( $post_id, $photo, array( 'look' => 'original' ) );
		$this->assertSame( $before, get_attached_file( $photo ) );
		$this->assertSame( 'red', $this->color_at( $photo, 100, 100 ) );
		$this->assertSame( '', get_post_meta( $photo, Daymark_Image_Edit::META, true ) );
	}

	/** The look is made on the photo after it is cut. */
	public function test_a_look_is_made_after_the_crop(): void {
		list( $post_id, $photo ) = $this->draft_with_photo();
		$this->save_with_edit(
			$post_id,
			$photo,
			array(
				'shape' => 'square',
				'look'  => 'mono',
			)
		);
		$this->assertSame( array( 200, 200 ), $this->size_of( $photo ) );
		list( $r, $g ) = $this->rgb_at( $photo, 50, 100 );
		$this->assertEqualsWithDelta( $r, $g, 2 );
	}

	/** A second look is made from the original, not on top of the first. */
	public function test_a_second_look_starts_from_the_original(): void {
		list( $post_id, $photo ) = $this->draft_with_photo();
		$this->save_with_edit( $post_id, $photo, array( 'look' => 'mono' ) );
		$this->save_with_edit( $post_id, $photo, array( 'look' => 'warm' ) );
		list( $r, , $b ) = $this->rgb_at( $photo, 100, 100 );
		$this->assertGreaterThan( $b + 100, $r ); // Red again, not gray made warm.
	}

	/** Changing only the look of a cropped photo keeps the crop. */
	public function test_a_look_can_change_while_the_crop_stays(): void {
		list( $post_id, $photo ) = $this->draft_with_photo();
		$this->save_with_edit( $post_id, $photo, array( 'shape' => 'square' ) );
		$this->save_with_edit(
			$post_id,
			$photo,
			array(
				'shape' => 'square',
				'look'  => 'mono',
			)
		);
		$this->assertSame( array( 200, 200 ), $this->size_of( $photo ) );
		list( $r, $g ) = $this->rgb_at( $photo, 50, 100 );
		$this->assertEqualsWithDelta( $r, $g, 2 );

		// And taking the look off again keeps the crop and brings the colour back.
		$this->save_with_edit( $post_id, $photo, array( 'shape' => 'square' ) );
		$this->assertSame( array( 200, 200 ), $this->size_of( $photo ) );
		$this->assertSame( 'red', $this->color_at( $photo, 50, 100 ) );
	}

	/** The same look asked for again changes nothing. */
	public function test_same_look_again_leaves_the_file_alone(): void {
		list( $post_id, $photo ) = $this->draft_with_photo();
		$this->save_with_edit( $post_id, $photo, array( 'look' => 'mono' ) );
		$file = get_attached_file( $photo );
		$this->save_with_edit( $post_id, $photo, array( 'look' => 'mono' ) );
		$this->assertSame( $file, get_attached_file( $photo ) );
	}

	/** Looks use the image library the site chose, and no other. */
	public function test_a_sites_choice_of_image_library_is_respected(): void {
		$this->assertSame( array( 'Daymark_Image_Editor_GD' ), Daymark_Image_Edit::look_editors( array( 'WP_Image_Editor_GD' ) ) );
		$this->assertSame( array( 'Daymark_Image_Editor_Imagick', 'Daymark_Image_Editor_GD' ), Daymark_Image_Edit::look_editors( array( 'WP_Image_Editor_Imagick', 'WP_Image_Editor_GD' ) ) );
		$this->assertSame( array(), Daymark_Image_Edit::look_editors( array( 'Some_Other_Editor' ) ) );
	}

	/** A site that uses only GD gets its looks from GD. */
	public function test_a_look_is_made_with_gd_when_that_is_the_sites_library(): void {
		$only_gd = static function (): array {
			return array( 'WP_Image_Editor_GD' );
		};

		list( $post_id, $photo ) = $this->draft_with_photo();
		add_filter( 'wp_image_editors', $only_gd );
		$this->save_with_edit( $post_id, $photo, array( 'look' => 'mono' ) );
		remove_filter( 'wp_image_editors', $only_gd );

		list( $r, $g, $b ) = $this->rgb_at( $photo, 100, 100 );
		$this->assertEqualsWithDelta( $r, $g, 2 );
		$this->assertEqualsWithDelta( $r, $b, 2 );
		$this->assertSame( array(), Daymark_Image_Edit::looks_not_made() );
		$this->assertFalse( has_filter( 'wp_image_editors', array( 'Daymark_Image_Edit', 'look_editors' ) ) );
	}

	/** A crop saved before looks existed reads as a crop with no look. */
	public function test_a_photo_cropped_before_looks_existed_keeps_its_crop(): void {
		list( $post_id, $photo ) = $this->draft_with_photo();
		$this->save_with_edit( $post_id, $photo, array( 'shape' => 'square' ) );
		$stored = get_post_meta( $photo, Daymark_Image_Edit::META, true );
		unset( $stored['look'] );
		update_post_meta( $photo, Daymark_Image_Edit::META, wp_slash( $stored ) );

		$this->assertSame(
			array(
				'shape'  => 'square',
				'rotate' => 0,
				'look'   => 'original',
			),
			Daymark_Image_Edit::describe( $photo )['edit']
		);
		$this->save_with_edit(
			$post_id,
			$photo,
			array(
				'shape' => 'square',
				'look'  => 'nonsense',
			)
		);
		$this->assertSame( array( 200, 200 ), $this->size_of( $photo ) );
		$this->assertSame( array(), Daymark_Image_Edit::looks_not_made() );
	}

	/** A save that names no look, as an older queued save does, keeps the crop and reports nothing. */
	public function test_a_save_with_no_look_is_not_reported(): void {
		list( $post_id, $photo ) = $this->draft_with_photo();
		$this->save_with_edit( $post_id, $photo, array( 'shape' => 'square' ) );

		$this->assertSame( array( 200, 200 ), $this->size_of( $photo ) );
		$this->assertSame( array(), Daymark_Image_Edit::looks_not_made() );
	}

	/** A look the site can't make leaves the photo alone and is reported. */
	public function test_a_look_the_site_cannot_make_is_reported(): void {
		list( $post_id, $photo ) = $this->draft_with_photo();
		$before                  = get_attached_file( $photo );
		add_filter( 'wp_image_editors', '__return_empty_array' );
		$this->save_with_edit( $post_id, $photo, array( 'look' => 'mono' ) );
		remove_filter( 'wp_image_editors', '__return_empty_array' );

		$this->assertSame( array( $photo ), Daymark_Image_Edit::looks_not_made() );
		$this->assertSame( $before, get_attached_file( $photo ) );

		// The next save, which makes it, clears the report.
		$this->save_with_edit( $post_id, $photo, array( 'look' => 'mono' ) );
		$this->assertSame( array(), Daymark_Image_Edit::looks_not_made() );
	}

	/** Where only the look can't be made, the shape still is, and the look is reported. */
	public function test_the_shape_is_made_when_only_the_look_cannot_be(): void {
		list( $post_id, $photo ) = $this->draft_with_photo();

		// An image library Daymark has no look-making version of: WordPress can crop with it, Daymark can't give a look.
		require_once ABSPATH . WPINC . '/class-wp-image-editor.php';
		require_once ABSPATH . WPINC . '/class-wp-image-editor-gd.php';
		require_once __DIR__ . '/class-plain-image-editor-stub.php';

		$plain = static function (): array {
			return array( 'Daymark_Test_Plain_Image_Editor' );
		};

		add_filter( 'wp_image_editors', $plain );
		$this->assertFalse( Daymark_Image_Edit::can_look( $photo ) );
		$this->assertFalse( Daymark_Image_Edit::describe( $photo )['lookable'] );
		$this->assertSame( array(), Daymark_Image_Edit::app_config()['looks'] );
		$this->save_with_edit(
			$post_id,
			$photo,
			array(
				'shape' => 'square',
				'look'  => 'mono',
			)
		);
		remove_filter( 'wp_image_editors', $plain );

		$this->assertSame( array( 200, 200 ), $this->size_of( $photo ) );
		$this->assertSame( 'red', $this->color_at( $photo, 50, 100 ) );
		$this->assertSame( 'original', get_post_meta( $photo, Daymark_Image_Edit::META, true )['look'] );
		$this->assertSame( array( $photo ), Daymark_Image_Edit::looks_not_made() );
	}

	/** The app is told which photos can take a look, and gets the looks. */
	public function test_the_app_is_told_what_can_take_a_look(): void {
		$config = Daymark_Image_Edit::app_config();
		$this->assertContains( 'image/png', $config['lookTypes'] );
		$this->assertSame( array( 'vivid', 'warm', 'cool', 'bright', 'fade', 'bold', 'mono' ), array_column( $config['looks'], 'id' ) );
		$this->assertSame( $config['looks'], Daymark_Routes::build_app_config()['imageEdit']['looks'] );

		list( , $photo ) = $this->draft_with_photo();
		$this->assertTrue( Daymark_Image_Edit::describe( $photo )['lookable'] );
	}

	/** A save's answer names the photos whose look was not made. */
	public function test_a_save_answers_with_looks_not_made(): void {
		list( $post_id, $photo ) = $this->draft_with_photo();

		$save = function () use ( $post_id, $photo ) {
			$request = new WP_REST_Request( 'POST', '/daymark/v1/marks/' . $post_id );
			$request->set_header( 'X-WP-Nonce', wp_create_nonce( 'wp_rest' ) );
			$request->set_body_params(
				array(
					'caption'     => 'A wide photo',
					'status'      => 'draft',
					'media_edits' => wp_json_encode( array( (string) $photo => array( 'look' => 'mono' ) ) ),
				)
			);

			$response = rest_get_server()->dispatch( $request );
			$this->assertSame( 200, $response->get_status() );

			return $response->get_data();
		};

		add_filter( 'wp_image_editors', '__return_empty_array' );
		$this->assertSame( array( $photo ), $save()['looks_not_made'] );
		remove_filter( 'wp_image_editors', '__return_empty_array' );

		$this->assertSame( array(), $save()['looks_not_made'] );

		$request = new WP_REST_Request( 'GET', '/daymark/v1/marks/' . $post_id );
		$request->set_header( 'X-WP-Nonce', wp_create_nonce( 'wp_rest' ) );
		$media = rest_get_server()->dispatch( $request )->get_data()['media'][0];

		$this->assertTrue( $media['lookable'] );
		$this->assertSame( 'mono', $media['edit']['look'] );
	}

	/** A new Mark's answer says so too. */
	public function test_a_new_mark_answers_with_looks_not_made(): void {
		$request = new WP_REST_Request( 'POST', '/daymark/v1/marks' );
		$request->set_header( 'X-WP-Nonce', wp_create_nonce( 'wp_rest' ) );
		$request->set_body_params(
			array(
				'caption' => 'No photo at all',
				'status'  => 'draft',
			)
		);

		$response = rest_get_server()->dispatch( $request );
		$this->assertSame( 201, $response->get_status() );
		$this->assertSame( array(), $response->get_data()['looks_not_made'] );
	}
}

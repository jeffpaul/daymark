<?php
/**
 * A Mark's weather and camera details, in the app and on its public page
 * (issue #589).
 *
 * @package Daymark
 */

/**
 * Tests Daymark_Mark_Details.
 */
class Test_Mark_Details extends WP_UnitTestCase {

	/**
	 * A published Check In with saved weather.
	 *
	 * @var int
	 */
	private int $checkin_id;

	/**
	 * A published photo Mark with saved camera details.
	 *
	 * @var int
	 */
	private int $photo_id;

	/**
	 * The Marks' author.
	 *
	 * @var int
	 */
	private int $author_id;

	public function set_up(): void {
		parent::set_up();

		$this->author_id = self::factory()->user->create( array( 'role' => 'author' ) );

		$this->checkin_id = $this->create_mark( 'checkin' );
		update_post_meta(
			$this->checkin_id,
			'_daymark_weather',
			wp_json_encode(
				array(
					'temperature' => 12.4,
					'unit'        => 'C',
					'condition'   => 'Partly cloudy',
					'code'        => 2,
				)
			)
		);

		$this->photo_id = $this->create_mark( 'image' );
		update_post_meta(
			$this->photo_id,
			'_daymark_camera',
			wp_json_encode(
				array(
					'camera'        => 'iPhone 16 Pro',
					'aperture'      => '1.78',
					'iso'           => '100',
					'focal_length'  => '6.765',
					'shutter_speed' => '0.008333',
				)
			)
		);

		// Celsius unless a test says otherwise: the default follows the
		// language and timezone, which test_temperature_unit_* cover.
		add_filter( 'daymark_weather_display_unit', array( $this, 'celsius' ) );
	}

	public function tear_down(): void {
		remove_filter( 'daymark_weather_display_unit', array( $this, 'celsius' ) );
		delete_option( Daymark_Settings::SHOW_DETAILS );
		delete_option( 'timezone_string' );

		parent::tear_down();
	}

	/**
	 * Filter callback: show temperatures in Celsius.
	 *
	 * @return string
	 */
	public function celsius(): string {
		return 'C';
	}

	/**
	 * Create a published Mark of one type by the test's author.
	 *
	 * @param string $type Mark primary type.
	 * @return int Post ID.
	 */
	private function create_mark( string $type ): int {
		$post_id = (int) self::factory()->post->create(
			array(
				'post_status'  => 'publish',
				'post_author'  => $this->author_id,
				'post_content' => 'A walk by the lake.',
			)
		);
		update_post_meta( $post_id, '_daymark_is_mark', '1' );
		update_post_meta( $post_id, '_daymark_primary_type', $type );

		return $post_id;
	}

	/**
	 * A Mark's page content, filtered as a theme's the_content() would.
	 *
	 * @param int $post_id Post ID.
	 * @return string
	 */
	private function page_content( int $post_id ): string {
		$this->go_to( get_permalink( $post_id ) );

		$content = '';

		while ( have_posts() ) {
			the_post();
			// phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- Core's own filter.
			$content = (string) apply_filters( 'the_content', get_the_content() );
		}

		return $content;
	}

	/** A Check In's weather reads as a rounded temperature and its conditions. */
	public function test_weather_label(): void {
		$weather = Daymark_Mark_Details::weather( $this->checkin_id );

		$this->assertIsArray( $weather );
		$this->assertSame( '12°C, Partly cloudy', $weather['label'] );
		$this->assertSame( 'C', $weather['unit'] );
		$this->assertSame( 2, $weather['code'] );
	}

	/** Fahrenheit converts the saved Celsius value. */
	public function test_weather_label_in_fahrenheit(): void {
		remove_filter( 'daymark_weather_display_unit', array( $this, 'celsius' ) );
		add_filter( 'daymark_weather_display_unit', array( $this, 'fahrenheit' ) );

		$weather = Daymark_Mark_Details::weather( $this->checkin_id );

		remove_filter( 'daymark_weather_display_unit', array( $this, 'fahrenheit' ) );

		$this->assertSame( '54°F, Partly cloudy', $weather['label'] );
		$this->assertSame( 'F', $weather['unit'] );
	}

	/**
	 * Filter callback: show temperatures in Fahrenheit.
	 *
	 * @return string
	 */
	public function fahrenheit(): string {
		return 'F';
	}

	/**
	 * With no filter, United States English shows Fahrenheit unless the
	 * site's timezone is a named one outside the United States.
	 */
	public function test_temperature_unit_follows_language_and_timezone(): void {
		remove_filter( 'daymark_weather_display_unit', array( $this, 'celsius' ) );

		$this->assertSame( 'en_US', determine_locale() );

		update_option( 'timezone_string', 'America/Chicago' );
		$this->assertSame( 'F', Daymark_Mark_Details::weather( $this->checkin_id )['unit'] );

		update_option( 'timezone_string', 'Europe/London' );
		$this->assertSame( 'C', Daymark_Mark_Details::weather( $this->checkin_id )['unit'] );

		update_option( 'timezone_string', '' );
		$this->assertSame( 'F', Daymark_Mark_Details::weather( $this->checkin_id )['unit'] );
	}

	/**
	 * A weather code Daymark has no name for shows the temperature alone,
	 * whether its "—" placeholder was saved intact or, as before 0.25.0,
	 * without its JSON escape.
	 */
	public function test_weather_label_without_a_known_condition(): void {
		$weather = wp_json_encode(
			array(
				'temperature' => -3.6,
				'unit'        => 'C',
				'condition'   => '—',
				'code'        => 1234,
			)
		);

		update_post_meta( $this->checkin_id, '_daymark_weather', wp_slash( $weather ) );
		$this->assertSame( '-4°C', Daymark_Mark_Details::weather( $this->checkin_id )['label'] );

		update_post_meta( $this->checkin_id, '_daymark_weather', $weather );
		$this->assertSame( '-4°C', Daymark_Mark_Details::weather( $this->checkin_id )['label'] );
	}

	/** Weather left on a Mark that isn't a Check In stays unshown, like its location. */
	public function test_weather_only_for_a_check_in(): void {
		update_post_meta( $this->photo_id, '_daymark_weather', get_post_meta( $this->checkin_id, '_daymark_weather', true ) );

		$this->assertNull( Daymark_Mark_Details::weather( $this->photo_id ) );
	}

	/** Nothing saved, or something unreadable, is no weather. */
	public function test_weather_absent_or_malformed(): void {
		$this->assertNull( Daymark_Mark_Details::weather( $this->photo_id ) );

		update_post_meta( $this->checkin_id, '_daymark_weather', 'not json' );
		$this->assertNull( Daymark_Mark_Details::weather( $this->checkin_id ) );

		update_post_meta( $this->checkin_id, '_daymark_weather', wp_json_encode( array( 'condition' => 'Rain' ) ) );
		$this->assertNull( Daymark_Mark_Details::weather( $this->checkin_id ) );
	}

	/** Camera details read the way photographers write them. */
	public function test_camera_label(): void {
		$camera = Daymark_Mark_Details::camera( $this->photo_id );

		$this->assertIsArray( $camera );
		$this->assertSame( 'iPhone 16 Pro · f/1.8 · 1/120s · ISO 100 · 6.8mm', $camera['label'] );
		$this->assertSame( 'iPhone 16 Pro', $camera['camera'] );
	}

	/** A long exposure is written in seconds, and whole numbers drop the decimal. */
	public function test_camera_label_long_exposure_and_whole_numbers(): void {
		update_post_meta(
			$this->photo_id,
			'_daymark_camera',
			wp_json_encode(
				array(
					'aperture'      => '8',
					'focal_length'  => '24',
					'shutter_speed' => '2.5',
				)
			)
		);

		$this->assertSame( 'f/8 · 2.5s · 24mm', Daymark_Mark_Details::camera( $this->photo_id )['label'] );
	}

	/** Only the parts a photo has are shown; values that aren't numbers are dropped. */
	public function test_camera_label_skips_missing_and_bad_values(): void {
		update_post_meta(
			$this->photo_id,
			'_daymark_camera',
			wp_json_encode(
				array(
					'camera'        => 'Pixel 9',
					'aperture'      => 'wide',
					'iso'           => '0',
					'shutter_speed' => array( 'x' ),
				)
			)
		);

		$camera = Daymark_Mark_Details::camera( $this->photo_id );

		$this->assertSame( 'Pixel 9', $camera['label'] );
		$this->assertArrayNotHasKey( 'aperture', $camera );
		$this->assertArrayNotHasKey( 'iso', $camera );

		update_post_meta( $this->photo_id, '_daymark_camera', wp_json_encode( array( 'iso' => 'n/a' ) ) );
		$this->assertNull( Daymark_Mark_Details::camera( $this->photo_id ) );

		delete_post_meta( $this->photo_id, '_daymark_camera' );
		$this->assertNull( Daymark_Mark_Details::camera( $this->photo_id ) );
	}

	/** A Check In's public page shows its weather under the post. */
	public function test_public_page_shows_weather(): void {
		$content = $this->page_content( $this->checkin_id );

		$this->assertStringContainsString( '<p class="daymark-mark-details">', $content );
		$this->assertStringContainsString( '12°C, Partly cloudy', $content );
		$this->assertStringContainsString( 'daymark-mark-details__item--weather', $content );
		$this->assertStringNotContainsString( 'daymark-mark-details__item--camera', $content );
	}

	/** A photo's public page shows its camera details, outside the entry's own content. */
	public function test_public_page_shows_camera_details_after_the_content(): void {
		$content = $this->page_content( $this->photo_id );

		$this->assertStringContainsString( 'iPhone 16 Pro · f/1.8 · 1/120s · ISO 100 · 6.8mm', $content );
		$this->assertGreaterThan( strpos( $content, 'class="e-content"' ), strpos( $content, 'daymark-mark-details' ) );
		$this->assertSame( 1, substr_count( $content, 'daymark-mark-details"' ) );
	}

	/** A Check In with a photo shows both lines. */
	public function test_public_page_shows_both(): void {
		update_post_meta( $this->checkin_id, '_daymark_camera', get_post_meta( $this->photo_id, '_daymark_camera', true ) );

		$content = $this->page_content( $this->checkin_id );

		$this->assertStringContainsString( '12°C, Partly cloudy', $content );
		$this->assertStringContainsString( 'iPhone 16 Pro', $content );
		$this->assertLessThan( strpos( $content, 'iPhone 16 Pro' ), strpos( $content, '12°C' ) );
	}

	/** Turning the setting off takes the line off the public page. */
	public function test_public_page_hides_details_when_setting_is_off(): void {
		update_option( Daymark_Settings::SHOW_DETAILS, '' );

		$this->assertStringNotContainsString( 'daymark-mark-details', $this->page_content( $this->checkin_id ) );
		$this->assertStringNotContainsString( 'daymark-mark-details', $this->page_content( $this->photo_id ) );
	}

	/** The filter wins over the option, and gets the post ID. */
	public function test_public_page_filter_overrides_option(): void {
		$seen   = array();
		$filter = static function ( $show, $post_id ) use ( &$seen ) {
			$seen[] = $post_id;

			return false;
		};
		add_filter( 'daymark_show_details_publicly', $filter, 10, 2 );

		$content = $this->page_content( $this->photo_id );

		remove_filter( 'daymark_show_details_publicly', $filter, 10 );

		$this->assertStringNotContainsString( 'daymark-mark-details', $content );
		$this->assertContains( $this->photo_id, $seen );
	}

	/** A Mark with neither detail, and a post that isn't a Mark, get no line. */
	public function test_public_page_has_no_line_without_details(): void {
		$plain_mark = $this->create_mark( 'note' );
		$this->assertStringNotContainsString( 'daymark-mark-details', $this->page_content( $plain_mark ) );

		$not_a_mark = (int) self::factory()->post->create( array( 'post_status' => 'publish' ) );
		update_post_meta( $not_a_mark, '_daymark_camera', get_post_meta( $this->photo_id, '_daymark_camera', true ) );
		$this->assertStringNotContainsString( 'daymark-mark-details', $this->page_content( $not_a_mark ) );
	}

	/** A password-protected Mark's page shows its password form and no details. */
	public function test_public_page_hides_details_on_a_protected_post(): void {
		wp_update_post(
			array(
				'ID'            => $this->photo_id,
				'post_password' => 'secret',
			)
		);

		$this->assertStringNotContainsString( 'iPhone 16 Pro', $this->page_content( $this->photo_id ) );
	}

	/** Outside a Mark's own page (a list, a feed, the app's content route) nothing is added. */
	public function test_details_only_on_the_singular_page(): void {
		$this->go_to( home_url( '/' ) );

		$details = new Daymark_Mark_Details();

		$this->assertSame( 'Hello', $details->append_details( 'Hello' ) );
		$this->assertNull( $details->append_details( null ) );
	}

	/** What a camera wrote into a photo's file is escaped on the page. */
	public function test_public_markup_escapes_the_camera_name(): void {
		update_post_meta( $this->photo_id, '_daymark_camera', wp_json_encode( array( 'camera' => 'Cam <script>alert(1)</script> & Co' ) ) );

		$markup = Daymark_Mark_Details::public_markup( $this->photo_id );

		$this->assertStringNotContainsString( '<script', $markup );
		$this->assertStringContainsString( '&amp; Co', $markup );
	}

	/** The Mark summary carries both details, with their labels, for the Mark's author. */
	public function test_summary_carries_details_for_the_author(): void {
		wp_set_current_user( $this->author_id );

		$controller = Daymark_Plugin::instance()->rest_controller;

		$checkin = $controller->prepare_mark_summary( $this->checkin_id );
		$photo   = $controller->prepare_mark_summary( $this->photo_id );

		$this->assertSame( '12°C, Partly cloudy', $checkin['weather']['label'] );
		$this->assertArrayNotHasKey( 'camera', $checkin );
		$this->assertSame( 'iPhone 16 Pro · f/1.8 · 1/120s · ISO 100 · 6.8mm', $photo['camera']['label'] );
		$this->assertArrayNotHasKey( 'weather', $photo );
	}

	/**
	 * With public display off, the details stay with whoever can edit the
	 * Mark: another author using the app on the same site doesn't get them.
	 */
	public function test_summary_keeps_details_to_editors_when_not_public(): void {
		$other      = self::factory()->user->create( array( 'role' => 'author' ) );
		$controller = Daymark_Plugin::instance()->rest_controller;

		wp_set_current_user( $other );
		$this->assertArrayHasKey( 'camera', $controller->prepare_mark_summary( $this->photo_id ) );

		update_option( Daymark_Settings::SHOW_DETAILS, '' );

		$this->assertArrayNotHasKey( 'camera', $controller->prepare_mark_summary( $this->photo_id ) );
		$this->assertArrayNotHasKey( 'weather', $controller->prepare_mark_summary( $this->checkin_id ) );

		wp_set_current_user( $this->author_id );
		$this->assertArrayHasKey( 'camera', $controller->prepare_mark_summary( $this->photo_id ) );
		$this->assertArrayHasKey( 'weather', $controller->prepare_mark_summary( $this->checkin_id ) );
	}

	/** A password-protected Mark's summary gives nothing away to someone who can't read it. */
	public function test_summary_omits_details_on_a_locked_post(): void {
		wp_update_post(
			array(
				'ID'            => $this->photo_id,
				'post_password' => 'secret',
			)
		);

		wp_set_current_user( self::factory()->user->create( array( 'role' => 'author' ) ) );

		$summary = Daymark_Plugin::instance()->rest_controller->prepare_mark_summary( $this->photo_id );

		$this->assertArrayNotHasKey( 'camera', $summary );
	}
}

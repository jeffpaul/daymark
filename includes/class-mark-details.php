<?php
/**
 * A Mark's weather and camera details, as text a person can read.
 *
 * Daymark saves the weather at a Check In (`_daymark_weather`) and the
 * camera details of a Mark's first photo (`_daymark_camera`) without
 * asking (see Daymark_Publisher). This class turns them into one short
 * line each ("12°C, Partly cloudy" and "iPhone 16 Pro · f/1.8 · 1/120s")
 * and shows them in two places: the app's full post view, through the Mark
 * summary (Daymark_REST_Controller::prepare_mark_summary()), and a small
 * line under the post on the Mark's own public page (issue #589).
 *
 * The text is built here once, so the app and the public page can't
 * disagree, and so every label is translated in one place.
 *
 * @package Daymark
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Formats and shows a Mark's weather and camera details.
 */
class Daymark_Mark_Details {

	/**
	 * Hook up.
	 *
	 * @return void
	 */
	public function register(): void {
		// After Daymark_Microformats wraps the post in e-content (8), so the
		// line sits outside the entry's own content, and before the "Also
		// on" line (Daymark_Syndication_Links, 20).
		add_filter( 'the_content', array( $this, 'append_details' ), 15 );
	}

	/**
	 * Adds the details line under a Mark on its own public page.
	 *
	 * No parameter or return type: other plugins and themes apply
	 * `the_content` too, and a strict type turns a null from one of them
	 * into a fatal error on a public page. A value that isn't text is
	 * handed back untouched.
	 *
	 * @param string|mixed $content Post content.
	 * @return string|mixed
	 */
	public function append_details( $content ) {
		if ( ! is_string( $content ) || ! is_singular() || ! in_the_loop() || ! is_main_query() ) {
			return $content;
		}

		$post_id = (int) get_the_ID();

		if ( 0 === $post_id || '1' !== get_post_meta( $post_id, '_daymark_is_mark', true ) ) {
			return $content;
		}

		// A protected post shows its password form here, not its content.
		if ( post_password_required( $post_id ) ) {
			return $content;
		}

		$markup = self::public_markup( $post_id );

		return '' === $markup ? $content : $content . "\n" . $markup;
	}

	/**
	 * The details line for a Mark's public page, or '' when there is
	 * nothing to show or the site owner turned public display off.
	 *
	 * @param int $post_id Mark post ID.
	 * @return string Escaped HTML.
	 */
	public static function public_markup( int $post_id ): string {
		if ( ! Daymark_Settings::show_details_publicly( $post_id ) ) {
			return '';
		}

		$rows    = array();
		$weather = self::weather( $post_id );

		// Simple Location prints the weather Daymark copied into its own
		// data, so a second line here would say the same thing twice.
		if ( null !== $weather && ! self::simple_location_shows_weather( $post_id ) ) {
			$rows[] = array( 'weather', '🌡️', $weather['label'] );
		}

		$camera = self::camera( $post_id );

		if ( null !== $camera ) {
			$rows[] = array( 'camera', '📷', $camera['label'] );
		}

		if ( array() === $rows ) {
			return '';
		}

		$lines = array();

		foreach ( $rows as $row ) {
			$lines[] = sprintf(
				'<span class="daymark-mark-details__item daymark-mark-details__item--%1$s"><span aria-hidden="true">%2$s</span> %3$s</span>',
				esc_attr( $row[0] ),
				esc_html( $row[1] ),
				esc_html( $row[2] )
			);
		}

		// <small> keeps the line quieter than the post's own text in any
		// theme, without a stylesheet of Daymark's on the public page.
		return '<p class="daymark-mark-details"><small>' . implode( '<br />', $lines ) . '</small></p>';
	}

	/**
	 * What the Mark summary carries for the app: the weather and camera
	 * details the current user may see, each with its ready-made `label`.
	 *
	 * Someone who can edit the Mark always sees them. Anyone else who uses
	 * the app on this site sees them only when the public page shows them
	 * too, so turning public display off keeps them to the author.
	 *
	 * @param int $post_id Mark post ID.
	 * @return array{weather?: array<string, mixed>, camera?: array<string, string>}
	 */
	public static function for_summary( int $post_id ): array {
		if ( ! current_user_can( 'edit_post', $post_id ) && ! Daymark_Settings::show_details_publicly( $post_id ) ) {
			return array();
		}

		$details = array();
		$weather = self::weather( $post_id );

		if ( null !== $weather ) {
			$details['weather'] = $weather;
		}

		$camera = self::camera( $post_id );

		if ( null !== $camera ) {
			$details['camera'] = $camera;
		}

		return $details;
	}

	/**
	 * A Check In's saved weather with a readable label, or null when it has
	 * none.
	 *
	 * Only a Check In has weather. An older Mark of another kind may still
	 * have some stored from before location became Check-In-only, and that
	 * stays unshown, as its location does.
	 *
	 * @param int $post_id Mark post ID.
	 * @return array{temperature: float, unit: string, condition: string, code: int, label: string}|null
	 */
	public static function weather( int $post_id ): ?array {
		if ( 'checkin' !== get_post_meta( $post_id, '_daymark_primary_type', true ) ) {
			return null;
		}

		$stored = json_decode( (string) get_post_meta( $post_id, '_daymark_weather', true ), true );

		if ( ! is_array( $stored ) || ! isset( $stored['temperature'] ) || ! is_numeric( $stored['temperature'] ) ) {
			return null;
		}

		$celsius = (float) $stored['temperature'];

		// Stored in Celsius since 0.11.0; a stored 'F' is honored in case a
		// site's own code ever saved one.
		if ( isset( $stored['unit'] ) && 'F' === strtoupper( (string) $stored['unit'] ) ) {
			$celsius = ( $celsius - 32 ) * 5 / 9;
		}

		$code      = isset( $stored['code'] ) && is_numeric( $stored['code'] ) ? (int) $stored['code'] : -1;
		$condition = self::condition_label( $code, isset( $stored['condition'] ) && is_string( $stored['condition'] ) ? $stored['condition'] : '' );
		$unit      = self::temperature_unit( $post_id );
		$shown     = 'F' === $unit ? $celsius * 9 / 5 + 32 : $celsius;

		$temperature = sprintf(
			/* translators: 1: temperature as a whole number, such as 12. 2: the unit's letter, C or F. Together they read 12°C. */
			__( '%1$s°%2$s', 'daymark' ),
			number_format_i18n( (int) round( $shown ) ),
			$unit
		);

		$label = '' === $condition
			? $temperature
			: sprintf(
				/* translators: 1: temperature, such as 12°C. 2: the weather, such as Partly cloudy. */
				_x( '%1$s, %2$s', 'temperature, then the weather', 'daymark' ),
				$temperature,
				$condition
			);

		return array(
			'temperature' => round( $shown, 1 ),
			'unit'        => $unit,
			'condition'   => $condition,
			'code'        => $code,
			'label'       => $label,
		);
	}

	/**
	 * The camera details saved from a Mark's first photo with a readable
	 * label, or null when it has none.
	 *
	 * The values are the ones WordPress read from the photo's file: the
	 * camera's name, the aperture as an f-number, the shutter speed in
	 * seconds, the ISO, and the focal length in millimeters.
	 *
	 * @param int $post_id Mark post ID.
	 * @return array<string, string>|null The stored fields that have a value, plus `label`.
	 */
	public static function camera( int $post_id ): ?array {
		$stored = json_decode( (string) get_post_meta( $post_id, '_daymark_camera', true ), true );

		if ( ! is_array( $stored ) ) {
			return null;
		}

		$camera = array();
		$parts  = array();

		if ( isset( $stored['camera'] ) && is_scalar( $stored['camera'] ) ) {
			$name = sanitize_text_field( (string) $stored['camera'] );

			if ( '' !== $name ) {
				$camera['camera'] = $name;
				$parts[]          = $name;
			}
		}

		$aperture = self::positive_number( $stored['aperture'] ?? null );

		if ( null !== $aperture ) {
			$camera['aperture'] = (string) $stored['aperture'];
			$parts[]            = sprintf(
				/* translators: %s: a camera lens's aperture number, such as 1.8. Together they read f/1.8. */
				__( 'f/%s', 'daymark' ),
				number_format_i18n( $aperture, self::decimals( $aperture ) )
			);
		}

		$shutter = self::positive_number( $stored['shutter_speed'] ?? null );

		if ( null !== $shutter ) {
			$camera['shutter_speed'] = (string) $stored['shutter_speed'];
			$parts[]                 = self::shutter_label( $shutter );
		}

		$iso = self::positive_number( $stored['iso'] ?? null );

		if ( null !== $iso ) {
			$camera['iso'] = (string) $stored['iso'];
			$parts[]       = sprintf(
				/* translators: %s: a photo's ISO sensitivity number, such as 100. */
				__( 'ISO %s', 'daymark' ),
				number_format_i18n( (int) round( $iso ) )
			);
		}

		$focal = self::positive_number( $stored['focal_length'] ?? null );

		if ( null !== $focal ) {
			$camera['focal_length'] = (string) $stored['focal_length'];
			$parts[]                = sprintf(
				/* translators: %s: a camera lens's focal length in millimeters, such as 24. Together they read 24mm. */
				__( '%smm', 'daymark' ),
				number_format_i18n( $focal, self::decimals( $focal ) )
			);
		}

		if ( array() === $parts ) {
			return null;
		}

		$camera['label'] = implode( ' · ', $parts );

		return $camera;
	}

	/**
	 * The unit a Mark's temperature is shown in: 'C', or 'F' for a reader
	 * in the United States, going by the language in use and the site's
	 * timezone.
	 *
	 * @param int $post_id Mark post ID.
	 * @return string 'C' or 'F'.
	 */
	private static function temperature_unit( int $post_id ): string {
		$unit = 'C';

		// WordPress's default language is United States English wherever a
		// site is, so the site's timezone has a say too: a named timezone
		// outside the United States keeps Celsius.
		if ( 'en_US' === determine_locale() ) {
			$timezone = (string) get_option( 'timezone_string' );
			$unit     = '' === $timezone || in_array( $timezone, timezone_identifiers_list( DateTimeZone::PER_COUNTRY, 'US' ), true ) ? 'F' : 'C';
		}

		/**
		 * Filters the unit a Check In's temperature is shown in.
		 *
		 * Daymark saves the temperature in Celsius and converts it when
		 * showing it. The default is Fahrenheit when the language in use is
		 * United States English (`en_US`) and the site's timezone is in the
		 * United States or isn't a named one, and Celsius otherwise.
		 *
		 * @since 0.25.0
		 *
		 * @param string $unit    'C' or 'F'.
		 * @param int    $post_id Mark post ID.
		 */
		$unit = apply_filters( 'daymark_weather_display_unit', $unit, $post_id );

		return is_string( $unit ) && 'F' === strtoupper( $unit ) ? 'F' : 'C';
	}

	/**
	 * The weather's name in the language in use now, from its saved code.
	 * A code Daymark has no name for falls back to the text saved with the
	 * Mark, and to nothing when that is only the "—" placeholder. Before
	 * 0.25.0 that placeholder was saved without its JSON escape and reads
	 * back as "u2014".
	 *
	 * @param int    $code   Open-Meteo (WMO) weather code, or -1 for none.
	 * @param string $stored The label saved when the Mark was published.
	 * @return string
	 */
	private static function condition_label( int $code, string $stored ): string {
		$label = $code >= 0 ? Daymark_Publisher::weather_condition_label( $code ) : '—';

		if ( '—' === $label ) {
			$label = sanitize_text_field( $stored );
		}

		return in_array( $label, array( '—', 'u2014' ), true ) ? '' : $label;
	}

	/**
	 * A shutter speed in seconds as photographers write it: "1/120s" for
	 * a fraction of a second, "2s" or "2.5s" for a long exposure.
	 *
	 * @param float $seconds Exposure time in seconds, above zero.
	 * @return string
	 */
	private static function shutter_label( float $seconds ): string {
		if ( $seconds < 1 ) {
			return sprintf(
				/* translators: %s: the bottom number of a camera's shutter speed, such as 120. Together they read 1/120s, a 120th of a second. */
				__( '1/%ss', 'daymark' ),
				number_format_i18n( (int) max( 1, round( 1 / $seconds ) ) )
			);
		}

		return sprintf(
			/* translators: %s: a camera's shutter speed in whole or part seconds, such as 2 or 2.5. Together they read 2s. */
			__( '%ss', 'daymark' ),
			number_format_i18n( $seconds, self::decimals( $seconds ) )
		);
	}

	/**
	 * A stored value as a number above zero, or null when it isn't one.
	 *
	 * @param mixed $value Stored value.
	 * @return float|null
	 */
	private static function positive_number( $value ): ?float {
		if ( ! is_numeric( $value ) || (float) $value <= 0 ) {
			return null;
		}

		return (float) $value;
	}

	/**
	 * How many decimal places to show a number with: none for a whole
	 * number, otherwise one.
	 *
	 * @param float $number The number.
	 * @return int 0 or 1.
	 */
	private static function decimals( float $number ): int {
		return abs( round( $number, 1 ) - round( $number ) ) < 0.05 ? 0 : 1;
	}

	/**
	 * Whether Simple Location is active and has its own copy of this
	 * Mark's weather, which it then shows on the post's page itself (see
	 * Daymark_Publisher::maybe_bridge_weather_to_simple_location()).
	 *
	 * @param int $post_id Mark post ID.
	 * @return bool
	 */
	private static function simple_location_shows_weather( int $post_id ): bool {
		if ( ! Daymark_Plugin_Detector::matches(
			array(
				'slugs'   => array( 'simple-location' ),
				'classes' => array( 'Sloc_Weather_Data' ),
			)
		) ) {
			return false;
		}

		return '' !== (string) get_post_meta( $post_id, 'weather_temperature', true );
	}
}

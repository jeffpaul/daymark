<?php
/**
 * Daymark publisher.
 *
 * Creates the canonical Mark as a standard WordPress `post` (never a
 * custom post type), attaches uploaded media, writes the _daymark_*
 * metadata, and fires `daymark_published`.
 *
 * @package Daymark
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Creates Marks as standard WordPress posts with attached media.
 */
class Daymark_Publisher {

	/**
	 * Allowed primary Mark types.
	 *
	 * 'checkin' (issue #143) is a location/activity Mark — never
	 * auto-detected from uploaded media the way image/video/audio/gallery
	 * are; it's only ever reached via an explicit `primary_type=checkin`
	 * request, matching how 'note' itself is only ever explicit or the
	 * no-media fallback. See resolve_place_name()/build_place_block().
	 *
	 * @var string[]
	 */
	public const PRIMARY_TYPES = array( 'image', 'video', 'audio', 'note', 'gallery', 'mixed', 'checkin' );

	/**
	 * Per-type policy for the composer's optional Title field.
	 *
	 * Returns a map of primary type => 'optional' | 'hidden'. Audio and video
	 * Marks show an optional, editable Title field by default (a spoken or
	 * filmed Mark reads better with a real title); every other type derives
	 * its title from the caption or a timestamp, so the field stays hidden.
	 *
	 * The title itself is always optional in storage — when no title reaches
	 * the publisher, it falls back to a caption/timestamp-derived title. This
	 * policy only governs whether the composer surfaces the field.
	 *
	 * @since 0.5.0
	 *
	 * @return array<string, string> Map of primary type to 'optional' or 'hidden'.
	 */
	public static function title_field_policy(): array {
		$policy = array(
			'audio'   => 'optional',
			'video'   => 'optional',
			'note'    => 'hidden',
			'image'   => 'hidden',
			'gallery' => 'hidden',
			'mixed'   => 'hidden',
			'checkin' => 'hidden', // Title derives from the place name — see generate_title().
		);

		/**
		 * Filters the per-type policy for the composer's optional Title field.
		 *
		 * Each primary Mark type maps to 'optional' (the composer shows an
		 * editable, AI-pre-filled Title field) or 'hidden' (the title is
		 * derived from the caption or a timestamp). Return a modified map to
		 * show or hide the field for a given type.
		 *
		 * @since 0.5.0
		 *
		 * @param array<string, string> $policy Map of primary type to 'optional' or 'hidden'.
		 */
		return (array) apply_filters( 'daymark_title_field_policy', $policy );
	}

	/**
	 * Mark type → WordPress standard post format.
	 *
	 * Set explicitly so a Mark lands in the right format regardless of
	 * the site's default post format (Settings → Writing). 'mixed' maps to
	 * the standard format (no term). Themes without post-format support
	 * simply ignore the term.
	 *
	 * @var array<string, string>
	 */
	private const TYPE_POST_FORMATS = array(
		'image'   => 'image',
		'gallery' => 'gallery',
		'video'   => 'video',
		'audio'   => 'audio',
		'note'    => 'aside',
		'mixed'   => 'standard',
		// 'status' is otherwise unused by this map — a short, personal,
		// in-the-moment update is exactly what core's own format is meant
		// for, and it's a closer semantic fit than 'aside' (already 'note's).
		'checkin' => 'status',
	);

	/**
	 * Allowed MIME types for Daymark media uploads.
	 *
	 * MIME must be validated against file content (finfo +
	 * wp_check_filetype_and_ext()) before upload — never trust the file
	 * extension alone.
	 *
	 * AVIF and HEIC/HEIF were added in issue #481. HEIC/HEIF is only
	 * accepted where the server can convert it to JPEG (see accepts_heic()),
	 * so this list is what Daymark knows, not what every site takes.
	 *
	 * M4A, AAC, Ogg, and WebM sound came with recording in the composer.
	 * A browser records sound in an MP4 or WebM file, which finfo calls
	 * video; sniff_mime() reads the file's tracks and calls it audio/mp4 or
	 * audio/webm when it has sound and no picture. A WebM video is still
	 * refused.
	 *
	 * @var string[]
	 */
	public const ALLOWED_MIME_TYPES = array(
		'image/jpeg',
		'image/png',
		'image/gif',
		'image/webp',
		'image/avif',
		'image/heic',
		'image/heif',
		'video/mp4',
		'video/quicktime',
		'audio/mpeg',
		'audio/wav',
		'audio/mp4',
		'audio/aac',
		'audio/ogg',
		'audio/webm',
	);

	/**
	 * Containers a browser records sound in, mapped to the audio type a
	 * file with sound and no picture is stored as.
	 *
	 * @var array<string, string>
	 */
	private const AUDIO_CONTAINERS = array(
		'video/mp4'  => 'audio/mp4',
		'video/webm' => 'audio/webm',
	);

	/**
	 * File name extensions a sound-only MP4 or WebM file may keep. WordPress
	 * calls an .m4a file audio/mpeg and an .mp4 or .webm file video, and
	 * before 7.2 refuses an .m4a whose content looks like video, so the type
	 * is set here for these extensions only.
	 *
	 * @var array<string, string[]>
	 */
	private const AUDIO_CONTAINER_EXTENSIONS = array(
		'audio/mp4'  => array( 'm4a', 'mp4' ),
		'audio/webm' => array( 'webm' ),
	);

	/**
	 * Maximum accepted size, in bytes, for a single uploaded media file.
	 *
	 * Enforced per file during validation (against the reported upload size)
	 * before the file is handed to WordPress for sideloading.
	 *
	 * @since 0.5.0
	 *
	 * @var int
	 */
	public const MAX_FILE_BYTES = 50 * 1024 * 1024; // 50 MB.

	/**
	 * Maximum accepted size, in bytes, for a single video or audio file.
	 *
	 * Larger than MAX_FILE_BYTES because the composer uploads files in parts
	 * (Daymark_Uploads, issue #483), so the host's own request-size limit
	 * no longer caps a file. About three minutes of 4K phone video.
	 *
	 * @since 0.20.0
	 *
	 * @var int
	 */
	public const MAX_MEDIA_FILE_BYTES = 500 * 1024 * 1024; // 500 MB.

	/**
	 * Maximum accepted total size, in bytes, across all files in one
	 * multipart request.
	 *
	 * Applies only to files sent in the request itself (`files[]`, used by
	 * API callers and the share sheet). The composer uploads each file on
	 * its own through Daymark_Uploads, so its Marks have no request total.
	 * Matches MAX_MEDIA_FILE_BYTES so one allowed video always fits.
	 *
	 * @var int
	 */
	public const MAX_TOTAL_FILE_BYTES = 500 * 1024 * 1024; // 500 MB.

	/**
	 * Character-count backstop for a generated title.
	 *
	 * WordPress's own `wp_trim_words()` only trims by character for a locale
	 * whose translation marks word-count as character-based (core does this
	 * for its own ja/zh/ko translations). On any other locale, a caption
	 * with no spaces — e.g. Japanese typed on an English-locale site —
	 * counts as one "word", so the normal 8-word limit never fires. This is
	 * a second, locale-independent limit applied only when that happens.
	 *
	 * @var int
	 */
	public const MAX_TITLE_CHARS = 60;

	/**
	 * Character-count cap on a stored transcript (AI-generated or
	 * hand-typed/edited). Generous relative to the AI adapter's own
	 * generation cap (Daymark_AI_Assist::MAX_TRANSCRIPT_CHARS) since an
	 * author editing a transcript by hand isn't bound by that limit — this
	 * is purely a sanity backstop against unbounded post meta.
	 *
	 * @var int
	 */
	public const MAX_TRANSCRIPT_CHARS = 8000;

	/**
	 * Post meta marking a Mark that was given a time to publish at
	 * ("publish later"). It stays after the Mark goes live, so a later edit
	 * keeps the date it went out on; it goes when the Mark is taken off the
	 * schedule or published by hand instead.
	 *
	 * @var string
	 */
	public const SCHEDULED_META = '_daymark_scheduled';

	/**
	 * The furthest ahead a Mark can be scheduled, in seconds.
	 *
	 * @var int
	 */
	public const MAX_SCHEDULE_AHEAD = 5 * YEAR_IN_SECONDS;

	/**
	 * Clock-skew tolerance, in seconds, for a client-supplied `captured_at`
	 * timestamp. A value further in the future than this is treated as
	 * unusable (ignored, falling through to the next signal) rather than
	 * rejected with an error — quiet metadata capture never blocks
	 * publishing.
	 *
	 * @since 0.11.0
	 *
	 * @var int
	 */
	private const CAPTURE_TIME_FUTURE_TOLERANCE = 5 * MINUTE_IN_SECONDS;

	/**
	 * Average silent-reading speed, in words per minute, used to derive
	 * `_daymark_reading_time_minutes` from a Mark's caption (and transcript,
	 * when present). A commonly-cited average; named as a constant so it's
	 * easy to tune later rather than a magic number in the calculation.
	 *
	 * @since 0.11.0
	 *
	 * @var int
	 */
	public const WORDS_PER_MINUTE = 225;

	/**
	 * User meta recording that someone's first published Mark has been
	 * looked for, so the app's first-Mark confetti can only ever be offered
	 * once per person. See claim_first_mark().
	 */
	public const FIRST_MARK_META = 'daymark_first_mark_claimed';

	/**
	 * Minimum word count before a reading-time estimate is stored at all.
	 * Below this, "1 min read" is noise on a two-sentence caption rather
	 * than useful information.
	 *
	 * @since 0.11.0
	 *
	 * @var int
	 */
	private const READING_TIME_MIN_WORDS = 40;

	/**
	 * Camera/shooting-condition EXIF fields copied into `_daymark_camera`
	 * when present and non-empty, from the first image attachment's own
	 * `wp_get_attachment_metadata()['image_meta']` (populated by core's own
	 * `wp_generate_attachment_metadata()` during sideload — nothing here
	 * re-parses EXIF itself).
	 *
	 * @since 0.11.0
	 *
	 * @var string[]
	 */
	private const CAMERA_META_FIELDS = array( 'camera', 'aperture', 'iso', 'focal_length', 'shutter_speed' );

	/**
	 * Open-Meteo WMO weather codes mapped to a short human-readable label,
	 * in the site's language. Not exhaustive: an unmapped code still stores
	 * its raw numeric value with a '—' label rather than being dropped.
	 *
	 * A method rather than a class constant, because a constant can't call
	 * __(). The label is stored at publish time, so it stays in the
	 * language the site used when the Mark was published.
	 *
	 * Public so Daymark_Mark_Details can name a saved code in the language
	 * in use when the Mark is shown.
	 *
	 * @since 0.11.0
	 *
	 * @param int $code WMO weather code.
	 * @return string Label, or '—' for an unmapped code.
	 */
	public static function weather_condition_label( int $code ): string {
		switch ( $code ) {
			case 0:
				return _x( 'Clear', 'weather', 'daymark' );
			case 1:
				return _x( 'Mostly clear', 'weather', 'daymark' );
			case 2:
				return _x( 'Partly cloudy', 'weather', 'daymark' );
			case 3:
				return _x( 'Overcast', 'weather', 'daymark' );
			case 45:
			case 48:
				return _x( 'Fog', 'weather', 'daymark' );
			case 51:
			case 53:
			case 55:
				return _x( 'Drizzle', 'weather', 'daymark' );
			case 56:
			case 57:
				return _x( 'Freezing drizzle', 'weather', 'daymark' );
			case 61:
			case 63:
			case 65:
				return _x( 'Rain', 'weather', 'daymark' );
			case 66:
			case 67:
				return _x( 'Freezing rain', 'weather', 'daymark' );
			case 71:
			case 73:
			case 75:
			case 77:
				return _x( 'Snow', 'weather', 'daymark' );
			case 80:
			case 81:
			case 82:
				return _x( 'Rain showers', 'weather', 'daymark' );
			case 85:
			case 86:
				return _x( 'Snow showers', 'weather', 'daymark' );
			case 95:
			case 96:
			case 99:
				return _x( 'Thunderstorm', 'weather', 'daymark' );
			default:
				return '—';
		}
	}

	/**
	 * HEIC/HEIF photos, the default format on iPhone (issue #481). Core
	 * converts them to JPEG on upload, but only when the server's image
	 * editor supports HEIC. Image sequences (Live Photos, bursts) are left
	 * out.
	 *
	 * @var string[]
	 */
	public const HEIC_MIME_TYPES = array( 'image/heic', 'image/heif' );

	/**
	 * Image formats AI vision providers accept, so alt text is only asked
	 * for an image a provider can read (issue #481).
	 *
	 * @var string[]
	 */
	public const VISION_MIME_TYPES = array( 'image/jpeg', 'image/png', 'image/gif', 'image/webp' );

	/**
	 * Whether this site takes HEIC/HEIF uploads: only when the server's
	 * image editor can read HEIC, since core then converts the photo to a
	 * JPEG every browser can show (WordPress 6.7+). Without that, the file
	 * would be stored as-is and only Safari could display it.
	 *
	 * @return bool
	 */
	public static function accepts_heic(): bool {
		/**
		 * Filters whether Daymark accepts HEIC/HEIF photo uploads.
		 *
		 * @since 0.20.0
		 *
		 * @param bool $accepts Defaults to whether the server's image editor supports HEIC.
		 */
		return (bool) apply_filters( 'daymark_accept_heic_uploads', wp_image_editor_supports( array( 'mime_type' => 'image/heic' ) ) );
	}

	/**
	 * The image size to ask for when showing an attachment (issue #482).
	 * Core flattens an animated GIF to its first frame when it makes
	 * resized copies, and skips `srcset` for a full-size GIF to keep its
	 * animation, so a GIF is always shown at full size.
	 *
	 * @param int    $attachment_id Attachment ID.
	 * @param string $size          The size wanted for any other image.
	 * @return string
	 */
	public static function display_size( int $attachment_id, string $size ): string {
		return 'image/gif' === get_post_mime_type( $attachment_id ) ? 'full' : $size;
	}

	/**
	 * Content-sniffed MIME aliases mapped to their canonical allowed type.
	 *
	 * Content sniffing (finfo) reports some formats with non-canonical names (e.g. WAV).
	 *
	 * @var array<string, string>
	 */
	private const MIME_ALIASES = array(
		'audio/x-wav'         => 'audio/wav',
		'audio/wave'          => 'audio/wav',
		'audio/mp3'           => 'audio/mpeg',
		'video/x-m4v'         => 'video/mp4',
		'audio/x-m4a'         => 'audio/mp4',
		'audio/m4a'           => 'audio/mp4',
		'audio/x-aac'         => 'audio/aac',
		'audio/x-hx-aac-adts' => 'audio/aac',
	);

	/**
	 * Map a content-sniffed (or extension-checked) MIME type to its
	 * canonical ALLOWED_MIME_TYPES form, so any caller checking a sniffed
	 * MIME against that list (this class's own validate_uploaded_file(),
	 * and Daymark_REST_Controller::ai_transcript()) sees the same aliases
	 * resolved the same way, rather than each maintaining its own list.
	 *
	 * @param string $mime Sniffed or checked MIME type.
	 * @return string Canonical MIME type.
	 */
	public static function canonical_mime( string $mime ): string {
		return self::MIME_ALIASES[ $mime ] ?? $mime;
	}

	/**
	 * The largest accepted size, in bytes, for one file of a given type.
	 *
	 * Video and audio may be up to MAX_MEDIA_FILE_BYTES; everything else
	 * (images) up to MAX_FILE_BYTES.
	 *
	 * @since 0.20.0
	 *
	 * @param string $mime The file's content MIME type.
	 * @return int Maximum size in bytes, at least 1.
	 */
	public static function max_bytes_for_mime( string $mime ): int {
		$family  = strtok( $mime, '/' );
		$default = in_array( $family, array( 'video', 'audio' ), true ) ? self::MAX_MEDIA_FILE_BYTES : self::MAX_FILE_BYTES;

		/**
		 * Filters the maximum accepted size of a single uploaded file, in bytes.
		 *
		 * @param int    $max_bytes Defaults to Daymark_Publisher::MAX_MEDIA_FILE_BYTES
		 *                          for video and audio, MAX_FILE_BYTES otherwise.
		 * @param string $mime      The file's content MIME type (since 0.20.0).
		 */
		$max = (int) apply_filters( 'daymark_upload_max_bytes', $default, $mime );

		return max( 1, $max );
	}

	/**
	 * The MIME type of a file, read from its content.
	 *
	 * Uses finfo, then core's own byte check for image formats an older
	 * libmagic may not know (AVIF, HEIC). An MP4 or WebM file with sound and
	 * no picture (what a browser's recorder makes) is audio/mp4 or
	 * audio/webm, not video. The file name is never used.
	 *
	 * @since 0.20.0
	 *
	 * @param string $path Path to a readable file.
	 * @return string Canonical MIME type, or '' when it can't be read.
	 */
	public static function sniff_mime( string $path ): string {
		if ( '' === $path || ! is_readable( $path ) ) {
			return '';
		}

		$finfo        = new finfo( FILEINFO_MIME_TYPE );
		$content_mime = self::canonical_mime( (string) $finfo->file( $path ) );

		if ( isset( self::AUDIO_CONTAINERS[ $content_mime ] ) && Daymark_Media_Container::is_audio_only( $path, $content_mime ) ) {
			return self::AUDIO_CONTAINERS[ $content_mime ];
		}

		if ( ! in_array( $content_mime, self::ALLOWED_MIME_TYPES, true ) ) {
			$image_mime   = (string) wp_get_image_mime( $path );
			$content_mime = '' !== $image_mime ? self::canonical_mime( $image_mime ) : $content_mime;
		}

		return $content_mime;
	}

	/**
	 * The error for a file type Daymark doesn't take.
	 *
	 * @since 0.22.0
	 *
	 * @param string $content_mime The file's content type, when known.
	 * @return WP_Error Code invalid_mime, status 400.
	 */
	public static function type_not_allowed( string $content_mime = '' ): WP_Error {
		// A .webm file passes the name check because it may be a sound
		// recording; say why one with a picture is refused.
		$message = 'video/webm' === $content_mime
			? __( "Daymark can't publish WebM video. Please use MP4 or MOV.", 'daymark' )
			: __( 'File type not allowed.', 'daymark' );

		return new WP_Error( 'invalid_mime', $message, array( 'status' => 400 ) );
	}

	/**
	 * Run a WordPress file type check with a sound-only MP4 or WebM file
	 * reported as audio.
	 *
	 * WordPress names a file's type from its extension and calls an .mp4 or
	 * .webm file video, and before 7.2 refuses an .m4a file whose content
	 * looks like video (a browser recording does; WordPress 7.2 accepts it
	 * as audio/mpeg, which is kept). While the callback runs, its
	 * wp_check_filetype_and_ext() result for this one file is set to
	 * audio/mp4 or audio/webm, and only when the content was found to be
	 * sound-only, WordPress didn't already call it audio, and the extension
	 * is one this site allows and one that file can carry.
	 *
	 * @since 0.22.0
	 *
	 * @param string   $path         The file being checked.
	 * @param string   $content_mime Its type from sniff_mime().
	 * @param callable $callback     Runs the check (or the sideload that runs it).
	 * @return mixed What the callback returns.
	 */
	private static function with_audio_file_type( string $path, string $content_mime, callable $callback ) {
		if ( '' === $path || ! isset( self::AUDIO_CONTAINER_EXTENSIONS[ $content_mime ] ) ) {
			return $callback();
		}

		$filter = static function ( $data, $file, $filename, $mimes ) use ( $path, $content_mime ) {
			if ( $file !== $path || ! is_array( $data ) || str_starts_with( (string) ( $data['type'] ?? '' ), 'audio/' ) ) {
				return $data;
			}

			$check = wp_check_filetype( (string) $filename, is_array( $mimes ) ? $mimes : null );
			$ext   = strtolower( (string) ( $check['ext'] ?? '' ) );

			if ( '' === $ext || ! in_array( $ext, self::AUDIO_CONTAINER_EXTENSIONS[ $content_mime ], true ) ) {
				return $data;
			}

			return array(
				'ext'             => $ext,
				'type'            => $content_mime,
				'proper_filename' => false,
			);
		};

		add_filter( 'wp_check_filetype_and_ext', $filter, 10, 4 );

		try {
			return $callback();
		} finally {
			remove_filter( 'wp_check_filetype_and_ext', $filter, 10 );
		}
	}

	/**
	 * Publish a Mark.
	 *
	 * Validates and sideloads media, detects the primary Mark type,
	 * creates a standard `post` with block markup, writes all `_daymark_*`
	 * metadata, and fires `daymark_published`.
	 *
	 * @param array<string, mixed>                $data  Sanitized Mark input. Supported keys:
	 *                                                   caption, title, primary_type,
	 *                                                   syndication_targets, default_destinations,
	 *                                                   ai_assist_used, captured_at, location_lat,
	 *                                                   location_lng, location_accuracy,
	 *                                                   media_ids (files already uploaded
	 *                                                   through Daymark_Uploads).
	 * @param array<string, array<string, mixed>> $files $_FILES-style array of uploaded media.
	 * @return int|WP_Error Post ID on success.
	 */
	public function publish( array $data, array $files = array() ) {
		$caption    = trim( wp_kses_post( (string) ( $data['caption'] ?? '' ) ) );
		$transcript = mb_substr( sanitize_textarea_field( (string) ( $data['transcript'] ?? '' ) ), 0, self::MAX_TRANSCRIPT_CHARS );

		// Resolved up front (independent of the not-yet-known media-derived
		// $type below) since a Checkin Mark's place name is itself real,
		// substantive content — the empty-content guard immediately below
		// must treat "a place, no caption, no media" as a valid Checkin,
		// not an empty Mark. $location is resolved here too (rather than
		// only after the post exists, where it was resolved before this
		// Mark type existed) since build_block_markup()'s own place block
		// needs it before the insert — resolve_location() is a pure
		// read of $data with no side effects, so computing it this early
		// costs nothing and lets both the pre-insert block markup and the
		// post-insert meta write below share one resolved value.
		$place_name = $this->resolve_place_name( $data );
		$location   = $this->resolve_location( $data );

		// A place belongs to a Check In, and a Mark is only ever a Check In
		// by explicit request (detect_primary_type() never picks it). A
		// place sent with any other type is dropped, so it can't make an
		// otherwise empty Mark pass the check below or be stored on a Mark
		// that never shows it.
		$requested_type = sanitize_key( (string) ( $data['primary_type'] ?? '' ) );

		if ( 'checkin' !== $requested_type ) {
			$place_name = null;
		}

		// Files the composer already uploaded through Daymark_Uploads
		// (issue #483). Each must be the current user's own staged upload;
		// see Daymark_Uploads::resolve_media_ids().
		$requested = Daymark_Uploads::resolve_media_ids( $data['media_ids'] ?? null, 0, get_current_user_id() );

		if ( is_wp_error( $requested ) ) {
			return $requested;
		}

		$file_list = $this->normalize_files( $files );

		// A Reblog with no comment of its own is still content: it leads
		// with an embed of the reblogged post (see build_reblog_embed_block()).
		if ( empty( $file_list ) && empty( $requested['ids'] ) && '' === $caption && null === $place_name
			&& null === $this->resolve_repost_of( $data ) ) {
			return new WP_Error(
				'daymark_empty',
				__( 'A Mark needs media or text.', 'daymark' ),
				array( 'status' => 400 )
			);
		}

		// Validate every file (and the request total) BEFORE uploading any.
		$valid = $this->validate_file_list( $file_list );

		if ( is_wp_error( $valid ) ) {
			return $valid;
		}

		$sideloaded = $this->sideload_files( $file_list );

		if ( is_wp_error( $sideloaded ) ) {
			return $sideloaded;
		}

		// Already-uploaded files first, in the order the client sent them,
		// then any sent in this request. The client sends alt[] in the same
		// order, so positional alt text lines up with this list.
		$media_ids = array_merge( $requested['new'], $sideloaded );

		// Crop and rotate from the photo sheet, made before the Mark's
		// content is built so it shows the edited photo. Only this Mark's
		// own files can be named; see Daymark_Image_Edit::apply_map().
		Daymark_Image_Edit::apply_map( $data['media_edits'] ?? null, $media_ids );

		$type = $this->detect_primary_type( $media_ids, $requested_type );

		// Location is kept for Check Ins only. A Check In's place is its
		// content; on any other Mark a location was background data the
		// author never asked to keep, so it's dropped even if a client
		// sends one.
		if ( 'checkin' !== $type ) {
			$location = null;
		}

		// A Like Mark (the composer's "Like" toggle on a subscribed post) is a
		// pure engagement signal, not user-chosen publishable content — it
		// must never reach a real syndication destination, regardless of the
		// type's model defaults or the user's own remembered per-type
		// preference. Resolved here (rather than only after the meta is
		// written below) so destinations are never even considered for it.
		// See the "Like Marks never syndicate or appear in site discovery"
		// decision.
		$like_of    = $this->resolve_like_of( $data );
		$repost_of  = $this->resolve_repost_of( $data );
		$is_like_of = null !== $like_of;

		// A Reblog Mark leads with a core/embed block for the reblogged
		// post, so it shows as the original's own embed card wherever
		// WordPress can embed it, and as a plain link where it can't. The
		// caption credits the source: "Author, example.com" when the
		// Reblog screen sent the author, otherwise just the site.
		$reblog = null;

		if ( null !== $repost_of ) {
			$host   = (string) wp_parse_url( $repost_of, PHP_URL_HOST );
			$author = sanitize_text_field( (string) ( $data['reblog_author'] ?? '' ) );

			if ( '' !== $author && '' !== $host ) {
				/* translators: 1: author name, 2: site, e.g. example.com */
				$source = sprintf( __( '%1$s, %2$s', 'daymark' ), $author, $host );
			} else {
				$source = '' !== $author ? $author : $host;
			}

			$reblog = array(
				'url'    => $repost_of,
				'source' => $source,
			);
		}

		// Idempotency guard: Like/Repost are instant, tap-to-toggle actions
		// whose "am I already liked/reposted" state is read from an
		// in-memory item the client may not have refreshed since another
		// screen (or an earlier tap) already created one for this exact
		// target — see "Duplicate Like Marks" investigation. A second tap
		// that still believes it's un-toggled must reuse the existing,
		// still-published Mark rather than create a sibling one; a target
		// whose only match is trashed (the toggle-off path) falls through
		// and creates a fresh Mark as normal.
		if ( null !== $like_of ) {
			$existing_id = $this->find_published_mark_by_target_url( '_daymark_like_of', $like_of );

			if ( 0 !== $existing_id ) {
				// Only files sent in this request. A staged upload stays
				// staged, and the cleanup cron removes it if nothing uses it.
				foreach ( $sideloaded as $attachment_id ) {
					wp_delete_attachment( $attachment_id, true );
				}

				return $existing_id;
			}
		}

		if ( null !== $repost_of ) {
			$existing_id = $this->find_published_mark_by_target_url( '_daymark_repost_of', $repost_of );

			if ( 0 !== $existing_id ) {
				// Only files sent in this request. A staged upload stays
				// staged, and the cleanup cron removes it if nothing uses it.
				foreach ( $sideloaded as $attachment_id ) {
					wp_delete_attachment( $attachment_id, true );
				}

				return $existing_id;
			}
		}

		if ( $is_like_of ) {
			$defaults           = array();
			$targets            = array();
			$selection_provided = false;
		} else {
			$defaults = $this->sanitize_connector_ids( $data['default_destinations'] ?? array() );

			if ( empty( $defaults ) ) {
				$defaults = $this->get_registry_defaults( $type );
			}

			$raw_targets = $data['syndication_targets'] ?? null;
			$targets     = $this->sanitize_connector_ids( $raw_targets ?? array() );

			// Distinguish "no selection sent" (fall back to defaults) from an
			// explicit empty selection (user deselected every destination).
			$selection_provided = $this->list_provided( $raw_targets, $data['targets_set'] ?? false );
		}

		// Categories: the site-filing counterpart to destinations. Same
		// "provided vs fall back to the remembered per-type default" rule,
		// then the site's own default categories for the type. An empty
		// effective default just leaves the WordPress default category in
		// place.
		$raw_categories    = $data['categories'] ?? null;
		$categories        = $this->sanitize_category_ids( $raw_categories ?? array() );
		$category_provided = $this->list_provided( $raw_categories, $data['categories_set'] ?? false );

		if ( ! $category_provided ) {
			$categories = $this->get_effective_categories( $type );
		}

		if ( ! $selection_provided && ! $is_like_of ) {
			// Auto-applied defaults only go to destinations that can
			// actually publish (connected connectors). The raw model
			// defaults are still recorded in _daymark_default_destinations;
			// explicit selections (e.g. tests, API callers) are honored
			// as-is, mocked or not. The user's remembered selection for
			// this Mark type wins over the model defaults.
			$targets = $this->filter_connected( $this->get_effective_defaults( $type ) );
		}

		$title = sanitize_text_field( (string) ( $data['title'] ?? '' ) );

		if ( '' === $title ) {
			$title = 'checkin' === $type
				? $this->generate_title( '', $place_name )
				: $this->generate_title( $caption );
		}

		// An explicitly requested draft always wins; a requested (or
		// implied) publish still requires the capability.
		$wants_draft   = isset( $data['status'] ) && 'draft' === $data['status'];
		$final_publish = ! $wants_draft && current_user_can( 'publish_posts' );

		// Controllable third-party helpers (Share on Mastodon, Autoshare
		// for Twitter, …). A present `publish_helpers` field means the app
		// rendered the toggles and the user's choice is authoritative; an
		// absent field means don't interfere with those plugins' defaults.
		$has_helper_selection = array_key_exists( 'publish_helpers', $data );
		$helper_selection     = $has_helper_selection ? $this->sanitize_helper_ids( $data['publish_helpers'] ) : array();

		// When helpers are in play — or this is a Like Mark, which needs its
		// own Jetpack Publicize suppression meta (see
		// Daymark_Like_Visibility::suppress_publicize_on_insert()) in place
		// before Jetpack's own publish-time hook fires — insert as a draft
		// first so the relevant meta is already there when the publish
		// transition runs each plugin's control filter, then transition to
		// publish below.
		$defer_helpers = $final_publish && ( $has_helper_selection || $is_like_of );

		// Publish later: a time in the future holds the Mark as a scheduled
		// post, and WordPress publishes it then. Its meta (destinations, the
		// helper selection) is all in place long before that, so it needs no
		// draft-first step. A Like or Reblog is never scheduled.
		$publish_at = ( $final_publish && ! $is_like_of && null === $repost_of )
			? $this->resolve_publish_at( $data['publish_at'] ?? null )
			: null;

		if ( null !== $publish_at ) {
			$defer_helpers = false;
		}

		// Quiet capture: camera EXIF (first image only — video/audio never
		// carry EXIF) is read once here, before the post exists, so its
		// created_timestamp is available as the second-priority signal for
		// the capture-time resolution immediately below. The camera fields
		// themselves are written to post meta after the insert succeeds.
		$camera_info = $this->extract_camera_info( $media_ids );
		$captured_at = $this->resolve_captured_at( $data['captured_at'] ?? null, $camera_info['exif_timestamp'] );

		$checkin = null;

		if ( 'checkin' === $type && null !== $place_name ) {
			$checkin = array(
				'place'    => $place_name,
				'location' => $location,
			);
		}

		$post_data = array(
			// NEVER a custom post type for real content — a Mark is a
			// standard post. The one exception is a Like Mark: a pure
			// engagement signal, not content, so it lives on its own
			// non-listed post type and never appears anywhere a post does
			// (see Daymark_Like_Visibility::POST_TYPE).
			'post_type'    => $is_like_of ? Daymark_Like_Visibility::POST_TYPE : 'post',
			'post_status'  => null !== $publish_at ? 'future' : ( ( $final_publish && ! $defer_helpers ) ? 'publish' : 'draft' ),
			'post_author'  => get_current_user_id(),
			'post_title'   => $title,
			// wp_insert_post() strips backslashes, so the markup is slashed
			// first: a block's encoded attributes (an embed URL's `\u0026`)
			// and any backslash in the caption would otherwise be lost.
			'post_content' => wp_slash( $this->build_block_markup( $media_ids, $caption, $reblog, $checkin ) ),
			'post_excerpt' => wp_trim_words( wp_strip_all_tags( $caption ), 24, '…' ),
		);

		// A resolved capture time (client-supplied or EXIF) becomes the
		// Mark's real post_date; with neither signal, wp_insert_post() keeps
		// its own unchanged default of "now".
		if ( null !== $captured_at ) {
			$post_data['post_date_gmt'] = $captured_at;
			$post_data['post_date']     = get_date_from_gmt( $captured_at );
		}

		// A scheduled Mark is dated when it goes out, not when its photo was
		// taken (that still goes in _daymark_captured_at below).
		if ( null !== $publish_at ) {
			$post_data['post_date_gmt'] = $publish_at;
			$post_data['post_date']     = get_date_from_gmt( $publish_at );
		}

		$post_id = wp_insert_post( $post_data, true );

		if ( is_wp_error( $post_id ) ) {
			// Clean up orphaned attachments so failed publishes leave no
			// debris. Staged uploads are left for a retry; the cleanup cron
			// removes them if nothing ever uses them.
			foreach ( $sideloaded as $attachment_id ) {
				wp_delete_attachment( $attachment_id, true );
			}

			$post_id->add_data( array( 'status' => 500 ) );

			return $post_id;
		}

		$this->attach_media( $post_id, $media_ids, $type );
		Daymark_Uploads::release_staged( $requested['new'] );

		if ( $selection_provided ) {
			$this->remember_destination_prefs( $type, $targets );
		}

		// File the Mark under the chosen (or remembered) categories. An
		// explicit selection — even an empty one — is remembered as the new
		// per-type default; wp_set_post_categories() with an empty list falls
		// back to the site's default category, which is the intended "none".
		if ( $category_provided ) {
			$this->remember_category_prefs( $type, $categories );
		}
		// A Like Mark's own post type has no categories/tags at all.
		if ( ! $is_like_of && ( $category_provided || ! empty( $categories ) ) ) {
			wp_set_post_categories( $post_id, $categories, false );
		}

		// Apply AI-Assist-accepted tags and alt text when provided.
		$tags = array_filter( array_map( 'sanitize_text_field', (array) ( $data['tags'] ?? array() ) ) );
		if ( $tags && ! $is_like_of ) {
			wp_set_post_tags( $post_id, $tags, true );
		}

		// Per-image alt text, positional against the uploaded files (and so
		// against $media_ids in the same order). Falls back to the legacy
		// single alt_text for the first image when no positional list is sent.
		$this->apply_positional_alt( $media_ids, $data['alt'] ?? null );

		$alt_text = sanitize_text_field( (string) ( $data['alt_text'] ?? '' ) );
		if ( '' !== $alt_text && $media_ids && ! isset( $data['alt'] ) ) {
			$first_id = (int) $media_ids[0];
			if ( wp_attachment_is_image( $first_id ) && '' === (string) get_post_meta( $first_id, '_wp_attachment_image_alt', true ) ) {
				update_post_meta( $first_id, '_wp_attachment_image_alt', $alt_text );
			}
		}

		$ai_assist_used = ! empty( $data['ai_assist_used'] ) ? '1' : '0';

		update_post_meta( $post_id, '_daymark_is_mark', '1' );
		// Raw caption, so editing can reopen the composer losslessly
		// (post_content is derived block markup, post_excerpt is trimmed).
		update_post_meta( $post_id, '_daymark_caption', $caption );
		update_post_meta( $post_id, '_daymark_transcript', $transcript );
		update_post_meta( $post_id, '_daymark_primary_type', $type );
		update_post_meta( $post_id, '_daymark_media_ids', wp_json_encode( array_map( 'intval', $media_ids ) ) );
		update_post_meta( $post_id, '_daymark_syndication_targets', wp_json_encode( $targets ) );
		update_post_meta( $post_id, '_daymark_default_destinations', wp_json_encode( $defaults ) );
		update_post_meta( $post_id, '_daymark_syndication_status', 'not_attempted' );
		update_post_meta( $post_id, '_daymark_external_posts', wp_json_encode( (object) array() ) );
		update_post_meta( $post_id, '_daymark_comment_backflow_enabled', '1' );
		update_post_meta( $post_id, '_daymark_ai_assist_used', $ai_assist_used );
		update_post_meta( $post_id, '_daymark_created_from', 'mobile' );

		// Quiet metadata capture: date/time, camera EXIF, location, weather,
		// reading time, all best-effort and never blocking. See this
		// method's own captured_at/camera_info resolution above and the
		// per-helper docblocks below for how each degrades to "field simply
		// absent" on failure.
		if ( ! empty( $camera_info['camera'] ) ) {
			// Slashed, as update_post_meta() strips slashes: without it the JSON
			// escapes of a quote mark or a non-English letter in a camera's
			// name were lost, and the value could no longer be read.
			update_post_meta( $post_id, '_daymark_camera', wp_slash( (string) wp_json_encode( $camera_info['camera'] ) ) );
		}

		if ( null !== $captured_at ) {
			update_post_meta( $post_id, '_daymark_captured_at', $captured_at );
		}

		if ( null !== $publish_at ) {
			update_post_meta( $post_id, self::SCHEDULED_META, '1' );
		}

		// $location was already resolved above (needed before the insert
		// for the checkin place block) — reused here rather than resolved
		// a second time.
		if ( null !== $location ) {
			update_post_meta( $post_id, '_daymark_location', wp_json_encode( $location ) );

			// Weather is only ever attempted alongside a resolved location,
			// and once per Mark: here, or in update() when a draft's
			// location first arrives on a later save. Never on every
			// autosave, so a keystroke-triggered save fires no third-party
			// request.
			$weather = $this->fetch_weather( (float) $location['lat'], (float) $location['lng'] );

			if ( null !== $weather ) {
				update_post_meta( $post_id, '_daymark_weather', wp_slash( (string) wp_json_encode( $weather ) ) );
				$this->maybe_bridge_weather_to_simple_location( $post_id, $weather );
			}

			$this->maybe_bridge_location_to_simple_location( $post_id, $location, $place_name );
		}

		if ( null !== $place_name ) {
			update_post_meta( $post_id, '_daymark_place_name', $place_name );
		}

		$in_reply_to = $this->resolve_in_reply_to( $data );

		if ( null !== $in_reply_to ) {
			update_post_meta( $post_id, '_daymark_in_reply_to', $in_reply_to );
		}

		if ( null !== $repost_of ) {
			update_post_meta( $post_id, '_daymark_repost_of', $repost_of );
		}

		if ( null !== $like_of ) {
			update_post_meta( $post_id, '_daymark_like_of', $like_of );
		}

		$this->apply_reading_time( $post_id, $caption, $transcript );

		if ( $has_helper_selection ) {
			update_post_meta( $post_id, Daymark_Publish_Helpers::CONTROL_META, wp_json_encode( $helper_selection ) );
		}

		$this->apply_post_format( $post_id, $type );
		Daymark_Post_Kinds::set_mark_kind( $post_id, $type );

		$daymark_data = array(
			'post_id'              => $post_id,
			'primary_type'         => $type,
			'media_ids'            => array_map( 'intval', $media_ids ),
			'caption'              => $caption,
			'syndication_targets'  => $targets,
			'default_destinations' => $defaults,
			'post_status'          => get_post_status( $post_id ),
			'ai_assist_used'       => $ai_assist_used,
			'created_from'         => 'mobile',
		);

		/**
		 * Fires after a Mark has been successfully created.
		 *
		 * @param int                  $post_id     The Mark post ID.
		 * @param array<string, mixed> $daymark_data Mark context data.
		 */
		do_action( 'daymark_published', $post_id, $daymark_data );

		if ( $defer_helpers ) {
			if ( $is_like_of && class_exists( 'Daymark_Like_Visibility' ) ) {
				Daymark_Like_Visibility::suppress_publicize_on_insert( $post_id );
			}

			// Meta (incl. the helper selection) is now in place; go live.
			// The draft→publish transition runs connector syndication via
			// syndicate_on_publish() and lets each opted-in third-party
			// plugin publish through its own control filter.
			wp_update_post(
				array(
					'ID'          => $post_id,
					'post_status' => 'publish',
				)
			);
		} elseif ( 'publish' === get_post_status( $post_id ) ) {
			// Drafts never syndicate. Targets stay stored in post meta with
			// status 'not_attempted'; syndicate_on_publish() runs them when
			// the Mark goes live — from the app or wp-admin alike.
			$this->maybe_syndicate( $post_id, $targets, $daymark_data );
		}

		return $post_id;
	}

	/**
	 * Sanitize a list of controllable helper ids to the currently active
	 * ones, dropping anything unknown or inactive.
	 *
	 * @param mixed $raw Raw ids (array or JSON string).
	 * @return string[]
	 */
	private function sanitize_helper_ids( $raw ): array {
		if ( is_string( $raw ) ) {
			$decoded = json_decode( $raw, true );
			$raw     = is_array( $decoded ) ? $decoded : array();
		}

		if ( ! is_array( $raw ) ) {
			return array();
		}

		$ids = array_map( 'sanitize_key', array_map( 'strval', $raw ) );

		return array_values( array_intersect( $ids, Daymark_Publish_Helpers::controllable_ids() ) );
	}

	/**
	 * Update an existing Mark: caption, media, targets, and status.
	 *
	 * Meta is written before the post update so a draft→publish here
	 * fires syndicate_on_publish() against the fresh targets. Existing
	 * media is kept unless media_remove names it (see
	 * resolve_removed_media()), reordered first if a valid media_order was
	 * given (see apply_media_order()); new files are appended after it.
	 *
	 * @param int                                 $post_id The Mark post ID.
	 * @param array<string, mixed>                $data    Sanitized input: caption, title,
	 *                                                     primary_type, syndication_targets,
	 *                                                     status, tags, alt_text, captured_at,
	 *                                                     location_lat, location_lng,
	 *                                                     location_accuracy, media_order,
	 *                                                     media_ids (files already uploaded
	 *                                                     through Daymark_Uploads),
	 *                                                     media_remove (media to take off).
	 * @param array<string, array<string, mixed>> $files   $_FILES-style array of new media.
	 * @return int|WP_Error Post ID on success.
	 */
	public function update( int $post_id, array $data, array $files = array() ) {
		$post = get_post( $post_id );

		if ( ! $post instanceof WP_Post || '1' !== get_post_meta( $post_id, '_daymark_is_mark', true ) ) {
			return new WP_Error(
				'daymark_not_found',
				__( 'Not a Mark post.', 'daymark' ),
				array( 'status' => 404 )
			);
		}

		$caption    = trim( wp_kses_post( (string) ( $data['caption'] ?? '' ) ) );
		$transcript = mb_substr( sanitize_textarea_field( (string) ( $data['transcript'] ?? '' ) ), 0, self::MAX_TRANSCRIPT_CHARS );

		// See publish()'s matching resolution for why this happens up
		// front — a Checkin Mark's place name is itself real content.
		$place_name = $this->resolve_place_name( $data );
		$location   = $this->resolve_location( $data );

		// A place only counts on a Check In, as in publish(). A save that
		// names no type keeps a stored Check In a Check In (see the type
		// resolution below), so its place still counts then.
		$stored_type    = (string) get_post_meta( $post_id, '_daymark_primary_type', true );
		$requested_type = sanitize_key( (string) ( $data['primary_type'] ?? '' ) );

		if ( 'checkin' !== ( '' === $requested_type ? $stored_type : $requested_type ) ) {
			$place_name = null;
		}

		$existing_media = json_decode( (string) get_post_meta( $post_id, '_daymark_media_ids', true ), true );
		$existing_media = is_array( $existing_media ) ? array_values( array_map( 'intval', $existing_media ) ) : array();
		$stored_media   = $existing_media;

		// Files the composer already uploaded through Daymark_Uploads
		// (issue #483): either staged uploads to attach now, or files an
		// earlier save already attached to this Mark (sent again, since the
		// composer can't tell which save reached the server).
		$requested = Daymark_Uploads::resolve_media_ids( $data['media_ids'] ?? null, $post_id, get_current_user_id() );

		if ( is_wp_error( $requested ) ) {
			return $requested;
		}

		// Media the composer took off this Mark (the × on a photo). It
		// leaves the Mark's list here, and is detached below; the file
		// itself stays in the Media Library.
		$removed = $this->resolve_removed_media( $data['media_remove'] ?? null, $existing_media );

		if ( $removed ) {
			$existing_media = array_values( array_diff( $existing_media, $removed ) );
		}

		$file_list = $this->normalize_files( $files );

		if ( '' === $caption && empty( $existing_media ) && empty( array_diff( $requested['ids'], $removed ) ) && empty( $file_list ) && null === $place_name ) {
			return new WP_Error(
				'daymark_empty',
				__( 'A Mark needs media or text.', 'daymark' ),
				array( 'status' => 400 )
			);
		}

		$valid = $this->validate_file_list( $file_list );

		if ( is_wp_error( $valid ) ) {
			return $valid;
		}

		$sideloaded = $this->sideload_files( $file_list );

		if ( is_wp_error( $sideloaded ) ) {
			return $sideloaded;
		}

		// Newly attached media: staged uploads first, then files sent in
		// this request, appended after what the Mark already has.
		$new_ids = array_merge( $requested['new'], array_map( 'intval', $sideloaded ) );

		// Manual gallery reordering (issue #250). The client's order may
		// cover everything (existing plus the files attached now, which is
		// what the composer sends) or only the existing media (older
		// clients). Either is honored only as an exact permutation; anything
		// else keeps the stored order with new files appended.
		$media_ids = array_merge( $existing_media, $new_ids );
		$ordered   = $this->apply_media_order( $media_ids, $data['media_order'] ?? null );

		if ( $ordered === $media_ids && ! empty( $existing_media ) ) {
			$ordered = array_merge( $this->apply_media_order( $existing_media, $data['media_order'] ?? null ), $new_ids );
		}

		$media_ids = $ordered;

		// An edit that names no type keeps the stored one when there's no
		// media to detect from (a caption-only edit must not silently
		// become a 'note', which would muddle per-type memory for
		// destinations and categories), and always for a Check In, which
		// its photo would otherwise turn into a photo Mark. The exception
		// is an edit that took the last of the Mark's media off: a photo
		// Mark with no photos left is worked out again, as a Note.
		$emptied = ! empty( $removed ) && empty( $media_ids );

		if ( '' === $requested_type && ( 'checkin' === $stored_type || ( empty( $media_ids ) && ! $emptied ) ) ) {
			$requested_type = $stored_type;
		}

		$type = $this->detect_primary_type( $media_ids, $requested_type );

		// Location is kept for Check Ins only. A Check In's place is its
		// content; on any other Mark a location was background data the
		// author never asked to keep, so it's dropped even if a client
		// sends one.
		if ( 'checkin' !== $type ) {
			$location = null;
		}

		$raw_targets = $data['syndication_targets'] ?? null;

		// A Like Mark never syndicates, even on an edit — see publish()'s own
		// matching guard for the full rationale. Checked against the post's
		// own stored meta (not $data) since an ordinary edit request never
		// resends like_of at all.
		$is_like_of = '' !== (string) get_post_meta( $post_id, '_daymark_like_of', true );

		if ( ! $is_like_of && $this->list_provided( $raw_targets, $data['targets_set'] ?? false ) ) {
			$targets = $this->sanitize_connector_ids( $raw_targets );
			update_post_meta( $post_id, '_daymark_syndication_targets', wp_json_encode( $targets ) );
			$this->remember_destination_prefs( $type, $targets );
		}

		$raw_categories      = $data['categories'] ?? null;
		$categories_provided = $this->list_provided( $raw_categories, $data['categories_set'] ?? false );
		$categories          = $categories_provided ? $this->sanitize_category_ids( $raw_categories ) : array();

		$title = sanitize_text_field( (string) ( $data['title'] ?? '' ) );

		if ( '' === $title ) {
			$title = 'checkin' === $type
				? $this->generate_title( '', $place_name )
				: $this->generate_title( $caption );
		}

		$new_status = $post->post_status;

		// Publish later (see resolve_publish_at()). A scheduled Mark stays
		// scheduled through the composer's own background saves, which ask
		// for a draft; only a hand-made save changes that: Save as draft
		// takes it off the schedule, Publish with a later time moves it, and
		// Publish with no time sends it out now.
		$was_scheduled  = 'future' === $post->post_status;
		$keeps_schedule = $was_scheduled && ! empty( $data['autosave'] );
		$publish_at     = null;

		if ( $keeps_schedule ) {
			$new_status = 'future';
		} elseif ( isset( $data['status'] ) && 'draft' === $data['status'] ) {
			$new_status = 'draft';
		} elseif ( isset( $data['status'] ) && 'publish' === $data['status'] && current_user_can( 'publish_posts' ) ) {
			// Never for a Mark that is already out, nor a Like or Reblog.
			$publish_at = 'publish' === $post->post_status || $is_like_of || '' !== (string) get_post_meta( $post_id, '_daymark_repost_of', true )
				? null
				: $this->resolve_publish_at( $data['publish_at'] ?? null );
			$new_status = null !== $publish_at ? 'future' : 'publish';
		}

		if ( ! empty( $new_ids ) ) {
			$this->attach_media( $post_id, $new_ids, $type, false );
			Daymark_Uploads::release_staged( $requested['new'] );
		}

		if ( $removed ) {
			$this->detach_media( $post_id, $removed );
		}

		// Photos added by a later save, reordered, or removed: the featured
		// image follows the Mark's first photo again. A Mark whose photos
		// didn't change keeps whatever featured image it has.
		if ( $media_ids !== $stored_media ) {
			$this->sync_featured_image( $post_id, $media_ids, $type, $removed );
		}

		// With tags_set the request carries the Mark's complete tag list,
		// so it replaces what's stored (and an empty list clears it).
		// Without it, tags are only added, as before.
		$tags = array_values( array_filter( array_map( 'sanitize_text_field', (array) ( $data['tags'] ?? array() ) ) ) );
		if ( ! empty( $data['tags_set'] ) ) {
			wp_set_post_tags( $post_id, $tags, false );
		} elseif ( $tags ) {
			wp_set_post_tags( $post_id, $tags, true );
		}

		// Alt text: positional for the files named in this request
		// (media_ids[] in the client's order, then files[]), plus a map
		// keyed by attachment ID for media already on the Mark (edited in
		// place). Both are scoped to this Mark's own media or the user's own
		// staged uploads, so an edit can never overwrite alt text on an
		// attachment that belongs elsewhere.
		// A removed file keeps its place in the list (as 0, which is
		// skipped), so the alt text after it still lines up.
		$alt_ids = array_map(
			static function ( $id ) use ( $removed ) {
				return in_array( (int) $id, $removed, true ) ? 0 : (int) $id;
			},
			$requested['ids']
		);

		$this->apply_positional_alt( array_merge( $alt_ids, array_map( 'intval', $sideloaded ) ), $data['alt'] ?? null );
		$this->apply_alt_map( $data['existing_alt'] ?? null, $media_ids );

		// Crop and rotate from the photo sheet, for this Mark's own photos,
		// before the content is rebuilt below with each photo's address.
		Daymark_Image_Edit::apply_map( $data['media_edits'] ?? null, $media_ids );

		$alt_text = sanitize_text_field( (string) ( $data['alt_text'] ?? '' ) );
		if ( '' !== $alt_text && $media_ids && ! isset( $data['alt'] ) && ! isset( $data['existing_alt'] ) ) {
			$first_id = (int) $media_ids[0];
			if ( wp_attachment_is_image( $first_id ) && '' === (string) get_post_meta( $first_id, '_wp_attachment_image_alt', true ) ) {
				update_post_meta( $first_id, '_wp_attachment_image_alt', $alt_text );
			}
		}

		update_post_meta( $post_id, '_daymark_caption', $caption );
		update_post_meta( $post_id, '_daymark_transcript', $transcript );
		update_post_meta( $post_id, '_daymark_primary_type', $type );
		update_post_meta( $post_id, '_daymark_media_ids', wp_json_encode( $media_ids ) );

		// A Check In that becomes another kind of Mark (the composer's Place
		// switch, turned off) keeps no record of where it was.
		if ( 'checkin' === $stored_type && 'checkin' !== $type ) {
			$this->clear_checkin_data( $post_id );
		}

		// Helper selection is written before the status update below so a
		// draft→publish transition here fires each plugin's control filter
		// against the fresh choice.
		if ( array_key_exists( 'publish_helpers', $data ) ) {
			update_post_meta( $post_id, Daymark_Publish_Helpers::CONTROL_META, wp_json_encode( $this->sanitize_helper_ids( $data['publish_helpers'] ) ) );
		}

		// Re-apply in case the type changed on edit (e.g. adding media to a note).
		$this->apply_post_format( $post_id, $type );

		// Quiet capture, resolved against the FULL (existing + new) media
		// list — see extract_camera_info()'s own docblock for why only the
		// first image is considered. Mirrors publish()'s own resolution;
		// unlike publish(), a null result here simply leaves the Mark's
		// existing post_date/_daymark_captured_at untouched rather than
		// falling back to "now" — an edit with no fresh signal should never
		// silently move an already-correct capture time.
		$camera_info = $this->extract_camera_info( $media_ids );
		$captured_at = $this->resolve_captured_at( $data['captured_at'] ?? null, $camera_info['exif_timestamp'] );

		$checkin = null;

		if ( 'checkin' === $type && null !== $place_name ) {
			$checkin = array(
				'place'    => $place_name,
				'location' => $location,
			);
		}

		$update_data = array(
			'ID'           => $post_id,
			'post_title'   => $title,
			// Slashed for the same reason as in publish().
			'post_content' => wp_slash( $this->build_block_markup( $media_ids, $caption, null, $checkin ) ),
			'post_excerpt' => wp_trim_words( wp_strip_all_tags( $caption ), 24, '…' ),
			'post_status'  => $new_status,
		);

		// A Mark that was scheduled keeps the date it goes (or went) out on:
		// when its photo was taken never moves that.
		$dated_by_schedule = 'future' === $new_status
			|| ( 'publish' === $post->post_status && '1' === get_post_meta( $post_id, self::SCHEDULED_META, true ) );

		if ( null !== $captured_at && ! $dated_by_schedule ) {
			$update_data['post_date_gmt'] = $captured_at;
			$update_data['post_date']     = get_date_from_gmt( $captured_at );
		}

		if ( null !== $publish_at ) {
			// edit_date: without it WordPress drops a date given to a draft.
			$update_data['post_date_gmt'] = $publish_at;
			$update_data['post_date']     = get_date_from_gmt( $publish_at );
			$update_data['edit_date']     = true;
		} elseif ( $was_scheduled && 'publish' === $new_status && ! isset( $update_data['post_date_gmt'] ) ) {
			// Published now instead: dated now, or WordPress would schedule
			// it again for the old time.
			$update_data['post_date_gmt'] = current_time( 'mysql', true );
			$update_data['post_date']     = current_time( 'mysql' );
			$update_data['edit_date']     = true;
		} elseif ( $was_scheduled && 'draft' === $new_status ) {
			// Off the schedule: an undated draft again, so a later Publish
			// goes out then.
			$update_data['post_date_gmt'] = '0000-00-00 00:00:00';
			$update_data['post_date']     = current_time( 'mysql' );
		}

		$result = wp_update_post( $update_data, true );

		if ( is_wp_error( $result ) ) {
			$result->add_data( array( 'status' => 500 ) );

			return $result;
		}

		// File under the chosen categories AFTER wp_update_post: an update
		// with no post_category re-applies $post_before's categories (core
		// post.php), which would otherwise clobber a fresh selection here.
		if ( $categories_provided ) {
			wp_set_post_categories( $post_id, $categories, false );
			$this->remember_category_prefs( $type, $categories );
		}

		// Quiet metadata capture, continued (see publish()'s matching block
		// for the full rationale). Weather is fetched at most once per Mark
		// (see the location block below), never on every edit or autosave.
		if ( ! empty( $camera_info['camera'] ) ) {
			// Slashed, as update_post_meta() strips slashes: without it the JSON
			// escapes of a quote mark or a non-English letter in a camera's
			// name were lost, and the value could no longer be read.
			update_post_meta( $post_id, '_daymark_camera', wp_slash( (string) wp_json_encode( $camera_info['camera'] ) ) );
		}

		if ( null !== $captured_at ) {
			update_post_meta( $post_id, '_daymark_captured_at', $captured_at );
		}

		if ( null !== $publish_at ) {
			update_post_meta( $post_id, self::SCHEDULED_META, '1' );
		} elseif ( $was_scheduled && 'future' !== $new_status ) {
			delete_post_meta( $post_id, self::SCHEDULED_META );
		}

		// $location was already resolved above (needed before the update
		// for the checkin place block) — reused here rather than resolved
		// a second time.
		if ( null !== $location ) {
			// A draft's location can arrive after its first save (a Note
			// turned into a Check In, or a location that came back slower
			// than the first autosave). Weather is fetched then, once:
			// never again while the Mark keeps a location.
			$first_location = '' === (string) get_post_meta( $post_id, '_daymark_location', true );

			update_post_meta( $post_id, '_daymark_location', wp_json_encode( $location ) );

			if ( $first_location && '' === (string) get_post_meta( $post_id, '_daymark_weather', true ) ) {
				$weather = $this->fetch_weather( (float) $location['lat'], (float) $location['lng'] );

				if ( null !== $weather ) {
					update_post_meta( $post_id, '_daymark_weather', wp_slash( (string) wp_json_encode( $weather ) ) );
					$this->maybe_bridge_weather_to_simple_location( $post_id, $weather );
				}
			}

			$this->maybe_bridge_location_to_simple_location( $post_id, $location, $place_name );
		}

		if ( null !== $place_name ) {
			update_post_meta( $post_id, '_daymark_place_name', $place_name );
		}

		$in_reply_to = $this->resolve_in_reply_to( $data );

		if ( null !== $in_reply_to ) {
			update_post_meta( $post_id, '_daymark_in_reply_to', $in_reply_to );
		}

		$repost_of = $this->resolve_repost_of( $data );

		if ( null !== $repost_of ) {
			update_post_meta( $post_id, '_daymark_repost_of', $repost_of );
		}

		$like_of = $this->resolve_like_of( $data );

		if ( null !== $like_of ) {
			update_post_meta( $post_id, '_daymark_like_of', $like_of );
			Daymark_Like_Visibility::convert_to_like_post_type( $post_id );
		}

		$this->apply_reading_time( $post_id, $caption, $transcript );

		// After the reply/reblog meta above, which decides the kind.
		Daymark_Post_Kinds::set_mark_kind( $post_id, $type );

		return $post_id;
	}

	/**
	 * Register the deferred-syndication hook. Called on init.
	 *
	 * @return void
	 */
	public function register(): void {
		add_action( 'transition_post_status', array( $this, 'syndicate_on_publish' ), 10, 3 );
	}

	/**
	 * Run stored, never-attempted syndication targets when a Mark draft
	 * becomes published — regardless of where the publish happened.
	 *
	 * Safe against the inline create path (Mark meta does not exist yet
	 * when wp_insert_post fires this transition) and against repeats (the
	 * syndication status leaves 'not_attempted' after the first run).
	 *
	 * @param string  $new_status New post status.
	 * @param string  $old_status Old post status.
	 * @param WP_Post $post       The post.
	 * @return void
	 */
	public function syndicate_on_publish( $new_status, $old_status, $post ): void {
		if ( 'publish' !== $new_status || 'publish' === $old_status || ! $post instanceof WP_Post ) {
			return;
		}

		if ( '1' !== get_post_meta( $post->ID, '_daymark_is_mark', true ) ) {
			return;
		}

		if ( 'not_attempted' !== get_post_meta( $post->ID, '_daymark_syndication_status', true ) ) {
			return;
		}

		$targets = json_decode( (string) get_post_meta( $post->ID, '_daymark_syndication_targets', true ), true );
		$targets = is_array( $targets ) ? array_values( array_filter( array_map( 'sanitize_key', $targets ) ) ) : array();

		if ( empty( $targets ) ) {
			return;
		}

		$media_ids = json_decode( (string) get_post_meta( $post->ID, '_daymark_media_ids', true ), true );

		$daymark_data = array(
			'post_id'             => (int) $post->ID,
			'primary_type'        => (string) get_post_meta( $post->ID, '_daymark_primary_type', true ),
			'media_ids'           => is_array( $media_ids ) ? array_map( 'intval', $media_ids ) : array(),
			'caption'             => '' !== $post->post_excerpt ? $post->post_excerpt : $post->post_title,
			'syndication_targets' => $targets,
			'post_status'         => 'publish',
			'created_from'        => (string) get_post_meta( $post->ID, '_daymark_created_from', true ),
		);

		$this->maybe_syndicate( (int) $post->ID, $targets, $daymark_data );
	}

	/**
	 * Normalize a $_FILES-style array into a flat list of single files.
	 *
	 * Handles both `daymark_media` (single) and `daymark_media[]` (PHP's
	 * transposed multi-file structure), across any number of field names.
	 *
	 * @param array<string, array<string, mixed>> $files $_FILES-style array.
	 * @return array<int, array<string, mixed>> Flat list of file arrays.
	 */
	private function normalize_files( array $files ): array {
		$list = array();

		foreach ( $files as $field ) {
			if ( ! is_array( $field ) || ! isset( $field['name'] ) ) {
				continue;
			}

			if ( is_array( $field['name'] ) ) {
				foreach ( array_keys( $field['name'] ) as $i ) {
					$list[] = array(
						'name'     => (string) ( $field['name'][ $i ] ?? '' ),
						'type'     => (string) ( $field['type'][ $i ] ?? '' ),
						'tmp_name' => (string) ( $field['tmp_name'][ $i ] ?? '' ),
						'error'    => (int) ( $field['error'][ $i ] ?? UPLOAD_ERR_NO_FILE ),
						'size'     => (int) ( $field['size'][ $i ] ?? 0 ),
					);
				}
			} else {
				$list[] = array(
					'name'     => (string) $field['name'],
					'type'     => (string) ( $field['type'] ?? '' ),
					'tmp_name' => (string) ( $field['tmp_name'] ?? '' ),
					'error'    => (int) ( $field['error'] ?? UPLOAD_ERR_NO_FILE ),
					'size'     => (int) ( $field['size'] ?? 0 ),
				);
			}
		}

		// Drop empty rows (e.g. an optional file input submitted with no file).
		return array_values(
			array_filter(
				$list,
				static function ( array $file ): bool {
					return UPLOAD_ERR_NO_FILE !== $file['error'] && '' !== $file['tmp_name'];
				}
			)
		);
	}

	/**
	 * Validate one file that arrived outside a multipart request — the
	 * assembled file of a Daymark_Uploads session — with exactly the same
	 * checks as a file in `files[]`.
	 *
	 * @since 0.20.0
	 *
	 * @param array<string, mixed> $file $_FILES-style entry (name, tmp_name, size, error).
	 * @return true|WP_Error
	 */
	public function validate_upload( array $file ) {
		return $this->validate_file( $file );
	}

	/**
	 * Validate a single uploaded file: upload status and real MIME type.
	 *
	 * MIME is validated from file CONTENT (finfo) and cross-checked with
	 * wp_check_filetype_and_ext() — the extension alone is never trusted.
	 *
	 * @param array<string, mixed> $file Single $_FILES-style entry.
	 * @return true|WP_Error
	 */
	private function validate_file( array $file ) {
		if ( UPLOAD_ERR_OK !== $file['error'] ) {
			return new WP_Error(
				'daymark_upload_error',
				__( 'The file failed to upload.', 'daymark' ),
				array( 'status' => 400 )
			);
		}

		if ( '' === $file['tmp_name'] || ! is_readable( $file['tmp_name'] ) ) {
			return new WP_Error(
				'daymark_upload_error',
				__( 'The uploaded file could not be read.', 'daymark' ),
				array( 'status' => 400 )
			);
		}

		// 1) Content-based MIME sniff.
		$content_mime = self::sniff_mime( $file['tmp_name'] );

		// The size cap depends on the type: video and audio may be larger.
		$max_file_bytes = self::max_bytes_for_mime( $content_mime );

		if ( (int) ( $file['size'] ?? 0 ) > $max_file_bytes ) {
			return new WP_Error(
				'daymark_upload_too_large',
				sprintf(
					/* translators: 1: file name, 2: maximum upload size (e.g. "50 MB"). */
					__( '"%1$s" is too large. Maximum upload size is %2$s.', 'daymark' ),
					sanitize_text_field( (string) $file['name'] ),
					size_format( $max_file_bytes )
				),
				array( 'status' => 400 )
			);
		}

		if ( in_array( $content_mime, self::HEIC_MIME_TYPES, true ) && ! self::accepts_heic() ) {
			return new WP_Error(
				'daymark_heic_unsupported',
				__( "This site can't convert HEIC photos. Please share the photo as a JPEG instead.", 'daymark' ),
				array( 'status' => 400 )
			);
		}

		if ( ! in_array( $content_mime, self::ALLOWED_MIME_TYPES, true ) ) {
			return self::type_not_allowed( $content_mime );
		}

		// 2) WordPress filename/extension cross-check, with a sound-only
		// MP4 or WebM file reported as audio (see with_audio_file_type()).
		$check      = self::with_audio_file_type(
			$file['tmp_name'],
			$content_mime,
			static fn() => wp_check_filetype_and_ext( $file['tmp_name'], $file['name'] )
		);
		$check_mime = (string) ( $check['type'] ?? '' );
		$check_mime = self::canonical_mime( $check_mime );

		if ( '' === $check_mime || ! in_array( $check_mime, self::ALLOWED_MIME_TYPES, true ) ) {
			return self::type_not_allowed();
		}

		return true;
	}

	/**
	 * Validate the whole file list before any upload: each file individually,
	 * plus a per-request total byte budget so many files cannot bypass the
	 * per-file cap.
	 *
	 * @param array<int, array<string, mixed>> $file_list Flat list of file arrays.
	 * @return true|WP_Error
	 */
	private function validate_file_list( array $file_list ) {
		/**
		 * Filters the maximum combined size of one upload request, in bytes.
		 *
		 * @param int $max_bytes Defaults to Daymark_Publisher::MAX_TOTAL_FILE_BYTES.
		 */
		$max_total = (int) apply_filters( 'daymark_upload_total_max_bytes', self::MAX_TOTAL_FILE_BYTES );
		$max_total = max( 1, $max_total );

		$total = 0;

		foreach ( $file_list as $file ) {
			$valid = $this->validate_file( $file );

			if ( is_wp_error( $valid ) ) {
				return $valid;
			}

			$total += (int) ( $file['size'] ?? 0 );
		}

		if ( $total > $max_total ) {
			return new WP_Error(
				'daymark_upload_total_too_large',
				sprintf(
					/* translators: %s: maximum total upload size (e.g. "100 MB"). */
					__( 'The combined upload is too large. Maximum total is %s.', 'daymark' ),
					size_format( $max_total )
				),
				array( 'status' => 400 )
			);
		}

		return true;
	}

	/**
	 * Add one validated file to the Media Library, unattached.
	 *
	 * A sound-only MP4 or WebM file is stored as audio/mp4 or audio/webm
	 * (see with_audio_file_type()). While WordPress reads a sound or video
	 * file's details, an unlimited PHP memory limit is capped, because the
	 * library it uses only checks its reads against a set limit: with none,
	 * a browser's WebM recording (which leaves its sizes open while it
	 * records) makes it try to read the whole file into memory at once.
	 *
	 * @since 0.22.0
	 *
	 * @param array<string, mixed> $file    A $_FILES-style entry, already validated.
	 * @param int                  $post_id Post to attach to; 0 for none.
	 * @return int|WP_Error Attachment ID.
	 */
	public static function sideload_file( array $file, int $post_id = 0 ) {
		require_once ABSPATH . 'wp-admin/includes/file.php';
		require_once ABSPATH . 'wp-admin/includes/media.php';
		require_once ABSPATH . 'wp-admin/includes/image.php';

		$path         = (string) ( $file['tmp_name'] ?? '' );
		$content_mime = self::sniff_mime( $path );
		$family       = strtok( $content_mime, '/' );
		$memory_limit = in_array( $family, array( 'audio', 'video' ), true ) ? self::cap_unlimited_memory() : null;

		try {
			return self::with_audio_file_type( $path, $content_mime, static fn() => media_handle_sideload( $file, $post_id ) );
		} finally {
			if ( null !== $memory_limit ) {
				ini_set( 'memory_limit', $memory_limit ); // phpcs:ignore WordPress.PHP.IniSet.memory_limit_Disallowed, Squiz.PHP.DiscouragedFunctions.Discouraged -- Restores the limit cap_unlimited_memory() replaced.
			}
		}
	}

	/**
	 * Replace an unlimited PHP memory limit with a finite one.
	 *
	 * Leaves a set limit alone. The new limit is 512 MB, or 256 MB above
	 * what the request already uses when that's higher.
	 *
	 * @return string|null The limit to restore afterward, or null when nothing changed.
	 */
	private static function cap_unlimited_memory(): ?string {
		$current = (string) ini_get( 'memory_limit' );

		if ( -1 !== wp_convert_hr_to_bytes( $current ) || ! wp_is_ini_value_changeable( 'memory_limit' ) ) {
			return null;
		}

		$megabytes = max( 512, (int) ceil( ( memory_get_usage( true ) + 256 * MB_IN_BYTES ) / MB_IN_BYTES ) );

		if ( false === ini_set( 'memory_limit', $megabytes . 'M' ) ) { // phpcs:ignore WordPress.PHP.IniSet.memory_limit_Disallowed, Squiz.PHP.DiscouragedFunctions.Discouraged -- wp_raise_memory_limit() never lowers an unlimited limit; see sideload_file().
			return null;
		}

		return $current;
	}

	/**
	 * Sideload validated files into the Media Library.
	 *
	 * Attachments are created unattached; attach_media() re-parents them
	 * once the Mark post exists.
	 *
	 * @param array<int, array<string, mixed>> $file_list Validated file list.
	 * @return int[]|WP_Error Attachment IDs.
	 */
	private function sideload_files( array $file_list ) {
		if ( empty( $file_list ) ) {
			return array();
		}

		$media_ids = array();

		foreach ( $file_list as $file ) {
			$attachment_id = self::sideload_file( $file );

			if ( is_wp_error( $attachment_id ) ) {
				// Roll back anything already sideloaded.
				foreach ( $media_ids as $existing_id ) {
					wp_delete_attachment( $existing_id, true );
				}

				$attachment_id->add_data( array( 'status' => 500 ) );

				return $attachment_id;
			}

			$media_ids[] = (int) $attachment_id;
		}

		return $media_ids;
	}

	/**
	 * Detect the primary Mark type from attached media.
	 *
	 * Rules: no media → note; 1 image → image; 2+ images → gallery;
	 * video only → video; audio only → audio; mixed media → mixed.
	 * An explicit valid override (e.g. `note`) wins.
	 *
	 * @param int[]  $media_ids      Attachment IDs.
	 * @param string $requested_type Explicit override from input, if any.
	 * @return string One of PRIMARY_TYPES.
	 */
	private function detect_primary_type( array $media_ids, string $requested_type = '' ): string {
		$groups = $this->group_media_ids( $media_ids );

		if ( '' !== $requested_type && in_array( $requested_type, self::PRIMARY_TYPES, true ) ) {
			// A sound recording in a video container is stored as audio
			// (see sniff_mime()), but a composer that went by the file's
			// name may have called it video. Sound alone is an Audio Mark.
			$only_audio = ! empty( $groups['audio'] ) && empty( $groups['image'] ) && empty( $groups['video'] );

			return $only_audio && in_array( $requested_type, array( 'video', 'mixed' ), true ) ? 'audio' : $requested_type;
		}

		$has_image = ! empty( $groups['image'] );
		$has_video = ! empty( $groups['video'] );
		$has_audio = ! empty( $groups['audio'] );

		if ( ! $has_image && ! $has_video && ! $has_audio ) {
			return 'note';
		}

		if ( $has_image && ! $has_video && ! $has_audio ) {
			return count( $groups['image'] ) > 1 ? 'gallery' : 'image';
		}

		if ( $has_video && ! $has_image && ! $has_audio ) {
			return 'video';
		}

		if ( $has_audio && ! $has_image && ! $has_video ) {
			return 'audio';
		}

		return 'mixed';
	}

	/**
	 * The media-derived kind for a set of already-attached media, with no
	 * explicit-type override — i.e. exactly what detect_primary_type()
	 * would resolve to from media alone, ignoring whatever the Mark's own
	 * stored primary type actually is.
	 *
	 * Used by the REST controller (issue #424) to give a Check In Mark's
	 * Timeline card the right media-slot kind (image/gallery/video/mixed)
	 * once it carries an optional attached photo/video — the Mark's own
	 * `_daymark_primary_type` stays 'checkin' throughout (that's the whole
	 * point: an explicit override always wins in detect_primary_type()
	 * itself), so the REST layer needs this separate, override-free read
	 * of the same media to know what's actually attached.
	 *
	 * @param int[] $media_ids Attachment IDs.
	 * @return string One of PRIMARY_TYPES's media-derived values ('note' when $media_ids is empty).
	 */
	public function detect_media_kind( array $media_ids ): string {
		return $this->detect_primary_type( $media_ids );
	}

	/**
	 * Group attachment IDs by media kind.
	 *
	 * @param int[] $media_ids Attachment IDs.
	 * @return array{image: int[], video: int[], audio: int[]}
	 */
	private function group_media_ids( array $media_ids ): array {
		$groups = array(
			'image' => array(),
			'video' => array(),
			'audio' => array(),
		);

		foreach ( $media_ids as $attachment_id ) {
			$mime = (string) get_post_mime_type( $attachment_id );

			if ( str_starts_with( $mime, 'image/' ) ) {
				$groups['image'][] = (int) $attachment_id;
			} elseif ( str_starts_with( $mime, 'video/' ) ) {
				$groups['video'][] = (int) $attachment_id;
			} elseif ( str_starts_with( $mime, 'audio/' ) ) {
				$groups['audio'][] = (int) $attachment_id;
			}
		}

		return $groups;
	}

	/**
	 * Build standard block markup for the Mark content.
	 *
	 * Uses core/image, core/gallery, core/video, core/audio, core/embed,
	 * and core/paragraph so the Mark renders in any theme.
	 *
	 * @param int[]                                                                   $media_ids Attachment IDs.
	 * @param string                                                                  $caption   Caption text (already run through wp_kses_post).
	 * @param array{url: string, source?: string}|null                                $reblog Reblogged post to lead
	 *                                                                                         with as an embed, or null for none.
	 * @param array{place: string, location: array{lat: float, lng: float}|null}|null $checkin Checkin place block
	 *                                                                        to lead with, or null for none.
	 * @return string Block markup.
	 */
	private function build_block_markup( array $media_ids, string $caption, ?array $reblog = null, ?array $checkin = null ): string {
		$groups = $this->group_media_ids( $media_ids );
		$blocks = array();

		if ( $checkin ) {
			if ( null !== $checkin['location'] ) {
				$blocks[] = $this->build_map_preview_block( $checkin['location'] );
			}
			$blocks[] = $this->build_place_block( $checkin['place'], $checkin['location'] );
		}

		if ( $reblog ) {
			$blocks[] = $this->build_reblog_embed_block( $reblog['url'], $reblog['source'] ?? '' );
		}

		if ( count( $groups['image'] ) > 1 ) {
			$blocks[] = $this->build_gallery_block( $groups['image'] );
		} elseif ( 1 === count( $groups['image'] ) ) {
			$blocks[] = $this->build_image_block( $groups['image'][0] );
		}

		foreach ( $groups['video'] as $video_id ) {
			$blocks[] = $this->build_video_block( $video_id );
		}

		foreach ( $groups['audio'] as $audio_id ) {
			$blocks[] = $this->build_audio_block( $audio_id );
		}

		if ( '' !== $caption ) {
			foreach ( preg_split( '/\n\s*\n/', $caption ) as $chunk ) {
				$chunk = trim( $chunk );

				if ( '' === $chunk ) {
					continue;
				}

				$blocks[] = sprintf(
					"<!-- wp:paragraph -->\n<p>%s</p>\n<!-- /wp:paragraph -->",
					wp_kses_post( $chunk )
				);
			}
		}

		return implode( "\n\n", $blocks );
	}

	/**
	 * Build the core/embed block a Reblog Mark leads with: the reblogged
	 * post's URL, which WordPress turns into that post's own embed card
	 * when it renders the content (oEmbed; any WordPress site, YouTube,
	 * Mastodon, and so on), or into a plain link when the site can't be
	 * embedded. It comes ahead of any media and of the reader's own
	 * thoughts, matching the Reblog screen's layout.
	 *
	 * The block carries only its `url` attribute. The provider and embed
	 * type aren't known without fetching the URL, and the block editor
	 * fills them in itself if the post is opened there. The caption
	 * credits the source and links to the post, so a reader can still
	 * reach it when no embed card renders.
	 *
	 * @param string $url    The reblogged post's permalink (already validated by resolve_repost_of()).
	 * @param string $source A short credit, e.g. "Author, example.com", or '' to omit the caption.
	 * @return string Block markup.
	 */
	private function build_reblog_embed_block( string $url, string $source = '' ): string {
		$caption = '' !== $source
			? sprintf(
				'<figcaption class="wp-element-caption">%s</figcaption>',
				sprintf(
					/* translators: %s: the original post's author and/or site, e.g. "Jane Doe, example.com". */
					__( 'Reblogged from %s', 'daymark' ),
					sprintf( '<a href="%s">%s</a>', esc_url( $url ), esc_html( $source ) )
				)
			)
			: '';

		return sprintf(
			"<!-- wp:embed %s -->\n<figure class=\"wp-block-embed\"><div class=\"wp-block-embed__wrapper\">\n%s\n</div>%s</figure>\n<!-- /wp:embed -->",
			serialize_block_attributes( array( 'url' => $url ) ),
			// Plain text, not esc_url(): WordPress's auto-embed reads this
			// line as the URL and decodes only `&amp;`, not `&#038;`.
			esc_html( $url ),
			$caption
		);
	}

	/**
	 * Build the place block a Checkin Mark leads its content with (issue
	 * #143's "location/activity" card kind) — a bold place-name line,
	 * carrying the mf2 `p-location` class so IndieWeb tooling can read it
	 * as h-entry structured data, plus a link out to an OpenStreetMap view
	 * of the resolved coordinates when a location was captured. This is
	 * the Mark's own visible content (the author explicitly chose to check
	 * in here), so — unlike the raw p-geo/h-geo coordinate markup
	 * Daymark_Microformats::location_markup() renders, which stays gated
	 * behind the `daymark_publish_location_publicly` privacy option — the
	 * place name itself is always part of the published post.
	 *
	 * @since 0.17.0
	 *
	 * @param string                             $place    Resolved/edited place name (already sanitized).
	 * @param array{lat: float, lng: float}|null $location Resolved coordinates, or null when unavailable.
	 * @return string Block markup.
	 */
	private function build_place_block( string $place, ?array $location ): string {
		$map_link = null !== $location
			? sprintf(
				' — <a href="%s">%s</a>',
				esc_url( sprintf( 'https://www.openstreetmap.org/?mlat=%1$s&mlng=%2$s#map=16/%1$s/%2$s', $location['lat'], $location['lng'] ) ),
				esc_html__( 'View on map', 'daymark' )
			)
			: '';

		return sprintf(
			"<!-- wp:paragraph -->\n<p><strong class=\"p-location\">📍 %s</strong>%s</p>\n<!-- /wp:paragraph -->",
			esc_html( $place ),
			$map_link
		);
	}

	/**
	 * Zoom level for a Checkin Mark's own map preview tile — close enough to
	 * pinpoint a specific venue (a stadium, a cafe) without the single-tile
	 * preview covering so little ground the surrounding context is lost.
	 *
	 * @var int
	 */
	private const MAP_PREVIEW_ZOOM = 15;

	/**
	 * Resolves the single OpenStreetMap raster tile that best previews a
	 * coordinate, plus where within that one 256x256 tile the coordinate
	 * itself falls — the same slippy-map tile math every OSM-based map
	 * already uses to pick which tile image to load for a given
	 * latitude/longitude/zoom, reused here for a static one-tile preview
	 * instead of an interactive map. Kept in sync with its JS mirror,
	 * osmTileForLocation() in assets/app.js, the same "two implementations
	 * that must agree" shape DIRECT_MEDIA_EXTENSIONS/AUDIO_EXTENSIONS
	 * already established for Featured Content (issue #401).
	 *
	 * @param float $lat  Latitude.
	 * @param float $lng  Longitude.
	 * @param int   $zoom Zoom level.
	 * @return array{x: int, y: int, zoom: int, pixel_x: float, pixel_y: float}
	 */
	private function resolve_map_tile( float $lat, float $lng, int $zoom ): array {
		$scale   = 2 ** $zoom;
		$lat_rad = deg2rad( $lat );
		$x       = ( $lng + 180 ) / 360 * $scale;
		$y       = ( 1 - asinh( tan( $lat_rad ) ) / M_PI ) / 2 * $scale;

		return array(
			'x'       => (int) floor( $x ),
			'y'       => (int) floor( $y ),
			'zoom'    => $zoom,
			'pixel_x' => ( $x - floor( $x ) ) * 256,
			'pixel_y' => ( $y - floor( $y ) ) * 256,
		);
	}

	/**
	 * Build the map-preview image block a Checkin Mark leads with, ahead of
	 * its place-name paragraph, when a location was actually captured
	 * alongside the chosen place name — a single OpenStreetMap tile (no API
	 * key; OSM's own public tile server, the same one the place block's own
	 * "View on map" link already sends a reader to) with a small pin
	 * overlaid at the coordinate's exact pixel position within that tile.
	 * Uses `wp:html` rather than `core/image`: the pin overlay's nested
	 * `<span>` wouldn't match `core/image`'s own strict save-markup
	 * validation if this post were later opened in the block editor,
	 * whereas an `wp:html` block accepts arbitrary markup by design.
	 *
	 * A Checkin's own captured location is the author's own explicit,
	 * chosen content (the same reasoning build_place_block()'s own docblock
	 * gives for its unconditional map link) — unlike the quiet-captured
	 * background location any other Mark type may also carry, which stays
	 * gated behind the `daymark_publish_location_publicly` privacy option
	 * (Daymark_Microformats::location_markup()). This block is never shown
	 * for any type but Checkin, so that gate is never bypassed by it.
	 *
	 * @since 0.18.0
	 *
	 * @param array{lat: float, lng: float} $location Resolved coordinates.
	 * @return string Block markup.
	 */
	private function build_map_preview_block( array $location ): string {
		$tile     = $this->resolve_map_tile( $location['lat'], $location['lng'], self::MAP_PREVIEW_ZOOM );
		$tile_url = sprintf( 'https://tile.openstreetmap.org/%1$d/%2$d/%3$d.png', $tile['zoom'], $tile['x'], $tile['y'] );

		return sprintf(
			"<!-- wp:html -->\n" .
			'<figure class="daymark-checkin-map"><img src="%1$s" width="256" height="256" alt="" loading="lazy" />' .
			'<span class="daymark-checkin-map__pin" style="left:%2$s%%;top:%3$s%%" aria-hidden="true"></span></figure>' . "\n" .
			'<!-- /wp:html -->',
			esc_url( $tile_url ),
			esc_attr( (string) round( $tile['pixel_x'] / 256 * 100, 3 ) ),
			esc_attr( (string) round( $tile['pixel_y'] / 256 * 100, 3 ) )
		);
	}

	/**
	 * Build a core/image block for an attachment.
	 *
	 * @param int $attachment_id Image attachment ID.
	 * @return string Block markup.
	 */
	private function build_image_block( int $attachment_id ): string {
		$size = self::display_size( $attachment_id, 'large' );
		$url  = wp_get_attachment_image_url( $attachment_id, $size );

		if ( ! $url ) {
			$url = (string) wp_get_attachment_url( $attachment_id );
		}

		$alt = (string) get_post_meta( $attachment_id, '_wp_attachment_image_alt', true );

		return sprintf(
			"<!-- wp:image {\"id\":%1\$d,\"sizeSlug\":\"%4\$s\",\"linkDestination\":\"none\"} -->\n" .
			"<figure class=\"wp-block-image size-%4\$s\"><img src=\"%2\$s\" alt=\"%3\$s\" class=\"wp-image-%1\$d\"/></figure>\n" .
			'<!-- /wp:image -->',
			$attachment_id,
			esc_url( $url ),
			esc_attr( $alt ),
			esc_attr( $size )
		);
	}

	/**
	 * Build a core/gallery block wrapping core/image blocks.
	 *
	 * @param int[] $image_ids Image attachment IDs.
	 * @return string Block markup.
	 */
	private function build_gallery_block( array $image_ids ): string {
		$inner = array();

		foreach ( $image_ids as $image_id ) {
			$inner[] = $this->build_image_block( $image_id );
		}

		return sprintf(
			"<!-- wp:gallery {\"linkTo\":\"none\"} -->\n" .
			"<figure class=\"wp-block-gallery has-nested-images columns-default is-cropped\">%s</figure>\n" .
			'<!-- /wp:gallery -->',
			implode( "\n\n", $inner )
		);
	}

	/**
	 * Build a core/video block for an attachment.
	 *
	 * @param int $attachment_id Video attachment ID.
	 * @return string Block markup.
	 */
	private function build_video_block( int $attachment_id ): string {
		return sprintf(
			"<!-- wp:video {\"id\":%1\$d} -->\n" .
			"<figure class=\"wp-block-video\"><video controls src=\"%2\$s\"></video></figure>\n" .
			'<!-- /wp:video -->',
			$attachment_id,
			esc_url( (string) wp_get_attachment_url( $attachment_id ) )
		);
	}

	/**
	 * Build a core/audio block for an attachment.
	 *
	 * @param int $attachment_id Audio attachment ID.
	 * @return string Block markup.
	 */
	private function build_audio_block( int $attachment_id ): string {
		return sprintf(
			"<!-- wp:audio {\"id\":%1\$d} -->\n" .
			"<figure class=\"wp-block-audio\"><audio controls src=\"%2\$s\"></audio></figure>\n" .
			'<!-- /wp:audio -->',
			$attachment_id,
			esc_url( (string) wp_get_attachment_url( $attachment_id ) )
		);
	}

	/**
	 * Attach media to the Mark post and set the featured image.
	 *
	 * @param int    $post_id       Mark post ID.
	 * @param int[]  $media_ids     Attachment IDs.
	 * @param string $type          Primary Mark type.
	 * @param bool   $set_thumbnail Whether to make the first photo the
	 *                              featured image. update() passes false
	 *                              and uses sync_featured_image(), since the
	 *                              files it attaches may follow photos the
	 *                              Mark already has.
	 * @return void
	 */
	private function attach_media( int $post_id, array $media_ids, string $type, bool $set_thumbnail = true ): void {
		foreach ( $media_ids as $attachment_id ) {
			wp_update_post(
				array(
					'ID'          => $attachment_id,
					'post_parent' => $post_id,
				)
			);
		}

		if ( ! $set_thumbnail || ! in_array( $type, array( 'image', 'gallery' ), true ) ) {
			return;
		}

		$groups = $this->group_media_ids( $media_ids );

		if ( ! empty( $groups['image'] ) ) {
			set_post_thumbnail( $post_id, $groups['image'][0] );
		}
	}

	/**
	 * The media an update takes off a Mark (`media_remove`): only IDs the
	 * Mark has. Anything else is ignored rather than refused, because the
	 * composer sends its removals again with every later save, by which
	 * time they no longer apply.
	 *
	 * @param mixed $raw            IDs as an array, or a JSON array string.
	 * @param int[] $existing_media The Mark's current media.
	 * @return int[] IDs to remove, in the Mark's own order.
	 */
	private function resolve_removed_media( $raw, array $existing_media ): array {
		if ( is_string( $raw ) ) {
			$decoded = json_decode( $raw, true );
			$raw     = is_array( $decoded ) ? $decoded : array( $raw );
		}

		if ( ! is_array( $raw ) || empty( $existing_media ) ) {
			return array();
		}

		$ids = array_filter( array_map( 'absint', $raw ) );

		return array_values( array_intersect( $existing_media, $ids ) );
	}

	/**
	 * Detach media an update took off a Mark. The files stay in the Media
	 * Library: something else may use them, and the person only removed
	 * them from this Mark. Only attachments still parented to this Mark are
	 * touched.
	 *
	 * @param int   $post_id        Mark post ID.
	 * @param int[] $attachment_ids Attachment IDs.
	 * @return void
	 */
	private function detach_media( int $post_id, array $attachment_ids ): void {
		foreach ( $attachment_ids as $attachment_id ) {
			$attachment = get_post( (int) $attachment_id );

			if ( $attachment instanceof WP_Post && 'attachment' === $attachment->post_type && (int) $attachment->post_parent === $post_id ) {
				wp_update_post(
					array(
						'ID'          => (int) $attachment_id,
						'post_parent' => 0,
					)
				);
			}
		}
	}

	/**
	 * Point a photo Mark's featured image at its first photo after its
	 * media changed in an update: photos added by a later save (an
	 * autosave attaches each file as it finishes uploading), reordered, or
	 * removed. Only a photo Mark (image or gallery) gets one set, as in
	 * attach_media(). On any type, a featured image that was one of the
	 * removed files is cleared, so a Mark never shows a photo it no longer
	 * has.
	 *
	 * @param int    $post_id   Mark post ID.
	 * @param int[]  $media_ids The Mark's media, in order.
	 * @param string $type      Primary Mark type.
	 * @param int[]  $removed   Media removed in this update.
	 * @return void
	 */
	private function sync_featured_image( int $post_id, array $media_ids, string $type, array $removed ): void {
		$current = (int) get_post_thumbnail_id( $post_id );

		if ( in_array( $type, array( 'image', 'gallery' ), true ) ) {
			$groups = $this->group_media_ids( $media_ids );

			if ( ! empty( $groups['image'] ) ) {
				if ( (int) $groups['image'][0] !== $current ) {
					set_post_thumbnail( $post_id, (int) $groups['image'][0] );
				}

				return;
			}
		}

		if ( $current > 0 && in_array( $current, array_map( 'intval', $removed ), true ) ) {
			delete_post_thumbnail( $post_id );
		}
	}

	/**
	 * Apply per-image alt text positionally against a list of attachments.
	 *
	 * The Nth alt entry describes the Nth uploaded file (the app appends
	 * files[] and alt[] together, and sideloading preserves that order).
	 * Non-image attachments and empty entries are skipped; alt is only ever
	 * set on images.
	 *
	 * @param int[] $media_ids Attachment IDs in upload order.
	 * @param mixed $alt_list  Positional alt values (array or JSON string).
	 * @return void
	 */
	private function apply_positional_alt( array $media_ids, $alt_list ): void {
		if ( is_string( $alt_list ) ) {
			$decoded  = json_decode( $alt_list, true );
			$alt_list = is_array( $decoded ) ? $decoded : null;
		}

		if ( ! is_array( $alt_list ) ) {
			return;
		}

		foreach ( array_values( $media_ids ) as $i => $attachment_id ) {
			if ( ! array_key_exists( $i, $alt_list ) ) {
				continue;
			}

			$alt = sanitize_text_field( (string) $alt_list[ $i ] );

			if ( '' !== $alt && wp_attachment_is_image( (int) $attachment_id ) ) {
				update_post_meta( (int) $attachment_id, '_wp_attachment_image_alt', $alt );
			}
		}
	}

	/**
	 * Apply alt text to already-attached images from an ID-keyed map.
	 *
	 * Used when editing a Mark: { attachmentId: altText }. An empty value
	 * clears that image's alt (an intentional edit); non-image IDs are
	 * ignored. IDs are restricted to the Mark's own media list so this can
	 * never be used to edit alt text on an attachment that belongs to
	 * another post.
	 *
	 * @param mixed $map         Alt map (array or JSON string) keyed by attachment ID.
	 * @param int[] $allowed_ids Attachment IDs the map is allowed to touch.
	 * @return void
	 */
	private function apply_alt_map( $map, array $allowed_ids ): void {
		if ( is_string( $map ) ) {
			$decoded = json_decode( $map, true );
			$map     = is_array( $decoded ) ? $decoded : null;
		}

		if ( ! is_array( $map ) ) {
			return;
		}

		$allowed_ids = array_map( 'intval', $allowed_ids );

		foreach ( $map as $id => $alt ) {
			$id = absint( $id );

			if ( $id && in_array( $id, $allowed_ids, true ) && wp_attachment_is_image( $id ) ) {
				update_post_meta( $id, '_wp_attachment_image_alt', sanitize_text_field( (string) $alt ) );
			}
		}
	}

	/**
	 * Reorder a Mark's already-attached media per a client-supplied order
	 * (issue #250 — manual gallery reordering).
	 *
	 * Honored only when $requested_order is an exact permutation of
	 * $existing_media — same IDs, same count, just reshuffled. Anything
	 * else (a stale order from a race with another edit, a tampered
	 * request, garbage input) is rejected outright and the original stored
	 * order is kept rather than guessed at: this only ever reorders media
	 * this Mark already owns, never adds, drops, or reassigns any of it.
	 *
	 * @param int[] $existing_media  Current, already-validated order.
	 * @param mixed $requested_order Client-supplied order (array or JSON string of attachment IDs).
	 * @return int[] The reordered list, or $existing_media unchanged if $requested_order isn't a valid permutation of it.
	 */
	private function apply_media_order( array $existing_media, $requested_order ): array {
		if ( is_string( $requested_order ) ) {
			$decoded         = json_decode( $requested_order, true );
			$requested_order = is_array( $decoded ) ? $decoded : null;
		}

		if ( ! is_array( $requested_order ) ) {
			return $existing_media;
		}

		$requested_order = array_map( 'intval', $requested_order );

		$sorted_existing  = $existing_media;
		$sorted_requested = $requested_order;
		sort( $sorted_existing );
		sort( $sorted_requested );

		if ( $sorted_existing !== $sorted_requested ) {
			return $existing_media;
		}

		return array_values( $requested_order );
	}

	/**
	 * Read camera EXIF metadata from a Mark's first image attachment.
	 *
	 * Only the first image in $media_ids is considered: video/audio never
	 * carry EXIF, and a second image's own EXIF is no more authoritative
	 * about "when/how was this Mark captured" than the first. Reads from
	 * `wp_get_attachment_metadata()['image_meta']`, which core's own
	 * `wp_generate_attachment_metadata()` already populates during
	 * sideload — this never re-parses EXIF itself.
	 *
	 * @since 0.11.0
	 *
	 * @param int[] $media_ids Attachment IDs, in upload order.
	 * @return array{camera: array<string, string>, exif_timestamp: int|null}
	 */
	private function extract_camera_info( array $media_ids ): array {
		$capture_camera_metadata = Daymark_Settings::capture_camera_metadata();

		foreach ( $media_ids as $attachment_id ) {
			$attachment_id = (int) $attachment_id;

			if ( ! wp_attachment_is_image( $attachment_id ) ) {
				continue;
			}

			$metadata   = wp_get_attachment_metadata( $attachment_id );
			$image_meta = ( is_array( $metadata ) && isset( $metadata['image_meta'] ) && is_array( $metadata['image_meta'] ) )
				? $metadata['image_meta']
				: array();

			$camera = array();

			if ( $capture_camera_metadata ) {
				foreach ( self::CAMERA_META_FIELDS as $field ) {
					if ( ! empty( $image_meta[ $field ] ) && is_scalar( $image_meta[ $field ] ) ) {
						$camera[ $field ] = sanitize_text_field( (string) $image_meta[ $field ] );
					}
				}
			}

			$exif_timestamp = null;

			if ( isset( $image_meta['created_timestamp'] ) && is_numeric( $image_meta['created_timestamp'] ) && (int) $image_meta['created_timestamp'] > 0 ) {
				$exif_timestamp = (int) $image_meta['created_timestamp'];
			}

			return array(
				'camera'         => $camera,
				'exif_timestamp' => $exif_timestamp,
			);
		}

		return array(
			'camera'         => array(),
			'exif_timestamp' => null,
		);
	}

	/**
	 * Resolve the capture timestamp to use for a Mark, in priority order:
	 * (a) a valid, parseable client-supplied value that isn't more than
	 * CAPTURE_TIME_FUTURE_TOLERANCE in the future (small clock-skew
	 * tolerance — further out is treated as unusable, not an error); (b)
	 * the first image attachment's EXIF created_timestamp. Returns null
	 * when neither signal resolves — the caller decides what "no signal"
	 * means for its own context (publish() falls back to "now" via
	 * wp_insert_post()'s own default; update() leaves the existing
	 * post_date untouched).
	 *
	 * @since 0.11.0
	 *
	 * @param mixed    $client_value   Raw captured_at input (expected ISO 8601 string, or empty/absent).
	 * @param int|null $exif_timestamp EXIF created_timestamp from extract_camera_info(), if any.
	 * @return string|null MySQL datetime (UTC), or null when nothing resolved.
	 */
	private function resolve_captured_at( $client_value, ?int $exif_timestamp ): ?string {
		$client_value = is_string( $client_value ) ? trim( $client_value ) : '';

		if ( '' !== $client_value ) {
			$timestamp = strtotime( $client_value );

			if ( false !== $timestamp && $timestamp <= time() + self::CAPTURE_TIME_FUTURE_TOLERANCE ) {
				return gmdate( 'Y-m-d H:i:s', $timestamp );
			}
		}

		if ( null !== $exif_timestamp && $exif_timestamp > 0 ) {
			return gmdate( 'Y-m-d H:i:s', $exif_timestamp );
		}

		return null;
	}

	/**
	 * The time a Mark should publish at ("publish later"), from the
	 * composer's own `publish_at`. Only a readable time that is still in the
	 * future counts: anything else (none sent, unreadable, already past)
	 * means publish now, never an error. At most self::MAX_SCHEDULE_AHEAD
	 * ahead, which no real schedule reaches.
	 *
	 * @since 0.23.0
	 *
	 * @param mixed $value Raw publish_at input (expected ISO 8601 string, or empty/absent).
	 * @return string|null MySQL datetime (UTC), or null to publish now.
	 */
	private function resolve_publish_at( $value ): ?string {
		$value = is_string( $value ) ? trim( $value ) : '';

		if ( '' === $value || strlen( $value ) > 40 ) {
			return null;
		}

		$timestamp = strtotime( $value );

		if ( false === $timestamp || $timestamp <= time() || $timestamp > time() + self::MAX_SCHEDULE_AHEAD ) {
			return null;
		}

		return gmdate( 'Y-m-d H:i:s', $timestamp );
	}

	/**
	 * Take a scheduled Mark off the schedule: it becomes an undated draft
	 * again, with everything else as it was.
	 *
	 * @since 0.23.0
	 *
	 * @param int $post_id The Mark.
	 * @return true|WP_Error A `daymark_not_scheduled` error when it isn't scheduled.
	 */
	public function unschedule( int $post_id ) {
		$post = get_post( $post_id );

		if ( ! $post instanceof WP_Post || 'future' !== $post->post_status || '1' !== get_post_meta( $post_id, '_daymark_is_mark', true ) ) {
			return new WP_Error( 'daymark_not_scheduled', __( 'This Mark is not scheduled.', 'daymark' ), array( 'status' => 409 ) );
		}

		$result = wp_update_post(
			array(
				'ID'            => $post_id,
				'post_status'   => 'draft',
				'post_date'     => current_time( 'mysql' ),
				'post_date_gmt' => '0000-00-00 00:00:00',
			),
			true
		);

		if ( is_wp_error( $result ) ) {
			$result->add_data( array( 'status' => 500 ) );

			return $result;
		}

		delete_post_meta( $post_id, self::SCHEDULED_META );

		return true;
	}

	/**
	 * Resolve an optional client-supplied location from Mark input.
	 *
	 * Silently returns null (never an error) for anything not usable: a
	 * missing lat/lng pair, a non-numeric value, or a value outside the
	 * valid range — "no location supplied" and "an invalid location was
	 * supplied" are treated identically, since a location is always
	 * optional and must never fail a publish.
	 *
	 * @since 0.11.0
	 *
	 * @param array<string, mixed> $data Sanitized Mark input (location_lat, location_lng,
	 *                                   location_accuracy).
	 * @return array{lat: float, lng: float, accuracy?: float}|null
	 */
	private function resolve_location( array $data ): ?array {
		if ( ! Daymark_Settings::capture_location() ) {
			return null;
		}

		if ( ! isset( $data['location_lat'] ) || ! isset( $data['location_lng'] ) ) {
			return null;
		}

		$lat = $data['location_lat'];
		$lng = $data['location_lng'];

		if ( ! is_numeric( $lat ) || ! is_numeric( $lng ) ) {
			return null;
		}

		$lat = (float) $lat;
		$lng = (float) $lng;

		if ( $lat < -90 || $lat > 90 || $lng < -180 || $lng > 180 ) {
			return null;
		}

		$location = array(
			'lat' => $lat,
			'lng' => $lng,
		);

		if ( isset( $data['location_accuracy'] ) && is_numeric( $data['location_accuracy'] ) ) {
			$location['accuracy'] = (float) $data['location_accuracy'];
		}

		return $location;
	}

	/**
	 * Resolve an optional client-supplied place name for a Checkin Mark
	 * (issue #143) — already reverse-geocoded and possibly hand-edited by
	 * the composer (see the new `GET /daymark/v1/location/reverse-geocode`
	 * route, which does the actual third-party lookup; this method just
	 * sanitizes whatever the client ultimately sends). A short, plain-text
	 * field, capped the same way a title is, so a pasted/garbled value
	 * can't blow out the place block or the generated title.
	 *
	 * @since 0.17.0
	 *
	 * @param array<string, mixed> $data Publisher input.
	 * @return string|null The place name, or null when absent/empty.
	 */
	private function resolve_place_name( array $data ): ?string {
		$place = sanitize_text_field( (string) ( $data['place_name'] ?? '' ) );

		if ( '' === $place ) {
			return null;
		}

		$max_chars = (int) apply_filters( 'daymark_title_max_chars', self::MAX_TITLE_CHARS );

		if ( mb_strlen( $place ) > $max_chars ) {
			$place = $this->trim_chars( $place, $max_chars, '…' );
		}

		return $place;
	}

	/**
	 * Resolve a reply-to URL sent by the composer's "Reply" action on a
	 * subscribed post (issue #83), if present and a well-formed http(s) URL.
	 *
	 * Deliberately just a URL, never fetched or verified server-side — this
	 * is Daymark's own POSSE markup (Daymark_Microformats renders it as
	 * u-in-reply-to on the published Mark's permalink), not a Webmention
	 * protocol implementation. Whichever Webmention plugin the site owner
	 * has active already auto-sends a notification to any link a published
	 * post's own content links out to; Daymark never sends, receives, or
	 * verifies a Webmention itself. See CLAUDE.md's Webmention decision.
	 *
	 * @param array<string, mixed> $data Publisher input.
	 * @return string|null The URL, or null when absent/invalid.
	 */
	private function resolve_in_reply_to( array $data ): ?string {
		return $this->resolve_target_url( $data, 'in_reply_to' );
	}

	/**
	 * Resolve a repost-of URL sent by the composer's "Repost" action on a
	 * subscribed post's Timeline card (issue #41 follow-up), if present and
	 * a well-formed http(s) URL.
	 *
	 * Same POSSE-only contract as resolve_in_reply_to(): a plain URL stored
	 * as-is, rendered by Daymark_Microformats as u-repost-of, never fetched
	 * or verified server-side, and never itself the source of an outbound
	 * protocol call — whichever federation plugin the site owner has active
	 * already discovers the outbound link and reposts/reshares through its
	 * own mechanism when the Mark publishes.
	 *
	 * @param array<string, mixed> $data Publisher input.
	 * @return string|null The URL, or null when absent/invalid.
	 */
	private function resolve_repost_of( array $data ): ?string {
		return $this->resolve_target_url( $data, 'repost_of' );
	}

	/**
	 * Resolve a like-of URL sent by the composer's "Like" action on a
	 * subscribed post's Timeline card (issue #41 follow-up), if present and
	 * a well-formed http(s) URL. Same POSSE-only contract as
	 * resolve_in_reply_to()/resolve_repost_of() above — see those docblocks.
	 *
	 * @param array<string, mixed> $data Publisher input.
	 * @return string|null The URL, or null when absent/invalid.
	 */
	private function resolve_like_of( array $data ): ?string {
		return $this->resolve_target_url( $data, 'like_of' );
	}

	/**
	 * Shared validation for the three POSSE target-URL fields above: trims,
	 * escapes, and requires an http(s) scheme — a non-conforming or absent
	 * value resolves to null so the caller skips storing any meta at all.
	 *
	 * @param array<string, mixed> $data Publisher input.
	 * @param string               $key  One of 'in_reply_to', 'repost_of', 'like_of'.
	 * @return string|null The URL, or null when absent/invalid.
	 */
	private function resolve_target_url( array $data, string $key ): ?string {
		$url = isset( $data[ $key ] ) ? trim( (string) $data[ $key ] ) : '';

		if ( '' === $url ) {
			return null;
		}

		$url    = esc_url_raw( $url );
		$scheme = strtolower( (string) wp_parse_url( $url, PHP_URL_SCHEME ) );

		if ( '' === $url || ! in_array( $scheme, array( 'http', 'https' ), true ) ) {
			return null;
		}

		return $url;
	}

	/**
	 * Whether the Mark the current user just published is the first one
	 * they have ever published, answered "yes" at most once per person.
	 *
	 * The app celebrates a first Mark with confetti. The first time one of
	 * someone's Marks goes live this looks for any other published Mark of
	 * theirs and remembers that it looked (FIRST_MARK_META), so a person
	 * who already had Marks before this existed, or who later deletes
	 * their first one, never gets it a second time, and the lookup runs
	 * once per person rather than on every publish.
	 *
	 * Only call this for a Mark that went live in the current request (a
	 * new Mark, or a draft just published), never for an edit to a Mark
	 * that was already live.
	 *
	 * @param int $post_id The Mark that was just published.
	 * @return bool True only for the current user's first published Mark.
	 */
	public static function claim_first_mark( int $post_id ): bool {
		$user_id = get_current_user_id();
		$post    = get_post( $post_id );

		if (
			! $user_id
			|| ! $post instanceof WP_Post
			|| 'post' !== $post->post_type
			|| 'publish' !== $post->post_status
			|| (int) $post->post_author !== $user_id
			|| '1' !== (string) get_post_meta( $post_id, '_daymark_is_mark', true )
		) {
			return false;
		}

		if ( '' !== (string) get_user_meta( $user_id, self::FIRST_MARK_META, true ) ) {
			return false;
		}

		update_user_meta( $user_id, self::FIRST_MARK_META, '1' );

		$others = get_posts(
			array(
				'post_type'      => 'post',
				'post_status'    => 'publish',
				'author'         => $user_id,
				'post__not_in'   => array( $post_id ), // phpcs:ignore WordPressVIPMinimum.Performance.WPQueryParams.PostNotIn_post__not_in -- Leaves out one post, the Mark just published.
				'meta_key'       => '_daymark_is_mark', // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_key -- one lookup per person, ever.
				'meta_value'     => '1', // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_value -- same.
				'posts_per_page' => 1,
				'fields'         => 'ids',
				'no_found_rows'  => true,
			)
		);

		return empty( $others );
	}

	/**
	 * Look up this user's own already-published Like/Repost Mark for a given
	 * target URL, if one exists — the idempotency check `publish()` runs
	 * before creating a new one. Scoped to `publish` only (not `draft` or
	 * `trash`): a Like/Repost Mark is always created already-published, so a
	 * `trash` match (the toggle-off/undo path) is deliberately treated as "no
	 * existing Mark" and allowed to create a fresh one.
	 *
	 * Same query shape as `Daymark_REST_Controller::find_own_mark_id_by_target_url()`
	 * (that method also has to tolerate a `draft` Mark carrying `_daymark_in_reply_to`,
	 * which this one doesn't need to) — personal-site scale, no pagination needed.
	 *
	 * @param string $meta_key One of '_daymark_like_of', '_daymark_repost_of'.
	 * @param string $url      The resolved target URL to match against.
	 * @return int Existing Mark post ID, or 0 when none found.
	 */
	private function find_published_mark_by_target_url( string $meta_key, string $url ): int {
		$found = get_posts(
			array(
				// Both types: a legacy Like Mark created before the move to
				// its own post type may not have been migrated yet.
				'post_type'      => array( 'post', Daymark_Like_Visibility::POST_TYPE ),
				'post_status'    => 'publish',
				'author'         => get_current_user_id(),
				'meta_key'       => $meta_key, // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_key -- exact-match lookup on a single-value meta key, no alternative query shape.
				'meta_value'     => $url, // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_value -- exact match is the point; see docblock above for scale reasoning.
				'posts_per_page' => 1,
				'orderby'        => 'ID',
				'order'          => 'DESC',
				'fields'         => 'ids',
				'no_found_rows'  => true,
			)
		);

		return ! empty( $found ) ? absint( $found[0] ) : 0;
	}

	/**
	 * Best-effort current-weather lookup via Open-Meteo (api.open-meteo.com),
	 * a free service requiring no API key or account signup — chosen
	 * specifically to avoid adding a second third-party credential to store,
	 * matching the spirit of this plugin's own "no AI provider API key
	 * storage" non-goal (see CLAUDE.md) even though weather isn't AI.
	 *
	 * No SSRF surface applies here: the only externally-influenced input is
	 * a numeric lat/lng pair already range-validated by resolve_location(),
	 * passed as query params to one fixed, hardcoded host. There is no
	 * user-controlled URL, host, or path component the way a subscription's
	 * site/feed URL has, so Daymark_Subscription_Url_Guard does not apply
	 * here and is deliberately not invoked.
	 *
	 * Never throws (wrapped in try/catch against any unexpected failure
	 * mode) and never delays the publish response meaningfully — a short,
	 * filterable timeout. Any failure (timeout, non-200, malformed JSON,
	 * WP_Error) simply returns null; the caller leaves _daymark_weather
	 * unset rather than surfacing an error or retrying.
	 *
	 * @since 0.11.0
	 *
	 * @param float $lat Latitude.
	 * @param float $lng Longitude.
	 * @return array{temperature: float, unit: string, condition: string, code: int}|null
	 */
	private function fetch_weather( float $lat, float $lng ) {
		if ( ! Daymark_Settings::capture_weather() ) {
			return null;
		}

		try {
			$url = add_query_arg(
				array(
					'latitude'         => $lat,
					'longitude'        => $lng,
					'current'          => 'temperature_2m,weather_code',
					'temperature_unit' => 'celsius',
				),
				'https://api.open-meteo.com/v1/forecast'
			);

			/**
			 * Filters the HTTP timeout, in seconds, used for the best-effort
			 * Open-Meteo current-weather lookup.
			 *
			 * @since 0.11.0
			 *
			 * @param int $seconds Defaults to 4.
			 */
			$timeout = max( 1, (int) apply_filters( 'daymark_weather_fetch_timeout', 4 ) );

			$response = Daymark_Outbound_Guard::get(
				$url,
				array(
					'timeout' => $timeout,
				)
			);

			if ( is_wp_error( $response ) ) {
				return null;
			}

			if ( 200 !== (int) wp_remote_retrieve_response_code( $response ) ) {
				return null;
			}

			$body = json_decode( (string) wp_remote_retrieve_body( $response ), true );

			if ( ! is_array( $body )
				|| ! isset( $body['current']['temperature_2m'], $body['current']['weather_code'] )
				|| ! is_numeric( $body['current']['temperature_2m'] )
				|| ! is_numeric( $body['current']['weather_code'] )
			) {
				return null;
			}

			$code = (int) $body['current']['weather_code'];

			return array(
				'temperature' => (float) $body['current']['temperature_2m'],
				'unit'        => 'C',
				'condition'   => self::weather_condition_label( $code ),
				'code'        => $code,
			);
		} catch ( Throwable $e ) {
			return null;
		}
	}

	/**
	 * Best-effort, one-time bridge of a Mark's already-resolved location
	 * into Simple Location's (David Shanske) own post-meta convention,
	 * when that plugin is active (issue #345). Daymark's own zero-dependency
	 * quiet capture (`_daymark_location`) is completely unchanged by this —
	 * it must keep working with Simple Location absent — this purely
	 * *additionally* writes the same coordinates (and, for a Checkin Mark,
	 * the resolved place name as the address) into Simple Location's own
	 * `geo_latitude`/`geo_longitude`/`geo_address` meta keys via its own
	 * `Geo_Data::set_geodata()` helper, confirmed directly against that
	 * plugin's public source (`includes/class-geo-data.php`) rather than
	 * guessed — so Simple Location's reverse-geocoding (when no address is
	 * given), map, and display features apply to the Mark for free, with no
	 * duplicate geocoding/mapping code inside Daymark itself.
	 *
	 * Runs each time a Check In is saved with a location (publish() and
	 * update()), so Simple Location's copy follows the Mark's own, and
	 * clear_checkin_data() removes it if the Mark stops being a Check In.
	 * Weather is bridged separately by
	 * maybe_bridge_weather_to_simple_location(); it was originally held
	 * back here pending this same schema question, but that was resolved
	 * against the plugin's public source (issue #397) and the bridge
	 * written.
	 *
	 * Never throws and never blocks the publish — wrapped in try/catch,
	 * and a missing class (Simple Location inactive) short-circuits before
	 * any of that even runs.
	 *
	 * @since 0.17.0
	 *
	 * @param int                           $post_id    Mark post ID.
	 * @param array{lat: float, lng: float} $location   Already-resolved coordinates.
	 * @param string|null                   $place_name Resolved place name (Checkin Marks only), or null.
	 * @return void
	 */
	private function maybe_bridge_location_to_simple_location( int $post_id, array $location, ?string $place_name ): void {
		if ( ! Daymark_Plugin_Detector::matches(
			array(
				'slugs'   => array( 'simple-location' ),
				'classes' => array( 'Geo_Data' ),
			)
		) ) {
			return;
		}

		try {
			Geo_Data::set_geodata(
				'post',
				$post_id,
				'',
				array(
					'latitude'  => $location['lat'],
					'longitude' => $location['lng'],
					'address'   => $place_name ?? '',
				)
			);
		} catch ( Throwable $e ) {
			// A bridge write should never take down a publish — Simple
			// Location's own storage is a bonus, not a requirement.
			unset( $e );
		}
	}

	/**
	 * Best-effort, one-time bridge of an already-captured Mark's weather
	 * into Simple Location's (David Shanske) own post-meta convention, when
	 * that plugin is active. Daymark's own zero-dependency quiet capture
	 * (`_daymark_weather`, see fetch_weather()) is the source of truth and
	 * works identically with Simple Location absent — this purely
	 * *additionally* writes the captured temperature and a human-readable
	 * condition text into Simple Location's own `weather_temperature` /
	 * `weather_summary` post-meta keys (confirmed against the plugin's
	 * public source at includes/class-weather-data.php) via that
	 * plugin's own `Sloc_Weather_Data::set_object_weatherdata()` helper —
	 * so Simple Location's weather display extends to the Mark for free,
	 * with no duplicate fetch or storage inside Daymark.
	 *
	 * Only the fields whose meaning genuinely overlaps are bridged:
	 *
	 *  - `temperature`  → `weather_temperature`. Daymark requests Celsius
	 *    (unit `C`) and Simple Location stores and converts the raw value
	 *    itself (its own `temp_unit()`/`metric_to_imperial()` honor the
	 *    site's `sloc_measurements` setting), so the numeric field passes
	 *    through directly as what it already is.
	 *  - `condition`    → `weather_summary`. A plain string, so it works
	 *    with every Simple Location version.
	 *  - `code`         → `weather_code`, only on Simple Location 6.1.0 or
	 *    later. Simple Location's `weather_condition_codes()`/`_icons()`
	 *    helpers expect OpenWeatherMap-style 3-digit codes, while Daymark's
	 *    `code` is Open-Meteo's WMO code (0-99). 6.1.0 added an Open-Meteo
	 *    provider whose public `Weather_Provider_OpenMeteo::code_map()`
	 *    translates one into the other, so the code is passed through that
	 *    and Simple Location shows its own weather icon and condition text.
	 *    A WMO code that map doesn't know (it returns '') is left out, and
	 *    on older versions no code is sent, since an unmapped code would
	 *    show a blank icon.
	 *  - `provider`     → `weather_provider` = `openmeteo`, on the same
	 *    versions, so Simple Location shows its Open-Meteo credit next to
	 *    the weather, as Open-Meteo's licence asks.
	 *
	 * `unit` is not bridged: it is Simple Location's own display concern
	 * (metric default) rather than a weather property.
	 *
	 * Simple Location deletes a property whose value is missing or an
	 * empty string. Since its 6.0.0 it keeps 0 (its `has_value()` check),
	 * so an exact 0 °C reading is stored; earlier versions dropped it.
	 *
	 * Deliberately not a live sync: this runs once per Mark, when
	 * fetch_weather() succeeds, which is when a Check In's location is
	 * first saved (by publish(), or by update() for a draft whose location
	 * arrived later). Weather is never re-fetched after that, so it is
	 * never re-bridged either.
	 *
	 * Never throws and never blocks the publish — wrapped in try/catch,
	 * and a missing class (Simple Location inactive) short-circuits before
	 * any of that even runs. The plugin's own `set_object_weatherdata()`
	 * slices the passed array against its `$properties` whitelist, so
	 * passing exactly the two bridged keys is all that's written; an
	 * empty-value property is *deleted* from its own meta by that helper,
	 * so skipping a render-less `temperature` (e.g. an all-NaN response)
	 * is handled by simply not including it.
	 *
	 * @since 0.18.0
	 *
	 * @param int                                                                   $post_id Mark post ID.
	 * @param array{temperature: float, unit: string, condition: string, code: int} $weather Already-captured weather (as stored in `_daymark_weather`).
	 * @return void
	 */
	private function maybe_bridge_weather_to_simple_location( int $post_id, array $weather ): void {
		if ( ! Daymark_Plugin_Detector::matches(
			array(
				'slugs'   => array( 'simple-location' ),
				'classes' => array( 'Sloc_Weather_Data' ),
			)
		) ) {
			return;
		}

		$bridge = array(
			'temperature' => (float) $weather['temperature'],
		);

		// Condition text only — the '—' fallback (a WMO code with no label in
		// weather_condition_label()) isn't a meaningful summary to persist.
		if ( ! empty( $weather['condition'] ) && '—' !== $weather['condition'] ) {
			$bridge['summary'] = $weather['condition'];
		}

		try {
			// Simple Location 6.1.0+ can read Open-Meteo's WMO codes through
			// its own Open-Meteo provider; older versions can't, so they get
			// neither a code nor a provider to credit.
			if ( class_exists( 'Weather_Provider_OpenMeteo' ) && is_callable( array( 'Weather_Provider_OpenMeteo', 'code_map' ) ) ) {
				$bridge['provider'] = 'openmeteo';
				if ( isset( $weather['code'] ) && is_numeric( $weather['code'] ) ) {
					$code = Weather_Provider_OpenMeteo::code_map( (int) $weather['code'] );
					if ( is_numeric( $code ) ) {
						$bridge['code'] = (int) $code;
					}
				}
			}

			// `$key = ''` tells the helper to spread across Simple Location's
			// `$properties` whitelist (weather_temperature, weather_summary,
			// ...) rather than nest under one key.
			Sloc_Weather_Data::set_object_weatherdata( 'post', $post_id, '', $bridge );
		} catch ( Throwable $e ) {
			// A bridge write should never take down a publish — Simple
			// Location's own storage is a bonus, not a requirement.
			unset( $e );
		}
	}

	/**
	 * Removes what a Check In stored about where it was: Daymark's own place
	 * name, location, and weather, plus the copies the two Simple Location
	 * bridges above wrote (`geo_latitude`, `geo_longitude`, `geo_address`,
	 * and `weather_temperature`, `weather_summary`, `weather_code`,
	 * `weather_provider`), through that plugin's own `Geo_Data::delete_geodata()`
	 * and `Sloc_Weather_Data::delete_object_weatherdata()` helpers. Called by
	 * update() when a Check In becomes another kind of Mark, since Daymark
	 * keeps a location only for Check Ins.
	 *
	 * Simple Location's copies are only removed when Daymark's own record
	 * shows a bridge could have written them, so a location someone set in
	 * Simple Location's own editor box on a Mark that never had one from
	 * Daymark is left alone. Like the bridges, it never throws.
	 *
	 * @param int $post_id Mark post ID.
	 * @return void
	 */
	private function clear_checkin_data( int $post_id ): void {
		$had_location = '' !== (string) get_post_meta( $post_id, '_daymark_location', true );
		$had_weather  = '' !== (string) get_post_meta( $post_id, '_daymark_weather', true );

		delete_post_meta( $post_id, '_daymark_place_name' );
		delete_post_meta( $post_id, '_daymark_location' );
		delete_post_meta( $post_id, '_daymark_weather' );

		$removals = array();

		if ( $had_location ) {
			$removals[] = array( 'Geo_Data', 'delete_geodata', array( 'latitude', 'longitude', 'address' ) );
		}

		if ( $had_weather ) {
			$removals[] = array( 'Sloc_Weather_Data', 'delete_object_weatherdata', array( 'temperature', 'summary', 'code', 'provider' ) );
		}

		foreach ( $removals as $removal ) {
			list( $class, $method, $keys ) = $removal;

			if ( ! Daymark_Plugin_Detector::matches(
				array(
					'slugs'   => array( 'simple-location' ),
					'classes' => array( $class ),
				)
			) || ! is_callable( array( $class, $method ) ) ) {
				continue;
			}

			try {
				foreach ( $keys as $key ) {
					call_user_func( array( $class, $method ), 'post', $post_id, $key );
				}
			} catch ( Throwable $e ) {
				// Like the bridges: Simple Location's copy is a bonus, and a
				// failure here must not stop the edit.
				unset( $e );
			}
		}
	}

	/**
	 * Compute and store a reading-time estimate from a Mark's caption plus
	 * transcript (when present — audio/video Marks add the two word counts
	 * together). Only stored when there's enough text to make the estimate
	 * meaningful; a Mark that drops below the threshold on edit has its
	 * estimate removed rather than left stale.
	 *
	 * @since 0.11.0
	 *
	 * @param int    $post_id   Mark post ID.
	 * @param string $caption   Caption text.
	 * @param string $transcript Transcript text.
	 * @return void
	 */
	private function apply_reading_time( int $post_id, string $caption, string $transcript ): void {
		$words = str_word_count( wp_strip_all_tags( $caption . ' ' . $transcript ) );

		if ( $words < self::READING_TIME_MIN_WORDS ) {
			delete_post_meta( $post_id, '_daymark_reading_time_minutes' );

			return;
		}

		$minutes = max( 1, (int) round( $words / self::WORDS_PER_MINUTE ) );

		update_post_meta( $post_id, '_daymark_reading_time_minutes', $minutes );
	}

	/**
	 * Set the post format matching the Mark type, so a Mark is not
	 * left in the site's default post format (e.g. an image Mark
	 * landing under Asides).
	 *
	 * @param int    $post_id Mark post ID.
	 * @param string $type    Primary Mark type.
	 * @return void
	 */
	private function apply_post_format( int $post_id, string $type ): void {
		// A Like Mark's own post type doesn't support post formats.
		if ( Daymark_Like_Visibility::POST_TYPE === get_post_type( $post_id ) ) {
			return;
		}

		$format = self::TYPE_POST_FORMATS[ $type ] ?? 'standard';

		// 'standard' clears the format term (set_post_format( , false )).
		set_post_format( $post_id, 'standard' === $format ? false : $format );
	}

	/**
	 * Generate a post title from the caption (first ~8 words, with a
	 * character-count backstop for a space-less caption — see
	 * MAX_TITLE_CHARS), a "Checked in at {place}" fallback when there's a
	 * resolved place but no caption to use, or a timestamp fallback like
	 * "Mark — March 3, 2026 4:12 pm" when neither is available.
	 *
	 * A Checkin Mark's own title always comes from its place, never its
	 * caption — both call sites (publish()/update()) pass an empty
	 * `$caption` here for a Checkin regardless of whether the author typed
	 * a comment, so a typed comment stays body text only ("Go 'Cats!"
	 * belongs in the post, not standing in for the venue as its title).
	 * This is a deliberate, Checkin-only departure from every other Mark
	 * type, where the caption is the title's own primary source.
	 *
	 * Daymark_Notes also calls this for a Note written outside Daymark
	 * (the block editor) and published with no title, so a Note gets the
	 * same kind of title wherever it was written.
	 *
	 * @param string      $caption Caption text — always '' for a Checkin Mark; see this method's own docblock above.
	 * @param string|null $place   Resolved place name (see resolve_place_name()), or null.
	 * @return string Title.
	 */
	public static function generate_title( string $caption, ?string $place = null ): string {
		$plain = trim( wp_strip_all_tags( $caption ) );

		if ( '' !== $plain ) {
			$title     = wp_trim_words( $plain, 8, '…' );
			$max_chars = (int) apply_filters( 'daymark_title_max_chars', self::MAX_TITLE_CHARS );

			if ( mb_strlen( $title ) > $max_chars ) {
				$title = self::trim_chars( $title, $max_chars, '…' );
			}

			return $title;
		}

		if ( null !== $place && '' !== $place ) {
			return sprintf(
				/* translators: %s: a place name, e.g. "Blue Bottle Coffee". */
				__( 'Checked in at %s', 'daymark' ),
				$place
			);
		}

		return sprintf(
			/* translators: 1: localized date, 2: localized time. */
			__( 'Mark — %1$s %2$s', 'daymark' ),
			wp_date( get_option( 'date_format', 'F j, Y' ) ),
			wp_date( get_option( 'time_format', 'g:i a' ) )
		);
	}

	/**
	 * Trim text to a character count, splitting on Unicode codepoints
	 * (via the same `/./u` approach wp_trim_words() itself uses for its
	 * character-based locales) so a multibyte character is never cut
	 * mid-byte-sequence.
	 *
	 * Note: this splits at the codepoint level, not the full grapheme-
	 * cluster level, so a multi-codepoint emoji could in principle still
	 * split at the boundary — the same tradeoff WordPress core accepts
	 * in its own equivalent CJK-trimming path, rather than requiring the
	 * `intl` extension for a case this rare.
	 *
	 * @param string $text      Already-trimmed title text.
	 * @param int    $max_chars Maximum characters to keep, before appending $more.
	 * @param string $more      Suffix appended when trimming occurs.
	 * @return string
	 */
	private static function trim_chars( string $text, int $max_chars, string $more ): string {
		preg_match_all( '/./u', $text, $matches );
		$chars = array_slice( $matches[0], 0, $max_chars );

		return implode( '', $chars ) . $more;
	}

	/**
	 * Whether a request carried a destination or category list, so that an
	 * empty list means "none" rather than "use the defaults".
	 *
	 * A form post can't send an empty list: unticking every destination
	 * sends no `targets[]` field at all, which looks exactly like a request
	 * that never mentioned destinations. So the composer also sends a
	 * `targets_set` or `categories_set` flag saying its list is complete,
	 * the same way `tags_set` works for tags. Without the flag (an older
	 * client, or an API caller), a non-empty list still counts as given.
	 *
	 * @param mixed $raw  The list as received.
	 * @param mixed $flag The matching `*_set` flag.
	 * @return bool
	 */
	private function list_provided( $raw, $flag ): bool {
		if ( ! empty( $flag ) ) {
			return true;
		}

		return is_array( $raw ) || ( is_string( $raw ) && '' !== trim( $raw ) );
	}

	/**
	 * Sanitize a list of connector IDs.
	 *
	 * Accepts an array, a JSON-encoded string, or a comma-separated
	 * string (multipart form fields arrive as strings).
	 *
	 * @param mixed $raw Raw input.
	 * @return string[] Sanitized connector IDs.
	 */
	private function sanitize_connector_ids( $raw ): array {
		if ( is_string( $raw ) && '' !== trim( $raw ) ) {
			$decoded = json_decode( $raw, true );
			$raw     = is_array( $decoded ) ? $decoded : explode( ',', $raw );
		}

		if ( ! is_array( $raw ) ) {
			return array();
		}

		$ids = array();

		foreach ( $raw as $id ) {
			if ( ! is_scalar( $id ) ) {
				continue;
			}

			$id = sanitize_key( (string) $id );

			if ( '' !== $id ) {
				$ids[] = $id;
			}
		}

		return array_values( array_unique( $ids ) );
	}

	/**
	 * Get default destinations for a type from the syndication registry.
	 *
	 * @param string $type Primary Mark type.
	 * @return string[] Connector IDs.
	 */
	private function get_registry_defaults( string $type ): array {
		if ( ! class_exists( 'Daymark_Plugin' ) ) {
			return array();
		}

		$registry = Daymark_Plugin::instance()->syndication_registry;

		return $this->sanitize_connector_ids( $registry->get_default_destinations( $type ) );
	}

	/**
	 * User meta key remembering per-type destination selections.
	 *
	 * @var string
	 */
	private const DESTINATION_PREFS_META = 'daymark_destination_prefs';

	/**
	 * The preselected destinations for a Mark type.
	 *
	 * The user's last explicit selection for the type wins; the registry's
	 * model defaults are the fallback for types never published before.
	 *
	 * @param string $type    Mark primary type.
	 * @param int    $user_id User ID; defaults to the current user.
	 * @return string[]
	 */
	public function get_effective_defaults( string $type, int $user_id = 0 ): array {
		$user_id = $user_id ? $user_id : get_current_user_id();
		$prefs   = $user_id ? get_user_meta( $user_id, self::DESTINATION_PREFS_META, true ) : array();

		if ( is_array( $prefs ) && isset( $prefs[ $type ] ) && is_array( $prefs[ $type ] ) ) {
			return $this->sanitize_connector_ids( $prefs[ $type ] );
		}

		return $this->get_registry_defaults( $type );
	}

	/**
	 * Remember an explicit destination selection for a Mark type.
	 *
	 * Called on successful publish so the next Mark of the same type
	 * preselects the same networks. An explicit empty selection is
	 * remembered too — "none for notes" is a real preference.
	 *
	 * @param string   $type    Mark primary type.
	 * @param string[] $targets Selected connector IDs.
	 * @return void
	 */
	private function remember_destination_prefs( string $type, array $targets ): void {
		$user_id = get_current_user_id();

		if ( ! $user_id ) {
			return;
		}

		$prefs = get_user_meta( $user_id, self::DESTINATION_PREFS_META, true );

		if ( ! is_array( $prefs ) ) {
			$prefs = array();
		}

		$prefs[ $type ] = $this->sanitize_connector_ids( $targets );

		update_user_meta( $user_id, self::DESTINATION_PREFS_META, $prefs );
	}

	/**
	 * User meta key remembering per-type category selections.
	 *
	 * @var string
	 */
	private const CATEGORY_PREFS_META = 'daymark_category_prefs';

	/**
	 * The preselected categories for a Mark type.
	 *
	 * The user's last explicit selection for the type wins; the site's
	 * own default categories for the type (Settings -> Daymark -> General)
	 * are the fallback. With neither, the list is empty and the site's
	 * default category applies.
	 *
	 * @param string $type    Mark primary type.
	 * @param int    $user_id User ID; defaults to the current user.
	 * @return int[]
	 */
	public function get_effective_categories( string $type, int $user_id = 0 ): array {
		$user_id = $user_id ? $user_id : get_current_user_id();
		$prefs   = $user_id ? get_user_meta( $user_id, self::CATEGORY_PREFS_META, true ) : array();

		if ( is_array( $prefs ) && isset( $prefs[ $type ] ) && is_array( $prefs[ $type ] ) ) {
			return $this->sanitize_category_ids( $prefs[ $type ] );
		}

		return $this->sanitize_category_ids( Daymark_Settings::category_defaults( $type ) );
	}

	/**
	 * Remember an explicit category selection for a Mark type.
	 *
	 * Called on successful publish so the next Mark of the same type
	 * preselects the same categories. An explicit empty selection is
	 * remembered too — "file notes nowhere in particular" is a real choice.
	 *
	 * @param string $type Mark primary type.
	 * @param int[]  $ids  Selected category term IDs.
	 * @return void
	 */
	private function remember_category_prefs( string $type, array $ids ): void {
		$user_id = get_current_user_id();

		if ( ! $user_id ) {
			return;
		}

		$prefs = get_user_meta( $user_id, self::CATEGORY_PREFS_META, true );

		if ( ! is_array( $prefs ) ) {
			$prefs = array();
		}

		$prefs[ $type ] = $this->sanitize_category_ids( $ids );

		update_user_meta( $user_id, self::CATEGORY_PREFS_META, $prefs );
	}

	/**
	 * Sanitize a list of category term IDs to those that actually exist.
	 *
	 * Accepts an array, a JSON-encoded string, or a comma-separated string
	 * (multipart form fields arrive as strings). Every ID is verified
	 * against the category taxonomy — an unknown or non-category term is
	 * dropped rather than silently created.
	 *
	 * @param mixed $raw Raw input.
	 * @return int[] Sanitized, existing category term IDs.
	 */
	private function sanitize_category_ids( $raw ): array {
		if ( is_string( $raw ) && '' !== trim( $raw ) ) {
			$decoded = json_decode( $raw, true );
			$raw     = is_array( $decoded ) ? $decoded : explode( ',', $raw );
		}

		if ( ! is_array( $raw ) ) {
			return array();
		}

		$ids = array();

		foreach ( $raw as $id ) {
			$id = absint( $id );

			if ( $id && term_exists( $id, 'category' ) ) {
				$ids[] = $id;
			}
		}

		return array_values( array_unique( $ids ) );
	}

	/**
	 * Reduce a connector ID list to those with a connected connector.
	 *
	 * @param string[] $ids Connector IDs.
	 * @return string[]
	 */
	private function filter_connected( array $ids ): array {
		if ( ! class_exists( 'Daymark_Plugin' ) ) {
			return array();
		}

		$registry = Daymark_Plugin::instance()->syndication_registry;

		return array_values(
			array_filter(
				$ids,
				static function ( $id ) use ( $registry ): bool {
					$connector = $registry->get_connector( (string) $id );

					return $connector && $connector->is_connected();
				}
			)
		);
	}

	/**
	 * Defensively hand off to the syndication registry (Phase 5).
	 *
	 * Selection is stored as meta regardless; if the registry gains a
	 * publish_to_targets() method in Phase 5, it is invoked here.
	 *
	 * @param int                  $post_id     Mark post ID.
	 * @param string[]             $targets     Selected connector IDs.
	 * @param array<string, mixed> $daymark_data Mark context data.
	 * @return void
	 */
	private function maybe_syndicate( int $post_id, array $targets, array $daymark_data ): void {
		if ( empty( $targets ) || ! class_exists( 'Daymark_Plugin' ) ) {
			return;
		}

		$registry = Daymark_Plugin::instance()->syndication_registry;

		if ( method_exists( $registry, 'publish_to_targets' ) ) {
			$registry->publish_to_targets( $post_id, $targets, $daymark_data );
		}
	}
}

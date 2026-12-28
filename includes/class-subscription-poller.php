<?php
/**
 * Subscription polling: ingest, click-through fetch, pruning, cron scheduling,
 * and manual (rate-limited) refresh for `daymark_subscription` rows.
 *
 * This is the "what happens after a source is registered" half of the
 * Subscriptions feature (issue #78) — Daymark_Subscription_Source_Registry and
 * its concrete Daymark_Subscription_Source_Feed already know how to discover
 * and fetch/normalize a feed; this class is what turns that into cached
 * `daymark_subscription_post` entries on a recurring schedule, prunes old
 * ones, and serves a click-through "fetch the rest of this post" request.
 *
 * @package Daymark
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Polls, ingests, prunes, and click-through-fetches subscription content.
 */
class Daymark_Subscription_Poller {

	/**
	 * Recurring cron hook name.
	 *
	 * @var string
	 */
	public const CRON_HOOK = 'daymark_subscription_poll';

	/**
	 * Hourly check of favorite sites only, so their new posts (and pushes)
	 * arrive within the hour even when every site is checked daily.
	 */
	public const FAVORITES_CRON_HOOK = 'daymark_subscription_poll_favorites';

	/**
	 * Name registered with WordPress's `cron_schedules` filter for the
	 * interval sourced from the `daymark_subscription_poll_interval` filter.
	 * A custom schedule (rather than a built-in name like 'daily') is
	 * required because that filter can return an arbitrary interval, not
	 * just one of WP-Cron's fixed built-in recurrences.
	 *
	 * @var string
	 */
	private const CRON_SCHEDULE_KEY = 'daymark_subscription_poll_interval';

	/**
	 * Source-agnostic post formats treated as rich media: embed/enclosure
	 * data is resolved and cached at ingest time for these, per the PRD's
	 * content ingest rules. Every other format (standard, status, quote,
	 * link, and anything else a future source might report) gets no embed
	 * data and stores only title/excerpt/author/date/permalink/format/image
	 * (plus `link_url`, when a non-rich-media item's own content sniff found
	 * one — see maybe_ingest_item() and Daymark_Subscription_Content_Sniffer;
	 * still no live oEmbed HTTP call at ingest time, only at read time via
	 * Daymark_Subscription_Oembed).
	 *
	 * @var string[]
	 */
	private const RICH_MEDIA_FORMATS = array( 'image', 'video', 'audio', 'gallery' );

	/**
	 * Consecutive failed checks after which a subscription is flagged dead
	 * (`status` => 'error'). Flagging stops the subscription from being
	 * picked up by the scheduled poll (Daymark_Subscriptions::get_active()
	 * only returns 'active' rows) until a manual refresh succeeds again.
	 *
	 * @var int
	 */
	private const DEAD_FEED_FAILURE_THRESHOLD = 7;

	/**
	 * Default maximum full-content click-through response size, in bytes.
	 * Filterable via `daymark_subscription_max_content_bytes` (issue #81).
	 *
	 * @var int
	 */
	private const MAX_CONTENT_BYTES = 4 * 1024 * 1024; // 4 MB.

	/**
	 * Hook up. Called once from Daymark_Plugin::on_init(), mirroring
	 * Daymark_Backflow_Sync::register().
	 *
	 * @return void
	 */
	public function register(): void {
		add_action( self::CRON_HOOK, array( $this, 'run_scheduled_poll' ) );
		// Same callback as the recurring hook — see maybe_poll_now()'s own
		// docblock for why an OPML import fires this instead of polling
		// individual newly created subscriptions synchronously.
		add_action( self::CRON_HOOK . '_now', array( $this, 'run_scheduled_poll' ) );
		add_action( self::FAVORITES_CRON_HOOK, array( $this, 'run_favorites_poll' ) );
		add_filter( 'cron_schedules', array( __CLASS__, 'register_cron_schedule' ) ); // phpcs:ignore WordPress.WP.CronInterval.ChangeDetected -- Interval is intentionally filterable; see daymark_subscription_poll_interval.
		// Self-heal the recurring schedule: sites where the plugin was
		// already active when this feature arrived never ran activation.
		add_action( 'init', array( __CLASS__, 'schedule' ), 30 );
	}

	/**
	 * Register the custom cron schedule this class polls on, sourcing its
	 * interval from the `daymark_subscription_poll_interval` filter (default
	 * the same-named option — a dropdown in Settings -> Daymark's
	 * Subscriptions section, issue #291 — itself defaulting to DAY_IN_SECONDS)
	 * so a site can tighten or relax the polling cadence without needing a
	 * built-in WP-Cron recurrence name to exist for it. A developer filter
	 * still wins over the option, matching the same layering the Privacy
	 * section's own toggles use (issue #289).
	 *
	 * @param array<string, array{interval: int, display: string}> $schedules Existing schedules.
	 * @return array<string, array{interval: int, display: string}>
	 */
	public static function register_cron_schedule( array $schedules ): array {
		$interval = Daymark_Settings::poll_interval();

		$schedules[ self::CRON_SCHEDULE_KEY ] = array(
			'interval' => max( MINUTE_IN_SECONDS, $interval ),
			'display'  => __( 'Daymark Followed Sites Check Interval', 'daymark' ),
		);

		return $schedules;
	}

	/**
	 * Schedule the recurring poll. Runs on plugin activation, and self-heals
	 * on `init` for already-active installs (see register()).
	 *
	 * @return void
	 */
	public static function schedule(): void {
		if ( ! wp_next_scheduled( self::FAVORITES_CRON_HOOK ) ) {
			wp_schedule_event( time() + 5 * MINUTE_IN_SECONDS, 'hourly', self::FAVORITES_CRON_HOOK );
		}

		if ( wp_next_scheduled( self::CRON_HOOK ) ) {
			return;
		}

		// The actual interval is resolved by register_cron_schedule() via
		// the `daymark_subscription_poll_interval` filter; this just
		// schedules the event against that custom schedule's name.
		wp_schedule_event( time() + MINUTE_IN_SECONDS, self::CRON_SCHEDULE_KEY, self::CRON_HOOK );
	}

	/**
	 * Clear the schedule. Runs on plugin deactivation.
	 *
	 * @return void
	 */
	public static function unschedule(): void {
		wp_clear_scheduled_hook( self::CRON_HOOK );
		wp_clear_scheduled_hook( self::FAVORITES_CRON_HOOK );
	}

	/**
	 * Schedule an immediate, one-off poll of every active subscription — an
	 * async single cron event bound to the same callback as the recurring
	 * poll, mirroring Daymark_Backflow_Sync::maybe_freshen(). Called after an
	 * OPML import that created at least one new subscription (issue #174):
	 * without this, a freshly imported batch would sit with zero cached
	 * posts until the next scheduled poll, by default up to a day away.
	 *
	 * Deliberately reuses run_scheduled_poll() (poll every active
	 * subscription) rather than polling only the newly imported rows — an
	 * import can contain up to 1000 entries, so synchronously polling each
	 * one within the request risks timing out the import itself and hammers
	 * that many external hosts in one PHP request; a single subscribe-by-URL
	 * can afford Daymark_Subscription_Poller::manual_refresh()'s synchronous
	 * poll specifically because it's exactly one feed. Guarded the same way
	 * as the recurring schedule so a burst of imports (or the REST and
	 * wp-admin surfaces both firing in quick succession) schedules at most
	 * one pending event.
	 *
	 * @since 0.11.0
	 *
	 * @return void
	 */
	public function maybe_poll_now(): void {
		if ( wp_next_scheduled( self::CRON_HOOK . '_now' ) ) {
			return;
		}

		wp_schedule_single_event( time(), self::CRON_HOOK . '_now' );
	}

	/**
	 * The scheduled cron callback: polls, then prunes, every active
	 * subscription. Pruning runs in the same pass right after each
	 * subscription's poll, per the PRD ("not a separate scheduled job").
	 *
	 * @return void
	 */
	public function run_scheduled_poll(): void {
		$subscriptions = Daymark_Plugin::instance()->subscriptions;

		foreach ( $subscriptions->get_active() as $subscription ) {
			$id = absint( $subscription['id'] ?? 0 );

			if ( $id <= 0 ) {
				continue;
			}

			$this->poll_subscription( $id );
			$this->prune_subscription( $id );
		}
	}

	/**
	 * The hourly cron callback: polls, then prunes, favorite sites only.
	 *
	 * Skipped when every site is already checked at least hourly, and a
	 * favorite checked in the last 50 minutes (by the regular poll, a manual
	 * refresh, or a WebSub delivery) is left alone.
	 *
	 * @return void
	 */
	public function run_favorites_poll(): void {
		if ( Daymark_Settings::poll_interval() <= HOUR_IN_SECONDS ) {
			return;
		}

		$recent = time() - 50 * MINUTE_IN_SECONDS;

		foreach ( Daymark_Plugin::instance()->subscriptions->get_favorites() as $subscription ) {
			$id      = absint( $subscription['id'] ?? 0 );
			$checked = empty( $subscription['last_checked_at'] ) ? 0 : (int) strtotime( (string) $subscription['last_checked_at'] . ' UTC' );

			if ( $id <= 0 || $checked > $recent ) {
				continue;
			}

			$this->poll_subscription( $id );
			$this->prune_subscription( $id );
		}
	}

	/**
	 * Poll one subscription: fetch its feed, and ingest any new items.
	 *
	 * A failed fetch (the registered source's fetch() returns a WP_Error —
	 * the feed itself could not be reached or parsed) increments the
	 * consecutive failure count and leaves all existing cached posts
	 * untouched; it never resets or ingests anything. A feed that fetches
	 * fine but currently has zero items returns a plain (empty) array, not
	 * a WP_Error, and is treated as a success: the failure count still
	 * resets, nothing is ingested. Seven consecutive real failures flags
	 * the subscription dead (`status` => 'error'), which stops it from
	 * being returned by
	 * Daymark_Subscriptions::get_active() — and therefore from being
	 * polled by run_scheduled_poll() — until a manual refresh (which looks
	 * the row up by ID directly, bypassing the active-only filter) succeeds
	 * again and flips it back to 'active'.
	 *
	 * Anything the source throws, while fetching or while an item is read,
	 * counts as a failed check in the same way (see record_thrown_check()).
	 * This method never throws, so one site can't end a run over many.
	 *
	 * @param int $subscription_id Subscription ID.
	 * @return true|WP_Error True on a successful poll (even with zero new
	 *                       items), WP_Error on a hard failure to reach or
	 *                       parse the feed, or if the subscription/source no
	 *                       longer exists.
	 */
	public function poll_subscription( int $subscription_id ) {
		$subscriptions = Daymark_Plugin::instance()->subscriptions;
		$subscription  = $subscriptions->get( $subscription_id );

		if ( null === $subscription ) {
			return new WP_Error(
				'daymark_subscription_not_found',
				__( 'Followed site not found.', 'daymark' ),
				array( 'status' => 404 )
			);
		}

		$registry = Daymark_Plugin::instance()->subscription_source_registry;
		$source   = $registry->get_source( sanitize_key( (string) ( $subscription['source_type'] ?? '' ) ) );

		if ( ! $source instanceof Daymark_Subscription_Source ) {
			$error_message = __( 'The way Daymark follows this site is no longer available.', 'daymark' );

			$this->record_failed_check( $subscription_id, $error_message );

			return new WP_Error(
				'daymark_subscription_source_missing',
				$error_message,
				array( 'status' => 500 )
			);
		}

		// A source is code Daymark doesn't always control: WordPress's feed
		// reader, the Friends plugin's own data, or a source another plugin
		// registered. If one throws, that is this site's failed check, not
		// the end of the whole run (which, from WP-Cron, would be a fatal
		// error that stops every site after this one, on every run).
		try {
			$raw_items = $source->fetch( (string) $subscription['feed_url'] );
		} catch ( \Throwable $e ) {
			return $this->record_thrown_check( $subscription_id, $e );
		}

		// A WP_Error means the feed itself couldn't be reached or parsed —
		// a real failure. An empty (but non-error) array means the feed
		// fetched fine and simply has no items right now, a legitimate
		// state for a quiet blog that must NOT count against it, or a
		// subscription would get wrongly flagged dead after enough silent
		// poll cycles.
		if ( is_wp_error( $raw_items ) ) {
			// Reuses the source's own WP_Error message (e.g. a SimplePie
			// parse error, an SSRF-guard rejection, or a size-cap failure)
			// for `last_error` — the most specific reason actually available,
			// rather than the generic message the returned WP_Error carries.
			$this->record_failed_check( $subscription_id, $raw_items->get_error_message() );

			return new WP_Error(
				'daymark_subscription_fetch_failed',
				__( 'This site\'s feed could not be reached or parsed.', 'daymark' ),
				array( 'status' => 502 )
			);
		}

		// Items are read before the check is recorded as a success, so a
		// feed whose items can't be read counts as failing (and is flagged
		// after the usual run of failures) instead of looking healthy.
		// Whatever was read before the error stays, and is skipped as a
		// duplicate next time.
		try {
			foreach ( is_array( $raw_items ) ? $raw_items : array() as $raw_item ) {
				$this->maybe_ingest_item( $subscription_id, $source->normalize( $raw_item ) );
			}
		} catch ( \Throwable $e ) {
			return $this->record_thrown_check( $subscription_id, $e );
		}

		$this->record_successful_check( $subscription_id );

		// WebSub (issue #82): purely additive to the polling this method
		// already does — never a reason to fail or skip anything above.
		// Only the built-in feed source can advertise a hub today.
		if ( $source instanceof Daymark_Subscription_Source_Feed ) {
			Daymark_Plugin::instance()->websub_subscriber->maybe_subscribe(
				$subscription_id,
				(string) $subscription['feed_url'],
				$source->get_last_hub_url(),
				$source->get_last_self_url()
			);
		}

		return true;
	}

	/**
	 * Record a successful check: resets the failure count and refreshes
	 * `status`/`last_checked_at`/`last_error` — shared by poll_subscription()
	 * (a successful poll) and Daymark_Websub_Endpoint (a verified WebSub
	 * content delivery, which is just as much evidence the subscription is
	 * alive as a successful poll is).
	 *
	 * @param int $subscription_id Subscription ID.
	 * @return void
	 */
	public function record_successful_check( int $subscription_id ): void {
		$subscriptions = Daymark_Plugin::instance()->subscriptions;

		$subscriptions->reset_failure_count( $subscription_id );
		$subscriptions->update(
			$subscription_id,
			array(
				'status'          => 'active',
				'last_checked_at' => current_time( 'mysql', true ),
				'last_error'      => '',
			)
		);
	}

	/**
	 * Record one failed check: increments the consecutive failure count,
	 * updates `last_checked_at`/`last_error`, and flags the subscription dead
	 * once the threshold is reached.
	 *
	 * @param int    $subscription_id Subscription ID.
	 * @param string $error_message   Human-readable reason for this failure
	 *                                (issue #81), stored as `last_error`.
	 * @return void
	 */
	private function record_failed_check( int $subscription_id, string $error_message = '' ): void {
		$subscriptions = Daymark_Plugin::instance()->subscriptions;
		$new_count     = $subscriptions->increment_failure_count( $subscription_id );

		$fields = array(
			'last_checked_at' => current_time( 'mysql', true ),
			'last_error'      => $error_message,
		);

		if ( is_int( $new_count ) && $new_count >= self::DEAD_FEED_FAILURE_THRESHOLD ) {
			$fields['status'] = 'error';
		}

		$subscriptions->update( $subscription_id, $fields );
	}

	/**
	 * Record a check that ended in a thrown error instead of a result.
	 *
	 * The stored reason is a fixed sentence: an error's own message can hold
	 * a server file path, and `last_error` is shown to anyone who can use
	 * the app. The real message goes to the debug log when WP_DEBUG is on.
	 *
	 * @param int        $subscription_id Subscription ID.
	 * @param \Throwable $error           What was thrown.
	 * @return WP_Error
	 */
	private function record_thrown_check( int $subscription_id, \Throwable $error ): WP_Error {
		$this->record_failed_check(
			$subscription_id,
			__( 'Daymark hit an unexpected error while reading this feed.', 'daymark' )
		);

		if ( defined( 'WP_DEBUG' ) && WP_DEBUG ) {
			// phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log -- Debug-only fallback logging.
			error_log( sprintf( '[Daymark] Subscription %d threw %s: %s', $subscription_id, get_class( $error ), $error->getMessage() ) );
		}

		return new WP_Error(
			'daymark_subscription_fetch_failed',
			__( 'This site\'s feed could not be reached or parsed.', 'daymark' ),
			array( 'status' => 502 )
		);
	}

	/**
	 * Ingest one normalized item, unless a `daymark_subscription_post` for
	 * this permalink + subscription already exists.
	 *
	 * Public: also called directly by Daymark_Websub_Endpoint for a verified
	 * WebSub content delivery, which normalizes items the exact same way a
	 * poll does but never goes through poll_subscription() itself (there is
	 * no fetch to perform — the hub already pushed the content).
	 *
	 * @param int                  $subscription_id Subscription ID.
	 * @param array<string, mixed> $normalized      Daymark_Subscription_Source::normalize() output.
	 * @return int New post ID, or 0 when skipped (duplicate, or no usable permalink) or on insert failure.
	 */
	public function maybe_ingest_item( int $subscription_id, array $normalized ): int {
		$permalink = esc_url_raw( (string) ( $normalized['permalink'] ?? '' ) );

		// Nothing to dedupe on or link back to the source with.
		if ( '' === $permalink ) {
			return 0;
		}

		$existing_id = $this->existing_post_id_for_permalink( $subscription_id, $permalink );

		if ( $existing_id > 0 ) {
			// A gallery post ingested before galleries kept their photo list
			// gets it on its next poll, so its Timeline card can show the grid.
			if ( 'gallery' === get_post_meta( $existing_id, 'post_format', true ) && empty( self::gallery_images_for( $existing_id ) ) ) {
				self::store_gallery_images( $existing_id, (array) ( $normalized['gallery_images'] ?? array() ) );
			}

			self::backfill_type_details( $existing_id, $normalized );

			return 0;
		}

		$title    = sanitize_text_field( (string) ( $normalized['title'] ?? '' ) );
		$excerpt  = sanitize_text_field( (string) ( $normalized['excerpt'] ?? '' ) );
		$author   = sanitize_text_field( (string) ( $normalized['author'] ?? '' ) );
		$image    = esc_url_raw( (string) ( $normalized['featured_image_url'] ?? '' ) );
		$format   = sanitize_key( (string) ( $normalized['post_format'] ?? 'standard' ) );
		$date     = Daymark_Subscription_Post_Type::sanitize_datetime( (string) ( $normalized['published_at'] ?? '' ) );
		$link_url = esc_url_raw( (string) ( $normalized['link_url'] ?? '' ) );
		$is_media = in_array( $format, self::RICH_MEDIA_FORMATS, true );

		// Rich-media formats (image/video/audio/gallery): resolve and cache
		// embed data now, so Timeline render time never resolves oEmbed.
		// This phase's "resolution" is caching the raw enclosure/media URLs
		// normalize() already extracted (raw_media) — no oEmbed HTTP call is
		// made here. See class docblock and CLAUDE.md for this interpretation.
		$embed_data = '';

		if ( $is_media ) {
			$raw_media  = is_array( $normalized['raw_media'] ?? null ) ? $normalized['raw_media'] : array();
			$raw_media  = array_values( array_filter( array_map( 'esc_url_raw', array_map( 'strval', $raw_media ) ) ) );
			$embed_data = Daymark_Subscription_Post_Type::sanitize_embed_data( array( 'raw_media' => $raw_media ) );
		}

		$post_id = wp_insert_post(
			array(
				'post_type'    => Daymark_Subscription_Post_Type::POST_TYPE,
				'post_status'  => 'publish',
				'post_title'   => $title,
				'post_excerpt' => $excerpt,
			),
			true
		);

		if ( is_wp_error( $post_id ) || 0 === $post_id ) {
			return 0;
		}

		update_post_meta( $post_id, 'subscription_id', absint( $subscription_id ) );
		update_post_meta( $post_id, 'permalink', $permalink );
		update_post_meta( $post_id, 'author', $author );
		update_post_meta( $post_id, 'published_at', $date );
		update_post_meta( $post_id, 'post_format', $format );
		update_post_meta( $post_id, 'featured_image_url', $image );
		update_post_meta( $post_id, 'embed_data', $embed_data );
		update_post_meta( $post_id, 'link_url', $link_url );
		Daymark_Subscription_Interaction::store( (int) $post_id, $normalized );
		self::store_quote( (int) $post_id, $normalized );
		// The other sites this post links to, for "Sites you might follow"
		// (issue #623). Its HTML is only in hand now.
		if ( Daymark_Link_Notes::enabled() ) {
			Daymark_Link_Notes::store_for_item( (int) $post_id, $normalized );
		}
		if ( 'gallery' === $format ) {
			self::store_gallery_images( $post_id, (array) ( $normalized['gallery_images'] ?? array() ) );
		}
		// Every format starts excerpt_only: rich-media formats get their
		// embed data pre-resolved above, but none of them (nor standard/
		// note/quote/link) fetch a full body at ingest time.
		update_post_meta( $post_id, 'content_state', 'excerpt_only' );
		update_post_meta( $post_id, 'body_content', '' );
		update_post_meta( $post_id, 'fetched_full_at', '' );

		/**
		 * Fires after a followed site's new post is saved, from a poll, a
		 * manual refresh, or a WebSub delivery. Not for a post already seen.
		 *
		 * @param int                  $post_id         Subscription post ID.
		 * @param int                  $subscription_id Subscription ID.
		 * @param array<string, mixed> $normalized      The source's normalized item.
		 */
		do_action( 'daymark_subscription_post_ingested', (int) $post_id, absint( $subscription_id ), $normalized );

		return (int) $post_id;
	}

	/**
	 * Store a quote post's quote and credit (issue #168), when it has them.
	 *
	 * @param int                  $post_id    Subscription post ID.
	 * @param array<string, mixed> $normalized A source's normalize() output.
	 * @return void
	 */
	private static function store_quote( int $post_id, array $normalized ): void {
		$text   = sanitize_text_field( (string) ( $normalized['quote_text'] ?? '' ) );
		$credit = sanitize_text_field( (string) ( $normalized['quote_credit'] ?? '' ) );

		if ( '' !== $text ) {
			update_post_meta( $post_id, 'quote_text', $text );
		}

		if ( '' !== $credit ) {
			update_post_meta( $post_id, 'quote_credit', $credit );
		}
	}

	/**
	 * Give an already-ingested post what issue #168 added, when the source
	 * now reports it: its interaction, and a `note`/`link`/`quote` format
	 * in place of the `standard` it was stored with before. Only ever fills
	 * in or promotes away from `standard`; it never changes a real format.
	 *
	 * @param int                  $post_id    Existing subscription post ID.
	 * @param array<string, mixed> $normalized A source's normalize() output.
	 * @return void
	 */
	private static function backfill_type_details( int $post_id, array $normalized ): void {
		if ( '' === Daymark_Subscription_Interaction::from_post( $post_id )['type'] ) {
			Daymark_Subscription_Interaction::store( $post_id, $normalized );
		}

		$format = sanitize_key( (string) ( $normalized['post_format'] ?? '' ) );
		$stored = (string) get_post_meta( $post_id, 'post_format', true );

		// A followed Daymark site's Check In was stored as a note (its
		// `status` format) before that site said what it was (the `daymark`
		// REST field, Daymark_Post_Export).
		if ( 'checkin' === $format && in_array( $stored, array( 'standard', 'note' ), true ) ) {
			update_post_meta( $post_id, 'post_format', 'checkin' );
			return;
		}

		if ( 'standard' !== $stored || ! in_array( $format, array( 'note', 'link', 'quote' ), true ) ) {
			return;
		}

		update_post_meta( $post_id, 'post_format', $format );

		$link_url = esc_url_raw( (string) ( $normalized['link_url'] ?? '' ) );

		if ( 'link' === $format && '' !== $link_url ) {
			update_post_meta( $post_id, 'link_url', $link_url );
		}

		self::store_quote( $post_id, $normalized );
	}

	/**
	 * Whether a `daymark_subscription_post` already exists for this
	 * subscription + permalink (dedupe check).
	 *
	 * @param int    $subscription_id Subscription ID.
	 * @param string $permalink       Source permalink (already sanitized).
	 * @return int The existing post's ID, or 0 when there is none.
	 */
	private function existing_post_id_for_permalink( int $subscription_id, string $permalink ): int {
		$query = new WP_Query(
			array(
				'post_type'      => Daymark_Subscription_Post_Type::POST_TYPE,
				'post_status'    => 'any',
				'posts_per_page' => 1,
				'fields'         => 'ids',
				'no_found_rows'  => true,
				// phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query -- Personal-site-scale subscription ingest dedupe.
				'meta_query'     => array(
					'relation' => 'AND',
					array(
						'key'     => 'subscription_id',
						'value'   => $subscription_id,
						'compare' => '=',
						'type'    => 'NUMERIC',
					),
					array(
						'key'   => 'permalink',
						'value' => $permalink,
					),
				),
			)
		);

		return empty( $query->posts ) ? 0 : (int) $query->posts[0];
	}

	/**
	 * Store a gallery post's photo URLs (`gallery_images` meta, a JSON list)
	 * for its Timeline card's 2x2 grid. Each URL is re-checked here, since
	 * it came from another site's markup.
	 *
	 * @param int      $post_id Subscription post ID.
	 * @param string[] $urls    Image URLs, in display order.
	 * @return void
	 */
	public static function store_gallery_images( int $post_id, array $urls ): void {
		$clean = Daymark_Subscription_Content_Sniffer::gallery_images( '', $urls );

		if ( empty( $clean ) ) {
			return;
		}

		update_post_meta( $post_id, 'gallery_images', wp_slash( (string) wp_json_encode( $clean ) ) );
	}

	/**
	 * A gallery post's stored photo URLs, in display order.
	 *
	 * @param int $post_id Subscription post ID.
	 * @return string[]
	 */
	public static function gallery_images_for( int $post_id ): array {
		$decoded = json_decode( (string) get_post_meta( $post_id, 'gallery_images', true ), true );

		return is_array( $decoded ) ? array_values( array_filter( array_map( 'strval', $decoded ) ) ) : array();
	}

	/**
	 * Prune a subscription's cached posts: eligible once they exceed the
	 * later of the 10 most recent posts, or all posts published within the
	 * last year. Runs right after poll_subscription() in the same pass.
	 *
	 * A post is retained (never pruned) when it is among the 10 most recent
	 * by `published_at`, OR its `published_at` falls within the last year —
	 * everything else gets pruned. Concretely: fewer than 10 total posts
	 * means nothing is pruned regardless of age (all of them are within the
	 * top 10); 100 posts all published within the last year means nothing is
	 * pruned either (all of them satisfy the last-year clause).
	 *
	 * Pruning clears `body_content` and `embed_data` and sets `content_state`
	 * to 'pruned'. Title, excerpt, `published_at`, and `featured_image_url`
	 * are left untouched (per the PRD, these are what a pruned card renders
	 * from). `permalink`, `subscription_id`, `author`, and `post_format` are
	 * also left untouched deliberately, even though the PRD's "keep only
	 * title/excerpt/date/image" phrasing might suggest clearing them too —
	 * they are structural bookkeeping fields, not rendered content, and
	 * `permalink` in particular is required for the click-through re-fetch a
	 * pruned post still supports. See the "before you finish" note in this
	 * task's write-up: flagged for review.
	 *
	 * @param int $subscription_id Subscription ID.
	 * @return int Count of posts pruned.
	 */
	public function prune_subscription( int $subscription_id ): int {
		$post_ids = get_posts(
			array(
				'post_type'      => Daymark_Subscription_Post_Type::POST_TYPE,
				'post_status'    => 'any',
				'posts_per_page' => -1,
				'no_found_rows'  => true,
				'fields'         => 'ids',
				'orderby'        => 'meta_value',
				'meta_key'       => 'published_at', // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_key -- Personal-site-scale pruning pass; sorts lexically, which matches chronologically for the Y-m-d H:i:s meta format.
				'order'          => 'DESC',
				// phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query -- Personal-site-scale pruning pass.
				'meta_query'     => array(
					array(
						'key'     => 'subscription_id',
						'value'   => $subscription_id,
						'compare' => '=',
						'type'    => 'NUMERIC',
					),
				),
			)
		);

		$one_year_ago = time() - YEAR_IN_SECONDS;
		$pruned_count = 0;

		foreach ( $post_ids as $index => $post_id ) {
			$post_id = (int) $post_id;

			// Retained: among the 10 most recent, regardless of age.
			if ( $index < 10 ) {
				continue;
			}

			$published_at = (string) get_post_meta( $post_id, 'published_at', true );
			$published_ts = '' !== $published_at ? strtotime( $published_at . ' +00:00' ) : false;

			// Retained: published within the last year (an undeterminable
			// date is treated as NOT within the last year, so it falls
			// through to pruning like any other stale, unranked post).
			if ( false !== $published_ts && $published_ts >= $one_year_ago ) {
				continue;
			}

			if ( 'pruned' === get_post_meta( $post_id, 'content_state', true ) ) {
				continue; // Already pruned; nothing left to do.
			}

			update_post_meta( $post_id, 'body_content', '' );
			update_post_meta( $post_id, 'embed_data', '' );
			update_post_meta( $post_id, 'content_state', 'pruned' );

			++$pruned_count;
		}

		return $pruned_count;
	}

	/**
	 * Click-through fetch: fetch a `daymark_subscription_post`'s full content
	 * live from its source permalink, sanitize it, and cache it. Also the
	 * re-fetch path for a pruned post — nothing here distinguishes a pruned
	 * post from one that was simply never fetched in full; both take the
	 * identical path.
	 *
	 * The response body is narrowed with extract_body_html() (semantic
	 * chrome and a comments/reply section dropped, the page's own
	 * <article> preferred over its whole <body> when present) before
	 * wp_kses_post() sanitizes what's left — a bounded, regex-based
	 * approximation of article-body extraction, not full Readability
	 * parity; see that method's own docblock for what it does and doesn't
	 * catch.
	 *
	 * @param int $post_id `daymark_subscription_post` ID.
	 * @return true|WP_Error True once body_content/content_state/fetched_full_at
	 *                       are cached, WP_Error on a missing post or fetch failure.
	 */
	public function fetch_full_content( int $post_id ) {
		$post = get_post( $post_id );

		if ( ! $post instanceof WP_Post || Daymark_Subscription_Post_Type::POST_TYPE !== $post->post_type ) {
			return new WP_Error(
				'daymark_subscription_post_not_found',
				__( 'Followed post not found.', 'daymark' ),
				array( 'status' => 404 )
			);
		}

		$permalink = esc_url_raw( (string) get_post_meta( $post_id, 'permalink', true ) );
		$scheme    = strtolower( (string) wp_parse_url( $permalink, PHP_URL_SCHEME ) );

		if ( '' === $permalink || ! in_array( $scheme, array( 'http', 'https' ), true ) ) {
			return new WP_Error(
				'daymark_subscription_invalid_permalink',
				__( 'This post has no valid source URL to fetch.', 'daymark' ),
				array( 'status' => 422 )
			);
		}

		// SSRF hardening (issue #81): a rejected URL fails the exact same way
		// an invalid one already does above.
		if ( is_wp_error( Daymark_Subscription_Url_Guard::check( $permalink ) ) ) {
			return new WP_Error(
				'daymark_subscription_invalid_permalink',
				__( 'This post has no valid source URL to fetch.', 'daymark' ),
				array( 'status' => 422 )
			);
		}

		/**
		 * Filters the maximum full-content click-through response size, in
		 * bytes, fetch_full_content() will download.
		 *
		 * @since 0.10.0
		 *
		 * @param int $max_bytes Defaults to 4 MB.
		 */
		$max_bytes = (int) apply_filters( 'daymark_subscription_max_content_bytes', self::MAX_CONTENT_BYTES );

		// wp_safe_remote_get(), not wp_remote_get(): this is a stored,
		// user-subscribed-to external URL fetched on a live user action, same
		// SSRF-hardening reasoning as the feed source's own site-HTML fetch.
		$response = Daymark_Outbound_Guard::get(
			$permalink,
			array(
				/**
				 * Filters the HTTP timeout, in seconds, used for the
				 * click-through full-content fetch.
				 *
				 * @since 0.10.0
				 *
				 * @param int $seconds Defaults to 15.
				 */
				'timeout'             => (int) apply_filters( 'daymark_subscription_content_fetch_timeout', 15 ),
				'redirection'         => 5,
				'limit_response_size' => $max_bytes,
				'user-agent'          => 'Daymark/' . ( defined( 'DAYMARK_VERSION' ) ? DAYMARK_VERSION : '0' ) . '; ' . home_url( '/' ),
			)
		);

		if ( is_wp_error( $response ) ) {
			return new WP_Error(
				'daymark_subscription_fetch_failed',
				__( 'The full content could not be fetched from the source site.', 'daymark' ),
				array( 'status' => 502 )
			);
		}

		$code = (int) wp_remote_retrieve_response_code( $response );

		if ( $code < 200 || $code >= 300 ) {
			return new WP_Error(
				'daymark_subscription_fetch_failed',
				__( 'The full content could not be fetched from the source site.', 'daymark' ),
				array( 'status' => 502 )
			);
		}

		$body = trim( (string) wp_remote_retrieve_body( $response ) );

		if ( '' === $body ) {
			return new WP_Error(
				'daymark_subscription_fetch_failed',
				__( 'The source site returned an empty response.', 'daymark' ),
				array( 'status' => 502 )
			);
		}

		// Reject rather than silently accept a truncated body: a body at or
		// beyond the cap means the download was cut off, not that the page
		// genuinely ended there.
		if ( strlen( $body ) >= $max_bytes ) {
			return new WP_Error(
				'daymark_subscription_fetch_failed',
				__( 'The full content could not be fetched from the source site.', 'daymark' ),
				array( 'status' => 502 )
			);
		}

		$sanitized = self::strip_untrusted_presentation( wp_kses_post( self::extract_body_html( $body ) ) );

		update_post_meta( $post_id, 'body_content', $sanitized );
		update_post_meta( $post_id, 'content_state', 'full' );
		update_post_meta( $post_id, 'fetched_full_at', current_time( 'mysql', true ) );

		// The full page usually links to more than a feed's summary does.
		if ( Daymark_Link_Notes::enabled() ) {
			Daymark_Link_Notes::note_from_body( $post_id );
		}

		// The full page usually lists every photo of a gallery, where a feed
		// may carry only some, so prefer it when it finds more.
		if ( 'gallery' === get_post_meta( $post_id, 'post_format', true ) ) {
			$from_body = Daymark_Subscription_Content_Sniffer::gallery_images( $sanitized );

			if ( count( $from_body ) > count( self::gallery_images_for( $post_id ) ) ) {
				self::store_gallery_images( $post_id, $from_body );
			}
		}

		return true;
	}

	/**
	 * Remove a remote page's own presentation from an HTML fragment: every
	 * inline `style` attribute, and every class token that starts with
	 * `daymark-`.
	 *
	 * The wp_kses_post() sanitizer keeps `style` (limited to a safe-CSS
	 * property list, but that list still includes layout properties such as
	 * `position`, `top`/`left`, `z-index`, and `width`/`height`) and keeps
	 * `class`, and the app shell's CSP allows inline styles and loads
	 * app.css. A hostile subscribed site could therefore lay its own
	 * content over the authenticated UI, either with its own inline
	 * positioning or by borrowing Daymark's own overlay classes (a
	 * `class="daymark-sheet"` becomes a fixed, full-screen layer). Script
	 * execution is not possible (the CSP's `script-src` is nonce-only), so
	 * this is UI redressing, not XSS, but a cached subscription post has no
	 * legitimate need for either. Other classes are left alone: they carry
	 * the source site's own semantics (an image's `alignleft`, a block's
	 * `wp-block-*`) and match nothing in the app's stylesheet. An image's
	 * real dimensions live in its width/height attributes, not its style.
	 *
	 * Public and static because both the poller (at store time) and the
	 * REST controller (at read time, for a body cached before this existed)
	 * call it. Marks' own content is never passed through it: a Mark's
	 * Check In map preview legitimately uses a `daymark-` class and a
	 * positioned pin.
	 *
	 * `$strip_styles` and `$keep_classes` exist for a Mark's own content (see
	 * Daymark_REST_Controller::get_mark_content()): it keeps its inline styles
	 * and the Check In map's own classes, and only loses any other `daymark-`
	 * class, which an Author could otherwise use to overlay the app.
	 *
	 * @param string   $html         HTML fragment, already passed through wp_kses_post().
	 * @param bool     $strip_styles Whether to remove inline `style` attributes.
	 * @param string[] $keep_classes `daymark-` class tokens to leave alone (compared case-insensitively).
	 * @return string The same HTML without inline styles (when asked) or `daymark-` classes.
	 */
	public static function strip_untrusted_presentation( string $html, bool $strip_styles = true, array $keep_classes = array() ): string {
		// No shortcut on the raw text: a class can be written with an HTML
		// entity (`daymark&#45;sheet`), which never contains the literal
		// "daymark-" but decodes to it in the browser. The tag processor
		// decodes attribute values, so it must always look. The wp_kses_post()
		// sanitizer already decodes numeric entities in a class value today,
		// so this is defense in depth against that changing, or against a body
		// that skipped it.
		if ( '' === $html ) {
			return $html;
		}

		$keep      = array_map( 'strtolower', $keep_classes );
		$processor = new WP_HTML_Tag_Processor( $html );

		while ( $processor->next_tag() ) {
			if ( $strip_styles ) {
				$processor->remove_attribute( 'style' );
			}

			$class = $processor->get_attribute( 'class' );

			if ( ! is_string( $class ) || false === stripos( $class, 'daymark-' ) ) {
				continue;
			}

			$kept = array_filter(
				preg_split( '/\s+/', trim( $class ) ),
				static function ( $token ) use ( $keep ) {
					return '' !== $token && ( 0 !== stripos( $token, 'daymark-' ) || in_array( strtolower( $token ), $keep, true ) );
				}
			);

			if ( $kept ) {
				$processor->set_attribute( 'class', implode( ' ', $kept ) );
			} else {
				$processor->remove_attribute( 'class' );
			}
		}

		return $processor->get_updated_html();
	}

	/**
	 * Mark every image in a post's content to load only as it nears the
	 * screen (`loading="lazy"`) and to decode off the main thread
	 * (`decoding="async"`), so opening a long post in the app doesn't fetch
	 * every picture in it at once.
	 *
	 * WordPress core does this for a site's own pages, but only for an image
	 * with a width and a height, and a followed site's content never goes
	 * through that. An attribute the content already carries is left as it
	 * is: the site that wrote it chose it.
	 *
	 * @param string $html HTML fragment, already sanitized.
	 * @return string The same HTML with the two attributes added where missing.
	 */
	public static function lazy_load_images( string $html ): string {
		if ( '' === $html ) {
			return $html;
		}

		$processor = new WP_HTML_Tag_Processor( $html );

		while ( $processor->next_tag( 'img' ) ) {
			if ( null === $processor->get_attribute( 'loading' ) ) {
				$processor->set_attribute( 'loading', 'lazy' );
			}

			if ( null === $processor->get_attribute( 'decoding' ) ) {
				$processor->set_attribute( 'decoding', 'async' );
			}
		}

		return $processor->get_updated_html();
	}

	/**
	 * Narrow a fetched page down to just its likely article markup before
	 * wp_kses_post() sanitizes it — the click-through sheet's whole point is
	 * showing the post someone tapped into, not the rest of its page's
	 * chrome (nav, header, footer, sidebar, comments) around it.
	 *
	 * By design, wp_kses_post() strips disallowed tags but leaves their
	 * enclosed text behind, so a raw fetched HTML page (which routinely
	 * carries a `<head>` full of `<title>`/`<meta>`, `<script>`/`<style>`
	 * blocks anywhere in the document, and a theme's own nav/header/footer/
	 * comments markup around the actual post) would otherwise surface all
	 * of that as visible content. This does four bounded, regex-based
	 * passes (this codebase's existing choice, to avoid a hard DOMDocument
	 * dependency rather than reach for full Readability-style article
	 * extraction, which is real, separate work — see the mf2 h-entry
	 * connector tracked in issue #84):
	 *
	 * 1. Drop `<script>`/`<style>`/`<noscript>` elements entirely (tag
	 *    *and* content, since kses would only remove the tags).
	 * 2. Drop `<nav>`/`<header>`/`<footer>`/`<aside>` elements entirely,
	 *    wherever they appear — a reliable signal on any HTML5-structured
	 *    page (WordPress or not), not a WordPress-specific guess.
	 * 3. Prefer the page's own `<article>` element over the whole `<body>`
	 *    when present (first non-greedy match, so a later "related posts"
	 *    section built from its own `<article>` cards is never reached).
	 *    `<article>` is the near-universal single-post convention —
	 *    WordPress's own `post_class()` included — and, unlike `<body>`,
	 *    it's also what actually excludes a theme's comments section for
	 *    the common case: comments are almost always a sibling rendered
	 *    *after* `</article>`, not nested inside it.
	 * 3a. Before step 3, look for the post body itself: a `<div>`/`<section>`
	 *    whose class list has `entry-content`, `wp-block-post-content`, or
	 *    `post-content` as a whole class name. When it opens before the
	 *    page's first `<article>` (or the page has no `<article>` at all),
	 *    it is the post, and steps 3 and 5a are skipped. A block theme's
	 *    single-post template prints the Post Content block
	 *    (`entry-content wp-block-post-content`) with no `<article>` around
	 *    it, while a "read more" grid lower on the same page builds each
	 *    card for another story from an `<article>`; step 3 alone then took
	 *    the first of those cards for the post, so the post view showed a
	 *    different story under the right title. An `<article>` card placed
	 *    inside the body (a "see also" box) is likewise part of the post
	 *    here, not the post. With no `<article>` to bound it, the body is
	 *    cut at its own closing tag (element_inner_html() counts nested
	 *    tags of the same name), so the rest of the page (author box,
	 *    comments, those cards) is left out. When the page's `<article>`
	 *    comes first, nothing changes: step 3 still decides, and a later
	 *    element that merely reuses one of these class names is ignored.
	 * 4. As a second, defensive pass over whatever step 3 left: some
	 *    themes do nest their comments list or reply form inside the same
	 *    `<article>` as the post content, each conventionally carrying a
	 *    recognizable `id="comments"`/`id="respond"` — drop everything
	 *    from that point onward rather than trying to balance the
	 *    container's own closing tag (which a plain regex can't do
	 *    reliably against arbitrary nested markup).
	 * 5. Drop an accessibility "skip to content" link, wherever it sits —
	 *    conventionally the very first focusable element in `<body>`, so
	 *    it isn't always excluded by step 3: a page with no `<article>`
	 *    element at all falls back to the whole `<body>`, which still
	 *    includes it. Matches the common direct-text shape a WP core
	 *    theme uses (`<a href="#content">Skip to the content</a>`), any
	 *    anchor whose own class marks it as a skip link regardless of its
	 *    text, and — the most reliable of the three, since a theme's
	 *    displayed text/class can vary by translation or design while this
	 *    doesn't — any anchor whose `href` points at one of several
	 *    conventional skip-link targets: WordPress core's own
	 *    (`#content`/`#main`/`#primary` for a classic theme,
	 *    `#wp--skip-link--target` for a block theme) plus a handful of
	 *    other widely-used theme/framework conventions
	 *    (`#site-content`/`#main-content`/`#page`, `#genesis-content` for
	 *    the Genesis Framework). Not exhaustive against every theme in
	 *    existence — see this method's own closing note.
	 * 5a. Prefer a nested `class="entry-content"`/`class="post-content"`
	 *    element over the whole `<article>` once step 3 has already
	 *    narrowed to it, when one is found — the near-universal WordPress
	 *    theme convention for "the post body specifically," as opposed to
	 *    the sibling `entry-header` (title, publish date, category/tag
	 *    links) and `entry-footer` a theme just as conventionally nests
	 *    inside the same `<article>`, before/after it. Unlike step 3's
	 *    `<article>` match, this only looks for the *opening* tag and
	 *    keeps everything after it rather than trying to find its own
	 *    matching close (a plain regex can't reliably balance nested
	 *    markup) — safe because whatever trails the real post body here
	 *    (entry-footer, comments, Jetpack's sharing/related blocks) is
	 *    exactly what steps 4/6 already know how to drop from a
	 *    recognizable marker onward anyway.
	 * 6. Drop a Jetpack "Sharedaddy" sharing block (`class="sharedaddy …"`)
	 *    or "Related Posts" block (`class="jp-relatedposts …"`), from the
	 *    first one found to the end of the string — the same "drop to the
	 *    end" approach step 4 already uses for comments, since both
	 *    Jetpack modules are always appended at the very tail of
	 *    `the_content` and never followed by more of the actual post.
	 *    Both hook directly into the `the_content` filter on the *live*
	 *    page — landing inside `<article>` itself, past every other pass
	 *    above — but Jetpack explicitly suppresses both in feed context,
	 *    so a real RSS feed for the same post never carries them; this is
	 *    genuine page furniture, not post content, on the extremely
	 *    common slice of the WordPress ecosystem that runs Jetpack or is
	 *    hosted on WordPress.com.
	 * 7. Drop a WordPress "post navigation" block (the previous/next post
	 *    links `the_post_navigation()`/`the_posts_navigation()` output,
	 *    conventionally `class="post-navigation"`, `class="nav-links"`, or
	 *    `class="posts-navigation"`), again from the first one found to
	 *    the end of the string. Some themes wrap this in a semantic
	 *    `<nav>` element (already excluded by step 2), but just as many
	 *    use a plain `<div>` instead — matched here against a small,
	 *    deliberately bounded set of realistic wrapper tags
	 *    (`div`/`section`/`ul`/`ol`/`p`/`span`), not an unbounded "any
	 *    element name" match: the latter would risk matching a coincidental
	 *    class hit on `<body>`/`<html>`/`<article>` itself and dropping the
	 *    entire remaining page. This is always appended at the very tail
	 *    of a theme's single-post template, right alongside entry-footer/
	 *    comments, so the same "drop to the end" approach is safe here
	 *    too.
	 *
	 * None of this is exact against arbitrary, unknown page markup — an
	 * unusual theme that skips `<article>` and/or gives its comments
	 * section no recognizable id can still leak some chrome through, same
	 * as the pre-existing script/style stripping already accepted that
	 * risk for its own narrower case.
	 *
	 * @param string $html Raw fetched HTML.
	 * @return string Narrowed HTML, still to be passed through wp_kses_post().
	 */
	private static function extract_body_html( string $html ): string {
		$html = (string) preg_replace( '#<(script|style|noscript)\b[^>]*>.*?</\1>#is', '', $html );
		$html = (string) preg_replace( '#<(nav|header|footer|aside)\b[^>]*>.*?</\1>#is', '', $html );
		$html = (string) preg_replace( '#<a\b[^>]*>\s*Skip to[^<]*</a>#i', '', $html );
		$html = (string) preg_replace( '#<a\b[^>]*\bclass=["\'][^"\']*skip-link[^"\']*["\'][^>]*>.*?</a>#is', '', $html );
		$html = (string) preg_replace( '#<a\b[^>]*\bhref=["\']\#(?:content|main|primary|wp--skip-link--target|site-content|main-content|genesis-content|page)["\'][^>]*>.*?</a>#is', '', $html );

		$article_at = preg_match( '#<article\b[^>]*>#i', $html, $matches, PREG_OFFSET_CAPTURE ) ? $matches[0][1] : -1;
		$has_body   = preg_match(
			'#<(div|section)\b[^>]*\bclass=["\'](?:[^"\']*\s)?(?:entry-content|wp-block-post-content|post-content)(?:\s[^"\']*)?["\'][^>]*>#i',
			$html,
			$post_body,
			PREG_OFFSET_CAPTURE
		);

		if ( $has_body && ( $article_at < 0 || $post_body[0][1] < $article_at ) ) {
			// The post body opens before any <article> does (step 3a): it is
			// the post, and an <article> after or inside it is not.
			$html = self::element_inner_html( $html, $post_body[1][0], $post_body[0][1] + strlen( $post_body[0][0] ) );
		} else {
			if ( preg_match( '#<article\b[^>]*>(.*?)</article>#is', $html, $matches ) ) {
				$html = $matches[1];
			} elseif ( preg_match( '#<body\b[^>]*>(.*)</body>#is', $html, $matches ) ) {
				$html = $matches[1];
			}

			if ( preg_match( '#<(?:div|section)\b[^>]*\bclass=["\'][^"\']*\b(?:entry-content|post-content)\b[^"\']*["\'][^>]*>#i', $html, $matches, PREG_OFFSET_CAPTURE ) ) {
				$html = substr( $html, $matches[0][1] + strlen( $matches[0][0] ) );
			}
		}

		$html = (string) preg_replace( '#<[^>]+\bid=["\'](?:comments|respond)["\'][^>]*>.*$#is', '', $html );
		$html = (string) preg_replace( '#<(?:div|section)\b[^>]*\bclass=["\'][^"\']*\b(?:sharedaddy|jp-relatedposts)\b[^"\']*["\'][^>]*>.*$#is', '', $html );
		$html = (string) preg_replace( '#<(?:div|section|ul|ol|p|span)\b[^>]*\bclass=["\'][^"\']*\b(?:post-navigation|posts-navigation|nav-links)\b[^"\']*["\'][^>]*>.*$#is', '', $html );

		return $html;
	}

	/**
	 * The HTML inside one element, given where its content starts: from
	 * `$start` up to that element's own closing tag, found by counting
	 * opening and closing tags of the same name so an element nested inside
	 * it doesn't end it early. HTML comments are skipped, so a tag written
	 * inside one isn't counted.
	 *
	 * When the closing tag never arrives (a page cut short, or broken
	 * markup), everything after `$start` is returned.
	 *
	 * @param string $html  HTML to read from.
	 * @param string $tag   The element's tag name, e.g. `div`.
	 * @param int    $start Offset just past the element's opening tag.
	 * @return string The element's inner HTML.
	 */
	private static function element_inner_html( string $html, string $tag, int $start ): string {
		$depth = 1;

		if ( preg_match_all( '#<!--.*?-->|<(/?)' . preg_quote( $tag, '#' ) . '\b[^>]*>#is', $html, $tags, PREG_SET_ORDER | PREG_OFFSET_CAPTURE, $start ) ) {
			foreach ( $tags as $found ) {
				if ( ! isset( $found[1] ) || $found[1][1] < 0 ) {
					continue; // An HTML comment.
				}

				$depth += '/' === $found[1][0] ? -1 : 1;

				if ( 0 === $depth ) {
					return substr( $html, $start, $found[0][1] - $start );
				}
			}
		}

		return substr( $html, $start );
	}

	/**
	 * Manual (pull-to-refresh) poll: independent of the cron schedule.
	 * Rate-limited to once per subscription per
	 * `daymark_subscription_manual_refresh_interval` (default 15 minutes) —
	 * within the window this makes no request at all and returns a
	 * distinguishable WP_Error rather than silently no-op'ing or polling
	 * anyway.
	 *
	 * Looks the subscription up by ID directly (not via get_active()), so a
	 * subscription already flagged dead (`status` => 'error') can still be
	 * manually retried; a successful poll flips it back to 'active'.
	 *
	 * @param int $subscription_id Subscription ID.
	 * @return true|WP_Error True once polled (and pruned) and
	 *                       `last_manual_refresh_at` is updated; WP_Error
	 *                       when the subscription does not exist, the window
	 *                       has not elapsed yet (code
	 *                       `daymark_subscription_refresh_too_recent`), or
	 *                       the underlying poll itself failed (the poll's own
	 *                       WP_Error, in which case `last_manual_refresh_at`
	 *                       is still updated — the attempt was made).
	 */
	public function manual_refresh( int $subscription_id ) {
		$subscriptions = Daymark_Plugin::instance()->subscriptions;
		$subscription  = $subscriptions->get( $subscription_id );

		if ( null === $subscription ) {
			return new WP_Error(
				'daymark_subscription_not_found',
				__( 'Followed site not found.', 'daymark' ),
				array( 'status' => 404 )
			);
		}

		$wait = $this->manual_refresh_wait( $subscription );

		if ( $wait > 0 ) {
			return new WP_Error(
				'daymark_subscription_refresh_too_recent',
				__( 'This site was refreshed recently. Please try again later.', 'daymark' ),
				array(
					'status'      => 429,
					'retry_after' => $wait,
				)
			);
		}

		$result = $this->poll_subscription( $subscription_id );
		$this->prune_subscription( $subscription_id );

		// Recorded regardless of poll success/failure: a manual refresh
		// "used up" its window the moment the request was made, independent
		// of the cron schedule and never resetting or interacting with it.
		$subscriptions->update( $subscription_id, array( 'last_manual_refresh_at' => current_time( 'mysql', true ) ) );

		return $result;
	}
	/**
	 * Seconds left before a subscription can be manually refreshed again,
	 * or 0 when it can be refreshed now.
	 *
	 * @param array<string, mixed> $subscription Subscription row.
	 * @return int
	 */
	private function manual_refresh_wait( array $subscription ): int {
		/**
		 * Filters how long a manual refresh treats a subscription as too
		 * recently refreshed to poll again, in seconds.
		 *
		 * @param int $seconds Manual refresh cooldown. Default 15 minutes.
		 */
		$interval = max( 1, (int) apply_filters( 'daymark_subscription_manual_refresh_interval', 15 * MINUTE_IN_SECONDS ) );

		$last_refresh = (string) ( $subscription['last_manual_refresh_at'] ?? '' );

		if ( '' === $last_refresh ) {
			return 0;
		}

		$last_ts = strtotime( $last_refresh . ' +00:00' );
		$elapsed = false !== $last_ts ? ( time() - $last_ts ) : $interval;

		return max( 0, $interval - $elapsed );
	}

	/**
	 * Manually refresh every active subscription, for the Timeline's
	 * pull-to-refresh and refresh button.
	 *
	 * One request in place of one per subscription, so the app spends one
	 * rate-limit charge per pull, not one per followed site. Sites are
	 * checked oldest-checked first. A site inside its manual-refresh
	 * cooldown is skipped and counted as `recent`. Once the time budget
	 * runs out, the remaining sites are counted as `queued` and handed to
	 * an immediate background poll (maybe_poll_now()), so a long list never
	 * times out the request.
	 *
	 * @since 0.20.0
	 *
	 * @return array{total: int, refreshed: int, failed: int, recent: int, queued: int}
	 */
	public function manual_refresh_all(): array {
		return $this->manual_refresh_many( Daymark_Plugin::instance()->subscriptions->get_active() );
	}

	/**
	 * Manually refresh the given subscriptions, oldest-checked first, with
	 * the same cooldown, time budget, and background hand-off as
	 * manual_refresh_all(). Used by it and by the settings screen's bulk
	 * Refresh.
	 *
	 * @since 0.20.0
	 *
	 * @param array<int, array<string, mixed>> $subscriptions Subscription rows.
	 * @return array{total: int, refreshed: int, failed: int, recent: int, queued: int}
	 */
	public function manual_refresh_many( array $subscriptions ): array {
		usort(
			$subscriptions,
			static function ( array $a, array $b ): int {
				return strcmp( (string) ( $a['last_checked_at'] ?? '' ), (string) ( $b['last_checked_at'] ?? '' ) );
			}
		);

		/**
		 * Filters how many seconds a refresh of every subscription spends
		 * polling before handing the rest to a background poll.
		 *
		 * @since 0.20.0
		 *
		 * @param int $seconds Time budget. Default 15. 0 hands every site
		 *                     to the background poll.
		 */
		$budget = max( 0, (int) apply_filters( 'daymark_subscription_refresh_all_time_budget', 15 ) );
		$start  = microtime( true );

		$result = array(
			'total'     => count( $subscriptions ),
			'refreshed' => 0,
			'failed'    => 0,
			'recent'    => 0,
			'queued'    => 0,
		);

		foreach ( $subscriptions as $subscription ) {
			$id = absint( $subscription['id'] ?? 0 );

			if ( $id <= 0 ) {
				continue;
			}

			if ( $this->manual_refresh_wait( $subscription ) > 0 ) {
				++$result['recent'];
				continue;
			}

			if ( microtime( true ) - $start >= $budget ) {
				++$result['queued'];
				continue;
			}

			$outcome = $this->manual_refresh( $id );

			if ( ! is_wp_error( $outcome ) ) {
				++$result['refreshed'];
			} elseif ( 'daymark_subscription_refresh_too_recent' === $outcome->get_error_code() ) {
				++$result['recent'];
			} else {
				++$result['failed'];
			}
		}

		if ( $result['queued'] > 0 ) {
			$this->maybe_poll_now();
		}

		return $result;
	}
}

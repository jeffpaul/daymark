<?php
/**
 * The one-time check a site passes before Explore's "Sites you might
 * follow" can show it on the word of the sites you follow (issue #623).
 *
 * Most links in posts go to video sites, code hosts, encyclopedias, news
 * sites and shops, and follow lists hold some of the same. Daymark keeps
 * no list of such places. A site that two friends vouch for is looked at
 * once, in the background, and is shown only when:
 *
 * 1. It has a feed that works: the one a friend's follow list gave, or one
 *    found on its front page the way "Find feeds" does. So Follow always
 *    works, and a place that can't be followed never appears.
 * 2. That feed reads like a person's site: its ten newest posts span at
 *    least three days, and they carry no more than three author names.
 *
 * The answer is kept. A site turned down is left alone for ninety days.
 *
 * @package Daymark
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Checks a candidate site once and keeps the answer.
 */
class Daymark_Suggested_Site_Check {

	/**
	 * Option: the kept answers, keyed by site ID (the `id` of
	 * Daymark_Site_Suggestions::address()). Each has `status` (ok or
	 * turned_down), `reason`, `feed_url`, `name` and `checked_at`.
	 */
	public const OPTION = 'daymark_suggested_site_checks';

	/**
	 * Option: the candidates waiting for their check, keyed by site ID.
	 */
	public const QUEUE_OPTION = 'daymark_suggested_site_check_queue';

	/**
	 * WP-Cron hook, scheduled only while candidates wait.
	 */
	public const CRON = 'daymark_suggested_site_check';

	/**
	 * How many of a feed's newest posts are looked at.
	 */
	public const SAMPLE = 10;

	/**
	 * The shortest time SAMPLE posts may span. Ten posts inside three days
	 * is a publication or a firehose, which would flood a calm Timeline.
	 */
	public const MIN_SPAN = 3 * DAY_IN_SECONDS;

	/**
	 * The most author names the sampled posts may carry.
	 */
	public const MAX_AUTHORS = 3;

	/**
	 * How long a site that was turned down is left alone.
	 */
	public const RECHECK_AFTER = 90 * DAY_IN_SECONDS;

	/**
	 * How many sites one cron run checks.
	 */
	public const PER_RUN = 3;

	/**
	 * How many answers are kept, newest first.
	 */
	private const MAX_KEPT = 500;

	/**
	 * Hook the cron run. Called from Daymark_Plugin::on_init().
	 *
	 * @return void
	 */
	public static function register(): void {
		add_action( self::CRON, array( __CLASS__, 'run' ) );
	}

	/**
	 * Clear the schedule. Called on deactivation.
	 *
	 * @return void
	 */
	public static function unschedule(): void {
		wp_clear_scheduled_hook( self::CRON );
	}

	/**
	 * Whether a feed's posts read like a person's site.
	 *
	 * @param array<int, array<string, mixed>> $items Posts as a source's normalize() gives them, in any order.
	 * @return string '' when it does; otherwise why not: no_posts, too_busy or many_authors.
	 */
	public static function judge( array $items ): string {
		if ( empty( $items ) ) {
			return 'no_posts';
		}

		$dated = array();

		foreach ( $items as $item ) {
			$published = is_array( $item ) ? (string) ( $item['published_at'] ?? '' ) : '';
			$time      = '' !== $published ? strtotime( $published . ' UTC' ) : false;

			if ( false !== $time && $time > 0 ) {
				$dated[] = array(
					'time'   => $time,
					'author' => (string) ( $item['author'] ?? '' ),
				);
			}
		}

		usort(
			$dated,
			static function ( array $a, array $b ): int {
				return $b['time'] <=> $a['time'];
			}
		);

		$sample = array_slice( $dated, 0, self::SAMPLE );

		// Fewer dated posts than the sample can't show a firehose: a new
		// site with four posts in a day is not one.
		if ( count( $sample ) >= self::SAMPLE && $sample[0]['time'] - $sample[ self::SAMPLE - 1 ]['time'] < self::MIN_SPAN ) {
			return 'too_busy';
		}

		// When no post has a date, the first SAMPLE as given stand in.
		$sampled = ! empty( $sample ) ? $sample : array_slice(
			array_map(
				static function ( $item ): array {
					return array( 'author' => is_array( $item ) ? (string) ( $item['author'] ?? '' ) : '' );
				},
				$items
			),
			0,
			self::SAMPLE
		);
		$authors = array();

		foreach ( $sampled as $post ) {
			$author = strtolower( trim( $post['author'] ) );

			if ( '' !== $author ) {
				$authors[ $author ] = true;
			}
		}

		return count( $authors ) > self::MAX_AUTHORS ? 'many_authors' : '';
	}

	/**
	 * Check one candidate now and keep the answer. Makes requests to the
	 * candidate's site, so it runs from WP-Cron or WP-CLI only.
	 *
	 * @param array<string, mixed> $candidate `id`, `url`, and optionally the `feed_url` and `name` a friend's follow list gave.
	 * @return array{status: string, reason: string, feed_url: string, name: string, checked_at: int}
	 */
	public static function check( array $candidate ): array {
		$site_id = (string) ( $candidate['id'] ?? '' );
		$url     = (string) ( $candidate['url'] ?? '' );
		$name    = sanitize_text_field( (string) ( $candidate['name'] ?? '' ) );
		$result  = array(
			'status'     => 'turned_down',
			'reason'     => 'no_feed',
			'feed_url'   => '',
			'name'       => $name,
			'checked_at' => time(),
		);

		// Someone else's site: whatever it sends back must not stop the run.
		try {
			$feed = self::read_feed( array( (string) ( $candidate['feed_url'] ?? '' ), $url ) );

			if ( null !== $feed ) {
				$reason = self::judge( $feed['items'] );

				$result['reason']   = $reason;
				$result['feed_url'] = $feed['feed_url'];

				if ( '' === $reason ) {
					$result['status'] = 'ok';

					if ( '' === $name ) {
						$result['name'] = self::site_title( $url );
					}
				}
			}
		} catch ( Throwable $e ) {
			$result['status']   = 'turned_down';
			$result['reason']   = 'no_feed';
			$result['feed_url'] = '';
		}

		if ( '' !== $site_id ) {
			$checks             = self::checks();
			$checks[ $site_id ] = $result;

			uasort(
				$checks,
				static function ( array $a, array $b ): int {
					return $b['checked_at'] <=> $a['checked_at'];
				}
			);

			update_option( self::OPTION, array_slice( $checks, 0, self::MAX_KEPT, true ), false );
		}

		/**
		 * Fires after a candidate for "Sites you might follow" was checked.
		 *
		 * @param string               $site_id The site's ID.
		 * @param array<string, mixed> $result  The kept answer.
		 */
		do_action( 'daymark_suggested_site_checked', $site_id, $result );

		return $result;
	}

	/**
	 * Where a site stands.
	 *
	 * @param string $site_id The site's ID.
	 * @return string ok, turned_down, or unknown (never checked, or turned down long enough ago to be looked at again).
	 */
	public static function status( string $site_id ): string {
		$check = self::get( $site_id );

		if ( null === $check ) {
			return 'unknown';
		}

		if ( 'ok' === $check['status'] ) {
			return 'ok';
		}

		return $check['checked_at'] <= time() - self::RECHECK_AFTER ? 'unknown' : 'turned_down';
	}

	/**
	 * The kept answer for a site.
	 *
	 * @param string $site_id The site's ID.
	 * @return array{status: string, reason: string, feed_url: string, name: string, checked_at: int}|null Null when it was never checked.
	 */
	public static function get( string $site_id ): ?array {
		$checks = self::checks();

		return $checks[ $site_id ] ?? null;
	}

	/**
	 * The feed the check found for the site at an address, so Follow a
	 * site can fall back to it. The address may be the site's front page
	 * or any page on it.
	 *
	 * @param string $url An address.
	 * @return string The feed address of a site that passed, or ''.
	 */
	public static function feed_for( string $url ): string {
		$address = Daymark_Site_Suggestions::address( $url );

		if ( null === $address ) {
			return '';
		}

		foreach ( array_unique( array( $address['id'], $address['host'] ) ) as $site_id ) {
			$check = self::get( $site_id );

			if ( null !== $check && 'ok' === $check['status'] && '' !== $check['feed_url'] ) {
				return $check['feed_url'];
			}
		}

		return '';
	}

	/**
	 * Add candidates that have no current answer to the queue, and
	 * schedule a run.
	 *
	 * @param array<int, array<string, mixed>> $candidates Each with `id`, `url`, `feed_url` and `name`.
	 * @return void
	 */
	public static function queue( array $candidates ): void {
		if ( ! Daymark_Link_Notes::enabled() ) {
			return;
		}

		$queue  = self::queued();
		$before = $queue;

		foreach ( $candidates as $candidate ) {
			$site_id = is_array( $candidate ) ? (string) ( $candidate['id'] ?? '' ) : '';

			if ( '' === $site_id || 'unknown' !== self::status( $site_id ) ) {
				continue;
			}

			$queue[ $site_id ] = array(
				'id'       => $site_id,
				'url'      => (string) ( $candidate['url'] ?? '' ),
				'feed_url' => (string) ( $candidate['feed_url'] ?? '' ),
				'name'     => (string) ( $candidate['name'] ?? '' ),
			);
		}

		if ( $queue !== $before ) {
			update_option( self::QUEUE_OPTION, $queue, false );
		}

		if ( ! empty( $queue ) && ! wp_next_scheduled( self::CRON ) ) {
			wp_schedule_single_event( time() + MINUTE_IN_SECONDS, self::CRON );
		}
	}

	/**
	 * One run: check up to a few queued candidates, and come back in five
	 * minutes while more wait.
	 *
	 * @param int $limit How many to check. PER_RUN from cron.
	 * @return int How many were checked.
	 */
	public static function run( $limit = self::PER_RUN ): int {
		if ( ! Daymark_Link_Notes::enabled() ) {
			return 0;
		}

		// WP-Cron passes no argument; anything else that isn't a count
		// means the default.
		$limit   = is_int( $limit ) && $limit > 0 ? $limit : self::PER_RUN;
		$queue   = self::queued();
		$checked = 0;

		foreach ( array_slice( $queue, 0, $limit, true ) as $site_id => $candidate ) {
			unset( $queue[ $site_id ] );

			// Take it off the queue first, so a site that kills the run
			// is not tried again on the next one.
			update_option( self::QUEUE_OPTION, $queue, false );

			if ( 'unknown' !== self::status( (string) $site_id ) ) {
				continue;
			}

			self::check( $candidate );
			++$checked;
		}

		if ( ! empty( $queue ) && ! wp_next_scheduled( self::CRON ) ) {
			wp_schedule_single_event( time() + 5 * MINUTE_IN_SECONDS, self::CRON );
		}

		return $checked;
	}

	/**
	 * Find a working feed at the first address that has one, and read it.
	 *
	 * Each address goes through Daymark_Subscriptions::discover_candidates(),
	 * the same lookup "Find feeds" uses, which refuses an unsafe address
	 * (Daymark_Subscription_Url_Guard) before anything is asked; the
	 * sources' own requests go through Daymark_Outbound_Guard.
	 *
	 * @param string[] $addresses A feed address a friend's list gave, then the site's own address.
	 * @return array{feed_url: string, items: array<int, array<string, mixed>>}|null Null when none of them leads to a feed that can be read.
	 */
	private static function read_feed( array $addresses ): ?array {
		$plugin = Daymark_Plugin::instance();

		foreach ( array_unique( array_filter( $addresses ) ) as $address ) {
			$candidates = $plugin->subscriptions->discover_candidates( $address );

			if ( is_wp_error( $candidates ) || empty( $candidates ) ) {
				continue;
			}

			$candidates = array_values( $candidates );
			$index      = Daymark_Subscriptions::most_optimal_candidate_index( $candidates );
			$chosen     = $candidates[ $index ] ?? null;
			$feed_url   = is_array( $chosen ) ? esc_url_raw( (string) ( $chosen['url'] ?? '' ), array( 'http', 'https' ) ) : '';
			$source     = is_array( $chosen ) ? $plugin->subscription_source_registry->get_source( sanitize_key( (string) ( $chosen['source_type'] ?? '' ) ) ) : null;

			if ( '' === $feed_url || ! $source instanceof Daymark_Subscription_Source ) {
				continue;
			}

			$raw_items = $source->fetch( $feed_url );

			if ( is_wp_error( $raw_items ) || ! is_array( $raw_items ) ) {
				continue;
			}

			$items = array();

			foreach ( $raw_items as $raw_item ) {
				if ( is_array( $raw_item ) ) {
					$items[] = $source->normalize( $raw_item );
				}
			}

			return array(
				'feed_url' => $feed_url,
				'items'    => $items,
			);
		}

		return null;
	}

	/**
	 * A site's own name, from its front page.
	 *
	 * @param string $url The site's address.
	 * @return string
	 */
	private static function site_title( string $url ): string {
		$source = Daymark_Plugin::instance()->subscription_source_registry->get_source( 'feed' );

		if ( ! $source instanceof Daymark_Subscription_Source_Feed || is_wp_error( Daymark_Subscription_Url_Guard::check( $url ) ) ) {
			return '';
		}

		return sanitize_text_field( $source->get_site_title( $url ) );
	}

	/**
	 * Every kept answer.
	 *
	 * @return array<string, array{status: string, reason: string, feed_url: string, name: string, checked_at: int}>
	 */
	private static function checks(): array {
		$stored = get_option( self::OPTION, array() );
		$checks = array();

		foreach ( is_array( $stored ) ? $stored : array() as $site_id => $check ) {
			if ( ! is_array( $check ) ) {
				continue;
			}

			$checks[ (string) $site_id ] = array(
				'status'     => 'ok' === ( $check['status'] ?? '' ) ? 'ok' : 'turned_down',
				'reason'     => (string) ( $check['reason'] ?? '' ),
				'feed_url'   => (string) ( $check['feed_url'] ?? '' ),
				'name'       => (string) ( $check['name'] ?? '' ),
				'checked_at' => (int) ( $check['checked_at'] ?? 0 ),
			);
		}

		return $checks;
	}

	/**
	 * The candidates waiting for their check.
	 *
	 * @return array<string, array<string, string>>
	 */
	private static function queued(): array {
		$stored = get_option( self::QUEUE_OPTION, array() );

		return is_array( $stored ) ? array_filter( $stored, 'is_array' ) : array();
	}
}

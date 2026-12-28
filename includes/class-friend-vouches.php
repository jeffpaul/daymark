<?php
/**
 * Which sites the sites you follow vouch for (issue #623).
 *
 * A followed site ("a friend") vouches for another site by following it
 * (its published follow list, Daymark_Friend_Follow_Lists) or by linking
 * to it in a post from the last year (Daymark_Link_Notes). A site is
 * suggested on Explore's "Sites you might follow" only when at least two
 * different friends vouch for it, in any mix of the two, and it passed
 * its one-time check (Daymark_Suggested_Site_Check).
 *
 * The counting happens in the background and ends in one option, the
 * summary. Daymark_Site_Suggestions reads only that, so opening Explore
 * stays a local read.
 *
 * @package Daymark
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Counts friends per site and keeps the summary.
 */
class Daymark_Friend_Vouches {

	/**
	 * Option: the summary, the sites that can be suggested now.
	 */
	public const OPTION = 'daymark_friend_vouches';

	/**
	 * WP-Cron hook for a rebuild of the summary.
	 */
	public const CRON = 'daymark_friend_vouches_rebuild';

	/**
	 * The bar: how many different friends must vouch for a site. The
	 * `daymark_site_suggestions_min_friends` filter can raise it, never
	 * lower it: one friend's word is never enough.
	 */
	public const MIN_FRIENDS = 2;

	/**
	 * How long a link counts, from the day its post was published.
	 */
	public const LINK_WINDOW = YEAR_IN_SECONDS;

	/**
	 * Hook the rebuild. Called from Daymark_Plugin::on_init(), after
	 * Daymark_Friend_Follow_Lists::register(), so an unfollowed friend's
	 * list is forgotten before the summary is rebuilt.
	 *
	 * @return void
	 */
	public static function register(): void {
		add_action( self::CRON, array( __CLASS__, 'rebuild' ) );
		add_action( 'daymark_link_notes_changed', array( __CLASS__, 'mark_dirty' ) );
		add_action( 'daymark_friend_follow_lists_changed', array( __CLASS__, 'mark_dirty' ) );
		add_action( 'daymark_suggested_site_checked', array( __CLASS__, 'mark_dirty' ) );
		add_action( 'daymark_subscription_created', array( __CLASS__, 'on_follow' ), 20 );
		add_action( 'daymark_subscription_deleted', array( __CLASS__, 'on_unfollow' ), 20 );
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
	 * Whether sites are suggested on the word of the sites you follow.
	 * One filter, `daymark_site_suggestions_from_friends`, turns all of it
	 * off: no notes, no requests, no rows.
	 *
	 * @return bool
	 */
	public static function enabled(): bool {
		return Daymark_Link_Notes::enabled();
	}

	/**
	 * The bar in force.
	 *
	 * @return int Two or more.
	 */
	public static function min_friends(): int {
		/**
		 * Filters how many different followed sites must follow or link to
		 * a site before it is suggested. Values under two are ignored.
		 *
		 * @param int $min_friends The bar. Default 2.
		 */
		return max( self::MIN_FRIENDS, (int) apply_filters( 'daymark_site_suggestions_min_friends', self::MIN_FRIENDS ) );
	}

	/**
	 * Every site at the bar, whether or not it was checked yet, newest
	 * first. A local read.
	 *
	 * @return array<int, array{id: string, url: string, name: string, feed_url: string, latest: int, follows: string[], links: string[]}> `follows` and `links` are friends' names, sorted; a friend who both follows and links is in `follows` only.
	 */
	public static function candidates(): array {
		$tally = self::tally();
		$min   = self::min_friends();

		return array_values(
			array_filter(
				$tally['sites'],
				static function ( array $site ) use ( $min ): bool {
					return count( $site['follows'] ) + count( $site['links'] ) >= $min;
				}
			)
		);
	}

	/**
	 * Write the summary: the candidates that passed their check. The ones
	 * with no answer yet are queued for it. A local read and write.
	 *
	 * @return void
	 */
	public static function rebuild(): void {
		if ( ! self::enabled() ) {
			delete_option( self::OPTION );

			return;
		}

		$shown   = array();
		$waiting = array();

		foreach ( self::candidates() as $site ) {
			$status = Daymark_Suggested_Site_Check::status( $site['id'] );

			if ( 'unknown' === $status ) {
				$waiting[] = $site;
			} elseif ( 'ok' === $status ) {
				$shown[] = self::with_check( $site );
			}
		}

		update_option( self::OPTION, $shown, false );
		Daymark_Suggested_Site_Check::queue( $waiting );
	}

	/**
	 * The sites that can be suggested now.
	 *
	 * @return array<int, array{id: string, url: string, name: string, feed_url: string, latest: int, follows: string[], links: string[]}>
	 */
	public static function suggestions(): array {
		if ( ! self::enabled() ) {
			return array();
		}

		$stored = get_option( self::OPTION, array() );
		$sites  = array();

		foreach ( is_array( $stored ) ? $stored : array() as $site ) {
			if ( ! is_array( $site ) || '' === (string) ( $site['id'] ?? '' ) ) {
				continue;
			}

			$sites[] = array(
				'id'       => (string) $site['id'],
				'url'      => (string) ( $site['url'] ?? '' ),
				'name'     => (string) ( $site['name'] ?? '' ),
				'feed_url' => (string) ( $site['feed_url'] ?? '' ),
				'latest'   => (int) ( $site['latest'] ?? 0 ),
				'follows'  => array_values( array_map( 'strval', is_array( $site['follows'] ?? null ) ? $site['follows'] : array() ) ),
				'links'    => array_values( array_map( 'strval', is_array( $site['links'] ?? null ) ? $site['links'] : array() ) ),
			);
		}

		return $sites;
	}

	/**
	 * Ask for a rebuild in a minute, once, however many changes come in.
	 *
	 * @return void
	 */
	public static function mark_dirty(): void {
		if ( self::enabled() && ! wp_next_scheduled( self::CRON ) ) {
			wp_schedule_single_event( time() + MINUTE_IN_SECONDS, self::CRON );
		}
	}

	/**
	 * A site was followed: take it out of the summary now. Nothing else
	 * can change at that moment (a new friend has no posts or list yet),
	 * so the full count waits for the next rebuild; that keeps a large
	 * import from counting everything once per site.
	 *
	 * @return void
	 */
	public static function on_follow(): void {
		$stored = self::suggestions();
		$feeds  = self::followed_feeds();
		$kept   = array_values(
			array_filter(
				$stored,
				static function ( array $site ) use ( $feeds ): bool {
					return ! self::is_followed( $site, $feeds );
				}
			)
		);

		if ( count( $kept ) !== count( $stored ) ) {
			update_option( self::OPTION, $kept, false );
		}

		self::mark_dirty();
	}

	/**
	 * A site was unfollowed: its word no longer counts, so the summary is
	 * rebuilt at once.
	 *
	 * @return void
	 */
	public static function on_unfollow(): void {
		self::rebuild();
	}

	/**
	 * Where things stand, as plain text for `wp eval`: one line per site
	 * at the bar with who vouches for it and whether it is shown. Not
	 * translated: it is a maintainer's tool, never shown in the app.
	 *
	 * @return string
	 */
	public static function report(): string {
		$tally  = self::tally();
		$min    = self::min_friends();
		$lines  = array();
		$counts = array(
			'shown'   => 0,
			'waiting' => 0,
			'turned'  => 0,
			'short'   => 0,
		);

		foreach ( $tally['sites'] as $site ) {
			$friends = count( $site['follows'] ) + count( $site['links'] );

			if ( $friends < $min ) {
				$counts['short'] += $min - 1 === $friends ? 1 : 0;

				continue;
			}

			$status = Daymark_Suggested_Site_Check::status( $site['id'] );
			$check  = Daymark_Suggested_Site_Check::get( $site['id'] );
			$site   = self::with_check( $site );

			if ( 'ok' === $status ) {
				$state = 'shown';
				++$counts['shown'];
			} elseif ( 'turned_down' === $status ) {
				$state = 'turned down: ' . ( $check['reason'] ?? '' );
				++$counts['turned'];
			} else {
				$state = 'waiting for its check';
				++$counts['waiting'];
			}

			$who = array();

			if ( ! empty( $site['follows'] ) ) {
				$who[] = 'Followed by ' . implode( ', ', $site['follows'] );
			}

			if ( ! empty( $site['links'] ) ) {
				$who[] = 'Linked by ' . implode( ', ', $site['links'] );
			}

			$lines[] = implode( ' | ', array_filter( array( $site['id'], $site['name'], implode( '; ', $who ), $state ) ) );
		}

		$head = array(
			sprintf( 'Friends: %d (%d with a published follow list). Followed posts from the last year with links noted: %d.', $tally['friends'], $tally['friends_with_lists'], $tally['posts_with_links'] ),
			sprintf(
				'Sites at the bar of %d friends: %d (%d shown, %d waiting for its check, %d turned down). Sites one friend short: %d.',
				$min,
				count( $lines ),
				$counts['shown'],
				$counts['waiting'],
				$counts['turned'],
				$counts['short']
			),
			'',
		);

		return implode( "\n", array_merge( $head, $lines ) ) . "\n";
	}

	/**
	 * Do in one go what the background does over days: read every
	 * friend's follow list, finish the catch-up of saved posts, and check
	 * every candidate. It makes many requests, so it runs from WP-CLI
	 * only (`wp eval 'Daymark_Friend_Vouches::run_all_now();'`), for a
	 * trial or to see the result without waiting.
	 *
	 * @return void
	 */
	public static function run_all_now(): void {
		if ( ! ( defined( 'WP_CLI' ) && WP_CLI ) ) {
			return;
		}

		self::run_everything();
	}

	/**
	 * The work of run_all_now().
	 *
	 * @return void
	 */
	private static function run_everything(): void {
		if ( ! self::enabled() ) {
			return;
		}

		foreach ( Daymark_Plugin::instance()->subscriptions->get_active() as $subscription ) {
			Daymark_Friend_Follow_Lists::refresh( (int) ( $subscription['id'] ?? 0 ) );
		}

		// Each run reads a batch and notes it, so this ends; the count is
		// a stop for a site that somehow never does.
		$runs = 0;

		while ( $runs < 2000 && Daymark_Link_Notes::catch_up() > 0 ) {
			++$runs;
		}

		self::rebuild();

		$runs = 0;

		while ( $runs < 100 && Daymark_Suggested_Site_Check::run( PHP_INT_MAX ) > 0 ) {
			++$runs;
		}

		self::rebuild();
	}

	/**
	 * Count the friends behind every site any of them vouches for.
	 *
	 * @return array{friends: int, friends_with_lists: int, posts_with_links: int, sites: array<int, array{id: string, url: string, name: string, feed_url: string, latest: int, follows: string[], links: string[]}>} `sites` holds every site with at least one friend, your own and the ones you follow left out, newest first.
	 */
	private static function tally(): array {
		$tally = array(
			'friends'            => 0,
			'friends_with_lists' => 0,
			'posts_with_links'   => 0,
			'sites'              => array(),
		);

		if ( ! self::enabled() ) {
			return $tally;
		}

		// A friend is one host: someone's blog feed and notes feed, both
		// followed, speak with one voice.
		$friend_of = array();
		$names     = array();

		$active = Daymark_Plugin::instance()->subscriptions->get_active();

		// The follow made first names the friend.
		usort(
			$active,
			static function ( array $a, array $b ): int {
				return (int) ( $a['id'] ?? 0 ) <=> (int) ( $b['id'] ?? 0 );
			}
		);

		foreach ( $active as $subscription ) {
			$friend = Daymark_Link_Notes::host( (string) ( $subscription['site_url'] ?? '' ) );

			if ( '' === $friend ) {
				continue;
			}

			$friend_of[ (int) ( $subscription['id'] ?? 0 ) ] = $friend;

			if ( ! isset( $names[ $friend ] ) ) {
				$names[ $friend ] = Daymark_Blogroll::label( $subscription );
			}
		}

		$tally['friends'] = count( $names );

		if ( count( $names ) < self::MIN_FRIENDS ) {
			return $tally;
		}

		$sites      = array();
		$with_lists = array();

		foreach ( Daymark_Friend_Follow_Lists::all() as $subscription_id => $list ) {
			$friend = $friend_of[ $subscription_id ] ?? '';

			if ( '' === $friend ) {
				continue;
			}

			foreach ( $list['entries'] as $entry ) {
				// With no site address the feed's own address stands in,
				// never its host alone: many people's feeds share one.
				$address = Daymark_Site_Suggestions::address( '' !== $entry['site_url'] ? $entry['site_url'] : $entry['feed_url'] );

				if ( null === $address || $address['host'] === $friend ) {
					continue;
				}

				$with_lists[ $friend ] = true;

				$site = $sites[ $address['id'] ] ?? self::blank( $address );

				$site['follows'][ $friend ] = true;
				$site['latest']             = max( $site['latest'], $entry['first_seen'] );

				if ( '' === $site['name'] ) {
					$site['name'] = $entry['name'];
				}

				if ( '' === $site['feed_url'] ) {
					$site['feed_url'] = $entry['feed_url'];
				}

				$sites[ $address['id'] ] = $site;
			}
		}

		$tally['friends_with_lists'] = count( $with_lists );

		foreach ( self::link_notes() as $note ) {
			$friend = $friend_of[ $note['subscription_id'] ] ?? '';

			if ( '' === $friend ) {
				continue;
			}

			++$tally['posts_with_links'];

			foreach ( $note['hosts'] as $host ) {
				$address = $host === $friend ? null : Daymark_Site_Suggestions::address( 'https://' . $host . '/' );

				if ( null === $address ) {
					continue;
				}

				$site = $sites[ $address['id'] ] ?? self::blank( $address );

				$site['links'][ $friend ] = true;
				$site['latest']           = max( $site['latest'], $note['time'] );

				$sites[ $address['id'] ] = $site;
			}
		}

		$own   = Daymark_Site_Suggestions::address( home_url( '/' ) );
		$feeds = self::followed_feeds();
		$found = array();

		foreach ( self::merged( $sites ) as $site ) {
			if ( ( null !== $own && $own['host'] === $site['host'] ) || self::is_followed( $site, $feeds ) ) {
				continue;
			}

			$follows = array_intersect_key( $names, $site['follows'] );
			$links   = array_diff_key( array_intersect_key( $names, $site['links'] ), $site['follows'] );

			sort( $follows, SORT_STRING | SORT_FLAG_CASE );
			sort( $links, SORT_STRING | SORT_FLAG_CASE );

			$found[] = array(
				'id'       => $site['id'],
				'url'      => $site['url'],
				'name'     => $site['name'],
				'feed_url' => $site['feed_url'],
				'latest'   => min( $site['latest'], time() ),
				'follows'  => $follows,
				'links'    => $links,
			);
		}

		// Newest first. The address settles a tie, so the order never
		// shuffles between two rebuilds.
		usort(
			$found,
			static function ( array $a, array $b ): int {
				return array( $b['latest'], $a['id'] ) <=> array( $a['latest'], $b['id'] );
			}
		);

		$tally['sites'] = $found;

		return $tally;
	}

	/**
	 * Treat two addresses of one site as one. Links name a whole host,
	 * and a follow list may name a page on it (`example.com/blog`), or two
	 * lists may name a page and the page above it. When exactly one
	 * listed address sits under another, the two are one site, kept under
	 * the deeper address. When several people's addresses sit under it (a
	 * shared host), a vote for the host says nothing about which of them
	 * was meant, so it is added to none of them.
	 *
	 * @param array<string, array<string, mixed>> $sites Sites keyed by ID.
	 * @return array<string, array<string, mixed>>
	 */
	private static function merged( array $sites ): array {
		$by_host = array();

		foreach ( $sites as $id => $site ) {
			$by_host[ $site['host'] ][] = (string) $id;
		}

		foreach ( $by_host as $ids ) {
			if ( count( $ids ) < 2 ) {
				continue;
			}

			$under = array();

			foreach ( $ids as $above ) {
				$under[ $above ] = array();

				foreach ( $ids as $below ) {
					if ( $above !== $below && ( '' === $sites[ $above ]['path'] || 0 === strpos( $sites[ $below ]['path'], $sites[ $above ]['path'] . '/' ) ) ) {
						$under[ $above ][] = $below;
					}
				}
			}

			foreach ( $under as $above => $below ) {
				// The deepest addresses under this one.
				$deepest = array_values(
					array_filter(
						$below,
						static function ( string $id ) use ( $under ): bool {
							return empty( $under[ $id ] );
						}
					)
				);

				if ( 1 !== count( $deepest ) ) {
					continue;
				}

				$into = $deepest[0];

				$sites[ $into ]['follows'] += $sites[ $above ]['follows'];
				$sites[ $into ]['links']   += $sites[ $above ]['links'];
				$sites[ $into ]['latest']   = max( $sites[ $into ]['latest'], $sites[ $above ]['latest'] );

				foreach ( array( 'name', 'feed_url' ) as $field ) {
					if ( '' === $sites[ $into ][ $field ] ) {
						$sites[ $into ][ $field ] = $sites[ $above ][ $field ];
					}
				}

				unset( $sites[ $above ] );
			}
		}

		return $sites;
	}

	/**
	 * The link notes of followed posts published inside the window, in
	 * one read.
	 *
	 * @return array<int, array{subscription_id: int, time: int, hosts: string[]}>
	 */
	private static function link_notes(): array {
		global $wpdb;

		// A post with no date of its own counts from the day it arrived.
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- One read across a year of followed posts, on cron or on an unfollow; WP_Query would load every post.
		$rows = $wpdb->get_results(
			$wpdb->prepare(
				"SELECT sub.meta_value AS subscription_id,
					COALESCE( NULLIF( pub.meta_value, '' ), p.post_date_gmt ) AS published,
					links.meta_value AS sites
				FROM {$wpdb->posts} p
				INNER JOIN {$wpdb->postmeta} sub ON sub.post_id = p.ID AND sub.meta_key = 'subscription_id'
				INNER JOIN {$wpdb->postmeta} links ON links.post_id = p.ID AND links.meta_key = %s
				LEFT JOIN {$wpdb->postmeta} pub ON pub.post_id = p.ID AND pub.meta_key = 'published_at'
				WHERE p.post_type = %s AND p.post_status = 'publish'
					AND links.meta_value NOT IN ( '', '[]' )
					AND COALESCE( NULLIF( pub.meta_value, '' ), p.post_date_gmt ) >= %s",
				Daymark_Link_Notes::META,
				Daymark_Subscription_Post_Type::POST_TYPE,
				gmdate( 'Y-m-d H:i:s', time() - self::LINK_WINDOW )
			),
			ARRAY_A
		);

		$notes = array();

		foreach ( is_array( $rows ) ? $rows : array() as $row ) {
			$hosts = json_decode( (string) ( $row['sites'] ?? '' ), true );
			$time  = strtotime( (string) ( $row['published'] ?? '' ) . ' UTC' );

			if ( ! is_array( $hosts ) || false === $time ) {
				continue;
			}

			$notes[] = array(
				'subscription_id' => absint( $row['subscription_id'] ?? 0 ),
				'time'            => $time,
				'hosts'           => array_values( array_unique( array_filter( array_map( 'strval', $hosts ) ) ) ),
			);
		}

		return $notes;
	}

	/**
	 * A site with no friends counted yet.
	 *
	 * @param array{id: string, host: string, path: string, url: string, shown: string} $address Daymark_Site_Suggestions::address() result.
	 * @return array<string, mixed>
	 */
	private static function blank( array $address ): array {
		return array(
			'id'       => $address['id'],
			'host'     => $address['host'],
			'path'     => $address['path'],
			'url'      => $address['url'],
			'name'     => '',
			'feed_url' => '',
			'latest'   => 0,
			'follows'  => array(),
			'links'    => array(),
		);
	}

	/**
	 * A candidate with the name and feed its check found, where the
	 * friends' lists gave none (a site known only from links has neither).
	 *
	 * @param array<string, mixed> $site A candidate.
	 * @return array<string, mixed>
	 */
	private static function with_check( array $site ): array {
		$check = Daymark_Suggested_Site_Check::get( (string) $site['id'] );

		foreach ( array( 'name', 'feed_url' ) as $field ) {
			if ( '' === $site[ $field ] && null !== $check ) {
				$site[ $field ] = $check[ $field ];
			}
		}

		return $site;
	}

	/**
	 * The feed addresses of every site this one follows, active or not,
	 * as IDs. A friend's list may name a followed site by its feed alone,
	 * on a host of its own.
	 *
	 * @return array<string, true>
	 */
	private static function followed_feeds(): array {
		$feeds = array();

		foreach ( Daymark_Plugin::instance()->subscriptions->get_all() as $subscription ) {
			$address = Daymark_Site_Suggestions::address( (string) ( $subscription['feed_url'] ?? '' ) );

			if ( null !== $address ) {
				$feeds[ $address['id'] ] = true;
			}
		}

		return $feeds;
	}

	/**
	 * Whether a site is followed already, by its address or by its feed.
	 *
	 * @param array<string, mixed> $site  A site with `url` and `feed_url`.
	 * @param array<string, true>  $feeds followed_feeds() result.
	 * @return bool
	 */
	private static function is_followed( array $site, array $feeds ): bool {
		$address = Daymark_Site_Suggestions::address( (string) ( $site['url'] ?? '' ) );
		$feed    = Daymark_Site_Suggestions::address( (string) ( $site['feed_url'] ?? '' ) );

		if ( null !== $address && ( isset( $feeds[ $address['id'] ] ) || Daymark_Site_Suggestions::is_followed_address( $address ) ) ) {
			return true;
		}

		return null !== $feed && isset( $feeds[ $feed['id'] ] );
	}
}

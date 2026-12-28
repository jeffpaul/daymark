<?php
/**
 * The follow lists that followed sites publish (issue #623).
 *
 * Some sites publish the list of sites they follow, as an OPML file their
 * home page points at with `<link rel="blogroll">`. Daymark does when its
 * own public blogroll is on (Daymark_Blogroll), and other tools use the
 * same link. Explore's "Sites you might follow" suggests a site when two
 * or more of the sites you follow also follow it, so each followed site's
 * list is read here, about once a week, a few sites per cron run, and
 * kept. Only the lists of sites you follow are ever read.
 *
 * Daymark_Friend_Vouches does the counting.
 *
 * @package Daymark
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Finds, reads and keeps each followed site's published follow list.
 */
class Daymark_Friend_Follow_Lists {

	/**
	 * Option: the lists, keyed by the followed site's subscription ID. Each
	 * has `checked_at` (when it was last looked for) and `entries`: `name`,
	 * `site_url`, `feed_url` and `first_seen` (when this entry first
	 * appeared in that list).
	 */
	public const OPTION = 'daymark_friend_follow_lists';

	/**
	 * WP-Cron hook, hourly.
	 */
	public const CRON = 'daymark_friend_follow_lists';

	/**
	 * How many followed sites one run looks at.
	 */
	public const PER_RUN = 5;

	/**
	 * How long before a followed site's list is looked for again.
	 */
	public const RECHECK_AFTER = WEEK_IN_SECONDS;

	/**
	 * The largest list file read. Daymark_Subscription_Html_Cache::fetch()
	 * applies the same limit and refuses a file that reaches it.
	 */
	public const MAX_BYTES = MB_IN_BYTES;

	/**
	 * The most entries kept from one site's list.
	 */
	public const MAX_ENTRIES = 500;

	/**
	 * Hook the weekly check and the clean-up on unfollow. Called from
	 * Daymark_Plugin::on_init().
	 *
	 * @return void
	 */
	public static function register(): void {
		add_action( self::CRON, array( __CLASS__, 'run' ) );
		add_action( 'init', array( __CLASS__, 'schedule' ), 30 );
		add_action( 'daymark_subscription_deleted', array( __CLASS__, 'forget' ) );
	}

	/**
	 * Keep the hourly run scheduled while the feature is on.
	 *
	 * @return void
	 */
	public static function schedule(): void {
		if ( ! Daymark_Link_Notes::enabled() ) {
			self::unschedule();

			return;
		}

		if ( ! wp_next_scheduled( self::CRON ) ) {
			wp_schedule_event( time() + 5 * MINUTE_IN_SECONDS, 'hourly', self::CRON );
		}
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
	 * Every kept list, keyed by subscription ID.
	 *
	 * @return array<int, array{checked_at: int, entries: array<int, array{name: string, site_url: string, feed_url: string, first_seen: int}>}>
	 */
	public static function all(): array {
		$stored = get_option( self::OPTION, array() );
		$lists  = array();

		foreach ( is_array( $stored ) ? $stored : array() as $id => $list ) {
			if ( ! is_array( $list ) ) {
				continue;
			}

			$entries = array();

			foreach ( is_array( $list['entries'] ?? null ) ? $list['entries'] : array() as $entry ) {
				if ( ! is_array( $entry ) ) {
					continue;
				}

				$entries[] = array(
					'name'       => (string) ( $entry['name'] ?? '' ),
					'site_url'   => (string) ( $entry['site_url'] ?? '' ),
					'feed_url'   => (string) ( $entry['feed_url'] ?? '' ),
					'first_seen' => (int) ( $entry['first_seen'] ?? 0 ),
				);
			}

			$lists[ (int) $id ] = array(
				'checked_at' => (int) ( $list['checked_at'] ?? 0 ),
				'entries'    => $entries,
			);
		}

		return $lists;
	}

	/**
	 * One cron run: look for the list of up to PER_RUN followed sites that
	 * were never checked or were last checked over a week ago, the longest
	 * unchecked first.
	 *
	 * @return int How many followed sites were checked.
	 */
	public static function run(): int {
		if ( ! Daymark_Link_Notes::enabled() ) {
			return 0;
		}

		$lists = self::all();
		$due   = array();

		foreach ( Daymark_Plugin::instance()->subscriptions->get_active() as $subscription ) {
			$id      = (int) ( $subscription['id'] ?? 0 );
			$checked = (int) ( $lists[ $id ]['checked_at'] ?? 0 );

			if ( $id > 0 && $checked <= time() - self::RECHECK_AFTER ) {
				$due[ $id ] = $checked;
			}
		}

		asort( $due );

		$checked = 0;

		foreach ( array_slice( array_keys( $due ), 0, self::PER_RUN ) as $id ) {
			// One site's broken page must not stop the others.
			try {
				self::refresh( (int) $id );
			} catch ( Throwable $e ) {
				self::save( (int) $id, null );
			}

			++$checked;
		}

		return $checked;
	}

	/**
	 * Look for one followed site's published follow list and keep it.
	 *
	 * A site with no list is recorded as checked, with no entries. When
	 * the page or the list can't be read, the list from the last good read
	 * stays and only the check time moves, so a site that is down is not
	 * asked again until next week.
	 *
	 * @param int $subscription_id The followed site.
	 * @return true|WP_Error
	 */
	public static function refresh( int $subscription_id ) {
		$subscription = Daymark_Plugin::instance()->subscriptions->get( $subscription_id );
		$site_url     = esc_url_raw( (string) ( $subscription['site_url'] ?? '' ), array( 'http', 'https' ) );

		if ( null === $subscription || '' === $site_url ) {
			return new WP_Error( 'daymark_follow_list_no_site', __( 'This followed site has no address to look at.', 'daymark' ) );
		}

		$page = self::fetch( $site_url );

		if ( is_wp_error( $page ) ) {
			self::save( $subscription_id, null );

			return $page;
		}

		$list_url = self::list_url( $page, $site_url );

		if ( '' === $list_url ) {
			self::save( $subscription_id, array() );

			return true;
		}

		$file = self::fetch( $list_url );

		if ( is_wp_error( $file ) ) {
			self::save( $subscription_id, null );

			return $file;
		}

		$entries = self::parse( $file );

		if ( empty( $entries ) && ! self::is_opml( $file ) ) {
			self::save( $subscription_id, null );

			return new WP_Error( 'daymark_follow_list_unreadable', __( 'This site\'s follow list could not be read.', 'daymark' ) );
		}

		self::save( $subscription_id, $entries );

		return true;
	}

	/**
	 * Read a follow list (an OPML file) into its entries.
	 *
	 * Groups are flattened, since an entry counts the same in any group. A
	 * row with neither a site address nor a feed address is a heading and
	 * is skipped. Anything that isn't OPML gives no entries.
	 *
	 * @param string $xml The file's contents.
	 * @return array<int, array{name: string, site_url: string, feed_url: string}> Up to MAX_ENTRIES.
	 */
	public static function parse( string $xml ): array {
		$dom = self::load( $xml );

		if ( null === $dom ) {
			return array();
		}

		$entries = array();

		foreach ( $dom->getElementsByTagName( 'outline' ) as $node ) {
			if ( count( $entries ) >= self::MAX_ENTRIES ) {
				break;
			}

			$feed_url = esc_url_raw( trim( $node->getAttribute( 'xmlUrl' ) ), array( 'http', 'https' ) );
			$site_url = esc_url_raw( trim( $node->getAttribute( 'htmlUrl' ) ), array( 'http', 'https' ) );

			if ( '' === $feed_url && '' === $site_url ) {
				continue;
			}

			$text = trim( $node->getAttribute( 'text' ) );

			$entries[] = array(
				'name'     => sanitize_text_field( '' !== $text ? $text : $node->getAttribute( 'title' ) ),
				'site_url' => $site_url,
				'feed_url' => $feed_url,
			);
		}

		return $entries;
	}

	/**
	 * Drop a followed site's list. Hooked to `daymark_subscription_deleted`.
	 *
	 * @param int $subscription_id The site that was unfollowed.
	 * @return void
	 */
	public static function forget( $subscription_id ): void {
		$lists = self::all();
		$id    = (int) $subscription_id;

		if ( ! isset( $lists[ $id ] ) ) {
			return;
		}

		$had_entries = ! empty( $lists[ $id ]['entries'] );

		unset( $lists[ $id ] );
		update_option( self::OPTION, $lists, false );

		if ( $had_entries ) {
			/** This action is documented in includes/class-friend-follow-lists.php */
			do_action( 'daymark_friend_follow_lists_changed' );
		}
	}

	/**
	 * Record a check of one followed site's list.
	 *
	 * @param int                                                                      $subscription_id The followed site.
	 * @param array<int, array{name: string, site_url: string, feed_url: string}>|null $entries         What the list holds now, or null to keep the entries from the last good read.
	 * @return void
	 */
	private static function save( int $subscription_id, ?array $entries ): void {
		$lists  = self::all();
		$before = $lists[ $subscription_id ]['entries'] ?? array();
		$kept   = $before;

		if ( null !== $entries ) {
			$seen = array();

			foreach ( $before as $entry ) {
				$seen[ self::entry_key( $entry ) ] = (int) $entry['first_seen'];
			}

			$kept = array();

			foreach ( $entries as $entry ) {
				$entry['first_seen'] = $seen[ self::entry_key( $entry ) ] ?? time();
				$kept[]              = $entry;
			}
		}

		$lists[ $subscription_id ] = array(
			'checked_at' => time(),
			'entries'    => $kept,
		);

		update_option( self::OPTION, $lists, false );

		if ( $kept !== $before ) {
			/**
			 * Fires when a followed site's kept follow list changed: an
			 * entry came, went or was renamed, or the list was dropped.
			 */
			do_action( 'daymark_friend_follow_lists_changed' );
		}
	}

	/**
	 * What makes two entries the same entry across two reads of a list:
	 * the feed address, or the site address when the list gives no feed.
	 *
	 * @param array<string, mixed> $entry An entry.
	 * @return string
	 */
	private static function entry_key( array $entry ): string {
		$feed = (string) ( $entry['feed_url'] ?? '' );

		return strtolower( untrailingslashit( '' !== $feed ? $feed : (string) ( $entry['site_url'] ?? '' ) ) );
	}

	/**
	 * Fetch a page or a list file, after checking the address is safe to
	 * ask. Daymark_Subscription_Html_Cache::fetch() goes through
	 * Daymark_Outbound_Guard and refuses a body at its size limit.
	 *
	 * @param string $url The address.
	 * @return string|WP_Error The body.
	 */
	private static function fetch( string $url ) {
		$safe = Daymark_Subscription_Url_Guard::check( $url );

		if ( is_wp_error( $safe ) ) {
			return $safe;
		}

		return Daymark_Subscription_Html_Cache::fetch( $url );
	}

	/**
	 * The address of the follow list a page points at, or ''.
	 *
	 * @param string $html     The page.
	 * @param string $page_url The page's own address, to resolve a relative link against.
	 * @return string
	 */
	private static function list_url( string $html, string $page_url ): string {
		foreach ( Daymark_Subscription_Link_Tags::read( $html ) as $link ) {
			$rel  = preg_split( '/\s+/', strtolower( trim( (string) ( $link['rel'] ?? '' ) ) ) );
			$href = trim( (string) ( $link['href'] ?? '' ) );

			if ( '' === $href || ! is_array( $rel ) || ! in_array( 'blogroll', $rel, true ) ) {
				continue;
			}

			$url = esc_url_raw( WP_Http::make_absolute_url( $href, $page_url ), array( 'http', 'https' ) );

			if ( '' !== $url ) {
				return $url;
			}
		}

		return '';
	}

	/**
	 * Whether a file is an OPML document at all, so an empty list can be
	 * told from an error page.
	 *
	 * @param string $xml The file's contents.
	 * @return bool
	 */
	private static function is_opml( string $xml ): bool {
		return null !== self::load( $xml );
	}

	/**
	 * Load an OPML document. No network access and no entity substitution,
	 * the same as Daymark_Subscription_OPML::import().
	 *
	 * @param string $xml The file's contents.
	 * @return DOMDocument|null Null when it isn't OPML.
	 */
	private static function load( string $xml ): ?DOMDocument {
		if ( '' === trim( $xml ) || ! class_exists( 'DOMDocument' ) ) {
			return null;
		}

		$previous = libxml_use_internal_errors( true );
		libxml_clear_errors();

		$dom    = new DOMDocument();
		$loaded = $dom->loadXML( $xml, LIBXML_NONET | LIBXML_NOBLANKS );

		libxml_clear_errors();
		libxml_use_internal_errors( $previous );

		// phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- DOMDocument's own native property.
		$root = $dom->documentElement;

		// phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- DOMElement's own native property.
		if ( false === $loaded || ! $root instanceof DOMElement || 'opml' !== strtolower( $root->nodeName ) ) {
			return null;
		}

		return $dom;
	}
}

<?php
/**
 * Which sites a followed post links to (issue #623).
 *
 * Explore's "Sites you might follow" suggests a site when two or more of
 * the sites you follow link to it. A followed post is kept as a plain-text
 * summary, so its links are gone unless they are noted while the post's
 * own HTML is in hand: when the post arrives, and again if its full page
 * is fetched. The note is the list of other people's sites the post links
 * to, by host, kept as post meta on the followed post. It survives
 * pruning, which only clears the body, and goes when the post does.
 *
 * Nothing here fetches anything. Daymark_Friend_Vouches does the counting.
 *
 * @package Daymark
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Reads the sites a followed post links to and keeps them with the post.
 */
class Daymark_Link_Notes {

	/**
	 * Followed-post meta: a JSON list of the hosts the post links to. No
	 * value means the post was never read for links; an empty list means
	 * it was read and links nowhere else.
	 */
	public const META = 'linked_sites';

	/**
	 * The most sites noted for one post. A long link roundup still counts,
	 * but a page of hundreds of links is not a recommendation.
	 */
	public const MAX_SITES = 50;

	/**
	 * WP-Cron hook for the one-time catch-up over posts saved before
	 * links were noted.
	 */
	public const CRON_CATCH_UP = 'daymark_link_notes_catch_up';

	/**
	 * Option set to '1' once the catch-up has nothing left to read.
	 */
	public const CAUGHT_UP_OPTION = 'daymark_link_notes_caught_up';

	/**
	 * How many saved posts one catch-up run reads.
	 */
	private const CATCH_UP_BATCH = 50;

	/**
	 * The interactions whose target counts as a link to that site. An RSVP
	 * points at an event page, which is not someone's site.
	 */
	private const LINKING_INTERACTIONS = array( 'reply', 'repost', 'like', 'bookmark' );

	/**
	 * A link straight to one of these is a file, not a page on someone's
	 * site, so it says nothing about the site.
	 */
	private const FILE_EXTENSIONS = array(
		'jpg',
		'jpeg',
		'png',
		'gif',
		'webp',
		'avif',
		'svg',
		'heic',
		'mp4',
		'mov',
		'webm',
		'm4v',
		'mp3',
		'm4a',
		'wav',
		'ogg',
		'flac',
		'pdf',
		'zip',
		'doc',
		'docx',
		'xls',
		'xlsx',
		'ppt',
		'pptx',
		'epub',
	);

	/**
	 * Hook the catch-up. Called from Daymark_Plugin::on_init().
	 *
	 * @return void
	 */
	public static function register(): void {
		add_action( self::CRON_CATCH_UP, array( __CLASS__, 'catch_up' ) );
		add_action( 'init', array( __CLASS__, 'schedule' ), 30 );
	}

	/**
	 * Whether suggestions from friends are on at all. One filter turns the
	 * whole feature off: no links noted, no follow lists read, no site
	 * checked, no rows shown.
	 *
	 * @return bool
	 */
	public static function enabled(): bool {
		/**
		 * Whether Daymark suggests sites that the sites you follow also
		 * follow or link to (issue #623).
		 *
		 * @param bool $enabled True by default.
		 */
		return (bool) apply_filters( 'daymark_site_suggestions_from_friends', true );
	}

	/**
	 * Queue the catch-up until it has run to the end.
	 *
	 * @return void
	 */
	public static function schedule(): void {
		if ( ! self::enabled() || '1' === (string) get_option( self::CAUGHT_UP_OPTION, '' ) ) {
			return;
		}

		if ( ! wp_next_scheduled( self::CRON_CATCH_UP ) ) {
			wp_schedule_single_event( time() + MINUTE_IN_SECONDS, self::CRON_CATCH_UP );
		}
	}

	/**
	 * Clear the catch-up's schedule. Called on deactivation.
	 *
	 * @return void
	 */
	public static function unschedule(): void {
		wp_clear_scheduled_hook( self::CRON_CATCH_UP );
	}

	/**
	 * The host of a web address, lower case and without "www.", which is
	 * how a site is told apart from another here.
	 *
	 * @param string $url An address.
	 * @return string The host, or '' when it isn't an http or https address.
	 */
	public static function host( string $url ): string {
		$parts = wp_parse_url( trim( $url ) );

		if ( ! is_array( $parts ) || empty( $parts['host'] ) ) {
			return '';
		}

		if ( ! in_array( strtolower( (string) ( $parts['scheme'] ?? '' ) ), array( 'http', 'https' ), true ) ) {
			return '';
		}

		$host = strtolower( (string) $parts['host'] );
		$host = 0 === strpos( $host, 'www.' ) ? substr( $host, 4 ) : $host;

		// A host is letters, digits, dots and hyphens with a dot in it;
		// anything else is not a site someone could follow.
		if ( 1 !== preg_match( '/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/', $host ) || false === strpos( $host, '.' ) ) {
			return '';
		}

		return $host;
	}

	/**
	 * The other sites a post's HTML links to, in the order first linked.
	 *
	 * A link to the post's own site, a link that isn't a web address, and
	 * a link straight to a picture, video, audio or document file don't
	 * count.
	 *
	 * @param string $html     The post's own HTML.
	 * @param string $own_host The host of the post's own site.
	 * @return string[] Up to MAX_SITES hosts.
	 */
	public static function sites_in( string $html, string $own_host ): array {
		if ( '' === trim( $html ) || ! class_exists( 'WP_HTML_Tag_Processor' ) ) {
			return array();
		}

		$own   = self::host( 'https://' . $own_host . '/' );
		$sites = array();

		// HTML from someone else's site: a document the tag processor
		// can't take must not stop the poll it is read in.
		try {
			$processor = new WP_HTML_Tag_Processor( $html );

			$found = 0;

			while ( $found < self::MAX_SITES && $processor->next_tag( 'a' ) ) {
				$href = $processor->get_attribute( 'href' );

				if ( ! is_string( $href ) || '' === $href ) {
					continue;
				}

				$host = self::host( $href );

				if ( '' === $host || $host === $own || self::is_file_link( $href ) ) {
					continue;
				}

				$sites[ $host ] = true;
				$found          = count( $sites );
			}
		} catch ( Throwable $e ) {
			return array();
		}

		return array_map( 'strval', array_keys( $sites ) );
	}

	/**
	 * The other sites one feed item links to, for a source's normalize().
	 *
	 * @param string $permalink The item's own address, which names its site.
	 * @param string ...$html   Every piece of the item's HTML the source has
	 *                          (its content, and its summary when the feed
	 *                          gives both).
	 * @return string[] Up to MAX_SITES hosts.
	 */
	public static function sites_for_item( string $permalink, string ...$html ): array {
		return self::sites_in( implode( "\n", $html ), self::host( $permalink ) );
	}

	/**
	 * Keep a newly arrived post's linked sites: the ones its source found
	 * in its HTML, and the site of the post it replies to, reblogs, likes
	 * or bookmarks.
	 *
	 * @param int                  $post_id    Followed post ID.
	 * @param array<string, mixed> $normalized A source's normalize() output.
	 * @return void
	 */
	public static function store_for_item( int $post_id, array $normalized ): void {
		$hosts  = is_array( $normalized['linked_sites'] ?? null ) ? $normalized['linked_sites'] : array();
		$target = self::interaction_site(
			(string) ( $normalized['interaction'] ?? '' ),
			(string) ( $normalized['interaction_url'] ?? '' ),
			self::host( (string) ( $normalized['permalink'] ?? '' ) )
		);

		if ( '' !== $target ) {
			$hosts[] = $target;
		}

		self::store( $post_id, $hosts );
	}

	/**
	 * Read a followed post's saved full text for links and keep them. The
	 * full page usually links to more than a feed's summary does, so this
	 * replaces the note made when the post arrived. The page's sharing,
	 * related-posts and navigation blocks are already cut from the saved
	 * text (Daymark_Subscription_Poller::extract_body_html()).
	 *
	 * @param int $post_id Followed post ID.
	 * @return void
	 */
	public static function note_from_body( int $post_id ): void {
		$own    = self::host( (string) get_post_meta( $post_id, 'permalink', true ) );
		$hosts  = self::sites_in( (string) get_post_meta( $post_id, 'body_content', true ), $own );
		$target = self::interaction_site(
			(string) get_post_meta( $post_id, Daymark_Subscription_Interaction::META_TYPE, true ),
			(string) get_post_meta( $post_id, Daymark_Subscription_Interaction::META_URL, true ),
			$own
		);

		if ( '' !== $target ) {
			$hosts[] = $target;
		}

		self::store( $post_id, $hosts );
	}

	/**
	 * One run of the one-time catch-up: read the links of followed posts
	 * whose full text was saved before links were noted. Posts from the
	 * last year only, since an older link no longer counts.
	 *
	 * @return int How many posts this run read. Zero means it is done.
	 */
	public static function catch_up(): int {
		if ( ! self::enabled() ) {
			return 0;
		}

		$post_ids = get_posts(
			array(
				'post_type'      => Daymark_Subscription_Post_Type::POST_TYPE,
				'post_status'    => 'publish',
				'posts_per_page' => self::CATCH_UP_BATCH,
				'no_found_rows'  => true,
				'fields'         => 'ids',
				'orderby'        => 'ID',
				'order'          => 'DESC',
				// phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query -- A one-time catch-up in small batches on cron.
				'meta_query'     => array(
					'relation' => 'AND',
					array(
						'key'   => 'content_state',
						'value' => 'full',
					),
					array(
						'key'     => self::META,
						'compare' => 'NOT EXISTS',
					),
					array(
						'key'     => 'published_at',
						'value'   => gmdate( 'Y-m-d H:i:s', time() - YEAR_IN_SECONDS ),
						'compare' => '>=',
						'type'    => 'CHAR',
					),
				),
			)
		);

		foreach ( $post_ids as $post_id ) {
			self::note_from_body( (int) $post_id );
		}

		$read = count( $post_ids );

		if ( 0 === $read ) {
			update_option( self::CAUGHT_UP_OPTION, '1', false );
		} elseif ( ! wp_next_scheduled( self::CRON_CATCH_UP ) ) {
			wp_schedule_single_event( time() + MINUTE_IN_SECONDS, self::CRON_CATCH_UP );
		}

		return $read;
	}

	/**
	 * The site a post replies to, reblogs, likes or bookmarks, when that
	 * is someone else's.
	 *
	 * @param string $interaction The interaction type.
	 * @param string $url         The post it acts on.
	 * @param string $own_host    The host of the post's own site.
	 * @return string A host, or ''.
	 */
	private static function interaction_site( string $interaction, string $url, string $own_host ): string {
		if ( ! in_array( sanitize_key( $interaction ), self::LINKING_INTERACTIONS, true ) ) {
			return '';
		}

		$host = self::host( $url );

		return $host === $own_host ? '' : $host;
	}

	/**
	 * Keep the sites a followed post links to. Always writes, an empty
	 * list included, so a post that was read is never read again for
	 * nothing.
	 *
	 * @param int      $post_id Followed post ID.
	 * @param string[] $hosts   Hosts, as sites_in() gives them.
	 * @return void
	 */
	public static function store( int $post_id, array $hosts ): void {
		$hosts  = self::clean( $hosts );
		$before = self::for_post( $post_id );

		update_post_meta( $post_id, self::META, wp_slash( (string) wp_json_encode( $hosts ) ) );

		if ( $before !== $hosts ) {
			/**
			 * Fires when the sites a followed post links to were noted for
			 * the first time, or changed.
			 */
			do_action( 'daymark_link_notes_changed' );
		}
	}

	/**
	 * The sites a followed post links to.
	 *
	 * @param int $post_id Followed post ID.
	 * @return string[]|null Null when the post was never read for links.
	 */
	public static function for_post( int $post_id ): ?array {
		if ( ! metadata_exists( 'post', $post_id, self::META ) ) {
			return null;
		}

		$stored = get_post_meta( $post_id, self::META, true );

		if ( ! is_string( $stored ) || '' === $stored ) {
			return null;
		}

		$decoded = json_decode( $stored, true );

		return is_array( $decoded ) ? self::clean( $decoded ) : array();
	}

	/**
	 * Hosts only, each once, capped.
	 *
	 * @param array<int|string, mixed> $hosts Whatever was given or stored.
	 * @return string[]
	 */
	private static function clean( array $hosts ): array {
		$clean = array();

		foreach ( $hosts as $host ) {
			$host = is_string( $host ) ? self::host( 'https://' . $host . '/' ) : '';

			if ( '' !== $host ) {
				$clean[ $host ] = true;
			}
		}

		return array_slice( array_map( 'strval', array_keys( $clean ) ), 0, self::MAX_SITES );
	}

	/**
	 * Whether an address points straight at a file.
	 *
	 * @param string $href The address.
	 * @return bool
	 */
	private static function is_file_link( string $href ): bool {
		$path      = (string) wp_parse_url( $href, PHP_URL_PATH );
		$extension = strtolower( pathinfo( $path, PATHINFO_EXTENSION ) );

		return '' !== $extension && in_array( $extension, self::FILE_EXTENSIONS, true );
	}
}

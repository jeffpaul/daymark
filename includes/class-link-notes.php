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
	 * Keep the sites a followed post links to. Always writes, an empty
	 * list included, so a post that was read is never read again for
	 * nothing.
	 *
	 * @param int      $post_id Followed post ID.
	 * @param string[] $hosts   Hosts, as sites_in() gives them.
	 * @return void
	 */
	public static function store( int $post_id, array $hosts ): void {
		update_post_meta( $post_id, self::META, wp_slash( (string) wp_json_encode( self::clean( $hosts ) ) ) );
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

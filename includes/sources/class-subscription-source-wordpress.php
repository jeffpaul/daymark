<?php
/**
 * The built-in WordPress REST API subscription source (issue #137).
 *
 * A preferred companion to Daymark_Subscription_Source_Feed for a subscribed
 * site that happens to be WordPress itself: `GET /wp-json/wp/v2/posts`
 * returns an exact `format` taxonomy value per post — `standard`, `image`,
 * `gallery`, `video`, `audio`, `aside`, `link`, `quote`, `status`, `chat` —
 * plus already-rendered content/excerpt HTML and structured author/
 * featured-media data, none of which RSS/Atom's own XML carries. Where the
 * RSS/Atom connector has to *guess* a post's type from enclosures or content
 * sniffing (Daymark_Subscription_Content_Sniffer), this source reads the
 * real thing first — but a `format` of `standard` is ambiguous rather than
 * confirmed (most WordPress sites never assign a post format at all), so
 * normalize() still falls back to that same shared content sniffer for a
 * `standard`-reporting post, the same way Daymark_Subscription_Source_Friends
 * does for a cached post with no Friends-assigned format. Every other
 * format maps through Daymark_Subscription_Content_Sniffer::
 * wordpress_format(), shared with the Friends source: `status`, `chat`,
 * and `aside` become a `note`, and `link` and `quote` keep their names
 * (issue #168).
 *
 * Registered first in
 * Daymark_Subscription_Source_Registry::register_built_in_sources() — ahead
 * of both the feed and microformats sources — so a WordPress site with a
 * discoverable, *working* REST API is always preferred over its RSS/Atom
 * feed; any other site (including a WordPress site with the REST API
 * disabled or unreachable) falls straight through to the existing feed
 * connector with no behavior change, exactly as issue #137 asks.
 *
 * @package Daymark
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * WordPress REST API source: `Daymark_Subscription_Source` built on a
 * subscribed site's own `wp/v2/posts` collection endpoint.
 */
class Daymark_Subscription_Source_WordPress implements Daymark_Subscription_Source {

	/**
	 * Default maximum `wp/v2/posts` response size, in bytes. Shares the
	 * same filter (`daymark_subscription_max_feed_bytes`) the feed source's
	 * own feed download uses — this is the WP-REST-flavored equivalent of
	 * "fetch the feed."
	 *
	 * @var int
	 */
	private const MAX_FEED_BYTES = 2 * 1024 * 1024; // 2 MB.

	/**
	 * How many posts to request per poll. Deliberately a single page, no
	 * further pagination — matches the feed source's own behavior, which
	 * only ever ingests whatever one fetch returns.
	 *
	 * @var int
	 */
	private const POSTS_PER_PAGE = 20;

	/**
	 * Post formats that carry media of their own, so a post without a
	 * featured-media embed still looks in its content for an image to show.
	 *
	 * @var string[]
	 */
	private const DAYMARK_MEDIA_FORMATS = array( 'image', 'video', 'audio', 'gallery' );

	/**
	 * How wide a featured image needs to be for a card or the post view, in
	 * pixels: enough for a phone screen at three device pixels to one. A
	 * site's own copy at least this wide is used in place of the original
	 * (see display_image_url()).
	 *
	 * @var int
	 */
	private const DISPLAY_IMAGE_WIDTH = 1024;


	/**
	 * Source ID.
	 *
	 * @return string
	 */
	public function get_id(): string {
		// phpcs:ignore WordPress.WP.CapitalPDangit.MisspelledInText -- a lowercase machine ID (source_type value), matching the 'feed'/'microformats' sibling sources, not prose.
		return 'wordpress';
	}

	/**
	 * Source label.
	 *
	 * @return string
	 */
	public function get_label(): string {
		return __( 'WordPress REST API', 'daymark' );
	}

	/**
	 * Discover whether a site is WordPress with a working REST API: finds
	 * the `<link rel="https://api.w.org/">` root URL WordPress core always
	 * renders in a theme's `<head>`, then actively probes
	 * `{root}wp/v2/posts` to confirm it genuinely responds — some sites
	 * disable the REST API (or `wp/v2/posts` specifically) while leaving the
	 * discovery `<link>` in place, and the issue's own acceptance criteria
	 * calls for noting real reachability, not just the tag's presence.
	 *
	 * @param string $site_url Site URL entered by the user.
	 * @return array<int, array{url: string, title: string, type: string}> A
	 *         single-element array carrying the site's `wp/v2/posts`
	 *         collection URL when the REST API is discoverable and reachable;
	 *         empty otherwise (not WordPress, REST API disabled/unreachable,
	 *         or the site itself could not be fetched).
	 */
	public function discover( string $site_url ): array {
		$site_url = $this->sanitize_source_url( $site_url );

		if ( '' === $site_url ) {
			return array();
		}

		$html = $this->fetch_html( $site_url );

		if ( '' === $html ) {
			return array();
		}

		$rest_root = $this->find_rest_root( $html, $site_url );

		if ( '' === $rest_root ) {
			return array();
		}

		$posts_url = rtrim( $rest_root, '/' ) . '/wp/v2/posts';

		if ( is_wp_error( Daymark_Subscription_Url_Guard::check( $posts_url ) ) ) {
			return array();
		}

		if ( ! $this->probe_posts_endpoint( $posts_url ) ) {
			return array();
		}

		return array(
			array(
				'url'   => $posts_url,
				'title' => $this->extract_site_title( $html ),
				'type'  => 'application/json',
			),
		);
	}

	/**
	 * Fetch and parse a page of `wp/v2/posts`.
	 *
	 * An empty array is a genuinely successful fetch of a site with no
	 * current posts — distinct from a WP_Error, which means the endpoint
	 * itself could not be reached or returned something other than a JSON
	 * post list. Matches the same distinction every other subscription
	 * source documents, for the same reason: the poller's dead-feed
	 * detection must not mark a quiet-but-healthy site dead after enough
	 * empty-but-successful polls.
	 *
	 * @param string $url The `wp/v2/posts` collection URL discover() found.
	 * @return array<int, array<string, mixed>>|WP_Error
	 */
	public function fetch( string $url ): array|WP_Error {
		$validated = $this->validate_source_url( $url );

		if ( is_wp_error( $validated ) ) {
			return new WP_Error( 'daymark_subscription_invalid_feed_url', $validated->get_error_message() );
		}

		$request_url = add_query_arg(
			array(
				'per_page' => self::POSTS_PER_PAGE,
				'orderby'  => 'date',
				'order'    => 'desc',
				'_embed'   => 'author,wp:featuredmedia',
			),
			esc_url_raw( trim( $url ) )
		);

		$body = $this->fetch_body( $request_url, self::MAX_FEED_BYTES, 'daymark_subscription_max_feed_bytes', 'daymark_subscription_feed_fetch_timeout' );

		if ( is_wp_error( $body ) ) {
			return new WP_Error( 'daymark_subscription_wp_rest_fetch_failed', $body->get_error_message() );
		}

		$posts = json_decode( $body, true );

		if ( ! is_array( $posts ) ) {
			return new WP_Error( 'daymark_subscription_wp_rest_invalid_response', __( 'The REST API did not return a valid list of posts.', 'daymark' ) );
		}

		$raw_items = array();

		foreach ( $posts as $post ) {
			if ( is_array( $post ) ) {
				$raw_items[] = $post;
			}
		}

		return $raw_items;
	}

	/**
	 * Map one raw `wp/v2/posts` item to Daymark's source-agnostic post
	 * shape — the same eight-key shape Daymark_Subscription_Source_Feed::
	 * normalize() produces, so ingest code never needs to know which source
	 * produced an item.
	 *
	 * `post_format` reads the site's own real `format` field directly
	 * rather than guessing from content — the entire point of this source.
	 * `status` and `chat` map to Daymark's own `note` bucket; the three
	 * remaining WordPress formats with no dedicated Daymark bucket
	 * (`aside`/`link`/`quote`) map down to `standard`. A `standard` result
	 * (whether genuinely assigned or mapped down from one of those three)
	 * then falls back to
	 * Daymark_Subscription_Content_Sniffer against the post's own rendered
	 * content, the same inline-`<img>`/`<video>`/`<audio>`/mf2 signal
	 * Daymark_Subscription_Source_Feed already looks for — most WordPress
	 * sites never assign post formats at all, so trusting `standard` at
	 * face value would under-detect media on exactly the sites this source
	 * is supposed to read *more* accurately than the feed connector, not
	 * less.
	 *
	 * @param array<string, mixed> $raw_item One item from fetch()'s raw result.
	 * @return array<string, mixed> Source-agnostic normalized post data.
	 */
	public function normalize( array $raw_item ): array {
		// `.rendered` fields are real HTML, entity-encoded the way a theme
		// would insert them into a page (e.g. a title's apostrophe arrives
		// as `&#8217;`) — unlike Daymark_Subscription_Source_Feed's own
		// title/excerpt, which come from SimplePie accessors that already
		// decode entities during XML parsing. Strip tags first, then decode
		// entities, matching Daymark_Subscription_Source_Microformats::
		// plain_text()'s identical reasoning for the same genuine-HTML case.
		$title = sanitize_text_field( html_entity_decode( wp_strip_all_tags( (string) ( $raw_item['title']['rendered'] ?? '' ) ), ENT_QUOTES ) );

		$excerpt_html = (string) ( $raw_item['excerpt']['rendered'] ?? '' );

		// A manual excerpt that's actually empty, or reads as a leftover
		// placeholder value (e.g. "Excerpt" itself, never replaced before
		// publishing — see Daymark_Subscription_Content_Sniffer::
		// is_placeholder_excerpt()'s own docblock), tells a reader nothing;
		// fall back to the post's real content the same way an empty one
		// already does.
		if (
			'' === trim( wp_strip_all_tags( $excerpt_html ) )
			|| Daymark_Subscription_Content_Sniffer::is_placeholder_excerpt( wp_strip_all_tags( $excerpt_html ) )
		) {
			$excerpt_html = (string) ( $raw_item['content']['rendered'] ?? '' );
		}

		$excerpt = sanitize_text_field( wp_trim_words( html_entity_decode( wp_strip_all_tags( $excerpt_html ), ENT_QUOTES ), 40 ) );

		$author = '';

		if ( isset( $raw_item['_embedded']['author'][0]['name'] ) ) {
			$author = sanitize_text_field( html_entity_decode( (string) $raw_item['_embedded']['author'][0]['name'], ENT_QUOTES ) );
		}

		$published_at = $this->sanitize_datetime( (string) ( $raw_item['date_gmt'] ?? '' ) );
		$permalink    = esc_url_raw( (string) ( $raw_item['link'] ?? '' ) );

		$format = Daymark_Subscription_Content_Sniffer::wordpress_format( (string) ( $raw_item['format'] ?? 'standard' ) );

		$featured_image_url = '';

		if ( isset( $raw_item['_embedded']['wp:featuredmedia'][0]['source_url'] ) ) {
			$featured_image_url = esc_url_raw( self::display_image_url( (array) $raw_item['_embedded']['wp:featuredmedia'][0] ) );
		}

		// The real `format` field is only ever set when the site's theme
		// actually supports and uses post formats — most WordPress sites,
		// especially block themes, never assign one, so every post reports
		// 'standard' regardless of what it actually contains. Rather than
		// trust that silence, fall back to sniffing the post's own rendered
		// content for the same inline-media signal
		// Daymark_Subscription_Source_Feed already looks for, exactly like
		// Daymark_Subscription_Source_Friends does for a cached post with no
		// Friends-assigned format either — a confirmed `format` or a real
		// featured-media embed always wins, this only ever promotes away
		// from an unconfirmed 'standard'.
		//
		// A *confirmed media* format (image/video/audio/gallery — not
		// 'note', which by design carries no media of its own, matching a
		// Mark's own note type) with no featured-media embed still needs the
		// same image fallback, just not the format-guessing half above it:
		// plenty of themes built around the classic "Image" post format
		// never call set_post_thumbnail() at all, showing the post's own
		// first inline image instead — without this, such a post's card had
		// nothing to show but the subscription's site icon, blown up to
		// fill the image-kind card's full-bleed banner (issue #313).
		// Reclassifying `$format` and detecting an outbound `link_url` stay
		// scoped to the genuinely unconfirmed 'standard' case, exactly as
		// before.
		$link_url             = '';
		$wants_image_fallback = '' === $featured_image_url && in_array( $format, self::DAYMARK_MEDIA_FORMATS, true );

		// A link post is about the page it links to, so it needs that link
		// for its card's preview too (issue #168), but no format guessing.
		if ( 'standard' === $format || 'link' === $format || $wants_image_fallback ) {
			$content_html = (string) ( $raw_item['content']['rendered'] ?? '' );
			$exclude_host = '' !== $permalink ? (string) ( wp_parse_url( $permalink, PHP_URL_HOST ) ?? '' ) : '';
			$sniffed      = Daymark_Subscription_Content_Sniffer::sniff( $content_html, $exclude_host );

			if ( 'standard' === $format ) {
				$sniffed_format = Daymark_Subscription_Content_Sniffer::classify( $sniffed, $content_html );

				if ( '' !== $sniffed_format ) {
					$format = $sniffed_format;
				}
			}

			if ( 'standard' === $format || 'link' === $format ) {
				$link_url = '' !== $sniffed['link_url'] ? esc_url_raw( $sniffed['link_url'] ) : '';
			}

			if ( '' === $featured_image_url && '' !== $sniffed['image_src'] ) {
				$featured_image_url = esc_url_raw( $sniffed['image_src'] );
			}
		}

		// A gallery's own photos, in order, for its Timeline card's 2x2 grid.
		// The featured image is only a fallback: it is usually one of the
		// gallery's photos, and putting it first would change their order.
		$gallery_images = array();

		if ( 'gallery' === $format ) {
			$gallery_images = Daymark_Subscription_Content_Sniffer::gallery_images( (string) ( $raw_item['content']['rendered'] ?? '' ) );

			if ( empty( $gallery_images ) && '' !== $featured_image_url ) {
				$gallery_images = array( $featured_image_url );
			}
		}

		// A quote post's quote and credit, for its card's quote banner.
		$quote = 'quote' === $format
			? Daymark_Subscription_Content_Sniffer::quote( (string) ( $raw_item['content']['rendered'] ?? '' ) )
			: array(
				'text'   => '',
				'credit' => '',
			);

		$normalized = array(
			'title'              => $title,
			'excerpt'            => $excerpt,
			'author'             => $author,
			'published_at'       => $published_at,
			'permalink'          => $permalink,
			'post_format'        => $format,
			'featured_image_url' => $featured_image_url,
			'raw_media'          => '' !== $featured_image_url ? array( $featured_image_url ) : array(),
			'gallery_images'     => $gallery_images,
			// The other sites this post links to (issue #623).
			'linked_sites'       => Daymark_Link_Notes::sites_for_item( $permalink, (string) ( $raw_item['content']['rendered'] ?? '' ) ),
			// See Daymark_Subscription_Content_Sniffer::sniff()'s own
			// docblock — only ever set for a 'standard'-format post with no
			// confirmed media, matching the feed source's own treatment.
			'link_url'           => $link_url,
			'quote_text'         => $quote['text'],
			'quote_credit'       => $quote['credit'],
		);

		$normalized = self::apply_daymark_field( $normalized, $raw_item['daymark'] ?? null );

		return self::apply_post_kind_field( $normalized, $raw_item['kind'] ?? null, (string) ( $raw_item['content']['rendered'] ?? '' ), $permalink );
	}

	/**
	 * Use the `kind` field the Post Kinds plugin adds to `wp/v2/posts`
	 * (Daymark_Post_Kinds::interaction_from_rest()) for what a followed
	 * post does to another post, and to show a Check-in as one. A Daymark
	 * site's own `daymark` field says the same things more exactly, so it
	 * wins whenever it gave an interaction.
	 *
	 * @param array<string, mixed> $normalized   normalize()'s result so far.
	 * @param mixed                $kind         The post's raw `kind` field.
	 * @param string               $content_html The post's rendered content.
	 * @param string               $permalink    The post's permalink.
	 * @return array<string, mixed>
	 */
	private static function apply_post_kind_field( array $normalized, $kind, string $content_html, string $permalink ): array {
		if ( Daymark_Post_Kinds::is_checkin( $kind ) && in_array( $normalized['post_format'], array( 'standard', 'note' ), true ) ) {
			$normalized['post_format'] = 'checkin';
		}

		if ( '' !== (string) ( $normalized['interaction'] ?? '' ) ) {
			return $normalized;
		}

		$interaction = Daymark_Post_Kinds::interaction_from_rest( $kind, $content_html, $permalink );

		return null === $interaction ? $normalized : array_merge( $normalized, $interaction );
	}

	/**
	 * The address of a featured image at a size fit for a screen.
	 *
	 * `source_url` is the file as it was uploaded, which for a photo straight
	 * off a camera is often 6000 pixels wide: about 100 MB of memory once a
	 * browser draws it, for a card under 400 pixels wide. A dozen of those
	 * on the Timeline is over a gigabyte. WordPress already made smaller
	 * copies and lists them next to the original, so this picks the smallest
	 * one that is still at least DISPLAY_IMAGE_WIDTH wide.
	 *
	 * A copy cut to a different shape (a square thumbnail, a theme's banner
	 * crop) is skipped, so the picture stays the one its author chose. With
	 * no usable list, or none of its copies wide enough, the original is
	 * returned, exactly as before.
	 *
	 * @param array<string, mixed> $media One embedded `wp:featuredmedia` item.
	 * @return string
	 */
	private static function display_image_url( array $media ): string {
		$original = (string) ( $media['source_url'] ?? '' );
		$details  = is_array( $media['media_details'] ?? null ) ? $media['media_details'] : array();
		$width    = (int) ( $details['width'] ?? 0 );
		$height   = (int) ( $details['height'] ?? 0 );

		if ( $width <= self::DISPLAY_IMAGE_WIDTH || $height <= 0 || ! is_array( $details['sizes'] ?? null ) ) {
			return $original;
		}

		$best       = $original;
		$best_width = $width;

		foreach ( $details['sizes'] as $size ) {
			$size_url    = is_array( $size ) ? (string) ( $size['source_url'] ?? '' ) : '';
			$size_width  = is_array( $size ) ? (int) ( $size['width'] ?? 0 ) : 0;
			$size_height = is_array( $size ) ? (int) ( $size['height'] ?? 0 ) : 0;

			if ( '' === $size_url || $size_width < self::DISPLAY_IMAGE_WIDTH || $size_width >= $best_width || $size_height <= 0 ) {
				continue;
			}

			// Same shape as the original, give or take the rounding
			// WordPress does when it scales one down.
			if ( abs( ( $size_width / $size_height ) - ( $width / $height ) ) > 0.02 ) {
				continue;
			}

			$best       = $size_url;
			$best_width = $size_width;
		}

		return $best;
	}

	/**
	 * Overlay what another Daymark site says about its own post (the
	 * `daymark` field, Daymark_Post_Export) on top of what normalize()
	 * worked out from WordPress's own fields. The origin knows its Mark type,
	 * reblog or reply target, place name, and Featured Content for certain;
	 * the guesses above are only right some of the time.
	 *
	 * Featured Content wins over the Mark's own type for audio, video,
	 * gallery, and quote, the same rule the origin's own Timeline card
	 * follows (mediaKindForItem() in assets/app.js). A post from any other
	 * WordPress site has no field and comes back unchanged.
	 *
	 * @param array<string, mixed> $normalized normalize()'s result so far.
	 * @param mixed                $field      The post's raw `daymark` field.
	 * @return array<string, mixed>
	 */
	private static function apply_daymark_field( array $normalized, $field ): array {
		if ( ! is_array( $field ) || (int) ( $field['version'] ?? 0 ) < 1 ) {
			return $normalized;
		}

		$interaction = is_array( $field['interaction'] ?? null ) ? $field['interaction'] : array();
		$normalized += Daymark_Subscription_Interaction::sanitize(
			(string) ( $interaction['type'] ?? '' ),
			(string) ( $interaction['url'] ?? '' )
		);

		$type = sanitize_key( (string) ( $field['type'] ?? '' ) );

		if ( in_array( $type, array( 'image', 'video', 'audio', 'gallery', 'note', 'checkin' ), true ) ) {
			$normalized['post_format'] = $type;
		}

		$fc = is_array( $field['featured_content'] ?? null ) ? $field['featured_content'] : array();

		switch ( (string) ( $fc['type'] ?? '' ) ) {
			case 'audio':
			case 'video':
				$normalized['post_format'] = (string) $fc['type'];
				$media_url                 = esc_url_raw( (string) ( $fc['url'] ?? '' ), array( 'http', 'https' ) );
				$image_url                 = esc_url_raw( (string) ( $fc['image'] ?? '' ), array( 'http', 'https' ) );

				if ( '' !== $image_url ) {
					$normalized['featured_image_url'] = $image_url;
				}

				$normalized['raw_media'] = array_values( array_filter( array( $media_url, $normalized['featured_image_url'] ) ) );
				break;

			case 'gallery':
				$images = Daymark_Subscription_Content_Sniffer::gallery_images( '', array_map( 'strval', (array) ( $fc['images'] ?? array() ) ) );

				if ( ! empty( $images ) ) {
					$normalized['post_format']    = 'gallery';
					$normalized['gallery_images'] = $images;

					if ( '' === $normalized['featured_image_url'] ) {
						$normalized['featured_image_url'] = $images[0];
					}

					$normalized['raw_media'] = $images;
				}
				break;

			case 'quote':
				$text = sanitize_text_field( (string) ( $fc['text'] ?? '' ) );

				if ( '' !== $text ) {
					if ( mb_strlen( $text ) > Daymark_Subscription_Content_Sniffer::QUOTE_MAX_CHARS ) {
						$text = rtrim( mb_substr( $text, 0, Daymark_Subscription_Content_Sniffer::QUOTE_MAX_CHARS - 1 ) ) . "\u{2026}";
					}

					$normalized['post_format']  = 'quote';
					$normalized['quote_text']   = $text;
					$normalized['quote_credit'] = sanitize_text_field( (string) ( $fc['credit'] ?? '' ) );
				}
				break;

			case 'link':
				$link_url = esc_url_raw( (string) ( $fc['url'] ?? '' ), array( 'http', 'https' ) );

				if ( '' !== $link_url ) {
					$normalized['post_format'] = 'link';
					$normalized['link_url']    = $link_url;
				}
				break;
		}

		return $normalized;
	}

	/**
	 * Find the WordPress REST API root URL a theme's `<head>` advertises via
	 * `<link rel="https://api.w.org/">` — the same discovery mechanism a
	 * browser or client library uses, and the exact sibling of the
	 * `<link rel="alternate">` feed tag Daymark_Subscription_Source_Feed
	 * already scans for.
	 *
	 * @param string $html     Fetched site HTML.
	 * @param string $site_url Site URL the HTML was fetched from (a relative
	 *                         `href` is resolved against it).
	 * @return string Absolute REST root URL, or '' if not found.
	 */
	private function find_rest_root( string $html, string $site_url ): string {
		foreach ( Daymark_Subscription_Link_Tags::read( $this->extract_head_section( $html ) ) as $attrs ) {
			$rel = strtolower( trim( (string) ( $attrs['rel'] ?? '' ) ) );

			if ( 'https://api.w.org/' !== $rel ) {
				continue;
			}

			$href = trim( (string) ( $attrs['href'] ?? '' ) );

			if ( '' === $href ) {
				continue;
			}

			return esc_url_raw( WP_Http::make_absolute_url( $href, $site_url ) );
		}

		return '';
	}

	/**
	 * Actively confirm `{root}wp/v2/posts` responds with a genuine post
	 * list — some sites leave the `<link rel="https://api.w.org/">`
	 * discovery tag in place while disabling the REST API entirely, or
	 * blocking `wp/v2/posts` specifically (a common security-hardening
	 * choice), so presence of the tag alone is not enough to prefer this
	 * source over the existing feed connector.
	 *
	 * @param string $posts_url The `wp/v2/posts` collection URL to probe.
	 * @return bool True when the endpoint returns a genuine (possibly empty)
	 *              JSON post list.
	 */
	private function probe_posts_endpoint( string $posts_url ): bool {
		$body = $this->fetch_body(
			add_query_arg( 'per_page', 1, $posts_url ),
			self::MAX_FEED_BYTES,
			'daymark_subscription_max_feed_bytes',
			'daymark_subscription_feed_fetch_timeout'
		);

		if ( is_wp_error( $body ) ) {
			return false;
		}

		return is_array( json_decode( $body, true ) );
	}

	/**
	 * Fetch a URL's response body via `wp_safe_remote_get()`, shared by
	 * every fetch this class makes: discover()'s site-HTML scan, its
	 * `wp/v2/posts` reachability probe, and fetch()'s real poll. Generic
	 * on purpose (no `Accept` header forced) since the site-HTML fetch is
	 * not a JSON request at all.
	 *
	 * `wp_safe_remote_get()` rather than `wp_remote_get()` deliberately: the
	 * URL here is derived from a user-supplied site (the site URL entered
	 * at subscribe time) and this same request recurs unattended via the
	 * polling cron for as long as the subscription exists — the same
	 * SSRF-hardening reasoning every other subscription source fetch
	 * documents.
	 *
	 * @param string $url               Already-sanitized, http(s) URL to fetch.
	 * @param int    $default_max_bytes Default response size cap.
	 * @param string $size_filter       Filter name for the size cap.
	 * @param string $timeout_filter    Filter name for the timeout.
	 * @return string|WP_Error Response body, or a WP_Error describing why
	 *                         the fetch failed (network error, non-2xx
	 *                         status, or a response at/beyond the size
	 *                         cap — a truncated body is discarded rather
	 *                         than treated as complete).
	 */
	private function fetch_body( string $url, int $default_max_bytes, string $size_filter, string $timeout_filter ) {
		// phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.DynamicHooknameFound -- every call site passes a literal 'daymark_subscription_*' filter name; this helper is shared by three call sites so the name itself is a parameter, not user input.
		$max_bytes = (int) apply_filters( $size_filter, $default_max_bytes );

		$response = Daymark_Outbound_Guard::get(
			$url,
			array(
				// phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.DynamicHooknameFound -- same as above.
				'timeout'             => (int) apply_filters( $timeout_filter, 10 ),
				'redirection'         => 5,
				'limit_response_size' => $max_bytes,
				'user-agent'          => 'Daymark/' . ( defined( 'DAYMARK_VERSION' ) ? DAYMARK_VERSION : '0' ) . '; ' . home_url( '/' ),
			)
		);

		if ( is_wp_error( $response ) ) {
			return $response;
		}

		$code = (int) wp_remote_retrieve_response_code( $response );

		if ( $code < 200 || $code >= 300 ) {
			return new WP_Error(
				'daymark_subscription_wp_rest_http_error',
				sprintf(
					/* translators: %d: HTTP status code. */
					__( 'The REST API returned HTTP status %d.', 'daymark' ),
					$code
				)
			);
		}

		$body = (string) wp_remote_retrieve_body( $response );

		if ( strlen( $body ) >= $max_bytes ) {
			return new WP_Error( 'daymark_subscription_wp_rest_too_large', __( 'The REST API response exceeded the allowed size and was discarded.', 'daymark' ) );
		}

		return $body;
	}

	/**
	 * Extract the `<head>...</head>` section of an HTML document, falling
	 * back to the whole document when no `<head>` tag is found. Deliberately
	 * mirrors Daymark_Subscription_Source_Feed::extract_head_section().
	 *
	 * @param string $html Fetched HTML.
	 * @return string
	 */
	private function extract_head_section( string $html ): string {
		if ( preg_match( '#<head[^>]*>(.*?)</head>#is', $html, $matches ) ) {
			return $matches[1];
		}

		return $html;
	}

	/**
	 * Extract a document's plain `<title>` tag text. Deliberately mirrors
	 * Daymark_Subscription_Source_Feed::extract_site_title().
	 *
	 * @param string $html Fetched page HTML.
	 * @return string
	 */
	private function extract_site_title( string $html ): string {
		if ( ! preg_match( '#<title[^>]*>(.*?)</title>#is', $this->extract_head_section( $html ), $matches ) ) {
			return '';
		}

		$title = html_entity_decode( wp_strip_all_tags( $matches[1] ), ENT_QUOTES );

		return sanitize_text_field( trim( $title ) );
	}

	/**
	 * Fetch a URL's response body for the `discover()` HTML scan
	 * specifically.
	 *
	 * Delegates to Daymark_Subscription_Html_Cache (issue #137), a static,
	 * request-scoped cache shared across every built-in subscription
	 * source's discovery-time homepage fetch — this source is always
	 * registered first (see Daymark_Subscription_Source_Registry), so
	 * without this shared cache, every site this source doesn't end up
	 * matching would still cost a live request before the feed/microformats
	 * sources ever get a chance to try the same URL.
	 *
	 * @param string $url Already-sanitized, http(s) URL to fetch.
	 * @return string Response body, or '' on any failure (including a
	 *                response that hit the size cap).
	 */
	private function fetch_html( string $url ): string {
		$body = Daymark_Subscription_Html_Cache::fetch( $url );

		return is_wp_error( $body ) ? '' : $body;
	}

	/**
	 * Sanitize a date string (a `date_gmt` value, always
	 * `Y-m-d\TH:i:s` with no offset) into a MySQL datetime, tolerating
	 * anything `strtotime()` can parse. Matches
	 * Daymark_Subscription_Source_Feed::sanitize_datetime()'s own logic:
	 * Daymark_Subscription_Post_Type::sanitize_datetime() (the ingest-side
	 * sanitizer normalize() output ultimately passes through) only accepts
	 * an already-MySQL-shaped string, so the ISO 8601 shape must be
	 * converted here or it would be silently dropped downstream.
	 *
	 * @param string $value Raw date string.
	 * @return string MySQL datetime, or '' if undeterminable.
	 */
	private function sanitize_datetime( string $value ): string {
		$value = trim( $value );

		if ( '' === $value ) {
			return '';
		}

		if ( preg_match( '/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/', $value ) ) {
			return $value;
		}

		$timestamp = strtotime( $value );

		if ( false === $timestamp ) {
			return '';
		}

		return gmdate( 'Y-m-d H:i:s', $timestamp );
	}

	/**
	 * Validate a user-supplied site URL for safety: `http`/`https` scheme,
	 * and — per issue #81's SSRF hardening — a host that does not resolve to
	 * a private/internal/reserved address, no embedded userinfo, and a
	 * standard port (see Daymark_Subscription_Url_Guard).
	 *
	 * @param string $url Raw URL.
	 * @return true|WP_Error True when safe to fetch; WP_Error with a
	 *                       specific, human-readable rejection reason
	 *                       otherwise.
	 */
	private function validate_source_url( string $url ) {
		$url = esc_url_raw( trim( $url ) );

		if ( '' === $url ) {
			return new WP_Error( 'daymark_subscription_invalid_url', __( 'Invalid URL.', 'daymark' ) );
		}

		$scheme = strtolower( (string) wp_parse_url( $url, PHP_URL_SCHEME ) );

		if ( ! in_array( $scheme, array( 'http', 'https' ), true ) ) {
			return new WP_Error( 'daymark_subscription_invalid_url', __( 'Invalid URL.', 'daymark' ) );
		}

		return Daymark_Subscription_Url_Guard::check( $url );
	}

	/**
	 * Sanitize and validate a user-supplied site URL: reject anything that
	 * is not `http`/`https`, or that fails the SSRF guard
	 * (Daymark_Subscription_Url_Guard), before it is ever used in a remote
	 * request.
	 *
	 * @param string $url Raw URL.
	 * @return string Sanitized URL, or '' if invalid or unsafe.
	 */
	private function sanitize_source_url( string $url ): string {
		if ( is_wp_error( $this->validate_source_url( $url ) ) ) {
			return '';
		}

		return esc_url_raw( trim( $url ) );
	}
}

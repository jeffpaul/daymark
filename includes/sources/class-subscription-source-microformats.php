<?php
/**
 * The built-in microformats2 (h-entry/h-card) subscription source (issue #84).
 *
 * A companion to Daymark_Subscription_Source_Feed for IndieWeb sites that
 * publish semantic h-entry/h-card markup directly on their pages. Discovers
 * an h-feed/h-entry-carrying page the same way the feed source discovers a
 * `<link rel="alternate">` feed, then parses each h-entry into Daymark's
 * source-agnostic subscription post shape — the same normalize() contract
 * the feed source implements, so ingest, caching, and Timeline rendering
 * never need to know which source produced an item.
 *
 * Registered after the feed source in
 * Daymark_Subscription_Source_Registry::register_built_in_sources(), which
 * is what implements this feature's documented precedence rule: the
 * registry's discover_feeds() returns the first non-empty discover() result
 * in registration order, so a site exposing both a traditional feed and
 * h-feed markup is always subscribed via the feed source — this source only
 * ever wins discovery for a site with h-feed/h-entry markup but no
 * discoverable RSS/Atom feed at all. See the "Microformats2 (h-entry/h-card)
 * subscription parsing" decision in CLAUDE.md.
 *
 * A deliberately minimal, purpose-built mf2 subset parser — not the full
 * mf2 vocabulary or spec-complete implied-property rules, and not a
 * DOMDocument-based implementation. It is a lightweight, regex-based tag
 * scanner that tracks tag nesting well enough to bound each h-entry (and
 * each property within it) to its own matching closing tag. (Reading the
 * page's `<link>` tags is the one part that is not regex: that goes
 * through Daymark_Subscription_Link_Tags, like the other sources.)
 *
 * Structured JSON preferred when discoverable (issue #343): a site running
 * the MF2 Feed WordPress plugin (or any other producer of the same
 * microformats2-parser JSON convention) advertises its feed via
 * `<link rel="alternate" type="application/mf2+json">`. When discover()
 * finds that link and a live fetch confirms it actually returns the
 * expected `{"items": [...]}` shape, the returned candidate's own `url` is
 * the JSON endpoint instead of the HTML page — the same "prefer the more
 * structured, authoritative signal, actively verified rather than trusted
 * on the tag's mere presence" precedent
 * Daymark_Subscription_Source_WordPress already established for the
 * `wp/v2/posts` REST API. fetch() needs no separate "which kind of URL is
 * this" flag to act on: it sniffs the fetched body itself (decode_json_items())
 * and branches to JSON or HTML parsing accordingly, so an already-existing
 * subscription whose `feed_url` still points at an HTML page keeps parsing
 * HTML exactly as before, with no migration needed. Both paths converge on
 * the exact same raw-item shape parse_entry()/normalize() already define,
 * so normalize() itself needed no changes at all. The JSON shape carries no
 * `photo`/`video`/`audio` or reply/like/repost/bookmark/rsvp properties in
 * MF2 Feed's own auto-generated output (confirmed against its public
 * source — this environment cannot install a third-party plugin to verify
 * live) — only a single `featured` image URL — so a JSON-derived entry's
 * post_format/post_type detection is correspondingly narrower than an
 * HTML-scraped one's; see parse_json_entry()'s own docblock.
 *
 * @package Daymark
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Microformats2 (h-entry/h-card) source: `Daymark_Subscription_Source` built
 * on a minimal regex-based mf2 subset parser.
 */
class Daymark_Subscription_Source_Microformats implements Daymark_Subscription_Source {

	/**
	 * HTML void elements — never have a closing tag, so they never open a
	 * new nesting level for find_elements_by_class()'s depth tracking.
	 *
	 * @var string[]
	 */
	private const VOID_ELEMENTS = array(
		'area',
		'base',
		'br',
		'col',
		'embed',
		'hr',
		'img',
		'input',
		'link',
		'meta',
		'param',
		'source',
		'track',
		'wbr',
	);

	/**
	 * IndieWeb post-type-discovery class tokens, in priority order (rsvp
	 * checked first, bookmark last) — the same fixed priority the algorithm
	 * defines. Only the types with no natural Daymark post_format equivalent
	 * need a fallback title (see fallback_title_for_post_type()); an
	 * "article"/"note" entry (none of these classes present) needs none.
	 *
	 * @var array<string, string>
	 */
	private const POST_TYPE_CLASSES = array(
		'rsvp'     => 'p-rsvp',
		'reply'    => 'u-in-reply-to',
		'repost'   => 'u-repost-of',
		'like'     => 'u-like-of',
		'bookmark' => 'u-bookmark-of',
	);

	/**
	 * The mf2 property naming the post each interaction acts on (issue
	 * #168), as an HTML class token. An RSVP's event is its `in-reply-to`.
	 *
	 * @var array<string, string>
	 */
	private const REFERENCE_CLASSES = array(
		'reply'    => 'u-in-reply-to',
		'repost'   => 'u-repost-of',
		'like'     => 'u-like-of',
		'bookmark' => 'u-bookmark-of',
		'rsvp'     => 'u-in-reply-to',
	);

	/**
	 * REFERENCE_CLASSES as mf2 JSON / jf2 property names.
	 *
	 * @var array<string, string>
	 */
	private const REFERENCE_PROPERTIES = array(
		'reply'    => 'in-reply-to',
		'repost'   => 'repost-of',
		'like'     => 'like-of',
		'bookmark' => 'bookmark-of',
		'rsvp'     => 'in-reply-to',
	);

	/**
	 * Mf2 post types (issue #292) promoted to Daymark's own `note`
	 * post_format bucket — only ever applied as a fallback when no real
	 * media was found (see normalize()), the same "note is a confirmed
	 * format, but only once nothing more specific claimed it" precedent
	 * `Daymark_Subscription_Source_WordPress`/`_Friends`'s own
	 * `DAYMARK_NOTE_FORMATS` already established for `status`/`chat`. A
	 * reply or an RSVP is a short, personal, timestamped text update with
	 * no media of its own — the same shape as a Daymark Note.
	 *
	 * `repost`/`like`/`bookmark` are deliberately left out: unlike a
	 * reply/RSVP, they're reactions to *someone else's* content rather than
	 * the author's own words. All five reach the Timeline as an interaction
	 * instead (issue #168, Daymark_Subscription_Interaction), and a like is
	 * left out of the Timeline the way the user's own Like Marks are.
	 *
	 * @var string[]
	 */
	private const DAYMARK_NOTE_POST_TYPES = array( 'reply', 'rsvp' );

	/**
	 * The IndieWeb post-type-discovery algorithm's property-name equivalent
	 * for a JSON-parsed h-entry (issue #343) — same fixed priority order as
	 * POST_TYPE_CLASSES, keyed by mf2 JSON property name instead of an HTML
	 * class token, since a JSON entry has no markup to scan for a class.
	 *
	 * @var array<string, string>
	 */
	private const POST_TYPE_JSON_PROPERTIES = array(
		'rsvp'     => 'rsvp',
		'reply'    => 'in-reply-to',
		'repost'   => 'repost-of',
		'like'     => 'like-of',
		'bookmark' => 'bookmark-of',
	);

	/**
	 * Source ID.
	 *
	 * @return string
	 */
	public function get_id(): string {
		return 'microformats';
	}

	/**
	 * Source label.
	 *
	 * @return string
	 */
	public function get_label(): string {
		return __( 'Microformats2 (h-feed)', 'daymark' );
	}

	/**
	 * Discover whether a site publishes h-feed/h-entry markup on the given
	 * URL. Unlike the feed source, there is no separate autodiscovery step
	 * to a different locator — the site URL itself, once confirmed to carry
	 * the markup, is what fetch() re-fetches and parses on every poll.
	 *
	 * Once markup is confirmed present, also looks for a discoverable
	 * structured JSON feed (issue #343) — `<link rel="alternate"
	 * type="application/mf2+json">` — and, only once a live fetch actually
	 * confirms it returns the expected `{"items": [...]}` shape (never
	 * trusted on the tag's mere presence alone, the same "actively probe,
	 * don't just detect the tag" precedent
	 * Daymark_Subscription_Source_WordPress::discover() already established
	 * for `wp/v2/posts`), returns that JSON endpoint as the candidate's own
	 * `url` instead of the HTML page. Falls back to the HTML page candidate
	 * exactly as before when no such link is advertised, or it doesn't
	 * verify.
	 *
	 * @param string $site_url Site URL entered by the user.
	 * @return array<int, array{url: string, title: string, type: string}> A
	 *         single-element array when the page carries h-feed or h-entry
	 *         markup; empty when it carries neither or could not be fetched.
	 */
	public function discover( string $site_url ): array {
		$site_url = $this->sanitize_source_url( $site_url );

		if ( '' === $site_url ) {
			return array();
		}

		$html = $this->fetch_page( $site_url );

		if ( is_wp_error( $html ) ) {
			return array();
		}

		if ( empty( $this->find_elements_by_class( $html, 'h-entry' ) )
			&& empty( $this->find_elements_by_class( $html, 'h-feed' ) )
		) {
			return array();
		}

		$title         = $this->extract_site_title( $html );
		$json_feed_url = $this->find_json_feed_link( $html, $site_url );

		if ( '' !== $json_feed_url && $this->verify_json_feed( $json_feed_url ) ) {
			return array(
				array(
					'url'   => $json_feed_url,
					'title' => $title,
					'type'  => 'application/mf2+json',
				),
			);
		}

		return array(
			array(
				'url'   => $site_url,
				'title' => $title,
				'type'  => 'text/html',
			),
		);
	}

	/**
	 * Fetch and parse a page's h-entry elements — from a structured mf2 JSON
	 * feed when the fetched body is one (issue #343), from HTML h-entry
	 * markup otherwise. `$url` itself carries no marker either way: the
	 * fetched body's own shape (decode_json_items() recognizes it or
	 * doesn't) is what decides, so an already-existing subscription whose
	 * `feed_url` still points at an HTML page keeps parsing HTML exactly as
	 * before, with no migration needed.
	 *
	 * An empty array is a genuinely successful fetch of a page/feed with no
	 * current entries — distinct from a WP_Error, which means the URL
	 * itself could not be reached. Matches the same distinction
	 * Daymark_Subscription_Source_Feed::fetch() documents, for the same
	 * reason: the poller's dead-feed detection must not mark a
	 * quiet-but-healthy site dead after enough empty-but-successful polls.
	 *
	 * @param string $url URL to fetch — either the HTML page discover()
	 *                    found markup on, or the JSON feed endpoint it
	 *                    found and verified.
	 * @return array<int, array<string, mixed>>|WP_Error
	 */
	public function fetch( string $url ): array|WP_Error {
		$validated = $this->validate_source_url( $url );

		if ( is_wp_error( $validated ) ) {
			return new WP_Error( 'daymark_subscription_invalid_feed_url', $validated->get_error_message() );
		}

		$url  = esc_url_raw( trim( $url ) );
		$body = $this->fetch_page( $url );

		if ( is_wp_error( $body ) ) {
			return new WP_Error( 'daymark_subscription_mf2_fetch_failed', $body->get_error_message() );
		}

		return $this->parse_body( $body, $url );
	}

	/**
	 * Parse a page or mf2 JSON body that was already fetched into raw
	 * items, the same way fetch() does after its own request. Public so the
	 * built-in Webmention receiver (Daymark_Webmention_Receiver) can read
	 * the source page it already fetched to verify the link, without a
	 * second request.
	 *
	 * @param string $body Fetched page HTML or mf2 JSON.
	 * @param string $url  URL the body came from (relative URLs resolve against it).
	 * @return array<int, array<string, mixed>>
	 */
	public function parse_body( string $body, string $url ): array {
		$json_entries = $this->decode_json_items( $body );

		if ( null !== $json_entries ) {
			$raw_items = array();

			foreach ( $json_entries as $entry ) {
				$raw_items[] = $this->parse_json_entry( $entry, $url );
			}

			return $raw_items;
		}

		// With Parse This active, its full mf2 parser reads the page this
		// method already fetched: implied properties, nested authors and the
		// feed's own author inherited by each entry. Daymark's own scanner
		// below is the fallback whenever it isn't installed or finds nothing.
		$parse_this_items = $this->parse_with_parse_this( $body, $url );

		if ( null !== $parse_this_items ) {
			return $parse_this_items;
		}

		$entries = $this->find_elements_by_class( $body, 'h-entry' );

		if ( empty( $entries ) ) {
			return array();
		}

		$raw_items = array();

		foreach ( $entries as $entry ) {
			$raw_items[] = $this->parse_entry( $entry['outer_html'], $url );
		}

		return $raw_items;
	}

	/**
	 * The inner HTML of the first element carrying a class token anywhere in
	 * some HTML, with nesting balanced the same way entry parsing does.
	 * Public for the Webmention receiver, which reads a source page's
	 * e-content and author even when the theme never added an h-entry
	 * wrapper.
	 *
	 * @param string $html        HTML.
	 * @param string $class_token Class token, e.g. 'e-content'.
	 * @return string Inner HTML, or ''.
	 */
	public function first_class_inner_html( string $html, string $class_token ): string {
		$matches = $this->find_elements_by_class( $html, $class_token );

		return (string) ( $matches[0]['inner_html'] ?? '' );
	}

	/**
	 * Map one raw h-entry item to Daymark's source-agnostic post shape — the
	 * same eight-key shape Daymark_Subscription_Source_Feed::normalize()
	 * produces, so ingest code never needs to know which source produced an
	 * item.
	 *
	 * `post_format` is derived primarily from explicit u-photo/u-video/
	 * u-audio counts, matching how the feed source weighs media — an
	 * h-entry carrying both, say, u-in-reply-to and u-photo still gets an
	 * `image` post_format, since Daymark's post_format vocabulary is about
	 * a Timeline card's visual treatment first. Only once media resolves to
	 * nothing (`standard`) does the entry's own mf2 post type get a say
	 * (issue #292): a `reply`/`rsvp` promotes to `note`, the same
	 * "confirmed format, but only as a fallback" precedent
	 * DAYMARK_NOTE_POST_TYPES's own docblock explains — see that constant.
	 *
	 * @param array<string, mixed> $raw_item One item from fetch()'s raw result.
	 * @return array<string, mixed> Source-agnostic normalized post data.
	 */
	public function normalize( array $raw_item ): array {
		$title = sanitize_text_field( (string) ( $raw_item['name'] ?? '' ) );

		if ( '' === $title ) {
			$title = $this->fallback_title_for_post_type( (string) ( $raw_item['post_type'] ?? '' ) );
		}

		$author       = sanitize_text_field( (string) ( $raw_item['author_name'] ?? '' ) );
		$permalink    = esc_url_raw( (string) ( $raw_item['permalink'] ?? '' ) );
		$published_at = $this->sanitize_datetime( (string) ( $raw_item['published'] ?? '' ) );

		$summary = (string) ( $raw_item['summary'] ?? '' );

		// Same placeholder guard the feed/WordPress/Friends sources apply to
		// their own manual excerpt field — an explicit `p-summary` is just
		// as capable of carrying a leftover reminder value ("Excerpt",
		// never replaced before publishing) as a raw post_excerpt is; see
		// Daymark_Subscription_Content_Sniffer::is_placeholder_excerpt()'s
		// own docblock.
		if (
			'' === trim( wp_strip_all_tags( $summary ) )
			|| Daymark_Subscription_Content_Sniffer::is_placeholder_excerpt( wp_strip_all_tags( $summary ) )
		) {
			$summary = (string) ( $raw_item['content_html'] ?? '' );
		}

		$excerpt = sanitize_text_field( wp_trim_words( wp_strip_all_tags( $summary ), 40 ) );

		$photos = is_array( $raw_item['photos'] ?? null ) ? array_values( array_filter( $raw_item['photos'] ) ) : array();
		$videos = is_array( $raw_item['videos'] ?? null ) ? array_values( array_filter( $raw_item['videos'] ) ) : array();
		$audios = is_array( $raw_item['audios'] ?? null ) ? array_values( array_filter( $raw_item['audios'] ) ) : array();

		if ( count( $videos ) > 0 ) {
			$post_format = 'video';
		} elseif ( count( $audios ) > 0 ) {
			$post_format = 'audio';
		} elseif ( count( $photos ) > 1 ) {
			$post_format = 'gallery';
		} elseif ( count( $photos ) > 0 ) {
			$post_format = 'image';
		} else {
			$post_format = 'standard';

			if ( in_array( (string) ( $raw_item['post_type'] ?? '' ), self::DAYMARK_NOTE_POST_TYPES, true ) ) {
				$post_format = 'note';
			}
		}

		return array(
			'title'              => $title,
			'excerpt'            => $excerpt,
			'author'             => $author,
			'published_at'       => $published_at,
			'permalink'          => $permalink,
			'post_format'        => $post_format,
			'featured_image_url' => $photos[0] ?? '',
			'raw_media'          => array_values( array_merge( $photos, $videos, $audios ) ),
			// A gallery's own photos, in order, for its Timeline card's 2x2 grid.
			'gallery_images'     => 'gallery' === $post_format ? Daymark_Subscription_Content_Sniffer::gallery_images( '', $photos ) : array(),
			// The other sites this post links to (issue #623).
			'linked_sites'       => Daymark_Link_Notes::sites_for_item( $permalink, (string) ( $raw_item['content_html'] ?? '' ) ),
		) + Daymark_Subscription_Interaction::sanitize(
			// What this post does to another post (issue #168): the card's
			// context line and the post view's preview.
			(string) ( $raw_item['post_type'] ?? '' ),
			(string) ( $raw_item['interaction_url'] ?? '' ),
			(string) ( $raw_item['rsvp'] ?? '' )
		);
	}

	/**
	 * Parse one h-entry element's outer HTML into a raw item.
	 *
	 * @param string $entry_html This entry's own outer HTML.
	 * @param string $base_url   Page URL the entry was found on (relative
	 *                           `href`/`src` values are resolved against it).
	 * @return array<string, mixed>
	 */
	private function parse_entry( string $entry_html, string $base_url ): array {
		// A nested compound object (an author h-card, a quoted h-cite) has
		// its own separate property namespace — its p-name/u-photo belong to
		// it, not to the outer entry. detect_post_type() below still needs
		// the unstripped $entry_html, since a post-type class like
		// u-repost-of commonly sits on the very same element as a nested
		// h-cite, but every entry-level property lookup here uses this
		// scoped copy so e.g. an author's own avatar photo is never picked
		// up as one of the entry's own u-photo values.
		$scoped_html = $this->strip_nested_compound_objects( $entry_html );

		$name    = $this->first_property_text( $scoped_html, 'p-name' );
		$summary = $this->first_property_text( $scoped_html, 'p-summary' );

		$content_matches = $this->find_elements_by_class( $scoped_html, 'e-content' );
		$content_html    = $content_matches[0]['inner_html'] ?? '';

		$url_matches = $this->find_elements_by_class( $scoped_html, 'u-url' );
		$permalink   = isset( $url_matches[0] ) ? $this->resolve_href_attribute( $url_matches[0], $base_url ) : '';

		$published_matches = $this->find_elements_by_class( $scoped_html, 'dt-published' );
		$published         = isset( $published_matches[0] ) ? $this->extract_datetime_value( $published_matches[0] ) : '';

		$photos = $this->resolve_media_urls( $scoped_html, 'u-photo', $base_url );
		$videos = $this->resolve_media_urls( $scoped_html, 'u-video', $base_url );
		$audios = $this->resolve_media_urls( $scoped_html, 'u-audio', $base_url );

		$author_matches = $this->find_elements_by_class( $entry_html, 'h-card' );
		$author_name    = isset( $author_matches[0] ) ? $this->first_property_text( $author_matches[0]['inner_html'], 'p-name' ) : '';

		if ( '' === $author_name && isset( $author_matches[0] ) ) {
			$author_name = $this->plain_text( $author_matches[0]['inner_html'] );
		}

		$post_type = $this->detect_post_type( $entry_html );

		// A reference property (u-in-reply-to, u-repost-of, ...) often sits
		// on the same element as a nested h-cite, so read it from the
		// unstripped entry, like detect_post_type() does.
		$interaction_url = isset( self::REFERENCE_CLASSES[ $post_type ] )
			? $this->reference_url( $entry_html, self::REFERENCE_CLASSES[ $post_type ], $base_url )
			: '';

		return array(
			'name'            => $name,
			'summary'         => $summary,
			'content_html'    => $content_html,
			'permalink'       => $permalink,
			'published'       => $published,
			'author_name'     => $author_name,
			'photos'          => $photos,
			'videos'          => $videos,
			'audios'          => $audios,
			'post_type'       => $post_type,
			'interaction_url' => $interaction_url,
			'rsvp'            => 'rsvp' === $post_type ? $this->rsvp_value( $entry_html ) : '',
		);
	}

	/**
	 * The IndieWeb post-type-discovery algorithm, reduced to the fixed
	 * priority order Daymark needs: the first matching class token found
	 * anywhere in the entry wins. An entry matching none of these is a plain
	 * article/note — the two are not distinguished since neither has a
	 * dedicated Daymark post_format.
	 *
	 * @param string $entry_html This entry's own outer HTML.
	 * @return string One of 'rsvp'|'reply'|'repost'|'like'|'bookmark'|'note'.
	 */
	private function detect_post_type( string $entry_html ): string {
		foreach ( self::POST_TYPE_CLASSES as $type => $class_token ) {
			if ( ! empty( $this->find_elements_by_class( $entry_html, $class_token ) ) ) {
				return $type;
			}
		}

		return 'note';
	}

	/**
	 * Find a `<link rel="alternate" type="application/mf2+json">` in a
	 * page's HTML (issue #343) — the structured JSON feed a site running the
	 * MF2 Feed WordPress plugin (or any other producer of the same
	 * microformats2-parser JSON convention) advertises.
	 *
	 * @param string $html     Fetched page HTML.
	 * @param string $base_url Page URL the HTML was fetched from (a
	 *                         relative `href` is resolved against it).
	 * @return string Absolute, sanitized JSON feed URL, or '' if none is advertised.
	 */
	private function find_json_feed_link( string $html, string $base_url ): string {
		foreach ( Daymark_Subscription_Link_Tags::read( $html ) as $attrs ) {
			$rel = strtolower( (string) ( $attrs['rel'] ?? '' ) );

			if ( ! in_array( 'alternate', preg_split( '/\s+/', trim( $rel ) ), true ) ) {
				continue;
			}

			$type = strtolower( (string) ( $attrs['type'] ?? '' ) );

			if ( 'application/mf2+json' !== $type ) {
				continue;
			}

			$href = (string) ( $attrs['href'] ?? '' );

			if ( '' === $href ) {
				continue;
			}

			return esc_url_raw( WP_Http::make_absolute_url( $href, $base_url ) );
		}

		return '';
	}

	/**
	 * Actively confirm a discovered JSON feed URL actually returns the
	 * expected `{"items": [...]}` shape before preferring it over the HTML
	 * page — the same "don't trust the tag's mere presence" precedent
	 * Daymark_Subscription_Source_WordPress::discover() already established
	 * for `wp/v2/posts` (a site can advertise a stale link while the
	 * endpoint itself is disabled, moved, or was never really there).
	 *
	 * @param string $json_url Candidate JSON feed URL found by find_json_feed_link().
	 * @return bool
	 */
	private function verify_json_feed( string $json_url ): bool {
		if ( is_wp_error( $this->validate_source_url( $json_url ) ) ) {
			return false;
		}

		$body = $this->fetch_page( $json_url );

		if ( is_wp_error( $body ) ) {
			return false;
		}

		return null !== $this->decode_json_items( $body );
	}

	/**
	 * Decode a fetched body as a microformats2-parser JSON feed
	 * (`{"items": [...]}`, the same convention the MF2 Feed WordPress plugin
	 * and every generic mf2 JSON parser produce), returning the flat list of
	 * h-entry nodes it contains — an h-feed item's own `children` are
	 * flattened in; a bare top-level h-entry (no h-feed wrapper) is kept
	 * as-is. Returns null when the body isn't recognizable as this shape at
	 * all, the signal fetch()/verify_json_feed() use to fall back to HTML
	 * parsing.
	 *
	 * @param string $body Fetched response body.
	 * @return array<int, array<string, mixed>>|null
	 */
	private function decode_json_items( string $body ): ?array {
		$data = json_decode( trim( $body ), true );

		if ( ! is_array( $data ) || ! isset( $data['items'] ) || ! is_array( $data['items'] ) ) {
			return null;
		}

		$entries = array();

		foreach ( $data['items'] as $item ) {
			if ( ! is_array( $item ) ) {
				continue;
			}

			$types = is_array( $item['type'] ?? null ) ? $item['type'] : array();

			if ( in_array( 'h-feed', $types, true ) ) {
				foreach ( ( is_array( $item['children'] ?? null ) ? $item['children'] : array() ) as $child ) {
					if ( is_array( $child ) ) {
						$entries[] = $child;
					}
				}

				continue;
			}

			if ( in_array( 'h-entry', $types, true ) ) {
				$entries[] = $item;
			}
		}

		return $entries;
	}

	/**
	 * Map one JSON-parsed h-entry node into the same raw-item shape
	 * parse_entry() produces from HTML — so normalize() needs no changes at
	 * all to consume either.
	 *
	 * MF2 Feed's own auto-generated feed (confirmed against its public
	 * source) never populates `photo`/`video`/`audio` or any of the
	 * reply/like/repost/bookmark/rsvp properties — only a single `featured`
	 * image URL — so a JSON-derived entry's own post_format/post_type
	 * detection is correspondingly narrower than an HTML-scraped one's for
	 * that specific plugin; the property-based detection here still applies
	 * generically for any other, more complete mf2 JSON producer that does
	 * populate them.
	 *
	 * @param array<string, mixed> $entry    One h-entry node from decode_json_items().
	 * @param string               $base_url Feed URL the entry was found on
	 *                                       (a relative `url`/media value is
	 *                                       resolved against it).
	 * @return array<string, mixed>
	 */
	private function parse_json_entry( array $entry, string $base_url ): array {
		$properties = is_array( $entry['properties'] ?? null ) ? $entry['properties'] : array();

		$permalink = $this->first_json_value( $properties, 'url' );

		if ( '' === $permalink ) {
			$permalink = $this->first_json_value( $properties, 'uid' );
		}

		if ( '' !== $permalink ) {
			$permalink = esc_url_raw( WP_Http::make_absolute_url( $permalink, $base_url ) );
		}

		$author_name = '';
		$author_raw  = $properties['author'][0] ?? null;

		if ( is_array( $author_raw ) && is_array( $author_raw['properties'] ?? null ) ) {
			$author_name = $this->first_json_value( $author_raw['properties'], 'name' );
		}

		$photos = $this->json_media_urls( $properties, 'photo', $base_url );

		$featured  = $this->first_json_value( $properties, 'featured' );
		$post_type = $this->detect_json_post_type( $properties );

		if ( '' !== $featured ) {
			$featured = esc_url_raw( WP_Http::make_absolute_url( $featured, $base_url ) );

			if ( ! in_array( $featured, $photos, true ) ) {
				array_unshift( $photos, $featured );
			}
		}

		return array(
			'name'            => $this->first_json_value( $properties, 'name' ),
			'summary'         => $this->first_json_value( $properties, 'summary' ),
			'content_html'    => $this->first_json_html_value( $properties, 'content' ),
			'permalink'       => $permalink,
			'published'       => $this->first_json_value( $properties, 'published' ),
			'author_name'     => sanitize_text_field( $author_name ),
			'photos'          => $photos,
			'videos'          => $this->json_media_urls( $properties, 'video', $base_url ),
			'audios'          => $this->json_media_urls( $properties, 'audio', $base_url ),
			'post_type'       => $post_type,
			'interaction_url' => isset( self::REFERENCE_PROPERTIES[ $post_type ] ) ? $this->json_reference_url( $properties, self::REFERENCE_PROPERTIES[ $post_type ], $base_url ) : '',
			'rsvp'            => $this->first_json_value( $properties, 'rsvp' ),
		);
	}

	/**
	 * The IndieWeb post-type-discovery algorithm applied to a JSON-parsed
	 * h-entry's own properties (issue #343) — the property-based equivalent
	 * of detect_post_type()'s HTML-class-based detection, same fixed
	 * priority order (see POST_TYPE_JSON_PROPERTIES).
	 *
	 * @param array<string, mixed> $properties This entry's own `properties` object.
	 * @return string One of 'rsvp'|'reply'|'repost'|'like'|'bookmark'|'note'.
	 */
	private function detect_json_post_type( array $properties ): string {
		foreach ( self::POST_TYPE_JSON_PROPERTIES as $type => $property_key ) {
			if ( ! empty( $properties[ $property_key ] ) ) {
				return $type;
			}
		}

		return 'note';
	}

	/**
	 * A JSON mf2 reference property's URL — either a bare URL or a nested
	 * h-cite whose own `url` names the cited post.
	 *
	 * @param array<string, mixed> $properties Entry `properties` object.
	 * @param string               $key        Property name, e.g. 'in-reply-to'.
	 * @param string               $base_url   Feed URL, for a relative value.
	 * @return string
	 */
	private function json_reference_url( array $properties, string $key, string $base_url ): string {
		$value = $properties[ $key ][0] ?? null;

		if ( is_array( $value ) ) {
			$value = $value['properties']['url'][0] ?? ( $value['value'] ?? null );
		}

		if ( ! is_string( $value ) || '' === trim( $value ) ) {
			return '';
		}

		$url    = WP_Http::make_absolute_url( trim( $value ), $base_url );
		$scheme = strtolower( (string) wp_parse_url( $url, PHP_URL_SCHEME ) );

		return in_array( $scheme, array( 'http', 'https' ), true ) ? esc_url_raw( $url ) : '';
	}

	/**
	 * Read a page's h-entries with Parse This, when it is active.
	 *
	 * Parse This parses the HTML fetch() already downloaded and makes no
	 * request of its own (see Daymark_Parse_This::parse_html()). Its jf2
	 * entries are mapped onto the same raw-item shape parse_entry()
	 * produces, so normalize() treats both alike.
	 *
	 * @param string $html     Page HTML.
	 * @param string $base_url Page URL.
	 * @return array<int, array<string, mixed>>|null Raw items, or null to
	 *                                                 fall back to Daymark's
	 *                                                 own scanner.
	 */
	private function parse_with_parse_this( string $html, string $base_url ): ?array {
		$jf2 = Daymark_Parse_This::parse_html( $html, $base_url, 'feed' );

		// Only microformats count here. A page with none gets a single item
		// built from its meta tags, which is not a feed of posts.
		if ( null === $jf2 || 'mf2+html' !== (string) ( $jf2['_source_format'] ?? '' ) ) {
			return null;
		}

		$entries = is_array( $jf2['items'] ?? null ) ? $jf2['items'] : array();

		if ( empty( $entries ) && 'entry' === ( $jf2['type'] ?? '' ) ) {
			// A single h-entry page rather than an h-feed.
			$entries = array( $jf2 );
		}

		$raw_items = array();

		foreach ( $entries as $entry ) {
			if ( ! is_array( $entry ) || 'entry' !== ( $entry['type'] ?? 'entry' ) ) {
				continue;
			}

			$raw_items[] = $this->raw_item_from_jf2( $entry, $base_url );
		}

		return empty( $raw_items ) ? null : $raw_items;
	}

	/**
	 * Map one Parse This jf2 entry onto parse_entry()'s raw-item shape.
	 *
	 * @param array<string, mixed> $entry    jf2 entry (always_arrays on).
	 * @param string               $base_url Page URL, for relative URLs.
	 * @return array<string, mixed>
	 */
	private function raw_item_from_jf2( array $entry, string $base_url ): array {
		$permalink = Daymark_Parse_This::urls( $entry, 'url', $base_url )[0] ?? '';

		if ( '' === $permalink ) {
			$permalink = Daymark_Parse_This::urls( $entry, 'uid', $base_url )[0] ?? '';
		}

		$photos = Daymark_Parse_This::urls( $entry, 'photo', $base_url );

		foreach ( Daymark_Parse_This::urls( $entry, 'featured', $base_url ) as $featured ) {
			if ( ! in_array( $featured, $photos, true ) ) {
				array_unshift( $photos, $featured );
			}
		}

		// Parse This runs the full post type discovery algorithm; Daymark
		// only distinguishes the reaction types POST_TYPE_CLASSES lists.
		$post_type = sanitize_key( (string) ( $entry['post-type'] ?? '' ) );

		if ( ! isset( self::POST_TYPE_CLASSES[ $post_type ] ) ) {
			$post_type = 'note';
		}

		// Parse This fills `summary` from the content's text when a post has
		// none, which for a photo post is the image's address. Keep only a
		// summary the post wrote itself; normalize() falls back to content.
		$summary = Daymark_Parse_This::text( $entry, 'summary' );

		if ( Daymark_Parse_This::text( $entry, 'content' ) === $summary ) {
			$summary = '';
		}

		return array(
			'name'            => Daymark_Parse_This::text( $entry, 'name' ),
			'summary'         => $summary,
			'content_html'    => wp_kses_post( Daymark_Parse_This::content_html( $entry ) ),
			'permalink'       => $permalink,
			'published'       => Daymark_Parse_This::text( $entry, 'published' ),
			'author_name'     => Daymark_Parse_This::author_name( $entry ),
			'photos'          => $photos,
			'videos'          => Daymark_Parse_This::urls( $entry, 'video', $base_url ),
			'audios'          => Daymark_Parse_This::urls( $entry, 'audio', $base_url ),
			'post_type'       => $post_type,
			'interaction_url' => isset( self::REFERENCE_PROPERTIES[ $post_type ] ) ? ( Daymark_Parse_This::urls( $entry, self::REFERENCE_PROPERTIES[ $post_type ], $base_url )[0] ?? '' ) : '',
			'rsvp'            => Daymark_Parse_This::text( $entry, 'rsvp' ),
		);
	}

	/**
	 * First value of a JSON mf2 property that is a plain string (name, url,
	 * uid, summary, published, featured, ...) — mf2 JSON properties are
	 * always arrays even when single-valued.
	 *
	 * @param array<string, mixed> $properties Entry (or nested h-card) `properties` object.
	 * @param string               $key        Property name, e.g. 'name'.
	 * @return string
	 */
	private function first_json_value( array $properties, string $key ): string {
		$value = $properties[ $key ][0] ?? null;

		return is_string( $value ) ? trim( $value ) : '';
	}

	/**
	 * First value of a JSON mf2 property that may carry an HTML variant —
	 * `content` is conventionally `{"html": ..., "value": ...}`, though a
	 * bare string is tolerated too.
	 *
	 * @param array<string, mixed> $properties Entry `properties` object.
	 * @param string               $key        Property name, e.g. 'content'.
	 * @return string
	 */
	private function first_json_html_value( array $properties, string $key ): string {
		$value = $properties[ $key ][0] ?? null;

		if ( is_array( $value ) && isset( $value['html'] ) && is_string( $value['html'] ) ) {
			return $value['html'];
		}

		return is_string( $value ) ? $value : '';
	}

	/**
	 * Every URL in a JSON mf2 media property (`photo`/`video`/`audio`) — each
	 * value is either a bare URL string or, per the mf2 JSON extension for a
	 * captioned media value, `{"value": "...", "alt": "..."}`.
	 *
	 * @param array<string, mixed> $properties Entry `properties` object.
	 * @param string               $key        Property name, e.g. 'photo'.
	 * @param string               $base_url   Feed URL the entry was found on.
	 * @return string[]
	 */
	private function json_media_urls( array $properties, string $key, string $base_url ): array {
		$values = is_array( $properties[ $key ] ?? null ) ? $properties[ $key ] : array();
		$urls   = array();

		foreach ( $values as $value ) {
			if ( is_string( $value ) ) {
				$url = $value;
			} elseif ( is_array( $value ) && isset( $value['value'] ) && is_string( $value['value'] ) ) {
				$url = $value['value'];
			} else {
				continue;
			}

			$url = trim( $url );

			if ( '' !== $url ) {
				$urls[] = esc_url_raw( WP_Http::make_absolute_url( $url, $base_url ) );
			}
		}

		return $urls;
	}

	/**
	 * A fallback title for a post type whose h-entry conventionally carries
	 * no `p-name` at all (e.g. a bare "like of" has no name distinct from
	 * its target) — better than an empty title for a Timeline card. An
	 * ordinary article/note entry (post_type 'note') gets no fallback here;
	 * normalize()'s caller falls back to a timestamp, same as an untitled
	 * Mark would.
	 *
	 * @param string $post_type One of detect_post_type()'s return values.
	 * @return string
	 */
	private function fallback_title_for_post_type( string $post_type ): string {
		$labels = array(
			'rsvp'     => __( 'RSVP', 'daymark' ),
			'reply'    => __( 'Reply', 'daymark' ),
			'repost'   => __( 'Reblog', 'daymark' ),
			'like'     => __( 'Like', 'daymark' ),
			'bookmark' => __( 'Bookmark', 'daymark' ),
		);

		return $labels[ $post_type ] ?? '';
	}

	/**
	 * Plain text of the first element carrying a given mf2 property class
	 * within a fragment, e.g. the `p-name` inside an `h-card`.
	 *
	 * @param string $html        Fragment to search.
	 * @param string $class_token Property class token, e.g. 'p-name'.
	 * @return string
	 */
	private function first_property_text( string $html, string $class_token ): string {
		$matches = $this->find_elements_by_class( $html, $class_token );

		return isset( $matches[0] ) ? $this->plain_text( $matches[0]['inner_html'] ) : '';
	}

	/**
	 * Resolve every element carrying a given media property class (u-photo/
	 * u-video/u-audio) within an entry into an absolute, sanitized URL list.
	 *
	 * @param string $entry_html  This entry's own outer HTML.
	 * @param string $class_token Media property class token.
	 * @param string $base_url    Page URL the entry was found on.
	 * @return string[]
	 */
	private function resolve_media_urls( string $entry_html, string $class_token, string $base_url ): array {
		$urls = array();

		foreach ( $this->find_elements_by_class( $entry_html, $class_token ) as $match ) {
			$src = $this->resolve_media_src( $match, $base_url );

			if ( '' !== $src ) {
				$urls[] = $src;
			}
		}

		return $urls;
	}

	/**
	 * Resolve one matched element's media source: its `src` attribute (an
	 * `<img>`/`<video>`/`<audio>` element), falling back to `href` (an
	 * `<a class="u-photo">` link, a pattern some IndieWeb themes use).
	 *
	 * @param array{tag: string, attrs: string, inner_html: string, outer_html: string} $element Matched element.
	 * @param string                                                                    $base_url Page URL the element was found on.
	 * @return string Absolute, sanitized URL, or '' if neither attribute is present.
	 */
	private function resolve_media_src( array $element, string $base_url ): string {
		$src = $this->get_attribute_value( $element['attrs'], 'src' );

		if ( '' === $src ) {
			$src = $this->get_attribute_value( $element['attrs'], 'href' );
		}

		if ( '' === $src ) {
			return '';
		}

		return esc_url_raw( WP_Http::make_absolute_url( $src, $base_url ) );
	}

	/**
	 * Resolve a matched element's `href` attribute (a `u-url` link) into an
	 * absolute, sanitized URL.
	 *
	 * @param array{tag: string, attrs: string, inner_html: string, outer_html: string} $element Matched element.
	 * @param string                                                                    $base_url Page URL the element was found on.
	 * @return string
	 */
	private function resolve_href_attribute( array $element, string $base_url ): string {
		$href = $this->get_attribute_value( $element['attrs'], 'href' );

		if ( '' === $href ) {
			return '';
		}

		return esc_url_raw( WP_Http::make_absolute_url( $href, $base_url ) );
	}

	/**
	 * The URL a reference property (u-in-reply-to, u-repost-of, ...) names:
	 * the element's own `href`, else, for a nested h-cite, the first
	 * `u-url` inside it.
	 *
	 * @param string $entry_html  This entry's own outer HTML.
	 * @param string $class_token Reference property class token.
	 * @param string $base_url    Page URL the entry was found on.
	 * @return string
	 */
	private function reference_url( string $entry_html, string $class_token, string $base_url ): string {
		$matches = $this->find_elements_by_class( $entry_html, $class_token );

		if ( ! isset( $matches[0] ) ) {
			return '';
		}

		$url = $this->resolve_href_attribute( $matches[0], $base_url );

		if ( '' === $url ) {
			$inner = $this->find_elements_by_class( $matches[0]['inner_html'], 'u-url' );
			$url   = isset( $inner[0] ) ? $this->resolve_href_attribute( $inner[0], $base_url ) : '';
		}

		return $url;
	}

	/**
	 * An RSVP's answer: the `p-rsvp` element's `value` attribute (the
	 * `<data class="p-rsvp" value="yes">` convention), else its text.
	 *
	 * @param string $entry_html This entry's own outer HTML.
	 * @return string
	 */
	private function rsvp_value( string $entry_html ): string {
		$matches = $this->find_elements_by_class( $entry_html, 'p-rsvp' );

		if ( ! isset( $matches[0] ) ) {
			return '';
		}

		$value = $this->get_attribute_value( $matches[0]['attrs'], 'value' );

		return '' !== $value ? $value : $this->plain_text( $matches[0]['inner_html'] );
	}

	/**
	 * Extract a dt-* property's value: its `datetime` attribute (the
	 * standard mf2 convention on a `<time>` element), falling back to a
	 * `title` attribute (the older `<abbr title="...">` convention), falling
	 * back to the element's own plain text.
	 *
	 * @param array{tag: string, attrs: string, inner_html: string, outer_html: string} $element Matched element.
	 * @return string
	 */
	private function extract_datetime_value( array $element ): string {
		$value = $this->get_attribute_value( $element['attrs'], 'datetime' );

		if ( '' === $value ) {
			$value = $this->get_attribute_value( $element['attrs'], 'title' );
		}

		if ( '' === $value ) {
			$value = $this->plain_text( $element['inner_html'] );
		}

		return $value;
	}

	/**
	 * Remove every nested `h-card`/`h-cite` compound object's own outer HTML
	 * from an entry fragment, so a subsequent entry-level property search
	 * (p-name, e-content, u-photo, ...) never picks up a property that
	 * actually belongs to a nested author card or quoted citation — e.g. an
	 * author's own `u-photo` avatar inside `p-author h-card` is never
	 * mistaken for one of the entry's own photos.
	 *
	 * Deliberately narrow to these two common embedded-object types rather
	 * than every possible nested `h-*` class: unlike h-card/h-cite, an
	 * `h-feed` wrapping top-level `h-entry` children is a container
	 * relationship, not a "belongs to a different object" one, and stripping
	 * it would remove the entries themselves.
	 *
	 * @param string $entry_html This entry's own outer HTML.
	 * @return string
	 */
	private function strip_nested_compound_objects( string $entry_html ): string {
		$nested = array_merge(
			$this->find_elements_by_class( $entry_html, 'h-card' ),
			$this->find_elements_by_class( $entry_html, 'h-cite' )
		);

		if ( empty( $nested ) ) {
			return $entry_html;
		}

		$scoped = $entry_html;

		foreach ( $nested as $match ) {
			if ( '' !== $match['outer_html'] ) {
				$scoped = str_replace( $match['outer_html'], '', $scoped );
			}
		}

		return $scoped;
	}

	/**
	 * Find every element in an HTML fragment/document whose `class`
	 * attribute contains a given microformats2 class token (e.g. `h-entry`,
	 * `p-name`, `e-content`), returning each match's own tag name, attribute
	 * string, and inner/outer HTML. A match nested inside an earlier match
	 * is excluded — a `p-name` that happens to appear inside a quoted/nested
	 * h-entry is never picked up for the outer entry, and a nested h-entry
	 * (e.g. a quoted repost) is never counted as a separate top-level entry.
	 *
	 * A deliberately simple, regex-based tag-depth scanner, not a
	 * spec-complete HTML parser. Untrusted external HTML from a subscribed site; a malformed or
	 * pathological document degrades to "fewer/no matches found" rather than
	 * a fatal, since parsing is exception-guarded.
	 *
	 * @param string $html        HTML to scan.
	 * @param string $class_token Microformats2 class token to match, e.g. 'h-entry'.
	 * @return array<int, array{tag: string, attrs: string, inner_html: string, outer_html: string}>
	 */
	private function find_elements_by_class( string $html, string $class_token ): array {
		try {
			return $this->scan_for_class( $html, $class_token );
		} catch ( Throwable $e ) {
			return array();
		}
	}

	/**
	 * The actual scan performed by find_elements_by_class(), split out so
	 * that method can wrap it in one exception guard.
	 *
	 * @param string $html        HTML to scan.
	 * @param string $class_token Microformats2 class token to match.
	 * @return array<int, array{tag: string, attrs: string, inner_html: string, outer_html: string}>
	 */
	private function scan_for_class( string $html, string $class_token ): array {
		if (
			'' === trim( $html )
			|| ! preg_match_all(
				'#<(/?)([a-zA-Z][a-zA-Z0-9]*)((?:\s+[^<>]*?)?)(/?)>#s',
				$html,
				$tags,
				PREG_SET_ORDER | PREG_OFFSET_CAPTURE
			)
		) {
			return array();
		}

		$results = array();
		$stack   = array();

		foreach ( $tags as $tag ) {
			$is_closing = '/' === $tag[1][0];
			$name       = strtolower( $tag[2][0] );
			$attrs      = trim( $tag[3][0] );
			$self_close = '/' === $tag[4][0] || in_array( $name, self::VOID_ELEMENTS, true );
			$start      = (int) $tag[0][1];
			$end        = $start + strlen( $tag[0][0] );

			if ( $is_closing ) {
				for ( $i = count( $stack ) - 1; $i >= 0; $i-- ) {
					if ( $stack[ $i ]['name'] !== $name ) {
						continue;
					}

					$closed = array_splice( $stack, $i );
					$root   = $closed[0];

					if ( $root['matches'] && ! $root['nested'] ) {
						$results[] = array(
							'tag'        => $root['name'],
							'attrs'      => $root['attrs'],
							'inner_html' => substr( $html, $root['content_start'], $start - $root['content_start'] ),
							'outer_html' => substr( $html, $root['start'], $end - $root['start'] ),
						);
					}

					break;
				}

				continue;
			}

			$class         = $this->get_attribute_value( $attrs, 'class' );
			$matches_token = $this->has_class_token( $class, $class_token );

			if ( $self_close ) {
				// A void/self-closing element (most commonly `<img>` for
				// u-photo) can never open a nesting level, but it can still
				// itself carry the class token — it just has no inner HTML,
				// and can never be "nested" since it wasn't pushed on the
				// stack in the first place.
				if ( $matches_token && ! $this->stack_has_match( $stack ) ) {
					$results[] = array(
						'tag'        => $name,
						'attrs'      => $attrs,
						'inner_html' => '',
						'outer_html' => substr( $html, $start, $end - $start ),
					);
				}

				continue;
			}

			$already_nested = $matches_token && $this->stack_has_match( $stack );

			$stack[] = array(
				'name'          => $name,
				'attrs'         => $attrs,
				'start'         => $start,
				'content_start' => $end,
				'matches'       => $matches_token,
				'nested'        => $already_nested,
			);
		}

		return $results;
	}

	/**
	 * Whether any unnested matching frame is already open on the stack —
	 * used to mark a matching element found while already inside another
	 * match as "nested" so it is excluded from the results.
	 *
	 * @param array<int, array{matches: bool, nested: bool}> $stack Current open-tag stack.
	 * @return bool
	 */
	private function stack_has_match( array $stack ): bool {
		foreach ( $stack as $frame ) {
			if ( $frame['matches'] && ! $frame['nested'] ) {
				return true;
			}
		}

		return false;
	}

	/**
	 * Whether a `class` attribute value contains an exact microformats2
	 * class token (space-separated, like every HTML class list).
	 *
	 * @param string $class_attr Raw `class` attribute value.
	 * @param string $token      Token to look for, e.g. 'h-entry'.
	 * @return bool
	 */
	private function has_class_token( string $class_attr, string $token ): bool {
		if ( '' === trim( $class_attr ) ) {
			return false;
		}

		return in_array( $token, preg_split( '/\s+/', trim( $class_attr ) ), true );
	}

	/**
	 * Extract one named attribute's value from a tag's raw attribute text.
	 *
	 * Deliberately a lightweight regex parser rather than DOMDocument, to
	 * go with the regex tag scanner above that hands it this raw text. It
	 * only reads a value written inside quotes.
	 *
	 * @param string $attrs Raw attribute text captured after the tag name.
	 * @param string $name  Attribute name, e.g. 'class', 'href', 'datetime'.
	 * @return string
	 */
	private function get_attribute_value( string $attrs, string $name ): string {
		$pattern = '/\b' . preg_quote( $name, '/' ) . '\s*=\s*"([^"]*)"|\b' . preg_quote( $name, '/' ) . '\s*=\s*\'([^\']*)\'/i';

		if ( ! preg_match( $pattern, $attrs, $match ) ) {
			return '';
		}

		if ( isset( $match[1] ) && '' !== $match[1] ) {
			return html_entity_decode( $match[1], ENT_QUOTES );
		}

		return isset( $match[2] ) ? html_entity_decode( $match[2], ENT_QUOTES ) : '';
	}

	/**
	 * Plain text of an HTML fragment: tags stripped, entities decoded,
	 * sanitized.
	 *
	 * @param string $html Fragment.
	 * @return string
	 */
	private function plain_text( string $html ): string {
		return sanitize_text_field( trim( html_entity_decode( wp_strip_all_tags( $html ), ENT_QUOTES ) ) );
	}

	/**
	 * Extract a document's plain `<title>` tag text, the same way
	 * Daymark_Subscription_Source_Feed::extract_site_title() does, for use
	 * as this source's discover() candidate title.
	 *
	 * @param string $html Fetched page HTML.
	 * @return string
	 */
	private function extract_site_title( string $html ): string {
		if ( ! preg_match( '#<title[^>]*>(.*?)</title>#is', $html, $matches ) ) {
			return '';
		}

		return $this->plain_text( $matches[1] );
	}

	/**
	 * Sanitize a date string (an mf2 `datetime`/`title` attribute value, or
	 * plain text fallback) into a MySQL datetime, tolerating anything
	 * `strtotime()` can parse. Matches
	 * Daymark_Subscription_Source_Feed::sanitize_datetime()'s own logic:
	 * Daymark_Subscription_Post_Type::sanitize_datetime() (the ingest-side
	 * sanitizer normalize() output ultimately passes through) only accepts
	 * an already-MySQL-shaped string, so an ISO 8601 `dt-published` value
	 * must be converted here or it would be silently dropped downstream.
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
	 * Fetch a page's HTML body.
	 *
	 * Delegates to Daymark_Subscription_Html_Cache (issue #137), a static,
	 * request-scoped cache shared across every built-in subscription
	 * source's discovery-time homepage fetch — this is what keeps a single
	 * subscribe-by-URL call to exactly one live request to a given site
	 * regardless of how many sources Daymark_Subscription_Source_Registry
	 * tries before one succeeds.
	 *
	 * @param string $url Already-sanitized, http(s) URL to fetch.
	 * @return string|WP_Error Response body, or a WP_Error describing why
	 *                         the fetch failed (network error, non-2xx
	 *                         status, or a response at/beyond the size cap —
	 *                         a truncated body is discarded rather than
	 *                         treated as complete).
	 */
	private function fetch_page( string $url ) {
		return Daymark_Subscription_Html_Cache::fetch( $url );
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

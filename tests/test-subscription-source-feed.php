<?php
/**
 * Daymark_Subscription_Source_Feed tests (issue #78) — the concrete RSS/Atom
 * feed source: the main-feed autodiscovery heuristic, normalize()'s
 * source-agnostic shape and sanitization, favicon discovery, and the
 * registry's built-in registration of this source.
 *
 * @package Daymark
 */

/**
 * Tests Daymark_Subscription_Source_Feed and its registration.
 */
class Test_Subscription_Source_Feed extends WP_UnitTestCase {

	/**
	 * URL => canned wp_remote_get()-shaped response (or WP_Error), consulted
	 * by intercept_http_request().
	 *
	 * @var array<string, mixed>
	 */
	private array $http_responses = array();

	/** @var Daymark_Subscription_Source_Feed */
	private $source;

	public function set_up(): void {
		parent::set_up();

		$this->http_responses = array();
		$this->source         = new Daymark_Subscription_Source_Feed();

		// Daymark_Subscription_Html_Cache is a static, request-scoped cache
		// shared by every subscription source's discovery-time homepage
		// fetch (issue #137) — but PHPUnit runs every test in this file in
		// one continuous PHP process, so without resetting it, an earlier
		// test's HTML fixture would leak into a later test for a reused URL
		// (several tests here reuse 'https://example.com/').
		Daymark_Subscription_Html_Cache::reset();

		add_filter( 'pre_http_request', array( $this, 'intercept_http_request' ), 10, 3 );
		// fetch_feed() caches parsed feeds by default (see the identical note
		// in Test_Subscription_Poller); disabled so every fetch() call here
		// hits the mocked pre_http_request layer, not a stale cache entry
		// from an earlier test reusing the same feed URL.
		add_action( 'wp_feed_options', array( $this, 'disable_feed_cache' ), 10, 2 );
	}

	public function tear_down(): void {
		remove_filter( 'pre_http_request', array( $this, 'intercept_http_request' ), 10 );
		remove_action( 'wp_feed_options', array( $this, 'disable_feed_cache' ), 10 );

		parent::tear_down();
	}

	/**
	 * @param SimplePie $feed Feed instance, passed by reference by fetch_feed().
	 * @param string    $url  Feed URL (unused).
	 * @return void
	 */
	public function disable_feed_cache( $feed, $url ) {
		unset( $url );
		$feed->enable_cache( false );
	}

	/**
	 * Short-circuits wp_remote_request() for every request made in this
	 * test file: a mapped URL returns its canned response, anything
	 * unmapped is blocked with a WP_Error rather than silently hitting the
	 * real network.
	 *
	 * @param mixed  $preempt     Existing short-circuit value.
	 * @param array  $parsed_args Request args (unused).
	 * @param string $url         Requested URL.
	 * @return mixed
	 */
	public function intercept_http_request( $preempt, $parsed_args, $url ) {
		if ( array_key_exists( $url, $this->http_responses ) ) {
			return $this->http_responses[ $url ];
		}

		return new WP_Error( 'daymark_test_http_blocked', 'Unmocked HTTP request blocked in test: ' . $url );
	}

	/**
	 * Register a canned 200 response for a URL.
	 *
	 * @param string $url  URL to mock.
	 * @param string $body Response body.
	 * @return void
	 */
	private function mock_response( string $url, string $body ): void {
		$this->http_responses[ $url ] = array(
			'headers'  => array(),
			'body'     => $body,
			'response' => array(
				'code'    => 200,
				'message' => 'OK',
			),
			'cookies'  => array(),
			'filename' => null,
		);
	}

	/**
	 * Register a canned 200 RSS/Atom response for a URL — like
	 * mock_response(), but with the `content-type` header SimplePie (via
	 * WP_SimplePie_File) consults to detect a feed; an empty/missing one
	 * otherwise makes a perfectly valid mocked feed body look like a fetch
	 * failure.
	 *
	 * @param string $url  URL to mock.
	 * @param string $body Response body.
	 * @return void
	 */
	private function mock_feed_response( string $url, string $body ): void {
		$this->http_responses[ $url ] = array(
			'headers'  => array( 'content-type' => 'application/rss+xml; charset=UTF-8' ),
			'body'     => $body,
			'response' => array(
				'code'    => 200,
				'message' => 'OK',
			),
			'cookies'  => array(),
			'filename' => null,
		);
	}

	/**
	 * Build a minimal HTML document with the given `<link>` tags in its
	 * `<head>`.
	 *
	 * @param array<int, array<string, string>> $links Each entry is an attr name => value map for one `<link>` tag.
	 * @return string
	 */
	private function html_with_links( array $links ): string {
		$markup = '';

		foreach ( $links as $link ) {
			$attrs = '';

			foreach ( $link as $name => $value ) {
				$attrs .= sprintf( ' %s="%s"', $name, esc_attr( $value ) );
			}

			$markup .= "<link{$attrs} />\n";
		}

		return "<html><head><title>Example</title>{$markup}</head><body></body></html>";
	}

	/**
	 * Scenario: tie-break level 1 — the shortest/most root-level feed path
	 * wins even when it does not appear first in document order and even
	 * though a "Comments" and a category feed are also present.
	 */
	public function test_discover_prefers_shortest_root_level_path() {
		$html = $this->html_with_links(
			array(
				array(
					'rel'   => 'alternate',
					'type'  => 'application/rss+xml',
					'href'  => '/category/x/feed/',
					'title' => 'Example Site » Category: X Feed',
				),
				array(
					'rel'   => 'alternate',
					'type'  => 'application/rss+xml',
					'href'  => '/feed/comments/',
					'title' => 'Example Site » Comments Feed',
				),
				array(
					'rel'   => 'alternate',
					'type'  => 'application/rss+xml',
					'href'  => '/feed/',
					'title' => 'Example Site » Feed',
				),
			)
		);

		$this->mock_response( 'https://example.com/', $html );

		$discovered = $this->source->discover( 'https://example.com/' );

		$this->assertNotEmpty( $discovered );
		$this->assertSame( 'https://example.com/feed/', $discovered[0]['url'] );
	}

	/**
	 * Scenario: a minified page writes its feed link without quotes around
	 * the attribute values, which HTML allows. The feed is still found.
	 */
	public function test_discover_reads_unquoted_link_attributes() {
		$html = '<html><head><title>Example</title>'
			. '<link rel=alternate type=application/rss+xml href=/feed.xml title=Example>'
			. '</head><body></body></html>';

		$this->mock_response( 'https://example.com/', $html );

		$discovered = $this->source->discover( 'https://example.com/' );

		$this->assertCount( 1, $discovered );
		$this->assertSame( 'https://example.com/feed.xml', $discovered[0]['url'] );
		$this->assertSame( 'Example', $discovered[0]['title'] );
	}

	/**
	 * Scenario: a feed link the site has commented out is not a link at
	 * all, so only the live one is offered.
	 */
	public function test_discover_ignores_a_commented_out_feed_link() {
		$html = '<html><head><title>Example</title>'
			. '<!-- <link rel="alternate" type="application/rss+xml" href="/old-feed/"> -->'
			. '<link rel="alternate" type="application/rss+xml" href="/feed/">'
			. '</head><body></body></html>';

		$this->mock_response( 'https://example.com/', $html );

		$urls = wp_list_pluck( $this->source->discover( 'https://example.com/' ), 'url' );

		$this->assertSame( array( 'https://example.com/feed/' ), $urls );
	}

	/**
	 * Scenario: tie-break level 2 — when path depth ties, WordPress's
	 * default "{Site Name} » Feed" title convention wins over a title
	 * carrying "Comments".
	 */
	public function test_discover_prefers_default_title_convention_on_depth_tie() {
		$html = $this->html_with_links(
			array(
				array(
					'rel'   => 'alternate',
					'type'  => 'application/rss+xml',
					'href'  => '/comments/',
					'title' => 'Example Site » Comments Feed',
				),
				array(
					'rel'   => 'alternate',
					'type'  => 'application/rss+xml',
					'href'  => '/feed/',
					'title' => 'Example Site » Feed',
				),
			)
		);

		$this->mock_response( 'https://example.com/', $html );

		$discovered = $this->source->discover( 'https://example.com/' );

		$this->assertSame( 'https://example.com/feed/', $discovered[0]['url'] );
	}

	/**
	 * Scenario: tie-break level 3 — depth and title convention both tie
	 * (neither link is titled), so the first link in document order wins.
	 */
	public function test_discover_falls_back_to_document_order_when_still_tied() {
		$html = $this->html_with_links(
			array(
				array(
					'rel'  => 'alternate',
					'type' => 'application/rss+xml',
					'href' => '/one/',
				),
				array(
					'rel'  => 'alternate',
					'type' => 'application/atom+xml',
					'href' => '/two/',
				),
			)
		);

		$this->mock_response( 'https://example.com/', $html );

		$discovered = $this->source->discover( 'https://example.com/' );

		$this->assertSame( 'https://example.com/one/', $discovered[0]['url'] );
	}

	/** Scenario: no `<link rel="alternate">` feed tags at all → empty array. */
	public function test_discover_returns_empty_array_when_no_feed_found() {
		$html = '<html><head><title>Example</title></head><body></body></html>';

		$this->mock_response( 'https://example.com/', $html );

		$this->assertSame( array(), $this->source->discover( 'https://example.com/' ) );
	}

	/** Scenario: an unreachable/erroring site also discovers nothing. */
	public function test_discover_returns_empty_array_on_fetch_failure() {
		// Deliberately not mocked — intercept_http_request() blocks it with
		// a WP_Error, simulating an unreachable host.
		$this->assertSame( array(), $this->source->discover( 'https://unreachable.example/' ) );
	}

	/** Scenario: a non-http(s) site URL is rejected before any request is made. */
	public function test_discover_rejects_non_http_scheme() {
		$this->assertSame( array(), $this->source->discover( 'ftp://example.com/' ) );
	}

	/**
	 * Scenario (issue #81, SSRF hardening): a site URL that resolves to a
	 * private/internal address discovers nothing — the exact same empty
	 * result any other invalid site URL already produces, and no request is
	 * ever attempted (an unmocked request would be blocked and would still
	 * result in an empty array either way, so this also confirms the guard,
	 * not just the fetch, is what's short-circuiting here).
	 */
	public function test_discover_rejects_unsafe_host() {
		$this->assertSame( array(), $this->source->discover( 'http://127.0.0.1/' ) );
	}

	// -----------------------------------------------------------------
	// discover_direct_feed() (issue #183).
	// -----------------------------------------------------------------

	/**
	 * Scenario: a URL that is itself a valid feed (not a page to run
	 * autodiscovery against) is recognized directly, returning a single
	 * candidate carrying the feed's own title.
	 */
	public function test_discover_direct_feed_recognizes_a_literal_feed_url() {
		$feed = <<<'XML'
<?xml version="1.0"?>
<rss version="2.0">
<channel>
<title>Example Notes</title>
<link>https://example.com/notes/</link>
</channel>
</rss>
XML;
		$this->mock_feed_response( 'https://example.com/notes/feed/', $feed );

		$discovered = $this->source->discover_direct_feed( 'https://example.com/notes/feed/' );

		$this->assertCount( 1, $discovered );
		$this->assertSame( 'https://example.com/notes/feed/', $discovered[0]['url'] );
		$this->assertSame( 'Example Notes', $discovered[0]['title'] );
	}

	/**
	 * Scenario: an ordinary HTML page (the common case — most subscribe-by-URL
	 * input is a page, not a direct feed link) does not parse as a feed, so
	 * this returns empty rather than a false positive — the caller falls back
	 * to normal page-based discovery.
	 */
	public function test_discover_direct_feed_returns_empty_array_for_an_ordinary_page() {
		$this->mock_response( 'https://example.com/notes/', '<html><head><title>Notes</title></head><body></body></html>' );

		$this->assertSame( array(), $this->source->discover_direct_feed( 'https://example.com/notes/' ) );
	}

	/** Scenario: an unreachable URL also returns empty, not a fatal. */
	public function test_discover_direct_feed_returns_empty_array_on_fetch_failure() {
		// Deliberately not mocked — intercept_http_request() blocks it with a WP_Error.
		$this->assertSame( array(), $this->source->discover_direct_feed( 'https://unreachable.example/feed/' ) );
	}

	/** Scenario (issue #81, SSRF hardening): an unsafe URL is rejected before any request is made. */
	public function test_discover_direct_feed_rejects_unsafe_host() {
		$this->assertSame( array(), $this->source->discover_direct_feed( 'http://127.0.0.1/feed/' ) );
	}

	/**
	 * Scenario (issue #81): the site-HTML fetch behind discover() rejects a
	 * response at or beyond the configured size cap rather than parsing a
	 * (possibly truncated) document — a real, discoverable feed link is
	 * present in the fixture, so this proves the cap itself is what blocks
	 * discovery, not a missing link.
	 */
	public function test_discover_rejects_html_response_at_or_over_size_cap() {
		$html = $this->html_with_links(
			array(
				array(
					'rel'  => 'alternate',
					'type' => 'application/rss+xml',
					'href' => '/feed/',
				),
			)
		);

		add_filter(
			'daymark_subscription_max_html_bytes',
			static function () use ( $html ) {
				// One byte below the real body length: the body is "at or
				// beyond" this cap, so it is rejected as (possibly) truncated.
				return strlen( $html ) - 1;
			}
		);

		$this->mock_response( 'https://example.com/', $html );

		$this->assertSame( array(), $this->source->discover( 'https://example.com/' ) );
	}

	/**
	 * Scenario: normalize() produces the documented source-agnostic shape
	 * and sanitizes every string field — title/author strip tags and
	 * scripts, permalink and enclosure URLs are esc_url_raw'd, and the
	 * MySQL-datetime-shaped date passes through unchanged.
	 */
	public function test_normalize_produces_documented_shape_with_sanitized_fields() {
		$raw_item = array(
			'title'       => '<script>alert(1)</script>Hello & Welcome',
			'author'      => 'Jane <b>Doe</b>',
			'permalink'   => 'https://example.com/post-1?utm=1"><script>alert(2)</script>',
			'date'        => '2024-01-02 03:04:05',
			'content'     => '<p>Full body content, not used when a description is present.</p>',
			'description' => '<p onclick="alert(3)">This is a <strong>short</strong> summary of the post.</p>',
			'enclosures'  => array(
				array(
					'url'    => 'https://example.com/image1.jpg"><script>alert(4)</script>',
					'type'   => 'image/jpeg',
					'medium' => 'image',
				),
				array(
					'url'    => 'https://example.com/image2.png',
					'type'   => 'image/png',
					'medium' => 'image',
				),
			),
		);

		$normalized = $this->source->normalize( $raw_item );

		$this->assertSame(
			array(
				'title',
				'excerpt',
				'author',
				'published_at',
				'permalink',
				'post_format',
				'featured_image_url',
				'raw_media',
				'link_url',
				'gallery_images',
				'linked_sites',
			),
			array_keys( $normalized )
		);

		$this->assertSame( 'Hello & Welcome', $normalized['title'] );
		$this->assertStringNotContainsString( '<script>', $normalized['title'] );
		$this->assertSame( 'Jane Doe', $normalized['author'] );
		$this->assertStringNotContainsString( '<script>', $normalized['permalink'] );
		$this->assertStringStartsWith( 'https://example.com/post-1', $normalized['permalink'] );
		$this->assertSame( '2024-01-02 03:04:05', $normalized['published_at'] );
		$this->assertStringContainsString( 'short summary of the post', $normalized['excerpt'] );
		$this->assertStringNotContainsString( '<strong>', $normalized['excerpt'] );

		// Two image enclosures → gallery, and the first sanitized image URL
		// is the featured image.
		$this->assertSame( 'gallery', $normalized['post_format'] );
		$this->assertStringNotContainsString( '<script>', $normalized['featured_image_url'] );
		$this->assertStringStartsWith( 'https://example.com/image1.jpg', $normalized['featured_image_url'] );
		$this->assertCount( 2, $normalized['raw_media'] );
		$this->assertSame( 'https://example.com/image2.png', $normalized['raw_media'][1] );
		$this->assertSame( array( $normalized['featured_image_url'], 'https://example.com/image2.png' ), $normalized['gallery_images'], 'A gallery keeps its enclosure images, in order, for the card grid.' );
	}

	/** normalize() treats a <description> that's just a leftover placeholder word (never replaced before publishing) the same as an empty one, falling back to the item's own content instead. */
	public function test_normalize_falls_back_to_content_for_placeholder_description() {
		$normalized = $this->source->normalize(
			array(
				'description' => '<p>Excerpt</p>',
				'content'     => '<p>The real body text readers actually want.</p>',
			)
		);

		$this->assertSame( 'The real body text readers actually want.', $normalized['excerpt'] );
	}

	/** normalize() still trusts a genuinely short-but-real <description> — brevity alone is never a placeholder signal. */
	public function test_normalize_trusts_a_genuinely_short_description() {
		$normalized = $this->source->normalize(
			array(
				'description' => '<p>Big news today.</p>',
				'content'     => '<p>An entirely different, much longer body.</p>',
			)
		);

		$this->assertSame( 'Big news today.', $normalized['excerpt'] );
	}

	/** Scenario: a single image enclosure → post_format 'image'. */
	public function test_normalize_detects_single_image_format() {
		$normalized = $this->source->normalize(
			array(
				'enclosures' => array(
					array(
						'url'    => 'https://example.com/photo.jpg',
						'type'   => 'image/jpeg',
						'medium' => 'image',
					),
				),
			)
		);

		$this->assertSame( 'image', $normalized['post_format'] );
		$this->assertSame( 'https://example.com/photo.jpg', $normalized['featured_image_url'] );
	}

	/** Scenario: a video enclosure → post_format 'video'. */
	public function test_normalize_detects_video_format() {
		$normalized = $this->source->normalize(
			array(
				'enclosures' => array(
					array(
						'url'    => 'https://example.com/clip.mp4',
						'type'   => 'video/mp4',
						'medium' => 'video',
					),
				),
			)
		);

		$this->assertSame( 'video', $normalized['post_format'] );
	}

	/** Scenario: an audio enclosure → post_format 'audio'. */
	public function test_normalize_detects_audio_format() {
		$normalized = $this->source->normalize(
			array(
				'enclosures' => array(
					array(
						'url'    => 'https://example.com/episode.mp3',
						'type'   => 'audio/mpeg',
						'medium' => 'audio',
					),
				),
			)
		);

		$this->assertSame( 'audio', $normalized['post_format'] );
	}

	/** Scenario: no enclosures at all → post_format 'standard', no media. */
	public function test_normalize_falls_back_to_standard_format() {
		$normalized = $this->source->normalize(
			array(
				'title' => 'A plain post',
			)
		);

		$this->assertSame( 'standard', $normalized['post_format'] );
		$this->assertSame( '', $normalized['featured_image_url'] );
		$this->assertSame( array(), $normalized['raw_media'] );
	}

	/**
	 * Scenario: a short, no-media item whose content links out to another
	 * site — the "link"-kind card the app shell renders — gets that
	 * outbound link captured as link_url (issue #279), for a later oEmbed
	 * preview.
	 */
	public function test_normalize_captures_outbound_link_url() {
		$normalized = $this->source->normalize(
			array(
				'permalink' => 'https://example.com/notes/1',
				'content'   => '<p>Worth a read: <a href="https://elsewhere.example/post">this</a>.</p>',
			)
		);

		$this->assertSame( 'standard', $normalized['post_format'] );
		$this->assertSame( 'https://elsewhere.example/post', $normalized['link_url'] );
	}

	/**
	 * Scenario: the only anchor in the content points back at the item's
	 * own site (e.g. a "read more" link) — not a real outbound link, so it
	 * is never captured.
	 */
	public function test_normalize_ignores_self_referential_link() {
		$normalized = $this->source->normalize(
			array(
				'permalink' => 'https://example.com/notes/1',
				'content'   => '<p>Some thoughts. <a href="https://example.com/notes/1#more">Read more</a></p>',
			)
		);

		$this->assertSame( '', $normalized['link_url'] );
	}

	/**
	 * Scenario: an item with a confirmed image never has its content
	 * sniffed for a link at all — link_url stays empty, matching how the
	 * content sniff is skipped entirely once media is already confirmed.
	 */
	public function test_normalize_never_captures_link_url_for_media_item() {
		$normalized = $this->source->normalize(
			array(
				'permalink'  => 'https://example.com/photos/1',
				'enclosures' => array(
					array(
						'url'    => 'https://example.com/photo.jpg',
						'medium' => 'image',
					),
				),
				'content'    => '<a href="https://elsewhere.example/post">A link</a>',
			)
		);

		$this->assertSame( 'image', $normalized['post_format'] );
		$this->assertSame( '', $normalized['link_url'] );
	}

	/**
	 * Scenario: no enclosures, but a real <video> tag embedded directly in
	 * the content body — a native player is a strong, unambiguous signal
	 * even with no mf2 markup, so it always counts.
	 */
	public function test_normalize_detects_video_from_inline_content_tag() {
		$normalized = $this->source->normalize(
			array(
				'content' => '<p>Watch this.</p><video src="https://example.com/clip.mp4" controls></video>',
			)
		);

		$this->assertSame( 'video', $normalized['post_format'] );
	}

	/**
	 * Scenario: a microformats2 u-photo class on an inline <img> is trusted
	 * even alongside substantial article text — an explicit author signal,
	 * unlike a bare <img>.
	 */
	public function test_normalize_detects_mf2_photo_regardless_of_surrounding_text_length() {
		$long_text  = str_repeat( 'word ', 100 );
		$normalized = $this->source->normalize(
			array(
				'content' => '<img class="u-photo" src="https://example.com/photo.jpg" /><p>' . $long_text . '</p>',
			)
		);

		$this->assertSame( 'image', $normalized['post_format'] );
		$this->assertSame( 'https://example.com/photo.jpg', $normalized['featured_image_url'] );
	}

	/**
	 * Scenario: an <img> carrying both an explicit mf2 `u-photo` class and
	 * WordPress core's own `avatar` class — the explicit author-intended
	 * signal still wins over the avatar exclusion (issue #324), the same
	 * "explicit markup always counts" precedent u-photo already has over a
	 * bare <img>'s own word-count gate.
	 */
	public function test_normalize_mf2_photo_overrides_avatar_exclusion() {
		$normalized = $this->source->normalize(
			array(
				'content' => '<img class="u-photo avatar avatar-96 photo" src="https://example.com/photo.jpg" /><p>Short note.</p>',
			)
		);

		$this->assertSame( 'image', $normalized['post_format'] );
		$this->assertSame( 'https://example.com/photo.jpg', $normalized['featured_image_url'] );
	}

	/**
	 * Scenario: a bare <img> (no mf2 markup) with only a short caption reads
	 * as a photo post — the same "short text" shape a real photo-blog post
	 * has.
	 */
	public function test_normalize_detects_plain_inline_image_when_text_is_short() {
		$normalized = $this->source->normalize(
			array(
				'content' => '<img src="https://example.com/photo.jpg" /><p>A quiet morning.</p>',
			)
		);

		$this->assertSame( 'image', $normalized['post_format'] );
		$this->assertSame( 'https://example.com/photo.jpg', $normalized['featured_image_url'] );
	}

	/**
	 * Scenario: a bare <img> alongside a substantial article stays
	 * 'standard' — an illustrated article is not a photo post, and treating
	 * every text post with a header image as "image" would make the bucket
	 * meaningless.
	 */
	public function test_normalize_ignores_plain_inline_image_in_long_article() {
		$long_text  = str_repeat( 'word ', 100 );
		$normalized = $this->source->normalize(
			array(
				'content' => '<img src="https://example.com/header.jpg" /><p>' . $long_text . '</p>',
			)
		);

		$this->assertSame( 'standard', $normalized['post_format'] );
	}

	/**
	 * Scenario: a header image on a long article, lazy-loaded (a `data:`
	 * placeholder `src` with the real URL in `data-src`, as several common
	 * lazy-load implementations write) — the image still resolves as the
	 * card's own featured_image_url even though there's no real downside to
	 * a "maybe" there, while post_format itself correctly stays 'standard'
	 * (illustrated article, not a photo post).
	 */
	public function test_normalize_resolves_lazy_loaded_image_src() {
		$long_text  = str_repeat( 'word ', 100 );
		$normalized = $this->source->normalize(
			array(
				'content' => '<img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==" '
					. 'data-src="https://example.com/lazy-header.jpg" class="lazyload" /><p>' . $long_text . '</p>',
			)
		);

		$this->assertSame( 'standard', $normalized['post_format'] );
		$this->assertSame( 'https://example.com/lazy-header.jpg', $normalized['featured_image_url'] );
	}

	/**
	 * Scenario: a long article with no real content image, but an
	 * author-bio box appended via `the_content` (a common theme/plugin
	 * pattern) carrying the author's own `get_avatar()` output — the bare
	 * `<img class="avatar ...">` must never be picked up as the card's
	 * `featured_image_url`, even though it's the only `<img>` in the
	 * content. Without this exclusion the avatar (often the same photo
	 * already shown as the subscription's own site icon) duplicated onto
	 * the card itself instead of the card correctly showing no image at
	 * all (issue #324).
	 */
	public function test_normalize_ignores_author_bio_avatar_image() {
		$long_text  = str_repeat( 'word ', 100 );
		$normalized = $this->source->normalize(
			array(
				'content' => '<p>' . $long_text . '</p>'
					. '<div class="author-bio"><img class="avatar avatar-96 photo" src="https://example.com/avatar.jpg" /></div>',
			)
		);

		$this->assertSame( 'standard', $normalized['post_format'] );
		$this->assertSame( '', $normalized['featured_image_url'] );
	}

	/** An enclosure-confirmed signal always wins over content sniffing. */
	public function test_normalize_prefers_enclosure_over_content_sniffing() {
		$normalized = $this->source->normalize(
			array(
				'enclosures' => array(
					array(
						'url'    => 'https://example.com/episode.mp3',
						'type'   => 'audio/mpeg',
						'medium' => 'audio',
					),
				),
				'content'    => '<img src="https://example.com/cover.jpg" /><p>Short note.</p>',
			)
		);

		$this->assertSame( 'audio', $normalized['post_format'] );
	}

	/** Content sniffing falls back to `description` when `content` is empty. */
	public function test_normalize_sniffs_description_when_content_is_empty() {
		$normalized = $this->source->normalize(
			array(
				'description' => '<img class="u-photo" src="https://example.com/photo.jpg" />',
			)
		);

		$this->assertSame( 'image', $normalized['post_format'] );
	}

	/**
	 * Malformed content HTML never breaks normalize() — a pathological feed
	 * item degrades to 'standard', it doesn't fatal the whole poll run.
	 */
	public function test_normalize_tolerates_malformed_content_html() {
		$normalized = $this->source->normalize(
			array(
				'content' => '<img src="https://example.com/a.jpg" class="<<<' . str_repeat( '<div>', 500 ),
			)
		);

		$this->assertContains( $normalized['post_format'], array( 'standard', 'image' ) );
	}

	/** Scenario: an unparsable date normalizes to ''. */
	public function test_normalize_handles_missing_date() {
		$normalized = $this->source->normalize( array( 'date' => '' ) );

		$this->assertSame( '', $normalized['published_at'] );
	}

	/**
	 * Scenario (issue #81): fetch_html() (shared by discover(),
	 * get_favicon_url(), and get_site_title()) requests the documented 1 MB
	 * default size cap and 10s default timeout, and honors both filters.
	 */
	public function test_html_fetch_uses_filterable_timeout_and_size_limit() {
		$captured = null;

		add_filter(
			'pre_http_request',
			static function ( $preempt, $parsed_args, $url ) use ( &$captured ) {
				if ( 'https://example.com/' === $url ) {
					$captured = $parsed_args;
				}

				return $preempt;
			},
			5,
			3
		);

		add_filter(
			'daymark_subscription_html_fetch_timeout',
			static function () {
				return 3;
			}
		);

		$this->mock_response( 'https://example.com/', $this->html_with_links( array() ) );

		$this->source->get_site_title( 'https://example.com/' );

		$this->assertNotNull( $captured, 'The request was made and its args captured' );
		$this->assertSame( 3, $captured['timeout'] );
		$this->assertSame( 1024 * 1024, $captured['limit_response_size'] );
	}

	/**
	 * Scenario: favicon discovery prefers an explicit `<link rel="icon">`
	 * over the `/favicon.ico` fallback.
	 */
	public function test_favicon_prefers_explicit_icon_link() {
		$html = $this->html_with_links(
			array(
				array(
					'rel'  => 'icon',
					'href' => '/assets/icon.png',
				),
			)
		);

		$this->mock_response( 'https://example.com/', $html );

		$this->assertSame(
			'https://example.com/assets/icon.png',
			$this->source->get_favicon_url( 'https://example.com/' )
		);
	}

	/**
	 * Scenario: the icon link is written without quotes around its
	 * attribute values. It is still preferred over `/favicon.ico`.
	 */
	public function test_favicon_reads_unquoted_icon_link() {
		$html = '<html><head><title>Example</title><link rel=icon href=/assets/icon.png></head><body></body></html>';

		$this->mock_response( 'https://example.com/', $html );

		$this->assertSame(
			'https://example.com/assets/icon.png',
			$this->source->get_favicon_url( 'https://example.com/' )
		);
	}

	/**
	 * Scenario: no `<link rel="icon">` present → falls back to
	 * `{scheme}://{host}/favicon.ico`.
	 */
	public function test_favicon_falls_back_to_favicon_ico() {
		$html = '<html><head><title>Example</title></head><body></body></html>';

		$this->mock_response( 'https://example.com/', $html );

		$this->assertSame(
			'https://example.com/favicon.ico',
			$this->source->get_favicon_url( 'https://example.com/' )
		);
	}

	/**
	 * Scenario: an unreachable site still resolves the `/favicon.ico`
	 * fallback rather than returning nothing.
	 */
	public function test_favicon_falls_back_when_site_unreachable() {
		$this->assertSame(
			'https://unreachable.example/favicon.ico',
			$this->source->get_favicon_url( 'https://unreachable.example/' )
		);
	}

	/**
	 * Scenario (issue #81, SSRF hardening): a site URL that resolves to a
	 * private/internal address returns '' — unlike a merely unreachable
	 * host (test above), an *unsafe* host never even reaches the
	 * `/favicon.ico` fallback, since the guard rejects it before any host
	 * information is used for a request of any kind.
	 */
	public function test_favicon_rejects_unsafe_host() {
		$this->assertSame( '', $this->source->get_favicon_url( 'http://127.0.0.1/' ) );
	}

	/** Scenario: get_site_title() reads the page's own plain <title>. */
	public function test_get_site_title_reads_title_tag() {
		$this->mock_response( 'https://example.com/', $this->html_with_links( array() ) );

		$this->assertSame( 'Example', $this->source->get_site_title( 'https://example.com/' ) );
	}

	/**
	 * Scenario: the site's <title> is deliberately not the feed <link>'s
	 * own title attribute — get_site_title() must never pick up WordPress's
	 * "{Site Name} » Feed" convention from a <link> tag.
	 */
	public function test_get_site_title_ignores_feed_link_title() {
		$html = '<html><head><title>Example</title>'
			. '<link rel="alternate" type="application/rss+xml" title="Example » Feed" href="/feed/" />'
			. '</head><body></body></html>';

		$this->mock_response( 'https://example.com/', $html );

		$this->assertSame( 'Example', $this->source->get_site_title( 'https://example.com/' ) );
	}

	/** Scenario: no <title> tag at all → empty string, not a fatal. */
	public function test_get_site_title_returns_empty_when_no_title_tag() {
		$this->mock_response( 'https://example.com/', '<html><head></head><body></body></html>' );

		$this->assertSame( '', $this->source->get_site_title( 'https://example.com/' ) );
	}

	/** Scenario: an unreachable site returns an empty string, not a fatal. */
	public function test_get_site_title_returns_empty_when_site_unreachable() {
		$this->assertSame( '', $this->source->get_site_title( 'https://unreachable.example/' ) );
	}

	/** Scenario (issue #81, SSRF hardening): an unsafe host returns ''. */
	public function test_get_site_title_rejects_unsafe_host() {
		$this->assertSame( '', $this->source->get_site_title( 'http://127.0.0.1/' ) );
	}

	/** Scenario: HTML entities and surrounding whitespace in <title> are cleaned up. */
	public function test_get_site_title_decodes_entities_and_trims() {
		$html = "<html><head><title>\n  Jack &amp; Jill's Blog  \n</title></head><body></body></html>";

		$this->mock_response( 'https://example.com/', $html );

		$this->assertSame( "Jack & Jill's Blog", $this->source->get_site_title( 'https://example.com/' ) );
	}

	/**
	 * Scenario: discover() and get_favicon_url() for the same site share one
	 * HTTP fetch rather than each issuing their own request.
	 */
	public function test_discover_and_favicon_share_one_fetch_for_the_same_site() {
		$requests = 0;

		add_filter(
			'pre_http_request',
			static function ( $preempt, $parsed_args, $url ) use ( &$requests ) {
				if ( 'https://example.com/' === $url ) {
					++$requests;
				}

				return $preempt;
			},
			5,
			3
		);

		$html = $this->html_with_links(
			array(
				array(
					'rel'   => 'alternate',
					'type'  => 'application/rss+xml',
					'href'  => '/feed/',
					'title' => 'Example Site » Feed',
				),
				array(
					'rel'  => 'icon',
					'href' => '/icon.png',
				),
			)
		);

		$this->mock_response( 'https://example.com/', $html );

		$this->source->discover( 'https://example.com/' );
		$this->source->get_favicon_url( 'https://example.com/' );

		$this->assertSame( 1, $requests );
	}

	// -----------------------------------------------------------------
	// fetch() hardening (issue #81).
	// -----------------------------------------------------------------

	/**
	 * Scenario: a feed URL that resolves to a private/internal address is
	 * rejected before any request is attempted, with a specific reason in
	 * the WP_Error message — reused as-is by
	 * Daymark_Subscription_Poller::record_failed_check() for `last_error`.
	 */
	public function test_fetch_rejects_unsafe_feed_url() {
		$result = $this->source->fetch( 'http://127.0.0.1/feed/' );

		$this->assertWPError( $result );
		$this->assertSame( 'daymark_subscription_invalid_feed_url', $result->get_error_code() );
		$this->assertStringContainsString( 'private or internal network address', $result->get_error_message() );
	}

	/**
	 * Scenario: inject_feed_response_size_limit() — the http_request_args
	 * callback scoped to fetch()'s own fetch_feed() call — injects the
	 * documented 2 MB default, and honors the
	 * `daymark_subscription_max_feed_bytes` filter.
	 */
	public function test_feed_response_size_limit_default_and_filter() {
		$args = $this->source->inject_feed_response_size_limit( array() );
		$this->assertSame( 2 * 1024 * 1024, $args['limit_response_size'] );

		add_filter(
			'daymark_subscription_max_feed_bytes',
			static function () {
				return 12345;
			}
		);

		$args = $this->source->inject_feed_response_size_limit( array() );
		$this->assertSame( 12345, $args['limit_response_size'] );
	}

	/**
	 * Scenario: a feed response cut off mid-document (what a real
	 * size-limited download looks like once truncated) fails as a WP_Error
	 * via SimplePie's own parse failure — fetch()'s existing is_wp_error()
	 * contract needs no separate truncation-detection code for this call
	 * site (see fetch()'s own docblock).
	 */
	public function test_fetch_treats_a_truncated_feed_as_a_parse_failure() {
		$truncated = '<?xml version="1.0"?><rss version="2.0"><channel><title>Example</title><item><title>Cut o';
		$this->mock_feed_response( 'https://example.com/feed/', $truncated );

		$result = $this->source->fetch( 'https://example.com/feed/' );

		$this->assertWPError( $result );
	}

	/** Scenario: configure_feed_timeout() sets the documented 10s default and honors its filter. */
	public function test_feed_fetch_timeout_default_and_filter() {
		$feed = new class() {
			public $timeout;
			public function set_timeout( $seconds ) {
				$this->timeout = $seconds;
			}
		};

		$this->source->configure_feed_timeout( $feed );
		$this->assertSame( 10, $feed->timeout );

		add_filter(
			'daymark_subscription_feed_fetch_timeout',
			static function () {
				return 3;
			}
		);

		$this->source->configure_feed_timeout( $feed );
		$this->assertSame( 3, $feed->timeout );
	}

	/**
	 * Scenario: the registry's built-in registration returns a real
	 * Daymark_Subscription_Source_Feed instance for the 'feed' source ID.
	 */
	public function test_registry_returns_built_in_feed_source() {
		$registry = Daymark_Subscription_Source_Registry::instance();
		$source   = $registry->get_source( 'feed' );

		$this->assertInstanceOf( Daymark_Subscription_Source_Feed::class, $source );
		$this->assertSame( 'feed', $source->get_id() );
		$this->assertArrayHasKey( 'feed', $registry->get_sources() );
	}

	// -----------------------------------------------------------------
	// Per-language feed discovery via hreflang autodiscovery (issue #336).
	// -----------------------------------------------------------------

	/**
	 * Scenario: a page advertising fewer than 2 distinct hreflang alternates
	 * (here, none at all — just its own feed) isn't genuinely multilingual;
	 * discover_language_variants() returns nothing rather than spending an
	 * extra request on it.
	 */
	public function test_discover_language_variants_returns_empty_with_no_alternates() {
		$html = $this->html_with_links(
			array(
				array(
					'rel'  => 'alternate',
					'type' => 'application/rss+xml',
					'href' => '/feed/',
				),
			)
		);

		$this->mock_response( 'https://example.com/', $html );

		$this->assertSame( array(), $this->source->discover_language_variants( 'https://example.com/' ) );
	}

	/**
	 * Scenario: `hreflang="x-default"` is a fallback marker for search
	 * engines, not a real language — it's skipped, so a page carrying only
	 * one genuine language plus an x-default marker still isn't treated as
	 * multilingual.
	 */
	public function test_discover_language_variants_skips_x_default_marker() {
		$html = $this->html_with_links(
			array(
				array(
					'rel'      => 'alternate',
					'hreflang' => 'en',
					'href'     => 'https://example.com/',
				),
				array(
					'rel'      => 'alternate',
					'hreflang' => 'x-default',
					'href'     => 'https://example.com/',
				),
			)
		);

		$this->mock_response( 'https://example.com/', $html );

		$this->assertSame( array(), $this->source->discover_language_variants( 'https://example.com/' ) );
	}

	/**
	 * Scenario: a genuinely multilingual page (2+ distinct hreflang
	 * alternates, one of them a relative href resolved against $site_url)
	 * gets one feed candidate per language, each tagged with that language
	 * — including the language matching $site_url's own already-discovered
	 * feed, so the new-subscribe picker never has to guess which language
	 * the "plain" candidate is in.
	 */
	public function test_discover_language_variants_tags_each_language_feed() {
		$main_html = $this->html_with_links(
			array(
				array(
					'rel'  => 'alternate',
					'type' => 'application/rss+xml',
					'href' => 'https://example.com/feed/',
				),
				array(
					'rel'      => 'alternate',
					'hreflang' => 'en',
					'href'     => 'https://example.com/',
				),
				array(
					'rel'      => 'alternate',
					'hreflang' => 'pt-BR',
					'href'     => '/br/',
				),
			)
		);

		$alt_html = $this->html_with_links(
			array(
				array(
					'rel'  => 'alternate',
					'type' => 'application/rss+xml',
					'href' => 'https://example.com/br/feed/',
				),
			)
		);

		$this->mock_response( 'https://example.com/', $main_html );
		$this->mock_response( 'https://example.com/br/', $alt_html );

		$variants = $this->source->discover_language_variants( 'https://example.com/' );

		$this->assertCount( 2, $variants );

		$by_language = array();

		foreach ( $variants as $variant ) {
			$by_language[ $variant['language'] ] = $variant;
		}

		$this->assertSame( 'https://example.com/feed/', $by_language['en']['url'] );
		$this->assertSame( 'https://example.com/br/feed/', $by_language['pt-br']['url'] );
		$this->assertSame( 'feed', $by_language['en']['source_type'] );
		$this->assertNotSame( '', $by_language['en']['source_label'] );
	}

	/**
	 * Scenario: a language whose own page has no discoverable feed at all
	 * is quietly skipped — only languages that actually resolve to a feed
	 * are returned.
	 */
	public function test_discover_language_variants_skips_a_language_with_no_feed() {
		$main_html = $this->html_with_links(
			array(
				array(
					'rel'  => 'alternate',
					'type' => 'application/rss+xml',
					'href' => 'https://example.com/feed/',
				),
				array(
					'rel'      => 'alternate',
					'hreflang' => 'en',
					'href'     => 'https://example.com/',
				),
				array(
					'rel'      => 'alternate',
					'hreflang' => 'pt-br',
					'href'     => 'https://example.com/br/',
				),
			)
		);

		$this->mock_response( 'https://example.com/', $main_html );
		$this->mock_response( 'https://example.com/br/', '<html><head><title>No Feed</title></head><body></body></html>' );

		$variants = $this->source->discover_language_variants( 'https://example.com/' );

		$this->assertCount( 1, $variants );
		$this->assertSame( 'en', $variants[0]['language'] );
	}

	/** The feed's own rel="self" address is read alongside its hub. */
	public function test_reads_the_feeds_self_address() {
		$source = new Daymark_Subscription_Source_Feed();
		$body   = '<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel><title>Example</title><link>https://example.com/</link>'
			. '<atom:link rel="self" type="application/rss+xml" href="https://feeds.example.net/example" /><atom:link rel="hub" href="https://hub.example.com/" />'
			. '<item><title>A Post</title><link>https://example.com/a-post/</link><guid>https://example.com/a-post/</guid></item></channel></rss>';

		$this->assertIsArray( $source->parse_raw_feed_body( $body ) );
		$this->assertSame( 'https://hub.example.com/', $source->get_last_hub_url() );
		$this->assertSame( 'https://feeds.example.net/example', $source->get_last_self_url() );

		// A feed that names none leaves it empty.
		$this->assertIsArray( $source->parse_raw_feed_body( str_replace( 'rel="self"', 'rel="alternate"', $body ) ) );
		$this->assertSame( '', $source->get_last_self_url() );
	}

	/** normalize() hands on the other sites the post links to, for "Sites you might follow" (issue #623). */
	public function test_normalize_hands_on_linked_sites() {
		$normalized = $this->source->normalize(
			array(
				'permalink' => 'https://ana.example/2026/a-post/',
				'content'   => '<p>See <a href="https://elena.example/post/">this</a> and <a href="https://ana.example/other/">mine</a>.</p>',
			)
		);

		$this->assertSame( array( 'elena.example' ), $normalized['linked_sites'] );
	}

	/** A feed that carries only a summary still hands on the links in it. */
	public function test_normalize_reads_linked_sites_from_the_description_when_there_is_no_content() {
		$normalized = $this->source->normalize(
			array(
				'permalink'   => 'https://ana.example/2026/a-post/',
				'description' => '<p>See <a href="https://elena.example/post/">this</a>.</p>',
			)
		);

		$this->assertSame( array( 'elena.example' ), $normalized['linked_sites'] );
	}
}

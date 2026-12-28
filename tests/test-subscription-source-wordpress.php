<?php
/**
 * Daymark_Subscription_Source_WordPress tests (issue #137): REST API
 * discovery + reachability probing, normalize()'s source-agnostic shape and
 * real post_format mapping, and the WordPress-over-feed precedence rule via
 * Daymark_Subscriptions::subscribe_to_site().
 *
 * @package Daymark
 */

/**
 * Tests Daymark_Subscription_Source_WordPress.
 */
class Test_Subscription_Source_WordPress extends WP_UnitTestCase {

	/**
	 * URL => canned wp_remote_get()-shaped response (or WP_Error), consulted
	 * by intercept_http_request(). Keyed by the URL with its query string
	 * stripped, since fetch() appends per_page/orderby/_embed args.
	 *
	 * @var array<string, mixed>
	 */
	private array $http_responses = array();

	/** @var Daymark_Subscription_Source_WordPress */
	private $source;

	public function set_up(): void {
		parent::set_up();

		$this->http_responses = array();
		$this->source         = new Daymark_Subscription_Source_WordPress();

		// Daymark_Subscription_Html_Cache is a static, request-scoped cache
		// shared by every subscription source's discovery-time homepage
		// fetch (issue #137) — but PHPUnit runs every test in this file (and
		// every other test file) in one continuous PHP process, so without
		// resetting it, an earlier test's fixture for a reused URL could
		// leak into a test here (several tests here reuse
		// 'https://jane.example/').
		Daymark_Subscription_Html_Cache::reset();

		add_filter( 'pre_http_request', array( $this, 'intercept_http_request' ), 10, 3 );
	}

	public function tear_down(): void {
		remove_filter( 'pre_http_request', array( $this, 'intercept_http_request' ), 10 );

		parent::tear_down();
	}

	/**
	 * @param mixed  $preempt     Existing short-circuit value.
	 * @param array  $parsed_args Request args (unused).
	 * @param string $url         Requested URL.
	 * @return mixed
	 */
	public function intercept_http_request( $preempt, $parsed_args, $url ) {
		unset( $preempt, $parsed_args );

		$base = strtok( $url, '?' );

		if ( array_key_exists( $base, $this->http_responses ) ) {
			return $this->http_responses[ $base ];
		}

		return new WP_Error( 'daymark_test_http_blocked', 'Unmocked HTTP request blocked in test: ' . $url );
	}

	/**
	 * Register a canned 200 response for a URL (query string ignored).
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

	private const WP_SITE_HTML = '<html><head><title>Jane</title><link rel="https://api.w.org/" href="https://jane.example/wp-json/"></head><body></body></html>';

	/** discover() finds a working REST API and returns the wp/v2/posts collection URL. */
	public function test_discover_finds_working_rest_api() {
		$this->mock_response( 'https://jane.example/', self::WP_SITE_HTML );
		$this->mock_response( 'https://jane.example/wp-json/wp/v2/posts', '[]' );

		$result = $this->source->discover( 'https://jane.example/' );

		$this->assertCount( 1, $result );
		$this->assertSame( 'https://jane.example/wp-json/wp/v2/posts', $result[0]['url'] );
		$this->assertSame( 'Jane', $result[0]['title'] );
	}

	/** discover() reads a REST API link written without quotes around its attribute values. */
	public function test_discover_reads_unquoted_rest_link() {
		$html = '<html><head><title>Jane</title><link rel=https://api.w.org/ href=https://jane.example/wp-json/></head><body></body></html>';

		$this->mock_response( 'https://jane.example/', $html );
		$this->mock_response( 'https://jane.example/wp-json/wp/v2/posts', '[]' );

		$result = $this->source->discover( 'https://jane.example/' );

		$this->assertCount( 1, $result );
		$this->assertSame( 'https://jane.example/wp-json/wp/v2/posts', $result[0]['url'] );
	}

	/** discover() finds nothing when the site advertises no REST API link at all. */
	public function test_discover_finds_nothing_without_rest_link() {
		$this->mock_response( 'https://plain.example/', '<html><head><title>Plain</title></head><body></body></html>' );

		$this->assertSame( array(), $this->source->discover( 'https://plain.example/' ) );
	}

	/**
	 * discover() finds nothing when the REST API link is present but
	 * wp/v2/posts itself doesn't respond — a site that disables the REST
	 * API (or that one route specifically) while leaving the discovery
	 * `<link>` tag in place.
	 */
	public function test_discover_finds_nothing_when_posts_endpoint_unreachable() {
		$this->mock_response( 'https://blocked.example/', str_replace( 'jane.example', 'blocked.example', self::WP_SITE_HTML ) );
		// No mock registered for the posts endpoint: intercept_http_request()
		// blocks it with a WP_Error, exactly like a disabled REST API would.

		$this->assertSame( array(), $this->source->discover( 'https://blocked.example/' ) );
	}

	/** discover() finds nothing when the site itself is unreachable. */
	public function test_discover_finds_nothing_when_site_unreachable() {
		$this->assertSame( array(), $this->source->discover( 'https://unreachable.example/' ) );
	}

	/** fetch() parses each post, and normalize() maps a real post_format, embedded author, and embedded featured image directly — no guessing. */
	public function test_fetch_and_normalize_map_real_post_format_and_embeds() {
		$posts = array(
			array(
				'title'          => array( 'rendered' => 'Hello &amp; World' ),
				'excerpt'        => array( 'rendered' => '<p>An excerpt&hellip;</p>' ),
				'content'        => array( 'rendered' => '<p>Full body</p>' ),
				'date_gmt'       => '2024-03-05T10:00:00',
				'link'           => 'https://jane.example/2024/hello-world/',
				'format'         => 'image',
				'featured_media' => 5,
				'_embedded'      => array(
					'author'           => array( array( 'name' => 'Jane Doe' ) ),
					'wp:featuredmedia' => array( array( 'source_url' => 'https://jane.example/wp-content/uploads/photo.jpg' ) ),
				),
			),
		);

		$this->mock_response( 'https://jane.example/wp-json/wp/v2/posts', wp_json_encode( $posts ) );

		$raw_items = $this->source->fetch( 'https://jane.example/wp-json/wp/v2/posts' );

		$this->assertIsArray( $raw_items );
		$this->assertCount( 1, $raw_items );

		$normalized = $this->source->normalize( $raw_items[0] );

		$this->assertSame( 'Hello & World', $normalized['title'] );
		$this->assertSame( 'An excerpt…', $normalized['excerpt'] );
		$this->assertSame( 'Jane Doe', $normalized['author'] );
		$this->assertSame( '2024-03-05 10:00:00', $normalized['published_at'] );
		$this->assertSame( 'https://jane.example/2024/hello-world/', $normalized['permalink'] );
		$this->assertSame( 'image', $normalized['post_format'] );
		$this->assertSame( 'https://jane.example/wp-content/uploads/photo.jpg', $normalized['featured_image_url'] );
		$this->assertSame( array( 'https://jane.example/wp-content/uploads/photo.jpg' ), $normalized['raw_media'] );
	}

	/** normalize() treats a manual excerpt that's just a leftover placeholder word (never replaced before publishing) the same as an empty one, falling back to real content instead. */
	public function test_normalize_falls_back_to_content_for_placeholder_excerpt() {
		$normalized = $this->source->normalize(
			array(
				'title'   => array( 'rendered' => 'Item' ),
				'excerpt' => array( 'rendered' => '<p>Excerpt</p>' ),
				'content' => array( 'rendered' => '<p>The real body text readers actually want.</p>' ),
			)
		);

		$this->assertSame( 'The real body text readers actually want.', $normalized['excerpt'] );
	}

	/** normalize() still trusts a genuinely short-but-real manual excerpt — brevity alone is never a placeholder signal. */
	public function test_normalize_trusts_a_genuinely_short_manual_excerpt() {
		$normalized = $this->source->normalize(
			array(
				'title'   => array( 'rendered' => 'Item' ),
				'excerpt' => array( 'rendered' => '<p>Big news today.</p>' ),
				'content' => array( 'rendered' => '<p>An entirely different, much longer body.</p>' ),
			)
		);

		$this->assertSame( 'Big news today.', $normalized['excerpt'] );
	}

	/** normalize() maps a WordPress post_format with no Daymark equivalent down to 'standard'. */
	public function test_normalize_maps_unmapped_formats_to_standard() {
		foreach ( array( 'standard', 'unknown-future-format' ) as $wp_format ) {
			$normalized = $this->source->normalize(
				array(
					'title'  => array( 'rendered' => 'Item' ),
					'format' => $wp_format,
				)
			);

			$this->assertSame( 'standard', $normalized['post_format'], "format '$wp_format' should map to 'standard'" );
		}
	}

	/** normalize() maps WordPress's status/chat/aside post_format values to Daymark's own 'note' bucket (aside: issue #168). */
	public function test_normalize_maps_status_chat_and_aside_formats_to_note() {
		foreach ( array( 'status', 'chat', 'aside' ) as $wp_format ) {
			$normalized = $this->source->normalize(
				array(
					'title'  => array( 'rendered' => 'Item' ),
					'format' => $wp_format,
				)
			);

			$this->assertSame( 'note', $normalized['post_format'], "format '$wp_format' should map to 'note'" );
		}
	}

	/** A link-format post keeps 'link' and finds the page it links to, even with an inline image (issue #168). */
	public function test_normalize_keeps_link_format_and_detects_its_link() {
		$normalized = $this->source->normalize(
			array(
				'title'   => array( 'rendered' => 'Worth reading' ),
				'format'  => 'link',
				'link'    => 'https://jane.example/2024/worth-reading/',
				'content' => array( 'rendered' => '<p><img src="https://jane.example/pic.jpg" /> <a href="https://jane.example/about/">me</a> <a href="https://news.example/story">A story</a></p>' ),
			)
		);

		$this->assertSame( 'link', $normalized['post_format'] );
		$this->assertSame( 'https://news.example/story', $normalized['link_url'] );
	}

	/** A quote-format post keeps 'quote' and carries its blockquote and cite (issue #168). */
	public function test_normalize_keeps_quote_format_with_its_quote() {
		$normalized = $this->source->normalize(
			array(
				'title'   => array( 'rendered' => 'On writing' ),
				'format'  => 'quote',
				'content' => array( 'rendered' => '<blockquote class="wp-block-quote"><p>Write every day.</p><cite>Ada Lovelace</cite></blockquote>' ),
			)
		);

		$this->assertSame( 'quote', $normalized['post_format'] );
		$this->assertSame( 'Write every day.', $normalized['quote_text'] );
		$this->assertSame( 'Ada Lovelace', $normalized['quote_credit'] );
	}

	/** Only a quote-format post carries quote fields. */
	public function test_normalize_gives_no_quote_for_other_formats() {
		$normalized = $this->source->normalize(
			array(
				'title'   => array( 'rendered' => 'Not a quote post' ),
				'format'  => 'standard',
				'content' => array( 'rendered' => '<blockquote><p>Quoted in passing.</p></blockquote>' ),
			)
		);

		$this->assertSame( '', $normalized['quote_text'] );
	}

	/** normalize() passes through every real Daymark-mapped format unchanged. */
	public function test_normalize_passes_through_media_formats() {
		foreach ( array( 'image', 'video', 'audio', 'gallery' ) as $wp_format ) {
			$normalized = $this->source->normalize(
				array(
					'title'  => array( 'rendered' => 'Item' ),
					'format' => $wp_format,
				)
			);

			$this->assertSame( $wp_format, $normalized['post_format'] );
		}
	}

	/** The content-sniff fallback never runs for (nor overrides) a 'note' result from status/chat — 'note' is a real, confirmed signal, not an ambiguous 'standard'. */
	public function test_normalize_never_sniffs_a_note_format() {
		$normalized = $this->source->normalize(
			array(
				'title'   => array( 'rendered' => 'Update' ),
				'format'  => 'status',
				'content' => array( 'rendered' => '<img src="https://jane.example/inline.jpg">' ),
			)
		);

		$this->assertSame( 'note', $normalized['post_format'] );
		$this->assertSame( '', $normalized['featured_image_url'] );
	}

	/**
	 * normalize() falls back to sniffing the post's own rendered content for
	 * inline media when the real `format` field is 'standard' — most
	 * WordPress sites never assign a post format at all, so a bare `standard`
	 * shouldn't be trusted as "definitely no media" the way an explicitly
	 * assigned `image`/`video`/`audio`/`gallery` is.
	 */
	public function test_normalize_sniffs_inline_media_when_format_is_standard() {
		$normalized = $this->source->normalize(
			array(
				'title'   => array( 'rendered' => 'A quiet morning' ),
				'format'  => 'standard',
				'content' => array( 'rendered' => '<img src="https://jane.example/inline.jpg"><p>A quiet morning.</p>' ),
			)
		);

		$this->assertSame( 'image', $normalized['post_format'] );
		$this->assertSame( 'https://jane.example/inline.jpg', $normalized['featured_image_url'] );
	}

	/** The content-sniff fallback never overrides a real, explicitly assigned format — even once it also runs to fill in a missing image (see the next test), it only ever contributes an image URL, never a reclassified post_format. */
	public function test_normalize_never_sniffs_when_format_is_already_a_real_media_format() {
		$normalized = $this->source->normalize(
			array(
				'title'   => array( 'rendered' => 'Clip' ),
				'format'  => 'image',
				'content' => array( 'rendered' => '<video src="https://jane.example/clip.mp4"></video>' ),
			)
		);

		// A real 'image' format wins even though the content itself sniffs as video.
		$this->assertSame( 'image', $normalized['post_format'] );
	}

	/**
	 * A confirmed media format (image/video/audio/gallery) with no
	 * `wp:featuredmedia` embed — the classic "Image" post-format theme
	 * convention, which shows the post's own first inline image without
	 * ever calling set_post_thumbnail() — still needs a thumbnail sniffed
	 * from the post's own content, or the Timeline card has nothing to show
	 * but the subscription's site icon (issue #313). The format itself
	 * stays exactly as confirmed; only featured_image_url is filled in.
	 */
	public function test_normalize_sniffs_image_fallback_for_confirmed_format_with_no_embed() {
		$normalized = $this->source->normalize(
			array(
				'title'   => array( 'rendered' => 'BM Snaps' ),
				'format'  => 'image',
				'content' => array( 'rendered' => '<img src="https://jane.example/wp-content/uploads/snap.jpg">' ),
			)
		);

		$this->assertSame( 'image', $normalized['post_format'] );
		$this->assertSame( 'https://jane.example/wp-content/uploads/snap.jpg', $normalized['featured_image_url'] );
	}

	/**
	 * One embedded featured image as the REST API sends it: the original
	 * file and the smaller copies WordPress made of it.
	 *
	 * @param int                               $width  Original width.
	 * @param int                               $height Original height.
	 * @param array<string, array{0: int, 1: int}> $sizes  Copy name => width, height.
	 * @return array<string, mixed>
	 */
	private function featured_media( int $width, int $height, array $sizes ): array {
		$copies = array();

		foreach ( $sizes as $name => $size ) {
			$copies[ $name ] = array(
				'width'      => $size[0],
				'height'     => $size[1],
				'source_url' => "https://jane.example/wp-content/uploads/photo-{$size[0]}x{$size[1]}.jpg",
			);
		}

		$copies['full'] = array(
			'width'      => $width,
			'height'     => $height,
			'source_url' => 'https://jane.example/wp-content/uploads/photo.jpg',
		);

		return array(
			'source_url'    => 'https://jane.example/wp-content/uploads/photo.jpg',
			'media_details' => array(
				'width'  => $width,
				'height' => $height,
				'sizes'  => $copies,
			),
		);
	}

	/**
	 * The picture normalize() picks for a post with this featured image.
	 *
	 * @param array<string, mixed> $media Embedded featured image.
	 * @return string
	 */
	private function featured_image_for( array $media ): string {
		$normalized = $this->source->normalize(
			array(
				'title'          => array( 'rendered' => 'Item' ),
				'format'         => 'image',
				'featured_media' => 5,
				'_embedded'      => array( 'wp:featuredmedia' => array( $media ) ),
			)
		);

		return (string) $normalized['featured_image_url'];
	}

	/**
	 * A photo straight off a camera is thousands of pixels wide, and a
	 * browser holds every one of them in memory to draw a card a few hundred
	 * wide. The site's own smaller copy is used instead: the smallest one
	 * that is still wide enough for a phone screen.
	 */
	public function test_normalize_uses_a_screen_sized_copy_of_a_large_featured_image() {
		$media = $this->featured_media(
			6720,
			4480,
			array(
				'thumbnail'    => array( 150, 150 ),
				'medium'       => array( 300, 200 ),
				'medium_large' => array( 768, 512 ),
				'2048x2048'    => array( 2048, 1365 ),
				'large'        => array( 1024, 683 ),
				'1536x1536'    => array( 1536, 1024 ),
			)
		);

		$this->assertSame( 'https://jane.example/wp-content/uploads/photo-1024x683.jpg', $this->featured_image_for( $media ) );
	}

	/** A tall photo's "large" copy is too narrow, so the next one up is used. */
	public function test_normalize_picks_a_wide_enough_copy_of_a_tall_featured_image() {
		$media = $this->featured_media(
			4284,
			5712,
			array(
				'large'     => array( 768, 1024 ),
				'1536x1536' => array( 1152, 1536 ),
				'2048x2048' => array( 1536, 2048 ),
			)
		);

		$this->assertSame( 'https://jane.example/wp-content/uploads/photo-1152x1536.jpg', $this->featured_image_for( $media ) );
	}

	/**
	 * A copy cut to another shape (a square, a theme's banner) would show a
	 * different picture from the one the author chose, so it is never used.
	 */
	public function test_normalize_never_uses_a_cropped_copy_of_a_featured_image() {
		$media = $this->featured_media(
			6000,
			4000,
			array(
				'square'    => array( 1080, 1080 ),
				'banner'    => array( 1200, 630 ),
				'1536x1536' => array( 1536, 1024 ),
			)
		);

		$this->assertSame( 'https://jane.example/wp-content/uploads/photo-1536x1024.jpg', $this->featured_image_for( $media ) );

		$only_crops = $this->featured_media( 6000, 4000, array( 'banner' => array( 1200, 630 ) ) );

		$this->assertSame( 'https://jane.example/wp-content/uploads/photo.jpg', $this->featured_image_for( $only_crops ) );
	}

	/**
	 * The original stays when it is already small, when no copy is wide
	 * enough, and when the site sends no list of copies at all.
	 */
	public function test_normalize_keeps_the_original_featured_image_when_no_copy_fits() {
		$small = $this->featured_media( 1000, 667, array( 'medium' => array( 300, 200 ) ) );
		$this->assertSame( 'https://jane.example/wp-content/uploads/photo.jpg', $this->featured_image_for( $small ) );

		$narrow_copies = $this->featured_media( 1400, 933, array( 'medium_large' => array( 768, 512 ) ) );
		$this->assertSame( 'https://jane.example/wp-content/uploads/photo.jpg', $this->featured_image_for( $narrow_copies ) );

		$no_list = array( 'source_url' => 'https://jane.example/wp-content/uploads/photo.jpg' );
		$this->assertSame( 'https://jane.example/wp-content/uploads/photo.jpg', $this->featured_image_for( $no_list ) );

		$broken = array(
			'source_url'    => 'https://jane.example/wp-content/uploads/photo.jpg',
			'media_details' => array(
				'width'  => 6000,
				'height' => 4000,
				'sizes'  => array(
					'large' => 'not a size',
					'empty' => array(
						'width'  => 1024,
						'height' => 683,
					),
				),
			),
		);
		$this->assertSame( 'https://jane.example/wp-content/uploads/photo.jpg', $this->featured_image_for( $broken ) );
	}

	/** The content-sniff fallback never overrides a real embedded featured image with a weaker sniffed one. */
	public function test_normalize_prefers_embedded_featured_image_over_sniffed_one() {
		$normalized = $this->source->normalize(
			array(
				'title'          => array( 'rendered' => 'Item' ),
				'format'         => 'standard',
				'content'        => array( 'rendered' => '<img src="https://jane.example/inline.jpg">' ),
				'featured_media' => 5,
				'_embedded'      => array(
					'wp:featuredmedia' => array( array( 'source_url' => 'https://jane.example/wp-content/uploads/real.jpg' ) ),
				),
			)
		);

		$this->assertSame( 'image', $normalized['post_format'] );
		$this->assertSame( 'https://jane.example/wp-content/uploads/real.jpg', $normalized['featured_image_url'] );
	}

	/** A 'standard'-format post with substantial text and only a header image stays 'standard' — an illustrated article, not a photo post. */
	public function test_normalize_ignores_header_image_in_long_standard_article() {
		$long_text  = str_repeat( 'word ', 100 );
		$normalized = $this->source->normalize(
			array(
				'title'   => array( 'rendered' => 'Article' ),
				'format'  => 'standard',
				'content' => array( 'rendered' => '<img src="https://jane.example/header.jpg"><p>' . $long_text . '</p>' ),
			)
		);

		$this->assertSame( 'standard', $normalized['post_format'] );
	}

	/**
	 * Scenario: a long, plain 'standard'-format article with no featured
	 * media and no real content image — only an author-bio box (a common
	 * `the_content`-appended pattern) carrying the author's own
	 * `get_avatar()` output. The bare `<img class="avatar ...">` must
	 * never be picked up as the card's `featured_image_url` — it's page
	 * furniture repeated on every post, often the exact same photo already
	 * shown as the subscription's own site icon, which duplicated onto the
	 * card itself instead of the card correctly showing no image at all
	 * (issue #324).
	 */
	public function test_normalize_ignores_author_bio_avatar_image() {
		$long_text  = str_repeat( 'word ', 100 );
		$normalized = $this->source->normalize(
			array(
				'title'   => array( 'rendered' => 'Article' ),
				'format'  => 'standard',
				'content' => array(
					'rendered' => '<p>' . $long_text . '</p>'
						. '<div class="author-bio"><img class="avatar avatar-96 photo" src="https://jane.example/avatar.jpg" /></div>',
				),
			)
		);

		$this->assertSame( 'standard', $normalized['post_format'] );
		$this->assertSame( '', $normalized['featured_image_url'] );
	}

	/** fetch() returns an empty (not error) array for a site that responds fine but currently has no posts — a healthy, quiet state, not a failure. */
	public function test_fetch_returns_empty_array_when_no_posts() {
		$this->mock_response( 'https://quiet.example/wp-json/wp/v2/posts', '[]' );

		$this->assertSame( array(), $this->source->fetch( 'https://quiet.example/wp-json/wp/v2/posts' ) );
	}

	/** fetch() returns a WP_Error when the endpoint cannot be reached. */
	public function test_fetch_returns_error_when_unreachable() {
		$this->assertWPError( $this->source->fetch( 'https://unreachable.example/wp-json/wp/v2/posts' ) );
	}

	/** fetch() returns a WP_Error when the response isn't a valid JSON post list. */
	public function test_fetch_returns_error_on_invalid_json() {
		$this->mock_response( 'https://broken.example/wp-json/wp/v2/posts', 'not json' );

		$this->assertWPError( $this->source->fetch( 'https://broken.example/wp-json/wp/v2/posts' ) );
	}

	/** Daymark_Subscriptions::subscribe_to_site() prefers the WordPress REST API over the site's own RSS/Atom feed when both are discoverable (issue #137). */
	public function test_subscribe_prefers_wordpress_rest_over_feed() {
		$site_html = '<html><head><title>Both</title>'
			. '<link rel="alternate" type="application/rss+xml" title="Both &raquo; Feed" href="https://both.example/feed/">'
			. '<link rel="https://api.w.org/" href="https://both.example/wp-json/">'
			. '</head><body></body></html>';

		$this->mock_response( 'https://both.example/', $site_html );
		$this->mock_response( 'https://both.example/wp-json/wp/v2/posts', '[]' );

		$subscriptions = Daymark_Plugin::instance()->subscriptions;
		$result        = $subscriptions->subscribe_to_site( 'https://both.example/' );

		$this->assertIsInt( $result );

		$row = $subscriptions->get( $result );
		// phpcs:ignore WordPress.WP.CapitalPDangit.MisspelledInText -- the lowercase machine ID (source_type value), not prose.
		$this->assertSame( 'wordpress', $row['source_type'] );
		$this->assertSame( 'https://both.example/wp-json/wp/v2/posts', $row['feed_url'] );
	}

	/** Daymark_Subscriptions::subscribe_to_site() falls back to the feed source when the REST API link is present but unreachable (issue #137). */
	public function test_subscribe_falls_back_to_feed_when_rest_api_unreachable() {
		$site_html = '<html><head><title>Broken REST</title>'
			. '<link rel="alternate" type="application/rss+xml" title="Broken REST &raquo; Feed" href="https://brokenrest.example/feed/">'
			. '<link rel="https://api.w.org/" href="https://brokenrest.example/wp-json/">'
			. '</head><body></body></html>';

		$this->mock_response( 'https://brokenrest.example/', $site_html );
		// No mock for the wp/v2/posts probe: it fails, so discovery falls
		// through to the feed source's own <link rel="alternate"> match.

		$subscriptions = Daymark_Plugin::instance()->subscriptions;
		$result        = $subscriptions->subscribe_to_site( 'https://brokenrest.example/' );

		$this->assertIsInt( $result );

		$row = $subscriptions->get( $result );
		$this->assertSame( 'feed', $row['source_type'] );
		$this->assertSame( 'https://brokenrest.example/feed/', $row['feed_url'] );
	}

	/**
	 * A raw `wp/v2/posts` item from another Daymark site.
	 *
	 * @param array<string, mixed> $daymark The `daymark` field.
	 * @param string               $format  WordPress post format.
	 * @return array<string, mixed>
	 */
	private function daymark_item( array $daymark, string $format = 'standard' ): array {
		return array(
			'title'    => array( 'rendered' => 'A Mark' ),
			'excerpt'  => array( 'rendered' => '<p>Some words about it.</p>' ),
			'content'  => array( 'rendered' => '<p>Some words about it.</p>' ),
			'link'     => 'https://friend.example/a-mark/',
			'date_gmt' => '2026-10-01T10:00:00',
			'format'   => $format,
			'daymark'  => $daymark + array( 'version' => 1 ),
		);
	}

	/** A followed Daymark site's Reblog keeps its "Reblogged from" target. */
	public function test_normalize_reads_a_daymark_reblog() {
		$normalized = $this->source->normalize(
			$this->daymark_item(
				array(
					'type'        => 'note',
					'interaction' => array(
						'type' => 'repost',
						'url'  => 'https://third.example/post/',
					),
				)
			)
		);

		$this->assertSame( 'repost', $normalized['interaction'] );
		$this->assertSame( 'https://third.example/post/', $normalized['interaction_url'] );
		$this->assertSame( 'note', $normalized['post_format'] );
	}

	/** A Check In stays a Check In instead of becoming a Note. */
	public function test_normalize_reads_a_daymark_checkin() {
		$normalized = $this->source->normalize(
			$this->daymark_item(
				array(
					'type'       => 'checkin',
					'place_name' => 'Wildcat Stadium',
				),
				'status'
			)
		);

		$this->assertSame( 'checkin', $normalized['post_format'] );
	}

	/** Featured Content wins over the Mark's own type, as on the origin's card. */
	public function test_normalize_reads_daymark_featured_content() {
		$video = $this->source->normalize(
			$this->daymark_item(
				array(
					'type'             => 'note',
					'featured_content' => array(
						'type'  => 'video',
						'url'   => 'https://www.youtube.com/watch?v=abc',
						'image' => 'https://i.ytimg.com/vi/abc/hqdefault.jpg',
					),
				)
			)
		);

		$this->assertSame( 'video', $video['post_format'] );
		$this->assertSame( 'https://i.ytimg.com/vi/abc/hqdefault.jpg', $video['featured_image_url'] );
		$this->assertContains( 'https://www.youtube.com/watch?v=abc', $video['raw_media'] );

		$gallery = $this->source->normalize(
			$this->daymark_item(
				array(
					'featured_content' => array(
						'type'   => 'gallery',
						'images' => array( 'https://friend.example/a.jpg', 'https://friend.example/b.jpg' ),
					),
				)
			)
		);

		$this->assertSame( 'gallery', $gallery['post_format'] );
		$this->assertSame( array( 'https://friend.example/a.jpg', 'https://friend.example/b.jpg' ), $gallery['gallery_images'] );

		$quote = $this->source->normalize(
			$this->daymark_item(
				array(
					'featured_content' => array(
						'type'   => 'quote',
						'text'   => 'Be kind.',
						'credit' => 'Ada',
					),
				)
			)
		);

		$this->assertSame( 'quote', $quote['post_format'] );
		$this->assertSame( 'Be kind.', $quote['quote_text'] );
		$this->assertSame( 'Ada', $quote['quote_credit'] );
	}

	/** An unknown or missing version, or no field at all, changes nothing. */
	public function test_normalize_ignores_a_missing_or_invalid_daymark_field() {
		$item = $this->daymark_item( array( 'type' => 'checkin' ), 'status' );

		$item['daymark']['version'] = 0;
		$this->assertSame( 'note', $this->source->normalize( $item )['post_format'] );

		unset( $item['daymark'] );
		$normalized = $this->source->normalize( $item );
		$this->assertSame( 'note', $normalized['post_format'] );
		$this->assertArrayNotHasKey( 'interaction', $normalized );
	}

	/**
	 * A raw `wp/v2/posts` item from a site running Post Kinds.
	 *
	 * @param mixed  $kind    The `kind` field.
	 * @param string $content Rendered content.
	 * @param string $format  WordPress post format.
	 * @return array<string, mixed>
	 */
	private function post_kinds_item( $kind, string $content = '<p>Some words about it.</p>', string $format = 'standard' ): array {
		return array(
			'title'    => array( 'rendered' => 'A post' ),
			'excerpt'  => array( 'rendered' => '<p>Some words about it.</p>' ),
			'content'  => array( 'rendered' => $content ),
			'link'     => 'https://friend.example/a-post/',
			'date_gmt' => '2026-10-01T10:00:00',
			'format'   => $format,
			'kind'     => $kind,
		);
	}

	/** A Post Kinds repost keeps its target from Post Kinds' response markup. */
	public function test_normalize_reads_a_post_kinds_repost_and_its_target() {
		$content    = '<section class="h-cite response u-repost-of"><header><a href="https://third.example/post/" class="p-name u-url">Their post</a></header></section><p>Worth a read.</p>';
		$normalized = $this->source->normalize( $this->post_kinds_item( 'repost', $content ) );

		$this->assertSame( 'repost', $normalized['interaction'] );
		$this->assertSame( 'https://third.example/post/', $normalized['interaction_url'] );
	}

	/** A favorite is a like, and a kind with no target markup still counts. */
	public function test_normalize_reads_a_post_kinds_favorite_without_a_target() {
		$normalized = $this->source->normalize( $this->post_kinds_item( 'favorite' ) );

		$this->assertSame( 'like', $normalized['interaction'] );
		$this->assertSame( '', $normalized['interaction_url'] );
	}

	/** A Post Kinds check-in (its `status` format) is a Check In, not a Note. */
	public function test_normalize_reads_a_post_kinds_checkin() {
		$normalized = $this->source->normalize( $this->post_kinds_item( 'checkin', '<p>Here.</p>', 'status' ) );

		$this->assertSame( 'checkin', $normalized['post_format'] );
	}

	/** Kinds with no interaction, `false`, or junk change nothing. */
	public function test_normalize_ignores_other_post_kinds_values() {
		foreach ( array( 'note', 'article', false, array( 'reply' ), 'not-a-kind' ) as $kind ) {
			$normalized = $this->source->normalize( $this->post_kinds_item( $kind ) );

			$this->assertArrayNotHasKey( 'interaction', $normalized );
			$this->assertSame( 'standard', $normalized['post_format'] );
		}
	}

	/** A Daymark site's own `daymark` field wins over its Post Kinds kind. */
	public function test_daymark_field_wins_over_post_kinds_kind() {
		$item         = $this->daymark_item(
			array(
				'type'        => 'note',
				'interaction' => array(
					'type' => 'repost',
					'url'  => 'https://third.example/post/',
				),
			)
		);
		$item['kind'] = 'reply';

		$normalized = $this->source->normalize( $item );

		$this->assertSame( 'repost', $normalized['interaction'] );
		$this->assertSame( 'https://third.example/post/', $normalized['interaction_url'] );
	}

	/** normalize() hands on the other sites the post links to, for "Sites you might follow" (issue #623). */
	public function test_normalize_hands_on_linked_sites() {
		$normalized = $this->source->normalize(
			array(
				'link'    => 'https://ana.example/2026/a-post/',
				'title'   => array( 'rendered' => 'Item' ),
				'content' => array( 'rendered' => '<p>See <a href="https://elena.example/post/">this</a> and <a href="https://ana.example/other/">mine</a>.</p>' ),
			)
		);

		$this->assertSame( array( 'elena.example' ), $normalized['linked_sites'] );
	}
}

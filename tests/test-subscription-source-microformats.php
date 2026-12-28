<?php
/**
 * Daymark_Subscription_Source_Microformats tests (issue #84): h-entry/h-card
 * discovery and parsing, normalize()'s source-agnostic shape, nested compound
 * object (h-card/h-cite) exclusion, and the feed-vs-microformats precedence
 * rule via Daymark_Subscriptions::subscribe_to_site().
 *
 * @package Daymark
 */

/**
 * Tests Daymark_Subscription_Source_Microformats.
 */
class Test_Subscription_Source_Microformats extends WP_UnitTestCase {

	/**
	 * URL => canned wp_remote_get()-shaped response (or WP_Error), consulted
	 * by intercept_http_request().
	 *
	 * @var array<string, mixed>
	 */
	private array $http_responses = array();

	/** @var Daymark_Subscription_Source_Microformats */
	private $source;

	public function set_up(): void {
		parent::set_up();

		$this->http_responses = array();
		$this->source         = new Daymark_Subscription_Source_Microformats();

		// Daymark_Subscription_Html_Cache is a static, request-scoped cache
		// shared by every subscription source's discovery-time homepage
		// fetch (issue #137) — but PHPUnit runs every test in this file (and
		// every other test file) in one continuous PHP process, so without
		// resetting it, an earlier test's fixture for a reused URL could
		// leak into a test here.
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

	private const H_FEED_PAGE = <<<'HTML'
<html><head><title>Jane's Site</title></head><body>
<div class="h-feed">
  <article class="h-entry">
    <h1 class="p-name">Hello World</h1>
    <time class="dt-published" datetime="2024-03-05T10:00:00+00:00">March 5</time>
    <a class="u-url" href="/2024/hello-world/">permalink</a>
    <div class="p-author h-card">
      <img class="u-photo" src="/me.jpg" />
      <span class="p-name">Jane Doe</span>
    </div>
    <div class="e-content">
      <p>This is the body.</p>
      <img class="u-photo" src="/photo1.jpg" />
    </div>
  </article>
  <article class="h-entry">
    <a class="u-like-of" href="https://other.example/post/1"></a>
    <a class="u-url" href="/2024/a-like/">permalink</a>
  </article>
</div>
</body></html>
HTML;

	/** discover() finds h-feed/h-entry markup and returns a subscribable candidate. */
	public function test_discover_finds_h_feed_markup() {
		$this->mock_response( 'https://jane.example/', self::H_FEED_PAGE );

		$result = $this->source->discover( 'https://jane.example/' );

		$this->assertCount( 1, $result );
		$this->assertSame( 'https://jane.example/', $result[0]['url'] );
		$this->assertSame( "Jane's Site", $result[0]['title'] );
	}

	/** discover() finds nothing on a page with no mf2 markup at all. */
	public function test_discover_finds_nothing_without_markup() {
		$this->mock_response( 'https://plain.example/', '<html><head><title>Plain</title></head><body><p>No microformats here.</p></body></html>' );

		$this->assertSame( array(), $this->source->discover( 'https://plain.example/' ) );
	}

	/** discover() finds nothing when the site is unreachable. */
	public function test_discover_finds_nothing_when_unreachable() {
		// No mock registered for this URL: intercept_http_request() blocks
		// it with a WP_Error, exactly like a real unreachable site would.
		$this->assertSame( array(), $this->source->discover( 'https://unreachable.example/' ) );
	}

	/** fetch() parses each h-entry into a raw item, and normalize() maps the first entry's photo/author/date correctly. */
	public function test_fetch_and_normalize_map_photo_entry() {
		$this->mock_response( 'https://jane.example/', self::H_FEED_PAGE );

		$raw_items = $this->source->fetch( 'https://jane.example/' );

		$this->assertIsArray( $raw_items );
		$this->assertCount( 2, $raw_items );

		$normalized = $this->source->normalize( $raw_items[0] );

		$this->assertSame( 'Hello World', $normalized['title'] );
		$this->assertSame( 'Jane Doe', $normalized['author'] );
		$this->assertSame( 'https://jane.example/2024/hello-world/', $normalized['permalink'] );
		$this->assertSame( '2024-03-05 10:00:00', $normalized['published_at'] );
		$this->assertSame( 'image', $normalized['post_format'] );
		// The author h-card's own u-photo (the avatar) must never leak into
		// the entry's own photo — only the e-content photo counts.
		$this->assertSame( 'https://jane.example/photo1.jpg', $normalized['featured_image_url'] );
		$this->assertSame( array( 'https://jane.example/photo1.jpg' ), $normalized['raw_media'] );
	}

	/** normalize() gives a like-of entry with no p-name a sensible fallback title instead of an empty one. */
	public function test_normalize_gives_fallback_title_for_untitled_like() {
		$this->mock_response( 'https://jane.example/', self::H_FEED_PAGE );

		$raw_items  = $this->source->fetch( 'https://jane.example/' );
		$normalized = $this->source->normalize( $raw_items[1] );

		$this->assertSame( 'Like', $normalized['title'] );
		$this->assertSame( 'https://jane.example/2024/a-like/', $normalized['permalink'] );
		$this->assertSame( 'standard', $normalized['post_format'] );
	}

	/** normalize() treats a p-summary that's just a leftover placeholder word (never replaced before publishing) the same as an empty one, falling back to e-content instead. */
	public function test_normalize_falls_back_to_content_for_placeholder_summary() {
		$normalized = $this->source->normalize(
			array(
				'name'         => 'A note',
				'summary'      => 'Excerpt',
				'content_html' => 'The real body text readers actually want.',
				'photos'       => array(),
				'videos'       => array(),
				'audios'       => array(),
			)
		);

		$this->assertSame( 'The real body text readers actually want.', $normalized['excerpt'] );
	}

	/** normalize() still trusts a genuinely short-but-real p-summary — brevity alone is never a placeholder signal. */
	public function test_normalize_trusts_a_genuinely_short_summary() {
		$normalized = $this->source->normalize(
			array(
				'name'         => 'A note',
				'summary'      => 'Big news today.',
				'content_html' => 'An entirely different, much longer body.',
				'photos'       => array(),
				'videos'       => array(),
				'audios'       => array(),
			)
		);

		$this->assertSame( 'Big news today.', $normalized['excerpt'] );
	}

	/**
	 * A reply h-entry with no media of its own promotes to Daymark's `note`
	 * post_format (issue #292) — the same "confirmed format, but only as a
	 * fallback" precedent already established for WordPress's `status`/
	 * `chat` formats.
	 */
	public function test_normalize_maps_reply_without_media_to_note() {
		$html = '<div class="h-feed"><article class="h-entry">'
			. '<p class="p-name">Totally agree</p>'
			. '<a class="u-in-reply-to" href="https://other.example/post/1"></a>'
			. '<a class="u-url" href="/2024/a-reply/">permalink</a>'
			. '</article></div>';

		$this->mock_response( 'https://replier.example/', $html );

		$raw_items  = $this->source->fetch( 'https://replier.example/' );
		$normalized = $this->source->normalize( $raw_items[0] );

		$this->assertSame( 'reply', $raw_items[0]['post_type'] );
		$this->assertSame( 'note', $normalized['post_format'] );
	}

	/** An RSVP h-entry with no media of its own also promotes to `note`. */
	public function test_normalize_maps_rsvp_without_media_to_note() {
		$html = '<div class="h-feed"><article class="h-entry">'
			. '<p class="p-name">I\'m going!</p>'
			. '<data class="p-rsvp" value="yes"></data>'
			. '<a class="u-url" href="/2024/an-rsvp/">permalink</a>'
			. '</article></div>';

		$this->mock_response( 'https://attendee.example/', $html );

		$raw_items  = $this->source->fetch( 'https://attendee.example/' );
		$normalized = $this->source->normalize( $raw_items[0] );

		$this->assertSame( 'rsvp', $raw_items[0]['post_type'] );
		$this->assertSame( 'note', $normalized['post_format'] );
	}

	/**
	 * A reply that also carries a real photo keeps its `image` post_format
	 * — media always wins over the mf2 post-type fallback, since `note` has
	 * no embed-data resolution and would otherwise make the photo
	 * disappear entirely.
	 */
	public function test_normalize_reply_with_photo_keeps_image_format() {
		$html = '<div class="h-feed"><article class="h-entry">'
			. '<p class="p-name">Check out my reply</p>'
			. '<a class="u-in-reply-to" href="https://other.example/post/1"></a>'
			. '<a class="u-url" href="/2024/a-reply-with-photo/">permalink</a>'
			. '<div class="e-content"><img class="u-photo" src="/reply-photo.jpg" /></div>'
			. '</article></div>';

		$this->mock_response( 'https://photoreplier.example/', $html );

		$raw_items  = $this->source->fetch( 'https://photoreplier.example/' );
		$normalized = $this->source->normalize( $raw_items[0] );

		$this->assertSame( 'reply', $raw_items[0]['post_type'] );
		$this->assertSame( 'image', $normalized['post_format'] );
	}

	/**
	 * Each interaction keeps the URL of the post it acts on (issue #168):
	 * a reference's own href, or a nested h-cite's u-url.
	 *
	 * @dataProvider interaction_entry_provider
	 *
	 * @param string $reference_html The entry's reference markup.
	 * @param string $type           Expected interaction.
	 * @param string $url            Expected target URL.
	 */
	public function test_normalize_reports_interaction_and_target( string $reference_html, string $type, string $url ) {
		$html = '<div class="h-feed"><article class="h-entry">'
			. $reference_html
			. '<a class="u-url" href="/2024/entry/">permalink</a>'
			. '</article></div>';

		$this->mock_response( 'https://acting.example/', $html );

		$raw_items  = $this->source->fetch( 'https://acting.example/' );
		$normalized = $this->source->normalize( $raw_items[0] );

		$this->assertSame( $type, $normalized['interaction'] );
		$this->assertSame( $url, $normalized['interaction_url'] );
	}

	/** @return array<string, array{0: string, 1: string, 2: string}> */
	public function interaction_entry_provider(): array {
		return array(
			'reply'             => array( '<a class="u-in-reply-to" href="https://other.example/post/1">re</a>', 'reply', 'https://other.example/post/1' ),
			'repost via h-cite' => array( '<div class="u-repost-of h-cite"><a class="u-url" href="https://other.example/post/2">original</a></div>', 'repost', 'https://other.example/post/2' ),
			'like'              => array( '<a class="u-like-of" href="https://other.example/post/3"></a>', 'like', 'https://other.example/post/3' ),
			'bookmark'          => array( '<a class="u-bookmark-of" href="https://other.example/page">a page</a>', 'bookmark', 'https://other.example/page' ),
			'relative target'   => array( '<a class="u-like-of" href="/2024/mine/"></a>', 'like', 'https://acting.example/2024/mine/' ),
		);
	}

	/** An RSVP keeps its answer and its event's URL (issue #168). */
	public function test_normalize_reports_rsvp_answer_and_event() {
		$html = '<div class="h-feed"><article class="h-entry">'
			. '<data class="p-rsvp" value="Maybe">Maybe</data>'
			. '<a class="u-in-reply-to" href="https://events.example/meetup">the meetup</a>'
			. '<a class="u-url" href="/2024/rsvp/">permalink</a>'
			. '</article></div>';

		$this->mock_response( 'https://rsvper.example/', $html );

		$raw_items  = $this->source->fetch( 'https://rsvper.example/' );
		$normalized = $this->source->normalize( $raw_items[0] );

		$this->assertSame( 'rsvp', $normalized['interaction'] );
		$this->assertSame( 'maybe', $normalized['interaction_rsvp'] );
		$this->assertSame( 'https://events.example/meetup', $normalized['interaction_url'] );
	}

	/** A plain note has no interaction. */
	public function test_normalize_reports_no_interaction_for_a_plain_note() {
		$html = '<div class="h-feed"><article class="h-entry"><p class="p-name">Hello</p><a class="u-url" href="/2024/hello/">permalink</a></article></div>';

		$this->mock_response( 'https://plain.example/', $html );

		$raw_items  = $this->source->fetch( 'https://plain.example/' );
		$normalized = $this->source->normalize( $raw_items[0] );

		$this->assertSame( '', $normalized['interaction'] );
		$this->assertSame( '', $normalized['interaction_url'] );
	}

	/** fetch() returns an empty (not error) array for a page that fetches fine but currently has no h-entry markup — a healthy, quiet state, not a failure. */
	public function test_fetch_returns_empty_array_when_no_entries() {
		$this->mock_response( 'https://quiet.example/', '<html><body><p>Nothing published yet.</p></body></html>' );

		$this->assertSame( array(), $this->source->fetch( 'https://quiet.example/' ) );
	}

	/** fetch() returns a WP_Error when the page cannot be reached. */
	public function test_fetch_returns_error_when_unreachable() {
		$result = $this->source->fetch( 'https://unreachable.example/' );

		$this->assertWPError( $result );
	}

	/** A nested h-entry (e.g. a quoted repost) is not counted as a separate top-level item, and the outer entry is classified by its own post-type class. */
	public function test_nested_h_entry_is_not_double_counted() {
		$html = '<div class="h-feed"><article class="h-entry"><p class="p-name">Quoting this</p>'
			. '<div class="u-repost-of h-cite"><div class="h-entry"><p class="p-name">Nested (excluded)</p></div></div>'
			. '<div class="e-content"><p>quoted</p></div></article></div>';

		$this->mock_response( 'https://reposter.example/', $html );

		$raw_items = $this->source->fetch( 'https://reposter.example/' );

		$this->assertCount( 1, $raw_items );
		$this->assertSame( 'Quoting this', $raw_items[0]['name'] );
		$this->assertSame( 'repost', $raw_items[0]['post_type'] );
	}

	/** Daymark_Subscriptions::subscribe_to_site() records source_type 'feed' when a site exposes both a feed and h-feed markup — the documented precedence rule (issue #84). */
	public function test_subscribe_prefers_feed_over_microformats_when_both_exist() {
		$site_html = '<html><head><title>Both</title>'
			. '<link rel="alternate" type="application/rss+xml" title="Both &raquo; Feed" href="https://both.example/feed/">'
			. '</head><body><div class="h-feed"><article class="h-entry"><p class="p-name">Hi</p></article></div></body></html>';

		$this->mock_response( 'https://both.example/', $site_html );
		// subscribe_to_site() only ever calls discover() on the feed source
		// (a `<link rel="alternate">` autodiscovery scan of the site's own
		// HTML, mocked above) plus its favicon/title lookups against that
		// same HTML — never fetch_feed() itself — so the feed URL the
		// `<link>` tag points at needs no mock of its own for this test.

		$subscriptions = Daymark_Plugin::instance()->subscriptions;
		$result        = $subscriptions->subscribe_to_site( 'https://both.example/' );

		$this->assertIsInt( $result );

		$row = $subscriptions->get( $result );
		$this->assertSame( 'feed', $row['source_type'] );
		$this->assertSame( 'https://both.example/feed/', $row['feed_url'] );
	}

	/** Daymark_Subscriptions::subscribe_to_site() falls back to source_type 'microformats' when a site has h-feed markup but no discoverable feed at all (issue #84). */
	public function test_subscribe_falls_back_to_microformats_without_a_feed() {
		$site_html = '<html><head><title>MF2 Only</title></head><body>'
			. '<div class="h-feed"><article class="h-entry"><p class="p-name">Hi</p></article></div>'
			. '</body></html>';

		$this->mock_response( 'https://mf2only.example/', $site_html );

		$subscriptions = Daymark_Plugin::instance()->subscriptions;
		$result        = $subscriptions->subscribe_to_site( 'https://mf2only.example/' );

		$this->assertIsInt( $result );

		$row = $subscriptions->get( $result );
		$this->assertSame( 'microformats', $row['source_type'] );
		$this->assertSame( 'https://mf2only.example/', $row['feed_url'] );
	}

	// -----------------------------------------------------------------
	// Structured JSON feed preference (issue #343) — a site advertising
	// `<link rel="alternate" type="application/mf2+json">` (the MF2 Feed
	// WordPress plugin's own convention) is preferred over HTML scraping
	// once a live fetch confirms it actually returns the expected
	// `{"items": [...]}` shape.
	// -----------------------------------------------------------------

	private const JSON_FEED_BODY = <<<'JSON'
{
	"items": [
		{
			"type": ["h-feed"],
			"properties": { "name": ["Jane's Site"] },
			"children": [
				{
					"type": ["h-entry"],
					"properties": {
						"name": ["Hello JSON"],
						"summary": ["A short summary."],
						"content": [{ "html": "<p>Hello <b>JSON</b> World</p>", "value": "Hello JSON World" }],
						"url": ["/2024/hello-json/"],
						"published": ["2024-03-05T10:00:00+00:00"],
						"author": [{ "type": ["h-card"], "properties": { "name": ["Jane Doe"] } }],
						"featured": ["/images/hero.jpg"]
					}
				},
				{
					"type": ["h-entry"],
					"properties": {
						"content": ["A plain reply."],
						"url": ["https://jane.example/2024/a-reply/"],
						"in-reply-to": ["https://other.example/post/1"]
					}
				}
			]
		}
	]
}
JSON;

	/** A JSON-parsed entry reports its interaction too: a like-of given as a nested h-cite, and an RSVP's answer (issue #168). */
	public function test_json_entries_report_interactions() {
		$body = wp_json_encode(
			array(
				'items' => array(
					array(
						'type'       => array( 'h-entry' ),
						'properties' => array(
							'url'     => array( 'https://jane.example/2024/a-like/' ),
							'like-of' => array(
								array(
									'type'       => array( 'h-cite' ),
									'properties' => array( 'url' => array( 'https://other.example/liked' ) ),
								),
							),
						),
					),
					array(
						'type'       => array( 'h-entry' ),
						'properties' => array(
							'url'         => array( 'https://jane.example/2024/rsvp/' ),
							'rsvp'        => array( 'yes' ),
							'in-reply-to' => array( 'https://events.example/party' ),
						),
					),
				),
			)
		);

		$this->mock_response( 'https://jane.example/feed/mf2-interactions/', $body );

		$raw_items = $this->source->fetch( 'https://jane.example/feed/mf2-interactions/' );
		$like      = $this->source->normalize( $raw_items[0] );
		$rsvp      = $this->source->normalize( $raw_items[1] );

		$this->assertSame( 'like', $like['interaction'] );
		$this->assertSame( 'https://other.example/liked', $like['interaction_url'] );
		$this->assertSame( 'rsvp', $rsvp['interaction'] );
		$this->assertSame( 'yes', $rsvp['interaction_rsvp'] );
		$this->assertSame( 'https://events.example/party', $rsvp['interaction_url'] );
	}

	/** discover() finds an h-feed page with a JSON feed link and, once a live fetch confirms it, prefers that JSON endpoint over the HTML page. */
	public function test_discover_prefers_verified_json_feed_link() {
		$site_html = '<html><head><title>Jane\'s Site</title>'
			. '<link rel="alternate" type="application/mf2+json" href="/feed/mf2/">'
			. '</head><body><div class="h-feed"><article class="h-entry"><p class="p-name">Hi</p></article></div></body></html>';

		$this->mock_response( 'https://jane.example/', $site_html );
		$this->mock_response( 'https://jane.example/feed/mf2/', self::JSON_FEED_BODY );

		$result = $this->source->discover( 'https://jane.example/' );

		$this->assertCount( 1, $result );
		$this->assertSame( 'https://jane.example/feed/mf2/', $result[0]['url'] );
		$this->assertSame( 'application/mf2+json', $result[0]['type'] );
		$this->assertSame( "Jane's Site", $result[0]['title'] );
	}

	/** discover() reads a JSON feed link written without quotes around its attribute values. */
	public function test_discover_reads_unquoted_json_feed_link() {
		$site_html = '<html><head><title>Jane</title>'
			. '<link rel=alternate type=application/mf2+json href=/feed/mf2/>'
			. '</head><body><div class="h-feed"><article class="h-entry"><p class="p-name">Hi</p></article></div></body></html>';

		$this->mock_response( 'https://jane.example/', $site_html );
		$this->mock_response( 'https://jane.example/feed/mf2/', self::JSON_FEED_BODY );

		$result = $this->source->discover( 'https://jane.example/' );

		$this->assertCount( 1, $result );
		$this->assertSame( 'https://jane.example/feed/mf2/', $result[0]['url'] );
		$this->assertSame( 'application/mf2+json', $result[0]['type'] );
	}

	/** discover() falls back to the HTML page candidate when the advertised JSON link doesn't actually verify — a stale/broken link is never trusted on presence alone. */
	public function test_discover_falls_back_to_html_when_json_link_does_not_verify() {
		$site_html = '<html><head><title>Jane\'s Site</title>'
			. '<link rel="alternate" type="application/mf2+json" href="/feed/broken/">'
			. '</head><body><div class="h-feed"><article class="h-entry"><p class="p-name">Hi</p></article></div></body></html>';

		$this->mock_response( 'https://jane.example/', $site_html );
		$this->mock_response( 'https://jane.example/feed/broken/', 'not valid json {{{' );

		$result = $this->source->discover( 'https://jane.example/' );

		$this->assertCount( 1, $result );
		$this->assertSame( 'https://jane.example/', $result[0]['url'] );
		$this->assertSame( 'text/html', $result[0]['type'] );
	}

	/** fetch() recognizes a JSON feed body and parses each h-entry into a raw item, unchanged by whether that URL is the site page or a dedicated JSON endpoint. */
	public function test_fetch_parses_json_feed_body() {
		$this->mock_response( 'https://jane.example/feed/mf2/', self::JSON_FEED_BODY );

		$raw_items = $this->source->fetch( 'https://jane.example/feed/mf2/' );

		$this->assertIsArray( $raw_items );
		$this->assertCount( 2, $raw_items );
		$this->assertSame( 'Hello JSON', $raw_items[0]['name'] );
		$this->assertSame( 'reply', $raw_items[1]['post_type'] );
	}

	/** normalize() maps a JSON-parsed entry's `featured` property the same way it maps an HTML entry's u-photo — same source-agnostic shape either way. */
	public function test_normalize_maps_json_entry_featured_image() {
		$this->mock_response( 'https://jane.example/feed/mf2/', self::JSON_FEED_BODY );

		$raw_items  = $this->source->fetch( 'https://jane.example/feed/mf2/' );
		$normalized = $this->source->normalize( $raw_items[0] );

		$this->assertSame( 'Hello JSON', $normalized['title'] );
		$this->assertSame( 'Jane Doe', $normalized['author'] );
		$this->assertSame( 'https://jane.example/2024/hello-json/', $normalized['permalink'] );
		$this->assertSame( '2024-03-05 10:00:00', $normalized['published_at'] );
		$this->assertSame( 'image', $normalized['post_format'] );
		$this->assertSame( 'https://jane.example/images/hero.jpg', $normalized['featured_image_url'] );
	}

	/** A JSON-parsed reply entry with no media promotes to `note`, the same as an HTML-scraped one (issue #292's precedent, reused via the shared normalize()). */
	public function test_normalize_maps_json_reply_without_media_to_note() {
		$this->mock_response( 'https://jane.example/feed/mf2/', self::JSON_FEED_BODY );

		$raw_items  = $this->source->fetch( 'https://jane.example/feed/mf2/' );
		$normalized = $this->source->normalize( $raw_items[1] );

		$this->assertSame( 'note', $normalized['post_format'] );
	}

	/** fetch() still parses an ordinary HTML h-entry page correctly — sniffing the body's own shape, not anything about the URL, is what decides which parser runs. */
	public function test_fetch_falls_back_to_html_when_body_is_not_json() {
		$this->mock_response( 'https://jane.example/', self::H_FEED_PAGE );

		$raw_items = $this->source->fetch( 'https://jane.example/' );

		$this->assertIsArray( $raw_items );
		$this->assertCount( 2, $raw_items );
		$this->assertSame( 'Hello World', $raw_items[0]['name'] );
	}

	/** normalize() hands on the other sites the post links to, for "Sites you might follow" (issue #623). */
	public function test_normalize_hands_on_linked_sites() {
		$normalized = $this->source->normalize(
			array(
				'name'         => 'A note',
				'permalink'    => 'https://ana.example/2026/a-post/',
				'content_html' => '<p>See <a href="https://elena.example/post/">this</a> and <a href="https://ana.example/other/">mine</a>.</p>',
				'photos'       => array(),
				'videos'       => array(),
				'audios'       => array(),
			)
		);

		$this->assertSame( array( 'elena.example' ), $normalized['linked_sites'] );
	}
}

<?php
/**
 * The follow lists that followed sites publish (issue #623): found from a
 * `<link rel="blogroll">` on the site's home page, read, and kept, so
 * "Sites you might follow" can count the friends who follow the same site.
 *
 * All HTTP is mocked via `pre_http_request`.
 *
 * @package Daymark
 */

/**
 * Daymark_Friend_Follow_Lists.
 */
class Test_Friend_Follow_Lists extends WP_UnitTestCase {

	/**
	 * Mocked responses, keyed by URL.
	 *
	 * @var array<string, mixed>
	 */
	private array $http_responses = array();

	public function set_up(): void {
		parent::set_up();

		Daymark_Subscriptions::install();
		Daymark_Subscription_Html_Cache::reset();

		$this->http_responses = array();

		add_filter( 'pre_http_request', array( $this, 'intercept_http_request' ), 10, 3 );
	}

	public function tear_down(): void {
		remove_filter( 'pre_http_request', array( $this, 'intercept_http_request' ), 10 );
		Daymark_Subscription_Html_Cache::reset();

		parent::tear_down();
	}

	/**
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
	 * @param string $url          URL to mock.
	 * @param string $body         Response body.
	 * @param string $content_type Content-Type header value.
	 * @return void
	 */
	private function mock_response( string $url, string $body, string $content_type = 'text/html; charset=UTF-8' ): void {
		Daymark_Subscription_Html_Cache::reset();

		$this->http_responses[ $url ] = array(
			'headers'  => array( 'content-type' => $content_type ),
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
	 * Follow a site.
	 *
	 * @param string $site_url Its address.
	 * @return int Subscription ID.
	 */
	private function follow( string $site_url ): int {
		return (int) Daymark_Plugin::instance()->subscriptions->create(
			array(
				'site_url' => $site_url,
				'feed_url' => trailingslashit( $site_url ) . 'feed/',
			)
		);
	}

	/**
	 * A follow list with one grouped entry, one feed-only entry and one
	 * heading with nothing under it.
	 *
	 * @return string
	 */
	private function opml(): string {
		return '<?xml version="1.0"?><opml version="2.0"><body>'
			. '<outline text="Friends"><outline type="rss" text="Elena Marsh" xmlUrl="https://elena.example/feed/" htmlUrl="https://elena.example/"/></outline>'
			. '<outline text="Feed only" xmlUrl="https://sam.example/feed.xml"/>'
			. '<outline text="A heading with nothing"/></body></opml>';
	}

	/**
	 * A home page that points at its follow list.
	 *
	 * @param string $href The list's address, as the page writes it.
	 * @return string
	 */
	private function home_page( string $href ): string {
		return '<html><head><title>Ana</title><link rel="alternate" type="application/rss+xml" href="/feed/">'
			. '<link rel="blogroll" type="text/xml" href="' . $href . '" title="Blogroll"></head><body></body></html>';
	}

	/** Groups are flattened, and a row with no address is skipped. */
	public function test_parse_flattens_groups_and_skips_empty_rows(): void {
		$this->assertSame(
			array(
				array(
					'name'     => 'Elena Marsh',
					'site_url' => 'https://elena.example/',
					'feed_url' => 'https://elena.example/feed/',
				),
				array(
					'name'     => 'Feed only',
					'site_url' => '',
					'feed_url' => 'https://sam.example/feed.xml',
				),
			),
			Daymark_Friend_Follow_Lists::parse( $this->opml() )
		);
	}

	/** A page that isn't a follow list, or a broken one, gives nothing and no error. */
	public function test_parse_gives_nothing_for_html_or_broken_xml(): void {
		$this->assertSame( array(), Daymark_Friend_Follow_Lists::parse( '<!doctype html><html><body>Not found</body></html>' ) );
		$this->assertSame( array(), Daymark_Friend_Follow_Lists::parse( '<opml><body><outline' ) );
		$this->assertSame( array(), Daymark_Friend_Follow_Lists::parse( '' ) );
	}

	/** A very long list is cut at five hundred entries. */
	public function test_parse_stops_at_five_hundred(): void {
		$rows = '';

		for ( $i = 0; $i < 600; $i++ ) {
			$rows .= '<outline text="Site ' . $i . '" xmlUrl="https://site' . $i . '.example/feed/" htmlUrl="https://site' . $i . '.example/"/>';
		}

		$this->assertCount( 500, Daymark_Friend_Follow_Lists::parse( '<opml version="2.0"><body>' . $rows . '</body></opml>' ) );
	}

	/** Addresses that aren't web addresses, and markup in a name, don't get through. */
	public function test_parse_cleans_what_it_keeps(): void {
		$xml = '<opml version="2.0"><body>'
			. '<outline text="&lt;b&gt;Bold&lt;/b&gt; name" xmlUrl="javascript:alert(1)" htmlUrl="https://ok.example/"/>'
			. '<outline text="Nothing usable" xmlUrl="ftp://files.example/feed" htmlUrl="mailto:x@y.example"/>'
			. '</body></opml>';

		$this->assertSame(
			array(
				array(
					'name'     => 'Bold name',
					'site_url' => 'https://ok.example/',
					'feed_url' => '',
				),
			),
			Daymark_Friend_Follow_Lists::parse( $xml )
		);
	}

	/** The list is found from the home page's blogroll link, relative or not, and kept. */
	public function test_refresh_finds_the_list_from_the_home_page(): void {
		$id = $this->follow( 'https://ana.example/' );

		$this->mock_response( 'https://ana.example/', $this->home_page( '/?daymark_blogroll=opml' ) );
		$this->mock_response( 'https://ana.example/?daymark_blogroll=opml', $this->opml(), 'text/x-opml+xml' );

		$this->assertTrue( Daymark_Friend_Follow_Lists::refresh( $id ) );

		$lists = Daymark_Friend_Follow_Lists::all();

		$this->assertCount( 2, $lists[ $id ]['entries'] );
		$this->assertSame( 'Elena Marsh', $lists[ $id ]['entries'][0]['name'] );
		$this->assertSame( 'https://elena.example/', $lists[ $id ]['entries'][0]['site_url'] );
		$this->assertSame( 'https://elena.example/feed/', $lists[ $id ]['entries'][0]['feed_url'] );
		$this->assertGreaterThan( time() - 60, $lists[ $id ]['entries'][0]['first_seen'] );
		$this->assertGreaterThan( time() - 60, $lists[ $id ]['checked_at'] );
	}

	/** A list that fails to load keeps the last good one, and an entry keeps the day it was first seen. */
	public function test_refresh_keeps_first_seen_and_the_last_good_list(): void {
		$id = $this->follow( 'https://ana.example/' );

		$this->mock_response( 'https://ana.example/', $this->home_page( 'https://ana.example/blogroll.opml' ) );
		$this->mock_response( 'https://ana.example/blogroll.opml', $this->opml(), 'text/x-opml+xml' );
		$this->assertTrue( Daymark_Friend_Follow_Lists::refresh( $id ) );

		// Pretend that first read was a month ago.
		$lists = get_option( 'daymark_friend_follow_lists' );
		$month = time() - 30 * DAY_IN_SECONDS;

		$lists[ $id ]['entries'][0]['first_seen'] = $month;
		$lists[ $id ]['entries'][1]['first_seen'] = $month;
		update_option( 'daymark_friend_follow_lists', $lists, false );

		// The file is now as big as Daymark will read: cut off, so refused.
		$this->mock_response( 'https://ana.example/blogroll.opml', str_repeat( 'x', MB_IN_BYTES ), 'text/x-opml+xml' );
		$this->assertWPError( Daymark_Friend_Follow_Lists::refresh( $id ) );
		$this->assertCount( 2, Daymark_Friend_Follow_Lists::all()[ $id ]['entries'] );

		// And now it is an error page.
		$this->mock_response( 'https://ana.example/blogroll.opml', '<html><body>Oops</body></html>' );
		$this->assertWPError( Daymark_Friend_Follow_Lists::refresh( $id ) );
		$this->assertCount( 2, Daymark_Friend_Follow_Lists::all()[ $id ]['entries'] );

		// A good list again, with one entry gone and one new.
		$this->mock_response(
			'https://ana.example/blogroll.opml',
			'<opml version="2.0"><body>'
			. '<outline text="Elena M." xmlUrl="https://elena.example/feed/" htmlUrl="https://elena.example/"/>'
			. '<outline text="Kitchen Notes" xmlUrl="https://kitchen.example/feed/" htmlUrl="https://kitchen.example/"/>'
			. '</body></opml>',
			'text/x-opml+xml'
		);
		$this->assertTrue( Daymark_Friend_Follow_Lists::refresh( $id ) );

		$entries = Daymark_Friend_Follow_Lists::all()[ $id ]['entries'];

		$this->assertSame( array( 'Elena M.', 'Kitchen Notes' ), wp_list_pluck( $entries, 'name' ) );
		$this->assertSame( $month, $entries[0]['first_seen'] );
		$this->assertGreaterThan( time() - 60, $entries[1]['first_seen'] );
	}

	/** A site that publishes no list is still marked as checked, so it isn't asked again for a week. */
	public function test_a_site_with_no_list_is_marked_checked(): void {
		$id = $this->follow( 'https://ana.example/' );

		$this->mock_response( 'https://ana.example/', '<html><head><title>Ana</title></head><body></body></html>' );

		$this->assertTrue( Daymark_Friend_Follow_Lists::refresh( $id ) );

		$lists = Daymark_Friend_Follow_Lists::all();

		$this->assertSame( array(), $lists[ $id ]['entries'] );
		$this->assertGreaterThan( time() - 60, $lists[ $id ]['checked_at'] );
	}

	/** A list on a private network address is never fetched. */
	public function test_refresh_refuses_a_list_on_a_private_address(): void {
		$id = $this->follow( 'https://ana.example/' );

		$this->mock_response( 'https://ana.example/', $this->home_page( 'http://192.168.1.10/blogroll.opml' ) );
		$this->mock_response( 'http://192.168.1.10/blogroll.opml', $this->opml(), 'text/x-opml+xml' );

		$this->assertWPError( Daymark_Friend_Follow_Lists::refresh( $id ) );
		$this->assertSame( array(), Daymark_Friend_Follow_Lists::all()[ $id ]['entries'] );
	}

	/** One run checks five friends that are due; unfollowing drops a friend's list. */
	public function test_run_checks_five_stale_friends_and_forget_drops_one(): void {
		$ids = array();

		for ( $i = 1; $i <= 7; $i++ ) {
			$ids[] = $this->follow( 'https://friend' . $i . '.example/' );
			$this->mock_response( 'https://friend' . $i . '.example/', '<html><head></head><body></body></html>' );
		}

		$this->assertSame( 5, Daymark_Friend_Follow_Lists::run() );
		$this->assertCount( 5, Daymark_Friend_Follow_Lists::all() );
		$this->assertSame( 2, Daymark_Friend_Follow_Lists::run() );
		$this->assertSame( 0, Daymark_Friend_Follow_Lists::run() );

		Daymark_Friend_Follow_Lists::forget( $ids[0] );
		$this->assertArrayNotHasKey( $ids[0], Daymark_Friend_Follow_Lists::all() );
		$this->assertCount( 6, Daymark_Friend_Follow_Lists::all() );
	}

	/** Unfollowing a site drops its list through the plugin's own hook. */
	public function test_unfollowing_forgets_the_list(): void {
		$id = $this->follow( 'https://ana.example/' );

		$this->mock_response( 'https://ana.example/', '<html><head></head><body></body></html>' );
		Daymark_Friend_Follow_Lists::refresh( $id );
		$this->assertArrayHasKey( $id, Daymark_Friend_Follow_Lists::all() );

		Daymark_Plugin::instance()->subscriptions->unsubscribe( $id );

		$this->assertArrayNotHasKey( $id, Daymark_Friend_Follow_Lists::all() );
	}

	/** With the feature turned off by its filter, a run reads nothing. */
	public function test_run_does_nothing_when_the_feature_is_off(): void {
		$this->follow( 'https://ana.example/' );
		add_filter( 'daymark_site_suggestions_from_friends', '__return_false' );

		$ran = Daymark_Friend_Follow_Lists::run();

		remove_filter( 'daymark_site_suggestions_from_friends', '__return_false' );

		$this->assertSame( 0, $ran );
		$this->assertSame( array(), Daymark_Friend_Follow_Lists::all() );
	}
}

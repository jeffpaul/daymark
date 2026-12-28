<?php
/**
 * The one-time check a site passes before "Sites you might follow" can
 * show it on the word of the sites you follow (issue #623): it must have a
 * working feed, and must not post like a news site or have many authors.
 *
 * All HTTP is mocked via `pre_http_request`.
 *
 * @package Daymark
 */

/**
 * Daymark_Suggested_Site_Check.
 */
class Test_Suggested_Site_Check extends WP_UnitTestCase {

	/**
	 * Mocked responses, keyed by URL.
	 *
	 * @var array<string, mixed>
	 */
	private array $http_responses = array();

	/**
	 * Every URL asked for, mocked or not.
	 *
	 * @var string[]
	 */
	private array $requested = array();

	/**
	 * The sources registered before a test, put back after it.
	 *
	 * @var array<string, Daymark_Subscription_Source>
	 */
	private array $sources_before = array();

	public function set_up(): void {
		parent::set_up();

		Daymark_Subscriptions::install();
		Daymark_Subscription_Html_Cache::reset();

		// The registry is one object for the whole run, and other test
		// files leave stub sources in it that "find a feed" at any
		// address. Only the built-in sources may answer here.
		$sources              = new ReflectionProperty( Daymark_Subscription_Source_Registry::class, 'sources' );
		$this->sources_before = $sources->getValue( Daymark_Subscription_Source_Registry::instance() );

		$sources->setValue(
			Daymark_Subscription_Source_Registry::instance(),
			array_filter(
				$this->sources_before,
				static function ( $source ): bool {
					return 0 === strpos( get_class( $source ), 'Daymark_Subscription_Source_' );
				}
			)
		);

		$this->http_responses = array();
		$this->requested      = array();

		add_filter( 'pre_http_request', array( $this, 'intercept_http_request' ), 10, 3 );
		add_action( 'wp_feed_options', array( $this, 'disable_feed_cache' ), 10, 2 );
	}

	public function tear_down(): void {
		remove_filter( 'pre_http_request', array( $this, 'intercept_http_request' ), 10 );
		remove_action( 'wp_feed_options', array( $this, 'disable_feed_cache' ), 10 );
		Daymark_Subscription_Html_Cache::reset();

		$sources = new ReflectionProperty( Daymark_Subscription_Source_Registry::class, 'sources' );
		$sources->setValue( Daymark_Subscription_Source_Registry::instance(), $this->sources_before );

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
	 * @param mixed  $preempt     Existing short-circuit value.
	 * @param array  $parsed_args Request args (unused).
	 * @param string $url         Requested URL.
	 * @return mixed
	 */
	public function intercept_http_request( $preempt, $parsed_args, $url ) {
		$this->requested[] = $url;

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
	private function mock_response( string $url, string $body, string $content_type = 'application/rss+xml; charset=UTF-8' ): void {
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
	 * Posts as a source's normalize() gives them, newest first.
	 *
	 * @param int      $count       How many.
	 * @param int      $hours_apart Hours between one post and the next.
	 * @param string[] $authors     Author names, used in turn.
	 * @return array<int, array<string, mixed>>
	 */
	private function items( int $count, int $hours_apart, array $authors = array( 'Elena' ) ): array {
		$items = array();

		for ( $i = 0; $i < $count; $i++ ) {
			$items[] = array(
				'title'        => 'Post ' . $i,
				'permalink'    => 'https://elena.example/post-' . $i . '/',
				'published_at' => gmdate( 'Y-m-d H:i:s', time() - $i * $hours_apart * HOUR_IN_SECONDS ),
				'author'       => $authors[ $i % count( $authors ) ],
			);
		}

		return $items;
	}

	/**
	 * An RSS feed with a post every so many hours.
	 *
	 * @param string $site        The site's address, with its closing slash.
	 * @param int    $count       How many posts.
	 * @param int    $hours_apart Hours between one post and the next.
	 * @return string
	 */
	private function rss( string $site, int $count, int $hours_apart ): string {
		$items = '';

		for ( $i = 0; $i < $count; $i++ ) {
			$items .= '<item><title>Post ' . $i . '</title><link>' . $site . 'post-' . $i . '/</link><guid>' . $site . 'post-' . $i . '/</guid>'
				. '<pubDate>' . gmdate( 'D, d M Y H:i:s', time() - $i * $hours_apart * HOUR_IN_SECONDS ) . ' +0000</pubDate>'
				. '<description>Words.</description></item>';
		}

		return '<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>A Site</title><link>' . $site . '</link>' . $items . '</channel></rss>';
	}

	/**
	 * A candidate as Daymark_Friend_Vouches hands one over.
	 *
	 * @param string $host     Its host.
	 * @param string $feed_url The feed a friend's list gave, if any.
	 * @param string $name     The name a friend's list gave, if any.
	 * @return array{id: string, url: string, feed_url: string, name: string}
	 */
	private function candidate( string $host, string $feed_url = '', string $name = '' ): array {
		return array(
			'id'       => $host,
			'url'      => 'https://' . $host . '/',
			'feed_url' => $feed_url,
			'name'     => $name,
		);
	}

	/** A calm, single-author feed is fine; an empty one, a firehose and a many-author one are not. */
	public function test_judge(): void {
		$this->assertSame( 'no_posts', Daymark_Suggested_Site_Check::judge( array() ) );
		$this->assertSame( '', Daymark_Suggested_Site_Check::judge( $this->items( 10, 48 ) ) );
		$this->assertSame( 'too_busy', Daymark_Suggested_Site_Check::judge( $this->items( 10, 7 ) ) );
		$this->assertSame( '', Daymark_Suggested_Site_Check::judge( $this->items( 10, 8 ) ) );
		$this->assertSame( '', Daymark_Suggested_Site_Check::judge( $this->items( 4, 1 ) ) );
		$this->assertSame( 'many_authors', Daymark_Suggested_Site_Check::judge( $this->items( 10, 48, array( 'A', 'B', 'C', 'D' ) ) ) );
		$this->assertSame( '', Daymark_Suggested_Site_Check::judge( $this->items( 10, 48, array( 'A', 'B', 'C' ) ) ) );
		$this->assertSame( '', Daymark_Suggested_Site_Check::judge( $this->items( 10, 48, array( 'Elena', ' elena ', '' ) ) ) );
	}

	/** Only the ten newest posts are looked at, however the feed orders them. */
	public function test_judge_looks_at_the_ten_newest_posts(): void {
		$busy_long_ago = array_merge( $this->items( 10, 48 ), $this->items( 10, 1 ) );

		foreach ( $busy_long_ago as $index => $item ) {
			if ( $index >= 10 ) {
				$busy_long_ago[ $index ]['published_at'] = gmdate( 'Y-m-d H:i:s', time() - YEAR_IN_SECONDS - $index * HOUR_IN_SECONDS );
			}
		}

		shuffle( $busy_long_ago );

		$this->assertSame( '', Daymark_Suggested_Site_Check::judge( $busy_long_ago ) );
	}

	/** A post with no date can't say how busy a site is, so it is left out of that measure. */
	public function test_judge_ignores_posts_with_no_date_for_the_span(): void {
		$items = $this->items( 12, 1 );

		foreach ( array( 2, 5, 8, 11 ) as $index ) {
			$items[ $index ]['published_at'] = '';
		}

		$this->assertSame( '', Daymark_Suggested_Site_Check::judge( $items ) );
	}

	/** A calm site found from its own front page passes, and its feed and name are kept. */
	public function test_check_passes_a_calm_site_and_keeps_its_feed(): void {
		$this->mock_response(
			'https://elena.example/',
			'<html><head><title>Elena Marsh</title><link rel="alternate" type="application/rss+xml" href="https://elena.example/feed/"></head><body></body></html>',
			'text/html; charset=UTF-8'
		);
		$this->mock_response( 'https://elena.example/feed/', $this->rss( 'https://elena.example/', 10, 48 ) );

		$result = Daymark_Suggested_Site_Check::check( $this->candidate( 'elena.example' ) );

		$this->assertSame( 'ok', $result['status'] );
		$this->assertSame( '', $result['reason'] );
		$this->assertSame( 'https://elena.example/feed/', $result['feed_url'] );
		$this->assertSame( 'Elena Marsh', $result['name'] );
		$this->assertSame( 'ok', Daymark_Suggested_Site_Check::status( 'elena.example' ) );
		$this->assertSame( 'https://elena.example/feed/', Daymark_Suggested_Site_Check::feed_for( 'https://www.elena.example' ) );
		$this->assertSame( 'https://elena.example/feed/', Daymark_Suggested_Site_Check::feed_for( 'https://elena.example/about/' ) );
		$this->assertSame( '', Daymark_Suggested_Site_Check::feed_for( 'https://other.example/' ) );
	}

	/** The feed a friend's list gave is tried first; when it is dead, the site's own page is asked. */
	public function test_check_uses_the_list_feed_then_falls_back_to_the_page(): void {
		$this->mock_response(
			'https://elena.example/',
			'<html><head><title>Ignored</title><link rel="alternate" type="application/rss+xml" href="https://elena.example/new-feed/"></head><body></body></html>',
			'text/html; charset=UTF-8'
		);
		$this->mock_response( 'https://elena.example/new-feed/', $this->rss( 'https://elena.example/', 10, 48 ) );

		$result = Daymark_Suggested_Site_Check::check( $this->candidate( 'elena.example', 'https://elena.example/old-feed/', 'Elena from the list' ) );

		$this->assertSame( 'ok', $result['status'] );
		$this->assertSame( 'https://elena.example/new-feed/', $result['feed_url'] );
		$this->assertSame( 'Elena from the list', $result['name'] );
	}

	/** A working feed from a friend's list is used as it is. */
	public function test_check_uses_a_working_list_feed(): void {
		$this->mock_response( 'https://elena.example/custom.xml', $this->rss( 'https://elena.example/', 3, 100 ) );

		$result = Daymark_Suggested_Site_Check::check( $this->candidate( 'elena.example', 'https://elena.example/custom.xml', 'Elena Marsh' ) );

		$this->assertSame( 'ok', $result['status'] );
		$this->assertSame( 'https://elena.example/custom.xml', $result['feed_url'] );
	}

	/** A site with no feed is turned down. */
	public function test_check_turns_down_a_site_with_no_feed(): void {
		$this->mock_response( 'https://video.example/', '<html><head><title>Videos</title></head><body></body></html>', 'text/html; charset=UTF-8' );

		$result = Daymark_Suggested_Site_Check::check( $this->candidate( 'video.example' ) );

		$this->assertSame( 'turned_down', $result['status'] );
		$this->assertSame( 'no_feed', $result['reason'] );
		$this->assertSame( 'turned_down', Daymark_Suggested_Site_Check::status( 'video.example' ) );
		$this->assertSame( '', Daymark_Suggested_Site_Check::feed_for( 'https://video.example/' ) );
	}

	/** A site that posts all day is turned down. */
	public function test_check_turns_down_a_firehose(): void {
		$this->mock_response(
			'https://news.example/',
			'<html><head><link rel="alternate" type="application/rss+xml" href="https://news.example/feed/"></head><body></body></html>',
			'text/html; charset=UTF-8'
		);
		$this->mock_response( 'https://news.example/feed/', $this->rss( 'https://news.example/', 20, 1 ) );

		$result = Daymark_Suggested_Site_Check::check( $this->candidate( 'news.example' ) );

		$this->assertSame( 'turned_down', $result['status'] );
		$this->assertSame( 'too_busy', $result['reason'] );
	}

	/** An address on a private network is never asked, is turned down, and is left alone for ninety days. */
	public function test_check_refuses_a_private_address_and_is_not_retried(): void {
		$candidate = array(
			'id'       => '192.168.1.10',
			'url'      => 'http://192.168.1.10/',
			'feed_url' => 'http://192.168.1.10/feed/',
			'name'     => '',
		);

		$result = Daymark_Suggested_Site_Check::check( $candidate );

		$this->assertSame( 'turned_down', $result['status'] );
		$this->assertSame( array(), $this->requested );
		$this->assertSame( 'turned_down', Daymark_Suggested_Site_Check::status( '192.168.1.10' ) );

		Daymark_Suggested_Site_Check::queue( array( $candidate ) );
		$this->assertSame( 0, Daymark_Suggested_Site_Check::run() );

		$checks                               = get_option( 'daymark_suggested_site_checks' );
		$checks['192.168.1.10']['checked_at'] = time() - 91 * DAY_IN_SECONDS;
		update_option( 'daymark_suggested_site_checks', $checks, false );

		$this->assertSame( 'unknown', Daymark_Suggested_Site_Check::status( '192.168.1.10' ) );
	}

	/** A site never checked is unknown. */
	public function test_status_of_a_site_never_checked(): void {
		$this->assertSame( 'unknown', Daymark_Suggested_Site_Check::status( 'never.example' ) );
		$this->assertNull( Daymark_Suggested_Site_Check::get( 'never.example' ) );
	}

	/** One run checks three sites and leaves the rest for the next run. */
	public function test_run_checks_three_and_keeps_the_rest_queued(): void {
		$candidates = array();

		for ( $i = 1; $i <= 5; $i++ ) {
			$candidates[] = $this->candidate( 'site' . $i . '.example' );
		}

		Daymark_Suggested_Site_Check::queue( $candidates );
		Daymark_Suggested_Site_Check::queue( $candidates );

		$this->assertNotFalse( wp_next_scheduled( Daymark_Suggested_Site_Check::CRON ) );
		$this->assertSame( 3, Daymark_Suggested_Site_Check::run() );
		$this->assertNotFalse( wp_next_scheduled( Daymark_Suggested_Site_Check::CRON ) );
		$this->assertSame( 2, Daymark_Suggested_Site_Check::run() );
		$this->assertSame( 0, Daymark_Suggested_Site_Check::run() );
		$this->assertSame( 'turned_down', Daymark_Suggested_Site_Check::status( 'site5.example' ) );
	}

	/** Each finished check is announced, so the list can be brought up to date. */
	public function test_check_fires_its_action(): void {
		$fired = 0;
		$count = static function () use ( &$fired ): void {
			++$fired;
		};

		add_action( 'daymark_suggested_site_checked', $count );
		Daymark_Suggested_Site_Check::check( $this->candidate( 'video.example' ) );
		remove_action( 'daymark_suggested_site_checked', $count );

		$this->assertSame( 1, $fired );
	}

	/** With the feature turned off by its filter, nothing is queued or checked. */
	public function test_nothing_runs_when_the_feature_is_off(): void {
		add_filter( 'daymark_site_suggestions_from_friends', '__return_false' );

		Daymark_Suggested_Site_Check::queue( array( $this->candidate( 'elena.example' ) ) );
		$ran = Daymark_Suggested_Site_Check::run();

		remove_filter( 'daymark_site_suggestions_from_friends', '__return_false' );

		$this->assertSame( 0, $ran );
		$this->assertSame( array(), $this->requested );
		$this->assertSame( 'unknown', Daymark_Suggested_Site_Check::status( 'elena.example' ) );
	}
}

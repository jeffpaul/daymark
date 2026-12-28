<?php
/**
 * Counting the followed sites ("friends") that vouch for a site, by
 * following it or by linking to it (issue #623): the bar of two different
 * friends, what counts as one friend and one site, and the summary that
 * "Sites you might follow" reads.
 *
 * All HTTP is mocked via `pre_http_request`.
 *
 * @package Daymark
 */

/**
 * Daymark_Friend_Vouches.
 */
class Test_Friend_Vouches extends WP_UnitTestCase {

	/**
	 * Mocked responses, keyed by URL.
	 *
	 * @var array<string, mixed>
	 */
	private array $http_responses = array();

	/**
	 * Every URL asked for.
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
	 * @param SimplePie $feed Feed object.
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
	private function mock_response( string $url, string $body, string $content_type = 'text/html; charset=UTF-8' ): void {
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
	 * @param string $title    Its name.
	 * @param string $status   active, or error for a site whose feed stopped working.
	 * @return int Subscription ID.
	 */
	private function follow( string $site_url, string $title, string $status = 'active' ): int {
		$id = Daymark_Plugin::instance()->subscriptions->create(
			array(
				'site_url'   => $site_url,
				'feed_url'   => trailingslashit( $site_url ) . 'feed/',
				'site_title' => $title,
				'status'     => $status,
			)
		);

		$this->assertIsInt( $id );

		return (int) $id;
	}

	/**
	 * A followed post that links to some sites.
	 *
	 * @param int      $subscription_id Whose post.
	 * @param string[] $hosts           The sites it links to.
	 * @param int      $days_ago        How long ago it was published.
	 * @return int Post ID.
	 */
	private function linked( int $subscription_id, array $hosts, int $days_ago = 1 ): int {
		$post_id = (int) self::factory()->post->create(
			array(
				'post_type'   => Daymark_Subscription_Post_Type::POST_TYPE,
				'post_status' => 'publish',
			)
		);

		update_post_meta( $post_id, 'subscription_id', $subscription_id );
		update_post_meta( $post_id, 'published_at', gmdate( 'Y-m-d H:i:s', time() - $days_ago * DAY_IN_SECONDS ) );
		Daymark_Link_Notes::store( $post_id, $hosts );

		return $post_id;
	}

	/**
	 * Keep a followed site's follow list.
	 *
	 * @param int                               $subscription_id Whose list.
	 * @param array<int, array<string, mixed>> $entries         Each with `name`, `site_url`, `feed_url`, and optionally `first_seen`.
	 * @return void
	 */
	private function lists( int $subscription_id, array $entries ): void {
		$stored = get_option( Daymark_Friend_Follow_Lists::OPTION, array() );

		$stored[ $subscription_id ] = array(
			'checked_at' => time(),
			'entries'    => array_map(
				static function ( array $entry ): array {
					return $entry + array(
						'name'       => '',
						'site_url'   => '',
						'feed_url'   => '',
						'first_seen' => time() - DAY_IN_SECONDS,
					);
				},
				$entries
			),
		);

		update_option( Daymark_Friend_Follow_Lists::OPTION, $stored, false );
	}

	/**
	 * Keep an answer of the one-time check.
	 *
	 * @param string $site_id  The site's ID.
	 * @param string $reason   '' for a pass; otherwise why it was turned down.
	 * @param string $name     The name the check found.
	 * @param string $feed_url The feed the check found.
	 * @return void
	 */
	private function passed( string $site_id, string $reason = '', string $name = '', string $feed_url = '' ): void {
		$stored = get_option( Daymark_Suggested_Site_Check::OPTION, array() );

		$stored[ $site_id ] = array(
			'status'     => '' === $reason ? 'ok' : 'turned_down',
			'reason'     => $reason,
			'feed_url'   => $feed_url,
			'name'       => $name,
			'checked_at' => time(),
		);

		update_option( Daymark_Suggested_Site_Check::OPTION, $stored, false );
	}

	/**
	 * The IDs of the candidates.
	 *
	 * @return string[]
	 */
	private function candidate_ids(): array {
		return wp_list_pluck( Daymark_Friend_Vouches::candidates(), 'id' );
	}

	/** The bar is two different friends. */
	public function test_two_friends_linking_is_a_candidate_and_one_is_not(): void {
		$ana = $this->follow( 'https://ana.example/', 'Ana Ruiz' );
		$sam = $this->follow( 'https://sam.example/', 'Sam Okafor' );
		$this->linked( $ana, array( 'elena.example', 'lonely.example' ) );
		$this->linked( $sam, array( 'elena.example' ) );

		$found = Daymark_Friend_Vouches::candidates();

		$this->assertCount( 1, $found );
		$this->assertSame( 'elena.example', $found[0]['id'] );
		$this->assertSame( 'https://elena.example/', $found[0]['url'] );
		$this->assertSame( array( 'Ana Ruiz', 'Sam Okafor' ), $found[0]['links'] );
		$this->assertSame( array(), $found[0]['follows'] );
	}

	/** One person's blog feed and notes feed, both followed, are one friend. */
	public function test_two_feeds_on_one_host_are_one_friend(): void {
		$blog  = $this->follow( 'https://ana.example/', 'Ana Ruiz' );
		$notes = $this->follow( 'https://www.ana.example/notes/', 'Ana Ruiz: notes' );
		$this->linked( $blog, array( 'elena.example' ) );
		$this->linked( $notes, array( 'elena.example' ) );
		$this->lists( $notes, array( array( 'site_url' => 'https://elena.example/' ) ) );

		$this->assertSame( array(), Daymark_Friend_Vouches::candidates() );

		// With a second friend it counts, and the first follow names the first.
		$this->linked( $this->follow( 'https://sam.example/', 'Sam Okafor' ), array( 'elena.example' ) );

		$found = Daymark_Friend_Vouches::candidates();

		$this->assertCount( 1, $found );
		$this->assertSame( array( 'Ana Ruiz' ), $found[0]['follows'] );
		$this->assertSame( array( 'Sam Okafor' ), $found[0]['links'] );
	}

	/** One friend following and another linking make two. */
	public function test_a_follow_and_a_link_from_different_friends_count(): void {
		$ana = $this->follow( 'https://ana.example/', 'Ana Ruiz' );
		$sam = $this->follow( 'https://sam.example/', 'Sam Okafor' );
		$this->lists( $ana, array( array( 'site_url' => 'https://elena.example/' ) ) );
		$this->linked( $sam, array( 'elena.example' ) );

		$found = Daymark_Friend_Vouches::candidates();

		$this->assertCount( 1, $found );
		$this->assertSame( array( 'Ana Ruiz' ), $found[0]['follows'] );
		$this->assertSame( array( 'Sam Okafor' ), $found[0]['links'] );
	}

	/** A friend who follows a site and links to it is still one friend. */
	public function test_one_friend_following_and_linking_is_still_one(): void {
		$ana = $this->follow( 'https://ana.example/', 'Ana Ruiz' );
		$this->lists( $ana, array( array( 'site_url' => 'https://elena.example/' ) ) );
		$this->linked( $ana, array( 'elena.example' ) );

		$this->assertSame( array(), Daymark_Friend_Vouches::candidates() );
	}

	/** A friend who does both is named once, as following. */
	public function test_a_friend_who_follows_and_links_is_named_as_following(): void {
		$ana = $this->follow( 'https://ana.example/', 'Ana Ruiz' );
		$sam = $this->follow( 'https://sam.example/', 'Sam Okafor' );
		$this->lists( $ana, array( array( 'site_url' => 'https://elena.example/' ) ) );
		$this->linked( $ana, array( 'elena.example' ) );
		$this->linked( $sam, array( 'elena.example' ) );

		$found = Daymark_Friend_Vouches::candidates();

		$this->assertSame( array( 'Ana Ruiz' ), $found[0]['follows'] );
		$this->assertSame( array( 'Sam Okafor' ), $found[0]['links'] );
	}

	/** A site two friends follow takes its name and feed from their lists. */
	public function test_two_friends_following_use_the_lists_name_and_feed(): void {
		$ana = $this->follow( 'https://ana.example/', 'Ana Ruiz' );
		$sam = $this->follow( 'https://sam.example/', 'Sam Okafor' );
		$this->lists(
			$ana,
			array(
				array(
					'name'     => 'Elena Marsh',
					'site_url' => 'https://elena.example/',
					'feed_url' => 'https://elena.example/feed/',
				),
			)
		);
		$this->lists( $sam, array( array( 'site_url' => 'https://www.elena.example' ) ) );

		$found = Daymark_Friend_Vouches::candidates();

		$this->assertCount( 1, $found );
		$this->assertSame( 'elena.example', $found[0]['id'] );
		$this->assertSame( 'Elena Marsh', $found[0]['name'] );
		$this->assertSame( 'https://elena.example/feed/', $found[0]['feed_url'] );
		$this->assertSame( array( 'Ana Ruiz', 'Sam Okafor' ), $found[0]['follows'] );
		$this->assertSame( array(), $found[0]['links'] );
	}

	/**
	 * A list entry with a feed and no site address is that feed's own
	 * address, never the feed host: many people's feeds share one host.
	 */
	public function test_feed_only_entries_on_a_shared_feed_host_are_different_sites(): void {
		$ana = $this->follow( 'https://ana.example/', 'Ana Ruiz' );
		$sam = $this->follow( 'https://sam.example/', 'Sam Okafor' );
		$this->lists( $ana, array( array( 'feed_url' => 'https://feeds.example/elena' ) ) );
		$this->lists( $sam, array( array( 'feed_url' => 'https://feeds.example/someone-else' ) ) );

		$this->assertSame( array(), Daymark_Friend_Vouches::candidates() );

		$this->lists( $sam, array( array( 'feed_url' => 'https://feeds.example/elena' ) ) );

		$found = Daymark_Friend_Vouches::candidates();

		$this->assertSame( array( 'feeds.example/elena' ), wp_list_pluck( $found, 'id' ) );
		$this->assertSame( 'https://feeds.example/elena', $found[0]['feed_url'] );
	}

	/** A link counts for one year, and only from a post that is still kept. */
	public function test_links_older_than_a_year_and_trashed_posts_do_not_count(): void {
		$ana = $this->follow( 'https://ana.example/', 'Ana Ruiz' );
		$sam = $this->follow( 'https://sam.example/', 'Sam Okafor' );
		$kim = $this->follow( 'https://kim.example/', 'Kim Tran' );
		$this->linked( $ana, array( 'elena.example', 'old.example', 'gone.example' ) );
		$this->linked( $sam, array( 'old.example' ), 366 );
		$this->linked( $sam, array( 'elena.example' ), 364 );
		wp_trash_post( $this->linked( $kim, array( 'gone.example' ) ) );

		$this->assertSame( array( 'elena.example' ), $this->candidate_ids() );
	}

	/** Only a site followed now, with a feed that works, is a friend. */
	public function test_failing_or_unfollowed_friends_do_not_count(): void {
		$ana = $this->follow( 'https://ana.example/', 'Ana Ruiz' );
		$sam = $this->follow( 'https://sam.example/', 'Sam Okafor', 'error' );
		$kim = $this->follow( 'https://kim.example/', 'Kim Tran' );
		$this->linked( $ana, array( 'elena.example', 'marta.example' ) );
		$this->linked( $sam, array( 'elena.example' ) );
		$this->lists( $sam, array( array( 'site_url' => 'https://elena.example/' ) ) );
		$kims_post = $this->linked( $kim, array( 'marta.example' ) );

		$this->assertSame( array( 'marta.example' ), $this->candidate_ids() );

		// The row goes; the post is left behind on purpose, as an orphan.
		Daymark_Plugin::instance()->subscriptions->delete( $kim );

		$this->assertSame( 'publish', get_post_status( $kims_post ) );
		$this->assertSame( array(), Daymark_Friend_Vouches::candidates() );
	}

	/** Your own site, and a site you follow already, are never suggested. */
	public function test_this_site_and_followed_sites_are_never_candidates(): void {
		$own = Daymark_Link_Notes::host( home_url( '/' ) );
		$ana = $this->follow( 'https://ana.example/', 'Ana Ruiz' );
		$sam = $this->follow( 'https://sam.example/', 'Sam Okafor' );
		$this->follow( 'https://kim.example/', 'Kim Tran', 'error' );
		$this->follow( 'https://social.example/@marta', 'Marta' );

		$hosts = array( $own, 'sam.example', 'kim.example', 'social.example', 'elena.example' );
		$this->linked( $ana, array_merge( $hosts, array( 'ana.example' ) ) );
		$this->linked( $sam, array_merge( $hosts, array( 'ana.example' ) ) );
		$this->lists(
			$ana,
			array(
				array( 'site_url' => 'https://social.example/@marta' ),
				array( 'site_url' => 'https://social.example/@noor' ),
				array( 'site_url' => home_url( '/' ) ),
			)
		);
		$this->lists(
			$sam,
			array(
				array( 'site_url' => 'https://social.example/@marta/' ),
				array( 'site_url' => 'https://social.example/@noor' ),
				array( 'site_url' => home_url( '/about/' ) ),
			)
		);

		$ids = $this->candidate_ids();
		sort( $ids );

		// Another person on a shared host is not the one already followed.
		$this->assertSame( array( 'elena.example', 'social.example/@noor' ), $ids );
	}

	/** A site followed under another address is known by its feed. */
	public function test_a_listed_feed_that_is_followed_already_is_not_a_candidate(): void {
		$ana = $this->follow( 'https://ana.example/', 'Ana Ruiz' );
		$sam = $this->follow( 'https://sam.example/', 'Sam Okafor' );

		Daymark_Plugin::instance()->subscriptions->create(
			array(
				'site_url'   => 'https://elena.example/',
				'feed_url'   => 'https://feeds.example/elena',
				'site_title' => 'Elena Marsh',
			)
		);

		$this->lists( $ana, array( array( 'feed_url' => 'https://feeds.example/elena' ) ) );
		$this->lists( $sam, array( array( 'feed_url' => 'https://feeds.example/elena/' ) ) );

		$this->assertSame( array(), Daymark_Friend_Vouches::candidates() );
	}

	/** A post with no date of its own counts from the day it arrived. */
	public function test_a_post_with_no_date_counts_from_the_day_it_arrived(): void {
		$ana = $this->follow( 'https://ana.example/', 'Ana Ruiz' );
		$sam = $this->follow( 'https://sam.example/', 'Sam Okafor' );
		$this->linked( $ana, array( 'elena.example' ) );
		update_post_meta( $this->linked( $sam, array( 'elena.example' ) ), 'published_at', '' );

		$this->assertSame( array( 'elena.example' ), $this->candidate_ids() );
	}

	/** A listed address and a link to its host are one site, kept under the listed address. */
	public function test_a_listed_address_on_a_linked_host_is_one_site(): void {
		$ana = $this->follow( 'https://ana.example/', 'Ana Ruiz' );
		$sam = $this->follow( 'https://sam.example/', 'Sam Okafor' );
		$this->lists(
			$ana,
			array(
				array(
					'name'     => 'Elena Marsh',
					'site_url' => 'https://elena.example/blog/',
				),
			)
		);
		$this->linked( $sam, array( 'elena.example' ) );

		$found = Daymark_Friend_Vouches::candidates();

		$this->assertCount( 1, $found );
		$this->assertSame( 'elena.example/blog', $found[0]['id'] );
		$this->assertSame( 'https://elena.example/blog/', $found[0]['url'] );
		$this->assertSame( array( 'Ana Ruiz' ), $found[0]['follows'] );
		$this->assertSame( array( 'Sam Okafor' ), $found[0]['links'] );
	}

	/**
	 * A link to a host that several listed people share says nothing
	 * about which of them was meant, so it adds to none of them.
	 */
	public function test_a_link_to_a_shared_host_counts_for_no_one_person_there(): void {
		$ana = $this->follow( 'https://ana.example/', 'Ana Ruiz' );
		$sam = $this->follow( 'https://sam.example/', 'Sam Okafor' );
		$this->lists(
			$ana,
			array(
				array( 'site_url' => 'https://social.example/@marta' ),
				array( 'site_url' => 'https://social.example/@noor' ),
			)
		);
		$this->linked( $sam, array( 'social.example' ) );

		$this->assertSame( array(), Daymark_Friend_Vouches::candidates() );
	}

	/** The summary holds the sites that passed their check; the rest wait in the queue. */
	public function test_rebuild_keeps_only_checked_sites_and_queues_the_rest(): void {
		$ana = $this->follow( 'https://ana.example/', 'Ana Ruiz' );
		$sam = $this->follow( 'https://sam.example/', 'Sam Okafor' );
		$this->linked( $ana, array( 'elena.example', 'marta.example', 'news.example' ) );
		$this->linked( $sam, array( 'elena.example', 'marta.example', 'news.example' ) );
		$this->passed( 'elena.example', '', 'Elena Marsh', 'https://elena.example/feed/' );
		$this->passed( 'news.example', 'too_busy' );

		Daymark_Friend_Vouches::rebuild();

		$shown = Daymark_Friend_Vouches::suggestions();

		$this->assertSame( array( 'elena.example' ), wp_list_pluck( $shown, 'id' ) );
		$this->assertSame( 'Elena Marsh', $shown[0]['name'], 'A site known only from links takes the name the check found.' );
		$this->assertSame( 'https://elena.example/feed/', $shown[0]['feed_url'] );
		$this->assertSame( array( 'Ana Ruiz', 'Sam Okafor' ), $shown[0]['links'] );
		$this->assertSame(
			array( 'marta.example' ),
			array_keys( get_option( Daymark_Suggested_Site_Check::QUEUE_OPTION, array() ) ),
			'Only the site with no answer yet waits for its check.'
		);
		$this->assertNotFalse( wp_next_scheduled( Daymark_Suggested_Site_Check::CRON ) );
	}

	/** A site is as new as its newest link, or the day a friend's list first had it. */
	public function test_latest_is_the_newest_link_or_first_seen(): void {
		$ana = $this->follow( 'https://ana.example/', 'Ana Ruiz' );
		$sam = $this->follow( 'https://sam.example/', 'Sam Okafor' );
		$this->linked( $ana, array( 'elena.example' ), 40 );
		$this->linked( $sam, array( 'elena.example' ), 3 );

		$seen = time() - 10 * DAY_IN_SECONDS;
		$this->lists(
			$ana,
			array(
				array(
					'site_url'   => 'https://marta.example/',
					'first_seen' => $seen - DAY_IN_SECONDS,
				),
			)
		);
		$this->lists(
			$sam,
			array(
				array(
					'site_url'   => 'https://marta.example/',
					'first_seen' => $seen,
				),
			)
		);

		$latest = wp_list_pluck( Daymark_Friend_Vouches::candidates(), 'latest', 'id' );

		$this->assertEqualsWithDelta( time() - 3 * DAY_IN_SECONDS, $latest['elena.example'], 5 );
		$this->assertSame( $seen, $latest['marta.example'] );

		// Newest first.
		$this->assertSame( array( 'elena.example', 'marta.example' ), $this->candidate_ids() );
	}

	/** Unfollowing a friend takes their word away at once, with no cron run. */
	public function test_unfollowing_a_friend_rebuilds_at_once(): void {
		$ana = $this->follow( 'https://ana.example/', 'Ana Ruiz' );
		$sam = $this->follow( 'https://sam.example/', 'Sam Okafor' );
		$this->linked( $ana, array( 'elena.example' ) );
		$this->linked( $sam, array( 'elena.example' ) );
		$this->passed( 'elena.example' );

		Daymark_Friend_Vouches::rebuild();
		$this->assertCount( 1, Daymark_Friend_Vouches::suggestions() );

		Daymark_Plugin::instance()->subscriptions->unsubscribe( $sam );

		$this->assertSame( array(), Daymark_Friend_Vouches::suggestions() );
	}

	/** Following a suggested site takes it out of the summary at once. */
	public function test_following_a_suggested_site_drops_it_at_once(): void {
		$ana = $this->follow( 'https://ana.example/', 'Ana Ruiz' );
		$sam = $this->follow( 'https://sam.example/', 'Sam Okafor' );
		$this->linked( $ana, array( 'elena.example', 'marta.example' ) );
		$this->linked( $sam, array( 'elena.example', 'marta.example' ) );
		$this->passed( 'elena.example' );
		$this->passed( 'marta.example' );

		Daymark_Friend_Vouches::rebuild();
		$this->assertCount( 2, Daymark_Friend_Vouches::suggestions() );

		$this->follow( 'https://www.elena.example/', 'Elena Marsh' );

		$this->assertSame( array( 'marta.example' ), wp_list_pluck( Daymark_Friend_Vouches::suggestions(), 'id' ) );
	}

	/** New links, a new list or a finished check ask for one rebuild, soon. */
	public function test_changes_schedule_one_rebuild(): void {
		wp_clear_scheduled_hook( Daymark_Friend_Vouches::CRON );

		$ana = $this->follow( 'https://ana.example/', 'Ana Ruiz' );
		wp_clear_scheduled_hook( Daymark_Friend_Vouches::CRON );

		$this->linked( $ana, array( 'elena.example' ) );
		$first = wp_next_scheduled( Daymark_Friend_Vouches::CRON );

		$this->assertNotFalse( $first );

		$this->linked( $ana, array( 'marta.example' ) );

		$this->assertSame( $first, wp_next_scheduled( Daymark_Friend_Vouches::CRON ) );
		$this->assertSame( 10, has_action( 'daymark_friend_follow_lists_changed', array( 'Daymark_Friend_Vouches', 'mark_dirty' ) ) );
		$this->assertSame( 10, has_action( 'daymark_suggested_site_checked', array( 'Daymark_Friend_Vouches', 'mark_dirty' ) ) );
		$this->assertSame( 10, has_action( Daymark_Friend_Vouches::CRON, array( 'Daymark_Friend_Vouches', 'rebuild' ) ) );
	}

	/** The bar can be raised by a filter, and never lowered under two. */
	public function test_the_bar_can_be_raised_and_never_lowered(): void {
		$ana = $this->follow( 'https://ana.example/', 'Ana Ruiz' );
		$sam = $this->follow( 'https://sam.example/', 'Sam Okafor' );
		$this->linked( $ana, array( 'elena.example', 'lonely.example' ) );
		$this->linked( $sam, array( 'elena.example' ) );

		add_filter( 'daymark_site_suggestions_min_friends', '__return_zero' );
		$this->assertSame( array( 'elena.example' ), $this->candidate_ids() );
		remove_filter( 'daymark_site_suggestions_min_friends', '__return_zero' );

		$three = static function (): int {
			return 3;
		};

		add_filter( 'daymark_site_suggestions_min_friends', $three );
		$this->assertSame( array(), Daymark_Friend_Vouches::candidates() );
		remove_filter( 'daymark_site_suggestions_min_friends', $three );
	}

	/** One filter turns the whole thing off. */
	public function test_feature_filter_off_gives_nothing(): void {
		$ana = $this->follow( 'https://ana.example/', 'Ana Ruiz' );
		$sam = $this->follow( 'https://sam.example/', 'Sam Okafor' );
		$this->linked( $ana, array( 'elena.example', 'marta.example' ) );
		$this->linked( $sam, array( 'elena.example', 'marta.example' ) );
		$this->passed( 'elena.example' );

		Daymark_Friend_Vouches::rebuild();
		$this->assertCount( 1, Daymark_Friend_Vouches::suggestions() );

		delete_option( Daymark_Suggested_Site_Check::QUEUE_OPTION );
		add_filter( 'daymark_site_suggestions_from_friends', '__return_false' );

		$this->assertFalse( Daymark_Friend_Vouches::enabled() );
		$this->assertSame( array(), Daymark_Friend_Vouches::suggestions() );

		Daymark_Friend_Vouches::rebuild();

		$this->assertFalse( get_option( Daymark_Suggested_Site_Check::QUEUE_OPTION ) );

		remove_filter( 'daymark_site_suggestions_from_friends', '__return_false' );
	}

	/** The report says, for each site at the bar, who vouches and where it stands. */
	public function test_report_names_shown_waiting_and_turned_down_sites(): void {
		$ana = $this->follow( 'https://ana.example/', 'Ana Ruiz' );
		$sam = $this->follow( 'https://sam.example/', 'Sam Okafor' );
		$this->linked( $ana, array( 'elena.example', 'news.example', 'marta.example', 'lonely.example' ) );
		$this->linked( $sam, array( 'elena.example', 'news.example' ) );
		$this->lists( $sam, array( array( 'site_url' => 'https://marta.example/' ) ) );
		$this->passed( 'elena.example', '', 'Elena Marsh' );
		$this->passed( 'news.example', 'too_busy' );

		$report = Daymark_Friend_Vouches::report();
		$lines  = array();

		foreach ( explode( "\n", $report ) as $line ) {
			foreach ( array( 'elena.example', 'news.example', 'marta.example' ) as $site ) {
				if ( 0 === strpos( $line, $site ) ) {
					$lines[ $site ] = $line;
				}
			}
		}

		$this->assertStringContainsString( 'Elena Marsh', $lines['elena.example'] );
		$this->assertStringContainsString( 'Linked by Ana Ruiz, Sam Okafor', $lines['elena.example'] );
		$this->assertStringEndsWith( 'shown', $lines['elena.example'] );
		$this->assertStringEndsWith( 'turned down: too_busy', $lines['news.example'] );
		$this->assertStringContainsString( 'Followed by Sam Okafor', $lines['marta.example'] );
		$this->assertStringContainsString( 'Linked by Ana Ruiz', $lines['marta.example'] );
		$this->assertStringEndsWith( 'waiting for its check', $lines['marta.example'] );
		$this->assertStringNotContainsString( 'lonely.example', $report );
		$this->assertStringContainsString( 'Friends: 2', $report );
		$this->assertStringContainsString( 'one friend short: 1', $report );
	}

	/** The run-everything command is for WP-CLI only. */
	public function test_run_all_now_does_nothing_outside_wp_cli(): void {
		$ana = $this->follow( 'https://ana.example/', 'Ana Ruiz' );
		$sam = $this->follow( 'https://sam.example/', 'Sam Okafor' );
		$this->linked( $ana, array( 'elena.example' ) );
		$this->linked( $sam, array( 'elena.example' ) );

		$this->requested = array();
		Daymark_Friend_Vouches::run_all_now();

		$this->assertSame( array(), $this->requested );
		$this->assertSame( array(), Daymark_Friend_Vouches::suggestions() );
	}

	/**
	 * End to end, the way the trial runs it: two friends publish follow
	 * lists that hold the same calm site, and it comes out as a suggestion.
	 */
	public function test_everything_in_one_go_finds_a_site_two_friends_follow(): void {
		$this->follow( 'https://ana.example/', 'Ana Ruiz' );
		$this->follow( 'https://sam.example/', 'Sam Okafor' );

		$opml = '<?xml version="1.0"?><opml version="2.0"><body>'
			. '<outline type="rss" text="Elena Marsh" xmlUrl="https://elena.example/feed/" htmlUrl="https://elena.example/"/>'
			. '<outline type="rss" text="The Daily Everything" xmlUrl="https://news.example/feed/" htmlUrl="https://news.example/"/>'
			. '</body></opml>';

		foreach ( array( 'ana', 'sam' ) as $friend ) {
			$this->mock_response(
				'https://' . $friend . '.example/',
				'<html><head><link rel="blogroll" type="text/xml" href="/following.opml"></head><body></body></html>'
			);
			$this->mock_response( 'https://' . $friend . '.example/following.opml', $opml, 'text/xml; charset=UTF-8' );
		}

		$this->mock_response( 'https://elena.example/feed/', $this->rss( 'https://elena.example/', 10, 48 ), 'application/rss+xml; charset=UTF-8' );
		$this->mock_response( 'https://news.example/feed/', $this->rss( 'https://news.example/', 10, 1 ), 'application/rss+xml; charset=UTF-8' );

		$everything = new ReflectionMethod( 'Daymark_Friend_Vouches', 'run_everything' );
		$everything->invoke( null );

		$shown = Daymark_Friend_Vouches::suggestions();

		$this->assertSame( array( 'elena.example' ), wp_list_pluck( $shown, 'id' ) );
		$this->assertSame( 'Elena Marsh', $shown[0]['name'] );
		$this->assertSame( 'https://elena.example/feed/', $shown[0]['feed_url'] );
		$this->assertSame( array( 'Ana Ruiz', 'Sam Okafor' ), $shown[0]['follows'] );
		$this->assertStringContainsString( 'turned down: too_busy', Daymark_Friend_Vouches::report() );
		$this->assertSame( array(), get_option( Daymark_Suggested_Site_Check::QUEUE_OPTION, array() ) );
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
}

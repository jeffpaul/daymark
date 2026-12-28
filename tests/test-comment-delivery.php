<?php
/**
 * Daymark_Comment_Delivery tests (issue #317): Webmention-preferred delivery
 * (a minimal Mark, same mechanism the old composer-based Reply action used),
 * falling back to a native wp/v2/comments POST when Webmention isn't usable
 * on both ends.
 *
 * All HTTP is mocked via `pre_http_request`, matching the existing pattern
 * in tests/test-subscription-poller.php.
 *
 * @package Daymark
 */

/**
 * Tests Daymark_Comment_Delivery::deliver().
 */
class Test_Comment_Delivery extends WP_UnitTestCase {

	/**
	 * URL => canned wp_remote_get()/wp_remote_post()-shaped response.
	 *
	 * @var array<string, mixed>
	 */
	private array $http_responses = array();

	public function set_up(): void {
		parent::set_up();

		$this->http_responses = array();

		add_filter( 'pre_http_request', array( $this, 'intercept_http_request' ), 10, 3 );

		$user_id = self::factory()->user->create(
			array(
				'role'         => 'administrator',
				'display_name' => 'Test Author',
				'user_email'   => 'author@example.com',
			)
		);
		wp_set_current_user( $user_id );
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
		unset( $parsed_args );

		if ( array_key_exists( $url, $this->http_responses ) ) {
			return $this->http_responses[ $url ];
		}

		return new WP_Error( 'daymark_test_http_blocked', 'Unmocked HTTP request blocked in test: ' . $url );
	}

	/**
	 * @param string               $url     URL to mock.
	 * @param string               $body    Response body.
	 * @param int                  $code    HTTP status code.
	 * @param array<string,string> $headers Extra response headers (e.g. 'link').
	 * @return void
	 */
	private function mock_response( string $url, string $body, int $code = 200, array $headers = array() ): void {
		$this->http_responses[ $url ] = array(
			'headers'  => $headers,
			'body'     => $body,
			'response' => array(
				'code'    => $code,
				'message' => 200 === $code ? 'OK' : 'Error',
			),
			'cookies'  => array(),
			'filename' => null,
		);
	}

	/**
	 * Mock a request that went out and got no answer, the way WordPress
	 * reports a timeout.
	 *
	 * @param string $url URL to mock.
	 * @return void
	 */
	private function mock_timeout( string $url ): void {
		$this->http_responses[ $url ] = new WP_Error( 'http_request_failed', 'cURL error 28: Operation timed out after 10001 milliseconds with 0 bytes received' );
	}

	/**
	 * Mock a request this site's own settings won't send, the way
	 * WordPress reports one WP_HTTP_BLOCK_EXTERNAL blocks.
	 *
	 * @param string $url URL to mock.
	 * @return void
	 */
	private function mock_blocked( string $url ): void {
		$this->http_responses[ $url ] = new WP_Error( 'http_request_not_executed', 'User has blocked requests through HTTP to the URL: ' . $url . '.' );
	}

	/**
	 * Mock a page that redirects somewhere Daymark won't follow, the way
	 * Daymark_Outbound_Guard reports it.
	 *
	 * @param string $url URL to mock.
	 * @return void
	 */
	private function mock_refused_redirect( string $url ): void {
		$this->http_responses[ $url ] = new WP_Error( 'daymark_redirect_refused', 'This URL resolves to a private or internal network address.' );
	}

	/**
	 * @param string $permalink Origin permalink.
	 * @return int Subscription post ID.
	 */
	private function create_subscription_post( string $permalink ): int {
		$post_id = (int) self::factory()->post->create(
			array(
				'post_type'   => Daymark_Subscription_Post_Type::POST_TYPE,
				'post_status' => 'publish',
				'post_title'  => 'An origin post',
			)
		);

		update_post_meta( $post_id, 'permalink', $permalink );

		return $post_id;
	}

	/** Empty text never reaches any lookup. */
	public function test_deliver_rejects_empty_text(): void {
		$post_id = $this->create_subscription_post( 'https://origin.example/post/' );

		$result = Daymark_Comment_Delivery::deliver( $post_id, '   ' );

		$this->assertWPError( $result );
		$this->assertSame( 'daymark_comment_empty', $result->get_error_code() );
	}

	/** A nonexistent post, or one that isn't a daymark_sub_post, 404s. */
	public function test_deliver_rejects_non_subscription_post(): void {
		$mark_id = (int) self::factory()->post->create( array( 'post_type' => 'post' ) );

		$result = Daymark_Comment_Delivery::deliver( $mark_id, 'A comment.' );

		$this->assertWPError( $result );
		$this->assertSame( 'daymark_not_found', $result->get_error_code() );
	}

	/** A URL the SSRF guard rejects never reaches any HTTP request. */
	public function test_deliver_rejects_unsafe_permalink(): void {
		$post_id = $this->create_subscription_post( 'https://internal.example/post/' );

		$filter = static function () {
			return array( '10.0.0.5' );
		};
		add_filter( 'daymark_subscription_url_guard_resolved_addresses', $filter );

		$result = Daymark_Comment_Delivery::deliver( $post_id, 'A comment.' );

		remove_filter( 'daymark_subscription_url_guard_resolved_addresses', $filter );

		$this->assertWPError( $result );
		$this->assertSame( 'daymark_comment_unsafe_url', $result->get_error_code() );
	}

	/**
	 * Simulates the local Webmention plugin being active, the same
	 * option_active_plugins filter Test_Admin_Subscriptions/
	 * Test_Plugin_Detector already use, shared by every test in this file
	 * that needs Daymark_Plugin_Detector::is_active('webmention') to
	 * return true. Callers must call deactivate_fake_webmention_plugin()
	 * afterward (a try/finally around the call under test, matching every
	 * call site below) — this doesn't self-register a tear_down() hook,
	 * since a test that never activates it shouldn't pay for one either.
	 *
	 * @return callable The filter callback, needed by deactivate_fake_webmention_plugin() to remove it.
	 */
	private function activate_fake_webmention_plugin(): callable {
		$filter = static function ( $value ) {
			$value   = (array) $value;
			$value[] = 'webmention/webmention.php';

			return $value;
		};
		add_filter( 'option_active_plugins', $filter );
		$dir = WP_PLUGIN_DIR . '/webmention';
		wp_mkdir_p( $dir );
		file_put_contents( $dir . '/webmention.php', "<?php\n/**\n * Plugin Name: Fake Webmention\n */\n" ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_file_put_contents -- Test fixture.
		if ( function_exists( 'wp_clean_plugins_cache' ) ) {
			wp_clean_plugins_cache( false );
		}

		return $filter;
	}

	/**
	 * @param callable $filter The callback activate_fake_webmention_plugin() returned.
	 * @return void
	 */
	private function deactivate_fake_webmention_plugin( callable $filter ): void {
		remove_filter( 'option_active_plugins', $filter );
		$dir = WP_PLUGIN_DIR . '/webmention';
		wp_delete_file( $dir . '/webmention.php' );
		// phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_rmdir -- Test fixture cleanup.
		rmdir( $dir );
	}

	/**
	 * Webmention branch: origin advertises a webmention endpoint AND the
	 * local Webmention plugin is active -> a minimal Note Mark is published
	 * with the comment text as its caption and the permalink as
	 * _daymark_in_reply_to, no direct outbound POST to the origin at all.
	 */
	public function test_deliver_prefers_webmention_when_available_on_both_ends(): void {
		$permalink = 'https://origin.example/webmention-post/';
		$post_id   = $this->create_subscription_post( $permalink );

		$this->mock_response(
			$permalink,
			'<html><head><link rel="webmention" href="https://origin.example/webmention"></head><body></body></html>',
			200,
			array( 'content-type' => 'text/html; charset=UTF-8' )
		);

		$filter = $this->activate_fake_webmention_plugin();

		try {
			$result = Daymark_Comment_Delivery::deliver( $post_id, 'Great point!' );
		} finally {
			$this->deactivate_fake_webmention_plugin( $filter );
		}

		$this->assertIsArray( $result );
		$this->assertSame( 'webmention', $result['method'] );
		$this->assertSame( 'published', $result['status'] );
		$this->assertGreaterThan( 0, $result['mark_id'] );

		$mark_id = (int) $result['mark_id'];
		$this->assertSame( $permalink, get_post_meta( $mark_id, '_daymark_in_reply_to', true ) );
		$this->assertStringContainsString( 'Great point!', (string) get_post_field( 'post_content', $mark_id ) );

		// This page names no REST API, so there is nowhere to check for replies.
		$this->assertFalse( $result['watching'] );
		$this->assertSame( array(), Daymark_Comment_Replies::get_watches( get_current_user_id() ) );
	}

	/**
	 * A Webmention comment to a WordPress site is watched for replies too:
	 * Daymark doesn't know its comment ID there yet, so it records the Mark
	 * and looks the comment up on the first check.
	 */
	public function test_deliver_via_webmention_watches_a_wordpress_site_for_replies(): void {
		$permalink = 'https://origin.example/webmention-wordpress-post/';
		$post_id   = $this->create_subscription_post( $permalink );

		$this->mock_response(
			$permalink,
			'<html><head><link rel="webmention" href="https://origin.example/webmention"><link rel="https://api.w.org/" href="https://origin.example/wp-json/"><link rel="alternate" type="application/json" href="https://origin.example/wp-json/wp/v2/posts/54"></head><body></body></html>',
			200,
			array( 'content-type' => 'text/html; charset=UTF-8' )
		);

		$filter = $this->activate_fake_webmention_plugin();

		try {
			$result = Daymark_Comment_Delivery::deliver( $post_id, 'Great point!' );
		} finally {
			$this->deactivate_fake_webmention_plugin( $filter );
		}

		$this->assertIsArray( $result );
		$this->assertSame( 'webmention', $result['method'] );
		$this->assertTrue( $result['watching'] );
		$this->assertStringEndsWith( 'Daymark will let you know when someone replies.', $result['message'] );

		$watches = Daymark_Comment_Replies::get_watches( get_current_user_id() );
		$this->assertCount( 1, $watches );
		$this->assertSame( 'https://origin.example/wp-json/', $watches[0]['root'] );
		$this->assertSame( 54, (int) $watches[0]['remote'] );
		$this->assertSame( 0, (int) $watches[0]['comment'] );
		$this->assertSame( (int) $result['mark_id'], (int) $watches[0]['mark'] );
		$this->assertSame( 'Great point!', $watches[0]['excerpt'] );
	}

	/**
	 * Native fallback: no local Webmention plugin active, but the origin
	 * exposes a discoverable REST API and post ID -> a comment is POSTed
	 * directly to wp/v2/comments, no local Mark created at all.
	 */
	public function test_deliver_falls_back_to_native_comment_without_webmention_plugin(): void {
		$permalink = 'https://origin.example/native-post/';
		$post_id   = $this->create_subscription_post( $permalink );

		$this->mock_response(
			$permalink,
			'<html><head><link rel="https://api.w.org/" href="https://origin.example/wp-json/"><link rel="alternate" type="application/json" href="https://origin.example/wp-json/wp/v2/posts/55"></head><body></body></html>',
			200,
			array( 'content-type' => 'text/html; charset=UTF-8' )
		);

		$this->mock_response(
			'https://origin.example/wp-json/wp/v2/comments',
			wp_json_encode(
				array(
					'id'     => 9,
					'status' => 'approved',
				)
			),
			201
		);

		$counts_before = wp_count_posts( 'post' );

		$result = Daymark_Comment_Delivery::deliver( $post_id, 'Nice write-up.' );

		$this->assertIsArray( $result );
		$this->assertSame( 'native', $result['method'] );
		$this->assertSame( 'published', $result['status'] );

		$counts_after = wp_count_posts( 'post' );
		$this->assertSame(
			(int) $counts_before->publish + (int) $counts_before->draft,
			(int) $counts_after->publish + (int) $counts_after->draft
		);

		// Daymark now checks that site for replies to comment 9.
		$this->assertTrue( $result['watching'] );
		$this->assertStringEndsWith( 'Daymark will let you know when someone replies.', $result['message'] );

		$watches = Daymark_Comment_Replies::get_watches( get_current_user_id() );
		$this->assertCount( 1, $watches );
		$this->assertSame( $post_id, (int) $watches[0]['post'] );
		$this->assertSame( 'https://origin.example/wp-json/', $watches[0]['root'] );
		$this->assertSame( 55, (int) $watches[0]['remote'] );
		$this->assertSame( 9, (int) $watches[0]['comment'] );
		$this->assertSame( 0, (int) $watches[0]['mark'] );
	}

	/** Turning reply checks off leaves the message as it was. */
	public function test_deliver_native_comment_without_reply_checks(): void {
		$permalink = 'https://origin.example/unwatched-post/';
		$post_id   = $this->create_subscription_post( $permalink );

		$this->mock_response(
			$permalink,
			'<html><head><link rel="https://api.w.org/" href="https://origin.example/wp-json/"><link rel="alternate" type="application/json" href="https://origin.example/wp-json/wp/v2/posts/60"></head><body></body></html>',
			200,
			array( 'content-type' => 'text/html; charset=UTF-8' )
		);
		$this->mock_response(
			'https://origin.example/wp-json/wp/v2/comments',
			(string) wp_json_encode(
				array(
					'id'     => 11,
					'status' => 'approved',
				)
			),
			201
		);
		add_filter( 'daymark_watch_comment_replies', '__return_false' );

		$result = Daymark_Comment_Delivery::deliver( $post_id, 'Thanks!' );

		$this->assertIsArray( $result );
		$this->assertFalse( $result['watching'] );
		$this->assertSame( 'Your comment was posted directly to the original site.', $result['message'] );
		$this->assertSame( array(), Daymark_Comment_Replies::get_watches( get_current_user_id() ) );
	}

	/** A 'hold' status in the native response surfaces as the 'held' status. */
	public function test_deliver_native_comment_can_be_held_for_moderation(): void {
		$permalink = 'https://origin.example/held-post/';
		$post_id   = $this->create_subscription_post( $permalink );

		$this->mock_response(
			$permalink,
			'<html><head><link rel="https://api.w.org/" href="https://origin.example/wp-json/"><link rel="alternate" type="application/json" href="https://origin.example/wp-json/wp/v2/posts/56"></head><body></body></html>',
			200,
			array( 'content-type' => 'text/html; charset=UTF-8' )
		);

		$this->mock_response(
			'https://origin.example/wp-json/wp/v2/comments',
			wp_json_encode(
				array(
					'id'     => 10,
					'status' => 'hold',
				)
			),
			201
		);

		$result = Daymark_Comment_Delivery::deliver( $post_id, 'Awaiting review.' );

		$this->assertIsArray( $result );
		$this->assertSame( 'held', $result['status'] );
		$this->assertSame( 'Your comment was sent and is awaiting moderation on the original site. Daymark will let you know when someone replies.', $result['message'] );
	}

	/** A rejected native comment surfaces the origin's own error message. */
	public function test_deliver_native_comment_rejection_surfaces_message(): void {
		$permalink = 'https://origin.example/closed-post/';
		$post_id   = $this->create_subscription_post( $permalink );

		$this->mock_response(
			$permalink,
			'<html><head><link rel="https://api.w.org/" href="https://origin.example/wp-json/"><link rel="alternate" type="application/json" href="https://origin.example/wp-json/wp/v2/posts/57"></head><body></body></html>',
			200,
			array( 'content-type' => 'text/html; charset=UTF-8' )
		);

		$this->mock_response(
			'https://origin.example/wp-json/wp/v2/comments',
			wp_json_encode(
				array(
					'code'    => 'rest_comment_closed',
					'message' => 'Comments are closed.',
				)
			),
			403
		);

		$result = Daymark_Comment_Delivery::deliver( $post_id, 'Too late.' );

		$this->assertWPError( $result );
		$this->assertSame( 'daymark_comment_rejected', $result->get_error_code() );
		$this->assertSame( 'Comments are closed.', $result->get_error_message() );
	}

	/**
	 * WordPress core's own REST comments controller rejects any
	 * unauthenticated POST with `rest_comment_login_required` before it
	 * even reads the submitted fields (name/email/site are already sent —
	 * see test_deliver_falls_back_to_native_comment_without_webmention_plugin)
	 * — this needs its own clearer, non-misleading error rather than the
	 * origin's raw text, which reads as a Daymark-login problem out of
	 * context (issue #351).
	 */
	public function test_deliver_surfaces_clear_message_when_origin_requires_login(): void {
		$permalink = 'https://origin.example/login-required-post/';
		$post_id   = $this->create_subscription_post( $permalink );

		$this->mock_response(
			$permalink,
			'<html><head><link rel="https://api.w.org/" href="https://origin.example/wp-json/"><link rel="alternate" type="application/json" href="https://origin.example/wp-json/wp/v2/posts/58"></head><body></body></html>',
			200,
			array( 'content-type' => 'text/html; charset=UTF-8' )
		);

		$this->mock_response(
			'https://origin.example/wp-json/wp/v2/comments',
			wp_json_encode(
				array(
					'code'    => 'rest_comment_login_required',
					'message' => 'Sorry, you must be logged in to comment.',
				)
			),
			401
		);

		$result = Daymark_Comment_Delivery::deliver( $post_id, 'Anyone home?' );

		$this->assertWPError( $result );
		$this->assertSame( 'daymark_comment_requires_login', $result->get_error_code() );
		$this->assertStringNotContainsString( 'Sorry, you must be logged in to comment.', $result->get_error_message() );
		$this->assertStringContainsString( "doesn't take comments sent from other apps", $result->get_error_message() );
	}

	/** Neither a Webmention endpoint nor a discoverable REST post -> undeliverable. */
	public function test_deliver_returns_error_when_nothing_is_discoverable(): void {
		$permalink = 'https://origin.example/plain-post/';
		$post_id   = $this->create_subscription_post( $permalink );

		$this->mock_response(
			$permalink,
			'<html><head><title>Just a plain page</title></head><body></body></html>',
			200,
			array( 'content-type' => 'text/html; charset=UTF-8' )
		);

		$result = Daymark_Comment_Delivery::deliver( $post_id, 'Anyone home?' );

		$this->assertWPError( $result );
		$this->assertSame( 'daymark_comment_undeliverable', $result->get_error_code() );
	}

	/**
	 * resolve_comment_target() (issue #351 follow-up): the pre-check
	 * toggleComment() now calls *before* ever opening the composer, so a
	 * reader typing a comment Daymark already knows can't be delivered —
	 * then having to retype it on the origin site — can't happen. When
	 * Webmention is viable, it answers 'webmention' and nothing else —
	 * deliberately never sends a real comment, unlike deliver().
	 */
	public function test_resolve_comment_target_reports_webmention_when_available(): void {
		$permalink = 'https://origin.example/target-webmention-post/';
		$post_id   = $this->create_subscription_post( $permalink );

		$this->mock_response(
			$permalink,
			'<html><head><link rel="webmention" href="https://origin.example/webmention"></head><body></body></html>',
			200,
			array( 'content-type' => 'text/html; charset=UTF-8' )
		);

		$filter = $this->activate_fake_webmention_plugin();

		try {
			$target = Daymark_Comment_Delivery::resolve_comment_target( $post_id );
		} finally {
			$this->deactivate_fake_webmention_plugin( $filter );
		}

		$this->assertIsArray( $target );
		$this->assertSame( 'webmention', $target['method'] );
	}

	/**
	 * No Webmention endpoint discoverable (regardless of what a native
	 * wp/v2/comments attempt might have done) -> 'redirect' straight to the
	 * origin's own comment form. Deliberately never attempts (or predicts)
	 * a native POST here at all, only Webmention's safe, read-only <head>
	 * check — see resolve_comment_target()'s own docblock for why.
	 */
	public function test_resolve_comment_target_redirects_when_webmention_unavailable(): void {
		$permalink = 'https://origin.example/target-redirect-post/';
		$post_id   = $this->create_subscription_post( $permalink );

		$this->mock_response(
			$permalink,
			'<html><head><link rel="https://api.w.org/" href="https://origin.example/wp-json/"><link rel="alternate" type="application/json" href="https://origin.example/wp-json/wp/v2/posts/99"></head><body></body></html>',
			200,
			array( 'content-type' => 'text/html; charset=UTF-8' )
		);

		$target = Daymark_Comment_Delivery::resolve_comment_target( $post_id );

		$this->assertIsArray( $target );
		$this->assertSame( 'redirect', $target['method'] );
		$this->assertSame( $permalink . '#respond', $target['url'] );
	}

	/** An unsafe/invalid permalink can't even be redirected to safely. */
	public function test_resolve_comment_target_redirects_with_empty_url_for_unsafe_permalink(): void {
		$post_id = $this->create_subscription_post( 'https://internal.example/post/' );

		$filter = static function () {
			return array( '10.0.0.5' );
		};
		add_filter( 'daymark_subscription_url_guard_resolved_addresses', $filter );

		$target = Daymark_Comment_Delivery::resolve_comment_target( $post_id );

		remove_filter( 'daymark_subscription_url_guard_resolved_addresses', $filter );

		$this->assertIsArray( $target );
		$this->assertSame( 'redirect', $target['method'] );
		$this->assertSame( '', $target['url'] );
	}

	/**
	 * The origin fetch is cached by permalink (issue #351 follow-up) so a
	 * pre-check followed by an actual send costs one live fetch, not two —
	 * a second resolve_comment_target() call for the same post reuses the
	 * first call's result even though the mocked response changed in
	 * between, the same "second call is served from cache" pattern
	 * tests/test-subscription-oembed.php and
	 * tests/test-subscription-opengraph.php already establish for their
	 * own sibling resolvers. The local Webmention plugin's own active
	 * state is deliberately held constant (active) across both calls, so
	 * the only variable that can change the reported method is whether
	 * the *cached* origin fetch still reflects the first response.
	 */
	public function test_resolve_comment_target_caches_origin_fetch(): void {
		$permalink = 'https://origin.example/target-cached-post/';
		$post_id   = $this->create_subscription_post( $permalink );

		$this->mock_response(
			$permalink,
			'<html><head><link rel="webmention" href="https://origin.example/webmention"></head><body></body></html>',
			200,
			array( 'content-type' => 'text/html; charset=UTF-8' )
		);

		$filter = $this->activate_fake_webmention_plugin();

		try {
			$first = Daymark_Comment_Delivery::resolve_comment_target( $post_id );

			// Change the mapped response to one with no Webmention link at
			// all — if the fetch weren't cached, the second call would see
			// this and report 'redirect' instead of 'webmention'.
			$this->mock_response(
				$permalink,
				'<html><head><title>No webmention here</title></head><body></body></html>',
				200,
				array( 'content-type' => 'text/html; charset=UTF-8' )
			);

			$second = Daymark_Comment_Delivery::resolve_comment_target( $post_id );
		} finally {
			$this->deactivate_fake_webmention_plugin( $filter );
		}

		$this->assertSame( 'webmention', $first['method'] );
		$this->assertSame( $first, $second );
	}

	/**
	 * A fediverse post's page advertises its ActivityStreams object; the
	 * signals record that (issue #441), and a Bluesky URL is recognized by
	 * its host.
	 */
	public function test_origin_signals_detect_a_fediverse_object_and_bluesky(): void {
		$permalink = 'https://social.example/@someone/112233';
		$this->mock_response(
			$permalink,
			'<html><head><link rel="alternate" type="application/activity+json" href="https://social.example/users/someone/statuses/112233"></head><body></body></html>',
			200,
			array( 'content-type' => 'text/html; charset=UTF-8' )
		);

		$signals = Daymark_Comment_Delivery::origin_signals_for_url( $permalink );

		$this->assertTrue( $signals['activitypub_object'] );
		$this->assertFalse( $signals['bluesky'] );
		$this->assertSame( '', $signals['webmention_endpoint'] );

		$bluesky = 'https://bsky.app/profile/someone.example/post/3kabc';
		$this->mock_response( $bluesky, '<html><head></head><body></body></html>', 200, array( 'content-type' => 'text/html' ) );

		$this->assertTrue( Daymark_Comment_Delivery::origin_signals_for_url( $bluesky )['bluesky'] );
	}

	/**
	 * A page that loaded is remembered for the full hour; a page that
	 * couldn't be loaded for a reason likely to pass (a server error, a
	 * rate limit, a request timeout, or no answer) only for a minute, or
	 * less when the filter asks for less, so a site that was briefly down
	 * is looked at again soon.
	 */
	public function test_a_page_that_could_not_be_loaded_is_remembered_briefly(): void {
		$loaded = 'https://origin.example/loaded/';
		$this->mock_response( $loaded, '<html><head></head><body></body></html>', 200, array( 'content-type' => 'text/html' ) );

		$signals = Daymark_Comment_Delivery::origin_signals_for_url( $loaded );
		$this->assertTrue( $signals['reached'] );
		$this->assertFalse( $signals['temporary'] );
		$this->assertGreaterThanOrEqual( time() + 59 * MINUTE_IN_SECONDS, $this->signals_timeout( $loaded ) );

		$down = 'https://origin.example/down/';
		$this->mock_response( $down, 'Service Unavailable', 503 );

		$busy = 'https://origin.example/busy/';
		$this->mock_response( $busy, 'Too Many Requests', 429 );

		$slow = 'https://origin.example/slow/';
		$this->mock_response( $slow, 'Request Timeout', 408 );

		$silent = 'https://origin.example/silent/';
		$this->mock_timeout( $silent );

		foreach ( array( $down, $busy, $slow, $silent ) as $permalink ) {
			$signals = Daymark_Comment_Delivery::origin_signals_for_url( $permalink );
			$this->assertFalse( $signals['reached'], $permalink );
			$this->assertTrue( $signals['temporary'], $permalink );

			$timeout = $this->signals_timeout( $permalink );
			$this->assertGreaterThan( 0, $timeout, $permalink );
			$this->assertLessThanOrEqual( time() + MINUTE_IN_SECONDS, $timeout, $permalink );
		}

		$shorter = static function () {
			return 30;
		};
		add_filter( 'daymark_subscription_comment_signals_cache_ttl', $shorter );
		$brief = 'https://origin.example/brief/';
		$this->mock_timeout( $brief );
		Daymark_Comment_Delivery::origin_signals_for_url( $brief );
		remove_filter( 'daymark_subscription_comment_signals_cache_ttl', $shorter );

		$this->assertLessThanOrEqual( time() + 30, $this->signals_timeout( $brief ) );

		// 0 means "never expires" to set_transient(); a failed page still
		// gets its minute.
		add_filter( 'daymark_subscription_comment_signals_cache_ttl', '__return_zero' );
		$forever = 'https://origin.example/forever/';
		$this->mock_timeout( $forever );
		Daymark_Comment_Delivery::origin_signals_for_url( $forever );
		remove_filter( 'daymark_subscription_comment_signals_cache_ttl', '__return_zero' );

		$timeout = $this->signals_timeout( $forever );
		$this->assertGreaterThan( 0, $timeout );
		$this->assertLessThanOrEqual( time() + MINUTE_IN_SECONDS, $timeout );
	}

	/**
	 * A page that refuses Daymark's request (401, 403) or is gone (404,
	 * 410) won't answer differently a minute later, and neither will a
	 * request this site's own settings block or a page that redirects
	 * somewhere Daymark won't follow. Each is remembered for the full
	 * hour, like a page that loaded, so Like checks and Show replies don't
	 * ask it again every minute.
	 */
	public function test_a_page_that_refuses_or_is_gone_is_remembered_for_the_full_time(): void {
		$blocked = 'https://origin.example/blocked/';
		$this->mock_blocked( $blocked );

		$redirected = 'https://origin.example/redirected/';
		$this->mock_refused_redirect( $redirected );

		$permalinks = array( $blocked, $redirected );

		foreach ( array( 401, 403, 404, 410 ) as $code ) {
			$permalink = 'https://origin.example/refused-' . $code . '/';
			$this->mock_response( $permalink, 'No', $code );

			$permalinks[] = $permalink;
		}

		foreach ( $permalinks as $permalink ) {
			$signals = Daymark_Comment_Delivery::origin_signals_for_url( $permalink );

			$this->assertFalse( $signals['reached'], $permalink );
			$this->assertFalse( $signals['temporary'], $permalink );
			$this->assertGreaterThanOrEqual( time() + 59 * MINUTE_IN_SECONDS, $this->signals_timeout( $permalink ), $permalink );
		}
	}

	/**
	 * When a permalink's cached origin signals expire, as a Unix time (0
	 * when they never expire or aren't cached).
	 *
	 * @param string $permalink Origin permalink.
	 * @return int
	 */
	private function signals_timeout( string $permalink ): int {
		return (int) get_option( '_transient_timeout_daymark_comment_sig_' . md5( $permalink ) );
	}

	/** An unsafe or non-http(s) URL is refused before any fetch. */
	public function test_origin_signals_for_url_refuses_an_unsafe_url(): void {
		$this->assertWPError( Daymark_Comment_Delivery::origin_signals_for_url( 'ftp://origin.example/file' ) );
		$this->assertWPError( Daymark_Comment_Delivery::origin_signals_for_url( 'http://127.0.0.1/admin' ) );
	}
}

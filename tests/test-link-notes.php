<?php
/**
 * Which sites a followed post links to (issue #623): read from the post's
 * HTML and kept with the post, so "Sites you might follow" can count the
 * friends who link to the same site.
 *
 * @package Daymark
 */

/**
 * Daymark_Link_Notes.
 */
class Test_Link_Notes extends WP_UnitTestCase {

	/** Other people's hosts are kept once each; the post's own site, mail links, files and relative links are not. */
	public function test_sites_in_keeps_other_peoples_hosts_once(): void {
		$html = '<p><a href="https://www.Elena.example/2026/hello/">a</a> <a href="http://elena.example/about">b</a>'
			. ' <a href="https://ana.example/older-post/">mine</a> <a href="mailto:x@y.example">m</a>'
			. ' <a href="https://cdn.example/pic.JPG">img</a> <a href="https://files.example/talk.pdf">pdf</a>'
			. ' <a href="/relative">r</a> <a href="https://sam.example/">c</a></p>';

		$this->assertSame( array( 'elena.example', 'sam.example' ), Daymark_Link_Notes::sites_in( $html, 'www.ana.example' ) );
	}

	/** A post with hundreds of links notes fifty sites at most. */
	public function test_sites_in_stops_at_fifty(): void {
		$html = '';

		for ( $i = 0; $i < 300; $i++ ) {
			$html .= '<a href="https://site' . $i . '.example/">x</a>';
		}

		$this->assertCount( 50, Daymark_Link_Notes::sites_in( $html, 'ana.example' ) );
	}

	/** Broken or empty HTML gives no sites and no error. */
	public function test_sites_in_survives_broken_html(): void {
		$this->assertSame( array(), Daymark_Link_Notes::sites_in( '<a href="https://[bad', 'ana.example' ) );
		$this->assertSame( array(), Daymark_Link_Notes::sites_in( '', 'ana.example' ) );
	}

	/** A host is lower case with no "www.", and only web addresses have one. */
	public function test_host(): void {
		$this->assertSame( 'elena.example', Daymark_Link_Notes::host( 'https://WWW.Elena.example/a/b?c=d' ) );
		$this->assertSame( '', Daymark_Link_Notes::host( 'mailto:x@y.example' ) );
		$this->assertSame( '', Daymark_Link_Notes::host( 'ftp://files.example/' ) );
		$this->assertSame( '', Daymark_Link_Notes::host( 'not an address' ) );
	}

	/** A post never read is different from a post read and found to link nowhere. */
	public function test_store_and_read_back(): void {
		$post_id = self::factory()->post->create( array( 'post_type' => Daymark_Subscription_Post_Type::POST_TYPE ) );

		$this->assertNull( Daymark_Link_Notes::for_post( $post_id ) );

		Daymark_Link_Notes::store( $post_id, array() );
		$this->assertSame( array(), Daymark_Link_Notes::for_post( $post_id ) );

		Daymark_Link_Notes::store( $post_id, array( 'Elena.example', 'elena.example', 'not a host' ) );
		$this->assertSame( array( 'elena.example' ), Daymark_Link_Notes::for_post( $post_id ) );
	}

	/**
	 * A followed post as the poller saves one.
	 *
	 * @param string $state content_state: full or excerpt_only.
	 * @param string $body  body_content.
	 * @return int Post ID.
	 */
	private function followed_post( string $state, string $body ): int {
		$post_id = (int) self::factory()->post->create(
			array(
				'post_type'   => Daymark_Subscription_Post_Type::POST_TYPE,
				'post_status' => 'publish',
			)
		);

		update_post_meta( $post_id, 'subscription_id', 1 );
		update_post_meta( $post_id, 'permalink', 'https://ana.example/' . $post_id . '/' );
		update_post_meta( $post_id, 'published_at', gmdate( 'Y-m-d H:i:s', time() - DAY_IN_SECONDS ) );
		update_post_meta( $post_id, 'content_state', $state );
		update_post_meta( $post_id, 'body_content', $body );

		return $post_id;
	}

	/** The one-time catch-up reads saved full posts that were never read for links, and then stops for good. */
	public function test_catch_up_reads_saved_posts_once(): void {
		$link = '<p><a href="https://elena.example/">Elena</a> and <a href="https://ana.example/me/">me</a></p>';
		$a    = $this->followed_post( 'full', $link );
		$b    = $this->followed_post( 'full', $link );
		$c    = $this->followed_post( 'excerpt_only', '' );

		Daymark_Link_Notes::store( $b, array( 'already.example' ) );

		$this->assertSame( 1, Daymark_Link_Notes::catch_up() );
		$this->assertSame( array( 'elena.example' ), Daymark_Link_Notes::for_post( $a ) );
		$this->assertSame( array( 'already.example' ), Daymark_Link_Notes::for_post( $b ) );
		$this->assertNull( Daymark_Link_Notes::for_post( $c ) );
		$this->assertSame( '', (string) get_option( 'daymark_link_notes_caught_up', '' ) );

		$this->assertSame( 0, Daymark_Link_Notes::catch_up() );
		$this->assertSame( '1', (string) get_option( 'daymark_link_notes_caught_up', '' ) );
	}

	/** A changed note tells whoever counts; storing the same note again does not. */
	public function test_store_fires_changed_only_on_a_change(): void {
		$post_id = $this->followed_post( 'excerpt_only', '' );
		$fired   = 0;
		$count   = static function () use ( &$fired ): void {
			++$fired;
		};

		add_action( 'daymark_link_notes_changed', $count );
		Daymark_Link_Notes::store( $post_id, array( 'elena.example' ) );
		Daymark_Link_Notes::store( $post_id, array( 'elena.example' ) );
		Daymark_Link_Notes::store( $post_id, array() );
		remove_action( 'daymark_link_notes_changed', $count );

		$this->assertSame( 2, $fired );
	}
}

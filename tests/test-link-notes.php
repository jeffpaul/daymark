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
}

<?php
/**
 * POSSE-quality outbound microformats2 markup tests (issue #78).
 *
 * @package Daymark
 */

/**
 * Tests Daymark_Microformats' pure, public rendering methods.
 */
class Test_Microformats extends WP_UnitTestCase {

	/**
	 * Class under test.
	 *
	 * @var Daymark_Microformats
	 */
	private Daymark_Microformats $microformats;

	/**
	 * A published Mark post.
	 *
	 * @var int
	 */
	private int $daymark_id;

	/**
	 * The Mark's author.
	 *
	 * @var int
	 */
	private int $author_id;

	public function set_up(): void {
		parent::set_up();

		$this->microformats = new Daymark_Microformats();
		$this->author_id    = self::factory()->user->create( array( 'role' => 'author' ) );

		$this->daymark_id = (int) self::factory()->post->create(
			array(
				'post_status' => 'publish',
				'post_author' => $this->author_id,
			)
		);
		update_post_meta( $this->daymark_id, '_daymark_is_mark', '1' );
		update_post_meta( $this->daymark_id, '_daymark_primary_type', 'image' );
	}

	/** h_entry_class() appends h-entry for a Mark. */
	public function test_h_entry_class_appended_for_mark() {
		$classes = $this->microformats->h_entry_class( array( 'post' ), '', $this->daymark_id );

		$this->assertContains( 'h-entry', $classes );
	}

	/** h_entry_class() leaves non-Mark posts alone. */
	public function test_h_entry_class_skipped_for_non_mark() {
		$other_id = self::factory()->post->create( array( 'post_status' => 'publish' ) );

		$classes = $this->microformats->h_entry_class( array( 'post' ), '', $other_id );

		$this->assertNotContains( 'h-entry', $classes );
	}

	/** h_entry_class() ignores the extra $class argument WP passes as #2. */
	public function test_h_entry_class_receives_post_id_as_third_argument() {
		// Regression test: post_class's real filter signature is
		// ($classes, $class, $post_id). A callback registered with the
		// wrong arg count silently receives $class in place of $post_id
		// and throws on any post_class() call that passes extra classes
		// (e.g. a Query Loop block) — this only surfaces on a live render,
		// not a direct method call, so it's asserted explicitly here.
		$classes = $this->microformats->h_entry_class( array( 'post' ), array( 'extra-class' ), $this->daymark_id );

		$this->assertContains( 'h-entry', $classes );
	}

	/**
	 * Other plugins and themes apply these filters too, and not always with
	 * the values core passes. None of these may end in a fatal error.
	 */
	public function test_filters_hand_back_values_they_cannot_use() {
		$this->assertNull( $this->microformats->h_entry_class( null, '', $this->daymark_id ) );
		$this->assertSame( array( 'post' ), $this->microformats->h_entry_class( array( 'post' ) ) );
		$this->assertSame( array( 'post' ), $this->microformats->h_entry_class( array( 'post' ), '', null ) );
		$this->assertNull( $this->microformats->wrap_title( null, $this->daymark_id ) );
		$this->assertNull( $this->microformats->append_entry_markup( null ) );
		$this->assertFalse( $this->microformats->append_entry_markup( false ) );
		$this->assertNull( ( new Daymark_Syndication_Links() )->append_links( null ) );
	}

	/** A post object where core passes an ID still finds the Mark. */
	public function test_h_entry_class_accepts_a_post_object() {
		$classes = $this->microformats->h_entry_class( array( 'post' ), '', get_post( $this->daymark_id ) );

		$this->assertContains( 'h-entry', $classes );
	}

	/**
	 * `the_title` applied with the title alone, as plenty of themes and
	 * plugins do, on a Mark's own page: the registered callback must run
	 * without the post ID rather than stop the page.
	 */
	public function test_the_title_applied_with_one_argument_on_a_mark_page() {
		$this->go_to( get_permalink( $this->daymark_id ) );

		$this->assertTrue( have_posts() );

		while ( have_posts() ) {
			the_post();

			// phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- Core's own filter, applied the way third-party code does.
			$this->assertSame( 'Hello', apply_filters( 'the_title', 'Hello' ) );
			// phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- Core's own filter, applied the way third-party code does.
			$this->assertSame( '<span class="p-name">Hello</span>', apply_filters( 'the_title', 'Hello', get_post() ) );
		}
	}

	/** wrap_title() emits p-name for a non-note Mark on its singular main-query page. */
	public function test_wrap_title_emits_p_name_for_non_note() {
		$this->go_to( get_permalink( $this->daymark_id ) );

		$title = '';
		while ( have_posts() ) {
			the_post();
			$title = apply_filters( 'the_title', get_the_title(), get_the_ID() );
		}

		$this->assertStringContainsString( 'class="p-name"', $title );
		$this->assertStringNotContainsString( 'p-summary', $title );
	}

	/** wrap_title() emits p-summary for a note Mark, since its title is really its caption. */
	public function test_wrap_title_emits_p_summary_for_note() {
		update_post_meta( $this->daymark_id, '_daymark_primary_type', 'note' );

		$this->go_to( get_permalink( $this->daymark_id ) );

		$title = '';
		while ( have_posts() ) {
			the_post();
			$title = apply_filters( 'the_title', get_the_title(), get_the_ID() );
		}

		$this->assertStringContainsString( 'class="p-summary"', $title );
	}

	/** append_entry_markup() wraps content in e-content on the singular main-query page. */
	public function test_content_filter_wraps_e_content_on_singular() {
		$this->go_to( get_permalink( $this->daymark_id ) );
		$this->assertTrue( is_singular() );

		$content = '';
		while ( have_posts() ) {
			the_post();
			$content = apply_filters( 'the_content', get_the_content() );
		}

		$this->assertStringContainsString( 'class="e-content"', $content );
	}

	/** entry_metadata_markup() contains u-url matching the permalink and a parseable dt-published. */
	public function test_entry_metadata_has_u_url_and_dt_published() {
		$markup    = $this->microformats->entry_metadata_markup( $this->daymark_id );
		$permalink = get_permalink( $this->daymark_id );

		$this->assertStringContainsString( 'class="u-url"', $markup );
		$this->assertStringContainsString( (string) $permalink, $markup );
		$this->assertMatchesRegularExpression( '/class="dt-published" datetime="([^"]+)"/', $markup );
	}

	/** dt-published carries a datetime PHP can parse back into a real date. */
	public function test_dt_published_datetime_is_parseable() {
		$markup = $this->microformats->entry_metadata_markup( $this->daymark_id );

		$this->assertMatchesRegularExpression( '/class="dt-published" datetime="([^"]+)"/', $markup );

		preg_match( '/class="dt-published" datetime="([^"]+)"/', $markup, $matches );
		$parsed = strtotime( $matches[1] );

		$this->assertIsInt( $parsed );
		$this->assertGreaterThan( 0, $parsed );
	}

	/**
	 * entry_metadata_markup()'s wrapping div is visually hidden — it's
	 * duplicate machine-readable data for mf2 parsers/federation plugins,
	 * not content meant for a human reader (a permalink/date the theme's
	 * own template already shows, or a reply/repost/like target that used
	 * to render as a bare, out-of-context URL — see CLAUDE.md's decision
	 * row for this fix). `display:none` has no effect on mf2 discovery,
	 * which parses raw HTML regardless of computed CSS visibility.
	 */
	public function test_entry_metadata_wrapper_is_visually_hidden() {
		$markup = $this->microformats->entry_metadata_markup( $this->daymark_id );

		$this->assertStringContainsString( 'class="daymark-h-entry-meta" style="display:none"', $markup );
	}

	/** rich_media_markup() emits u-photo/u-video/u-audio for attached media of each kind. */
	public function test_rich_media_markup_covers_photo_video_audio() {
		$image_id = self::factory()->attachment->create_object(
			array(
				'file'           => 'photo.jpg',
				'post_mime_type' => 'image/jpeg',
				'post_type'      => 'attachment',
			)
		);
		$video_id = self::factory()->attachment->create_object(
			array(
				'file'           => 'clip.mp4',
				'post_mime_type' => 'video/mp4',
				'post_type'      => 'attachment',
			)
		);
		$audio_id = self::factory()->attachment->create_object(
			array(
				'file'           => 'track.mp3',
				'post_mime_type' => 'audio/mpeg',
				'post_type'      => 'attachment',
			)
		);

		update_post_meta(
			$this->daymark_id,
			'_daymark_media_ids',
			wp_json_encode( array( $image_id, $video_id, $audio_id ) )
		);

		$markup = $this->microformats->rich_media_markup( $this->daymark_id );

		$this->assertStringContainsString( 'class="u-photo"', $markup );
		$this->assertStringContainsString( 'class="u-video"', $markup );
		$this->assertStringContainsString( 'class="u-audio"', $markup );
	}

	/** rich_media_markup() is empty when a Mark has no attached media. */
	public function test_rich_media_markup_empty_without_media() {
		$this->assertSame( '', $this->microformats->rich_media_markup( $this->daymark_id ) );
	}

	/** reply_markup() emits a u-in-reply-to link when the Mark is a reply (issue #83). */
	public function test_reply_markup_renders_when_in_reply_to_is_set() {
		update_post_meta( $this->daymark_id, '_daymark_in_reply_to', 'https://example.com/original-post/' );

		$markup = $this->microformats->reply_markup( $this->daymark_id );

		$this->assertStringContainsString( 'class="u-in-reply-to"', $markup );
		$this->assertStringContainsString( 'href="https://example.com/original-post/"', $markup );
	}

	/** reply_markup() is empty for an ordinary (non-reply) Mark. */
	public function test_reply_markup_empty_without_in_reply_to() {
		$this->assertSame( '', $this->microformats->reply_markup( $this->daymark_id ) );
	}

	/** repost_markup() emits a u-repost-of link when the Mark is a repost (issue #41 follow-up). */
	public function test_repost_markup_renders_when_repost_of_is_set() {
		update_post_meta( $this->daymark_id, '_daymark_repost_of', 'https://example.com/original-post/' );

		$markup = $this->microformats->repost_markup( $this->daymark_id );

		$this->assertStringContainsString( 'class="u-repost-of"', $markup );
		$this->assertStringContainsString( 'href="https://example.com/original-post/"', $markup );
	}

	/** repost_markup() is empty for an ordinary (non-repost) Mark. */
	public function test_repost_markup_empty_without_repost_of() {
		$this->assertSame( '', $this->microformats->repost_markup( $this->daymark_id ) );
	}

	/** like_markup() emits a u-like-of link when the Mark is a like (issue #41 follow-up). */
	public function test_like_markup_renders_when_like_of_is_set() {
		update_post_meta( $this->daymark_id, '_daymark_like_of', 'https://example.com/original-post/' );

		$markup = $this->microformats->like_markup( $this->daymark_id );

		$this->assertStringContainsString( 'class="u-like-of"', $markup );
		$this->assertStringContainsString( 'href="https://example.com/original-post/"', $markup );
	}

	/** like_markup() is empty for an ordinary (non-like) Mark. */
	public function test_like_markup_empty_without_like_of() {
		$this->assertSame( '', $this->microformats->like_markup( $this->daymark_id ) );
	}

	/** render_author_hcard() emits p-author h-card, p-name, and u-photo. */
	public function test_author_hcard_has_required_properties() {
		$markup = $this->microformats->render_author_hcard( $this->author_id );

		$this->assertStringContainsString( 'class="p-author h-card"', $markup );
		$this->assertStringContainsString( 'class="p-name"', $markup );
		$this->assertStringContainsString( 'class="u-photo"', $markup );
	}

	/** render_author_hcard() adds rel=me only when the author has set the profile field. */
	public function test_author_hcard_rel_me_when_set() {
		update_user_meta( $this->author_id, Daymark_Microformats::REL_ME_META_KEY, 'https://example.com/me' );

		$markup = $this->microformats->render_author_hcard( $this->author_id );

		$this->assertStringContainsString( 'rel="me"', $markup );
		$this->assertStringContainsString( 'https://example.com/me', $markup );
	}

	/** render_author_hcard() adds no rel=me link when the profile field is unset. */
	public function test_author_hcard_no_rel_me_when_unset() {
		$markup = $this->microformats->render_author_hcard( $this->author_id );

		$this->assertStringNotContainsString( 'rel="me"', $markup );
	}

	/** No u-email ever renders — a deliberate privacy decision, not an oversight. */
	public function test_author_hcard_has_no_u_email() {
		$markup = $this->microformats->render_author_hcard( $this->author_id );

		$this->assertStringNotContainsString( 'u-email', $markup );
	}

	/** location_markup() emits p-geo/h-geo when _daymark_location is present. */
	public function test_location_markup_present_when_location_set() {
		update_post_meta(
			$this->daymark_id,
			'_daymark_location',
			wp_json_encode(
				array(
					'lat'      => 40.7128,
					'lng'      => -74.006,
					'accuracy' => 15.5,
				)
			)
		);

		$markup = $this->microformats->location_markup( $this->daymark_id );

		$this->assertStringContainsString( 'class="p-geo h-geo"', $markup );
		$this->assertStringContainsString( 'class="p-latitude"', $markup );
		$this->assertStringContainsString( 'class="p-longitude"', $markup );
		$this->assertStringContainsString( '40.7128', $markup );
		$this->assertStringContainsString( '-74.006', $markup );
	}

	/** location_markup() is empty when a Mark carries no location meta. */
	public function test_location_markup_absent_without_location() {
		$this->assertSame( '', $this->microformats->location_markup( $this->daymark_id ) );
	}

	/**
	 * entry_metadata_markup() never includes location markup by default,
	 * even when a Mark has a captured location — publishing exact
	 * device-GPS coordinates on a public, search-indexable page is a
	 * separate decision from quietly capturing the location for the
	 * authenticated app's own use (Timeline card, REST summary). See the
	 * `daymark_publish_location_publicly` filter.
	 */
	public function test_entry_metadata_omits_location_markup_by_default() {
		update_post_meta(
			$this->daymark_id,
			'_daymark_location',
			wp_json_encode(
				array(
					'lat' => 51.5074,
					'lng' => -0.1278,
				)
			)
		);

		$markup = $this->microformats->entry_metadata_markup( $this->daymark_id );

		$this->assertStringNotContainsString( 'p-geo', $markup );
	}

	/** The daymark_publish_location_publicly filter opts a site in to public location markup. */
	public function test_entry_metadata_includes_location_markup_when_filter_enabled() {
		update_post_meta(
			$this->daymark_id,
			'_daymark_location',
			wp_json_encode(
				array(
					'lat' => 51.5074,
					'lng' => -0.1278,
				)
			)
		);

		update_post_meta( $this->daymark_id, '_daymark_primary_type', 'checkin' );
		add_filter( 'daymark_publish_location_publicly', '__return_true' );
		$markup = $this->microformats->entry_metadata_markup( $this->daymark_id );
		remove_filter( 'daymark_publish_location_publicly', '__return_true' );

		$this->assertStringContainsString( 'class="p-geo h-geo"', $markup );
	}

	/**
	 * Privacy section (issue #289): the daymark_publish_location_publicly
	 * option (Settings -> Daymark's Privacy checkbox), set with no filter
	 * present, opts a site in to public location markup exactly like the
	 * pre-existing filter already does.
	 */
	public function test_entry_metadata_includes_location_markup_when_option_enabled() {
		update_post_meta(
			$this->daymark_id,
			'_daymark_location',
			wp_json_encode(
				array(
					'lat' => 51.5074,
					'lng' => -0.1278,
				)
			)
		);

		update_post_meta( $this->daymark_id, '_daymark_primary_type', 'checkin' );
		update_option( 'daymark_publish_location_publicly', '1' );
		$markup = $this->microformats->entry_metadata_markup( $this->daymark_id );
		delete_option( 'daymark_publish_location_publicly' );

		$this->assertStringContainsString( 'class="p-geo h-geo"', $markup );
	}

	/**
	 * Coordinates are only ever published for a Check In: with the setting
	 * on, a non-Check-In Mark that somehow carries a stored location (one
	 * captured before location became Check-In-only) still gets no h-geo
	 * markup.
	 */
	public function test_entry_metadata_omits_location_markup_for_non_checkin() {
		update_post_meta(
			$this->daymark_id,
			'_daymark_location',
			wp_json_encode(
				array(
					'lat' => 51.5074,
					'lng' => -0.1278,
				)
			)
		);
		update_post_meta( $this->daymark_id, '_daymark_primary_type', 'image' );

		update_option( 'daymark_publish_location_publicly', '1' );
		$markup = $this->microformats->entry_metadata_markup( $this->daymark_id );
		delete_option( 'daymark_publish_location_publicly' );

		$this->assertStringNotContainsString( 'p-geo', $markup );
	}

	/**
	 * A developer filter still wins over the Privacy section's own option
	 * (layered, not replaced) — an explicit daymark_publish_location_publicly
	 * option of true is overridden by a filter forcing it false.
	 */
	public function test_entry_metadata_filter_overrides_location_publicly_option() {
		update_post_meta(
			$this->daymark_id,
			'_daymark_location',
			wp_json_encode(
				array(
					'lat' => 51.5074,
					'lng' => -0.1278,
				)
			)
		);

		update_option( 'daymark_publish_location_publicly', '1' );
		add_filter( 'daymark_publish_location_publicly', '__return_false' );
		$markup = $this->microformats->entry_metadata_markup( $this->daymark_id );
		remove_filter( 'daymark_publish_location_publicly', '__return_false' );
		delete_option( 'daymark_publish_location_publicly' );

		$this->assertStringNotContainsString( 'p-geo', $markup );
	}

	/**
	 * The Webmention plugin only pings links in post_content or ones added
	 * via webmention_links — a Mark's like/reply/repost target is neither,
	 * so add_webmention_targets() must add it.
	 */
	public function test_webmention_links_adds_like_reply_and_repost_targets() {
		update_post_meta( $this->daymark_id, '_daymark_like_of', 'https://example.com/liked/' );
		update_post_meta( $this->daymark_id, '_daymark_in_reply_to', 'https://example.com/replied/' );
		update_post_meta( $this->daymark_id, '_daymark_repost_of', 'https://example.com/reblogged/' );

		$urls = apply_filters( 'webmention_links', array( 'https://example.com/in-content/' ), $this->daymark_id );

		$this->assertContains( 'https://example.com/in-content/', $urls );
		$this->assertContains( 'https://example.com/liked/', $urls );
		$this->assertContains( 'https://example.com/replied/', $urls );
		$this->assertContains( 'https://example.com/reblogged/', $urls );
	}

	/** A target already linked in the content isn't added twice. */
	public function test_webmention_links_does_not_duplicate_a_target() {
		update_post_meta( $this->daymark_id, '_daymark_repost_of', 'https://example.com/reblogged/' );

		$urls = $this->microformats->add_webmention_targets( array( 'https://example.com/reblogged/' ), $this->daymark_id );

		$this->assertSame( array( 'https://example.com/reblogged/' ), $urls );
	}

	/** A non-Mark post is left exactly as the Webmention plugin found it. */
	public function test_webmention_links_untouched_for_non_mark_post() {
		$post_id = (int) self::factory()->post->create();
		update_post_meta( $post_id, '_daymark_like_of', 'https://example.com/liked/' );

		$this->assertSame( array(), $this->microformats->add_webmention_targets( array(), $post_id ) );
	}

	/** The Like post type is registered by init priority 5, ahead of the Webmention plugin. */
	public function test_like_post_type_supports_webmentions() {
		$this->assertTrue( post_type_exists( Daymark_Like_Visibility::POST_TYPE ) );
		$this->assertTrue( post_type_supports( Daymark_Like_Visibility::POST_TYPE, 'webmentions' ) );
	}

	/**
	 * Stand in for the IndieWeb plugin's profile-link reader.
	 *
	 * @param string $links PHP for the value get_rel_me() returns.
	 */
	private function stub_indieweb( string $links ): void {
		// phpcs:ignore Squiz.PHP.Eval.Discouraged -- A stand-in for another plugin's class, in a process of its own.
		eval( 'namespace Indieweb\\Hcard; class User { public static function get_rel_me( $author_id = null ) { return ' . $links . '; } }' );
	}

	/**
	 * An error thrown inside the IndieWeb plugin while a public page is
	 * built means no links from it, and the author card still renders.
	 *
	 * @runInSeparateProcess
	 * @preserveGlobalState disabled
	 */
	public function test_author_hcard_survives_the_indieweb_plugin_throwing() {
		$this->stub_indieweb( "( static function () { throw new \\Error( 'Call to undefined function Indieweb\\missing()' ); } )()" );
		update_user_meta( $this->author_id, Daymark_Microformats::REL_ME_META_KEY, 'https://github.com/jp/' );

		$markup = $this->microformats->render_author_hcard( $this->author_id );

		$this->assertSame( 1, substr_count( $markup, 'rel="me"' ) );
		$this->assertStringContainsString( 'https://github.com/jp/', $markup );
	}

	/**
	 * With the IndieWeb plugin, its whole list of profile links is published.
	 *
	 * @runInSeparateProcess
	 * @preserveGlobalState disabled
	 */
	public function test_author_hcard_uses_the_indieweb_plugins_links() {
		$this->stub_indieweb( "array( 'mastodon' => 'https://mastodon.example/@jp', 'github' => 'https://github.com/jp' )" );
		update_user_meta( $this->author_id, Daymark_Microformats::REL_ME_META_KEY, 'https://github.com/jp/' );

		$markup = $this->microformats->render_author_hcard( $this->author_id );

		$this->assertSame( 2, substr_count( $markup, 'rel="me"' ) );
		$this->assertStringContainsString( '<a rel="me" href="https://mastodon.example/@jp">mastodon</a>', $markup );
		$this->assertStringContainsString( '<a rel="me" href="https://github.com/jp">github</a>', $markup );
	}

	/**
	 * Daymark's own link is kept when the IndieWeb plugin's list lacks it.
	 *
	 * @runInSeparateProcess
	 * @preserveGlobalState disabled
	 */
	public function test_author_hcard_keeps_its_own_link_beside_the_indieweb_list() {
		$this->stub_indieweb( "array( 'mastodon' => 'https://mastodon.example/@jp' )" );
		update_user_meta( $this->author_id, Daymark_Microformats::REL_ME_META_KEY, 'https://example.com/me' );

		$markup = $this->microformats->render_author_hcard( $this->author_id );

		$this->assertSame( 2, substr_count( $markup, 'rel="me"' ) );
		$this->assertStringContainsString( '<a rel="me" href="https://example.com/me">example.com</a>', $markup );
	}

	/**
	 * With the IndieWeb plugin but no links in it, Daymark's own link shows as before.
	 *
	 * @runInSeparateProcess
	 * @preserveGlobalState disabled
	 */
	public function test_author_hcard_falls_back_to_its_own_link() {
		$this->stub_indieweb( 'false' );
		update_user_meta( $this->author_id, Daymark_Microformats::REL_ME_META_KEY, 'https://example.com/me' );

		$markup = $this->microformats->render_author_hcard( $this->author_id );

		$this->assertStringContainsString( '<a rel="me" href="https://example.com/me">https://example.com/me</a>', $markup );
	}

	/**
	 * The profile field gives way to the IndieWeb plugin's fields, unless
	 * it holds a link they don't.
	 *
	 * @runInSeparateProcess
	 * @preserveGlobalState disabled
	 */
	public function test_profile_field_gives_way_to_the_indieweb_plugins_fields() {
		$this->stub_indieweb( "array( 'mastodon' => 'https://mastodon.example/@jp' )" );
		$user = get_userdata( $this->author_id );

		ob_start();
		$this->microformats->render_rel_me_field( $user );
		$html = (string) ob_get_clean();

		$this->assertStringNotContainsString( 'name="daymark_rel_me_url"', $html );
		$this->assertStringNotContainsString( 'daymark_rel_me_nonce', $html );
		$this->assertStringContainsString( 'IndieWeb plugin', $html );

		update_user_meta( $this->author_id, Daymark_Microformats::REL_ME_META_KEY, 'https://example.com/me' );

		ob_start();
		$this->microformats->render_rel_me_field( $user );
		$html = (string) ob_get_clean();

		$this->assertStringContainsString( 'name="daymark_rel_me_url"', $html );
		$this->assertStringContainsString( 'daymark_rel_me_nonce', $html );
	}

	/** Without the IndieWeb plugin the profile field is there as before. */
	public function test_profile_field_shows_without_the_indieweb_plugin() {
		ob_start();
		$this->microformats->render_rel_me_field( get_userdata( $this->author_id ) );
		$html = (string) ob_get_clean();

		$this->assertStringContainsString( 'name="daymark_rel_me_url"', $html );
		$this->assertFalse( Daymark_Microformats::indieweb_rel_me_available() );
	}
}

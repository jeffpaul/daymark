<?php
/**
 * POSSE-quality outbound microformats2 markup (issue #78).
 *
 * WordPress's active theme renders a Mark's own permalink page — the app
 * shell covers only Timeline/Explore/Search/Me, so any plugin adding mf2
 * markup through theme template hooks never reaches those app-shell views,
 * but a theme-rendered singular page is exactly where IndieWeb tooling
 * (readers, Bridgy, Webmention senders) looks for h-entry markup. This
 * class adds that markup the same way Daymark_Syndication_Links
 * already does: filters on post_class, the_title, and the_content, guarded
 * so they only touch a Mark's own singular main-query render.
 *
 * u-in-reply-to renders when a Mark carries `_daymark_in_reply_to` (issue
 * #83: composing a reply from a subscribed post's Timeline card) — see
 * reply_markup(). This is Daymark's own POSSE markup, not a Webmention
 * protocol implementation: whichever Webmention plugin the site owner has
 * active already discovers this link and sends its own notification when
 * the Mark publishes. See CLAUDE.md's Webmention decision for why Daymark
 * itself never sends, receives, or verifies a Webmention.
 *
 * u-repost-of/u-like-of render the same way, from `_daymark_repost_of`/
 * `_daymark_like_of` — see repost_markup()/like_markup(). Set only by the
 * composer's "Repost"/"Like" actions on a subscribed post's Timeline card
 * (issue #41 follow-up). Same POSSE-only contract as u-in-reply-to: no
 * Daymark-owned outbound protocol call, just markup a federation plugin the
 * site owner already runs (ActivityPub, Webmention, ATmosphere) discovers
 * and acts on in its own already-established way.
 *
 * u-email is deliberately left off the h-card. WordPress account emails are
 * not meant to be public and there is no separate public-contact-address
 * field to source one from instead. u-email is optional in the h-card spec,
 * so leaving it off does not break validation.
 *
 * The u-url/dt-published/rich-media/reply/repost/like/author-h-card block
 * `entry_metadata_markup()` appends after a Mark's content is visually
 * hidden (`display:none`) — see that method's own docblock. It exists
 * purely for mf2 parsers/federation plugins to read, never for a human
 * reader, and hiding it has no effect on that discoverability: mf2 tooling
 * parses raw HTML, not computed CSS visibility.
 *
 * @package Daymark
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Renders h-entry, h-card, and rel=me markup on Mark posts.
 */
class Daymark_Microformats {

	/**
	 * User meta key storing a user's rel=me URL, set on their own
	 * Users -> Your Profile screen.
	 *
	 * @var string
	 */
	public const REL_ME_META_KEY = 'daymark_rel_me_url';

	/**
	 * Hook up.
	 *
	 * @return void
	 */
	public function register(): void {
		add_filter( 'post_class', array( $this, 'h_entry_class' ), 10, 3 );
		add_filter( 'the_title', array( $this, 'wrap_title' ), 10, 2 );
		add_filter( 'the_content', array( $this, 'append_entry_markup' ), 8 );
		add_filter( 'webmention_links', array( $this, 'add_webmention_targets' ), 10, 2 );

		add_action( 'show_user_profile', array( $this, 'render_rel_me_field' ) );
		add_action( 'edit_user_profile', array( $this, 'render_rel_me_field' ) );
		add_action( 'personal_options_update', array( $this, 'save_rel_me_field' ) );
		add_action( 'edit_user_profile_update', array( $this, 'save_rel_me_field' ) );
	}

	/**
	 * Add the h-entry class to a Mark's post_class output.
	 *
	 * No is_singular() guard: h-entry is valid anywhere a Mark's post_class
	 * renders, including an archive or other h-feed context, and every
	 * other h-entry-class check in this codebase gates on the
	 * _daymark_is_mark meta alone.
	 *
	 * post_class's real filter signature is ($classes, $class, $post_id) —
	 * three arguments. The unused middle $class parameter (extra classes a
	 * caller passed to post_class(), e.g. from a Query Loop block) still
	 * has to be declared, or WP only ever hands this callback the first two
	 * arguments and $post_id is never received.
	 *
	 * No parameter or return types, here or on the two filters below:
	 * other plugins and themes apply these filters too, and a strict type
	 * turns a wrong value from one of them (null, a post object for the
	 * ID, a missing argument) into a fatal error on a public page with
	 * Daymark named as the cause. A value this can't use is handed back
	 * untouched.
	 *
	 * @param string[]|mixed  $classes     Existing post classes.
	 * @param string[]|string $extra_class Extra classes passed to post_class() by the caller. Unused.
	 * @param int|mixed       $post_id     Post ID.
	 * @return string[]|mixed
	 */
	public function h_entry_class( $classes, $extra_class = '', $post_id = 0 ) {
		$post_id = self::filter_post_id( $post_id );

		if ( ! is_array( $classes ) || 0 === $post_id ) {
			return $classes;
		}

		if ( '1' === get_post_meta( $post_id, '_daymark_is_mark', true ) ) {
			$classes[] = 'h-entry';
		}

		return $classes;
	}

	/**
	 * Wrap a Mark's title in its mf2 property span.
	 *
	 * A note's title is auto-generated from its caption, so it stands in
	 * for a summary rather than a distinct name — p-summary is the correct
	 * property there, not a second p-name for the same text.
	 *
	 * `the_title` is often applied with the title alone, so the post ID is
	 * optional here; without one there is no Mark to check and the title
	 * is left as it is.
	 *
	 * @param string|mixed $title   Post title.
	 * @param int|mixed    $post_id Post ID.
	 * @return string|mixed
	 */
	public function wrap_title( $title, $post_id = 0 ) {
		$post_id = self::filter_post_id( $post_id );

		if ( ! is_string( $title ) || ! $this->is_mark_singular_main_query( $post_id ) ) {
			return $title;
		}

		$property = 'note' === get_post_meta( $post_id, '_daymark_primary_type', true ) ? 'p-summary' : 'p-name';

		return '<span class="' . esc_attr( $property ) . '">' . $title . '</span>';
	}

	/**
	 * Wrap a Mark's content in e-content and append its mf2 metadata block.
	 *
	 * Runs at priority 8, ahead of Daymark_Syndication_Links' priority 20,
	 * so u-syndication links land outside e-content — matching IndieWeb
	 * convention that e-content is the entry's own content, not links to
	 * copies of it.
	 *
	 * @param string|mixed $content Post content.
	 * @return string|mixed
	 */
	public function append_entry_markup( $content ) {
		$post_id = get_the_ID();

		if ( ! is_string( $content ) || ! $post_id || ! $this->is_mark_singular_main_query( (int) $post_id ) ) {
			return $content;
		}

		$post_id = (int) $post_id;

		return '<div class="e-content">' . $content . '</div>' . "\n" . $this->entry_metadata_markup( $post_id );
	}

	/**
	 * The post ID a filter was handed, as an integer.
	 *
	 * Core passes an ID, but other code applying the same filter sometimes
	 * passes a post object, a numeric string, or nothing.
	 *
	 * @param mixed $post_id What the filter passed as the post.
	 * @return int The post ID, or 0 when there isn't one.
	 */
	private static function filter_post_id( $post_id ): int {
		if ( $post_id instanceof WP_Post ) {
			return (int) $post_id->ID;
		}

		return is_numeric( $post_id ) ? absint( $post_id ) : 0;
	}

	/**
	 * Whether the current post is a Mark being rendered in a singular main
	 * query loop — the same guard Daymark_Syndication_Links uses, so this
	 * markup never reaches wp-admin lists, feeds, or REST responses.
	 *
	 * @param int $post_id Post ID.
	 * @return bool
	 */
	private function is_mark_singular_main_query( int $post_id ): bool {
		if ( ! is_singular() || ! in_the_loop() || ! is_main_query() ) {
			return false;
		}

		return 0 !== $post_id && '1' === get_post_meta( $post_id, '_daymark_is_mark', true );
	}

	/**
	 * Build the u-url/dt-published/rich-media/author metadata block for a
	 * Mark's entry markup.
	 *
	 * Visually hidden (`style="display:none"` directly on the wrapping div,
	 * so it applies regardless of whatever CSS the active theme happens to
	 * load — no enqueued stylesheet or `wp_head` hook to depend on): this is
	 * duplicate machine-readable data a human reader has no reason to see —
	 * the permalink/date/author are already normal, visible post metadata
	 * the theme's own template already renders, and a repost/like/reply's
	 * own target was, before this fix, rendered as a bare, out-of-context
	 * URL (reported directly, see CLAUDE.md's own decision row for this
	 * fix). `display:none` (not merely a visually-hidden-but-in-the-a11y-
	 * tree pattern) is deliberate here specifically because every value in
	 * this block already duplicates something the theme's own visible
	 * template already shows or announces — a screen-reader-only rendering
	 * would have a reader hear the same date/author twice, which is worse,
	 * not better, than not hiding it at all. `display:none` has no bearing
	 * on IndieWeb discoverability: mf2 parsers (Bridgy, Webmention senders,
	 * feed/reader tooling) read the raw HTML markup, not its computed CSS
	 * visibility, so this markup remains exactly as discoverable as before.
	 *
	 * @param int $post_id Mark post ID.
	 * @return string Escaped HTML.
	 */
	public function entry_metadata_markup( int $post_id ): string {
		$permalink = get_permalink( $post_id );
		$published = get_the_date( 'c', $post_id );

		$html  = '<div class="daymark-h-entry-meta" style="display:none">';
		$html .= '<a class="u-url" href="' . esc_url( (string) $permalink ) . '">' . esc_html( (string) $permalink ) . '</a>';
		$html .= '<time class="dt-published" datetime="' . esc_attr( $published ) . '">' . esc_html( (string) get_the_date( '', $post_id ) ) . '</time>';
		$html .= $this->rich_media_markup( $post_id );
		$html .= $this->reply_markup( $post_id );
		$html .= $this->repost_markup( $post_id );
		$html .= $this->like_markup( $post_id );
		$html .= Daymark_Bridgy_Fed::markup( $post_id );

		// Coordinates are a Check In's only: no other Mark keeps a location
		// (an older one may still have one stored, which stays private).
		if ( 'checkin' === get_post_meta( $post_id, '_daymark_primary_type', true ) && Daymark_Settings::publish_location_publicly( $post_id ) ) {
			$html .= $this->location_markup( $post_id );
		}

		$post = get_post( $post_id );

		if ( $post instanceof WP_Post ) {
			$html .= $this->render_author_hcard( (int) $post->post_author );
		}

		$html .= '</div>';

		return $html;
	}

	/**
	 * Build u-photo/u-video/u-audio markup from a Mark's attached media.
	 *
	 * Reads _daymark_media_ids — the same meta key Daymark_Publisher already
	 * uses — rather than parsing the rendered block HTML, which would be
	 * theme- and block-markup-dependent.
	 *
	 * @param int $post_id Mark post ID.
	 * @return string Escaped HTML, or '' when there is no attached media.
	 */
	public function rich_media_markup( int $post_id ): string {
		$raw       = get_post_meta( $post_id, '_daymark_media_ids', true );
		$media_ids = json_decode( is_string( $raw ) ? $raw : '', true );

		if ( ! is_array( $media_ids ) || array() === $media_ids ) {
			return '';
		}

		$html = '';

		foreach ( $media_ids as $media_id ) {
			$attachment_id = absint( $media_id );

			if ( 0 === $attachment_id ) {
				continue;
			}

			$url = wp_get_attachment_url( $attachment_id );

			if ( ! is_string( $url ) || '' === $url ) {
				continue;
			}

			$mime = (string) get_post_mime_type( $attachment_id );

			if ( str_starts_with( $mime, 'image/' ) ) {
				$html .= '<img class="u-photo" src="' . esc_url( $url ) . '" alt="" />';
			} elseif ( str_starts_with( $mime, 'video/' ) ) {
				$html .= '<a class="u-video" href="' . esc_url( $url ) . '">' . esc_html( $url ) . '</a>';
			} elseif ( str_starts_with( $mime, 'audio/' ) ) {
				$html .= '<a class="u-audio" href="' . esc_url( $url ) . '">' . esc_html( $url ) . '</a>';
			}
		}

		return $html;
	}

	/**
	 * Build u-in-reply-to markup from a Mark's reply-to URL, when present.
	 *
	 * Reads `_daymark_in_reply_to` — set only when the Mark was composed via
	 * the "Reply" action on a subscribed post's expanded Timeline card (issue
	 * #83) — rather than a general "any Mark can reply to anything" feature,
	 * since that's the only flow that ever records this meta.
	 *
	 * @param int $post_id Mark post ID.
	 * @return string Escaped HTML, or '' when the Mark isn't a reply.
	 */
	public function reply_markup( int $post_id ): string {
		return $this->target_url_markup( $post_id, '_daymark_in_reply_to', 'u-in-reply-to' );
	}

	/**
	 * Build u-repost-of markup from a Mark's repost-of URL, when present.
	 *
	 * Reads `_daymark_repost_of` — set only when the Mark was composed via
	 * the "Repost" action on a subscribed post's Timeline card (issue #41
	 * follow-up) — same reasoning as reply_markup() above.
	 *
	 * @param int $post_id Mark post ID.
	 * @return string Escaped HTML, or '' when the Mark isn't a repost.
	 */
	public function repost_markup( int $post_id ): string {
		return $this->target_url_markup( $post_id, '_daymark_repost_of', 'u-repost-of' );
	}

	/**
	 * Build u-like-of markup from a Mark's like-of URL, when present.
	 *
	 * Reads `_daymark_like_of` — set only when the Mark was composed via the
	 * "Like" action on a subscribed post's Timeline card (issue #41
	 * follow-up) — same reasoning as reply_markup() above.
	 *
	 * @param int $post_id Mark post ID.
	 * @return string Escaped HTML, or '' when the Mark isn't a like.
	 */
	public function like_markup( int $post_id ): string {
		return $this->target_url_markup( $post_id, '_daymark_like_of', 'u-like-of' );
	}

	/**
	 * Make the Webmention plugin actually notify a Mark's reply/repost/like
	 * target.
	 *
	 * The plugin's sender only pings URLs it extracts from the post's
	 * `post_content` (with its blocks and shortcodes rendered, since
	 * Webmention 5.12.0), plus whatever the `webmention_links` filter adds
	 * (confirmed against pfefferle/wordpress-webmention's
	 * `Sender::send_webmentions()`). The target link this class renders as
	 * `u-in-reply-to`/`u-repost-of`/`u-like-of` is appended at display time
	 * (append_entry_markup()), never saved into `post_content` — and a Like
	 * Mark's content is just `Liked "Title"`, a Comment Mark's is just the
	 * comment text — so without this, the plugin found nothing to ping and
	 * no like or reply ever reached the origin.
	 *
	 * The one exception: a like/repost target an ActivityPub `Like`/
	 * `Announce` was already queued for (issue #439,
	 * Daymark_ActivityPub_Engagement::suppressed_webmention_target()) is not
	 * added, and is removed if the plugin extracted it from the content
	 * itself (a Reblog Mark's quote links the reposted post) — so an origin
	 * running both ActivityPub and Webmention receives one Like, not two.
	 * A Like/Reblog Mark routed through Bridgy Fed (issue #441) also gets
	 * Bridgy Fed's own target added.
	 * The filter's return value is the full target list the sender pings, so
	 * removing a URL here is enough to stop that one Webmention; any other
	 * link in the Mark still gets its own.
	 *
	 * @param string[] $urls    URLs the plugin already extracted.
	 * @param int      $post_id Post being sent.
	 * @return string[]
	 */
	public function add_webmention_targets( $urls, $post_id ): array {
		$urls    = is_array( $urls ) ? $urls : array();
		$post_id = (int) $post_id;

		if ( '1' !== (string) get_post_meta( $post_id, '_daymark_is_mark', true ) ) {
			return $urls;
		}

		$suppressed = untrailingslashit( Daymark_ActivityPub_Engagement::suppressed_webmention_target( $post_id ) );

		foreach ( array( '_daymark_in_reply_to', '_daymark_repost_of', '_daymark_like_of' ) as $meta_key ) {
			$target = esc_url_raw( (string) get_post_meta( $post_id, $meta_key, true ) );

			if ( '' !== $target && ! in_array( $target, $urls, true ) ) {
				$urls[] = $target;
			}
		}

		// A Like/Reblog of a fediverse or Bluesky post on a bridged site
		// (issue #441): Bridgy Fed delivers it once it receives this
		// Webmention and fetches the Mark (which carries the matching
		// hidden u-bridgy-fed link, see Daymark_Bridgy_Fed::markup()).
		if ( Daymark_Bridgy_Fed::routes_mark( $post_id ) && ! in_array( Daymark_Bridgy_Fed::TARGET, $urls, true ) ) {
			$urls[] = Daymark_Bridgy_Fed::TARGET;
		}

		if ( '' === $suppressed ) {
			return $urls;
		}

		return array_values(
			array_filter(
				$urls,
				static function ( $url ) use ( $suppressed ) {
					return untrailingslashit( (string) $url ) !== $suppressed;
				}
			)
		);
	}

	/**
	 * Shared rendering for the three POSSE target-URL properties above: a
	 * plain link tagged with the given microformats2 class, or '' when the
	 * Mark carries no value for that meta key.
	 *
	 * @param int    $post_id   Mark post ID.
	 * @param string $meta_key  One of '_daymark_in_reply_to', '_daymark_repost_of', '_daymark_like_of'.
	 * @param string $mf_class  The microformats2 class to render ('u-in-reply-to', 'u-repost-of', 'u-like-of').
	 * @return string Escaped HTML, or ''.
	 */
	private function target_url_markup( int $post_id, string $meta_key, string $mf_class ): string {
		$url = (string) get_post_meta( $post_id, $meta_key, true );

		if ( '' === $url ) {
			return '';
		}

		return '<a class="' . esc_attr( $mf_class ) . '" href="' . esc_url( $url ) . '">' . esc_html( $url ) . '</a>';
	}

	/**
	 * Build p-geo/h-geo location markup from a Mark's quietly-captured
	 * location (issue: quiet mark metadata capture), when present.
	 *
	 * Reads _daymark_location — the same meta key Daymark_Publisher writes
	 * — rather than parsing the rendered block HTML, matching
	 * rich_media_markup()'s own precedent for this class.
	 *
	 * @since 0.11.0
	 *
	 * @param int $post_id Mark post ID.
	 * @return string Escaped HTML, or '' when the Mark carries no location.
	 */
	public function location_markup( int $post_id ): string {
		$raw      = get_post_meta( $post_id, '_daymark_location', true );
		$location = json_decode( is_string( $raw ) ? $raw : '', true );

		if ( ! is_array( $location ) || ! isset( $location['lat'], $location['lng'] ) || ! is_numeric( $location['lat'] ) || ! is_numeric( $location['lng'] ) ) {
			return '';
		}

		return '<span class="p-geo h-geo">'
			. '<span class="p-latitude">' . esc_html( (string) $location['lat'] ) . '</span> '
			. '<span class="p-longitude">' . esc_html( (string) $location['lng'] ) . '</span>'
			. '</span>';
	}

	/**
	 * Render a Mark author's h-card, plus a rel=me link when the author has
	 * set one on their profile.
	 *
	 * Pure and public so tests can call it directly without simulating a
	 * full theme render.
	 *
	 * @param int $author_id Author user ID.
	 * @return string Escaped HTML.
	 */
	public function render_author_hcard( int $author_id ): string {
		$author = get_userdata( $author_id );

		if ( ! $author instanceof WP_User ) {
			return '';
		}

		$avatar_url = get_avatar_url( $author_id );

		$html  = '<a class="p-author h-card" href="' . esc_url( (string) get_author_posts_url( $author_id ) ) . '">';
		$html .= is_string( $avatar_url ) && '' !== $avatar_url
			? '<img class="u-photo" src="' . esc_url( $avatar_url ) . '" alt="" />'
			: '';
		$html .= '<span class="p-name">' . esc_html( $author->display_name ) . '</span>';
		$html .= '</a>';

		$links = self::indieweb_rel_me( $author_id );
		$own   = self::own_rel_me( $author_id );

		// With no list from the IndieWeb plugin, Daymark's own link shows
		// its full address, as it always has.
		if ( array() === $links ) {
			return '' !== $own ? $html . ' <a rel="me" href="' . esc_url( $own ) . '">' . esc_html( $own ) . '</a>' : $html;
		}

		if ( '' !== $own && ! self::has_url( $links, $own ) ) {
			$links[ (string) wp_parse_url( $own, PHP_URL_HOST ) ] = $own;
		}

		foreach ( $links as $label => $url ) {
			$html .= ' <a rel="me" href="' . esc_url( $url ) . '">' . esc_html( (string) $label ) . '</a>';
		}

		return $html;
	}

	/**
	 * The rel=me address an author saved in Daymark's own profile field,
	 * or ''.
	 *
	 * @param int $author_id Author user ID.
	 * @return string
	 */
	private static function own_rel_me( int $author_id ): string {
		$url = get_user_meta( $author_id, self::REL_ME_META_KEY, true );

		return is_string( $url ) ? $url : '';
	}

	/**
	 * An author's profile links as the IndieWeb plugin keeps them (its
	 * "Other Sites" box and its fields for Mastodon, GitHub and the rest),
	 * name => address, or an empty array when that plugin isn't active or
	 * the author has filled none in.
	 *
	 * Read through the plugin's own `Indieweb\Hcard\User::get_rel_me()`,
	 * so whatever it counts as a profile link, Daymark counts too. Its
	 * `INDIEWEB_ADD_RELME_SUPPORT` constant turns the feature off there,
	 * and so here.
	 *
	 * @since 0.24.0
	 *
	 * @param int $author_id Author user ID.
	 * @return array<string, string>
	 */
	public static function indieweb_rel_me( int $author_id ): array {
		if ( ! self::indieweb_rel_me_available() ) {
			return array();
		}

		// This runs while a public page is built, so an error thrown inside
		// the IndieWeb plugin means "no links from it", never a broken page.
		try {
			$list = call_user_func( array( 'Indieweb\\Hcard\\User', 'get_rel_me' ), $author_id );
		} catch ( \Throwable $e ) {
			$list = array();
		}

		$links = array();

		foreach ( is_array( $list ) ? $list : array() as $label => $url ) {
			$url = is_string( $url ) ? esc_url_raw( $url, array( 'http', 'https' ) ) : '';

			if ( '' !== $url ) {
				$links[ sanitize_text_field( (string) $label ) ] = $url;
			}
		}

		return $links;
	}

	/**
	 * Whether a list of addresses already holds one, ignoring a trailing
	 * slash and letter case.
	 *
	 * @param array<string, string> $links Name => address.
	 * @param string                $url   The address to look for.
	 * @return bool
	 */
	private static function has_url( array $links, string $url ): bool {
		$wanted = strtolower( untrailingslashit( $url ) );

		foreach ( $links as $link ) {
			if ( strtolower( untrailingslashit( $link ) ) === $wanted ) {
				return true;
			}
		}

		return false;
	}

	/**
	 * Render the profile screen's Daymark section: the rel=me URL field, and
	 * on your own profile the bookmarklet button.
	 *
	 * @param WP_User $user The user being edited.
	 * @return void
	 */
	public function render_rel_me_field( WP_User $user ): void {
		$value = self::own_rel_me( $user->ID );
		$links = self::indieweb_rel_me( $user->ID );

		// The IndieWeb plugin has its own profile fields for these links,
		// and Daymark publishes that list. Its own field would be a second
		// place to keep the same thing, so it stays only while it holds a
		// link that list doesn't (so the link can be moved or cleared).
		$via_indieweb = self::indieweb_rel_me_available();
		$show_field   = ! $via_indieweb || ( '' !== $value && ! self::has_url( $links, $value ) );
		?>
		<h2><?php esc_html_e( 'Daymark', 'daymark' ); ?></h2>
		<table class="form-table" role="presentation">
			<?php if ( $show_field ) : ?>
				<tr>
					<th><label for="daymark_rel_me_url"><?php esc_html_e( 'rel=me link', 'daymark' ); ?></label></th>
					<td>
						<?php wp_nonce_field( 'daymark_save_rel_me', 'daymark_rel_me_nonce' ); ?>
						<input type="url" name="daymark_rel_me_url" id="daymark_rel_me_url" class="regular-text" value="<?php echo esc_attr( $value ); ?>" />
						<?php if ( $via_indieweb ) : ?>
							<p class="description"><?php esc_html_e( 'Daymark now publishes the profile links you keep in the IndieWeb plugin\'s fields on this screen next to your Marks, along with this one. To keep them in one place, add this link there and clear it here.', 'daymark' ); ?></p>
						<?php else : ?>
							<p class="description"><?php esc_html_e( 'A profile URL to publish as rel="me" next to your Marks — for example a Mastodon or GitHub profile, so identity-verification tools can confirm this site is yours.', 'daymark' ); ?></p>
						<?php endif; ?>
					</td>
				</tr>
			<?php else : ?>
				<tr>
					<th><?php esc_html_e( 'rel=me links', 'daymark' ); ?></th>
					<td>
						<p class="description"><?php esc_html_e( 'Daymark publishes the profile links you keep in the IndieWeb plugin\'s fields on this screen as rel="me" next to your Marks.', 'daymark' ); ?></p>
					</td>
				</tr>
			<?php endif; ?>
			<?php
			// Only on your own profile: the bookmarklet acts as whoever is
			// signed in, so offering it on someone else's profile would
			// suggest it acts as them.
			if ( get_current_user_id() === $user->ID && current_user_can( 'edit_posts' ) ) :
				?>
				<tr>
					<th><?php esc_html_e( 'Bookmarklet', 'daymark' ); ?></th>
					<td>
						<?php echo Daymark_Bookmarklet::button_html(); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- escaped in button_html(). ?>
						<p class="description"><?php esc_html_e( 'Drag this button to your browser\'s bookmarks bar. On any post you\'re reading, click it to Reblog the post to your site or Like it.', 'daymark' ); ?></p>
					</td>
				</tr>
			<?php endif; ?>
		</table>
		<?php
	}

	/**
	 * Whether the IndieWeb plugin's profile links can be read (the plugin
	 * is active with its rel=me feature on), whether or not this author
	 * has filled any in.
	 *
	 * @since 0.24.0
	 *
	 * @return bool
	 */
	public static function indieweb_rel_me_available(): bool {
		return is_callable( array( 'Indieweb\\Hcard\\User', 'get_rel_me' ) )
			&& ! ( defined( 'INDIEWEB_ADD_RELME_SUPPORT' ) && ! INDIEWEB_ADD_RELME_SUPPORT );
	}

	/**
	 * Save the rel=me URL field.
	 *
	 * Gated on edit_user, the correct capability for this pair of core
	 * profile-save hooks — not the edit_posts convention used elsewhere in
	 * this plugin, which covers Daymark's own REST and admin surfaces, not
	 * core profile editing.
	 *
	 * @param int $user_id The user being saved.
	 * @return void
	 */
	public function save_rel_me_field( int $user_id ): void {
		if ( ! isset( $_POST['daymark_rel_me_nonce'] ) || ! check_admin_referer( 'daymark_save_rel_me', 'daymark_rel_me_nonce' ) ) {
			return;
		}

		if ( ! current_user_can( 'edit_user', $user_id ) ) {
			return;
		}

		$url = isset( $_POST['daymark_rel_me_url'] ) ? esc_url_raw( wp_unslash( $_POST['daymark_rel_me_url'] ) ) : '';

		if ( '' === $url ) {
			delete_user_meta( $user_id, self::REL_ME_META_KEY );

			return;
		}

		update_user_meta( $user_id, self::REL_ME_META_KEY, $url );
	}
}

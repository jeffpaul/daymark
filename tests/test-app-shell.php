<?php
/**
 * App shell template output tests.
 *
 * @package Daymark
 */

/**
 * The shell must load its JS/CSS through the script/style API (wp.org
 * review requirement) while staying free of theme/admin chrome.
 */
class Test_App_Shell extends WP_UnitTestCase {

	private function render_shell( string $role = 'author', bool $masterbar = false ): string {
		// Fresh script/style registries: WP_Scripts marks handles as done
		// after printing, which would blank a second render in-process.
		unset( $GLOBALS['wp_scripts'], $GLOBALS['wp_styles'] );

		$user_id = self::factory()->user->create( array( 'role' => $role ) );
		wp_set_current_user( $user_id );
		update_user_meta( $user_id, Daymark_Settings::SHOW_MASTERBAR, $masterbar );

		$this->go_to( '/' );
		set_query_var( 'wp_app_path', Daymark_Routes::app_base() );
		set_query_var( 'wp_app_request', '' );

		ob_start();
		include DAYMARK_PLUGIN_DIR . 'templates/app-shell.php';

		return (string) ob_get_clean();
	}

	/** Framework navigation scripts must work under the shell's strict CSP. */
	public function test_masterbar_script_has_the_shell_nonce() {
		$html = $this->render_shell( 'author', true );

		$this->assertStringContainsString( 'daymark-app--masterbar', $html );
		$this->assertStringContainsString( 'admin-bar-css', $html );
		$tags            = new WP_HTML_Tag_Processor( $html );
		$masterbar_nonce = null;
		$app_nonce       = null;
		while ( $tags->next_tag( 'SCRIPT' ) ) {
			if ( 'wp-app-masterbar-scripts' === $tags->get_attribute( 'id' ) ) {
				$masterbar_nonce = $tags->get_attribute( 'nonce' );
			}
			if ( 'daymark-app-js-before' === $tags->get_attribute( 'id' ) ) {
				$app_nonce = $tags->get_attribute( 'nonce' );
			}
		}
		$this->assertNotEmpty( $masterbar_nonce );
		$this->assertSame( $app_nonce, $masterbar_nonce );
	}

	/** The app shell loads the Featured Content slider and styles, for galleries in the full post view. */
	public function test_app_shell_loads_the_featured_content_slider() {
		$html = $this->render_shell();

		$this->assertStringContainsString( 'assets/featured-content.js', $html );
		$this->assertStringContainsString( 'assets/featured-content.css', $html );
	}

	/** The app shell loads the shared Note length count before app.js, which shows it under a Note's caption. */
	public function test_app_shell_loads_the_note_length_count() {
		$html = $this->render_shell();

		$this->assertStringContainsString( 'assets/note-length.js', $html );
		$this->assertLessThan( strpos( $html, 'assets/app.js' ), strpos( $html, 'assets/note-length.js' ), 'The count loads before the app' );
	}

	/** Assets are emitted by the enqueue API, deferred, with inline config. */
	public function test_assets_are_enqueued_via_api() {
		$html = $this->render_shell();

		$this->assertStringContainsString( "id='daymark-app-css'", $html, 'Stylesheet must be printed by the style API' );
		$this->assertStringContainsString( 'id="daymark-app-js"', $html, 'Script must be printed by the script API' );
		$this->assertStringContainsString( 'defer', $html, 'App script must use the defer strategy' );
		$this->assertStringContainsString( 'window.daymarkApp = {', $html, 'Inline config must precede the app script' );
		$this->assertStringContainsString( 'ver=' . DAYMARK_VERSION, $html, 'Assets must carry the plugin version' );

		// Config must be printed before the deferred app script executes.
		$this->assertLessThan(
			strpos( $html, 'assets/app.js' ),
			strpos( $html, 'window.daymarkApp' ),
			'Inline config must come before the app script tag'
		);
	}

	/** An administrator's bootstrap config carries their identity and the Settings -> Daymark link. */
	public function test_config_carries_me_and_subscriptions_links() {
		$html = $this->render_shell( 'administrator' );

		$this->assertStringContainsString( '"currentUser":', $html );
		$this->assertStringContainsString( '"adminSubscriptionsUrl":', $html );
		$this->assertStringContainsString(
			str_replace( '/', '\/', Daymark_Admin_Subscriptions::page_url() ),
			$html,
			'Config must carry the wp-admin Subscriptions screen URL'
		);
		$this->assertStringContainsString( '"canManageSubscriptions":true', $html );
	}

	/**
	 * Someone who cannot open Settings -> Daymark gets no link to it and no
	 * in-app Unsubscribe, rather than a link that lands on a permission error.
	 */
	public function test_config_omits_the_settings_link_for_a_user_who_cannot_manage_it() {
		$html = $this->render_shell( 'author' );

		$this->assertStringContainsString( '"currentUser":', $html );
		$this->assertStringContainsString( '"adminSubscriptionsUrl":""', $html );
		$this->assertStringContainsString( '"canManageSubscriptions":false', $html );
		$this->assertStringNotContainsString(
			str_replace( '/', '\/', Daymark_Admin_Subscriptions::page_url() ),
			$html
		);
	}

	/**
	 * The bootstrap config carries a site-level icon (Site Icon, falling
	 * back to Daymark's bundled icon via Daymark_Routes::icon_url()) and
	 * title, so Timeline's own-Mark leading icon can identify the site the
	 * same way a subscription post's leading icon already does, rather than
	 * the logged-in user's personal Gravatar.
	 */
	public function test_config_carries_site_icon_and_title() {
		$html = $this->render_shell();

		$this->assertStringContainsString( '"siteTitle":', $html );
		$this->assertStringContainsString( '"siteIconUrl":', $html );
		$this->assertStringContainsString(
			str_replace( '/', '\/', Daymark_Routes::icon_url( 96 ) ),
			$html,
			'Config must carry the resolved site icon URL'
		);
	}

	/**
	 * The site title reaches the app as plain text. WordPress saves it
	 * HTML-encoded ("JP&#039;s Daymark"), and the app escapes what it
	 * shows, so the post view and cards showed "JP&#039;s Daymark".
	 */
	public function test_config_site_title_is_plain_text() {
		update_option( 'blogname', "JP's Daymark & Friends" );

		$this->assertSame( "JP's Daymark & Friends", Daymark_Routes::build_app_config()['siteTitle'] );
	}

	/**
	 * Category names and your own name reach the app as plain text too.
	 * WordPress saves an & in them as "&amp;", so the composer's
	 * Categories list showed "Food &amp; Drink".
	 */
	public function test_config_category_and_user_names_are_plain_text() {
		$food = self::factory()->category->create( array( 'name' => 'Food & Drink' ) );
		wp_set_current_user(
			self::factory()->user->create(
				array(
					'role'         => 'author',
					'display_name' => 'Sam & Alex',
				)
			)
		);

		$config = Daymark_Routes::build_app_config();

		$this->assertSame( 'Food & Drink', array_column( $config['categories'], 'name', 'id' )[ $food ] );
		$this->assertSame( 'Sam & Alex', $config['currentUser']['displayName'] );
	}

	/**
	 * The bootstrap config carries the site's Date Format option
	 * (Settings -> General), which assets/app.js uses to render a Timeline
	 * card's absolute-date display the same way wp-admin already does,
	 * rather than the browser's own locale default.
	 */
	public function test_config_carries_date_format() {
		update_option( 'date_format', 'F j, Y' );

		$html = $this->render_shell();

		$this->assertStringContainsString( '"dateFormat":"F j, Y"', $html );
	}

	/**
	 * i18n readiness (issue #252): the app script depends on WordPress
	 * core's own 'wp-i18n' handle and is registered under the 'daymark'
	 * text domain, so wp.org's automated JS-string extraction has
	 * something to key off once assets/app.js itself calls wp.i18n.__()
	 * (tracked separately, issue #253). Checking the registered dependency
	 * object directly (rather than the rendered HTML) since a default
	 * en_US test environment has no translation file to load and so never
	 * prints the translations script this wiring exists to support.
	 */
	public function test_app_script_registers_i18n_dependency_and_textdomain() {
		$this->render_shell();

		$script = wp_scripts()->registered['daymark-app'];

		$this->assertContains( 'wp-i18n', $script->deps );
		$this->assertSame( 'daymark', $script->textdomain );
	}

	/** The shell stays hermetic: no admin bar, no theme head/footer output. */
	public function test_shell_has_no_admin_chrome() {
		$html = $this->render_shell();

		$this->assertStringNotContainsString( 'wpadminbar', $html );
		$this->assertStringNotContainsString( 'adminmenu', $html );
	}

	/** The shell emits a conservative, filterable CSP. */
	public function test_shell_emits_content_security_policy() {
		$captured = null;
		$capture  = static function ( $policy ) use ( &$captured ) {
			$captured = $policy;

			return $policy;
		};
		add_filter( 'daymark_app_content_security_policy', $capture );

		$this->render_shell();
		remove_filter( 'daymark_app_content_security_policy', $capture );

		$this->assertIsString( $captured );
		$this->assertStringContainsString( "default-src 'self'", (string) $captured );
		$this->assertStringContainsString( "object-src 'none'", (string) $captured );
		$this->assertStringContainsString( "frame-ancestors 'none'", (string) $captured );
		$this->assertStringContainsString( "script-src 'self'", (string) $captured );
	}

	/**
	 * img-src/media-src must allow https: sources, not just 'self' — a
	 * subscribed site's own thumbnails/favicons (Subscriptions' whole
	 * point) and this site's own media served through a CDN or offload
	 * plugin (Jetpack Photon, S3, Cloudflare, ...) both come from a
	 * different origin than this site's own. A 'self'-only policy silently
	 * blocks all of those images/media rather than showing them.
	 */
	public function test_csp_allows_https_images_and_media_from_other_hosts() {
		$captured = null;
		$capture  = static function ( $policy ) use ( &$captured ) {
			$captured = $policy;

			return $policy;
		};
		add_filter( 'daymark_app_content_security_policy', $capture );

		$this->render_shell();
		remove_filter( 'daymark_app_content_security_policy', $capture );

		$this->assertStringContainsString( 'img-src', (string) $captured );
		$this->assertMatchesRegularExpression( '/img-src[^;]*\bhttps:/', (string) $captured );
		$this->assertMatchesRegularExpression( '/media-src[^;]*\bhttps:/', (string) $captured );
	}

	/**
	 * script-src carries a per-request nonce (not 'unsafe-inline', which
	 * would let ANY injected <script> tag execute, not just the app's own),
	 * and that exact nonce is what actually appears on the inline bootstrap
	 * script — the property that matters, since a mismatch would mean the
	 * browser blocks the very script the app needs to run.
	 */
	public function test_inline_bootstrap_script_carries_the_csp_nonce() {
		$captured = null;
		$capture  = static function ( $policy ) use ( &$captured ) {
			$captured = $policy;

			return $policy;
		};
		add_filter( 'daymark_app_content_security_policy', $capture );

		$html = $this->render_shell();
		remove_filter( 'daymark_app_content_security_policy', $capture );

		preg_match( '/script-src[^;]*/', (string) $captured, $script_src_matches );
		$script_src = $script_src_matches[0] ?? '';

		$this->assertStringNotContainsString( 'unsafe-inline', $script_src, 'script-src must not fall back to unsafe-inline' );

		preg_match( '/nonce-([A-Za-z0-9+\/=]+)/', $script_src, $nonce_matches );
		$this->assertNotEmpty( $nonce_matches, 'script-src must carry a nonce' );

		$this->assertStringContainsString(
			'nonce="' . $nonce_matches[1] . '"',
			$html,
			'The inline bootstrap script must carry the exact nonce the CSP header allows'
		);
	}

	/**
	 * Core dependencies print their own inline scripts. One is wp-i18n's
	 * "wp-i18n-js-after", which sets the locale's text direction. Every
	 * inline script in the shell needs the nonce, or the browser blocks it.
	 */
	public function test_every_inline_script_carries_the_csp_nonce() {
		$captured = null;
		$capture  = static function ( $policy ) use ( &$captured ) {
			$captured = $policy;

			return $policy;
		};
		add_filter( 'daymark_app_content_security_policy', $capture );

		$html = $this->render_shell();
		remove_filter( 'daymark_app_content_security_policy', $capture );

		preg_match( '/nonce-([A-Za-z0-9+\/=]+)/', (string) $captured, $nonce_matches );
		$this->assertNotEmpty( $nonce_matches, 'script-src must carry a nonce' );

		$this->assertStringContainsString( 'id="wp-i18n-js-after"', $html, 'The wp-i18n locale setup script must be printed' );

		preg_match_all( '/<script\b[^>]*>/i', $html, $tags );
		$inline_tags = array_filter(
			$tags[0],
			static function ( string $tag ): bool {
				return ! preg_match( '/\ssrc=/i', $tag );
			}
		);

		$this->assertNotEmpty( $inline_tags, 'The shell must print inline scripts' );
		foreach ( $inline_tags as $tag ) {
			$this->assertStringContainsString( 'nonce="' . $nonce_matches[1] . '"', $tag, "Inline script without the CSP nonce: {$tag}" );
		}
	}

	/**
	 * The home-screen icon (apple-touch-icon) always uses Daymark's own
	 * bundled icon, even when the site has its own Site Icon configured — a
	 * home-screen install is an install of Daymark, not of the site
	 * (issue #414). The browser-tab favicon is unaffected, and still
	 * prefers the Site Icon.
	 */
	public function test_apple_touch_icon_never_uses_site_icon() {
		$filter = static function () {
			return 'https://example.test/site-icon.png';
		};
		add_filter( 'get_site_icon_url', $filter );

		$html = $this->render_shell();

		remove_filter( 'get_site_icon_url', $filter );

		$this->assertStringNotContainsString(
			'rel="apple-touch-icon" href="https://example.test/site-icon.png"',
			$html,
			'apple-touch-icon must never use the Site Icon'
		);
		$this->assertStringContainsString(
			'rel="apple-touch-icon" sizes="180x180" href="' . esc_url( Daymark_Routes::apple_touch_icon_url() ) . '"',
			$html,
			'apple-touch-icon must use Daymark\'s own opaque 180x180 icon'
		);
		$this->assertStringContainsString(
			'rel="icon" href="https://example.test/site-icon.png"',
			$html,
			'The browser-tab favicon must still prefer the Site Icon'
		);
	}

	/**
	 * When the site uses a right-to-left language, the app shell renders dir="rtl".
	 */
	public function test_app_shell_renders_rtl_direction() {
		global $wp_locale, $text_direction;

		$orig_locale_dir = isset( $wp_locale ) ? $wp_locale->text_direction : null;
		$orig_text_dir   = $text_direction ?? 'ltr';

		if ( isset( $wp_locale ) ) {
			$wp_locale->text_direction = 'rtl';
		}
		$text_direction = 'rtl';

		$html = $this->render_shell();

		if ( isset( $wp_locale ) && null !== $orig_locale_dir ) {
			$wp_locale->text_direction = $orig_locale_dir;
		}
		$text_direction = $orig_text_dir;

		$this->assertMatchesRegularExpression(
			'/<html[^>]+dir=["\']rtl["\']/i',
			$html,
			'App shell must output dir="rtl" on html in RTL mode'
		);
	}
}

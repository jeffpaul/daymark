<?php
/**
 * Front-end route handling for the Daymark app shell.
 *
 * Route strategy (committed): rewrite rules mapping /daymark and its
 * /notifications, /explore, /search (which opens Explore), and /me sub-routes to the
 * `daymark_app` query var, with a template_include filter that loads
 * templates/app-shell.php.
 *
 * @package Daymark
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Registers the /daymark rewrite rules and routes to the app shell template.
 */
class Daymark_Routes {

	/**
	 * Query var carrying the requested Daymark app screen.
	 */
	public const QUERY_VAR = 'daymark_app';

	/**
	 * Option storing the resolved app base path ('daymark', or 'daymark-app'
	 * when existing site content already owns /daymark). Always one of
	 * those two values — a migrated install's old Moment-era base is never
	 * carried in here; see OPTION_LEGACY_APP_BASE.
	 */
	public const OPTION_APP_BASE = 'daymark_app_base';

	/**
	 * Option storing a migrated install's pre-rename base (e.g. 'moment'),
	 * if any, purely so that old URL can 301 to wherever the app lives now.
	 * Set once, by a one-time migration that has since been removed; never
	 * treated as a valid app base itself.
	 */
	public const OPTION_LEGACY_APP_BASE = 'daymark_legacy_app_base';

	/**
	 * Allowed screens for the daymark_app query var.
	 *
	 * Explore/Search/Me are real server routes (not just client-side hash
	 * states) so a direct link or a browser refresh lands correctly and
	 * WordPress's own permalink handling applies — the same reason
	 * 'notifications' already worked this way. Create/Publish/Success stay
	 * pure client-side states layered on top of 'home', same as before.
	 * Search is part of the Explore screen since issue #269; 'search' stays
	 * a route so saved links keep working, and the app opens Explore for it.
	 *
	 * @var string[]
	 */
	private const SCREENS = array( 'home', 'notifications', 'explore', 'search', 'me' );

	/**
	 * Register rewrite rules and hooks. Called on init.
	 *
	 * @return void
	 */
	public function register(): void {
		$stored_base          = (string) get_option( self::OPTION_APP_BASE, '' );
		$base_was_unresolved  = '' === $stored_base;
		$base_was_self_healed = '' !== $stored_base && ! self::is_valid_base( $stored_base );
		$base                 = self::app_base();

		add_rewrite_rule( '^' . $base . '/?$', 'index.php?' . self::QUERY_VAR . '=home', 'top' );
		add_rewrite_rule( '^' . $base . '/notifications/?$', 'index.php?' . self::QUERY_VAR . '=notifications', 'top' );
		add_rewrite_rule( '^' . $base . '/explore/?$', 'index.php?' . self::QUERY_VAR . '=explore', 'top' );
		add_rewrite_rule( '^' . $base . '/search/?$', 'index.php?' . self::QUERY_VAR . '=search', 'top' );
		add_rewrite_rule( '^' . $base . '/me/?$', 'index.php?' . self::QUERY_VAR . '=me', 'top' );
		add_rewrite_rule( '^' . $base . '/manifest\.json$', 'index.php?' . self::QUERY_VAR . '=manifest', 'top' );
		add_rewrite_rule( '^' . $base . '/share/?$', 'index.php?' . self::QUERY_VAR . '=share', 'top' );
		add_rewrite_rule( '^' . $base . '/bookmarklet/?$', 'index.php?' . self::QUERY_VAR . '=bookmarklet', 'top' );
		// Cold-offline-load support (issue #126) — see maybe_load_app_shell()
		// for what each of these three actually serves.
		add_rewrite_rule( '^' . $base . '/config\.json$', 'index.php?' . self::QUERY_VAR . '=config', 'top' );
		add_rewrite_rule( '^' . $base . '/sw\.js$', 'index.php?' . self::QUERY_VAR . '=sw', 'top' );
		add_rewrite_rule( '^' . $base . '/offline\.html$', 'index.php?' . self::QUERY_VAR . '=offline', 'top' );

		// A bookmarked/indexed URL for a retired Images/Videos/Audio/Notes
		// section page (see Daymark_Plugin::migrate_content_type_pages())
		// redirects to Explore — the closest living equivalent to "browse by
		// media type" — rather than a bare 404. Skipped, like the legacy app
		// base redirect below, when the old slug is now owned by real site
		// content the migration correctly left untouched.
		foreach ( self::legacy_content_redirect_slugs() as $legacy_content_slug ) {
			add_rewrite_rule( '^' . $legacy_content_slug . '/?$', 'index.php?' . self::QUERY_VAR . '=redirect-explore', 'top' );
		}

		// A migrated install's old Moment-era URL (e.g. /moment) is not a
		// second home for the app — it 301s to wherever the app actually
		// lives now, so a stale bookmark or home-screen icon still lands
		// somewhere real instead of a 404. Skipped when that old slug is
		// now owned by real site content, so it's never rewritten out from
		// under it.
		$legacy_base    = self::legacy_app_base();
		$needs_redirect = '' !== $legacy_base && $legacy_base !== $base && ! self::slug_is_taken( $legacy_base );

		if ( $needs_redirect ) {
			add_rewrite_rule( '^' . $legacy_base . '/?$', 'index.php?' . self::QUERY_VAR . '=redirect-home', 'top' );
			add_rewrite_rule( '^' . $legacy_base . '/notifications/?$', 'index.php?' . self::QUERY_VAR . '=redirect-notifications', 'top' );
		}

		add_filter( 'query_vars', array( $this, 'register_query_var' ) );
		add_filter( 'template_include', array( $this, 'maybe_load_app_shell' ) );
		add_filter( 'redirect_canonical', array( $this, 'skip_canonical_for_app_assets' ) );

		// Installs that predate the option just resolved it: persist the
		// rules registered above so the app URL works without a manual
		// permalink flush. Installs that migrated before this redirect
		// existed, or before app_base() started self-healing a stale
		// pre-rename value (see app_base()), need the same one-time flush,
		// so the new /daymark rule actually takes effect without a manual
		// permalink resave. An install upgrading into the Explore/Search/Me
		// routes (and any legacy content-page redirect) needs the same
		// one-time flush for the same reason — daymark_nav_routes_added
		// covers both, added together in the same release. The bookmarklet
		// route has its own flag for the same reason.
		if (
			$base_was_unresolved
			|| $base_was_self_healed
			|| ( $needs_redirect && ! get_option( 'daymark_redirect_rule_added' ) )
			|| ! get_option( 'daymark_nav_routes_added' )
			|| ! get_option( 'daymark_bookmarklet_route_added' )
		) {
			update_option( 'daymark_redirect_rule_added', 1 );
			update_option( 'daymark_nav_routes_added', 1 );
			update_option( 'daymark_bookmarklet_route_added', 1 );
			flush_rewrite_rules( false );
		}
	}

	/**
	 * Slugs of retired content-type pages that still need a redirect to
	 * Explore — every daymark_legacy_content_pages entry not currently
	 * shadowing real site content.
	 *
	 * @return string[]
	 */
	private static function legacy_content_redirect_slugs(): array {
		$slugs = get_option( 'daymark_legacy_content_pages', array() );
		$slugs = is_array( $slugs ) ? $slugs : array();

		return array_values(
			array_filter(
				array_map( 'strval', array_keys( $slugs ) ),
				static function ( string $slug ): bool {
					return '' !== $slug && ! self::slug_is_taken( $slug );
				}
			)
		);
	}

	/**
	 * Whether the given slug is already owned by real site content (a page
	 * or post at that path) — used both to decide whether the app itself
	 * must step aside from /daymark, and whether a legacy-base redirect
	 * would shadow real content at the old slug.
	 *
	 * @param string $slug Slug to check.
	 * @return bool
	 */
	private static function slug_is_taken( string $slug ): bool {
		return get_page_by_path( $slug, OBJECT, array( 'page', 'post' ) ) instanceof WP_Post;
	}

	/**
	 * A migrated install's pre-rename base (e.g. 'moment'), if any.
	 *
	 * @return string The legacy base, or '' when this install never had one.
	 */
	private static function legacy_app_base(): string {
		$legacy = get_option( self::OPTION_LEGACY_APP_BASE, '' );

		return is_string( $legacy ) ? $legacy : '';
	}

	/**
	 * Whether a base value is one this code would actually persist itself.
	 *
	 * @param string $base Base value to check.
	 * @return bool
	 */
	private static function is_valid_base( string $base ): bool {
		return 'daymark' === $base || 'daymark-app' === $base;
	}

	/**
	 * The app's base path. Resolves and persists on first use.
	 *
	 * Self-heals a stale pre-rename value: an install that migrated before
	 * an earlier version of the one-time Moment-to-Daymark migration stopped
	 * carrying the old Moment-era base into this option has it permanently
	 * stuck at e.g. 'moment' otherwise — this option is deliberately never
	 * re-resolved once set, so nothing else would ever correct it. The old
	 * value is captured into OPTION_LEGACY_APP_BASE first, same as that
	 * migration did, so register()'s redirect still 301s it to wherever the
	 * app actually resolves to now.
	 *
	 * @return string 'daymark', or 'daymark-app' when /daymark is owned by
	 *                existing site content.
	 */
	public static function app_base(): string {
		$base = get_option( self::OPTION_APP_BASE, '' );

		if ( is_string( $base ) && '' !== $base ) {
			if ( self::is_valid_base( $base ) ) {
				return $base;
			}

			if ( false === get_option( self::OPTION_LEGACY_APP_BASE, false ) ) {
				update_option( self::OPTION_LEGACY_APP_BASE, $base );
			}
		}

		return self::resolve_app_base();
	}

	/**
	 * Resolve which base path the app may claim, and persist it.
	 *
	 * The route is a top rewrite rule, which would silently shadow a page
	 * or post already living at /daymark — so when such content exists the
	 * app steps aside to /daymark-app. Resolved at activation (and lazily
	 * for older installs), then kept stable: a home-screen-installed app
	 * URL should not move underneath its users.
	 *
	 * @return string The resolved base.
	 */
	public static function resolve_app_base(): string {
		$base = self::slug_is_taken( 'daymark' ) ? 'daymark-app' : 'daymark';

		update_option( self::OPTION_APP_BASE, $base );

		return $base;
	}

	/**
	 * Absolute URL into the Mark app.
	 *
	 * @param string $path Optional path within the app (e.g. 'notifications').
	 * @return string
	 */
	public static function app_url( string $path = '' ): string {
		$url = '/' . self::app_base();

		if ( '' !== $path ) {
			$url .= '/' . ltrim( $path, '/' );
		}

		return home_url( $url );
	}

	/**
	 * Print stylesheets on one of Daymark's own standalone pages: the app
	 * shell, the offline shell, and the bookmarklet popup.
	 *
	 * Jetpack Boost's Critical CSS rewrites stylesheets to media="not all"
	 * with an inline onload that switches them back. These pages' CSP
	 * blocks that handler, and they skip wp_head()/wp_footer(), so Boost's
	 * critical CSS and its backup switch never print. Without this, the
	 * stylesheets never apply. Only Daymark's own styles print on these
	 * pages, so turning it off for the rest of the request is safe. It does
	 * nothing on a site without Boost.
	 *
	 * @param string[] $handles Style handles to print.
	 * @return void
	 */
	public static function print_styles( array $handles ): void {
		add_filter( 'jetpack_boost_async_style', '__return_false', PHP_INT_MAX );

		wp_print_styles( $handles );
	}

	/**
	 * The PWA manifest, built against the resolved app base so
	 * home-screen installs open the right URL wherever the app lives.
	 *
	 * @return array<string, mixed>
	 */
	public static function build_manifest(): array {
		return array(
			'name'             => 'Daymark',
			'short_name'       => 'Daymark',
			'start_url'        => self::app_url(),
			'scope'            => self::app_url(),
			'display'          => 'standalone',
			'background_color' => '#ffffff',
			'theme_color'      => '#c93a06',
			// PNG icons only — iOS chokes on an SVG "any" entry and then
			// shows no home-screen icon at all. Always Daymark's own icon,
			// never the site's Site Icon (issue #414) — a home-screen
			// install is an install of the Daymark app, not of the site
			// itself, matching the same "our own chrome, not the site's"
			// reasoning icon_url()'s own header-chrome carve-out already
			// established (see daymark_icon_url()'s docblock).
			// The "any" icons are the rounded tile on a transparent canvas,
			// right for a desktop install. The "maskable" ones are opaque and
			// full bleed, with the glyph inside the safe zone, so Android can
			// shape them like any other app icon instead of shrinking the
			// tile onto a white plate.
			'icons'            => array(
				self::icon_descriptor( 192 ),
				self::icon_descriptor( 512 ),
				self::icon_descriptor( 192, 'maskable' ),
				self::icon_descriptor( 512, 'maskable' ),
			),
			// Camera-first: a long-press on the installed home-screen icon
			// jumps straight to the composer (CreateScreen renders fine cold
			// — no prior Home visit or app state required), skipping Home and
			// the +New launcher tap entirely for the "standing somewhere,
			// want to publish right now" case.
			'shortcuts'        => array(
				array(
					'name'        => __( 'New Mark', 'daymark' ),
					'short_name'  => __( 'New Mark', 'daymark' ),
					'description' => __( 'Jump straight to the composer.', 'daymark' ),
					'url'         => self::app_url() . '#create',
					'icons'       => array( self::icon_descriptor( 192 ) ),
				),
			),
			// "Share -> Daymark" from the OS share sheet — the installed
			// app's own /share route (Daymark_Share_Target) receives the
			// POST and creates a draft. `media[]` (not `media`) so PHP
			// transposes more than one shared file into an array the same
			// way the composer's own files[] upload field already does.
			'share_target'     => array(
				'action'  => self::app_url( 'share' ),
				'method'  => 'POST',
				'enctype' => 'multipart/form-data',
				'params'  => array(
					'title' => 'title',
					'text'  => 'text',
					'url'   => 'url',
					'files' => array(
						array(
							'name'   => 'media[]',
							'accept' => array( 'image/*', 'video/*', 'audio/*' ),
						),
					),
				),
			),
		);
	}

	/**
	 * An icon URL at (approximately) the given size: the site's own Site
	 * Icon when one is set, else Daymark's bundled icon. Used by the
	 * browser-tab favicon and a Timeline card's own-Mark leading icon — both
	 * represent this site's own identity. NOT used for the home-screen/PWA
	 * icon (apple-touch-icon, manifest icons) — see daymark_icon_url()'s own
	 * docblock for why those are scoped differently (issue #414).
	 *
	 * @param int $size Desired square size in px.
	 * @return string
	 */
	public static function icon_url( int $size ): string {
		if ( has_site_icon() ) {
			$url = get_site_icon_url( $size );
			if ( $url ) {
				return $url;
			}
		}

		return self::daymark_icon_url( $size );
	}

	/**
	 * Daymark's own bundled icon URL at (approximately) the given size —
	 * never the site's own Site Icon, even when one is configured. Used for
	 * the app shell's own header/nav chrome (Daymark's brand identity, not
	 * the site's) and, since issue #414, for every home-screen/PWA icon
	 * (apple-touch-icon, the manifest's own icons/shortcuts) — a home-screen
	 * install is an install of the Daymark app, not of the site itself, so
	 * it should always look like Daymark regardless of the site's own Site
	 * Icon. See icon_url() for the Site-Icon-first resolution still used for
	 * the browser-tab favicon and a Timeline card's own-Mark leading icon.
	 *
	 * @param int $size Desired square size in px.
	 * @return string
	 */
	public static function daymark_icon_url( int $size ): string {
		$file = 'icon-192.png';
		if ( $size > 256 ) {
			$file = 'icon-512.png';
		} elseif ( $size <= 32 ) {
			$file = 'icon-32.png';
		}

		return DAYMARK_PLUGIN_URL . 'assets/' . $file;
	}

	/**
	 * The iPhone/iPad home-screen icon (apple-touch-icon): Daymark's own
	 * icon, 180x180, square and fully opaque.
	 *
	 * Apple's iOS rounds the corners itself and wants an opaque image. The
	 * bundled icon-192.png is a rounded tile with transparent corners and
	 * margins, which iOS fills with black or, on newer versions, can drop
	 * entirely and show a blank tile instead. apple-touch-icon.png is the same artwork
	 * redrawn edge to edge by bin/build-app-icons.py.
	 *
	 * @return string
	 */
	public static function apple_touch_icon_url(): string {
		return self::versioned_asset_url( 'apple-touch-icon.png' );
	}

	/**
	 * Whether a request is for one of the iPhone's fallback home-screen icon
	 * addresses at the top of the site: /apple-touch-icon.png, with an
	 * optional size (-180x180) and an optional -precomposed.
	 *
	 * An iPhone reads a home-screen icon from the page's own apple-touch-icon
	 * link tag. With no page to read, it asks the top of the site for these
	 * file names. Firefox for iOS always leaves iOS with no page: its
	 * "Add to Home Screen" hands over an empty stand-in web view that holds
	 * only the address and the title (mozilla-mobile/firefox-ios issue
	 * 35900). So for Firefox these addresses are the only icon there is,
	 * whatever the app shell declares.
	 *
	 * Anchored at the top of the host because that is the only place iOS
	 * looks; a WordPress living in a sub-folder never receives the request.
	 *
	 * @param string $request_uri The request's path, with or without a query string.
	 * @return bool
	 */
	public static function is_root_touch_icon_request( string $request_uri ): bool {
		$path = explode( '?', $request_uri, 2 )[0];

		return 1 === preg_match( '#^/apple-touch-icon(?:-\d{1,4}x\d{1,4})?(?:-precomposed)?\.png$#D', $path );
	}

	/**
	 * The PNG file that answers the iPhone's fallback icon addresses, or ''
	 * to leave those addresses alone.
	 *
	 * Daymark's own opaque home-screen icon by default, never the Site Icon,
	 * for the same reason as the app shell's own icon (issue #414). These
	 * addresses stand for the whole site, though, so a site can keep them
	 * for itself.
	 *
	 * @return string Absolute path to a readable PNG, or ''.
	 */
	public static function root_touch_icon_file(): string {
		/**
		 * Filters the PNG file served at /apple-touch-icon.png (and its sized
		 * and -precomposed forms) at the top of the site.
		 *
		 * Return an empty string to have Daymark leave these addresses
		 * alone, or the absolute path of another square, opaque PNG to serve
		 * that instead. A real file at that address on the server always
		 * wins, since the request then never reaches WordPress.
		 *
		 * @param string $file Absolute path to Daymark's 180x180 home-screen icon.
		 */
		$file = apply_filters( 'daymark_root_touch_icon_file', DAYMARK_PLUGIN_DIR . 'assets/apple-touch-icon.png' );

		if ( ! is_string( $file ) || '' === $file || ! is_file( $file ) || ! is_readable( $file ) ) {
			return '';
		}

		$type = wp_check_filetype( $file, array( 'png' => 'image/png' ) );

		return 'image/png' === $type['type'] ? $file : '';
	}

	/**
	 * What to answer a request with, when it is for one of the iPhone's
	 * fallback icon addresses: the file and its headers. Null for any other
	 * request, which WordPress then handles as usual.
	 *
	 * The file itself rather than a redirect to it, so nothing depends on
	 * the fetcher following one, and cached for a day rather than for good,
	 * because this address can't carry a version the way the app shell's own
	 * icon link does.
	 *
	 * @param string $method      The request method.
	 * @param string $request_uri The request's path, with or without a query string.
	 * @return array{file: string, headers: array<string, string>, send_body: bool}|null
	 */
	public static function root_touch_icon_response( string $method, string $request_uri ): ?array {
		$method = strtoupper( $method );

		if ( ! in_array( $method, array( 'GET', 'HEAD' ), true ) || ! self::is_root_touch_icon_request( $request_uri ) ) {
			return null;
		}

		$file = self::root_touch_icon_file();

		if ( '' === $file ) {
			return null;
		}

		return array(
			'file'      => $file,
			'headers'   => array(
				'Content-Type'           => 'image/png',
				'Content-Length'         => (string) filesize( $file ),
				'Cache-Control'          => 'public, max-age=' . DAY_IN_SECONDS,
				'X-Content-Type-Options' => 'nosniff',
			),
			'send_body' => 'GET' === $method,
		);
	}

	/**
	 * Answer the iPhone's fallback icon addresses with Daymark's icon.
	 *
	 * Hooked at the very start of init (Daymark_Plugin::setup()), so it
	 * needs no rewrite rule or permalink flush, works with plain permalinks,
	 * and answers before WordPress builds a "not found" page for what looks
	 * like a missing file.
	 *
	 * @return void
	 */
	public function maybe_serve_root_touch_icon(): void {
		// phpcs:disable WordPress.Security.ValidatedSanitizedInput.InputNotSanitized -- Only compared against a fixed list and a fixed pattern, never stored or printed.
		$method      = isset( $_SERVER['REQUEST_METHOD'] ) ? (string) wp_unslash( $_SERVER['REQUEST_METHOD'] ) : '';
		$request_uri = isset( $_SERVER['REQUEST_URI'] ) ? (string) wp_unslash( $_SERVER['REQUEST_URI'] ) : '';
		// phpcs:enable WordPress.Security.ValidatedSanitizedInput.InputNotSanitized

		$response = self::root_touch_icon_response( $method, $request_uri );

		if ( null === $response ) {
			return;
		}

		status_header( 200 );

		foreach ( $response['headers'] as $name => $value ) {
			header( $name . ': ' . $value );
		}

		if ( $response['send_body'] ) {
			// phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_readfile -- Streams one small, plugin-chosen local PNG; WP_Filesystem has no streaming equivalent.
			readfile( $response['file'] );
		}

		exit;
	}

	/**
	 * A manifest icon descriptor at the given size — always Daymark's own
	 * bundled icon (see build_manifest()'s own comment for why).
	 *
	 * @param int    $size    Square size in px.
	 * @param string $purpose 'any' or 'maskable'.
	 * @return array<string, string>
	 */
	private static function icon_descriptor( int $size, string $purpose = 'any' ): array {
		if ( 'maskable' === $purpose ) {
			$file = $size > 256 ? 'icon-maskable-512.png' : 'icon-maskable-192.png';
		} else {
			$file = basename( self::daymark_icon_url( $size ) );
		}

		return array(
			'src'     => self::versioned_asset_url( $file ),
			'sizes'   => $size . 'x' . $size,
			'type'    => 'image/png',
			'purpose' => $purpose,
		);
	}

	/**
	 * A bundled asset's URL with a short hash of its contents as `?ver=`.
	 *
	 * Phones keep a home-screen icon by its URL, so changing the artwork
	 * would otherwise never reach anyone who already added Daymark, and a
	 * phone that once got a bad response for an icon URL keeps showing it.
	 * Hashing the file (rather than using the plugin version) changes the
	 * URL only when the image itself changes, so Android doesn't re-check
	 * the installed app's icon on every release.
	 *
	 * @param string $file File name under assets/.
	 * @return string
	 */
	private static function versioned_asset_url( string $file ): string {
		static $versions = array();

		if ( ! isset( $versions[ $file ] ) ) {
			$hash              = md5_file( DAYMARK_PLUGIN_DIR . 'assets/' . $file );
			$versions[ $file ] = false === $hash ? DAYMARK_VERSION : substr( $hash, 0, 8 );
		}

		return add_query_arg( 'ver', $versions[ $file ], DAYMARK_PLUGIN_URL . 'assets/' . $file );
	}

	/**
	 * WordPress core scripts the offline-fallback shell loads so the app
	 * still has wp.i18n, and so still shows the site's language, offline.
	 * Plain external files with no inline code, which the offline shell's
	 * nonce-free `script-src 'self'` allows. Order matters: wp-i18n needs
	 * wp-hooks loaded first.
	 *
	 * @return string[] Absolute URLs, in load order.
	 */
	public static function offline_core_script_urls(): array {
		$scripts = wp_scripts();
		$urls    = array();

		foreach ( array( 'wp-hooks', 'wp-i18n' ) as $handle ) {
			$script = $scripts->registered[ $handle ] ?? null;

			if ( ! $script || ! is_string( $script->src ) || '' === $script->src ) {
				continue;
			}

			$src = $script->src;

			if ( ! preg_match( '#^(https?:)?//#', $src ) ) {
				$src = $scripts->base_url . $src;
			}

			$urls[] = $script->ver ? add_query_arg( 'ver', $script->ver, $src ) : $src;
		}

		return $urls;
	}

	/**
	 * The app's translations for the current user's language, in the shape
	 * wp.i18n.setLocaleData() takes. The online app shell gets the same data
	 * from wp_set_script_translations(), as an inline script. The offline
	 * shell can't run inline scripts, so config.json carries this instead
	 * and assets/offline-boot.js hands it to wp.i18n.
	 *
	 * @return array<string, mixed>|null Null when no translation file exists
	 *                                   (an English site, for example).
	 */
	public static function app_locale_data(): ?array {
		if ( ! wp_script_is( 'daymark-app', 'registered' ) ) {
			wp_register_script( 'daymark-app', DAYMARK_PLUGIN_URL . 'assets/app.js', array( 'wp-i18n' ), DAYMARK_VERSION, true );
		}

		$json = load_script_textdomain( 'daymark-app', 'daymark' );

		if ( ! is_string( $json ) || '' === $json ) {
			return null;
		}

		$translations = json_decode( $json, true );
		$locale_data  = $translations['locale_data']['daymark'] ?? $translations['locale_data']['messages'] ?? null;

		if ( ! is_array( $locale_data ) || count( $locale_data ) < 2 ) {
			return null;
		}

		$locale_data['']['domain'] = 'daymark';

		return $locale_data;
	}

	/**
	 * A cache version for the service worker that changes whenever the
	 * plugin's cached assets do.
	 *
	 * The worker only re-installs (and so only re-downloads app.js, app.css,
	 * offline-boot.js, the Featured Content slider's two files, and the Note
	 * length count's note-length.js into a fresh cache) when the bytes of
	 * /daymark/sw.js change, and it serves those files cache-first, ignoring
	 * their `?ver=` query. A fixed cache name therefore meant an installed Daymark
	 * kept the JavaScript it had on install day through every later release,
	 * including any that fixed a client-side bug. The plugin version covers a
	 * normal release; the assets' modification times also cover a development
	 * checkout, where the version constant does not move.
	 *
	 * @return string For example `0.17.0-1a2b3c4d`.
	 */
	public static function service_worker_cache_version(): string {
		$signature = '';

		foreach ( array( 'app.js', 'app.css', 'offline-boot.js', 'featured-content.js', 'featured-content.css', 'note-length.js' ) as $file ) {
			$path       = DAYMARK_PLUGIN_DIR . 'assets/' . $file;
			$signature .= '|' . ( is_readable( $path ) ? (int) filemtime( $path ) : 0 );
		}

		// The worker also caches core's wp-hooks and wp-i18n, so a core
		// update has to give it a fresh cache as well.
		$signature .= '|' . get_bloginfo( 'version' );

		return DAYMARK_VERSION . '-' . substr( md5( $signature ), 0, 8 );
	}

	/**
	 * The service worker script served at /daymark/sw.js: assets/daymark-sw.js
	 * with its placeholders filled in: the plugin assets URL, the cache
	 * version above, and the core script URLs the offline shell loads.
	 *
	 * @return string
	 */
	public static function build_service_worker_script(): string {
		$sw_path = DAYMARK_PLUGIN_DIR . 'assets/daymark-sw.js';
		$sw_js   = is_readable( $sw_path ) ? (string) file_get_contents( $sw_path ) : ''; // phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents -- Reading this plugin's own bundled static JS file off disk, not a remote fetch.

		return str_replace(
			array( '__DAYMARK_ASSETS_URL__', '__DAYMARK_CACHE_VERSION__', '"__DAYMARK_CORE_SCRIPTS__"', '__DAYMARK_REST_URL__' ),
			array( DAYMARK_PLUGIN_URL . 'assets/', self::service_worker_cache_version(), (string) wp_json_encode( self::offline_core_script_urls(), JSON_UNESCAPED_SLASHES ), esc_url_raw( rest_url( 'daymark/v1/' ) ) ),
			$sw_js
		);
	}

	/**
	 * The year of the site's oldest published post, for the years Search's
	 * "Pick a month" offers. This year when the site has no posts yet.
	 *
	 * @return int
	 */
	public static function first_post_year(): int {
		$oldest = get_posts(
			array(
				'post_type'        => 'post',
				'post_status'      => 'publish',
				'posts_per_page'   => 1,
				'orderby'          => 'date',
				'order'            => 'ASC',
				'no_found_rows'    => true,
				'suppress_filters' => false,
			)
		);

		$year = empty( $oldest ) ? 0 : (int) get_the_date( 'Y', $oldest[0] );

		return $year > 0 ? $year : (int) wp_date( 'Y' );
	}

	/**
	 * Month and weekday names in the site's language, for the app's own
	 * Date Format rendering. Read from core's $wp_locale, which WordPress
	 * already translates, so Daymark's translators never repeat that work.
	 * Index 0 is January / Sunday, matching JavaScript's Date methods.
	 *
	 * @return array{months: string[], monthsShort: string[], weekdays: string[], weekdaysShort: string[]}
	 */
	public static function date_names(): array {
		global $wp_locale;

		$names = array(
			'months'        => array(),
			'monthsShort'   => array(),
			'weekdays'      => array(),
			'weekdaysShort' => array(),
		);

		if ( ! $wp_locale instanceof WP_Locale ) {
			return $names;
		}

		for ( $month = 1; $month <= 12; $month++ ) {
			$full                   = $wp_locale->get_month( $month );
			$names['months'][]      = $full;
			$names['monthsShort'][] = $wp_locale->get_month_abbrev( $full );
		}

		for ( $day = 0; $day <= 6; $day++ ) {
			$full                     = $wp_locale->get_weekday( $day );
			$names['weekdays'][]      = $full;
			$names['weekdaysShort'][] = $wp_locale->get_weekday_abbrev( $full );
		}

		return $names;
	}

	/**
	 * Builds the app shell's bootstrap config array — the exact same shape
	 * templates/app-shell.php inlines as `window.daymarkApp` for a normal
	 * online load, and GET /daymark/config.json (see maybe_load_app_shell())
	 * returns for the cold-offline-load path (issue #126). One source of
	 * truth for both so they can never drift apart.
	 *
	 * Always includes a fresh REST nonce — this method is only ever called
	 * for a live, per-request, already-authenticated response (the inline
	 * script, or a live config.json fetch); nothing here writes to durable
	 * storage. It's the service worker's own job (assets/daymark-sw.js) to
	 * strip the nonce back out before persisting a copy to Cache Storage for
	 * offline reuse — see that file's own docblock.
	 *
	 * @param string $screen             Current app screen ('home', 'notifications', etc.).
	 * @param string $pending_type       One-shot composer type hint, or ''.
	 * @param int    $pending_draft_id   One-shot share-sheet draft ID, or 0.
	 * @param int    $pending_post_id    A followed site's post to open (a push from a favorite site), or 0.
	 * @param string $pending_follow_url A site to follow, from a follow link (Daymark_Follow_Link), or ''.
	 * @return array<string, mixed>
	 */
	public static function build_app_config( string $screen = 'home', string $pending_type = '', int $pending_draft_id = 0, int $pending_post_id = 0, string $pending_follow_url = '' ): array {
		$user                     = wp_get_current_user();
		$can_manage_subscriptions = current_user_can( Daymark_Admin_Subscriptions::CAPABILITY );
		$app_badge                = Daymark_Settings::app_badge_unread();

		/*
		 * Connector list and per-type destination defaults, from the
		 * Daymark_Syndication_Registry (the source of truth) — so real
		 * connector plugins registered via `daymark_register_connectors`
		 * appear here with their live connection status.
		 */
		$registry   = Daymark_Syndication_Registry::instance();
		$all_types  = array( 'note', 'image', 'gallery', 'video', 'audio', 'mixed', 'checkin' );
		$connectors = array();

		// Only genuinely connected networks (a real connector plugin with
		// credentials configured) are offered — a destination that cannot
		// actually publish or return replies is not shown. The site itself
		// is always the canonical destination either way.
		foreach ( $registry->get_connectors() as $connector ) {
			if ( ! $connector->is_connected() ) {
				continue;
			}

			$connectors[] = array(
				'id'           => $connector->get_id(),
				'label'        => $connector->get_label(),
				'connected'    => $connector->is_connected(),
				'status'       => $connector->is_connected() ? 'connected' : 'mocked',
				'status_label' => $connector->get_status_label(),
				'supports'     => array_values( array_filter( $all_types, array( $connector, 'supports_daymark_type' ) ) ),
			);
		}

		$visible_ids   = array_column( $connectors, 'id' );
		$publisher     = Daymark_Plugin::instance()->publisher;
		$type_defaults = array();
		$site_defaults = array();

		foreach ( $all_types as $type ) {
			// The user's remembered selection for the type (falling back to
			// the site defaults), limited to destinations actually offered.
			$type_defaults[ $type ] = array_values(
				array_intersect( $publisher->get_effective_defaults( $type ), $visible_ids )
			);
			// The site defaults alone, so the composer can tell when a
			// remembered choice differs from them and offer to switch back.
			$site_defaults[ $type ] = array_values(
				array_intersect( Daymark_Settings::destination_defaults( $type ), $visible_ids )
			);
		}

		// Site categories (the filing counterpart to destinations) and the
		// remembered per-type default categories. Flat list, name-ordered;
		// the app shows the picker only when there is a real choice beyond
		// the site's single default category.
		$categories = array();
		foreach ( get_categories(
			array(
				'hide_empty' => false,
				'orderby'    => 'name',
			)
		) as $cat ) {
			$categories[] = array(
				'id'     => (int) $cat->term_id,
				// Plain text, like siteTitle below: WordPress saves an & in
				// a name as "&amp;", and the app escapes what it shows.
				'name'   => html_entity_decode( $cat->name, ENT_QUOTES, 'UTF-8' ),
				'parent' => (int) $cat->parent,
			);
		}

		$category_defaults      = array();
		$site_category_defaults = array();
		$category_ids           = array_column( $categories, 'id' );
		foreach ( $all_types as $type ) {
			$category_defaults[ $type ]      = $publisher->get_effective_categories( $type );
			$site_category_defaults[ $type ] = array_values(
				array_intersect( Daymark_Settings::category_defaults( $type ), $category_ids )
			);
		}

		// Per-type policy for the composer's optional Title field.
		// Normalized to a strict 'optional' | 'hidden' map for every known
		// type so the app can look up any type without a missing-key gap (a
		// filter may return a partial map).
		$title_policy_all = Daymark_Publisher::title_field_policy();
		$title_policy     = array();
		foreach ( $all_types as $type ) {
			$title_policy[ $type ] = ( isset( $title_policy_all[ $type ] ) && 'optional' === $title_policy_all[ $type ] )
				? 'optional'
				: 'hidden';
		}

		$ai = Daymark_Plugin::instance()->ai_assist;

		// Controllable third-party helpers get a per-Mark toggle; the rest
		// of the detected publishing plugins stay awareness-only (Daymark
		// does not drive those).
		$controllable_helpers = Daymark_Publish_Helpers::controllable();
		$controllable_ids     = array_column( $controllable_helpers, 'id' );
		$awareness_helpers    = array_values(
			array_filter(
				Daymark_Publish_Helpers::detect(),
				static function ( $helper ) use ( $controllable_ids ) {
					return ! in_array( $helper['id'], $controllable_ids, true );
				}
			)
		);

		return array(
			'restUrl'                => esc_url_raw( rest_url( 'daymark/v1/' ) ),
			'assetsUrl'              => esc_url_raw( DAYMARK_PLUGIN_URL . 'assets/' ),
			// Trailing-slash directory URL for the app's own base
			// (/daymark/, or /daymark-app/) — the service worker
			// registration scope (issue #126) needs a directory-shaped
			// URL, not app_url()'s own bare (no trailing slash) form.
			'appUrl'                 => esc_url_raw( self::app_url() . '/' ),
			'bookmarkletUrl'         => esc_url_raw( Daymark_Bookmarklet::popup_url() ),
			'nonce'                  => wp_create_nonce( 'wp_rest' ),
			'siteUrl'                => esc_url_raw( home_url( '/' ) ),
			// Plain text, as Mark titles are sent: WordPress saves the site
			// title HTML-encoded ("JP&#039;s Daymark"), and the app escapes
			// it wherever it shows it.
			'siteTitle'              => html_entity_decode( sanitize_text_field( get_bloginfo( 'name' ) ), ENT_QUOTES, 'UTF-8' ),
			// A raw PHP date() format string (Settings -> General -> Date
			// Format) — assets/app.js's formatDateWithPhpFormat() maps it
			// token-by-token onto a Timeline card's own absolute-date
			// display, so a card reads dates the same way the rest of
			// wp-admin already does rather than the browser's own locale
			// default.
			'dateFormat'             => sanitize_text_field( get_option( 'date_format' ) ),
			// Month and weekday names for that Date Format, from WordPress
			// core's own translations ($wp_locale), so they read exactly as
			// wp-admin's dates do in the site's language.
			'dateNames'              => self::date_names(),
			// Site Icon first, Daymark's own bundled icon otherwise — same
			// resolution icon_url() already uses for the browser favicon
			// and PWA manifest icons.
			'siteIconUrl'            => esc_url_raw( self::icon_url( 96 ) ),
			// Always Daymark's own bundled icon, never the site's Site Icon
			// — used for the app shell's own header/nav chrome.
			'daymarkIconUrl'         => esc_url_raw( self::daymark_icon_url( 96 ) ),
			'screen'                 => $screen,
			'connectors'             => $connectors,
			'defaults'               => $type_defaults,
			'siteDefaults'           => $site_defaults,
			'categories'             => $categories,
			'categoryDefaults'       => $category_defaults,
			'siteCategoryDefaults'   => $site_category_defaults,
			'titlePolicy'            => $title_policy,
			'defaultCategory'        => (int) get_option( 'default_category' ),
			// Whether the server can convert a HEIC/HEIF photo to JPEG
			// (#481); the composer refuses one at pick time when it can't.
			'heicUploads'            => Daymark_Publisher::accepts_heic(),
			// The file name extensions an upload can start with; the
			// composer refuses any other file when it's picked.
			'uploadExtensions'       => Daymark_Uploads::accepted_extensions(),
			// The photo types the photo sheet's crop and rotate work on
			// (those the server's image editor can change).
			'imageEdit'              => Daymark_Image_Edit::app_config(),
			// The Note length count under a Note's caption: the same limit
			// and Bluesky wording as the block editor's counter.
			'noteLength'             => Daymark_Note_Length::app_config(),
			'ai'                     => array(
				'available'     => $ai->is_available(),
				'providerLabel' => $ai->get_provider_label(),
				// Whether the composer may ask for tags and alt text on its
				// own; when false, AI only runs when an AI button is tapped.
				'autoSuggest'   => Daymark_Settings::ai_auto_suggest(),
			),
			// Read to me: whether the full post view offers a Listen button
			// (turned on in Settings and the AI provider can make speech).
			'speech'                 => array(
				'available' => Daymark_Speech::available(),
			),
			// Where a published Mark also reaches through an active
			// federation plugin, for the "Where this goes" sheet's "Your site is
			// the destination" note.
			'reach'                  => self::federation_reach(),
			// Whether lists show each post as just its title and thumbnail.
			'compactTimeline'        => Daymark_Settings::compact_timeline(),
			// Whether starting a Check In may ask for the device's location.
			'capture'                => array(
				'location' => Daymark_Settings::capture_location(),
			),
			// The font chosen from the site's Font Library (Settings ->
			// Daymark -> General). `family` is its CSS font-family list and
			// `faces` its font files; both are empty for Daymark's usual
			// font. A font with no files is a list of device fonts.
			'appFont'                => array(
				'family' => Daymark_Settings::app_font_stack(),
				'faces'  => Daymark_Settings::app_font_faces(),
			),
			'notifications'          => array(
				'hasUnread'   => Daymark_Plugin::instance()->notifications->has_unread(),
				// Whether to show the unread count on the installed app's
				// icon, and that count (only worked out when it's on).
				'badge'       => $app_badge,
				'unreadCount' => $app_badge ? Daymark_Plugin::instance()->notifications->unread_count() : 0,
			),
			// Web push: the site's public signing key (empty when the
			// bundled library can't load, which hides the switch), and
			// which kinds of push this person wants.
			'push'                   => array(
				'publicKey' => Daymark_Push::public_key(),
				'prefs'     => Daymark_Push::get_prefs( (int) $user->ID ),
			),
			'controllableHelpers'    => $controllable_helpers,
			'publishHelpers'         => $awareness_helpers,
			'currentUser'            => array(
				'id'             => (int) $user->ID,
				'displayName'    => html_entity_decode( $user->display_name, ENT_QUOTES, 'UTF-8' ),
				'avatarUrl'      => esc_url_raw( (string) get_avatar_url( $user->ID, array( 'size' => 96 ) ) ),
				'profileEditUrl' => esc_url_raw( get_edit_profile_url( $user->ID ) ),
				'logoutUrl'      => esc_url_raw( wp_logout_url( self::app_url( 'me' ) ) ),
			),
			// Settings -> Daymark needs Daymark_Admin_Subscriptions::CAPABILITY, so
			// anyone without it gets no link (an empty string) rather than one
			// that lands on a permission error, and no in-app Unsubscribe.
			'adminSubscriptionsUrl'  => $can_manage_subscriptions ? esc_url_raw( Daymark_Admin_Subscriptions::tab_url( 'subscriptions' ) ) : '',
			'adminConnectorsUrl'     => $can_manage_subscriptions ? esc_url_raw( Daymark_Admin_Subscriptions::tab_url( 'connectors' ) ) : '',
			'canManageSubscriptions' => $can_manage_subscriptions,
			// False for someone who can't publish (a Contributor): the server
			// saves their Mark as a draft, and the app says so.
			'canPublish'             => current_user_can( 'publish_posts' ),
			'pluginsUrl'             => esc_url_raw( admin_url( 'plugins.php' ) ),
			// The year of the site's first post, so Search's "Pick a
			// month" offers every year there is something from.
			'searchFirstYear'        => self::first_post_year(),
			// The newest Timeline item this user has seen (or null), so
			// Home can open anchored on it with newer posts above — see
			// Daymark_Timeline_Position.
			'timelineLastSeen'       => Daymark_Timeline_Position::get( (int) $user->ID ),
			// The item at the top of this user's screen when they last
			// looked at Home (or null): where Home opens next time.
			'timelinePosition'       => Daymark_Timeline_Position::get_position( (int) $user->ID ),
			// Interaction-row hint keys this user has already seen on any
			// device — see Daymark_Interaction_Hints.
			'interactionHintsSeen'   => Daymark_Interaction_Hints::get_seen( (int) $user->ID ),
			'pendingDraftId'         => $pending_draft_id,
			// A site to open Follow a site with, from a follow link. Only
			// fills in the address: nothing is looked up or followed until
			// the person confirms.
			'pendingFollowUrl'       => Daymark_Follow_Link::read_url( $pending_follow_url ),
			'pendingPostId'          => $pending_post_id,
			'pendingType'            => in_array( $pending_type, array( 'image', 'video', 'audio', 'note' ), true ) ? $pending_type : '',
		);
	}

	/**
	 * Where a published Mark also goes through an active federation plugin
	 * (ActivityPub, ATmosphere), in display order, for the "Also reaches ..."
	 * line under your site in the "Where this goes" sheet. Each entry is
	 * [label, helper]: `helper` is the id of the per-Mark toggle the entry
	 * depends on, or '' when nothing in the app turns it off. An entry with
	 * a toggle has its own row in the sheet, so the line leaves it out.
	 *
	 * ATmosphere counts only while it would actually share: connected and
	 * auto-publishing, the same check that offers its toggle.
	 *
	 * @return array<int, array{label: string, helper: string}>
	 */
	private static function federation_reach(): array {
		$reach = array();

		if ( Daymark_Connections::activitypub_active() ) {
			$reach[] = array(
				'label'  => __( 'your fediverse followers', 'daymark' ),
				'helper' => '',
			);
		}

		if ( in_array( 'atmosphere', Daymark_Publish_Helpers::controllable_ids(), true ) ) {
			$reach[] = array(
				'label'  => __( 'Bluesky', 'daymark' ),
				'helper' => 'atmosphere',
			);
		}

		return $reach;
	}

	/**
	 * Register the daymark_app query var.
	 *
	 * @param string[] $vars Registered query vars.
	 * @return string[]
	 */
	public function register_query_var( array $vars ): array {
		$vars[] = self::QUERY_VAR;

		return $vars;
	}

	/**
	 * Serve the manifest, config.json, sw.js, and offline.html without the
	 * canonical trailing-slash 301.
	 *
	 * WordPress's redirect_canonical would bounce a dotted {base}/foo.ext
	 * URL to a slash-suffixed one before the real content is served — one
	 * wasted hop on every fetch of any of these.
	 *
	 * @param string|false $redirect_url The canonical redirect target.
	 * @return string|false False cancels the redirect for these requests.
	 */
	public function skip_canonical_for_app_assets( $redirect_url ) {
		if ( in_array( get_query_var( self::QUERY_VAR ), array( 'manifest', 'config', 'sw', 'offline' ), true ) ) {
			return false;
		}

		return $redirect_url;
	}

	/**
	 * Load the Daymark app shell template when daymark_app is set.
	 *
	 * No parameter or return type: another plugin's `template_include`
	 * filter can hand this null or false, and a strict type would turn
	 * that into a fatal error on every page of the site, not only
	 * Daymark's. The value is only ever passed along.
	 *
	 * @param string|mixed $template The template WordPress resolved.
	 * @return string|mixed
	 */
	public function maybe_load_app_shell( $template ) {
		$screen = get_query_var( self::QUERY_VAR );

		if ( ! is_string( $screen ) || '' === $screen ) {
			return $template;
		}

		// The manifest is plain JSON served on the app base (its start_url
		// must track wherever the base resolved to), not an app screen.
		if ( 'manifest' === $screen ) {
			header( 'Content-Type: application/manifest+json; charset=utf-8' );
			echo wp_json_encode( self::build_manifest() );
			exit;
		}

		// Cold-offline-load support (issue #126): config/sw/offline are the
		// three pieces the service worker (assets/daymark-sw.js) needs to
		// make a zero-connectivity /daymark load usable — none of them are
		// app screens either. Each requires the same edit_posts capability
		// every other Daymark surface does; an unauthenticated or
		// under-privileged request gets a plain 401 (never a login-page
		// redirect — these are fetched by JS/the browser's own SW machinery,
		// never navigated to directly by a person).
		if ( in_array( $screen, array( 'config', 'sw', 'offline' ), true ) ) {
			if ( ! is_user_logged_in() || ! current_user_can( 'edit_posts' ) ) {
				status_header( 401 );
				header( 'Content-Type: application/json; charset=utf-8' );
				echo wp_json_encode( array( 'error' => 'not_logged_in' ) );
				exit;
			}

			if ( 'config' === $screen ) {
				// GET /daymark/config.json — the offline-fallback shell's own
				// bootstrap fetch (assets/offline-boot.js). Always includes a
				// fresh, live nonce (see build_app_config()'s own docblock);
				// never itself cached at the HTTP layer — the service worker
				// is the one place a redacted (nonce-stripped) copy is
				// deliberately persisted, for offline reuse only.
				header( 'Content-Type: application/json; charset=utf-8' );
				header( 'Cache-Control: no-store' );
				$config = self::build_app_config();
				// Only here, not in build_app_config(): the online shell
				// already gets these from wp_set_script_translations().
				$config['localeData'] = self::app_locale_data();
				echo wp_json_encode( $config );
				exit;
			}

			if ( 'sw' === $screen ) {
				// GET /daymark/sw.js — the exact same worker script as
				// assets/daymark-sw.js, served at a URL under the app's own
				// base so its default registration scope (the directory of
				// its own script URL, per the Service Worker spec) already
				// covers every /daymark* route with no Service-Worker-Allowed
				// header needed. The one placeholder token gets the real
				// plugin assets URL substituted in, since app.css/app.js live
				// under a different directory than this URL does.
				header( 'Content-Type: application/javascript; charset=utf-8' );
				header( 'Cache-Control: no-store' );
				echo self::build_service_worker_script(); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- Static plugin-owned JS with two substitutions (an assets URL and a version string), not user input.
				exit;
			}

			// 'offline' — templates/offline-shell.php, the static-shaped,
			// script-nonce-free fallback page the service worker's own
			// navigation handler serves when a real /daymark* fetch fails.
			$offline_shell = DAYMARK_PLUGIN_DIR . 'templates/offline-shell.php';

			if ( is_readable( $offline_shell ) ) {
				return $offline_shell;
			}

			return $template;
		}

		// The OS share sheet's POST target (see build_manifest()'s
		// share_target) — not an app screen either. Daymark_Share_Target
		// always exits (a redirect into the app, or a wp_die() on a real
		// failure), so nothing after this point ever runs for this screen.
		if ( 'share' === $screen ) {
			Daymark_Plugin::instance()->share_target->handle();
		}

		// The bookmarklet's popup (Daymark_Bookmarklet) — its own small page,
		// not an app screen. handle() always exits.
		if ( 'bookmarklet' === $screen ) {
			Daymark_Plugin::instance()->bookmarklet->handle();
		}

		// /daymark on a migrated install (base still the legacy value):
		// send visitors to wherever the app actually lives, rather than a
		// hard 404 on the new brand's own URL. A retired Images/Videos/
		// Audio/Notes section page's old slug lands on Explore instead.
		if ( 'redirect-home' === $screen || 'redirect-notifications' === $screen || 'redirect-explore' === $screen ) {
			if ( 'redirect-notifications' === $screen ) {
				$target = self::app_url( 'notifications' );
			} elseif ( 'redirect-explore' === $screen ) {
				$target = self::app_url( 'explore' );
			} else {
				$target = self::app_url();
			}
			wp_safe_redirect( $target, 301 );
			exit;
		}

		if ( ! in_array( $screen, self::SCREENS, true ) ) {
			return $template;
		}

		$app_shell = DAYMARK_PLUGIN_DIR . 'templates/app-shell.php';

		if ( is_readable( $app_shell ) ) {
			return $app_shell;
		}

		return $template;
	}

	/**
	 * Get the current Daymark app screen, if any.
	 *
	 * @return string One of 'home', 'notifications', or '' when not in the app.
	 */
	public function current_screen(): string {
		$screen = get_query_var( self::QUERY_VAR );

		if ( is_string( $screen ) && in_array( $screen, self::SCREENS, true ) ) {
			return $screen;
		}

		return '';
	}
}

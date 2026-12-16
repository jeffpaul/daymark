<?php
/**
 * Daymark app shell template.
 *
 * Loaded by Daymark_Routes via template_include when the daymark_app query
 * var is set (/daymark, /daymark/notifications). Renders a full standalone
 * HTML document — the active theme is intentionally not loaded and
 * wp_head()/wp_footer() are intentionally not called so no theme or admin
 * chrome leaks into the app shell.
 *
 * @package Daymark
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

$daymark_screen = Daymark_Plugin::instance()->routes->current_screen();
$daymark_screen = ( is_string( $daymark_screen ) && '' !== $daymark_screen ) ? $daymark_screen : 'home';

// A site to follow, from a follow link (Daymark_Follow_Link): the app opens
// Follow a site with this address filled in. Nothing is looked up or
// followed until the person confirms there, and following itself still
// needs Daymark_Admin_Subscriptions::CAPABILITY.
// phpcs:ignore WordPress.Security.NonceVerification.Recommended, WordPress.Security.ValidatedSanitizedInput.InputNotSanitized -- read-only navigation param, not a state-changing action; validated by Daymark_Follow_Link::read_url().
$daymark_follow_url = isset( $_GET[ Daymark_Follow_Link::QUERY_VAR ] ) ? Daymark_Follow_Link::read_url( wp_unslash( $_GET[ Daymark_Follow_Link::QUERY_VAR ] ) ) : '';

if ( ! is_user_logged_in() ) {
	if ( '' !== $daymark_follow_url ) {
		// Keep the site to follow through signing in.
		$daymark_return_url = Daymark_Follow_Link::app_url( $daymark_follow_url );
	} else {
		$daymark_return_url = 'notifications' === $daymark_screen
			? Daymark_Routes::app_url( 'notifications' )
			: Daymark_Routes::app_url();
	}
	wp_safe_redirect( wp_login_url( $daymark_return_url ) );
	exit;
}

if ( ! current_user_can( 'edit_posts' ) ) {
	wp_die(
		esc_html__( 'You need permission to create posts to use Daymark.', 'daymark' ),
		esc_html__( 'Daymark', 'daymark' ),
		array( 'response' => 403 )
	);
}

// Defense-in-depth: the shell is a self-contained document with one
// same-origin script and stylesheet, so restrict what it may load. The
// inline bootstrap config (window.daymarkApp) is JSON_HEX-escaped
// server-side and nonce-scoped (see the wp_inline_script_attributes
// filter below) rather than relying on 'unsafe-inline' — which would
// let ANY injected <script> tag execute, not just this one.
// phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_encode -- Encoding random bytes into a CSP nonce, not obfuscating code.
$daymark_csp_nonce = base64_encode( random_bytes( 16 ) );

$daymark_chromeless     = \WpApp\OpenStation::is_chromeless_request();
$daymark_show_masterbar = ! $daymark_chromeless && Daymark_Settings::show_masterbar();

$daymark_csp_parts = array(
	"default-src 'self'",
	"script-src 'self' 'nonce-{$daymark_csp_nonce}'",
	"style-src 'self' 'unsafe-inline'",
	// Timeline legitimately renders images/media from arbitrary hosts, not
	// just this site's own origin: a subscribed site's own thumbnails and
	// favicons (the whole point of Subscriptions), and this site's own
	// media when served through a CDN or offload plugin (e.g. Jetpack's
	// Photon/i0.wp.com, S3, Cloudflare) rather than jeffpaul.com itself.
	// 'self'-only was fine before Subscriptions existed but silently
	// blocked every one of those images once it shipped — https: (not
	// plain http:, to avoid a mixed-content downgrade) is the least
	// restrictive fix that still limits every other directive to 'self'.
	'img-src ' . "'self' https: data: blob:",
	'media-src ' . "'self' https: blob:",
	// The full-screen post view can render an oEmbed preview
	// (Daymark_Subscription_Oembed) of a link-format subscription post's
	// own detected link — necessarily a cross-origin <iframe> (the
	// provider's own embed page), same "arbitrary host, https only"
	// reasoning as img-src/media-src above for the same underlying
	// reason: Subscriptions legitimately surfaces other sites' content.
	'frame-src ' . "'self' https:",
	"connect-src 'self'",
	// The font chosen from the Font Library may keep its files on a CDN
	// or offload host; allow just those origins
	// (Daymark_Settings::app_font_origins()).
	trim( "font-src 'self' data: " . implode( ' ', Daymark_Settings::app_font_origins() ) ),
	"object-src 'none'",
	"base-uri 'self'",
	$daymark_chromeless ? "frame-ancestors 'self'" : "frame-ancestors 'none'",
	"form-action 'self'",
);

/**
 * Filters the app shell's Content-Security-Policy header.
 *
 * @param string $policy The full CSP policy string.
 */
$daymark_csp = (string) apply_filters( 'daymark_app_content_security_policy', implode( '; ', $daymark_csp_parts ) );

if ( '' !== $daymark_csp && ! headers_sent() ) {
	header( 'Content-Security-Policy: ' . $daymark_csp );
}

// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- read-only navigation param, not a state-changing action; validated against a fixed whitelist inside build_app_config().
$daymark_requested_type = isset( $_GET['daymark_type'] ) ? sanitize_key( wp_unslash( $_GET['daymark_type'] ) ) : '';
// Set only right after Daymark_Share_Target redirects here from a
// successful OS share-sheet POST — the app boots straight into that
// draft's composer instead of Home. GET /marks/{id} (which openDraft()
// uses) already enforces edit_post on this id, so a tampered value just
// fails that fetch harmlessly rather than needing a second check here.
$daymark_requested_draft_id = isset( $_GET['daymark_draft'] ) ? absint( wp_unslash( $_GET['daymark_draft'] ) ) : 0; // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- read-only navigation param, not a state-changing action.

// One source of truth for this array, shared with GET /daymark/config
// (the cold-offline-load path, issue #126) — see build_app_config()'s own
// docblock in class-routes.php.
// Set by a push from a favorite site (Daymark_Push::send_favorite_pushes()):
// the app opens that post. GET /subscription-posts/{id} checks the id, so a
// tampered value just fails that fetch and the app opens normally.
$daymark_requested_post_id = isset( $_GET['daymark_post'] ) ? absint( wp_unslash( $_GET['daymark_post'] ) ) : 0; // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- read-only navigation param, not a state-changing action.

$daymark_config = Daymark_Routes::build_app_config( $daymark_screen, $daymark_requested_type, $daymark_requested_draft_id, $daymark_requested_post_id, $daymark_follow_url );

/*
 * The app's assets go through the script/style API (registration,
 * versioning, dedupe, defer strategy, inline config) but are printed
 * per-handle below instead of via wp_head()/wp_footer(), keeping the
 * shell free of theme and admin chrome.
 */
wp_register_style( 'daymark-app', DAYMARK_PLUGIN_URL . 'assets/app.css', array(), DAYMARK_VERSION );
// Featured Content's own front-end styles and gallery slider, so a post's
// Featured Content looks and behaves the same at the top of the full post
// view as on the post's own page.
wp_register_style( 'daymark-featured-content', DAYMARK_PLUGIN_URL . 'assets/featured-content.css', array(), DAYMARK_VERSION );
wp_register_script(
	'daymark-featured-content',
	DAYMARK_PLUGIN_URL . 'assets/featured-content.js',
	array(),
	DAYMARK_VERSION,
	array(
		'in_footer' => true,
		'strategy'  => 'defer',
	)
);
// The Note length count under a Note's caption, shared with the block
// editor's counter.
Daymark_Note_Length::register_shared_script();
wp_register_script(
	'daymark-app',
	DAYMARK_PLUGIN_URL . 'assets/app.js',
	// 'wp-i18n' is a WordPress core script (no new dependency). Every
	// visible string in assets/app.js goes through wp.i18n (issues #252,
	// #253), and wp_set_script_translations() below loads them.
	array( 'wp-i18n', Daymark_Note_Length::SHARED_HANDLE ),
	DAYMARK_VERSION,
	array(
		'in_footer' => true,
		'strategy'  => 'defer',
	)
);
// No bundled languages/ folder or .json files: for a wordpress.org-hosted
// plugin, wp.org's own translation API serves the JSON translation
// files it generates from GlotPress automatically, keyed off this exact
// script handle + text domain pairing.
wp_set_script_translations( 'daymark-app', 'daymark' );
wp_add_inline_script(
	'daymark-app',
	'window.daymarkApp = ' . wp_json_encode( $daymark_config, JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT ) . ';',
	'before'
);

// Puts the script-src nonce above on every inline script WordPress prints
// for the app script and its dependencies. WP_Scripts::get_inline_script_tag()
// gives each one the id "{handle}-js-{position}", where position is "before",
// "after", or "translations". This covers the bootstrap config above, the
// translations block from wp_set_script_translations(), and the inline
// scripts core attaches to dependencies. One example is wp-i18n's
// "wp-i18n-js-after", which sets the locale's text direction. Without the
// nonce, the strict script-src (no 'unsafe-inline') blocks each of them.
// Inline scripts for any other handle stay untouched.
$daymark_csp_handles = array();
$daymark_csp_queue   = array( 'daymark-app' );
while ( $daymark_csp_queue ) {
	$daymark_csp_handle = array_shift( $daymark_csp_queue );
	if ( isset( $daymark_csp_handles[ $daymark_csp_handle ] ) ) {
		continue;
	}
	$daymark_csp_handles[ $daymark_csp_handle ] = true;
	$daymark_csp_script                         = wp_scripts()->query( $daymark_csp_handle, 'registered' );
	if ( $daymark_csp_script ) {
		$daymark_csp_queue = array_merge( $daymark_csp_queue, $daymark_csp_script->deps );
	}
}
$daymark_csp_inline_ids = array();
foreach ( array_keys( $daymark_csp_handles ) as $daymark_csp_handle ) {
	foreach ( array( 'before', 'after', 'translations' ) as $daymark_csp_position ) {
		$daymark_csp_inline_ids[ "{$daymark_csp_handle}-js-{$daymark_csp_position}" ] = true;
	}
}

add_filter(
	'wp_inline_script_attributes',
	static function ( array $attributes ) use ( $daymark_csp_nonce, $daymark_csp_inline_ids ): array {
		if ( isset( $attributes['id'] ) && isset( $daymark_csp_inline_ids[ $attributes['id'] ] ) ) {
			$attributes['nonce'] = $daymark_csp_nonce;
		}

		return $attributes;
	}
);

wp_enqueue_style( 'daymark-app' );
wp_enqueue_script( 'daymark-app' );
?>
<!DOCTYPE html>
<html <?php language_attributes(); ?>>
<head>
	<meta charset="<?php bloginfo( 'charset' ); ?>" />
	<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
	<meta name="robots" content="noindex, nofollow" />
	<meta name="color-scheme" content="light dark" />
	<meta name="theme-color" content="#c93a06" media="(prefers-color-scheme: light)" />
	<meta name="theme-color" content="#121212" media="(prefers-color-scheme: dark)" />
	<meta name="apple-mobile-web-app-capable" content="yes" />
	<meta name="apple-mobile-web-app-status-bar-style" content="default" />
	<meta name="apple-mobile-web-app-title" content="Daymark" />
	<title><?php esc_html_e( 'Daymark', 'daymark' ); ?></title>
	<?php /* Dynamic manifest: start_url/scope track the resolved app base. */ ?>
	<link rel="manifest" href="<?php echo esc_url( Daymark_Routes::app_url( 'manifest' ) ); ?>" />
	<?php /* Home-screen icon (issue #414): always Daymark's own icon, never the site's Site Icon — a home-screen install is an install of Daymark, not of the site. Square and fully opaque, since iOS drops a transparent one (see apple_touch_icon_url()). Browser-tab favicon still prefers the Site Icon so an open tab matches the site. */ ?>
	<link rel="apple-touch-icon" sizes="180x180" href="<?php echo esc_url( Daymark_Routes::apple_touch_icon_url() ); ?>" />
	<link rel="icon" href="<?php echo esc_url( Daymark_Routes::icon_url( 32 ) ); ?>" sizes="32x32" />
	<?php
	if ( $daymark_show_masterbar ) {
		wp_app_enqueue_admin_bar_dependencies();
		Daymark_Routes::print_styles( array( 'dashicons', 'admin-bar' ) );
		// Only the framework head hooks: keep theme assets out of the shell.
		ob_start();
		// phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- WP Apps framework integration hook.
		do_action( 'wp_app_head' );
		$daymark_framework_head = new WP_HTML_Tag_Processor( ob_get_clean() );
		while ( $daymark_framework_head->next_tag( 'SCRIPT' ) ) {
			$daymark_framework_head->set_attribute( 'nonce', $daymark_csp_nonce );
		}
		// phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- Trusted framework markup; scripts receive this response's CSP nonce.
		echo $daymark_framework_head->get_updated_html();
	}
	Daymark_Routes::print_styles( array( 'daymark-featured-content', 'daymark-app' ) );
	?>
</head>
<body class="daymark-app daymark-app--<?php echo esc_attr( $daymark_screen ); ?><?php echo $daymark_chromeless ? ' wp-app-chromeless' : ( $daymark_show_masterbar ? ' daymark-app--masterbar' : '' ); ?>">
	<?php
	if ( $daymark_show_masterbar ) {
		wp_app_body_open();
	}
	?>
	<div id="daymark-app" class="daymark-shell">
		<p class="daymark-boot"><?php esc_html_e( 'Loading Daymark…', 'daymark' ); ?></p>
	</div>
	<noscript>
		<p class="daymark-noscript"><?php esc_html_e( 'Daymark needs JavaScript. Please enable it and reload.', 'daymark' ); ?></p>
	</noscript>
	<?php wp_print_scripts( array( 'daymark-featured-content', 'daymark-app' ) ); ?>
	<?php
	if ( $daymark_show_masterbar ) {
		wp_print_scripts( array( 'admin-bar' ) );
	}
	// The launcher enqueues its window bridge before the framework renders.
	if ( $daymark_chromeless && wp_script_is( 'os-iframe-bridge', 'enqueued' ) ) {
		wp_print_scripts( array( 'os-iframe-bridge' ) );
	}
	?>
</body>
</html>

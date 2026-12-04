<?php
/**
 * Daymark offline-fallback app shell (issue #126).
 *
 * Served by Daymark_Routes at GET /daymark/offline.html, and only ever
 * reached in two ways: precached at service-worker install time
 * (assets/daymark-sw.js), and replayed by that same worker's navigation
 * handler when a real fetch for /daymark* fails (no connectivity).
 *
 * Deliberately carries no per-request CSP nonce and no inline scripts at
 * all — unlike templates/app-shell.php, this page's own markup is cached
 * verbatim in Cache Storage and replayed as-is for however long the cache
 * entry lives, so a dynamic, single-use nonce baked into it would become a
 * stale, durably-inspectable, effectively static "secret" the moment it's
 * persisted — exactly the property a nonce exists to avoid. Sidestepping
 * that tension is the point: `script-src 'self'` (no 'unsafe-inline', no
 * nonce) is sufficient because every script here is external
 * (assets/offline-boot.js, then assets/app.js, both loaded via ordinary
 * <script src>, not inline), and CSP's script-src never governs a plain
 * `data-*` attribute either way.
 *
 * Bootstrap config normally arrives inline (see app-shell.php); here it's
 * fetched by assets/offline-boot.js from GET /daymark/config.json instead —
 * network-first when genuinely online, falling back to the service worker's
 * own redacted (nonce-stripped) cached copy when not. See that file and
 * assets/daymark-sw.js for the rest of the mechanism.
 *
 * @package Daymark
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

$daymark_offline_csp = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data: blob:; media-src 'self' https: blob:; connect-src 'self'; font-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'";

if ( ! headers_sent() ) {
	header( 'Content-Security-Policy: ' . $daymark_offline_csp );
}

wp_register_style( 'daymark-app', DAYMARK_PLUGIN_URL . 'assets/app.css', array(), DAYMARK_VERSION );
// Featured Content's styles and gallery slider, so a bookmarked post's
// Featured Content gallery works offline the same as online (the service
// worker precaches both files).
wp_register_style( 'daymark-featured-content', DAYMARK_PLUGIN_URL . 'assets/featured-content.css', array(), DAYMARK_VERSION );
// No dependencies and no inline script, so it prints as one plain external
// <script>, which this page's nonce-free script-src 'self' allows.
wp_register_script( 'daymark-featured-content', DAYMARK_PLUGIN_URL . 'assets/featured-content.js', array(), DAYMARK_VERSION, false );
// The Note length count under a Note's caption: the same kind of plain
// script (the service worker precaches it too).
Daymark_Note_Length::register_shared_script();
wp_enqueue_style( 'daymark-app' );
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
	<?php
	// The same policy for a copy the service worker serves from its cache,
	// minus frame-ancestors: browsers ignore that one in a <meta> tag and
	// log a console error for it. The header above still sends it.
	?>
	<meta http-equiv="Content-Security-Policy" content="<?php echo esc_attr( str_replace( " frame-ancestors 'none';", '', $daymark_offline_csp ) ); ?>" />
	<title><?php esc_html_e( 'Daymark', 'daymark' ); ?></title>
	<link rel="manifest" href="<?php echo esc_url( Daymark_Routes::app_url( 'manifest.json' ) ); ?>" />
	<?php /* Home-screen icon (issue #414): always Daymark's own icon, matching the online app shell's own tag — see its comment for why. */ ?>
	<link rel="apple-touch-icon" sizes="180x180" href="<?php echo esc_url( Daymark_Routes::apple_touch_icon_url() ); ?>" />
	<link rel="icon" href="<?php echo esc_url( Daymark_Routes::icon_url( 32 ) ); ?>" sizes="32x32" />
	<?php /* Not wp_print_styles(): this page's script-src 'self' blocks the inline handler Jetpack Boost would add (see Daymark_Routes::print_styles()). */ ?>
	<?php Daymark_Routes::print_styles( array( 'daymark-featured-content', 'daymark-app' ) ); ?>
</head>
<body class="daymark-app daymark-app--home">
	<div id="daymark-app" class="daymark-shell">
		<p class="daymark-boot"><?php esc_html_e( 'Loading Daymark…', 'daymark' ); ?></p>
	</div>
	<noscript>
		<p class="daymark-noscript"><?php esc_html_e( 'Daymark needs JavaScript. Please enable it and reload.', 'daymark' ); ?></p>
	</noscript>
	<?php
	/*
	 * No window.daymarkApp inline script (see this file's own docblock) —
	 * offline-boot.js fetches it instead, then injects app.js's own <script>
	 * once that config is ready. data-config-url/data-app-js-url are read via
	 * document.currentScript, not window globals, so this stays correct even
	 * though this exact markup may be replayed from Cache Storage well after
	 * it was first generated.
	 */
	?>
	<?php wp_print_scripts( array( 'daymark-featured-content', Daymark_Note_Length::SHARED_HANDLE ) ); ?>
	<?php
	/*
	 * Core's wp-hooks and wp-i18n as plain <script src> tags, not through
	 * wp_print_scripts(): that would also print wp-i18n's inline setup
	 * script, which this page's CSP blocks. offline-boot.js loads the
	 * translations into wp.i18n itself, from config.json.
	 */
	foreach ( Daymark_Routes::offline_core_script_urls() as $daymark_core_script ) {
		printf( '<script src="%s"></script>' . "\n", esc_url( $daymark_core_script ) ); // phpcs:ignore WordPress.WP.EnqueuedResources.NonEnqueuedScript -- Printed by hand on purpose; see the comment above.
	}
	?>
	<script
		src="<?php echo esc_url( DAYMARK_PLUGIN_URL . 'assets/offline-boot.js' ); ?>"
		data-config-url="<?php echo esc_url( Daymark_Routes::app_url( 'config.json' ) ); ?>"
		data-app-js-url="<?php echo esc_url( DAYMARK_PLUGIN_URL . 'assets/app.js' ); ?>"
	></script>
</body>
</html>

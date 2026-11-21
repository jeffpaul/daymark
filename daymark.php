<?php
/**
 * Plugin Name:       Daymark
 * Plugin URI:        https://github.com/jeffpaul/daymark
 * Description:       Your own social app: follow your friends in one calm, chronological feed, and post from your phone to your site and the networks you use.
 * Version:           0.23.0
 * Requires at least: 7.1
 * Requires PHP:      8.2
 * Author:            Jeffrey Paul
 * Author URI:        https://github.com/jeffpaul
 * License:           GPL-2.0-or-later
 * License URI:       https://spdx.org/licenses/GPL-2.0-or-later.html
 * Text Domain:       daymark
 *
 * @package Daymark
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

define( 'DAYMARK_VERSION', '0.23.0' );
define( 'DAYMARK_PLUGIN_FILE', __FILE__ );
define( 'DAYMARK_PLUGIN_DIR', plugin_dir_path( __FILE__ ) );
define( 'DAYMARK_PLUGIN_URL', plugin_dir_url( __FILE__ ) );

// Source installs need Composer; release ZIPs already contain the runtime.
if ( ! is_readable( DAYMARK_PLUGIN_DIR . 'lib/framework/packages/autoload.php' ) ) {
	add_action(
		'admin_notices',
		static function () {
			echo '<div class="notice notice-error"><p>';
			esc_html_e( 'Daymark needs its runtime dependencies. Install the release ZIP or run composer install --working-dir=lib/framework --no-dev in the plugin directory.', 'daymark' );
			echo '</p></div>';
		}
	);
	register_activation_hook(
		__FILE__,
		static function () {
			wp_die( esc_html__( 'Daymark needs its runtime dependencies. Install the release ZIP or run composer install --working-dir=lib/framework --no-dev in the plugin directory.', 'daymark' ) );
		}
	);
	return;
}

// Shared framework stays unprefixed so other WP Apps use the same registry.
require_once DAYMARK_PLUGIN_DIR . 'lib/framework/packages/autoload.php';

require_once DAYMARK_PLUGIN_DIR . 'includes/class-plugin.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-settings.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-blogroll.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-routes.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-rest-controller.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-media-container.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-publisher.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-uploads.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-image-edit.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-geocoder.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-publish-helpers.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-ai-assist.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-speech.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-federated-comments.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-plugin-copies.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-syndication-links.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-like-visibility.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-notes.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-note-length.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-microformats.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-backflow-sync.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/connectors/interface-syndication-connector.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/connectors/class-connector-base.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/connectors/class-connector-bluesky.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/connectors/class-connector-mastodon.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/connectors/class-connector-instagram.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/connectors/class-connector-youtube.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/connectors/class-connector-tiktok.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/connectors/class-connector-threads.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/connectors/class-connector-x.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-syndication-registry.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-notifications.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-notification-state.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-push.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-push-sender.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-followers.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-bookmarks.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-timeline-position.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-interaction-hints.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-explore-seen.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-bookmark-images.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-plugin-overlap.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-rate-limiter.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-plugin-detector.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-subscription-url-guard.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-outbound-guard.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-parse-this.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-subscription-html-cache.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-subscription-link-tags.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-subscription-content-sniffer.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-subscription-interaction.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-subscriptions.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-subscription-opml.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/sources/interface-subscription-source.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/sources/class-subscription-source-feed.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/sources/class-subscription-source-microformats.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/sources/class-subscription-source-jsonfeed.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/sources/class-subscription-source-wordpress.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/sources/class-subscription-source-friends.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-subscription-source-registry.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-subscription-post-type.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-subscription-poller.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-subscription-oembed.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-subscription-opengraph.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-comment-delivery.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-remote-replies.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-comment-replies.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-like-delivery.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-engagement-status.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-webmention.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-webmention-receiver.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-post-export.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-indieblocks-likes.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-post-kinds.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-external-notes.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-calendar.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-look-back.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-site-suggestions.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-connections.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-abilities.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-bridgy-fed.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-jetpack-engagement.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-reader-import.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-microsub-import.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-activitypub-engagement.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-admin-subscriptions.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-share-target.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-bookmarklet.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-follow-link.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-admin-bar.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-qr-code.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-admin-welcome.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-admin-post-format-icon.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-reblog-count.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-admin-reblog-column.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-websub-subscriber.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-websub-endpoint.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-featured-content.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/class-featured-content-social.php';
require_once DAYMARK_PLUGIN_DIR . 'includes/functions-featured-content.php';

register_activation_hook( __FILE__, array( 'Daymark_Plugin', 'activate' ) );
register_deactivation_hook( __FILE__, array( 'Daymark_Plugin', 'deactivate' ) );

Daymark_Plugin::instance();

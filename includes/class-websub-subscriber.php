<?php
/**
 * WebSub (PubSubHubbub) subscribing (issue #82).
 *
 * @package Daymark
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Subscribes to a feed's advertised WebSub hub so its updates can arrive by
 * push instead of waiting for the next polling cron tick. Purely additive:
 * the existing `Daymark_Subscription_Poller` polling cron keeps running
 * unchanged for every subscription regardless of WebSub status — a failed,
 * lapsed, or never-attempted WebSub subscription simply means content still
 * arrives the way it always has, on the next poll, never a lost update.
 */
class Daymark_Websub_Subscriber {

	/**
	 * Default requested lease, in seconds, for a WebSub subscription.
	 * Filterable via `daymark_websub_lease_seconds`. Most hubs cap this
	 * lower than the request anyway; the hub's own granted lease (not this
	 * requested value) is what `websub_lease_expires_at` actually records —
	 * see Daymark_Websub_Endpoint's GET handler.
	 *
	 * @var int
	 */
	private const DEFAULT_LEASE_SECONDS = 10 * DAY_IN_SECONDS;

	/**
	 * Renew (re-subscribe) once the granted lease has this little time left.
	 * Filterable via `daymark_websub_renewal_window`.
	 *
	 * @var int
	 */
	private const RENEWAL_WINDOW_SECONDS = DAY_IN_SECONDS;

	/**
	 * Cron hook that checks, once a verification window has passed, whether
	 * a subscription is still waiting for its hub to verify it. The single
	 * argument is the subscription ID.
	 *
	 * @var string
	 */
	public const VERIFY_TIMEOUT_HOOK = 'daymark_websub_verify_timeout';

	/**
	 * How long to wait for a hub's verification request before treating the
	 * subscribe request as lost. A hub normally verifies within seconds.
	 * Filterable via `daymark_websub_verification_timeout`.
	 *
	 * @var int
	 */
	private const VERIFY_TIMEOUT_SECONDS = 10 * MINUTE_IN_SECONDS;

	/**
	 * Total subscribe requests (the first plus retries) a cron-driven retry
	 * chain will send before giving up and marking the subscription
	 * `failed`. Filterable via `daymark_websub_max_attempts`.
	 *
	 * @var int
	 */
	private const MAX_ATTEMPTS = 3;

	/**
	 * How long the attempt count is remembered, so a hub that never verifies
	 * cannot be retried on every poll forever.
	 *
	 * @var int
	 */
	private const ATTEMPTS_TTL = DAY_IN_SECONDS;

	/**
	 * Hook the verification-timeout check into WP-Cron.
	 *
	 * @return void
	 */
	public function register(): void {
		add_action( self::VERIFY_TIMEOUT_HOOK, array( $this, 'check_pending' ) );
	}

	/**
	 * Transient that marks a subscribe request as recent enough that its
	 * hub may still verify it.
	 *
	 * @param int $subscription_id Subscription ID.
	 * @return string
	 */
	private static function pending_marker_key( int $subscription_id ): string {
		return 'daymark_websub_pending_' . $subscription_id;
	}

	/**
	 * Transient that counts the subscribe requests sent for a subscription.
	 *
	 * @param int $subscription_id Subscription ID.
	 * @return string
	 */
	private static function attempts_key( int $subscription_id ): string {
		return 'daymark_websub_attempts_' . $subscription_id;
	}

	/**
	 * The verification window, in seconds.
	 *
	 * @return int
	 */
	private static function verification_timeout(): int {
		/**
		 * Filters how long Daymark waits for a WebSub hub to verify a
		 * subscription before treating the request as lost and retrying.
		 *
		 * @since 0.18.0
		 *
		 * @param int $seconds Defaults to 10 minutes.
		 */
		return max( 60, (int) apply_filters( 'daymark_websub_verification_timeout', self::VERIFY_TIMEOUT_SECONDS ) );
	}

	/**
	 * Forget everything about a subscription's pending verification: the
	 * marker, the attempt count, and the scheduled check. Called once the hub
	 * verifies it (Daymark_Websub_Endpoint) and on uninstall.
	 *
	 * @param int $subscription_id Subscription ID.
	 * @return void
	 */
	public static function clear_pending_state( int $subscription_id ): void {
		delete_transient( self::pending_marker_key( $subscription_id ) );
		delete_transient( self::attempts_key( $subscription_id ) );
		wp_clear_scheduled_hook( self::VERIFY_TIMEOUT_HOOK, array( $subscription_id ) );
	}

	/**
	 * Record that a subscribe request was accepted and is now waiting on the
	 * hub's verification: set the "recent" marker, count the attempt, and
	 * schedule one check for just after the window ends, so a lost
	 * verification is noticed in minutes instead of at the next poll (which
	 * can be a day away).
	 *
	 * @param int $subscription_id Subscription ID.
	 * @return void
	 */
	private function note_pending( int $subscription_id ): void {
		// A hub may verify while it is still answering the subscribe request
		// (the row is already pending by then), in which case there is
		// nothing left to wait for.
		$subscription = Daymark_Plugin::instance()->subscriptions->get( $subscription_id );

		if ( null === $subscription || 'pending' !== (string) ( $subscription['websub_status'] ?? '' ) ) {
			return;
		}

		$timeout = self::verification_timeout();

		set_transient( self::pending_marker_key( $subscription_id ), 1, $timeout );
		set_transient( self::attempts_key( $subscription_id ), (int) get_transient( self::attempts_key( $subscription_id ) ) + 1, self::ATTEMPTS_TTL );

		wp_clear_scheduled_hook( self::VERIFY_TIMEOUT_HOOK, array( $subscription_id ) );
		wp_schedule_single_event( time() + $timeout + MINUTE_IN_SECONDS, self::VERIFY_TIMEOUT_HOOK, array( $subscription_id ) );
	}

	/**
	 * Cron callback: a verification window has passed. If the subscription
	 * is still `pending`, its hub never verified it, so send the subscribe
	 * request again (a fresh secret and callback token each time) until the
	 * attempt limit, then mark it `failed`; the next poll starts over from
	 * there. Polling delivers the feed's posts throughout, so nothing is
	 * lost while this runs.
	 *
	 * @param int $subscription_id Subscription ID.
	 * @return void
	 */
	public function check_pending( $subscription_id ): void {
		$subscription_id = absint( $subscription_id );
		$subscriptions   = Daymark_Plugin::instance()->subscriptions;
		$subscription    = $subscriptions->get( $subscription_id );

		if ( null === $subscription || 'pending' !== (string) ( $subscription['websub_status'] ?? '' ) ) {
			return; // Verified, unsubscribed, or already handled.
		}

		// A newer subscribe request (say, sent by a poll) is still inside its
		// own window, and has its own check scheduled.
		if ( false !== get_transient( self::pending_marker_key( $subscription_id ) ) ) {
			return;
		}

		$feed_url = (string) ( $subscription['feed_url'] ?? '' );
		$hub_url  = (string) ( $subscription['websub_hub_url'] ?? '' );

		/**
		 * Filters how many subscribe requests a WebSub subscription gets (the
		 * first plus retries) before it is marked failed.
		 *
		 * @since 0.18.0
		 *
		 * @param int $attempts Defaults to 3.
		 */
		$max = max( 1, (int) apply_filters( 'daymark_websub_max_attempts', self::MAX_ATTEMPTS ) );

		if ( '' === $feed_url || '' === $hub_url || (int) get_transient( self::attempts_key( $subscription_id ) ) >= $max ) {
			$subscriptions->update( $subscription_id, array( 'websub_status' => 'failed' ) );
			return;
		}

		$this->send_subscribe_request( $subscription_id, $hub_url, self::topic( $subscription ) );
	}

	/**
	 * The address a subscription's hub was asked for (the WebSub "topic"):
	 * the feed's own `rel="self"` address when one was recorded, else the
	 * address the feed is fetched at.
	 *
	 * @param array<string, mixed> $subscription Subscription row.
	 * @return string
	 */
	public static function topic( array $subscription ): string {
		$topic = (string) ( $subscription['websub_topic'] ?? '' );

		return '' !== $topic ? $topic : (string) ( $subscription['feed_url'] ?? '' );
	}

	/**
	 * Whether a feed's `rel="self"` address can be sent to a hub as the
	 * topic: an http(s) address with a host that fits its column. It is
	 * only ever sent to the hub, never fetched, so it is not looked up.
	 *
	 * @param string $url The address the feed named.
	 * @return bool
	 */
	private static function usable_topic( string $url ): bool {
		if ( '' === $url || strlen( $url ) > 255 || esc_url_raw( $url, array( 'http', 'https' ) ) !== $url ) {
			return false;
		}

		$parts = wp_parse_url( $url );

		return is_array( $parts ) && ! empty( $parts['host'] ) && in_array( strtolower( (string) ( $parts['scheme'] ?? '' ) ), array( 'http', 'https' ), true );
	}

	/**
	 * After a successful poll, subscribe to the feed's advertised hub (if
	 * any) when not already pending/verified, or renew a verified
	 * subscription nearing lease expiry.
	 *
	 * @param int    $subscription_id Subscription ID.
	 * @param string $feed_url        The subscription's own feed URL (the
	 *                                WebSub "topic").
	 * @param string $hub_url         Hub URL the feed advertised on this
	 *                                fetch, or '' when it advertised none.
	 * @param string $self_url        The feed's own `rel="self"` address
	 *                                from this fetch, or '' when it gave
	 *                                none. The spec has the subscriber ask
	 *                                the hub for this address; some hubs
	 *                                accept no other.
	 * @return void
	 */
	public function maybe_subscribe( int $subscription_id, string $feed_url, string $hub_url, string $self_url = '' ): void {
		if ( '' === $hub_url || '' === $feed_url ) {
			return;
		}

		$topic = self::usable_topic( $self_url ) ? $self_url : $feed_url;

		$subscriptions = Daymark_Plugin::instance()->subscriptions;
		$subscription  = $subscriptions->get( $subscription_id );

		if ( null === $subscription ) {
			return;
		}

		$status = (string) ( $subscription['websub_status'] ?? 'none' );

		// Already waiting on the hub's own verification GET, but only while the
		// request is recent. A pending row with no marker is stale (the hub
		// never verified it, the cron check never ran, or the row predates
		// this check) and is subscribed again below.
		if ( 'pending' === $status && false !== get_transient( self::pending_marker_key( $subscription_id ) ) ) {
			return;
		}

		if ( 'verified' === $status ) {
			$this->maybe_renew( $subscription, $hub_url, $topic );
			return;
		}

		$this->send_subscribe_request( $subscription_id, $hub_url, $topic );
	}

	/**
	 * Re-subscribe a verified subscription once its granted lease is close
	 * to expiring. A hub that has changed (a feed migrating providers), or
	 * a topic that has (the feed now names a different `rel="self"`
	 * address, or names one for the first time), is treated as a fresh
	 * subscribe, not a renewal.
	 *
	 * @param array<string, mixed> $subscription Subscription row.
	 * @param string               $hub_url      Hub URL this fetch found.
	 * @param string               $feed_url     The topic to ask the hub for.
	 * @return void
	 */
	private function maybe_renew( array $subscription, string $hub_url, string $feed_url ): void {
		$id           = absint( $subscription['id'] ?? 0 );
		$previous_hub = (string) ( $subscription['websub_hub_url'] ?? '' );
		$expires_at   = (string) ( $subscription['websub_lease_expires_at'] ?? '' );
		$expires_ts   = '' !== $expires_at ? strtotime( $expires_at . ' +00:00' ) : false;

		if ( $hub_url !== $previous_hub || self::topic( $subscription ) !== $feed_url ) {
			$this->send_subscribe_request( $id, $hub_url, $feed_url );
			return;
		}

		/**
		 * Filters how long before lease expiry a WebSub subscription renews,
		 * in seconds.
		 *
		 * @since 0.10.0
		 *
		 * @param int $seconds Defaults to 1 day.
		 */
		$window = max( 0, (int) apply_filters( 'daymark_websub_renewal_window', self::RENEWAL_WINDOW_SECONDS ) );

		if ( false === $expires_ts || ( $expires_ts - time() ) <= $window ) {
			$this->send_subscribe_request( $id, $hub_url, $feed_url );
		}
	}

	/**
	 * The unguessable token carried in a subscription's callback URL.
	 *
	 * Derived from the subscription's own random secret (the one already
	 * kept in `websub_secret`), so it needs no column of its own and changes
	 * whenever the secret does (on each subscribe or renewal). The secret is
	 * never in the URL: this is a one-way HMAC of the subscription ID keyed by
	 * it, so the URL a hub logs reveals nothing that could forge a signed
	 * delivery.
	 *
	 * @param int    $subscription_id Subscription ID.
	 * @param string $secret          The subscription's `websub_secret`.
	 * @return string 32 hex characters.
	 */
	public static function callback_token( int $subscription_id, string $secret ): string {
		return substr( hash_hmac( 'sha256', 'daymark-websub-callback|' . $subscription_id, $secret ), 0, 32 );
	}

	/**
	 * The callback URL sent to a hub, carrying the token above as a query
	 * argument. Daymark_Websub_Endpoint answers a verification request only
	 * when it presents that token, so knowing the (sequential) subscription
	 * ID and the public feed URL is not enough to mark a pending
	 * subscription verified.
	 *
	 * @param int    $subscription_id Subscription ID.
	 * @param string $secret          The subscription's `websub_secret`.
	 * @return string
	 */
	public static function callback_url( int $subscription_id, string $secret ): string {
		return add_query_arg(
			'daymark_token',
			self::callback_token( $subscription_id, $secret ),
			rest_url( 'daymark/v1/websub/' . $subscription_id )
		);
	}

	/**
	 * Send a `hub.mode=subscribe` request to the hub, per the WebSub spec.
	 * A hub typically responds 202 Accepted and independently issues its own
	 * verification GET back to the callback endpoint
	 * (Daymark_Websub_Endpoint) before the subscription is actually
	 * considered `verified` — this method only gets as far as `pending`.
	 *
	 * @param int    $subscription_id Subscription ID.
	 * @param string $hub_url         Hub URL.
	 * @param string $feed_url        The topic: the feed's `rel="self"`
	 *                                address, or its feed URL.
	 * @return void
	 */
	private function send_subscribe_request( int $subscription_id, string $hub_url, string $feed_url ): void {
		if ( is_wp_error( Daymark_Subscription_Url_Guard::check( $hub_url ) ) ) {
			return;
		}

		$secret = wp_generate_password( 48, false );

		/**
		 * Filters the requested WebSub subscription lease, in seconds.
		 *
		 * @since 0.10.0
		 *
		 * @param int $seconds Defaults to 10 days.
		 */
		$lease_seconds = max( 1, (int) apply_filters( 'daymark_websub_lease_seconds', self::DEFAULT_LEASE_SECONDS ) );

		$callback_url  = self::callback_url( $subscription_id, $secret );
		$subscriptions = Daymark_Plugin::instance()->subscriptions;

		// Record the secret and the pending state before contacting the hub,
		// not after: a hub may send its verification request while it is still
		// answering this one, and the endpoint can only check the callback
		// token against a secret that is already stored.
		$subscriptions->update(
			$subscription_id,
			array(
				'websub_hub_url' => $hub_url,
				'websub_secret'  => $secret,
				'websub_status'  => 'pending',
				// Kept only when it differs from the feed URL, so a row
				// with no topic of its own reads as before.
				'websub_topic'   => (string) ( $subscriptions->get( $subscription_id )['feed_url'] ?? '' ) === $feed_url ? '' : $feed_url,
			)
		);

		$response = Daymark_Outbound_Guard::post(
			$hub_url,
			array(
				'timeout' => 10,
				'body'    => array(
					'hub.mode'          => 'subscribe',
					'hub.topic'         => $feed_url,
					'hub.callback'      => $callback_url,
					'hub.secret'        => $secret,
					'hub.lease_seconds' => (string) $lease_seconds,
				),
			)
		);

		if ( is_wp_error( $response ) ) {
			$subscriptions->update( $subscription_id, array( 'websub_status' => 'failed' ) );
			return;
		}

		$code = (int) wp_remote_retrieve_response_code( $response );

		// The spec allows 2xx broadly, but a hub accepting a subscribe
		// request always returns 202 in practice; treat any 2xx as accepted
		// rather than special-casing 202 alone.
		if ( $code < 200 || $code >= 300 ) {
			$subscriptions->update( $subscription_id, array( 'websub_status' => 'failed' ) );
			return;
		}

		$this->note_pending( $subscription_id );
	}
}

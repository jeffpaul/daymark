/**
 * Daymark app shell — vanilla ES2020, no framework, no build step.
 *
 * Screen routing is hash-based within /daymark. The server-rendered
 * screen (home | notifications) arrives via window.daymarkApp.screen.
 *
 * Screens: #home, #create, #success, #notifications, and more (see
 * SCREENS). A Mark is published from #create itself; an old #publish
 * link opens #create. The AI Assist and "Where this goes" sheets are
 * overlays, not routed screens.
 */
(function () {
	'use strict';

	// wp.i18n backs every translated string (issue #253). The online app
	// shell loads it as a dependency of this script (templates/app-shell.php),
	// and the offline-fallback shell loads core's own copy too, with the
	// site's translations taken from config.json (templates/offline-shell.php,
	// assets/offline-boot.js). This fallback only runs if wp.i18n still
	// failed to load, for example from an old cache. Without it,
	// destructuring wp.i18n would throw and stop this whole script before
	// anything renders (found by a Playwright cold-offline test, issue #126).
	// It shows English. Its sprintf covers only what this file uses: %s, %d,
	// positional %1$s/%2$s, and %% for a literal percent sign.
	const i18n = (window.wp && window.wp.i18n) || {
		__: (text) => text,
		_n: (single, plural, count) => (count === 1 ? single : plural),
		_x: (text) => text,
		sprintf: (format, ...args) => {
			let next = 0;
			return format.replace(/%%|%(\d+\$)?[sd]/g, (match, position) => {
				if ('%%' === match) {
					return '%';
				}
				const index = position ? parseInt(position, 10) - 1 : next++;
				return args[index];
			});
		},
	};
	const { __, _n, _x, sprintf } = i18n;

	// --- Config ---
	const config = window.daymarkApp || {};
	const connectors = Array.isArray(config.connectors) ? config.connectors : [];
	const typeDefaults = config.defaults || {};
	const siteCategories = Array.isArray(config.categories) ? config.categories : [];
	const categoryDefaults = config.categoryDefaults || {};
	// The site's own defaults per type (Settings -> Daymark -> General),
	// before anyone's remembered choice.
	const siteTypeDefaults = config.siteDefaults || {};
	const siteCategoryDefaults = config.siteCategoryDefaults || {};
	const root = document.getElementById('daymark-app');

	if (!root) {
		return;
	}

	applyAppFont(config.appFont || {});

	// The font chosen from the site's Font Library (Settings -> Daymark ->
	// General). The app loads the font's files under its own name,
	// "Daymark App Font", then puts that, the font's own font-family
	// list, and the usual system fonts into --daymark-font, which every
	// screen reads. With no font chosen nothing changes.
	function applyAppFont(setting) {
		const family = typeof setting.family === 'string' ? setting.family.trim() : '';
		const faces = (Array.isArray(setting.faces) ? setting.faces : []).filter((face) => face && face.src);
		const root = document.documentElement;
		let loaded = false;

		if (!family && !faces.length) {
			return;
		}

		if (typeof FontFace === 'function' && document.fonts) {
			faces.forEach((face) => {
				try {
					const descriptors = {
						style: face.style || 'normal',
						weight: face.weight || '400',
						display: 'swap',
					};

					if (face.unicodeRange) {
						descriptors.unicodeRange = String(face.unicodeRange);
					}

					const fontFace = new FontFace(
						'Daymark App Font',
						'url(' + JSON.stringify(String(face.src)) + ')',
						descriptors
					);

					// Added, not loaded: the browser then fetches only the
					// files the text on screen needs, which matters for a
					// family with a file per weight. A missing or blocked
					// file just leaves the fallback fonts.
					document.fonts.add(fontFace);
					loaded = true;
				} catch (err) {
					// An unusable face also leaves the fallback fonts.
				}
			});
		}

		const usual = getComputedStyle(root).getPropertyValue('--daymark-font').trim();
		const stack = [loaded ? "'Daymark App Font'" : '', family, usual].filter(Boolean).join(', ');

		root.style.setProperty('--daymark-font', stack);
	}

	// One polite live region for short screen-reader summaries ("5 more
	// posts loaded", "12 results"). Feed lists themselves are not live
	// regions: a live list made a screen reader read every card aloud
	// each time a page loaded or appended.
	const announcer = document.createElement('div');
	announcer.className = 'daymark-visually-hidden';
	announcer.setAttribute('aria-live', 'polite');
	document.body.appendChild(announcer);
	let announceTimer = null;

	function announce(text) {
		clearTimeout(announceTimer);
		announcer.textContent = '';
		// A short delay so the same message twice in a row is read again.
		announceTimer = setTimeout(() => {
			announcer.textContent = text;
		}, 100);
	}

	// --- Message bar ---
	//
	// One small bar near the bottom of the screen for a short result that
	// doesn't need a screen of its own: "Published. View" once Publish has
	// closed the composer, "Saved to Drafts. Discard" when you leave the
	// composer with unsent work. It sits just above the bottom nav (or the
	// post view's action bar), lives outside the app root so changing
	// screens doesn't remove it, and is read to screen readers through
	// announce(). The bar itself is not a live region, or each message
	// would be read twice.
	//
	// Messages have a key. Showing a message with the key of the one on
	// screen updates it in place ("Publishing…" becomes "Published."), and
	// hideMessage()/isMessageShowing() with a key only touch that message,
	// never a newer one that replaced it.
	const MESSAGE_DURATION_MS = 5000;
	const MESSAGE_ACTION_DURATION_MS = 8000;
	const MESSAGE_ERROR_DURATION_MS = 10000;
	const MESSAGE_BAR_ANCHORS = '.daymark-homefooter, .daymark-bottomnav, .daymark-actionbar, .daymark-postview-footer';
	// The windows where the tabs are a rail down the side: a big screen, or
	// a phone turned sideways. Keep it the same as the "Wide screens" media
	// query at the end of assets/app.css, which does all of the layout:
	// this copy is only for the one thing CSS can't decide (where the
	// message bar sits).
	const RAIL_LAYOUT_QUERY =
		'(min-width: 640px) and (min-height: 500px), (min-width: 560px) and (min-height: 280px) and (max-height: 499.98px)';
	let messageBar = null;
	let messageState = null;
	let messageTimer = null;
	let messageHover = false;
	let messageFocus = false;
	let messagePositionFrame = 0;
	let messagePositionTimer = null;

	// How many pieces a first Mark's confetti has, and how long the burst
	// stays on the page (a little longer than its animation in app.css).
	const CONFETTI_PIECES = 44;
	const CONFETTI_MS = 2200;

	// A short burst of confetti rising from the message bar, for the first
	// Mark someone ever publishes (notePublishSaved()). Decoration only:
	// it is hidden from screen readers, takes no taps, removes itself, and
	// is skipped when the device asks for reduced motion. The pieces'
	// colors and motion are in app.css (.daymark-confetti).
	function burstConfetti(bar) {
		if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
			return;
		}
		const rect = bar.getBoundingClientRect();
		const layer = document.createElement('div');
		layer.className = 'daymark-confetti';
		layer.setAttribute('aria-hidden', 'true');
		for (let i = 0; i < CONFETTI_PIECES; i++) {
			const piece = document.createElement('i');
			// Up and outward, within about 55 degrees either side of straight up.
			const angle = -Math.PI / 2 + (Math.random() - 0.5) * 1.9;
			const reach = 180 + Math.random() * 330;
			piece.style.setProperty('--daymark-confetti-x', Math.round(Math.cos(angle) * reach * 0.75) + 'px');
			piece.style.setProperty('--daymark-confetti-y', Math.round(Math.sin(angle) * reach) + 'px');
			piece.style.setProperty('--daymark-confetti-turn', Math.round(Math.random() * 720 - 360) + 'deg');
			piece.style.left = Math.round(rect.left + rect.width * (0.2 + Math.random() * 0.6)) + 'px';
			piece.style.top = Math.round(rect.top) + 'px';
			piece.style.animationDelay = Math.round(Math.random() * 120) + 'ms';
			layer.appendChild(piece);
		}
		document.body.appendChild(layer);
		setTimeout(() => layer.remove(), CONFETTI_MS);
	}

	function ensureMessageBar() {
		if (messageBar) {
			return messageBar;
		}
		messageBar = document.createElement('div');
		messageBar.className = 'daymark-msgbar';
		messageBar.hidden = true;
		messageBar.innerHTML =
			'<span class="daymark-msgbar__check" data-msgbar-check hidden><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><polyline points="20 6 9 17 4 12"></polyline></svg></span>' +
			'<span class="daymark-msgbar__text" data-msgbar-text></span>' +
			'<button type="button" class="daymark-btn daymark-btn--text daymark-msgbar__action" data-msgbar-action hidden></button>';
		document.body.appendChild(messageBar);

		messageBar.querySelector('[data-msgbar-action]').addEventListener('click', () => {
			const current = messageState;
			if (!current || !current.action) {
				return;
			}
			hideMessage(current.key);
			current.action.run();
		});

		// Hovering over or focusing the bar holds it on screen, so a
		// message with a button doesn't go away while someone reaches for it.
		messageBar.addEventListener('mouseenter', () => {
			messageHover = true;
			restartMessageTimer();
		});
		messageBar.addEventListener('mouseleave', () => {
			messageHover = false;
			restartMessageTimer();
		});
		messageBar.addEventListener('focusin', () => {
			messageFocus = true;
			restartMessageTimer();
		});
		messageBar.addEventListener('focusout', (event) => {
			if (!messageBar.contains(event.relatedTarget)) {
				messageFocus = false;
				restartMessageTimer();
			}
		});

		// The bottom nav and action bars are sticky, so where they sit can
		// change as the page scrolls or the window resizes.
		window.addEventListener('scroll', scheduleMessageBarPosition, { passive: true });
		window.addEventListener('resize', scheduleMessageBarPosition);
		return messageBar;
	}

	/**
	 * Shows a message in the bar, replacing whatever it showed.
	 *
	 * @param {Object}  message
	 * @param {string}  message.key    Identifies the message for updates and hideMessage().
	 * @param {string}  message.text   What the bar says.
	 * @param {?Object} message.action Optional button: { label, run }.
	 * @param {boolean} message.error  Shows it as a problem, and longer.
	 * @param {string}  message.celebrate 'check' pops a check mark in before
	 *                                    the text; 'confetti' also sends up
	 *                                    confetti. Empty for a plain message.
	 */
	function showMessage({ key, text, action = null, error = false, celebrate = '' }) {
		const bar = ensureMessageBar();
		const button = bar.querySelector('[data-msgbar-action]');
		const buttonHadFocus = document.activeElement === button;

		const label = action ? action.label : '';
		if (
			messageState &&
			!bar.hidden &&
			messageState.key === key &&
			messageState.text === text &&
			messageState.label === label &&
			messageState.error === !!error &&
			messageState.celebrate === celebrate
		) {
			// Already saying exactly this: keep it as it is (no second
			// announcement), with the latest button handler.
			messageState.action = action;
			return;
		}

		messageState = { key, text, label, action, error: !!error, celebrate };
		bar.querySelector('[data-msgbar-text]').textContent = text;
		const check = bar.querySelector('[data-msgbar-check]');
		check.hidden = !celebrate;
		check.classList.remove('is-pop');
		if (action) {
			button.textContent = action.label;
			button.hidden = false;
		} else {
			button.hidden = true;
			if (buttonHadFocus) {
				focusScreenHeading();
			}
		}
		bar.classList.toggle('is-error', !!error);
		bar.hidden = false;
		positionMessageBar();
		if (celebrate) {
			// Reading the size restarts the pop when the bar was already
			// celebrating a moment ago.
			void check.offsetWidth;
			check.classList.add('is-pop');
			if ('confetti' === celebrate) {
				burstConfetti(bar);
			}
		}
		// Once more after the screen settles: a screen that just rendered
		// may still be laying out its bottom nav.
		clearTimeout(messagePositionTimer);
		messagePositionTimer = setTimeout(positionMessageBar, 260);

		announce(
			action
				? text +
						' ' +
						sprintf(
							/* translators: %s: the name of a button, such as "View" or "Discard" */
							__('%s is available.', 'daymark'),
							action.label
						)
				: text
		);
		restartMessageTimer();
	}

	/**
	 * Hides the bar. With a key, only when that message is the one showing.
	 *
	 * @param {string} [key] The message to hide.
	 */
	function hideMessage(key) {
		if (!messageBar || !messageState || (key && messageState.key !== key)) {
			return;
		}
		clearTimeout(messageTimer);
		messageTimer = null;
		const hadFocus = messageBar.contains(document.activeElement);
		messageState = null;
		messageHover = false;
		messageFocus = false;
		messageBar.hidden = true;
		if (hadFocus) {
			focusScreenHeading();
		}
	}

	function isMessageShowing(key) {
		return !!(messageBar && !messageBar.hidden && messageState && messageState.key === key);
	}

	function restartMessageTimer() {
		clearTimeout(messageTimer);
		messageTimer = null;
		if (!messageState || messageHover || messageFocus) {
			return;
		}
		let duration = MESSAGE_DURATION_MS;
		if (messageState.error) {
			duration = MESSAGE_ERROR_DURATION_MS;
		} else if (messageState.action) {
			duration = MESSAGE_ACTION_DURATION_MS;
		}
		const key = messageState.key;
		messageTimer = setTimeout(() => hideMessage(key), duration);
	}

	// Keeps the bar just above whichever bottom bar the screen shows
	// (sticky, so it can sit mid-screen on a short page or at the bottom
	// edge on a long one), or at the bottom edge when there's none.
	function positionMessageBar() {
		if (!messageBar || messageBar.hidden) {
			return;
		}
		// The side rail runs the full height of the screen, so sitting
		// "above" it would put the bar off the top.
		const railIsShowing = isRailLayout();
		let offset = 0;
		document.querySelectorAll(MESSAGE_BAR_ANCHORS).forEach((anchor) => {
			if (railIsShowing && anchor.closest('.daymark-homefooter')) {
				return;
			}
			const rect = anchor.getBoundingClientRect();
			if (!rect.height || rect.top >= window.innerHeight || rect.bottom <= 0) {
				return;
			}
			offset = Math.max(offset, window.innerHeight - rect.top);
		});
		messageBar.style.setProperty('--daymark-msgbar-offset', Math.round(offset) + 'px');
	}

	function isRailLayout() {
		return !!(window.matchMedia && window.matchMedia(RAIL_LAYOUT_QUERY).matches);
	}

	function scheduleMessageBarPosition() {
		if (!messageBar || messageBar.hidden) {
			return;
		}
		if (!messagePositionFrame) {
			messagePositionFrame = requestAnimationFrame(() => {
				messagePositionFrame = 0;
				positionMessageBar();
			});
		}
		// And after scrolling stops, in case a bar finished sliding.
		clearTimeout(messagePositionTimer);
		messagePositionTimer = setTimeout(positionMessageBar, 260);
	}

	function focusScreenHeading() {
		const heading = root.querySelector('[data-daymark-focus]');
		if (heading) {
			heading.focus({ preventScroll: true });
		}
	}

	// --- Install ---
	//
	// Chromium browsers (Android, desktop Chrome and Edge) fire
	// `beforeinstallprompt` when the app can be installed; holding on to it
	// lets an Install button show the browser's own prompt. No iPhone or
	// iPad browser has such an event, so there the Install card shows the
	// Add to Home Screen steps instead, worded for the browser in use (see
	// iosBrowser()). Listening this early (before any screen renders)
	// matters, since the event can fire right at load.
	let deferredInstallPrompt = null;

	window.addEventListener('beforeinstallprompt', (event) => {
		event.preventDefault();
		deferredInstallPrompt = event;
		refreshInstallUi();
	});

	window.addEventListener('appinstalled', () => {
		deferredInstallPrompt = null;
		refreshInstallUi();
	});

	function isInstalledApp() {
		const standalone =
			window.matchMedia && window.matchMedia('(display-mode: standalone)').matches;
		return standalone || window.navigator.standalone === true;
	}

	function isIosDevice() {
		const ua = window.navigator.userAgent || '';
		// iPadOS reports itself as a Mac; a touch screen tells them apart.
		return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && window.navigator.maxTouchPoints > 1);
	}

	// Which iPhone or iPad browser this is, for the Add to Home Screen
	// steps: 'firefox', 'chrome', 'safari', or '' when it can't be told.
	// Every iOS browser is WebKit underneath, so only the user agent's own
	// product token tells them apart. Firefox and Chrome add theirs
	// (FxiOS/, CriOS/). Safari has none of its own: it is what is left when
	// the string has Version/ and Safari/ and no other browser's token.
	// Some browsers send exactly Safari's string (Brave, Orion, and any
	// browser asked for the desktop site), so the Safari steps never name
	// Safari. An in-app browser (no Version/ or no Safari/) and any browser
	// without steps of its own get the neutral wording.
	function iosBrowser() {
		const ua = window.navigator.userAgent || '';
		if (/\bFxiOS\//.test(ua)) {
			return 'firefox';
		}
		if (/\bCriOS\//.test(ua)) {
			return 'chrome';
		}
		if (/\b[A-Za-z]+iOS\/|\b(?:OPT|DuckDuckGo|Ddg|YaBrowser|GSA)\//.test(ua) || window.navigator.brave) {
			return '';
		}
		return /\bVersion\/\d/.test(ua) && /\bSafari\//.test(ua) ? 'safari' : '';
	}

	// 'prompt' (the browser can show its own install prompt), 'ios' (show
	// the Add to Home Screen steps), or '' (already installed, or this
	// browser can't install the app).
	function installMethod() {
		if (isInstalledApp()) {
			return '';
		}
		if (deferredInstallPrompt) {
			return 'prompt';
		}
		return isIosDevice() ? 'ios' : '';
	}

	// --- Web push (Me screen) ---
	//
	// Push is turned on per device: the browser makes a push subscription
	// signed for this site's public key, and the app hands it to the site
	// (POST /push/subscriptions). See Daymark_Push. On iPhone and iPad,
	// Safari offers push only to an app added to the Home Screen.

	// Which kinds of push a person can choose, in display order.
	const PUSH_KINDS = [
		{ key: 'comments', label: () => __('Comments on your Marks and replies to your comments', 'daymark') },
		{ key: 'favorites', label: () => __('New posts from favorite sites', 'daymark') },
		{ key: 'followers', label: () => __('New followers and subscribers', 'daymark') },
	];

	function pushSupported() {
		return (
			!config.offlineShell &&
			!!(config.push && config.push.publicKey) &&
			'serviceWorker' in navigator &&
			'PushManager' in window &&
			'Notification' in window
		);
	}

	// The base64url VAPID key as the bytes PushManager.subscribe() wants.
	function vapidKeyBytes(base64url) {
		const padded = (base64url + '==='.slice((base64url.length + 3) % 4)).replace(/-/g, '+').replace(/_/g, '/');
		const raw = window.atob(padded);
		const bytes = new Uint8Array(raw.length);
		for (let i = 0; i < raw.length; i++) {
			bytes[i] = raw.charCodeAt(i);
		}
		return bytes;
	}

	function pushRegistration() {
		if (!('serviceWorker' in navigator) || !config.appUrl) {
			return Promise.resolve(null);
		}
		return navigator.serviceWorker.getRegistration(config.appUrl).catch(() => null);
	}

	const PUSH_CACHE_NAME = 'daymark-push-v1';
	const PUSH_TOKEN_CACHE_KEY = '/daymark/push-token';

	async function getStoredPushToken() {
		if (!('caches' in window)) {
			return null;
		}
		try {
			const cache = await caches.open(PUSH_CACHE_NAME);
			const match = await cache.match(PUSH_TOKEN_CACHE_KEY);
			if (match) {
				return await match.json();
			}
		} catch (e) {
			/* Storage unavailable or unreadable. */
		}
		return null;
	}

	async function storePushToken(endpoint, token) {
		if (!('caches' in window) || !endpoint || !token) {
			return;
		}
		try {
			const cache = await caches.open(PUSH_CACHE_NAME);
			await cache.put(
				PUSH_TOKEN_CACHE_KEY,
				new Response(JSON.stringify({ endpoint, token }), {
					headers: { 'Content-Type': 'application/json' },
				})
			);
		} catch (e) {
			/* Storage blocked or failed. */
		}
	}

	async function clearPushToken() {
		if (!('caches' in window)) {
			return;
		}
		try {
			const cache = await caches.open(PUSH_CACHE_NAME);
			await cache.delete(PUSH_TOKEN_CACHE_KEY);
		} catch (e) {
			/* Best effort cleanup. */
		}
	}

	// Save a push subscription to the site, sending this device's token when
	// it was issued for the same address so the site keeps it (issue #530).
	// Stores whatever token the site returns and picks up the saved prefs.
	async function savePushSubscription(sub) {
		const stored = await getStoredPushToken();
		const payload = { subscription: sub.toJSON() };
		if (stored && stored.token && stored.endpoint === sub.endpoint) {
			payload.token = stored.token;
		}
		const saved = await apiPost('push/subscriptions', payload);
		if (saved && saved.token) {
			await storePushToken(sub.endpoint, saved.token);
		}
		if (saved && saved.prefs) {
			config.push.prefs = saved.prefs;
		}
		return saved;
	}

	let syncPushPromise = null;

	async function syncPushSubscription() {
		if (syncPushPromise) {
			return syncPushPromise;
		}
		syncPushPromise = (async () => {
			if (!pushSupported() || 'granted' !== Notification.permission) {
				return;
			}
			const registration = await pushRegistration();
			if (!registration) {
				return;
			}
			const existing = await registration.pushManager.getSubscription().catch(() => null);
			if (!existing) {
				return;
			}
			try {
				return await savePushSubscription(existing);
			} catch (e) {
				/* Best effort sync. */
			}
		})().finally(() => {
			syncPushPromise = null;
		});
		return syncPushPromise;
	}

	function pushSettingsMarkup() {
		const iosNeedsInstall = !pushSupported() && isIosDevice() && !isInstalledApp();
		if (!pushSupported() && !iosNeedsInstall) {
			return '';
		}
		const prefs = (config.push && config.push.prefs) || {};
		const kinds = PUSH_KINDS.map(
			(kind) => `
				<li class="daymark-dest">
					<label class="daymark-dest__row" for="daymark-push-${esc(kind.key)}">
						<span class="daymark-dest__info"><span class="daymark-dest__name">${esc(kind.label())}</span></span>
						<span class="daymark-toggle">
							<input type="checkbox" class="daymark-toggle__input" id="daymark-push-${esc(kind.key)}" data-push-pref="${esc(
								kind.key
							)}"${prefs[kind.key] ? ' checked' : ''} />
							<span class="daymark-toggle__track" aria-hidden="true"></span>
						</span>
					</label>
				</li>`
		).join('');
		return `
				<section class="daymark-mepush" data-me-push aria-labelledby="daymark-me-push-heading">
					<h2 id="daymark-me-push-heading" class="daymark-section-heading">${esc(__('Push notifications', 'daymark'))}</h2>
					${
						iosNeedsInstall
							? `<p class="daymark-field__help">${esc(
									__('To get notifications on this iPhone or iPad, add Daymark to your Home Screen first, then open it from there.', 'daymark')
							  )}</p>`
							: `<ul class="daymark-destlist">
						<li class="daymark-dest">
							<label class="daymark-dest__row" for="daymark-push-device">
								<span class="daymark-dest__info"><span class="daymark-dest__name">${esc(
									__('Notifications on this device', 'daymark')
								)}</span></span>
								<span class="daymark-toggle">
									<input type="checkbox" class="daymark-toggle__input" id="daymark-push-device" data-push-device />
									<span class="daymark-toggle__track" aria-hidden="true"></span>
								</span>
							</label>
						</li>
					</ul>
					<div class="daymark-mepush__options" data-push-options hidden>
						<p class="daymark-field__help">${esc(__('Send a notification for:', 'daymark'))}</p>
						<ul class="daymark-destlist">${kinds}</ul>
						<button type="button" class="daymark-btn daymark-btn--text" data-push-test>${esc(__('Send a test notification', 'daymark'))}</button>
					</div>
					<p class="daymark-field__help" data-push-status role="status"></p>`
					}
				</section>`;
	}

	async function bindPushSettings(section) {
		if (!section || !pushSupported()) {
			return;
		}
		const device = section.querySelector('[data-push-device]');
		const options = section.querySelector('[data-push-options]');
		const status = section.querySelector('[data-push-status]');
		const test = section.querySelector('[data-push-test]');
		const say = (text) => {
			if (status) {
				status.textContent = text;
			}
		};
		const show = (on) => {
			device.checked = on;
			options.hidden = !on;
		};

		const registration = await pushRegistration();
		if (!section.isConnected) {
			return;
		}
		if (!registration) {
			device.disabled = true;
			say(__('Notifications need Daymark’s offline support, which this browser hasn’t set up yet. Reload and try again.', 'daymark'));
			return;
		}
		if ('denied' === Notification.permission) {
			device.disabled = true;
			say(__('Notifications are blocked for this site. Allow them in your browser or device settings, then come back.', 'daymark'));
			return;
		}

		const existing = await registration.pushManager.getSubscription().catch(() => null);
		show(!!existing && 'granted' === Notification.permission);
		if (existing && 'granted' === Notification.permission) {
			// Re-send it, in case the site forgot this device (removed after
			// a failed delivery, or saved under someone else on a shared
			// browser). Saving is idempotent.
			syncPushSubscription().catch(() => {});
		}

		device.addEventListener('change', async () => {
			device.disabled = true;
			say('');
			try {
				if (device.checked) {
					const permission = await Notification.requestPermission();
					if ('granted' !== permission) {
						show(false);
						say(__('Notifications weren’t allowed, so none will be sent to this device.', 'daymark'));
						return;
					}
					const ready = await navigator.serviceWorker.ready;
					const sub =
						(await ready.pushManager.getSubscription()) ||
						(await ready.pushManager.subscribe({
							userVisibleOnly: true,
							applicationServerKey: vapidKeyBytes(config.push.publicKey),
						}));
					await savePushSubscription(sub);
					show(true);
					say(__('Notifications are on for this device.', 'daymark'));
				} else {
					const sub = await registration.pushManager.getSubscription();
					if (sub) {
						await apiDelete('push/subscriptions?endpoint=' + encodeURIComponent(sub.endpoint)).catch(() => {});
						await sub.unsubscribe().catch(() => {});
					}
					await clearPushToken();
					show(false);
					say(__('Notifications are off for this device.', 'daymark'));
				}
			} catch (err) {
				show(!device.checked);
				say(
					sprintf(
						/* translators: %s: error message */
						__('Couldn’t change notifications. %s', 'daymark'),
						err && err.message ? err.message : ''
					)
				);
			} finally {
				device.disabled = false;
			}
		});

		section.querySelectorAll('[data-push-pref]').forEach((input) => {
			input.addEventListener('change', () => {
				const key = input.getAttribute('data-push-pref');
				apiPost('push/preferences', { [key]: input.checked })
					.then((res) => {
						if (res && res.prefs) {
							config.push.prefs = res.prefs;
						}
					})
					.catch((err) => {
						input.checked = !input.checked;
						say(err && err.message ? err.message : __('Couldn’t save that change.', 'daymark'));
					});
			});
		});

		if (test) {
			test.addEventListener('click', () => {
				test.disabled = true;
				say(__('Sending…', 'daymark'));
				apiPost('push/test', {})
					.then((res) => {
						const sent = res && res.sent ? Number(res.sent) : 0;
						say(
							sent
								? sprintf(
										/* translators: %d: number of devices */
										_n('Sent to %d device.', 'Sent to %d devices.', sent, 'daymark'),
										sent
								  )
								: __('The push service didn’t accept the test. Try turning notifications off and on again.', 'daymark')
						);
					})
					.catch((err) => say(err && err.message ? err.message : ''))
					.finally(() => {
						test.disabled = false;
					});
			});
		}
	}

	function installCardDismissKey() {
		const userId = config.currentUser ? Number(config.currentUser.id) : 0;
		return 'daymark-install-dismissed-u' + userId;
	}

	function installCardDismissed() {
		try {
			return !!window.localStorage.getItem(installCardDismissKey());
		} catch (err) {
			return false;
		}
	}

	function dismissInstallCard() {
		try {
			window.localStorage.setItem(installCardDismissKey(), '1');
		} catch (err) {
			// Storage blocked: the card just comes back next visit.
		}
		refreshInstallUi();
	}

	function installCardBody(method) {
		if (method === 'ios') {
			return __('Add Daymark to your Home Screen to open it like an app.', 'daymark');
		}
		if (/Android/i.test(window.navigator.userAgent || '')) {
			return __(
				'Open Daymark from your home screen like an app, and share photos and links to it from other apps.',
				'daymark'
			);
		}
		return __('Open Daymark in its own window, like an app.', 'daymark');
	}

	// The Add to Home Screen steps on an iPhone or iPad, for the browser in
	// use. A page can't open the browser's own Share menu, and the share
	// sheet a page can open (navigator.share()) has no Add to Home Screen
	// in it: iOS only offers that when the browser itself hands its web
	// view to the sheet. So this is words, not a button.
	function installIosSteps() {
		switch (iosBrowser()) {
			case 'firefox':
				/* translators: Steps for Firefox on an iPhone or iPad. "Share" and "Add to Home Screen" are iOS's own labels. */
				return __(
					'In Firefox, tap the Share button in the address bar, then Add to Home Screen. If you don’t see Share there, look in Firefox’s menu.',
					'daymark'
				);
			case 'chrome':
				/* translators: Steps for Chrome on an iPhone or iPad. "Share" and "Add to Home Screen" are iOS's own labels. */
				return __(
					'In Chrome, tap the Share button next to the address bar, then Add to Home Screen.',
					'daymark'
				);
			case 'safari':
				/* translators: Steps for Safari on an iPhone or iPad. "Share" and "Add to Home Screen" are iOS's own labels. ••• is Safari's More button, drawn as three dots. */
				return __(
					'Tap the Share button, then Add to Home Screen. If you don’t see Share, tap the ••• button first.',
					'daymark'
				);
			default:
				/* translators: Steps for an iPhone or iPad browser Daymark can't name. "Share" and "Add to Home Screen" are iOS's own labels. */
				return __('Open your browser’s Share menu, then tap Add to Home Screen.', 'daymark');
		}
	}

	function installIosSheet() {
		return {
			glyph:
				'<path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"></path><polyline points="16 6 12 2 8 6"></polyline><line x1="12" y1="2" x2="12" y2="15"></line>',
			title: __('Add Daymark to your Home Screen', 'daymark'),
			body: [installIosSteps(), __('Daymark then opens from its own icon, like an app.', 'daymark')],
		};
	}

	// Show the browser's install prompt, or the iPhone steps.
	async function startInstall(opener) {
		if (deferredInstallPrompt) {
			const prompt = deferredInstallPrompt;
			deferredInstallPrompt = null;
			try {
				await prompt.prompt();
				await prompt.userChoice;
			} catch (err) {
				// The prompt can only be shown once; nothing else to do.
			}
			refreshInstallUi();
			return;
		}
		if (isIosDevice()) {
			InteractionHintSheet.show(installIosSheet(), opener);
		}
	}

	// Show or hide the Home card and the Me row for the current state.
	function refreshInstallUi() {
		const method = installMethod();
		const card = root && root.querySelector('[data-install-card]');
		if (card) {
			const show = method !== '' && !installCardDismissed();
			card.hidden = !show;
			if (show) {
				card.querySelector('[data-install-body]').textContent = installCardBody(method);
				const steps = card.querySelector('[data-install-steps]');
				steps.hidden = method !== 'ios';
				steps.textContent = method === 'ios' ? installIosSteps() : '';
				card.querySelector('[data-install-start]').hidden = method !== 'prompt';
			}
		}
		const row = root && root.querySelector('[data-me-install]');
		if (row) {
			row.hidden = method === '';
		}
	}

	// --- App state ---
	const state = {
		files: [], // { id, key, file, url, kind, alt, altStatus, altEdited, uploadStatus, uploadedId, … }
		caption: '',
		title: '', // optional Title field value (audio/video by policy)
		titleStatus: 'idle', // idle | loading | done — AI prefill lifecycle
		titleEdited: false, // author typed a title: never overwrite it
		transcript: '', // optional Transcript field value (audio/video only)
		transcriptStatus: 'idle', // idle | loading | done — manual generation lifecycle
		transcriptEdited: false, // author typed/edited it: don't clobber on a later manual generation
		tags: [],
		tagsEdited: false, // author added/removed/accepted a tag themselves: never overwrite with a later quiet suggestion
		tagsAutoSuggested: false, // the current tags came from the quiet AI suggestion, untouched since
		// Quiet metadata capture (never user-visible, never blocks anything):
		// set once per fresh composing session by maybeBeginQuietCapture().
		capturedAt: null, // ISO 8601 string — "when this Mark was actually created"
		// Publish later (the composer's When fold): whether Later is
		// picked, and the time as an ISO 8601 string ('' until one is set).
		publishLater: false,
		publishAt: '',
		location: null, // { lat, lng, accuracy } | null — best-effort, silent geolocation
		locationRequested: false, // guards against asking more than once per session
		// Checkin-only (issue #143): a resolved/edited place name, shown in
		// its own composer field and sent as `place_name`. Reverse-geocoded
		// once state.location resolves (see maybeFetchPlaceName()) — never
		// overwritten once the author has typed their own value.
		placeName: '',
		placeNameStatus: 'idle', // idle | loading | done — reverse-geocode lifecycle
		placeNameEdited: false, // author typed/edited it: never overwrite with a later lookup
		// Where the place typed in the Place field is, when its name matches
		// a place the search found ({ lat, lng }); saved instead of
		// state.location. See matchTypedPlace().
		matchedPlaceLocation: null,
		primaryType: 'note',
		// Set by the Home launcher before navigating to #create so the
		// composer opens pre-set to the chosen type; cleared by
		// resetComposer(). Only a fallback — picking files or resuming a
		// draft still wins, exactly as effectiveType() already resolves.
		// The composer's Place switch also sets it to 'checkin'.
		pendingType: null,
		// What the type was before the Place switch turned this Mark into a
		// Check In, so turning Place off puts it back:
		// { pendingType, editingType } | null. See CreateScreen.togglePlace().
		placeOffTypes: null,
		// { url, title } | null — restored from an existing draft's own
		// in_reply_to (openDraft()); a fresh composing session never sets
		// this directly anymore (issue #317 moved subscription-post
		// commenting to the instant Comment toggle, see toggleComment()).
		// Unlike pendingType this isn't a one-shot UI hint: url travels with
		// every buildMarkPayload() call for the rest of the session (autosave,
		// publish) exactly like capturedAt/location do, so the relationship
		// is recorded on the Mark itself, not just the composer's first render.
		replyTo: null,
		targets: [],
		categories: [], // selected category term IDs (numbers)
		aiAssistUsed: false,
		lastPublish: null, // { response, targets, type }
		fileCounter: 0,
		// While editing a draft: { id, type, media: [{id, kind, thumbnail,
		// filename, alt, editable, edit, original}], mediaRemoved,
		// partialMedia }. editable, edit and original are a photo's crop and
		// rotate (see mediaEditOf()). mediaRemoved is set
		// once a file was taken off this Mark, so its type follows its media
		// again; partialMedia marks a Mark reopened from the queue without its
		// list of attached media. See effectiveType().
		editing: null,
		// Attachment IDs taken off the Mark being edited (the × on a photo),
		// sent as media_remove with every later save of this composer. The
		// site ignores IDs the Mark no longer has, so sending them again is
		// harmless, and it catches a file an autosave already in flight
		// attached just before it was removed.
		removedMediaIds: [],
		// True when the composer holds a saved draft or queued Mark someone
		// reopened. Not set by autosave: an autosave turns a new Mark into a
		// draft (state.editing) mid-session, but it's still a new Mark.
		resumed: false,
		// True when the destination and category lists came from a saved
		// draft or a queued Mark that recorded its choice, so they're the
		// Mark's real choice. See selectionIsSet().
		selectionLoaded: false,
		// The type whose default destinations and categories the composer
		// shows (see applyTypeDefaults()). A new Mark's untouched lists
		// follow its type: picking a photo for a Note switches them to the
		// Image defaults.
		defaultsAppliedFor: null,
		// Set once you change the destinations or the categories yourself,
		// so they stay as you left them when the type changes.
		targetsTouched: false,
		categoriesTouched: false,
		// Enabled controllable third-party publishing helper ids. Each starts
		// where its plugin would land on its own (see defaultHelpers()).
		helpers: defaultHelpers(),
		offlineQueueId: null, // IndexedDB id while this composition is queued offline (see submitOrQueue())
		// A message for the composer's status line that arrived while the
		// composer wasn't on screen (a refused file, see removeRefusedFile()).
		composerNotice: '',
	};

	const TYPE_LABELS = {
		note: __('Note', 'daymark'),
		image: __('Image', 'daymark'),
		gallery: __('Gallery', 'daymark'),
		video: __('Video', 'daymark'),
		audio: __('Audio', 'daymark'),
		mixed: __('Mixed media', 'daymark'),
		checkin: __('Check In', 'daymark'),
	};

	// --- Helpers ---

	/**
	 * Escape a value for safe interpolation into HTML (text or attribute).
	 */
	function esc(value) {
		return String(value === null || value === undefined ? '' : value).replace(
			/[&<>"']/g,
			(ch) =>
				({
					'&': '&amp;',
					'<': '&lt;',
					'>': '&gt;',
					'"': '&quot;',
					"'": '&#39;',
				}[ch])
		);
	}

	/**
	 * An <img> whose src isn't fully trusted to resolve (a subscription's
	 * favicon guess is the common case — see fallback_favicon_url()
	 * server-side, an unverified `/favicon.ico` URL that 404s more often
	 * than not) wired to degrade to a glyph span in the same visual slot on
	 * load failure, rather than the browser's broken-image icon. Pairs with
	 * the single delegated 'error' listener registered at boot below.
	 *
	 * Every card picture and site icon comes through here, so they are all
	 * lazy: a page of the Timeline is twenty cards, and only the ones near
	 * the screen should fetch their picture. Each slot has its size set in
	 * CSS, so a picture arriving later moves nothing. How near is "near" is
	 * set by watchLazyPictures() below, not left to the browser.
	 */
	function imgWithFallback(src, cssClass, glyph) {
		const root = cssClass.split(' ')[0];
		return `<img class="${esc(cssClass)}" src="${esc(src)}" alt="" loading="lazy" decoding="async" data-img-fallback="${esc(
			glyph
		)}" data-img-fallback-class="${esc(root)} ${esc(root)}--glyph" />`;
	}

	/**
	 * Reduce an HTML string (e.g. comment content) to plain text.
	 *
	 * Parsed through an inert <template>, not a detached <div>: a <div> that
	 * is never attached still starts a network request for every <img> in the
	 * markup, so a federated reply carrying <img src="https://tracker/…"> told
	 * its author when the Notifications screen was opened. A template's
	 * contents belong to an inert document that loads nothing and runs
	 * nothing.
	 */
	function toPlainText(html) {
		const template = document.createElement('template');
		template.innerHTML = String(html === null || html === undefined ? '' : html);
		return (template.content.textContent || '').trim();
	}

	/**
	 * Human relative timestamp. Accepts ISO 8601 or MySQL datetime strings.
	 */
	/**
	 * Parse an ISO 8601 or MySQL datetime string into a Date, or null if it
	 * doesn't parse as either. Shared by relativeTime() and
	 * renderCardTimestamp() so they can never drift on what counts as a
	 * valid date.
	 */
	function parseDate(value) {
		if (!value) {
			return null;
		}
		let date = new Date(value);
		if (Number.isNaN(date.getTime()) && typeof value === 'string') {
			date = new Date(value.replace(' ', 'T'));
		}
		return Number.isNaN(date.getTime()) ? null : date;
	}

	// Month and weekday names for the Date Format, in the site's language.
	// The server sends them from WordPress core's own translations
	// (config.dateNames, see Daymark_Routes::date_names()), so they match
	// wp-admin exactly and Daymark's translators never repeat that work.
	// The English lists are only a fallback for a config without them.
	function dateNameList(key, fallback) {
		const list = config.dateNames && config.dateNames[key];
		return Array.isArray(list) && list.length === fallback.length ? list : fallback;
	}
	const PHP_MONTH_NAMES = dateNameList('months', [
		'January',
		'February',
		'March',
		'April',
		'May',
		'June',
		'July',
		'August',
		'September',
		'October',
		'November',
		'December',
	]);
	const PHP_MONTH_ABBR = dateNameList('monthsShort', [
		'Jan',
		'Feb',
		'Mar',
		'Apr',
		'May',
		'Jun',
		'Jul',
		'Aug',
		'Sep',
		'Oct',
		'Nov',
		'Dec',
	]);
	const PHP_DAY_NAMES = dateNameList('weekdays', [
		'Sunday',
		'Monday',
		'Tuesday',
		'Wednesday',
		'Thursday',
		'Friday',
		'Saturday',
	]);
	const PHP_DAY_ABBR = dateNameList('weekdaysShort', ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);

	// The page's language (from language_attributes() on <html>), for the
	// few places that still format with the browser's Intl support. Using
	// it, rather than the browser default, keeps a time like "3:05 PM" in
	// the same language as the translated text around it.
	const SITE_LANG = document.documentElement.lang || undefined;

	function ordinalSuffix(day) {
		if (day % 10 === 1 && day !== 11) {
			return 'st';
		}
		if (day % 10 === 2 && day !== 12) {
			return 'nd';
		}
		if (day % 10 === 3 && day !== 13) {
			return 'rd';
		}
		return 'th';
	}

	// Formats a Date using the subset of PHP date() format tokens WordPress's
	// own Date Format setting (Settings -> General; config.dateFormat below)
	// can produce — that option is a raw PHP date() format string, and JS has
	// no built-in equivalent, so each token is mapped by hand. Scoped to the
	// tokens a *date* format realistically uses (day/month/year/weekday);
	// time tokens aren't needed since this is specifically WP's Date Format
	// option, not Time Format. A backslash escapes the following character
	// as a literal, matching PHP's own date() syntax.
	function formatDateWithPhpFormat(date, format) {
		const day = date.getDate();
		const month = date.getMonth();
		const year = date.getFullYear();
		const weekday = date.getDay();
		let result = '';
		for (let i = 0; i < format.length; i += 1) {
			const char = format[i];
			if ('\\' === char && i + 1 < format.length) {
				result += format[i + 1];
				i += 1;
				continue;
			}
			switch (char) {
				case 'd':
					result += String(day).padStart(2, '0');
					break;
				case 'j':
					result += String(day);
					break;
				case 'D':
					result += PHP_DAY_ABBR[weekday];
					break;
				case 'l':
					result += PHP_DAY_NAMES[weekday];
					break;
				case 'N':
					result += String(0 === weekday ? 7 : weekday);
					break;
				case 'w':
					result += String(weekday);
					break;
				case 'S':
					result += ordinalSuffix(day);
					break;
				case 'F':
					result += PHP_MONTH_NAMES[month];
					break;
				case 'M':
					result += PHP_MONTH_ABBR[month];
					break;
				case 'm':
					result += String(month + 1).padStart(2, '0');
					break;
				case 'n':
					result += String(month + 1);
					break;
				case 'Y':
					result += String(year);
					break;
				case 'y':
					result += String(year).slice(-2);
					break;
				default:
					result += char;
			}
		}
		return result;
	}

	// The absolute-date display a card's timestamp falls back to once it's
	// too old for a relative "Xd ago" reading — uses the site's own
	// configured Date Format (Settings -> General -> Date Format,
	// config.dateFormat) rather than the browser's locale default, so it
	// reads the same way a site owner already sees dates everywhere else in
	// wp-admin. Falls back to the browser's own locale formatting only if
	// the server never sent a format (shouldn't happen — every WP install
	// has this option set).
	function formatAbsoluteDate(date) {
		return config.dateFormat ? formatDateWithPhpFormat(date, config.dateFormat) : date.toLocaleDateString(SITE_LANG);
	}

	function relativeTime(value) {
		const date = parseDate(value);
		if (!date) {
			return '';
		}
		const seconds = Math.floor((Date.now() - date.getTime()) / 1000);
		if (seconds < 60) {
			return __('Just now', 'daymark');
		}
		const minutes = Math.floor(seconds / 60);
		if (minutes < 60) {
			return sprintf(
				/* translators: %d: number of minutes since the post was published. Keep it short. */
				__('%dm ago', 'daymark'),
				minutes
			);
		}
		const hours = Math.floor(minutes / 60);
		if (hours < 24) {
			return sprintf(
				/* translators: %d: number of hours since the post was published. Keep it short. */
				__('%dh ago', 'daymark'),
				hours
			);
		}
		const days = Math.floor(hours / 24);
		if (days < 7) {
			return sprintf(
				/* translators: %d: number of days since the post was published. Keep it short. */
				__('%dd ago', 'daymark'),
				days
			);
		}
		return formatAbsoluteDate(date);
	}

	// --- Publish later ---
	//
	// The composer's When fold (PublishControls.whenFoldMarkup()) sets a
	// time for a Mark to go out at. Publish (then labelled Schedule) sends
	// it as `publish_at`, and the site holds the Mark as a scheduled post
	// that WordPress publishes then, with its destinations
	// (Daymark_Publisher::resolve_publish_at()). Scheduled Marks are listed
	// on Me, above Drafts.

	// The time a Mark is set to go out at, as a Date; null when there is
	// none, or it has already passed.
	function scheduledDate(iso) {
		const date = iso ? parseDate(iso) : null;
		return date && date.getTime() > Date.now() ? date : null;
	}

	// Whether a queued save is a Mark being scheduled, not published now.
	function isScheduledPayload(payload) {
		return !!payload && 'publish' === payload.status && !!scheduledDate(payload.publishAt);
	}

	function clockTime(date) {
		return date.toLocaleTimeString(SITE_LANG, { hour: 'numeric', minute: '2-digit' });
	}

	// 0 for today, 1 for tomorrow, and so on, by the calendar here.
	function daysFromToday(date) {
		const start = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
		return Math.round((start(date) - start(new Date())) / 86400000);
	}

	// "Tomorrow, 8:00 AM": a scheduled time, short, for the When fold and
	// a scheduled Mark's card.
	function scheduleSummary(date) {
		const days = daysFromToday(date);
		if (0 === days) {
			return sprintf(
				/* translators: %s: a time, e.g. 8:00 AM */
				__('Today, %s', 'daymark'),
				clockTime(date)
			);
		}
		if (1 === days) {
			return sprintf(
				/* translators: %s: a time, e.g. 8:00 AM */
				__('Tomorrow, %s', 'daymark'),
				clockTime(date)
			);
		}
		return sprintf(
			/* translators: 1: date, 2: time */
			_x('%1$s, %2$s', 'a date, then a time', 'daymark'),
			formatAbsoluteDate(date),
			clockTime(date)
		);
	}

	// The message after a Mark is scheduled.
	function scheduledMessage(date) {
		const days = daysFromToday(date);
		if (0 === days) {
			return sprintf(
				/* translators: %s: a time, e.g. 8:00 AM */
				__('Scheduled for today at %s.', 'daymark'),
				clockTime(date)
			);
		}
		if (1 === days) {
			return sprintf(
				/* translators: %s: a time, e.g. 8:00 AM */
				__('Scheduled for tomorrow at %s.', 'daymark'),
				clockTime(date)
			);
		}
		return sprintf(
			/* translators: 1: date, 2: time */
			__('Scheduled for %1$s at %2$s.', 'daymark'),
			formatAbsoluteDate(date),
			clockTime(date)
		);
	}

	// A Date as a date-and-time field's value (this device's time), and back
	// to an ISO string ('' when the field is empty or unreadable).
	function dateToFieldValue(date) {
		const pad = (n) => String(n).padStart(2, '0');
		return (
			date.getFullYear() +
			'-' +
			pad(date.getMonth() + 1) +
			'-' +
			pad(date.getDate()) +
			'T' +
			pad(date.getHours()) +
			':' +
			pad(date.getMinutes())
		);
	}

	function fieldValueToIso(value) {
		const date = value ? new Date(value) : null;
		return date && !Number.isNaN(date.getTime()) ? date.toISOString() : '';
	}

	// Where Later starts: the next 8:00 in the morning.
	function defaultPublishTime() {
		const date = new Date();
		if (date.getHours() >= 8) {
			date.setDate(date.getDate() + 1);
		}
		date.setHours(8, 0, 0, 0);
		return date;
	}

	/**
	 * A Timeline card's own timestamp: relativeTime()'s display (relative
	 * for the first week, then a plain date), wrapped in a real <time
	 * datetime> element whose title is the full date and time — so the
	 * exact moment is always one hover/screen-reader-announcement away,
	 * not just available after the 7-day cutover to an absolute date.
	 */
	function renderCardTimestamp(value) {
		const date = parseDate(value);
		if (!date) {
			return '';
		}
		const full = sprintf(
			/* translators: 1: date, 2: time */
			__('%1$s at %2$s', 'daymark'),
			formatAbsoluteDate(date),
			date.toLocaleTimeString(SITE_LANG, { hour: 'numeric', minute: '2-digit' })
		);
		return `<time datetime="${esc(date.toISOString())}" title="${esc(full)}">${esc(
			relativeTime(value)
		)}</time>`;
	}

	/**
	 * Buckets a date into a relative Timeline period (issue #145) — Today,
	 * This Week, Last Week, This Month, Last Month, This Year, or a bare
	 * year for anything older. Purely additive to a card's own
	 * renderCardTimestamp(): this only decides where a section break falls,
	 * never what an individual card's own timestamp shows. Deliberately no
	 * separate "Now" bucket on top of Today — a card's own per-item
	 * timestamp (relativeTime()) already reads "Just now"/"Xm ago" for the
	 * freshest items, so a second, coarser "Now" header above Today would
	 * only say the same thing twice.
	 *
	 * `key` is a plain equality-comparable string so callers can detect a
	 * bucket change by walking date-descending items in order — this
	 * codebase's `GET /timeline` already sorts that way, so a bucket, once
	 * left, is never revisited within one render pass.
	 *
	 * Week/month/year boundaries are calendar-based (not a rolling N-day
	 * window), matching how "This Month"/"Last Month" read in everyday use;
	 * weeks start on Sunday (Date#getDay()'s own 0-based convention) rather
	 * than assuming a locale's first day of the week.
	 */
	function timelinePeriod(date) {
		const now = new Date();
		const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
		const today = startOfDay(now);
		const day = startOfDay(date);

		if (day.getTime() === today.getTime()) {
			return { key: 'today', label: __('Today', 'daymark') };
		}

		const startOfWeek = (d) => {
			const s = startOfDay(d);
			s.setDate(s.getDate() - s.getDay());
			return s;
		};
		const thisWeekStart = startOfWeek(now);
		if (day.getTime() >= thisWeekStart.getTime()) {
			return { key: 'this_week', label: __('This Week', 'daymark') };
		}
		const lastWeekStart = new Date(thisWeekStart);
		lastWeekStart.setDate(lastWeekStart.getDate() - 7);
		if (day.getTime() >= lastWeekStart.getTime()) {
			return { key: 'last_week', label: __('Last Week', 'daymark') };
		}

		if (date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth()) {
			return { key: 'this_month', label: __('This Month', 'daymark') };
		}
		const lastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
		if (date.getFullYear() === lastMonth.getFullYear() && date.getMonth() === lastMonth.getMonth()) {
			return { key: 'last_month', label: __('Last Month', 'daymark') };
		}

		if (date.getFullYear() === now.getFullYear()) {
			return { key: 'this_year', label: __('This Year', 'daymark') };
		}
		return { key: 'year:' + date.getFullYear(), label: String(date.getFullYear()) };
	}

	function connectorLabel(id) {
		const found = connectors.find((c) => c.id === id);
		return found ? found.label : id;
	}

	function siteLink(path) {
		return (config.siteUrl || '/').replace(/\/$/, '') + '/' + path.replace(/^\//, '');
	}

	// Home's merged Timeline feed page size — the infinite-scroll unit. A
	// page shorter than this means there is nothing more to load.
	// Timeline page size. 20, not 5: each GET /timeline rebuilds every
	// earlier page on the server, so fewer, larger pages mean fewer
	// requests and less repeated work while scrolling.
	const RECENT_PER_PAGE = 20;

	// How far ahead of the scroll the app fetches, counted in screens so it
	// means the same on a phone and a laptop. Both are well ahead on
	// purpose: a card or picture that only starts loading as it reaches the
	// screen arrives late, and a fast scroll then looks jerky.
	//
	// The next page of the Timeline or of Search is asked for when the end
	// of the list is still two screens below (rootMargin: bottom only).
	const NEXT_PAGE_LOOKAHEAD = '0px 0px 200% 0px';
	// A lazy picture starts loading three screens above or below the screen
	// (see watchLazyPictures()).
	const PICTURE_LOOKAHEAD = '300% 0px';

	// Search's page size, also used for its infinite scroll.
	const SEARCH_PER_PAGE = 20;

	// Search's type-filter chips, mapped to _daymark_primary_type values
	// ('' = every type). Wired to GET /timeline?s=&type=.
	const SEARCH_FILTERS = [
		{ type: '', label: __('All', 'daymark') },
		{ type: 'image', label: __('Images', 'daymark') },
		{ type: 'video', label: __('Videos', 'daymark') },
		{ type: 'audio', label: __('Audio', 'daymark') },
		{ type: 'note', label: __('Notes', 'daymark') },
		{ type: 'checkin', label: __('Check-ins', 'daymark') },
	];

	// Search's date-preset filter, mapped to an inclusive after/before
	// window on GET /timeline (issue #293). Deliberately a preset list —
	// not a free-form date range — reusing the exact same vocabulary the
	// Timeline's relative-period group headers already show (timelinePeriod,
	// below), so a person reads the same buckets in both places: "This
	// Week" in a group header and "This Week" in this dropdown mean the
	// same span of dates. `''` is "any time", no date constraint at all.
	const SEARCH_DATE_FILTERS = [
		{ key: '', label: __('Any time', 'daymark') },
		{ key: 'today', label: __('Today', 'daymark') },
		{ key: 'this_week', label: __('This Week', 'daymark') },
		{ key: 'last_week', label: __('Last Week', 'daymark') },
		{ key: 'this_month', label: __('This Month', 'daymark') },
		{ key: 'last_month', label: __('Last Month', 'daymark') },
		// Past last month (issue #269): the two years most searches for
		// something older fall in, then any single month by name.
		{ key: 'this_year', label: __('This Year', 'daymark') },
		{ key: 'last_year', label: __('Last Year', 'daymark') },
	];

	// The Date dropdown's last choice. Picking it shows a month and a year
	// to choose (ExploreScreen.showMonthPicker()), and the date filter then
	// holds 'month:YYYY-MM' instead of one of the keys above.
	const SEARCH_DATE_PICK_MONTH = 'pick_month';

	// 'month:2024-03' as { year: 2024, month: 2 } (month from 0, as Date
	// counts them), or null for anything else.
	function parseMonthFilter(key) {
		const match = /^month:(\d{4})-(\d{2})$/.exec(key || '');
		if (!match) {
			return null;
		}
		const month = Number(match[2]) - 1;
		return month >= 0 && month <= 11 ? { year: Number(match[1]), month } : null;
	}

	function monthFilterKey(year, month) {
		return 'month:' + year + '-' + String(month + 1).padStart(2, '0');
	}

	// Resolves a SEARCH_DATE_FILTERS key into its inclusive [after, before]
	// bound(s), as RFC 3339 (the format GET /timeline's own args validate).
	// Matching timelinePeriod()'s calendar semantics: weeks start Sunday
	// (Date#getDay()'s 0-based convention), "This Month" means the 1st.
	// `before` is exclusive of the *next* bucket's start so an item exactly
	// at a boundary never matches two adjacent presets; the backend treats
	// both as inclusive, so given `after`/`before` here are the last
	// committed instant on each side.
	function dateFilterBounds(key) {
		const now = new Date();
		const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
		const startOfWeek = (d) => {
			const s = startOfDay(d);
			s.setDate(s.getDate() - s.getDay());
			return s;
		};
		const toIso = (d) => d.toISOString();
		switch (key) {
			case 'today':
				return { after: toIso(startOfDay(now)) };
			case 'this_week':
				return { after: toIso(startOfWeek(now)) };
			case 'last_week': {
				const end = startOfWeek(now);
				const start = new Date(end);
				start.setDate(start.getDate() - 7);
				return { after: toIso(start), before: toIso(new Date(end.getTime() - 1)) };
			}
			case 'this_month':
				return { after: toIso(new Date(now.getFullYear(), now.getMonth(), 1)) };
			case 'last_month': {
				const end = new Date(now.getFullYear(), now.getMonth(), 1);
				const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
				return { after: toIso(start), before: toIso(new Date(end.getTime() - 1)) };
			}
			case 'this_year':
				return { after: toIso(new Date(now.getFullYear(), 0, 1)) };
			case 'last_year': {
				const end = new Date(now.getFullYear(), 0, 1);
				const start = new Date(now.getFullYear() - 1, 0, 1);
				return { after: toIso(start), before: toIso(new Date(end.getTime() - 1)) };
			}
			default: {
				// One month picked by name: 'month:YYYY-MM'.
				const picked = parseMonthFilter(key);
				if (!picked) {
					return null;
				}
				const start = new Date(picked.year, picked.month, 1);
				const end = new Date(picked.year, picked.month + 1, 1);
				return { after: toIso(start), before: toIso(new Date(end.getTime() - 1)) };
			}
		}
	}

	// Feather-style icon glyphs (inner SVG markup) for the persistent bottom
	// nav, matching the app's other inline icons. Text stays as the
	// accessible name and hover title — see NAV_TABS/navFooterMarkup().
	const TIMELINE_GLYPH =
		'<polygon points="12 2 2 7 12 12 22 7 12 2"></polygon><polyline points="2 17 12 22 22 17"></polyline><polyline points="2 12 12 17 22 12"></polyline>';
	// Explore holds Search too, so its icon is both at once: a magnifying
	// glass with the compass needle inside the lens. The needle is drawn a
	// little thinner than the glass so it stays open at 22px.
	const EXPLORE_GLYPH =
		'<circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line><polygon stroke-width="1.6" points="13.97 8.03 12.48 12.48 8.03 13.97 9.52 9.52 13.97 8.03"></polygon>';
	const NOTIFICATIONS_GLYPH =
		'<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"></path><path d="M13.7 21a2 2 0 0 1-3.4 0"></path>';
	const ME_GLYPH =
		'<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle>';

	// Generic 22x22 outline icon — the bottom nav's tabs, Explore's
	// Bookmarks button, and Me's fallback avatar glyph all share it.
	function navIcon(glyph) {
		return `<svg class="daymark-icon" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${glyph}</svg>`;
	}

	// The 5 Mark types the Home launcher offers — Gallery isn't its own
	// bubble since it's just "pick more than one image" in the existing
	// file picker (detectType() already upgrades image → gallery for you).
	// Checkin (issue #143) is last, added after the original 4 — see its
	// own bubble position in app.css (a straight-up 5th point on the same
	// arc, not a recomputed 5-way spread, so the original 4 positions stay
	// untouched).
	const LAUNCHER_TYPES = ['image', 'video', 'audio', 'note', 'checkin'];

	// Kept as their own constant (not derived from the bottom nav's icons —
	// there is no per-type nav destination anymore) so the launcher's visual
	// vocabulary survives independently of whatever the nav tabs use.
	const TYPE_ICONS = {
		image:
			'<rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect><circle cx="8.5" cy="8.5" r="1.5"></circle><polyline points="21 15 16 10 5 21"></polyline>',
		video:
			'<polygon points="23 7 16 12 23 17 23 7"></polygon><rect x="1" y="5" width="15" height="14" rx="2" ry="2"></rect>',
		audio:
			'<path d="M9 18V5l12-2v13"></path><circle cx="6" cy="18" r="3"></circle><circle cx="18" cy="16" r="3"></circle>',
		note: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line><polyline points="10 9 9 9 8 9"></polyline>',
		checkin:
			'<path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path><circle cx="12" cy="10" r="3"></circle>',
	};

	const PLUS_GLYPH = '<line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line>';

	// Outline icons for the like/comment/reblog stat row shown on Mark cards
	// throughout the app shell (Home, Search).
	const COMMENT_GLYPH =
		'<path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"></path>';
	const HEART_GLYPH =
		'<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.6l-1-1a5.5 5.5 0 1 0-7.8 7.8l1 1L12 21.2l7.8-7.8 1-1a5.5 5.5 0 0 0 0-7.8z"></path>';
	const REPOST_GLYPH =
		'<polyline points="17 1 21 5 17 9"></polyline><path d="M3 11V9a4 4 0 0 1 4-4h14"></path><polyline points="7 23 3 19 7 15"></polyline><path d="M21 13v2a4 4 0 0 1-4 4H3"></path>';
	const BOOKMARK_GLYPH = '<path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"></path>';
	const SHARE_GLYPH =
		'<path d="M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7"></path><polyline points="16 6 12 2 8 6"></polyline><line x1="12" y1="2" x2="12" y2="15"></line>';
	const EXTERNAL_LINK_GLYPH =
		'<line x1="7" y1="17" x2="17" y2="7"></line><polyline points="7 7 17 7 17 17"></polyline>';
	// Feather "external-link" (box with an arrow out of it): marks a Me
	// row that leaves the app for a WordPress screen.
	const LEAVES_APP_GLYPH =
		'<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path><polyline points="15 3 21 3 21 9"></polyline><line x1="10" y1="14" x2="21" y2="3"></line>';
	const ROUTING_GLYPH =
		'<circle cx="18" cy="5" r="3"></circle><circle cx="6" cy="12" r="3"></circle><circle cx="18" cy="19" r="3"></circle><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"></line><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"></line>';
	const REFRESH_GLYPH =
		'<polyline points="23 4 23 10 17 10"></polyline><polyline points="1 20 1 14 7 14"></polyline><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"></path>';
	const OVERFLOW_GLYPH =
		'<circle cx="12" cy="5" r="1"></circle><circle cx="12" cy="12" r="1"></circle><circle cx="12" cy="19" r="1"></circle>';
	const UNSUBSCRIBE_GLYPH = '<circle cx="12" cy="12" r="10"></circle><line x1="8" y1="12" x2="16" y2="12"></line>';
	// Feather "volume-2": the full post view's Listen button (Read to me).
	const LISTEN_GLYPH =
		'<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07"></path>';
	// Feather "star": a favorite followed site (Me's Following page).
	const STAR_GLYPH =
		'<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon>';
	// Feather "user-plus": following a site from a follow link.
	const FOLLOW_GLYPH =
		'<path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="8.5" cy="7" r="4"></circle><line x1="20" y1="8" x2="20" y2="14"></line><line x1="23" y1="11" x2="17" y2="11"></line>';

	// Feather "thermometer" and "camera": a Check In's weather and a photo's
	// camera details on the full post view (renderMarkDetails()).
	const WEATHER_GLYPH = '<path d="M14 14.76V3.5a2.5 2.5 0 0 0-5 0v11.26a4.5 4.5 0 1 0 5 0z"></path>';
	const CAMERA_GLYPH =
		'<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path><circle cx="12" cy="13" r="4"></circle>';

	function statIcon(glyph) {
		return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${glyph}</svg>`;
	}

	// Other people's engagement with your own Mark, as plain text
	// ("3 likes · 1 comment · 2 reblogs"), not icons. On a followed post the
	// heart, bubble, and reblog icons are actions you take; showing the same
	// icons as read-only counts on your own Marks made them look tappable
	// when they weren't. Nothing renders while every count is zero.
	function renderEngagementSummary(item) {
		const parts = [];
		const like = item.like_count || 0;
		const comment = item.comment_count || 0;
		const repost = item.repost_count || 0;
		if (like) {
			parts.push(
				`<span class="daymark-engagement__part daymark-engagement__part--likes">${esc(
					sprintf(
						/* translators: %d: number of likes */
						_n('%d like', '%d likes', like, 'daymark'),
						like
					)
				)}</span>`
			);
		}
		if (comment) {
			parts.push(
				`<span class="daymark-engagement__part daymark-engagement__part--comments">${esc(
					sprintf(
						/* translators: %d: number of comments */
						_n('%d comment', '%d comments', comment, 'daymark'),
						comment
					)
				)}</span>`
			);
		}
		if (repost) {
			parts.push(
				`<span class="daymark-engagement__part daymark-engagement__part--reposts">${esc(
					sprintf(
						/* translators: %d: number of reblogs */
						_n('%d reblog', '%d reblogs', repost, 'daymark'),
						repost
					)
				)}</span>`
			);
		}
		return parts.length
			? `<span class="daymark-engagement">${parts.join('<span aria-hidden="true"> · </span>')}</span>`
			: '';
	}

	// A Bookmark toggle: always shown, filled when bookmarked. Like every
	// entry in the row, it's a real <button>. The card is no longer one big
	// button (see renderCardTitle()), so these buttons aren't nested inside
	// another interactive element and screen readers expose each one.
	function renderBookmarkToggle(item, kind) {
		const bookmarked = !!item.bookmarked;
		const id = esc(String(item.id));
		const label = bookmarked ? __('Remove bookmark', 'daymark') : __('Bookmark for offline viewing', 'daymark');
		return `<button type="button" class="daymark-stat daymark-stat--bookmark${
			bookmarked ? ' daymark-stat--active daymark-stat--bookmarked' : ''
		}" aria-pressed="${bookmarked ? 'true' : 'false'}" aria-label="${esc(
			label
		)}" title="${esc(label)}" data-bookmark-toggle="${id}" data-bookmark-kind="${esc(
			kind
		)}">${statIcon(BOOKMARK_GLYPH)}</button>`;
	}

	// A permanent "open the original" entry — replaces the old "View full
	// post"/"View original" link that used to sit in the expanded content's
	// own footer (only visible once expanded). A <button> with
	// role="menuitem", since its parent is the ⋯ overflow menu's own
	// `role="menu"` panel (issue #326). The URL
	// travels directly on the element itself (data-external-link) rather
	// than through a
	// screen._byMarkId/_bySubId lookup, since — unlike Share — there's no
	// title/other field this needs, just the one URL. Omitted entirely when
	// an item has no permalink (should not normally happen for anything
	// actually published). Lives inside the ⋯ overflow menu, not the
	// primary row, since issue #326 — its own visible .daymark-stat__label
	// (hidden everywhere except .daymark-recent__overflowmenu, see app.css)
	// is what a "one tap further away, so name it" overflow entry needs
	// that a primary-row icon, identified by aria-label/title alone, didn't.
	function renderExternalLinkToggle(item) {
		if (!item.permalink) {
			return '';
		}
		const url = esc(item.permalink);
		const label = esc(__('Open original', 'daymark'));
		return `<button type="button" class="daymark-stat daymark-stat--external" role="menuitem" aria-label="${label}" title="${label}" data-external-link="${url}">${statIcon(
			EXTERNAL_LINK_GLYPH
		)}<span class="daymark-stat__label">${label}</span></button>`;
	}

	// "Refresh content" (issue #196's own action, previously a standalone
	// text-link button below a subscription post's loaded content) — an
	// entry in PostScreen's own ⋯ overflow menu instead (see
	// renderSubscriptionItemStats()'s `extra` param), since a Timeline card
	// never has cached content of its own to force a re-fetch of. Dispatched
	// the same way as every other menu entry (onFeedListClick()), calling
	// PostScreen.load(true) directly rather than a body-scoped click handler
	// of its own.
	function renderRefreshContentToggle(item) {
		const id = esc(String(item.id));
		const label = esc(__('Refresh content', 'daymark'));
		return `<button type="button" class="daymark-stat daymark-stat--refresh" role="menuitem" aria-label="${label}" title="${label}" data-refresh-subpost="${id}">${statIcon(
			REFRESH_GLYPH
		)}<span class="daymark-stat__label">${label}</span></button>`;
	}

	// Whether a Mark has anything for its "Where this went" popover: a
	// destination Daymark routed it to itself (syndication_status isn't
	// 'not_attempted'), or a copy a publishing plugin such as Jetpack
	// Social or Share on Mastodon recorded (has_copies, issue #558). The
	// toggle and its sibling panel are both gated on this one check.
	function hasRoutingDetail(item) {
		return !!(
			(item.syndication_status && 'not_attempted' !== item.syndication_status) ||
			item.has_copies
		);
	}

	// "Where did this go" (issue #255) — a Mark-only affordance, shown once
	// the Mark has actually been routed somewhere (see hasRoutingDetail();
	// a Mark with no destinations and no plugin copies has nothing to
	// report here, and a subscription post has no syndication targets of
	// its own at all). Tapping it opens a small popover — a sibling panel
	// in the item-wrap, not nested inside the card, which a stretched
	// "open" button covers (see renderCardTitle()) — populated lazily via
	// toggleRoutingPanel(). Lives inside the ⋯
	// overflow menu (issue #326); toggleRoutingPanel() itself needed no
	// changes to get there — it already closes every open menu/panel
	// (closeItemMenus(), which now also closes the overflow menu) before
	// opening its own, so tapping this from inside an open overflow menu
	// already reads as "swap panels," not "open two."
	function renderRoutingToggle(item) {
		if (!hasRoutingDetail(item)) {
			return '';
		}
		const id = esc(String(item.id));
		const label = esc(__('Where this went', 'daymark'));
		return `<button type="button" class="daymark-stat daymark-stat--routing" role="menuitem" aria-haspopup="true" aria-expanded="false" aria-label="${label}" title="${label}" data-routing-toggle="${id}">${statIcon(
			ROUTING_GLYPH
		)}<span class="daymark-stat__label">${label}</span></button>`;
	}

	// The Timeline's empty state: a card that says what Daymark is for and
	// offers the two ways to fill the Timeline. It is the first screen a
	// new person sees, and it goes as soon as there is anything to show.
	// "Follow a site" opens the Follow a site sheet, which only someone who
	// can manage Settings -> Daymark can use, so everyone else gets the
	// publish half alone.
	function emptyTimelineHtml() {
		const follow = config.adminSubscriptionsUrl
			? `<button type="button" class="daymark-btn daymark-btn--secondary" data-follow-site>${esc(
					__('Follow a site', 'daymark')
			  )}</button>
				<p class="daymark-welcome__hint">${esc(
					__('Follow a friend’s blog and their posts show up here, newest first.', 'daymark')
				)}</p>`
			: '';
		return `<div class="daymark-welcome" data-timeline-empty>
				<img class="daymark-welcome__icon" src="${esc(config.daymarkIconUrl || '')}" alt="" width="56" height="56" />
				<h3 class="daymark-welcome__title">${esc(__('Make your first Mark', 'daymark'))}</h3>
				<p class="daymark-welcome__text">${esc(
					__('Share a photo, a video or a thought. It lives on your own site.', 'daymark')
				)}</p>
				<a class="daymark-btn daymark-btn--primary" href="#create">${esc(__('Publish your first Mark', 'daymark'))}</a>
				${follow}
			</div>`;
	}

	// Unsubscribe (issue #326) — the ⋯ overflow menu's one destructive
	// entry, gated on the item actually being a subscription post (never
	// rendered for a Mark, which has no subscription of its own). Opens the
	// same two-step confirm sub-panel the Draft ⋯ menu's own Delete entry
	// already established (data-menu-confirm, see unsubscribeConfirmMarkup()
	// and openUnsubscribeConfirm()) rather than acting immediately —
	// removing a whole followed site is bigger and less easily undone than
	// a single Like/Bookmark tap.
	function renderUnsubscribeToggle(item) {
		// DELETE /subscriptions/{id} needs the same capability as
		// Settings -> Daymark, so anyone without it never sees the entry.
		if (!item.subscription_id || !config.canManageSubscriptions) {
			return '';
		}
		const id = esc(String(item.subscription_id));
		const label = esc(__('Unfollow', 'daymark'));
		return `<button type="button" class="daymark-stat daymark-stat--unsubscribe" role="menuitem" aria-label="${label}" title="${label}" data-menu-unsubscribe="${id}">${statIcon(
			UNSUBSCRIBE_GLYPH
		)}<span class="daymark-stat__label">${label}</span></button>`;
	}

	// The ⋯ overflow trigger (issue #326) — a Mark's or subscription post's
	// less-common actions (Open original, Where this went, Share,
	// Unsubscribe, Refresh content) collapsed behind one icon so the
	// primary row stays to Like/Comment/Reblog/Bookmark, the entries
	// actually tapped often. A real <button>, like every row entry;
	// its own panel (renderOverflowPanel()) is a sibling of the card,
	// populated eagerly at render time — unlike Routing, nothing this menu
	// holds needs a fetch, so there's no lazy-population step to write.
	// Omitted entirely when `itemsHtml` is empty rather than opening onto a
	// dead panel — the only realistic case is a Draft, which never reaches
	// this at all (renderMarkCore() skips renderItemStats() outright for
	// one).
	function renderOverflowToggle(item, itemsHtml) {
		if (!itemsHtml) {
			return '';
		}
		const id = esc(String(item.id));
		const label = esc(__('More actions', 'daymark'));
		return `<button type="button" class="daymark-stat daymark-stat--overflow" aria-haspopup="true" aria-expanded="false" aria-label="${label}" title="${label}" data-overflow-toggle="${id}">${statIcon(
			OVERFLOW_GLYPH
		)}</button>`;
	}

	// A Mark's own ⋯ overflow menu contents (issue #326): everything in its
	// interaction row besides the like/comment/repost counts and Bookmark —
	// Open original, Where this went (once actually attempted), and Share.
	// One shared function so renderItemStats() (deciding whether the ⋯
	// trigger itself has anything to show) and its caller (building the
	// panel's own sibling markup, renderMarkItem()/PostScreen.render()) can
	// never disagree about what the menu holds.
	function markOverflowMenuItems(item) {
		return `${renderExternalLinkToggle(item)}${renderRoutingToggle(item)}${renderShareToggle(item)}`;
	}

	// A subscription post's own ⋯ overflow menu contents (issue #326): Open
	// original, Share, Unsubscribe, plus PostScreen's own trailing "Refresh
	// content" entry (`extra` — see renderSubscriptionItemStats()'s
	// docblock). Same "one shared function" reasoning as
	// markOverflowMenuItems() above.
	function subscriptionOverflowMenuItems(item, extra) {
		return `${renderExternalLinkToggle(item)}${renderShareToggle(item)}${renderUnsubscribeToggle(item)}${
			extra || ''
		}`;
	}

	// The ⋯ overflow menu's own panel (issue #326) — a sibling of the
	// card's clickable button, the same reasoning renderRoutingToggle()'s
	// own panel already established (interactive content, e.g. a real link
	// out, can't validly live inside another <button>). Unlike Routing,
	// every entry here is already known client-side, so the whole thing is
	// built once at render time rather than populated lazily on first open.
	// `confirmHtml` is Unsubscribe's own two-step confirm sub-panel
	// (unsubscribeConfirmMarkup()) — '' for a Mark, which has nothing here
	// that needs confirming.
	function renderOverflowPanel(item, itemsHtml, confirmHtml) {
		if (!itemsHtml) {
			return '';
		}
		const id = esc(String(item.id));
		return `<div class="daymark-recent__overflowmenu" data-overflow-panel="${id}" role="menu" aria-label="${esc(
			__('More actions', 'daymark')
		)}" hidden><div class="daymark-menu__actions" data-menu-actions>${itemsHtml}</div>${confirmHtml || ''}</div>`;
	}

	// Unsubscribe's own two-step confirm (issue #326) — reuses the exact
	// data-menu-confirm/.daymark-menu__confirm shell the Draft ⋯ menu's own
	// Delete entry already established (see renderMarkItem()), rather than
	// a second confirm mechanism, so an in-progress "are you sure" always
	// looks and behaves the same regardless of which action asked it.
	function unsubscribeConfirmMarkup(item) {
		if (!item.subscription_id) {
			return '';
		}
		const id = esc(String(item.subscription_id));
		return `<div class="daymark-menu__confirm" data-menu-confirm hidden>
			<p class="daymark-menu__confirmtext">${esc(
				__('Unfollow this site? You can follow it again anytime.', 'daymark')
			)}</p>
			<div class="daymark-menu__confirmactions">
				<button type="button" class="daymark-btn daymark-btn--danger" data-menu-unsubscribe-confirm="${id}">${esc(
			__('Unfollow', 'daymark')
		)}</button>
				<button type="button" class="daymark-btn daymark-btn--secondary" data-menu-unsubscribe-cancel>${esc(
			__('Cancel', 'daymark')
		)}</button>
			</div>
			<p class="daymark-menu__status" data-menu-status aria-live="polite"></p>
		</div>`;
	}

	// A <button> with role="menuitem", since its parent is the ⋯ overflow
	// menu's own role="menu" panel (issue #326). Shares a Mark's or a
	// subscription post's real permalink — identical
	// behavior for either, so unlike the Bookmark toggle this needs no
	// `kind` distinction. Omitted entirely when an item has no permalink at
	// all (should not normally happen for anything actually published),
	// since there'd be nothing to share. Its own
	// `position: relative` (.daymark-stat--share, app.css) is unaffected by
	// that move, so showFlashBubble()'s "Link copied" confirmation still
	// anchors to this element correctly wherever it renders.
	function renderShareToggle(item) {
		if (!item.permalink) {
			return '';
		}
		const id = esc(String(item.id));
		const label = esc(__('Share', 'daymark'));
		return `<button type="button" class="daymark-stat daymark-stat--share" role="menuitem" aria-label="${label}" title="${label}" data-share-toggle="${id}">${statIcon(
			SHARE_GLYPH
		)}<span class="daymark-stat__label">${label}</span></button>`;
	}

	// A short, low-key description of whether this user's own Like/Comment
	// actually reached the origin (Daymark_Like_Delivery's STATE_*): '' when
	// there's nothing to report.
	function deliveryStatusText(state) {
		switch (state) {
			case 'sent':
				return __('Delivered to the original site', 'daymark');
			case 'pending':
				return __('Delivery pending', 'daymark');
			case 'failed':
			case 'not_sent':
				return __('Not delivered to the original site', 'daymark');
			default:
				return '';
		}
	}

	function withDeliveryStatus(label, state) {
		const status = deliveryStatusText(state);
		return status
			? sprintf(
					/* translators: 1: action label (e.g. "Unlike"), 2: delivery status */
					__('%1$s · %2$s', 'daymark'),
					label,
					status
			  )
			: label;
	}

	function likeToggleLabel(liked, delivery) {
		return liked ? withDeliveryStatus(__('Unlike', 'daymark'), delivery) : __('Like', 'daymark');
	}

	// Liked only through the IndieBlocks plugin, which Daymark reads but
	// never removes (see Daymark_IndieBlocks_Likes).
	function likedOnlyWithIndieBlocks(item) {
		return !!item.indieblocks_like_id && !item.liked_mark_id && !item.jetpack_liked;
	}

	// The Like toggle for a subscription post — a real <button>, like every
	// other entry in the row (see renderBookmarkToggle()). Unlike Bookmark,
	// activating this publishes (or, to undo,
	// trashes) a small Mark of the site owner's own — see toggleLike() — so
	// `data-like-mark-id` carries that Mark's ID once one exists, letting the
	// toggle undo itself without a second lookup.
	// An invisible stand-in the same size as the Like button, so the row's
	// other icons stay where they are when a site can't receive Likes.
	function likePlaceholderHtml() {
		return `<span class="daymark-stat daymark-stat--placeholder" aria-hidden="true">${statIcon(HEART_GLYPH)}</span>`;
	}

	function renderLikeToggle(item) {
		// A like can exist two ways now (issue #391): the classic local Mark
		// (liked_mark_id) or a Jetpack-native WordPress.com like recorded
		// with no local post at all (jetpack_liked) — either counts as
		// "liked" for display purposes; toggleLike() below resolves which
		// one to undo entirely server-side.
		// A Like made with the IndieBlocks plugin counts too (read-only).
		const liked = !!item.liked_mark_id || !!item.jetpack_liked || !!item.indieblocks_like_id;
		// Only offered when a Like can actually reach the origin (see
		// Daymark_Like_Delivery): `like_available` is false when nothing
		// could deliver one, null while still unknown (kept visible;
		// observeLikeAvailability() resolves it lazily). An already-liked
		// item always keeps its icon so it can be unliked. An unavailable
		// Like keeps its space, so the other icons never shift.
		if (!liked && false === item.like_available) {
			return likePlaceholderHtml();
		}
		const id = esc(String(item.id));
		const markId = esc(String(item.liked_mark_id || 0));
		const label = likedOnlyWithIndieBlocks(item)
			? __('Liked with IndieBlocks', 'daymark')
			: likeToggleLabel(liked, item.like_delivery);
		return `<button type="button" class="daymark-stat daymark-stat--like${
			liked ? ' daymark-stat--active daymark-stat--liked' : ''
		}" aria-pressed="${liked ? 'true' : 'false'}" aria-label="${esc(
			label
		)}" title="${esc(label)}" data-like-toggle="${id}" data-like-mark-id="${markId}">${statIcon(
			HEART_GLYPH
		)}</button>`;
	}

	// The Comment toggle (issue #317) — a subscription post's own equivalent
	// of the old composer-based "Reply" action, now instant like Like/Repost
	// rather than a trip through the full composer. Not a togglable on/off
	// state the way Like/Repost are (a comment can't be "undone" once sent,
	// especially one delivered via the native-comment fallback): tapping it
	// always opens TextPromptSheet to type a new comment, whatever its
	// current active state. That active state (filled vs outline) still
	// means something useful though — it's driven by `replied_mark_id`, the
	// same field the old read-only "Replied" indicator used, since a
	// Webmention-routed comment (toggleComment()'s own preferred path)
	// creates exactly the same kind of Mark the old Reply action did.
	function renderCommentToggle(item) {
		// Same "either mechanism counts as active" reasoning as
		// renderLikeToggle() above (issue #391) — a Jetpack-native comment
		// creates no local Mark, so jetpack_commented is the only signal
		// for that path.
		const commented = !!item.replied_mark_id || !!item.jetpack_commented;
		const id = esc(String(item.id));
		const label = commented
			? withDeliveryStatus(__('Comment', 'daymark'), item.comment_delivery)
			: __('Comment', 'daymark');
		return `<button type="button" class="daymark-stat daymark-stat--comment${
			commented ? ' daymark-stat--active' : ''
		}" aria-label="${esc(label)}" title="${esc(
			label
		)}" data-comment-toggle="${id}">${statIcon(COMMENT_GLYPH)}</button>`;
	}

	// The Repost toggle — same shape/reasoning as renderLikeToggle() above.
	function renderRepostToggle(item) {
		const reposted = !!item.reposted_mark_id;
		const id = esc(String(item.id));
		const markId = esc(String(item.reposted_mark_id || 0));
		const label = reposted ? __('Undo reblog', 'daymark') : __('Reblog', 'daymark');
		return `<button type="button" class="daymark-stat daymark-stat--repost${
			reposted ? ' daymark-stat--active daymark-stat--reposted' : ''
		}" aria-pressed="${reposted ? 'true' : 'false'}" aria-label="${esc(
			label
		)}" title="${esc(label)}" data-repost-toggle="${id}" data-repost-mark-id="${markId}">${statIcon(
			REPOST_GLYPH
		)}</button>`;
	}

	// A Mark's own interaction row: other people's engagement as text (see
	// renderEngagementSummary()), then the two things you can do with your
	// own Mark from a card, Bookmark and the ⋯ menu.
	function renderItemStats(item) {
		return `<span class="daymark-item-stats daymark-item-stats--own">${renderEngagementSummary(item)}${renderBookmarkToggle(
			item,
			'mark'
		)}${renderOverflowToggle(item, markOverflowMenuItems(item))}</span>`;
	}

	// Image formats AI vision providers can read, matching
	// Daymark_Publisher::VISION_MIME_TYPES (#481). Alt text isn't suggested
	// automatically for any other format, such as AVIF.
	const VISION_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];

	// Crop, rotate and filters (the photo sheet, MediaSheet.editMarkup()). A
	// photo's edit is { shape, rotate, look }: one of the shapes below or
	// 'original', a clockwise quarter turn (0, 90, 180, 270), and a look,
	// which is what the code calls a filter ('original' for none). The app
	// only previews it, by turning and framing the picture it already has
	// and drawing the look's colours over it; the site makes the edit when
	// a save names it in media_edits (Daymark_Image_Edit), always from the
	// photo as it was first, so the original is never lost.
	// Width divided by height for each shape.
	const EDIT_SHAPE_RATIOS = { square: 1, tall: 4 / 5, wide: 16 / 9 };

	// The looks this site can make, in the order they are shown: each an id
	// and its recipe as colour steps (Daymark_Image_Looks::app_config()).
	// None when the site's image library can't make them.
	function lookList() {
		const looks = config.imageEdit && config.imageEdit.looks;
		return Array.isArray(looks) ? looks : [];
	}

	// The edit on a picked file or a draft's photo; no edit when it has none.
	function mediaEditOf(ref) {
		const edit = (ref && ref.edit) || {};
		return {
			shape: Object.prototype.hasOwnProperty.call(EDIT_SHAPE_RATIOS, edit.shape) ? edit.shape : 'original',
			rotate: [90, 180, 270].includes(edit.rotate) ? edit.rotate : 0,
			look: lookList().some((look) => look.id === edit.look) ? edit.look : 'original',
		};
	}

	// Each look as an SVG colour filter, in one hidden <svg> on the page,
	// made the first time a look is shown. A picture previews a look by
	// pointing its `filter` style at one of these. The numbers come from the
	// site, so the preview and the photo the site makes share one recipe.
	function ensureLookFilters() {
		if (document.getElementById('daymark-look-filters')) {
			return;
		}
		const NS = 'http://www.w3.org/2000/svg';
		const svg = document.createElementNS(NS, 'svg');
		svg.setAttribute('id', 'daymark-look-filters');
		svg.setAttribute('width', '0');
		svg.setAttribute('height', '0');
		svg.setAttribute('aria-hidden', 'true');
		svg.setAttribute('focusable', 'false');
		svg.style.position = 'absolute';
		lookList().forEach((look) => {
			const filter = document.createElementNS(NS, 'filter');
			filter.setAttribute('id', 'daymark-look-' + look.id);
			// Plain sRGB numbers, as the site's image library works in.
			filter.setAttribute('color-interpolation-filters', 'sRGB');
			filter.setAttribute('x', '0');
			filter.setAttribute('y', '0');
			filter.setAttribute('width', '100%');
			filter.setAttribute('height', '100%');
			(Array.isArray(look.segments) ? look.segments : []).forEach((segment) => {
				if ('matrix' === segment[0]) {
					const matrix = document.createElementNS(NS, 'feColorMatrix');
					matrix.setAttribute('type', 'matrix');
					matrix.setAttribute(
						'values',
						segment[1].map((row) => [row[0], row[1], row[2], 0, row[3]].join(' ')).join(' ') + ' 0 0 0 1 0'
					);
					filter.appendChild(matrix);
				} else if ('gamma' === segment[0]) {
					const transfer = document.createElementNS(NS, 'feComponentTransfer');
					['feFuncR', 'feFuncG', 'feFuncB'].forEach((name) => {
						const curve = document.createElementNS(NS, name);
						curve.setAttribute('type', 'gamma');
						curve.setAttribute('exponent', String(segment[1]));
						transfer.appendChild(curve);
					});
					filter.appendChild(transfer);
				}
			});
			svg.appendChild(filter);
		});
		document.body.appendChild(svg);
	}

	// The `filter` style that previews a look, '' for none. Always set on
	// the picture itself (a style attribute or element.style), never from
	// app.css: a filter named in a stylesheet is looked for beside the
	// stylesheet's own address in some browsers, and not found.
	function lookFilter(id) {
		if ('original' === id || !lookList().some((look) => look.id === id)) {
			return '';
		}
		ensureLookFilters();
		return 'url(#daymark-look-' + id + ')';
	}

	// The same, for a photo's own look.
	function lookStyle(ref) {
		return lookFilter(mediaEditOf(ref).look);
	}

	// A style attribute holding a photo's look, or nothing.
	function lookStyleAttr(filter) {
		return filter ? ` style="filter:${esc(filter)}"` : '';
	}

	// A look's name, as a person reads it.
	function lookName(id) {
		switch (id) {
			case 'vivid':
				return _x('Vivid', 'photo filter name', 'daymark');
			case 'warm':
				return _x('Warm', 'photo filter name', 'daymark');
			case 'cool':
				return _x('Cool', 'photo filter name', 'daymark');
			case 'bright':
				return _x('Bright', 'photo filter name', 'daymark');
			case 'fade':
				return _x('Fade', 'photo filter name', 'daymark');
			case 'bold':
				return _x('Bold', 'photo filter name', 'daymark');
			case 'mono':
				return _x('Black and white', 'photo filter name', 'daymark');
			default:
				return _x('Original', 'photo filter name', 'daymark');
		}
	}

	// The name under a look's small tile: the same, but for the one name
	// too long to fit there.
	function lookShortName(id) {
		return 'mono' === id
			? _x('B&W', 'photo filter name: short for Black and white, shown under a small picture', 'daymark')
			: lookName(id);
	}

	// The class that shows a picture turned as its edit says.
	function turnedClass(ref) {
		const rotate = mediaEditOf(ref).rotate;
		return rotate ? ' daymark-turned--' + rotate : '';
	}

	// A HEIC/HEIF photo, including an image sequence (#481). Some browsers
	// report no type for one, so the extension counts too.
	function isHeicFile(file) {
		const type = (file && file.type) || '';
		return /^image\/hei[cf]/.test(type) || /\.hei[cf]s?$/i.test((file && file.name) || '');
	}

	// A file name's extension, lowercase, or '' when it has none.
	function fileExtension(file) {
		const match = /\.([a-z0-9-]+)$/i.exec((file && file.name) || '');
		return match ? match[1].toLowerCase() : '';
	}

	// The file formats Daymark knows by extension, with the kind of media
	// each holds and the name the composer gives it in a message. A .webm
	// file counts as sound: Daymark takes a WebM sound recording, not a
	// WebM video.
	const UPLOAD_FORMATS = {
		jpg: ['image', 'JPEG'],
		jpeg: ['image', 'JPEG'],
		jpe: ['image', 'JPEG'],
		png: ['image', 'PNG'],
		gif: ['image', 'GIF'],
		webp: ['image', 'WebP'],
		avif: ['image', 'AVIF'],
		heic: ['image', 'HEIC'],
		heif: ['image', 'HEIF'],
		mp4: ['video', 'MP4'],
		m4v: ['video', 'MP4'],
		mov: ['video', 'MOV'],
		qt: ['video', 'MOV'],
		mp3: ['audio', 'MP3'],
		m4a: ['audio', 'M4A'],
		m4b: ['audio', 'M4A'],
		wav: ['audio', 'WAV'],
		'x-wav': ['audio', 'WAV'],
		aac: ['audio', 'AAC'],
		ogg: ['audio', 'Ogg'],
		oga: ['audio', 'Ogg'],
		webm: ['audio', 'WebM'],
	};

	// What kind of media a file is ('image', 'video', 'audio', or 'other'):
	// the first part of its type, or its extension when the browser gives
	// no type (some do for an .m4a or a .heic file). A .webm file the
	// browser calls video may turn out to be sound; the site says so once
	// it has the file (see startComposerUpload()).
	function fileKind(file) {
		const major = ((file && file.type) || '').split('/')[0];
		if ('image' === major || 'video' === major || 'audio' === major) {
			return major;
		}
		const format = UPLOAD_FORMATS[fileExtension(file)];
		return format ? format[0] : 'other';
	}

	// The kind of media a stored file's MIME type says it is, or ''.
	function mimeKind(mime) {
		const major = String(mime || '').split('/')[0];
		return 'image' === major || 'video' === major || 'audio' === major ? major : '';
	}

	// The file name extensions this site takes (Daymark_Uploads::
	// accepted_extensions()), or null when the site didn't say. The site
	// still checks a file's content once it arrives.
	function uploadExtensions() {
		return Array.isArray(config.uploadExtensions) ? config.uploadExtensions.map(String) : null;
	}

	// Whether the site takes a file with this name. A file it would refuse
	// is refused when it's picked, so it never starts uploading.
	function acceptsFileName(file) {
		const accepted = uploadExtensions();
		if (!accepted) {
			return true;
		}
		const ext = fileExtension(file);
		return '' !== ext && accepted.includes(ext);
	}

	// Joins names into one list in the site's language: "a, b, and c", or
	// with type 'disjunction', "a, b, or c".
	function formatList(items, type) {
		if (items.length < 2) {
			return items.join('');
		}
		try {
			return new Intl.ListFormat(SITE_LANG, { style: 'long', type: type || 'conjunction' }).format(items);
		} catch (err) {
			return items.join(', ');
		}
	}

	// The format names this site takes for one kind of media, such as
	// ['MP3', 'M4A', 'WAV'], from the extensions it accepts.
	function acceptedFormatNames(kind) {
		const accepted = uploadExtensions() || Object.keys(UPLOAD_FORMATS);
		const names = [];
		Object.keys(UPLOAD_FORMATS).forEach((ext) => {
			const [formatKind, name] = UPLOAD_FORMATS[ext];
			if (formatKind === kind && accepted.includes(ext) && !names.includes(name)) {
				names.push(name);
			}
		});
		return names;
	}

	// Why the composer won't add these files: the formats the site takes
	// for their kind of media, or, for a mix of kinds (or a kind it
	// doesn't take at all), that it doesn't take them.
	function refusedFilesMessage(files) {
		const names = formatList(
			files.map((file) => file.name),
			'conjunction'
		);
		const kinds = Array.from(new Set(files.map(fileKind)));
		const formats = 1 === kinds.length ? acceptedFormatNames(kinds[0]) : [];
		const formatNames = formatList(formats, 'disjunction');
		if (formats.length && 'audio' === kinds[0]) {
			return sprintf(
				/* translators: 1: one or more file names, 2: a list of formats, such as "MP3, M4A, or WAV" */
				__("Couldn't add %1$s. This site takes audio in %2$s format.", 'daymark'),
				names,
				formatNames
			);
		}
		if (formats.length && 'video' === kinds[0]) {
			return sprintf(
				/* translators: 1: one or more file names, 2: a list of formats, such as "MP4 or MOV" */
				__("Couldn't add %1$s. This site takes video in %2$s format.", 'daymark'),
				names,
				formatNames
			);
		}
		if (formats.length && 'image' === kinds[0]) {
			return sprintf(
				/* translators: 1: one or more file names, 2: a list of formats, such as "JPEG, PNG, or GIF" */
				__("Couldn't add %1$s. This site takes photos in %2$s format.", 'daymark'),
				names,
				formatNames
			);
		}
		return sprintf(
			/* translators: %s: one or more file names */
			_n(
				"Couldn't add %s. This site doesn't take that kind of file.",
				"Couldn't add %s. This site doesn't take those kinds of files.",
				files.length,
				'daymark'
			),
			names
		);
	}

	// The file types the camera-first picker offers for a typed launcher
	// entry (Image, Video, Audio). A Note or a Check In has no such picker;
	// the composer's "Add" bar (CreateScreen.attachBarMarkup()) covers them.
	const ACCEPT_BY_TYPE = {
		image: 'image/*',
		video: 'video/*',
		audio: 'audio/*',
	};

	// What choosing a file (rather than taking one with the camera or the
	// microphone) offers. For sound it also names the extensions: Safari on
	// an iPhone treats accept="audio/*" like video (WebKit bug 242110), so
	// its Files picker greys out a Voice Memo unless .m4a is named.
	function libraryAccept(type) {
		if ('audio' !== type) {
			return ACCEPT_BY_TYPE[type] || '';
		}
		const accepted = uploadExtensions() || ['m4a', 'mp3', 'wav', 'aac', 'ogg', 'oga', 'webm'];
		const extensions = ['m4a', 'mp3', 'wav', 'aac', 'ogg', 'oga', 'webm'].filter((ext) => accepted.includes(ext));
		return [ACCEPT_BY_TYPE.audio].concat(extensions.map((ext) => '.' + ext)).join(',');
	}

	// What the "Add" bar's "Photo or video" button offers.
	const ATTACH_MEDIA_ACCEPT = 'image/*,video/*';

	// Camera-first: "assume I'm standing somewhere and want to publish," not
	// sitting at a desktop picking a file. For a typed launcher entry (image/
	// video/audio), the primary picker action opens the device's camera or
	// mic directly via the `capture` attribute — a secondary "Choose from
	// library" action clears it first, so an already-taken photo/clip stays
	// one tap away rather than disappearing. 'environment' (rear camera) is
	// ignored for audio capture direction but harmless — presence of the
	// attribute is what matters there.
	const CAPTURE_BY_TYPE = {
		image: 'environment',
		video: 'environment',
		audio: 'environment',
	};

	const CAPTURE_LABEL_BY_TYPE = {
		image: __('Take Photo', 'daymark'),
		video: __('Record Video', 'daymark'),
		audio: __('Record Audio', 'daymark'),
	};

	const CAPTURE_HINT_BY_TYPE = {
		image: __('Opens your camera', 'daymark'),
		video: __('Opens your camera', 'daymark'),
		audio: __('Opens your microphone', 'daymark'),
	};

	// A microphone, for recording sound.
	const MIC_GLYPH =
		'<path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"></path><path d="M19 10v2a7 7 0 0 1-14 0v-2"></path><line x1="12" y1="19" x2="12" y2="23"></line><line x1="8" y1="23" x2="16" y2="23"></line>';

	// The camera-first button's icon: a camera for a photo, a video camera
	// for a video, a microphone for sound.
	const CAPTURE_ICON_BY_TYPE = {
		image: '<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path><circle cx="12" cy="13" r="4"></circle>',
		video: TYPE_ICONS.video,
		audio: MIC_GLYPH,
	};

	// What the composer records sound as (RecorderSheet), best first: AAC
	// in MP4 plays in every browser and is what Safari records; Chrome and
	// Firefox record Opus in WebM. The plain types cover a browser that
	// records but doesn't say which codecs.
	const RECORDER_TYPES = ['audio/mp4;codecs=mp4a.40.2', 'audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'];

	// The longest recording, after which the recorder stops on its own.
	const RECORDING_MAX_MS = 60 * 60 * 1000;

	// The file name extension for a recording of this type, or ''.
	function recordingExtension(type) {
		const base = String(type || '')
			.split(';')[0]
			.trim()
			.toLowerCase();
		if ('audio/mp4' === base) {
			return 'm4a';
		}
		if ('audio/webm' === base) {
			return 'webm';
		}
		if ('audio/ogg' === base) {
			return 'ogg';
		}
		return '';
	}

	let recorderFormatFound = null;

	// The type the composer records sound as, or '' when it can't record:
	// no microphone access (a page not served over https), no
	// MediaRecorder, or no type this browser records that the site takes.
	function recorderFormat() {
		if (null !== recorderFormatFound) {
			return recorderFormatFound;
		}
		recorderFormatFound = '';
		if (
			!window.isSecureContext ||
			!navigator.mediaDevices ||
			'function' !== typeof navigator.mediaDevices.getUserMedia ||
			'function' !== typeof window.MediaRecorder ||
			'function' !== typeof window.MediaRecorder.isTypeSupported
		) {
			return recorderFormatFound;
		}
		const accepted = uploadExtensions();
		recorderFormatFound =
			RECORDER_TYPES.find((type) => {
				const ext = recordingExtension(type);
				if (!ext || (accepted && !accepted.includes(ext))) {
					return false;
				}
				try {
					return window.MediaRecorder.isTypeSupported(type);
				} catch (err) {
					return false;
				}
			}) || '';
		return recorderFormatFound;
	}

	// Whether the composer can record sound itself. When it can't, Record
	// Audio and the Add bar's Audio button open the file picker instead.
	function canRecordAudio() {
		return '' !== recorderFormat();
	}

	// A recording's length as 0:05, or 1:02:03 from an hour on.
	function formatRecordingTime(ms) {
		const total = Math.max(0, Math.floor(ms / 1000));
		const hours = Math.floor(total / 3600);
		const minutes = Math.floor((total % 3600) / 60);
		const seconds = String(total % 60).padStart(2, '0');
		return hours ? hours + ':' + String(minutes).padStart(2, '0') + ':' + seconds : minutes + ':' + seconds;
	}

	// A recording's file name, from when it was made: "Recording 2026-11-02
	// 143005.m4a".
	function recordingFileName(ext, date) {
		const pad = (value) => String(value).padStart(2, '0');
		const stamp =
			date.getFullYear() +
			'-' +
			pad(date.getMonth() + 1) +
			'-' +
			pad(date.getDate()) +
			' ' +
			pad(date.getHours()) +
			pad(date.getMinutes()) +
			pad(date.getSeconds());
		return (
			sprintf(
				/* translators: %s: the date and time a sound was recorded, such as 2026-11-02 143005 */
				_x('Recording %s', 'file name of a sound recorded in the app', 'daymark'),
				stamp
			) +
			'.' +
			ext
		);
	}

	function launcherIcon(glyph) {
		return `<svg class="daymark-launcher__icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${glyph}</svg>`;
	}

	/**
	 * The Mark type a list of media kinds ('image', 'video', 'audio', …)
	 * makes, the client-side mirror of the server's own detection: no media
	 * is a Note, one image an Image, several a Gallery, and different kinds
	 * together a Mixed Mark.
	 */
	function typeForMedia(kinds) {
		if (!kinds.length) {
			return 'note';
		}
		if (new Set(kinds).size > 1) {
			return 'mixed';
		}
		const kind = kinds[0];
		if ('image' === kind) {
			return kinds.length > 1 ? 'gallery' : 'image';
		}
		if ('video' === kind || 'audio' === kind) {
			return kind;
		}
		return 'mixed';
	}

	/**
	 * Detect the Mark type from selected files.
	 */
	function detectType(files) {
		return typeForMedia(files.map((entry) => entry.kind || fileKind(entry.file)));
	}

	// Manual gallery reordering (issue #250): moves an image entry one slot
	// up/down among the *other images* in the same list, ignoring any
	// non-image entries interleaved with them (a mixed-type Mark can carry
	// video/audio alongside a gallery's worth of images) — mutates the list
	// in place, since both state.files and state.editing.media are Object
	// references the composer already holds. Returns whether anything moved.
	function moveImageInList(list, id, direction) {
		const imageIndices = [];
		list.forEach((item, index) => {
			if (item.kind === 'image') {
				imageIndices.push(index);
			}
		});
		const currentPos = imageIndices.findIndex((index) => String(list[index].id) === String(id));
		const targetPos = currentPos + direction;
		if (currentPos === -1 || targetPos < 0 || targetPos >= imageIndices.length) {
			return false;
		}
		const i = imageIndices[currentPos];
		const j = imageIndices[targetPos];
		const swap = list[i];
		list[i] = list[j];
		list[j] = swap;
		return true;
	}

	function defaultTargetsFor(type) {
		const defaults = typeDefaults[type];
		return Array.isArray(defaults) ? defaults.slice() : [];
	}

	function defaultCategoriesFor(type) {
		const defaults = categoryDefaults[type];
		return Array.isArray(defaults) ? defaults.map(Number) : [];
	}

	function siteTargetsFor(type) {
		const defaults = siteTypeDefaults[type];
		return Array.isArray(defaults) ? defaults.slice() : [];
	}

	// Whether the destination and category lists are the Mark's real
	// choice, so every save sends them even when empty: an empty list then
	// means "none" rather than "use the defaults". A new Mark shows its
	// type's defaults from the start, but until you change one of them an
	// autosave sends no lists, so the site applies those same defaults
	// without remembering them as your choice. Publish and Save as draft
	// always send them (buildMarkPayload()'s `explicit`).
	function selectionIsSet() {
		return state.selectionLoaded || state.targetsTouched || state.categoriesTouched;
	}

	// Show the current type's default destinations and categories, for a
	// new Mark whose lists you haven't changed: when the composer opens,
	// and again whenever the type changes. A list you changed stays as you
	// left it. Returns true when it changed anything.
	function applyTypeDefaults() {
		const type = state.primaryType;
		if (state.selectionLoaded || state.defaultsAppliedFor === type) {
			return false;
		}
		if (!state.targetsTouched) {
			state.targets = defaultTargetsFor(type);
		}
		if (!state.categoriesTouched) {
			state.categories = defaultCategoriesFor(type);
		}
		state.defaultsAppliedFor = type;
		return true;
	}

	// The chosen destinations that can take this type. A destination you
	// turned on stays chosen when the type changes to one it can't take
	// (it's just not sent), so changing back brings it back.
	function supportedTargets(type) {
		return state.targets.filter((id) => {
			const connector = connectors.find((c) => c.id === id);
			return !connector || connectorSupportsType(connector, type);
		});
	}

	// The site remembers a Mark's destinations and categories as the
	// choice for its type (Daymark_Publisher::remember_destination_prefs()).
	// After a Publish or Save as Draft, keep this page's copy in step, so
	// the next Mark of that type starts from the same choice without a
	// reload. Not after an autosave: the "Starting from your last…" note
	// compares against the last Mark you finished, not this one.
	function rememberSelectionLocally(payload) {
		if (!payload || !payload.selectionSet || !payload.primaryType) {
			return;
		}
		typeDefaults[payload.primaryType] = payload.targets.slice();
		categoryDefaults[payload.primaryType] = payload.categories.map(Number);
	}

	function siteCategoriesFor(type) {
		const defaults = siteCategoryDefaults[type];
		return Array.isArray(defaults) ? defaults.map(Number) : [];
	}

	function sameIdSet(a, b) {
		const left = Array.from(new Set(a.map(String))).sort();
		const right = Array.from(new Set(b.map(String))).sort();
		return left.length === right.length && left.every((id, i) => id === right[i]);
	}

	// Bumped by resetComposer(), so an autosave response that arrives after
	// the composer has moved on to something else (a new Mark, a different
	// draft) can recognize it's stale and leave `state` alone instead of
	// clobbering whatever the composer is doing now.
	let composerGeneration = 0;

	// The controllable helpers whose toggle starts on for a new Mark: the
	// ones whose plugin shares every post unless told not to (ATmosphere).
	// A Mark that never recorded a choice starts here too, so publishing
	// without touching a toggle leaves each plugin where it would land.
	function defaultHelpers() {
		const helpers = Array.isArray(config.controllableHelpers) ? config.controllableHelpers : [];
		return helpers.filter((helper) => helper && helper.default).map((helper) => helper.id);
	}

	function resetComposer() {
		composerGeneration += 1;
		clearTimeout(autosaveState.timer);
		autosaveState.timer = null;
		autosaveState.pendingRetry = false;
		state.files.forEach((entry) => {
			if (entry.url) {
				URL.revokeObjectURL(entry.url);
			}
		});
		state.files = [];
		state.caption = '';
		state.title = '';
		state.titleStatus = 'idle';
		state.titleEdited = false;
		state.transcript = '';
		state.transcriptStatus = 'idle';
		state.transcriptEdited = false;
		state.tags = [];
		state.tagsEdited = false;
		state.tagsAutoSuggested = false;
		clearTimeout(quietTagsTimer);
		quietTagsTimer = null;
		state.capturedAt = null;
		state.publishLater = false;
		state.publishAt = '';
		state.location = null;
		state.locationRequested = false;
		state.placeName = '';
		state.placeNameStatus = 'idle';
		state.placeNameEdited = false;
		state.matchedPlaceLocation = null;
		cancelPlaceSearch();
		state.primaryType = 'note';
		state.pendingType = null;
		state.placeOffTypes = null;
		state.replyTo = null;
		state.targets = [];
		state.categories = [];
		state.aiAssistUsed = false;
		state.editing = null;
		state.resumed = false;
		state.selectionLoaded = false;
		state.defaultsAppliedFor = null;
		state.targetsTouched = false;
		state.categoriesTouched = false;
		state.helpers = defaultHelpers();
		state.offlineQueueId = null;
		state.composerNotice = '';
		state.removedMediaIds = [];
	}

	// Quietly capture "when this Mark was actually created" the moment a
	// fresh composing session begins — never for a resumed draft:
	// openDraft()/openPendingMark() both set state.editing BEFORE
	// navigate('#create') runs, so the guard below skips both, and
	// resetComposer() always clears state.editing first. Idempotent per
	// session. Called from CreateScreen.bindEvents() so it covers every path
	// into the composer for a new Mark (the launcher, a bookmarked or
	// refreshed #create URL, the PWA manifest's #create shortcut, an
	// empty-state "Start one" link) with one guard.
	//
	// A new Check In also asks for the device's location here; see
	// requestCheckinLocation().
	function maybeBeginQuietCapture() {
		if (state.editing) {
			return;
		}
		if (!state.capturedAt) {
			state.capturedAt = new Date().toISOString();
		}
		requestCheckinLocation();
	}

	// Ask once for the device's location, so the Place field can suggest
	// where you are. Only for a Check In (its place is the point of it),
	// and only when the site allows location capture (Settings -> Daymark ->
	// Data & privacy, sent as config.capture). No other kind of Mark
	// captures a location, and the server drops one sent for any other
	// type. Called for a new Check In from maybeBeginQuietCapture(), and
	// when the composer's Place switch turns a Mark into a Check In.
	//
	// No error and no retry prompt: denial, a timeout, or no geolocation
	// just leaves state.location unset, and the author types or searches
	// for the place instead.
	function requestCheckinLocation() {
		const locationAllowed = !!(config.capture && config.capture.location);
		if (
			'checkin' !== effectiveType() ||
			!locationAllowed ||
			state.locationRequested ||
			!('geolocation' in navigator)
		) {
			return;
		}
		state.locationRequested = true;
		const generation = composerGeneration;
		navigator.geolocation.getCurrentPosition(
			(position) => {
				// The composer has moved on to another Mark.
				if (generation !== composerGeneration) {
					return;
				}
				state.location = {
					lat: position.coords.latitude,
					lng: position.coords.longitude,
					accuracy: position.coords.accuracy,
				};
				maybeFetchPlaceName();
			},
			() => {
				// Denied, unsupported, or timed out — nothing to surface.
			},
			{ enableHighAccuracy: false, timeout: 5000 }
		);
	}

	// Reverse-geocode state.location into a short place name for the Check
	// In composer's Place field (issue #143). Shows "Detecting your
	// location…" in the field while it looks, but never blocks or errors
	// visibly: a failed lookup leaves the field blank for the author to type
	// by hand. Runs again when the Place switch is turned on after a
	// location was already captured in this session.
	function maybeFetchPlaceName() {
		if ('checkin' !== effectiveType() || state.placeNameEdited || 'idle' !== state.placeNameStatus || !state.location) {
			return;
		}
		const generation = composerGeneration;
		state.placeNameStatus = 'loading';
		CreateScreen.refreshPlaceField();
		const finish = (placeName) => {
			// The composer has moved on to another Mark.
			if (generation !== composerGeneration) {
				return;
			}
			state.placeNameStatus = 'done';
			if (placeName && !state.placeNameEdited) {
				state.placeName = placeName;
			}
			CreateScreen.refreshPlaceField();
		};
		apiGet(
			'location/reverse-geocode?lat=' +
				encodeURIComponent(state.location.lat) +
				'&lng=' +
				encodeURIComponent(state.location.lng)
		)
			.then((result) => finish(result && result.place_name ? result.place_name : ''))
			.catch(() => finish(''));
	}

	// Where a save puts the Check In: the place typed in the Place field
	// when its name matched a place the search found, else state.location
	// (the phone's spot, a place picked from the list, or a reopened
	// draft's saved spot).
	function checkinLocation() {
		return state.matchedPlaceLocation || state.location;
	}

	// The Place field's search-as-you-type (see bindPlaceFieldEvents()):
	// the search waiting out the typing pause (`pending`, run by `timer`),
	// the one running, and a count that makes an answer stale once a newer
	// search starts, a place is picked, or the composer moves on.
	const PLACE_SEARCH_DEBOUNCE_MS = 400;
	// How long Publish waits for a search still running before it saves
	// with what it has (see settlePlaceSearch()).
	const PLACE_SEARCH_PUBLISH_WAIT_MS = 2500;
	const placeSearch = { timer: null, pending: null, running: null, seq: 0 };

	// Searches for places named like `query`, nearest the composer's spot
	// first, and lists them under the Place field. Debounced and
	// length-gated by the caller (never a fetch per keystroke) to stay well
	// inside Nominatim's usage policy, the same posture the reverse lookup
	// takes. Resolves once the answer is shown.
	function runPlaceSearch(query) {
		clearTimeout(placeSearch.timer);
		placeSearch.timer = null;
		placeSearch.pending = null;
		const seq = ++placeSearch.seq;
		if (query.length < 3) {
			CreateScreen.hidePlaceSuggestions();
			return Promise.resolve();
		}
		const near = state.location
			? '&lat=' + encodeURIComponent(state.location.lat) + '&lng=' + encodeURIComponent(state.location.lng)
			: '';
		const running = apiGet('location/search?q=' + encodeURIComponent(query) + near)
			.then((result) => {
				if (seq !== placeSearch.seq) {
					return;
				}
				const results = Array.isArray(result && result.results) ? result.results : [];
				CreateScreen.renderPlaceSuggestions(results);
				matchTypedPlace(query, results);
			})
			.catch(() => {
				if (seq === placeSearch.seq) {
					CreateScreen.hidePlaceSuggestions();
				}
			})
			.finally(() => {
				if (placeSearch.running === running) {
					placeSearch.running = null;
				}
			});
		placeSearch.running = running;
		return running;
	}

	// Search for `query` once typing pauses.
	function schedulePlaceSearch(query) {
		clearTimeout(placeSearch.timer);
		placeSearch.pending = () => runPlaceSearch(query);
		placeSearch.timer = setTimeout(placeSearch.pending, PLACE_SEARCH_DEBOUNCE_MS);
	}

	// Drops a waiting search and makes a running one's answer stale.
	function cancelPlaceSearch() {
		clearTimeout(placeSearch.timer);
		placeSearch.timer = null;
		placeSearch.pending = null;
		placeSearch.running = null;
		placeSearch.seq += 1;
	}

	// Before Publish or Save as draft sends: run a search still waiting
	// out the typing pause, and wait for one still running (at most
	// PLACE_SEARCH_PUBLISH_WAIT_MS), so a place typed just before the tap
	// can still match. Never fails: a slow or failed search saves with the
	// phone's spot, as before.
	async function settlePlaceSearch() {
		if (placeSearch.pending) {
			placeSearch.pending();
		}
		if (placeSearch.running) {
			await Promise.race([
				placeSearch.running,
				new Promise((resolve) => setTimeout(resolve, PLACE_SEARCH_PUBLISH_WAIT_MS)),
			]);
		}
	}

	// A place name as the match compares it: no accents, case, or extra
	// spaces.
	function placeNameKey(name) {
		return String(name || '')
			.normalize('NFKD')
			.replace(/[\u0300-\u036f]/g, '')
			.toLowerCase()
			.replace(/\s+/g, ' ')
			.trim();
	}

	// A Place typed rather than picked, whose name matches a place the
	// search found for it, puts the Check In at that place instead of the
	// phone's exact spot: a neighborhood or city you name is where the map
	// points. With several places of that name, the one nearest the phone.
	// Only for the words in the field now: typing again drops the match
	// (see bindPlaceFieldEvents()), and a place picked from the list wins.
	function matchTypedPlace(query, results) {
		const key = placeNameKey(query);
		if (!key || key !== placeNameKey(state.placeName)) {
			return;
		}
		const matches = results.filter(
			(result) =>
				placeNameKey(result.place_name) === key && Number.isFinite(result.lat) && Number.isFinite(result.lng)
		);
		if (!matches.length) {
			return;
		}
		const from = state.location;
		// Near enough for picking the closer of a few places: degrees of
		// longitude shrink toward the poles.
		const distance = (place) =>
			from
				? Math.hypot(place.lat - from.lat, (place.lng - from.lng) * Math.cos((from.lat * Math.PI) / 180))
				: 0;
		const nearest = matches.reduce((best, place) => (distance(place) < distance(best) ? place : best));
		state.matchedPlaceLocation = { lat: nearest.lat, lng: nearest.lng };
		if (!composerPublishing) {
			scheduleAutosave();
		}
	}

	// Whether the composer holds anything worth keeping as a draft: text, a
	// file, a Check In's place the author typed or picked (a place filled in
	// by the location lookup alone doesn't count, and neither does one kept
	// after the Place switch was turned off), or a Mark already saved or
	// queued for this session (a draft you opened, or a new Mark autosave
	// has already saved).
	function composerHasWork() {
		return !!(
			state.caption.trim() ||
			state.files.length ||
			hasTypedPlace() ||
			state.editing ||
			state.offlineQueueId
		);
	}

	// A place the author typed or picked for a Check In. The Place field
	// keeps its text while Place is off, but it's only part of the Mark
	// while the Mark is a Check In.
	function hasTypedPlace() {
		return 'checkin' === effectiveType() && state.placeNameEdited && !!state.placeName.trim();
	}

	// A Mark that was saved or queued, with everything taken out of it
	// since (the text cleared, every file removed). The site won't keep an
	// empty Mark, so there's nothing to save: autosave waits, and leaving
	// removes a new Mark's draft or leaves a reopened draft as it last
	// saved (see discardEmptiedComposer()).
	function composerEmptied() {
		return !!(state.editing || state.offlineQueueId) && !hasComposerContent();
	}

	// Records a file taken off the Mark (the × on a photo, or a file the
	// site refused), so every later save of this composer asks the site to
	// remove it (media_remove), and the Mark's type follows its media again
	// (see effectiveType()). No-op for a file the site never had.
	function noteMediaRemoved(id) {
		const attachmentId = Number(id);
		if (attachmentId > 0 && !state.removedMediaIds.includes(attachmentId)) {
			state.removedMediaIds.push(attachmentId);
		}
		if (state.editing) {
			state.editing.mediaRemoved = true;
		}
	}

	// Abandon the composer's in-progress work (leaving the composer,
	// starting a new Mark, or opening a different draft) without losing
	// it. The payload is built synchronously from the current `state`
	// before this returns, so the save captures the final state even
	// though resetComposer() wipes it immediately after; see runAutosave()'s
	// composerGeneration check for why a slow autosave response can never
	// corrupt whatever the composer does next.
	//
	// With a file still uploading, a plain save would keep the draft
	// without it (and nothing would attach it later), so the draft goes to
	// the offline queue instead, the way Publish does: the queue waits for
	// the upload and then saves the draft with the file.
	//
	// Returns a promise that never rejects, resolving to null when there
	// was nothing to keep, or to { id, queueId, queued, uploading, error }:
	// the Mark on the site (if one exists yet), the local queue record (if
	// the draft is waiting there), whether it waits for the connection, and
	// any error. leaveComposer() uses it to report the draft and to find
	// what Discard should remove.
	function abandonComposer() {
		// Publish is already sending this Mark (see composerPublishing):
		// don't save a second copy.
		if (composerPublishing || !composerHasWork()) {
			resetComposer();
			return Promise.resolve(null);
		}
		if (composerEmptied()) {
			return discardEmptiedComposer();
		}
		clearTimeout(autosaveState.timer);
		autosaveState.timer = null;
		const generation = composerGeneration;
		const payload = buildMarkPayload('draft', { autosave: true });
		const editingId = state.editing ? state.editing.id : null;
		const queueId = state.offlineQueueId;
		const uploading = state.files.some((entry) => !entry.uploadedId);
		resetComposer();
		return (async () => {
			// An autosave already running may be creating this draft, or
			// queuing it; use what it made rather than make a second.
			await waitForPendingAutosave();
			const last = autosaveState.lastResult;
			const own = last && last.generation === generation ? last : null;
			const targetId = editingId || (own && own.id) || null;
			const existingQueueId = queueId || (own && own.queueId) || null;
			const path = targetId ? 'marks/' + targetId : 'marks';
			if (uploading) {
				try {
					const pendingId = await publishInBackground(path, targetId, payload, existingQueueId);
					return { id: targetId, queueId: pendingId, queued: !navigator.onLine, uploading: true };
				} catch (err) {
					// No IndexedDB to queue in: wait for the upload and save
					// directly instead.
					const response = await sendMarkPayload(path, payload, { waitForUploads: true });
					forgetUploads(payload);
					onMarkSaved(response);
					// Null when the site refused its only file and nothing
					// else was left to save (see sendMarkPayload()).
					return { id: (response && Number(response.id)) || targetId, queueId: null };
				}
			}
			try {
				const result = await submitOrQueue(path, targetId, payload, existingQueueId);
				if (result.queued) {
					return { id: targetId, queueId: result.id, queued: true };
				}
				onMarkSaved(result.response);
				return { id: Number(result.response.id) || targetId, queueId: null };
			} catch (err) {
				// The site refused it (not the connection): keep it on this
				// device, flagged, so nothing is lost and it can be retried
				// from the Pending list.
				try {
					const id = await queueOrUpdatePending(existingQueueId, targetId, payload, 'error');
					await markPendingError(id, err.message);
					return { id: targetId, queueId: id, error: err };
				} catch (err2) {
					return { id: targetId, queueId: null, error: err };
				}
			}
		})()
			.catch((err) => ({ id: null, queueId: null, error: err }))
			.then((result) => {
				refreshPendingSection();
				return result;
			});
	}

	// The emptied case of abandonComposer() (see composerEmptied()). A new
	// Mark's draft is removed — the one an autosave made, or its queue
	// record — since all that was in it was taken out again. A draft or
	// queued Mark you reopened stays as it last saved. Resolves to
	// { emptied: true, kept } or { emptied: true, discarded }.
	function discardEmptiedComposer() {
		clearTimeout(autosaveState.timer);
		autosaveState.timer = null;
		const generation = composerGeneration;
		const fresh = !state.resumed;
		const editingId = state.editing ? state.editing.id : null;
		const queueId = state.offlineQueueId;
		resetComposer();
		if (!fresh) {
			return Promise.resolve({ emptied: true, kept: true });
		}
		return (async () => {
			// An autosave still running may be making this draft.
			await waitForPendingAutosave();
			const last = autosaveState.lastResult;
			const own = last && last.generation === generation ? last : null;
			const discarded = await discardSavedDraft({
				id: editingId || (own && own.id) || null,
				queueId: queueId || (own && own.queueId) || null,
			});
			return { emptied: true, discarded };
		})()
			.catch(() => ({ emptied: true, discarded: false }))
			.then((result) => {
				refreshPendingSection();
				HomeScreen.refreshDraftsRow();
				MeScreen.refreshDrafts();
				return result;
			});
	}

	// Set while Publish or Save as draft is running, so leaving the
	// composer during it (Back, before the queue write finishes) doesn't
	// also save the Mark as a draft: Publish finishes what you tapped.
	let composerPublishing = false;
	let leaveCounter = 0;

	// Leaving the composer any way but Publish (Back, the Timeline link, a
	// bottom-nav tab): keep what was written as a draft and say so in the
	// message bar. A new Mark gets Discard; a draft you opened stays a
	// draft whatever you do here (delete it from its ⋯ menu instead).
	// Called by showScreen() before the next screen renders.
	function leaveComposer() {
		if (composerPublishing) {
			return;
		}
		if (!composerHasWork()) {
			resetComposer();
			return;
		}
		const fresh = !state.resumed;
		// A Mark set to go out later stays scheduled (the site never takes
		// one off its schedule for a background save), so say that instead
		// of "Drafts". A new time only counts once Schedule is tapped.
		const scheduled = !!(state.editing && state.editing.scheduled);
		const uploading = state.files.some((entry) => !entry.uploadedId);
		const wasOnline = navigator.onLine;
		leaveCounter += 1;
		const key = 'leave-' + leaveCounter;
		// Everything was taken out of a saved Mark (see composerEmptied()).
		// A new Mark's draft goes quietly; a draft you reopened keeps what it
		// last saved, and the message says so.
		if (composerEmptied()) {
			const emptied = abandonComposer();
			if (!fresh) {
				showMessage({
					key,
					text: __("A draft can't be empty, so it keeps what was last saved.", 'daymark'),
				});
				return;
			}
			emptied.then((result) => {
				if (result && false === result.discarded) {
					showMessage({
						key,
						text: __("Couldn't discard the draft. You'll find it in Drafts.", 'daymark'),
						error: true,
					});
				}
			});
			return;
		}
		let discarded = false;
		const saving = abandonComposer();

		const offlineText = scheduled
			? __("Saved on this device. It's still scheduled.", 'daymark')
			: __("Saved on this device. It moves to Drafts when you're back online.", 'daymark');
		let text = scheduled ? __("Saved. It's still scheduled.", 'daymark') : __('Saved to Drafts.', 'daymark');
		if (!wasOnline) {
			text = offlineText;
		} else if (uploading && !scheduled) {
			text = __('Saved. It moves to Drafts when the upload finishes.', 'daymark');
		}
		const discard = fresh
			? {
					label: __('Discard', 'daymark'),
					run: () => {
						discarded = true;
						discardLeftDraft(saving);
					},
			  }
			: null;
		showMessage({ key, text, action: discard });

		saving.then((result) => {
			if (!result || discarded) {
				return;
			}
			if (result.error) {
				// Always shown, even over a newer message: the draft needs
				// looking at.
				showMessage(
					result.queueId
						? {
								key,
								text: __("Couldn't save the draft. It's kept on this device.", 'daymark'),
								action: { label: __('Review', 'daymark'), run: () => openPendingMark(result.queueId) },
								error: true,
						  }
						: { key, text: __("Couldn't save the draft.", 'daymark'), error: true }
				);
				return;
			}
			if (result.queued && wasOnline && isMessageShowing(key)) {
				// The connection dropped while saving.
				showMessage({ key, text: offlineText, action: discard });
			}
		});
	}

	// Discard on the "Saved to Drafts" message: says so at once, then
	// removes the draft once the save that made it has settled.
	function discardLeftDraft(saving) {
		const key = 'discard-' + leaveCounter;
		showMessage({ key, text: __('Draft discarded.', 'daymark') });
		saving
			.then((result) => discardSavedDraft(result))
			.then((ok) => {
				if (!ok) {
					showMessage({
						key,
						text: __("Couldn't discard the draft. You'll find it in Drafts.", 'daymark'),
						error: true,
					});
				}
				refreshPendingSection();
				HomeScreen.refreshDraftsRow();
				MeScreen.refreshDrafts();
			});
	}

	// Removes a draft that leaving the composer saved: its local queue
	// record and uploads, and the Mark on the site if one was made (by an
	// autosave, the save on leaving, or the queue sending it since). A sync
	// still running for the record throws away what it makes; see
	// discardedPendingIds. Resolves false when the site wouldn't remove it.
	async function discardSavedDraft(result) {
		if (!result) {
			return true;
		}
		const markIds = new Set();
		if (result.id) {
			markIds.add(Number(result.id));
		}
		if (result.queueId) {
			discardedPendingIds.add(result.queueId);
			try {
				const record = await getPendingMark(result.queueId);
				if (record) {
					if (record.targetId) {
						markIds.add(Number(record.targetId));
					}
					((record.payload && record.payload.newFiles) || []).forEach((file) => {
						if (file.key) {
							cancelUpload(file.key).catch(() => {});
						}
					});
					await deletePendingMark(result.queueId);
				}
			} catch (err) {
				// Nothing stored on this device to remove.
			}
			if (syncedPendingMarkIds.has(result.queueId)) {
				markIds.add(syncedPendingMarkIds.get(result.queueId));
			}
		}
		let ok = true;
		for (const id of markIds) {
			try {
				await apiDelete('marks/' + id);
			} catch (err) {
				if (404 !== err.status) {
					ok = false;
				}
			}
		}
		return ok;
	}

	// After Publish or Save as draft: close the composer and go back to
	// the screen it was opened from (usually the Timeline) by stepping
	// back through history as far as it took to get here, so Back from
	// there leaves the app as it did before you wrote anything. When the
	// composer was opened some other way (a share, an admin bar link, a
	// reload), its history entry is replaced by the last bottom-nav screen
	// you used, or the Timeline. `startAtTop` opens the Timeline at the
	// top, where the new Mark is.
	function leaveComposerAfterPublish(startAtTop) {
		if (!COMPOSER_SCREENS.includes(currentScreen)) {
			composerOrigin = null;
			return; // Already left while it was queuing.
		}
		const origin = composerOrigin;
		const dest = origin ? origin.hash : lastMainScreen || '#home';
		if (startAtTop && '#home' === dest) {
			homeStartAtTop = true;
		}
		if (returnToOrigin(origin, dest, () => COMPOSER_SCREENS.includes(currentScreen))) {
			return;
		}
		stampHistoryEntry(historyPosition, dest);
		showScreen(dest);
	}

	// Step back through history to `origin` ({ hash, position }, the
	// history entry a screen was opened from), as the browser's Back would,
	// so Back from there doesn't return to the screen being closed. Returns
	// false when that's not possible (no origin, not behind us, or too far
	// back), so the caller goes to `dest` directly. `stillHere()` says
	// whether the screen being closed is still showing: if the browser
	// didn't go back within a second, and no screen changed at all (so a
	// screen opened again within that second isn't closed), it goes to
	// `dest` directly.
	function returnToOrigin(origin, dest, stillHere) {
		const steps = origin ? origin.position - historyPosition : 0;
		if (!origin || steps >= 0 || steps < -20) {
			return false;
		}
		const shown = screensShown;
		window.history.go(steps);
		setTimeout(() => {
			if (screensShown === shown && stillHere()) {
				navigate(dest);
			}
		}, 1000);
		return true;
	}

	// Before loading a different Mark into the composer: keep what's there.
	// On a composer screen this says so ("Saved to Drafts"); anywhere else
	// the composer is already empty.
	function setAsideComposer() {
		if (COMPOSER_SCREENS.includes(currentScreen)) {
			leaveComposer();
		} else {
			abandonComposer();
		}
	}

	// --- Autosave ---
	//
	// "Autosave everything. Nothing gets lost." The composer periodically
	// (and on every meaningful edit) saves in-progress work to a real
	// server-side draft, reusing the exact same create/update Mark REST
	// endpoints and publisher logic as an explicit "Save as Draft" tap —
	// autosave only ever sends status=draft, and only differs by the
	// `autosave=1` flag that routes it to its own, more generous rate-limit
	// bucket (Daymark_Rate_Limiter::ACTION_AUTOSAVE) so background autosave
	// activity can never exhaust the budget for the user's own deliberate
	// Publish/Save as Draft tap. This protects against a closed tab, a
	// backgrounded/reclaimed app, or an accidental navigation whenever
	// there's connectivity; when there isn't, submitOrQueue() below falls
	// back to the offline queue instead.
	const AUTOSAVE_DEBOUNCE_MS = 2500;

	const autosaveState = {
		timer: null,
		saving: false,
		pendingRetry: false,
		// The in-progress runAutosave() call's own completion promise —
		// waitForPendingAutosave() below awaits this so Publish/Save as
		// Draft can never race an autosave upload for the same file. Set
		// the instant `saving` flips true, resolved in runAutosave()'s
		// `finally`, so there's never a window where `saving` is true but
		// this is stale or missing.
		inFlight: null,
		// { generation, id, queueId } of the most recent save, even one
		// that finished after the composer moved on.
		lastResult: null,
	};

	function setAutosaveStatus(kind) {
		const el = root.querySelector('[data-autosave-status]');
		if (!el) {
			return;
		}
		if (kind === 'saving') {
			el.textContent = __('Saving…', 'daymark');
		} else if (kind === 'saved') {
			el.textContent = __('Saved', 'daymark');
		} else if (kind === 'offline') {
			el.textContent = __('Saved offline — will sync automatically', 'daymark');
		} else if (kind === 'error') {
			el.textContent = __('Not saved yet — will retry', 'daymark');
		} else {
			el.textContent = '';
		}
	}

	// --- Offline queue (issue #121: "Creating while offline. Publish
	// later. Users shouldn't care.") ---
	//
	// Scope: this covers a composer session that's already open when
	// connectivity drops (or never had it) — the realistic "in a dead zone
	// mid-caption" case. It does NOT cover a cold load of /daymark itself
	// with zero connectivity: the service worker's scope is deliberately
	// restricted to the plugin assets directory (see daymark-sw.js) so it
	// can never cache the app-shell HTML or its per-request CSP nonce —
	// widening that is a separate, security-sensitive decision, tracked
	// on its own in issue #121, not assumed here.
	//
	// A Mark composed or edited offline is stored whole (including picked
	// media, as real Blobs — IndexedDB natively supports this) in IndexedDB
	// as a "pending" record, keyed by a local auto-incrementing id. It is
	// replayed through the exact same REST endpoints a live Publish/Save as
	// Draft/autosave already uses the moment connectivity returns, so the
	// server never sees a different code path for offline-originated work.
	// >>> offline-db (tests/e2e/offline-queue-scope.spec.js extracts this
	// region up to the matching "<<<" marker and runs it in a real browser,
	// so keep it self-contained: it may use only `config`, `document`, and
	// what is defined inside it.)
	//
	// One database per user per site. IndexedDB is shared by everyone who
	// uses the same browser origin, and this database holds two kinds of
	// personal data: unsent Marks (drafts, captions, picked media, captured
	// location) and cached bookmark content. Under one shared database, a
	// second person logging in on the same browser had the first person's
	// queued Marks replayed into *their* account at boot, and could browse
	// the first person's cached bookmarks offline. So the database name
	// carries the WordPress user ID and a short hash of the site's REST
	// address (a subdirectory multisite shares one origin across sites), and
	// logging out deliberately keeps it: unsent work is never thrown away,
	// it simply stays with its owner until they come back.
	const OFFLINE_DB_PREFIX = 'daymark-offline';
	// The single, shared database this used to be. It is claimed once, by the
	// first person to open the app after the update; see
	// claimLegacyOfflineDB().
	const LEGACY_OFFLINE_DB_NAME = 'daymark-offline';
	// v2 adds BOOKMARK_STORE (see "Bookmarks" below) — the existing
	// OFFLINE_STORE is untouched, so onupgradeneeded's own existence check
	// (unchanged) still leaves an existing 'pending' store alone on
	// upgrade; only the new store is created. v3 adds UPLOAD_STORE (see
	// "Resumable uploads" below) the same way.
	const OFFLINE_DB_VERSION = 3;
	const OFFLINE_STORE = 'pending';
	const BOOKMARK_STORE = 'bookmarks';
	const UPLOAD_STORE = 'uploads';

	// A short, stable, non-cryptographic hash (FNV-1a) — only ever used to
	// tell two sites on one origin apart in a database name.
	function shortHash(text) {
		let hash = 0x811c9dc5;
		for (let i = 0; i < text.length; i++) {
			hash ^= text.charCodeAt(i);
			hash = Math.imul(hash, 0x01000193) >>> 0;
		}
		return hash.toString(16).padStart(8, '0');
	}

	// The current user's own database name, or '' when there is no signed-in
	// user to scope to — in which case nothing is opened at all rather than
	// falling back to a shared one.
	function offlineDbName() {
		const userId = config.currentUser ? Number(config.currentUser.id) : 0;
		if (!userId) {
			return '';
		}
		return OFFLINE_DB_PREFIX + '-u' + userId + '-' + shortHash(String(config.restUrl || ''));
	}

	function openScopedOfflineDB() {
		return new Promise((resolve, reject) => {
			const name = offlineDbName();
			if (!('indexedDB' in window) || !name) {
				reject(new Error('Offline storage unavailable'));
				return;
			}
			const request = indexedDB.open(name, OFFLINE_DB_VERSION);
			request.onupgradeneeded = () => {
				const db = request.result;
				if (!db.objectStoreNames.contains(OFFLINE_STORE)) {
					db.createObjectStore(OFFLINE_STORE, { keyPath: 'id', autoIncrement: true });
				}
				if (!db.objectStoreNames.contains(BOOKMARK_STORE)) {
					// Keyed by the real Mark/subscription-post ID (not
					// auto-incrementing, unlike OFFLINE_STORE) — a bookmark's
					// cached content has exactly one natural identity, and
					// keying on it directly is what makes put()-to-update and
					// delete()-on-unbookmark idempotent.
					db.createObjectStore(BOOKMARK_STORE, { keyPath: 'id' });
				}
				if (!db.objectStoreNames.contains(UPLOAD_STORE)) {
					// One small record per file upload, keyed by the file's
					// upload key — kept apart from OFFLINE_STORE so saving
					// progress after every part never rewrites a pending
					// Mark's (possibly very large) file Blobs.
					db.createObjectStore(UPLOAD_STORE, { keyPath: 'key' });
				}
			};
			request.onsuccess = () => resolve(request.result);
			request.onerror = () => reject(request.error);
		});
	}

	// Opens the pre-scoping shared database only if it already exists.
	// indexedDB.open() on a missing name would create an empty one, so the
	// versionchange transaction is aborted the moment it reports a brand-new
	// database (oldVersion 0), which leaves nothing behind.
	function openLegacyOfflineDBIfPresent() {
		return new Promise((resolve) => {
			const request = indexedDB.open(LEGACY_OFFLINE_DB_NAME);
			request.onupgradeneeded = (event) => {
				if (event.oldVersion === 0) {
					request.transaction.abort();
				}
			};
			request.onsuccess = () => resolve(request.result);
			request.onerror = () => resolve(null);
			request.onblocked = () => resolve(null);
		});
	}

	function deleteIndexedDB(name) {
		return new Promise((resolve) => {
			const request = indexedDB.deleteDatabase(name);
			request.onsuccess = () => resolve(true);
			request.onerror = () => resolve(false);
			// Another tab still holds a connection; the deletion completes when
			// it lets go. Nothing here should wait on that.
			request.onblocked = () => resolve(false);
		});
	}

	async function copyLegacyPendingMarks() {
		const legacy = await openLegacyOfflineDBIfPresent();
		if (!legacy) {
			return;
		}
		try {
			let records = [];
			if (legacy.objectStoreNames.contains(OFFLINE_STORE)) {
				records = await idbRequest(legacy.transaction(OFFLINE_STORE, 'readonly').objectStore(OFFLINE_STORE).getAll());
			}
			if (records.length) {
				const db = await openScopedOfflineDB();
				try {
					const tx = db.transaction(OFFLINE_STORE, 'readwrite');
					const store = tx.objectStore(OFFLINE_STORE);
					records.forEach((record) => {
						const copy = Object.assign({}, record);
						// A fresh local id in the new database. And nothing is
						// uploading any more: that request died with the page.
						delete copy.id;
						if (copy.status === 'uploading') {
							copy.status = 'queued';
						}
						store.add(copy);
					});
					await new Promise((resolve, reject) => {
						tx.oncomplete = resolve;
						tx.onerror = () => reject(tx.error);
						tx.onabort = () => reject(tx.error);
					});
				} finally {
					db.close();
				}
				// Emptied before deleting, so if the delete is blocked by
				// another open tab a later run finds nothing left to copy
				// and never duplicates a Mark.
				await idbRequest(legacy.transaction(OFFLINE_STORE, 'readwrite').objectStore(OFFLINE_STORE).clear());
			}
		} finally {
			legacy.close();
		}
		await deleteIndexedDB(LEGACY_OFFLINE_DB_NAME);
	}

	// Once per page load: hand whatever the old shared database still holds
	// to whoever opens the app first after the update. On a one-person site
	// that is the right person; on a shared browser it can be the wrong one,
	// but only once, and only for work already queued at upgrade time. Cached
	// bookmarks are not carried over: they are re-fetched for the right user
	// by syncBookmarkCache() on the next online boot, and copying one
	// person's into another's would reproduce the leak. Never throws and
	// never blocks opening the user's own database; a failed migration just
	// leaves the old database for the next attempt. A Web Lock (where the
	// browser has them) keeps two tabs opened together from both copying.
	let legacyClaim = null;
	function claimLegacyOfflineDB() {
		if (!legacyClaim) {
			legacyClaim = (async () => {
				if (!('indexedDB' in window) || !offlineDbName()) {
					return;
				}
				try {
					if (navigator.locks && typeof navigator.locks.request === 'function') {
						await navigator.locks.request('daymark-offline-legacy-claim', copyLegacyPendingMarks);
					} else {
						await copyLegacyPendingMarks();
					}
				} catch (err) {
					// Leave the old database in place for the next attempt.
				}
			})();
		}
		return legacyClaim;
	}

	function openOfflineDB() {
		return claimLegacyOfflineDB().then(openScopedOfflineDB);
	}

	function idbRequest(request) {
		return new Promise((resolve, reject) => {
			request.onsuccess = () => resolve(request.result);
			request.onerror = () => reject(request.error);
		});
	}

	// `status` distinguishes *why* a record is still local-only, so the
	// Pending section (renderPendingItem()) can show something accurate
	// instead of always saying "Offline": 'uploading' (a real request is
	// running right now — the default the moment Publish is tapped, if
	// there's connectivity at all), 'queued' (no connectivity, waiting for
	// the 'online' event), or 'error' (a real, non-connectivity failure —
	// needs the user to look at it). Defaults to 'queued' so every existing
	// caller (submitOrQueue()'s offline fallback) keeps its exact current
	// meaning without having to pass it explicitly.
	async function queuePendingMark(targetId, payload, status = 'queued') {
		const db = await openOfflineDB();
		const store = db.transaction(OFFLINE_STORE, 'readwrite').objectStore(OFFLINE_STORE);
		const now = Date.now();
		return idbRequest(store.add({ targetId, payload, status, createdAt: now, updatedAt: now }));
	}

	async function updatePendingMark(id, targetId, payload, status = 'queued') {
		const db = await openOfflineDB();
		const store = db.transaction(OFFLINE_STORE, 'readwrite').objectStore(OFFLINE_STORE);
		const existing = await idbRequest(store.get(id));
		const record = existing || { id, createdAt: Date.now() };
		record.targetId = targetId;
		record.payload = payload;
		record.status = status;
		if (status !== 'error') {
			delete record.errorMessage;
		}
		record.updatedAt = Date.now();
		await idbRequest(store.put(record));
		return id;
	}

	// Creates a new pending record, or overwrites the one this composer
	// session already queued — never both, so editing further while still
	// offline never piles up duplicate copies of the same in-progress Mark.
	async function queueOrUpdatePending(existingId, targetId, payload, status = 'queued') {
		if (existingId) {
			return updatePendingMark(existingId, targetId, payload, status);
		}
		return queuePendingMark(targetId, payload, status);
	}

	async function deletePendingMark(id) {
		const db = await openOfflineDB();
		const store = db.transaction(OFFLINE_STORE, 'readwrite').objectStore(OFFLINE_STORE);
		return idbRequest(store.delete(id));
	}

	// Flags a pending record as failed for a real (non-connectivity) reason
	// — renderPendingItem() surfaces this as "Couldn't publish" (or
	// "Couldn't save draft" for a draft, see pendingErrorLabel()) rather
	// than silently leaving it looking identical to a plain offline-queued
	// item.
	async function markPendingError(id, message) {
		const db = await openOfflineDB();
		const store = db.transaction(OFFLINE_STORE, 'readwrite').objectStore(OFFLINE_STORE);
		const existing = await idbRequest(store.get(id));
		if (!existing) {
			return;
		}
		existing.status = 'error';
		existing.errorMessage = message;
		existing.updatedAt = Date.now();
		await idbRequest(store.put(existing));
	}

	async function getPendingMark(id) {
		const db = await openOfflineDB();
		const store = db.transaction(OFFLINE_STORE, 'readonly').objectStore(OFFLINE_STORE);
		return idbRequest(store.get(Number(id)));
	}

	async function getAllPendingMarks() {
		const db = await openOfflineDB();
		const store = db.transaction(OFFLINE_STORE, 'readonly').objectStore(OFFLINE_STORE);
		const all = await idbRequest(store.getAll());
		return Array.isArray(all) ? all : [];
	}

	// --- Bookmarks: cached full content for offline viewing ---
	//
	// A bookmarked Mark or subscription post's full content is cached in
	// BOOKMARK_STORE (see openOfflineDB() above) so Explore's Bookmarks
	// section (a Search view filtered to `bookmarked=1`) still has
	// something to show with no connectivity — the same
	// content-fetch endpoints the full-screen post view uses (GET
	// /marks/{id}/content, GET /subscription-posts/{id}), just
	// persisted locally instead of fetched fresh every time. Every image
	// the cached content markup references is cached alongside it, as a
	// Blob (see cacheContentImages()) — the markup alone still pointed at
	// live, offline-broken image URLs otherwise (issue #236). Every
	// function here is best-effort: a failed cache write or read never
	// blocks the bookmark action itself (the server-side bookmark already
	// succeeded/failed independently) — it just means this device won't
	// have that one item (or, for a single failed image, just that one
	// image) available offline until the next successful cache attempt
	// (a retry on toggling it again, or syncBookmarkCache() on the next
	// app boot).
	async function putCachedBookmark(record) {
		const db = await openOfflineDB();
		const store = db.transaction(BOOKMARK_STORE, 'readwrite').objectStore(BOOKMARK_STORE);
		return idbRequest(store.put(record));
	}

	async function getCachedBookmark(id) {
		try {
			const db = await openOfflineDB();
			const store = db.transaction(BOOKMARK_STORE, 'readonly').objectStore(BOOKMARK_STORE);
			return await idbRequest(store.get(Number(id)));
		} catch (err) {
			return undefined;
		}
	}

	async function getAllCachedBookmarks() {
		try {
			const db = await openOfflineDB();
			const store = db.transaction(BOOKMARK_STORE, 'readonly').objectStore(BOOKMARK_STORE);
			const all = await idbRequest(store.getAll());
			return Array.isArray(all) ? all : [];
		} catch (err) {
			return [];
		}
	}

	async function removeCachedBookmarkOffline(id) {
		try {
			const db = await openOfflineDB();
			const store = db.transaction(BOOKMARK_STORE, 'readwrite').objectStore(BOOKMARK_STORE);
			await idbRequest(store.delete(Number(id)));
		} catch (err) {
			// IndexedDB unavailable, or this item was never cached in the
			// first place — either way, nothing left to remove.
		}
	}

	// --- Upload progress (issue #483) ---
	//
	// Where each file's chunked upload stands: { key, sessionId, received,
	// size, attachmentId, updatedAt }. Read when an upload starts, so one
	// interrupted by a reload or a closed app resumes partway instead of
	// starting over. Every function here is best-effort; without IndexedDB
	// an upload simply can't resume across a reload.
	async function getUploadProgress(key) {
		try {
			const db = await openOfflineDB();
			const store = db.transaction(UPLOAD_STORE, 'readonly').objectStore(UPLOAD_STORE);
			return (await idbRequest(store.get(String(key)))) || null;
		} catch (err) {
			return null;
		}
	}

	async function putUploadProgress(record) {
		try {
			const db = await openOfflineDB();
			const store = db.transaction(UPLOAD_STORE, 'readwrite').objectStore(UPLOAD_STORE);
			await idbRequest(store.put(Object.assign({}, record, { updatedAt: Date.now() })));
		} catch (err) {
			// Progress just won't survive a reload.
		}
	}

	async function deleteUploadProgress(keys) {
		try {
			const db = await openOfflineDB();
			const store = db.transaction(UPLOAD_STORE, 'readwrite').objectStore(UPLOAD_STORE);
			await Promise.all(keys.filter(Boolean).map((key) => idbRequest(store.delete(String(key)))));
		} catch (err) {
			// Nothing to clean up, or nowhere to clean it up from.
		}
	}

	// Drops progress records older than maxAgeMs — longer than the server
	// keeps an unused upload, so a record this old points at nothing.
	async function pruneUploadProgress(maxAgeMs) {
		try {
			const db = await openOfflineDB();
			const store = db.transaction(UPLOAD_STORE, 'readwrite').objectStore(UPLOAD_STORE);
			const all = (await idbRequest(store.getAll())) || [];
			const cutoff = Date.now() - maxAgeMs;
			await Promise.all(
				all.filter((record) => (record.updatedAt || 0) < cutoff).map((record) => idbRequest(store.delete(record.key)))
			);
		} catch (err) {
			// Best-effort.
		}
	}

	// <<< offline-db

	// Every <img src> an item's cached content markup references — walked
	// via a <template> (its .content is an inert DocumentFragment, so
	// parsing arbitrary bookmarked HTML here never runs any script/loads
	// any resource by itself) rather than a regex, since this runs in the
	// browser with a real DOM available, unlike the PHP-side content
	// extraction this codebase otherwise favors regex for.
	function extractImageUrls(html) {
		if (!html) {
			return [];
		}
		const template = document.createElement('template');
		template.innerHTML = html;
		const urls = new Set();
		template.content.querySelectorAll('img[src]').forEach((img) => {
			const src = img.getAttribute('src');
			if (src) {
				urls.add(src);
			}
		});
		return Array.from(urls);
	}

	// Fetches and caches, as Blobs, every image a bookmarked item's content
	// references — the markup itself is cached verbatim (see
	// cacheBookmarkOffline() below), but its <img src> attributes still
	// point at the live origin site; with no connectivity those rendered
	// as broken images even though the surrounding text displayed fine
	// from cache (issue #236). IndexedDB natively stores Blobs, the same
	// mechanism the offline-creation feature already relies on for picked
	// media. Best-effort per image: a failed fetch just leaves that one
	// image pointing at its original, still-offline-broken URL — never
	// blocks caching the rest of the item.
	//
	// An image on another site can't be fetched from here: the app's CSP
	// allows fetch() only to this site, and most sites don't send CORS
	// headers anyway. Those go through this site instead
	// (GET /bookmarks/{id}/image, issue #455), which returns the image
	// base64-encoded. That route only answers for a post this user has
	// bookmarked, so the bookmark must be saved before this runs (it is:
	// see toggleBookmark() and syncBookmarkCache()). A few at a time, and
	// at most BOOKMARK_IMAGE_LIMIT per bookmark, to stay well inside the
	// route's rate limit.
	const BOOKMARK_IMAGE_LIMIT = 20;

	async function cacheContentImages(html, bookmarkId) {
		const urls = extractImageUrls(html);
		const images = {};
		let offSite = 0;

		const saveOne = async (url) => {
			let absolute;
			try {
				absolute = new URL(url, window.location.href);
			} catch (err) {
				return;
			}
			if ('http:' !== absolute.protocol && 'https:' !== absolute.protocol) {
				return;
			}
			try {
				if (absolute.origin === window.location.origin) {
					const response = await fetch(absolute.href);
					if (response.ok) {
						images[url] = await response.blob();
					}
					return;
				}
				if (!bookmarkId || offSite >= BOOKMARK_IMAGE_LIMIT) {
					return;
				}
				offSite += 1;
				const result = await apiGet(
					'bookmarks/' + bookmarkId + '/image?url=' + encodeURIComponent(absolute.href)
				);
				if (result && result.data && result.mime) {
					const bytes = Uint8Array.from(atob(result.data), (c) => c.charCodeAt(0));
					images[url] = new Blob([bytes], { type: result.mime });
				}
			} catch (err) {
				// Best-effort — see this function's own docblock.
			}
		};

		const queue = urls.slice();
		const worker = async () => {
			while (queue.length) {
				await saveOne(queue.shift());
			}
		};
		await Promise.all([worker(), worker(), worker()]);
		return images;
	}

	// Fetches one bookmarked item's full content and caches it. `screen`
	// (when given) supplies the item's own already-fetched Timeline
	// summary via its `_byMarkId`/`_bySubId` map (see rememberItem()) — no
	// extra request for that half; a `null` summary (screen not given, or
	// the item wasn't in either map — e.g. the boot-time sync below,
	// working from GET /timeline?bookmarked=1 directly) is fine too,
	// since renderFeedItem() only needs prepare_mark_summary()'s/
	// prepare_subscription_post_summary()'s own shape, which the boot sync
	// already has from that same request.
	async function cacheBookmarkOffline(screen, kind, id, summary) {
		try {
			const item =
				summary ||
				(screen && screen._byMarkId && screen._byMarkId.get(String(id))) ||
				(screen && screen._bySubId && screen._bySubId.get(String(id))) ||
				null;
			const isSubscriptionPost = 'subscription_post' === kind;
			// background=1: caching a bookmark (often many at app start)
			// must not spend the allowance opening a post needs.
			const response = await apiGet(
				isSubscriptionPost ? 'subscription-posts/' + id + '?background=1' : 'marks/' + id + '/content'
			);
			const content = isSubscriptionPost ? response.body_content || '' : response.content || '';
			// The full post view's featured block (see postviewFeaturedHtml())
			// is cached too, so it shows offline along with its images.
			const featured = isSubscriptionPost ? '' : response.featured || '';
			const featuredImage = isSubscriptionPost && item && item.featured_image_url
				? `<img src="${esc(String(item.featured_image_url))}" alt="" />`
				: '';
			const images = await cacheContentImages(featured + featuredImage + content, id);
			await putCachedBookmark({
				id: Number(id),
				kind,
				item,
				content,
				featured,
				images,
				cachedAt: Date.now(),
			});
		} catch (err) {
			// Best-effort — see this section's own docblock above.
		}
	}

	// Boot-time sync (issue #193's own explicit requirement: "whenever
	// someone logs into their site and opens Daymark on a new device, we
	// should ensure we cache these Bookmarked posts' content"). Fetches
	// the user's current bookmark list from the server (the source of
	// truth — bookmarks are per-user server state, not local) and caches
	// full content for anything not already cached; also prunes any
	// locally cached item that's no longer bookmarked (e.g. unbookmarked
	// from a different device since this one's last sync). Never awaited
	// by boot() itself — see its own call site — so a slow or offline
	// sync never delays the app shell's first render.
	async function syncBookmarkCache() {
		// GET /timeline caps per_page at 50 server-side (MAX_PER_PAGE), so a
		// user with more than 50 bookmarks needs more than one page — loop
		// until a short page confirms there's nothing left, capped at 10
		// pages (500 items, matching the server's own MAX_TIMELINE_QUERY_ITEMS)
		// as a sanity ceiling against ever looping unbounded.
		const perPage = 50;
		const items = [];
		try {
			for (let page = 1; page <= 10; page += 1) {
				const batch = await apiGet(
					'timeline?per_page=' + perPage + '&page=' + page + '&bookmarked=1'
				);
				const arr = Array.isArray(batch) ? batch : [];
				items.push(...arr);
				if (arr.length < perPage) {
					break;
				}
			}
		} catch (err) {
			return;
		}
		// The whole list was just read, so its length is the count Explore's
		// Bookmarks button shows, unless a newer number is already known or
		// the list hit the ceiling above.
		if (null === bookmarkCount && items.length < perPage * 10) {
			setBookmarkCount(items.length);
		}
		const stillBookmarkedIds = new Set(items.map((item) => Number(item.id)));

		const cached = await getAllCachedBookmarks();
		const alreadyCachedIds = new Set(cached.map((record) => record.id));

		await Promise.all(
			cached
				.filter((record) => !stillBookmarkedIds.has(record.id))
				.map((record) => removeCachedBookmarkOffline(record.id))
		);

		await Promise.all(
			items
				.filter((item) => !alreadyCachedIds.has(Number(item.id)))
				.map((item) =>
					cacheBookmarkOffline(
						null,
						'subscription_post' === item.item_type ? 'subscription_post' : 'mark',
						item.id,
						item
					)
				)
		);
	}

	// The current composer state as a plain, structured-cloneable object —
	// serializable to IndexedDB, and the single source of truth
	// payloadToFormData() turns into the request body either a live
	// request or a queued replay sends. Every picked file carries its real
	// Blob (IndexedDB stores these natively) and its upload key; one this
	// session already finished uploading also carries its attachmentId (see
	// "Resumable uploads"). The Blob stays even then, so a queued Mark can
	// upload the file again if the site no longer has it.
	function buildMarkPayload(status, opts) {
		opts = opts || {};
		const existingAlt = {};
		// Crop and rotate for photos already on the Mark, by attachment ID.
		// Only photos the sheet's controls were used on are named, so the
		// site leaves every other photo alone.
		const existingEdits = {};
		// The author's chosen order for already-attached media (issue #250)
		// — state.editing.media's own array order, which the media sheet's
		// Move earlier/Move later (CreateScreen.moveMedia()) changes in place. Newly uploaded files follow, in the composer's
		// own order (see payloadToFormData()).
		const existingMediaIds = [];
		if (state.editing && Array.isArray(state.editing.media)) {
			state.editing.media.forEach((m) => {
				if (m.kind === 'image') {
					existingAlt[m.id] = m.alt || '';
					if (m.edit) {
						existingEdits[m.id] = mediaEditOf(m);
					}
				}
				existingMediaIds.push(m.id);
			});
		}
		const newFiles = state.files.map((entry) => ({
			key: entry.key,
			blob: entry.file,
			name: entry.file.name,
			kind: entry.kind,
			alt: entry.kind === 'image' ? entry.alt || '' : '',
			attachmentId: entry.uploadedId || null,
			// Its crop and rotate, once the sheet's controls were used.
			edit: entry.kind === 'image' && entry.edit ? mediaEditOf(entry) : null,
		}));
		// Publish and Save as draft pass `explicit`: what the composer
		// shows is what the Mark gets. Otherwise (an autosave, leaving the
		// composer) the lists go only once you've made them your own; see
		// selectionIsSet().
		const selectionSet = !!opts.explicit || selectionIsSet();
		return {
			status,
			autosave: !!opts.autosave,
			caption: state.caption,
			primaryType: state.primaryType,
			title: titleFieldShown() ? state.title || '' : null,
			transcript: transcriptFieldShown() ? state.transcript || '' : null,
			aiAssistUsed: !!state.aiAssistUsed,
			targets: selectionSet ? supportedTargets(state.primaryType) : [],
			categories: selectionSet ? state.categories.slice() : [],
			// Whether the two lists above are the Mark's real choice.
			// Stored with a queued Mark, so a replay and a reopened Mark
			// both know.
			selectionSet,
			tags: state.tags.slice(),
			helpers:
				Array.isArray(config.controllableHelpers) && config.controllableHelpers.length
					? state.helpers.slice()
					: null,
			// Quiet metadata capture: carried along unchanged by every payload
			// consumer (a live request, autosave, and an offline-queue replay
			// all share this one builder), so it survives exactly like every
			// other composer field does.
			capturedAt: state.capturedAt || null,
			// Publish later: the time to go out at, '' for now. Only a
			// Publish sends it (payloadToFormData()).
			publishAt: state.publishLater ? state.publishAt || '' : '',
			location: checkinLocation() ? Object.assign({}, checkinLocation()) : null,
			placeName: 'checkin' === effectiveType() ? state.placeName || '' : null,
			inReplyTo: state.replyTo ? state.replyTo.url : '',
			newFiles,
			existingAlt,
			existingEdits,
			existingMediaIds,
			// The attached media themselves, so a Mark reopened from the queue
			// shows them (see openPendingMark()). null when the composer doesn't
			// have the list either (editing.partialMedia), so a Mark queued
			// again still says so.
			existingMedia: !state.editing
				? []
				: state.editing.partialMedia || !Array.isArray(state.editing.media)
				? null
				: state.editing.media.map((m) => ({
						id: m.id,
						kind: m.kind,
						thumbnail: m.thumbnail || '',
						filename: m.filename || '',
						alt: m.alt || '',
						// Crop and rotate: see mediaEditOf().
						original: m.original || '',
						editable: !!m.editable,
						edit: m.edit ? mediaEditOf(m) : null,
				  })),
			// Files taken off the Mark (see state.removedMediaIds).
			removedMediaIds: state.removedMediaIds.slice(),
		};
	}

	// The exact FormData a real Publish/Save as Draft, a live autosave, and
	// an offline-queue replay all send — one mapping, so none of the three
	// can drift apart. Files are never sent here: each is uploaded on its
	// own first (sendMarkPayload()), and only its attachment ID goes in
	// media_ids[]. A file still uploading is left out until a later save.
	function payloadToFormData(payload) {
		const formData = new FormData();
		formData.append('caption', payload.caption);
		formData.append('primary_type', payload.primaryType);
		formData.append('status', payload.status);
		if (payload.title !== null) {
			formData.append('title', payload.title);
		}
		if (payload.transcript !== null) {
			formData.append('transcript', payload.transcript);
		}
		formData.append('ai_assist_used', payload.aiAssistUsed ? '1' : '0');
		payload.targets.forEach((target) => formData.append('targets[]', target));
		payload.categories.forEach((id) => formData.append('categories[]', id));
		// A form post can't carry an empty list, so say when these lists
		// are complete: an empty one then means "none" rather than "use the
		// defaults". Without the flags (an autosave of lists you haven't
		// changed, or a Mark queued by an older version of the app), the
		// site decides as before.
		if (payload.selectionSet) {
			formData.append('targets_set', '1');
			formData.append('categories_set', '1');
		}
		if (payload.helpers !== null) {
			formData.append('publish_helpers', JSON.stringify(payload.helpers));
		}
		// alt[] lines up with media_ids[], position by position.
		const ready = (payload.newFiles || []).filter((f) => f.attachmentId);
		ready.forEach((f) => {
			formData.append('media_ids[]', String(f.attachmentId));
			formData.append('alt[]', f.kind === 'image' ? f.alt || '' : '');
		});
		if (Object.keys(payload.existingAlt || {}).length) {
			formData.append('existing_alt', JSON.stringify(payload.existingAlt));
		}
		// Crop and rotate, by attachment ID: photos already on the Mark, then
		// the uploaded files. The site makes each edit (or undoes it, for
		// "original" with no turn) before it builds the Mark's content.
		const mediaEdits = Object.assign({}, payload.existingEdits || {});
		ready.forEach((f) => {
			if (f.edit) {
				mediaEdits[f.attachmentId] = f.edit;
			}
		});
		if (Object.keys(mediaEdits).length) {
			formData.append('media_edits', JSON.stringify(mediaEdits));
		}
		// Media already on the Mark, then the uploaded files. A Mark queued
		// before 0.20.0 carries mediaOrder instead of existingMediaIds.
		const mediaOrder = (payload.existingMediaIds || payload.mediaOrder || []).concat(
			ready.map((f) => f.attachmentId)
		);
		if (mediaOrder.length) {
			formData.append('media_order', JSON.stringify(mediaOrder));
		}
		// Files taken off the Mark. Only an update uses this; the site
		// ignores any the Mark no longer has.
		(payload.removedMediaIds || []).forEach((id) => formData.append('media_remove[]', String(id)));
		payload.tags.forEach((tag) => formData.append('tags[]', tag));
		// Says the tag list is complete, so an update replaces the Mark's
		// tags (an empty list clears them) instead of only adding.
		formData.append('tags_set', '1');
		if (payload.capturedAt) {
			formData.append('captured_at', payload.capturedAt);
		}
		// Publish later. A time that has passed by the time this is sent
		// (a Mark that waited offline) publishes at once.
		if ('publish' === payload.status && payload.publishAt) {
			formData.append('publish_at', payload.publishAt);
		}
		if (payload.location) {
			formData.append('location_lat', String(payload.location.lat));
			formData.append('location_lng', String(payload.location.lng));
			if (payload.location.accuracy !== undefined && payload.location.accuracy !== null) {
				formData.append('location_accuracy', String(payload.location.accuracy));
			}
		}
		if (payload.placeName !== null) {
			formData.append('place_name', payload.placeName);
		}
		if (payload.inReplyTo) {
			formData.append('in_reply_to', payload.inReplyTo);
		}
		// A reblog (see buildReblogPayload()): the post it reblogs, and its
		// author for the embed's "Reblogged from" credit.
		if (payload.repostOf) {
			formData.append('repost_of', payload.repostOf);
			if (payload.reblogAuthor) {
				formData.append('reblog_author', payload.reblogAuthor);
			}
		}
		if (payload.autosave) {
			formData.append('autosave', '1');
		}
		return formData;
	}

	// --- Resumable uploads (issue #483) ---
	//
	// Each picked file goes up on its own, in parts, before the Mark that
	// uses it is saved (POST /uploads, then one POST /uploads/{id} per part;
	// see Daymark_Uploads). A dropped connection costs one part, not the
	// whole file, and the site's own request-size limit no longer caps a
	// video. The finished file becomes an attachment the Mark names in
	// media_ids[].
	//
	// One runner serves every caller: the composer starts an upload the
	// moment a file is picked, and a queued Mark (Publish, an offline
	// autosave, a replay at boot) waits for the same upload rather than
	// starting a second one. Uploads are keyed by a per-file upload key
	// that travels in the Mark's payload, and their progress is saved in
	// UPLOAD_STORE after every part, so a queued Mark whose app was closed
	// mid-upload picks up where it stopped.
	//
	// While offline (or after a failed part) the runner waits and retries:
	// 1 second, doubling to 60, sooner when the connection comes back or
	// the app returns to the foreground. A real error from the site — a
	// file it refuses — stops the upload and is reported to the caller.
	const UPLOAD_CONCURRENCY = 2;
	const UPLOAD_RETRY_START_MS = 1000;
	const UPLOAD_RETRY_MAX_MS = 60000;
	const UPLOAD_MIN_CHUNK_BYTES = 256 * 1024;
	// Retries for a 5xx (or a response with no status) before giving up.
	const UPLOAD_SERVER_ERROR_ATTEMPTS = 6;
	// Longer than the site keeps a finished upload no Mark used (7 days).
	const UPLOAD_PROGRESS_MAX_AGE_MS = 8 * 24 * 60 * 60 * 1000;

	const uploadJobs = new Map();
	const uploadSlotWaiters = [];
	let activeUploadCount = 0;
	let uploadWakers = new Set();

	function newUploadKey() {
		return 'u-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
	}

	// Ends every current upload wait early: the connection came back, or
	// the app returned to the foreground (iOS drops a backgrounded app's
	// requests, so its next attempt should start right away).
	function wakeUploads() {
		const wakers = uploadWakers;
		uploadWakers = new Set();
		wakers.forEach((wake) => wake());
	}

	function uploadPause(ms) {
		return new Promise((resolve) => {
			const done = () => {
				clearTimeout(timer);
				uploadWakers.delete(done);
				resolve();
			};
			const timer = setTimeout(done, ms);
			uploadWakers.add(done);
		});
	}

	async function waitForConnection() {
		while (!navigator.onLine) {
			await uploadPause(UPLOAD_RETRY_MAX_MS);
		}
	}

	async function acquireUploadSlot() {
		if (activeUploadCount < UPLOAD_CONCURRENCY) {
			activeUploadCount += 1;
			return;
		}
		await new Promise((resolve) => uploadSlotWaiters.push(resolve));
	}

	function releaseUploadSlot() {
		const next = uploadSlotWaiters.shift();
		if (next) {
			next(); // The slot passes straight to the next upload.
		} else {
			activeUploadCount -= 1;
		}
	}

	function uploadCancelledError() {
		const error = new Error(__('Upload cancelled.', 'daymark'));
		error.cancelled = true;
		return error;
	}

	// Upload errors that mean the site will never take this file: its type
	// or size, or this person isn't allowed to upload at all. A dropped
	// connection or a busy server is different, and runUploadJob() retries
	// those on its own. Retrying a refused file only fails again, and the
	// site has already discarded what it had of it.
	const REFUSED_UPLOAD_CODES = [
		'invalid_mime',
		'daymark_upload_too_large',
		'daymark_heic_unsupported',
		'daymark_upload_invalid',
		'rest_cannot_upload',
	];

	function isRefusedUpload(err) {
		return !!err && REFUSED_UPLOAD_CODES.includes(err.code);
	}

	// Sends one part. POST, not PUT: some hosts' firewalls refuse a PUT
	// body. Content-Range says where the bytes go.
	async function sendUploadChunk(sessionId, chunk, start, total) {
		const res = await fetch(config.restUrl + 'uploads/' + sessionId, {
			method: 'POST',
			headers: {
				'X-WP-Nonce': config.nonce,
				'Content-Type': 'application/octet-stream',
				'Content-Range': 'bytes ' + start + '-' + (start + chunk.size - 1) + '/' + total,
			},
			credentials: 'same-origin',
			body: chunk,
		});
		if (!res.ok) {
			throw await readError(res);
		}
		return res.json();
	}

	function notifyUploadProgress(job) {
		job.listeners.forEach((listener) => {
			try {
				listener(job.received, job.size);
			} catch (err) {
				// A listener's own failure never stops the upload.
			}
		});
	}

	function saveUploadProgress(job) {
		return putUploadProgress({
			key: job.key,
			sessionId: job.sessionId,
			received: job.received,
			size: job.size,
			attachmentId: job.attachmentId || null,
			mime: job.mime || null,
		});
	}

	// The type each finished upload was stored as, by upload key. It can
	// differ from what the file's name suggests: the site stores a sound
	// recording in a .webm or .mp4 file as audio. See uploadedMime().
	const uploadedMimes = new Map();

	// The type the site stored this upload as, once it has finished, or ''.
	function uploadedMime(key) {
		return uploadedMimes.get(key) || '';
	}

	function noteUploadedMime(job) {
		if (job.mime) {
			uploadedMimes.set(job.key, job.mime);
		}
	}

	async function runUploadJob(job) {
		const saved = await getUploadProgress(job.key);
		if (saved && saved.attachmentId) {
			job.attachmentId = Number(saved.attachmentId);
			job.mime = saved.mime || '';
			job.received = job.size;
			notifyUploadProgress(job);
			noteUploadedMime(job);
			return job.attachmentId;
		}
		if (saved && saved.sessionId) {
			job.sessionId = saved.sessionId;
			job.received = Number(saved.received) || 0;
			notifyUploadProgress(job);
		}

		await acquireUploadSlot();
		try {
			let chunkSize = 0;
			// Whether job.received is known to match the site's copy.
			let synced = false;
			let delay = UPLOAD_RETRY_START_MS;
			let serverErrors = 0;
			let restarts = 0;
			for (;;) {
				if (job.cancelled) {
					throw uploadCancelledError();
				}
				try {
					await waitForConnection();
					if (!job.sessionId) {
						const session = await apiPost('uploads', { name: job.name, size: job.size });
						job.sessionId = session.id;
						job.received = 0;
						chunkSize = Number(session.chunk_size) || 0;
						synced = true;
						await saveUploadProgress(job);
					} else if (!synced || !chunkSize) {
						const session = await apiGet('uploads/' + job.sessionId);
						job.received = Number(session.received) || 0;
						chunkSize = chunkSize || Number(session.chunk_size) || 0;
						synced = true;
						notifyUploadProgress(job);
						if (session.attachment_id) {
							job.attachmentId = Number(session.attachment_id);
							job.mime = session.mime || '';
							break;
						}
					}
					chunkSize = Math.max(UPLOAD_MIN_CHUNK_BYTES, chunkSize || UPLOAD_MIN_CHUNK_BYTES);
					let finishedId = null;
					while (job.received < job.size) {
						if (job.cancelled) {
							throw uploadCancelledError();
						}
						const end = Math.min(job.size, job.received + chunkSize);
						const session = await sendUploadChunk(
							job.sessionId,
							job.blob.slice(job.received, end),
							job.received,
							job.size
						);
						job.received = Number(session.received) || end;
						delay = UPLOAD_RETRY_START_MS;
						serverErrors = 0;
						notifyUploadProgress(job);
						if (session.attachment_id) {
							finishedId = Number(session.attachment_id);
							job.mime = session.mime || '';
							break;
						}
						saveUploadProgress(job);
					}
					if (finishedId) {
						job.attachmentId = finishedId;
						break;
					}
					// Every byte sent, but the finishing response was lost:
					// ask the site where it stands.
					synced = false;
				} catch (err) {
					if (err.cancelled) {
						throw err;
					}
					if (err instanceof TypeError || !navigator.onLine) {
						synced = false;
						await uploadPause(delay);
						delay = Math.min(delay * 2, UPLOAD_RETRY_MAX_MS);
						continue;
					}
					if (409 === err.status && err.data && typeof err.data.received === 'number') {
						// Out of step (an earlier part arrived after all):
						// carry on from the site's count.
						job.received = err.data.received;
						synced = true;
						continue;
					}
					if (413 === err.status && chunkSize > UPLOAD_MIN_CHUNK_BYTES) {
						// A proxy in front of the site refuses parts this size.
						chunkSize = Math.max(UPLOAD_MIN_CHUNK_BYTES, Math.floor(chunkSize / 2));
						synced = false;
						continue;
					}
					if (404 === err.status && job.sessionId && restarts < 3) {
						// The site no longer has this session (cleaned up
						// after a day, or lost by the host): start over.
						restarts += 1;
						job.sessionId = null;
						job.received = 0;
						synced = false;
						continue;
					}
					if (429 === err.status) {
						await uploadPause(Math.max(UPLOAD_RETRY_START_MS, (err.retryAfter || 30) * 1000));
						continue;
					}
					if ((!err.status || err.status >= 500) && serverErrors < UPLOAD_SERVER_ERROR_ATTEMPTS) {
						serverErrors += 1;
						synced = false;
						await uploadPause(delay);
						delay = Math.min(delay * 2, UPLOAD_RETRY_MAX_MS);
						continue;
					}
					if (isRefusedUpload(err)) {
						// Nothing on the site to resume.
						await deleteUploadProgress([job.key]);
					}
					throw err;
				}
			}
		} finally {
			releaseUploadSlot();
		}

		job.received = job.size;
		notifyUploadProgress(job);
		noteUploadedMime(job);
		await saveUploadProgress(job);
		return job.attachmentId;
	}

	// Uploads one file, or joins the upload already running for its key.
	// Resolves with the attachment ID. `file` is { key, blob, name };
	// onProgress(received, size) is called as parts land.
	function ensureUpload(file, onProgress) {
		let job = uploadJobs.get(file.key);
		if (!job) {
			job = {
				key: file.key,
				blob: file.blob,
				name: file.name || (file.blob && file.blob.name) || 'upload',
				size: file.blob.size,
				received: 0,
				sessionId: null,
				attachmentId: null,
				mime: '',
				cancelled: false,
				listeners: new Set(),
			};
			const started = job;
			uploadJobs.set(file.key, job);
			job.promise = runUploadJob(job).finally(() => {
				if (uploadJobs.get(started.key) === started) {
					uploadJobs.delete(started.key);
				}
			});
		}
		if (onProgress) {
			job.listeners.add(onProgress);
			onProgress(job.received, job.size);
		}
		return job.promise;
	}

	// Stops an upload the composer no longer needs (its file was removed)
	// and asks the site to discard what it has. Best-effort.
	async function cancelUpload(key) {
		const job = uploadJobs.get(key);
		let sessionId = job ? job.sessionId : null;
		if (job) {
			job.cancelled = true;
			wakeUploads();
		}
		const saved = await getUploadProgress(key);
		sessionId = sessionId || (saved && saved.sessionId) || null;
		await deleteUploadProgress([key]);
		if (sessionId) {
			apiDelete('uploads/' + sessionId).catch(() => {});
		}
	}

	// Forgets the upload progress of a Mark the site has confirmed.
	function forgetUploads(payload) {
		const keys = ((payload && payload.newFiles) || []).map((f) => f.key);
		deleteUploadProgress(keys);
	}

	// Saves a Mark: uploads its files first (when waitForUploads is set),
	// then sends the Mark with their attachment IDs. Used by every save —
	// a live autosave passes waitForUploads false and sends only the files
	// already uploaded; a queued Mark waits for all of them.
	//
	// Two errors are handled here rather than reported:
	// - daymark_upload_expired: the site deleted a staged file no Mark used
	//   in time (a long offline stretch). It's uploaded again from the
	//   Blob the payload still carries.
	// - daymark_media_in_use on a create: an earlier attempt created this
	//   Mark and only its response was lost. That Mark is the result.
	//
	// And a draft saved on the way out of the composer (payload.autosave)
	// keeps its text when the site refuses one of its files
	// (isRefusedUpload()): the file is dropped from the payload and the
	// draft saves without it. With nothing else in it, there's nothing to
	// save, and this resolves with null. A Publish or Save as Draft tap
	// still reports the refusal, so a Mark is never published without a
	// file the person chose.
	async function sendMarkPayload(path, payload, opts) {
		opts = opts || {};
		const files = Array.isArray(payload.newFiles) ? payload.newFiles : [];
		if (opts.waitForUploads) {
			const refused = [];
			for (let i = 0; i < files.length; i++) {
				const f = files[i];
				if (!f.key) {
					// Queued before 0.20.0: a stable key per record and file.
					f.key = (opts.keyPrefix || 'legacy') + '-' + i;
				}
				if (!f.attachmentId && f.blob) {
					try {
						f.attachmentId = await ensureUpload(
							f,
							opts.onProgress ? (received, size) => opts.onProgress(i, received, size) : null
						);
					} catch (err) {
						if (!payload.autosave || !isRefusedUpload(err)) {
							throw err;
						}
						refused.push(f);
					}
				}
			}
			if (refused.length) {
				// Changed in place, so a record stored again later (a
				// dropped connection) no longer carries the refused files.
				payload.newFiles = files.filter((f) => !refused.includes(f));
				if (!payloadHasContent(payload, 'marks' !== path)) {
					return null;
				}
			}
		}
		try {
			return await apiUpload(path, payloadToFormData(payload));
		} catch (err) {
			const data = err.data || {};
			const reuploads = opts.reuploads || 0;
			if ('daymark_upload_expired' === err.code && opts.waitForUploads && reuploads < files.length) {
				const expired = files.find((f) => Number(f.attachmentId) === Number(data.media_id));
				if (expired && expired.blob) {
					expired.attachmentId = null;
					await deleteUploadProgress([expired.key]);
					return sendMarkPayload(path, payload, Object.assign({}, opts, { reuploads: reuploads + 1 }));
				}
			}
			if ('daymark_media_in_use' === err.code && 'marks' === path && data.post_id) {
				return apiGet('marks/' + Number(data.post_id));
			}
			throw err;
		}
	}

	// Whether a live save has anything the site would accept: text, a
	// Check In's place, an uploaded file, or an existing Mark to update.
	// A Mark with only files still uploading waits for the first to finish.
	function payloadHasContent(payload, targetId) {
		return (
			!!targetId ||
			!!(payload.caption || '').trim() ||
			!!(payload.placeName || '').trim() ||
			(payload.newFiles || []).some((f) => f.attachmentId)
		);
	}

	// Progress of the queued Marks being sent right now, for their pending
	// cards: record id => { received, size } summed over the Mark's files.
	const pendingUploadProgress = new Map();
	// Records a sync is working on right now, so the 'online' flush and a
	// Publish's own background sync never send the same Mark twice.
	const syncingPendingIds = new Set();
	// Records Discard removed (see discardSavedDraft()). A sync already
	// sending one deletes the Mark it made instead of keeping it, and
	// never puts the record back.
	const discardedPendingIds = new Set();
	// Record id => the Mark the site made for it, for records sent in this
	// visit, so Discard can still remove a draft whose record is gone.
	const syncedPendingMarkIds = new Map();

	function pendingProgressTracker(recordId, payload) {
		const files = (payload && payload.newFiles) || [];
		const perFile = files.map((f) => {
			const size = (f.blob && f.blob.size) || 0;
			return { received: f.attachmentId ? size : 0, size };
		});
		return (index, received, size) => {
			perFile[index] = { received, size };
			const totals = perFile.reduce(
				(sum, f) => ({ received: sum.received + f.received, size: sum.size + f.size }),
				{ received: 0, size: 0 }
			);
			pendingUploadProgress.set(recordId, totals);
			updatePendingProgressDom(recordId);
		};
	}

	function pendingProgressPercent(recordId) {
		const progress = pendingUploadProgress.get(recordId);
		if (!progress || !progress.size) {
			return null;
		}
		return Math.min(100, Math.floor((progress.received / progress.size) * 100));
	}

	function updatePendingProgressDom(recordId) {
		const percent = pendingProgressPercent(recordId);
		if (null === percent) {
			return;
		}
		root.querySelectorAll('[data-pending-progress="' + recordId + '"]').forEach((bar) => {
			bar.value = percent;
		});
		root.querySelectorAll('[data-pending-percent="' + recordId + '"]').forEach((label) => {
			label.textContent = sprintf(
				/* translators: %d: upload progress, 0-100 */
				__('Uploading… %d%%', 'daymark'),
				percent
			);
		});
	}

	// Tries the real request first; falls back to the offline queue only
	// when the failure looks like a connectivity problem (navigator.onLine
	// already false, or fetch itself threw — the TypeError browsers use for
	// a request that never reached a server — as opposed to a well-formed
	// HTTP error response, which always carries `.status` via readError()
	// and is rethrown so the caller's normal error handling still applies).
	//
	// Online, it sends only the files already uploaded (a live autosave
	// never waits on an upload; the composer saves again when one
	// finishes). Queued, the payload keeps every file's Blob, and the
	// replay waits for all of them.
	async function submitOrQueue(path, targetId, payload, existingQueueId) {
		if (navigator.onLine) {
			try {
				const response = await sendMarkPayload(path, payload);
				if (existingQueueId) {
					deletePendingMark(existingQueueId).catch(() => {});
				}
				return { queued: false, response };
			} catch (err) {
				if (!(err instanceof TypeError)) {
					throw err;
				}
				// Network-level failure despite navigator.onLine — queue below.
			}
		}
		const id = await queueOrUpdatePending(existingQueueId, targetId, payload);
		return { queued: true, id };
	}

	// "Tap Publish. Immediately appears in your timeline. Uploads continue
	// in the background." — queue-first, unlike submitOrQueue() above:
	// the deliberate Publish/Save-as-Draft tap queues the Mark locally
	// (fast — local IndexedDB, not a network round trip) and returns
	// immediately, so PublishControls.publish() can close the composer
	// without ever waiting on the real request, no matter how large the
	// media or how slow the connection turns out to be. The real request
	// then runs via syncPendingMark(), fired here but deliberately not
	// awaited by the caller.
	async function publishInBackground(path, targetId, payload, existingQueueId) {
		const status = navigator.onLine ? 'uploading' : 'queued';
		const pendingId = await queueOrUpdatePending(existingQueueId, targetId, payload, status);
		syncPendingMark(pendingId, path, targetId, payload);
		return pendingId;
	}

	// Runs once the server confirms a Mark you saved. For a published Mark:
	// if Home is on screen, put its real card where the Timeline lists it
	// (on top, where its pending card was, unless it's dated earlier than
	// newer posts; see HomeScreen.insertPublished()), and move your
	// Timeline's last-seen marker to it (your own new post is never "new"
	// to you, so Home won't open below it or count it in the "N new posts"
	// button). The site only moves the marker to a newer post and answers
	// with where it is, so a Mark dated earlier leaves it alone.
	function onMarkSaved(response) {
		if (!response || !response.id) {
			return;
		}
		// Publishing a draft, or saving a new one, changes the count.
		HomeScreen.refreshDraftsRow();
		MeScreen.refreshDrafts();
		if ('publish' !== response.status) {
			return;
		}
		// On top, the marker moves here at once too, so a Home load that
		// starts before the save finishes already opens at the top.
		if (HomeScreen.insertPublished(response)) {
			timelineLastSeen = { id: Number(response.id), item_type: 'mark' };
		}
		queueLastSeenSave(Number(response.id));
		flushLastSeenSave(false);
	}

	// --- Publish results in the message bar ---
	//
	// Publish and Save as draft close the composer at once (the Mark is
	// queued on this device and sent in the background; see
	// publishInBackground()), so the result shows in the message bar
	// rather than on a screen of its own: "Publishing…" while it's sent,
	// then "Published." with View, or "Saved as draft." Each queued
	// record keeps its message here until the site answers. In memory
	// only: after a reload, a Mark the queue sends later is still saved,
	// just without a message.
	const publishNotices = new Map();
	let publishNoticeCounter = 0;

	function publishQueuedText(notice, offline) {
		if (notice.scheduled) {
			return offline
				? __("Saved on this device. It's scheduled when you're back online.", 'daymark')
				: __('Scheduling…', 'daymark');
		}
		if (offline) {
			return notice.wasDraft
				? __("Saved on this device. It moves to Drafts when you're back online.", 'daymark')
				: __("Saved on this device. It publishes when you're back online.", 'daymark');
		}
		if (notice.needsReview) {
			return __('Saved as a draft for an editor to publish.', 'daymark');
		}
		return notice.wasDraft ? __('Saved as draft.', 'daymark') : __('Publishing…', 'daymark');
	}

	// Called by PublishControls.publish() and ReblogScreen.submit() once the
	// Mark is queued. `reblog` words a failure as a reblog's; `scheduled`
	// is a Mark set to go out later.
	function notePublishQueued(pendingId, { wasDraft, needsReview, reblog, scheduled }) {
		publishNoticeCounter += 1;
		const notice = {
			key: 'publish-' + publishNoticeCounter,
			wasDraft,
			needsReview,
			reblog: !!reblog,
			scheduled: !!scheduled,
		};
		publishNotices.set(pendingId, notice);
		showMessage({ key: notice.key, text: publishQueuedText(notice, !navigator.onLine) });
	}

	// The site saved the Mark. "Published." comes with View, and shows even
	// if the first message has gone; but not over a Mark you've started
	// writing since, unless the first message is still up. A check mark
	// pops in beside it every time, and the first Mark someone ever
	// publishes (the site says so, once, with `first_mark`) gets confetti.
	function notePublishSaved(pendingId, response) {
		const notice = publishNotices.get(pendingId);
		publishNotices.delete(pendingId);
		if (!notice || !response) {
			return;
		}
		const composing = COMPOSER_SCREENS.includes(currentScreen);
		if ('future' === response.status) {
			// Scheduled: say when, with Change to move the time (not while
			// writing another Mark, which opening this one would set aside).
			if (composing && !isMessageShowing(notice.key)) {
				return;
			}
			const when = parseDate(response.date_gmt || response.date);
			showMessage({
				key: notice.key,
				text: when ? scheduledMessage(when) : __('Scheduled.', 'daymark'),
				action: composing
					? null
					: { label: __('Change', 'daymark'), run: () => openScheduledMark(response.id).catch(() => {}) },
			});
			return;
		}
		if ('publish' === response.status) {
			if (composing && !isMessageShowing(notice.key)) {
				return;
			}
			// The composer has closed by now, so a filter the site could not
			// make is told here.
			const looksNotMade = Array.isArray(response.looks_not_made) ? response.looks_not_made.length : 0;
			showMessage({
				key: notice.key,
				text: looksNotMade
					? __('Published.', 'daymark') + ' ' + looksNotMadeMessage(looksNotMade)
					: __('Published.', 'daymark'),
				action: { label: __('View', 'daymark'), run: () => viewPublishedMark(response) },
				celebrate: response.first_mark ? 'confetti' : 'check',
			});
			return;
		}
		if (!notice.wasDraft) {
			// You tapped Publish, but the site kept it as a draft: always
			// say so.
			showMessage({ key: notice.key, text: __('Saved as a draft for an editor to publish.', 'daymark') });
			return;
		}
		if (isMessageShowing(notice.key)) {
			showMessage({ key: notice.key, text: publishQueuedText(notice, false) });
		}
	}

	// The site refused the Mark (not the connection). It stays on this
	// device, flagged in the Pending list; Review opens it to try again.
	function notePublishFailed(pendingId) {
		const notice = publishNotices.get(pendingId);
		publishNotices.delete(pendingId);
		if (!notice) {
			return;
		}
		let text = notice.wasDraft ? __("Couldn't save the draft.", 'daymark') : __("Couldn't publish.", 'daymark');
		if (notice.reblog && !notice.wasDraft) {
			text = __("Couldn't publish this reblog.", 'daymark');
		}
		if (notice.scheduled) {
			text = __("Couldn't schedule.", 'daymark');
		}
		showMessage({
			key: notice.key,
			text,
			// Not while writing another Mark: opening this one would set
			// that one aside.
			action: COMPOSER_SCREENS.includes(currentScreen)
				? null
				: { label: __('Review', 'daymark'), run: () => openPendingMark(pendingId) },
			error: true,
		});
	}

	// The connection dropped while sending: the Mark waits on this device.
	function notePublishOffline(pendingId) {
		const notice = publishNotices.get(pendingId);
		if (notice && isMessageShowing(notice.key)) {
			showMessage({ key: notice.key, text: publishQueuedText(notice, true) });
		}
	}

	// View on "Published.": the Mark's card on the Timeline when it's
	// there (so Back returns to it and Previous/Next work), else the post
	// view on its own.
	function viewPublishedMark(response) {
		const id = Number(response.id);
		if ('#home' === currentScreen) {
			const open = root.querySelector(
				'[data-recent-list] [data-expand-post="' + id + '"] .daymark-recent__open'
			);
			if (open) {
				open.click();
				return;
			}
		}
		openPostView('mark', Object.assign({ item_type: 'mark' }, response));
	}

	// The site saved a queued record: forget it locally and report it. A
	// record Discard removed meanwhile has its new Mark deleted instead.
	// Returns false for a discarded record.
	async function settleSyncedRecord(recordId, payload, response) {
		await deletePendingMark(recordId);
		forgetUploads(payload);
		if (response && response.id) {
			syncedPendingMarkIds.set(recordId, Number(response.id));
		}
		if (discardedPendingIds.has(recordId)) {
			if (response && response.id) {
				apiDelete('marks/' + Number(response.id)).catch(() => {});
			}
			pendingReblogItems.delete(recordId);
			return false;
		}
		notePublishSaved(recordId, response);
		onMarkSaved(response);
		markReblogSaved(recordId, payload, response);
		return true;
	}

	// The background half of publishInBackground(): attempts the real
	// request for an already-queued record. A connectivity-shaped failure
	// just downgrades it to 'queued' — the 'online' listener/
	// flushOfflineQueue() below will retry it same as any other offline
	// save. A real failure is flagged so the Pending section can surface it
	// rather than retrying forever in silence. Success removes the local
	// record and reports the result in the message bar (see
	// notePublishSaved()).
	//
	// Uploading the Mark's files is part of this: sendMarkPayload() waits
	// for each (resuming any upload already running for it), so a large
	// video can take minutes here without blocking anything else.
	async function syncPendingMark(pendingId, path, targetId, payload) {
		if (!navigator.onLine || syncingPendingIds.has(pendingId) || discardedPendingIds.has(pendingId)) {
			return; // Left 'queued', already being sent, or discarded.
		}
		syncingPendingIds.add(pendingId);
		try {
			const response = await sendMarkPayload(path, payload, {
				waitForUploads: true,
				keyPrefix: 'pending-' + pendingId,
				onProgress: pendingProgressTracker(pendingId, payload),
			});
			await settleSyncedRecord(pendingId, payload, response);
		} catch (err) {
			if (discardedPendingIds.has(pendingId)) {
				// Gone on purpose: don't put it back.
			} else if (err instanceof TypeError) {
				await updatePendingMark(pendingId, targetId, payload, 'queued');
				notePublishOffline(pendingId);
			} else {
				await markPendingError(pendingId, err.message).catch(() => {});
				notePublishFailed(pendingId);
			}
		} finally {
			syncingPendingIds.delete(pendingId);
			pendingUploadProgress.delete(pendingId);
			refreshPendingSection();
		}
	}

	// Replays every queued Mark through the same REST endpoints a live
	// Publish/Save as Draft/autosave uses. Triggered on the 'online' event
	// and once at boot (in case connectivity is already back from a
	// previous offline session). Stops at the first still-offline failure
	// rather than hammering every remaining item; a genuine server error on
	// one item (e.g. validation) is left queued and the rest still get a
	// chance, so one bad item can't block the others.
	let offlineFlushInFlight = false;
	async function flushOfflineQueue() {
		if (offlineFlushInFlight || !navigator.onLine) {
			return;
		}
		offlineFlushInFlight = true;
		try {
			const pending = await getAllPendingMarks();
			for (const record of pending) {
				// Actively open in the composer right now: let its own
				// autosave/publish path sync it (both already retry on the
				// next debounce/tap now that navigator.onLine is true)
				// rather than racing a background flush against in-memory
				// edits newer than what was last written to IndexedDB.
				// Likewise a reblog reopened on the Reblog screen.
				if (
					record.id === state.offlineQueueId ||
					('#reblog' === currentScreen && record.id === ReblogScreen.queueId) ||
					syncingPendingIds.has(record.id) ||
					discardedPendingIds.has(record.id)
				) {
					continue;
				}
				syncingPendingIds.add(record.id);
				refreshPendingSection();
				try {
					const path = record.targetId ? 'marks/' + record.targetId : 'marks';
					const response = await sendMarkPayload(path, record.payload, {
						waitForUploads: true,
						keyPrefix: 'pending-' + record.id,
						onProgress: pendingProgressTracker(record.id, record.payload),
					});
					await settleSyncedRecord(record.id, record.payload, response);
				} catch (err) {
					if (discardedPendingIds.has(record.id)) {
						continue; // Gone on purpose; the finally below still runs.
					}
					if (err instanceof TypeError || !navigator.onLine) {
						notePublishOffline(record.id);
						break; // Still offline (or just dropped) — retry next trigger.
					}
					// A real server error on this one item: flag it (so the
					// Pending section stops implying it just needs
					// connectivity) and keep going so it doesn't block the
					// rest.
					await markPendingError(record.id, err.message).catch(() => {});
					notePublishFailed(record.id);
				} finally {
					syncingPendingIds.delete(record.id);
					pendingUploadProgress.delete(record.id);
				}
			}
		} finally {
			offlineFlushInFlight = false;
			refreshPendingSection();
		}
	}

	// Shared-device safeguard (issue #126): asks the active service worker
	// to clear its cached offline-fallback shell/config before a deliberate
	// Log out proceeds to WordPress's own logout URL, so a stale cached
	// config (branding, connector/category lists) never lingers into
	// whoever uses this browser next. Best-effort with a short timeout —
	// no controller yet, no response in time, or the feature simply
	// unsupported all resolve the same way: proceed with the real logout
	// regardless, never block it on this.
	function clearOfflineShellCache() {
		clearPushToken().catch(() => {});
		return new Promise((resolve) => {
			const controller = navigator.serviceWorker && navigator.serviceWorker.controller;
			if (!controller) {
				resolve();
				return;
			}
			const channel = new MessageChannel();
			const timer = setTimeout(resolve, 800);
			channel.port1.onmessage = () => {
				clearTimeout(timer);
				resolve();
			};
			controller.postMessage({ type: 'daymark-clear-offline-cache' }, [channel.port2]);
		});
	}

	// Shared-device safeguard: a push subscription belongs to the browser,
	// not the WordPress session, so without this the next person signed in
	// on this browser would keep getting the previous user's reply
	// notifications. Before a deliberate Log out, forget this device's
	// subscription on the site (while the nonce still works) and in the
	// browser. Best-effort and time-limited like clearOfflineShellCache():
	// never blocks the logout. A logout from wp-login.php can't do this,
	// because the site can't tell which of a user's devices is logging out.
	function unsubscribePushOnLogout() {
		const work = (async () => {
			const registration = await pushRegistration();
			const sub = registration && registration.pushManager
				? await registration.pushManager.getSubscription().catch(() => null)
				: null;
			if (!sub) {
				return;
			}
			await Promise.all([
				apiDelete('push/subscriptions?endpoint=' + encodeURIComponent(sub.endpoint)).catch(() => {}),
				sub.unsubscribe().catch(() => {}),
			]);
		})().catch(() => {});
		return Promise.race([work, new Promise((resolve) => setTimeout(resolve, 800))]);
	}

	// Loads a Mark that's still only queued locally (never reached the
	// server) back into the composer — the offline counterpart to
	// openDraft(), rehydrating picked media from the stored Blobs instead
	// of fetching an already-published attachment list.
	async function openPendingMark(id) {
		const record = await getPendingMark(Number(id));
		if (!record) {
			return;
		}
		// A queued reblog opens on the Reblog screen, not the composer.
		if (record.payload && record.payload.repostOf) {
			openPendingReblog(record);
			return;
		}
		setAsideComposer();
		state.resumed = true;
		const payload = record.payload;
		if (record.targetId) {
			// The media the Mark already has, as the queued payload recorded
			// them. A Mark queued before that list was stored only has their
			// IDs, so the composer can't show them (see effectiveType()).
			const hasMediaList = Array.isArray(payload.existingMedia);
			state.editing = {
				id: record.targetId,
				type: payload.primaryType,
				media: hasMediaList ? payload.existingMedia.map((m) => Object.assign({}, m)) : [],
				partialMedia: !hasMediaList && (payload.existingMediaIds || payload.mediaOrder || []).length > 0,
			};
		}
		state.removedMediaIds = (payload.removedMediaIds || []).map(Number).filter(Boolean);
		state.offlineQueueId = record.id;
		state.caption = payload.caption || '';
		state.title = payload.title || '';
		state.titleStatus = 'done';
		state.titleEdited = false;
		state.transcript = payload.transcript || '';
		state.transcriptStatus = state.transcript ? 'done' : 'idle';
		state.transcriptEdited = false;
		state.targets = Array.isArray(payload.targets) ? payload.targets.slice() : [];
		state.categories = Array.isArray(payload.categories) ? payload.categories.slice() : [];
		// A Mark queued by Publish or Save as draft, or after you changed
		// its lists, carries its real lists. One an autosave queued before
		// that carries none, so the composer shows the type's defaults like
		// a new Mark. A Mark queued before selectionSet existed counts as
		// chosen when it has any selection.
		state.selectionLoaded =
			typeof payload.selectionSet === 'boolean'
				? payload.selectionSet
				: state.targets.length > 0 || state.categories.length > 0;
		state.helpers = Array.isArray(payload.helpers) ? payload.helpers.slice() : defaultHelpers();
		state.tags = Array.isArray(payload.tags) ? payload.tags.slice() : [];
		// Quiet metadata capture: this session's original signals travel
		// with the queued payload — restore them rather than re-resolving
		// (a fresh "now" or a fresh geolocation prompt would misrepresent
		// when/where this Mark was actually created).
		state.capturedAt = payload.capturedAt || null;
		state.publishAt = payload.publishAt || '';
		state.publishLater = !!state.publishAt;
		state.location = payload.location || null;
		state.locationRequested = true;
		state.primaryType = payload.primaryType || 'note';
		// A queued Check In the site hasn't saved yet has no state.editing to
		// carry its type, so it opens as a Check In through pendingType.
		if (!record.targetId && 'checkin' === payload.primaryType) {
			state.pendingType = 'checkin';
		}
		state.placeName = payload.placeName || '';
		state.placeNameStatus = state.placeName ? 'done' : 'idle';
		state.placeNameEdited = false;
		state.files = (payload.newFiles || []).map((f, index) => {
			state.fileCounter += 1;
			return {
				id: 'f' + state.fileCounter,
				// The same key the queue uses for this file (see
				// sendMarkPayload()), so the composer resumes that upload.
				key: f.key || 'pending-' + record.id + '-' + index,
				file: f.blob,
				url: f.kind === 'image' ? URL.createObjectURL(f.blob) : '',
				kind: f.kind,
				alt: f.alt || '',
				altStatus: 'idle',
				altEdited: true, // Already-typed alt: never overwrite with a fresh AI suggestion.
				edit: f.edit || null,
				uploadedId: null,
				// The file's attachment when the queue had already uploaded it.
				// An earlier save may have attached it to the Mark, so removing
				// it before its upload resumes still takes it off.
				queuedAttachmentId: f.attachmentId || null,
			};
		});
		state.files.forEach((entry) => startComposerUpload(entry));
		navigate('#create');
	}

	// Save now, bypassing the debounce timer — used right after picking
	// media (protect the actual bytes as soon as possible) and right before
	// abandonComposer() wipes in-progress work.
	async function runAutosave() {
		clearTimeout(autosaveState.timer);
		autosaveState.timer = null;

		if (autosaveState.saving) {
			autosaveState.pendingRetry = true;
			return;
		}
		if (!state.caption.trim() && !state.files.length && !state.editing && !hasTypedPlace()) {
			return; // Nothing yet worth protecting.
		}
		if (composerEmptied()) {
			// The site won't keep an empty Mark; what it last saved stays
			// until something is added again (see composerEmptied()).
			setAutosaveStatus('');
			return;
		}

		const generation = composerGeneration;
		const payload = buildMarkPayload('draft', { autosave: true });
		const path = state.editing ? 'marks/' + state.editing.id : 'marks';
		const targetId = state.editing ? state.editing.id : null;

		// Only files still uploading, and no text yet: nothing the site
		// would accept. Each finished upload saves again (see
		// startComposerUpload()). Offline, the queue takes it as it is,
		// files and all.
		if (navigator.onLine && !payloadHasContent(payload, targetId)) {
			return;
		}

		autosaveState.saving = true;
		let resolveInFlight;
		autosaveState.inFlight = new Promise((resolve) => {
			resolveInFlight = resolve;
		});
		setAutosaveStatus('saving');
		try {
			const result = await submitOrQueue(path, targetId, payload, state.offlineQueueId);
			// Kept even when the composer has moved on, so leaving the
			// composer mid-save can still find the draft this created (see
			// abandonComposer()).
			autosaveState.lastResult = {
				generation,
				id: result.queued ? null : result.response.id,
				queueId: result.queued ? result.id : null,
			};
			if (generation !== composerGeneration) {
				return; // The composer has moved on; drop this stale response.
			}
			if (result.queued) {
				state.offlineQueueId = result.id;
				setAutosaveStatus('offline');
				return;
			}
			state.offlineQueueId = null;
			const response = result.response;
			const looksDropped = dropLooksNotMade(response.looks_not_made, payload);
			if (looksDropped) {
				// Added to what the status line already says, as
				// removeRefusedFile() does, and said once.
				const message = looksNotMadeMessage(looksDropped);
				const status = root.querySelector('[data-create-status]');
				if (status && !status.textContent.includes(message)) {
					status.textContent = status.textContent ? status.textContent + ' ' + message : message;
				}
			}
			if (!state.editing) {
				// The Place switch may have changed the type while this save
				// was on its way, so a Check In follows the composer as it is
				// now, not the type the request carried.
				const current = effectiveType();
				const type =
					'checkin' === current || 'checkin' === response.type ? current : response.type || current;
				state.editing = { id: response.id, type, media: [] };
			}
			setAutosaveStatus('saved');
		} catch (err) {
			if (generation === composerGeneration) {
				setAutosaveStatus('error');
			}
		} finally {
			autosaveState.saving = false;
			resolveInFlight();
			if (autosaveState.pendingRetry) {
				autosaveState.pendingRetry = false;
				runAutosave();
			}
		}
	}

	// Starts (or resumes) one composer file's upload, and keeps its
	// thumbnail's upload line up to date. When it finishes, the draft is
	// saved again so the file is attached to it straight away — but only
	// if the composer is still on the same Mark; a Mark already handed to
	// the queue (Publish, or leaving the composer) attaches it itself.
	function startComposerUpload(entry) {
		const generation = composerGeneration;
		entry.uploadStatus = 'uploading';
		entry.uploadError = '';
		ensureUpload({ key: entry.key, blob: entry.file, name: entry.file.name }, (received, size) => {
			entry.uploadReceived = received;
			entry.uploadSize = size;
			CreateScreen.refreshUploadStatus(entry);
		})
			.then((attachmentId) => {
				if (entry.removed) {
					return;
				}
				entry.uploadedId = attachmentId;
				entry.uploadStatus = 'done';
				// The site read the file and may have stored it as another
				// kind than its name suggested: a sound recording in a .webm
				// or .mp4 file is audio. The Mark's type follows.
				const kind = mimeKind(uploadedMime(entry.key));
				if (kind && kind !== entry.kind) {
					entry.kind = kind;
					if (generation === composerGeneration) {
						CreateScreen.refreshMediaKeepingFocus();
					}
				}
				CreateScreen.refreshUploadStatus(entry);
				if (generation === composerGeneration) {
					runAutosave();
				}
			})
			.catch((err) => {
				if ((err && err.cancelled) || entry.removed) {
					return;
				}
				if (isRefusedUpload(err) && generation === composerGeneration) {
					removeRefusedFile(entry, err.message);
					return;
				}
				entry.uploadStatus = 'error';
				entry.uploadError = (err && err.message) || '';
				CreateScreen.refreshUploadStatus(entry);
			});
	}

	// The site saved the Mark but could not make the look on some photos
	// (`looks_not_made` in its answer: its image library failed on them).
	// Each of those photos stops previewing a look it doesn't have, on its
	// thumbnail and in an open sheet. `payload` is the save that was
	// answered: a photo whose look has changed since it was sent is left
	// alone, since the answer is about the look before. Returns how many
	// photos lost their look.
	function dropLooksNotMade(ids, payload) {
		if (!Array.isArray(ids) || !ids.length || !payload) {
			return 0;
		}
		const existing = (state.editing && Array.isArray(state.editing.media) && state.editing.media) || [];
		let dropped = 0;
		ids.map(Number).forEach((id) => {
			const sentFile = (payload.newFiles || []).find((f) => Number(f.attachmentId) === id);
			const sent = (payload.existingEdits && payload.existingEdits[id]) || (sentFile && sentFile.edit) || null;
			const onMark = existing.find((m) => Number(m.id) === id);
			const picked = onMark ? null : state.files.find((entry) => Number(entry.uploadedId) === id);
			const ref = onMark || picked;
			if (!ref || !sent || !sent.look || 'original' === sent.look || mediaEditOf(ref).look !== sent.look) {
				return;
			}
			ref.edit = Object.assign(mediaEditOf(ref), { look: 'original' });
			const key = onMark ? 'existing:' + onMark.id : 'file:' + picked.id;
			CreateScreen.patchTile(key);
			MediaSheet.syncEdit(key);
			dropped++;
		});
		return dropped;
	}

	// What the person is told about them.
	function looksNotMadeMessage(count) {
		return sprintf(
			/* translators: %d: how many photos */
			_n(
				"The filter couldn't be added to %d photo.",
				"The filter couldn't be added to %d photos.",
				count,
				'daymark'
			),
			count
		);
	}

	// The site refused one of the composer's files (its type or size, see
	// isRefusedUpload()): take it out of the Mark and say why. Left in, it
	// would fail on every try, and leaving the composer would queue a
	// draft that never saves. Files that failed for any other reason stay,
	// since uploads retry those on their own.
	function removeRefusedFile(entry, reason) {
		entry.removed = true;
		if (entry.url) {
			URL.revokeObjectURL(entry.url);
		}
		state.files = state.files.filter((f) => f !== entry);
		state.primaryType = effectiveType();
		const message = sprintf(
			/* translators: 1: file name, 2: the site's reason, a full sentence such as "File type not allowed." */
			__('Removed %1$s. %2$s', 'daymark'),
			entry.file ? entry.file.name : '',
			reason || __('This site does not accept this file.', 'daymark')
		);
		const status = root.querySelector('[data-create-status]');
		if (status) {
			// The Mark's type can change with it (a photo Mark whose only
			// photo is gone is a Note), and its destinations with the type.
			CreateScreen.refreshMedia();
		}
		// Added to what the status line already says, since several files
		// can be refused at once (and the HEIC note can already be there).
		const join = (before) => (before ? before + ' ' + message : message);
		if (status) {
			status.textContent = join(status.textContent);
		} else {
			// Shown the next time the composer opens.
			state.composerNotice = join(state.composerNotice);
		}
		// Save the Mark again without the file.
		scheduleAutosave();
	}

	function scheduleAutosave() {
		clearTimeout(autosaveState.timer);
		autosaveState.timer = setTimeout(runAutosave, AUTOSAVE_DEBOUNCE_MS);
	}

	// --- Quiet AI tag suggestion ---
	//
	// "Leverage AI to generate tags. Don't make users fill those in." A
	// background, invisible counterpart to the manual "AI Assist" sheet's
	// own tag suggestions: no spinner, no toast, never interrupts, never
	// blocks Publish (it's simply not awaited by anything in the publish
	// path). Fires at most once per composing session — the moment it
	// successfully applies a result, state.tags is no longer empty, which
	// is itself the guard against firing again.
	const QUIET_TAGS_DEBOUNCE_MS = 2500; // Mirrors AUTOSAVE_DEBOUNCE_MS.
	let quietTagsTimer = null;
	let quietTagsInFlight = false;

	// Whether the composer may send the draft to the AI provider without a
	// tap (Settings -> Daymark -> Data & privacy, "Suggest with AI
	// automatically"). When false, AI only runs from an AI button.
	function aiAutoSuggest() {
		return !!(config.ai && config.ai.available && config.ai.autoSuggest !== false);
	}

	function scheduleQuietTagSuggestion() {
		if (!aiAutoSuggest() || state.tagsEdited || state.tags.length) {
			return; // Not allowed, or the author already has tags.
		}
		clearTimeout(quietTagsTimer);
		quietTagsTimer = setTimeout(runQuietTagSuggestion, QUIET_TAGS_DEBOUNCE_MS);
	}

	async function runQuietTagSuggestion() {
		if (quietTagsInFlight || state.tagsEdited || state.tags.length) {
			return;
		}
		// Same grounding bar as the manual AI Assist sheet/describe_context():
		// a caption, or at least one picked media file.
		if (!state.caption.trim() && !state.files.length) {
			return;
		}
		const generation = composerGeneration;
		quietTagsInFlight = true;
		try {
			const result = await apiPost('ai/tags', {
				text: state.caption,
				primary_type: effectiveType(),
				transcript: state.transcript || '',
			});
			// The composer may have moved on to a different Mark entirely, or
			// the author may have added/accepted tags themselves while this
			// was in flight — either way, never stomp on the current state.
			if (generation !== composerGeneration || state.tagsEdited || state.tags.length) {
				return;
			}
			const tags = Array.isArray(result.tags) ? result.tags.map((t) => String(t)) : [];
			if (!tags.length) {
				return;
			}
			state.tags = tags;
			state.tagsAutoSuggested = true;
			// Keep the AI Assist sheet in sync if it happens to already be
			// open, reusing its own render call rather than duplicating it.
			if (AIAssistSheet.el && !AIAssistSheet.el.hidden) {
				AIAssistSheet.tags = tags.slice();
				AIAssistSheet.renderTags();
			}
			// Same for the composer's Tags section.
			PublishControls.refreshTags();
		} catch (err) {
			// Best-effort and invisible — never surface an error here.
		} finally {
			quietTagsInFlight = false;
		}
	}

	// Publish/Save as Draft must never race an autosave upload that's
	// already in flight for the same file: buildMarkPayload() only skips a
	// file once entry.uploadedId is set, and that ID isn't known until the
	// autosave request resolves, so tapping Publish mid-upload would re-send
	// the same blob (attaching it twice, or — if this is the first autosave
	// and the draft post doesn't exist server-side yet — creating a second,
	// separate post). This is a no-op when nothing is saving; otherwise it
	// waits out the current run and any chained retry (see runAutosave()'s
	// pendingRetry) before returning.
	async function waitForPendingAutosave() {
		while (autosaveState.saving) {
			await autosaveState.inFlight;
		}
	}

	// Effective Mark type: what the Mark's media make it (typeForMedia(),
	// the same rule the server's detect_primary_type() follows), counting
	// a saved draft's attached media and the new picks together; with no
	// media, the Home launcher's chosen type (if any), else a Note. The
	// server recomputes authoritatively on save.
	//
	// A reopened draft keeps its stored type until its media change, since
	// the stored type may come from a launcher choice the media alone
	// can't show (an Image Mark saved with only a caption). A Mark reopened
	// from the queue without its list of attached media (one queued before
	// the list was stored, editing.partialMedia) keeps its stored type
	// until a file is picked, and then counts only what it can see.
	//
	// Checkin is the one deliberate exception (issue #424): once declared —
	// via a fresh Checkin launcher entry or a resumed Checkin draft — it
	// never gets reclassified by attached media the way every other type
	// does. A checkin's own point is the place; an optional photo/video
	// showing where you are ("see it's me at the Leaning Tower of Pisa!")
	// is real, additional content, not a competing type — the server's own
	// detect_primary_type() already honors this same override for a
	// checkin+media publish, so the composer's own type badge/Place field
	// must agree throughout the session rather than silently flipping to
	// Image/Video/Gallery the instant a file is picked.
	function effectiveType() {
		const editing = state.editing;
		const declaredType = editing ? editing.type : state.pendingType;
		if ('checkin' === declaredType) {
			return 'checkin';
		}
		if (!editing) {
			return state.files.length ? detectType(state.files) : state.pendingType || 'note';
		}
		if (!state.files.length && (!editing.mediaRemoved || editing.partialMedia)) {
			return editing.type;
		}
		const kinds = (Array.isArray(editing.media) ? editing.media : [])
			.map((item) => item.kind)
			.concat(state.files.map((entry) => entry.kind || fileKind(entry.file)));
		return kinds.length ? typeForMedia(kinds) : state.pendingType || 'note';
	}

	// Per-type Title-field policy from the server ('optional' | 'hidden').
	// Any unknown type is treated as 'hidden' so the field never leaks onto a
	// type the server did not mark optional.
	const titlePolicy = config.titlePolicy || {};

	function titlePolicyFor(type) {
		return titlePolicy[type] === 'optional' ? 'optional' : 'hidden';
	}

	// Whether the composer should surface the optional Title field for the
	// current effective type (audio/video by default).
	function titleFieldShown() {
		return titlePolicyFor(effectiveType()) === 'optional';
	}

	// Whether the composer should surface the Transcript field. Unlike the
	// Title field there's no server-side policy to consult — a transcript
	// only ever makes sense for a Mark carrying a spoken audio track, so
	// this is a direct type check.
	function transcriptFieldShown() {
		const type = effectiveType();
		return type === 'audio' || type === 'video';
	}

	// The picked audio/video file "Generate transcript" would transcribe, or
	// null when there isn't one. entry.file (the real Blob) stays available
	// client-side for the whole composer session regardless of whether
	// autosave has already uploaded it (autosave only ever adds
	// entry.uploadedId, never clears entry.file — see runAutosave()), so
	// this works the same whether or not the file has been autosaved yet.
	// Editing an existing Mark with no newly picked file has no local bytes
	// left to send — its already-published attachment isn't a candidate.
	function transcriptSourceEntry() {
		return state.files.find((entry) => entry.kind === 'audio' || entry.kind === 'video') || null;
	}

	// Fetches a draft and populates the composer's state for it — shared by
	// openDraft() and openDraftAndPublish() (issue #265, which opens the
	// composer with its Publish button focused), so the two entry points
	// can never populate state differently.
	async function loadDraftIntoState(id) {
		const mark = await apiGet('marks/' + id);
		setAsideComposer();
		state.resumed = true;
		state.editing = {
			id: mark.id,
			type: mark.type || 'note',
			media: Array.isArray(mark.media) ? mark.media : [],
			// A Mark set to go out later, not a draft.
			scheduled: 'future' === mark.status,
		};
		state.publishAt = state.editing.scheduled ? mark.date_gmt || '' : '';
		state.publishLater = !!state.publishAt;
		state.caption = mark.caption || '';
		// Preserve the draft's existing title: seed the field and mark it done
		// so the AI prefill never overwrites a title the author already has.
		state.title = mark.title || '';
		state.titleStatus = 'done';
		state.titleEdited = false;
		state.transcript = mark.transcript || '';
		state.transcriptStatus = state.transcript ? 'done' : 'idle';
		state.transcriptEdited = false;
		state.placeName = mark.place_name || '';
		state.placeNameStatus = state.placeName ? 'done' : 'idle';
		state.placeNameEdited = false;
		// A Check In draft keeps where it was, so its next save doesn't take
		// the map out of the post, and turning Place off and on doesn't swap
		// in where the phone is now.
		if ('checkin' === mark.type && mark.location) {
			state.location = { lat: mark.location.lat, lng: mark.location.lng };
			state.locationRequested = true;
		}
		state.targets = Array.isArray(mark.targets) ? mark.targets.slice() : [];
		state.categories = Array.isArray(mark.categories) ? mark.categories.map(Number) : [];
		// The draft's saved lists are what the site will use, so every save
		// sends them, even when you untick the last one.
		state.selectionLoaded = true;
		// Every save now replaces the draft's tags with this list, so it
		// has to start from what the draft already has.
		state.tags = Array.isArray(mark.tags) ? mark.tags.map((t) => String(t)) : [];
		state.tagsAutoSuggested = false;
		state.helpers = Array.isArray(mark.helpers) ? mark.helpers.slice() : defaultHelpers();
		state.primaryType = state.editing.type;
		// No cached title to show for a resumed draft — the chip falls back
		// to the URL itself (see CreateScreen.render()).
		state.replyTo = mark.in_reply_to ? { url: mark.in_reply_to, title: '' } : null;
		return mark;
	}

	// Load a draft into the composer for continued editing.
	async function openDraft(id) {
		await loadDraftIntoState(id);
		navigate('#create');
	}

	// "Publish" from a draft's ⋯ menu (issue #265): opens the draft in the
	// composer like openDraft() does, with focus on its Publish button
	// instead of the heading, so one more tap publishes it. A draft with
	// nothing to publish yet (no caption, no media) opens as usual.
	let composerFocusPublish = false;

	async function openDraftAndPublish(id) {
		await loadDraftIntoState(id);
		// For a scheduled Mark this is "Publish now": the time is set aside,
		// so the button publishes at once. Leaving without tapping it
		// changes nothing.
		state.publishLater = false;
		composerFocusPublish = hasComposerContent();
		navigate('#create');
	}

	// "Change" on the Scheduled message, and "Change time" in a scheduled
	// Mark's ⋯ menu: the composer, with the When fold open.
	let composerOpenWhen = false;

	async function openScheduledMark(id) {
		await loadDraftIntoState(id);
		composerOpenWhen = true;
		navigate('#create');
	}

	// "Cancel schedule" in a scheduled Mark's ⋯ menu: it becomes a draft
	// again, with nothing else changed.
	async function cancelSchedule(id) {
		try {
			await apiPost('marks/' + id + '/unschedule', {});
			showMessage({ key: 'unschedule', text: __('Moved to Drafts.', 'daymark') });
		} catch (err) {
			showMessage({
				key: 'unschedule',
				text: sprintf(
					/* translators: %s: error message */
					__("Couldn't cancel the schedule: %s", 'daymark'),
					err.message
				),
				error: true,
			});
		}
		HomeScreen.refreshDraftsRow();
		MeScreen.refreshDrafts();
	}

	// Whether the composer currently has enough to publish: a caption, a
	// newly picked file, or (a draft resumed via loadDraftIntoState())
	// already-attached media — the last of these was missing from this
	// check for a long time (issue #265), so a media-only draft with no
	// caption couldn't be published.
	function hasComposerContent() {
		return (
			Boolean(state.caption.trim()) ||
			state.files.length > 0 ||
			Boolean(state.editing && state.editing.media && state.editing.media.length) ||
			// Reopened from the queue without its list of media, which the
			// Mark may still have on the site (see openPendingMark()).
			Boolean(state.editing && state.editing.partialMedia) ||
			('checkin' === effectiveType() && Boolean(state.placeName.trim()))
		);
	}

	// --- The caption box: it grows with its text, and counts a Note ---
	//
	// The composer's caption box grows as you type, up to half the screen
	// (the max-height on .daymark-textarea--grow), instead of scrolling
	// inside its first four lines. On a Note, a quiet line under it counts
	// down from 300 characters, the length of one Bluesky post, and past
	// that says the Note will go to Bluesky as a link. It's the block
	// editor's Note length count: both use window.daymarkNoteMeasure
	// (assets/note-length.js), so a Note counts the same in either place.
	const noteLengthConfig = config.noteLength || {};
	const NOTE_LENGTH_LIMIT = Math.max(1, parseInt(noteLengthConfig.limit, 10) || 300);
	// How the Note measured last time ('short' or 'long'), so a screen
	// reader hears about it only when it crosses the limit, not on each key.
	let noteLengthForm = null;

	/**
	 * Sets the caption box's height to fit its text. The max-height in CSS
	 * stops it at half the screen, where it scrolls again. Measuring first
	 * shrinks the box, which can move the page, so the page's scroll
	 * position is put back afterwards.
	 *
	 * @param {HTMLTextAreaElement|null} field The caption box.
	 */
	function fitCaptionField(field) {
		if (!field || !field.isConnected) {
			return;
		}
		const scrollX = window.scrollX;
		const scrollY = window.scrollY;
		field.style.height = 'auto';
		const style = window.getComputedStyle(field);
		const borders = (parseFloat(style.borderTopWidth) || 0) + (parseFloat(style.borderBottomWidth) || 0);
		field.style.height = field.scrollHeight + borders + 'px';
		// Hidden while everything fits, so no scrollbar flickers in as the
		// box grows; back to scrolling once it reaches its max-height.
		field.style.overflowY = field.scrollHeight > field.clientHeight + 1 ? 'auto' : 'hidden';
		if (window.scrollX !== scrollX || window.scrollY !== scrollY) {
			window.scrollTo(scrollX, scrollY);
		}
	}

	/**
	 * What a screen reader hears when a Note crosses the limit. The same
	 * sentences as the block editor's counter.
	 *
	 * @param {string} form 'short' or 'long'.
	 * @return {string} The sentence.
	 */
	function noteShareText(form) {
		if (noteLengthConfig.atmosphere) {
			return 'short' === form
				? __('Posts to Bluesky as a regular post, without a title.', 'daymark')
				: __('Posts to Bluesky as a link card to this post, not its full text.', 'daymark');
		}
		return 'short' === form
			? __('Short enough to share as one social post, without a title.', 'daymark')
			: __('Too long for one Bluesky post. Sharing tools may share a link to it instead.', 'daymark');
	}

	/**
	 * Shows or updates the Note length line under the caption box, and hides
	 * it for any other kind of Mark. A Note has no images, so only its text
	 * counts.
	 */
	function refreshNoteLength() {
		const line = root.querySelector('[data-note-length]');
		const field = root.querySelector('#daymark-caption');
		if (!line || !field) {
			return;
		}
		const measure = window.daymarkNoteMeasure;
		if ('note' !== effectiveType() || !measure) {
			line.hidden = true;
			line.textContent = '';
			field.removeAttribute('aria-describedby');
			noteLengthForm = null;
			return;
		}
		const result = measure.measureNote(state.caption, [], NOTE_LENGTH_LIMIT);
		const over = result.remaining < 0;
		const count = over
			? sprintf(
					/* translators: %d: number of characters over the limit. */
					_n('%d character over', '%d characters over', -result.remaining, 'daymark'),
					-result.remaining
			  )
			: sprintf(
					/* translators: %d: number of characters left before the limit. */
					_n('%d character left', '%d characters left', result.remaining, 'daymark'),
					result.remaining
			  );
		const label = over
			? noteLengthConfig.atmosphere
				? __('Shared to Bluesky as a link', 'daymark')
				: __('Too long for one Bluesky post', 'daymark')
			: '';
		line.classList.toggle('is-over', over);
		line.innerHTML =
			(label ? `<span class="daymark-notelength__label">${esc(label)}</span>` : '') +
			`<span class="daymark-notelength__count">${esc(count)}</span>`;
		line.hidden = false;
		field.setAttribute('aria-describedby', line.id);
		if (noteLengthForm && noteLengthForm !== result.form) {
			announce(noteShareText(result.form));
		}
		noteLengthForm = result.form;
	}

	// Loading placeholders, drawn in the shape of what replaces them, so a
	// list settles into place instead of swapping grey bars for something
	// else. `shape` is the kind of row the list holds:
	//   card         a Timeline card beside the rail's icon column
	//   notification an avatar and two lines
	//   site         a followed site: its icon and name
	//   connection   a row of Me's Connections card
	// A card placeholder uses the real icon column, so the Timeline's rail
	// and sunrise are already there when the posts arrive.
	function skeletonRows(count, shape) {
		const bone = (part) => `<span class="daymark-bone daymark-bone--${part}"></span>`;
		const rows = {
			card: isCompactList()
				? bone('title')
				: bone('title') + bone('line') + bone('meta'),
			notification: `${bone('avatar')}<span class="daymark-skeleton__text">${bone('line')}${bone('meta')}</span>`,
			site: bone('site') + bone('title'),
			connection: `${bone('dot')}<span class="daymark-skeleton__text">${bone('title')}${bone('meta')}</span>`,
		};
		const row =
			'card' === shape
				? `<div class="daymark-skeleton daymark-skeleton--card" aria-hidden="true"><span class="daymark-recent__leadcol">${bone(
						'icon'
				  )}<span class="daymark-recent__typeicon"></span></span><span class="daymark-skeleton__card">${rows.card}</span></div>`
				: `<div class="daymark-skeleton daymark-skeleton--${shape}" aria-hidden="true">${rows[shape]}</div>`;
		return row.repeat(count);
	}

	// The post view's placeholder: a block for the picture when the post
	// has one, then lines of text: a post with its own title is usually an
	// article, one without is usually a line or two.
	function postSkeletonHtml(item) {
		const picture = item.featured_image_url || item.thumbnail;
		const lines = item.title && !item.title_from_caption ? 8 : 2;
		return `<div class="daymark-skeleton daymark-skeleton--post" aria-hidden="true">${
			picture ? '<span class="daymark-bone daymark-bone--picture" data-skeleton-picture></span>' : ''
		}<span class="daymark-skeleton__body">${'<span class="daymark-bone daymark-bone--line"></span>'.repeat(
			lines
		)}</span></div><span class="daymark-visually-hidden">${esc(__('Loading post', 'daymark'))}</span>`;
	}

	// The real size of each card picture this session has shown, by its
	// address, so opening that post can hold the right amount of room for
	// the picture before it loads.
	const pictureSizes = new Map();
	document.addEventListener(
		'load',
		(event) => {
			const img = event.target;
			if (
				img instanceof HTMLImageElement &&
				img.naturalWidth &&
				img.naturalHeight &&
				img.classList.contains('daymark-recent__thumb')
			) {
				pictureSizes.set(img.getAttribute('src'), { width: img.naturalWidth, height: img.naturalHeight });
			}
		},
		true
	);

	// --- API helpers ---

	async function readError(res) {
		let message = sprintf(
			/* translators: %d: HTTP status code */
			__('Request failed (%d)', 'daymark'),
			res.status
		);
		let code = '';
		let data = null;
		try {
			const body = await res.json();
			if (body && body.message) {
				message = body.message;
			}
			if (body && body.code) {
				code = String(body.code);
			}
			if (body && body.data && typeof body.data === 'object') {
				data = body.data;
			}
		} catch (err) {
			// Keep the generic message.
		}
		const error = new Error(message);
		error.status = res.status;
		// WP core's own machine-readable error code (e.g.
		// 'rest_cookie_invalid_nonce') — exposed so a caller can recognize a
		// specific failure without matching on the human-readable message
		// text, which isn't meant to be parsed (see isAuthExpiredError()).
		error.code = code;
		// Some WP_Error responses (e.g. the subscription manual-refresh
		// cooldown) attach a retry_after (seconds) — exposed here so a
		// caller can distinguish "rate limited, try again later" from any
		// other failure without parsing the message text.
		if (data && typeof data.retry_after !== 'undefined') {
			error.retryAfter = Number(data.retry_after);
		}
		// The rest of the error's data (e.g. an upload's `received` offset,
		// or the `post_id` of a Mark that already holds a file).
		error.data = data;
		return error;
	}

	// A stale nonce baked into the app-shell page at load time (e.g. a
	// home-screen-installed PWA resumed from a long background suspension
	// instead of a fresh navigation) fails every REST call with WP core's
	// own 'rest_cookie_invalid_nonce' error — a real, actionable "your
	// session expired, reload" case, not a generic request failure. Callers
	// that surface API errors to the user check this first so they can show
	// something a reader can actually act on instead of a raw WP error
	// string like "Cookie check failed."
	function isAuthExpiredError(err) {
		return Boolean(err) && 'rest_cookie_invalid_nonce' === err.code;
	}

	function authExpiredErrorHtml() {
		return (
			'<p class="daymark-error" role="alert">' +
			esc(__('Your session has expired.', 'daymark')) +
			' <button type="button" class="daymark-btn--text daymark-btn" data-reload-app>' +
			esc(__('Reload', 'daymark')) +
			'</button></p>'
		);
	}

	async function apiGet(path) {
		const res = await fetch(config.restUrl + path, {
			headers: { 'X-WP-Nonce': config.nonce },
			credentials: 'same-origin',
		});
		if (!res.ok) {
			throw await readError(res);
		}
		return res.json();
	}

	// Like apiGet(), plus the X-WP-Total header (null when absent) for a
	// request that asked for a count (GET /timeline?count=1).
	async function apiGetWithTotal(path) {
		const res = await fetch(config.restUrl + path, {
			headers: { 'X-WP-Nonce': config.nonce },
			credentials: 'same-origin',
		});
		if (!res.ok) {
			throw await readError(res);
		}
		const header = res.headers.get('X-WP-Total');
		const total = null === header ? null : Number(header);
		return { data: await res.json(), total: Number.isFinite(total) ? total : null };
	}

	// The message an infinite-scroll list shows when its next page fails to
	// load, instead of stopping silently. `retry` is the data attribute its
	// screen listens for.
	function loadMoreErrorHtml(retryAttr) {
		return `<span>${esc(__("Couldn't load more.", 'daymark'))}</span> <button type="button" class="daymark-btn daymark-btn--text" ${retryAttr}>${esc(
			__('Retry', 'daymark')
		)}</button>`;
	}

	async function apiPost(path, data) {
		const res = await fetch(config.restUrl + path, {
			method: 'POST',
			headers: {
				'X-WP-Nonce': config.nonce,
				'Content-Type': 'application/json',
			},
			credentials: 'same-origin',
			body: JSON.stringify(data),
		});
		if (!res.ok) {
			throw await readError(res);
		}
		return res.json();
	}

	async function apiUpload(path, formData) {
		const res = await fetch(config.restUrl + path, {
			method: 'POST',
			headers: { 'X-WP-Nonce': config.nonce },
			credentials: 'same-origin',
			body: formData,
		});
		if (!res.ok) {
			throw await readError(res);
		}
		return res.json();
	}

	async function apiDelete(path) {
		const res = await fetch(config.restUrl + path, {
			method: 'DELETE',
			headers: { 'X-WP-Nonce': config.nonce },
			credentials: 'same-origin',
		});
		if (!res.ok) {
			throw await readError(res);
		}
		return res.json();
	}

	/**
	 * Trailing debounce: coalesce rapid calls (e.g. search keystrokes) into
	 * one call after the delay.
	 */
	function debounce(fn, wait) {
		let timer = null;
		return function (...args) {
			if (timer) {
				clearTimeout(timer);
			}
			timer = setTimeout(() => {
				timer = null;
				fn.apply(this, args);
			}, wait);
		};
	}

	/**
	 * Wires one capture-phase document click+keydown pair that closes any
	 * number of open disclosures on an outside click or Escape — the
	 * convention already used by the per-item menu and the launcher, now
	 * shared with search and the reply box. Call again on re-render; a
	 * previous pair is removed first so listeners never stack across
	 * repeated renders of the same view.
	 *
	 * The current pair lives in module-level state (`dismissClickHandler` /
	 * `dismissKeyHandler`), not on `owner` — only one screen is ever showing
	 * at a time, so only one pair should ever be attached to `document` at a
	 * time. `showScreen()` clears that same state before swapping screens,
	 * which is what keeps an outgoing screen's pair from outliving its own
	 * markup; see the router section below.
	 *
	 * Each item's `close` must be idempotent (safe to call whether or not
	 * it's currently open) — an outside click calls every item's `close`
	 * unconditionally, same as Escape does. `isOpen`/`focus` are optional
	 * and Escape-only: when both are given and `isOpen()` is true, `focus()`
	 * is evaluated — and its returned element focused — right *before*
	 * `close()` runs, since a query like "which toggle is currently
	 * expanded" can no longer answer that once `close()` has already
	 * cleared it. Escape elsewhere on the page never steals focus into
	 * something that was already closed, since `focus()` is skipped
	 * entirely when `isOpen()` is false.
	 *
	 * @param {object} owner Unused by this function itself; kept in the call
	 *   signature so each call site still reads as "this view's disclosures"
	 *   at a glance.
	 * @param {Array<{selector: string, close: Function, isOpen?: Function, focus?: Function}>} items
	 *   `selector` marks the disclosure's own trigger + panel — a click inside it is
	 *   never treated as "outside".
	 */
	function bindDismissible(owner, items) {
		clearDismissible();

		dismissClickHandler = (event) => {
			items.forEach((item) => {
				if (!event.target.closest || !event.target.closest(item.selector)) {
					item.close();
				}
			});
		};

		dismissKeyHandler = (event) => {
			if ('Escape' !== event.key) {
				return;
			}
			items.forEach((item) => {
				const wasOpen = item.isOpen ? item.isOpen() : false;
				const focusTarget = wasOpen && item.focus ? item.focus() : null;
				item.close();
				if (focusTarget) {
					focusTarget.focus();
				}
			});
		};

		document.addEventListener('click', dismissClickHandler, true);
		document.addEventListener('keydown', dismissKeyHandler, true);
	}

	/**
	 * Removes the currently-attached `bindDismissible()` pair, if any. Safe
	 * to call with nothing attached — every screen's `close()` needs its own
	 * subtree to exist to do anything, so a stale pair left running against
	 * the wrong screen is a landmine (see issue #64), not just noise.
	 */
	function clearDismissible() {
		if (dismissClickHandler) {
			document.removeEventListener('click', dismissClickHandler, true);
			document.removeEventListener('keydown', dismissKeyHandler, true);
		}
		dismissClickHandler = null;
		dismissKeyHandler = null;
	}

	// --- Screen router ---

	let SCREENS = {};

	// Where each screen sits in the browser's history. The router stamps
	// every history entry it shows with a position, one more than the
	// screen before it; an entry keeps its stamp, so Back and Forward
	// restore it. That lets Publish close the composer by stepping back
	// exactly as far as it took to get there (usually one or two steps),
	// instead of adding the Timeline as a new entry on top: Back from the
	// Timeline then leaves the app as it did before you wrote anything.
	// `composerOrigin` is the screen and position the composer was opened
	// from; `lastMainScreen` is the last of the four bottom-nav screens
	// shown, used when the composer was opened some other way (a share,
	// an admin bar link, a reload).
	const MAIN_SCREENS = ['#home', '#explore', '#notifications', '#me'];
	const RETURN_SCREENS = MAIN_SCREENS;
	const COMPOSER_SCREENS = ['#create'];
	let historyPosition = -1;
	let currentScreen = null;
	let lastMainScreen = null;
	// Counts screens shown. A timer set before stepping back through
	// history compares it to see whether any screen changed since: a
	// history position alone can repeat (back, then forward again).
	let screensShown = 0;
	let composerOrigin = null;
	// Set when Publish returns to Home, so the Timeline opens at the top,
	// where the new Mark is, instead of at the saved reading position.
	let homeStartAtTop = false;

	function stampHistoryEntry(position, hash) {
		const current = window.history.state;
		const next = Object.assign({}, current && 'object' === typeof current ? current : {}, {
			daymarkPos: position,
		});
		if (hash) {
			window.history.replaceState(next, '', hash);
		} else {
			window.history.replaceState(next, '');
		}
	}

	function stampedHistoryPosition() {
		const current = window.history.state;
		return current && 'object' === typeof current && Number.isFinite(current.daymarkPos)
			? current.daymarkPos
			: null;
	}

	// The one `bindDismissible()` listener pair currently attached to
	// `document`, or `null`/`null` when nothing is. Shared across every
	// screen (not stashed per-controller) precisely because only one
	// screen is ever showing at a time — see `bindDismissible()` above for
	// why, and `showScreen()` below for where this gets cleared on every
	// screen swap.
	let dismissClickHandler = null;
	let dismissKeyHandler = null;

	function navigate(hash) {
		if (window.location.hash === hash) {
			showScreen(hash);
		} else {
			window.location.hash = hash;
		}
	}

	function showScreen(hash) {
		// Publishing used to be a second screen; an old link to it (a
		// bookmark, a reload) opens the composer, where Publish is now.
		if ('#publish' === hash) {
			hash = '#create';
		}
		// Search used to be a tab of its own; it now lives at the top of
		// Explore, so an old link or bookmark to it opens Explore.
		if ('#search' === hash) {
			hash = '#explore';
		}
		let target = SCREENS[hash] ? hash : '#home';

		// Guards: never land on screens whose state is missing.
		if (target === '#success' && !state.lastPublish) {
			target = '#home';
		}
		if (target === '#post' && !pendingPostView) {
			target = '#home';
		}
		if (target === '#reblog' && !pendingReblog) {
			target = '#home';
		}

		const previous = currentScreen;
		const previousPosition = historyPosition;

		if (feedSnapshot && target !== '#post' && target !== '#reblog' && target !== feedSnapshot.hash) {
			feedSnapshot = null;
		}

		// Leaving the composer any way but Publish (Back, a tab, the
		// Timeline link) keeps what you wrote as a draft and says so; see
		// leaveComposer(). Before the next screen renders, so a Home that
		// lists drafts already counts this one.
		// A recording waiting to be added goes into the Mark first (see
		// RecorderSheet.keepForLeave()).
		if (COMPOSER_SCREENS.includes(previous)) {
			RecorderSheet.keepForLeave();
		}
		if (COMPOSER_SCREENS.includes(previous) && !COMPOSER_SCREENS.includes(target)) {
			leaveComposer();
		}

		// Leaving a reblog reopened from the queue without publishing it:
		// the queue skipped it while it was open (see flushOfflineQueue()),
		// so send it now if the connection is back.
		if ('#reblog' === previous && '#reblog' !== target && ReblogScreen.queueId && navigator.onLine) {
			setTimeout(() => flushOfflineQueue().catch(() => {}), 0);
		}

		AIAssistSheet.hide(false);
		DestinationsSheet.hide(false);
		MediaSheet.hide(false);
		RecorderSheet.hide(false);
		// The outgoing screen's `bindDismissible()` pair (if it registered
		// one at all) targets DOM that's about to be replaced wholesale
		// below — clear it unconditionally so it never keeps firing against
		// whichever screen loads next (issue #64). The next screen re-arms
		// its own pair, if it needs one, from its own `bindEvents()`/`init()`.
		clearDismissible();

		const controller = SCREENS[target];
		root.innerHTML = controller.render();
		// Every screen opens at its top. Its placeholders can be as tall as
		// the screen being left, so the old scroll position would otherwise
		// carry over. init() then moves to a saved place, where there is one.
		window.scrollTo(0, 0);
		if (controller.bindEvents) {
			controller.bindEvents();
		}
		if (controller.init) {
			controller.init();
		}

		document.body.className = 'daymark-app daymark-app--' + target.slice(1);

		// An entry Back or Forward returned to (or the current one, shown
		// again) keeps its stamp; a new one sits one step past the screen
		// before it.
		const stamped = stampedHistoryPosition();
		const position = null !== stamped ? stamped : previousPosition + 1;
		stampHistoryEntry(position, window.location.hash !== target ? target : '');

		if (COMPOSER_SCREENS.includes(target)) {
			if (!COMPOSER_SCREENS.includes(previous)) {
				composerOrigin = RETURN_SCREENS.includes(previous)
					? { hash: previous, position: previousPosition }
					: null;
			}
		} else {
			composerOrigin = null;
		}
		if (MAIN_SCREENS.includes(target)) {
			lastMainScreen = target;
		}
		currentScreen = target;
		screensShown++;
		historyPosition = position;

		// Focus management: move focus to the screen heading.
		const heading = root.querySelector('[data-daymark-focus]');
		if (heading) {
			heading.focus();
		}

		positionMessageBar();
		checkUnreadNotifications();
	}

	// The Notifications tab's unread mark used to be decided once, when the
	// page loaded. Re-check it (GET /notifications/status, which marks
	// nothing seen) when the app comes back to the foreground and when you
	// move between screens, at most once a minute, so replies that arrive
	// during a visit show up. The Notifications screen itself clears the flag.
	const UNREAD_CHECK_INTERVAL_MS = 60000;
	let lastUnreadCheck = Date.now();

	async function checkUnreadNotifications(force) {
		if (!config.nonce || config.offlineShell || !navigator.onLine) {
			return;
		}
		if (!force && Date.now() - lastUnreadCheck < UNREAD_CHECK_INTERVAL_MS) {
			return;
		}
		lastUnreadCheck = Date.now();
		try {
			const result = await apiGet('notifications/status');
			const hasUnread = !!(result && result.has_unread);
			if (!config.notifications) {
				config.notifications = {};
			}
			const changed = hasUnread !== !!config.notifications.hasUnread;
			config.notifications.hasUnread = hasUnread;
			if (changed) {
				updateUnreadDots();
			}
			if (result && 'number' === typeof result.unread_count) {
				updateAppBadge(result.unread_count);
			}
		} catch (err) {
			// Best effort: the mark just stays as it was.
		}
	}

	// Redraws the Notifications tab in the bottom nav from config.
	function updateUnreadDots() {
		root.querySelectorAll('.daymark-bottomnav__link[href="#notifications"]').forEach((link) => {
			const fresh = document.createElement('div');
			fresh.innerHTML = navLinkMarkup(NOTIFICATIONS_TAB, link.classList.contains('is-active')).trim();
			if (fresh.firstElementChild) {
				// Swapping the link out would drop keyboard focus from it.
				const focused = document.activeElement === link;
				link.replaceWith(fresh.firstElementChild);
				if (focused) {
					const next = root.querySelector('.daymark-bottomnav__link[href="#notifications"]');
					if (next) {
						next.focus({ preventScroll: true });
					}
				}
			}
		});
	}

	// The app badge: the number of unread notifications on the installed
	// app's icon, when the site turns it on (Settings -> Daymark ->
	// General, off by default). It is the Unread tab's count, set at boot,
	// on each unread check, and whenever the Notifications screen changes
	// what is read. Browsers without the Badging API, or an app that isn't
	// installed, simply show nothing. With the setting off, any badge an
	// earlier visit set is cleared once at boot. The Notifications tab
	// shows the same number (see notificationsNavMark()), so it is kept
	// on config and the tab is redrawn when it changes.
	function updateAppBadge(count) {
		const unread = Math.max(0, parseInt(count, 10) || 0);
		const enabled = !!(config.notifications && config.notifications.badge);
		if (config.notifications && unread !== config.notifications.unreadCount) {
			config.notifications.unreadCount = unread;
			updateUnreadDots();
		}
		if (!('setAppBadge' in navigator)) {
			return;
		}
		try {
			const result = enabled && unread > 0 ? navigator.setAppBadge(unread) : navigator.clearAppBadge();
			if (result && 'function' === typeof result.catch) {
				result.catch(() => {});
			}
		} catch (err) {
			// Best effort: a badge is never worth an error.
		}
	}

	// --- Shared: persistent bottom nav, feed-list rendering ---
	//
	// Timeline (Home), Explore, Notifications, and Me all share one footer:
	// four nav tabs flanking the +New launcher. Extracted here — rather than
	// left as HomeScreen methods — so every screen that needs it (not just
	// Home) can bind the same launcher/auto-hide/dismiss behavior against
	// its own screen object.

	// A one-shot filter handed to Explore's search right before
	// navigate('#explore') — e.g. "My marks" on Me, or a card's site icon —
	// the same pattern state.pendingType already uses for the Create
	// composer. ExploreScreen.init() consumes and clears it.
	let searchPreset = null;

	// '#explore' when the People row's "See all" was just tapped: the
	// Following page then goes Back to Explore, not to Me. One-shot, like
	// searchPreset.
	let followingReturnTo = '';

	// One-shot: set when Home's drafts row is tapped, so the Me screen
	// scrolls its Drafts list into view instead of opening at the top.
	let meShowDrafts = false;

	// Home's one-line pointer to your drafts. Drafts used to render as full
	// cards above the Timeline, where a few photo drafts could push the feed
	// several screens down. Now Home shows a count, and the drafts
	// themselves (with Edit, Publish, and Delete) live on the Me screen.
	// `count` is how many came back from a request for DRAFTS_ROW_PROBE
	// items, so one more than DRAFTS_ROW_MAX reads as "10+".
	const DRAFTS_ROW_MAX = 10;
	const DRAFTS_ROW_PROBE = DRAFTS_ROW_MAX + 1;

	function draftsRowLabel(count) {
		if (count > DRAFTS_ROW_MAX) {
			return sprintf(
				/* translators: %d: a number of drafts, shown as "10+ drafts" */
				__('%d+ drafts', 'daymark'),
				DRAFTS_ROW_MAX
			);
		}
		return sprintf(
			/* translators: %d: number of drafts */
			_n('%d draft', '%d drafts', count, 'daymark'),
			count
		);
	}

	const NOTIFICATIONS_TAB = {
		key: 'notifications',
		hash: '#notifications',
		label: __('Notifications', 'daymark'),
		glyph: NOTIFICATIONS_GLYPH,
	};

	// Explore includes Search (one tab, one icon), which left room for
	// Notifications in the bar; it used to be a bell in each header.
	const NAV_TABS = [
		{ key: 'home', hash: '#home', label: __('Timeline', 'daymark'), glyph: TIMELINE_GLYPH },
		{ key: 'explore', hash: '#explore', label: __('Explore', 'daymark'), glyph: EXPLORE_GLYPH },
		NOTIFICATIONS_TAB,
		{ key: 'me', hash: '#me', label: __('Me', 'daymark'), glyph: ME_GLYPH },
	];

	// What the Notifications tab says is waiting. A site that shows the
	// unread count on the app's icon (Settings -> Daymark -> General) gets
	// the same number here, since it is already being counted; any other
	// site gets a dot when something arrived since the last visit, because
	// counting means reading the whole list. `mark` is the badge's markup
	// and `label` the tab's accessible name.
	function notificationsNavMark() {
		const notifications = config.notifications || {};
		const count = notifications.badge ? Math.max(0, parseInt(notifications.unreadCount, 10) || 0) : 0;
		if (count > 0) {
			return {
				mark: `<span class="daymark-bottomnav__count" aria-hidden="true">${esc(count > 99 ? '99+' : String(count))}</span>`,
				label: sprintf(
					/* translators: %d: number of unread notifications */
					_n('Notifications — %d unread', 'Notifications — %d unread', count, 'daymark'),
					count
				),
			};
		}
		if (notifications.hasUnread) {
			return {
				mark: '<span class="daymark-bottomnav__dot" aria-hidden="true"></span>',
				label: __('Notifications — unread replies', 'daymark'),
			};
		}
		return { mark: '', label: NOTIFICATIONS_TAB.label };
	}

	function navLinkMarkup(tab, isActive) {
		const unread = 'notifications' === tab.key ? notificationsNavMark() : null;
		const label = unread ? unread.label : tab.label;
		return `<a class="daymark-bottomnav__link${isActive ? ' is-active' : ''}" href="${esc(tab.hash)}" title="${esc(
			tab.label
		)}"${isActive ? ' aria-current="page"' : ''}><span class="daymark-bottomnav__icon">${navIcon(tab.glyph)}${
			unread ? unread.mark : ''
		}</span><span class="daymark-bottomnav__label" aria-hidden="true">${esc(
			tab.label
		)}</span><span class="daymark-visually-hidden">${esc(label)}</span></a>`;
	}

	// The persistent footer: Timeline/Explore flank one side of the +New
	// launcher, Notifications/Me the other — the launcher stays the visual
	// and structural center, never part of the tab list itself, so
	// active-tab styling can never land on it by accident. Its button has
	// the same hover title as a tab, so a mouse shows what the plus does.
	function navFooterMarkup(active) {
		const newMarkLabel = __('New Mark', 'daymark');
		const navLink = (tab) => navLinkMarkup(tab, tab.key === active);
		const before = NAV_TABS.slice(0, 2).map(navLink).join('');
		const after = NAV_TABS.slice(2).map(navLink).join('');
		const bubbles = LAUNCHER_TYPES.map(
			(type) =>
				`<button type="button" class="daymark-launcher__bubble" data-launcher-type="${type}" tabindex="-1" aria-hidden="true" aria-label="${esc(
					sprintf(
						/* translators: %s: Mark type label (e.g. "Image") */
						__('New %s Mark', 'daymark'),
						TYPE_LABELS[type]
					)
				)}">${launcherIcon(TYPE_ICONS[type])}<span class="daymark-launcher__label" aria-hidden="true">${esc(
					TYPE_LABELS[type]
				)}</span></button>`
		).join('');
		const launcher = `<div class="daymark-launcher" data-launcher>
			<div class="daymark-launcher__scrim" aria-hidden="true"></div>
			<div class="daymark-launcher__bubbles" data-launcher-bubbles>${bubbles}</div>
			<button type="button" class="daymark-launcher__btn" data-action="new-mark" aria-label="${esc(
				newMarkLabel
			)}" title="${esc(newMarkLabel)}" aria-expanded="false">${launcherIcon(PLUS_GLYPH)}</button>
		</div>`;
		return `<footer class="daymark-homefooter"><nav class="daymark-bottomnav" aria-label="Daymark">${before}${launcher}${after}</nav></footer>`;
	}

	// The Home launcher: tapping "+ New Mark" fans out Image/Video/Audio/
	// Note bubbles (icon-only arc); tapping a bubble seeds the composer's
	// pendingType and jumps to #create. `screen` is whichever screen object
	// owns the footer currently on the page (Home/Explore/Notifications/Me all
	// call this from their own bindEvents()) — its openLauncher/closeLauncher
	// and _launcherOpen get attached here, same as bindChromeAutoHide()
	// below and the per-item ⋯ menu convention (aria-expanded,
	// focus-first-item on open).
	function bindLauncher(screen) {
		const launcher = root.querySelector('[data-launcher]');
		if (!launcher) {
			return;
		}
		const btn = launcher.querySelector('[data-action="new-mark"]');
		const bubbles = launcher.querySelectorAll('[data-launcher-type]');
		const scrim = launcher.querySelector('.daymark-launcher__scrim');

		screen._launcherOpen = false;

		// Bubbles become clickable only once this fires — see the CSS
		// comment on `.is-open.is-settled .daymark-launcher__bubble`
		// for why that's driven by a JS timer rather than a CSS
		// transition-delay on pointer-events. 650ms covers the worst
		// case (the last bubble's own 0.2s delay + 0.42s transition,
		// 620ms, plus a small margin) — 0 for reduced motion, since
		// CSS already skips the travel entirely and there's nothing
		// to wait out.
		const prefersReducedMotion =
			window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		const SETTLE_MS = prefersReducedMotion ? 0 : 650;

		screen.openLauncher = () => {
			screen._launcherOpen = true;
			clearTimeout(screen._launcherSettleTimer);
			launcher.classList.remove('is-settled');
			launcher.classList.add('is-open');
			// The topbar's own z-index (needed to stay above scrolled
			// content while sticky) otherwise sits above the scrim, so it
			// stayed bright — and tappable — while everything else dimmed
			// and went inert. This drops it below the scrim's layer too,
			// for the same darkening and the same "inert until you close
			// the launcher" treatment as the rest of the page.
			root.classList.add('is-launcher-open');
			screen._launcherSettleTimer = setTimeout(() => {
				launcher.classList.add('is-settled');
			}, SETTLE_MS);
			btn.setAttribute('aria-expanded', 'true');
			bubbles.forEach((bubble) => {
				bubble.removeAttribute('tabindex');
				bubble.removeAttribute('aria-hidden');
			});
			// `preventScroll` matters here: a bubble sits well within
			// view the moment it fans out, but the browser's default
			// focus-triggered scrollIntoView can still nudge the page —
			// and that nudge is itself a real scroll, which trips the
			// "a real scroll closes the launcher" listener below,
			// closing the launcher it was just supposed to focus into.
			const first = bubbles[0];
			if (first) {
				first.focus({ preventScroll: true });
			}
		};

		screen.closeLauncher = () => {
			if (!screen._launcherOpen) {
				return;
			}
			screen._launcherOpen = false;
			clearTimeout(screen._launcherSettleTimer);
			launcher.classList.remove('is-open', 'is-settled');
			root.classList.remove('is-launcher-open');
			btn.setAttribute('aria-expanded', 'false');
			bubbles.forEach((bubble) => {
				bubble.setAttribute('tabindex', '-1');
				bubble.setAttribute('aria-hidden', 'true');
			});
		};

		btn.addEventListener('click', () => {
			if (screen._launcherOpen) {
				screen.closeLauncher();
			} else {
				// The first time, explain the launcher, then open it.
				maybeShowInteractionHintThen('launcher', btn, () => screen.openLauncher());
			}
		});

		// The scrim sits inside [data-launcher] (for stacking), so the
		// shared outside-click handler's closest() check treats a tap on
		// it as "inside" and leaves it alone — it needs its own listener.
		// `pointer-events: none` while closed keeps this scoped to only
		// when the scrim is actually showing.
		if (scrim) {
			scrim.addEventListener('click', () => screen.closeLauncher());
		}

		bubbles.forEach((bubble) => {
			bubble.addEventListener('click', () => {
				const type = bubble.getAttribute('data-launcher-type');
				screen.closeLauncher();
				// Not a bare reset: a Mark left in the composer is saved
				// first, with any file still uploading (see abandonComposer()).
				abandonComposer();
				state.pendingType = type;
				navigate('#create');
			});
		});
	}

	// Slide the footer (nav + launcher) out of view while scrolling down
	// through a screen's list, back in on scroll-up — reclaiming its height
	// for content without losing the controls. The header does the
	// opposite: it hides while scrolling up and reappears while scrolling
	// down, so the two chrome bars are never both reclaiming space at the
	// same time — scrolling down (reading further into the list) only
	// ever costs the footer's height, scrolling back up toward the top
	// only ever costs the header's. Removing the previous listener first
	// keeps these from stacking across repeated renders of the same
	// screen, same as the document click/keydown pair in
	// bindDismissible()/clearDismissible().
	function bindChromeAutoHide(screen) {
		const footer = root.querySelector('.daymark-homefooter');
		const header = root.querySelector('.daymark-topbar');
		if (!footer && !header) {
			return;
		}
		const launcher = footer && footer.querySelector('[data-launcher]');

		if (screen._onScroll) {
			window.removeEventListener('scroll', screen._onScroll);
		}
		if (screen._onChromeFocusIn) {
			if (footer) {
				footer.removeEventListener('focusin', screen._onChromeFocusIn);
			}
			if (header) {
				header.removeEventListener('focusin', screen._onChromeFocusIn);
			}
		}

		let lastY = window.scrollY;
		let ticking = false;
		let focusMoving = false;

		screen._onScroll = () => {
			if (ticking) {
				return;
			}
			ticking = true;
			window.requestAnimationFrame(() => {
				const y = window.scrollY;
				const delta = y - lastY;

				// Always show both near the top, regardless of direction.
				if (y < 80) {
					if (footer) {
						footer.classList.remove('is-footer-hidden');
					}
					if (header) {
						header.classList.remove('is-header-hidden');
					}
					lastY = y;
					ticking = false;
					return;
				}

				// The browser bringing a focused bar control into view, not
				// the reader scrolling (see _onChromeFocusIn below).
				if (focusMoving) {
					lastY = y;
					ticking = false;
					return;
				}

				// Ignore small jitters either direction so the chrome
				// doesn't flicker mid-scroll.
				if (Math.abs(delta) < 8) {
					ticking = false;
					return;
				}

				// A real scroll closes the launcher too, so its bubbles
				// never end up floating over a footer that just hid —
				// but only once it has actually settled. Mid fan-out,
				// bubbles are still `pointer-events: none` (see the CSS
				// comment on `.is-settled`), so a click there makes the
				// browser/automation retry its own scrollIntoView against
				// a still-animating target; that retry's scroll would
				// otherwise land right here and close the launcher out
				// from under itself before it ever became clickable.
				const launcherOpenAndSettled =
					launcher && launcher.classList.contains('is-settled');
				if (launcherOpenAndSettled && screen.closeLauncher) {
					screen.closeLauncher();
				}

				if (footer) {
					footer.classList.toggle('is-footer-hidden', delta > 0);
				}
				if (header) {
					header.classList.toggle('is-header-hidden', delta < 0);
				}
				lastY = y;
				ticking = false;
			});
		};

		// A keyboard user tabbing to a control in either bar must always
		// find it visible, regardless of scroll position — neither is ever
		// aria-hidden, so this just keeps sight in sync with focus.
		screen._onChromeFocusIn = () => {
			if (footer) {
				footer.classList.remove('is-footer-hidden');
			}
			if (header) {
				header.classList.remove('is-header-hidden');
			}
			// A bar still sliding in makes the browser scroll a little to
			// reach the control. That scroll lands within the next two
			// frames, and must not hide the bar again.
			focusMoving = true;
			window.requestAnimationFrame(() =>
				window.requestAnimationFrame(() => {
					focusMoving = false;
				})
			);
		};

		window.addEventListener('scroll', screen._onScroll, { passive: true });
		if (footer) {
			footer.addEventListener('focusin', screen._onChromeFocusIn);
		}
		if (header) {
			header.addEventListener('focusin', screen._onChromeFocusIn);
		}
	}

	// The one dismissible entry every nav-footer screen needs (outside
	// click/Escape closes the launcher, focus returns to its trigger) — a
	// screen with its own additional dismissible items (Home's item ⋯
	// menus) spreads this into its own bindDismissible() array alongside
	// them, since bindDismissible() replaces the whole set on each call.
	function navFooterDismissEntry(screen) {
		return {
			selector: '[data-launcher]',
			close: () => screen.closeLauncher(),
			isOpen: () => screen._launcherOpen,
			focus: () => root.querySelector('[data-action="new-mark"]'),
		};
	}

	// Wires the launcher and the header/footer scroll auto-hide for a
	// screen that has nothing else to add to bindDismissible() —
	// Explore/Me. Home and Notifications call bindLauncher()/bindChromeAutoHide()
	// directly instead, so it can merge navFooterDismissEntry() into its
	// own larger dismissible list.
	function bindNavFooter(screen) {
		bindLauncher(screen);
		bindChromeAutoHide(screen);
	}

	// The dismissible entry every feed-list screen (Home, Search) needs: an
	// outside click or Escape closes whichever ⋯ actions menu is open. A
	// Mark's or subscription post's site icon has no popover of its own to
	// close (see renderSiteIconButton() below) — a plain click fires
	// applySourceFilter() straight away — so this only ever needs to guard
	// the ⋯ menu's [data-menu] show/hide machinery, the routing popover's
	// [data-routing-panel] (issue #255), and the ⋯ overflow menu's
	// [data-overflow-panel] (issue #326), all closed together by
	// closeItemMenus(). Each toggle and its own panel live in different
	// parts of the item-wrap (see renderMarkItem()'s own comment on why),
	// so each pair is named directly here rather than a single shared
	// wrapper.
	function itemMenusDismissEntry() {
		return {
			selector:
				'[data-actions], [data-routing-toggle], [data-routing-panel], [data-overflow-toggle], [data-overflow-panel]',
			close: () => closeItemMenus(),
		};
	}

	// The site icon's one action, shared by a Mark's own icon and a
	// subscription post's site icon: filter Timeline down to just that
	// source. Hands the same source value the Source filter's <select>
	// already uses ('mine' or a subscription id) to Explore's search via
	// the same one-shot searchPreset handoff Me uses, rather than reaching
	// into a search bar that may not be on the calling screen.
	function applySourceFilter(value) {
		searchPreset = { source: value };
		navigate('#explore');
	}

	// The Source filter's <option>s: "All sites" and "My marks" always
	// render first, in that order; the per-subscription options appear
	// after them, alphabetized by their own displayed label, once the
	// subscriptions fetch below resolves.
	function sourceOptionsMarkup(subscriptions) {
		const list = Array.isArray(subscriptions) ? subscriptions : [];
		const subscriptionOptions = list
			.map((sub) => {
				const label = sub.site_title && sub.site_title.trim() ? sub.site_title : sub.site_url;
				return { id: sub.id, label };
			})
			.sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }))
			.map((sub) => `<option value="${esc(String(sub.id))}">${esc(sub.label)}</option>`)
			.join('');
		return `<option value="">${esc(__('All sites', 'daymark'))}</option><option value="mine">${esc(
			__('My marks', 'daymark')
		)}</option>${subscriptionOptions}`;
	}

	// The star beside a followed site on the Following page: a favorite is checked
	// every hour, and its new posts send a push (Daymark_Push).
	function favoriteToggleMarkup(id, label, on) {
		const text = on
			? sprintf(
					/* translators: %s: site name */
					__('Remove %s from favorites', 'daymark'),
					label
			  )
			: sprintf(
					/* translators: %s: site name */
					__('Add %s to favorites', 'daymark'),
					label
			  );
		return `<button type="button" class="daymark-stat daymark-follow__star${
			on ? ' daymark-stat--active' : ''
		}" aria-pressed="${on ? 'true' : 'false'}" aria-label="${esc(text)}" title="${esc(text)}" data-favorite-toggle="${esc(
			String(id)
		)}" data-favorite-label="${esc(label)}">${statIcon(STAR_GLYPH)}</button>`;
	}

	function toggleFavoriteSite(button) {
		if (button.hasAttribute('aria-busy')) {
			return;
		}
		const id = button.getAttribute('data-favorite-toggle');
		const label = button.getAttribute('data-favorite-label') || '';
		const on = 'true' !== button.getAttribute('aria-pressed');
		const apply = (state) => {
			const fresh = document.createElement('div');
			fresh.innerHTML = favoriteToggleMarkup(id, label, state);
			const next = fresh.firstElementChild;
			button.replaceWith(next);
			return next;
		};
		const next = apply(on);
		next.setAttribute('aria-busy', 'true');
		next.focus();
		const path = 'subscriptions/' + encodeURIComponent(id) + '/favorite';
		(on ? apiPost(path, {}) : apiDelete(path))
			.then(() => {
				next.removeAttribute('aria-busy');
				showFlashBubble(
					next,
					on ? __('Added to favorites', 'daymark') : __('Removed from favorites', 'daymark')
				);
			})
			.catch(() => {
				apply(!on).focus();
			});
	}

	// Active subscriptions, for the Source filter, Explore's People row and
	// Me's Following page — never throws; an empty list just means those
	// UIs show nothing extra rather than failing.
	async function fetchSubscriptions() {
		try {
			const result = await apiGet('subscriptions');
			return Array.isArray(result) ? result : [];
		} catch (err) {
			return [];
		}
	}

	// Wires "tap a draft to resume editing it" for any list of drafts —
	// Home's Drafts row and Me's. Doesn't touch this/state beyond the
	// container handed in, so both screens share it as-is.
	function bindDraftTaps(container) {
		container.querySelectorAll('[data-edit-draft]').forEach((row) => {
			row.addEventListener('click', (event) => {
				event.preventDefault();
				row.setAttribute('aria-busy', 'true');
				openDraft(row.getAttribute('data-edit-draft')).catch(() => {
					row.removeAttribute('aria-busy');
				});
			});
		});
	}

	// A subscription post's own display label: its title, or — falling back —
	// the bare hostname of its site (never the full URL). Falls further back
	// to a generic phrase only when even that can't be parsed (a malformed or
	// missing site_url), so a card's avatar menu never reads with a blank
	// name in it.
	function subscriptionSiteLabel(item) {
		if (item.site_title && item.site_title.trim()) {
			return item.site_title.trim();
		}
		if (item.site_url) {
			try {
				return new URL(item.site_url).hostname;
			} catch (err) {
				// Falls through to the generic label below.
			}
		}
		return __('this site', 'daymark');
	}

	// The site icon that sits on every Timeline item except a Draft — the
	// top half of the item-wrap's leading column (renderLeadColumn(), below,
	// stacks it above its row's type icon), not a small circular badge
	// overlapping the thumbnail's corner. A single click is the only
	// interaction: it filters Timeline down to just that source
	// (applySourceFilter(), via the data-filter-site attribute
	// onFeedListClick() reads), no popover menu and no separate "visit the
	// site" action (a live product review asked for both simplifications —
	// the popover read as a false circular tap target, and "visit" left the
	// app for a use case that didn't earn its own menu). Shared by a Mark's
	// own icon (renderMarkItem()) and a subscription post's site icon
	// (renderSubscriptionPostCard()) so the two can never drift apart. Kept
	// as its own sibling element in the card's flex layout (not nested
	// inside the card's own link/button) so a future Daymark content type
	// can render its own card differently without this icon's placement
	// following along.
	//
	// `title` carries the site's name and URL as a native on-hover tooltip
	// (issue #181) — deliberately separate from `aria-label`, which
	// describes the button's *action* ("Show posts from..."), not the
	// site itself; a screen reader announces the action, a sighted hover
	// sees what site this actually is. `\n` renders as a real line break in
	// every browser's native title tooltip, so the two read as separate
	// lines rather than one run-on sentence.
	function renderSiteIconButton({ iconSrc, iconAlt, ariaLabel, filterValue, siteUrl }) {
		const glyph = (iconAlt || '?').charAt(0).toUpperCase();
		const icon = iconSrc
			? imgWithFallback(iconSrc, 'daymark-recent__siteiconimg', glyph)
			: `<span class="daymark-recent__siteiconimg daymark-recent__siteiconimg--glyph" aria-hidden="true">${esc(
					glyph
			  )}</span>`;
		const tooltip = siteUrl ? `${iconAlt || ''}\n${siteUrl}` : iconAlt || '';
		return `
			<div class="daymark-recent__siteicon">
				<button type="button" class="daymark-recent__siteiconbtn" data-filter-site="${esc(
					filterValue
				)}" aria-label="${esc(ariaLabel)}" title="${esc(tooltip)}">
					${icon}
				</button>
			</div>`;
	}

	// The item-wrap's leading column: the site icon (renderSiteIconButton(),
	// omitted for a Draft — see renderMarkItem()'s own isDraft check) stacked
	// directly above its row's type icon (renderTypeIcon()), instead of the
	// two sitting side by side as separate columns — reclaiming the type
	// icon's own former column width plus one item-wrap gap for the card's
	// own content. Always rendered, even for a Draft (siteIconHtml empty),
	// so every row's type icon lands in the identical, fixed-width column
	// regardless of whether a site icon happens to be present — the same
	// consistent-rail-position goal the now-removed
	// :not(:has(.daymark-recent__siteicon)) margin-left rule (issue #403)
	// used to solve by fixing up a lone type icon's position after the fact.
	// Shared by renderMarkItem() and renderSubscriptionPostCard() so the two
	// can never render this column differently.
	function renderLeadColumn(siteIconHtml, kind) {
		return `<div class="daymark-recent__leadcol">${siteIconHtml}${renderTypeIcon(kind)}</div>`;
	}

	// --- Compact list (Settings -> Daymark -> General) ---
	//
	// When the site turns on the compact list (config.compactTimeline), a
	// published card shows only its title and one small thumbnail, so many
	// more posts fit on a screen. The lead column (site icon and rail icon)
	// stays, so the list still reads as a Timeline. Opening a card shows the
	// full post view, where every action still is. Drafts keep their full
	// card, since tapping one reopens the composer.
	function isCompactList() {
		return !!config.compactTimeline;
	}

	// The one image a compact card shows, or '' for none. Featured Content
	// wins, the same order the full card's media slot uses
	// (mediaKindForItem()); a site icon never stands in for a thumbnail.
	function compactThumbSrc(item) {
		const fc = item.featured_content;
		if (fc) {
			if (Array.isArray(fc.images) && fc.images.length) {
				return fc.images[0];
			}
			if (fc.image) {
				return fc.image;
			}
			if ('link' === fc.type && fc.preview && fc.preview.image) {
				return fc.preview.image;
			}
		}
		if (item.gallery && Array.isArray(item.gallery.images) && item.gallery.images.length) {
			return item.gallery.images[0];
		}
		return item.thumbnail || item.featured_image_url || '';
	}

	// A compact card: the title as the card's "open" button (see
	// renderCardTitle()), then the thumbnail when there is one. `dataAttr`
	// is the card's own data-expand-post/data-subpost attribute, so every
	// tap handler and observer finds it the same way as a full card.
	function renderCompactCard(item, kind, title, dataAttr, titleId) {
		const src = compactThumbSrc(item);
		const glyph = (CARD_KIND_LABELS[kind] || 'S').charAt(0);
		const thumb = src
			? `<span class="daymark-recent__compactthumb">${imgWithFallback(src, 'daymark-recent__thumb', glyph)}</span>`
			: '';
		return `<div class="daymark-recent__item daymark-recent__item--card daymark-recent__item--compact" ${dataAttr}>
					<span class="daymark-recent__title daymark-recent__title--compact" id="${esc(
						titleId
					)}"><button type="button" class="daymark-recent__open">${esc(title)}</button></span>
					${thumb}
				</div>`;
	}

	// One Mark's card markup — the thumbnail-or-glyph + title + meta + stats
	// core (renderMarkCore()) wrapped in its own tap target plus, for a
	// Draft only, the shared ⋯ edit/delete actions menu. Used everywhere a
	// Mark appears in a list: Home's Recent/Drafts, Search's results.
	// `options.compact` asks for the short card (title and one small picture)
	// even when the site's compact list is off: Me's calendar lists a day's
	// Marks that way.
	function renderMarkItem(item, options) {
		// Drafts look identical to published Marks otherwise — and their
		// permalinks are invisible to visitors — so tapping one reopens the
		// composer instead of opening it on the post-view screen. A
		// published item — a true Mark or an ordinary block-editor post
		// alike — opens its own content on the full-screen post view
		// instead (see openPostView()/onFeedListClick()), the same as a
		// subscription post's card; it never navigates away to the real
		// permalink.
		const title = cardTitle(item, __('Untitled Mark', 'daymark'));
		const isDraft = item.status && 'publish' !== item.status;
		// Set to go out later (see "Publish later"): handled like a draft,
		// with its own menu.
		const isScheduled = 'future' === item.status;
		const editAttr = isDraft ? ` data-edit-draft="${esc(String(item.id))}"` : '';
		const id = esc(String(item.id));
		const kind = resolveCardKind(item);
		// The ⋯ Edit/Delete menu is a Draft-only affordance: once a Mark is
		// published, in-app editing/deleting isn't offered at all — wp-admin
		// is the place to adjust or remove a published Mark (see the
		// "Published Marks are read-only in-app" decision, CLAUDE.md).
		// A Draft is always the author's own unpublished work — there is no
		// separate site to filter to, so it's the one item that skips the
		// site icon.
		// The site's own icon (config.siteIconUrl, resolved server-side by
		// Daymark_Routes::icon_url() — Site Icon, else Daymark's bundled
		// icon), not the logged-in user's personal Gravatar: a subscription
		// post's leading icon is the *source site's* icon, so a Mark's own
		// leading icon identifies the same way, by site rather than by author.
		const siteIcon = isDraft
			? ''
			: renderSiteIconButton({
					iconSrc: config.siteIconUrl || '',
					iconAlt: config.siteTitle || __('Site', 'daymark'),
					ariaLabel: __('Show your Marks', 'daymark'),
					filterValue: 'mine',
					siteUrl: config.siteUrl || '',
			  });
		const actions = !isDraft
			? ''
			: `<div class="daymark-recent__actions" data-actions>
					<button type="button" class="daymark-recent__menubtn" data-menu-toggle aria-haspopup="true" aria-expanded="false" aria-label="${esc(
						sprintf(
							/* translators: %s: Mark title */
							__('Actions for %s', 'daymark'),
							title
						)
					)}">
						<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="5" r="1"></circle><circle cx="12" cy="12" r="1"></circle><circle cx="12" cy="19" r="1"></circle></svg>
					</button>
					<div class="daymark-menu" data-menu role="menu" aria-label="${esc(__('Mark actions', 'daymark'))}" hidden>
						<div class="daymark-menu__actions" data-menu-actions>
							${
								isScheduled
									? `<button type="button" class="daymark-menu__item" data-menu-edit data-menu-when role="menuitem">${esc(
											__('Change time', 'daymark')
									  )}</button>
							<button type="button" class="daymark-menu__item" data-menu-publish role="menuitem">${esc(
								__('Publish now', 'daymark')
							)}</button>
							<button type="button" class="daymark-menu__item" data-menu-unschedule role="menuitem">${esc(
								__('Cancel schedule', 'daymark')
							)}</button>`
									: `<button type="button" class="daymark-menu__item" data-menu-edit role="menuitem">${esc(
											__('Edit', 'daymark')
									  )}</button>
							<button type="button" class="daymark-menu__item" data-menu-publish role="menuitem">${esc(
								__('Publish', 'daymark')
							)}</button>`
							}
							<button type="button" class="daymark-menu__item daymark-menu__item--danger" data-menu-delete role="menuitem">${esc(
								__('Delete', 'daymark')
							)}</button>
						</div>
						<div class="daymark-menu__confirm" data-menu-confirm hidden>
							<p class="daymark-menu__confirmtext">${esc(__('Delete this Mark? It’ll move to Trash.', 'daymark'))}</p>
							<div class="daymark-menu__confirmactions">
								<button type="button" class="daymark-btn daymark-btn--danger" data-menu-delete-confirm>${esc(
									__('Delete', 'daymark')
								)}</button>
								<button type="button" class="daymark-btn daymark-btn--secondary" data-menu-delete-cancel>${esc(
									__('Cancel', 'daymark')
								)}</button>
							</div>
							<p class="daymark-menu__status" data-menu-status aria-live="polite"></p>
						</div>
					</div>
				</div>`;
		if (!isDraft && (isCompactList() || (options && options.compact))) {
			const compactTitleId = nextCardTitleId();
			return `
			<article class="daymark-recent__item-wrap daymark-recent__item-wrap--compact" data-item="${id}" aria-labelledby="${compactTitleId}">
				${renderLeadColumn(siteIcon, kind)}
				${renderCompactCard(item, kind, title, `data-expand-post="${id}"`, compactTitleId)}
			</article>`;
		}
		const layoutKind = cardLayoutKind(item, kind);
		// A published card is a plain container holding real controls: its
		// title button opens the post (and stretches over the whole card, see
		// renderCardTitle()), and its footer holds separate action buttons.
		const titleId = isDraft ? '' : nextCardTitleId();
		const card = isDraft
			? `<a class="daymark-recent__item daymark-recent__item--${esc(
					layoutKind
			  )}" href="#create"${editAttr}>${renderMarkCore(item)}</a>`
			: `<div class="daymark-recent__item daymark-recent__item--card daymark-recent__item--${esc(
					layoutKind
			  )}" data-expand-post="${id}">${renderMarkCore(
					item,
					titleId
			  )}</div>`;
		// The routing popover's own panel — a sibling of the card button, not
		// nested inside it: a target's own link can't validly live inside
		// another <button>. Gated on the same condition as
		// renderRoutingToggle() itself, so there's no unused empty panel for
		// a Mark with nothing to route.
		const hasRouting = !isDraft && hasRoutingDetail(item);
		// The ⋯ overflow menu's own panel (issue #326) — a sibling of the
		// card button for the same reason the routing panel above already
		// is. Empty (and so self-omitted by renderOverflowPanel()) for a
		// Draft, since renderMarkCore() never even calls renderItemStats()
		// for one.
		const overflowItems = isDraft ? '' : markOverflowMenuItems(item);
		return `
			<article class="daymark-recent__item-wrap" data-item="${id}"${
				titleId ? ` aria-labelledby="${titleId}"` : ''
			}>
				${renderLeadColumn(siteIcon, kind)}
				${card}
				${actions}
				${renderOverflowPanel(item, overflowItems, '')}
				${hasRouting ? `<div class="daymark-recent__routing" data-routing-panel="${id}" hidden></div>` : ''}
			</article>`;
	}

	// Dispatch one merged-feed item to the right card renderer: a
	// subscription post gets its own card (renderSubscriptionPostCard);
	// everything else (item_type 'mark', or a plain /marks item from a
	// Drafts list) is prepare_mark_summary()'s exact shape, so
	// renderMarkItem() — with its ⋯ edit/delete menu — works unchanged.
	function renderFeedItem(item) {
		return 'subscription_post' === item.item_type
			? renderSubscriptionPostCard(item)
			: renderMarkItem(item);
	}

	// Renders a page of feed items with relative-period group headers
	// (timelinePeriod(), issue #145) interleaved ahead of the first item in
	// each new bucket — Home's Timeline only (renderMarkItem()/
	// renderSubscriptionPostCard() elsewhere, e.g. Search's results, are
	// unaffected). `screen._lastGroupKey` carries the most recent bucket
	// across calls so loadMorePage()'s own appended page continues the same
	// run of headers loadRecent() started, rather than repeating one for a
	// bucket the list is already mid-way through — loadRecent() resets it
	// to null before rendering page 1, loadMorePage() deliberately doesn't.
	// An item with no parseable date is rendered with no header of its own
	// and leaves the current bucket untouched, rather than guessing one.
	function renderFeedItemsWithGroups(screen, items) {
		let html = '';
		items.forEach((item) => {
			const date = item.date ? parseDate(item.date) : null;
			if (date) {
				const period = timelinePeriod(date);
				if (period.key !== screen._lastGroupKey) {
					html += `<h3 class="daymark-section-heading daymark-recent__groupheader">${esc(
						period.label
					)}</h3>`;
					screen._lastGroupKey = period.key;
				}
			}
			html += renderFeedItem(item);
		});
		return html;
	}

	// Track every feed item by id so a card tap can hand openPostView()
	// everything it already has without re-querying the DOM. A subscription
	// post and a Mark/ordinary post keep separate Maps (their ids come from
	// different post types and could otherwise collide) — `screen` owns
	// both (Home and Search each keep their own pair).
	function rememberItem(screen, item) {
		if (!item) {
			return;
		}
		if ('subscription_post' === item.item_type) {
			screen._bySubId.set(String(item.id), item);
		} else {
			screen._byMarkId.set(String(item.id), item);
		}
	}

	// --- Scroll-triggered rehydration of pruned subscription-post content
	// (issue #93), Home's own Timeline only ---
	//
	// A subscription post's own content is only ever fetched on demand
	// (content_state !== 'full' — never fetched, or pruned by
	// Daymark_Subscription_Poller::prune_subscription() after aging out) via
	// GET /subscription-posts/{id}, previously only reached by an explicit
	// click-through (openPostView()). This proactively fires that exact same
	// fetch, unmodified, just before a still-pruned card scrolls into view,
	// so opening it moments later renders instantly from the now-'full'
	// server-side cache instead of waiting on a live external fetch.
	//
	// Deliberately no `refresh` param and no new server-side code at all:
	// GET /subscription-posts/{id} already only fetches live when
	// content_state !== 'full' (see get_subscription_post_full_content()'s
	// own docblock), so a scroll-triggered call is byte-for-byte the same
	// request a click-through already makes — it inherits that endpoint's
	// real, already-enforced throttle
	// (Daymark_Rate_Limiter::ACTION_SUBSCRIPTION_POST_FETCH, a per-user
	// 20-per-5-minute budget shared with explicit click-throughs) rather
	// than a new one. Note this is *not* the same thing as the
	// per-subscription 15-minute cooldown that guards a whole-feed manual
	// refresh (Daymark_Subscription_Poller::manual_refresh(), a different
	// action reached via POST /subscriptions/{id}/refresh) — no such
	// per-subscription cooldown exists on this fetch today, so the shared
	// per-user limiter above is the one real throttle there is to reuse.
	//
	// A single in-flight request at a time (queued, never parallel) keeps a
	// fast scroll past many pruned cards from bursting through that shared
	// per-user budget in one go and starving a real click-through right
	// after; hitting the limiter's own 429 pauses the queue for its
	// reported retry_after rather than adding a second, separate cooldown.
	// A failed attempt (rate-limited or a genuine fetch failure) never
	// retries in a loop and never surfaces an error — the card is simply
	// left exactly as its existing pruned/placeholder rendering already
	// looks (renderSubscriptionPostCard() doesn't vary by content_state at
	// all), same graceful-failure contract a failed click-through already has.

	const REHYDRATE_LOOKAHEAD = '600px';

	// (Re)arms the shared observer with every not-yet-'full', not-yet-
	// attempted `[data-subpost]` card currently in `container` — safe to
	// call repeatedly (loadRecent()'s first page, every loadMorePage() page
	// after it): observing an already-observed element is a no-op, and the
	// content_state/attempted checks below skip everything else.
	function observeRehydrateCandidates(screen, container) {
		if (!('IntersectionObserver' in window) || !container) {
			return;
		}
		if (!screen._rehydrateObserver) {
			screen._rehydrateObserver = new IntersectionObserver(
				(entries) => {
					entries.forEach((entry) => {
						if (!entry.isIntersecting) {
							return;
						}
						screen._rehydrateObserver.unobserve(entry.target);
						const id = entry.target.getAttribute('data-subpost');
						if (id && !screen._rehydrateAttempted.has(id) && !screen._rehydrateQueue.includes(id)) {
							screen._rehydrateQueue.push(id);
							drainRehydrateQueue(screen);
						}
					});
				},
				{ rootMargin: REHYDRATE_LOOKAHEAD }
			);
		}
		container.querySelectorAll('[data-subpost]').forEach((el) => {
			const id = el.getAttribute('data-subpost');
			const item = id ? screen._bySubId.get(id) : null;
			if (!item || 'full' === item.content_state || screen._rehydrateAttempted.has(id)) {
				return;
			}
			screen._rehydrateObserver.observe(el);
		});
	}

	// Disconnects the observer and clears its bookkeeping — called from
	// loadRecent() alongside teardownObserver() since a fresh load means a
	// fresh set of candidate cards (same reset loadRecent() already does for
	// _bySubId/_byMarkId).
	function teardownRehydrateObserver(screen) {
		if (screen._rehydrateObserver) {
			screen._rehydrateObserver.disconnect();
			screen._rehydrateObserver = null;
		}
		screen._rehydrateAttempted = new Set();
		screen._rehydrateQueue = [];
		screen._rehydrateInFlight = false;
		screen._rehydrateBackoffUntil = 0;
	}

	// Drains one item at a time from the rehydrate queue — never more than
	// one fetch in flight, and paused entirely until _rehydrateBackoffUntil
	// once the shared per-user limiter reports a 429.
	async function drainRehydrateQueue(screen) {
		if (screen._rehydrateInFlight || Date.now() < screen._rehydrateBackoffUntil) {
			return;
		}
		const id = screen._rehydrateQueue.shift();
		if (!id) {
			return;
		}
		screen._rehydrateInFlight = true;
		try {
			// background=1: spends the background allowance, never the one
			// opening a post uses (see ACTION_SUBSCRIPTION_POST_OPEN).
			await apiGet('subscription-posts/' + id + '?background=1');
			screen._rehydrateAttempted.add(id);
			const item = screen._bySubId.get(id);
			if (item) {
				item.content_state = 'full';
			}
		} catch (err) {
			if (err && 429 === err.status) {
				// Rate-limited, not a real failure: leave it out of
				// _rehydrateAttempted so a later observeRehydrateCandidates()
				// call (the next page, or a fresh loadRecent()) can still
				// pick it back up once the backoff clears.
				const waitMs = (Number(err.retryAfter) || 60) * 1000;
				screen._rehydrateBackoffUntil = Date.now() + waitMs;
			} else {
				screen._rehydrateAttempted.add(id);
			}
		} finally {
			screen._rehydrateInFlight = false;
			drainRehydrateQueue(screen);
		}
	}

	// --- Timeline card link preview (issue #385, a follow-up to #349) ---
	//
	// The full-screen post view already shows a "link"-kind subscription
	// post's best-effort Open Graph/oEmbed preview (PostScreen.
	// maybeLoadOembedPreview() below); a Timeline/Search card only ever
	// showed the plain excerpt text. This mirrors the exact lazy,
	// IntersectionObserver-driven, single-in-flight, backoff-respecting
	// pattern observeRehydrateCandidates()/drainRehydrateQueue() above
	// already established for the identical "don't block or slow the
	// Timeline's own render for an optional per-card fetch" shape — a
	// second, separate queue/observer rather than folding into that one,
	// since the two fetch genuinely different things (rehydration refills
	// a card's own content; this decorates a "link"-kind card with a
	// preview of its detected outbound link) and a link-kind card is
	// typically a small fraction of a Timeline page — running its own
	// modest, one-at-a-time queue alongside the rehydrate queue's is an
	// accepted trade against the shared ACTION_SUBSCRIPTION_POST_FETCH
	// budget both draw from (never more than two requests to that endpoint
	// family in flight at once, well inside its 20-per-5-minute per-user
	// limit for the handful of link-kind cards a page typically carries).
	// Home-only, matching how several other Timeline-specific features
	// above stayed Home-scoped.

	const OEMBED_PREVIEW_LOOKAHEAD = '600px';

	function observeOembedPreviewCandidates(screen, container) {
		// A compact card has no media slot or preview to fill in.
		if (isCompactList()) {
			return;
		}
		if (!('IntersectionObserver' in window) || !container) {
			return;
		}
		if (!screen._oembedObserver) {
			screen._oembedObserver = new IntersectionObserver(
				(entries) => {
					entries.forEach((entry) => {
						if (!entry.isIntersecting) {
							return;
						}
						screen._oembedObserver.unobserve(entry.target);
						const id = entry.target.getAttribute('data-subpost');
						if (id && !screen._oembedAttempted.has(id) && !screen._oembedQueue.includes(id)) {
							screen._oembedQueue.push(id);
							drainOembedPreviewQueue(screen);
						}
					});
				},
				{ rootMargin: OEMBED_PREVIEW_LOOKAHEAD }
			);
		}
		container.querySelectorAll('[data-subpost]').forEach((el) => {
			const id = el.getAttribute('data-subpost');
			const item = id ? screen._bySubId.get(id) : null;
			if (!item || !item.link_url || 'link' !== resolveCardKind(item) || screen._oembedAttempted.has(id)) {
				return;
			}
			screen._oembedObserver.observe(el);
		});
	}

	function teardownOembedPreviewObserver(screen) {
		if (screen._oembedObserver) {
			screen._oembedObserver.disconnect();
			screen._oembedObserver = null;
		}
		screen._oembedAttempted = new Set();
		screen._oembedQueue = [];
		screen._oembedInFlight = false;
		screen._oembedBackoffUntil = 0;
	}

	async function drainOembedPreviewQueue(screen) {
		if (screen._oembedInFlight || Date.now() < screen._oembedBackoffUntil) {
			return;
		}
		const id = screen._oembedQueue.shift();
		if (!id) {
			return;
		}
		screen._oembedInFlight = true;
		try {
			const result = await apiGet('subscription-posts/' + id + '/oembed');
			screen._oembedAttempted.add(id);
			renderCardOembedPreview(id, result);
		} catch (err) {
			if (err && 429 === err.status) {
				// Rate-limited, not a real failure: leave it out of
				// _oembedAttempted so a later observeOembedPreviewCandidates()
				// call can still pick it back up once the backoff clears.
				const waitMs = (Number(err.retryAfter) || 60) * 1000;
				screen._oembedBackoffUntil = Date.now() + waitMs;
			} else {
				screen._oembedAttempted.add(id);
			}
		} finally {
			screen._oembedInFlight = false;
			drainOembedPreviewQueue(screen);
		}
	}

	// The inner markup for a "link" (Open Graph) preview result — shared
	// with PostScreen.maybeLoadOembedPreview() below so the two surfaces
	// can never render this differently. Returns '' when there's nothing
	// usable to show.
	function oembedLinkPreviewInnerHtml(result) {
		if (!result || !result.title) {
			return '';
		}
		// The author and site, when known. The author comes only from Parse
		// This (see Daymark_Parse_This), so most previews show the site alone.
		const byline = [result.author, result.site].filter(Boolean).join(' · ');
		return `
			${
				result.image
					? `<img class="daymark-oembed-preview__image" src="${esc(
							result.image
					  )}" alt="" loading="lazy">`
					: ''
			}
			<div class="daymark-oembed-preview__text">
				<p class="daymark-oembed-preview__title">${esc(result.title)}</p>
				${
					result.description
						? `<p class="daymark-oembed-preview__description">${esc(
								result.description
						  )}</p>`
						: ''
				}
				${byline ? `<p class="daymark-oembed-preview__site">${esc(byline)}</p>` : ''}
			</div>`;
	}

	// A URL's host without "www.", for a short "where this links" label.
	function urlHostLabel(url) {
		try {
			return new URL(url).hostname.replace(/^www\./, '');
		} catch (e) {
			return '';
		}
	}

	// A Timeline/Search card's whole surface is covered by its stretched
	// "open" button (see renderCardTitle()), so nothing inside the card
	// body can be its own click target. A "link" (Open Graph) result renders
	// as plain, non-clickable content
	// here (tapping anywhere in the card already opens the full post view,
	// so the preview doesn't need its own click target); a "photo" result
	// is already just a safe <img>, per Daymark_Subscription_Oembed. An
	// "iframe" result stays out of the card: the stretched button would
	// cover it, so it could never be played there. It shows in the full
	// post view instead.
	function cardOembedPreviewHtml(result) {
		if (!result || !result.type) {
			return '';
		}
		if ('photo' === result.type) {
			return result.html || '';
		}
		if ('link' === result.type) {
			return oembedLinkPreviewInnerHtml(result);
		}
		return '';
	}

	function renderCardOembedPreview(id, result) {
		const inner = cardOembedPreviewHtml(result);
		if (!inner) {
			return;
		}
		const card = root.querySelector('[data-subpost="' + CSS.escape(id) + '"]');
		const body = card && card.querySelector('.daymark-recent__body');
		if (!body || body.querySelector('.daymark-oembed-preview')) {
			return;
		}
		const wrapper = document.createElement('div');
		wrapper.className =
			'daymark-oembed-preview daymark-oembed-preview--card' +
			('link' === result.type ? ' daymark-oembed-preview--link' : '');
		wrapper.innerHTML = inner;
		body.append(wrapper);
	}

	// --- Per-item ⋯ menu (edit / delete), shared by every feed-list screen ---

	function closeItemMenus() {
		root.querySelectorAll('[data-menu]').forEach((menu) => {
			menu.hidden = true;
			const actions = menu.querySelector('[data-menu-actions]');
			const confirm = menu.querySelector('[data-menu-confirm]');
			if (actions) {
				actions.hidden = false;
			}
			if (confirm) {
				confirm.hidden = true;
			}
			const toggle = menu.parentElement
				? menu.parentElement.querySelector('[data-menu-toggle]')
				: null;
			if (toggle) {
				toggle.setAttribute('aria-expanded', 'false');
			}
		});
		// The routing popover (issue #255) — a sibling of its own toggle,
		// not nested inside a shared wrapper (see renderMarkItem()), so its
		// toggle is found by matching data-routing-toggle against this
		// panel's own data-routing-panel id (same convention
		// toggleRoutingPanel() uses) rather than a shared item-wrap
		// ancestor — the two don't always share one exact container shape
		// (a Timeline card's own item-wrap vs. the full-screen post view's
		// simpler meta block).
		root.querySelectorAll('[data-routing-panel]').forEach((panel) => {
			panel.hidden = true;
			const id = panel.getAttribute('data-routing-panel');
			const toggle = id ? root.querySelector('[data-routing-toggle="' + id + '"]') : null;
			if (toggle) {
				toggle.setAttribute('aria-expanded', 'false');
			}
		});
		// The ⋯ overflow menu (issue #326) — same reset shape as the Draft ⋯
		// menu above (its own actions/confirm sub-panel visibility, so an
		// in-progress Unsubscribe confirmation never lingers once dismissed)
		// plus the same id-match toggle lookup Routing already established
		// just above, since the overflow trigger and its panel don't always
		// share one exact DOM container shape either (a Timeline card's
		// item-wrap vs. the full-screen post view's simpler meta block).
		root.querySelectorAll('[data-overflow-panel]').forEach((panel) => {
			panel.hidden = true;
			const actions = panel.querySelector('[data-menu-actions]');
			const confirm = panel.querySelector('[data-menu-confirm]');
			if (actions) {
				actions.hidden = false;
			}
			if (confirm) {
				confirm.hidden = true;
			}
			const id = panel.getAttribute('data-overflow-panel');
			const toggle = id ? root.querySelector('[data-overflow-toggle="' + id + '"]') : null;
			if (toggle) {
				toggle.setAttribute('aria-expanded', 'false');
			}
		});
	}

	function onFeedListClick(screen, event) {
		const target = event.target;

		// The "session expired" error state's own Reload button (see
		// authExpiredErrorHtml()) — a plain full-page reload is the fix,
		// since it's the one thing that fetches a fresh nonce.
		if (target.closest('[data-reload-app]')) {
			window.location.reload();
			return;
		}

		// The Bookmark toggle — checked first so tapping it never also
		// triggers the card's own expand-post/subpost tap (both live inside
		// the same card).
		const bookmarkToggle = target.closest('[data-bookmark-toggle]');
		if (bookmarkToggle) {
			event.preventDefault();
			event.stopPropagation();
			toggleBookmark(screen, bookmarkToggle);
			return;
		}

		// The Like/Repost toggles — same reasoning/placement as Bookmark
		// above.
		const likeToggle = target.closest('[data-like-toggle]');
		if (likeToggle) {
			event.preventDefault();
			event.stopPropagation();
			toggleLike(screen, likeToggle);
			return;
		}

		const repostToggle = target.closest('[data-repost-toggle]');
		if (repostToggle) {
			event.preventDefault();
			event.stopPropagation();
			toggleRepost(screen, repostToggle);
			return;
		}

		const commentToggle = target.closest('[data-comment-toggle]');
		if (commentToggle) {
			event.preventDefault();
			event.stopPropagation();
			toggleComment(screen, commentToggle);
			return;
		}

		// The "open original" toggle — same reasoning/placement as the
		// Bookmark toggle above; the permanent replacement for the old
		// "View full post"/"View original" footer link, so this now works
		// even on a collapsed card, not only once expanded.
		const externalLinkToggle = target.closest('[data-external-link]');
		if (externalLinkToggle) {
			event.preventDefault();
			event.stopPropagation();
			openExternalLink(externalLinkToggle);
			return;
		}

		// The routing toggle — same reasoning/placement as the Bookmark
		// toggle above; opens/closes the sibling "where did this go" panel
		// (see toggleRoutingPanel()).
		const routingToggle = target.closest('[data-routing-toggle]');
		if (routingToggle) {
			event.preventDefault();
			event.stopPropagation();
			toggleRoutingPanel(screen, routingToggle);
			return;
		}

		// The Share toggle — same reasoning/placement as the Bookmark
		// toggle just above.
		const shareToggle = target.closest('[data-share-toggle]');
		if (shareToggle) {
			event.preventDefault();
			event.stopPropagation();
			shareItem(screen, shareToggle);
			return;
		}

		// The "Refresh content" toggle — PostScreen-only (see
		// renderRefreshContentToggle()'s own docblock); forces a re-fetch
		// of this subscription post's cached content.
		const refreshToggle = target.closest('[data-refresh-subpost]');
		if (refreshToggle) {
			event.preventDefault();
			event.stopPropagation();
			refreshSubscriptionPost(screen);
			return;
		}

		// The ⋯ overflow toggle (issue #326) — same reasoning/placement as
		// the Bookmark toggle above; opens/closes the sibling overflow menu
		// (see toggleOverflowMenu()).
		const overflowToggle = target.closest('[data-overflow-toggle]');
		if (overflowToggle) {
			event.preventDefault();
			event.stopPropagation();
			toggleOverflowMenu(overflowToggle);
			return;
		}

		// Unsubscribe's own first tap, inside the ⋯ overflow menu — reveals
		// its confirm sub-panel (openUnsubscribeConfirm()) rather than
		// acting immediately, matching the Draft ⋯ menu's own Delete entry.
		const menuUnsubscribe = target.closest('[data-menu-unsubscribe]');
		if (menuUnsubscribe) {
			event.preventDefault();
			event.stopPropagation();
			openUnsubscribeConfirm(menuUnsubscribe);
			return;
		}

		const unsubscribeCancel = target.closest('[data-menu-unsubscribe-cancel]');
		if (unsubscribeCancel) {
			event.preventDefault();
			event.stopPropagation();
			const panel = unsubscribeCancel.closest('[data-overflow-panel]');
			const actions = panel ? panel.querySelector('[data-menu-actions]') : null;
			const confirm = unsubscribeCancel.closest('[data-menu-confirm]');
			if (confirm) {
				confirm.hidden = true;
			}
			if (actions) {
				actions.hidden = false;
			}
			const trigger = panel ? panel.querySelector('[data-menu-unsubscribe]') : null;
			if (trigger) {
				trigger.focus();
			}
			return;
		}

		const unsubscribeConfirm = target.closest('[data-menu-unsubscribe-confirm]');
		if (unsubscribeConfirm) {
			event.preventDefault();
			event.stopPropagation();
			unsubscribeSite(screen, unsubscribeConfirm);
			return;
		}

		// A subscription-post card's tap: open its full content on the
		// dedicated post-view screen (see openPostView()) — fetched
		// externally via the click-through endpoint.
		const subTrigger = target.closest('[data-subpost]');
		if (subTrigger) {
			const item = screen._bySubId.get(subTrigger.getAttribute('data-subpost'));
			if (item) {
				saveFeedSnapshot(screen, subTrigger);
				openPostView('sub', item, postViewList(screen));
			}
			return;
		}

		// A Mark or ordinary post's own tap: same post-view screen, sourced
		// straight from this site's own database instead.
		const markTrigger = target.closest('[data-expand-post]');
		if (markTrigger) {
			const item = screen._byMarkId.get(markTrigger.getAttribute('data-expand-post'));
			if (item) {
				saveFeedSnapshot(screen, markTrigger);
				openPostView('mark', item, postViewList(screen));
			}
			return;
		}

		const toggle = target.closest('[data-menu-toggle]');
		if (toggle) {
			event.preventDefault();
			const menu = toggle.parentElement.querySelector('[data-menu]');
			const wasOpen = menu && !menu.hidden;
			closeItemMenus();
			if (menu && !wasOpen) {
				menu.hidden = false;
				toggle.setAttribute('aria-expanded', 'true');
				const first = menu.querySelector('[data-menu-edit]');
				if (first) {
					first.focus();
				}
			}
			return;
		}

		// The site icon's one action: filter Timeline down to just this
		// source, without ever leaving the app. A plain click on the icon
		// itself — no menu-open step first.
		const filterSite = target.closest('[data-filter-site]');
		if (filterSite) {
			event.preventDefault();
			closeItemMenus();
			applySourceFilter(filterSite.getAttribute('data-filter-site'));
			return;
		}

		const edit = target.closest('[data-menu-edit]');
		if (edit) {
			event.preventDefault();
			const wrap = edit.closest('[data-item]');
			closeItemMenus();
			if (wrap) {
				const open = edit.hasAttribute('data-menu-when') ? openScheduledMark : openDraft;
				open(wrap.getAttribute('data-item')).catch(() => {});
			}
			return;
		}

		const unschedule = target.closest('[data-menu-unschedule]');
		if (unschedule) {
			event.preventDefault();
			const wrap = unschedule.closest('[data-item]');
			closeItemMenus();
			if (wrap) {
				cancelSchedule(wrap.getAttribute('data-item'));
			}
			return;
		}

		// One-tap "Publish" from the Drafts list (issue #265) — skips #create
		// entirely for a draft that's already ready; falls back to it
		// otherwise (openDraftAndPublish()'s own hasComposerContent() check).
		const publishNow = target.closest('[data-menu-publish]');
		if (publishNow) {
			event.preventDefault();
			const wrap = publishNow.closest('[data-item]');
			closeItemMenus();
			if (wrap) {
				openDraftAndPublish(wrap.getAttribute('data-item')).catch(() => {});
			}
			return;
		}

		const del = target.closest('[data-menu-delete]');
		if (del) {
			event.preventDefault();
			const menu = del.closest('[data-menu]');
			const actions = menu.querySelector('[data-menu-actions]');
			const confirm = menu.querySelector('[data-menu-confirm]');
			if (actions) {
				actions.hidden = true;
			}
			if (confirm) {
				confirm.hidden = false;
				// Focus lands on Cancel so a stray Enter is non-destructive.
				const cancel = confirm.querySelector('[data-menu-delete-cancel]');
				if (cancel) {
					cancel.focus();
				}
			}
			return;
		}

		const cancel = target.closest('[data-menu-delete-cancel]');
		if (cancel) {
			event.preventDefault();
			const menu = cancel.closest('[data-menu]');
			const actions = menu.querySelector('[data-menu-actions]');
			const confirm = menu.querySelector('[data-menu-confirm]');
			if (confirm) {
				confirm.hidden = true;
			}
			if (actions) {
				actions.hidden = false;
			}
			const del2 = menu.querySelector('[data-menu-delete]');
			if (del2) {
				del2.focus();
			}
			return;
		}

		const confirmDel = target.closest('[data-menu-delete-confirm]');
		if (confirmDel) {
			event.preventDefault();
			deleteItem(screen, confirmDel);
		}
	}

	// Reloads the current subscription post's content, forcing past any
	// cached copy — PostScreen's own load(true), the same "Refresh
	// content" action a standalone text-link button used to trigger (see
	// renderRefreshContentToggle()). A no-op anywhere else, since only
	// PostScreen ever renders this icon or has a `load()` method at all.
	function refreshSubscriptionPost(screen) {
		if (screen && 'function' === typeof screen.load) {
			screen.load(true);
		}
	}

	// --- Bookmarks: how many are saved ---
	//
	// Explore's Bookmarks button wears a small bubble with how many posts
	// are saved, and nothing when none are. The number is the same total
	// the Bookmarks list itself reports (GET /timeline?bookmarked=1 with
	// count=1), so the bubble and the list can't disagree. null means not
	// known yet, which also shows nothing. Kept for the whole session, so
	// Explore opens with the last known number and then checks it.
	let bookmarkCount = null;
	// Raised by every change to the count, so an answer that was asked for
	// before a bookmark was saved or removed doesn't overwrite it.
	let bookmarkCountSeq = 0;

	function bookmarkCountLabel(count) {
		if (!count || count < 1) {
			return __('Bookmarks', 'daymark');
		}
		return sprintf(
			/* translators: %d: number of bookmarked posts */
			_n('Bookmarks — %d saved', 'Bookmarks — %d saved', count, 'daymark'),
			count
		);
	}

	// The bubble's markup. Always there, hidden while there is nothing to
	// count, so the number can change without redrawing the button.
	function bookmarkCountMark(count) {
		const shown = count && count > 0;
		return `<span class="daymark-searchsaved__count" data-explore-bookmarks-count aria-hidden="true"${
			shown ? '' : ' hidden'
		}>${shown ? esc(count > 99 ? '99+' : String(count)) : ''}</span>`;
	}

	// Brings the button on Explore (when it is the screen showing) up to
	// date with bookmarkCount.
	function paintBookmarkCount() {
		const button = root.querySelector('[data-explore-bookmarks]');
		if (!button) {
			return;
		}
		const shown = !!bookmarkCount && bookmarkCount > 0;
		const bubble = button.querySelector('[data-explore-bookmarks-count]');
		if (bubble) {
			bubble.hidden = !shown;
			bubble.textContent = shown ? (bookmarkCount > 99 ? '99+' : String(bookmarkCount)) : '';
		}
		const label = bookmarkCountLabel(bookmarkCount);
		button.setAttribute('aria-label', label);
		button.setAttribute('title', label);
	}

	function setBookmarkCount(count) {
		bookmarkCountSeq += 1;
		bookmarkCount = Math.max(0, Number(count) || 0);
		paintBookmarkCount();
	}

	// Asks the site how many posts are bookmarked. Without a connection it
	// falls back, only when no number is known yet, to how many this
	// device has saved for offline reading, which is what the Bookmarks
	// list shows offline too.
	async function refreshBookmarkCount() {
		const seq = bookmarkCountSeq;
		let total = null;
		try {
			const result = await apiGetWithTotal('timeline?bookmarked=1&count=1&per_page=1');
			total = result.total;
		} catch (err) {
			if (null === bookmarkCount) {
				const cached = await getAllCachedBookmarks();
				total = cached.length || null;
			}
		}
		if (null === total || seq !== bookmarkCountSeq) {
			return;
		}
		setBookmarkCount(total);
	}

	// One bookmark saved (+1) or removed (-1) here. A number that isn't
	// known yet is asked for instead of guessed.
	function bumpBookmarkCount(delta) {
		if (null === bookmarkCount) {
			bookmarkCountSeq += 1;
			refreshBookmarkCount();
			return;
		}
		setBookmarkCount(bookmarkCount + delta);
	}

	function setBookmarkToggleState(trigger, bookmarked) {
		trigger.classList.toggle('daymark-stat--bookmarked', bookmarked);
		trigger.classList.toggle('daymark-stat--active', bookmarked);
		trigger.setAttribute('aria-pressed', bookmarked ? 'true' : 'false');
		trigger.setAttribute(
			'aria-label',
			bookmarked ? __('Remove bookmark', 'daymark') : __('Bookmark for offline viewing', 'daymark')
		);
	}

	// Toggles a bookmark for the Mark or subscription post this trigger
	// belongs to. Optimistic: the icon flips immediately, then rolls back
	// if the request fails. On the Bookmarks-filtered Search view
	// specifically (screen.searchBookmarked), a successful unbookmark also
	// removes the card from view — the filtered list is defined as "only
	// what's currently bookmarked", so a card that's no longer bookmarked
	// has no reason to still be in it.
	async function toggleBookmark(screen, trigger) {
		const id = trigger.getAttribute('data-bookmark-toggle');
		const kind = trigger.getAttribute('data-bookmark-kind') || 'mark';
		if (!id) {
			return;
		}
		const wasBookmarked = 'true' === trigger.getAttribute('aria-pressed');
		const nextBookmarked = !wasBookmarked;
		setBookmarkToggleState(trigger, nextBookmarked);
		try {
			if (nextBookmarked) {
				await apiPost('bookmarks/' + id, {});
				bumpBookmarkCount(1);
				cacheBookmarkOffline(screen, kind, id);
			} else {
				await apiDelete('bookmarks/' + id);
				bumpBookmarkCount(-1);
				removeCachedBookmarkOffline(id);
				if (screen && screen.searchBookmarked) {
					const wrap = trigger.closest('.daymark-recent__item-wrap');
					if (wrap) {
						wrap.remove();
					}
				}
			}
			maybeShowInteractionHint('bookmark', trigger);
		} catch (err) {
			setBookmarkToggleState(trigger, wasBookmarked);
		}
	}

	// Shared optimistic-state flip for the Like/Repost toggles below — same
	// shape as setBookmarkToggleState() above, parameterized on which of the
	// two this is. `markId` is stashed on the element itself so a later undo
	// tap knows which Mark to delete without a second lookup.
	//
	// Also writes the same result back onto the in-memory `item` (its
	// `liked_mark_id`/`reposted_mark_id` field), not just the trigger's own
	// DOM attributes — a real, previously-unfixed bug: `screen._bySubId`
	// entries are shared by reference with `PostScreen`'s own one-shot
	// hand-off (see `openPostView()`/`rememberItem()`), so an item this
	// screen just liked/reposted would otherwise still read as un-toggled
	// the moment it's opened in the full post view (or re-rendered by a
	// pull-to-refresh/pagination in the meantime) — reading `aria-pressed`
	// off a *different* DOM element than the one this function touched.
	// Leaving `item` un-updated on a duplicate-tap-in-flight was the actual
	// root cause of duplicate Like/Repost Marks getting created.
	function setEngagementToggleState(trigger, kind, active, markId, item) {
		const activeClass = 'like' === kind ? 'daymark-stat--liked' : 'daymark-stat--reposted';
		const label =
			'like' === kind
				? active && item && item.indieblocks_like_id && !markId && !item.jetpack_liked
					? __('Liked with IndieBlocks', 'daymark')
					: likeToggleLabel(active, active && item ? item.like_delivery : '')
				: active
				? __('Undo reblog', 'daymark')
				: __('Reblog', 'daymark');
		trigger.classList.toggle(activeClass, active);
		trigger.classList.toggle('daymark-stat--active', active);
		trigger.setAttribute('aria-pressed', active ? 'true' : 'false');
		trigger.setAttribute('aria-label', label);
		trigger.setAttribute('title', label);
		trigger.setAttribute('data-' + kind + '-mark-id', String(markId || 0));
		if (item) {
			item[('like' === kind ? 'liked' : 'reposted') + '_mark_id'] = markId || 0;
		}
	}


	// Toggles a Like for the subscription post this trigger belongs to.
	// Optimistic, same as toggleBookmark() above. Routes through a single
	// REST pair (POST/DELETE subscription-posts/{id}/like, issue #391) that
	// resolves entirely server-side which mechanism applies: WordPress.com's
	// own native Like API when the origin and the current user are both
	// eligible (no local Mark at all), or the classic fallback — a small,
	// content-less 'note' Mark carrying `_daymark_like_of`, exactly what
	// this used to build client-side before this endpoint existed — for
	// every other origin. Either way this
	// client code never needs to know or track which one is in play; the
	// server's own per-user state (liked_mark_id / jetpack_liked) is what
	// renderLikeToggle() already reads to decide the initial display state.
	async function toggleLike(screen, trigger) {
		// Guards against a duplicate Like Mark from a rapid double-tap: the
		// first tap's own request (create or undo) hasn't resolved yet, so
		// `aria-pressed`/`data-like-mark-id` are still whatever they were
		// before this toggle started, not yet the real, in-flight outcome.
		if ('true' === trigger.getAttribute('data-like-busy')) {
			return;
		}
		const id = trigger.getAttribute('data-like-toggle');
		const item = screen && screen._bySubId && screen._bySubId.get(id);
		if (!id || !item || !item.permalink) {
			return;
		}
		const wasLiked = 'true' === trigger.getAttribute('aria-pressed');
		// Daymark can't undo an IndieBlocks Like; say where to do it.
		if (wasLiked && likedOnlyWithIndieBlocks(item)) {
			showFlashBubble(trigger, __('Liked with IndieBlocks. Remove it in WordPress.', 'daymark'));
			return;
		}
		trigger.setAttribute('data-like-busy', 'true');
		// Not yet known whether a Like can reach this origin: check first
		// (the same answer observeLikeAvailability() would have fetched),
		// so a tap never creates a Like nothing can deliver.
		if (!wasLiked && true !== item.like_available) {
			const available = await resolveLikeAvailability(item, id);
			if (false === available) {
				trigger.removeAttribute('data-like-busy');
				hideUnavailableLikeToggle(trigger);
				return;
			}
		}
		setEngagementToggleState(trigger, 'like', !wasLiked, 0, item);
		try {
			if (!wasLiked) {
				const result = await apiPost('subscription-posts/' + id + '/like', {});
				item.like_delivery = result.delivery || '';
				if ('indieblocks' === result.method && !item.indieblocks_like_id) {
					// Liked with IndieBlocks since this card loaded.
					item.indieblocks_like_id = -1;
				}
				setEngagementToggleState(trigger, 'like', true, result.mark_id || 0, item);
			} else {
				const result = await apiDelete('subscription-posts/' + id + '/like');
				item.like_delivery = '';
				item.jetpack_liked = false;
				// Still liked when an IndieBlocks Like remains.
				setEngagementToggleState(trigger, 'like', !!(result && result.liked), 0, item);
			}
			maybeShowInteractionHint('like', trigger);
		} catch (err) {
			setEngagementToggleState(trigger, 'like', wasLiked, 0, item);
			// The server refuses a Like nothing can deliver even when the
			// client thought it could (a stale cached answer) — treat that
			// exactly like a negative pre-check.
			if (err && 'daymark_like_undeliverable' === err.code) {
				item.like_available = false;
				hideUnavailableLikeToggle(trigger);
			} else if (err && 'daymark_like_from_indieblocks' === err.code) {
				showFlashBubble(trigger, __('Liked with IndieBlocks. Remove it in WordPress.', 'daymark'));
			}
		} finally {
			trigger.removeAttribute('data-like-busy');
		}
	}

	// Resolve (and remember on the item) whether a Like can reach this
	// post's origin. Resolves to true/false, or null when the check itself
	// failed (e.g. offline or rate-limited) — the caller then proceeds and
	// lets the server's own refusal be the backstop.
	async function resolveLikeAvailability(item, id) {
		if (true === item.like_available || false === item.like_available) {
			return item.like_available;
		}
		try {
			const result = await apiGet('subscription-posts/' + id + '/like-availability');
			item.like_available = !!(result && result.available);
			return item.like_available;
		} catch (err) {
			return null;
		}
	}

	// A tapped Like that turned out to be undeliverable: say so briefly on
	// the icon itself, then remove it — and every other copy of the same
	// post's Like icon on screen (the Timeline card and the full post view
	// share renderers, so the same id can appear more than once).
	function hideUnavailableLikeToggle(trigger) {
		const id = trigger.getAttribute('data-like-toggle');
		showFlashBubble(trigger, __("This site can't receive Likes", 'daymark'));
		window.setTimeout(() => removeLikeToggles(id), 2000);
	}

	// Replaces every not-yet-liked Like icon for one subscription post id
	// with an invisible placeholder of the same size, so the other icons
	// don't shift. An already-liked one is left alone so it can still be
	// unliked. Focus on a replaced button moves to the next button in the row.
	function removeLikeToggles(id) {
		if (!id) {
			return;
		}
		document.querySelectorAll('[data-like-toggle]').forEach((el) => {
			if (id !== el.getAttribute('data-like-toggle') || 'true' === el.getAttribute('aria-pressed')) {
				return;
			}
			const hadFocus = document.activeElement === el;
			const template = document.createElement('template');
			template.innerHTML = likePlaceholderHtml();
			const placeholder = template.content.firstElementChild;
			el.replaceWith(placeholder);
			if (hadFocus) {
				let next = placeholder.nextElementSibling;
				while (next && 'BUTTON' !== next.tagName) {
					next = next.nextElementSibling;
				}
				if (next) {
					next.focus();
				}
			}
		});
	}

	// --- Lazy Like availability ---
	//
	// A subscription post's `like_available` is null until its origin has
	// been looked up (a Timeline response never makes that fetch itself).
	// A video or audio Featured Content card whose thumbnail the server
	// hasn't resolved yet (Featured Content saved before that resolution
	// existed, or a site with WP-Cron off), or a link card whose page
	// preview isn't cached yet, asks for it as it nears the viewport, then
	// swaps its media slot for the real preview. Same
	// lookahead, single-in-flight queue, and 429 backoff as
	// observeOembedPreviewCandidates(). The server stores what it finds, so
	// later Timeline loads carry it without asking.
	function observeFeaturedImages(screen, container) {
		if (!('IntersectionObserver' in window) || !container || !screen._byMarkId) {
			return;
		}
		if (!screen._fcImageQueue) {
			teardownFeaturedImages(screen);
		}
		if (!screen._fcImageObserver) {
			screen._fcImageObserver = new IntersectionObserver(
				(entries) => {
					entries.forEach((entry) => {
						if (!entry.isIntersecting) {
							return;
						}
						screen._fcImageObserver.unobserve(entry.target);
						const id = entry.target.getAttribute('data-expand-post');
						if (id && !screen._fcImageAttempted.has(id) && !screen._fcImageQueue.includes(id)) {
							screen._fcImageQueue.push(id);
							drainFeaturedImageQueue(screen);
						}
					});
				},
				{ rootMargin: OEMBED_PREVIEW_LOOKAHEAD }
			);
		}
		container.querySelectorAll('[data-expand-post]').forEach((el) => {
			const id = el.getAttribute('data-expand-post');
			const item = id ? screen._byMarkId.get(id) : null;
			if (!item || !featuredPreviewPending(item) || screen._fcImageAttempted.has(id)) {
				return;
			}
			screen._fcImageObserver.observe(el);
		});
	}

	// Whether a Mark card's Featured Content still has a preview to fetch:
	// a video/audio thumbnail, or a link's page preview.
	function featuredPreviewPending(item) {
		const fc = item.featured_content;
		if (!fc) {
			return false;
		}
		if ('link' === fc.type) {
			return !!fc.url && null === fc.preview;
		}
		return ['video', 'audio'].includes(fc.type) && !fc.image;
	}

	function teardownFeaturedImages(screen) {
		if (screen._fcImageObserver) {
			screen._fcImageObserver.disconnect();
			screen._fcImageObserver = null;
		}
		screen._fcImageAttempted = new Set();
		screen._fcImageQueue = [];
		screen._fcImageInFlight = false;
		screen._fcImageBackoffUntil = 0;
	}

	async function drainFeaturedImageQueue(screen) {
		if (screen._fcImageInFlight || Date.now() < screen._fcImageBackoffUntil) {
			return;
		}
		const id = screen._fcImageQueue.shift();
		if (!id) {
			return;
		}
		screen._fcImageInFlight = true;
		try {
			const item = screen._byMarkId.get(id);
			const fc = item && item.featured_content;
			if (fc && 'link' === fc.type) {
				const result = await apiGet('marks/' + id + '/featured-content-link');
				screen._fcImageAttempted.add(id);
				fc.preview = (result && result.preview) || { title: '', description: '', image: '' };
				refreshCardMedia(id, item);
			} else if (fc) {
				const result = await apiGet('marks/' + id + '/featured-content-image');
				screen._fcImageAttempted.add(id);
				if (result && result.url) {
					fc.image = result.url;
					refreshCardMedia(id, item);
				}
			}
		} catch (err) {
			if (err && 429 === err.status) {
				screen._fcImageBackoffUntil = Date.now() + (Number(err.retryAfter) || 60) * 1000;
			} else {
				screen._fcImageAttempted.add(id);
			}
		} finally {
			screen._fcImageInFlight = false;
			drainFeaturedImageQueue(screen);
		}
	}

	// Re-render one Mark card's media slot in place. A placeholder renders
	// its play button beside it rather than inside it, so both go.
	function refreshCardMedia(id, item) {
		document.querySelectorAll(`[data-expand-post="${CSS.escape(String(id))}"]`).forEach((card) => {
			if (card.classList.contains('daymark-recent__item--compact')) {
				// A compact card is redrawn whole: it may not have had a
				// thumbnail at all until now.
				const titleEl = card.querySelector('.daymark-recent__title');
				const title = titleEl ? titleEl.textContent : '';
				const titleId = titleEl ? titleEl.id : nextCardTitleId();
				card.outerHTML = renderCompactCard(
					item,
					resolveCardKind(item),
					title,
					`data-expand-post="${esc(String(id))}"`,
					titleId
				);
				return;
			}
			const old = card.querySelector('.daymark-recent__thumbwrap');
			if (!old) {
				return;
			}
			const next = old.nextElementSibling;
			if (next && next.classList.contains('daymark-recent__thumbplay')) {
				next.remove();
			}
			old.outerHTML = renderCardMedia(item, mediaKindForItem(item, resolveCardKind(item)));
		});
	}

	// Mirrors observeOembedPreviewCandidates()/drainOembedPreviewQueue():
	// an IntersectionObserver with the same lookahead, a single-in-flight
	// queue, and the same 429 backoff. A card that resolves to false loses
	// its Like icon; everything else keeps it.
	function observeLikeAvailability(screen, container) {
		if (!('IntersectionObserver' in window) || !container) {
			return;
		}
		if (!screen._likeAvailQueue) {
			teardownLikeAvailabilityObserver(screen);
		}
		if (!screen._likeAvailObserver) {
			screen._likeAvailObserver = new IntersectionObserver(
				(entries) => {
					entries.forEach((entry) => {
						if (!entry.isIntersecting) {
							return;
						}
						screen._likeAvailObserver.unobserve(entry.target);
						const id = entry.target.getAttribute('data-like-toggle');
						if (id && !screen._likeAvailAttempted.has(id) && !screen._likeAvailQueue.includes(id)) {
							screen._likeAvailQueue.push(id);
							drainLikeAvailabilityQueue(screen);
						}
					});
				},
				{ rootMargin: OEMBED_PREVIEW_LOOKAHEAD }
			);
		}
		container.querySelectorAll('[data-like-toggle]').forEach((el) => {
			const id = el.getAttribute('data-like-toggle');
			const item = id && screen._bySubId ? screen._bySubId.get(id) : null;
			const known = item && (true === item.like_available || false === item.like_available);
			if (!item || known || 'true' === el.getAttribute('aria-pressed') || screen._likeAvailAttempted.has(id)) {
				return;
			}
			screen._likeAvailObserver.observe(el);
		});
	}

	function teardownLikeAvailabilityObserver(screen) {
		if (screen._likeAvailObserver) {
			screen._likeAvailObserver.disconnect();
			screen._likeAvailObserver = null;
		}
		screen._likeAvailAttempted = new Set();
		screen._likeAvailQueue = [];
		screen._likeAvailInFlight = false;
		screen._likeAvailBackoffUntil = 0;
	}

	async function drainLikeAvailabilityQueue(screen) {
		if (screen._likeAvailInFlight || Date.now() < screen._likeAvailBackoffUntil) {
			return;
		}
		const id = screen._likeAvailQueue.shift();
		if (!id) {
			return;
		}
		screen._likeAvailInFlight = true;
		try {
			const result = await apiGet('subscription-posts/' + id + '/like-availability');
			screen._likeAvailAttempted.add(id);
			const item = screen._bySubId && screen._bySubId.get(id);
			const available = !!(result && result.available);
			if (item) {
				item.like_available = available;
			}
			if (!available) {
				removeLikeToggles(id);
			}
		} catch (err) {
			if (err && 429 === err.status) {
				// Rate-limited, not a real answer: leave it out of
				// _likeAvailAttempted so a later observeLikeAvailability()
				// call can pick it back up once the backoff clears.
				const waitMs = (Number(err.retryAfter) || 60) * 1000;
				screen._likeAvailBackoffUntil = Date.now() + waitMs;
			} else {
				screen._likeAvailAttempted.add(id);
			}
		} finally {
			screen._likeAvailInFlight = false;
			drainLikeAvailabilityQueue(screen);
		}
	}

	// Toggles a Repost for the subscription post this trigger belongs to.
	// Undoing (trashing an existing repost Mark) stays exactly as instant/
	// optimistic as toggleLike() above — there's nothing to preview when
	// removing one. Creating one (issue #393) opens the dedicated Reblog
	// preview screen (see ReblogScreen below) instead of publishing
	// straight away — the reader sees the quoted post and a field for
	// their own thoughts before anything is actually created. No
	// optimistic UI flip on this path: the button shows as reblogged once
	// the site has saved the reblog (markReblogged()), which can be after
	// the Reblog screen has closed, or later still when it was made
	// offline. A reblog of this post still waiting in the queue reopens on
	// the Reblog screen instead of starting a second one.
	async function toggleRepost(screen, trigger) {
		// Same duplicate-tap guard as toggleLike() above for the undo path;
		// the create path navigates to a whole new screen, which already
		// makes a second tap on this (now-destroyed) trigger impossible.
		if ('true' === trigger.getAttribute('data-repost-busy')) {
			return;
		}
		const id = trigger.getAttribute('data-repost-toggle');
		const item = screen && screen._bySubId && screen._bySubId.get(id);
		if (!id || !item || !item.permalink) {
			return;
		}
		const wasReposted = 'true' === trigger.getAttribute('aria-pressed');
		const existingMarkId = trigger.getAttribute('data-repost-mark-id') || '0';
		if (wasReposted) {
			trigger.setAttribute('data-repost-busy', 'true');
			setEngagementToggleState(trigger, 'repost', false, 0, item);
			try {
				await apiDelete('marks/' + existingMarkId);
				discardFeedSnapshot();
				maybeShowInteractionHint('repost', trigger);
			} catch (err) {
				setEngagementToggleState(trigger, 'repost', true, existingMarkId, item);
			} finally {
				trigger.removeAttribute('data-repost-busy');
			}
			return;
		}
		// The first-time explainer shows straight from the tap; the queue
		// is checked after it.
		maybeShowInteractionHintThen('repost', trigger, async () => {
			trigger.setAttribute('data-repost-busy', 'true');
			const queued = await findPendingReblog(item.permalink);
			trigger.removeAttribute('data-repost-busy');
			if (queued) {
				openPendingReblog(queued, screen, trigger, item);
				return;
			}
			openReblogScreen(screen, item, trigger);
		});
	}

	// The Comment toggle (issue #317; pre-check added as a #351 follow-up).
	// Replaces the old composer-based "Reply" action. Checks first, via
	// resolveCommentTarget(), whether Daymark can actually deliver a
	// comment here at all (Webmention, the one path this can silently
	// guarantee) *before* ever opening the composer — deliberately never
	// opens it only to discover after the fact that delivery would have
	// failed: typing a comment, having it fail to deliver, then having to
	// retype the exact same comment on the origin site is precisely the
	// frustrating, comment-abandoning experience this pre-check exists to
	// avoid. When Webmention isn't viable, this skips the composer
	// entirely and sends the reader straight to the origin's own comment
	// form instead — no text ever entered in Daymark, so there's nothing
	// to lose either way. No optimistic UI flip here at all (unlike
	// Like/Repost): a comment isn't a togglable per-user state, so
	// there's nothing to flip before the request settles — only a brief
	// confirmation once it does.
	async function toggleComment(screen, trigger) {
		const id = trigger.getAttribute('data-comment-toggle');
		const item = screen && screen._bySubId && screen._bySubId.get(id);
		if (!id || !item) {
			return;
		}
		maybeShowInteractionHintThen('comment', trigger, async () => {
			trigger.setAttribute('aria-busy', 'true');
			const target = await resolveCommentTarget(item, id);
			trigger.removeAttribute('aria-busy');

			// 'jetpack' (issue #391) gets the same composer treatment as
			// 'webmention': both are paths Daymark can silently guarantee
			// delivery on, so there's nothing to warn about before typing —
			// only the redirect-to-origin fallback needs the early return.
			if (!target || !['webmention', 'jetpack'].includes(target.method)) {
				openCommentTargetDirectly(target, item, trigger);
				return;
			}

			TextPromptSheet.show({
				title: __('Comment', 'daymark'),
				placeholder: __('Write a comment…', 'daymark'),
				submitLabel: __('Send', 'daymark'),
				opener: trigger,
				onSubmit: (text) => sendComment(screen, trigger, id, text),
			});
		});
	}

	// The full post view's note on why Like or Comment can't reach a
	// followed post's site (issue #561): the server's sentences, then its
	// link to the fix when the viewer may make it. Text only, escaped.
	function engagementNoteHtml(note) {
		const sentences = Array.isArray(note.sentences) ? note.sentences : [];
		const text = esc(sentences.join(' '));
		const link = note.link && note.link.url
			? ` <a href="${esc(note.link.url)}">${esc(note.link.label)}</a>`
			: '';
		return text + link;
	}

	// Cached on the item itself (screen._bySubId already keeps it around
	// for the lifetime of the current Timeline/Search/PostScreen render),
	// so tapping the same post's Comment icon twice in one session costs
	// one live check, not two — the server itself also caches the
	// underlying origin fetch (Daymark_Comment_Delivery::discover_origin_signals()),
	// so even a fresh reload of the same post is fast.
	async function resolveCommentTarget(item, id) {
		if (item.commentTarget) {
			return item.commentTarget;
		}
		try {
			const target = await apiGet('subscription-posts/' + id + '/comment-target');
			item.commentTarget = target;
			return target;
		} catch (err) {
			return null;
		}
	}

	// Webmention isn't viable here — send the reader straight to the
	// origin's own comment form instead of ever asking them to type into a
	// composer Daymark already knows it can't deliver. Tries window.open()
	// first: most browsers retain "user activation" for a short window
	// after the tap that started this, so a fast pre-check (the common
	// case, and cached after the first check on a given post) still opens
	// the new tab immediately, with nothing further for the reader to do.
	// window.open() returns null/undefined when a browser does block it
	// (a slow origin fetch outlasting that window, or a stricter browser)
	// — exactly the one case this falls back to CommentUndeliverableSheet's
	// own real, user-clicked <a target="_blank">, which has no such
	// restriction regardless of timing since the navigation itself is a
	// genuine, trusted click.
	function openCommentTargetDirectly(target, item, trigger) {
		const url = (target && target.url) || (item.permalink ? commentAnchorUrl(item.permalink) : '');
		if (!url) {
			return;
		}
		if (window.open(url, '_blank', 'noopener')) {
			return;
		}
		CommentUndeliverableSheet.show({
			title: __('Comment directly on the original site', 'daymark'),
			message: __(
				"This site doesn't support delivering comments through Daymark. Open the post to leave your comment there instead.",
				'daymark'
			),
			url,
			opener: trigger,
		});
	}

	// Error codes Daymark_Comment_Delivery::deliver() returns when it
	// genuinely couldn't deliver the comment on the author's behalf (as
	// opposed to e.g. daymark_comment_rejected, where the origin's own
	// message — "Comments are closed.", a spam rejection — already is the
	// human-relevant reason and offering a link wouldn't help, since
	// there's no comment form left to open there anyway).
	const COMMENT_UNDELIVERABLE_CODES = ['daymark_comment_requires_login', 'daymark_comment_undeliverable'];

	// No hint call here (issue #357): toggleComment() already showed/marked
	// it seen, via maybeShowInteractionHintThen(), before the TextPromptSheet
	// this is called from ever opened.
	async function sendComment(screen, trigger, id, text) {
		if (!text) {
			return;
		}
		const item = screen && screen._bySubId && screen._bySubId.get(id);
		try {
			const result = await apiPost('subscription-posts/' + id + '/comment', { text });
			if ('webmention' === result.method && result.mark_id) {
				// A Webmention comment is published as a new Mark of your own.
				discardFeedSnapshot();
			}
			if ('webmention' === result.method && result.mark_id && item) {
				trigger.classList.add('daymark-stat--active');
				item.replied_mark_id = result.mark_id;
			} else if ('jetpack' === result.method && item) {
				trigger.classList.add('daymark-stat--active');
				item.jetpack_commented = true;
			}
			if (item && result.delivery) {
				item.comment_delivery = result.delivery;
				const label = withDeliveryStatus(__('Comment', 'daymark'), result.delivery);
				trigger.setAttribute('aria-label', label);
				trigger.setAttribute('title', label);
			}
			// Replies loaded, or still loading, from before this comment
			// don't have it.
			PostScreen.forgetReplies(id, item);
			if (item) {
				// When it's already on the site (posted there directly, or
				// through WordPress.com, and not held for moderation), load
				// them again now; a Webmention reaches the site later, so the
				// next Show replies asks again instead.
				const onSite = 'jetpack' === result.method || ('native' === result.method && 'published' === result.status);
				if (
					onSite &&
					PostScreen.view &&
					PostScreen.view.item === item &&
					root.querySelector('[data-thread-body]') &&
					!root.querySelector('[data-thread-show]')
				) {
					PostScreen.loadReplies();
				}
			}
			showFlashBubble(trigger, result.message || __('Comment sent.', 'daymark'));
		} catch (err) {
			if (item && item.permalink && COMMENT_UNDELIVERABLE_CODES.includes(err.code)) {
				CommentUndeliverableSheet.show({
					title: __("Couldn't deliver your comment", 'daymark'),
					message: err.message || __("Couldn't send your comment.", 'daymark'),
					url: commentAnchorUrl(item.permalink),
					opener: trigger,
				});
			} else {
				showFlashBubble(trigger, err.message || __("Couldn't send your comment.", 'daymark'));
			}
		}
	}

	// Positions the ⋯ overflow menu's floating panel (issue #326) just below
	// and lined up with the end edge of its own trigger icon — the same simple-dropdown
	// placement the Draft ⋯ menu's .daymark-menu gets from plain CSS
	// (top/right relative to its own absolutely-positioned button). The
	// overflow trigger isn't pinned to a fixed spot the way that button is —
	// it sits inline in the interaction row, wherever that row's own
	// content happens to place it — and the panel has to remain a DOM
	// sibling of the card's own clickable button rather than a descendant
	// (interactive content, e.g. a real link out, can't validly live inside
	// another <button>), so CSS alone can't anchor it to the trigger the
	// way .daymark-menu anchors to .daymark-recent__menubtn. Measuring both
	// rects against the panel's nearest position:relative ancestor
	// (.daymark-recent__item-wrap on a Timeline card, .daymark-postview-footer
	// on the full-screen post view) and writing plain top and left/right inline
	// styles gets the same visual result with no new markup.
	// The post view's floating footer sits at the bottom of the screen, so
	// its menu opens upward, above the trigger, instead of below it.
	function positionOverflowPanel(trigger, panel) {
		const anchor = panel.closest('.daymark-recent__item-wrap, .daymark-postview-footer');
		if (!anchor) {
			return;
		}
		const anchorRect = anchor.getBoundingClientRect();
		const triggerRect = trigger.getBoundingClientRect();
		if (anchor.classList.contains('daymark-postview-footer')) {
			panel.style.top = 'auto';
			panel.style.bottom = anchorRect.bottom - triggerRect.top + 6 + 'px';
		} else {
			panel.style.top = triggerRect.bottom - anchorRect.top + 6 + 'px';
		}
		// Line the panel up with the trigger's end edge: its right edge in
		// left-to-right, its left edge in right-to-left, where the trigger
		// sits at the row's left end and a right-anchored panel would open
		// past the edge of the screen.
		if ('rtl' === window.getComputedStyle(anchor).direction) {
			panel.style.right = 'auto';
			panel.style.left = Math.max(0, triggerRect.left - anchorRect.left) + 'px';
		} else {
			panel.style.left = 'auto';
			panel.style.right = Math.max(0, anchorRect.right - triggerRect.right) + 'px';
		}
	}

	// Opens/closes the ⋯ overflow menu (issue #326) — same id-match lookup
	// toggleRoutingPanel() below already established, and the same
	// reasoning: the trigger and its panel don't share one container shape
	// between a Timeline card and the full-screen post view. Unlike
	// Routing, there's nothing to fetch — every entry this panel can hold
	// is already known client-side, so its full markup is built once at
	// render time (renderOverflowPanel()) rather than populated lazily on
	// first open. Position is (re)computed on every open, not just once at
	// render time, since the trigger's own on-screen position can shift
	// between renders (infinite scroll, a resize, orientation change).
	function toggleOverflowMenu(trigger) {
		const id = trigger.getAttribute('data-overflow-toggle');
		const panel = id ? root.querySelector('[data-overflow-panel="' + id + '"]') : null;
		if (!id || !panel) {
			return;
		}
		const wasOpen = !panel.hidden;
		closeItemMenus();
		if (wasOpen) {
			return;
		}
		positionOverflowPanel(trigger, panel);
		panel.hidden = false;
		trigger.setAttribute('aria-expanded', 'true');
		const first = panel.querySelector('.daymark-stat');
		if (first) {
			first.focus();
		}
	}

	// Reveals Unsubscribe's own confirm sub-panel inside the ⋯ overflow
	// menu (issue #326) — same shape as the Draft ⋯ menu's own Delete entry
	// (renderMarkItem()): hide the actions list, show the confirm text plus
	// Unsubscribe/Cancel buttons, and focus lands on Cancel so a stray
	// Enter is non-destructive. Called from onFeedListClick(); the trigger
	// is a real <button>, so Enter and Space reach it as a click.
	function openUnsubscribeConfirm(trigger) {
		const panel = trigger.closest('[data-overflow-panel]');
		const actions = panel ? panel.querySelector('[data-menu-actions]') : null;
		const confirm = panel ? panel.querySelector('[data-menu-confirm]') : null;
		if (actions) {
			actions.hidden = true;
		}
		if (confirm) {
			confirm.hidden = false;
			const cancelBtn = confirm.querySelector('[data-menu-unsubscribe-cancel]');
			if (cancelBtn) {
				cancelBtn.focus();
			}
		}
	}

	// Opens a Mark's or a subscription post's real permalink in a new tab
	// — the permanent stat-row replacement for the old "View full
	// post"/"View original" footer link (see expandBodyHtml()'s own
	// docblock). The URL lives directly on the element (data-external-link),
	// unlike Share, which needs a screen lookup for the title too.
	function openExternalLink(trigger) {
		const url = trigger.getAttribute('data-external-link');
		if (url) {
			window.open(url, '_blank', 'noopener');
			maybeShowInteractionHint('external', trigger);
		}
	}

	// Opens/closes a Mark's "where did this go" popover (issue #255).
	// Fetches per-connector routing detail on first open via GET
	// /marks/{id} — the same endpoint openDraft() already uses for the
	// composer's full payload — and caches the rendered result on the
	// panel itself (data-loaded) so reopening never refetches. Only one
	// item popover (this or the ⋯ menu) is ever open at a time, so this
	// closes whatever else was open first, the same way the ⋯ menu's own
	// toggle handler already does. Finds its panel by matching
	// data-routing-panel against this toggle's own id (both are always
	// rendered with the same item id) rather than a shared item-wrap
	// ancestor — the toggle and its panel don't always share one exact
	// container shape (a Timeline card's own item-wrap vs. the full-screen
	// post view's simpler meta block).
	async function toggleRoutingPanel(screen, trigger) {
		const id = trigger.getAttribute('data-routing-toggle');
		const panel = id ? root.querySelector('[data-routing-panel="' + id + '"]') : null;
		if (!id || !panel) {
			return;
		}
		const wasOpen = !panel.hidden;
		closeItemMenus();
		if (wasOpen) {
			return;
		}
		panel.hidden = false;
		trigger.setAttribute('aria-expanded', 'true');
		// On the post view, the trigger lives in the floating footer while
		// the panel sits below the post body, possibly off screen.
		if (panel.closest('.daymark-postview-meta')) {
			panel.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
		}
		if (panel.dataset.loaded) {
			return;
		}
		panel.innerHTML = '<p class="daymark-status">' + esc(__('Loading…', 'daymark')) + '</p>';
		try {
			const mark = await apiGet('marks/' + id);
			panel.innerHTML = routingPanelMarkup(mark);
			panel.dataset.loaded = '1';
		} catch (err) {
			panel.innerHTML =
				'<p class="daymark-error" role="alert">' +
				esc(__('Could not load routing detail.', 'daymark')) +
				'</p>';
		}
	}

	// Builds the popover's content from GET /marks/{id}'s response — reuses
	// the exact daymark-syndication/daymark-chip classes the Success
	// screen's own per-connector status list already established (see
	// SuccessScreen.renderDetail(), now shown only when this device can't
	// queue a publish), so a Mark's routing reads the same in both places.
	// "Your site" is always first: the canonical destination is never
	// itself a syndication target. Being on this list means the Mark is
	// there, so only a destination where something else happened (failed,
	// not supported, not available) carries a badge.
	function routingPanelMarkup(mark) {
		const targets = Array.isArray(mark.targets) ? mark.targets : [];
		const externalPosts =
			mark.external_posts && 'object' === typeof mark.external_posts ? mark.external_posts : {};
		const siteLink = mark.permalink
			? `<a class="daymark-btn daymark-btn--text" href="${esc(mark.permalink)}" target="_blank" rel="noopener">${esc(
					__('Your site', 'daymark')
			  )}</a>`
			: `<span>${esc(__('Your site', 'daymark'))}</span>`;
		const rows = targets
			.map((connectorId) => {
				const entry = externalPosts[connectorId] || {};
				const label = entry.label || connectorId;
				const chip =
					'published' === entry.status
						? ''
						: `<span class="daymark-chip daymark-chip--${routingChipModifier(entry.status)}">${esc(
								routingStatusLabel(entry.status)
						  )}</span>`;
				const target = entry.external_url
					? `<a class="daymark-btn daymark-btn--text" href="${esc(
							entry.external_url
					  )}" target="_blank" rel="noopener">${esc(label)}</a>`
					: `<span>${esc(label)}</span>`;
				return `
				<li class="daymark-syndication__item">
					<div class="daymark-syndication__row">
						${target}
						${chip}
					</div>
					${syncRecencyMarkup(entry)}
				</li>`;
			})
			.join('');
		// Copies a publishing plugin made on its own (issue #558): Jetpack
		// Social, Share on Mastodon, XPoster, and so on. Each links to the
		// copy when the plugin kept its address; an ActivityPub post is the
		// site's own post, so it's listed with no link.
		const copies = Array.isArray(mark.copies) ? mark.copies : [];
		const copyRows = copies
			.map((copy) => {
				const label = copy.label || copy.service || '';
				const target = copy.url
					? `<a class="daymark-btn daymark-btn--text" href="${esc(
							copy.url
					  )}" target="_blank" rel="noopener">${esc(label)}</a>`
					: `<span>${esc(label)}</span>`;
				const sharedBy = copy.plugin_label
					? `<p class="daymark-syndication__note">${esc(
							sprintf(
								/* translators: %s: name of the plugin that shared the Mark, e.g. "Jetpack Social" */
								__('Shared by %s', 'daymark'),
								copy.plugin_label
							)
					  )}</p>`
					: '';
				return `
				<li class="daymark-syndication__item">
					<div class="daymark-syndication__row">
						${target}
					</div>
					${sharedBy}
				</li>`;
			})
			.join('');
		return `<ul class="daymark-syndication" aria-label="${esc(__('Where this Mark was routed', 'daymark'))}">
			<li class="daymark-syndication__item">
				<div class="daymark-syndication__row">
					${siteLink}
				</div>
			</li>${rows}${copyRows}
		</ul>`;
	}

	// A backflow_supported target's replies are checked on a cadence
	// (hourly cron, plus a freshen when Notifications is viewed) that was
	// previously invisible — issue #258 surfaces it here rather than a new
	// UI element, since this popover is already "where did this go" for a
	// Mark and sync recency is the corresponding "did anything come back"
	// half of that picture. Deliberately just a "last checked" reading, not
	// a cooldown countdown: the underlying mechanism is an anti-hammering
	// window, not a promised schedule, so "checked 2 minutes ago" is the
	// accurate, sufficient signal rather than invented precision.
	function syncRecencyMarkup(entry) {
		if (!entry || !entry.backflow_supported) {
			return '';
		}
		const text = entry.backflow_last_synced_at
			? sprintf(
					/* translators: %s: relative time, e.g. "5 minutes ago" */
					__('Replies last checked %s', 'daymark'),
					relativeTime(entry.backflow_last_synced_at)
			  )
			: __('Replies not checked yet', 'daymark');
		return `<p class="daymark-syndication__recency">${esc(text)}</p>`;
	}

	function routingStatusLabel(status) {
		switch (status) {
			case 'mocked':
				return __('Mocked', 'daymark');
			case 'unsupported':
				return __('Not supported', 'daymark');
			// The target's own connector plugin was deactivated/uninstalled
			// after this was selected (issue #263) — distinct from
			// 'unsupported' (the connector exists but can't represent this
			// Mark's type) so the two read as the different problems they are.
			case 'unavailable':
				return __('Not available', 'daymark');
			case 'failed':
				return __('Failed', 'daymark');
			default:
				return status ? status : __('Unknown', 'daymark');
		}
	}

	function routingChipModifier(status) {
		if ('failed' === status || 'unsupported' === status || 'unavailable' === status) {
			return 'danger';
		}
		return 'muted';
	}

	// Shares a Mark's or a subscription post's real permalink: the OS
	// native share sheet when available (navigator.share() — this already
	// covers "open the local device's share menu" wherever a browser
	// supports it, mobile or desktop, with no separate iOS/Android/desktop
	// branching needed), falling back to a clipboard copy otherwise. A
	// user-cancelled share (AbortError) is normal, not a failure — no
	// fallback, no error shown.
	async function shareItem(screen, trigger) {
		const id = trigger.getAttribute('data-share-toggle');
		if (!id) {
			return;
		}
		const item =
			(screen && screen._byMarkId && screen._byMarkId.get(id)) ||
			(screen && screen._bySubId && screen._bySubId.get(id));
		const url = item && item.permalink;
		if (!url) {
			return;
		}
		if (navigator.share) {
			try {
				await navigator.share({ title: (item && item.title) || '', url });
				maybeShowInteractionHint('share', trigger);
				return;
			} catch (err) {
				if (err && 'AbortError' === err.name) {
					return;
				}
				// Any other failure (including a browser that advertises
				// navigator.share but rejects this particular call) falls
				// through to the clipboard-copy fallback below.
			}
		}
		await copyLinkToClipboard(url, trigger);
		maybeShowInteractionHint('share', trigger);
	}

	// Transient inline confirmation right on the tapped icon itself — no
	// separate toast/status region exists for a Timeline card's stat row
	// (unlike full-screen actions elsewhere, which each have their own
	// dedicated aria-live status paragraph). The aria-label/title swap
	// covers assistive tech; the on-screen bubble (see showFlashBubble()
	// below) covers a sighted desktop user, since a color-only change with
	// no visible text reads as "nothing happened" on a browser with no
	// navigator.share() (e.g. Firefox, which the clipboard-copy fallback
	// below always runs on) unless they happen to hover the tiny icon
	// afterward to catch the title tooltip.
	function flashShareStatus(trigger, message) {
		const original = trigger.getAttribute('aria-label') || __('Share', 'daymark');
		trigger.setAttribute('aria-label', message);
		trigger.setAttribute('title', message);
		trigger.classList.add('daymark-stat--share-copied');
		showFlashBubble(trigger, message);
		window.setTimeout(() => {
			if (trigger.isConnected) {
				trigger.setAttribute('aria-label', original);
				trigger.setAttribute('title', original);
				trigger.classList.remove('daymark-stat--share-copied');
			}
		}, 2000);
	}

	// A small floating label above a stat-row icon, visible without hovering
	// or a screen reader — appended as the trigger's own child (rather than
	// a sibling in the shared flex row) so its `position: absolute` only
	// ever needs the trigger's own `position: relative`, regardless of
	// whatever row/card layout happens to contain it. Purely decorative
	// (aria-hidden — the caller's own aria-label swap, where it has one,
	// already carries the accessible announcement) and self-removing on a
	// timer, so a rapid double-tap never leaves two stacked bubbles behind.
	// Shared by the Share toggle's clipboard-copy confirmation (originally
	// its only caller) and the Comment toggle's send confirmation.
	function showFlashBubble(trigger, message) {
		const existing = trigger.querySelector('.daymark-flash-bubble');
		if (existing) {
			existing.remove();
		}
		const bubble = document.createElement('span');
		bubble.className = 'daymark-flash-bubble';
		bubble.setAttribute('aria-hidden', 'true');
		bubble.textContent = message;
		trigger.appendChild(bubble);
		window.setTimeout(() => {
			bubble.remove();
		}, 2000);
	}

	async function copyLinkToClipboard(url, trigger) {
		try {
			await navigator.clipboard.writeText(url);
			flashShareStatus(trigger, __('Link copied', 'daymark'));
		} catch (err) {
			flashShareStatus(trigger, __("Couldn't copy link", 'daymark'));
		}
	}

	async function deleteItem(screen, confirmBtn) {
		const wrap = confirmBtn.closest('[data-item]');
		const menu = confirmBtn.closest('[data-menu]');
		if (!wrap || !menu) {
			return;
		}
		const id = wrap.getAttribute('data-item');
		const cancelBtn = menu.querySelector('[data-menu-delete-cancel]');
		const status = menu.querySelector('[data-menu-status]');
		confirmBtn.disabled = true;
		if (cancelBtn) {
			cancelBtn.disabled = true;
		}
		confirmBtn.textContent = __('Deleting…', 'daymark');
		if (status) {
			status.textContent = '';
		}
		try {
			await apiDelete('marks/' + id);
			const parentList = wrap.parentElement;
			wrap.remove();
			reflectEmptied(screen, parentList);
		} catch (err) {
			confirmBtn.disabled = false;
			if (cancelBtn) {
				cancelBtn.disabled = false;
			}
			confirmBtn.textContent = __('Delete', 'daymark');
			if (status) {
				status.textContent = sprintf(
					/* translators: %s: error message */
					__('Could not delete. %s', 'daymark'),
					err.message
				);
			}
		}
	}

	// Unsubscribes from the site a subscription post came from — directly
	// from inside the app (issue #326), without a trip to wp-admin's
	// Settings -> Daymark screen, for the "this content just isn't for me"
	// case. Reuses the exact DELETE /daymark/v1/subscriptions/{id} endpoint
	// the wp-admin Unsubscribe action already calls
	// (Daymark_Subscriptions::unsubscribe() — trashes every cached post
	// from this subscription, then the subscription row itself), so
	// neither surface's behavior can drift from the other. Modeled on
	// deleteItem() above (two-step confirm, disable-and-relabel while in
	// flight, an inline error on failure). On a Timeline card, only the
	// tapped card's own wrap is removed (reflectEmptied() then keeps the
	// emptied list honest) — any other still-visible card from the same
	// now-unsubscribed site is left alone until the next load, the same
	// "acceptable, minor staleness" tradeoff deleteItem() already accepts
	// for its own single-item scope. The full-screen post view has no card
	// wrap of its own to remove, so a successful unsubscribe there
	// navigates back to wherever the reader came from instead — there's
	// nothing left on this screen worth staying on once its source is gone.
	async function unsubscribeSite(screen, confirmBtn) {
		const subscriptionId = confirmBtn.getAttribute('data-menu-unsubscribe-confirm');
		const panel = confirmBtn.closest('[data-overflow-panel]');
		if (!subscriptionId || !panel) {
			return;
		}
		const wrap = confirmBtn.closest('.daymark-recent__item-wrap');
		const cancelBtn = panel.querySelector('[data-menu-unsubscribe-cancel]');
		const status = panel.querySelector('[data-menu-status]');
		confirmBtn.disabled = true;
		if (cancelBtn) {
			cancelBtn.disabled = true;
		}
		confirmBtn.textContent = __('Unfollowing…', 'daymark');
		if (status) {
			status.textContent = '';
		}
		try {
			await apiDelete('subscriptions/' + subscriptionId);
			discardFeedSnapshot();
			if (wrap) {
				const parentList = wrap.parentElement;
				wrap.remove();
				reflectEmptied(screen, parentList);
			} else {
				navigate((screen && screen.view && screen.view.returnTo) || '#home');
			}
		} catch (err) {
			confirmBtn.disabled = false;
			if (cancelBtn) {
				cancelBtn.disabled = false;
			}
			confirmBtn.textContent = __('Unfollow', 'daymark');
			if (status) {
				status.textContent = sprintf(
					/* translators: %s: error message */
					__('Could not unfollow. %s', 'daymark'),
					err.message
				);
			}
		}
	}

	// After a delete, keep the emptied region honest: hide an empty Drafts
	// section, or show the right empty state for whichever list this was.
	function reflectEmptied(screen, list) {
		// Me's Drafts list shows only its first few: reload it, so a draft
		// waiting behind "Show more" moves up, and the section goes away
		// with its last draft.
		if (list && list.hasAttribute('data-me-drafts')) {
			MeScreen.refreshDrafts();
			return;
		}
		if (!list || list.querySelector('[data-item]')) {
			return;
		}
		if (list.hasAttribute('data-me-scheduled')) {
			const section = list.closest('[data-me-scheduled-section]');
			if (section) {
				section.hidden = true;
			}
		} else if (list.hasAttribute('data-search-results')) {
			list.innerHTML =
				'<p class="daymark-empty">' +
				esc(__('Nothing matches. Try a different search or filter.', 'daymark')) +
				'</p>';
		} else if (list.hasAttribute('data-recent-list')) {
			screen.teardownObserver();
			const sentinel = root.querySelector('[data-recent-sentinel]');
			if (sentinel) {
				sentinel.hidden = true;
			}
			const more = root.querySelector('[data-recent-more]');
			if (more) {
				more.hidden = true;
			}
			list.innerHTML = emptyTimelineHtml();
		}
	}

	// One locally-queued (not yet synced to the server) Mark's card
	// markup — deliberately simpler than renderMarkItem()/renderMarkCore():
	// there is no server id yet, so no permalink, stats, or edit/delete
	// menu, just enough to recognize the item and (for 'queued'/'error'
	// records) resume it. A record actively 'uploading' right now has
	// nothing useful to resume — it's transient and will resolve on its
	// own within moments — so it renders as a plain, non-interactive row
	// instead of a link.
	// A pending record's status as its card should show it: a record the
	// queue is sending right now counts as uploading, unless the device is
	// offline, when it is waiting like any other queued Mark.
	function pendingDisplayStatus(record) {
		const status = record.status || 'queued';
		if ('error' === status) {
			return 'error';
		}
		if ('uploading' === status || syncingPendingIds.has(record.id)) {
			return navigator.onLine ? 'uploading' : 'queued';
		}
		return status;
	}

	// The "Uploading… 45%" label and bar for a record whose files are going
	// up. Updated in place as parts land (updatePendingProgressDom()).
	function pendingUploadingMarkup(record, label) {
		const percent = pendingProgressPercent(record.id);
		if (null === percent) {
			return label;
		}
		return `<span data-pending-percent="${esc(String(record.id))}">${esc(
			sprintf(
				/* translators: %d: upload progress, 0-100 */
				__('Uploading… %d%%', 'daymark'),
				percent
			)
		)}</span> <progress class="daymark-progress" max="100" value="${percent}" data-pending-progress="${esc(
			String(record.id)
		)}" aria-label="${esc(__('Upload progress', 'daymark'))}"></progress>`;
	}

	// What a queued Mark that failed to send says: "Couldn't publish" for
	// one on its way to being published, "Couldn't save draft" for a draft
	// (Save as Draft, a draft saved on the way out of the composer, or a
	// Contributor's Mark going to an editor as a draft).
	function pendingErrorLabel(record) {
		const payload = record.payload || {};
		return 'publish' === payload.status
			? __("Couldn't publish", 'daymark')
			: __("Couldn't save draft", 'daymark');
	}

	// A queued Mark's title on its pending card: a reblog's own title
	// ("Reblog: …"), since its caption is only the reader's comment;
	// otherwise the caption.
	function pendingTitle(payload) {
		return (
			(payload.repostOf ? (payload.title || '').trim() : '') ||
			(payload.caption || '').trim() ||
			__('Untitled Mark', 'daymark')
		);
	}

	function renderPendingItem(record) {
		const payload = record.payload || {};
		const title = pendingTitle(payload);
		const firstFile = Array.isArray(payload.newFiles) ? payload.newFiles[0] : null;
		let thumb = '';
		if (firstFile && firstFile.kind === 'image') {
			try {
				thumb = `<img class="daymark-recent__thumb" src="${esc(
					URL.createObjectURL(firstFile.blob)
				)}" alt="" />`;
			} catch (err) {
				thumb = '';
			}
		}
		const status = pendingDisplayStatus(record);
		const meta =
			status === 'error'
				? `<span class="daymark-chip daymark-chip--danger">${esc(
						pendingErrorLabel(record)
				  )}</span> ${esc(__('Tap to review and retry', 'daymark'))}`
				: status === 'uploading'
				? `<span class="daymark-chip daymark-chip--muted">${esc(
						__('Uploading', 'daymark')
				  )}</span> ${pendingUploadingMarkup(record, esc(__('Saving now…', 'daymark')))}`
				: `<span class="daymark-chip daymark-chip--draft">${esc(__('Offline', 'daymark'))}</span> ${esc(
						__("Will sync when you're back online", 'daymark')
				  )}`;
		const inner = `
					${thumb}
					<span class="daymark-recent__body">
						<span class="daymark-recent__title">${esc(title)}</span>
						<span class="daymark-recent__meta">${meta}</span>
					</span>`;
		const item =
			status === 'uploading'
				? `<span class="daymark-recent__item" aria-live="polite">${inner}</span>`
				: `<a class="daymark-recent__item" href="#create" data-resume-pending="${esc(
						String(record.id)
				  )}">${inner}</a>`;
		return `<div class="daymark-recent__item-wrap">${item}</div>`;
	}

	// A Mark you just published, while its upload is still running (or
	// waiting for a connection, or failed): shown as a card at the top of
	// the Timeline, where the finished post will appear, instead of in a
	// separate box above the feed. HomeScreen.insertPublished() swaps in the
	// real card once the server confirms it. Object URLs made for a picked
	// photo are revoked on the next refresh (pendingObjectUrls).
	let pendingObjectUrls = [];

	function renderPendingTimelineItem(record) {
		const payload = record.payload || {};
		const title = pendingTitle(payload);
		const firstFile = Array.isArray(payload.newFiles) ? payload.newFiles[0] : null;
		const kind = payload.primaryType || 'note';
		let media = '';
		if (firstFile && 'image' === firstFile.kind && firstFile.blob) {
			try {
				const url = URL.createObjectURL(firstFile.blob);
				pendingObjectUrls.push(url);
				media = `<span class="daymark-recent__thumbwrap daymark-recent__thumbwrap--media"><img class="daymark-recent__thumb" src="${esc(
					url
				)}" alt="" /></span>`;
			} catch (err) {
				media = '';
			}
		}
		const status = pendingDisplayStatus(record);
		let chip;
		if ('error' === status) {
			chip = `<span class="daymark-chip daymark-chip--danger">${esc(
				pendingErrorLabel(record)
			)}</span> ${esc(__('Tap to review and retry', 'daymark'))}`;
		} else if ('uploading' === status) {
			// Nothing to upload (a text post, a reblog): it's just being sent.
			chip = `<span class="daymark-spinner daymark-spinner--inline" aria-hidden="true"></span> ${pendingUploadingMarkup(
				record,
				esc(firstFile ? __('Uploading…', 'daymark') : __('Publishing…', 'daymark'))
			)}`;
		} else {
			chip = `<span class="daymark-chip daymark-chip--draft">${esc(__('Offline', 'daymark'))}</span> ${esc(
				__("Publishes when you're back online", 'daymark')
			)}`;
		}
		const layout = media ? 'image' : 'note';
		const inner = `
					${media}
					<span class="daymark-recent__body">
						<span class="daymark-recent__title">${esc(title)}</span>
						<span class="daymark-recent__meta daymark-recent__pendingstatus">${chip}</span>
					</span>
					<span class="daymark-recent__footer">
						${renderCardTimestampRow(
							{ date: new Date(record.updatedAt || Date.now()).toISOString() },
							__('You', 'daymark'),
							true
						)}
					</span>`;
		const card =
			'uploading' === status
				? `<div class="daymark-recent__item daymark-recent__item--${layout}" aria-busy="true">${inner}</div>`
				: `<a class="daymark-recent__item daymark-recent__item--${layout}" href="#create" data-resume-pending="${esc(
						String(record.id)
				  )}">${inner}</a>`;
		return `<div class="daymark-recent__item-wrap daymark-recent__item-wrap--pending">${renderLeadColumn(
			'',
			kind
		)}${card}</div>`;
	}

	// Wires "tap a pending item to resume it" — the offline-queue
	// counterpart to bindDraftTaps(), reopening via openPendingMark()
	// (a local IndexedDB read) instead of openDraft()'s REST fetch.
	function bindPendingTaps(container) {
		container.querySelectorAll('[data-resume-pending]').forEach((row) => {
			row.addEventListener('click', (event) => {
				event.preventDefault();
				row.setAttribute('aria-busy', 'true');
				openPendingMark(row.getAttribute('data-resume-pending')).catch(() => {
					row.removeAttribute('aria-busy');
				});
			});
		});
	}

	// Change something above a Timeline reader (a card added at the top,
	// a pending card swapped for the real one, the drafts row appearing)
	// without moving what they're reading: the first card showing below
	// the header stays where it was. Chrome and Firefox already do this
	// (CSS scroll anchoring); Safari doesn't, and without it a card added
	// above pushes the reader's place down the screen. At the top of the
	// page nothing is held, so a new card there is what you see.
	function holdScrollPlace(change) {
		const list = root.querySelector('[data-recent-list]');
		if (!list || !list.isConnected || window.scrollY < 4) {
			change();
			return;
		}
		const header = root.querySelector('.daymark-topbar');
		const top = header ? Math.max(0, header.getBoundingClientRect().bottom) : 0;
		let anchor = null;
		for (const wrap of list.querySelectorAll('.daymark-recent__item-wrap')) {
			if (wrap.getBoundingClientRect().bottom > top + 24) {
				anchor = wrap;
				break;
			}
		}
		if (!anchor) {
			change();
			return;
		}
		const before = anchor.getBoundingClientRect().top;
		change();
		if (!anchor.isConnected) {
			return;
		}
		const delta = anchor.getBoundingClientRect().top - before;
		if (Math.abs(delta) >= 1) {
			window.scrollBy(0, delta);
		}
	}

	// (Re)loads Home's Pending section from the local offline queue. Called
	// on Home init, and after anything that changes the queue (a fresh
	// offline save, or flushOfflineQueue() syncing items back out) — a no-op
	// if Home isn't the screen currently mounted, so callers never need to
	// know or care whether it's showing.
	async function refreshPendingSection() {
		const section = root.querySelector('[data-pending-section]');
		const list = root.querySelector('[data-pending-list]');
		const timeline = root.querySelector('[data-pending-timeline]');
		if (!section || !list) {
			return;
		}
		try {
			const pending = await getAllPendingMarks();
			if (!list.isConnected) {
				return;
			}
			// Most recently touched first, so an item still being edited offline
			// stays at the top.
			pending.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
			// A Mark on its way to being published goes at the top of the
			// Timeline; drafts (and anything else) stay in the Pending box.
			const isPublish = (record) =>
				record.payload && 'publish' === record.payload.status && !isScheduledPayload(record.payload);
			const publishes = timeline ? pending.filter(isPublish) : [];
			const others = timeline ? pending.filter((record) => !isPublish(record)) : pending;
			HomeScreen._pendingPublishCount = publishes.length;

			pendingObjectUrls.forEach((url) => URL.revokeObjectURL(url));
			pendingObjectUrls = [];
			holdScrollPlace(() => {
				if (timeline) {
					timeline.innerHTML = publishes.map((record) => renderPendingTimelineItem(record)).join('');
					timeline.hidden = !publishes.length;
				}
				list.innerHTML = others.map((record) => renderPendingItem(record)).join('');
				section.hidden = !others.length;
			});
			if (timeline) {
				bindPendingTaps(timeline);
			}
			bindPendingTaps(list);
		} catch (err) {
			// IndexedDB unavailable (old browser, private-mode restrictions, …):
			// the offline queue itself already degrades to "queue attempt
			// fails, error surfaces like any other failed save" — nothing to
			// show here either.
		}
	}

	// --- Shared topbar chrome: the Daymark icon link. Home shows the icon
	// paired with the "Daymark" wordmark; Explore, Notifications and Me show
	// it on its own, alongside their own screen title, so a tap back to
	// Timeline is in the same place on every one of them. Notifications
	// used to be a bell here too; it is a tab in the bottom nav now.

	function daymarkIconLink() {
		return `<a class="daymark-iconbtn daymark-iconbtn--plain" href="#home" aria-label="${esc(
			__('Daymark — go to Timeline', 'daymark')
		)}"><img class="daymark-iconbtn__icon" src="${esc(
			config.daymarkIconUrl || ''
		)}" alt="" width="32" height="32" /></a>`;
	}

	// A "go back" link — the arrow keeps its usual meaning, but Daymark's own
	// icon (never the site's Site Icon, same as every other header chrome
	// use of it) stands in for a second word alongside it, so the accessible
	// name lives on the link itself instead. Shared by every screen that
	// needs an explicit back destination (the composer, the full-screen
	// post view) rather than each hand-rolling its own copy.
	function backLinkWithIcon(hash, label) {
		return `<a class="daymark-backlink daymark-backlink--icon" href="${esc(hash)}" aria-label="${esc(
			label
		)}"><span aria-hidden="true">&larr;</span><img src="${esc(
			config.daymarkIconUrl || ''
		)}" alt="" width="22" height="22" /></a>`;
	}

	// A small bit of whimsy bookending the Timeline's own vertical rail (the
	// thin grey line drawn behind the list — see .daymark-recent__list::before
	// in app.css): a "sunrise" mark where it begins and a "sunset" mark where
	// it currently ends, in the same sunset-gradient palette (deep ember
	// overhead through to light gold) docs/brand.md already documents for the
	// app icon/banner artwork — quite literally marking a day, start to end,
	// which is the whole point of the name "Daymark". Purely decorative
	// (aria-hidden); CSS gates their visibility on the same
	// :has(.daymark-recent__typeicon) condition the rail itself uses, so
	// neither ever shows floating above/below an empty Timeline.

	function timelineStartFlourish() {
		return `<div class="daymark-timeline-flourish daymark-timeline-flourish--start" aria-hidden="true">
			<svg width="28" height="28" viewBox="0 0 28 28">
				<defs>
					<radialGradient id="daymark-flourish-start-grad" cx="50%" cy="35%" r="65%">
						<stop offset="0%" stop-color="#FFD9A8"></stop>
						<stop offset="100%" stop-color="#C93A06"></stop>
					</radialGradient>
				</defs>
				<g stroke="#C93A06" stroke-width="1.5" stroke-linecap="round" opacity="0.55">
					<line x1="14" y1="1" x2="14" y2="5"></line>
					<line x1="5.5" y1="5.5" x2="8.2" y2="8.2"></line>
					<line x1="22.5" y1="5.5" x2="19.8" y2="8.2"></line>
				</g>
				<circle cx="14" cy="15" r="6" fill="url(#daymark-flourish-start-grad)"></circle>
			</svg>
		</div>`;
	}

	function timelineEndFlourish() {
		return `<div class="daymark-timeline-flourish daymark-timeline-flourish--end" aria-hidden="true">
			<svg width="28" height="22" viewBox="0 0 28 22">
				<defs>
					<radialGradient id="daymark-flourish-end-grad" cx="50%" cy="25%" r="75%">
						<stop offset="0%" stop-color="#FFD9A8"></stop>
						<stop offset="100%" stop-color="#9E2A02"></stop>
					</radialGradient>
					<clipPath id="daymark-flourish-end-clip">
						<rect x="0" y="0" width="28" height="13"></rect>
					</clipPath>
				</defs>
				<circle cx="14" cy="13" r="6" fill="url(#daymark-flourish-end-grad)" clip-path="url(#daymark-flourish-end-clip)"></circle>
				<line x1="1" y1="13" x2="27" y2="13" stroke="#E0E0E0" stroke-width="1.5" stroke-linecap="round"></line>
			</svg>
		</div>`;
	}

	// --- Screen: Home (Timeline) ---

	// --- Timeline "last seen" marker ---
	//
	// The newest Timeline item this user has seen on Home, stored on the
	// server (Daymark_Timeline_Position) so it follows them across devices.
	// A fresh Home load opens anchored on it, with any newer posts above it
	// and a "new posts" button to jump up to them — the way a chat app
	// keeps your place at the last message you read. The server only ever
	// moves the marker to a newer item.
	let timelineLastSeen = config.timelineLastSeen || null;

	// --- Timeline reading position ---
	//
	// The item at the top of the screen when this user last looked at Home,
	// also stored on the server (Daymark_Timeline_Position) so it follows
	// them across devices. A fresh Home load opens on it. Unlike the
	// last-seen marker above, it moves both ways: it records where the
	// reader was, so scrolling down into older posts moves it down too. The
	// last-seen marker still decides how many posts count as new.
	let timelinePosition = config.timelinePosition || null;

	// How far back a fresh load looks for the reading position: requests of
	// this size (GET /timeline caps per_page at 50), up to
	// ANCHOR_SEARCH_PAGES of them. A multiple of RECENT_PER_PAGE, so
	// infinite scroll carries on from the next page exactly. A position
	// further back than that opens at the top instead.
	const LAST_SEEN_SEARCH_LIMIT = 40;
	const ANCHOR_SEARCH_PAGES = 5;

	// Debounced save of the reading position: one request after scrolling
	// stops, not one per card that passes the top of the screen.
	const POSITION_SAVE_DELAY = 1500;
	let positionSaveTimer = null;
	let positionPendingRef = null;

	function queuePositionSave(ref) {
		positionPendingRef = ref;
		if (positionSaveTimer) {
			clearTimeout(positionSaveTimer);
		}
		positionSaveTimer = setTimeout(() => flushPositionSave(false), POSITION_SAVE_DELAY);
	}

	// `leaving` uses a keepalive request, which the browser finishes even
	// as the page is hidden or closed.
	function flushPositionSave(leaving) {
		if (positionSaveTimer) {
			clearTimeout(positionSaveTimer);
			positionSaveTimer = null;
		}
		const ref = positionPendingRef;
		positionPendingRef = null;
		if (!ref || !config.nonce) {
			return;
		}
		// Keep the local copy current right away, so returning to Home in
		// this same session opens here even before the server answers.
		timelinePosition = ref;
		fetch(config.restUrl + 'timeline/position', {
			method: 'POST',
			headers: { 'X-WP-Nonce': config.nonce, 'Content-Type': 'application/json' },
			credentials: 'same-origin',
			body: JSON.stringify({ id: Number(ref.id) }),
			keepalive: !!leaving,
		}).catch(() => {
			// Best effort: a lost save only means the next visit opens
			// where the reader was a little earlier.
		});
	}

	// The Timeline item a card wrapper holds, as { id, item_type }.
	function feedWrapRef(wrap) {
		const trigger = wrap && wrap.querySelector('[data-subpost], [data-expand-post]');
		if (!trigger) {
			return null;
		}
		return trigger.hasAttribute('data-subpost')
			? { id: trigger.getAttribute('data-subpost'), item_type: 'subscription_post' }
			: { id: trigger.getAttribute('data-expand-post'), item_type: 'mark' };
	}

	function sameTimelineRef(a, b) {
		return (
			!!a &&
			!!b &&
			String(a.id) === String(b.id) &&
			('subscription_post' === a.item_type) === ('subscription_post' === b.item_type)
		);
	}

	// Debounced save of the newest card seen, so a scroll through many
	// cards sends one request, not one per card.
	const LAST_SEEN_SAVE_DELAY = 1500;
	let lastSeenSaveTimer = null;
	let lastSeenPendingId = 0;

	function timelineItemIndex(items, ref) {
		if (!ref || !Array.isArray(items)) {
			return -1;
		}
		const wantSub = 'subscription_post' === ref.item_type;
		return items.findIndex(
			(item) =>
				String(item.id) === String(ref.id) &&
				('subscription_post' === item.item_type) === wantSub
		);
	}

	// Where the Timeline lists `entry` among `items` (newest first): before
	// the first item dated earlier, or dated the same second with a lower
	// ID, as GET /timeline sorts them (an item with no date goes last
	// there). By `date_gmt`, the time it sorts by, which unlike `date` is
	// empty for a draft WordPress hasn't dated yet. An entry with no date
	// goes on top.
	function timelineSortTime(item) {
		const date = item && item.date_gmt ? parseDate(item.date_gmt) : null;
		return date ? date.getTime() : null;
	}

	function timelineInsertIndex(items, entry) {
		const time = timelineSortTime(entry);
		if (null === time) {
			return 0;
		}
		const id = Number(entry.id) || 0;
		const index = items.findIndex((item) => {
			const other = timelineSortTime(item);
			return null === other || other < time || (other === time && (Number(item.id) || 0) < id);
		});
		return index < 0 ? items.length : index;
	}

	function timelineCardSelector(item) {
		return 'subscription_post' === item.item_type
			? '[data-subpost="' + CSS.escape(String(item.id)) + '"]'
			: '[data-expand-post="' + CSS.escape(String(item.id)) + '"]';
	}

	function queueLastSeenSave(id) {
		lastSeenPendingId = id;
		if (lastSeenSaveTimer) {
			clearTimeout(lastSeenSaveTimer);
		}
		lastSeenSaveTimer = setTimeout(() => flushLastSeenSave(false), LAST_SEEN_SAVE_DELAY);
	}

	// `leaving` uses a keepalive request, which the browser finishes even
	// as the page is hidden or closed.
	function flushLastSeenSave(leaving) {
		if (lastSeenSaveTimer) {
			clearTimeout(lastSeenSaveTimer);
			lastSeenSaveTimer = null;
		}
		const id = lastSeenPendingId;
		lastSeenPendingId = 0;
		if (!id || !config.nonce) {
			return;
		}
		fetch(config.restUrl + 'timeline/last-seen', {
			method: 'POST',
			headers: { 'X-WP-Nonce': config.nonce, 'Content-Type': 'application/json' },
			credentials: 'same-origin',
			body: JSON.stringify({ id }),
			keepalive: !!leaving,
		})
			.then((res) => (res.ok ? res.json() : null))
			.then((data) => {
				if (data && 'last_seen' in data) {
					timelineLastSeen = data.last_seen;
				}
			})
			.catch(() => {
				// Best effort: a lost save only means the next visit opens
				// a little further down than it could have.
			});
	}

	// How long a refresh result stays above the Timeline.
	const REFRESH_STATUS_CLEAR_MS = 6000;

	// One plain sentence or two describing a refresh of every followed site
	// (see Daymark_Subscription_Poller::manual_refresh_all()).
	function refreshSummary(result) {
		const total = result.total || 0;
		const refreshed = result.refreshed || 0;
		const recent = result.recent || 0;
		const queued = result.queued || 0;
		const failed = result.failed || 0;
		if (!total) {
			return __("You're not following any sites yet.", 'daymark');
		}
		if (!refreshed && !queued && !failed) {
			return __('Up to date. Every site was checked in the last few minutes.', 'daymark');
		}
		const parts = [];
		if (refreshed) {
			parts.push(
				sprintf(
					/* translators: %d: number of sites checked */
					_n('Checked %d site.', 'Checked %d sites.', refreshed, 'daymark'),
					refreshed
				)
			);
		}
		if (queued) {
			parts.push(
				sprintf(
					/* translators: %d: number of sites still to be checked */
					_n('%d more is updating in the background.', '%d more are updating in the background.', queued, 'daymark'),
					queued
				)
			);
		}
		if (recent) {
			parts.push(
				sprintf(
					/* translators: %d: number of sites skipped because they were checked recently */
					_n('%d was checked recently.', '%d were checked recently.', recent, 'daymark'),
					recent
				)
			);
		}
		if (failed) {
			parts.push(
				sprintf(
					/* translators: %d: number of sites that could not be reached */
					_n("%d couldn't be reached.", "%d couldn't be reached.", failed, 'daymark'),
					failed
				)
			);
		}
		return parts.join(' ');
	}

	const HomeScreen = {
		render() {
			// Home itself is the merged Marks + subscriptions feed now, so
			// this is just a plain "go home" link — no separate screen to
			// point at. The icon is always Daymark's own bundled icon
			// (config.daymarkIconUrl), never the site's own Site Icon, so
			// the app's own header chrome reads as Daymark's brand
			// identity regardless of what a site owner sets as their Site
			// Icon — not the Timeline nav glyph the bottom nav's own
			// Timeline tab still uses.
			const wordmark = `<a class="daymark-homelink" href="#home"><img class="daymark-homelink__icon" src="${esc(
				config.daymarkIconUrl || ''
			)}" alt="" width="32" height="32" /><span>Daymark</span></a>`;
			return `
			<header class="daymark-topbar">
				<h1 class="daymark-topbar__title" tabindex="-1" data-daymark-focus>${wordmark}</h1>
				<button type="button" class="daymark-iconbtn daymark-refreshbtn" data-refresh-timeline aria-label="${esc(
					__('Refresh Timeline', 'daymark')
				)}" title="${esc(__('Refresh Timeline', 'daymark'))}">
					<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${REFRESH_GLYPH}</svg>
				</button>
			</header>
			<section class="daymark-screen" data-home-screen>
				<div class="daymark-pullrefresh" data-pull-indicator aria-hidden="true">
					<span class="daymark-spinner" aria-hidden="true"></span>
				</div>
				${timelineStartFlourish()}
				<section class="daymark-recent" data-pending-section hidden aria-labelledby="daymark-pending-heading">
					<h2 id="daymark-pending-heading" class="daymark-section-heading">${esc(__('Pending', 'daymark'))}</h2>
					<div class="daymark-recent__list" data-pending-list></div>
				</section>
				<div class="daymark-installcard" data-install-card hidden>
					<img class="daymark-installcard__icon" src="${esc(config.daymarkIconUrl || '')}" alt="" width="40" height="40" />
					<div class="daymark-installcard__text">
						<p class="daymark-installcard__title">${esc(__('Install Daymark', 'daymark'))}</p>
						<p class="daymark-installcard__body" data-install-body></p>
						<p class="daymark-installcard__body" data-install-steps hidden></p>
						<div class="daymark-installcard__actions">
							<button type="button" class="daymark-btn daymark-btn--primary daymark-installcard__btn" data-install-start hidden>${esc(
								__('Install', 'daymark')
							)}</button>
							<button type="button" class="daymark-btn--text" data-install-dismiss>${esc(__('Not now', 'daymark'))}</button>
						</div>
					</div>
				</div>
				<a class="daymark-draftsrow" href="#me" data-drafts-row hidden>
					<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"></path><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"></path></svg>
					<span class="daymark-draftsrow__label" data-drafts-row-label></span>
					<span class="daymark-draftsrow__chevron" aria-hidden="true">&rsaquo;</span>
				</a>
				<button type="button" class="daymark-newposts" data-new-posts hidden>
					<span aria-hidden="true">&uarr;</span>
					<span data-new-posts-label></span>
				</button>
				<section class="daymark-recent" aria-labelledby="daymark-recent-heading">
					<h2 id="daymark-recent-heading" class="daymark-visually-hidden">${esc(__('Timeline', 'daymark'))}</h2>
					<p class="daymark-status" data-recent-refresh-status aria-live="polite"></p>
					<div class="daymark-recent__list" data-pending-timeline hidden></div>
					<div class="daymark-recent__list" data-recent-list aria-busy="true">
						${skeletonRows(3, 'card')}
						<span class="daymark-visually-hidden">${esc(__('Loading your timeline', 'daymark'))}</span>
					</div>
					<div class="daymark-recent__sentinel" data-recent-sentinel aria-hidden="true"></div>
					<p class="daymark-recent__more" data-recent-more hidden></p>
					${timelineEndFlourish()}
				</section>
			</section>
			${navFooterMarkup('home')}`;
		},

		bindEvents() {
			// --- Per-item ⋯ menu (edit / delete) via list delegation ---
			root.querySelectorAll('[data-recent-list]').forEach((list) => {
				list.addEventListener('click', (event) => onFeedListClick(this, event));
			});
			const draftsRow = root.querySelector('[data-drafts-row]');
			if (draftsRow) {
				draftsRow.addEventListener('click', () => {
					meShowDrafts = true;
				});
			}
			const installStart = root.querySelector('[data-install-start]');
			if (installStart) {
				installStart.addEventListener('click', () => startInstall(installStart));
			}
			const installDismiss = root.querySelector('[data-install-dismiss]');
			if (installDismiss) {
				installDismiss.addEventListener('click', () => {
					dismissInstallCard();
					announce(__('You can install Daymark later from the Me tab.', 'daymark'));
				});
			}
			refreshInstallUi();
			// Pull down from the top to refresh on a touch screen. With a
			// mouse or keyboard, the header's refresh button does the same
			// (CSS shows it only where the main pointer is precise).
			this.bindPullGesture();
			const refreshBtn = root.querySelector('[data-refresh-timeline]');
			if (refreshBtn) {
				refreshBtn.addEventListener('click', () => this.pullRefresh({ fromButton: true }));
			}
			// Close any open item menu or the launcher on an outside click
			// or Escape (with focus returned to the launcher's own trigger —
			// the item menu never took focus in the first place, so it has
			// nothing to return).
			bindDismissible(this, [itemMenusDismissEntry(), navFooterDismissEntry(this)]);

			const newPosts = root.querySelector('[data-new-posts]');
			if (newPosts) {
				newPosts.addEventListener('click', () => this.jumpToNewest());
			}

			// Back to the newest post: tap an empty part of the header (the
			// web version of tapping a phone's status bar), the Daymark
			// wordmark, or the Timeline tab while already on the Timeline.
			// Those two links point at #home, so on their own they would do
			// nothing here.
			const topbar = root.querySelector('.daymark-topbar');
			if (topbar) {
				topbar.addEventListener('click', (event) => {
					const control = event.target.closest('a, button');
					if (control && !control.classList.contains('daymark-homelink')) {
						return;
					}
					event.preventDefault();
					this.jumpToNewest();
				});
			}
			const timelineTab = root.querySelector('.daymark-bottomnav__link[aria-current="page"]');
			if (timelineTab) {
				timelineTab.addEventListener('click', (event) => {
					event.preventDefault();
					this.jumpToNewest();
				});
			}

			this.bindPositionTracking();

			const more = root.querySelector('[data-recent-more]');
			if (more) {
				more.addEventListener('click', (event) => {
					if (event.target.closest('[data-recent-retry]')) {
						this.retryLoadMore();
					}
				});
			}

			bindLauncher(this);
			bindChromeAutoHide(this);
		},

		async init() {
			// No reading-position saves until the Timeline has loaded and
			// been placed; until then the top of the screen says nothing
			// about where the reader is.
			this._positionReady = false;
			// Back from Publish: open at the top, where the new Mark is,
			// rather than at the saved reading position.
			const startAtTop = homeStartAtTop;
			homeStartAtTop = false;
			this.teardownSeenObserver();
			this.watchForUserScroll();
			this._searchSeq = 0;
			this.recentPage = 1;
			this.recentDone = false;
			this.recentLoading = false;
			this._refreshing = false;
			// Keyed by id (string) → the list item, so tapping a card can
			// hand openPostView() everything it already has (title/
			// permalink/etc.) without re-querying the DOM. Separate Maps per
			// source, since a subscription post's id and a Mark's own post
			// id share no relationship and could otherwise collide.
			this._bySubId = new Map();
			this._byMarkId = new Map();
			// Most recent relative-period bucket rendered so far (issue
			// #145) — reset on every fresh init/loadRecent(), left alone by
			// loadMorePage() so an appended page continues the same run of
			// headers instead of repeating one.
			this._lastGroupKey = null;
			// Every Timeline item rendered so far, in order, across all
			// pages — what saveFeedSnapshot() captures when a card opens.
			this._items = [];

			const snapshot = takeFeedSnapshot('#home');
			if (snapshot) {
				this.restoreSnapshot(snapshot);
			}

			await refreshPendingSection();

			await this.refreshDraftsRow();

			if (snapshot) {
				// Pending and Drafts just loaded above the Timeline and may
				// have pushed it down; put the opened card back in place.
				scrollFeedToAnchor(snapshot, true);
				this.observeSeen();
				this._positionReady = true;
				return;
			}
			await this.loadRecent({ anchor: !startAtTop });
			if (startAtTop && !this._userScrolled) {
				window.scrollTo(0, 0);
			}
			this._positionReady = true;
			if (startAtTop) {
				// The top of the Timeline is where you are now.
				this.notePosition();
			}
		},

		// Drafts are counted separately so they stay reachable no matter
		// how many Marks have published since. Never throws: a drafts
		// failure never blocks the Timeline below.
		async refreshDraftsRow() {
			const draftsRow = root.querySelector('[data-drafts-row]');
			if (!draftsRow) {
				return;
			}
			try {
				const drafts = await apiGet('marks?status=draft&per_page=' + DRAFTS_ROW_PROBE);
				const count = Array.isArray(drafts) ? drafts.length : 0;
				if (!draftsRow.isConnected) {
					return;
				}
				holdScrollPlace(() => {
					const label = draftsRow.querySelector('[data-drafts-row-label]');
					if (label) {
						label.textContent = count ? draftsRowLabel(count) : '';
					}
					draftsRow.hidden = !count;
				});
			} catch (err) {
				// Leave the row as it was.
			}
		},

		// Put a Mark you just published where the Timeline lists it, by its
		// date (timelineInsertIndex()): on top for one dated now, in place
		// of its pending card (see onMarkSaved()), and further down for one
		// dated earlier, by its photo or when its draft was started
		// (publishing audit F6). When Home isn't on screen but a saved
		// Timeline is waiting to be restored (you're on the post view or the
		// Reblog screen it was opened from), it goes into that instead. A
		// no-op when the card is already there, when neither applies, or
		// when its place is past the posts loaded so far (a later page
		// brings it); the next load shows it either way.
		//
		// Returns false when the Mark is below a newer post (or past the
		// loaded ones), and true when it's on top or there was nothing
		// loaded to compare it with.
		insertPublished(item) {
			const list = root.querySelector('[data-recent-list]');
			const entry = Object.assign({ item_type: 'mark' }, item);
			if (!list || !list.isConnected) {
				if (!feedSnapshot || '#home' !== feedSnapshot.hash || !Array.isArray(feedSnapshot.items)) {
					return true;
				}
				const saved = feedSnapshot.items;
				const there = timelineItemIndex(saved, entry);
				if (there >= 0) {
					return 0 === there;
				}
				const place = timelineInsertIndex(saved, entry);
				if (place < saved.length || feedSnapshot.recentDone) {
					saved.splice(place, 0, entry);
				}
				return 0 === place;
			}
			// Publishing returns you to Home at once, so Home's own load is
			// often still on its way when the save lands, and its answer
			// can predate the Mark. loadRecent() puts it in its place.
			if (this._firstPageLoad) {
				this._publishedDuringLoad = (this._publishedDuringLoad || []).concat(entry);
			}
			if (!Array.isArray(this._items)) {
				return true;
			}
			const existing = timelineItemIndex(this._items, entry);
			if (existing >= 0) {
				return 0 === existing;
			}
			const index = timelineInsertIndex(this._items, entry);
			if (index >= this._items.length && !this.recentDone) {
				return 0 === index;
			}
			this._items.splice(index, 0, entry);
			rememberItem(this, entry);
			// Indexes into _items from here down just moved by one.
			if (Number.isFinite(this._newestSeenIndex) && index <= this._newestSeenIndex) {
				this._newestSeenIndex += 1;
			}
			// The last-seen marker moves to your own post (see onMarkSaved()),
			// so of the new posts above where Home opened, only the ones
			// above it are still new.
			if (index < (this._newPostsCount || 0)) {
				if (index > 0) {
					this._newPostsCount = index;
					this.updateNewPosts(this._newestSeenIndex);
				} else {
					this.hideNewPosts();
				}
			}
			const period = timelinePeriod(parseDate(entry.date) || new Date());
			const cardHtml = renderFeedItem(entry);
			const header = `<h3 class="daymark-section-heading daymark-recent__groupheader">${esc(period.label)}</h3>`;
			// The nearest card on screen above and below it (deleting a card
			// leaves its item in _items), with its period.
			const neighbour = (from, step) => {
				for (let i = from; i >= 0 && i < this._items.length; i += step) {
					const card = list.querySelector(timelineCardSelector(this._items[i]));
					const wrap = card && card.closest('.daymark-recent__item-wrap');
					if (wrap) {
						return { wrap, key: timelinePeriod(parseDate(this._items[i].date) || new Date()).key };
					}
				}
				return null;
			};
			const above = neighbour(index - 1, -1);
			const below = neighbour(index + 1, 1);
			holdScrollPlace(() => {
				if (!list.querySelector('.daymark-recent__item-wrap')) {
					list.innerHTML = '';
				}
				if (above && above.key === period.key) {
					above.wrap.insertAdjacentHTML('afterend', cardHtml);
				} else if (below && below.key === period.key) {
					// Under the header of the period it shares with the card below.
					below.wrap.insertAdjacentHTML('beforebegin', cardHtml);
				} else if (above) {
					above.wrap.insertAdjacentHTML('afterend', header + cardHtml);
				} else {
					list.insertAdjacentHTML('afterbegin', header + cardHtml);
				}
			});
			if (index === this._items.length - 1) {
				// Last on the list: a page loaded later carries on from its period.
				this._lastGroupKey = period.key;
			}
			observeFeaturedImages(this, list);
			this.observeSeen();
			// Reading from the top: a new Mark on top is where you are.
			if (window.scrollY < 4) {
				this.notePosition();
			}
			return 0 === index;
		},

		// Rebuild the Timeline from a saved snapshot (see feedSnapshot)
		// instead of fetching page 1 again. Items are re-rendered rather
		// than restored as saved HTML, so a Like or Bookmark changed on
		// the post view (which mutates these same item objects) shows up.
		restoreSnapshot(snapshot) {
			const list = root.querySelector('[data-recent-list]');
			const sentinel = root.querySelector('[data-recent-sentinel]');
			if (!list) {
				return;
			}
			this.recentPage = snapshot.recentPage;
			this.recentDone = snapshot.recentDone;
			this._items = snapshot.items.slice();
			this._items.forEach((item) => rememberItem(this, item));
			list.innerHTML = renderFeedItemsWithGroups(this, this._items);
			list.removeAttribute('aria-busy');
			observeRehydrateCandidates(this, list);
			observeOembedPreviewCandidates(this, list);
			observeLikeAvailability(this, list);
			observeFeaturedImages(this, list);
			if (this.recentDone) {
				if (sentinel) {
					sentinel.hidden = true;
				}
			} else {
				this.setupObserver();
			}
			// showScreen() focuses the header right after init() starts,
			// which scrolls to the top. Position the card after that.
			requestAnimationFrame(() => scrollFeedToAnchor(snapshot, false));
		},

		// (Re)load the first page of the Timeline and arm infinite scroll.
		// `anchor` (a fresh Home load only — never pull-to-refresh, which
		// asks for the newest posts) opens on the last-seen marker when it
		// is in the most recent LAST_SEEN_SEARCH_LIMIT items.
		async loadRecent({ anchor = false } = {}) {
			const list = root.querySelector('[data-recent-list]');
			const more = root.querySelector('[data-recent-more]');
			const sentinel = root.querySelector('[data-recent-sentinel]');
			if (!list) {
				return;
			}
			const heading = root.querySelector('#daymark-recent-heading');
			if (heading) {
				heading.textContent = __('Timeline', 'daymark');
			}
			this.teardownObserver();
			this.teardownSeenObserver();
			this.hideNewPosts();
			teardownRehydrateObserver(this);
			teardownOembedPreviewObserver(this);
			teardownLikeAvailabilityObserver(this);
			teardownFeaturedImages(this);
			this.recentPage = 1;
			this.recentDone = false;
			this.recentLoading = false;
			const seq = ++this._searchSeq;
			// Marks this load as the one in flight (see insertPublished()).
			// An object rather than seq, which init() resets to 0.
			const load = {};
			this._firstPageLoad = load;
			list.setAttribute('aria-busy', 'true');
			if (more) {
				more.hidden = true;
			}
			if (sentinel) {
				sentinel.hidden = false;
			}
			try {
				const items = await apiGet('timeline?per_page=' + RECENT_PER_PAGE + '&page=1');
				if (seq !== this._searchSeq || !list.isConnected) {
					return;
				}
				let arr = Array.isArray(items) ? items : [];
				// How many items this first load fetched; infinite scroll
				// resumes from the page after it.
				let loaded = RECENT_PER_PAGE;
				// A Mark of yours still uploading sits at the top of the
				// Timeline (see renderPendingTimelineItem()); opening further
				// down would hide it, so start at the top instead.
				if (this._pendingPublishCount) {
					anchor = false;
				}
				// Open on the reading position; a user who has only a
				// last-seen marker (saved before the reading position
				// existed) opens on that instead.
				const anchorRef = anchor ? timelinePosition || timelineLastSeen : null;
				let anchorIndex = anchorRef ? timelineItemIndex(arr, anchorRef) : -1;
				if (anchorRef && anchorIndex !== 0 && arr.length === RECENT_PER_PAGE) {
					// Not at the very top: load further back, both to find
					// the item when it is past the first page and so there
					// is enough below it to scroll it to the top (a short
					// list would leave the newer cards above it on screen,
					// and they would count as seen).
					try {
						let wideArr = [];
						let pages = 0;
						let wideIndex = -1;
						while (pages < ANCHOR_SEARCH_PAGES) {
							pages += 1;
							const wide = await apiGet(
								'timeline?per_page=' + LAST_SEEN_SEARCH_LIMIT + '&page=' + pages
							);
							if (seq !== this._searchSeq || !list.isConnected) {
								return;
							}
							const pageArr = Array.isArray(wide) ? wide : [];
							wideArr = wideArr.concat(pageArr);
							wideIndex = timelineItemIndex(wideArr, anchorRef);
							if (wideIndex >= 0 || pageArr.length < LAST_SEEN_SEARCH_LIMIT) {
								break;
							}
						}
						if (wideIndex >= 0) {
							arr = wideArr;
							loaded = pages * LAST_SEEN_SEARCH_LIMIT;
							anchorIndex = wideIndex;
						}
					} catch (err) {
						// Fall through to an ordinary top-of-Timeline load.
					}
				}
				this.recentPage = loaded / RECENT_PER_PAGE;
				// How many items the site sent, before adding any Mark saved
				// while this load was on its way (see insertPublished()).
				const fetched = arr.length;
				const missed = (this._publishedDuringLoad || []).filter((entry) => timelineItemIndex(arr, entry) < 0);
				this._publishedDuringLoad = [];
				missed.forEach((entry) => {
					const index = timelineInsertIndex(arr, entry);
					// Past the last item sent: a later page brings it, unless
					// this was the last one.
					if (index >= arr.length && fetched >= loaded) {
						return;
					}
					arr.splice(index, 0, entry);
					if (anchorIndex >= 0 && index <= anchorIndex) {
						anchorIndex += 1;
					}
				});
				this._bySubId.clear();
				this._byMarkId.clear();
				this._lastGroupKey = null;
				this._items = arr.slice();
				arr.forEach((item) => rememberItem(this, item));
				if (!arr.length) {
					list.innerHTML = emptyTimelineHtml();
					this.recentDone = true;
					if (sentinel) {
						sentinel.hidden = true;
					}
					return;
				}
				list.innerHTML = renderFeedItemsWithGroups(this, arr);
				observeRehydrateCandidates(this, list);
				observeOembedPreviewCandidates(this, list);
				observeLikeAvailability(this, list);
				observeFeaturedImages(this, list);
				// Position before tracking what's seen: otherwise the newest
				// cards, briefly on screen at the top, would count as seen.
				// Skipped once the reader has started scrolling on their own:
				// the load can finish seconds later, and jumping then would
				// move the page out from under them.
				if (anchorIndex > 0 && !this._userScrolled) {
					this.scrollToItem(arr[anchorIndex]);
					// "New" means newer than the newest post seen before,
					// not everything above the reading position: posts the
					// reader already scrolled past are not new.
					const seenIndex = timelineItemIndex(arr, timelineLastSeen);
					this.showNewPosts(seenIndex >= 0 ? Math.min(seenIndex, anchorIndex) : anchorIndex);
				}
				this.observeSeen();

				if (fetched < loaded) {
					// A short first page means there is nothing more to load.
					this.recentDone = true;
					if (sentinel) {
						sentinel.hidden = true;
					}
					return;
				}

				// A full page: more may exist. Prefer infinite scroll; only
				// fall back to an in-place "Load more" button when
				// IntersectionObserver is unavailable — there's nowhere else
				// to send someone; Home already has everything.
				if ('IntersectionObserver' in window) {
					this.setupObserver();
				} else if (more) {
					more.innerHTML =
						'<button type="button" class="daymark-btn daymark-btn--text" data-recent-loadmore>' +
						esc(__('Load more', 'daymark')) +
						'</button>';
					more.hidden = false;
					const btn = more.querySelector('[data-recent-loadmore]');
					if (btn) {
						btn.addEventListener('click', () => this.loadMorePage());
					}
				}
			} catch (err) {
				if (seq !== this._searchSeq || !list.isConnected) {
					return;
				}
				this._publishedDuringLoad = [];
				list.innerHTML = isAuthExpiredError(err)
					? authExpiredErrorHtml()
					: '<p class="daymark-error" role="alert">' +
					  sprintf(
							/* translators: %s: error message */
							esc(__('Could not load your timeline. %s', 'daymark')),
							esc(err.message)
					  ) +
					  '</p>';
			} finally {
				if (load === this._firstPageLoad) {
					this._firstPageLoad = null;
					list.removeAttribute('aria-busy');
				}
			}
		},

		// Append the next page when the sentinel scrolls into view.
		async loadMorePage() {
			if (this.recentLoading || this.recentDone) {
				return;
			}
			this.recentLoading = true;
			const list = root.querySelector('[data-recent-list]');
			const sentinel = root.querySelector('[data-recent-sentinel]');
			if (!list || !list.isConnected) {
				this.recentLoading = false;
				return;
			}
			const nextPage = this.recentPage + 1;
			try {
				const items = await apiGet('timeline?per_page=' + RECENT_PER_PAGE + '&page=' + nextPage);
				const fetched = Array.isArray(items) ? items : [];
				// A post added at the top since the last page (a Mark you
				// just published, say) moves everything down one, so this
				// page can start with a post already shown. Skip those.
				const arr = fetched.filter((item) => timelineItemIndex(this._items || [], item) < 0);
				if (fetched.length && list.isConnected) {
					this.recentPage = nextPage;
				}
				if (arr.length && list.isConnected) {
					this._items = (this._items || []).concat(arr);
					arr.forEach((item) => rememberItem(this, item));
					// Deliberately not resetting this._lastGroupKey first —
					// continuing from wherever loadRecent()'s own page (or a
					// prior loadMorePage() call) left off is what keeps this
					// page's own headers from repeating one still in view.
					list.insertAdjacentHTML('beforeend', renderFeedItemsWithGroups(this, arr));
					announce(
						sprintf(
							/* translators: %d: number of posts just added to the Timeline */
							_n('%d more post loaded', '%d more posts loaded', arr.length, 'daymark'),
							arr.length
						)
					);
					observeRehydrateCandidates(this, list);
					observeOembedPreviewCandidates(this, list);
					observeLikeAvailability(this, list);
					observeFeaturedImages(this, list);
					this.observeSeen();
				}
				if (fetched.length < RECENT_PER_PAGE) {
					this.recentDone = true;
					this.teardownObserver();
					if (sentinel) {
						sentinel.hidden = true;
					}
				}
			} catch (err) {
				// Keep whatever already loaded, stop scrolling for more, and
				// say so with a Retry button. Before, one failed page ended
				// the feed silently behind the decorative end mark.
				this.teardownObserver();
				const more = root.querySelector('[data-recent-more]');
				if (more && more.isConnected) {
					more.innerHTML = loadMoreErrorHtml('data-recent-retry');
					more.hidden = false;
				}
			} finally {
				this.recentLoading = false;
			}
		},

		// The Retry button under a failed page (see loadMorePage()).
		retryLoadMore() {
			const more = root.querySelector('[data-recent-more]');
			if (more) {
				more.hidden = true;
				more.innerHTML = '';
			}
			this.setupObserver();
			this.loadMorePage();
		},

		setupObserver() {
			if (!('IntersectionObserver' in window)) {
				return; // The "Load more" button is the fallback path.
			}
			const sentinel = root.querySelector('[data-recent-sentinel]');
			if (!sentinel) {
				return;
			}
			this.teardownObserver();
			this.observer = new IntersectionObserver(
				(entries) => {
					for (const entry of entries) {
						if (entry.isIntersecting) {
							this.loadMorePage();
						}
					}
				},
				{ rootMargin: NEXT_PAGE_LOOKAHEAD }
			);
			this.observer.observe(sentinel);
		},

		teardownObserver() {
			if (this.observer) {
				this.observer.disconnect();
				this.observer = null;
			}
		},

		// Note when the reader scrolls (wheel, touch, or a scrolling key)
		// before the Timeline has loaded, so loadRecent() doesn't then jump
		// them to the last-seen post. Re-armed on every init(); the
		// previous listener is removed first so they don't pile up.
		watchForUserScroll() {
			this._userScrolled = false;
			if (this._onUserScroll) {
				['wheel', 'touchmove', 'keydown'].forEach((type) =>
					window.removeEventListener(type, this._onUserScroll)
				);
			}
			this._onUserScroll = (event) => {
				if (
					'keydown' === event.type &&
					!['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', ' '].includes(event.key)
				) {
					return;
				}
				this._userScrolled = true;
			};
			['wheel', 'touchmove', 'keydown'].forEach((type) =>
				window.addEventListener(type, this._onUserScroll, { passive: true })
			);
		},

		// Scroll so a Timeline item sits just below the header, with its
		// date heading when it is the first card under one.
		scrollToItem(item) {
			const card = root.querySelector('[data-recent-list] ' + timelineCardSelector(item));
			if (!card) {
				return;
			}
			const wrap = card.closest('.daymark-recent__item-wrap') || card;
			const prev = wrap.previousElementSibling;
			const target = prev && prev.classList.contains('daymark-recent__groupheader') ? prev : wrap;
			const header = root.querySelector('.daymark-topbar');
			const offset = header ? header.offsetHeight : 0;
			window.scrollTo(0, Math.max(0, target.getBoundingClientRect().top + window.scrollY - offset));
		},

		// Watch Timeline cards and record the newest one seen. Re-callable
		// after each render: cards already watched are skipped.
		observeSeen() {
			if (!('IntersectionObserver' in window)) {
				return;
			}
			const list = root.querySelector('[data-recent-list]');
			if (!list) {
				return;
			}
			if (!this._seenObserver) {
				this._newestSeenIndex = Infinity;
				this._seenObserver = new IntersectionObserver(
					(entries) => {
						entries.forEach((entry) => {
							if (entry.isIntersecting) {
								this.noteSeen(entry.target);
							}
						});
					},
					{ threshold: 0.6 }
				);
			}
			list.querySelectorAll('.daymark-recent__item-wrap:not([data-seen-watched])').forEach((wrap) => {
				wrap.setAttribute('data-seen-watched', '');
				this._seenObserver.observe(wrap);
			});
		},

		teardownSeenObserver() {
			if (this._seenObserver) {
				this._seenObserver.disconnect();
				this._seenObserver = null;
			}
		},

		noteSeen(wrap) {
			const ref = feedWrapRef(wrap);
			if (!ref) {
				return;
			}
			const index = timelineItemIndex(this._items, ref);
			if (index < 0 || index >= this._newestSeenIndex) {
				return;
			}
			this._newestSeenIndex = index;
			this.updateNewPosts(index);
			// Nothing to save for a card at or below the stored marker; the
			// server ignores an older item anyway, this just skips the call.
			const markerIndex = timelineItemIndex(this._items, timelineLastSeen);
			if (markerIndex >= 0 && index >= markerIndex) {
				return;
			}
			queueLastSeenSave(Number(ref.id));
		},

		// Save the reading position as the reader scrolls. Re-bound on
		// every render; the previous listener is removed first so they
		// don't pile up across visits to Home.
		bindPositionTracking() {
			if (this._onPositionScroll) {
				window.removeEventListener('scroll', this._onPositionScroll);
			}
			let ticking = false;
			this._onPositionScroll = () => {
				if (ticking) {
					return;
				}
				ticking = true;
				window.requestAnimationFrame(() => {
					ticking = false;
					this.notePosition();
				});
			};
			window.addEventListener('scroll', this._onPositionScroll, { passive: true });
		},

		// The first Timeline card still showing below the header.
		topVisibleRef() {
			const list = root.querySelector('[data-recent-list]');
			if (!list || !list.isConnected) {
				return null;
			}
			const header = root.querySelector('.daymark-topbar');
			// A hidden header slides up out of view, so its bottom edge is
			// then at or above 0.
			const top = header ? Math.max(0, header.getBoundingClientRect().bottom) : 0;
			// A card counts once more than a sliver of it shows.
			const minVisible = 24;
			for (const wrap of list.querySelectorAll('.daymark-recent__item-wrap')) {
				if (wrap.getBoundingClientRect().bottom > top + minVisible) {
					return feedWrapRef(wrap);
				}
			}
			return null;
		},

		notePosition() {
			if (!this._positionReady) {
				return;
			}
			const ref = this.topVisibleRef();
			if (!ref) {
				return;
			}
			const current = positionPendingRef || timelinePosition;
			if (sameTimelineRef(ref, current)) {
				return;
			}
			queuePositionSave(ref);
		},

		// The "new posts" button: how many newer posts sit above the card
		// the Timeline opened on. Counts down as they come into view and
		// disappears once the newest has been seen.
		showNewPosts(count) {
			this._newPostsCount = count;
			this.updateNewPosts(count);
		},

		updateNewPosts(newestSeenIndex) {
			const button = root.querySelector('[data-new-posts]');
			if (!button || !this._newPostsCount) {
				return;
			}
			const count = Math.min(this._newPostsCount, newestSeenIndex);
			if (count <= 0) {
				this.hideNewPosts();
				return;
			}
			const label = sprintf(
				/* translators: %d: number of newer posts above the current one */
				_n('%d new post', '%d new posts', count, 'daymark'),
				count
			);
			const text = button.querySelector('[data-new-posts-label]');
			if (text) {
				text.textContent = label;
			}
			button.setAttribute(
				'aria-label',
				sprintf(
					/* translators: %s: e.g. "3 new posts" */
					__('%s. Jump to the newest post.', 'daymark'),
					label
				)
			);
			button.hidden = false;
		},

		hideNewPosts() {
			this._newPostsCount = 0;
			const button = root.querySelector('[data-new-posts]');
			if (button) {
				button.hidden = true;
			}
		},

		jumpToNewest() {
			const reduce =
				window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
			window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
			this.hideNewPosts();
			const first = root.querySelector('[data-recent-list] [data-subpost], [data-recent-list] [data-expand-post]');
			const target = cardFocusTarget(first);
			if (target) {
				target.focus({ preventScroll: true });
			}
		},

		// Note: loadRecent()/loadMorePage() above also arm scroll-triggered
		// rehydration of pruned subscription-post content (issue #93) via
		// teardownRehydrateObserver()/observeRehydrateCandidates() —
		// standalone functions defined after rememberItem() below, not
		// methods here, since Search never needs them (Timeline-only, per
		// the issue's own scope).

		// --- Pull-to-refresh (and the header refresh button): checks every
		// followed site in one request (POST /subscriptions/refresh), then
		// reloads the merged feed so newly found posts appear. One request
		// spends one rate-limit charge, so a long list of sites no longer
		// runs out of budget partway through. Each site still has its own
		// 15-minute cooldown; the server reports those as "checked
		// recently", and any it ran out of time for as "updating in the
		// background".

		// `fromButton`: the header button spins its own icon while the
		// refresh runs, so the pull indicator stays hidden. Showing both
		// would put two loading animations on screen for one refresh.
		async pullRefresh({ fromButton = false } = {}) {
			if (this._refreshing) {
				return;
			}
			this._refreshing = true;
			const indicator = fromButton ? null : root.querySelector('[data-pull-indicator]');
			const button = root.querySelector('[data-refresh-timeline]');
			if (indicator) {
				indicator.classList.add('is-visible', 'is-settling');
				indicator.style.transform = 'translateY(40px)';
			}
			if (button) {
				button.setAttribute('aria-busy', 'true');
				button.disabled = true;
			}
			this.setRefreshStatus(__('Checking the sites you follow…', 'daymark'), false);

			let message = '';
			try {
				const result = await apiPost('subscriptions/refresh', {});
				message = refreshSummary(result || {});
			} catch (err) {
				if (err && 429 === err.status) {
					const minutes = Math.max(1, Math.ceil((err.retryAfter || 60) / 60));
					message = sprintf(
						/* translators: %d: minutes until the Timeline can be refreshed again */
						_n(
							'You refreshed a moment ago. Try again in %d minute.',
							'You refreshed a moment ago. Try again in %d minutes.',
							minutes,
							'daymark'
						),
						minutes
					);
				} else {
					message = __("Couldn't check the sites you follow. Showing what's already here.", 'daymark');
				}
			}

			await this.loadRecent();
			// A refresh shows the newest posts, so start at the top and make
			// that the reading position too.
			window.scrollTo(0, 0);
			this.notePosition();

			this._refreshing = false;
			if (indicator) {
				indicator.classList.remove('is-visible', 'is-settling');
				indicator.style.transform = '';
			}
			if (button && button.isConnected) {
				button.removeAttribute('aria-busy');
				button.disabled = false;
			}
			this.setRefreshStatus(message, true);
		},

		// Shows a short message above the Timeline. `clearSoon` hides it
		// again after a few seconds, so a result doesn't sit above the feed
		// for the rest of the visit.
		setRefreshStatus(text, clearSoon) {
			const status = root.querySelector('[data-recent-refresh-status]');
			if (!status) {
				return;
			}
			clearTimeout(this._refreshStatusTimer);
			status.textContent = text;
			if (clearSoon && text) {
				this._refreshStatusTimer = setTimeout(() => {
					if (status.isConnected && status.textContent === text) {
						status.textContent = '';
					}
				}, REFRESH_STATUS_CLEAR_MS);
			}
		},

		// Touch-drag pull-to-refresh: only arms while the page is already
		// scrolled to the very top (otherwise this is an ordinary scroll
		// gesture over the list, not a pull).
		bindPullGesture() {
			// The whole screen, not just the Timeline list, so a pull that
			// starts on the drafts row or a pending card works too.
			const area = root.querySelector('[data-home-screen]');
			const indicator = root.querySelector('[data-pull-indicator]');
			if (!area || !indicator) {
				return;
			}
			const THRESHOLD = 64;
			let startY = 0;
			let dragging = false;
			let armed = false;

			const onStart = (event) => {
				dragging = window.scrollY <= 0 && !this._refreshing;
				armed = false;
				startY = dragging ? event.touches[0].clientY : 0;
			};
			const onMove = (event) => {
				if (!dragging) {
					return;
				}
				const delta = event.touches[0].clientY - startY;
				if (delta <= 0) {
					armed = false;
					indicator.classList.remove('is-visible', 'is-armed');
					indicator.style.transform = '';
					return;
				}
				indicator.style.transition = 'none';
				const damped = Math.min(THRESHOLD * 1.5, delta * 0.5);
				indicator.style.transform = 'translateY(' + damped + 'px)';
				indicator.classList.add('is-visible');
				armed = damped >= THRESHOLD;
				indicator.classList.toggle('is-armed', armed);
			};
			const onEnd = () => {
				if (!dragging) {
					return;
				}
				dragging = false;
				indicator.style.transition = '';
				indicator.classList.remove('is-visible', 'is-armed');
				indicator.style.transform = '';
				if (armed) {
					this.pullRefresh();
				}
				armed = false;
			};

			area.addEventListener('touchstart', onStart, { passive: true });
			area.addEventListener('touchmove', onMove, { passive: true });
			area.addEventListener('touchend', onEnd);
			area.addEventListener('touchcancel', onEnd);
		},
	};

	// --- Screen: Explore (with Search) ---
	//
	// One tab for finding things. Search sits at the top: the search box
	// and one row of filters, running the same GET /timeline query
	// (keyword, type, source, date, tag, place) and sharing its result-list
	// rendering and item interactions with Home via the functions above.
	// With nothing typed and no filter chosen the screen is at rest, and
	// shows what there is to explore, never a second Timeline: recent
	// searches, the people you follow, your tags, Bookmarks, and "Look
	// back" (issue #294; a strip of small tiles for this site's own posts
	// from about this time in earlier years and months).
	// Choosing any of them searches in place. Explore and Search were two
	// tabs until issue #269's S5; "#search" still opens this screen.

	// --- Explore: the "Look back" strip (issue #294) ---

	// Why a post is on the strip, from what GET /look-back says about it:
	// "1 year ago today", "This week in 2023", "6 months ago".
	function lookBackWhen(reason) {
		const amount = Number(reason && reason.amount) || 0;
		if (!reason || amount < 1) {
			return '';
		}
		if ('years' === reason.kind) {
			return sprintf(
				/* translators: %d: number of years. The post was published on today's date that many years ago. Keep it short. */
				_n('%d year ago today', '%d years ago today', amount, 'daymark'),
				amount
			);
		}
		if ('week' === reason.kind) {
			return sprintf(
				/* translators: %s: a four-digit year, e.g. 2023. The post was published within a few days of today's date in that year. Keep it short. */
				__('This week in %s', 'daymark'),
				String(reason.year)
			);
		}
		if ('months' === reason.kind) {
			return sprintf(
				/* translators: %d: number of months. The post was published about that many months ago. Keep it short. */
				_n('%d month ago', '%d months ago', amount, 'daymark'),
				amount
			);
		}
		return '';
	}

	// A post's day as the site's own calendar has it. The strip is about
	// calendar days, so the date isn't shifted into the phone's time zone
	// (a late-evening post would otherwise show the day after).
	function lookBackDate(value) {
		const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || ''));
		if (!match) {
			return '';
		}
		return formatAbsoluteDate(new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
	}

	// One small tile: the post's picture, or its words when it has none,
	// with why it is here and its date along the bottom. The whole tile is
	// one button that opens the post.
	function renderLookBackTile(item) {
		const text = markCardText(item).title;
		const picture = item.thumbnail
			? `<img class="daymark-lookback__img" src="${esc(item.thumbnail)}" alt="" loading="lazy" decoding="async" />
				<span class="daymark-lookback__shade" aria-hidden="true"></span>
				<span class="daymark-visually-hidden">${esc(text)}</span>`
			: `<span class="daymark-lookback__text">${esc(text)}</span>`;

		return `<button type="button" class="daymark-lookback__tile${
			item.thumbnail ? '' : ' daymark-lookback__tile--text'
		}" data-expand-post="${esc(String(item.id))}">
				${picture}
				<span class="daymark-lookback__label">
					<span class="daymark-lookback__when">${esc(lookBackWhen(item.look_back))}</span>
					<span class="daymark-lookback__date">${esc(lookBackDate(item.date))}</span>
				</span>
			</button>`;
	}

	function lookBackSkeleton(count) {
		let out = '';
		for (let i = 0; i < count; i++) {
			out += '<span class="daymark-lookback__tile daymark-skeleton" aria-hidden="true"></span>';
		}
		return out;
	}

	// --- Explore: "Sites you might follow" (issue #621) ---

	// Why a site is suggested, one phrase per reason GET
	// /suggestions/sites gives: "Follows you", "Replied to 3 of your Marks".
	function siteSuggestionReason(reason) {
		const count = Number(reason && reason.count) || 0;
		switch (reason && reason.kind) {
			case 'follows_you':
				return __('Follows you', 'daymark');
			case 'replied':
				return sprintf(
					/* translators: %d: how many of your posts this person replied to. */
					_n('Replied to %d of your Marks', 'Replied to %d of your Marks', count, 'daymark'),
					count
				);
			case 'liked':
				return sprintf(
					/* translators: %d: how many of your posts this person liked. */
					_n('Liked %d of your Marks', 'Liked %d of your Marks', count, 'daymark'),
					count
				);
			case 'reblogged':
				return sprintf(
					/* translators: %d: how many of your posts this person reblogged. */
					_n('Reblogged %d of your Marks', 'Reblogged %d of your Marks', count, 'daymark'),
					count
				);
			case 'mentioned':
				return sprintf(
					/* translators: %d: how many of your posts this person's site mentioned. */
					_n('Mentioned %d of your Marks', 'Mentioned %d of your Marks', count, 'daymark'),
					count
				);
			default:
				return '';
		}
	}

	// One suggested site: who, their address, why, and the two things to
	// do about it. Follow carries the address for the Follow a site sheet.
	function renderSiteSuggestion(site) {
		const name = String(site.name || site.host || '');
		const reasons = (Array.isArray(site.reasons) ? site.reasons : [])
			.map((reason) => siteSuggestionReason(reason))
			.filter(Boolean)
			.map((text) => `<span>${esc(text)}</span>`)
			.join('');

		return `<li class="daymark-suggest__item" data-suggest-key="${esc(String(site.key || ''))}">
				${searchAvatar('', name, 'daymark-suggest__avatar')}
				<div class="daymark-suggest__who">
					<span class="daymark-suggest__name">${esc(name)}</span>
					${site.host && site.host !== name ? `<span class="daymark-suggest__host">${esc(site.host)}</span>` : ''}
					<span class="daymark-suggest__why">${reasons}</span>
				</div>
				<div class="daymark-suggest__actions">
					<button type="button" class="daymark-btn daymark-suggest__follow" data-follow-site="${esc(
						String(site.url || '')
					)}" aria-label="${esc(
						sprintf(
							/* translators: %s: name or address of a site, such as example.com. */
							__('Follow %s', 'daymark'),
							name
						)
					)}">${esc(__('Follow', 'daymark'))}</button>
					<button type="button" class="daymark-btn daymark-btn--text daymark-suggest__dismiss" data-suggest-dismiss aria-label="${esc(
						sprintf(
							/* translators: %s: the name of a person or site. "Not now" hides this suggestion. */
							__('Not now: %s', 'daymark'),
							name
						)
					)}">${esc(__('Not now', 'daymark'))}</button>
				</div>
			</li>`;
	}

	// --- Search: starting screen and shortcuts (issue #269) ---

	// How many followed sites the starting screen's People row shows
	// (favorites first), how many shortcuts of each kind appear above the
	// results, and how much must be typed before any do.
	const SEARCH_START_PEOPLE = 30;
	const SEARCH_SUGGESTIONS_PER_KIND = 3;
	const SEARCH_SUGGEST_MIN_LENGTH = 2;

	// Recent searches stay on this device, for this user, and are never
	// sent anywhere. Five is enough to be useful and few enough to stay
	// out of the way.
	const RECENT_SEARCHES_MAX = 5;

	const RECENT_GLYPH = '<circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline>';
	const DISMISS_GLYPH = '<line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line>';
	const TAG_GLYPH =
		'<path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"></path><line x1="7" y1="7" x2="7.01" y2="7"></line>';
	const CHEVRON_GLYPH = '<polyline points="9 18 15 12 9 6"></polyline>';

	function searchRowIcon(glyph) {
		return `<svg class="daymark-searchicon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${glyph}</svg>`;
	}

	// A person's picture, or their initial when they have none.
	function searchAvatar(url, label, className) {
		return url
			? `<img class="${className}" src="${esc(url)}" alt="" loading="lazy" decoding="async" />`
			: `<span class="${className} ${className}--glyph" aria-hidden="true">${esc(
					String(label || '').trim().charAt(0).toUpperCase()
			  )}</span>`;
	}

	function recentSearchesKey() {
		return 'daymark:recent-searches:' + ((config.currentUser && config.currentUser.id) || 0);
	}

	// localStorage can throw (private browsing, storage disabled); with no
	// storage there are simply no recent searches.
	function recentSearches() {
		try {
			const saved = JSON.parse(window.localStorage.getItem(recentSearchesKey()) || '[]');
			return Array.isArray(saved)
				? saved.filter((query) => 'string' === typeof query && query).slice(0, RECENT_SEARCHES_MAX)
				: [];
		} catch (err) {
			return [];
		}
	}

	function saveRecentSearches(list) {
		try {
			if (list.length) {
				window.localStorage.setItem(recentSearchesKey(), JSON.stringify(list));
			} else {
				window.localStorage.removeItem(recentSearchesKey());
			}
		} catch (err) {
			// Nothing to do: recent searches are a convenience.
		}
	}

	// Newest first, each search once whatever its capitals.
	function rememberRecentSearch(value) {
		const query = String(value || '').trim();
		if (query.length < SEARCH_SUGGEST_MIN_LENGTH) {
			return;
		}
		const rest = recentSearches().filter((saved) => saved.toLowerCase() !== query.toLowerCase());
		saveRecentSearches([query].concat(rest).slice(0, RECENT_SEARCHES_MAX));
	}

	function forgetRecentSearch(value) {
		saveRecentSearches(recentSearches().filter((saved) => saved !== value));
	}

	function clearRecentSearches() {
		saveRecentSearches([]);
	}

	// The Date dropdown's choices. A month picked by name ('month:YYYY-MM')
	// is added as a choice of its own so the closed dropdown can show it.
	function dateOptionsMarkup(current) {
		const picked = parseMonthFilter(current);
		const options = SEARCH_DATE_FILTERS.map(
			(filter) => `<option value="${esc(filter.key)}">${esc(filter.label)}</option>`
		);
		if (picked) {
			options.push(
				`<option value="${esc(current)}">${esc(
					sprintf(
						/* translators: 1: month name, 2: four-digit year. Together, a month such as "March 2024". */
						__('%1$s %2$s', 'daymark'),
						PHP_MONTH_NAMES[picked.month],
						String(picked.year)
					)
				)}</option>`
			);
		}
		options.push(`<option value="${SEARCH_DATE_PICK_MONTH}">${esc(__('Pick a month…', 'daymark'))}</option>`);
		return options.join('');
	}

	// Makes a filter dropdown as wide as the choice it shows. A select is
	// normally as wide as its longest choice, which on Search's one-row
	// filters would push the type chips off the screen.
	function fitSelectToChoice(select) {
		if (!select || !select.isConnected || !select.options.length) {
			return;
		}
		const option = select.options[select.selectedIndex];
		const probe = document.createElement('span');
		probe.className = 'daymark-sourcefilter daymark-sourcefilter--probe';
		probe.setAttribute('aria-hidden', 'true');
		probe.textContent = option ? option.textContent : '';
		select.parentNode.appendChild(probe);
		const width = probe.getBoundingClientRect().width;
		probe.remove();
		select.style.inlineSize = width ? Math.ceil(width) + 'px' : '';
	}

	// The years "Pick a month…" offers: this year back to the site's first
	// post, and never fewer than ten, since a followed site's posts can
	// be older than anything of your own. `include` keeps a year already
	// picked on the list.
	function searchYearOptionsMarkup(include) {
		const thisYear = new Date().getFullYear();
		let first = Math.min(Number(config.searchFirstYear) || thisYear, thisYear - 10);
		if (include && include < first) {
			first = include;
		}
		const years = [];
		for (let year = thisYear; year >= first; year--) {
			years.push(`<option value="${year}">${year}</option>`);
		}
		return years.join('');
	}

	const ExploreScreen = {
		render() {
			const filterChips = SEARCH_FILTERS.map(
				(filter, index) =>
					`<button type="button" class="daymark-filterchip${
						index === 0 ? ' is-active' : ''
					}" data-filter="${esc(filter.type)}" aria-pressed="${
						index === 0 ? 'true' : 'false'
					}">${esc(filter.label)}</button>`
			).join('');
			// [data-search-start] is Explore at rest, top to bottom: recent
			// searches, Look back, People and Your tags, Sites you might
			// follow. renderStart() fills the two parts either side of Look
			// back, which starts hidden when the last visit found it empty.
			return `
			<header class="daymark-topbar">
				${daymarkIconLink()}
				<h1 class="daymark-topbar__title" tabindex="-1" data-daymark-focus>${esc(__('Explore', 'daymark'))}</h1>
			</header>
			<div class="daymark-searchbar daymark-searchbar--screen">
				<label class="daymark-visually-hidden" for="daymark-search-input">${esc(
					__('Search Daymark', 'daymark')
				)}</label>
				<div class="daymark-searchrow">
					<input type="search" id="daymark-search-input" class="daymark-input" data-search-input placeholder="${esc(
						__('Search Marks and followed sites', 'daymark')
					)}" autocomplete="off" />
					<button type="button" class="daymark-searchsaved" data-explore-bookmarks aria-pressed="false" aria-label="${esc(
						bookmarkCountLabel(bookmarkCount)
					)}" title="${esc(
						bookmarkCountLabel(bookmarkCount)
					)}"><span class="daymark-searchsaved__icon">${navIcon(BOOKMARK_GLYPH)}${bookmarkCountMark(bookmarkCount)}</span></button>
				</div>
				<div class="daymark-searchfilters" data-search-filters>
					<label class="daymark-visually-hidden" for="daymark-date-filter">${esc(
						__('Filter by date', 'daymark')
					)}</label>
					<select id="daymark-date-filter" class="daymark-sourcefilter" data-date-filter>${dateOptionsMarkup(
						''
					)}</select>
					<label class="daymark-visually-hidden" for="daymark-source-filter">${esc(
						__('Filter by source', 'daymark')
					)}</label>
					<select id="daymark-source-filter" class="daymark-sourcefilter" data-source-filter>${sourceOptionsMarkup(
						this._subscriptions
					)}</select>
					<div class="daymark-filterchips" role="group" aria-label="${esc(
						__('Search filters', 'daymark')
					)}" data-filter-chips>${filterChips}</div>
				</div>
				<div class="daymark-searchmonth" role="group" aria-label="${esc(
					__('Pick a month', 'daymark')
				)}" data-search-month hidden>
					<label class="daymark-visually-hidden" for="daymark-search-month">${esc(__('Month', 'daymark'))}</label>
					<select id="daymark-search-month" class="daymark-sourcefilter" data-search-month-name>${PHP_MONTH_NAMES.map(
						(name, index) => `<option value="${index}">${esc(name)}</option>`
					).join('')}</select>
					<label class="daymark-visually-hidden" for="daymark-search-year">${esc(__('Year', 'daymark'))}</label>
					<select id="daymark-search-year" class="daymark-sourcefilter" data-search-month-year>${searchYearOptionsMarkup()}</select>
				</div>
			</div>
			<section class="daymark-screen">
				<p class="daymark-searchbookmarks-banner" data-search-bookmarks-banner hidden>
					${esc(__('Showing your bookmarks.', 'daymark'))}
					<button type="button" class="daymark-btn daymark-btn--text" data-search-clear-bookmarks>${esc(
						__('Show everything', 'daymark')
					)}</button>
				</p>
				<p class="daymark-searchbookmarks-banner" data-search-scope-banner hidden>
					<span data-search-scope-text></span>
					<button type="button" class="daymark-btn daymark-btn--text" data-search-clear-scope>${esc(
						__('Show everything', 'daymark')
					)}</button>
				</p>
				<div class="daymark-searchstart" data-search-start hidden>
					<div class="daymark-searchstart__part" data-start-recent></div>
					<section class="daymark-recent" aria-labelledby="daymark-explore-lookback-heading"${
						this._lookBackEmpty ? ' hidden' : ''
					}>
						<h2 id="daymark-explore-lookback-heading" class="daymark-section-heading">${esc(
							__('Look back', 'daymark')
						)}</h2>
						<div class="daymark-lookback" data-explore-lookback>
							${lookBackSkeleton(3)}
							<span class="daymark-visually-hidden">${esc(__('Loading', 'daymark'))}</span>
						</div>
					</section>
					<div class="daymark-searchstart__part" data-start-people></div>
					${
						config.canManageSubscriptions
							? `<section class="daymark-recent" aria-labelledby="daymark-explore-suggest-heading" data-explore-suggest-section hidden>
						<h2 id="daymark-explore-suggest-heading" class="daymark-section-heading" tabindex="-1">${esc(
							__('Sites you might follow', 'daymark')
						)}</h2>
						<p class="daymark-suggest__note">${esc(
							__('From people already around your site. Nothing here is ranked.', 'daymark')
						)}</p>
						<ul class="daymark-suggest" data-explore-suggest></ul>
					</section>`
							: ''
					}
				</div>
				<div class="daymark-searchsuggest" data-search-suggest hidden></div>
				<section class="daymark-recent" aria-labelledby="daymark-search-results-heading" data-search-results-section>
					<h2 id="daymark-search-results-heading" class="daymark-visually-hidden">${esc(__('Results', 'daymark'))}</h2>
					<p class="daymark-searchcount" data-search-count aria-live="polite" hidden></p>
					<div class="daymark-recent__list" data-search-results>
						${skeletonRows(3, 'card')}
						<span class="daymark-visually-hidden">${esc(__('Loading', 'daymark'))}</span>
					</div>
					<div class="daymark-recent__sentinel" data-search-sentinel aria-hidden="true" hidden></div>
					<p class="daymark-recent__more" data-search-more hidden></p>
				</section>
			</section>
			${navFooterMarkup('explore')}`;
		},

		bindEvents() {
			root.querySelectorAll('[data-filter]').forEach((chip) => {
				chip.addEventListener('click', () => this.setFilter(chip.getAttribute('data-filter')));
			});

			const sourceFilter = root.querySelector('[data-source-filter]');
			if (sourceFilter) {
				sourceFilter.addEventListener('change', () => {
					this.searchSource = sourceFilter.value;
					// Only your own posts have a tag or a Check In place,
					// so choosing a followed site lets go of either.
					if (this.searchSource && 'mine' !== this.searchSource) {
						this.searchTag = null;
						this.searchPlace = '';
						this.syncScopeBanner();
					}
					this.runSearch();
				});
			}

			const input = root.querySelector('[data-search-input]');
			if (input) {
				const runDebounced = debounce(() => this.runSearch(), 250);
				input.addEventListener('input', () => {
					this.searchQuery = input.value.trim();
					runDebounced();
				});
				// A search counts as made once the box is left or the
				// keyboard's Search key is pressed, not on every letter.
				input.addEventListener('change', () => rememberRecentSearch(input.value));
			}

			const dateFilter = root.querySelector('[data-date-filter]');
			if (dateFilter) {
				dateFilter.addEventListener('change', () => {
					if (SEARCH_DATE_PICK_MONTH === dateFilter.value) {
						this.showMonthPicker();
						return;
					}
					this.searchDate = dateFilter.value;
					this.syncSearchExtras();
					this.runSearch();
				});
			}

			// "Pick a month…": a month and a year, applied as soon as
			// either changes.
			const monthName = root.querySelector('[data-search-month-name]');
			const monthYear = root.querySelector('[data-search-month-year]');
			if (monthName && monthYear) {
				const applyMonth = () => {
					this.searchDate = monthFilterKey(Number(monthYear.value), Number(monthName.value));
					this.syncSearchExtras();
					this.runSearch();
				};
				monthName.addEventListener('change', applyMonth);
				monthYear.addEventListener('change', applyMonth);
			}

			// The starting screen's recent searches, people and tags.
			const start = root.querySelector('[data-search-start]');
			if (start) {
				start.addEventListener('click', (event) => this.onStartClick(event));
			}

			// The shortcuts above the results: a person, a tag, a place.
			const suggest = root.querySelector('[data-search-suggest]');
			if (suggest) {
				suggest.addEventListener('click', (event) => this.onSuggestClick(event));
			}

			const clearScope = root.querySelector('[data-search-clear-scope]');
			if (clearScope) {
				clearScope.addEventListener('click', () => {
					this.searchTag = null;
					this.searchPlace = '';
					this.syncScopeBanner();
					this.runSearch();
				});
			}

			const list = root.querySelector('[data-search-results]');
			if (list) {
				list.addEventListener('click', (event) => onFeedListClick(this, event));
			}

			// Bookmarks sits beside the search box, so it is one tap away
			// without scrolling. It switches your bookmarks on and off, and
			// works together with the words and filters like any of them.
			const bookmarksBtn = root.querySelector('[data-explore-bookmarks]');
			if (bookmarksBtn) {
				bookmarksBtn.addEventListener('click', () => {
					this.searchBookmarked = !this.searchBookmarked;
					this.syncBookmarksBanner();
					this.runSearch();
				});
			}

			// A "Look back" tile carries the same data-expand-post a feed
			// card does, so the results list's own delegated handler opens
			// its post view and remembers where the tile sat for Back.
			const lookBack = root.querySelector('[data-explore-lookback]');
			if (lookBack) {
				lookBack.addEventListener('click', (event) => onFeedListClick(this, event));
			}

			// "Sites you might follow": Follow is the app-wide
			// [data-follow-site] button; "Not now" is handled here.
			const siteSuggestions = root.querySelector('[data-explore-suggest]');
			if (siteSuggestions) {
				siteSuggestions.addEventListener('click', (event) => {
					const dismiss = event.target.closest('[data-suggest-dismiss]');
					if (dismiss) {
						this.dismissSiteSuggestion(dismiss);
					}
				});
			}

			const more = root.querySelector('[data-search-more]');
			if (more) {
				more.addEventListener('click', (event) => {
					if (event.target.closest('[data-search-retry]')) {
						more.hidden = true;
						this.loadMoreResults();
					}
				});
			}

			const clearBookmarks = root.querySelector('[data-search-clear-bookmarks]');
			if (clearBookmarks) {
				clearBookmarks.addEventListener('click', () => {
					this.searchBookmarked = false;
					this.syncBookmarksBanner();
					this.runSearch();
				});
			}

			bindDismissible(this, [itemMenusDismissEntry(), navFooterDismissEntry(this)]);

			bindNavFooter(this);
		},

		async init() {
			this._searchSeq = 0;
			this.searchQuery = '';
			this.searchType = '';
			this.searchSource = '';
			this.searchBookmarked = false;
			this.searchDate = '';
			// One exact tag ({ id, name }) or Check In place, set from a
			// shortcut (issue #269).
			this.searchTag = null;
			this.searchPlace = '';
			// The most-used tags and the followed sites are kept from the
			// last visit and shown at once, then refreshed, so the screen
			// under "Look back" doesn't grow while it is being read.
			this._topTags = this._topTags || null;
			this._subscriptions = this._subscriptions || [];
			this._suggestions = null;
			this._bySubId = new Map();
			this._byMarkId = new Map();
			// The cards currently shown: the results, or at rest the "Look
			// back" tiles' posts (kept in _memories). What
			// saveFeedSnapshot() captures when one opens.
			this._items = [];
			this._memories = [];

			// Coming back from a post opened here: restore the same
			// filters and results, and the card's place, instead of
			// searching again from the top (see feedSnapshot).
			const snapshot = takeFeedSnapshot('#explore');

			if (snapshot) {
				searchPreset = null;
				this.searchQuery = snapshot.query || '';
				this.searchType = snapshot.type || '';
				this.searchSource = snapshot.source || '';
				this.searchBookmarked = !!snapshot.bookmarked;
				this.searchDate = snapshot.date || '';
				this.searchTag = snapshot.tag || null;
				this.searchPlace = snapshot.place || '';
			}

			// A preset handed over right before navigate('#explore') ("My
			// marks" on Me, a card's site icon) — the same one-shot
			// pattern state.pendingType already uses for the composer.
			if (searchPreset) {
				this.searchType = searchPreset.type || '';
				this.searchSource = searchPreset.source || '';
				this.searchQuery = searchPreset.query || '';
				this.searchBookmarked = !!searchPreset.bookmarked;
				searchPreset = null;
			}

			this.syncFilterChips();
			this.syncBookmarksBanner();
			this.syncScopeBanner();
			this.syncSearchExtras();
			const input = root.querySelector('[data-search-input]');
			if (input && this.searchQuery) {
				input.value = this.searchQuery;
			}
			// The number on the Bookmarks button: render() drew the last
			// known one, and this checks it (a bookmark may have been saved
			// or removed on another device). Left running, not awaited.
			refreshBookmarkCount();

			// The People row rings whoever has a post that arrived since
			// the visit before this one. A visit lasts until another tab
			// is opened: a post opened from here, the Following page, and
			// the way back from either are all one visit, so its rings
			// stay. showScreen() calls init() before it records this
			// screen, so lastMainScreen is still the tab before this one.
			// A visit that opens on results (a preset) shows no People
			// row, so it isn't counted and the rings wait for the next.
			if ('#explore' !== lastMainScreen) {
				this._peopleSince = '';
				this._peopleLooked = new Set();
				if (this.isIdle()) {
					this.markVisit();
				}
			}

			this.loadSubscriptionsForFilter();
			this.loadTopTags();
			if (snapshot && !this.isIdle()) {
				// Back from a result: the same results, without asking
				// again. "Look back" loads behind them, for when the
				// search is cleared.
				this.showStart(false);
				this.fitFilters();
				this.restoreSnapshot(snapshot);
				this.loadMemories();
				this.loadSiteSuggestions();
				return;
			}
			if (snapshot) {
				// Back from a "Look back" tile: the same tiles, and the
				// opened one back in its place instead of the top.
				this.showMemories(snapshot.items.slice());
				this.loadSiteSuggestions();
				await this.runSearch();
				// showScreen() focuses the header right after init()
				// starts, which scrolls to the top. Position the tile
				// after: along the strip first, then down the page.
				requestAnimationFrame(() => {
					const tile = root.querySelector('[data-explore-lookback] ' + snapshot.anchorSelector);
					if (tile) {
						tile.scrollIntoView({ block: 'nearest', inline: 'nearest' });
					}
					scrollFeedToAnchor(snapshot, true);
				});
				return;
			}
			// Deliberately kicked off and left running, not awaited: the
			// memories and everything else here load independently, and
			// one failing never blocks another.
			this.loadMemories();
			this.loadSiteSuggestions();
			await this.runSearch();
		},

		// Fills "Look back" with a tile per post, or takes the section
		// away when there are none. At rest they are the screen's cards, so
		// a tap can hand openPostView() its item.
		showMemories(items) {
			this._memories = Array.isArray(items) ? items : [];
			const list = root.querySelector('[data-explore-lookback]');
			if (!list || !list.isConnected) {
				return;
			}
			// Remembered for the next visit (see render()): "Look back" is
			// above the People row, so a strip that turns out to be empty
			// would otherwise pull the row up each time Explore opens.
			this._lookBackEmpty = !this._memories.length;
			const section = list.closest('section');
			if (!this._memories.length) {
				section.remove();
			} else {
				list.innerHTML = this._memories.map((item) => renderLookBackTile(item)).join('');
				section.hidden = false;
			}
			if (this.isIdle()) {
				this.useMemoriesAsItems();
			}
		},

		useMemoriesAsItems() {
			this._bySubId.clear();
			this._byMarkId.clear();
			this._items = this._memories.slice();
			this._items.forEach((item) => rememberItem(this, item));
		},

		// GET /look-back: this site's posts from about this time in
		// earlier years, six months ago and one month ago (issue #294),
		// each saying why it is there. A failed fetch shows an inline
		// error in the section; nothing found removes it.
		async loadMemories() {
			const list = root.querySelector('[data-explore-lookback]');
			if (!list) {
				return;
			}
			let items;
			try {
				items = await apiGet('look-back');
			} catch (err) {
				if (list.isConnected) {
					list.innerHTML =
						'<p class="daymark-error" role="alert">' +
						esc(__("Couldn't load your memories. Try again in a moment.", 'daymark')) +
						'</p>';
				}
				return;
			}
			if (!list.isConnected) {
				return;
			}
			this.showMemories(Array.isArray(items) ? items : []);
		},

		// GET /suggestions/sites: "Sites you might follow" (issue #621), for
		// someone who can follow sites. A short list from the site's own
		// circle, each with why it is there. The section stays hidden
		// until there is something to show, and a failed fetch leaves it
		// hidden: a suggestion is never worth an error message.
		async loadSiteSuggestions() {
			if (!root.querySelector('[data-explore-suggest]')) {
				return;
			}
			let sites;
			try {
				sites = await apiGet('suggestions/sites');
			} catch (err) {
				return;
			}
			this.showSiteSuggestions(sites);
		},

		showSiteSuggestions(sites) {
			const list = root.querySelector('[data-explore-suggest]');
			if (!list || !list.isConnected) {
				return;
			}
			const rows = Array.isArray(sites) ? sites : [];
			list.innerHTML = rows.map((site) => renderSiteSuggestion(site)).join('');
			list.closest('section').hidden = !rows.length;
		},

		// "Not now": the row goes at once and the site remembers it for
		// this person (POST /suggestions/sites/{key}/dismiss), answering
		// with the list as it now stands so the next site can step in.
		// Focus moves to the row that took its place, or to the heading.
		async dismissSiteSuggestion(button) {
			const row = button.closest('[data-suggest-key]');
			const list = root.querySelector('[data-explore-suggest]');
			if (!row || !list || button.disabled) {
				return;
			}
			button.disabled = true;
			const index = Array.prototype.indexOf.call(list.children, row);
			let sites;
			try {
				sites = await apiPost(
					'suggestions/sites/' + encodeURIComponent(row.getAttribute('data-suggest-key')) + '/dismiss',
					{}
				);
			} catch (err) {
				button.disabled = false;
				announce(__("Couldn't hide that suggestion. Try again in a moment.", 'daymark'));
				return;
			}
			if (!list.isConnected) {
				return;
			}
			this.showSiteSuggestions(sites);
			const next = list.children[Math.min(index, list.children.length - 1)];
			const target = next
				? next.querySelector('[data-follow-site]')
				: root.querySelector('[data-search-input]');
			if (target) {
				target.focus({ preventScroll: true });
			}
			announce(__('Suggestion hidden.', 'daymark'));
		},

		// Re-render the saved results rather than searching again, so the
		// list (and any Like or Bookmark changed on the post view, which
		// mutates these same item objects) matches what the reader left.
		restoreSnapshot(snapshot) {
			const list = root.querySelector('[data-search-results]');
			if (!list) {
				return;
			}
			this._items = snapshot.items.slice();
			this._items.forEach((item) => rememberItem(this, item));
			list.innerHTML = this._items.map((item) => renderFeedItem(item)).join('');
			observeLikeAvailability(this, list);
			observeFeaturedImages(this, list);
			this._searchParams = snapshot.searchParams || '';
			this._searchPage = snapshot.searchPage || 1;
			this._searchDone = snapshot.searchDone !== false;
			this.showResultCount(undefined === snapshot.searchTotal ? null : snapshot.searchTotal);
			if (!this._searchDone) {
				this.setupSearchObserver();
			}
			// showScreen() focuses the header right after init() starts,
			// which scrolls to the top. Position the card after that.
			requestAnimationFrame(() => scrollFeedToAnchor(snapshot, true));
		},

		syncFilterChips() {
			root.querySelectorAll('[data-filter]').forEach((chip) => {
				const active = (chip.getAttribute('data-filter') || '') === this.searchType;
				chip.classList.toggle('is-active', active);
				chip.setAttribute('aria-pressed', active ? 'true' : 'false');
				// The row scrolls sideways, so a type chosen elsewhere
				// (a preset from another screen) may start off screen.
				if (active && this.searchType && 'function' === typeof chip.scrollIntoView) {
					chip.scrollIntoView({ block: 'nearest', inline: 'nearest' });
				}
			});
		},

		setFilter(type) {
			this.searchType = type || '';
			this.syncFilterChips();
			this.runSearch();
		},

		syncBookmarksBanner() {
			const banner = root.querySelector('[data-search-bookmarks-banner]');
			if (banner) {
				banner.hidden = !this.searchBookmarked;
			}
			const button = root.querySelector('[data-explore-bookmarks]');
			if (button) {
				button.setAttribute('aria-pressed', this.searchBookmarked ? 'true' : 'false');
			}
		},

		// Shows which exact tag or place the results are narrowed to, with
		// the way back out. Bookmarks has its own line, above.
		syncScopeBanner() {
			const banner = root.querySelector('[data-search-scope-banner]');
			const text = root.querySelector('[data-search-scope-text]');
			if (!banner || !text) {
				return;
			}
			if (this.searchTag) {
				text.textContent = sprintf(
					/* translators: %s: a tag's name */
					__('Showing Marks tagged %s.', 'daymark'),
					this.searchTag.name
				);
			} else if (this.searchPlace) {
				text.textContent = sprintf(
					/* translators: %s: a place's name */
					__('Showing Check Ins at %s.', 'daymark'),
					this.searchPlace
				);
			}
			banner.hidden = !this.searchTag && !this.searchPlace;
		},

		// Reflects the current date filter back onto its controls: the
		// dropdown (with a picked month added as a choice of its own, so
		// the pill can name it) and the month and year beside it.
		syncSearchExtras() {
			const date = root.querySelector('[data-date-filter]');
			if (date) {
				date.innerHTML = dateOptionsMarkup(this.searchDate);
				date.value = this.searchDate;
			}
			const picked = parseMonthFilter(this.searchDate);
			const row = root.querySelector('[data-search-month]');
			if (row) {
				row.hidden = !picked;
			}
			if (picked) {
				const monthName = root.querySelector('[data-search-month-name]');
				const monthYear = root.querySelector('[data-search-month-year]');
				if (monthName) {
					monthName.value = String(picked.month);
				}
				if (monthYear) {
					monthYear.innerHTML = searchYearOptionsMarkup(picked.year);
					monthYear.value = String(picked.year);
				}
			}
		},

		// "Pick a month…" was chosen: start on the newest month the
		// choices above it don't already cover, and let the two
		// dropdowns take it from there.
		showMonthPicker() {
			const now = new Date();
			const start = parseMonthFilter(this.searchDate) || {
				year: new Date(now.getFullYear(), now.getMonth() - 2, 1).getFullYear(),
				month: new Date(now.getFullYear(), now.getMonth() - 2, 1).getMonth(),
			};
			this.searchDate = monthFilterKey(start.year, start.month);
			this.syncSearchExtras();
			this.runSearch();
			const monthName = root.querySelector('[data-search-month-name]');
			if (monthName) {
				monthName.focus();
			}
		},

		fitFilters() {
			fitSelectToChoice(root.querySelector('[data-date-filter]'));
			fitSelectToChoice(root.querySelector('[data-source-filter]'));
		},

		// Nothing typed and nothing chosen: Explore is at rest and shows
		// what there is to explore, not a second copy of the Timeline
		// (issue #269).
		isIdle() {
			return (
				!this.searchQuery &&
				!this.searchType &&
				!this.searchSource &&
				!this.searchBookmarked &&
				!this.searchDate &&
				!this.searchTag &&
				!this.searchPlace
			);
		},

		// Swaps between the screen at rest (the starting screen) and the
		// results.
		showStart(show) {
			const start = root.querySelector('[data-search-start]');
			const results = root.querySelector('[data-search-results-section]');
			if (start) {
				start.hidden = !show;
			}
			if (results) {
				results.hidden = show;
			}
			if (show) {
				this.renderSuggestions(null);
			}
		},

		// The starting screen's own parts: recent searches above "Look
		// back", then the people you follow and your most used tags under
		// it. Each is left out when it has nothing. "Look back" and "Sites
		// you might follow" sit in the same container and are filled by
		// their own loaders, so drawing these again leaves them alone.
		renderStart() {
			const recentPart = root.querySelector('[data-start-recent]');
			const peoplePart = root.querySelector('[data-start-people]');
			if (!recentPart || !peoplePart) {
				return;
			}
			const recent = recentSearches();
			const recentHtml = recent.length
				? `<section class="daymark-searchstart__section" aria-labelledby="daymark-search-recent-heading">
					<h2 id="daymark-search-recent-heading" class="daymark-section-heading">${esc(__('Recent searches', 'daymark'))}</h2>
					<ul class="daymark-searchstart__recent">${recent
						.map(
							(query) =>
								`<li class="daymark-searchstart__recentrow"><button type="button" class="daymark-searchstart__recentbtn" data-recent-search="${esc(
									query
								)}">${searchRowIcon(RECENT_GLYPH)}<span>${esc(query)}</span></button><button type="button" class="daymark-searchstart__forget" data-recent-forget="${esc(
									query
								)}" aria-label="${esc(
									sprintf(
										/* translators: %s: a past search */
										__('Remove %s from recent searches', 'daymark'),
										query
									)
								)}">${searchRowIcon(DISMISS_GLYPH)}</button></li>`
						)
						.join('')}</ul>
				</section>`
				: '';

			const user = config.currentUser || {};
			const label = (sub) => (sub.site_title && sub.site_title.trim() ? sub.site_title : sub.site_url);
			// You, then whoever posted last (GET /subscriptions' last_post_at,
			// UTC in one format, so it sorts as text). A site with no post
			// kept comes after the rest, and a tie goes A to Z.
			const lastPost = (sub) => sub.last_post_at || '';
			// A ring for a site with a post received since the visit before
			// this one (see init()), until it is tapped. Both times are the
			// site's own clock, UTC in one format, so they compare as text.
			const since = this._peopleSince || '';
			const looked = this._peopleLooked || new Set();
			const isNew = (sub) => !!since && (sub.last_received_at || '') > since && !looked.has(String(sub.id));
			const people = [{ source: 'mine', label: __('You', 'daymark'), icon: user.avatarUrl || '' }].concat(
				(this._subscriptions || [])
					.slice()
					.sort(
						(a, b) =>
							lastPost(b).localeCompare(lastPost(a)) ||
							label(a).localeCompare(label(b), undefined, { sensitivity: 'base' })
					)
					.slice(0, SEARCH_START_PEOPLE)
					.map((sub) => ({
						source: String(sub.id),
						label: label(sub),
						icon: sub.site_icon_url || '',
						isNew: isNew(sub),
					}))
			);
			// "See all" opens the Following page (every site, the stars,
			// Follow a site), which then goes Back to here.
			const peopleHtml = `<section class="daymark-searchstart__section" aria-labelledby="daymark-search-people-heading">
					<div class="daymark-searchstart__head">
						<h2 id="daymark-search-people-heading" class="daymark-section-heading">${esc(__('People', 'daymark'))}</h2>
						<a class="daymark-searchstart__all" href="#following" data-people-all aria-label="${esc(
							__('See all the sites you follow', 'daymark')
						)}">${esc(__('See all', 'daymark'))}</a>
					</div>
					<ul class="daymark-searchstart__people">${people
						.map(
							(person) =>
								`<li><button type="button" class="daymark-searchstart__person${
									person.isNew ? ' is-new' : ''
								}" data-start-source="${esc(person.source)}"${
									person.isNew
										? ` aria-label="${esc(
												sprintf(
													/* translators: %s: the name of a followed site that has posts newer than your last visit */
													__('%s, new posts', 'daymark'),
													person.label
												)
										  )}"`
										: ''
								}>${searchAvatar(person.icon, person.label, 'daymark-searchstart__avatar')}<span class="daymark-searchstart__name">${esc(
									person.label
								)}</span></button></li>`
						)
						.join('')}</ul>
				</section>`;

			const tags = Array.isArray(this._topTags) ? this._topTags : [];
			const tagsHtml = tags.length
				? `<section class="daymark-searchstart__section" aria-labelledby="daymark-search-tags-heading">
					<h2 id="daymark-search-tags-heading" class="daymark-section-heading">${esc(__('Your tags', 'daymark'))}</h2>
					<div class="daymark-searchstart__tags">${tags
						.map(
							(tag) =>
								`<button type="button" class="daymark-filterchip" data-start-tag="${esc(
									String(tag.id)
								)}" data-tag-name="${esc(tag.name)}">${esc(
									sprintf(
										/* translators: %s: a tag's name. The # marks it as a tag. */
										__('#%s', 'daymark'),
										tag.name
									)
								)}</button>`
						)
						.join('')}</div>
				</section>`
				: '';

			recentPart.innerHTML = recentHtml;
			peoplePart.innerHTML = peopleHtml + tagsHtml;
		},

		onStartClick(event) {
			const forget = event.target.closest('[data-recent-forget]');
			if (forget) {
				forgetRecentSearch(forget.getAttribute('data-recent-forget'));
				this.renderStart();
				const next = root.querySelector('[data-recent-forget], [data-search-input]');
				if (next) {
					next.focus();
				}
				return;
			}
			const recent = event.target.closest('[data-recent-search]');
			if (recent) {
				this.searchQuery = recent.getAttribute('data-recent-search');
				const input = root.querySelector('[data-search-input]');
				if (input) {
					input.value = this.searchQuery;
				}
				rememberRecentSearch(this.searchQuery);
				this.runSearch();
				return;
			}
			if (event.target.closest('[data-people-all]')) {
				// The link itself opens the Following page.
				followingReturnTo = '#explore';
				return;
			}
			const person = event.target.closest('[data-start-source]');
			if (person) {
				// Looked at, so its ring is done for this visit.
				if (this._peopleLooked) {
					this._peopleLooked.add(person.getAttribute('data-start-source'));
				}
				this.chooseSource(person.getAttribute('data-start-source'));
				return;
			}
			const tag = event.target.closest('[data-start-tag]');
			if (tag) {
				this.chooseTag(Number(tag.getAttribute('data-start-tag')), tag.getAttribute('data-tag-name'));
			}
		},

		// The three shortcut taps. Each one answers the question the
		// typed words were asking, so the words are cleared.
		clearQuery() {
			this.searchQuery = '';
			const input = root.querySelector('[data-search-input]');
			if (input) {
				input.value = '';
			}
		},

		chooseSource(source) {
			this.clearQuery();
			this.searchSource = source || '';
			const select = root.querySelector('[data-source-filter]');
			if (select) {
				select.value = this.searchSource;
			}
			if (this.searchSource && 'mine' !== this.searchSource) {
				this.searchTag = null;
				this.searchPlace = '';
			}
			this.syncScopeBanner();
			this.runSearch();
		},

		// Only your own posts have tags or places, so a followed site
		// chosen earlier is let go of.
		chooseTag(id, name) {
			this.clearQuery();
			this.searchTag = id ? { id, name: name || '' } : null;
			this.searchPlace = '';
			this.dropFollowedSource();
			this.syncScopeBanner();
			this.runSearch();
		},

		choosePlace(name) {
			this.clearQuery();
			this.searchPlace = name || '';
			this.searchTag = null;
			this.dropFollowedSource();
			this.syncScopeBanner();
			this.runSearch();
		},

		dropFollowedSource() {
			if (this.searchSource && 'mine' !== this.searchSource) {
				this.searchSource = '';
				const select = root.querySelector('[data-source-filter]');
				if (select) {
					select.value = '';
				}
			}
		},

		onSuggestClick(event) {
			const row = event.target.closest('[data-suggest]');
			if (!row) {
				return;
			}
			const kind = row.getAttribute('data-suggest');
			if ('person' === kind) {
				this.chooseSource(row.getAttribute('data-suggest-source'));
			} else if ('tag' === kind) {
				this.chooseTag(Number(row.getAttribute('data-suggest-tag')), row.getAttribute('data-suggest-name'));
			} else if ('place' === kind) {
				this.choosePlace(row.getAttribute('data-suggest-name'));
			}
			const input = root.querySelector('[data-search-input]');
			if (input) {
				input.focus();
			}
		},

		// The people whose name holds what was typed: you, then the sites
		// you follow. Matched here, from the list Search already has,
		// with the same "name contains" rule the server uses to find
		// their posts.
		matchingPeople(query) {
			const needle = query.toLowerCase();
			const user = config.currentUser || {};
			const people = [];
			if (user.displayName && user.displayName.toLowerCase().includes(needle)) {
				people.push({ source: 'mine', label: user.displayName, icon: user.avatarUrl || '', mine: true });
			}
			(this._subscriptions || []).forEach((sub) => {
				const title = sub.site_title && sub.site_title.trim() ? sub.site_title : '';
				if (title && title.toLowerCase().includes(needle)) {
					people.push({ source: String(sub.id), label: title, icon: sub.site_icon_url || '', mine: false });
				}
			});
			return people.slice(0, SEARCH_SUGGESTIONS_PER_KIND);
		},

		// The shortcuts above the results for what is typed: a person
		// whose posts to see, a tag, a Check In place. `found` is GET
		// /search/suggestions' answer, or null to clear the block. A kind
		// already chosen isn't offered again.
		renderSuggestions(found) {
			const block = root.querySelector('[data-search-suggest]');
			if (!block) {
				return;
			}
			this._suggestions = found;
			const query = this.searchQuery;
			if (!found || query.length < SEARCH_SUGGEST_MIN_LENGTH) {
				block.hidden = true;
				block.innerHTML = '';
				return;
			}
			const chevron = searchRowIcon(CHEVRON_GLYPH);
			const rows = [];
			if (!this.searchSource && !this.searchTag && !this.searchPlace) {
				this.matchingPeople(query).forEach((person) => {
					rows.push(
						`<button type="button" class="daymark-searchsuggest__row" data-suggest="person" data-suggest-source="${esc(
							person.source
						)}">${searchAvatar(person.icon, person.label, 'daymark-searchsuggest__figure')}<span class="daymark-searchsuggest__body"><span class="daymark-searchsuggest__title">${esc(
							person.label
						)}</span><span class="daymark-searchsuggest__meta">${esc(
							person.mine ? __('You · see all your Marks', 'daymark') : __('Someone you follow · see all their posts', 'daymark')
						)}</span></span>${chevron}</button>`
					);
				});
			}
			if (!this.searchTag && !this.searchPlace) {
				(Array.isArray(found.tags) ? found.tags : []).forEach((tag) => {
					rows.push(
						`<button type="button" class="daymark-searchsuggest__row" data-suggest="tag" data-suggest-tag="${esc(
							String(tag.id)
						)}" data-suggest-name="${esc(tag.name)}"><span class="daymark-searchsuggest__figure daymark-searchsuggest__figure--glyph" aria-hidden="true">${searchRowIcon(
							TAG_GLYPH
						)}</span><span class="daymark-searchsuggest__body"><span class="daymark-searchsuggest__title">${esc(
							sprintf(
								/* translators: %s: a tag's name. The # marks it as a tag. */
								__('#%s', 'daymark'),
								tag.name
							)
						)}</span><span class="daymark-searchsuggest__meta">${esc(
							sprintf(
								/* translators: %d: number of Marks with this tag */
								_n('Tag · %d Mark', 'Tag · %d Marks', tag.count, 'daymark'),
								tag.count
							)
						)}</span></span>${chevron}</button>`
					);
				});
				(Array.isArray(found.places) ? found.places : []).forEach((place) => {
					rows.push(
						`<button type="button" class="daymark-searchsuggest__row" data-suggest="place" data-suggest-name="${esc(
							place.name
						)}"><span class="daymark-searchsuggest__figure daymark-searchsuggest__figure--glyph" aria-hidden="true">${searchRowIcon(
							TYPE_ICONS.checkin
						)}</span><span class="daymark-searchsuggest__body"><span class="daymark-searchsuggest__title">${esc(
							place.name
						)}</span><span class="daymark-searchsuggest__meta">${esc(
							sprintf(
								/* translators: %d: number of Check In Marks at this place */
								_n('Place · %d Check In', 'Place · %d Check Ins', place.count, 'daymark'),
								place.count
							)
						)}</span></span>${chevron}</button>`
					);
				});
			}
			block.innerHTML = rows.join('');
			block.hidden = !rows.length;
		},

		// Asks for the tags and places matching what is typed. Runs beside
		// the search itself and never holds it up; a failure only means no
		// shortcuts this time.
		async loadSuggestions(seq) {
			const query = this.searchQuery;
			if (query.length < SEARCH_SUGGEST_MIN_LENGTH) {
				this.renderSuggestions(null);
				return;
			}
			let found = { tags: [], places: [] };
			try {
				const result = await apiGet('search/suggestions?q=' + encodeURIComponent(query));
				if (result && 'object' === typeof result) {
					found = result;
				}
			} catch (err) {
				// People still match from the list already loaded.
			}
			if (seq !== this._searchSeq || !root.querySelector('[data-search-suggest]')) {
				return;
			}
			this.renderSuggestions(found);
		},

		// POST /explore/seen: tell the site Explore was opened now, and
		// learn when it was opened before. The People row then rings the
		// sites with a post received since. No answer means no rings.
		async markVisit() {
			let visit;
			try {
				visit = await apiPost('explore/seen', {});
			} catch (err) {
				return;
			}
			this._peopleSince = (visit && visit.previous) || '';
			const start = root.querySelector('[data-search-start]');
			if (this._peopleSince && start && start.isConnected && !start.hidden) {
				this.renderStart();
			}
		},

		// The most used tags, for the starting screen. Asked for once per
		// visit to Search.
		async loadTopTags() {
			try {
				const result = await apiGet('search/suggestions');
				this._topTags = result && Array.isArray(result.tags) ? result.tags : [];
			} catch (err) {
				this._topTags = [];
			}
			const start = root.querySelector('[data-search-start]');
			if (start && start.isConnected && !start.hidden) {
				this.renderStart();
			}
		},

		// Fetch active subscriptions once per visit, purely to populate the
		// Source filter's per-site options. Never blocks the search itself;
		// the dropdown just renders "All sites"/"My marks" until this resolves.
		async loadSubscriptionsForFilter() {
			this._subscriptions = await fetchSubscriptions();
			const select = root.querySelector('[data-source-filter]');
			if (select && select.isConnected) {
				select.innerHTML = sourceOptionsMarkup(this._subscriptions);
				select.value = this.searchSource;
				fitSelectToChoice(select);
			}
			// Both name people from this list, and may be on screen
			// already.
			const start = root.querySelector('[data-search-start]');
			if (start && start.isConnected && !start.hidden) {
				this.renderStart();
			}
			if (this._suggestions) {
				this.renderSuggestions(this._suggestions);
			}
		},

		// The filters as GET /timeline params, without paging. Kept on the
		// screen (_searchParams) so later pages ask for exactly the same
		// results.
		buildSearchParams() {
			const params = new URLSearchParams();
			if (this.searchQuery) {
				params.set('s', this.searchQuery);
			}
			if (this.searchType) {
				params.set('type', this.searchType);
			}
			if ('mine' === this.searchSource) {
				params.set('mine', '1');
			} else if (this.searchSource) {
				params.set('subscription_id', this.searchSource);
			}
			if (this.searchBookmarked) {
				params.set('bookmarked', '1');
			}
			if (this.searchTag) {
				params.set('tag', String(this.searchTag.id));
			}
			if (this.searchPlace) {
				params.set('place', this.searchPlace);
			}
			if (this.searchDate) {
				const bounds = dateFilterBounds(this.searchDate);
				if (bounds) {
					if (bounds.after) {
						params.set('after', bounds.after);
					}
					if (bounds.before) {
						params.set('before', bounds.before);
					}
				}
			}
			return params;
		},

		// "34 results" above the list, from GET /timeline's X-WP-Total.
		// Hidden when the total is unknown (the offline bookmarks fallback).
		showResultCount(total) {
			const count = root.querySelector('[data-search-count]');
			if (!count) {
				return;
			}
			this._searchTotal = total;
			if (null === total || undefined === total) {
				count.hidden = true;
				count.textContent = '';
				return;
			}
			count.textContent = sprintf(
				/* translators: %d: number of search results */
				_n('%d result', '%d results', total, 'daymark'),
				total
			);
			count.hidden = false;
		},

		// Infinite scroll, the same way Home does it: load the next page
		// when the sentinel under the list comes near the viewport.
		setupSearchObserver() {
			this.teardownSearchObserver();
			const sentinel = root.querySelector('[data-search-sentinel]');
			if (!sentinel) {
				return;
			}
			sentinel.hidden = false;
			if (!('IntersectionObserver' in window)) {
				return;
			}
			this._searchObserver = new IntersectionObserver(
				(entries) => {
					if (entries.some((entry) => entry.isIntersecting)) {
						this.loadMoreResults();
					}
				},
				{ rootMargin: NEXT_PAGE_LOOKAHEAD }
			);
			this._searchObserver.observe(sentinel);
		},

		teardownSearchObserver() {
			if (this._searchObserver) {
				this._searchObserver.disconnect();
				this._searchObserver = null;
			}
			const sentinel = root.querySelector('[data-search-sentinel]');
			if (sentinel) {
				sentinel.hidden = true;
			}
		},

		async loadMoreResults() {
			if (this._searchLoading || this._searchDone) {
				return;
			}
			const list = root.querySelector('[data-search-results]');
			const more = root.querySelector('[data-search-more]');
			if (!list || !list.isConnected) {
				return;
			}
			this._searchLoading = true;
			const seq = this._searchSeq;
			const nextPage = this._searchPage + 1;
			const params = new URLSearchParams(this._searchParams);
			params.set('per_page', String(SEARCH_PER_PAGE));
			params.set('page', String(nextPage));
			try {
				const items = await apiGet('timeline?' + params.toString());
				if (seq !== this._searchSeq || !list.isConnected) {
					return;
				}
				const arr = Array.isArray(items) ? items : [];
				this._searchPage = nextPage;
				if (arr.length) {
					this._items = this._items.concat(arr);
					arr.forEach((item) => rememberItem(this, item));
					list.insertAdjacentHTML('beforeend', arr.map((item) => renderFeedItem(item)).join(''));
					observeLikeAvailability(this, list);
					observeFeaturedImages(this, list);
					announce(
						sprintf(
							/* translators: %d: number of search results just added to the list */
							_n('%d more result loaded', '%d more results loaded', arr.length, 'daymark'),
							arr.length
						)
					);
				}
				if (arr.length < SEARCH_PER_PAGE) {
					this._searchDone = true;
					this.teardownSearchObserver();
				}
			} catch (err) {
				if (seq !== this._searchSeq || !list.isConnected) {
					return;
				}
				// Stop scrolling for more until Retry, and say so.
				this.teardownSearchObserver();
				if (more) {
					more.innerHTML = loadMoreErrorHtml('data-search-retry');
					more.hidden = false;
				}
			} finally {
				this._searchLoading = false;
				if (!this._searchDone && more && more.hidden) {
					this.setupSearchObserver();
				}
			}
		},

		async runSearch() {
			const list = root.querySelector('[data-search-results]');
			if (!list) {
				return;
			}
			const seq = ++this._searchSeq;
			this.teardownSearchObserver();
			this._searchLoading = false;
			this._searchDone = true;
			// Every filter change comes through here.
			this.fitFilters();
			const more = root.querySelector('[data-search-more]');
			if (more) {
				more.hidden = true;
			}
			// Nothing typed or chosen: the starting screen, not a search.
			if (this.isIdle()) {
				teardownLikeAvailabilityObserver(this);
				teardownFeaturedImages(this);
				// At rest the "Look back" posts are the screen's cards.
				this.useMemoriesAsItems();
				this._searchParams = '';
				list.innerHTML = '';
				this.showResultCount(null);
				this.renderStart();
				this.showStart(true);
				return;
			}
			this.showStart(false);
			this.loadSuggestions(seq);
			list.innerHTML =
				skeletonRows(2, 'card') + '<span class="daymark-visually-hidden">' + esc(__('Searching', 'daymark')) + '</span>';
			// Targets the merged Timeline endpoint (not /marks) so a search
			// covers subscription posts too by default; the Source filter
			// narrows that down to just Marks (`mine=1`) or just one
			// subscription's posts (`subscription_id`). No `status` param:
			// unlike /marks, /timeline always returns published-only from
			// both sources already. An empty query with a filter chosen
			// still runs: it's everything that filter allows.
			const filters = this.buildSearchParams();
			this._searchParams = filters.toString();
			this._searchPage = 1;
			const params = new URLSearchParams(this._searchParams);
			params.set('per_page', String(SEARCH_PER_PAGE));
			params.set('count', '1');
			try {
				const result = await apiGetWithTotal('timeline?' + params.toString());
				if (seq !== this._searchSeq || !list.isConnected) {
					return;
				}
				const arr = Array.isArray(result.data) ? result.data : [];
				this.showResultCount(result.total);
				this._bySubId.clear();
				this._byMarkId.clear();
				teardownLikeAvailabilityObserver(this);
				teardownFeaturedImages(this);
				this._items = arr.slice();
				arr.forEach((item) => rememberItem(this, item));
				if (!arr.length) {
					list.innerHTML =
						'<p class="daymark-empty">' +
						esc(__('Nothing matches. Try a different search or filter.', 'daymark')) +
						'</p>';
					return;
				}
				list.innerHTML = arr.map((item) => renderFeedItem(item)).join('');
				observeLikeAvailability(this, list);
				observeFeaturedImages(this, list);
				// No announce() here: the result count above the list is
				// itself a live region and reads out the real total.
				this._searchDone = arr.length < SEARCH_PER_PAGE;
				if (!this._searchDone) {
					this.setupSearchObserver();
				}
			} catch (err) {
				if (seq !== this._searchSeq || !list.isConnected) {
					return;
				}
				this.showResultCount(null);
				// Only the Bookmarks-filtered view has a meaningful offline
				// fallback — its whole point is content already cached for
				// exactly this case (see cacheBookmarkOffline()); an
				// ordinary keyword/type search has no local data to fall
				// back to, so it still just reports the failure.
				if (this.searchBookmarked && (!navigator.onLine || err instanceof TypeError)) {
					await this.renderCachedBookmarks(list, seq);
					return;
				}
				list.innerHTML =
					'<p class="daymark-error" role="alert">' +
					sprintf(
						/* translators: %s: error message */
						esc(__('Search failed. %s', 'daymark')),
						esc(err.message)
					) +
					'</p>';
			}
		},

		// Offline fallback for the Bookmarks-filtered view: renders from
		// BOOKMARK_STORE's own cached item summaries instead of a live
		// GET /timeline. Applies the type/keyword filters client-side,
		// best-effort — the Source filter (mine/a specific subscription) and
		// the date filter (issue #293) is skipped
		// here, since the cache has no reliable per-source membership or
		// per-item meta to filter by offline.
		async renderCachedBookmarks(list, seq) {
			const cached = await getAllCachedBookmarks();
			if (seq !== this._searchSeq || !list.isConnected) {
				return;
			}
			let items = cached.map((record) => record.item).filter(Boolean);
			if (this.searchType) {
				items = items.filter(
					(item) => this.searchType === (item.type || item.post_format || '')
				);
			}
			if (this.searchQuery) {
				const query = this.searchQuery.toLowerCase();
				items = items.filter((item) => {
					const haystack = ((item.title || '') + ' ' + (item.excerpt || '')).toLowerCase();
					return haystack.includes(query);
				});
			}
			this._bySubId.clear();
			this._byMarkId.clear();
			this._items = items.slice();
			items.forEach((item) => rememberItem(this, item));
			if (!items.length) {
				list.innerHTML =
					'<p class="daymark-empty">' +
					esc(__('No bookmarks cached for offline viewing yet.', 'daymark')) +
					'</p>';
				return;
			}
			list.innerHTML = items.map((item) => renderFeedItem(item)).join('');
		},
	};

	// --- Screen: Me ---
	//
	// The user's own Daymark, one page top to bottom: who they are (name,
	// site address, how many Marks since when), anything waiting on them
	// (Scheduled, then Drafts, each hidden when empty), "Your days" (a
	// month calendar of the days they published on, issue #295),
	// "Connections" (their site, where a Mark is also shared, the sites
	// they follow, and what's new, each row leading to where it's
	// handled), and then the surfaces that already exist elsewhere,
	// grouped as "App and account" (Subscriptions in wp-admin, their
	// WordPress profile).
	// Deliberately doesn't duplicate WordPress's own account settings —
	// Edit profile and Log out link out to WordPress rather than
	// reimplementing them.

	// How many drafts Me lists before the rest wait behind "Show more".
	const ME_DRAFTS_SHOWN = 3;

	// --- Me: the "Your days" calendar's helpers ---
	//
	// A month is 'YYYY-MM' and a day 'YYYY-MM-DD', both on the site's own
	// clock as GET /calendar sends them. They are only ever compared as
	// strings or split into numbers, never read through this device's
	// timezone.

	const CALENDAR_PREV_GLYPH = '<polyline points="15 18 9 12 15 6"></polyline>';
	const CALENDAR_NEXT_GLYPH = '<polyline points="9 18 15 12 9 6"></polyline>';

	function calendarNavIcon(glyph) {
		return `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${glyph}</svg>`;
	}

	function calendarMonthOf(date) {
		return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0');
	}

	// "March 2024", with the month name in the site's language.
	function calendarMonthLabel(month) {
		const year = String(month).slice(0, 4);
		const index = Number(String(month).slice(5, 7)) - 1;
		return sprintf(
			/* translators: 1: month name, 2: four-digit year. Together, a month such as "March 2024". */
			__('%1$s %2$s', 'daymark'),
			PHP_MONTH_NAMES[index] || '',
			year
		);
	}

	// The month `delta` months away from `month`.
	function calendarShiftMonth(month, delta) {
		const year = Number(String(month).slice(0, 4));
		const index = Number(String(month).slice(5, 7)) - 1;
		return calendarMonthOf(new Date(year, index + delta, 1));
	}

	// A day in the site's Date Format (Settings -> General).
	function calendarDayLabel(day) {
		const parts = String(day).split('-').map(Number);
		return formatDateWithPhpFormat(new Date(parts[0], parts[1] - 1, parts[2]), config.dateFormat || 'F j, Y');
	}

	// An empty weekday row and five weeks of empty squares, shown until the
	// first month arrives so the screen below doesn't jump when it does.
	function calendarGhostCells() {
		return (
			'<span class="daymark-cal__dow" aria-hidden="true">&nbsp;</span>'.repeat(7) +
			'<span class="daymark-cal__day daymark-cal__day--ghost" aria-hidden="true"></span>'.repeat(35)
		);
	}

	// The grid for one month: a row of weekday names, then a square per
	// day. A day with Marks is a button (tinted, with a small picture when
	// one of its Marks has one); a day without is plain text that a screen
	// reader skips, so what's read out is the list of days with Marks.
	function calendarGridHtml(data, picked) {
		const month = String(data.month);
		const year = Number(month.slice(0, 4));
		const monthIndex = Number(month.slice(5, 7)) - 1;
		const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
		const weekStart = Math.min(6, Math.max(0, Number(data.week_starts_on) || 0));
		const lead = (new Date(year, monthIndex, 1).getDay() - weekStart + 7) % 7;
		const today = String(data.today || '');
		const byDate = new Map();
		data.days.forEach((entry) => {
			if (entry && entry.date) {
				byDate.set(String(entry.date), entry);
			}
		});

		let html = '';
		for (let i = 0; i < 7; i++) {
			html += `<span class="daymark-cal__dow" aria-hidden="true">${esc(PHP_DAY_ABBR[(weekStart + i) % 7])}</span>`;
		}
		html += '<span class="daymark-cal__day daymark-cal__day--blank" aria-hidden="true"></span>'.repeat(lead);
		for (let d = 1; d <= daysInMonth; d++) {
			const date = month + '-' + String(d).padStart(2, '0');
			const entry = byDate.get(date);
			const classes = ['daymark-cal__day'];
			if (date === today) {
				classes.push('is-today');
			} else if (today && date > today) {
				classes.push('is-future');
			}
			if (!entry) {
				html += `<span class="${classes.join(' ')}" aria-hidden="true"><span class="daymark-cal__num">${d}</span></span>`;
				continue;
			}
			const count = Number(entry.count) || 0;
			const isPicked = date === picked;
			classes.push('daymark-cal__day--has');
			if (entry.thumbnail) {
				classes.push('daymark-cal__day--photo');
			}
			if (isPicked) {
				classes.push('is-picked');
			}
			const label = sprintf(
				/* translators: 1: a date, e.g. "March 4, 2025", 2: number of Marks published that day */
				_n('%1$s, %2$s Mark', '%1$s, %2$s Marks', count, 'daymark'),
				calendarDayLabel(date),
				count
			);
			html += `<button type="button" class="${classes.join(' ')}" data-cal-pick="${esc(date)}" aria-pressed="${
				isPicked ? 'true' : 'false'
			}" aria-label="${esc(
				date === today
					? sprintf(
							/* translators: %s: a day's description, e.g. "March 4, 2025, 2 Marks" */
							__('%s, today', 'daymark'),
							label
					  )
					: label
			)}">${
				entry.thumbnail ? `<img class="daymark-cal__thumb" src="${esc(entry.thumbnail)}" alt="" loading="lazy" />` : ''
			}<span class="daymark-cal__num">${d}</span></button>`;
		}
		return html;
	}

	// The one quiet line under the grid. A count of Marks, never a streak
	// and never a note about the days without one.
	function calendarSummary(data, monthLabel) {
		const total = Number(data.total) || 0;
		const isCurrent = String(data.month) === String(data.today || '').slice(0, 7);
		if (!(Number(data.all_time) > 0)) {
			return __('The days you publish on will show up here.', 'daymark');
		}
		if (!total) {
			return isCurrent
				? __('Nothing published this month yet.', 'daymark')
				: sprintf(
						/* translators: %s: month and year, e.g. "March 2024" */
						__('Nothing published in %s.', 'daymark'),
						monthLabel
				  );
		}
		return isCurrent
			? sprintf(
					/* translators: %s: number of Marks published this month */
					_n('%s Mark this month', '%s Marks this month', total, 'daymark'),
					total
			  )
			: sprintf(
					/* translators: 1: number of Marks, 2: month and year, e.g. "March 2024" */
					_n('%1$s Mark in %2$s', '%1$s Marks in %2$s', total, 'daymark'),
					total,
					monthLabel
			  );
	}

	// --- Me: the Connections card's helpers ---
	//
	// One row each for your site, every place a Mark is also shared, the
	// sites you follow, and Notifications, as GET /connections answers
	// (issue #295). A row that leads somewhere is a link; one that doesn't
	// is plain text.

	const CONNECTION_HOME_GLYPH =
		'<path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path><polyline points="9 22 9 12 15 12 15 22"></polyline>';
	const CONNECTION_SHARE_GLYPH =
		'<circle cx="18" cy="5" r="3"></circle><circle cx="6" cy="12" r="3"></circle><circle cx="18" cy="19" r="3"></circle><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"></line><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"></line>';
	const CONNECTION_PEOPLE_GLYPH =
		'<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="9" cy="7" r="4"></circle><path d="M23 21v-2a4 4 0 0 0-3-3.87"></path><path d="M16 3.13a4 4 0 0 1 0 7.75"></path>';

	const CONNECTION_BOLT_GLYPH = '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"></polygon>';

	function connectionGlyph(glyph) {
		return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${glyph}</svg>`;
	}

	// One row: an icon, a name with a quieter line under it, and an
	// optional short note at the end ("2 new"), in the accent color when
	// it wants a look. `href` makes the row a link, and `external` adds
	// the "opens in WordPress" mark.
	function connectionRow(row) {
		const inner = `<span class="daymark-meconn__icon" aria-hidden="true">${row.icon}</span>
			<span class="daymark-meconn__text">
				<span class="daymark-meconn__name">${esc(row.name)}</span>
				${row.detail ? `<span class="daymark-meconn__detail">${esc(row.detail)}</span>` : ''}
			</span>
			${
				row.status
					? `<span class="daymark-meconn__status${row.alert ? ' daymark-meconn__status--alert' : ''}">${esc(
							row.status
					  )}</span>`
					: ''
			}
			${row.href && row.external ? leavesAppMarker() : ''}`;
		const attrs = `class="daymark-meconn__row" data-conn="${esc(row.key)}"`;
		return row.href ? `<a ${attrs} href="${esc(row.href)}">${inner}</a>` : `<div ${attrs}>${inner}</div>`;
	}

	// The card's rows from GET /connections' answer.
	function connectionsHtml(data) {
		const rows = [];
		const site = data.site || {};
		const sharing = Array.isArray(data.sharing) ? data.sharing : [];
		const sharingUrl = data.sharing_url || '';
		const following = data.following || {};
		const count = Number(following.count) || 0;
		const failing = Number(following.failing) || 0;

		rows.push({
			key: 'site',
			icon: config.siteIconUrl
				? `<img class="daymark-meconn__siteicon" src="${esc(config.siteIconUrl)}" alt="" width="20" height="20" />`
				: connectionGlyph(CONNECTION_HOME_GLYPH),
			name: __('Your site', 'daymark'),
			detail: site.address || '',
			href: site.url || '',
		});

		sharing.forEach((entry) => {
			rows.push({
				key: entry.id,
				icon:
					networkIconMarkup(entry.network, 'daymark-meconn__net', 18) || connectionGlyph(CONNECTION_SHARE_GLYPH),
				name: entry.name,
				detail: entry.detail,
				href: sharingUrl,
				external: true,
			});
		});

		// Nothing shares your Marks yet: someone who can set that up gets
		// the way in, in the composer's own words for it.
		if (!sharing.length && sharingUrl) {
			rows.push({
				key: 'sharing-setup',
				icon: connectionGlyph(CONNECTION_SHARE_GLYPH),
				name: __('Reach the fediverse and Bluesky', 'daymark'),
				detail: __('Your Marks stay on your site for now', 'daymark'),
				href: sharingUrl,
				external: true,
			});
		}

		// Instant updates for the people who follow this site, which the
		// WebSub plugin sends. Without it, someone who can add plugins gets
		// the way to it; anyone else has nothing to do here.
		const push = data.push || {};
		if (push.active) {
			rows.push({
				key: 'push',
				icon: connectionGlyph(CONNECTION_BOLT_GLYPH),
				name: __('Instant updates', 'daymark'),
				detail: __('Followers get new Marks right away', 'daymark'),
				href: push.url || '',
				external: true,
			});
		} else if (push.url) {
			rows.push({
				key: 'push-setup',
				icon: connectionGlyph(CONNECTION_BOLT_GLYPH),
				name: __('Reach your followers right away', 'daymark'),
				detail: __('Add the WebSub plugin', 'daymark'),
				href: push.url,
				external: true,
			});
		}

		rows.push({
			key: 'following',
			icon: connectionGlyph(CONNECTION_PEOPLE_GLYPH),
			name: __('Following', 'daymark'),
			detail: count
				? sprintf(
						/* translators: %s: number of sites followed */
						_n('%s site', '%s sites', count, 'daymark'),
						count
				  )
				: __('No sites yet', 'daymark'),
			status: failing
				? sprintf(
						/* translators: %s: number of followed sites that can't be reached */
						_n('%s needs a look', '%s need a look', failing, 'daymark'),
						failing
				  )
				: '',
			alert: true,
			// The Following page (FollowingScreen), which also leads to the
			// failing ones in WordPress while there are any.
			href: '#following',
		});

		return rows.map(connectionRow).join('');
	}

	// A trailing icon plus screen-reader text for a Me row that opens a
	// WordPress screen instead of a Daymark one.
	function leavesAppMarker() {
		return `<svg class="daymark-melink__external" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${LEAVES_APP_GLYPH}</svg><span class="daymark-visually-hidden">${esc(
			__('(opens in WordPress, outside Daymark)', 'daymark')
		)}</span>`;
	}

	const MeScreen = {
		render() {
			const user = config.currentUser || {};
			const avatar = user.avatarUrl
				? `<img class="daymark-meavatar" src="${esc(user.avatarUrl)}" alt="" />`
				: `<span class="daymark-meavatar daymark-meavatar--glyph" aria-hidden="true">${navIcon(
						ME_GLYPH
				  )}</span>`;
			const siteHost = urlHostLabel(config.siteUrl || '');
			// Arriving from Home's drafts row: drafts are known to exist, so
			// their place is held while they load. Otherwise the section
			// stays out of the way until there is a draft to show.
			const holdDrafts = meShowDrafts;
			return `
			<header class="daymark-topbar">
				${daymarkIconLink()}
				<h1 class="daymark-topbar__title" tabindex="-1" data-daymark-focus>${esc(__('Me', 'daymark'))}</h1>
			</header>
			<section class="daymark-screen">
				<div class="daymark-meprofile">
					${avatar}
					<div class="daymark-meprofile__text">
						<span class="daymark-mename">${esc(user.displayName || '')}</span>
						${siteHost ? `<a class="daymark-mesite" href="${esc(config.siteUrl)}">${esc(siteHost)}</a>` : ''}
						<span class="daymark-mesince" data-me-since>&nbsp;</span>
					</div>
				</div>
				<section class="daymark-recent" aria-labelledby="daymark-me-scheduled-heading" data-me-scheduled-section hidden>
					<h2 id="daymark-me-scheduled-heading" class="daymark-section-heading">${esc(
						_x('Scheduled', 'heading: Marks set to publish later', 'daymark')
					)}</h2>
					<div class="daymark-recent__list" data-me-scheduled></div>
				</section>
				<section class="daymark-recent" aria-labelledby="daymark-me-drafts-heading" data-me-drafts-section${
					holdDrafts ? '' : ' hidden'
				}>
					<h2 id="daymark-me-drafts-heading" class="daymark-section-heading">${esc(__('Drafts', 'daymark'))}</h2>
					<div class="daymark-recent__list" data-me-drafts>
						${skeletonRows(2, 'card')}
						<span class="daymark-visually-hidden">${esc(__('Loading', 'daymark'))}</span>
					</div>
					<button type="button" class="daymark-btn daymark-btn--text daymark-medrafts__more" data-me-drafts-more hidden></button>
				</section>
				<section class="daymark-medays" aria-labelledby="daymark-me-days-heading" data-me-days>
					<div class="daymark-medays__head">
						<h2 id="daymark-me-days-heading" class="daymark-section-heading">${esc(__('Your days', 'daymark'))}</h2>
						<button type="button" class="daymark-medays__all" data-me-mymarks aria-label="${esc(
							__('See all your Marks', 'daymark')
						)}">${esc(__('See all', 'daymark'))}</button>
					</div>
					<div class="daymark-cal" data-cal aria-busy="true">
						<div class="daymark-cal__head">
							<h3 class="daymark-cal__month" data-cal-month aria-live="polite">${esc(
								calendarMonthLabel(calendarMonthOf(new Date()))
							)}</h3>
							<div class="daymark-cal__nav">
								<button type="button" class="daymark-cal__navbtn" data-cal-prev aria-label="${esc(
									__('Previous month', 'daymark')
								)}" disabled>${calendarNavIcon(CALENDAR_PREV_GLYPH)}</button>
								<button type="button" class="daymark-cal__navbtn" data-cal-next aria-label="${esc(
									__('Next month', 'daymark')
								)}" disabled>${calendarNavIcon(CALENDAR_NEXT_GLYPH)}</button>
							</div>
						</div>
						<div class="daymark-cal__grid" data-cal-grid>${calendarGhostCells()}</div>
						<p class="daymark-cal__sum" data-cal-sum><span class="daymark-visually-hidden">${esc(
							__('Loading', 'daymark')
						)}</span>&nbsp;</p>
					</div>
					<div class="daymark-medays__day" data-cal-day aria-live="polite" hidden>
						<h3 class="daymark-medays__dayhead" data-cal-dayhead></h3>
						<div class="daymark-recent__list" data-cal-daylist></div>
					</div>
				</section>
				<section class="daymark-meconn" aria-labelledby="daymark-me-conn-heading" data-me-connections>
					<h2 id="daymark-me-conn-heading" class="daymark-section-heading">${esc(__('Connections', 'daymark'))}</h2>
					<div class="daymark-meconn__list" data-me-connlist aria-busy="true">
						${skeletonRows(3, 'connection')}
						<span class="daymark-visually-hidden">${esc(__('Loading', 'daymark'))}</span>
					</div>
				</section>
				<section class="daymark-meapp" aria-labelledby="daymark-me-app-heading">
					<h2 id="daymark-me-app-heading" class="daymark-section-heading">${esc(__('App and account', 'daymark'))}</h2>
					<nav class="daymark-melinks" aria-labelledby="daymark-me-app-heading">
						${
							config.canManageSubscriptions
								? `<button type="button" class="daymark-melink" data-follow-site>${esc(__('Follow a site', 'daymark'))}</button>`
								: ''
						}
						<button type="button" class="daymark-melink" data-me-install hidden>${esc(__('Install Daymark', 'daymark'))}</button>
						${
							config.bookmarkletUrl
								? `<a class="daymark-melink" href="${esc(config.bookmarkletUrl)}">${esc(
										__('Reblog from anywhere (bookmarklet)', 'daymark')
								  )}</a>`
								: ''
						}
						${
							config.adminSubscriptionsUrl
								? `<a class="daymark-melink" href="${esc(config.adminSubscriptionsUrl)}"><span class="daymark-melink__label">${esc(__('Manage sites you follow', 'daymark'))}</span>${leavesAppMarker()}</a>`
								: ''
						}
						${
							user.profileEditUrl
								? `<a class="daymark-melink" href="${esc(user.profileEditUrl)}"><span class="daymark-melink__label">${esc(__('Edit profile', 'daymark'))}</span>${leavesAppMarker()}</a>`
								: ''
						}
						${
							user.logoutUrl
								? `<a class="daymark-melink" href="${esc(user.logoutUrl)}" data-me-logout>${esc(
										__('Log out', 'daymark')
								  )}</a>`
								: ''
						}
					</nav>
				</section>
				${pushSettingsMarkup()}
			</section>
			${navFooterMarkup('me')}`;
		},

		bindEvents() {
			const myMarks = root.querySelector('[data-me-mymarks]');
			if (myMarks) {
				myMarks.addEventListener('click', () => {
					searchPreset = { source: 'mine' };
					navigate('#explore');
				});
			}

			const install = root.querySelector('[data-me-install]');
			if (install) {
				install.addEventListener('click', () => startInstall(install));
			}
			refreshInstallUi();

			bindPushSettings(root.querySelector('[data-me-push]'));

			const logout = root.querySelector('[data-me-logout]');
			if (logout) {
				logout.addEventListener('click', (event) => {
					event.preventDefault();
					const href = logout.href;
					// Recent searches are kept on the device, so they leave
					// with the person who made them.
					clearRecentSearches();
					Promise.all([clearOfflineShellCache(), unsubscribePushOnLogout()]).then(() => {
						window.location.href = href;
					});
				});
			}

			// Drafts: tap one to resume it; its ⋯ menu has Edit, Publish, and
			// Delete (renderMarkItem()). This is the one place drafts are
			// managed, since Home now shows only a count.
			const drafts = root.querySelector('[data-me-drafts]');
			if (drafts) {
				drafts.addEventListener('click', (event) => onFeedListClick(this, event));
			}
			const moreDrafts = root.querySelector('[data-me-drafts-more]');
			if (moreDrafts) {
				moreDrafts.addEventListener('click', () => {
					this._draftsAll = true;
					this.showDrafts(false);
				});
			}
			// Scheduled Marks, above Drafts: tap one to change it; its ⋯
			// menu has Change time, Publish now, Cancel schedule, and Delete.
			const scheduled = root.querySelector('[data-me-scheduled]');
			if (scheduled) {
				scheduled.addEventListener('click', (event) => onFeedListClick(this, event));
			}

			// Your days: step a month back or forward, tap a day to list
			// what you published on it, tap one of those to open it.
			const prev = root.querySelector('[data-cal-prev]');
			if (prev) {
				prev.addEventListener('click', () => this.stepMonth(-1));
			}
			const next = root.querySelector('[data-cal-next]');
			if (next) {
				next.addEventListener('click', () => this.stepMonth(1));
			}
			const grid = root.querySelector('[data-cal-grid]');
			if (grid) {
				grid.addEventListener('click', (event) => {
					const day = event.target.closest('[data-cal-pick]');
					if (day) {
						this.pickDay(day.getAttribute('data-cal-pick'));
					}
				});
				// A day's picture that fails to load gives way to the plain
				// tinted square ('error' doesn't bubble, so it's caught on
				// the way down).
				grid.addEventListener(
					'error',
					(event) => {
						const img = event.target;
						if (img && img.classList && img.classList.contains('daymark-cal__thumb')) {
							const cell = img.closest('.daymark-cal__day');
							if (cell) {
								cell.classList.remove('daymark-cal__day--photo');
							}
							img.remove();
						}
					},
					true
				);
			}
			const dayList = root.querySelector('[data-cal-daylist]');
			if (dayList) {
				dayList.addEventListener('click', (event) => onFeedListClick(this, event));
			}

			bindDismissible(this, [itemMenusDismissEntry(), navFooterDismissEntry(this)]);
			bindNavFooter(this);
		},

		async init() {
			this._bySubId = new Map();
			this._byMarkId = new Map();
			// The Marks of the day that's open — what saveFeedSnapshot()
			// captures when one is opened.
			this._items = [];
			this._draftsSeq = 0;
			this._drafts = [];
			this._calSeq = 0;
			this._daySeq = 0;
			// Months already fetched on this visit, so stepping back and
			// forth doesn't ask twice.
			this._calMonths = new Map();
			this._cal = null;
			this.calMonth = '';
			this.calDay = '';
			const showDrafts = meShowDrafts;
			meShowDrafts = false;
			// Back from the Following page: the row it was opened from, not
			// the top of Me. showScreen() calls init() before it records
			// this screen, so currentScreen is still the one being left.
			const fromFollowing = '#following' === currentScreen && '#me' === FollowingScreen.returnTo;
			// Every draft when you came for the drafts; else the newest few.
			this._draftsAll = showDrafts;

			// Coming back from a Mark opened from a day: the same month,
			// the same day, and that Mark's card back in place.
			const snapshot = takeFeedSnapshot('#me');
			const calendar = this.loadMonth(snapshot ? snapshot.calMonth : '').then(() => {
				if (snapshot && snapshot.calDay) {
					this.showDay(snapshot.calDay, snapshot.items);
				}
			});
			// Below everything a Back from a Mark lands on, so it never
			// holds that up.
			const connections = this.loadConnections();
			await Promise.all([this.loadDrafts(showDrafts), calendar]);
			if (snapshot && '#me' === currentScreen) {
				requestAnimationFrame(() => scrollFeedToAnchor(snapshot, true));
			} else if (fromFollowing) {
				// Once everything above the card has its full height.
				await connections;
				this.showFollowingRow();
			}
		},

		// The Connections card's Following row in the middle of the screen,
		// with focus on it, for someone coming back from the Following
		// page. Left alone when they have already scrolled.
		showFollowingRow() {
			const row = root.querySelector('[data-conn="following"]');
			if (!row || '#me' !== currentScreen || window.scrollY > 4) {
				return;
			}
			requestAnimationFrame(() => {
				row.scrollIntoView({ block: 'center' });
				row.focus({ preventScroll: true });
			});
		},

		// Reload the Drafts list when Me is on screen: a draft saved (or
		// discarded) in the background since Me rendered.
		refreshDrafts() {
			if ('#me' === currentScreen) {
				this.loadDrafts(false);
			}
		},

		// The Scheduled list: Marks set to publish later, soonest first.
		// Hidden when there are none.
		showScheduled(items) {
			const section = root.querySelector('[data-me-scheduled-section]');
			const list = root.querySelector('[data-me-scheduled]');
			if (!section || !list) {
				return;
			}
			list.innerHTML = items.map((item) => renderMarkItem(item)).join('');
			section.hidden = !items.length;
			bindDraftTaps(list);
		},

		// The Drafts list, at the top of the screen. Hidden when there are
		// none. Past ME_DRAFTS_SHOWN drafts, the rest wait behind a "Show
		// more" button, so a long list doesn't push Your days out of
		// reach. Coming from Home's drafts row shows them all.
		showDrafts(scrollTo) {
			const section = root.querySelector('[data-me-drafts-section]');
			const list = root.querySelector('[data-me-drafts]');
			const more = root.querySelector('[data-me-drafts-more]');
			if (!section || !list) {
				return;
			}
			const all = this._drafts;
			const shown = this._draftsAll ? all : all.slice(0, ME_DRAFTS_SHOWN);
			const hidden = all.length - shown.length;
			list.innerHTML = shown.map((item) => renderMarkItem(item)).join('');
			section.hidden = !all.length;
			bindDraftTaps(list);
			if (more) {
				more.hidden = hidden < 1;
				more.textContent = sprintf(
					/* translators: %s: number of drafts not shown yet */
					_n('Show %s more draft', 'Show %s more drafts', hidden, 'daymark'),
					hidden
				);
			}
			if (scrollTo && all.length) {
				// After showScreen()'s own header focus, which scrolls to
				// the top.
				requestAnimationFrame(() => {
					const heading = root.querySelector('#daymark-me-drafts-heading');
					if (heading) {
						heading.scrollIntoView({ block: 'start' });
					}
				});
			}
		},

		async loadDrafts(showDrafts) {
			const list = root.querySelector('[data-me-drafts]');
			if (!list) {
				return;
			}
			const seq = ++this._draftsSeq;
			try {
				// Scheduled Marks load alongside; without them (an older
				// site, a failed request) the list is simply not shown.
				const [drafts, scheduled] = await Promise.all([
					apiGet('marks?status=draft&per_page=50'),
					false === config.canPublish ? [] : apiGet('marks?status=future&per_page=50').catch(() => []),
				]);
				if (seq !== this._draftsSeq || !list.isConnected) {
					return;
				}
				this.showScheduled(Array.isArray(scheduled) ? scheduled.filter((m) => 'future' === m.status) : []);
				this._drafts = Array.isArray(drafts) ? drafts : [];
				this.showDrafts(showDrafts);
			} catch (err) {
				if (seq === this._draftsSeq && list.isConnected) {
					const section = root.querySelector('[data-me-drafts-section]');
					const more = root.querySelector('[data-me-drafts-more]');
					if (section) {
						section.hidden = false;
					}
					if (more) {
						more.hidden = true;
					}
					list.innerHTML =
						'<p class="daymark-error" role="alert">' +
						sprintf(
							/* translators: %s: error message */
							esc(__('Could not load drafts. %s', 'daymark')),
							esc(err.message)
						) +
						'</p>';
				}
			}
		},

		// The Connections card: your site, where a Mark is also shared, the
		// sites you follow, and what's new. When the site can't be asked
		// (offline, say), the card steps aside; nothing else waits on it.
		async loadConnections() {
			const section = root.querySelector('[data-me-connections]');
			const list = root.querySelector('[data-me-connlist]');
			if (!section || !list) {
				return;
			}
			try {
				const data = await apiGet('connections');
				if (!list.isConnected) {
					return;
				}
				list.innerHTML = connectionsHtml(data && 'object' === typeof data ? data : {});
				list.removeAttribute('aria-busy');
			} catch (err) {
				if (section.isConnected) {
					section.hidden = true;
				}
			}
		},

		// --- Your days: a month calendar of the days you published on ---
		//
		// GET /calendar answers for one month: its days with posts (a
		// count and a small picture each), the month's total, the all-time
		// total, the month of the very first post, today on the site's
		// clock, and the day the site's week starts on. Days are the
		// site's calendar days, so the grid is built from those strings
		// and never from this device's own timezone.

		// Fetch a month ('' for the current one) and draw it.
		async loadMonth(month) {
			const cal = root.querySelector('[data-cal]');
			if (!cal) {
				return;
			}
			const seq = ++this._calSeq;
			let data = month ? this._calMonths.get(month) : null;
			if (!data) {
				cal.setAttribute('aria-busy', 'true');
				try {
					data = await apiGet('calendar' + (month ? '?month=' + encodeURIComponent(month) : ''));
				} catch (err) {
					if (seq === this._calSeq && cal.isConnected) {
						cal.removeAttribute('aria-busy');
						const sum = cal.querySelector('[data-cal-sum]');
						if (sum) {
							sum.innerHTML = isAuthExpiredError(err)
								? authExpiredErrorHtml()
								: '<span class="daymark-error" role="alert">' +
								  esc(__("Couldn't load your days. Try again in a moment.", 'daymark')) +
								  '</span>';
						}
						// Let the arrows try again from the month still shown.
						this.syncMonthNav();
					}
					return;
				}
				if (seq !== this._calSeq || !cal.isConnected) {
					return;
				}
				if (!data || !data.month || !Array.isArray(data.days)) {
					return;
				}
				this._calMonths.set(data.month, data);
			}
			this._cal = data;
			this.calMonth = data.month;
			cal.removeAttribute('aria-busy');
			this.renderMonth();
		},

		renderMonth() {
			const data = this._cal;
			const cal = root.querySelector('[data-cal]');
			if (!data || !cal) {
				return;
			}
			const title = cal.querySelector('[data-cal-month]');
			const grid = cal.querySelector('[data-cal-grid]');
			const sum = cal.querySelector('[data-cal-sum]');
			const label = calendarMonthLabel(data.month);
			if (title) {
				title.textContent = label;
			}
			if (grid) {
				grid.innerHTML = calendarGridHtml(data, this.calDay);
			}
			if (sum) {
				sum.textContent = calendarSummary(data, label);
			}
			this.syncMonthNav();

			// The name block's quiet line: how many Marks, and since when.
			const since = root.querySelector('[data-me-since]');
			if (since) {
				const all = Number(data.all_time) || 0;
				since.hidden = !all || !data.first_month;
				if (!since.hidden) {
					since.textContent = sprintf(
						/* translators: 1: number of Marks, 2: month and year of the first one, e.g. "March 2024" */
						_n('%1$s Mark since %2$s', '%1$s Marks since %2$s', all, 'daymark'),
						all,
						calendarMonthLabel(data.first_month)
					);
				}
			}
		},

		// Previous stops at the month of the first Mark; Next stops at the
		// current month.
		syncMonthNav() {
			const data = this._cal;
			const prev = root.querySelector('[data-cal-prev]');
			const next = root.querySelector('[data-cal-next]');
			if (!data || !prev || !next) {
				return;
			}
			prev.disabled = !data.first_month || data.month <= data.first_month;
			next.disabled = data.month >= String(data.today || '').slice(0, 7);
		},

		stepMonth(delta) {
			if (!this._cal) {
				return;
			}
			this.closeDay();
			return this.loadMonth(calendarShiftMonth(this._cal.month, delta));
		},

		// Tap a day to list its Marks; tap it again to put the list away.
		pickDay(day) {
			if (day === this.calDay) {
				this.closeDay();
				return;
			}
			return this.showDay(day);
		},

		closeDay() {
			this._daySeq++;
			this.calDay = '';
			this._items = [];
			const panel = root.querySelector('[data-cal-day]');
			if (panel) {
				panel.hidden = true;
			}
			this.markPickedDay();
		},

		markPickedDay() {
			root.querySelectorAll('[data-cal-pick]').forEach((cell) => {
				const picked = cell.getAttribute('data-cal-pick') === this.calDay;
				cell.classList.toggle('is-picked', picked);
				cell.setAttribute('aria-pressed', picked ? 'true' : 'false');
			});
		},

		// List one day's Marks under the calendar. `items` skips the fetch
		// when they're already in hand (coming back from one of them).
		async showDay(day, items) {
			const panel = root.querySelector('[data-cal-day]');
			const head = root.querySelector('[data-cal-dayhead]');
			const list = root.querySelector('[data-cal-daylist]');
			if (!panel || !head || !list) {
				return;
			}
			const seq = ++this._daySeq;
			this.calDay = day;
			this.markPickedDay();
			head.textContent = calendarDayLabel(day);
			panel.hidden = false;
			let arr = Array.isArray(items) ? items : null;
			if (!arr) {
				list.innerHTML =
					skeletonRows(1, 'card') + `<span class="daymark-visually-hidden">${esc(__('Loading', 'daymark'))}</span>`;
				try {
					arr = await apiGet('calendar/' + encodeURIComponent(day));
				} catch (err) {
					if (seq === this._daySeq && list.isConnected) {
						list.innerHTML = isAuthExpiredError(err)
							? authExpiredErrorHtml()
							: '<p class="daymark-error" role="alert">' +
							  esc(__("Couldn't load that day. Try again in a moment.", 'daymark')) +
							  '</p>';
					}
					return;
				}
				if (seq !== this._daySeq || !list.isConnected) {
					return;
				}
				arr = Array.isArray(arr) ? arr : [];
			}
			this._byMarkId.clear();
			this._items = arr.slice();
			arr.forEach((item) => rememberItem(this, item));
			// Always the short card (title and one small picture), whatever
			// the site's list setting: a day's Marks are a list to pick
			// from, and the calendar above already shows the pictures.
			list.innerHTML = arr.length
				? arr.map((item) => renderMarkItem(item, { compact: true })).join('')
				: `<p class="daymark-empty">${esc(__('Nothing published that day.', 'daymark'))}</p>`;
		},
	};

	// --- Screen: Create Mark ---

	const CreateScreen = {
		render() {
			const editing = state.editing;
			// The ⋯ menu's Publish opens a ready draft here with focus on
			// Publish (openDraftAndPublish()). showScreen() focuses the
			// first [data-daymark-focus], so only one of the heading and the
			// button carries it.
			const focusPublish = composerFocusPublish;
			composerFocusPublish = false;
			state.primaryType = effectiveType();
			applyTypeDefaults();
			return `
			<header class="daymark-topbar">
				${backLinkWithIcon('#home', __('Back to Timeline', 'daymark'))}
				<h1 class="daymark-topbar__title" tabindex="-1"${focusPublish ? '' : ' data-daymark-focus'}>${esc(
					editing
						? editing.scheduled
							? __('Scheduled Mark', 'daymark')
							: __('Edit Draft', 'daymark')
						: __('New Mark', 'daymark')
				)}</h1>
				<span class="daymark-chip daymark-topbar__typechip" data-type-badge>${esc(
					TYPE_LABELS[effectiveType()]
				)}</span>
			</header>
			<section class="daymark-screen">
				${this.draftsLinkMarkup()}
				<p class="daymark-autosave-status" data-autosave-status aria-live="polite"></p>
				${
					editing
						? '<p class="daymark-editbanner"><span class="daymark-chip daymark-chip--draft">' +
						  esc(
								editing.scheduled
									? _x('Scheduled', 'label on a Mark set to publish later', 'daymark')
									: __('Draft', 'daymark')
						  ) +
						  '</span> ' +
						  esc(
								editing.scheduled
									? __('Changes save to this Mark.', 'daymark')
									: __('Changes save to this draft.', 'daymark')
						  ) +
						  '</p>'
						: ''
				}
				${
					state.replyTo
						? `<p class="daymark-editbanner"><span class="daymark-chip daymark-chip--draft">${esc(
								__('Reply', 'daymark')
						  )}</span> ${sprintf(
								/* translators: %s: title or URL of the post being replied to */
								esc(__('Replying to %s', 'daymark')),
								esc(state.replyTo.title || state.replyTo.url)
						  )}</p>`
						: ''
				}
				<div data-picker-slot>${this.pickerMarkup()}</div>
				<div data-place-slot>${this.placeFieldMarkup()}</div>
				<div class="daymark-field">
					<label class="daymark-field__label" for="daymark-caption">${esc(__('Caption', 'daymark'))}</label>
					<textarea id="daymark-caption" class="daymark-textarea daymark-textarea--grow" rows="4" placeholder="${esc(
						this.captionPlaceholder()
					)}">${esc(state.caption)}</textarea>
					<p class="daymark-notelength" id="daymark-note-length" data-note-length hidden></p>
				</div>
				<div data-media-strip>${this.stripMarkup()}</div>
				${this.attachBarMarkup()}
				<div data-title-slot></div>
				<div data-transcript-slot></div>
				${
					config.ai && config.ai.available
						? '<button type="button" class="daymark-btn daymark-btn--secondary" data-action="ai-assist">' +
						  esc(__('AI Assist', 'daymark')) +
						  '</button>'
						: '' /* No AI provider configured — no AI options offered. */
				}
				<div class="daymark-composer-folds" data-composer-folds>
					${PublishControls.categoriesFoldMarkup()}
					${PublishControls.tagsFoldMarkup()}
					${PublishControls.whenFoldMarkup()}
				</div>
			</section>
			<footer class="daymark-actionbar daymark-actionbar--compose">
				<p class="daymark-status" data-create-status aria-live="polite"></p>
				<div class="daymark-where" data-where-bar>${PublishControls.whereBarMarkup()}</div>
				<div class="daymark-actionbar__buttons">
					<button type="button" class="daymark-btn daymark-actionbar__draft" data-action="save-draft">${esc(
						__('Save as draft', 'daymark')
					)}</button>
					<button type="button" class="daymark-btn daymark-btn--primary" data-action="publish"${
						focusPublish ? ' data-daymark-focus' : ''
					}>${esc(PublishControls.publishLabel())}</button>
				</div>
			</footer>`;
		},

		// Camera-first (see CAPTURE_BY_TYPE): a new Mark started from the
		// launcher's Image, Video, or Audio bubble opens on a big "Take
		// Photo" (or "Record Video", "Record Audio") button, with "Choose from
		// library instead" under it. It goes away once a file is picked, and
		// never shows for a draft or queued Mark you reopened. Everything else
		// adds media through the "Add" bar (attachBarMarkup()).
		pickerType() {
			return !state.resumed && ACCEPT_BY_TYPE[state.pendingType] && !state.files.length
				? state.pendingType
				: '';
		},

		pickerMarkup() {
			const type = this.pickerType();
			if (!type) {
				return '';
			}
			return `<div class="daymark-picker" data-picker-for="${esc(type)}">
				<button type="button" class="daymark-picker__zone daymark-picker__zone--button" data-picker-capture>
					<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${
						CAPTURE_ICON_BY_TYPE[type]
					}</svg>
					<span>${esc(CAPTURE_LABEL_BY_TYPE[type])}</span>
					<span class="daymark-picker__hint">${esc(CAPTURE_HINT_BY_TYPE[type])}</span>
				</button>
				<button type="button" class="daymark-btn daymark-btn--text daymark-picker__library" data-picker-library>${esc(
					__('Choose from library instead', 'daymark')
				)}</button>
			</div>`;
		},

		// The "Add" bar under the caption, on every composer: add a photo or
		// video, add audio, or turn Place on to make the Mark a Check In. A
		// photo or audio picked for a Note makes it that kind of Mark, the
		// same way picking a file always has. Place is a switch: turning it
		// on makes the Mark a Check In, with its place leading the post, and
		// turning it off puts the type back (togglePlace()). The bar also
		// holds the composer's one file input, which every way of picking a
		// file opens (openFilePicker()).
		attachBarMarkup() {
			const icon = (glyph) =>
				`<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${glyph}</svg>`;
			const placeOn = 'checkin' === effectiveType();
			return `<div class="daymark-attach" data-attach-bar role="group" aria-label="${esc(
				__('Add to this Mark', 'daymark')
			)}">
				<input type="file" id="daymark-file-input" class="daymark-picker__input" accept="${esc(
					ATTACH_MEDIA_ACCEPT
				)}" multiple tabindex="-1" />
				<button type="button" class="daymark-attach__btn" data-attach="media">${icon(TYPE_ICONS.image)}<span>${esc(
					__('Photo or video', 'daymark')
				)}</span></button>
				<button type="button" class="daymark-attach__btn" data-attach="audio">${icon(MIC_GLYPH)}<span>${esc(
					__('Audio', 'daymark')
				)}</span></button>
				<button type="button" class="daymark-attach__btn" data-attach="place" aria-pressed="${
					placeOn ? 'true' : 'false'
				}">${icon(TYPE_ICONS.checkin)}<span>${esc(__('Place', 'daymark'))}</span>${WHERE_CHECK_ICON}</button>
			</div>`;
		},

		captionPlaceholder() {
			return 'checkin' === effectiveType()
				? __('Any thoughts to add? (optional)', 'daymark')
				: __("What's happening?", 'daymark');
		},

		placePlaceholder() {
			return 'loading' === state.placeNameStatus
				? __('Detecting your location…', 'daymark')
				: __('Where are you?', 'daymark');
		},

		// Open the composer's file input. `capture` asks for the camera or
		// microphone directly ('environment'), or for the usual chooser ('').
		openFilePicker(accept, capture) {
			const input = root.querySelector('#daymark-file-input');
			if (!input) {
				return;
			}
			input.setAttribute('accept', accept);
			if (capture) {
				input.setAttribute('capture', capture);
			} else {
				input.removeAttribute('capture');
			}
			input.click();
		},

		// Dropping files onto `el` attaches them (issue #260), the same way
		// picking them does. Touch devices never fire drag events.
		bindDropTarget(el) {
			if (!el) {
				return;
			}
			el.addEventListener('dragover', (event) => {
				event.preventDefault();
				el.classList.add('is-dragover');
			});
			el.addEventListener('dragleave', () => {
				el.classList.remove('is-dragover');
			});
			el.addEventListener('drop', (event) => {
				event.preventDefault();
				el.classList.remove('is-dragover');
				if (event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files.length) {
					this.addPickedFiles(event.dataTransfer.files);
				}
			});
		},

		bindPicker() {
			const zone = root.querySelector('[data-picker-for]');
			if (!zone) {
				return;
			}
			const type = zone.getAttribute('data-picker-for');
			const capture = zone.querySelector('[data-picker-capture]');
			capture.addEventListener('click', () => {
				// Sound is recorded in the app where the browser can
				// (RecorderSheet): a phone's file picker often can't
				// record sound at all.
				if ('audio' === type && canRecordAudio()) {
					maybeShowInteractionHintThen('microphone', capture, () => RecorderSheet.show(capture, { start: true }));
					return;
				}
				this.openFilePicker(ACCEPT_BY_TYPE[type], CAPTURE_BY_TYPE[type]);
			});
			zone.querySelector('[data-picker-library]').addEventListener('click', () => {
				this.openFilePicker(libraryAccept(type), '');
			});
			this.bindDropTarget(zone);
		},

		// Show or remove the camera-first picker when what it depends on
		// changes (a file picked or removed, Place turned on or off).
		refreshPicker() {
			const slot = root.querySelector('[data-picker-slot]');
			if (!slot) {
				return;
			}
			const type = this.pickerType();
			const current = slot.querySelector('[data-picker-for]');
			if ((current ? current.getAttribute('data-picker-for') : '') === type) {
				return;
			}
			const hadFocus = slot.contains(document.activeElement);
			slot.innerHTML = this.pickerMarkup();
			this.bindPicker();
			if (hadFocus) {
				const media = root.querySelector('[data-attach="media"]');
				if (media) {
					media.focus();
				}
			}
		},

		// Place on: the Mark becomes a Check In, and the Place field appears
		// above the caption. The first time, a short hint explains why the
		// browser asks for your location, then the location is asked for
		// (if the site captures one) and focus moves to the Place field.
		// Place off: the type goes back to what it was, and the place stays
		// in the field, unused, in case Place is turned on again.
		togglePlace(button) {
			if ('checkin' === effectiveType()) {
				const saved = state.placeOffTypes || {};
				state.placeOffTypes = null;
				state.pendingType =
					saved.pendingType && 'checkin' !== saved.pendingType ? saved.pendingType : null;
				if (state.editing) {
					state.editing.type =
						saved.editingType && 'checkin' !== saved.editingType
							? saved.editingType
							: typeForMedia(state.editing.media.map((m) => m.kind));
				}
				this.hidePlaceSuggestions();
				this.refreshMedia();
				scheduleAutosave();
				announce(__('Place removed. This Mark is no longer a Check In.', 'daymark'));
				return;
			}
			state.placeOffTypes = {
				pendingType: state.pendingType,
				editingType: state.editing ? state.editing.type : null,
			};
			state.pendingType = 'checkin';
			if (state.editing) {
				state.editing.type = 'checkin';
			}
			this.refreshMedia();
			scheduleAutosave();
			announce(__('Place added. This Mark is now a Check In.', 'daymark'));
			maybeShowInteractionHintThen('checkin', button, () => {
				// Turning Place on asks for the location again, unless one
				// was already captured in this session.
				if (!state.location) {
					state.locationRequested = false;
				}
				requestCheckinLocation();
				maybeFetchPlaceName();
				const field = root.querySelector('[data-checkin-place]');
				if (field) {
					field.focus();
				}
			});
		},

		// A Checkin Mark's own Place field (issue #143) — shown for a fresh
		// Checkin composition and for a resumed Checkin draft alike (unlike
		// the picker-bypass above, which only ever applies to a fresh
		// session — a resumed draft always shows this field regardless of
		// how it was entered). Pre-filled from the best-effort reverse
		// geocode once state.location resolves (see maybeFetchPlaceName()),
		// always editable — the same "manual entry/correction" affordance
		// CLAUDE.md's own Simple Location comparison names as a real gap
		// Daymark had no equivalent for before this.
		placeFieldMarkup() {
			if ('checkin' !== effectiveType()) {
				return '';
			}
			return `<div class="daymark-field daymark-checkin-place">
				<label class="daymark-field__label" for="daymark-checkin-place">${esc(__('Place', 'daymark'))}</label>
				<input type="text" id="daymark-checkin-place" class="daymark-input" data-checkin-place value="${esc(
					state.placeName
				)}" placeholder="${esc(
					this.placePlaceholder()
				)}" autocomplete="off" role="combobox" aria-expanded="false" aria-controls="daymark-checkin-place-suggest" />
				<ul class="daymark-tags__suggest" id="daymark-checkin-place-suggest" data-checkin-place-suggest hidden></ul>
			</div>`;
		},

		// Bring the Place field up to date: show or remove it when Place is
		// turned on or off, and fill in the place and the "Detecting your
		// location…" placeholder while the location lookup runs (see
		// maybeFetchPlaceName()). A field already on screen is updated in
		// place, so typing in it, or focus elsewhere in the composer, isn't
		// disturbed.
		refreshPlaceField() {
			const slot = root.querySelector('[data-place-slot]');
			if (!slot) {
				return;
			}
			const field = slot.querySelector('[data-checkin-place]');
			if (field && 'checkin' === effectiveType()) {
				if (field.value !== state.placeName) {
					field.value = state.placeName;
				}
				field.setAttribute('placeholder', this.placePlaceholder());
				return;
			}
			slot.innerHTML = this.placeFieldMarkup();
			this.bindPlaceFieldEvents();
		},

		// A way back to your drafts from a new composer you haven't started
		// yet, worded like Home's drafts row and opening the same list on
		// the Me screen. Only on a new Mark (not a draft you reopened, and
		// not a reply), hidden until init() has counted the drafts, and
		// hidden again while the composer holds anything; see
		// refreshDraftsLink(). Leaving an empty composer saves nothing, so
		// the tap costs nothing.
		draftsLinkMarkup() {
			if (state.editing || state.resumed || state.replyTo) {
				return '';
			}
			return `<a class="daymark-draftsrow" href="#me" data-composer-drafts hidden>
				<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"></path><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"></path></svg>
				<span class="daymark-draftsrow__label" data-composer-drafts-label></span>
				<span class="daymark-draftsrow__chevron" aria-hidden="true">&rsaquo;</span>
			</a>`;
		},

		async init() {
			this._draftsCount = 0;
			const link = root.querySelector('[data-composer-drafts]');
			if (!link) {
				return;
			}
			link.addEventListener('click', () => {
				meShowDrafts = true;
			});
			const seq = (this._draftsSeq = (this._draftsSeq || 0) + 1);
			let count = 0;
			try {
				const drafts = await apiGet('marks?status=draft&per_page=' + DRAFTS_ROW_PROBE);
				count = Array.isArray(drafts) ? drafts.length : 0;
			} catch (err) {
				// Offline or a failed request: the link just stays hidden.
			}
			if (seq !== this._draftsSeq || !link.isConnected) {
				return;
			}
			this._draftsCount = count;
			this.refreshDraftsLink();
		},

		refreshDraftsLink() {
			const link = root.querySelector('[data-composer-drafts]');
			if (!link) {
				return;
			}
			const count = this._draftsCount || 0;
			const label = link.querySelector('[data-composer-drafts-label]');
			if (label) {
				label.textContent = count ? draftsRowLabel(count) : '';
			}
			link.hidden = !count || composerHasWork();
		},

		bindPlaceFieldEvents() {
			const place = root.querySelector('[data-checkin-place]');
			if (!place) {
				return;
			}

			// Place search-as-you-type: reuses the exact Nominatim host
			// Daymark_Geocoder::reverse() already calls — one OSM
			// dependency for both directions, rather than a second
			// geocoding service just for search — so a Checkin author can
			// pick a real venue instead of only editing the quietly
			// reverse-geocoded guess. See runPlaceSearch(); a typed name
			// that matches a place found puts the Check In there (see
			// matchTypedPlace()).
			place.addEventListener('input', () => {
				state.placeName = place.value;
				state.placeNameEdited = true;
				// A match was for the words before this change.
				state.matchedPlaceLocation = null;
				this.refreshDraftsLink();
				scheduleAutosave();
				schedulePlaceSearch(place.value.trim());
			});
			place.addEventListener('keydown', (event) => {
				if ('Escape' === event.key) {
					this.hidePlaceSuggestions();
				}
			});
			place.addEventListener('blur', () => {
				// Let a suggestion tap register before the list disappears —
				// the same delay the tag autocomplete's own input blur
				// already uses.
				setTimeout(() => this.hidePlaceSuggestions(), 150);
			});
		},

		// Render the Place field's search-as-you-type suggestions — reuses
		// the exact `.daymark-tags__suggest`/`.daymark-tags__suggestitem`
		// shell/interaction the AI-Assist tag autocomplete already
		// established; the two-line name+address layout inside each item is
		// new (see the doc comment inline below).
		renderPlaceSuggestions(results) {
			const list = root.querySelector('[data-checkin-place-suggest]');
			const input = root.querySelector('[data-checkin-place]');
			if (!list || !input) {
				return;
			}
			if (!results.length) {
				this.hidePlaceSuggestions();
				return;
			}
			list.innerHTML = results
				.map((result, index) => {
					// A result's full address (when present, and only when
					// it isn't simply a repeat of the short place name
					// already shown) renders as a second, muted line inside
					// the same button — disambiguating two similarly-named
					// results (two "Blue Bottle Coffee" locations in
					// different cities) — never written into the Place
					// field itself on a pick.
					const address =
						result.address && result.address !== result.place_name
							? `<span class="daymark-tags__suggestitem-address">${esc(result.address)}</span>`
							: '';
					return `<li><button type="button" class="daymark-tags__suggestitem daymark-tags__suggestitem--place" data-checkin-place-pick="${index}"><span class="daymark-tags__suggestitem-name">${esc(
						result.place_name
					)}</span>${address}</button></li>`;
				})
				.join('');
			list.hidden = false;
			input.setAttribute('aria-expanded', 'true');
			list.querySelectorAll('[data-checkin-place-pick]').forEach((button) => {
				button.addEventListener('mousedown', (event) => {
					// mousedown (not click) fires before the input's own blur handler.
					event.preventDefault();
					const picked = results[Number(button.getAttribute('data-checkin-place-pick'))];
					if (!picked) {
						return;
					}
					state.placeName = picked.place_name;
					state.placeNameEdited = true;
					// A searched-and-picked venue is the intended checkin
					// location even when it differs from the quietly
					// captured device GPS — the same "explicit input wins
					// over background capture" precedent
					// titleEdited/altEdited/tagsEdited already establish.
					// It also wins over a typed name's match, and over one a
					// search still running would find.
					state.location = { lat: picked.lat, lng: picked.lng };
					state.matchedPlaceLocation = null;
					cancelPlaceSearch();
					input.value = picked.place_name;
					this.hidePlaceSuggestions();
					scheduleAutosave();
				});
			});
		},

		hidePlaceSuggestions() {
			const list = root.querySelector('[data-checkin-place-suggest]');
			const input = root.querySelector('[data-checkin-place]');
			if (list) {
				list.hidden = true;
			}
			if (input) {
				input.setAttribute('aria-expanded', 'false');
			}
		},

		// --- The media strip ---
		//
		// Every file on the Mark sits in one row of thumbnails under the
		// caption: what a reopened draft already has (state.editing.media)
		// first, then new picks (state.files), the order the site keeps them
		// in (see payloadToFormData()'s media_order). A photo's thumbnail
		// carries an ALT badge, filled once it has alt text, and every file
		// an × that takes it off the Mark. Tapping a thumbnail opens
		// MediaSheet: the alt text, "Suggest with AI", and Move earlier/later.
		// One click listener on [data-media-strip] (bindEvents()) handles
		// every thumbnail, so redrawing the strip needs no new listeners.

		// The strip's items, in order, as { key, scope, id, kind, thumb,
		// name, ref }: scope 'existing' (ref is the state.editing.media item)
		// or 'file' (ref is the state.files entry).
		mediaItems() {
			const existing = state.editing && Array.isArray(state.editing.media) ? state.editing.media : [];
			return existing
				.map((m) => ({
					key: 'existing:' + m.id,
					scope: 'existing',
					id: String(m.id),
					kind: m.kind || 'file',
					// A photo the site already cropped or turned is shown from
					// the picture before that edit, turned as its edit says.
					thumb: m.original || m.thumbnail || '',
					name: m.filename || '',
					ref: m,
				}))
				.concat(
					state.files.map((entry) => ({
						key: 'file:' + entry.id,
						scope: 'file',
						id: entry.id,
						kind: entry.kind,
						thumb: entry.url || '',
						name: entry.file ? entry.file.name : '',
						ref: entry,
					}))
				);
		},

		// One strip item by key, with its place in the strip (from 1).
		findMedia(key) {
			const items = this.mediaItems();
			const index = items.findIndex((item) => item.key === key);
			return -1 === index ? null : { item: items[index], position: index + 1, total: items.length };
		},

		// Whether the photo sheet offers crop and rotate for a file: a photo
		// of a type the site's image editor can change. For a photo picked in
		// this visit that's read from its type; for one already on the Mark
		// the site says.
		canEditPhoto(item) {
			if ('image' !== item.kind) {
				return false;
			}
			if ('existing' === item.scope) {
				return true === item.ref.editable;
			}
			const types = (config.imageEdit && config.imageEdit.types) || [];
			return types.includes(item.ref.file ? item.ref.file.type : '');
		},

		// Whether the photo sheet offers filters for a file: the site can
		// make them, and for this kind of photo. Read the same two ways as
		// canEditPhoto().
		canFilterPhoto(item) {
			if ('image' !== item.kind || !lookList().length) {
				return false;
			}
			if ('existing' === item.scope) {
				return true === item.ref.lookable;
			}
			const types = (config.imageEdit && config.imageEdit.lookTypes) || [];
			return types.includes(item.ref.file ? item.ref.file.type : '');
		},

		// The photos a photo can move among: those already on a reopened
		// draft, or those picked since. The site adds new picks after what
		// a Mark already has, so the two groups don't mix.
		imageGroup(item) {
			const list = 'existing' === item.scope ? (state.editing && state.editing.media) || [] : state.files;
			return list.filter((x) => 'image' === x.kind).map((x) => String(x.id));
		},

		// Whether a photo has alt text: 'set', 'loading' (an AI suggestion
		// is on its way), or 'none'.
		altState(item) {
			if ('file' === item.scope && 'loading' === item.ref.altStatus) {
				return 'loading';
			}
			return String(item.ref.alt || '').trim() ? 'set' : 'none';
		},

		// The sheet's title: what the file is and where it sits.
		mediaTitle(found) {
			const { item, position, total } = found;
			if ('image' === item.kind) {
				return sprintf(
					/* translators: 1: the photo's place in the row of media, 2: how many files the Mark has */
					__('Photo %1$d of %2$d', 'daymark'),
					position,
					total
				);
			}
			if ('video' === item.kind) {
				return sprintf(
					/* translators: 1: the video's place in the row of media, 2: how many files the Mark has */
					__('Video %1$d of %2$d', 'daymark'),
					position,
					total
				);
			}
			if ('audio' === item.kind) {
				return sprintf(
					/* translators: 1: the audio file's place in the row of media, 2: how many files the Mark has */
					__('Audio %1$d of %2$d', 'daymark'),
					position,
					total
				);
			}
			return sprintf(
				/* translators: 1: the file's place in the row of media, 2: how many files the Mark has */
				__('File %1$d of %2$d', 'daymark'),
				position,
				total
			);
		},

		// A thumbnail's name for a screen reader: the sheet's title, and for
		// a photo whether it has alt text.
		mediaLabel(found) {
			const { item, position, total } = found;
			if ('image' !== item.kind) {
				return this.mediaTitle(found);
			}
			const alt = this.altState(item);
			if ('set' === alt) {
				return sprintf(
					/* translators: 1: the photo's place in the row of media, 2: how many files the Mark has */
					__('Photo %1$d of %2$d, with alt text', 'daymark'),
					position,
					total
				);
			}
			if ('loading' === alt) {
				return sprintf(
					/* translators: 1: the photo's place in the row of media, 2: how many files the Mark has */
					__('Photo %1$d of %2$d, alt text being suggested', 'daymark'),
					position,
					total
				);
			}
			return sprintf(
				/* translators: 1: the photo's place in the row of media, 2: how many files the Mark has */
				__('Photo %1$d of %2$d, no alt text yet', 'daymark'),
				position,
				total
			);
		},

		// The × button's name.
		removeLabel(found) {
			const { item, position } = found;
			if ('image' === item.kind) {
				return sprintf(
					/* translators: %d: the photo's place in the row of media */
					__('Remove photo %d', 'daymark'),
					position
				);
			}
			if ('video' === item.kind) {
				return sprintf(
					/* translators: %d: the video's place in the row of media */
					__('Remove video %d', 'daymark'),
					position
				);
			}
			if ('audio' === item.kind) {
				return sprintf(
					/* translators: %d: the audio file's place in the row of media */
					__('Remove audio %d', 'daymark'),
					position
				);
			}
			return sprintf(
				/* translators: %d: the file's place in the row of media */
				__('Remove file %d', 'daymark'),
				position
			);
		},

		altBadgeClass(altState) {
			return 'daymark-strip__alt daymark-strip__alt--' + altState;
		},

		// "+ ALT" until a photo has alt text, then "✓ ALT".
		altBadgeInner(altState) {
			const glyph =
				'set' === altState
					? '<polyline points="20 6 9 17 4 12"></polyline>'
					: 'none' === altState
					? PLUS_GLYPH
					: '';
			const icon = glyph
				? `<svg class="daymark-strip__alticon" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${glyph}</svg>`
				: '';
			return icon + esc(_x('ALT', 'short label for alt text on a photo thumbnail', 'daymark'));
		},

		uploadPercent(entry) {
			const size = entry.uploadSize || (entry.file && entry.file.size) || 0;
			return size ? Math.min(100, Math.floor(((entry.uploadReceived || 0) / size) * 100)) : 0;
		},

		// The line under a thumbnail is always there for a screen reader,
		// but shows only when there's something to act on: a failed upload,
		// or one waiting for a connection. The bar on the thumbnail shows
		// progress.
		uploadStatusClass(entry) {
			const failed = 'error' === entry.uploadStatus;
			const waiting = 'uploading' === entry.uploadStatus && !navigator.onLine;
			return (
				'daymark-strip__status' +
				(failed || waiting ? ' daymark-strip__status--shown' : '') +
				(failed ? ' daymark-strip__status--error' : '')
			);
		},

		stripMarkup() {
			const items = this.mediaItems();
			if (!items.length) {
				return '';
			}
			const total = items.length;
			// A Mark with a photo or video can take more of them, so the
			// row ends in an "Add" tile.
			const canAdd = items.some((item) => 'image' === item.kind || 'video' === item.kind);
			return `<ul class="daymark-strip" aria-label="${esc(__('Media on this Mark', 'daymark'))}">${items
				.map((item, index) => this.stripItemMarkup({ item, position: index + 1, total }))
				.join('')}${canAdd ? this.stripAddMarkup() : ''}</ul>`;
		},

		// The "Add" tile at the end of the strip: opens the same picker as
		// the Add bar's "Photo or video", from where the photos are.
		stripAddMarkup() {
			return `<li class="daymark-strip__item">
				<div class="daymark-strip__tile">
					<button type="button" class="daymark-strip__add" data-media-add aria-label="${esc(
						__('Add another photo or video', 'daymark')
					)}"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg><span aria-hidden="true">${esc(
				_x('Add', 'short label on the tile that adds another photo or video', 'daymark')
			)}</span></button>
				</div>
			</li>`;
		},

		stripItemMarkup(found) {
			const { item } = found;
			const visual = item.thumb
				? `<img class="daymark-strip__thumb${turnedClass(item.ref)}" src="${esc(item.thumb)}" alt=""${lookStyleAttr(
						lookStyle(item.ref)
				  )} />`
				: `<span class="daymark-strip__file"><svg class="daymark-strip__fileicon" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${
						TYPE_ICONS[item.kind] || TYPE_ICONS.note
				  }</svg><span class="daymark-strip__name" aria-hidden="true">${esc(item.name)}</span></span>`;
			const altState = 'image' === item.kind ? this.altState(item) : '';
			const badge = altState
				? `<span class="${this.altBadgeClass(altState)}" data-alt-badge aria-hidden="true">${this.altBadgeInner(
						altState
				  )}</span>`
				: '';
			const entry = 'file' === item.scope ? item.ref : null;
			const bar = entry
				? `<progress class="daymark-progress daymark-strip__progress" max="100" value="${this.uploadPercent(
						entry
				  )}" data-upload-bar-for="${esc(entry.id)}" aria-hidden="true"${
						'uploading' === entry.uploadStatus ? '' : ' hidden'
				  }></progress>`
				: '';
			const status = entry
				? `<p class="${this.uploadStatusClass(entry)}" data-upload-status-for="${esc(
						entry.id
				  )}" aria-live="polite">${esc(this.uploadStatusText(entry))}</p>`
				: '';
			return `<li class="daymark-strip__item" data-media-item="${esc(item.key)}">
				<div class="daymark-strip__tile">
					<button type="button" class="daymark-strip__open" data-media-open="${esc(
						item.key
					)}" aria-haspopup="dialog" aria-label="${esc(this.mediaLabel(found))}">${visual}${badge}</button>
					${bar}
					<button type="button" class="daymark-strip__remove" data-media-remove="${esc(item.key)}" aria-label="${esc(
				this.removeLabel(found)
			)}"><span class="daymark-strip__removedot" aria-hidden="true"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg></span></button>
				</div>
				${status}
			</li>`;
		},

		// Redraws the strip, keeping its scroll position and the focused
		// button, and brings an open MediaSheet up to date.
		refreshStrip() {
			const slot = root.querySelector('[data-media-strip]');
			if (!slot) {
				return;
			}
			const active = document.activeElement;
			let focus = null;
			if (active && slot.contains(active)) {
				if (active.hasAttribute('data-media-add')) {
					focus = { add: true };
				} else {
					const attr = active.hasAttribute('data-media-remove') ? 'data-media-remove' : 'data-media-open';
					focus = { attr, key: active.getAttribute(attr) };
				}
			}
			const list = slot.querySelector('.daymark-strip');
			const scroll = list ? list.scrollLeft : 0;
			slot.innerHTML = this.stripMarkup();
			const newList = slot.querySelector('.daymark-strip');
			if (newList) {
				newList.scrollLeft = scroll;
			}
			if (focus && (focus.add || focus.key)) {
				const target = focus.add
					? slot.querySelector('[data-media-add]')
					: slot.querySelector('[' + focus.attr + '="' + focus.key + '"]');
				if (target) {
					target.focus();
				}
			}
			MediaSheet.refresh();
		},

		// Brings one thumbnail's ALT badge and name up to date in place,
		// without redrawing the strip.
		patchTile(key) {
			const found = this.findMedia(key);
			const item = found && root.querySelector('[data-media-item="' + key + '"]');
			if (!item) {
				return;
			}
			const open = item.querySelector('[data-media-open]');
			if (open) {
				open.setAttribute('aria-label', this.mediaLabel(found));
			}
			const thumb = item.querySelector('.daymark-strip__thumb');
			if (thumb) {
				thumb.className = 'daymark-strip__thumb' + turnedClass(found.item.ref);
				thumb.style.filter = lookStyle(found.item.ref);
			}
			const badge = item.querySelector('[data-alt-badge]');
			if (badge) {
				const altState = this.altState(found.item);
				badge.className = this.altBadgeClass(altState);
				badge.innerHTML = this.altBadgeInner(altState);
			}
		},

		// The × on a thumbnail: takes the file off the Mark. A new pick
		// stops uploading and the site discards it; a file a save already
		// attached is taken off by the next save (state.removedMediaIds).
		// Focus moves to the thumbnail that took its place, else the one
		// before it, else the Add bar.
		removeMedia(key) {
			const found = this.findMedia(key);
			if (!found) {
				return;
			}
			const { item, position } = found;
			if (MediaSheet.isFor(key)) {
				MediaSheet.hide(false);
			}
			if ('existing' === item.scope) {
				state.editing.media = state.editing.media.filter((m) => m !== item.ref);
				noteMediaRemoved(item.ref.id);
			} else {
				const entry = item.ref;
				entry.removed = true;
				if (entry.url) {
					URL.revokeObjectURL(entry.url);
				}
				cancelUpload(entry.key);
				noteMediaRemoved(entry.uploadedId);
				noteMediaRemoved(entry.queuedAttachmentId);
				state.files = state.files.filter((f) => f !== entry);
			}
			this.refreshMedia();
			scheduleAutosave();
			const items = this.mediaItems();
			const next = items[position - 1] || items[position - 2];
			const target = next
				? root.querySelector('[data-media-open="' + next.key + '"]')
				: root.querySelector('[data-attach="media"]');
			if (target) {
				target.focus();
			}
			announce(__('Removed from this Mark.', 'daymark'));
		},

		// Moves a photo one place among the photos of its group (see
		// imageGroup()). Returns whether it moved.
		moveMedia(key, direction) {
			const found = this.findMedia(key);
			if (!found || 'image' !== found.item.kind) {
				return false;
			}
			const list = 'existing' === found.item.scope ? state.editing && state.editing.media : state.files;
			if (!list || !moveImageInList(list, found.item.ref.id, direction)) {
				return false;
			}
			scheduleAutosave();
			this.refreshMedia();
			return true;
		},

		// Clicks anywhere in the strip.
		bindStrip() {
			const slot = root.querySelector('[data-media-strip]');
			if (!slot) {
				return;
			}
			slot.addEventListener('click', (event) => {
				const remove = event.target.closest('[data-media-remove]');
				if (remove) {
					this.removeMedia(remove.getAttribute('data-media-remove'));
					return;
				}
				const open = event.target.closest('[data-media-open]');
				if (open) {
					MediaSheet.show(open.getAttribute('data-media-open'), open);
					return;
				}
				if (event.target.closest('[data-media-add]')) {
					this.openFilePicker(ATTACH_MEDIA_ACCEPT, '');
				}
			});
		},

		bindEvents() {
			// Quietly capture date/time (and, for a Check In, the device's
			// location) the moment a fresh composing session begins — a no-op
			// when resuming a draft (state.editing is already set by then) or
			// later in the same session (state.capturedAt is already set). See
			// maybeBeginQuietCapture()'s own docblock for why this single call
			// site covers every entry path into a new Mark.
			//
			// The first time the Check In composer opens, its hint runs
			// first, so the browser's location prompt follows an
			// explanation instead of appearing out of nowhere.
			const placeField = root.querySelector('[data-checkin-place]');
			const beginCapture = () => {
				maybeBeginQuietCapture();
				// Idempotent — a no-op unless this is a fresh Checkin session
				// whose location already resolved earlier (e.g. the composer
				// was left open on another type for a while before switching).
				maybeFetchPlaceName();
			};
			if (placeField && !state.resumed) {
				maybeShowInteractionHintThen('checkin', placeField, beginCapture);
			} else {
				beginCapture();
			}
			this.bindPlaceFieldEvents();

			const input = root.querySelector('#daymark-file-input');
			const caption = root.querySelector('#daymark-caption');

			// Every way of picking a file opens this one input, so the same
			// change handler runs for all of them.
			input.addEventListener('change', () => {
				this.addPickedFiles(input.files);
				input.value = '';
			});

			// The camera-first picker for a new Image, Video, or Audio Mark,
			// and the "Add" bar under the caption. Dropping files onto either
			// attaches them too (issue #260).
			this.bindPicker();
			const bar = root.querySelector('[data-attach-bar]');
			bar.querySelector('[data-attach="media"]').addEventListener('click', () => {
				this.openFilePicker(ATTACH_MEDIA_ACCEPT, '');
			});
			bar.querySelector('[data-attach="audio"]').addEventListener('click', (event) => {
				const button = event.currentTarget;
				// Record in the app where the browser can; the recorder
				// also offers "Choose a file instead".
				if (canRecordAudio()) {
					maybeShowInteractionHintThen('microphone', button, () => RecorderSheet.show(button));
					return;
				}
				this.openFilePicker(libraryAccept('audio'), '');
			});
			bar.querySelector('[data-attach="place"]').addEventListener('click', (event) => {
				this.togglePlace(event.currentTarget);
			});
			this.bindDropTarget(bar);

			caption.addEventListener('input', () => {
				state.caption = caption.value;
				fitCaptionField(caption);
				refreshNoteLength();
				this.refreshDraftsLink();
				scheduleAutosave();
				scheduleQuietTagSuggestion();
			});

			// Taps on the media strip's thumbnails and × buttons.
			this.bindStrip();

			const aiButton = root.querySelector('[data-action="ai-assist"]');
			if (aiButton) {
				aiButton.addEventListener('click', (event) => {
					state.caption = caption.value;
					AIAssistSheet.show(event.currentTarget);
				});
			}

			// "Where this goes", Categories, Tags, Save as draft, and Publish.
			PublishControls.bind();

			// A new composer screen: the first count below is where the Note
			// starts, not a crossing to announce.
			noteLengthForm = null;
			this.refreshMedia();
			fitCaptionField(caption);

			if (state.composerNotice) {
				// The status line was just drawn, too late for its own
				// live region to be read out, so announce it as well.
				root.querySelector('[data-create-status]').textContent = state.composerNotice;
				announce(state.composerNotice);
				state.composerNotice = '';
			}

			// Close the title-field hint on an outside click or Escape,
			// same convention as the item menu, launcher, search, and the
			// reply box. [data-title-slot] is the stable wrapper
			// refreshTitleField() re-renders into, so this keeps working
			// across every type change during this screen's lifetime.
			bindDismissible(this, [
				{
					selector: '[data-title-slot]',
					close: () => this.closeTitleHint(),
					isOpen: () => {
						const info = root.querySelector('[data-title-info]');
						return !!info && info.getAttribute('aria-expanded') === 'true';
					},
					focus: () => root.querySelector('[data-title-info]'),
				},
			]);
		},

		// Shared file-intake path for the picker's file input and drag-and-
		// drop (issue #260) alike — a `FileList` (or anything array-like
		// enough for Array.from) in, deduped/entry-constructed/autosaved
		// the exact same way regardless of which one handed it over.
		addPickedFiles(fileList) {
			const picked = Array.from(fileList || []);
			if (!picked.length) {
				return;
			}
			// A HEIC/HEIF photo the server can't convert would be stored as
			// a file most browsers can't show, so the server refuses it
			// (#481). Say so now, rather than as a failed upload later.
			// iPhone Safari already hands over a JPEG, so this is mostly a
			// .heic dragged in on a Mac or a HEIF from an Android phone.
			const status = root.querySelector('[data-create-status]');
			if (status) {
				status.textContent = '';
			}
			if (!config.heicUploads) {
				const refused = picked.filter(isHeicFile);
				if (refused.length && status) {
					status.textContent = __(
						"This site can't convert HEIC photos. Please share the photo as a JPEG instead.",
						'daymark'
					);
				}
				picked.splice(0, picked.length, ...picked.filter((file) => !isHeicFile(file)));
				if (!picked.length) {
					return;
				}
			}
			// A file whose type this site doesn't take would be refused as
			// soon as it started uploading. Refuse it now, and say which
			// formats the site takes.
			const unaccepted = picked.filter((file) => !acceptsFileName(file));
			if (unaccepted.length) {
				const message = refusedFilesMessage(unaccepted);
				if (status) {
					status.textContent = status.textContent ? status.textContent + ' ' + message : message;
				}
				picked.splice(0, picked.length, ...picked.filter((file) => acceptsFileName(file)));
				if (!picked.length) {
					return;
				}
			}
			picked.forEach((file) => {
				const duplicate = state.files.some(
					(entry) =>
						entry.file.name === file.name &&
						entry.file.size === file.size &&
						entry.file.lastModified === file.lastModified
				);
				if (duplicate) {
					return;
				}
				state.fileCounter += 1;
				const isImage = file.type.indexOf('image/') === 0;
				const entry = {
					id: 'f' + state.fileCounter,
					// Identifies this file's upload everywhere it goes —
					// the composer, a queued Mark, the progress store.
					key: newUploadKey(),
					file,
					url: isImage ? URL.createObjectURL(file) : '',
					kind: fileKind(file),
					alt: '',
					// Only formats AI vision providers can read (#481), and
					// only when the site lets the composer ask on its own
					// (aiAutoSuggest()); otherwise "Suggest with AI" stays a tap.
					altStatus:
						isImage && VISION_IMAGE_TYPES.includes(file.type) && aiAutoSuggest()
							? 'loading'
							: 'idle',
					altEdited: false,
				};
				state.files.push(entry);
				// Pre-fill alt text from the AI provider (if one is
				// connected); the author can edit it before publishing.
				if (entry.altStatus === 'loading') {
					this.generateAltFor(entry);
				}
			});
			this.refreshMedia();
			// Protect the actual picked media as soon as possible: upload it
			// now, in the background (issue #483), rather than waiting for
			// Publish/Save as Draft. Each finished upload saves the draft.
			state.files.forEach((entry) => {
				if (!entry.uploadStatus) {
					startComposerUpload(entry);
				}
			});
			// Save any text now; the files follow as they finish.
			runAutosave();
			// Picked media alone is enough to ground a quiet tag
			// suggestion (same bar as the caption trigger below).
			scheduleQuietTagSuggestion();
		},

		// The short upload status under a file's thumbnail, and in its sheet.
		uploadStatusText(entry) {
			if ('done' === entry.uploadStatus) {
				return __('Uploaded', 'daymark');
			}
			if ('error' === entry.uploadStatus) {
				return entry.uploadError
					? sprintf(
							/* translators: %s: error message */
							__('Upload failed: %s', 'daymark'),
							entry.uploadError
					  )
					: __('Upload failed', 'daymark');
			}
			if ('uploading' !== entry.uploadStatus) {
				return '';
			}
			if (!navigator.onLine) {
				return __('Waiting for a connection', 'daymark');
			}
			return sprintf(
				/* translators: %d: upload progress, 0-100 */
				__('Uploading… %d%%', 'daymark'),
				this.uploadPercent(entry)
			);
		},

		// Updates one file's upload state in place (the line under its
		// thumbnail, its progress bar, and its sheet if open), without
		// redrawing the strip.
		refreshUploadStatus(entry) {
			const el = root.querySelector('[data-upload-status-for="' + entry.id + '"]');
			if (el) {
				el.textContent = this.uploadStatusText(entry);
				el.className = this.uploadStatusClass(entry);
			}
			const bar = root.querySelector('[data-upload-bar-for="' + entry.id + '"]');
			if (bar) {
				bar.value = this.uploadPercent(entry);
				bar.hidden = 'uploading' !== entry.uploadStatus;
			}
			MediaSheet.refreshUpload('file:' + entry.id);
		},

		refreshMedia() {
			const badge = root.querySelector('[data-type-badge]');
			if (!root.querySelector('[data-media-strip]')) {
				return;
			}
			const previousType = state.primaryType;
			state.primaryType = effectiveType();
			if (badge) {
				badge.textContent = TYPE_LABELS[state.primaryType];
			}
			// A new Mark's untouched destinations and categories follow its
			// type, and a destination that can't take the new type drops
			// out of the "Where this goes" row.
			if (applyTypeDefaults() || previousType !== state.primaryType) {
				PublishControls.refreshSelection();
			}
			// The Title field's visibility tracks the effective type, so
			// re-render its slot whenever the media (and thus the type) shifts.
			this.refreshTitleField();
			// Same for the Transcript field (audio/video only), and its
			// "Generate transcript" button needs to reflect newly picked or
			// cleared files either way.
			this.refreshTranscriptField();
			this.refreshDraftsLink();
			// Only a Note gets the length count, so it follows the type too.
			refreshNoteLength();
			// The Place switch, the Place field, and the caption's hint follow
			// whether this is a Check In; the camera-first picker goes once a
			// file is picked.
			const placeToggle = root.querySelector('[data-attach="place"]');
			if (placeToggle) {
				placeToggle.setAttribute('aria-pressed', 'checkin' === state.primaryType ? 'true' : 'false');
			}
			const caption = root.querySelector('#daymark-caption');
			if (caption) {
				caption.setAttribute('placeholder', this.captionPlaceholder());
			}
			this.refreshPlaceField();
			this.refreshPicker();
			this.refreshStrip();
		},

		// refreshMedia(), keeping focus and the caret where they were. For
		// a change the author didn't make (a finished upload turning out to
		// be sound), which can come while they type in a field refreshMedia()
		// redraws, such as the title.
		refreshMediaKeepingFocus() {
			const active = document.activeElement;
			const id = active && active.id && root.contains(active) ? active.id : '';
			let selection = null;
			try {
				if (id && typeof active.selectionStart === 'number') {
					selection = [active.selectionStart, active.selectionEnd, active.selectionDirection];
				}
			} catch (err) {
				// Some inputs have no caret.
			}
			this.refreshMedia();
			if (!id) {
				return;
			}
			const next = document.getElementById(id);
			if (!next || next === document.activeElement || !root.contains(next)) {
				return;
			}
			next.focus();
			if (selection && typeof next.setSelectionRange === 'function') {
				try {
					next.setSelectionRange(selection[0], selection[1], selection[2] || 'none');
				} catch (err) {
					// The field changed shape; the caret stays at its default.
				}
			}
		},

		// Asks the provider to describe (or, with opts.existingAlt, improve)
		// one picked photo. On the automatic pass right after picking (no
		// opts), a result never replaces text the author already typed;
		// opts.force ("Suggest with AI" or "Improve with AI" in the photo's
		// sheet) always applies, since it was asked for. Only that photo's
		// badge and sheet are updated, so a late result never disturbs
		// typing anywhere else.
		async generateAltFor(entry, opts) {
			opts = opts || {};
			const key = 'file:' + entry.id;
			entry.altStatus = 'loading';
			this.patchTile(key);
			MediaSheet.refreshAlt(key);
			try {
				const formData = new FormData();
				formData.append('image', entry.file, entry.file.name);
				formData.append('text', state.caption || '');
				if (opts.existingAlt) {
					formData.append('existing_alt', opts.existingAlt);
				}
				const result = await apiUpload('ai/alt-text', formData);
				if ((opts.force || !entry.altEdited) && result && result.alt_text) {
					entry.alt = String(result.alt_text);
					entry.altEdited = false; // An AI-refreshed value is current, not a stale hand-typed edit.
				}
				entry.altStatus = 'done';
			} catch (err) {
				entry.altStatus = 'idle';
			}

			if (!state.files.includes(entry)) {
				return; // The photo was removed before the suggestion arrived.
			}
			this.patchTile(key);
			MediaSheet.refreshAlt(key, { applyValue: !entry.altEdited });
		},

		// Markup for the optional Title field, or '' when the current type's
		// policy hides it. The ⓘ button toggles the keyboard-reachable hint.
		titleFieldMarkup() {
			if (!titleFieldShown()) {
				return '';
			}
			const busy = state.titleStatus === 'loading' ? ' aria-busy="true"' : '';
			return `
				<div class="daymark-field daymark-titlefield">
					<div class="daymark-titlefield__labelrow">
						<label class="daymark-field__label" for="daymark-title">${esc(__('Title (optional)', 'daymark'))}</label>
						<button type="button" class="daymark-infobtn" data-title-info aria-label="${esc(
							__('About the title field', 'daymark')
						)}" aria-expanded="false" aria-controls="daymark-title-hint">
							<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>
						</button>
					</div>
					<input type="text" class="daymark-input daymark-titlefield__input" id="daymark-title" data-title-input value="${esc(
						state.title
					)}" placeholder="${esc(__('Add a title', 'daymark'))}"${busy} />
					<p class="daymark-titlefield__hint" id="daymark-title-hint" data-title-hint hidden>${esc(
						__("If left blank, the title is generated from your Mark's text.", 'daymark')
					)}</p>
				</div>`;
		},

		// Render (or clear) the Title-field slot in place and, when a provider
		// is available, kick off a one-time AI prefill. Called on every media
		// change so the field appears/disappears as the effective type shifts.
		refreshTitleField() {
			const slot = root.querySelector('[data-title-slot]');
			if (!slot) {
				return;
			}
			slot.innerHTML = this.titleFieldMarkup();
			if (!titleFieldShown()) {
				return;
			}

			const input = slot.querySelector('[data-title-input]');
			if (input) {
				input.addEventListener('input', () => {
					state.title = input.value;
					state.titleEdited = true; // Stop a late AI result from overwriting.
					scheduleAutosave();
				});
			}

			const info = slot.querySelector('[data-title-info]');
			const hint = slot.querySelector('[data-title-hint]');
			if (info && hint) {
				info.addEventListener('click', () => {
					if (info.getAttribute('aria-expanded') === 'true') {
						this.closeTitleHint();
					} else {
						info.setAttribute('aria-expanded', 'true');
						hint.hidden = false;
					}
				});
			}

			// Pre-fill from the AI provider once (if one is connected and the
			// author has not already typed or seeded a title). No provider →
			// leave the field empty for manual entry.
			if (
				config.ai &&
				config.ai.available &&
				state.titleStatus === 'idle' &&
				!state.titleEdited
			) {
				this.generateTitle();
			}
		},

		// Idempotent, matching closeSearch()/closeLauncher(): safe for the
		// outside-click/Escape handler below to call unconditionally. Queries
		// fresh each time rather than closing over the info/hint elements,
		// since refreshTitleField() replaces them whenever the effective
		// type changes.
		closeTitleHint() {
			const info = root.querySelector('[data-title-info]');
			const hint = root.querySelector('[data-title-hint]');
			if (!info || info.getAttribute('aria-expanded') !== 'true') {
				return;
			}
			info.setAttribute('aria-expanded', 'false');
			if (hint) {
				hint.hidden = true;
			}
		},

		// Ask the provider for a short title and drop it into the field unless
		// the author has already typed one. Attempted at most once per compose
		// session (status advances to 'done' even on failure, so a repeated
		// media change never re-fires the request).
		async generateTitle() {
			state.titleStatus = 'loading';
			try {
				const result = await apiPost('ai/title', {
					text: state.caption || '',
					primary_type: effectiveType(),
					transcript: state.transcript || '',
				});
				if (!state.titleEdited && result && result.title) {
					state.title = String(result.title);
				}
			} catch (err) {
				// Non-blocking: leave the field for manual entry.
			}
			state.titleStatus = 'done';

			const field = root.querySelector('[data-title-input]');
			if (!field) {
				return; // Field was hidden (type changed) before the result arrived.
			}
			if (!state.titleEdited) {
				field.value = state.title;
			}
			field.removeAttribute('aria-busy');
		},

		// Markup for the optional Transcript field, or '' when the current
		// type isn't audio/video. "Generate transcript" is manual, author
		// triggered — unlike alt text this never auto-fires on file pick, so
		// a large recording is only ever sent to the provider when asked for.
		transcriptFieldMarkup() {
			if (!transcriptFieldShown()) {
				return '';
			}
			const hasCandidate = !!transcriptSourceEntry();
			const isLoading = state.transcriptStatus === 'loading';
			const showButton = config.ai && config.ai.available && (hasCandidate || isLoading);
			const buttonLabel = isLoading
				? __('Generating transcript…', 'daymark')
				: state.transcript
				? __('Regenerate transcript', 'daymark')
				: __('Generate transcript', 'daymark');
			return `
				<div class="daymark-field daymark-transcriptfield">
					<label class="daymark-field__label" for="daymark-transcript">${esc(
						__('Transcript (optional)', 'daymark')
					)}</label>
					<textarea id="daymark-transcript" class="daymark-textarea" rows="4" placeholder="${esc(
						__('Add a transcript, or generate one with AI', 'daymark')
					)}"${
						isLoading ? ' aria-busy="true"' : ''
					} data-transcript-input>${esc(state.transcript)}</textarea>
					${
						showButton
							? `<button type="button" class="daymark-btn daymark-btn--text daymark-transcriptfield__action" data-action="generate-transcript"${
									isLoading || !hasCandidate ? ' disabled' : ''
							  }>${esc(buttonLabel)}</button>`
							: ''
					}
				</div>`;
		},

		// Render (or clear) the Transcript-field slot in place, matching
		// refreshTitleField()'s pattern — called on every media change so the
		// field appears/disappears as the effective type shifts, and its
		// "Generate transcript" button updates as files are picked/cleared.
		refreshTranscriptField() {
			const slot = root.querySelector('[data-transcript-slot]');
			if (!slot) {
				return;
			}
			slot.innerHTML = this.transcriptFieldMarkup();
			if (!transcriptFieldShown()) {
				return;
			}

			const textarea = slot.querySelector('[data-transcript-input]');
			if (textarea) {
				textarea.addEventListener('input', () => {
					state.transcript = textarea.value;
					state.transcriptEdited = true;
					scheduleAutosave();
				});
			}

			const button = slot.querySelector('[data-action="generate-transcript"]');
			if (button) {
				button.addEventListener('click', () => this.generateTranscript());
			}
		},

		// Ask the provider to transcribe the picked audio/video file, then
		// drop the result into the Transcript field. Manual, author
		// triggered (see transcriptFieldMarkup()) — never blocks publishing,
		// and a failure just leaves the field for manual entry.
		async generateTranscript() {
			const entry = transcriptSourceEntry();
			if (!entry || state.transcriptStatus === 'loading') {
				return;
			}
			state.transcriptStatus = 'loading';
			this.refreshTranscriptField();
			try {
				const formData = new FormData();
				formData.append('media', entry.file, entry.file.name);
				const result = await apiUpload('ai/transcript', formData);
				if (result && typeof result.transcript === 'string' && result.transcript) {
					state.transcript = result.transcript;
					state.transcriptEdited = false;
					scheduleAutosave();
				}
			} catch (err) {
				// Non-blocking: leave the field for manual entry.
			}
			state.transcriptStatus = 'done';
			this.refreshTranscriptField();
		},
	};

	// Keeps every currently-open .daymark-sheet (AIAssistSheet/TextPromptSheet/
	// CommentUndeliverableSheet/InteractionHintSheet — all `position: fixed;
	// inset: 0`) sized and positioned to the *actual* visible area rather
	// than the plain CSS viewport, which iOS Safari's on-screen keyboard
	// shrinks visually without moving a fixed element to match — the
	// keyboard simply covers part of the page instead of a "fixed" sheet
	// resizing to sit above it. That left a gap between the sheet's own
	// visible bottom and the top of the keyboard where the real page
	// underneath showed through, and could leave a focused field's own caret
	// rendering outside the sheet's now-mismatched clipped bounds — reported
	// directly against the Reblog sheet's own caption field. Called from
	// each sheet's own show() (so a freshly opened sheet is correct
	// immediately, even before any resize/scroll event fires) and from the
	// visualViewport listeners registered at boot (so an already-open sheet
	// tracks the keyboard opening/closing live).
	function syncSheetsToVisualViewport() {
		if (!window.visualViewport) {
			return;
		}
		const height = window.visualViewport.height + 'px';
		const top = window.visualViewport.offsetTop + 'px';
		document.querySelectorAll('.daymark-sheet').forEach((sheet) => {
			if (sheet.hidden) {
				return;
			}
			sheet.style.height = height;
			sheet.style.top = top;
		});
	}

	// --- Shared tag editor (AI Assist sheet and the composer's Tags) ---

	// Chips with a remove button, an "Add a tag" field, and autocomplete
	// from the site's existing tags. The markup and the behavior are shared
	// so the two places a tag can be edited never drift apart.
	function tagEditorMarkup(idPrefix, legend, hideLegend) {
		return `
			<fieldset class="daymark-tags">
				<legend class="daymark-tags__legend${hideLegend ? ' daymark-visually-hidden' : ''}">${esc(legend)}</legend>
				<ul class="daymark-tags__list" data-tag-list></ul>
				<div class="daymark-tags__addrow">
					<label class="daymark-visually-hidden" for="${idPrefix}-newtag">${esc(__('Add a tag', 'daymark'))}</label>
					<input type="text" id="${idPrefix}-newtag" class="daymark-input" data-tag-input placeholder="${esc(
						__('Add a tag', 'daymark')
					)}" autocomplete="off" role="combobox" aria-expanded="false" aria-controls="${idPrefix}-tag-suggest" />
					<button type="button" class="daymark-btn daymark-btn--secondary" data-tag-add>${esc(
						__('+ Add', 'daymark')
					)}</button>
				</div>
				<ul class="daymark-tags__suggest" id="${idPrefix}-tag-suggest" data-tag-suggest hidden></ul>
			</fieldset>`;
	}

	// Wires up markup from tagEditorMarkup(). getTags() returns the current
	// list; setTags() receives the new one after an add or a remove.
	// Returns render(), for redrawing after the list changes elsewhere
	// (a quiet AI suggestion landing).
	function bindTagEditor(container, { getTags, setTags, emptyText }) {
		const list = container.querySelector('[data-tag-list]');
		const input = container.querySelector('[data-tag-input]');
		const suggestList = container.querySelector('[data-tag-suggest]');

		const hideSuggestions = () => {
			suggestList.hidden = true;
			suggestList.innerHTML = '';
			input.setAttribute('aria-expanded', 'false');
		};

		const render = () => {
			const tags = getTags();
			list.innerHTML = tags.length
				? tags
						.map(
							(tag, index) => `
						<li class="daymark-tags__chip">
							<span>${esc(tag)}</span>
							<button type="button" class="daymark-tags__remove" data-tag-remove="${index}" aria-label="${esc(
								sprintf(
									/* translators: %s: tag name */
									__('Remove tag %s', 'daymark'),
									tag
								)
							)}">&times;</button>
						</li>`
						)
						.join('')
				: '<li class="daymark-note-card__meta">' + esc(emptyText) + '</li>';
			list.querySelectorAll('[data-tag-remove]').forEach((button) => {
				button.addEventListener('click', () => {
					const next = getTags().slice();
					next.splice(Number(button.getAttribute('data-tag-remove')), 1);
					setTags(next);
					render();
					input.focus();
				});
			});
		};

		const addTag = (value) => {
			const tag = value.trim();
			const tags = getTags();
			if (tag && !tags.includes(tag)) {
				setTags(tags.concat(tag));
				render();
			}
			input.value = '';
			input.focus();
			hideSuggestions();
		};

		const showSuggestions = (results) => {
			const tags = getTags();
			const options = results.filter((tag) => tag && !tags.includes(tag.name));
			if (!options.length) {
				hideSuggestions();
				return;
			}
			suggestList.innerHTML = options
				.map(
					(tag) =>
						`<li><button type="button" class="daymark-tags__suggestitem" data-tag-suggest-pick="${esc(
							tag.name
						)}">${esc(tag.name)}</button></li>`
				)
				.join('');
			suggestList.hidden = false;
			input.setAttribute('aria-expanded', 'true');
			suggestList.querySelectorAll('[data-tag-suggest-pick]').forEach((button) => {
				button.addEventListener('mousedown', (event) => {
					// mousedown (not click) fires before the input's blur handler.
					event.preventDefault();
					addTag(button.getAttribute('data-tag-suggest-pick'));
				});
			});
		};

		container.querySelector('[data-tag-add]').addEventListener('click', () => addTag(input.value));

		// Existing-tag autocomplete: fewer characters typed when the site
		// already has the tag, per the "minimal text entry" product
		// principle — tap a suggestion instead of typing the full name.
		const runTagSearch = debounce((query) => {
			if (!query) {
				hideSuggestions();
				return;
			}
			apiGet('tags?search=' + encodeURIComponent(query))
				.then((results) => showSuggestions(Array.isArray(results) ? results : []))
				.catch(() => hideSuggestions());
		}, 250);

		input.addEventListener('input', () => runTagSearch(input.value.trim()));
		input.addEventListener('keydown', (event) => {
			if (event.key === 'Escape') {
				hideSuggestions();
			} else if (event.key === 'Enter') {
				event.preventDefault();
				addTag(input.value);
			}
		});
		input.addEventListener('blur', () => {
			// Let a suggestion tap register before the list disappears.
			setTimeout(hideSuggestions, 150);
		});
		hideSuggestions();
		render();

		return { render };
	}

	// --- Overlay: AI Assist sheet ---

	const AIAssistSheet = {
		el: null,
		opener: null,
		tags: [],

		show(opener) {
			this.opener = opener || null;
			this.tags = state.tags.slice();
			this.tagEditor = null;
			if (!this.el) {
				this.el = document.createElement('div');
				this.el.className = 'daymark-sheet';
				document.body.appendChild(this.el);
			}
			this.el.hidden = false;
			syncSheetsToVisualViewport();
			this.el.innerHTML = `
			<button type="button" class="daymark-sheet__backdrop" data-sheet-dismiss aria-label="${esc(
				__('Dismiss AI Assist', 'daymark')
			)}"></button>
			<div class="daymark-sheet__panel" role="dialog" aria-modal="true" aria-labelledby="daymark-sheet-title">
				<h2 class="daymark-sheet__title" id="daymark-sheet-title" tabindex="-1">${esc(__('AI Assist', 'daymark'))}</h2>
				<div class="daymark-sheet__body" data-sheet-body aria-live="polite">
					<p class="daymark-loading"><span class="daymark-spinner" aria-hidden="true"></span> ${esc(
						__('Getting suggestions…', 'daymark')
					)}</p>
				</div>
			</div>`;

			this.el.querySelector('[data-sheet-dismiss]').addEventListener('click', () => this.hide());
			this.onKeydown = (event) => {
				if (event.key === 'Escape') {
					this.hide();
				}
			};
			document.addEventListener('keydown', this.onKeydown);
			this.el.querySelector('#daymark-sheet-title').focus();
			this.fetchSuggestions();
		},

		async fetchSuggestions() {
			const body = this.el.querySelector('[data-sheet-body]');
			try {
				// Note: files are not uploaded until publish, so no attachment
				// IDs exist yet; media_ids is empty at suggestion time.
				const suggestions = await apiPost('ai/suggestions', {
					text: state.caption,
					media_ids: [],
					primary_type: effectiveType(),
					transcript: state.transcript || '',
				});
				if (!this.el || this.el.hidden) {
					return;
				}
				this.tags = Array.isArray(suggestions.tags)
					? suggestions.tags.map((t) => String(t))
					: [];
				body.innerHTML = this.renderForm(suggestions);
				this.bindForm();
			} catch (err) {
				if (!this.el || this.el.hidden) {
					return;
				}
				body.innerHTML = `
					<p class="daymark-error" role="alert">${sprintf(
						/* translators: %s: error message */
						esc(__('Could not get suggestions. %s', 'daymark')),
						esc(err.message)
					)}</p>
					<div class="daymark-sheet__actions">
						<button type="button" class="daymark-btn daymark-btn--primary" data-sheet-retry>${esc(
							__('Retry', 'daymark')
						)}</button>
						<button type="button" class="daymark-btn daymark-btn--text" data-sheet-skip>${esc(
							__('Skip', 'daymark')
						)}</button>
					</div>`;
				body.querySelector('[data-sheet-retry]').addEventListener('click', () => {
					body.innerHTML =
						'<p class="daymark-loading"><span class="daymark-spinner" aria-hidden="true"></span> ' +
						esc(__('Getting suggestions…', 'daymark')) +
						'</p>';
					this.fetchSuggestions();
				});
				body.querySelector('[data-sheet-skip]').addEventListener('click', () => this.hide());
			}
		},

		renderForm(suggestions) {
			const notice = suggestions.is_mocked
				? '<p class="daymark-notice">' +
				  esc(
						__(
							'Using demo suggestions — connect an AI provider in WordPress settings for real suggestions.',
							'daymark'
						)
				  ) +
				  '</p>'
				: suggestions.provider_label
				? `<p class="daymark-notice">${sprintf(
						/* translators: %s: AI provider name */
						esc(__('Suggestions by %s.', 'daymark')),
						esc(suggestions.provider_label)
				  )}</p>`
				: '';
			return `
			${notice}
			<div class="daymark-field">
				<label class="daymark-field__label" for="daymark-ai-caption">${esc(
					__('Suggested caption', 'daymark')
				)}</label>
				<textarea id="daymark-ai-caption" class="daymark-textarea" rows="3">${esc(
					suggestions.caption || ''
				)}</textarea>
			</div>
			${tagEditorMarkup('daymark-ai', __('Suggested tags', 'daymark'), false)}
			<div class="daymark-sheet__actions">
				<button type="button" class="daymark-btn daymark-btn--primary" data-sheet-accept>${esc(
					__('Accept All', 'daymark')
				)}</button>
				<button type="button" class="daymark-btn daymark-btn--text" data-sheet-skip>${esc(
					__('Skip', 'daymark')
				)}</button>
			</div>`;
		},

		bindForm() {
			this.tagEditor = bindTagEditor(this.el.querySelector('.daymark-tags'), {
				getTags: () => this.tags,
				setTags: (tags) => {
					this.tags = tags;
				},
				emptyText: __('No tags suggested.', 'daymark'),
			});

			this.el.querySelector('[data-sheet-accept]').addEventListener('click', () => {
				state.caption = this.el.querySelector('#daymark-ai-caption').value;
				state.tags = this.tags.slice();
				// An explicit user action, same as titleEdited/altEdited: never
				// let a later quiet suggestion overwrite what was just accepted.
				state.tagsEdited = true;
				state.tagsAutoSuggested = false;
				state.aiAssistUsed = true;
				const captionField = document.getElementById('daymark-caption');
				if (captionField) {
					captionField.value = state.caption;
					fitCaptionField(captionField);
					refreshNoteLength();
				}
				// The composer's Tags section shows what was just accepted.
				PublishControls.refreshTags();
				this.hide();
				runAutosave();
			});

			this.el.querySelector('[data-sheet-skip]').addEventListener('click', () => this.hide());
		},

		renderTags() {
			if (this.tagEditor) {
				this.tagEditor.render();
			}
		},

		hide(restoreFocus = true) {
			if (!this.el || this.el.hidden) {
				return;
			}
			this.el.hidden = true;
			this.el.innerHTML = '';
			if (this.onKeydown) {
				document.removeEventListener('keydown', this.onKeydown);
				this.onKeydown = null;
			}
			if (restoreFocus && this.opener && this.opener.isConnected) {
				this.opener.focus();
			}
			this.opener = null;
		},
	};

	// "Follow a site" (admins only, config.canManageSubscriptions): paste an
	// address, pick one of the feeds the site offers, follow it. The same
	// discovery and subscribe logic as Settings -> Daymark, through
	// POST /subscriptions/discover and /subscriptions/follow. The second
	// step sends only the index of a feed the server found, never a URL,
	// plus the site discovery returned, so a lookup made elsewhere in the
	// meantime (another tab, the bookmarklet) can't change what it follows.
	// A follow link (Daymark_Follow_Link) opens it with `address` filled
	// in; nothing is looked up until the person taps Find feeds.
	const FollowSiteSheet = {
		el: null,
		opener: null,
		onFollowed: null,
		busy: false,
		siteUrl: '',

		show(opener, onFollowed, address) {
			this.opener = opener || null;
			this.onFollowed = onFollowed || null;
			this.siteUrl = '';
			if (!this.el) {
				this.el = document.createElement('div');
				this.el.className = 'daymark-sheet';
				document.body.appendChild(this.el);
			}
			this.el.hidden = false;
			syncSheetsToVisualViewport();
			this.renderAddressStep(address || '', Boolean(address));
			this.onKeydown = (event) => {
				if (event.key === 'Escape') {
					this.hide();
				}
			};
			document.addEventListener('keydown', this.onKeydown);
		},

		frame(body) {
			this.el.innerHTML = `
			<button type="button" class="daymark-sheet__backdrop" data-sheet-dismiss aria-label="${esc(
				__('Close Follow a site', 'daymark')
			)}"></button>
			<div class="daymark-sheet__panel" role="dialog" aria-modal="true" aria-labelledby="daymark-follow-title">
				<h2 class="daymark-sheet__title" id="daymark-follow-title" tabindex="-1">${esc(__('Follow a site', 'daymark'))}</h2>
				<div class="daymark-sheet__body">${body}</div>
			</div>`;
			this.el.querySelector('[data-sheet-dismiss]').addEventListener('click', () => this.hide());
		},

		renderAddressStep(value, focusFind) {
			this.frame(`
				<label class="daymark-field__label" for="daymark-follow-url">${esc(__('Site address', 'daymark'))}</label>
				<input type="url" id="daymark-follow-url" class="daymark-input" data-follow-url inputmode="url" autocomplete="url" placeholder="${esc(
					__('example.com', 'daymark')
				)}" value="${esc(value)}" />
				<p class="daymark-follow__hint">${esc(
					__('Daymark finds the site\'s feed, and its new posts show up in your Timeline.', 'daymark')
				)}</p>
				<p class="daymark-status" data-follow-status aria-live="polite"></p>
				<div class="daymark-sheet__actions">
					<button type="button" class="daymark-btn daymark-btn--primary" data-follow-find>${esc(__('Find feeds', 'daymark'))}</button>
				</div>`);
			const input = this.el.querySelector('[data-follow-url]');
			const findButton = this.el.querySelector('[data-follow-find]');
			const find = () => this.find(input.value.trim());
			findButton.addEventListener('click', find);
			input.addEventListener('keydown', (event) => {
				if (event.key === 'Enter') {
					event.preventDefault();
					find();
				}
			});
			// Opened from a follow link, the address is already there and the
			// next step is Find feeds; focusing the field would only bring up
			// the phone's keyboard.
			if (focusFind) {
				findButton.focus();
			} else {
				input.focus();
			}
		},

		async find(address) {
			const status = this.el.querySelector('[data-follow-status]');
			const button = this.el.querySelector('[data-follow-find]');
			if (!address) {
				status.textContent = __('Enter a site address.', 'daymark');
				return;
			}
			if (this.busy) {
				return;
			}
			this.busy = true;
			button.disabled = true;
			button.textContent = __('Looking for feeds…', 'daymark');
			status.textContent = '';
			try {
				const result = await apiPost('subscriptions/discover', { site_url: address });
				if (!this.el || this.el.hidden) {
					return;
				}
				this.renderFeedStep(address, result);
			} catch (err) {
				if (!this.el || this.el.hidden) {
					return;
				}
				status.textContent = (err && err.message) || __('Could not look up that site.', 'daymark');
				button.disabled = false;
				button.textContent = __('Find feeds', 'daymark');
			} finally {
				this.busy = false;
			}
		},

		renderFeedStep(address, result) {
			this.siteUrl = (result && result.site_url) || '';
			const candidates = Array.isArray(result.candidates) ? result.candidates : [];
			const open = candidates.filter((c) => !c.subscribed);
			if (!open.length) {
				this.renderAddressStep(address);
				this.el.querySelector('[data-follow-status]').textContent = __(
					'You already follow every feed this site offers.',
					'daymark'
				);
				return;
			}
			const recommended = open.some((c) => c.index === result.default_index);
			const defaultIndex = recommended ? result.default_index : open[0].index;
			// With more than one feed to choose from, name the one Daymark
			// would pick (the server's default_index), so the preselection
			// isn't a mystery.
			const showRecommended = recommended && candidates.length > 1;
			const options = candidates
				.map(
					(c) => `
				<label class="daymark-follow__option">
					<input type="radio" name="daymark-follow-feed" value="${esc(String(c.index))}"${
						c.index === defaultIndex ? ' checked' : ''
					}${c.subscribed ? ' disabled' : ''} />
					<span class="daymark-follow__optiontext">
						<span class="daymark-follow__name"><strong>${esc(c.label || __('Feed', 'daymark'))}</strong>${
							showRecommended && c.index === result.default_index
								? ` <span class="daymark-follow__recommended">${esc(__('(recommended)', 'daymark'))}</span>`
								: ''
						}${c.subscribed ? ` <em>${esc(__('(already following)', 'daymark'))}</em>` : ''}</span>
						<span class="daymark-follow__url">${esc(c.url)}</span>
					</span>
				</label>`
				)
				.join('');
			this.frame(`
				<fieldset class="daymark-follow__feeds">
					<legend class="daymark-field__label">${esc(
						candidates.length > 1 ? __('Choose a feed', 'daymark') : __('Feed', 'daymark')
					)}</legend>
					${options}
				</fieldset>
				<label class="daymark-field__label" for="daymark-follow-name">${esc(__('Name', 'daymark'))}</label>
				<input type="text" id="daymark-follow-name" class="daymark-input" data-follow-name value="${esc(
					result.site_title || ''
				)}" placeholder="${esc(result.site_url || address)}" />
				<p class="daymark-status" data-follow-status aria-live="polite"></p>
				<div class="daymark-sheet__actions">
					<button type="button" class="daymark-btn daymark-btn--primary" data-follow-submit>${esc(__('Follow', 'daymark'))}</button>
					<button type="button" class="daymark-btn daymark-btn--text" data-follow-back>${esc(__('Back', 'daymark'))}</button>
				</div>`);
			this.el.querySelector('[data-follow-back]').addEventListener('click', () => this.renderAddressStep(address));
			this.el.querySelector('[data-follow-submit]').addEventListener('click', () => this.follow());
			this.el.querySelector('#daymark-follow-title').focus();
		},

		async follow() {
			const picked = this.el.querySelector('input[name="daymark-follow-feed"]:checked');
			const status = this.el.querySelector('[data-follow-status]');
			const button = this.el.querySelector('[data-follow-submit]');
			if (!picked) {
				status.textContent = __('Choose a feed to follow.', 'daymark');
				return;
			}
			if (this.busy) {
				return;
			}
			this.busy = true;
			button.disabled = true;
			button.textContent = __('Following…', 'daymark');
			status.textContent = '';
			try {
				const subscription = await apiPost('subscriptions/follow', {
					index: Number(picked.value),
					site_title: this.el.querySelector('[data-follow-name]').value.trim(),
					site_url: this.siteUrl || undefined,
				});
				const handler = this.onFollowed;
				const name = (subscription && (subscription.site_title || subscription.site_url)) || '';
				this.hide();
				announce(
					sprintf(
						/* translators: %s: site name */
						__('Following %s. New posts will show up in your Timeline.', 'daymark'),
						name
					)
				);
				// The next Home visit loads fresh, so the new posts appear.
				discardFeedSnapshot();
				if (handler) {
					handler(subscription);
				}
			} catch (err) {
				status.textContent = (err && err.message) || __('Could not follow that site.', 'daymark');
				button.disabled = false;
				button.textContent = __('Follow', 'daymark');
			} finally {
				this.busy = false;
			}
		},

		hide() {
			if (!this.el || this.el.hidden) {
				return;
			}
			this.el.hidden = true;
			this.el.innerHTML = '';
			this.busy = false;
			if (this.onKeydown) {
				document.removeEventListener('keydown', this.onKeydown);
				this.onKeydown = null;
			}
			if (this.opener && this.opener.isConnected) {
				this.opener.focus();
			}
			this.opener = null;
			this.onFollowed = null;
		},
	};

	// A small, generic "type some text" overlay — the same
	// .daymark-sheet/backdrop/Escape-key/focus-management shell
	// AIAssistSheet already established, the one existing "small overlay"
	// convention in this codebase, reused rather than a second one invented
	// for this narrower need (issue #317: the Comment toggle's required
	// comment text, and Reblog's own optional comment prompt). Callers pass
	// onSubmit (required) and, only when a "type nothing, just do the
	// default thing" path makes sense (Reblog — Skip publishes just the
	// reblogged post's own link, with no added comment; Comment has no such
	// default, so it gets no Skip button at all), onSkip too.
	const TextPromptSheet = {
		el: null,
		opener: null,
		onSubmit: null,
		onSkip: null,

		show({ title, placeholder, submitLabel, skipLabel, opener, onSubmit, onSkip }) {
			this.opener = opener || null;
			this.onSubmit = onSubmit || null;
			this.onSkip = onSkip || null;
			if (!this.el) {
				this.el = document.createElement('div');
				this.el.className = 'daymark-sheet';
				document.body.appendChild(this.el);
			}
			this.el.hidden = false;
			syncSheetsToVisualViewport();
			this.el.innerHTML = `
			<button type="button" class="daymark-sheet__backdrop" data-sheet-dismiss aria-label="${esc(
				sprintf(
					/* translators: %s: the sheet's own title, e.g. "Comment" */
					__('Dismiss %s', 'daymark'),
					title
				)
			)}"></button>
			<div class="daymark-sheet__panel" role="dialog" aria-modal="true" aria-labelledby="daymark-textprompt-title">
				<h2 class="daymark-sheet__title" id="daymark-textprompt-title" tabindex="-1">${esc(title)}</h2>
				<div class="daymark-sheet__body">
					<textarea class="daymark-textarea" data-textprompt-input placeholder="${esc(
						placeholder
					)}" rows="4"></textarea>
					<div class="daymark-sheet__actions">
						<button type="button" class="daymark-btn daymark-btn--primary" data-textprompt-submit>${esc(
							submitLabel
						)}</button>
						${
							skipLabel
								? `<button type="button" class="daymark-btn daymark-btn--text" data-textprompt-skip>${esc(
										skipLabel
								  )}</button>`
								: ''
						}
					</div>
				</div>
			</div>`;

			this.el.querySelector('[data-sheet-dismiss]').addEventListener('click', () => this.hide());
			this.el.querySelector('[data-textprompt-submit]').addEventListener('click', () => {
				const text = this.el.querySelector('[data-textprompt-input]').value.trim();
				const handler = this.onSubmit;
				this.hide();
				if (handler) {
					handler(text);
				}
			});
			const skip = this.el.querySelector('[data-textprompt-skip]');
			if (skip) {
				skip.addEventListener('click', () => {
					const handler = this.onSkip;
					this.hide();
					if (handler) {
						handler();
					}
				});
			}
			this.onKeydown = (event) => {
				if (event.key === 'Escape') {
					this.hide();
				}
			};
			document.addEventListener('keydown', this.onKeydown);
			this.el.querySelector('[data-textprompt-input]').focus();
		},

		hide() {
			if (!this.el || this.el.hidden) {
				return;
			}
			this.el.hidden = true;
			this.el.innerHTML = '';
			if (this.onKeydown) {
				document.removeEventListener('keydown', this.onKeydown);
				this.onKeydown = null;
			}
			if (this.opener && this.opener.isConnected) {
				this.opener.focus();
			}
			this.opener = null;
			this.onSubmit = null;
			this.onSkip = null;
		},
	};

	// A comment couldn't be delivered on the author's behalf at all — either
	// the destination site's own REST API declines anonymous comments
	// (daymark_comment_requires_login), or nothing deliverable was
	// discoverable there in the first place (daymark_comment_undeliverable).
	// Rather than leave the author stuck, this offers a real link straight to
	// the origin post's own comment form (issue #351 follow-up) — a genuine
	// top-level browser navigation, deliberately not an embedded iframe: most
	// WordPress sites (this one very much included, per the report that
	// prompted this) send X-Frame-Options/CSP frame-ancestors headers that
	// block being framed at all, so an iframe would just show a blank frame
	// or the browser's own refused-to-connect page instead of the real form.
	// A plain <a target="_blank"> also sidesteps a real technical constraint
	// a JS `window.open()` call here wouldn't: browsers only honor
	// script-triggered new-tab opens made synchronously inside a user
	// gesture, and this fires from an async fetch's catch handler (well
	// after the click that started it) — a real anchor's own native
	// navigation has no such restriction, whichever way this sheet's own
	// action is actually clicked.
	// WordPress core's comment_form() template tag wraps the actual comment
	// form in <div id="respond"> — the near-universal anchor id across
	// themes (including Jetpack Comments, which replaces the form's own
	// markup but keeps this wrapper) — so this is a reasonable best-effort
	// jump-to-comment-section target with no extra fetch needed. A
	// permalink that already carries its own fragment (unusual, but
	// possible) is left alone rather than overwritten. Shared by
	// CommentUndeliverableSheet's own post-send-failure path and
	// toggleComment()'s pre-check redirect (the server already returns a
	// ready-made URL for that path — see resolveCommentTarget() — but a
	// stale cached one from before a permalink somehow changed falls back
	// to this the same way).
	function commentAnchorUrl(permalink) {
		return permalink + (-1 === permalink.indexOf('#') ? '#respond' : '');
	}

	const CommentUndeliverableSheet = {
		el: null,
		opener: null,

		show({ title, message, url, opener }) {
			this.opener = opener || null;
			if (!this.el) {
				this.el = document.createElement('div');
				this.el.className = 'daymark-sheet';
				document.body.appendChild(this.el);
			}
			this.el.hidden = false;
			syncSheetsToVisualViewport();
			this.el.innerHTML = `
			<button type="button" class="daymark-sheet__backdrop" data-sheet-dismiss aria-label="${esc(
				__('Dismiss', 'daymark')
			)}"></button>
			<div class="daymark-sheet__panel" role="dialog" aria-modal="true" aria-labelledby="daymark-commentfail-title">
				<h2 class="daymark-sheet__title" id="daymark-commentfail-title" tabindex="-1">${esc(title)}</h2>
				<div class="daymark-sheet__body">
					<p>${esc(message)}</p>
					<div class="daymark-sheet__actions">
						<a class="daymark-btn daymark-btn--primary" href="${esc(
							url
						)}" target="_blank" rel="noopener noreferrer" data-sheet-dismiss>${esc(
				__('Open post to comment', 'daymark')
			)}</a>
						<button type="button" class="daymark-btn daymark-btn--text" data-sheet-dismiss>${esc(
							__('Close', 'daymark')
						)}</button>
					</div>
				</div>
			</div>`;

			this.el.querySelectorAll('[data-sheet-dismiss]').forEach((el) => el.addEventListener('click', () => this.hide()));
			this.onKeydown = (event) => {
				if ('Escape' === event.key) {
					this.hide();
				}
			};
			document.addEventListener('keydown', this.onKeydown);
			this.el.querySelector('.daymark-sheet__title').focus();
		},

		hide() {
			if (!this.el || this.el.hidden) {
				return;
			}
			this.el.hidden = true;
			this.el.innerHTML = '';
			if (this.onKeydown) {
				document.removeEventListener('keydown', this.onKeydown);
				this.onKeydown = null;
			}
			if (this.opener && this.opener.isConnected) {
				this.opener.focus();
			}
			this.opener = null;
		},
	};

	// First-time explainer overlays for the shared interaction row's six
	// icons (Like/Comment/Reblog/Bookmark/"Open original"/Share) — plain,
	// elementary-school-level copy, one short overlay the first time each
	// icon is actually used, never again after that — on any device the
	// user signs in on (issue #322). The server's per-user record
	// (Daymark_Interaction_Hints, read at boot as config.interactionHintsSeen)
	// is the source of truth; see the storage helpers below for the
	// device-side copy that covers offline taps.
	//
	// Two shapes, per issue #357. Like/Bookmark/"Open original"/Share act
	// instantly with no further UI step, so their hint is shown *after* the
	// action already happened (matching this app's Optimistic publishing
	// philosophy: nothing here ever gates or delays a tap) via
	// maybeShowInteractionHint(), called only on a successful outcome,
	// never from a catch block. Comment/Reblog instead open a
	// TextPromptSheet to compose something first — for those, a hint shown
	// only after the reader has already typed and sent a comment/reblog is
	// too late to introduce anything, so they use
	// maybeShowInteractionHintThen() to show the hint (skipped once already
	// seen) *before* that compose step, proceeding into it once dismissed.
	// Device-wide key used before issue #322 (no user in it).
	const LEGACY_INTERACTION_HINT_STORAGE_PREFIX = 'daymark-hint-seen-';

	const INTERACTION_HINTS = {
		like: {
			glyph: HEART_GLYPH,
			title: __('Like', 'daymark'),
			body: __(
				'Tap the heart to say you enjoyed this post. Daymark lets the site it came from know, when that site accepts likes.',
				'daymark'
			),
		},
		comment: {
			glyph: COMMENT_GLYPH,
			title: __('Comment', 'daymark'),
			body: __(
				'Tap here to reply. When the site it came from accepts replies from Daymark, your comment goes straight there. Otherwise Daymark opens the post so you can comment on the site itself.',
				'daymark'
			),
		},
		repost: {
			glyph: REPOST_GLYPH,
			title: __('Reblog', 'daymark'),
			body: __(
				'Tap here to share this post on your own site, with a line about why you think it\'s worth reading.',
				'daymark'
			),
		},
		bookmark: {
			glyph: BOOKMARK_GLYPH,
			title: __('Bookmark', 'daymark'),
			body: __(
				'Tap the ribbon to save this post for later. Bookmarked posts are there even without internet.',
				'daymark'
			),
		},
		external: {
			glyph: EXTERNAL_LINK_GLYPH,
			title: __('Open original', 'daymark'),
			body: __('Tap here to open this post on the website where it was first published.', 'daymark'),
		},
		share: {
			glyph: SHARE_GLYPH,
			title: __('Share', 'daymark'),
			body: __('Tap here to send this post to someone else, or copy its link.', 'daymark'),
		},
		// Shown the first time + is tapped, before the type bubbles open.
		launcher: {
			glyph: PLUS_GLYPH,
			title: __('New Mark', 'daymark'),
			body: __(
				'Pick what you are making: a photo, a video, audio, a note, or a Check In. Daymark saves as you go, so you can stop and finish later.',
				'daymark'
			),
		},
		// Shown the first time the Check In composer opens, before the
		// browser asks for location, so the request isn't a surprise.
		checkin: {
			glyph: TYPE_ICONS.checkin,
			title: __('Check In', 'daymark'),
			body:
				config.capture && config.capture.location === false
					? __(
							'Say where you are. Search for a place or type its name. A photo is optional.',
							'daymark'
					  )
					: __(
							'Say where you are. Your browser asks to share your location, so Daymark can suggest the place. Only Check Ins use your location. You can also search for a place or type its name, and a photo is optional.',
							'daymark'
					  ),
		},
		// Shown the first time sound is recorded in the app, before the
		// browser asks for the microphone.
		microphone: {
			glyph: MIC_GLYPH,
			title: __('Record Audio', 'daymark'),
			body: __(
				'Record sound right here. Your browser asks to use your microphone first. You can listen to the recording before you add it to your Mark.',
				'daymark'
			),
		},
	};

	// Seen state lives in two places. The server's per-user record arrives
	// at boot in config.interactionHintsSeen and is what a second device
	// reads. A per-user localStorage copy covers a hint seen while the
	// save can't reach the server (offline, the cold-offline shell with no
	// nonce, a failed request): it still counts as seen here, and
	// syncInteractionHints() sends it on the next boot or `online` event.
	// localStorage can throw (private browsing, storage disabled); every
	// access is wrapped so that never stops the real action a hint follows.
	const seenInteractionHints = new Set(
		Array.isArray(config.interactionHintsSeen) ? config.interactionHintsSeen.map(String) : []
	);

	// Scoped to the signed-in user, so on a shared browser one person's
	// unsynced hints are never sent to another person's account. '' when
	// there's no user to scope to.
	function interactionHintStorageKey(key) {
		const userId = config.currentUser ? Number(config.currentUser.id) : 0;
		return userId ? 'daymark-hint-seen-u' + userId + '-' + key : '';
	}

	function storedInteractionHint(key) {
		const storageKey = interactionHintStorageKey(key);
		if (!storageKey) {
			return false;
		}
		try {
			return !!window.localStorage.getItem(storageKey);
		} catch (err) {
			return false;
		}
	}

	function storeInteractionHint(key) {
		const storageKey = interactionHintStorageKey(key);
		if (!storageKey) {
			return;
		}
		try {
			window.localStorage.setItem(storageKey, '1');
		} catch (err) {
			// The in-memory set still covers this session.
		}
	}

	function hasSeenInteractionHint(key) {
		return seenInteractionHints.has(key) || storedInteractionHint(key);
	}

	// Best effort. On failure the localStorage copy stays, and
	// syncInteractionHints() retries it later.
	function saveInteractionHintSeen(key) {
		if (!config.nonce) {
			return Promise.resolve();
		}
		return apiPost('interaction-hints/' + encodeURIComponent(key) + '/seen', {})
			.then((data) => {
				if (data && Array.isArray(data.seen)) {
					data.seen.forEach((seenKey) => seenInteractionHints.add(String(seenKey)));
				}
			})
			.catch(() => {});
	}

	function markInteractionHintSeen(key) {
		seenInteractionHints.add(key);
		storeInteractionHint(key);
		saveInteractionHintSeen(key);
	}

	// Runs at boot and on `online`. First moves any pre-#322 device-wide
	// key onto the current user (the first person to sign in after the
	// update gets it, the same rule claimLegacyOfflineDB() follows), then
	// sends the server any hint this device has seen that it doesn't
	// know about yet.
	function syncInteractionHints() {
		if (!interactionHintStorageKey('like')) {
			return;
		}
		Object.keys(INTERACTION_HINTS).forEach((key) => {
			try {
				if (window.localStorage.getItem(LEGACY_INTERACTION_HINT_STORAGE_PREFIX + key)) {
					storeInteractionHint(key);
					window.localStorage.removeItem(LEGACY_INTERACTION_HINT_STORAGE_PREFIX + key);
				}
			} catch (err) {
				// Storage unavailable: nothing stored to claim or send.
			}
			if (!seenInteractionHints.has(key) && storedInteractionHint(key)) {
				saveInteractionHintSeen(key);
			}
		});
	}

	// Called after a successful Like/Bookmark/"Open original"/Share action.
	// A no-op every time after the first for a given `key`.
	function maybeShowInteractionHint(key, opener) {
		if (hasSeenInteractionHint(key)) {
			return;
		}
		markInteractionHintSeen(key);
		InteractionHintSheet.show(key, opener);
	}

	// Comment/Reblog's own variant (issue #357): both open a further compose
	// step (TextPromptSheet) rather than acting instantly, so their hint has
	// to run *before* that step to actually introduce it — `callback` is
	// exactly the "now open TextPromptSheet" continuation, invoked
	// immediately when the hint's already been seen, or once the reader
	// dismisses it (by any means — "Got it", the backdrop, or Escape; there's
	// nothing here to cancel, only something to acknowledge) the first time.
	function maybeShowInteractionHintThen(key, opener, callback) {
		if (hasSeenInteractionHint(key)) {
			callback();
			return;
		}
		markInteractionHintSeen(key);
		InteractionHintSheet.show(key, opener, callback);
	}

	// The overlay itself — the same `.daymark-sheet` backdrop+bottom-panel
	// shell AIAssistSheet/TextPromptSheet already establish (one shared
	// mechanism for "a small overlay"), styled via a `--hint` panel modifier
	// as a centered icon/title/body with a single "Got it" button, matching
	// the reference (the Jetpack app's own first-bookmark explainer) in
	// substance if not exact layout. Always a fresh, disposable element
	// (unlike TextPromptSheet's reused one) since it never needs to hold
	// input state between shows. `onDismiss` (issue #357) is the optional
	// "proceed to the real interaction now" continuation
	// maybeShowInteractionHintThen() passes for Comment/Reblog; every other
	// caller omits it, since their hint has nothing waiting behind it.
	const InteractionHintSheet = {
		el: null,
		opener: null,
		onDismiss: null,

		// `key` is an INTERACTION_HINTS key, or a { glyph, title, body }
		// object for a one-off explainer that isn't tracked as seen (the
		// iPhone install instructions). `body` is one paragraph, or a list
		// of them.
		show(key, opener, onDismiss) {
			const hint = typeof key === 'string' ? INTERACTION_HINTS[key] : key;
			if (!hint) {
				if (onDismiss) {
					onDismiss();
				}
				return;
			}
			this.opener = opener || null;
			this.onDismiss = onDismiss || null;
			if (!this.el) {
				this.el = document.createElement('div');
				this.el.className = 'daymark-sheet';
				document.body.appendChild(this.el);
			}
			this.el.hidden = false;
			syncSheetsToVisualViewport();
			this.el.innerHTML = `
			<button type="button" class="daymark-sheet__backdrop" data-sheet-dismiss aria-label="${esc(
				__('Dismiss', 'daymark')
			)}"></button>
			<div class="daymark-sheet__panel daymark-sheet__panel--hint" role="dialog" aria-modal="true" aria-labelledby="daymark-hint-title">
				<div class="daymark-hint-icon" aria-hidden="true"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${
					hint.glyph
				}</svg></div>
				<h2 class="daymark-sheet__title daymark-hint-title" id="daymark-hint-title" tabindex="-1">${esc(
					hint.title
				)}</h2>
				${[]
					.concat(hint.body)
					.map((paragraph) => `<p class="daymark-hint-body">${esc(paragraph)}</p>`)
					.join('')}
				<div class="daymark-sheet__actions">
					<button type="button" class="daymark-btn daymark-btn--primary" data-hint-dismiss>${esc(
						__('Got it', 'daymark')
					)}</button>
				</div>
			</div>`;

			this.el.querySelector('[data-sheet-dismiss]').addEventListener('click', () => this.hide());
			this.el.querySelector('[data-hint-dismiss]').addEventListener('click', () => this.hide());
			this.onKeydown = (event) => {
				if (event.key === 'Escape') {
					this.hide();
				}
			};
			document.addEventListener('keydown', this.onKeydown);
			this.el.querySelector('.daymark-hint-title').focus();
		},

		hide() {
			if (!this.el || this.el.hidden) {
				return;
			}
			this.el.hidden = true;
			this.el.innerHTML = '';
			if (this.onKeydown) {
				document.removeEventListener('keydown', this.onKeydown);
				this.onKeydown = null;
			}
			if (this.opener && this.opener.isConnected) {
				this.opener.focus();
			}
			this.opener = null;
			const onDismiss = this.onDismiss;
			this.onDismiss = null;
			if (onDismiss) {
				onDismiss();
			}
		},
	};

	// --- Timeline card kinds: shared type-icon rail + per-kind bodies ---
	//
	// Home's Timeline is the merged feed (GET
	// /daymark/v1/timeline): a Mark item and a subscription-post item each
	// render their own card shape, but both resolve to one shared set of
	// content "kinds" here — a Mark's own `type`
	// (note/image/gallery/video/audio/mixed) and a subscription post's
	// `post_format` are already the same vocabulary in spirit
	// (Daymark_Subscription_Source_Feed::normalize() maps a subscribed
	// feed's content onto exactly this set, not raw WordPress post
	// formats) — so one icon set, one media-slot renderer, and one meta-line
	// renderer serve every Timeline item regardless of source, while each
	// kind still gets its own visual weight (image/video/gallery/mixed get
	// a media-dominant banner, audio a compact artwork row, note pure
	// typography, and a subscription post's 'standard' format further
	// splits into 'article'/'link' below). 'article' and 'link' only ever
	// apply to a subscription post — a Mark is never "an article."

	// Icons for the rail's type-indicator column and a media-dominant
	// card's placeholder panel (see renderCardMedia()). Reuses TYPE_ICONS'
	// own image/video/audio/note glyphs so the same shape means the same
	// thing everywhere in the app; the other four kinds have no
	// composer-launcher equivalent, so they're defined here instead of
	// extending TYPE_ICONS itself.
	const CARD_KIND_ICONS = Object.assign({}, TYPE_ICONS, {
		gallery:
			'<rect x="7" y="7" width="14" height="14" rx="2"></rect><path d="M3 15V5a2 2 0 0 1 2-2h10"></path>',
		mixed:
			'<rect x="3" y="3" width="7" height="7"></rect><rect x="14" y="3" width="7" height="7"></rect><rect x="14" y="14" width="7" height="7"></rect><rect x="3" y="14" width="7" height="7"></rect>',
		article:
			'<line x1="17" y1="10" x2="3" y2="10"></line><line x1="21" y1="6" x2="3" y2="6"></line><line x1="17" y1="14" x2="3" y2="14"></line><line x1="21" y1="18" x2="3" y2="18"></line>',
		link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path>',
		// A followed site's quote-format post (issue #168).
		quote: '<path d="M3 21c3 0 7-1 7-8V5c0-1.25-.76-2-2-2H4c-1.25 0-2 .75-2 1.97V11c0 1.25.75 2 2 2 1 0 1 0 1 1v1c0 1-1 2-2 2s-1 0-1 1v2c0 1 0 1 1 1z"></path><path d="M15 21c3 0 7-1 7-8V5c0-1.25-.76-2-2-2h-4c-1.25 0-2 .75-2 1.97V11c0 1.25.75 2 2 2h.75c0 2.25.25 4-2.75 4v3c0 1 0 1 1 1z"></path>',
	});

	// Display labels for the same kind vocabulary — TYPE_LABELS covers a
	// Mark's own 6, this adds the 2 a Mark never has.
	const CARD_KIND_LABELS = Object.assign({}, TYPE_LABELS, {
		article: __('Article', 'daymark'),
		link: __('Link', 'daymark'),
		quote: __('Quote', 'daymark'),
	});

	// What a followed post does to another post (issue #168), as an icon
	// for its card's context line. Like is in here even though the
	// Timeline leaves a followed site's likes out, so one that does show
	// (opened from elsewhere) still reads correctly.
	const INTERACTION_ICONS = {
		reply: '<polyline points="9 14 4 9 9 4"></polyline><path d="M20 20v-7a4 4 0 0 0-4-4H4"></path>',
		repost: REPOST_GLYPH,
		like: HEART_GLYPH,
		bookmark: BOOKMARK_GLYPH,
		rsvp: '<rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect><line x1="16" y1="2" x2="16" y2="6"></line><line x1="8" y1="2" x2="8" y2="6"></line><line x1="3" y1="10" x2="21" y2="10"></line>',
	};

	// The sentence a followed post's interaction reads as, shared by its
	// card's context line and the post view's context block, so the two
	// can't disagree. Names the target's site when its URL has one. ''
	// for a post with no interaction.
	function interactionLabel(interaction) {
		const type = interaction && interaction.type;
		if (!type || !INTERACTION_ICONS[type]) {
			return '';
		}
		const host = interaction.url ? urlHostLabel(interaction.url) : '';
		// [with a site name, without one] for each type, and each RSVP answer.
		const labels = {
			reply: [
				/* translators: %s: site name, e.g. example.com */
				__('In reply to a post on %s', 'daymark'),
				__('In reply to a post', 'daymark'),
			],
			repost: [
				/* translators: %s: the original post's author and/or site, e.g. "Jane Doe, example.com". */
				__('Reblogged from %s', 'daymark'),
				__('Reblogged a post', 'daymark'),
			],
			like: [
				/* translators: %s: site name, e.g. example.com */
				__('Liked a post on %s', 'daymark'),
				__('Liked a post', 'daymark'),
			],
			bookmark: [
				/* translators: %s: site name, e.g. example.com */
				__('Bookmarked a page on %s', 'daymark'),
				__('Bookmarked a page', 'daymark'),
			],
			rsvp: [
				/* translators: %s: site name, e.g. example.com */
				__('RSVP to an event on %s', 'daymark'),
				__('RSVP to an event', 'daymark'),
			],
			rsvp_yes: [
				/* translators: %s: site name, e.g. example.com */
				__('Going to an event on %s', 'daymark'),
				__('Going to an event', 'daymark'),
			],
			rsvp_no: [
				/* translators: %s: site name, e.g. example.com */
				__('Not going to an event on %s', 'daymark'),
				__('Not going to an event', 'daymark'),
			],
			rsvp_maybe: [
				/* translators: %s: site name, e.g. example.com */
				__('Maybe going to an event on %s', 'daymark'),
				__('Maybe going to an event', 'daymark'),
			],
			rsvp_interested: [
				/* translators: %s: site name, e.g. example.com */
				__('Interested in an event on %s', 'daymark'),
				__('Interested in an event', 'daymark'),
			],
		};
		const pair = ('rsvp' === type && labels['rsvp_' + interaction.rsvp]) || labels[type];
		return host ? sprintf(pair[0], host) : pair[1];
	}

	// A followed post's context line (issue #168): one plain line with an
	// icon above the title, e.g. "Reblogged from example.com". Plain spans,
	// since the whole card is a button; the post view links and previews
	// the target instead.
	function renderInteractionContext(item) {
		const label = interactionLabel(item.interaction);
		if (!label) {
			return '';
		}
		return `<span class="daymark-recent__context"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${
			INTERACTION_ICONS[item.interaction.type]
		}</svg><span>${esc(label)}</span></span>`;
	}

	// Kinds that get the media-dominant layout — a full-width band above
	// the caption, not a small thumb beside it — the ones a real
	// photo/poster frame is the point of. Audio gets its own compact
	// artwork-beside-text treatment instead (see MEDIA_DOMINANT_KINDS'
	// absence of 'audio'): Path's own audio moments show a small square,
	// not a banner, and a podcast episode's cover art is square by
	// convention anyway.
	const MEDIA_DOMINANT_KINDS = ['image', 'gallery', 'video', 'mixed'];

	// Kinds a small rich-media badge overlays on their own artwork (see
	// cardKindBadge()) — 'image' doesn't need one (the photo itself already
	// says "image"), and neither does a kind with no media slot at all
	// (note/link).
	// 'video' isn't included: its own dedicated centered play button (see
	// renderCardMedia()'s playButton) already says "tap to play" more
	// directly than a small corner badge duplicating the rail's own
	// video-camera icon would.
	const BADGED_KINDS = ['audio', 'gallery', 'mixed'];

	// Audio's own badge is a play triangle rather than a second music-note
	// icon (the rail's own type icon already identifies "audio" from a
	// distance) — this is the compact "tap to listen" affordance the brief
	// asks a podcast/audio card's artwork to carry.
	const AUDIO_BADGE_ICON =
		'<polygon points="6 4 20 12 6 20 6 4"></polygon>';

	// A subscription post's 'standard' format (no richer signal from the
	// feed itself) splits into 'article' or 'link' by a word-count
	// heuristic: the excerpt server-side is always a fixed
	// wp_trim_words(..., 40) regardless of the source post's real length
	// (see Daymark_Subscription_Source_Feed::normalize()) — there's no
	// length-preserving signal yet to tell "this genuinely was short" apart
	// from "this got truncated," so a short excerpt with no image is
	// treated as link-like; anything longer, or carrying an image, reads as
	// an article. A deliberate approximation until the feed source captures
	// real content length — see this change's summary for the follow-up
	// this implies.
	const CARD_KIND_LINK_WORD_THRESHOLD = 20;

	// WordPress post formats an ordinary post on this site shows as a Note.
	const NOTE_POST_FORMATS = ['aside', 'status', 'chat'];

	// A card's title. A post with no title uses its text instead (the
	// excerpt, which the server builds from the post's first words when the
	// post has none), so an untitled note shows what it says rather than
	// "Untitled". The fallback is used only when there's no text either.
	function cardTitle(item, fallback) {
		return item.title || toPlainText(item.excerpt || '').trim() || fallback;
	}

	// What a Mark's card says: its title, then its caption when the caption
	// says more than the title does. A title the site made from the
	// caption's first words because none was typed (title_from_caption, see
	// prepare_mark_summary()) would only repeat the caption under it, so
	// that card shows the caption once instead, as the post's own text, the
	// way social apps show a post (publishing audit R10).
	function markCardText(item) {
		const excerpt = toPlainText(item.excerpt || '').trim();
		if (item.title_from_caption && excerpt) {
			return { title: excerpt, excerpt: '', caption: true };
		}
		const title = cardTitle(item, __('Untitled Mark', 'daymark'));
		return { title, excerpt: excerpt !== title ? excerpt : '', caption: false };
	}

	function resolveCardKind(item) {
		if ('subscription_post' !== item.item_type) {
			if (item.type) {
				return item.type;
			}
			// GET /timeline's Marks side isn't gated on _daymark_is_mark
			// (see get_timeline()'s own docblock, class-rest-controller.php)
			// — an ordinary post published straight through the block
			// editor shows up here too, with no _daymark_primary_type meta
			// at all to report as `type`. Its own real WordPress post
			// format is the strongest signal when it says something
			// richer than "Standard": Image/Gallery/Video mean the
			// featured image really is the point, so those get the same
			// media-dominant treatment a real Image/Gallery/Video Mark
			// does — the same distinction a subscription post's own
			// post_format already draws just below. A Standard post (or
			// any format this app doesn't otherwise recognize) reads as
			// an article instead — a smaller thumbnail beside the title
			// and excerpt, not a full-bleed banner, since a Standard
			// post's featured image is decoration, not the point, the
			// way an actual Image Mark's photo is.
			if (item.post_format && MEDIA_DOMINANT_KINDS.includes(item.post_format)) {
				return item.post_format;
			}
			// Aside, Status, and Chat posts are short text, so they read as
			// a Note, the same mapping a followed WordPress site's posts get
			// (Daymark_Subscription_Content_Sniffer::wordpress_format()).
			if (NOTE_POST_FORMATS.includes(item.post_format)) {
				return 'note';
			}
			// A post with no title and no image is short text too: a Note.
			// Its card shows the post's text as the title (cardTitle()).
			if (!item.thumbnail && !(item.title || '').trim()) {
				return 'note';
			}
			const plainExcerpt = toPlainText(item.excerpt || '').trim();
			if (plainExcerpt) {
				return 'article';
			}
			return item.thumbnail ? 'image' : 'note';
		}
		if (item.post_format && 'standard' !== item.post_format) {
			return item.post_format;
		}
		const words = toPlainText(item.excerpt || '')
			.trim()
			.split(/\s+/)
			.filter(Boolean).length;
		return !item.featured_image_url && words > 0 && words < CARD_KIND_LINK_WORD_THRESHOLD
			? 'link'
			: 'article';
	}

	// The Featured Content kinds that carry media of their own and so replace a
	// card's media slot (see mediaKindForItem()).
	const FEATURED_MEDIA_KINDS = ['audio', 'video', 'gallery'];

	// The card-media kind to actually render, once a Mark's own Featured
	// Content (issue #401) and — for a Check In specifically (issue #424) —
	// its own optional attached photo/video are taken into account.
	// `resolveCardKind()` above answers "what kind of Mark is this" — the
	// rail icon's own question, unaffected by either — but the media slot's
	// job is showing whatever real media the Mark actually carries.
	// Featured Content already replaces a post's Featured Image there by
	// default (`maybe_replace_post_thumbnail_html()`, class-
	// featured-content.php) regardless of the Mark's own primary type — a
	// Note/Checkin Mark that sets a video/audio Featured Content is exactly
	// the case this exists for. Checked first: a deliberately, explicitly
	// chosen Featured Content value should still win over an incidentally
	// attached photo, matching how Featured Content already overrides a
	// post's ordinary Featured Image everywhere else. Failing that, a
	// Checkin Mark's own `media_kind` (prepare_mark_summary(),
	// class-rest-controller.php — set only when the Mark actually carries
	// attached media) resolves to whatever real kind that media is
	// (image/gallery/video/mixed), so "see it's me at the Leaning Tower of
	// Pisa!" renders as a real photo, not an empty checkin card. A gallery
	// Featured Content passes through as the 'gallery' kind and renders as a
	// 2x2 image grid (renderGalleryGrid()); quote/link Featured
	// Content don't change the media slot at all — the Mark keeps its own
	// card kind (see FEATURED_MEDIA_KINDS).
	// The kind a Mark card's own class (daymark-recent__item--{kind}) uses.
	// A card whose media slot shows a gallery grid (a gallery Featured
	// Content, or a Check In with several photos) takes the gallery card's
	// layout, so it looks the same as a gallery Mark's card, and an ordinary
	// post with a featured image takes the image card's layout. The rail
	// icon still shows the item's own type.
	function cardLayoutKind(item, kind) {
		const mediaKind = mediaKindForItem(item, kind);
		return ['gallery', 'quote', 'linkpreview'].includes(mediaKind) || ('article' === kind && 'image' === mediaKind)
			? mediaKind
			: kind;
	}

	function mediaKindForItem(item, kind) {
		// The media kinds replace the card's own kind. A quote does too: it
		// shows in the banner slot where a featured image would go
		// (renderQuoteBanner()), the way Featured Content replaces the
		// featured image on the post's own page. So does a link: a preview
		// of the linked page (renderLinkBanner()).
		if (item.featured_content && FEATURED_MEDIA_KINDS.includes(item.featured_content.type)) {
			return item.featured_content.type;
		}
		if (item.featured_content && 'quote' === item.featured_content.type && item.featured_content.text) {
			return 'quote';
		}
		if (item.featured_content && 'link' === item.featured_content.type && item.featured_content.url) {
			return 'linkpreview';
		}
		if ('checkin' === kind && item.media_kind) {
			return item.media_kind;
		}
		// An ordinary post (not a Mark) with a featured image shows it as
		// the full-width banner an image Mark has, the same as a followed
		// site's article (see renderSubscriptionPostCard()). Its excerpt
		// still shows and its rail icon still says Article.
		if ('article' === kind && item.thumbnail) {
			return 'image';
		}
		return kind;
	}

	// The rail icon every card carries directly below its site icon, in the
	// same leading column (renderLeadColumn()) — a quiet, muted indicator of
	// what kind of thing this is,
	// visually threaded to the item above and below by a thin connecting
	// line (see .daymark-recent__typeicon::before in app.css) so a scan
	// down the list reads as one continuous chronological flow, the way
	// Path's own timeline spine does. Deliberately not a tap target — it
	// carries no interaction of its own, just a glance-able signal — so it
	// stays out of the touch-target audit entirely.
	function renderTypeIcon(kind) {
		const glyph = CARD_KIND_ICONS[kind] || CARD_KIND_ICONS.note;
		const label = CARD_KIND_LABELS[kind] || __('Post', 'daymark');
		return `<span class="daymark-recent__typeicon" aria-hidden="true" title="${esc(
			label
		)}"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${glyph}</svg></span>`;
	}

	// Small badge overlaid on a card's own artwork — video/audio/gallery/
	// mixed aren't obvious from a static image alone the way 'image'
	// already is from its own thumbnail, so a glance at the badge is
	// enough to know what a tap leads to before opening it.
	function cardKindBadge(kind) {
		if (!BADGED_KINDS.includes(kind)) {
			return '';
		}
		const glyph = 'audio' === kind ? AUDIO_BADGE_ICON : CARD_KIND_ICONS[kind];
		const fill = 'audio' === kind ? 'currentColor' : 'none';
		return `<span class="daymark-recent__thumbbadge" aria-hidden="true"><svg width="12" height="12" viewBox="0 0 24 24" fill="${fill}" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">${glyph}</svg></span>`;
	}

	// Which single 256x256 OpenStreetMap raster tile best previews a
	// coordinate, and where within that one tile the coordinate itself
	// falls (as a 0-100 percentage of the tile's own width/height, for
	// positioning a pin overlay with plain CSS left/top) — the same
	// slippy-map tile math every OSM-based map already uses to pick a
	// tile for a given latitude/longitude/zoom. Mirrors
	// Daymark_Publisher::resolve_map_tile() in class-publisher.php
	// exactly; keep the two in sync, the same "two implementations that
	// must agree" shape AUDIO_EXTENSIONS/DIRECT_MEDIA_EXTENSIONS already
	// established for Featured Content (issue #401).
	function osmTileForLocation(lat, lng, zoom) {
		const scale = Math.pow(2, zoom);
		const latRad = (lat * Math.PI) / 180;
		const x = ((lng + 180) / 360) * scale;
		const y = ((1 - Math.asinh(Math.tan(latRad)) / Math.PI) / 2) * scale;
		return {
			x: Math.floor(x),
			y: Math.floor(y),
			zoom,
			pinLeft: ((x - Math.floor(x)) * 100).toFixed(3),
			pinTop: ((y - Math.floor(y)) * 100).toFixed(3),
		};
	}

	// A Checkin Mark's own leading visual on the Timeline card — a single
	// OpenStreetMap tile centered on its captured location (issue #143's
	// own follow-up), with a small pin overlaid at the exact position
	// osmTileForLocation() resolved. No API key: OSM's own public tile
	// server, the same one build_place_block()'s "View on map" link
	// already sends a reader to. A Checkin's own captured location is the
	// author's explicit, chosen content (unlike another Mark type's quiet
	// background location capture, which never reaches this function at
	// all — see renderCardMedia()'s own 'checkin'-only branch below), so
	// this needs no daymark_publish_location_publicly privacy check of
	// its own; class-publisher.php's docblock for build_map_preview_block()
	// carries the full reasoning.
	function renderCheckinMapPreview(location) {
		const tile = osmTileForLocation(location.lat, location.lng, 15);
		const tileUrl = `https://tile.openstreetmap.org/${tile.zoom}/${tile.x}/${tile.y}.png`;
		return `<span class="daymark-recent__thumbwrap daymark-recent__thumbwrap--media daymark-recent__thumbwrap--checkin">${imgWithFallback(
			tileUrl,
			'daymark-recent__thumb',
			'📍'
		)}<span class="daymark-checkin-map__pin" style="left:${tile.pinLeft}%;top:${tile.pinTop}%" aria-hidden="true"></span></span>`;
	}

	// One card's media slot: a real image — a Mark's own thumbnail, a
	// subscription post's featured_image_url, or (only when there's no
	// post image at all) the subscription's own site icon — when there is
	// one; a type-glyph placeholder panel when there isn't (a video/audio
	// Mark very often has neither: Daymark's publisher only ever sets a
	// featured image for an image/gallery Mark — see attach_media() in
	// class-publisher.php — so the placeholder keeps the media slot's own
	// visual promise instead of collapsing to nothing); or no slot at all
	// for a kind with none (note/link). A broken image degrades to the
	// same placeholder via imgWithFallback()'s shared error handling. A
	// Checkin Mark with a captured location is handled first, on its own —
	// see renderCheckinMapPreview() above.
	// A gallery card shows its first four images as a 2x2 grid of equal,
	// rounded tiles in the card's media slot, since a handful of photos
	// reads better side by side than as one cropped frame. That covers a
	// Mark whose Featured Content is a gallery (issue #406) and a Mark with
	// several photos of its own (a gallery Mark, or a Check In with more
	// than one photo), whose `gallery` summary field carries the same
	// images/count shape. Fewer than four images fill the same box (one
	// image whole, two as columns, three as two on top and the third under
	// the first, with the bottom-right tile left empty); more than
	// four add a "+N" on the last tile. The images are decorative (the
	// card's title and excerpt carry the meaning), so they get empty alt
	// text, like every other card thumbnail.
	function renderGalleryGrid(item, kind) {
		if ('gallery' !== kind) {
			return '';
		}
		const fc = item.featured_content;
		const source = fc && 'gallery' === fc.type ? fc : item.gallery;
		if (!source || !Array.isArray(source.images) || !source.images.length) {
			return '';
		}
		const images = source.images.slice(0, 4);
		const extra = Math.max(0, (parseInt(source.count, 10) || images.length) - images.length);
		const cells = images
			.map((src, index) => {
				const more =
					extra > 0 && index === images.length - 1
						? `<span class="daymark-recent__gridmore" aria-hidden="true">+${esc(String(extra))}</span>`
						: '';
				return `<span class="daymark-recent__gridcell">${imgWithFallback(
					src,
					'daymark-recent__thumb daymark-recent__thumb--cell',
					'G'
				)}${more}</span>`;
			})
			.join('');
		// No kind badge: the tiles themselves show it's several photos, and
		// the badge's corner offset would be clipped by the grid's edge.
		return `<span class="daymark-recent__thumbwrap daymark-recent__thumbwrap--media daymark-recent__thumbwrap--grid daymark-recent__thumbwrap--grid-${images.length}">${cells}</span>`;
	}

	// A quote Featured Content, shown in a card's banner slot in place of a
	// featured image: the quote text, then its credit ("Author — host").
	// Plain spans, since the whole card is a button and can't hold a link;
	// the post view shows the credit's link. The server cuts a long quote
	// to a card-sized length.
	function renderQuoteBanner(item) {
		const quote = quoteForItem(item);
		const credit = quote.credit ? `<span class="daymark-recent__quotecredit">${esc(quote.credit)}</span>` : '';
		return `<span class="daymark-recent__thumbwrap daymark-recent__thumbwrap--quote"><span class="daymark-recent__quotetext">${esc(
			quote.text
		)}</span>${credit}</span>`;
	}

	// The quote a card's banner shows: a Mark's quote Featured Content, or
	// a followed quote-format post's own quote (issue #168), falling back
	// to its excerpt when its content had no blockquote.
	function quoteForItem(item) {
		const fc = item.featured_content || {};
		if ('quote' === fc.type && fc.text) {
			return { text: fc.text, credit: fc.credit || '' };
		}
		return {
			text: item.quote_text || toPlainText(item.excerpt || ''),
			credit: item.quote_credit || '',
		};
	}

	// A link Featured Content, shown in a card's banner slot in place of a
	// featured image: the linked page's own image full-width when it has
	// one, then its site and title, like a link preview in a social feed.
	// Before the preview is known (preview: null, filled in by
	// observeFeaturedImages()) or when the page has none, it shows the site
	// alone. Plain spans, since the whole card is a button.
	function renderLinkBanner(item) {
		const fc = item.featured_content || {};
		const preview = fc.preview || {};
		const image = preview.image
			? imgWithFallback(preview.image, 'daymark-recent__linkimage', (fc.host || 'L').charAt(0).toUpperCase())
			: '';
		const title = preview.title ? `<span class="daymark-recent__linktitle">${esc(preview.title)}</span>` : '';
		return `<span class="daymark-recent__thumbwrap daymark-recent__thumbwrap--link">${image}<span class="daymark-recent__linkmeta"><span class="daymark-recent__linkhost">${esc(
			fc.host || ''
		)}</span>${title}</span></span>`;
	}

	function renderCardMedia(item, kind) {
		if ('quote' === kind) {
			return renderQuoteBanner(item);
		}
		if ('linkpreview' === kind) {
			return renderLinkBanner(item);
		}
		if ('checkin' === kind) {
			return item.location ? renderCheckinMapPreview(item.location) : '';
		}
		if ('note' === kind || 'link' === kind) {
			return '';
		}
		const gridMarkup = renderGalleryGrid(item, kind);
		if (gridMarkup) {
			return gridMarkup;
		}
		const isMedia = MEDIA_DOMINANT_KINDS.includes(kind);
		// A video or audio Featured Content's own thumbnail (the video's
		// preview image, or the file's cover art) wins when it's what this
		// card's media slot is showing.
		const featuredImage =
			item.featured_content && kind === item.featured_content.type && item.featured_content.image
				? item.featured_content.image
				: '';
		const src = featuredImage || item.thumbnail || item.featured_image_url || item.site_icon_url;
		// A manufactured placeholder glyph only earns its keep for a kind
		// where it stands in for media the reader would otherwise expect —
		// the media-dominant kinds (image/video/gallery/mixed) plus audio,
		// which very often has neither a thumbnail nor a featured image (see
		// the docblock above renderCardMedia()). An article/standard-format
		// card with no featured image and no cached site icon has nothing
		// real to show either way, so the slot is dropped entirely rather
		// than reserving space for an icon that isn't standing in for
		// anything — the title/excerpt/date get the card's full width
		// instead, the same treatment note/link already get.
		const wantsPlaceholder = isMedia || 'audio' === kind;
		if (!wantsPlaceholder && !src) {
			return '';
		}
		const wrapClass = isMedia ? 'daymark-recent__thumbwrap daymark-recent__thumbwrap--media' : 'daymark-recent__thumbwrap';
		const glyph = (CARD_KIND_LABELS[kind] || 'S').charAt(0);
		const playButton =
			'video' === kind
				? '<span class="daymark-recent__thumbplay" aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"></polygon></svg></span>'
				: '';
		if (src) {
			const thumbClass =
				'daymark-recent__thumb' +
				(featuredImage || item.thumbnail || item.featured_image_url ? '' : ' daymark-recent__thumb--siteicon');
			return `<span class="${wrapClass}">${imgWithFallback(
				src,
				thumbClass,
				glyph
			)}${cardKindBadge(kind)}${playButton}</span>`;
		}
		const iconSize = isMedia ? 32 : 20;
		return `<span class="${wrapClass} daymark-recent__thumb--placeholder" aria-hidden="true"><svg width="${iconSize}" height="${iconSize}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${
			CARD_KIND_ICONS[kind] || CARD_KIND_ICONS.note
		}</svg></span>${playButton}`;
	}

	// A card's title, placed by what its media slot holds. Beside a small
	// thumbnail (an article's featured image, audio artwork, a site-icon
	// fallback) the title gets its own full-width line above the thumbnail
	// row, so it starts at the card's left padding like a thumbnail-less
	// card's title instead of indented past the thumbnail. A banner kind
	// (image/gallery/video/mixed, a Checkin map) keeps the title below its
	// banner, inside .daymark-recent__body. Returns [leadTitle, bodyTitle];
	// exactly one is non-empty.
	//
	// `titleId`, when given, makes the title the card's one "open this post"
	// control: a real <button> whose ::after stretches over the whole card
	// (.daymark-recent__open in app.css), so tapping anywhere on the card
	// still opens it. Its accessible name is just the title, and the
	// action buttons in the card's footer stay separate controls that a
	// screen reader can reach on their own. A Draft passes no id, because
	// its whole card is already a link back into the composer.
	//
	// `isCaption` says the card shows a Mark's caption where its title
	// would be (markCardText()): post text, styled as such.
	function renderCardTitle(title, mediaKind, mediaHtml, titleId, isCaption) {
		const text = titleId
			? `<button type="button" class="daymark-recent__open">${esc(title)}</button>`
			: esc(title);
		const idAttr = titleId ? ` id="${esc(titleId)}"` : '';
		const className = 'daymark-recent__title' + (isCaption ? ' daymark-recent__title--caption' : '');
		const leads =
			'' !== mediaHtml && !MEDIA_DOMINANT_KINDS.includes(mediaKind) && 'checkin' !== mediaKind && 'quote' !== mediaKind && 'linkpreview' !== mediaKind;
		return leads
			? [`<span class="${className} daymark-recent__title--lead"${idAttr}>${text}</span>`, '']
			: ['', `<span class="${className}"${idAttr}>${text}</span>`];
	}

	// Unique ids for card titles, so each card's <article> can name itself
	// with aria-labelledby. A counter, not the post id: the same post can
	// render twice on one screen (for example a Draft also in Search).
	let cardTitleSeq = 0;
	function nextCardTitleId() {
		cardTitleSeq += 1;
		return 'daymark-card-title-' + cardTitleSeq;
	}

	// The control a keyboard user should land on when focus moves to a card
	// (Back from the post view, "N new posts"): its title button, or the
	// card itself for a Draft link.
	function cardFocusTarget(card) {
		if (!card) {
			return null;
		}
		return card.querySelector('.daymark-recent__open') || card;
	}

	// The meta line every card kind shares: only when the server resolved
	// one (prepare_mark_summary(), class-rest-controller.php) — a
	// reading-time estimate. (A Draft's card used to lead this line with a
	// "Draft" chip, but every caller that renders a Draft's card already
	// puts it inside its own "Drafts" section, so the chip was dropped as
	// redundant with the section heading right above it — issue #405.)
	// Deliberately doesn't repeat the kind as a text label the way this
	// line used to for a Mark (TYPE_LABELS[item.type]) — the rail's own
	// type icon (see renderTypeIcon()) already says that now, so the text
	// stays free for what the icon can't show. A Check In's weather and a
	// photo's camera details are deliberately not rendered here, to keep
	// this compact card from getting cluttered; the full post view shows
	// them (renderMarkDetails(), issue #589). The timestamp and the site
	// name aren't part of this line either — see renderCardTimestampRow(),
	// rendered as their own bottom row instead. A subscription post's own
	// author (item.author) used to render here too, but for most
	// single-author sites that reads the same as, or very close to, the
	// site name the bottom row and the site icon's own tooltip already
	// show — so it was dropped as redundant (issue #285) rather than
	// repeating a site's identity twice on one card.
	function renderCardMeta(item) {
		const parts = [];
		if (item.reading_time_minutes) {
			parts.push(
				esc(
					sprintf(
						/* translators: %d: reading time in minutes */
						__('%d min read', 'daymark'),
						item.reading_time_minutes
					)
				)
			);
		}
		return parts.join(' &middot; ');
	}

	// A Mark's weather (a Check In) and camera details (a photo), as a short
	// list on the full post view (issue #589). The server builds each line's
	// text (Daymark_Mark_Details, in prepare_mark_summary()), the same text
	// the Mark's public page shows, and leaves out what this reader may not
	// see. Returns '' for a Mark with neither.
	function renderMarkDetails(item) {
		const rows = [];
		if (item.weather && item.weather.label) {
			rows.push(['weather', WEATHER_GLYPH, __('Weather', 'daymark'), item.weather.label]);
		}
		if (item.camera && item.camera.label) {
			rows.push(['camera', CAMERA_GLYPH, __('Camera', 'daymark'), item.camera.label]);
		}
		if (!rows.length) {
			return '';
		}
		return `<ul class="daymark-postview-details">${rows
			.map(
				([kind, glyph, name, label]) =>
					`<li class="daymark-postview-details__item daymark-postview-details__item--${kind}">${statIcon(
						glyph
					)}<span class="daymark-visually-hidden">${esc(name)}: </span><span>${esc(label)}</span></li>`
			)
			.join('')}</ul>`;
	}

	// A card's timestamp, on its own row at the bottom of the card, aligned
	// right — a quiet, corner-anchored detail rather than another item in
	// the meta line's list (see renderCardMeta() above). `.daymark-recent__body`
	// is a flex column for every card kind, so `align-self: flex-end` (see
	// app.css) is enough to push this row to the right without needing
	// absolute positioning that would risk overlapping the stats row or an
	// excerpt of unpredictable height.
	// `siteLabel` (issue: "site name on the date row") sits on the same row
	// as the timestamp, left-aligned — a Mark's own site name
	// (config.siteTitle) or a subscription post's source site
	// (subscriptionSiteLabel(item)), matching how a subscription post's
	// card already shows whose content it is. Omitted for a Draft (its
	// caller passes '' — a draft has no separate "published to" site yet,
	// the same reasoning renderMarkItem() already applies to skipping its
	// site icon). `time`'s own `margin-left: auto` (CSS) keeps it
	// right-aligned whether or not a site name precedes it.

	// A subscription site's own <title> tag can carry a full tagline, not
	// just a short name (e.g. "The Repository - The latest news in the
	// WordPress ecosystem") — capped here so the displayed text itself
	// stays short regardless of viewport width, text zoom, or a large
	// system font-size setting, rather than relying only on
	// .daymark-recent__sitename's own CSS text-overflow: ellipsis to catch
	// it (kept as a second, narrower-viewport safety net, not replaced).
	// Who a post on this site belongs to: "You" for your own, the author's
	// name for someone else's on a multi-author site, else the site title.
	function markAuthorLabel(item) {
		if (item.is_mine) {
			return __('You', 'daymark');
		}
		return item.author_name || config.siteTitle || __('Site', 'daymark');
	}

	const SITE_NAME_MAX_LENGTH = 40;

	function truncateSiteName(name) {
		if (name.length <= SITE_NAME_MAX_LENGTH) {
			return name;
		}
		return `${name.slice(0, SITE_NAME_MAX_LENGTH - 1).trimEnd()}…`;
	}

	// `isMine` marks a post you wrote: its label reads "You", in the accent
	// colour, so your own posts stand apart from the sites you follow.
	function renderCardTimestampRow(item, siteLabel, isMine) {
		if (!item.date && !siteLabel) {
			return '';
		}
		const site = siteLabel
			? `<span class="daymark-recent__sitename${isMine ? ' daymark-recent__sitename--mine' : ''}" title="${esc(
					siteLabel
				)}">${esc(truncateSiteName(siteLabel))}</span>`
			: '';
		const time = item.date ? renderCardTimestamp(item.date) : '';
		return `<span class="daymark-recent__timestamprow">${site}${time}</span>`;
	}

	// A subscription post's own interaction row — the subscription-post
	// equivalent of renderItemStats() below: Like/Comment/Repost toggles
	// (same "like, comment, reblog" order that row already established) and
	// Bookmark — the primary row's own four entries (issue #326); "Open
	// original," Share, and Unsubscribe move behind the ⋯ overflow toggle
	// instead (subscriptionOverflowMenuItems(), gated the same way this
	// function's own toggle is). No counted like/comment/repost stats (see
	// renderSubscriptionPostCard()'s own docblock for why) and no Routing
	// toggle (Mark-only — a subscription post has no syndication targets of
	// its own). Shared by the Timeline card and the full-screen post view
	// (PostScreen) so the two can never show a different set of icons for
	// the same post — `extra` is optional HTML appended into the overflow
	// menu (not the row itself), used only by PostScreen to add its own
	// "Refresh content" entry (issue #196/#317 follow-up) without a
	// Timeline card ever growing it too.
	function renderSubscriptionItemStats(item, extra) {
		return `<span class="daymark-item-stats daymark-item-stats--minimal">${renderLikeToggle(
			item
		)}${renderCommentToggle(item)}${renderRepostToggle(item)}${renderBookmarkToggle(
			item,
			'subscription_post'
		)}${renderOverflowToggle(item, subscriptionOverflowMenuItems(item, extra))}</span>`;
	}

	// The thumbnail/media(-or-placeholder) + title + meta + stats core of
	// one Mark's card markup — used by every Mark item any feed-list screen
	// renders (Home's Recent/Drafts, Search's results), wrapped by
	// renderMarkItem() in the same ⋯ actions menu for a Draft. Keeping this
	// in one place is what "reuse, don't reinvent Mark card markup" means.
	function renderMarkCore(item, titleId) {
		const kind = resolveCardKind(item);
		const { title, excerpt, caption } = markCardText(item);
		// A Draft's own card renders with no "Draft" chip (issue #405) —
		// every caller that renders one (Home's Drafts row, Me's own Drafts
		// list) already puts it inside its own "Drafts" section, so the
		// chip only ever repeated what the section heading above it already
		// said. (The Timeline endpoint only ever returns published Marks,
		// so isDraft below is never true there — it still governs the
		// timestamp row's site name and the stats row, both meaningless for
		// a Mark with nothing published yet.)
		const isDraft = item.status && 'publish' !== item.status;
		// The stats/timestamp rows render as a sibling of .daymark-recent__body,
		// not nested inside it — a kind with a small leading thumbnail (article
		// with an image, audio, a site-icon fallback) sits that thumbnail
		// beside .daymark-recent__item's whole flex row otherwise, which would
		// indent everything in body — including these two rows — under the
		// thumbnail's own width, reading as shifted right compared to a
		// thumbnail-less card's stats (flush with the card's own padding). See
		// .daymark-recent__footer in app.css for how this wraps onto its own
		// full-width line regardless of kind.
		const mediaKind = mediaKindForItem(item, kind);
		const media = renderCardMedia(item, mediaKind);
		const [leadTitle, bodyTitle] = renderCardTitle(title, mediaKind, media, titleId, caption);
		// A scheduled Mark says when it goes out, not how long ago.
		const scheduledFor = 'future' === item.status ? parseDate(item.date_gmt || item.date) : null;
		return `
					${leadTitle}
					${media}
					<span class="daymark-recent__body">
						${bodyTitle}
						<span class="daymark-recent__meta">${renderCardMeta(item)}</span>
						${excerpt ? `<span class="daymark-recent__excerpt">${esc(excerpt)}</span>` : ''}
					</span>
					<span class="daymark-recent__footer">
						${
							scheduledFor
								? `<span class="daymark-recent__timestamprow"><time datetime="${esc(
										scheduledFor.toISOString()
								  )}">${esc(scheduleSummary(scheduledFor))}</time></span>`
								: renderCardTimestampRow(item, isDraft ? '' : markAuthorLabel(item), !isDraft && !!item.is_mine)
						}
						${isDraft ? '' : renderItemStats(item)}
					</span>`;
	}

	// One subscription-post Timeline card. Its title is the card's "open"
	// button (see renderCardTitle()): opening it navigates to the
	// full-screen post view (openPostView(), issue #270) rather than to the
	// permalink, which points at the *source* site, not anywhere in this app. No *counted* like/comment/
	// reblog stats: those only ever exist for a Mark — Daymark doesn't (and,
	// for someone else's post, can't cheaply) track the origin site's real
	// engagement totals. What it *can* track is its own record of the user's
	// own engagement (issue #41 follow-up) — Like and Repost toggle a small
	// Mark of the site owner's own (see toggleLike()/toggleRepost()), and the
	// Comment toggle (issue #317) sends a real comment to the origin post,
	// its own active state reflecting whether a Webmention-routed reply Mark
	// already exists — see toggleComment()/renderCommentToggle().
	function renderSubscriptionPostCard(item) {
		const kind = resolveCardKind(item);
		const title = cardTitle(item, __('Untitled post', 'daymark'));
		const excerpt = toPlainText(item.excerpt || '').trim();
		// Every kind but the media-dominant ones shows its excerpt — an
		// image/video/gallery/mixed card already carries the point in its
		// own banner, so a caption stays secondary the same way a Mark's
		// own excerpt does; article/link/audio/note all lean on the text.
		// A quote post's quote is already its banner (issue #168).
		const showExcerpt = excerpt && excerpt !== title && !MEDIA_DOMINANT_KINDS.includes(kind) && 'quote' !== kind;
		const id = esc(String(item.id));
		// A <button> can't contain another interactive <button> — the
		// existing subscription-post button (unchanged below) becomes a
		// sibling of the site icon and type icon inside a wrapper div
		// instead, matching the Mark item's own wrapper shape. The ⋯
		// overflow menu's own panel (issue #326) is another such sibling,
		// same reasoning as the Mark item's own overflow panel
		// (renderMarkItem()) — Unsubscribe's own confirm step needs real
		// interactive content of its own.
		const siteLabel = subscriptionSiteLabel(item);
		const siteIcon = renderSiteIconButton({
			iconSrc: item.site_icon_url || '',
			iconAlt: siteLabel,
			ariaLabel: sprintf(
				/* translators: %s: site name */
				__('Show posts from %s', 'daymark'),
				siteLabel
			),
			filterValue: String(item.subscription_id),
			siteUrl: item.site_url || '',
		});
		if (isCompactList()) {
			const compactTitleId = nextCardTitleId();
			return `
				<article class="daymark-recent__item-wrap daymark-recent__item-wrap--compact" aria-labelledby="${compactTitleId}">
					${renderLeadColumn(siteIcon, kind)}
					${renderCompactCard(item, kind, title, `data-subpost="${id}"`, compactTitleId)}
				</article>`;
		}
		const overflowItems = subscriptionOverflowMenuItems(item);
		// An article with a real featured image shows it as the same
		// full-width banner an image Mark has, not a small thumbnail beside
		// the text, so a followed post's photo gets as much room as your
		// own. Its excerpt still shows (showExcerpt above reads the real
		// kind), and the rail icon still says "Article".
		// A quote post with no quote text to show at all lays out as a
		// plain note instead of an empty banner. A followed Daymark site's
		// Check In with a photo shows the photo, as the origin's own card
		// does (a followed post has no coordinates for a map).
		let layoutKind = ('article' === kind || 'checkin' === kind) && item.featured_image_url ? 'image' : kind;
		if ('quote' === kind && !quoteForItem(item).text) {
			layoutKind = 'note';
		}
		const media = renderCardMedia(item, layoutKind);
		const titleId = nextCardTitleId();
		const [leadTitle, bodyTitle] = renderCardTitle(title, layoutKind, media, titleId);
		return `
				<article class="daymark-recent__item-wrap" aria-labelledby="${titleId}">
					${renderLeadColumn(siteIcon, kind)}
					<div class="daymark-recent__item daymark-recent__item--card daymark-recent__item--${esc(
						layoutKind
					)}" data-subpost="${id}">
						${renderInteractionContext(item)}
						${leadTitle}
						${media}
						<span class="daymark-recent__body">
							${bodyTitle}
							<span class="daymark-recent__meta">${renderCardMeta(item)}</span>
							${showExcerpt ? `<span class="daymark-recent__excerpt">${esc(excerpt)}</span>` : ''}
						</span>
						<span class="daymark-recent__footer">
							${renderCardTimestampRow(item, siteLabel)}
							${renderSubscriptionItemStats(item)}
						</span>
					</div>
					${renderOverflowPanel(item, overflowItems, unsubscribeConfirmMarkup(item))}
				</article>`;
	}

	// --- Full-screen post view: a Timeline card's own content, read on a
	// dedicated screen (issue #270) ---
	//
	// Replaces the old inline-expand panel (a Mark, an ordinary block-editor
	// post, or a subscription post used to expand its own content directly
	// below the card) with a full-screen takeover instead — the same
	// pattern Notifications already uses, and reached the same way: a back
	// arrow next to the Daymark icon in the upper-left (backLinkWithIcon()),
	// not a small panel fighting a Timeline card for space. See PostScreen
	// below for the screen itself; the content-loading functions here
	// (loadMarkExpandHtml()/fetchSubscriptionExpandBody(), the offline
	// fallback, the shared HTML wrapper) are unchanged from the inline-panel
	// era — only where their result gets rendered changed.

	// Renders whatever HTML a card's content loader resolved to. Used to
	// also append a "View full post"/"View original" link out to the real
	// permalink — that's now a permanent entry in the stat row instead
	// (renderExternalLinkToggle()), always visible rather than only once
	// expanded, so this function no longer needs the permalink at all.
	function expandBodyHtml(html) {
		if (!html) {
			return '';
		}
		// Already wp_kses_post()-sanitized server-side (both the Mark/post
		// content endpoint and the subscription click-through fetch) and
		// meant to be rendered as trusted HTML — not re-escaped here.
		return `<div class="daymark-expand-content">${html}</div>`;
	}

	function expandErrorHtml() {
		return '<p class="daymark-error" role="alert">' + esc(__("Couldn't load full content.", 'daymark')) + '</p>';
	}

	// Swaps each <img src> in cached content for a local object URL built
	// from that image's own cached Blob (see cacheContentImages()), so a
	// bookmarked item's images still render with no connectivity instead
	// of showing as broken links (issue #236) — the surrounding markup
	// was already viewable offline; only its images weren't, since they
	// were still just live URLs. An image with no cached Blob (its own
	// fetch failed at cache time, or the source added it since) is left
	// pointing at its original, still-offline-broken URL — nothing new to
	// fall back to for that one. The object URLs created here are never
	// explicitly revoked; the browser reclaims them at the latest on page
	// unload, and a bookmarked item's own image count is small enough at
	// personal-site scale that this is no different from any other
	// offline Blob this codebase already keeps for a session's duration.
	function rewriteContentImagesForOffline(html, images) {
		if (!html || !images || !Object.keys(images).length) {
			return html;
		}
		const template = document.createElement('template');
		template.innerHTML = html;
		template.content.querySelectorAll('img[src]').forEach((img) => {
			const src = img.getAttribute('src');
			const blob = src && images[src];
			if (blob) {
				img.setAttribute('src', URL.createObjectURL(blob));
			}
		});
		return template.innerHTML;
	}

	// Removes a remote page's own presentation from cached subscription
	// HTML: every inline style, and every class token starting with
	// `daymark-` (a `class="daymark-sheet"` would otherwise become a fixed,
	// full-screen layer over the app). The server already strips both from
	// a subscription body it serves (Daymark_Subscription_Poller::
	// strip_untrusted_presentation()), but a bookmark cached in this
	// browser's IndexedDB before that existed is rendered offline without
	// ever asking the server, so it is cleaned again here. Never used for a
	// Mark's own content, whose Check In map preview legitimately uses a
	// `daymark-` class and an inline-positioned pin. Parsed through an inert
	// <template>, so nothing in the markup runs or loads.
	function stripUntrustedPresentation(html) {
		if (!html) {
			return html;
		}
		const template = document.createElement('template');
		template.innerHTML = html;
		template.content.querySelectorAll('[style]').forEach((el) => {
			el.removeAttribute('style');
		});
		template.content.querySelectorAll('[class]').forEach((el) => {
			const kept = String(el.getAttribute('class'))
				.split(/\s+/)
				.filter((token) => token && !/^daymark-/i.test(token));
			if (kept.length) {
				el.setAttribute('class', kept.join(' '));
			} else {
				el.removeAttribute('class');
			}
		});
		return template.innerHTML;
	}

	// A bookmarked item's cached content (see cacheBookmarkOffline()) is
	// the fallback for both loaders below, only reached on a
	// connectivity-shaped failure of the live fetch — an actual server
	// error (a real HTTP response, not a network failure) is rethrown
	// unchanged rather than silently masked by stale cached content.
	//
	// Returns the post view's whole HTML, built by `compose` from the cached
	// content and the cached record (a subscription post's compose strips
	// the other site's styles and classes itself), with every cached image swapped for its
	// offline copy (the featured block's images included).
	async function loadExpandHtmlOffline(err, id, compose) {
		if (!(err instanceof TypeError) && navigator.onLine) {
			throw err;
		}
		const cached = await getCachedBookmark(id);
		if (!cached || !cached.content) {
			throw err;
		}
		return rewriteContentImagesForOffline(compose(String(cached.content), cached), cached.images);
	}

	// What the full post view shows above a post's body: its Featured
	// Content, or else its featured image. For a Mark or ordinary post the
	// server builds it (GET /marks/{id}/content's `featured`); for a
	// subscription post it's the feed's own featured image, left out when
	// the body already shows that image.
	function postviewFeaturedHtml(html) {
		return html ? `<div class="daymark-postview-featured">${html}</div>` : '';
	}

	// Whether `html` already shows the image at `url`. Compares the file
	// path with its extension and WordPress's "-scaled" and "-1024x768"
	// suffixes removed, followed by "." or "-", so any resized copy of the
	// same upload counts (including one served through a CDN host).
	function contentShowsImage(html, url) {
		if (!html || !url) {
			return false;
		}
		let path;
		try {
			path = new URL(url, window.location.href).pathname;
		} catch (err) {
			return html.indexOf(url) !== -1;
		}
		const stem = path
			.replace(/\.[a-z0-9]+$/i, '')
			.replace(/-scaled$/i, '')
			.replace(/-\d+x\d+$/, '');
		if (stem.length < 2) {
			return false;
		}
		return html.indexOf(stem + '.') !== -1 || html.indexOf(stem + '-') !== -1;
	}

	function subscriptionFeaturedHtml(item, content) {
		const url = item && item.featured_image_url ? String(item.featured_image_url) : '';
		if (!url || contentShowsImage(content, url)) {
			return '';
		}
		const size = pictureSizes.get(url);
		return postviewFeaturedHtml(
			`<img class="daymark-postview-featured__img" src="${esc(url)}" alt=""${
				size ? ` width="${Number(size.width)}" height="${Number(size.height)}"` : ''
			} />`
		);
	}

	// A Mark or ordinary post's own content — straight from the site's own
	// database via GET /marks/{id}/content, so there's no page to narrow
	// down in the first place (unlike a subscription post's external
	// click-through fetch, below): no comments, no theme chrome, ever.
	async function loadMarkExpandHtml(item) {
		const compose = (content, full) =>
			postviewFeaturedHtml(full && full.featured ? String(full.featured) : '') + expandBodyHtml(content);
		try {
			const full = await apiGet('marks/' + item.id + '/content');
			return compose(full && full.content ? String(full.content) : '', full);
		} catch (err) {
			return loadExpandHtmlOffline(err, item.id, compose);
		}
	}

	// Shared by the normal load and a forced refresh (the "Refresh content"
	// action, PostScreen.load(true) below — see the `refresh` REST param's
	// own docblock) so the two call paths can never resolve to different
	// content. A forced refresh has no offline fallback worth falling back
	// *to* (the whole point is a fresh live copy) — its own failure is left
	// to propagate rather than silently masked by stale cached content the
	// way a normal load's connectivity-shaped failure already is. Returns
	// just the body — "Refresh content" is a trailing icon in
	// PostScreen's own interaction row now (renderRefreshContentToggle()),
	// not baked into the loaded content string.
	async function fetchSubscriptionExpandBody(item, forceRefresh) {
		// Second layer behind the server's own strip: this is another site's
		// HTML, so its styles and any daymark- class are removed on the client
		// too, whichever path (live or cached) it arrived by.
		const compose = (content) => {
			const body = stripUntrustedPresentation(content);
			return subscriptionFeaturedHtml(item, body) + expandBodyHtml(body);
		};
		try {
			const path = 'subscription-posts/' + item.id + (forceRefresh ? '?refresh=1' : '');
			const full = await apiGet(path);
			return compose(full && full.body_content ? String(full.body_content) : '');
		} catch (err) {
			if (forceRefresh) {
				throw err;
			}
			return loadExpandHtmlOffline(err, item.id, compose);
		}
	}

	// One-shot hand-off from whichever feed-list screen (Home or Search) a
	// post's card was tapped on to PostScreen — the same pattern
	// state.pendingType/searchPreset already use for a screen-to-screen
	// seed. Carries the item data the calling screen already has (from its
	// own _byMarkId/_bySubId) so PostScreen never needs to re-fetch a
	// summary it was just shown, plus `returnTo` (the hash to go back to)
	// since #post has no fixed back destination the way Notifications/
	// Create/Publish do.
	let pendingPostView = null;

	// What a feed list looked like when one of its cards was opened, so
	// Back returns the reader to that card instead of the top. Going back
	// re-renders the screen from scratch, which used to reload only the
	// first page and land at the top. Holds the screen's hash, every item
	// it had rendered (on Home, all infinite-scroll pages, in order), that
	// screen's own state (Home's paging, Search's filters), and where the
	// tapped card sat on screen. HomeScreen.init(), ExploreScreen.init()
	// (its results, or at rest its "Look back" tiles), and
	// MeScreen.init() (the day open under its calendar) consume it when
	// `hash` matches. Kept in memory only: a reload or a
	// cold start begins at the top as before. showScreen() discards it
	// once the reader goes anywhere other than #post/#reblog or back.
	let feedSnapshot = null;

	function saveFeedSnapshot(screen, trigger) {
		let hash = '';
		let extra = null;
		if (screen === HomeScreen) {
			hash = '#home';
			extra = { recentPage: screen.recentPage, recentDone: screen.recentDone };
		} else if (screen === MeScreen) {
			// The day open under the calendar, and its month.
			hash = '#me';
			extra = { calMonth: screen.calMonth, calDay: screen.calDay };
		} else if (screen === ExploreScreen) {
			hash = '#explore';
			extra = {
				query: screen.searchQuery,
				type: screen.searchType,
				source: screen.searchSource,
				bookmarked: screen.searchBookmarked,
				date: screen.searchDate,
				tag: screen.searchTag,
				place: screen.searchPlace,
				searchParams: screen._searchParams,
				searchPage: screen._searchPage,
				searchDone: screen._searchDone,
				searchTotal: screen._searchTotal,
			};
		}
		if (!hash || !Array.isArray(screen._items) || !screen._items.length) {
			feedSnapshot = null;
			return;
		}
		const card = trigger.closest('.daymark-recent__item-wrap') || trigger;
		feedSnapshot = Object.assign(
			{
				hash,
				items: screen._items.slice(),
				anchorSelector: trigger.hasAttribute('data-subpost')
					? '[data-subpost="' + CSS.escape(trigger.getAttribute('data-subpost')) + '"]'
					: '[data-expand-post="' + CSS.escape(trigger.getAttribute('data-expand-post')) + '"]',
				anchorTop: card.getBoundingClientRect().top,
				scrollY: window.scrollY,
			},
			extra
		);
	}

	// Drop the saved snapshot after an action that changes what the list
	// should show: unsubscribing from a site (its posts must leave the
	// list), or publishing or removing one of your own Marks from the post
	// view (a Webmention comment, undoing a reblog). The screen then
	// reloads on Back, as it did before snapshots existed. A reblog keeps
	// the snapshot: once the site saves it, it's added to the top of a
	// saved Timeline (HomeScreen.insertPublished()), so Back still lands
	// on the card you reblogged.
	function discardFeedSnapshot() {
		feedSnapshot = null;
	}

	// Hand a screen its saved snapshot, once, if it was saved for it.
	function takeFeedSnapshot(hash) {
		const snapshot = feedSnapshot && feedSnapshot.hash === hash ? feedSnapshot : null;
		feedSnapshot = null;
		return snapshot;
	}

	// Scroll so the opened card sits where it was when it was tapped,
	// falling back to the saved scroll offset if it can't be found.
	// `focusCard` moves keyboard focus back to that card, matching where
	// a screen-reader or keyboard user left off.
	function scrollFeedToAnchor(snapshot, focusCard) {
		const card = root.querySelector(snapshot.anchorSelector);
		if (!card || !card.isConnected) {
			window.scrollTo(0, snapshot.scrollY);
			return;
		}
		const wrap = card.closest('.daymark-recent__item-wrap') || card;
		const top = wrap.getBoundingClientRect().top + window.scrollY - snapshot.anchorTop;
		window.scrollTo(0, Math.max(0, top));
		if (focusCard) {
			const target = cardFocusTarget(card);
			if (target) {
				target.focus({ preventScroll: true });
			}
		}
	}

	// `list` is the list the card was tapped in (see postViewList()), so
	// the post view's Previous and Next buttons can step through it.
	function openPostView(kind, item, list) {
		pendingPostView = {
			kind,
			item,
			returnTo: window.location.hash || '#home',
			list: list || { items: [], pager: null },
		};
		navigate('#post');
	}

	// The list the post view steps through: the tapped screen's items, in
	// list order, plus how to fetch its next page. It holds the same item
	// objects the screen does, so a Like on a stepped-to post shows on its
	// card after Back. When saveFeedSnapshot() just saved this screen,
	// `items` is the snapshot's own array, so a page the post view loads
	// is there too when Back re-renders the list. Home and Search page
	// through GET /timeline; "Look back" has a single page, so no pager.
	function postViewList(screen) {
		const items =
			feedSnapshot && Array.isArray(feedSnapshot.items) ? feedSnapshot.items : (screen._items || []).slice();
		let pager = null;
		if (screen === HomeScreen) {
			pager = { params: '', page: screen.recentPage, perPage: RECENT_PER_PAGE, done: !!screen.recentDone };
		} else if (screen === ExploreScreen) {
			pager = {
				params: screen._searchParams || '',
				page: screen._searchPage || 1,
				perPage: SEARCH_PER_PAGE,
				done: screen._searchDone !== false,
			};
		}
		return { items, pager, source: screen };
	}

	// Fetch the list's next page into memory, once at a time; a second
	// call while one is running waits for the same request. Resolves true
	// when it added at least one post. A post already in the list (the
	// Timeline can shift by a post while you read) is skipped, so stepping
	// never revisits one. The saved list snapshot gets the new paging
	// state, so Back shows these posts and infinite scroll resumes after
	// them. Rejects on a failed request, leaving the pager able to retry.
	function loadMorePostViewList(list) {
		const pager = list && list.pager;
		if (!pager || pager.done) {
			return Promise.resolve(false);
		}
		if (pager.loading) {
			return pager.loading;
		}
		const params = new URLSearchParams(pager.params);
		params.set('per_page', String(pager.perPage));
		params.set('page', String(pager.page + 1));
		pager.loading = apiGet('timeline?' + params.toString())
			.then((result) => {
				const arr = Array.isArray(result) ? result : [];
				pager.page += 1;
				if (arr.length < pager.perPage) {
					pager.done = true;
				}
				let added = 0;
				arr.forEach((item) => {
					if (timelineItemIndex(list.items, item) < 0) {
						list.items.push(item);
						added++;
					}
				});
				if (feedSnapshot && feedSnapshot.items === list.items) {
					if (list.source === HomeScreen) {
						feedSnapshot.recentPage = pager.page;
						feedSnapshot.recentDone = pager.done;
					} else if (list.source === ExploreScreen) {
						feedSnapshot.searchPage = pager.page;
						feedSnapshot.searchDone = pager.done;
					}
				}
				return added > 0;
			})
			.finally(() => {
				pager.loading = null;
			});
		return pager.loading;
	}

	function postViewHasMore(list) {
		return !!(list && list.pager && !list.pager.done);
	}

	// The posts the post view can step to: published ones only, since a
	// Draft card opens the composer instead of the post view.
	function postViewSteppable(item) {
		return !!item && (!item.status || 'publish' === item.status);
	}

	// The nearest openable post before (`direction` -1) or after (+1)
	// `item` in `items`, or null at either end of the list.
	function postViewNeighbor(items, item, direction) {
		let index = timelineItemIndex(items, item);
		if (index < 0) {
			return null;
		}
		for (index += direction; index >= 0 && index < items.length; index += direction) {
			if (postViewSteppable(items[index])) {
				return items[index];
			}
		}
		return null;
	}

	const CHEVRON_UP_GLYPH =
		'<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="18 15 12 9 6 15"></polyline></svg>';
	const CHEVRON_DOWN_GLYPH =
		'<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"></polyline></svg>';

	// --- Screen: full-screen post view ---
	//
	// A client-side-only screen (like #create/#success — no PHP
	// route; see Daymark_Routes::SCREENS) since the post being shown is
	// handed off in memory via pendingPostView, not encoded in the URL —
	// there's nothing to deep-link to on a cold load. showScreen()'s own
	// guard sends a direct/refreshed #post with no pending hand-off back to
	// Home, matching #success's existing missing-state guard.
	const PostScreen = {
		render() {
			const view = pendingPostView;
			const item = view && view.item ? view.item : {};
			// A title made from the caption's first words would only repeat
			// the caption the post shows (publishing audit R10).
			const title = (!item.title_from_caption && item.title) || __('Post', 'daymark');
			// The interaction row (Like, Comment, Reblog, Bookmark, ⋯) floats
			// in .daymark-postview-footer, pinned to the bottom of the
			// screen while the post scrolls under it, like the Jetpack
			// app's reader. The site name/date row and the routing panel
			// stay below the post body in .daymark-postview-meta.
			//
			// The site name, date, and interaction icons (Like through Share)
			// a Timeline card already carries — kept visible here too, not
			// just the raw content, so opening the full-screen view doesn't
			// cost a reader whose post this is, when it was published, or
			// the ability to like/reply/repost/bookmark/share it. Rendered
			// below the post body — a sibling of [data-postview-body], never
			// inside it, since load() below replaces that element's own
			// innerHTML wholesale on every load/refresh — and, within that
			// block, in the same order a card itself renders them
			// (renderMarkCore()/renderSubscriptionPostCard()): the
			// interaction row first, the site name/date row last. A Mark
			// gets the same full stat row its own card shows
			// (renderItemStats()); a subscription post gets its own
			// narrower row (renderSubscriptionItemStats()) — no counted
			// like/comment/repost stats, matching its card's own reasoning
			// for that omission. Both rows' own ⋯ overflow menu (issue #326)
			// carries the same entries their card's own overflow panel
			// would (Open original/Where this went/Share for a Mark; Open
			// original/Share/Unsubscribe for a subscription post), plus
			// this screen's own trailing "Refresh content" entry
			// (renderRefreshContentToggle()) — found only here, never on a
			// Timeline card, replacing the old standalone text-link button
			// this screen used to render below the loaded content.
			const isMark = !!(view && 'mark' === view.kind);
			const siteLabel = isMark ? config.siteTitle || __('Site', 'daymark') : subscriptionSiteLabel(item);
			const stats = isMark
				? renderItemStats(item)
				: renderSubscriptionItemStats(item, renderRefreshContentToggle(item));
			// Recomputed here (not threaded back out of renderItemStats()/
			// renderSubscriptionItemStats() above) to build the overflow
			// panel's own sibling markup — the same "gate the toggle and
			// the panel off the identical condition, computed twice"
			// pattern hasRouting below already uses for the routing panel.
			const overflowItems = isMark
				? markOverflowMenuItems(item)
				: subscriptionOverflowMenuItems(item, renderRefreshContentToggle(item));
			const id = esc(String(item.id || ''));
			const hasRouting = isMark && hasRoutingDetail(item);
			return `
			<header class="daymark-topbar daymark-topbar--top">
				${backLinkWithIcon(
					view && view.returnTo ? view.returnTo : '#home',
					__('Back to Timeline', 'daymark')
				)}
				<h1 class="daymark-topbar__title" tabindex="-1" data-daymark-focus>${esc(title)}</h1>
				${this.stepButtonsHtml(view)}
			</header>
			<section class="daymark-screen">
				<div class="daymark-postview" data-postview-body>
					${postSkeletonHtml(item)}
				</div>
				<div class="daymark-postview-meta">
					${isMark ? renderMarkDetails(item) : ''}
					${renderCardTimestampRow(item, siteLabel)}
					${isMark ? '' : '<p class="daymark-engagement-note" data-engagement-note hidden></p>'}
					${hasRouting ? `<div class="daymark-recent__routing" data-routing-panel="${id}" hidden></div>` : ''}
				</div>
				${isMark ? '' : this.repliesSectionHtml()}
				<div class="daymark-postview-footer" role="toolbar" aria-label="${esc(__('Post actions', 'daymark'))}">
					<div class="daymark-postview-footer__bar">${stats}</div>
					${renderOverflowPanel(item, overflowItems, isMark ? '' : unsubscribeConfirmMarkup(item))}
				</div>
			</section>`;
		},

		// The meta row's Like/Repost/Bookmark/"open original"/Share/Routing/
		// "Refresh content" toggles (rendered in render() below the post
		// body — never touched by load() below) get the exact same
		// click handling (onFeedListClick()) every Timeline card already
		// shares; they're real buttons, so the keyboard needs nothing extra — including the
		// "Refresh content" icon, which calls this.load(true) via
		// refreshSubscriptionPost() the same way a Timeline card's own
		// toggles reach back into their screen.
		bindEvents() {
			root.querySelectorAll('[data-postview-step]').forEach((button) =>
				button.addEventListener('click', () =>
					this.step(Number(button.getAttribute('data-postview-step')))
				)
			);
			root.querySelectorAll('.daymark-postview-meta, .daymark-postview-footer').forEach((el) =>
				el.addEventListener('click', (event) => onFeedListClick(this, event))
			);
			const thread = root.querySelector('[data-thread]');
			if (thread) {
				thread.addEventListener('click', (event) => {
					if (event.target.closest('[data-thread-show], [data-thread-retry]')) {
						this.loadReplies();
					}
				});
			}
			bindDismissible(this, [itemMenusDismissEntry()]);
		},

		// Previous (the newer post above this one on the list it was
		// opened from) and Next (the older one below). Omitted when the
		// view came from a list of one; a button with nothing to step to
		// stays visible but disabled, so the pair never shifts the title.
		stepButtonsHtml(view) {
			const list = view && view.list;
			const items = list && Array.isArray(list.items) ? list.items : [];
			if (!view || (items.filter(postViewSteppable).length < 2 && !postViewHasMore(list))) {
				return '';
			}
			const button = (direction, label, glyph) => {
				const disabled =
					!postViewNeighbor(items, view.item, direction) && !(direction > 0 && postViewHasMore(list));
				return `<button type="button" class="daymark-iconbtn daymark-postview-step" data-postview-step="${direction}" aria-label="${esc(
					label
				)}" title="${esc(label)}"${disabled ? ' disabled' : ''}>${glyph}</button>`;
			};
			return `<div class="daymark-postview-steps">${button(
				-1,
				__('Previous post', 'daymark'),
				CHEVRON_UP_GLYPH
			)}${button(1, __('Next post', 'daymark'), CHEVRON_DOWN_GLYPH)}</div>`;
		},

		// Swap this screen to the neighboring post. At the last loaded post,
		// Next first loads the list's next page (or waits for the one
		// prefetch() already started). Back still returns to the list, now
		// at the post shown last: the saved list snapshot's anchor moves to
		// that post's card.
		async step(direction) {
			const view = this.view;
			if (!view || this._stepping) {
				return;
			}
			let next = postViewNeighbor(view.list.items, view.item, direction);
			if (!next && direction > 0 && postViewHasMore(view.list)) {
				const button = root.querySelector('[data-postview-step="1"]');
				this._stepping = true;
				if (button) {
					button.setAttribute('aria-busy', 'true');
					button.classList.add('is-loading');
				}
				try {
					// A page of only Drafts adds nothing to step to; keep going.
					while (!next && postViewHasMore(view.list)) {
						await loadMorePostViewList(view.list);
						next = postViewNeighbor(view.list.items, view.item, direction);
					}
				} catch (err) {
					announce(__('Couldn’t load more posts. Try again.', 'daymark'));
				} finally {
					this._stepping = false;
					if (button && button.isConnected) {
						button.removeAttribute('aria-busy');
						button.classList.remove('is-loading');
						if (!next && !postViewHasMore(view.list)) {
							button.disabled = true;
						}
					}
				}
				// The reader left the post view while the page loaded.
				if (this.view !== view || (button && !root.contains(button))) {
					return;
				}
			}
			if (!next) {
				return;
			}
			if (feedSnapshot && feedSnapshot.hash === view.returnTo) {
				feedSnapshot.anchorSelector = timelineCardSelector(next);
			}
			pendingPostView = {
				kind: 'subscription_post' === next.item_type ? 'sub' : 'mark',
				item: next,
				returnTo: view.returnTo,
				list: view.list,
			};
			window.scrollTo(0, 0);
			navigate('#post');
			// showScreen() focused the new title. A keyboard user stepping
			// through posts keeps their place on the same button instead,
			// once the title has been announced.
			const same = root.querySelector('[data-postview-step="' + direction + '"]');
			if (same && !same.disabled && document.activeElement !== same) {
				requestAnimationFrame(() => same.focus({ preventScroll: true }));
			}
		},

		// showScreen()'s own guard already redirects a direct/refreshed
		// #post with no pending hand-off back to Home before this ever
		// runs — same trust its #success guard gets from its
		// own render()/init(). _byMarkId/_bySubId (the same pair every
		// feed-list screen keeps — see rememberItem()) hold just this one
		// item, so the meta row's toggles (toggleLike()/toggleRepost()/
		// shareItem(), all of which look an item up by id) work here
		// exactly as they do on a Timeline card.
		async init() {
			this.view = pendingPostView;
			pendingPostView = null;
			this._byMarkId = new Map();
			this._bySubId = new Map();
			rememberItem(this, this.view.item);
			teardownLikeAvailabilityObserver(this);
			if ('sub' === this.view.kind) {
				// One request says whether Like and Comment reach this post's
				// site, and why not when either can't (issue #561).
				this.loadEngagement();
			} else {
				observeLikeAvailability(this, root.querySelector('.daymark-postview-footer'));
			}
			this.prefetch();
			// Opened from a notification or push about a reply: load the
			// replies alongside the post. Replies already loaded this
			// session show again straight away.
			if ('sub' === this.view.kind && (this.view.showReplies || this.view.item._replies)) {
				this.loadReplies();
			}
			await this.load(false);
		},

		// Asks the site whether Like and Comment can reach this followed
		// post's own site. Hides an undeliverable Like, primes the Comment
		// pre-check so a tap doesn't ask again, and shows the note saying
		// why (with a link to the fix for someone allowed to make it). If
		// the request fails, Like falls back to its own lazy check.
		async loadEngagement() {
			const view = this.view;
			const item = view.item;
			let result;
			try {
				result = await apiGet('subscription-posts/' + item.id + '/engagement');
			} catch (err) {
				if (this.view === view) {
					observeLikeAvailability(this, root.querySelector('.daymark-postview-footer'));
				}
				return;
			}
			if (this.view !== view || !result) {
				return;
			}
			if (result.like) {
				item.like_available = !!result.like.available;
				if (!item.like_available) {
					removeLikeToggles(String(item.id));
				}
			}
			if (result.comment && result.comment.method) {
				item.commentTarget = result.comment;
			}
			const slot = root.querySelector('[data-engagement-note]');
			if (slot && result.note) {
				slot.innerHTML = engagementNoteHtml(result.note);
				slot.hidden = false;
			}
		},

		// On the last loaded post, start loading the list's next page now,
		// so Next is ready by the time the reader has read this one. A
		// failure here is silent; tapping Next tries again.
		prefetch() {
			const view = this.view;
			if (
				!view ||
				!view.list ||
				postViewNeighbor(view.list.items, view.item, 1) ||
				!postViewHasMore(view.list)
			) {
				return;
			}
			loadMorePostViewList(view.list).catch(() => {});
		},

		// `forceRefresh` only ever applies to a subscription post — a Mark
		// or ordinary post's own content has no separate cached-vs-live
		// state to force past (loadMarkExpandHtml() always reads straight
		// from this site's own database).
		async load(forceRefresh) {
			const body = root.querySelector('[data-postview-body]');
			if (!body) {
				return;
			}
			const { kind, item } = this.view;
			// render() already drew the placeholder; "Refresh content" and a
			// retry draw it again.
			if (!body.querySelector('.daymark-skeleton')) {
				body.innerHTML = postSkeletonHtml(item);
			}
			const picture = body.querySelector('[data-skeleton-picture]');
			const size = pictureSizes.get(item.featured_image_url || item.thumbnail);
			if (picture && size) {
				picture.style.aspectRatio = `${size.width} / ${size.height}`;
			}
			try {
				const html =
					'sub' === kind
						? await fetchSubscriptionExpandBody(item, forceRefresh)
						: await loadMarkExpandHtml(item);
				if (body.isConnected) {
					body.innerHTML = html || expandErrorHtml();
					// A Featured Content gallery's slider (assets/featured-content.js,
					// loaded by the app shell) only scans the page once, at load.
					if (window.daymarkFeaturedGallery) {
						body.querySelectorAll('[data-daymark-gallery]').forEach((gallery) =>
							window.daymarkFeaturedGallery.init(gallery)
						);
					}
					this.maybeLoadOembedPreview(kind, item, body);
					this.maybeShowFeaturedLinkPreview(kind, item, body);
				}
			} catch (err) {
				if (body.isConnected) {
					body.innerHTML = expandErrorHtml();
				}
			}
			// Shown even when the post's own page couldn't load: what it
			// replies to comes from the Timeline data, not from that page.
			if (body.isConnected) {
				this.maybeShowInteractionContext(kind, item, body);
				this.maybeShowListenPlayer(kind, item, body);
			}
		},

		// Read to me: a Listen button at the very top of the post, shown
		// when the site owner turned it on and the AI provider can make
		// speech (config.speech.available), and only when the loaded post
		// has text to read. Nothing is sent until the button is tapped. The
		// server makes the audio once and saves it, so a later tap (or
		// another reader) gets the saved file. The answer is also kept on
		// the item, so reopening this post in the same session shows the
		// player straight away.
		maybeShowListenPlayer(kind, item, body) {
			if (!config.speech || !config.speech.available || !item.id) {
				return;
			}
			const text = (body.querySelector('.daymark-expand-content') || body).textContent || '';
			if (!text.trim()) {
				return;
			}
			const player = document.createElement('div');
			player.className = 'daymark-listen';
			body.prepend(player);
			if (item._speech) {
				this.showListenAudio(player, item._speech, false);
				return;
			}
			player.innerHTML = `<button type="button" class="daymark-btn daymark-btn--secondary daymark-listen__start" data-listen-start>${statIcon(
				LISTEN_GLYPH
			)}<span>${esc(__('Listen to this post', 'daymark'))}</span></button><p class="daymark-listen__status" role="status"></p>`;
			const button = player.querySelector('[data-listen-start]');
			const status = player.querySelector('.daymark-listen__status');
			button.addEventListener('click', async () => {
				if (!navigator.onLine) {
					status.textContent = __("You're offline. Listening needs a connection.", 'daymark');
					return;
				}
				button.disabled = true;
				button.querySelector('span').textContent = __('Making audio…', 'daymark');
				status.textContent = __('Making an audio version of this post. This can take a little while.', 'daymark');
				const base = 'sub' === kind ? 'subscription-posts/' : 'marks/';
				try {
					const result = await apiPost(base + item.id + '/speech', {});
					if (!result || !result.url) {
						throw new Error('no audio');
					}
					item._speech = { url: String(result.url), truncated: !!result.truncated };
					if (player.isConnected) {
						this.showListenAudio(player, item._speech, true);
					}
				} catch (err) {
					if (!player.isConnected) {
						return;
					}
					button.disabled = false;
					button.querySelector('span').textContent = __('Try again', 'daymark');
					status.textContent =
						err && 429 === err.status
							? __("You've made a lot of audio recently. Try again in a few minutes.", 'daymark')
							: (err && err.message && 'no audio' !== err.message ? err.message : '') ||
							  __("Couldn't make an audio version of this post.", 'daymark');
				}
			});
		},

		// Swap the Listen button for the browser's own audio player. Starts
		// playing when the reader just asked for it; a browser that blocks
		// that still shows the controls to tap.
		showListenAudio(player, speech, autoplay) {
			player.innerHTML = `<audio class="daymark-listen__audio" controls preload="${
				autoplay ? 'auto' : 'none'
			}" src="${esc(speech.url)}" aria-label="${esc(__('Audio version of this post', 'daymark'))}"></audio>${
				speech.truncated
					? `<p class="daymark-listen__note">${esc(__('Reads the first part of this post.', 'daymark'))}</p>`
					: ''
			}`;
			if (autoplay) {
				const audio = player.querySelector('audio');
				const played = audio.play();
				if (played && played.catch) {
					played.catch(() => {});
				}
			}
		},

		// Replies (issue #559): a followed post's comments, read from the
		// original site when the reader asks for them. That's a WordPress
		// site's own comments, or the replies to a fediverse post. Nothing
		// is fetched until "Show replies" is tapped, or the reader came from
		// a notification or push about a reply, which loads them at once.
		// The answer is kept on the item, so coming back to this post in the
		// same session shows it again without asking the site twice.
		repliesSectionHtml() {
			return `<section class="daymark-thread" data-thread aria-labelledby="daymark-thread-heading">
				<h2 class="daymark-section-heading daymark-thread__heading" id="daymark-thread-heading">${esc(
					__('Replies', 'daymark')
				)}</h2>
				<div class="daymark-thread__body" data-thread-body>
					<button type="button" class="daymark-btn daymark-btn--secondary daymark-thread__show" data-thread-show>${statIcon(
						COMMENT_GLYPH
					)}<span>${esc(__('Show replies', 'daymark'))}</span></button>
				</div>
			</section>`;
		},

		async loadReplies() {
			const item = this.view && this.view.item;
			const body = root.querySelector('[data-thread-body]');
			if (!item || !item.id || !body) {
				return;
			}
			// aria-busy marks a copy of the screen that is waiting for a
			// request, so it comes off whenever this shows something else.
			if (item._replies) {
				body.removeAttribute('aria-busy');
				body.innerHTML = this.repliesHtml(item._replies, item);
				return;
			}
			if (!navigator.onLine) {
				body.removeAttribute('aria-busy');
				body.innerHTML = this.repliesErrorHtml(__("You're offline. Replies need a connection.", 'daymark'));
				return;
			}
			body.setAttribute('aria-busy', 'true');
			body.innerHTML = `<p class="daymark-loading"><span class="daymark-spinner" aria-hidden="true"></span> ${esc(
				__('Loading replies…', 'daymark')
			)}</p>`;
			// One request per post at a time, kept here rather than on the
			// item (items are stored in IndexedDB with a bookmark, which
			// can't hold a promise). Stepping away and back while it runs
			// waits for the same request, unless a comment was sent since
			// it started (forgetReplies()): then a new request replaces it.
			this._repliesRequests = this._repliesRequests || new Map();
			const key = String(item.id);
			let entry = this._repliesRequests.get(key);
			if (!entry || entry.stale) {
				const previous = entry;
				entry = {
					request: apiGet('subscription-posts/' + item.id + '/replies'),
					stale: false,
					replaced: false,
				};
				if (previous) {
					previous.replaced = true;
				}
				const started = entry;
				this._repliesRequests.set(key, started);
				const done = () => {
					if (this._repliesRequests.get(key) === started) {
						this._repliesRequests.delete(key);
					}
				};
				started.request.then(done, done);
			}
			let html = '';
			let message = '';
			try {
				const result = await entry.request;
				if (entry.replaced) {
					// The request that replaced this one shows its answer.
					return;
				}
				if (!result || 'error' === result.status) {
					message = __("The original site didn't answer. Try again in a minute.", 'daymark');
					html = this.repliesErrorHtml(message);
				} else {
					// A list from before a comment is shown when nothing
					// replaced its request, but not kept.
					if (!entry.stale) {
						item._replies = result;
					}
					html = this.repliesHtml(result, item);
					message = this.repliesSummary(result);
				}
			} catch (err) {
				if (entry.replaced) {
					return;
				}
				message =
					err && 429 === err.status
						? __("You've opened a lot of posts recently. Try again in a few minutes.", 'daymark')
						: __("Couldn't load the replies.", 'daymark');
				html = this.repliesErrorHtml(message);
			}
			// Fill whichever copy of this post's screen is showing now; the
			// reader may have stepped to another post meanwhile.
			const current = root.querySelector('[data-thread-body]');
			if (!current || !this.view || this.view.item !== item) {
				return;
			}
			// A list from before a comment fills only a copy that is still
			// waiting for it. A copy drawn since shows Show replies, which
			// asks the site again.
			if (entry.stale && 'true' !== current.getAttribute('aria-busy')) {
				return;
			}
			current.removeAttribute('aria-busy');
			current.innerHTML = html;
			announce(message);
		},

		// A comment was just sent on this followed post, so replies loaded
		// from before it, or still loading, don't have it. The next look
		// asks the site again.
		forgetReplies(id, item) {
			if (item) {
				delete item._replies;
			}
			const entry = this._repliesRequests && this._repliesRequests.get(String(id));
			if (entry) {
				entry.stale = true;
			}
		},

		// What a screen reader hears once the replies have loaded.
		repliesSummary(result) {
			const count = Array.isArray(result.replies) ? result.replies.length : 0;
			if ('unsupported' === result.status) {
				return __("This site doesn't share its replies with Daymark.", 'daymark');
			}
			if (!count) {
				return __('No replies yet.', 'daymark');
			}
			return sprintf(
				/* translators: %d: number of replies shown */
				_n('%d reply', '%d replies', count, 'daymark'),
				count
			);
		},

		repliesErrorHtml(message) {
			return `<p class="daymark-thread__note">${esc(
				message
			)}</p><button type="button" class="daymark-btn daymark-btn--text" data-thread-retry>${esc(
				__('Try again', 'daymark')
			)}</button>`;
		},

		repliesHtml(result, item) {
			const replies = Array.isArray(result.replies) ? result.replies : [];
			const url = result.url || item.permalink || '';
			const original = url
				? `<a class="daymark-thread__original" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(
						__('See replies on the original site', 'daymark')
				  )}</a>`
				: '';
			if ('unsupported' === result.status || !replies.length) {
				return `<p class="daymark-thread__note">${esc(this.repliesSummary(result))}</p>${original}`;
			}
			const total = Math.max(Number(result.total) || 0, replies.length);
			const more =
				total > replies.length
					? `<p class="daymark-thread__note">${esc(
							sprintf(
								/* translators: 1: number of replies shown, 2: number of replies the original site has */
								_n('Showing %1$d of %2$d reply.', 'Showing %1$d of %2$d replies.', total, 'daymark'),
								replies.length,
								total
							)
					  )}</p>`
					: '';
			return this.threadListHtml(replies) + more + original;
		},

		// Replies arrive in reading order with a depth (0 to 3); a reply one
		// level deeper than the one before it opens a list inside that one,
		// so a conversation reads as nested lists.
		threadListHtml(replies) {
			let html = '<ol class="daymark-thread__list">';
			let current = 0;
			replies.forEach((reply, index) => {
				let depth = Math.min(Math.max(Number(reply.depth) || 0, 0), 3);
				if (0 === index) {
					depth = 0;
				} else if (depth > current + 1) {
					depth = current + 1;
				}
				if (index > 0) {
					if (depth === current + 1) {
						html += '<ol class="daymark-thread__list daymark-thread__list--nested">';
					} else {
						html += '</li>';
						for (let level = current; level > depth; level--) {
							html += '</ol></li>';
						}
					}
				}
				html += '<li class="daymark-thread__item">' + this.replyHtml(reply);
				current = depth;
			});
			html += '</li>';
			for (let level = current; level > 0; level--) {
				html += '</ol></li>';
			}
			return html + '</ol>';
		},

		// One reply. Its text is HTML the server already reduced to a few
		// plain tags (paragraphs, links, emphasis, lists, quotes, code),
		// with every link opening in a new tab; it's cleaned once more here
		// like any other site's HTML. "You" marks a reply Daymark sent for
		// this reader, matched by the comment ID Daymark recorded when it
		// sent it, never by name.
		replyHtml(reply) {
			const name = reply.author_name || reply.handle || __('Someone', 'daymark');
			const nameHtml = reply.author_url
				? `<a class="daymark-thread__author" href="${esc(
						reply.author_url
				  )}" target="_blank" rel="nofollow noopener noreferrer ugc">${esc(name)}</a>`
				: `<span class="daymark-thread__author">${esc(name)}</span>`;
			const avatar = reply.avatar
				? `<img class="daymark-thread__avatar" src="${esc(
						reply.avatar
				  )}" alt="" width="32" height="32" loading="lazy" decoding="async" referrerpolicy="no-referrer">`
				: '<span class="daymark-thread__avatar daymark-thread__avatar--empty" aria-hidden="true"></span>';
			const own = reply.is_own ? `<span class="daymark-chip daymark-thread__you">${esc(__('You', 'daymark'))}</span>` : '';
			const handle =
				reply.handle && reply.author_name ? `<span class="daymark-thread__handle">${esc(reply.handle)}</span>` : '';
			const when = renderCardTimestamp(reply.date);
			const time = when
				? reply.url
					? `<a class="daymark-thread__time" href="${esc(
							reply.url
					  )}" target="_blank" rel="nofollow noopener noreferrer ugc">${when}</a>`
					: `<span class="daymark-thread__time">${when}</span>`
				: '';
			const content = `<div class="daymark-thread__content">${stripUntrustedPresentation(
				String(reply.content || '')
			)}</div>`;
			const media = Number(reply.media_count) || 0;
			return `<article class="daymark-thread__reply${reply.is_own ? ' daymark-thread__reply--own' : ''}">
				${avatar}
				<div class="daymark-thread__main">
					<p class="daymark-thread__byline">${nameHtml}${own}${handle}${time}</p>
					${
						reply.warning
							? `<details class="daymark-thread__warning"><summary>${esc(reply.warning)}</summary>${content}</details>`
							: content
					}
					${
						media
							? `<p class="daymark-thread__media">${esc(
									sprintf(
										/* translators: %d: number of photos or videos attached to a reply */
										_n(
											"%d photo or video isn't shown here.",
											"%d photos or videos aren't shown here.",
											media,
											'daymark'
										),
										media
									)
							  )}</p>`
							: ''
					}
				</div>
			</article>`;
		},

		// Best-effort link preview of a link-kind subscription post's own
		// detected outbound link — Open Graph title/excerpt/image (issue
		// #349) preferred, an oEmbed iframe/photo (issue #279) as the
		// server-side fallback for a genuine media provider — fetched
		// separately from, and never blocking, the post's own body content
		// above: plenty of links have nothing to preview, and this should
		// never turn a normal, fast-loading post view into one waiting on a
		// third-party provider. Silently does nothing on any failure (no
		// result, a network error, or the view having already navigated
		// away by the time the fetch resolves) — there is no error state
		// worth surfacing for an optional enhancement like this one.
		// A link Featured Content arrives as a bare link to the page's site
		// (Daymark_Featured_Content::render_link()). Here it becomes a
		// preview card of the linked page (image, title, description, site),
		// the same clickable card a followed post's link gets, using the
		// preview the Timeline data already carried or fetching it once. A
		// page with no Open Graph title keeps the bare link.
		async maybeShowFeaturedLinkPreview(kind, item, body) {
			const fc = item.featured_content;
			const slot = body.querySelector('.daymark-postview-featured');
			if ('mark' !== kind || !fc || 'link' !== fc.type || !fc.url || !slot) {
				return;
			}
			let preview = fc.preview;
			if (!preview) {
				try {
					const result = await apiGet('marks/' + item.id + '/featured-content-link');
					preview = result && result.preview;
					if (preview) {
						fc.preview = preview;
					}
				} catch (err) {
					return;
				}
			}
			if (!preview || !preview.title || !slot.isConnected) {
				return;
			}
			slot.innerHTML = `<a class="daymark-oembed-preview daymark-oembed-preview--link" href="${esc(
				fc.url
			)}" target="_blank" rel="noopener noreferrer">${oembedLinkPreviewInnerHtml(
				Object.assign({}, preview, { site: fc.host || '' })
			)}</a>`;
		},

		// A followed post that acts on another post — replies to it,
		// reblogs, likes, or bookmarks it, or RSVPs to an event (issue #168;
		// replies first, #479) — shows what it acts on above its own
		// content: the same sentence its card's context line uses
		// (interactionLabel()) and a plain link at once, upgraded to a
		// preview card (title, excerpt, author) once the server has resolved
		// the target page. A failed lookup keeps the plain link.
		maybeShowInteractionContext(kind, item, body) {
			const interaction = item.interaction || {};
			const label = interactionLabel(interaction);
			if ('sub' !== kind || !label || !interaction.url) {
				return;
			}
			const host = urlHostLabel(interaction.url);
			const context = document.createElement('div');
			context.className = 'daymark-reply-context';
			context.innerHTML = `<p class="daymark-reply-context__label">${esc(
				label
			)}</p><a class="daymark-reply-context__link" href="${esc(
				interaction.url
			)}" target="_blank" rel="noopener noreferrer">${esc(interaction.url)}</a>`;
			body.prepend(context);

			apiGet('subscription-posts/' + item.id + '/oembed?target=interaction')
				.then((result) => {
					const inner = oembedLinkPreviewInnerHtml(
						Object.assign({}, result || {}, { site: host })
					);
					if (!context.isConnected || !inner) {
						return;
					}
					const link = document.createElement('a');
					link.className =
						'daymark-oembed-preview daymark-oembed-preview--link daymark-reply-context__card';
					link.href = interaction.url;
					link.target = '_blank';
					link.rel = 'noopener noreferrer';
					link.innerHTML = inner;
					context.querySelector('.daymark-reply-context__link').replaceWith(link);
				})
				.catch(() => {});
		},

		maybeLoadOembedPreview(kind, item, body) {
			if ('sub' !== kind || !item.link_url || 'link' !== resolveCardKind(item)) {
				return;
			}
			apiGet('subscription-posts/' + item.id + '/oembed')
				.then((result) => {
					if (!body.isConnected || !result || !result.type) {
						return;
					}
					// A link-type preview is itself the clickable card — the
					// same "open the referenced link" affordance a reader-app
					// link card always offers — so it's a real <a>, unlike an
					// oEmbed iframe/photo (already its own interactive/
					// decorative element) which stays a plain wrapper div.
					const isLinkPreview = 'link' === result.type;
					const wrapper = document.createElement(isLinkPreview ? 'a' : 'div');
					wrapper.className = 'daymark-oembed-preview';
					if (isLinkPreview) {
						wrapper.classList.add('daymark-oembed-preview--link');
						wrapper.href = item.link_url;
						wrapper.target = '_blank';
						wrapper.rel = 'noopener noreferrer';
						// Text/image fields are already sanitized server-side
						// (Daymark_Subscription_Opengraph) — esc()'d inside
						// oembedLinkPreviewInnerHtml() (shared with a Timeline/
						// Search card's own, non-interactive rendering of the
						// same result) the same as any other server-provided
						// string this file interpolates, not because the source
						// is any less trusted than body_content already
						// rendered above.
						wrapper.innerHTML = oembedLinkPreviewInnerHtml(result);
					} else if (result.html) {
						// Built entirely server-side from an allowlist of safe
						// attributes on a single <iframe>/<img> — never a
						// provider's own raw HTML — see Daymark_Subscription_Oembed;
						// trusted the same way body_content already is above.
						wrapper.innerHTML = result.html;
					} else {
						return;
					}
					const content = body.querySelector('.daymark-expand-content');
					if (content) {
						content.after(wrapper);
					} else {
						body.prepend(wrapper);
					}
				})
				.catch(() => {});
		},
	};

	// --- Shared: folded sections ---
	//
	// A setting that's usually fine as it is. Folded, it shows only its
	// current value, so the common path stays one tap; unfolding lets the
	// person change it. The composer's Categories and Tags and the
	// Reblog screen's Title use it. `value` is HTML: escape it first.
	function foldSectionMarkup(kind, label, value, body) {
		return `
				<details class="daymark-publish-fold" data-fold="${kind}">
					<summary class="daymark-publish-fold__summary">
						<span class="daymark-publish-fold__label">${esc(label)}</span>
						<span class="daymark-publish-fold__value" data-fold-value="${kind}">${value}</span>
					</summary>
					<div class="daymark-publish-fold__body">${body}</div>
				</details>`;
	}

	// --- Screen: Reblog preview (issue #393) ---
	//
	// Replaces the old TextPromptSheet-based instant-publish flow
	// (toggleRepost()'s create branch used to open a small sheet and
	// publish immediately on Submit/Skip) with a real preview: the
	// reblogged post previewed as the embed card it will publish as, a
	// field for the reader's own thoughts, and the title folded away
	// ("Reblog: {title}" unless the reader changes it), all before the
	// Mark exists. A client-side-only screen (like #create/#post — no PHP
	// route; see Daymark_Routes::SCREENS), seeded via the one-shot
	// pendingReblog hand-off below. Publish goes through the same
	// background queue as every other Mark (publishInBackground()): the
	// screen closes at once, back to where it was opened, and a reblog
	// made offline waits on this device until the connection returns.
	// The post shows as reblogged once the site answers (markReblogged()).
	// Cancel leaves no trace, since nothing is saved before Publish.

	let pendingReblog = null;

	// Queued reblog record id → the item it reblogs, as the screen that
	// opened it had it, so its card can show as reblogged once the site
	// answers. In memory only: after a reload, the payload's own copy of
	// the item (reblogItem) is used instead.
	const pendingReblogItems = new Map();

	// The item fields a queued reblog keeps: plain text and numbers, enough
	// to show its preview again and to find its cards later.
	const REBLOG_ITEM_FIELDS = [
		'id',
		'item_type',
		'title',
		'permalink',
		'author',
		'excerpt',
		'featured_image_url',
		'site_title',
		'site_url',
	];

	function reblogItemSnapshot(item) {
		const copy = {};
		REBLOG_ITEM_FIELDS.forEach((field) => {
			const value = item ? item[field] : undefined;
			if ('string' === typeof value || 'number' === typeof value) {
				copy[field] = value;
			}
		});
		return copy;
	}

	// The title a reblog gets unless the reader changes it.
	function reblogDefaultTitle(item) {
		return sprintf(
			/* translators: %s: title of the reblogged post */
			__('Reblog: %s', 'daymark'),
			(item && (item.title || item.permalink)) || ''
		);
	}

	// What a reblog sends, in buildMarkPayload()'s shape, so the queue
	// stores, sends, and retries it like any other Mark. It names no
	// destinations or categories, so the site uses its usual ones for a
	// Note, as before.
	function buildReblogPayload(item, comment, title, status) {
		return {
			status,
			autosave: false,
			caption: comment,
			primaryType: 'note',
			title,
			transcript: null,
			aiAssistUsed: false,
			targets: [],
			categories: [],
			tags: [],
			helpers: null,
			capturedAt: null,
			location: null,
			placeName: null,
			inReplyTo: '',
			newFiles: [],
			existingAlt: {},
			existingMediaIds: [],
			repostOf: item.permalink,
			reblogAuthor: item.author || '',
			reblogItem: reblogItemSnapshot(item),
		};
	}

	// Show a post as reblogged everywhere it's on screen or kept in
	// memory, once the site has saved the reblog: the item the Reblog
	// screen was opened with, the same post in each list, a saved list
	// snapshot, the post view's hand-off, and every Reblog button for it.
	function markReblogged(permalink, item, markId, subId) {
		if (!permalink || !markId) {
			return;
		}
		const ids = new Set(subId ? [String(subId)] : []);
		const mark = (candidate) => {
			if (
				candidate &&
				'subscription_post' === candidate.item_type &&
				candidate.permalink === permalink
			) {
				candidate.reposted_mark_id = markId;
				if (candidate.id) {
					ids.add(String(candidate.id));
				}
			}
		};
		mark(item);
		[HomeScreen, ExploreScreen, MeScreen, PostScreen].forEach((screen) => {
			if (screen._bySubId instanceof Map) {
				screen._bySubId.forEach(mark);
			}
		});
		if (feedSnapshot && Array.isArray(feedSnapshot.items)) {
			feedSnapshot.items.forEach(mark);
		}
		if (pendingPostView) {
			mark(pendingPostView.item);
		}
		ids.forEach((id) => {
			root.querySelectorAll('[data-repost-toggle="' + CSS.escape(id) + '"]').forEach((trigger) => {
				setEngagementToggleState(trigger, 'repost', true, markId, null);
			});
		});
	}

	// Called once the site saves a queued record (settleSyncedRecord()).
	function markReblogSaved(recordId, payload, response) {
		const item = pendingReblogItems.get(recordId);
		pendingReblogItems.delete(recordId);
		if (!payload || !payload.repostOf || !response || !response.id) {
			return;
		}
		const saved = payload.reblogItem || {};
		markReblogged(payload.repostOf, item || saved, Number(response.id), saved.id);
	}

	// A reblog of this post still waiting in the queue, or null.
	async function findPendingReblog(permalink) {
		if (!permalink) {
			return null;
		}
		try {
			const pending = await getAllPendingMarks();
			return pending.find((record) => record.payload && record.payload.repostOf === permalink) || null;
		} catch (err) {
			return null;
		}
	}

	// Reopen a reblog that is still waiting in the queue on the Reblog
	// screen, to change it, publish it again, or discard it. One the
	// queue is sending right now can't be changed.
	function openPendingReblog(record, screen, trigger, item) {
		if (syncingPendingIds.has(record.id)) {
			if (trigger) {
				showFlashBubble(trigger, __('Your reblog of this is on its way.', 'daymark'));
			} else {
				showMessage({ key: 'reblog-sending', text: __('Your reblog is on its way.', 'daymark') });
			}
			return;
		}
		const payload = record.payload || {};
		const reblogged =
			item ||
			pendingReblogItems.get(record.id) ||
			Object.assign({}, payload.reblogItem, { permalink: payload.repostOf });
		openReblogScreen(screen || null, reblogged, trigger || null, {
			queueId: record.id,
			comment: payload.caption || '',
			title: payload.title || '',
		});
	}

	// Mirrors openPostView()'s own pendingPostView hand-off. `screen` is
	// whichever controller owns the tapped trigger (Home, Search, Explore,
	// or PostScreen). From PostScreen, its own one-shot view
	// (`screen.view`) is re-armed as `pendingPostView` straight away:
	// PostScreen.init() has already consumed the original hand-off, so
	// without this, going back to '#post' would find it empty and bounce
	// to Home through showScreen()'s guard. From a list, the list is saved
	// (saveFeedSnapshot()), so going back lands on the card you reblogged
	// rather than at the top. `resume` reopens a reblog still waiting in
	// the queue: its record id, comment, and title.
	function openReblogScreen(screen, item, trigger, resume) {
		if (screen && screen.view) {
			pendingPostView = screen.view;
		}
		if (trigger && (screen === HomeScreen || screen === ExploreScreen)) {
			const card = trigger.closest('[data-subpost], [data-expand-post]');
			if (card) {
				saveFeedSnapshot(screen, card);
			}
		}
		pendingReblog = Object.assign({ item, returnTo: window.location.hash || '#home' }, resume || {});
		navigate('#reblog');
	}

	const ReblogScreen = {
		render() {
			const hand = pendingReblog;
			const item = hand && hand.item ? hand.item : {};
			const linkText = item.title || item.permalink || '';
			const title = (hand && hand.title) || reblogDefaultTitle(item);
			const comment = (hand && hand.comment) || '';
			// Credit the author as well as the site, as the published embed's
			// caption does.
			const source = [item.author, subscriptionSiteLabel(item)].filter(Boolean).join(', ');
			// The published Reblog leads with a core/embed block, which shows
			// as the original's own embed card. This card previews it from
			// what the Timeline already has, with no extra request.
			const image = item.featured_image_url || '';
			// Reopening a reblog that's waiting in the queue offers Discard.
			const discard =
				hand && hand.queueId
					? `<button type="button" class="daymark-btn daymark-btn--text" data-action="reblog-discard">${esc(
							__('Discard reblog', 'daymark')
					  )}</button>`
					: '';
			return `
			<header class="daymark-topbar">
				${backLinkWithIcon(hand ? hand.returnTo : '#home', __('Cancel', 'daymark'))}
				<h1 class="daymark-topbar__title" tabindex="-1">${esc(__('Reblog', 'daymark'))}</h1>
			</header>
			<section class="daymark-screen">
				<div class="daymark-field">
					<div class="daymark-field__label">${esc(__('Reblogged post', 'daymark'))}</div>
					<a class="daymark-reblog-embed" href="${esc(
						item.permalink || '#'
					)}" target="_blank" rel="noopener noreferrer">
						${image ? `<img class="daymark-reblog-embed__image" src="${esc(image)}" alt="" loading="lazy">` : ''}
						<span class="daymark-reblog-embed__text">
							<span class="daymark-reblog-embed__title">${esc(linkText)}</span>
							${item.excerpt ? `<span class="daymark-reblog-embed__excerpt">${esc(item.excerpt)}</span>` : ''}
							<span class="daymark-reblog-embed__source">${esc(source)}</span>
						</span>
					</a>
				</div>
				<div class="daymark-field">
					<label class="daymark-field__label" for="daymark-reblog-comment">${esc(__('Your thoughts', 'daymark'))}</label>
					<p class="daymark-field__help" id="daymark-reblog-comment-help">${esc(
						__(
							"Say why you're sharing this. A reblog with your own words reads better and gives people something to reply to.",
							'daymark'
						)
					)}</p>
					<textarea id="daymark-reblog-comment" class="daymark-textarea" rows="4" placeholder="${esc(
						__('What do you think of it?', 'daymark')
					)}" aria-describedby="daymark-reblog-comment-help" data-reblog-comment data-daymark-focus>${esc(
						comment
					)}</textarea>
				</div>
				${foldSectionMarkup(
					'reblog-title',
					__('Title', 'daymark'),
					esc(title),
					`<label class="daymark-visually-hidden" for="daymark-reblog-title">${esc(__('Title', 'daymark'))}</label>
					<input type="text" class="daymark-input" id="daymark-reblog-title" data-reblog-title value="${esc(title)}" />`
				)}
			</section>
			<footer class="daymark-actionbar">
				<p class="daymark-status" data-reblog-status aria-live="polite"></p>
				<button type="button" class="daymark-btn daymark-btn--primary" data-action="reblog-publish">${esc(
					__('Publish', 'daymark')
				)}</button>
				${discard}
			</footer>`;
		},

		bindEvents() {
			root.querySelector('[data-action="reblog-publish"]').addEventListener('click', () => this.submit());
			// Typing anything takes the screen back out of the "no thoughts
			// yet" second-tap state (see submit()).
			root.querySelector('[data-reblog-comment]').addEventListener('input', () => this.resetNudge());
			// The folded Title row shows the title as it's typed.
			const titleField = root.querySelector('[data-reblog-title]');
			const titleValue = root.querySelector('[data-fold-value="reblog-title"]');
			titleField.addEventListener('input', () => {
				titleValue.textContent = titleField.value.trim() || this.defaultTitle;
			});
			const discard = root.querySelector('[data-action="reblog-discard"]');
			if (discard) {
				discard.addEventListener('click', () => this.discard());
			}
			// Cancel steps back to where you came from, as the browser's
			// Back would, instead of adding that screen again on top.
			const cancel = root.querySelector('.daymark-topbar .daymark-backlink');
			if (cancel) {
				cancel.addEventListener('click', (event) => {
					event.preventDefault();
					this.leave();
				});
			}
		},

		// Back to the ordinary Publish button after the nudge was shown.
		resetNudge() {
			if (!this.nudged) {
				return;
			}
			this.nudged = false;
			root.querySelector('[data-reblog-status]').textContent = '';
			root.querySelector('[data-action="reblog-publish"]').textContent = __('Publish', 'daymark');
		},

		// showScreen()'s own guard already redirects a direct/refreshed
		// #reblog with no pending hand-off back to Home before this ever
		// runs — same trust #post/#success's own guards get.
		init() {
			const hand = pendingReblog;
			this.item = hand ? hand.item : {};
			this.returnTo = hand ? hand.returnTo : '#home';
			this.queueId = hand && hand.queueId ? hand.queueId : null;
			this.defaultTitle = reblogDefaultTitle(this.item);
			this.nudged = false;
			this.sending = false;
			// showScreen() runs init() before it records the new screen, so
			// these still name the screen this was opened from.
			this.origin = currentScreen ? { hash: currentScreen, position: historyPosition } : null;
			pendingReblog = null;
		},

		async submit() {
			if (this.sending) {
				return;
			}
			const button = root.querySelector('[data-action="reblog-publish"]');
			const status = root.querySelector('[data-reblog-status]');
			const commentField = root.querySelector('[data-reblog-comment]');
			const comment = commentField.value.trim();
			const title = root.querySelector('[data-reblog-title]').value.trim() || this.defaultTitle;

			// Encouraged, not required: with nothing written, the first tap
			// asks once and the second tap reblogs anyway.
			if ('' === comment && !this.nudged) {
				this.nudged = true;
				status.textContent = __(
					'Add a line about why you are sharing this? Or tap again to reblog without one.',
					'daymark'
				);
				button.textContent = __('Reblog without comment', 'daymark');
				commentField.focus();
				return;
			}

			this.sending = true;
			button.disabled = true;
			button.textContent = __('Publishing…', 'daymark');
			status.textContent = '';
			const discard = root.querySelector('[data-action="reblog-discard"]');
			if (discard) {
				discard.disabled = true;
			}

			// Someone who can't publish on this site (a Contributor) gets a
			// draft, as from the composer's Publish.
			const needsReview = false === config.canPublish;
			const payload = buildReblogPayload(this.item, comment, title, needsReview ? 'draft' : 'publish');
			let pendingId;
			try {
				pendingId = await publishInBackground('marks', null, payload, this.queueId);
			} catch (err) {
				// This device can't queue (no IndexedDB): wait for the site.
				await this.publishDirect(payload, needsReview);
				return;
			}
			pendingReblogItems.set(pendingId, this.item);
			notePublishQueued(pendingId, { wasDraft: needsReview, needsReview, reblog: true });
			this.leave();
		},

		// Publishing on a device that can't queue: send it and wait, as
		// every reblog did before the queue.
		async publishDirect(payload, needsReview) {
			const button = root.querySelector('[data-action="reblog-publish"]');
			const status = root.querySelector('[data-reblog-status]');
			try {
				const mark = await sendMarkPayload('marks', payload, { waitForUploads: true });
				markReblogged(payload.repostOf, this.item, Number(mark.id), payload.reblogItem.id);
				onMarkSaved(mark);
				const published = 'publish' === mark.status;
				showMessage({
					key: 'reblog-direct',
					text:
						published || !needsReview
							? __('Published.', 'daymark')
							: __('Saved as a draft for an editor to publish.', 'daymark'),
					action: published ? { label: __('View', 'daymark'), run: () => viewPublishedMark(mark) } : null,
				});
				if ('#reblog' === currentScreen) {
					this.leave();
				}
			} catch (err) {
				this.sending = false;
				const message = err.message || __("Couldn't publish this reblog.", 'daymark');
				if (!button.isConnected) {
					showMessage({ key: 'reblog-direct', text: message, error: true });
					return;
				}
				status.textContent = message;
				button.disabled = false;
				button.textContent = __('Publish', 'daymark');
				this.nudged = false;
			}
		},

		// "Discard reblog", on a reblog still waiting in the queue.
		async discard() {
			if (this.sending || !this.queueId) {
				return;
			}
			this.sending = true;
			const queueId = this.queueId;
			publishNotices.delete(queueId);
			const ok = await discardSavedDraft({ queueId });
			pendingReblogItems.delete(queueId);
			refreshPendingSection();
			showMessage(
				ok
					? { key: 'reblog-discard', text: __('Reblog discarded.', 'daymark') }
					: { key: 'reblog-discard', text: __("Couldn't discard the reblog.", 'daymark'), error: true }
			);
			this.leave();
		},

		// Back to the screen the reblog was started from, stepping back
		// through history (see returnToOrigin()) so Back from there doesn't
		// return here. A saved list snapshot is kept, so a list opens on
		// the card you reblogged.
		leave() {
			const origin = this.origin;
			if (
				origin &&
				origin.hash === this.returnTo &&
				returnToOrigin(origin, this.returnTo, () => '#reblog' === currentScreen)
			) {
				return;
			}
			stampHistoryEntry(historyPosition, this.returnTo);
			showScreen(this.returnTo);
		},
	};

	// --- Composer: where a Mark goes, and Publish ---
	//
	// A Mark is published from the composer itself: there's no second
	// screen. The composer's bottom bar holds a "Where this goes" row, then
	// Save as draft and Publish. The row starts with Your site, which is
	// always included and opens the full list in a sheet
	// (DestinationsSheet), followed by one chip for each destination and
	// publishing plugin that can take this Mark, tapped on or off, the way
	// Path showed each network on its post screen. Categories and Tags are
	// folds under the caption.

	// Why a connector can't take the current Mark type, phrased by what
	// it does accept ("Needs video" for YouTube/TikTok, "Needs an image"
	// for Instagram).
	function unsupportedReason(connector) {
		const supports = Array.isArray(connector.supports) ? connector.supports : [];
		if (supports.includes('video') && !supports.includes('image')) {
			return __('Needs video', 'daymark');
		}
		if (supports.includes('image') && !supports.includes('note')) {
			return __('Needs an image', 'daymark');
		}
		return __('Unavailable', 'daymark');
	}

	function connectorSupportsType(connector, type) {
		// No declared capabilities = assume everything (defensive default).
		return !Array.isArray(connector.supports) || connector.supports.includes(type);
	}

	// The publishing plugins with a per-Mark switch (see defaultHelpers()).
	function controllableHelperList() {
		return Array.isArray(config.controllableHelpers) ? config.controllableHelpers : [];
	}

	const WHERE_LOCK_ICON =
		'<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>';
	const WHERE_MORE_ICON =
		'<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><polyline points="6 9 12 15 18 9"></polyline></svg>';
	const WHERE_CHECK_ICON =
		'<svg class="daymark-where__check" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><polyline points="20 6 9 17 4 12"></polyline></svg>';

	// The marks of the networks a sharing plugin can name (a helper's
	// `network`), drawn in the text's color. A network not listed here
	// simply gets no mark.
	const NETWORK_ICON_PATHS = {
		bluesky:
			'M12 10.8c-1.087-2.114-4.046-6.053-6.798-7.995C2.566.944 1.561 1.266.902 1.565.139 1.908 0 3.08 0 3.768c0 .69.378 5.65.624 6.479.815 2.736 3.713 3.66 6.383 3.364.136-.02.275-.039.415-.056-.138.022-.276.04-.415.056-3.912.58-7.387 2.005-2.83 7.078 5.013 5.19 6.87-1.113 7.823-4.308.953 3.195 2.05 9.271 7.733 4.308 4.267-4.308 1.172-6.498-2.74-7.078a8.741 8.741 0 0 1-.415-.056c.14.017.279.036.415.056 2.67.297 5.568-.628 6.383-3.364.246-.828.624-5.79.624-6.48 0-.688-.139-1.86-.902-2.203-.659-.299-1.664-.621-4.3 1.24C16.046 4.748 13.087 8.687 12 10.8Z',
		mastodon:
			'M23.268 5.313c-.35-2.578-2.617-4.61-5.304-5.004C17.51.242 15.792 0 11.813 0h-.03c-3.98 0-4.835.242-5.288.309C3.882.692 1.496 2.518.917 5.127.64 6.412.61 7.837.661 9.143c.074 1.874.088 3.745.26 5.611.118 1.24.325 2.47.62 3.68.55 2.237 2.777 4.098 4.96 4.857 2.336.792 4.849.923 7.256.38.265-.061.527-.132.786-.213.585-.184 1.27-.39 1.774-.753a.057.057 0 0 0 .023-.043v-1.809a.052.052 0 0 0-.02-.041.053.053 0 0 0-.046-.01 20.282 20.282 0 0 1-4.709.545c-2.73 0-3.463-1.284-3.674-1.818a5.593 5.593 0 0 1-.319-1.433.053.053 0 0 1 .066-.054c1.517.363 3.072.546 4.632.546.376 0 .75 0 1.125-.01 1.57-.044 3.224-.124 4.768-.422.038-.008.077-.015.11-.024 2.435-.464 4.753-1.92 4.989-5.604.008-.145.03-1.52.03-1.67.002-.512.167-3.63-.024-5.545zm-3.748 9.195h-2.561V8.29c0-1.309-.55-1.976-1.67-1.976-1.23 0-1.846.79-1.846 2.35v3.403h-2.546V8.663c0-1.56-.617-2.35-1.848-2.35-1.112 0-1.668.668-1.67 1.977v6.218H4.822V8.102c0-1.31.337-2.35 1.011-3.12.696-.77 1.608-1.164 2.74-1.164 1.311 0 2.302.5 2.962 1.498l.638 1.06.638-1.06c.66-.999 1.65-1.498 2.96-1.498 1.13 0 2.043.395 2.74 1.164.675.77 1.012 1.81 1.012 3.12z',
		x: 'M18.901 1.153h3.68l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.638 7.584H.474l8.6-9.83L0 1.154h7.594l5.243 6.932ZM17.61 20.644h2.039L6.486 3.24H4.298Z',
	};

	function networkIconKey(network) {
		const key = String(network || '').toLowerCase();
		return Object.prototype.hasOwnProperty.call(NETWORK_ICON_PATHS, key) ? key : '';
	}

	function networkIconMarkup(network, className, size) {
		const key = networkIconKey(network);
		return key
			? `<svg class="${className} ${className}--${key}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false"><path d="${NETWORK_ICON_PATHS[key]}"></path></svg>`
			: '';
	}

	// Your site's address as people say it: no scheme, no "www.", no
	// trailing slash ("example.com", or "example.com/blog" for a site in a
	// folder). Shown on the "Where this goes" row and sheet, so the first
	// destination reads as your own site and not just "a site".
	function siteAddressLabel() {
		try {
			const url = new URL(config.siteUrl);
			return (url.host.replace(/^www\./, '') + url.pathname).replace(/\/+$/, '');
		} catch (err) {
			return '';
		}
	}

	// The site's icon beside its address or name: the same icon your own
	// Marks carry on the Timeline (config.siteIconUrl). The lock stands in
	// when there's no icon to show.
	function siteIconMarkup(className, size) {
		return config.siteIconUrl
			? `<img class="${className}" src="${esc(config.siteIconUrl)}" alt="" width="${size}" height="${size}" />`
			: WHERE_LOCK_ICON;
	}

	const PublishControls = {
		tagEditor: null,

		// The destinations and plugins this Mark is going to, by name,
		// starting with your site.
		whereNames() {
			const type = state.primaryType;
			const address = siteAddressLabel();
			const names = [
				address
					? sprintf(
							/* translators: %s: the site's address, such as "example.com" */
							__('Your site (%s)', 'daymark'),
							address
					  )
					: __('Your site', 'daymark'),
			];
			connectors.forEach((connector) => {
				if (connectorSupportsType(connector, type) && state.targets.includes(connector.id)) {
					names.push(connector.label);
				}
			});
			controllableHelperList().forEach((helper) => {
				if (state.helpers.includes(helper.id)) {
					names.push(helper.label);
				}
			});
			return names;
		},

		whereOpenLabel() {
			return sprintf(
				/* translators: %s: a list such as "Your site (example.com), Bluesky via ATmosphere" */
				__('Where this goes: %s', 'daymark'),
				this.whereNames().join(', ')
			);
		},

		// The "Where this goes" row. Only destinations that can take this
		// type get a chip; the sheet lists the rest, with the reason.
		whereBarMarkup() {
			const type = state.primaryType;
			const address = siteAddressLabel();
			const chip = (attr, text, on, label, title, network) =>
				`<button type="button" class="daymark-where__chip" ${attr} aria-pressed="${on ? 'true' : 'false'}" aria-label="${esc(
					label
				)}"${title ? ` title="${esc(title)}"` : ''}>${WHERE_CHECK_ICON}${networkIconMarkup(
					network,
					'daymark-where__neticon',
					16
				)}<span>${esc(text)}</span></button>`;
			const connectorChips = connectors
				.filter((connector) => connectorSupportsType(connector, type))
				.map((connector) =>
					chip(
						`data-where-target="${esc(connector.id)}"`,
						connector.label,
						state.targets.includes(connector.id),
						sprintf(
							/* translators: %s: connector name */
							__('Publish to %s', 'daymark'),
							connector.label
						),
						''
					)
				)
				.join('');
			const helperChips = controllableHelperList()
				.map((helper) =>
					chip(
						`data-where-helper="${esc(helper.id)}"`,
						helper.network || helper.label,
						state.helpers.includes(helper.id),
						helper.network
							? sprintf(
									/* translators: %s: a destination such as "Bluesky via ATmosphere" */
									__('Share to %s', 'daymark'),
									helper.label
							  )
							: sprintf(
									/* translators: %s: helper plugin name */
									__('Also publish through %s', 'daymark'),
									helper.label
							  ),
						helper.network ? helper.label : '',
						helper.network
					)
				)
				.join('');
			return `
				<button type="button" class="daymark-where__site" data-where-open aria-haspopup="dialog" aria-label="${esc(
					this.whereOpenLabel()
				)}">${
					address
						? `${siteIconMarkup('daymark-where__siteicon', 20)}<bdi class="daymark-where__address">${esc(address)}</bdi>`
						: `${WHERE_LOCK_ICON}<span>${esc(__('Your site', 'daymark'))}</span>`
				}${WHERE_MORE_ICON}</button>
				${connectorChips}
				${helperChips}`;
		},

		// Redraws the row. A full redraw (the type changed, so the chips
		// may differ) keeps focus on the same chip; otherwise each chip's
		// state is updated in place.
		refreshWhereBar(rebuild) {
			const bar = root.querySelector('[data-where-bar]');
			if (!bar) {
				return;
			}
			if (rebuild) {
				const active = document.activeElement;
				let attr = null;
				let value = null;
				if (active && bar.contains(active)) {
					attr = ['data-where-open', 'data-where-target', 'data-where-helper'].find((name) =>
						active.hasAttribute(name)
					);
					value = attr ? active.getAttribute(attr) : null;
				}
				bar.innerHTML = this.whereBarMarkup();
				if (attr) {
					const next =
						Array.from(bar.querySelectorAll('[' + attr + ']')).find(
							(el) => el.getAttribute(attr) === value
						) || bar.querySelector('[data-where-open]');
					if (next) {
						next.focus();
					}
				}
				return;
			}
			bar.querySelectorAll('[data-where-target]').forEach((button) => {
				const on = state.targets.includes(button.getAttribute('data-where-target'));
				button.setAttribute('aria-pressed', on ? 'true' : 'false');
			});
			bar.querySelectorAll('[data-where-helper]').forEach((button) => {
				const on = state.helpers.includes(button.getAttribute('data-where-helper'));
				button.setAttribute('aria-pressed', on ? 'true' : 'false');
			});
			const open = bar.querySelector('[data-where-open]');
			if (open) {
				open.setAttribute('aria-label', this.whereOpenLabel());
			}
		},

		// Turns a destination on or off, from its chip or from the sheet.
		setTarget(id, on) {
			if (on) {
				if (!state.targets.includes(id)) {
					state.targets.push(id);
				}
			} else {
				state.targets = state.targets.filter((t) => t !== id);
			}
			// Your choice now: it stays when the type changes, and saves
			// send it even when it's empty.
			state.targetsTouched = true;
			this.refreshWhereBar();
			DestinationsSheet.syncInputs();
			this.refreshRememberedNote('targets');
			scheduleAutosave();
		},

		setHelper(id, on) {
			if (on) {
				if (!state.helpers.includes(id)) {
					state.helpers.push(id);
				}
			} else {
				state.helpers = state.helpers.filter((h) => h !== id);
			}
			this.refreshWhereBar();
			DestinationsSheet.syncInputs();
			scheduleAutosave();
		},

		// The sheet's full list: Your site (always on), every destination
		// (one that can't take this type is shown off, with the reason),
		// and every publishing plugin with a switch.
		destinationRowsMarkup() {
			const type = state.primaryType;
			const address = siteAddressLabel();
			const siteRow = `
				<li class="daymark-dest daymark-dest--locked">
					<span class="daymark-dest__row">
						<span class="daymark-dest__info">
							${
								address
									? `<span class="daymark-dest__site">
								${siteIconMarkup('daymark-dest__siteicon', 40)}
								<span class="daymark-dest__sitetext">
									<span class="daymark-dest__name">${esc(config.siteTitle || __('Your site', 'daymark'))}</span>
									<bdi class="daymark-dest__address">${esc(address)}</bdi>
								</span>
							</span>`
									: `<span class="daymark-dest__name">${WHERE_LOCK_ICON} ${esc(__('Your site', 'daymark'))}</span>`
							}
							<span class="daymark-chip daymark-chip--success">${esc(__('Required', 'daymark'))}</span>
						</span>
						<span class="daymark-toggle">
							<input type="checkbox" class="daymark-toggle__input" checked disabled aria-label="${esc(
								__('Your site (always included)', 'daymark')
							)}" />
							<span class="daymark-toggle__track" aria-hidden="true"></span>
						</span>
					</span>
				</li>`;

			const connectorRows = connectors.length
				? connectors
						.map((connector) => {
							const supported = connectorSupportsType(connector, type);
							const checked = supported && state.targets.includes(connector.id) ? ' checked' : '';
							const chip = supported
								? `<span class="daymark-chip ${
										connector.connected ? 'daymark-chip--success' : 'daymark-chip--muted'
								  }">${esc(connector.status_label || __('Mocked · Not connected', 'daymark'))}</span>`
								: `<span class="daymark-chip daymark-chip--muted">${esc(unsupportedReason(connector))}</span>`;
							return `
				<li class="daymark-dest${supported ? '' : ' daymark-dest--unsupported'}">
					<label class="daymark-dest__row" for="daymark-dest-${esc(connector.id)}">
						<span class="daymark-dest__info">
							<span class="daymark-dest__name">${esc(connector.label)}</span>
							${chip}
						</span>
						<span class="daymark-toggle">
							<input type="checkbox" class="daymark-toggle__input" id="daymark-dest-${esc(
								connector.id
							)}" data-connector="${esc(connector.id)}"${checked}${supported ? '' : ' disabled'} aria-label="${esc(
								supported
									? sprintf(
											/* translators: %s: connector name */
											__('Publish to %s', 'daymark'),
											connector.label
									  )
									: sprintf(
											/* translators: 1: connector name, 2: Mark type label */
											__('%1$s does not support %2$s Marks', 'daymark'),
											connector.label,
											TYPE_LABELS[type] || type
									  )
							)}" />
							<span class="daymark-toggle__track" aria-hidden="true"></span>
						</span>
					</label>
				</li>`;
						})
						.join('')
				: `
				<li class="daymark-dest daymark-dest--locked">
					<span class="daymark-dest__row"><span class="daymark-dest__info">
						<span class="daymark-recent__meta" data-reach-note>${noDestinationsNote()}</span>
					</span></span>
				</li>`;

			// A publishing plugin shares this Mark through its own flow while
			// its switch is on. Each starts where the plugin would land on
			// its own (see defaultHelpers()). When the plugin names the
			// network, the row reads as that destination: the network's mark
			// and name, the account it posts as (when the plugin says), and
			// the plugin in small print.
			const helperInfo = (helper) => {
				if (!helper.network) {
					return `
							<span class="daymark-dest__name">${esc(helper.label)}</span>
							<span class="daymark-dest__via">${esc(__('Via plugin', 'daymark'))}</span>`;
				}
				const account = helper.account
					? `<bdi class="daymark-dest__account" id="daymark-helper-account-${esc(helper.id)}">${esc(helper.account)}</bdi>`
					: '';
				return `
							<span class="daymark-dest__name">${esc(helper.network)}</span>
							${account}
							<span class="daymark-dest__via">${esc(
								sprintf(
									/* translators: %s: the plugin that shares a Mark to a network, such as ATmosphere. Shown in small print under the network's name. */
									__('via %s', 'daymark'),
									helper.plugin || helper.label
								)
							)}</span>`;
			};
			const helperRows = controllableHelperList()
				.map(
					(helper) => `
				<li class="daymark-dest">
					<label class="daymark-dest__row" for="daymark-helper-${esc(helper.id)}">
						${networkIconMarkup(helper.network, 'daymark-dest__neticon', 28)}
						<span class="daymark-dest__info">${helperInfo(helper)}
						</span>
						<span class="daymark-toggle">
							<input type="checkbox" class="daymark-toggle__input" id="daymark-helper-${esc(
								helper.id
							)}" data-helper="${esc(helper.id)}"${state.helpers.includes(helper.id) ? ' checked' : ''}${
						helper.network && helper.account
							? ` aria-describedby="daymark-helper-account-${esc(helper.id)}"`
							: ''
					} aria-label="${esc(
						helper.network
							? sprintf(
									/* translators: %s: a destination such as "Bluesky via ATmosphere" */
									__('Share to %s', 'daymark'),
									helper.label
							  )
							: sprintf(
									/* translators: %s: helper plugin name */
									__('Also publish through %s', 'daymark'),
									helper.label
							  )
					)}" />
							<span class="daymark-toggle__track" aria-hidden="true"></span>
						</span>
					</label>
				</li>`
				)
				.join('');

			return siteRow + connectorRows + helperRows;
		},

		// Plugins that share every Mark on their own, with no per-Mark
		// switch (Jetpack Social, say).
		helpersNoteMarkup() {
			const helpers = config.publishHelpers || [];
			if (!Array.isArray(helpers) || !helpers.length) {
				return '';
			}
			const names = helpers.map((h) => esc(h.label)).join(', ');
			return `<p class="daymark-helpers-note">${sprintf(
				esc(
					/* translators: %s: list of publishing helper plugin names */
					__('Your site’s publishing tools will also share this Mark, per their own settings: %s.', 'daymark')
				),
				`<strong>${names}</strong>`
			)}</p>`;
		},

		// Whether the Categories fold is shown at all: only when the site
		// offers a real choice beyond its single default category (a lone
		// "Uncategorized" is just the fallback and needs no switch).
		categoriesShown() {
			return siteCategories.some((c) => c.id !== config.defaultCategory);
		},

		categorySubnote() {
			return sprintf(
				/* translators: %s: Mark type label (e.g. "Image") */
				esc(__('Saved as the default for %s Marks — change it any time.', 'daymark')),
				esc(TYPE_LABELS[state.primaryType] || __('these', 'daymark'))
			);
		},

		categoriesFoldMarkup() {
			if (!this.categoriesShown()) {
				return '';
			}
			const items = siteCategories
				.map(
					(cat) => `
				<li class="daymark-dest">
					<label class="daymark-dest__row" for="daymark-cat-${esc(cat.id)}">
						<span class="daymark-dest__info">
							<span class="daymark-dest__name">${esc(cat.name)}</span>
						</span>
						<span class="daymark-toggle">
							<input type="checkbox" class="daymark-toggle__input" id="daymark-cat-${esc(cat.id)}" data-category="${esc(
						cat.id
					)}"${state.categories.includes(cat.id) ? ' checked' : ''} aria-label="${esc(
						sprintf(
							/* translators: %s: category name */
							__('File under %s', 'daymark'),
							cat.name
						)
					)}" />
							<span class="daymark-toggle__track" aria-hidden="true"></span>
						</span>
					</label>
				</li>`
				)
				.join('');
			return foldSectionMarkup(
				'categories',
				__('Categories', 'daymark'),
				this.categorySummary(),
				`<p class="daymark-publish-subnote" data-category-subnote>${this.categorySubnote()}</p>
				<p class="daymark-publish-subnote" data-remembered-note="categories" hidden></p>
				<ul class="daymark-destlist">${items}</ul>`
			);
		},

		tagsFoldMarkup() {
			return foldSectionMarkup(
				'tags',
				__('Tags', 'daymark'),
				this.tagSummary(),
				tagEditorMarkup('daymark-publish', __('Tags', 'daymark'), true)
			);
		},

		// Publish later (see "Publish later" above): Now, or Later with the
		// phone's own date and time picker. Only for someone who can
		// publish; anyone else's Mark waits for an editor anyway.
		whenFoldMarkup() {
			if (false === config.canPublish) {
				return '';
			}
			const later = state.publishLater;
			const set = later && state.publishAt ? parseDate(state.publishAt) : null;
			const option = (value, label, checked) =>
				`<label class="daymark-when__option"><input type="radio" class="daymark-when__radio" name="daymark-when" value="${value}"${
					checked ? ' checked' : ''
				} /><span>${esc(label)}</span></label>`;
			const fold = foldSectionMarkup(
				'when',
				_x('When', 'when a Mark is published', 'daymark'),
				this.whenSummary(),
				`<div class="daymark-when" role="radiogroup" aria-label="${esc(__('When to publish', 'daymark'))}">
					${option('now', _x('Now', 'when to publish', 'daymark'), !later)}
					${option('later', _x('Later', 'when to publish', 'daymark'), later)}
				</div>
				<div class="daymark-when__later" data-when-later${later ? '' : ' hidden'}>
					<label class="daymark-visually-hidden" for="daymark-publish-at">${esc(
						__('Date and time to publish', 'daymark')
					)}</label>
					<input type="datetime-local" id="daymark-publish-at" class="daymark-input daymark-when__input" data-publish-at value="${esc(
						set ? dateToFieldValue(set) : ''
					)}" min="${esc(dateToFieldValue(new Date()))}" />
					<p class="daymark-publish-subnote">${esc(
						__('It publishes then, and goes to the same places it would now.', 'daymark')
					)}</p>
				</div>`
			);
			// Opened from "Change" or "Change time": unfolded, ready to move.
			const open = composerOpenWhen;
			composerOpenWhen = false;
			return open ? fold.replace('<details ', '<details open ') : fold;
		},

		whenSummary() {
			const set = state.publishLater && state.publishAt ? parseDate(state.publishAt) : null;
			return esc(set ? scheduleSummary(set) : _x('Now', 'when to publish', 'daymark'));
		},

		// The main button: Schedule once Later is picked.
		publishLabel() {
			return state.publishLater && false !== config.canPublish
				? _x('Schedule', 'button: publish a Mark at a later time', 'daymark')
				: __('Publish', 'daymark');
		},

		// After the When fold changes: its summary and the main button.
		refreshWhen() {
			const value = root.querySelector('[data-fold-value="when"]');
			if (value) {
				value.innerHTML = this.whenSummary();
			}
			const button = root.querySelector('[data-action="publish"]');
			if (button && !button.disabled) {
				button.textContent = this.publishLabel();
			}
		},

		bindWhen() {
			const fold = root.querySelector('[data-fold="when"]');
			if (!fold) {
				return;
			}
			const input = fold.querySelector('[data-publish-at]');
			const laterBox = fold.querySelector('[data-when-later]');
			fold.querySelectorAll('input[name="daymark-when"]').forEach((radio) => {
				radio.addEventListener('change', () => {
					if (!radio.checked) {
						return;
					}
					state.publishLater = 'later' === radio.value;
					laterBox.hidden = !state.publishLater;
					if (state.publishLater) {
						input.min = dateToFieldValue(new Date());
						// A time that has passed starts over.
						if (!scheduledDate(fieldValueToIso(input.value))) {
							input.value = dateToFieldValue(defaultPublishTime());
						}
						state.publishAt = fieldValueToIso(input.value);
					}
					this.refreshWhen();
				});
			});
			const onTime = () => {
				state.publishAt = fieldValueToIso(input.value);
				this.refreshWhen();
			};
			input.addEventListener('input', onTime);
			input.addEventListener('change', onTime);
		},

		// The categories this Mark will be filed under, by name. With none
		// picked, WordPress files it under the site's default category.
		categorySummary() {
			const names = siteCategories.filter((c) => state.categories.includes(c.id)).map((c) => c.name);
			let summary;
			if (names.length) {
				summary = esc(names.join(', '));
			} else {
				const fallback = siteCategories.find((c) => c.id === config.defaultCategory);
				summary = fallback ? esc(fallback.name) : esc(__('None', 'daymark'));
			}
			return this.rememberedChoices().categories
				? `${summary} <span class="daymark-publish-fold__note">${esc(__('Your last choice', 'daymark'))}</span>`
				: summary;
		},

		tagSummary() {
			if (!state.tags.length) {
				return esc(__('None', 'daymark'));
			}
			const list = esc(state.tags.join(', '));
			return state.tagsAutoSuggested
				? `${list} <span class="daymark-publish-fold__note">${esc(__('Suggested by AI', 'daymark'))}</span>`
				: list;
		},

		refreshFoldValue(kind) {
			const value = root.querySelector(`[data-fold-value="${kind}"]`);
			if (value) {
				value.innerHTML = 'tags' === kind ? this.tagSummary() : this.categorySummary();
			}
		},

		// Redraw the Tags section after the tags change somewhere else (a
		// quiet AI suggestion landing, or AI Assist's Accept All).
		refreshTags() {
			if (this.tagEditor && root.querySelector('[data-fold="tags"]')) {
				this.tagEditor.render();
				this.refreshFoldValue('tags');
			}
		},

		// The type changed, or its defaults were just applied: redraw
		// everything that depends on it.
		refreshSelection() {
			this.refreshWhereBar(true);
			root.querySelectorAll('[data-category]').forEach((input) => {
				input.checked = state.categories.includes(Number(input.getAttribute('data-category')));
			});
			const subnote = root.querySelector('[data-category-subnote]');
			if (subnote) {
				subnote.innerHTML = this.categorySubnote();
			}
			this.refreshFoldValue('categories');
			this.refreshRememberedNote('categories');
			if (DestinationsSheet.isOpen()) {
				DestinationsSheet.refresh();
			}
		},

		// Which of the current choices are a remembered choice that differs
		// from the site's defaults. Only for a new Mark: a reopened draft
		// keeps its own saved choices. A choice the person has since changed
		// no longer counts, since it isn't the remembered one.
		rememberedChoices() {
			if (state.selectionLoaded) {
				return { targets: false, categories: false };
			}
			const type = state.primaryType;
			const supported = (ids) =>
				ids.filter((id) => {
					const connector = connectors.find((c) => c.id === id);
					return connector && connectorSupportsType(connector, type);
				});
			const remembered = supported(defaultTargetsFor(type));
			const site = supported(siteTargetsFor(type));
			const targets =
				connectors.length > 0 &&
				!sameIdSet(remembered, site) &&
				sameIdSet(supported(state.targets), remembered);
			const rememberedCats = defaultCategoriesFor(type);
			const categories =
				this.categoriesShown() &&
				!sameIdSet(rememberedCats, siteCategoriesFor(type)) &&
				sameIdSet(state.categories, rememberedCats);
			return { targets, categories };
		},

		// "Starting from your last destinations for Image Marks. Use site
		// defaults" — shown while a remembered choice is in use and differs
		// from the site's defaults, so a one-off change never silently
		// sticks. The destinations note is in the sheet, the categories
		// note in the Categories fold.
		refreshRememberedNote(kind) {
			const scope = 'targets' === kind ? DestinationsSheet.isOpen() && DestinationsSheet.el : root;
			const note = scope ? scope.querySelector(`[data-remembered-note="${kind}"]`) : null;
			if (!note) {
				return;
			}
			if (!this.rememberedChoices()[kind]) {
				note.hidden = true;
				note.textContent = '';
				return;
			}
			const label = TYPE_LABELS[state.primaryType] || state.primaryType;
			const text =
				'targets' === kind
					? /* translators: %s: Mark type label, e.g. "Image" */
					  __('Starting from your last destinations for %s Marks.', 'daymark')
					: /* translators: %s: Mark type label, e.g. "Image" */
					  __('Starting from your last categories for %s Marks.', 'daymark');
			note.innerHTML = `${esc(sprintf(text, label))} <button type="button" class="daymark-btn--text" data-use-site-defaults>${esc(
				__('Use site defaults', 'daymark')
			)}</button>`;
			note.hidden = false;
			note.querySelector('[data-use-site-defaults]').addEventListener('click', () => this.useSiteDefaults(kind));
		},

		// Switch this Mark's destinations or categories to the site's
		// defaults. Saving then remembers them for the type, the same as
		// any other choice.
		useSiteDefaults(kind) {
			if ('targets' === kind) {
				state.targets = siteTargetsFor(state.primaryType);
				state.targetsTouched = true;
				this.refreshWhereBar();
				DestinationsSheet.syncInputs();
			} else {
				state.categories = siteCategoriesFor(state.primaryType);
				state.categoriesTouched = true;
				root.querySelectorAll('[data-category]').forEach((input) => {
					input.checked = state.categories.includes(Number(input.getAttribute('data-category')));
				});
				this.refreshFoldValue('categories');
			}
			this.refreshRememberedNote(kind);
			announce(__('Switched to the site defaults.', 'daymark'));
			// The button just went away with its note: keep focus nearby.
			const anchor =
				'targets' === kind
					? DestinationsSheet.isOpen() && DestinationsSheet.el.querySelector('#daymark-where-title')
					: root.querySelector('[data-fold="categories"] summary');
			if (anchor) {
				anchor.focus();
			}
			scheduleAutosave();
		},

		// Wires up the row, the folds, and the two buttons. Called from
		// CreateScreen.bindEvents().
		bind() {
			const bar = root.querySelector('[data-where-bar]');
			if (bar) {
				bar.addEventListener('click', (event) => {
					const button = event.target.closest('button');
					if (!button || !bar.contains(button)) {
						return;
					}
					if (button.hasAttribute('data-where-open')) {
						DestinationsSheet.show(button);
					} else if (button.hasAttribute('data-where-target')) {
						this.setTarget(
							button.getAttribute('data-where-target'),
							'true' !== button.getAttribute('aria-pressed')
						);
					} else if (button.hasAttribute('data-where-helper')) {
						this.setHelper(
							button.getAttribute('data-where-helper'),
							'true' !== button.getAttribute('aria-pressed')
						);
					}
				});
			}

			root.querySelectorAll('[data-category]').forEach((input) => {
				input.addEventListener('change', () => {
					const id = Number(input.getAttribute('data-category'));
					if (input.checked) {
						if (!state.categories.includes(id)) {
							state.categories.push(id);
						}
					} else {
						state.categories = state.categories.filter((c) => c !== id);
					}
					state.categoriesTouched = true;
					this.refreshFoldValue('categories');
					this.refreshRememberedNote('categories');
					scheduleAutosave();
				});
			});

			const tagFieldset = root.querySelector('[data-fold="tags"] .daymark-tags');
			this.tagEditor = tagFieldset
				? bindTagEditor(tagFieldset, {
						getTags: () => state.tags,
						setTags: (tags) => {
							state.tags = tags;
							// Hand-edited now: a later quiet suggestion must not replace it.
							state.tagsEdited = true;
							state.tagsAutoSuggested = false;
							this.refreshFoldValue('tags');
							scheduleAutosave();
						},
						emptyText: __('No tags yet.', 'daymark'),
				  })
				: null;

			this.refreshRememberedNote('categories');
			this.bindWhen();

			root.querySelector('[data-action="publish"]').addEventListener('click', () => this.publish('publish'));
			root.querySelector('[data-action="save-draft"]').addEventListener('click', () => this.publish('draft'));
		},

		async publish(postStatus) {
			if (composerPublishing) {
				return;
			}
			const caption = root.querySelector('#daymark-caption');
			if (caption) {
				state.caption = caption.value;
			}
			const status = root.querySelector('[data-create-status]');
			if (!hasComposerContent()) {
				if (status) {
					status.textContent = __('Add media or write a caption first.', 'daymark');
				}
				return;
			}
			// Later needs a time that is still ahead. Save as draft doesn't.
			if ('publish' === postStatus && this.wantsSchedule() && !scheduledDate(state.publishAt)) {
				if (status) {
					status.textContent = __('Pick a time that is still ahead.', 'daymark');
				}
				const fold = root.querySelector('[data-fold="when"]');
				if (fold) {
					fold.open = true;
				}
				return;
			}
			composerPublishing = true;
			try {
				await this.sendPublish(postStatus);
			} finally {
				composerPublishing = false;
			}
		},

		// Whether Publish means "schedule" right now.
		wantsSchedule() {
			return state.publishLater && false !== config.canPublish;
		},

		async sendPublish(postStatus) {
			const isDraft = 'draft' === postStatus;
			// Someone who can't publish on this site (a Contributor) gets a
			// draft from the server whatever they tap, so send a draft and
			// say so, instead of claiming it was published.
			const needsReview = !isDraft && false === config.canPublish;
			const wasDraft = isDraft || needsReview;
			// Set to go out later, not now (see "Publish later").
			const scheduled = !wasDraft && this.wantsSchedule();
			const button = root.querySelector(isDraft ? '[data-action="save-draft"]' : '[data-action="publish"]');
			const otherButton = root.querySelector(isDraft ? '[data-action="publish"]' : '[data-action="save-draft"]');
			const status = root.querySelector('[data-create-status]');
			// Disable both actions and show the loading state on the button
			// itself — no separate "Publishing…" message (redundant). The
			// status line is reserved for errors below.
			button.disabled = true;
			if (otherButton) {
				otherButton.disabled = true;
			}
			button.textContent = isDraft
				? __('Saving…', 'daymark')
				: scheduled
				? __('Scheduling…', 'daymark')
				: __('Publishing…', 'daymark');
			status.textContent = '';

			// A real Publish/Save as draft supersedes any pending autosave —
			// cancel it so it can't fire mid-request against the same draft.
			// If an autosave is already in flight, wait for it first (see
			// waitForPendingAutosave()), so a first autosave that is
			// creating the draft finishes before this updates it. Autosave
			// no longer carries files (they upload on their own), so this
			// wait is short; files still uploading are finished by the
			// queue after the tap.
			clearTimeout(autosaveState.timer);
			autosaveState.timer = null;
			const generation = composerGeneration;
			await waitForPendingAutosave();
			// A Place typed just before the tap can still match a place
			// (see matchTypedPlace()).
			if ('checkin' === effectiveType()) {
				await settlePlaceSearch();
			}
			if (generation !== composerGeneration) {
				return; // The composer was cleared meanwhile; nothing left to send.
			}

			state.primaryType = effectiveType();
			// What the composer shows is what the Mark gets: send the lists
			// as they stand, even when one is empty (see selectionIsSet()).
			const payload = buildMarkPayload(needsReview ? 'draft' : postStatus, { explicit: true });
			// Editing a draft updates it in place; otherwise create.
			const path = state.editing ? 'marks/' + state.editing.id : 'marks';
			const targetId = state.editing ? state.editing.id : null;
			const targets = payload.targets.slice();
			const type = state.primaryType;

			try {
				// Queue-first: this resolves as soon as the Mark is safely on
				// this device (a fast, local IndexedDB write), not once it's
				// actually reached the server — the real request keeps going
				// in the background via syncPendingMark(). See
				// publishInBackground()'s own comment for why.
				const pendingId = await publishInBackground(path, targetId, payload, state.offlineQueueId);
				rememberSelectionLocally(payload);
				state.lastPublish = null;
				notePublishQueued(pendingId, { wasDraft, needsReview, scheduled });
				resetComposer();
				// Back to where you started, with the new Mark at the top of
				// the Timeline (its pending card until the site answers). A
				// scheduled Mark isn't there yet.
				leaveComposerAfterPublish(!wasDraft && !scheduled);
			} catch (err) {
				// Queuing itself failed (IndexedDB unavailable — old Safari
				// private mode, storage disabled, …). Fall back to waiting on
				// the real request directly rather than risk losing the Mark,
				// and show the result on the Success screen.
				try {
					const response = await sendMarkPayload(path, payload, { waitForUploads: true });
					forgetUploads(payload);
					onMarkSaved(response);
					rememberSelectionLocally(payload);
					const publish = applyServerStatus({ response, wasDraft, needsReview, targets, type });
					// Still the composer you tapped Publish in (not left, or
					// left and a new Mark started since).
					const stillHere = generation === composerGeneration && COMPOSER_SCREENS.includes(currentScreen);
					if (generation === composerGeneration) {
						resetComposer();
					}
					if (stillHere) {
						state.lastPublish = publish;
						navigate('#success');
					} else {
						// Left while it was sending: say how it went here.
						showMessage({
							key: 'publish-direct',
							text: publish.scheduled
								? __('Scheduled.', 'daymark')
								: publish.wasDraft
								? __('Saved as draft.', 'daymark')
								: __('Published.', 'daymark'),
							action:
								publish.wasDraft || publish.scheduled
									? null
									: { label: __('View', 'daymark'), run: () => viewPublishedMark(response) },
						});
					}
				} catch (err2) {
					if (generation === composerGeneration && !COMPOSER_SCREENS.includes(currentScreen)) {
						// Left while it was sending: keep it as a draft.
						composerPublishing = false;
						leaveComposer();
						return;
					}
					const message = sprintf(
						isDraft
							? /* translators: %s: error message */
								__('Save failed: %s', 'daymark')
							: /* translators: %s: error message */
								__('Publish failed: %s', 'daymark'),
						err2.message
					);
					if (!button.isConnected) {
						// Not in the composer any more: the message bar says
						// it instead.
						showMessage({ key: 'publish-direct', text: message, error: true });
						return;
					}
					button.disabled = false;
					if (otherButton) {
						otherButton.disabled = false;
					}
					button.textContent = isDraft ? __('Save as draft', 'daymark') : this.publishLabel();
					status.textContent = message;
				}
			}
		},
	};

	// --- Overlay: "Where this goes" sheet ---
	//
	// Opened from Your site in the composer's "Where this goes" row: every
	// destination and publishing plugin, with its status, the reason one
	// can't take this type, and where else the Mark reaches. Each switch
	// changes the same choice as the row's chips.
	const DestinationsSheet = {
		el: null,
		opener: null,
		onKeydown: null,

		isOpen() {
			return !!(this.el && !this.el.hidden);
		},

		show(opener) {
			this.opener = opener || null;
			if (!this.el) {
				this.el = document.createElement('div');
				this.el.className = 'daymark-sheet';
				document.body.appendChild(this.el);
			}
			this.el.hidden = false;
			syncSheetsToVisualViewport();
			this.el.innerHTML = `
			<button type="button" class="daymark-sheet__backdrop" data-sheet-dismiss aria-label="${esc(
				__('Close Where this goes', 'daymark')
			)}"></button>
			<div class="daymark-sheet__panel" role="dialog" aria-modal="true" aria-labelledby="daymark-where-title">
				<h2 class="daymark-sheet__title" id="daymark-where-title" tabindex="-1">${esc(
					__('Where this goes', 'daymark')
				)}</h2>
				<div class="daymark-sheet__body">
					<p class="daymark-publish-subnote" data-remembered-note="targets" hidden></p>
					<ul class="daymark-destlist" data-where-list>${PublishControls.destinationRowsMarkup()}</ul>
					${PublishControls.helpersNoteMarkup()}
					<div class="daymark-sheet__actions">
						<button type="button" class="daymark-btn daymark-btn--primary" data-sheet-done>${esc(
							__('Done', 'daymark')
						)}</button>
					</div>
				</div>
			</div>`;

			this.el.querySelector('[data-sheet-dismiss]').addEventListener('click', () => this.hide());
			this.el.querySelector('[data-sheet-done]').addEventListener('click', () => this.hide());
			this.el.querySelector('[data-where-list]').addEventListener('change', (event) => {
				const input = event.target;
				if (input.hasAttribute('data-connector')) {
					PublishControls.setTarget(input.getAttribute('data-connector'), input.checked);
				} else if (input.hasAttribute('data-helper')) {
					PublishControls.setHelper(input.getAttribute('data-helper'), input.checked);
				}
			});
			this.onKeydown = (event) => {
				if (event.key === 'Escape') {
					this.hide();
				}
			};
			document.addEventListener('keydown', this.onKeydown);
			PublishControls.refreshRememberedNote('targets');
			this.el.querySelector('#daymark-where-title').focus();
		},

		// Redraws the list, after the type changed while it was open.
		refresh() {
			if (!this.isOpen()) {
				return;
			}
			const list = this.el.querySelector('[data-where-list]');
			if (list) {
				list.innerHTML = PublishControls.destinationRowsMarkup();
			}
			PublishControls.refreshRememberedNote('targets');
		},

		// Brings the switches in line with the current choice, after a
		// change made elsewhere (Use site defaults).
		syncInputs() {
			if (!this.isOpen()) {
				return;
			}
			this.el.querySelectorAll('[data-connector]').forEach((input) => {
				input.checked = !input.disabled && state.targets.includes(input.getAttribute('data-connector'));
			});
			this.el.querySelectorAll('[data-helper]').forEach((input) => {
				input.checked = state.helpers.includes(input.getAttribute('data-helper'));
			});
			// "It also reaches Bluesky" follows the Bluesky switch.
			const reachNote = this.el.querySelector('[data-reach-note]');
			if (reachNote) {
				reachNote.innerHTML = noDestinationsNote();
			}
		},

		hide(restoreFocus = true) {
			if (!this.isOpen()) {
				return;
			}
			this.el.hidden = true;
			this.el.innerHTML = '';
			if (this.onKeydown) {
				document.removeEventListener('keydown', this.onKeydown);
				this.onKeydown = null;
			}
			if (restoreFocus) {
				const target =
					this.opener && this.opener.isConnected ? this.opener : root.querySelector('[data-where-open]');
				if (target) {
					target.focus();
				}
			}
			this.opener = null;
		},
	};

	// --- Overlay: a file's sheet in the composer ---
	//
	// Opens from a thumbnail in the composer's media strip
	// (CreateScreen.stripItemMarkup()). For a photo: its alt text, "Suggest
	// with AI" (a photo picked in this visit, when the site's AI provider
	// can read it), and Move earlier/Move later, which reorder photos
	// without dragging. For a video or audio file: its name and how its
	// upload is going. The composer's autosave keeps every change. Like the
	// other sheets it lives on document.body. While it's open its parts
	// are updated in place, never redrawn, so an upload finishing or an AI
	// suggestion arriving never interrupts typing in the alt text box.
	const MediaSheet = {
		el: null,
		key: null,
		opener: null,
		onKeydown: null,
		// Which half of the Filter / Shape switch is showing.
		tab: 'filter',

		isOpen() {
			return !!(this.el && !this.el.hidden);
		},

		isFor(key) {
			return this.isOpen() && this.key === key;
		},

		// keepTab: stepping to the next photo stays on the half of the
		// Filter / Shape switch that was showing. Opened from the strip,
		// the sheet starts on Filter.
		show(key, opener, keepTab = false) {
			const found = CreateScreen.findMedia(key);
			if (!found) {
				return;
			}
			this.hide(false);
			this.key = key;
			this.opener = opener || null;
			if (!keepTab) {
				this.tab = 'filter';
			}
			if (!this.el) {
				this.el = document.createElement('div');
				this.el.className = 'daymark-sheet';
				document.body.appendChild(this.el);
			}
			this.el.hidden = false;
			syncSheetsToVisualViewport();
			this.el.innerHTML = this.markup(found);
			this.bind();
			this.bindEdit();
			this.onKeydown = (event) => {
				if ('Escape' === event.key) {
					this.hide();
				}
			};
			document.addEventListener('keydown', this.onKeydown);
			this.el.querySelector('#daymark-media-title').focus();
		},

		markup(found) {
			const { item } = found;
			const preview = item.thumb
				? `<div class="daymark-mediasheet__frame" data-sheet-frame><img class="daymark-mediasheet__preview${turnedClass(
						item.ref
				  )}" data-sheet-preview src="${esc(item.thumb)}" alt=""${lookStyleAttr(lookStyle(item.ref))} /></div>`
				: `<div class="daymark-mediasheet__file"><svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${
						TYPE_ICONS[item.kind] || TYPE_ICONS.note
				  }</svg><span class="daymark-mediasheet__name">${esc(item.name)}</span></div>`;
			const upload =
				'file' === item.scope
					? `<p class="${this.uploadClass(item.ref)}" data-sheet-upload>${esc(this.uploadText(item.ref))}</p>`
					: '';
			return `
			<button type="button" class="daymark-sheet__backdrop" data-sheet-dismiss aria-label="${esc(
				__('Close', 'daymark')
			)}"></button>
			<div class="daymark-sheet__panel daymark-sheet__panel--media" role="dialog" aria-modal="true" aria-labelledby="daymark-media-title">
				<div class="daymark-mediasheet__head">
					<h2 class="daymark-sheet__title" id="daymark-media-title" tabindex="-1">${esc(
						CreateScreen.mediaTitle(found)
					)}</h2>
					<div class="daymark-mediasheet__steps" data-sheet-steps>${this.stepsMarkup(found)}</div>
				</div>
				<div class="daymark-sheet__body">
					${preview}
					${upload}
					${this.editMarkup(found)}
					${'image' === item.kind ? this.altMarkup(item) : ''}
					<div class="daymark-mediasheet__orderslot" data-sheet-order>${this.orderMarkup(found)}</div>
					<p class="daymark-visually-hidden" data-sheet-live aria-live="polite"></p>
					<div class="daymark-sheet__actions daymark-mediasheet__actions" data-sheet-actions data-sheet-next-kind="${esc(
						this.nextKind(found)
					)}">${this.actionsMarkup(found)}</div>
				</div>
			</div>`;
		},

		// The file after this one in the strip, or before it (direction -1):
		// null at either end.
		neighbor(found, direction) {
			const items = CreateScreen.mediaItems();
			return items[found.position - 1 + direction] || null;
		},

		// What kind of file comes next ('image', 'video', ...), or '' when
		// this is the last one. Decides the sheet's main button.
		nextKind(found) {
			const next = this.neighbor(found, 1);
			return next ? next.kind || 'file' : '';
		},

		// The previous/next arrows beside the title, so every photo can be
		// described in one pass without closing the sheet. Nothing for a
		// Mark with one file.
		stepsMarkup(found) {
			if (found.total < 2) {
				return '';
			}
			const button = (direction, label, points, disabled) =>
				`<button type="button" class="daymark-mediasheet__step" data-media-step="${direction}" aria-label="${esc(
					label
				)}"${
					disabled ? ' disabled' : ''
				}><svg class="daymark-mediasheet__chevron" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><polyline points="${points}"></polyline></svg></button>`;
			return (
				button(
					-1,
					_x('Previous', 'button: show the file before this one on the Mark', 'daymark'),
					'15 18 9 12 15 6',
					found.position <= 1
				) +
				button(
					1,
					_x('Next', 'button: show the file after this one on the Mark', 'daymark'),
					'9 18 15 12 9 6',
					found.position >= found.total
				)
			);
		},

		nextLabel(kind) {
			if ('image' === kind) {
				return __('Next photo', 'daymark');
			}
			if ('video' === kind) {
				return __('Next video', 'daymark');
			}
			if ('audio' === kind) {
				return __('Next audio', 'daymark');
			}
			return __('Next file', 'daymark');
		},

		// The sheet's buttons. While another file follows, the main button
		// goes on to it and a smaller Done closes the sheet; on the last
		// file, Done is the main button.
		actionsMarkup(found) {
			const kind = this.nextKind(found);
			if (!kind) {
				return `<button type="button" class="daymark-btn daymark-btn--primary" data-sheet-done>${esc(
					__('Done', 'daymark')
				)}</button>`;
			}
			return `<button type="button" class="daymark-btn daymark-btn--secondary" data-sheet-done>${esc(
				__('Done', 'daymark')
			)}</button><button type="button" class="daymark-btn daymark-btn--primary" data-sheet-next>${esc(
				this.nextLabel(kind)
			)}</button>`;
		},

		// The upload line under the preview: progress or a failure, and
		// nothing once the file is up.
		uploadText(entry) {
			return 'done' === entry.uploadStatus ? '' : CreateScreen.uploadStatusText(entry);
		},

		uploadClass(entry) {
			return (
				'daymark-mediasheet__upload' +
				('error' === entry.uploadStatus ? ' daymark-mediasheet__upload--error' : '')
			);
		},

		// Filters, crop and rotate (see mediaEditOf()), for a photo the site
		// can edit (CreateScreen.canEditPhoto()). Where it can also take a
		// filter (canFilterPhoto()), a Filter / Shape switch sits under the
		// photo and the two rows share one place; otherwise the shape row
		// stands alone, as it did before filters.
		editMarkup(found) {
			if (!CreateScreen.canEditPhoto(found.item)) {
				return '';
			}
			if (!CreateScreen.canFilterPhoto(found.item)) {
				return `<div class="daymark-mediasheet__editing" data-sheet-editing>${this.shapeMarkup(
					found,
					false
				)}</div>`;
			}
			const tab = (id, label) =>
				`<button type="button" class="daymark-mediasheet__tab" data-edit-tab="${id}" aria-pressed="${
					this.tab === id ? 'true' : 'false'
				}">${esc(label)}</button>`;
			return `<div class="daymark-mediasheet__editing" data-sheet-editing>
						<div class="daymark-mediasheet__tabs">
							${tab('filter', _x('Filter', 'switch in the photo sheet: show the photo filters', 'daymark'))}
							${tab('shape', _x('Shape', 'switch in the photo sheet: show crop and rotate', 'daymark'))}
						</div>
						${this.looksMarkup(found, 'filter' !== this.tab)}
						<button type="button" class="daymark-btn daymark-btn--text daymark-mediasheet__lookall" data-edit-look-all hidden></button>
						${this.shapeMarkup(found, 'shape' !== this.tab)}
					</div>`;
		},

		// The other photos on the Mark that can take a filter and don't
		// have this photo's: who "Use … on every photo" is for. A video or
		// a sound file is never one of them.
		photosWithAnotherLook() {
			const found = CreateScreen.findMedia(this.key);
			if (!found || !CreateScreen.canFilterPhoto(found.item)) {
				return [];
			}
			const look = mediaEditOf(found.item.ref).look;
			return CreateScreen.mediaItems().filter(
				(item) =>
					item.key !== this.key && CreateScreen.canFilterPhoto(item) && mediaEditOf(item.ref).look !== look
			);
		},

		// "Use Warm on every photo", under the filter row: shown while
		// another photo has a different filter, and named for this photo's.
		syncLookAll() {
			const button = this.el && this.el.querySelector('[data-edit-look-all]');
			const found = CreateScreen.findMedia(this.key);
			if (!button || !found) {
				return;
			}
			button.textContent = sprintf(
				/* translators: %s: the name of a photo filter, such as "Warm" or "Black and white" */
				__('Use %s on every photo', 'daymark'),
				lookName(mediaEditOf(found.item.ref).look)
			);
			button.hidden = 'filter' !== this.tab || !this.photosWithAnotherLook().length;
		},

		// A tap on it: every other photo takes this photo's filter.
		useLookOnAll() {
			const found = CreateScreen.findMedia(this.key);
			const others = this.photosWithAnotherLook();
			if (!found || !others.length) {
				return;
			}
			const look = mediaEditOf(found.item.ref).look;
			others.forEach((item) => {
				item.ref.edit = Object.assign(mediaEditOf(item.ref), { look });
				CreateScreen.patchTile(item.key);
			});
			scheduleAutosave();
			// The button goes away, so focus moves to the filter it spoke of.
			const pressed = this.el.querySelector('[data-edit-look][aria-pressed="true"]');
			if (pressed) {
				pressed.focus();
			}
			this.syncLookAll();
			this.say(
				'original' === look
					? __('Filter removed from every photo.', 'daymark')
					: sprintf(
							/* translators: %s: the name of a photo filter, such as "Warm" or "Black and white" */
							__('%s is on every photo.', 'daymark'),
							lookName(look)
					  )
			);
		},

		// The filter row: each look as a small copy of this photo wearing
		// it, with its name underneath. One tap puts it on; Original takes
		// it off.
		looksMarkup(found, hidden) {
			const { item } = found;
			const edit = mediaEditOf(item.ref);
			const ids = ['original'].concat(lookList().map((look) => look.id));
			const tile = (id) => {
				const name = lookName(id);
				const short = lookShortName(id);
				return `<button type="button" class="daymark-mediasheet__look" data-edit-look="${esc(id)}" aria-pressed="${
					edit.look === id ? 'true' : 'false'
				}"${short !== name ? ` aria-label="${esc(name)}"` : ''}><img class="daymark-mediasheet__lookimg${turnedClass(
					item.ref
				)}" src="${esc(item.thumb)}" alt=""${lookStyleAttr(
					lookFilter(id)
				)} /><span class="daymark-mediasheet__lookname">${esc(short)}</span></button>`;
			};
			return `<div class="daymark-mediasheet__looks" data-sheet-looks role="group" aria-label="${esc(
				_x('Filter', 'the filter a photo is given', 'daymark')
			)}"${hidden ? ' hidden' : ''}>${ids.map(tile).join('')}</div>`;
		},

		// The shape row: a shape, cut from the middle of the photo, and
		// Rotate, a quarter turn clockwise each tap.
		shapeMarkup(found, hidden) {
			const edit = mediaEditOf(found.item.ref);
			const shape = (id, label) =>
				`<button type="button" class="daymark-mediasheet__shape" data-edit-shape="${id}" aria-pressed="${
					edit.shape === id ? 'true' : 'false'
				}"><span class="daymark-mediasheet__shapeicon daymark-mediasheet__shapeicon--${id}" aria-hidden="true"></span><span class="daymark-mediasheet__editlabel">${esc(
					label
				)}</span></button>`;
			return `<div class="daymark-mediasheet__edit" data-sheet-edit${hidden ? ' hidden' : ''}>
						<div class="daymark-mediasheet__shapes" role="group" aria-label="${esc(
							_x('Shape', 'the shape a photo is cropped to', 'daymark')
						)}">
							${shape('original', _x('Original', 'photo shape: as it was taken', 'daymark'))}
							${shape('square', _x('Square', 'photo shape', 'daymark'))}
							${shape('tall', _x('Tall', 'photo shape: taller than wide', 'daymark'))}
							${shape('wide', _x('Wide', 'photo shape: wider than tall', 'daymark'))}
						</div>
						<button type="button" class="daymark-mediasheet__rotate" data-edit-rotate><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><polyline points="23 4 23 10 17 10"></polyline><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"></path></svg><span class="daymark-mediasheet__editlabel">${esc(
							_x('Rotate', 'button: turn a photo a quarter turn', 'daymark')
						)}</span></button>
					</div>`;
		},

		// The preview follows the photo's edit, and the switch, the filter
		// tiles, the shapes and Rotate change it. Kept apart from bind() so
		// each has one job.
		bindEdit() {
			const preview = this.el.querySelector('[data-sheet-preview]');
			if (preview) {
				preview.addEventListener('load', () => this.syncPreview());
				this.syncPreview();
			}
			const controls = this.el.querySelector('[data-sheet-editing]');
			if (!controls) {
				return;
			}
			this.syncLookAll();
			controls.addEventListener('click', (event) => {
				const tab = event.target.closest('[data-edit-tab]');
				if (tab) {
					this.showTab(tab.getAttribute('data-edit-tab'));
					return;
				}
				const look = event.target.closest('[data-edit-look]');
				if (look) {
					this.pickLook(look.getAttribute('data-edit-look'));
					return;
				}
				if (event.target.closest('[data-edit-look-all]')) {
					this.useLookOnAll();
					return;
				}
				const shape = event.target.closest('[data-edit-shape]');
				if (shape) {
					this.changeEdit({ shape: shape.getAttribute('data-edit-shape') });
					return;
				}
				if (event.target.closest('[data-edit-rotate]')) {
					const found = CreateScreen.findMedia(this.key);
					if (found) {
						this.changeEdit({ rotate: (mediaEditOf(found.item.ref).rotate + 90) % 360 });
						this.say(__('Rotated.', 'daymark'));
					}
				}
			});
		},

		// The Filter / Shape switch: shows one row and hides the other.
		showTab(tab) {
			this.tab = 'shape' === tab ? 'shape' : 'filter';
			this.el.querySelectorAll('[data-edit-tab]').forEach((button) => {
				button.setAttribute(
					'aria-pressed',
					button.getAttribute('data-edit-tab') === this.tab ? 'true' : 'false'
				);
			});
			const looks = this.el.querySelector('[data-sheet-looks]');
			const shapes = this.el.querySelector('[data-sheet-edit]');
			if (looks) {
				looks.hidden = 'filter' !== this.tab;
			}
			if (shapes) {
				shapes.hidden = 'shape' !== this.tab;
			}
			this.syncLookAll();
		},

		// A tap on a filter tile: the photo takes that look, or loses the
		// one it had for Original.
		pickLook(id) {
			const found = CreateScreen.findMedia(this.key);
			if (!found || !CreateScreen.canFilterPhoto(found.item)) {
				return;
			}
			this.changeEdit({ look: id });
			const look = mediaEditOf(found.item.ref).look;
			this.say(
				'original' === look
					? __('Filter removed.', 'daymark')
					: sprintf(
							/* translators: %s: the name of a photo filter, such as "Warm" or "Black and white" */
							__('%s filter on.', 'daymark'),
							lookName(look)
					  )
			);
		},

		// A new shape, turn or look: kept on the photo for the next save,
		// and shown in the preview, on the filter tiles and on the photo's
		// thumbnail.
		changeEdit(change) {
			const found = CreateScreen.findMedia(this.key);
			if (!found || !CreateScreen.canEditPhoto(found.item)) {
				return;
			}
			found.item.ref.edit = Object.assign(mediaEditOf(found.item.ref), change);
			this.syncEdit(this.key);
			CreateScreen.patchTile(this.key);
			scheduleAutosave();
		},

		// The sheet's controls and preview follow the photo's edit: after a
		// tap here, or when a save's answer took a look off the photo
		// (dropLooksNotMade()). Nothing to do for a photo the sheet isn't
		// showing.
		syncEdit(key) {
			const found = CreateScreen.findMedia(this.key);
			if (!this.isOpen() || key !== this.key || !found) {
				return;
			}
			// Read back, so a look this site doesn't know counts as none.
			const edit = mediaEditOf(found.item.ref);
			this.el.querySelectorAll('[data-edit-shape]').forEach((button) => {
				button.setAttribute(
					'aria-pressed',
					button.getAttribute('data-edit-shape') === edit.shape ? 'true' : 'false'
				);
			});
			this.el.querySelectorAll('[data-edit-look]').forEach((button) => {
				button.setAttribute('aria-pressed', button.getAttribute('data-edit-look') === edit.look ? 'true' : 'false');
				const tile = button.querySelector('.daymark-mediasheet__lookimg');
				if (tile) {
					tile.className = 'daymark-mediasheet__lookimg' + turnedClass(found.item.ref);
				}
			});
			this.syncPreview();
			this.syncLookAll();
		},

		// Frames the preview the way the edit will leave the photo: turned,
		// then cut to the shape from the middle. Needs the picture's own
		// size, so it waits for the picture to load.
		syncPreview() {
			const found = CreateScreen.findMedia(this.key);
			const frame = this.el && this.el.querySelector('[data-sheet-frame]');
			const img = frame && frame.querySelector('[data-sheet-preview]');
			if (!found || !img || !img.naturalWidth || !img.naturalHeight) {
				return;
			}
			const edit = mediaEditOf(found.item.ref);
			const sideways = 90 === edit.rotate || 270 === edit.rotate;
			const natural = sideways
				? img.naturalHeight / img.naturalWidth
				: img.naturalWidth / img.naturalHeight;
			const ratio = EDIT_SHAPE_RATIOS[edit.shape] || natural;
			frame.style.setProperty('--daymark-frame-ratio', String(Math.round(ratio * 10000) / 10000));
			frame.classList.add('daymark-mediasheet__frame--shaped');
			frame.classList.toggle('daymark-mediasheet__frame--sideways', sideways);
			img.className = 'daymark-mediasheet__preview' + turnedClass(found.item.ref);
			img.style.filter = lookStyle(found.item.ref);
		},

		// The alt text box. Its data attribute says whose alt text it is:
		// data-alt-for for a photo picked in this visit, data-existing-alt
		// for one a reopened draft already has.
		altMarkup(item) {
			const owner =
				'file' === item.scope
					? `data-alt-for="${esc(item.ref.id)}"`
					: `data-existing-alt="${esc(item.ref.id)}"`;
			const ai =
				'file' === item.scope
					? `<p class="daymark-mediasheet__aihint" data-sheet-ai-hint aria-live="polite">${esc(
							this.aiHintText(item.ref)
					  )}</p>${this.aiButtonMarkup(item)}`
					: '';
			return `
					<div class="daymark-field">
						<label class="daymark-field__label" for="daymark-media-alt">${esc(__('Alt text', 'daymark'))}</label>
						<p class="daymark-field__help" id="daymark-media-alt-help">${esc(
							__("Describe the photo for people who can't see it.", 'daymark')
						)}</p>
						<textarea class="daymark-textarea daymark-mediasheet__alttext" id="daymark-media-alt" rows="3" ${owner} placeholder="${esc(
							__('Describe this image', 'daymark')
						)}" aria-describedby="daymark-media-alt-help"${
							'file' === item.scope && 'loading' === item.ref.altStatus ? ' aria-busy="true"' : ''
						}>${esc(item.ref.alt || '')}</textarea>
						${ai}
					</div>`;
		},

		// "Suggest with AI" needs the photo itself, so it's offered only for
		// one picked in this visit, in a format the site's AI provider can
		// read.
		aiButtonMarkup(item) {
			if (
				!(config.ai && config.ai.available) ||
				!VISION_IMAGE_TYPES.includes(item.ref.file ? item.ref.file.type : '')
			) {
				return '';
			}
			const loading = 'loading' === item.ref.altStatus;
			return `<button type="button" class="daymark-btn daymark-btn--text daymark-mediasheet__ai" data-alt-improve="${esc(
				item.ref.id
			)}"${loading ? ' aria-disabled="true"' : ''}>${esc(this.aiButtonLabel(item.ref))}</button>`;
		},

		aiButtonLabel(entry) {
			return String(entry.alt || '').trim()
				? __('Improve with AI', 'daymark')
				: __('Suggest with AI', 'daymark');
		},

		aiHintText(entry) {
			if ('loading' === entry.altStatus) {
				return __('Generating alt text…', 'daymark');
			}
			// Once you edit a suggestion it's yours.
			if ('done' === entry.altStatus && !entry.altEdited && String(entry.alt || '').trim()) {
				return __('AI-suggested — edit as needed', 'daymark');
			}
			return '';
		},

		// Where a photo sits among the photos it can move among
		// (CreateScreen.imageGroup()): null when it can't move, else
		// whether it's first or last.
		orderState(found) {
			if ('image' !== found.item.kind) {
				return null;
			}
			const group = CreateScreen.imageGroup(found.item);
			if (group.length < 2) {
				return null;
			}
			const index = group.indexOf(String(found.item.ref.id));
			return { first: index <= 0, last: index >= group.length - 1 };
		},

		orderMarkup(found) {
			const order = this.orderState(found);
			if (!order) {
				return '';
			}
			const button = (direction, label, points, disabled) =>
				`<button type="button" class="daymark-btn daymark-btn--secondary daymark-mediasheet__move" data-media-move="${direction}"${
					disabled ? ' disabled' : ''
				}><svg class="daymark-mediasheet__chevron" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><polyline points="${points}"></polyline></svg><span>${esc(
					label
				)}</span></button>`;
			return `<div class="daymark-mediasheet__order" role="group" aria-labelledby="daymark-media-order-label">
						<p class="daymark-field__label" id="daymark-media-order-label">${esc(__('Photo order', 'daymark'))}</p>
						<div class="daymark-mediasheet__orderbuttons">
							${button(-1, __('Move earlier', 'daymark'), '15 18 9 12 15 6', order.first)}
							${button(1, __('Move later', 'daymark'), '9 18 15 12 9 6', order.last)}
						</div>
					</div>`;
		},

		bind() {
			this.el.querySelector('[data-sheet-dismiss]').addEventListener('click', () => this.hide());
			const text = this.el.querySelector('#daymark-media-alt');
			if (text) {
				text.addEventListener('input', () => this.altChanged(text.value));
			}
			// One listener for every button in the panel: the arrows and the
			// buttons at the bottom are redrawn when the strip changes
			// (refreshSteps()).
			this.el.querySelector('.daymark-sheet__panel').addEventListener('click', (event) => {
				if (event.target.closest('[data-sheet-done]')) {
					this.hide();
					return;
				}
				if (event.target.closest('[data-sheet-next]')) {
					this.step(1);
					return;
				}
				const stepButton = event.target.closest('[data-media-step]');
				if (stepButton) {
					if (!stepButton.disabled) {
						this.step(Number(stepButton.getAttribute('data-media-step')));
					}
					return;
				}
				const move = event.target.closest('[data-media-move]');
				if (move) {
					if (!move.disabled) {
						this.move(Number(move.getAttribute('data-media-move')));
					}
					return;
				}
				if (event.target.closest('[data-alt-improve]')) {
					this.suggest();
				}
			});
		},

		altChanged(value) {
			const found = CreateScreen.findMedia(this.key);
			if (!found) {
				return;
			}
			found.item.ref.alt = value;
			if ('file' === found.item.scope) {
				// A late AI suggestion won't replace what you typed.
				found.item.ref.altEdited = true;
			}
			CreateScreen.patchTile(this.key);
			this.refreshAiControls(found);
			scheduleAutosave();
		},

		// "Suggest with AI" / "Improve with AI": sends the photo, and any
		// alt text it already has to improve on. The result replaces the
		// box's text, since it was asked for.
		suggest() {
			const found = CreateScreen.findMedia(this.key);
			if (!found || 'file' !== found.item.scope) {
				return;
			}
			const entry = found.item.ref;
			if ('loading' === entry.altStatus) {
				return;
			}
			const text = this.el.querySelector('#daymark-media-alt');
			if (text) {
				entry.alt = text.value;
			}
			CreateScreen.generateAltFor(entry, { force: true, existingAlt: entry.alt });
		},

		// Shows the file before or after this one, in the same sheet. What
		// was typed is already kept (altChanged()), and closing the sheet
		// puts focus on the file shown last.
		step(direction) {
			const found = CreateScreen.findMedia(this.key);
			const next = found && this.neighbor(found, direction);
			if (!next) {
				return;
			}
			this.show(next.key, root.querySelector('[data-media-open="' + next.key + '"]'), true);
		},

		move(direction) {
			const key = this.key;
			// moveMedia() redraws the strip, which brings this sheet up to
			// date (refresh()).
			if (!CreateScreen.moveMedia(key, direction)) {
				return;
			}
			const found = CreateScreen.findMedia(key);
			if (found) {
				this.say(
					sprintf(
						/* translators: 1: the photo's new place in the row of media, 2: how many files the Mark has */
						__('Moved to %1$d of %2$d.', 'daymark'),
						found.position,
						found.total
					)
				);
			}
		},

		// The sheet's own live region: a screen reader may not read the app's
		// shared one while a dialog is open.
		say(text) {
			const live = this.el && this.el.querySelector('[data-sheet-live]');
			if (!live) {
				return;
			}
			live.textContent = '';
			setTimeout(() => {
				if (live.isConnected) {
					live.textContent = text;
				}
			}, 100);
		},

		// Brings the open sheet up to date after the strip changed: its
		// title (the file's place), the order buttons, the upload line, and
		// the AI hint. Closes it if its file left the Mark (the site refused
		// it).
		refresh() {
			if (!this.isOpen()) {
				return;
			}
			const found = CreateScreen.findMedia(this.key);
			if (!found) {
				this.hide(false);
				const add = root.querySelector('[data-attach="media"]');
				if (add) {
					add.focus();
				}
				return;
			}
			const title = this.el.querySelector('#daymark-media-title');
			if (title) {
				title.textContent = CreateScreen.mediaTitle(found);
			}
			this.refreshOrder(found);
			this.refreshSteps(found);
			this.refreshUpload(this.key);
			this.refreshAiControls(found);
		},

		// Brings the arrows and the bottom buttons up to date after the
		// file's place in the strip changed (it moved, or a file was added
		// or removed). The arrows are patched in place so a focused one
		// keeps focus; the bottom buttons are redrawn only when what comes
		// next changed, and focus stays on the button that had it.
		refreshSteps(found) {
			const steps = this.el.querySelector('[data-sheet-steps]');
			if (steps) {
				const buttons = steps.querySelectorAll('[data-media-step]');
				if (found.total < 2 || !buttons.length) {
					const hadFocus = steps.contains(document.activeElement);
					steps.innerHTML = this.stepsMarkup(found);
					if (hadFocus) {
						this.el.querySelector('#daymark-media-title').focus();
					}
				} else {
					const focused = steps.contains(document.activeElement) ? document.activeElement : null;
					buttons.forEach((button) => {
						button.disabled =
							'-1' === button.getAttribute('data-media-step')
								? found.position <= 1
								: found.position >= found.total;
					});
					if (focused && focused.disabled) {
						const other = steps.querySelector('[data-media-step]:not(:disabled)');
						(other || this.el.querySelector('#daymark-media-title')).focus();
					}
				}
			}
			const actions = this.el.querySelector('[data-sheet-actions]');
			const kind = this.nextKind(found);
			if (actions && actions.getAttribute('data-sheet-next-kind') !== kind) {
				const active = document.activeElement;
				const focused = actions.contains(active)
					? active.hasAttribute('data-sheet-next')
						? 'next'
						: 'done'
					: '';
				actions.setAttribute('data-sheet-next-kind', kind);
				actions.innerHTML = this.actionsMarkup(found);
				if (focused) {
					const target =
						('next' === focused && actions.querySelector('[data-sheet-next]')) ||
						actions.querySelector('[data-sheet-done]');
					target.focus();
				}
			}
		},

		// Patches the order buttons in place, so a focused button keeps
		// focus; one that just became disabled (the photo reached an end)
		// hands focus to the other.
		refreshOrder(found) {
			const slot = this.el.querySelector('[data-sheet-order]');
			if (!slot) {
				return;
			}
			const order = this.orderState(found);
			const buttons = slot.querySelectorAll('[data-media-move]');
			const focused = document.activeElement && slot.contains(document.activeElement)
				? document.activeElement.getAttribute('data-media-move')
				: null;
			if (!order) {
				slot.innerHTML = '';
			} else if (!buttons.length) {
				slot.innerHTML = this.orderMarkup(found);
			} else {
				buttons.forEach((button) => {
					button.disabled = '-1' === button.getAttribute('data-media-move') ? order.first : order.last;
				});
			}
			if (null === focused) {
				return;
			}
			const same = slot.querySelector('[data-media-move="' + focused + '"]');
			if (same && !same.disabled) {
				same.focus();
				return;
			}
			const other = slot.querySelector('[data-media-move]:not(:disabled)');
			const fallback = other || this.el.querySelector('#daymark-media-title');
			if (fallback) {
				fallback.focus();
			}
		},

		refreshUpload(key) {
			if (!this.isFor(key)) {
				return;
			}
			const found = CreateScreen.findMedia(key);
			const line = this.el.querySelector('[data-sheet-upload]');
			if (!found || !line || 'file' !== found.item.scope) {
				return;
			}
			line.textContent = this.uploadText(found.item.ref);
			line.className = this.uploadClass(found.item.ref);
		},

		// After an AI suggestion started or finished. opts.applyValue puts
		// the photo's alt text in the box (the suggestion was used).
		refreshAlt(key, opts) {
			if (!this.isFor(key)) {
				return;
			}
			const found = CreateScreen.findMedia(key);
			if (!found) {
				return;
			}
			const text = this.el.querySelector('#daymark-media-alt');
			if (text && opts && opts.applyValue) {
				text.value = found.item.ref.alt || '';
			}
			this.refreshAiControls(found);
		},

		refreshAiControls(found) {
			if ('file' !== found.item.scope) {
				return;
			}
			const entry = found.item.ref;
			const loading = 'loading' === entry.altStatus;
			const text = this.el.querySelector('#daymark-media-alt');
			if (text) {
				if (loading) {
					text.setAttribute('aria-busy', 'true');
				} else {
					text.removeAttribute('aria-busy');
				}
			}
			const hint = this.el.querySelector('[data-sheet-ai-hint]');
			const hintText = this.aiHintText(entry);
			if (hint && hint.textContent !== hintText) {
				hint.textContent = hintText;
			}
			// aria-disabled rather than disabled while a suggestion is on its
			// way, so the button keeps focus after it's pressed.
			const button = this.el.querySelector('[data-alt-improve]');
			if (button) {
				if (loading) {
					button.setAttribute('aria-disabled', 'true');
				} else {
					button.removeAttribute('aria-disabled');
				}
				const label = this.aiButtonLabel(entry);
				if (button.textContent !== label) {
					button.textContent = label;
				}
			}
		},

		hide(restoreFocus = true) {
			if (!this.isOpen()) {
				return;
			}
			const key = this.key;
			this.el.hidden = true;
			this.el.innerHTML = '';
			if (this.onKeydown) {
				document.removeEventListener('keydown', this.onKeydown);
				this.onKeydown = null;
			}
			if (restoreFocus) {
				// The strip may have been redrawn while the sheet was open,
				// so the thumbnail is looked up again.
				const target =
					(key && root.querySelector('[data-media-open="' + key + '"]')) ||
					(this.opener && this.opener.isConnected ? this.opener : null);
				if (target) {
					target.focus();
				}
			}
			this.key = null;
			this.opener = null;
		},
	};

	// --- Overlay: recording sound in the composer ---
	//
	// Opens from Record Audio on a new Audio Mark's picker, which starts
	// recording at once, and from the Add bar's Audio button, which offers
	// Record and "Choose a file instead". Records with the browser's
	// microphone (MediaRecorder) in the type recorderFormat() picks: AAC in
	// MP4 on Safari, Opus in WebM on Chrome and Firefox. While recording it
	// shows a timer and Stop; then you can listen before "Add recording"
	// hands the file to addPickedFiles(), the path a picked file takes, so
	// it uploads and autosaves like one. Nothing leaves the device before
	// that. Like the other sheets it lives on document.body.
	const RecorderSheet = {
		el: null,
		opener: null,
		onKeydown: null,
		// idle, starting (waiting for the microphone), recording, stopping,
		// review, or error.
		phase: 'idle',
		// Bumped by every start() and close, so a microphone or recorder
		// answering late for an earlier attempt is ignored.
		attempt: 0,
		stream: null,
		recorder: null,
		startedAt: 0,
		elapsed: 0,
		timer: null,
		limitTimer: null,
		wakeLock: null,
		// The finished recording waiting to be listened to:
		// { file, url, duration }.
		clip: null,
		error: '',
		hitLimit: false,

		isOpen() {
			return !!(this.el && !this.el.hidden);
		},

		// opts.start starts recording at once (the button said Record
		// Audio); otherwise the sheet opens on its Record button.
		show(opener, opts) {
			this.hide(false);
			this.opener = opener || null;
			if (!this.el) {
				this.el = document.createElement('div');
				this.el.className = 'daymark-sheet';
				document.body.appendChild(this.el);
			}
			this.el.hidden = false;
			syncSheetsToVisualViewport();
			this.el.innerHTML = `
			<button type="button" class="daymark-sheet__backdrop" data-sheet-dismiss aria-label="${esc(
				__('Close', 'daymark')
			)}"></button>
			<div class="daymark-sheet__panel daymark-sheet__panel--recorder" role="dialog" aria-modal="true" aria-labelledby="daymark-recorder-title">
				<h2 class="daymark-sheet__title" id="daymark-recorder-title" tabindex="-1">${esc(
					__('Record Audio', 'daymark')
				)}</h2>
				<div class="daymark-sheet__body daymark-recorder" data-recorder-body></div>
				<p class="daymark-visually-hidden" data-recorder-live aria-live="polite"></p>
			</div>`;
			this.el.querySelector('[data-sheet-dismiss]').addEventListener('click', () => this.dismiss(false));
			this.el.querySelector('[data-recorder-body]').addEventListener('click', (event) => this.onClick(event));
			this.onKeydown = (event) => {
				if ('Escape' === event.key) {
					this.dismiss(true);
				}
			};
			document.addEventListener('keydown', this.onKeydown);
			this.el.querySelector('#daymark-recorder-title').focus();
			if (opts && opts.start) {
				this.start();
			} else {
				this.render('idle');
			}
		},

		// Escape or a tap outside the panel. Neither can lose a recording:
		// while recording, Escape stops it so it can be listened to, and a
		// finished one waits for Add recording or Discard.
		dismiss(fromEscape) {
			if ('recording' === this.phase) {
				if (fromEscape) {
					this.stop();
				}
				return;
			}
			if ('stopping' === this.phase || 'review' === this.phase) {
				return;
			}
			this.hide();
		},

		onClick(event) {
			const button = event.target.closest('button');
			if (!button || button.disabled) {
				return;
			}
			if (button.hasAttribute('data-recorder-record')) {
				this.start();
			} else if (button.hasAttribute('data-recorder-stop')) {
				this.stop();
			} else if (button.hasAttribute('data-recorder-use')) {
				this.use();
			} else if (button.hasAttribute('data-recorder-file')) {
				this.chooseFile();
			} else if (button.hasAttribute('data-recorder-cancel')) {
				this.hide();
			}
		},

		bodyMarkup(phase) {
			const icon = (glyph) =>
				`<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${glyph}</svg>`;
			const button = (attr, label, variant, glyph) =>
				`<button type="button" class="daymark-btn daymark-btn--${variant}" ${attr}>${
					glyph ? icon(glyph) : ''
				}<span>${esc(label)}</span></button>`;
			const actions = (...buttons) => `<div class="daymark-sheet__actions">${buttons.join('')}</div>`;
			const fileLink = `<button type="button" class="daymark-btn daymark-btn--text daymark-recorder__alt" data-recorder-file>${esc(
				__('Choose a file instead', 'daymark')
			)}</button>`;
			const stopGlyph = '<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none"></rect>';

			if ('starting' === phase) {
				return `<p class="daymark-recorder__status">${esc(__('Waiting for the microphone…', 'daymark'))}</p>
					${actions(button('data-recorder-cancel', __('Cancel', 'daymark'), 'text'))}`;
			}
			if ('recording' === phase || 'stopping' === phase) {
				const stopping = 'stopping' === phase;
				return `<div class="daymark-recorder__meter${stopping ? ' is-stopping' : ''}" data-recorder-meter>
						<p class="daymark-recorder__state"><span class="daymark-recorder__dot" aria-hidden="true"></span><span>${esc(
							__('Recording', 'daymark')
						)}</span></p>
						<p class="daymark-recorder__time" role="timer" data-recorder-time>${esc(
							formatRecordingTime(stopping ? this.elapsed : performance.now() - this.startedAt)
						)}</p>
					</div>
					${actions(
						button(
							'data-recorder-stop' + (stopping ? ' aria-disabled="true"' : ''),
							stopping ? __('Finishing…', 'daymark') : __('Stop', 'daymark'),
							'primary',
							stopGlyph
						),
						button('data-recorder-cancel', __('Discard', 'daymark'), 'text')
					)}`;
			}
			if ('review' === phase && this.clip) {
				const minutes = Math.round(RECORDING_MAX_MS / 60000);
				const limit = this.hitLimit
					? `<p class="daymark-recorder__note">${esc(
							sprintf(
								/* translators: %d: the longest a recording can be, in minutes */
								_n(
									'Recording stopped at %d minute, the longest a recording can be.',
									'Recording stopped at %d minutes, the longest a recording can be.',
									minutes,
									'daymark'
								),
								minutes
							)
					  )}</p>`
					: '';
				return `<audio class="daymark-recorder__audio" controls preload="metadata" src="${esc(
					this.clip.url
				)}" aria-label="${esc(__('Your recording', 'daymark'))}"></audio>
					<p class="daymark-recorder__length">${esc(
						sprintf(
							/* translators: %s: how long a recording is, such as 0:12 */
							__('Length: %s', 'daymark'),
							formatRecordingTime(this.clip.duration)
						)
					)}</p>
					${limit}
					${actions(
						button('data-recorder-use', __('Add recording', 'daymark'), 'primary'),
						button('data-recorder-record', __('Record again', 'daymark'), 'text')
					)}
					<button type="button" class="daymark-btn daymark-btn--text daymark-recorder__alt" data-recorder-cancel>${esc(
						__('Discard', 'daymark')
					)}</button>`;
			}
			if ('error' === phase) {
				return `<p class="daymark-recorder__error">${esc(this.error)}</p>
					${actions(
						button('data-recorder-record', __('Try again', 'daymark'), 'primary'),
						button('data-recorder-cancel', __('Cancel', 'daymark'), 'text')
					)}
					${fileLink}`;
			}
			return `<p class="daymark-recorder__intro">${esc(
				__('Record with your microphone. You can listen before you add it.', 'daymark')
			)}</p>
				${actions(
					button('data-recorder-record', __('Record', 'daymark'), 'primary', MIC_GLYPH),
					button('data-recorder-cancel', __('Cancel', 'daymark'), 'text')
				)}
				${fileLink}`;
		},

		// Draws the sheet's body for this phase. Focus goes to the phase's
		// main button where it has one, else stays put, or moves to the
		// title when the button that had it was redrawn away.
		render(phase) {
			this.phase = phase;
			const body = this.el && this.el.querySelector('[data-recorder-body]');
			if (!body) {
				return;
			}
			body.innerHTML = this.bodyMarkup(phase);
			const main = {
				recording: '[data-recorder-stop]',
				review: '[data-recorder-use]',
				error: '[data-recorder-record]',
			}[phase];
			const active = document.activeElement;
			const target =
				(main && body.querySelector(main)) ||
				(!active || !this.el.contains(active) ? this.el.querySelector('#daymark-recorder-title') : null);
			if (target) {
				target.focus();
			}
		},

		async start() {
			if (!this.isOpen()) {
				return;
			}
			this.attempt += 1;
			const attempt = this.attempt;
			this.release();
			this.discardClip();
			this.hitLimit = false;
			this.error = '';
			this.render('starting');
			let stream;
			try {
				stream = await navigator.mediaDevices.getUserMedia({ audio: true });
			} catch (err) {
				if (attempt === this.attempt) {
					this.fail(err);
				}
				return;
			}
			if (attempt !== this.attempt) {
				stream.getTracks().forEach((track) => track.stop());
				return;
			}
			this.begin(attempt, stream);
		},

		begin(attempt, stream) {
			this.stream = stream;
			let recorder;
			try {
				recorder = new window.MediaRecorder(stream, { mimeType: recorderFormat() });
			} catch (err) {
				this.fail(err);
				return;
			}
			this.recorder = recorder;
			const chunks = [];
			recorder.addEventListener('dataavailable', (event) => {
				if (event.data && event.data.size) {
					chunks.push(event.data);
				}
			});
			recorder.addEventListener('stop', () => this.finish(attempt, recorder, chunks));
			// After an error the recorder stops itself; keep what it has.
			recorder.addEventListener('error', () => {
				if (attempt === this.attempt) {
					this.stop();
				}
			});
			// The microphone went away (unplugged, or taken by a phone call).
			stream.getTracks().forEach((track) => {
				track.addEventListener('ended', () => {
					if (attempt === this.attempt) {
						this.stop();
					}
				});
			});
			try {
				// No timeslice: the recorder hands over one finished file
				// when it stops.
				recorder.start();
			} catch (err) {
				this.fail(err);
				return;
			}
			this.startedAt = performance.now();
			this.elapsed = 0;
			this.render('recording');
			this.timer = setInterval(() => this.tick(), 250);
			this.limitTimer = setTimeout(() => {
				this.hitLimit = true;
				this.stop();
			}, RECORDING_MAX_MS);
			this.keepScreenOn(attempt);
			this.say(__('Recording.', 'daymark'));
		},

		tick() {
			const time = this.el && this.el.querySelector('[data-recorder-time]');
			if (!time) {
				return;
			}
			const text = formatRecordingTime(performance.now() - this.startedAt);
			if (time.textContent !== text) {
				time.textContent = text;
			}
		},

		// Stop: the timer freezes and the button says Finishing… until the
		// recorder hands over the file (finish()). Patched in place, so the
		// focused button keeps focus.
		stop() {
			if ('recording' !== this.phase) {
				return;
			}
			this.phase = 'stopping';
			this.elapsed = performance.now() - this.startedAt;
			this.clearTimers();
			const meter = this.el.querySelector('[data-recorder-meter]');
			if (meter) {
				meter.classList.add('is-stopping');
			}
			const time = this.el.querySelector('[data-recorder-time]');
			if (time) {
				time.textContent = formatRecordingTime(this.elapsed);
			}
			const button = this.el.querySelector('[data-recorder-stop]');
			if (button) {
				button.setAttribute('aria-disabled', 'true');
				button.querySelector('span').textContent = __('Finishing…', 'daymark');
			}
			const recorder = this.recorder;
			if (recorder && 'inactive' !== recorder.state) {
				try {
					recorder.stop();
				} catch (err) {
					// Already stopped; its stop event still comes.
				}
			}
		},

		finish(attempt, recorder, chunks) {
			if (attempt !== this.attempt) {
				return;
			}
			if ('recording' === this.phase) {
				// The recorder stopped on its own.
				this.elapsed = performance.now() - this.startedAt;
			}
			this.release();
			const base = (value) =>
				String(value || '')
					.split(';')[0]
					.trim()
					.toLowerCase();
			const type = recordingExtension(recorder.mimeType) ? base(recorder.mimeType) : base(recorderFormat());
			const ext = recordingExtension(type);
			const blob = new Blob(chunks, { type });
			if (!blob.size || !ext) {
				this.fail({ name: 'EmptyRecording' });
				return;
			}
			const file = new File([blob], recordingFileName(ext, new Date()), { type, lastModified: Date.now() });
			this.clip = { file, url: URL.createObjectURL(file), duration: this.elapsed };
			this.render('review');
			this.say(
				sprintf(
					/* translators: %s: how long a recording is, such as 0:12 */
					__('Recording stopped. Length: %s.', 'daymark'),
					formatRecordingTime(this.elapsed)
				)
			);
		},

		fail(err) {
			this.attempt += 1;
			this.release();
			this.discardClip();
			const name = err && err.name ? err.name : '';
			let message;
			if ('NotAllowedError' === name || 'SecurityError' === name) {
				message = __(
					"Daymark can't use your microphone. Allow microphone access for this site in your browser's settings, then try again.",
					'daymark'
				);
			} else if ('NotFoundError' === name || 'OverconstrainedError' === name) {
				message = __('No microphone was found.', 'daymark');
			} else if ('NotReadableError' === name || 'AbortError' === name) {
				message = __("The microphone is in use by another app, or couldn't start.", 'daymark');
			} else if ('EmptyRecording' === name) {
				message = __('Nothing was recorded. Please try again.', 'daymark');
			} else {
				message = __("Recording couldn't start.", 'daymark');
			}
			this.error = message;
			this.render('error');
			this.say(message);
		},

		// Add recording: the file joins the Mark like a picked file, and
		// focus goes to its thumbnail.
		use() {
			const clip = this.clip;
			if (!clip) {
				return;
			}
			const opener = this.opener;
			this.clip = null;
			this.hide(false);
			URL.revokeObjectURL(clip.url);
			CreateScreen.addPickedFiles([clip.file]);
			const entry = state.files.find((item) => item.file === clip.file);
			const tile = entry && root.querySelector('[data-media-open="file:' + entry.id + '"]');
			const target = tile || (opener && opener.isConnected ? opener : root.querySelector('[data-attach="audio"]'));
			if (target) {
				target.focus();
			}
			if (entry) {
				announce(__('Recording added.', 'daymark'));
			}
		},

		// Same tap, so the browser still lets the file picker open.
		chooseFile() {
			const opener = this.opener;
			this.hide(false);
			if (opener && opener.isConnected) {
				opener.focus();
			}
			CreateScreen.openFilePicker(libraryAccept('audio'), '');
		},

		// Leaving the composer closes the recorder (showScreen()). A finished
		// recording goes into the Mark first, so the draft that leaving saves
		// keeps it; one still being recorded is discarded.
		keepForLeave() {
			if (!this.isOpen()) {
				return;
			}
			const clip = 'review' === this.phase ? this.clip : null;
			this.clip = null;
			this.hide(false);
			if (clip) {
				URL.revokeObjectURL(clip.url);
				CreateScreen.addPickedFiles([clip.file]);
			}
		},

		// The screen stays on while recording, where the browser allows it:
		// a phone that locks can stop the microphone.
		keepScreenOn(attempt) {
			if (!navigator.wakeLock || 'function' !== typeof navigator.wakeLock.request) {
				return;
			}
			navigator.wakeLock
				.request('screen')
				.then((lock) => {
					if (attempt === this.attempt && 'recording' === this.phase) {
						this.wakeLock = lock;
					} else {
						lock.release().catch(() => {});
					}
				})
				.catch(() => {});
		},

		clearTimers() {
			if (this.timer) {
				clearInterval(this.timer);
				this.timer = null;
			}
			if (this.limitTimer) {
				clearTimeout(this.limitTimer);
				this.limitTimer = null;
			}
		},

		// Stops the recorder and the microphone, and lets the screen sleep.
		release() {
			this.clearTimers();
			const recorder = this.recorder;
			this.recorder = null;
			if (recorder && 'inactive' !== recorder.state) {
				try {
					recorder.stop();
				} catch (err) {
					// Already stopped.
				}
			}
			if (this.stream) {
				this.stream.getTracks().forEach((track) => track.stop());
				this.stream = null;
			}
			if (this.wakeLock) {
				this.wakeLock.release().catch(() => {});
				this.wakeLock = null;
			}
		},

		discardClip() {
			if (this.clip) {
				URL.revokeObjectURL(this.clip.url);
				this.clip = null;
			}
		},

		// The sheet's own live region, as in MediaSheet.say().
		say(text) {
			const live = this.el && this.el.querySelector('[data-recorder-live]');
			if (!live) {
				return;
			}
			live.textContent = '';
			setTimeout(() => {
				if (live.isConnected) {
					live.textContent = text;
				}
			}, 100);
		},

		hide(restoreFocus = true) {
			if (!this.isOpen()) {
				return;
			}
			this.attempt += 1;
			this.release();
			this.discardClip();
			this.phase = 'idle';
			this.error = '';
			this.hitLimit = false;
			this.el.hidden = true;
			this.el.innerHTML = '';
			if (this.onKeydown) {
				document.removeEventListener('keydown', this.onKeydown);
				this.onKeydown = null;
			}
			if (restoreFocus) {
				const target =
					this.opener && this.opener.isConnected ? this.opener : root.querySelector('[data-attach="audio"]');
				if (target) {
					target.focus();
				}
			}
			this.opener = null;
		},
	};

	// The "Where this goes" sheet's note when no destination connector is
	// installed.
	// Your site is the destination; this says where a Mark also goes
	// through an active federation plugin (config.reach), and, for someone
	// who can set one up, links to the Connectors tab. An entry tied to a
	// per-Mark toggle (Bluesky through ATmosphere) shows only while that
	// toggle is on. A config cached before entries named their toggle
	// lists plain labels.
	function noDestinationsNote() {
		const reach = (Array.isArray(config.reach) ? config.reach : []).map((entry) =>
			typeof entry === 'string' ? { label: entry, helper: '' } : entry
		);
		const reaching = reach.filter(
			(entry) => entry && entry.label && (!entry.helper || state.helpers.includes(entry.helper))
		);
		let text = __('Your site is the destination.', 'daymark');
		if (reaching.length) {
			text +=
				' ' +
				sprintf(
					/* translators: %s: a list such as "your fediverse followers, Bluesky" */
					__('It also reaches %s.', 'daymark'),
					reaching.map((entry) => entry.label).join(', ')
				);
		}
		let html = esc(text);
		// Offer to set one up only when nothing could reach further, not
		// when a toggle is just off for this Mark.
		if (!reach.length && config.adminConnectorsUrl) {
			html += ` <a href="${esc(config.adminConnectorsUrl)}">${esc(
				__('Reach the fediverse and Bluesky', 'daymark')
			)}</a>`;
		}
		return html;
	}

	// --- Screen: Success ---

	// The server's own status for the saved Mark wins over the button that
	// was tapped: a Mark someone asked to publish that came back as a
	// draft is reported as a draft waiting for an editor.
	function applyServerStatus(publish) {
		const status = publish.response && publish.response.status;
		if (status) {
			const published = 'publish' === status;
			// Set to go out later: neither a draft nor live yet.
			publish.scheduled = 'future' === status;
			if (!published && !publish.scheduled && !publish.wasDraft) {
				publish.needsReview = true;
			}
			publish.wasDraft = !published && !publish.scheduled;
		}
		return publish;
	}

	// Only for a device that can't keep a Mark in its local queue
	// (IndexedDB unavailable): Publish then waits for the site, and this
	// screen reports what it answered. Everywhere else, Publish goes back
	// to where you started and says so in the message bar; see
	// PublishControls.sendPublish() and notePublishSaved(). Where the Mark
	// went is also on its card's "Where this went" view.
	const SuccessScreen = {
		render() {
			const publish = state.lastPublish || { targets: [], type: 'note', wasDraft: false, response: null };
			return `
			<header class="daymark-topbar">
				<h1 class="daymark-topbar__title daymark-visually-hidden" tabindex="-1" data-daymark-focus>${esc(
					publish.scheduled
						? _x('Scheduled', 'heading: a Mark was set to publish later', 'daymark')
						: publish.wasDraft
						? __('Draft saved', 'daymark')
						: __('Published', 'daymark')
				)}</h1>
			</header>
			<section class="daymark-screen daymark-success">
				<span class="daymark-success__icon">
					<svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>
				</span>
				<div data-success-detail aria-live="polite">${this.renderDetail(publish)}</div>
				<a class="daymark-success__link" href="#home">${esc(__('View Timeline →', 'daymark'))}</a>
			</section>
			<footer class="daymark-actionbar">
				<button type="button" class="daymark-btn daymark-btn--primary" data-action="create-another">${esc(
					__('Create Another', 'daymark')
				)}</button>
			</footer>`;
		},

		renderDetail(publish) {
			const response = publish.response;

			const reviewNote = publish.needsReview
				? `<p class="daymark-note-card__meta">${esc(
						__(
							"Your account can't publish on this site, so it's saved as a draft for an editor to publish. You'll find it under Drafts on the Me tab.",
							'daymark'
						)
				  )}</p>`
				: '';

			const permalink = response && response.permalink;
			const rows = publish.targets
				.map((id) => {
					const status = this.externalStatus(response, id);
					return `
				<li class="daymark-syndication__row">
					<span>${esc(connectorLabel(id))}</span>
					<span class="daymark-chip daymark-chip--muted">${esc(status)}</span>
				</li>`;
				})
				.join('');

			// Set to go out later: say when, and that its destinations wait
			// with it.
			const scheduledFor = publish.scheduled && response ? parseDate(response.date_gmt || response.date) : null;
			const held = publish.wasDraft || publish.scheduled;

			return `
			<h2 class="daymark-screen__heading">${esc(
				publish.scheduled
					? scheduledFor
						? scheduledMessage(scheduledFor)
						: __('Scheduled.', 'daymark')
					: publish.wasDraft
					? __('Saved as draft', 'daymark')
					: __('Published to your site', 'daymark')
			)}${
				!held && permalink
					? ` <a class="daymark-success__viewlink" href="${esc(permalink)}" target="_blank" rel="noopener">(${esc(
							__('view', 'daymark')
					  )})</a>`
					: ''
			}</h2>
			${reviewNote}
			${
				publish.wasDraft && !publish.needsReview
					? '<p class="daymark-note-card__meta">' +
					  esc(__('Finish it any time from Drafts on the Me tab.', 'daymark')) +
					  '</p>'
					: ''
			}
			${
				held
					? publish.targets.length
						? '<p class="daymark-note-card__meta">' +
						  esc(__('Selected destinations will publish when this Mark goes live.', 'daymark')) +
						  '</p>'
						: ''
					: rows
					? `<ul class="daymark-syndication" aria-label="${esc(
							__('Syndication status', 'daymark')
					  )}">${rows}</ul>`
					: connectors.length
					? '<p class="daymark-note-card__meta">' + esc(__('No social destinations selected.', 'daymark')) + '</p>'
					: ''
			}`;
		},

		externalStatus(response, connectorId) {
			const external = response && response.external_posts;
			let entry = null;
			if (Array.isArray(external)) {
				entry = external.find(
					(e) => e && (e.connector === connectorId || e.network === connectorId || e.id === connectorId)
				);
			} else if (external && typeof external === 'object') {
				entry = external[connectorId];
			}
			if (entry && entry.status) {
				const label = String(entry.status);
				const pretty = label.charAt(0).toUpperCase() + label.slice(1);
				return label === 'published'
					? pretty
					: sprintf(
							/* translators: %s: status label (e.g. "Queued") */
							__('%s (demo mode)', 'daymark'),
							pretty
					  );
			}
			return __('Mocked (demo mode)', 'daymark');
		},

		bindEvents() {
			root.querySelector('[data-action="create-another"]').addEventListener('click', () => {
				resetComposer();
				navigate('#create');
			});
		},

		init() {},
	};

	// --- Screen: Notifications ---

	// The tabs across the top of Notifications. `category` matches the
	// `category` field GET /notifications sets on each item
	// (Daymark_Notifications::item_category()); `unread` and `all` aren't
	// categories. Subscription issues and plugin notices (category `site`)
	// show only under All and Unread.
	const NOTIFICATION_TABS = [
		{ key: 'all', label: __('All', 'daymark') },
		{ key: 'unread', label: __('Unread', 'daymark') },
		{ key: 'comments', label: __('Comments', 'daymark') },
		{ key: 'likes', label: __('Likes', 'daymark') },
		{ key: 'reblogs', label: __('Reblogs', 'daymark') },
		{ key: 'mentions', label: __('Mentions', 'daymark') },
	];

	const NOTIFICATION_EMPTY = {
		all: __('No activity on your Marks yet.', 'daymark'),
		unread: __("You're all caught up.", 'daymark'),
		comments: __('No comments yet.', 'daymark'),
		likes: __('No likes yet.', 'daymark'),
		reblogs: __('No reblogs yet.', 'daymark'),
		mentions: __('No mentions yet.', 'daymark'),
	};

	// The tab last chosen, kept while the app is open so coming back to
	// Notifications returns to it.
	let notificationsTab = 'all';

	// Buckets a notification's date into the headings the list is grouped
	// under: Today, Yesterday, Older Than 2 Days (2 to 6 days ago), Older
	// Than a Week (7 to 29 days), Older Than a Month. Counted in calendar
	// days, so something from 11pm yesterday is "Yesterday" at 1am today.
	// An item with no date (a subscription never checked) goes last.
	function notificationPeriod(date) {
		if (!date) {
			return { key: 'month', label: __('Older Than a Month', 'daymark') };
		}
		const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
		const days = Math.round((startOfDay(new Date()).getTime() - startOfDay(date).getTime()) / 86400000);
		if (days <= 0) {
			return { key: 'today', label: __('Today', 'daymark') };
		}
		if (days === 1) {
			return { key: 'yesterday', label: __('Yesterday', 'daymark') };
		}
		if (days < 7) {
			return { key: 'days', label: __('Older Than 2 Days', 'daymark') };
		}
		if (days < 30) {
			return { key: 'week', label: __('Older Than a Week', 'daymark') };
		}
		return { key: 'month', label: __('Older Than a Month', 'daymark') };
	}

	function notifGlyph(paths) {
		return `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
	}

	const CHECK_GLYPH = '<polyline points="20 6 9 17 4 12"></polyline>';
	const UNREAD_GLYPH = '<circle cx="12" cy="12" r="5"></circle>';
	const ARCHIVE_GLYPH =
		'<polyline points="21 8 21 21 3 21 3 8"></polyline><rect x="1" y="3" width="22" height="5"></rect><line x1="10" y1="12" x2="14" y2="12"></line>';
	const ALERT_GLYPH =
		'<path d="M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line>';
	const INFO_GLYPH =
		'<circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line>';
	const MENTION_GLYPH =
		'<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"></path><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"></path>';

	// What a notification is, for its small badge and its one-line summary.
	function notificationKind(item) {
		if ('jetpack_like' === item.type) {
			return 'like';
		}
		if ('comment' === item.type) {
			return item.comment_kind || 'reply';
		}
		if ('comment_reply' === item.type) {
			return 'reply';
		}
		return 'site';
	}

	// Collapses likes on the same Mark under the same date heading into one
	// entry, the way the Jetpack app shows "Ana and 3 others liked …". The
	// group sits where its newest like would (the list is newest first, so
	// that's the first like seen). Everything else is an entry of its own.
	function groupNotificationLikes(items) {
		const entries = [];
		const groups = new Map();
		items.forEach((item) => {
			const period = notificationPeriod(parseDate(item.date_gmt));
			if ('like' === notificationKind(item) && item.post_id) {
				const key = period.key + '|' + item.post_id;
				const group = groups.get(key);
				if (group) {
					group.members.push(item);
					return;
				}
				const entry = { period, members: [item] };
				groups.set(key, entry);
				entries.push(entry);
				return;
			}
			entries.push({ period, members: [item] });
		});
		return entries;
	}

	// Reply text a user has started typing, keyed by comment ID — kept in
	// memory (not sent anywhere) so switching between replies, closing and
	// reopening the same one, or navigating back to Notifications never
	// silently discards an unsent reply. Cleared on send or explicit Cancel.
	const replyDrafts = {};

	const NotificationsScreen = {
		render() {
			const tabs = NOTIFICATION_TABS.map(
				(tab) => `<button type="button" role="tab" class="daymark-notif-tabs__tab" id="daymark-notif-tab-${esc(
					tab.key
				)}" data-notif-tab="${esc(tab.key)}" aria-controls="daymark-notif-panel" aria-selected="${
					tab.key === notificationsTab ? 'true' : 'false'
				}" tabindex="${tab.key === notificationsTab ? '0' : '-1'}">${esc(tab.label)}${
					'unread' === tab.key ? '<span class="daymark-notif-tabs__count" data-notif-unread-count hidden></span>' : ''
				}</button>`
			).join('');
			return `
			<header class="daymark-topbar">
				${daymarkIconLink()}
				<h1 class="daymark-topbar__title" tabindex="-1" data-daymark-focus>${esc(
					__('Notifications', 'daymark')
				)}</h1>
			</header>
			<section class="daymark-screen daymark-notif-screen">
				<div class="daymark-notif-tabs" role="tablist" aria-label="${esc(__('Show notifications', 'daymark'))}">
					${tabs}
				</div>
				<div class="daymark-notif-toolbar">
					<div class="daymark-notif-filter" data-notif-filter hidden>
						<label class="daymark-visually-hidden" for="daymark-notif-source">${esc(
							__('Filter by source', 'daymark')
						)}</label>
						<select id="daymark-notif-source" class="daymark-sourcefilter" data-notif-source-filter>
							<option value="">${esc(__('All sources', 'daymark'))}</option>
						</select>
					</div>
					<button type="button" class="daymark-btn daymark-btn--text daymark-notif-toolbar__markall" data-notif-mark-all disabled>${esc(
						__('Mark all as read', 'daymark')
					)}</button>
				</div>
				<div class="daymark-recent__list daymark-notif-list" id="daymark-notif-panel" role="tabpanel" aria-labelledby="daymark-notif-tab-${esc(
					notificationsTab
				)}" data-notification-list>
					${skeletonRows(3, 'notification')}
					<span class="daymark-visually-hidden">${esc(__('Loading notifications', 'daymark'))}</span>
				</div>
				<div class="daymark-notif-undo" data-notif-undo hidden>
					<span data-notif-undo-text></span>
					<button type="button" class="daymark-btn daymark-btn--text" data-notif-undo-button>${esc(
						__('Undo', 'daymark')
					)}</button>
				</div>
			</section>
			${navFooterMarkup('notifications')}`;
		},

		// Notifications is one of the four tabs, so it carries the same
		// footer as the others. init() adds the open reply box to what an
		// outside click or Escape closes, once the list has loaded.
		bindEvents() {
			bindDismissible(this, [navFooterDismissEntry(this)]);
			bindNavFooter(this);
		},

		// The full, unfiltered fetch — tabs and the source filter work on it
		// in memory, never re-fetching, since the endpoint returns its whole
		// (capped, unpaginated) result in one request.
		items: [],
		sourceFilter: '',
		undoTimer: null,

		async init() {
			this.items = [];
			this.sourceFilter = '';
			clearTimeout(this.undoTimer);
			const list = root.querySelector('[data-notification-list]');
			this.bindTabs();
			try {
				const items = await apiGet('notifications');
				// The endpoint marks everything seen server-side; mirror
				// that so the tab's dot clears without a reload.
				if (config.notifications && config.notifications.hasUnread) {
					config.notifications.hasUnread = false;
					updateUnreadDots();
				}
				if (!list || !list.isConnected) {
					return;
				}
				this.items = Array.isArray(items) ? items : [];
				this.bindSourceFilter(root.querySelector('[data-notif-filter]'), root.querySelector('[data-notif-source-filter]'));
				const markAll = root.querySelector('[data-notif-mark-all]');
				if (markAll) {
					markAll.addEventListener('click', () => this.markAllRead(markAll));
				}
				const undo = root.querySelector('[data-notif-undo-button]');
				if (undo) {
					undo.addEventListener('click', () => this.undoArchive());
				}
				this.renderList(list);
				// Interactions are delegated on the list so re-rendered
				// cards stay wired.
				list.addEventListener('click', (event) => this.onListClick(event));
				// Track in-progress reply text so it survives switching between
				// cards, closing/reopening the same one, or navigating back here.
				list.addEventListener('input', (event) => this.onReplyInput(event));
				// Close the open reply box (there's only ever one) on an
				// outside click or Escape, returning focus to its own
				// toggle — same convention as the item menu, launcher, and
				// search on Home.
				bindDismissible(this, [
					{
						selector: '[data-reply-toggle], [data-reply-form]',
						close: () => this.closeAllReplies(list),
						isOpen: () => !!list.querySelector('[data-reply-toggle][aria-expanded="true"]'),
						focus: () => list.querySelector('[data-reply-toggle][aria-expanded="true"]'),
					},
					navFooterDismissEntry(this),
				]);
			} catch (err) {
				if (list && list.isConnected) {
					list.innerHTML =
						'<p class="daymark-error" role="alert">' +
						sprintf(
							/* translators: %s: error message */
							esc(__('Could not load notifications. %s', 'daymark')),
							esc(err.message)
						) +
						'</p>';
				}
			}
		},

		// Tabs follow the ARIA tabs pattern: one tab in the Tab order,
		// arrow keys (and Home/End) move between them and select.
		bindTabs() {
			const tablist = root.querySelector('.daymark-notif-tabs');
			if (!tablist) {
				return;
			}
			const tabs = Array.from(tablist.querySelectorAll('[data-notif-tab]'));
			const select = (tab, focus) => {
				notificationsTab = tab.getAttribute('data-notif-tab');
				tabs.forEach((other) => {
					const active = other === tab;
					other.setAttribute('aria-selected', active ? 'true' : 'false');
					other.tabIndex = active ? 0 : -1;
				});
				if (focus) {
					tab.focus();
				}
				tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
				const list = root.querySelector('[data-notification-list]');
				if (list) {
					list.setAttribute('aria-labelledby', tab.id);
					if (this.items.length || !list.querySelector('.daymark-skeleton')) {
						this.renderList(list);
					}
				}
			};
			tablist.addEventListener('click', (event) => {
				const tab = event.target.closest('[data-notif-tab]');
				if (tab) {
					select(tab, false);
				}
			});
			tablist.addEventListener('keydown', (event) => {
				const index = tabs.indexOf(document.activeElement);
				if (index < 0) {
					return;
				}
				const isRtl =
					'rtl' === (document.documentElement.getAttribute('dir') || '').toLowerCase() ||
					(typeof window.getComputedStyle === 'function' && 'rtl' === window.getComputedStyle(tablist).direction);
				let next = null;
				if ('ArrowRight' === event.key) {
					next = tabs[isRtl ? (index - 1 + tabs.length) % tabs.length : (index + 1) % tabs.length];
				} else if ('ArrowLeft' === event.key) {
					next = tabs[isRtl ? (index + 1) % tabs.length : (index - 1 + tabs.length) % tabs.length];
				} else if ('Home' === event.key) {
					next = tabs[0];
				} else if ('End' === event.key) {
					next = tabs[tabs.length - 1];
				}
				if (next) {
					event.preventDefault();
					select(next, true);
				}
			});
		},

		// A subscription issue or plugin notice isn't "from" a reply source
		// the way a comment is — it stays visible whatever the source filter.
		isIssueItem(item) {
			return 'site' === item.category;
		},

		// The source filter's options, derived from what's actually in this
		// user's own notifications rather than a hardcoded network list —
		// so it never offers a source that has nothing to show, and never
		// needs updating when a new connector or federation protocol
		// starts appearing here. Built once per fetch, not per filter
		// change.
		sourceFilterOptions() {
			const seen = new Map();
			this.items.forEach((item) => {
				if (this.isIssueItem(item)) {
					return;
				}
				const value = item.source || 'site';
				if (!seen.has(value)) {
					seen.set(value, item.source_label || __('On-site comment', 'daymark'));
				}
			});
			return Array.from(seen, ([value, label]) => ({ value, label }));
		},

		// Only shown once there's more than one source to choose between —
		// a single-source inbox (the common case for a new install) has
		// nothing to filter.
		bindSourceFilter(wrap, select) {
			if (!wrap || !select) {
				return;
			}
			const options = this.sourceFilterOptions();
			if (options.length < 2) {
				wrap.hidden = true;
				return;
			}
			select.innerHTML =
				`<option value="">${esc(__('All sources', 'daymark'))}</option>` +
				options.map((opt) => `<option value="${esc(opt.value)}">${esc(opt.label)}</option>`).join('');
			wrap.hidden = false;
			select.value = this.sourceFilter;
			select.addEventListener('change', () => {
				this.sourceFilter = select.value;
				this.renderList(root.querySelector('[data-notification-list]'));
			});
		},

		filteredItems() {
			return this.items.filter((item) => {
				if (this.sourceFilter && !this.isIssueItem(item) && item.source !== this.sourceFilter) {
					return false;
				}
				if ('all' === notificationsTab) {
					return true;
				}
				if ('unread' === notificationsTab) {
					return !item.read;
				}
				return item.category === notificationsTab;
			});
		},

		// Updates the Unread tab's count and the "Mark all as read" button
		// from this.items.
		refreshCounts() {
			const unread = this.items.filter((item) => !item.read).length;
			updateAppBadge(unread);
			const count = root.querySelector('[data-notif-unread-count]');
			if (count) {
				count.hidden = !unread;
				count.textContent = unread > 99 ? '99+' : String(unread);
			}
			const tab = root.querySelector('[data-notif-tab="unread"]');
			if (tab) {
				tab.setAttribute(
					'aria-label',
					unread
						? sprintf(
								/* translators: %d: number of unread notifications */
								_n('Unread, %d notification', 'Unread, %d notifications', unread, 'daymark'),
								unread
						  )
						: __('Unread', 'daymark')
				);
			}
			const markAll = root.querySelector('[data-notif-mark-all]');
			if (markAll) {
				// Always there, so the list doesn't move when the first
				// unread notification arrives or the last one is read.
				markAll.disabled = !unread;
			}
		},

		// Renders the current tab, newest first, under date headings. The
		// server already sorts newest first, so a heading goes in each time
		// the period changes.
		renderList(list) {
			if (!list || !list.isConnected) {
				return;
			}
			this.refreshCounts();
			const filtered = this.filteredItems();
			if (!filtered.length) {
				list.innerHTML =
					'<p class="daymark-empty">' +
					esc(
						this.sourceFilter && this.items.length
							? __('Nothing matches this filter.', 'daymark')
							: NOTIFICATION_EMPTY[notificationsTab] || NOTIFICATION_EMPTY.all
					) +
					'</p>';
				return;
			}
			let html = '';
			let lastKey = null;
			groupNotificationLikes(filtered).forEach((entry) => {
				if (entry.period.key !== lastKey) {
					html += `<h2 class="daymark-section-heading daymark-notif-list__heading">${esc(entry.period.label)}</h2>`;
					lastKey = entry.period.key;
				}
				html += entry.members.length > 1 ? this.renderLikeGroup(entry.members) : this.renderItem(entry.members[0]);
			});
			list.innerHTML = html;
			this.bindShowMore(list);
		},

		// Every notification shares one frame: an avatar or icon, an unread
		// dot, the summary and any excerpt, then its links and actions. Its
		// one main link (.daymark-notif__open: the post it's about, or where
		// to fix a notice) stretches over the whole row, so a tap anywhere
		// but on another control opens it.
		renderShell(item, parts) {
			const unread = !item.read;
			const commentId = Number(item.comment_ID || item.comment_id || 0);
			return `
			<article class="daymark-note-card daymark-notif${unread ? ' daymark-note-card--unread' : ''}" data-notif-id="${esc(
				item.id || ''
			)}"${parts.ids ? ` data-notif-ids="${esc(parts.ids.join(','))}"` : ''}${
				commentId ? ` data-comment-id="${esc(String(commentId))}"` : ''
			}>
				<div class="daymark-notif__row">
					<span class="daymark-notif__dot" aria-hidden="true"></span>
					${parts.figure}
					<div class="daymark-notif__body">
						${unread ? `<span class="daymark-visually-hidden">${esc(__('Unread:', 'daymark'))}</span>` : ''}
						${parts.body}
					</div>
					${this.renderStateActions(item)}
				</div>
				${parts.links && parts.links.trim() ? `<div class="daymark-note-card__links">${parts.links}</div>` : ''}
				${parts.after || ''}
			</article>`;
		},

		// Mark as read / unread, and Archive. Archive hides the notification
		// only; the comment or like itself stays on the Mark.
		renderStateActions(item) {
			if (!item.id) {
				return '';
			}
			const readLabel = item.read ? __('Mark as unread', 'daymark') : __('Mark as read', 'daymark');
			return `<span class="daymark-notif__actions">
				<button type="button" class="daymark-notif__action" data-notif-read title="${esc(readLabel)}">${notifGlyph(
					item.read ? UNREAD_GLYPH : CHECK_GLYPH
				)}<span class="daymark-visually-hidden" data-notif-read-label>${esc(readLabel)}</span></button>
				<button type="button" class="daymark-notif__action" data-notif-archive title="${esc(__('Archive', 'daymark'))}">${notifGlyph(
					ARCHIVE_GLYPH
				)}<span class="daymark-visually-hidden">${esc(__('Archive', 'daymark'))}</span></button>
			</span>`;
		},

		// The person's avatar with a small badge for what they did, or a
		// plain icon for a notice that isn't from a person.
		renderFigure(item) {
			const kind = notificationKind(item);
			const badges = {
				like: HEART_GLYPH,
				repost: REPOST_GLYPH,
				quote: REPOST_GLYPH,
				reply: COMMENT_GLYPH,
				mention: MENTION_GLYPH,
			};
			if ('site' === kind) {
				const glyph = 'plugin_overlap' === item.type ? INFO_GLYPH : ALERT_GLYPH;
				return `<span class="daymark-notif__figure daymark-notif__figure--icon${
					'plugin_overlap' === item.type ? '' : ' daymark-notif__figure--danger'
				}" aria-hidden="true">${notifGlyph(glyph)}</span>`;
			}
			const avatar = item.avatar
				? `<img class="daymark-notif__avatar" src="${esc(item.avatar)}" alt="" width="40" height="40" loading="lazy" decoding="async">`
				: `<span class="daymark-notif__avatar daymark-notif__avatar--empty"></span>`;
			return `<span class="daymark-notif__figure" aria-hidden="true">${avatar}<span class="daymark-notif__badge daymark-notif__badge--${esc(
				kind
			)}">${notifGlyph(badges[kind] || COMMENT_GLYPH)}</span></span>`;
		},

		renderMeta(item, extra) {
			const parts = [];
			if (item.source_label) {
				parts.push(esc(item.source_label));
			}
			if (extra) {
				parts.push(extra);
			}
			const when = item.date_gmt ? relativeTime(item.date_gmt) : '';
			if (when) {
				parts.push(esc(when));
			}
			return parts.length ? `<p class="daymark-note-card__meta">${parts.join(' &middot; ')}</p>` : '';
		},

		renderItem(item) {
			if ('dead_feed' === item.type || 'feed_issue' === item.type) {
				return this.renderSubscriptionIssueItem(item);
			}
			if ('feed_issues' === item.type) {
				return this.renderSubscriptionIssuesSummary(item);
			}
			if ('plugin_overlap' === item.type) {
				return this.renderPluginOverlapItem(item);
			}
			if ('comment_reply' === item.type) {
				return this.renderCommentReplyItem(item);
			}

			const kind = notificationKind(item);
			const name = item.comment_author || item.author || __('Someone', 'daymark');
			// A reply to your comment on a followed post (your comment is the
			// Mark it arrived on): name that post, not the comment's Mark.
			const replyTo = 'reply' === kind && item.reply_to && item.reply_to.url ? item.reply_to : null;
			const title = replyTo ? replyTo.title : item.post_title || __('(untitled Mark)', 'daymark');
			let titleHtml = item.post_url
				? `<a class="daymark-notif__open" href="${esc(item.post_url)}" data-notif-open>${esc(title)}</a>`
				: `<strong>${esc(title)}</strong>`;
			if (replyTo) {
				titleHtml = this.followedPostLink(replyTo.url, replyTo.subscription_post_id, title);
			}
			const formats = {
				/* translators: 1: person's name, 2: Mark title */
				reply: __('%1$s commented on %2$s', 'daymark'),
				/* translators: 1: person's name, 2: Mark title */
				quote: __('%1$s quoted %2$s', 'daymark'),
				/* translators: 1: person's name, 2: Mark title */
				like: __('%1$s liked %2$s', 'daymark'),
				/* translators: 1: person's name, 2: Mark title */
				repost: __('%1$s reblogged %2$s', 'daymark'),
				/* translators: 1: person's name, 2: Mark title */
				mention: __('%1$s mentioned %2$s', 'daymark'),
			};
			const summary = sprintf(
				esc(
					replyTo
						? /* translators: 1: person's name, 2: title of the post you commented on */
						  __('%1$s replied to your comment on %2$s', 'daymark')
						: formats[kind] || formats.reply
				),
				`<strong>${esc(name)}</strong>`,
				titleHtml
			);

			// Replies, quotes, and mentions carry text worth showing; a like
			// or repost usually carries none (or a stock "liked this").
			const showText = 'reply' === kind || 'quote' === kind || 'mention' === kind;
			const text = showText ? toPlainText(item.comment_content || '') : '';
			const long = text.length > 140;
			const canReply = ('reply' === kind || 'quote' === kind) && Number(item.comment_ID || item.comment_id);
			const commentId = Number(item.comment_ID || item.comment_id || 0);
			const replyId = 'daymark-reply-' + commentId;

			const body = `
				<p class="daymark-notif__summary">${summary}</p>
				${text ? `<p class="daymark-note-card__text daymark-clamp">${esc(text)}</p>` : ''}
				${
					long
						? '<button type="button" class="daymark-note-card__showmore" data-showmore aria-expanded="false">' +
						  esc(__('Show more', 'daymark')) +
						  '</button>'
						: ''
				}
				${this.renderMeta(item)}`;

			const profileUrl = 'jetpack_like' === item.type ? item.author_url : item.source_url;
			const links = `
				${
					profileUrl
						? `<a class="daymark-note-card__link" href="${esc(profileUrl)}" target="_blank" rel="noopener" data-notif-open>${esc(
								'jetpack_like' === item.type
									? __('↗ View profile', 'daymark')
									: 'reply' === kind
									? __('↗ View on network', 'daymark')
									: __('↗ View their post', 'daymark')
						  )}</a>`
						: ''
				}
				${replyTo ? this.seeRepliesLink(replyTo.url, replyTo.subscription_post_id) : ''}
				${
					canReply
						? `<button type="button" class="daymark-note-card__reply" data-reply-toggle aria-expanded="false" aria-controls="${replyId}"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 14 4 9 9 4"></polyline><path d="M20 20v-7a4 4 0 0 0-4-4H4"></path></svg> ${esc(
								__('Reply', 'daymark')
						  )}</button>`
						: ''
				}`;

			const after = canReply
				? `<div class="daymark-reply" id="${replyId}" data-reply-form hidden>
						<label class="daymark-visually-hidden" for="${replyId}-input">${esc(__('Your reply', 'daymark'))}</label>
						<textarea id="${replyId}-input" class="daymark-textarea daymark-reply__input" data-reply-input rows="2" placeholder="${esc(
							__('Write a reply…', 'daymark')
						)}">${esc(replyDrafts[commentId] || '')}</textarea>
						<div class="daymark-reply__actions">
							<button type="button" class="daymark-btn daymark-btn--primary" data-reply-send>${esc(
								__('Send reply', 'daymark')
							)}</button>
							<button type="button" class="daymark-btn daymark-btn--text" data-reply-cancel>${esc(
								__('Cancel', 'daymark')
							)}</button>
						</div>
						<p class="daymark-reply__status" data-reply-status aria-live="polite"></p>
					</div>
					<p class="daymark-note-card__replied" data-replied hidden>${esc(__('Reply sent.', 'daymark'))}</p>`
				: '';

			return this.renderShell(item, { figure: this.renderFigure(item), body, links, after });
		},

		// A reply to a comment you sent to a followed post, found by checking
		// the original site (issue #559). Read-only: answering happens on
		// that site, or by commenting again from the post's replies.
		renderCommentReplyItem(item) {
			const name = item.author || __('Someone', 'daymark');
			const title = item.post_title || item.site || __('a post you follow', 'daymark');
			const summary = sprintf(
				esc(
					/* translators: 1: person's name, 2: title of the post you commented on */
					__('%1$s replied to your comment on %2$s', 'daymark')
				),
				`<strong>${esc(name)}</strong>`,
				this.followedPostLink(item.post_url, item.subscription_post_id, title)
			);
			const text = String(item.content || '');
			const body = `
				<p class="daymark-notif__summary">${summary}</p>
				${text ? `<p class="daymark-note-card__text daymark-clamp">${esc(text)}</p>` : ''}
				${
					text.length > 140
						? '<button type="button" class="daymark-note-card__showmore" data-showmore aria-expanded="false">' +
						  esc(__('Show more', 'daymark')) +
						  '</button>'
						: ''
				}
				${
					item.comment_excerpt
						? `<p class="daymark-notif__yours">${esc(
								sprintf(
									/* translators: %s: the start of the comment you sent */
									__('Your comment: %s', 'daymark'),
									item.comment_excerpt
								)
						  )}</p>`
						: ''
				}
				${this.renderMeta(item, item.site ? esc(item.site) : '')}`;
			const links = `
				${this.seeRepliesLink(item.post_url, item.subscription_post_id)}
				${
					item.reply_url
						? `<a class="daymark-note-card__link" href="${esc(
								item.reply_url
						  )}" target="_blank" rel="noopener" data-notif-open>${esc(__('↗ View reply', 'daymark'))}</a>`
						: ''
				}`;
			return this.renderShell(item, { figure: this.renderFigure(item), body, links });
		},

		// A link to a post on a site you follow: opens it in Daymark (with
		// its replies) when Daymark still has it, else on its own site.
		followedPostLink(url, subscriptionPostId, label) {
			const id = Number(subscriptionPostId) || 0;
			if (!url) {
				return `<strong>${esc(label)}</strong>`;
			}
			return id > 0
				? `<a class="daymark-notif__open" href="${esc(url)}" data-notif-open data-notif-subpost="${esc(String(id))}">${esc(label)}</a>`
				: `<a class="daymark-notif__open" href="${esc(url)}" target="_blank" rel="noopener" data-notif-open>${esc(label)}</a>`;
		},

		seeRepliesLink(url, subscriptionPostId) {
			const id = Number(subscriptionPostId) || 0;
			return url && id > 0
				? `<a class="daymark-note-card__link" href="${esc(url)}" data-notif-open data-notif-subpost="${esc(
						String(id)
				  )}">${esc(__('→ See all replies', 'daymark'))}</a>`
				: '';
		},

		// Opens a followed post in the post view with its replies showing,
		// Back returning here.
		async openFollowedPost(id, trigger) {
			if (this._openingPost) {
				return;
			}
			this._openingPost = true;
			trigger.setAttribute('aria-busy', 'true');
			try {
				const item = await apiGet('subscription-posts/' + Number(id));
				if (!item || !item.id) {
					throw new Error('missing');
				}
				pendingPostView = {
					kind: 'sub',
					item,
					returnTo: '#notifications',
					showReplies: true,
					list: { items: [], pager: null },
				};
				navigate('#post');
			} catch (err) {
				const message = __("Couldn't open this post. Try again.", 'daymark');
				if (trigger.isConnected) {
					showFlashBubble(trigger, message);
				}
				announce(message);
			} finally {
				this._openingPost = false;
				trigger.removeAttribute('aria-busy');
			}
		},

		// Several likes on one Mark under one date heading, as a single row:
		// up to three stacked avatars, "Ana and 3 others liked …", and a
		// "See who" list of everyone. Read and Archive act on every like in
		// the row; the row reads as unread while any of them is.
		renderLikeGroup(members) {
			const first = members[0];
			const others = members.length - 1;
			const name = (item) => item.comment_author || item.author || __('Someone', 'daymark');
			const title = first.post_title || __('(untitled Mark)', 'daymark');
			const titleHtml = first.post_url
				? `<a class="daymark-notif__open" href="${esc(first.post_url)}" data-notif-open>${esc(title)}</a>`
				: `<strong>${esc(title)}</strong>`;
			const summary = sprintf(
				esc(
					/* translators: 1: first person's name, 2: number of other people, 3: Mark title */
					_n('%1$s and %2$d other liked %3$s', '%1$s and %2$d others liked %3$s', others, 'daymark')
				),
				`<strong>${esc(name(first))}</strong>`,
				others,
				titleHtml
			);
			const avatars = members
				.slice(0, 2)
				.map((item) =>
					item.avatar
						? `<img class="daymark-notif__avatar" src="${esc(item.avatar)}" alt="" width="40" height="40" loading="lazy" decoding="async">`
						: '<span class="daymark-notif__avatar daymark-notif__avatar--empty"></span>'
				)
				.join('');
			const figure = `<span class="daymark-notif__figure daymark-notif__figure--stack" aria-hidden="true">${avatars}<span class="daymark-notif__badge daymark-notif__badge--like">${notifGlyph(
				HEART_GLYPH
			)}</span></span>`;
			const whoId = 'daymark-notif-who-' + first.id;
			const people = members
				.map((item) => {
					const url = 'jetpack_like' === item.type ? item.author_url : item.source_url;
					const label = esc(name(item));
					return `<li>${
						url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${label}</a>` : label
					} <span class="daymark-note-card__meta">${esc(item.source_label || '')}${
						item.date_gmt ? ' &middot; ' + esc(relativeTime(item.date_gmt)) : ''
					}</span></li>`;
				})
				.join('');
			const body = `
				<p class="daymark-notif__summary">${summary}</p>
				${this.renderMeta(first)}`;
			const links = `<button type="button" class="daymark-note-card__showmore" data-notif-who aria-expanded="false" aria-controls="${esc(
				whoId
			)}">${esc(__('See who', 'daymark'))}</button>`;
			const after = `<ul class="daymark-notif__who" id="${esc(whoId)}" hidden>${people}</ul>`;
			const group = Object.assign({}, first, { read: members.every((item) => item.read) });
			return this.renderShell(group, { figure, body, links, after, ids: members.map((item) => item.id) });
		},

		// A subscription currently having trouble fetching new posts
		// (`feed_issue`, still `active`) or fully flagged dead (`dead_feed`,
		// `status: 'error'`) — surfaced here instead of a separate wp-admin
		// notice (issue #189). No reply affordance applies — the only action
		// is managing the subscription itself, in wp-admin.
		renderSubscriptionIssueItem(item) {
			const isDead = 'dead_feed' === item.type;
			const siteLabel = item.site_title || item.site_url || __('A site you follow', 'daymark');
			const reason = item.last_error
				? esc(
						isDead
							? item.last_error
							: sprintf(
									/* translators: %s: the most recent fetch failure's reason. */
									__('Recent fetch issue: %s', 'daymark'),
									item.last_error
							  )
				  )
				: '';
			const body = `
				<p class="daymark-notif__summary"><strong>${esc(siteLabel)}</strong> ${esc(
					isDead ? __('stopped updating.', 'daymark') : __("isn't updating right now.", 'daymark')
				)}</p>
				${reason ? `<p class="daymark-note-card__text">${reason}</p>` : ''}
				${this.renderMeta(item)}`;
			const links = config.adminSubscriptionsUrl
				? `<a class="daymark-note-card__link daymark-notif__open" href="${esc(config.adminSubscriptionsUrl)}">${esc(
						__('→ Manage sites you follow', 'daymark')
				  )}</a>`
				: '';
			return this.renderShell(item, { figure: this.renderFigure(item), body, links });
		},

		// Several followed sites failing at once (often after a large
		// import), summarized as one card instead of one per site. Links to
		// Settings -> Daymark's Failing view for someone who can manage
		// subscriptions (item.manage_url is empty for anyone else).
		renderSubscriptionIssuesSummary(item) {
			const count = Number(item.count) || 0;
			const names = Array.isArray(item.site_titles) ? item.site_titles.filter(Boolean) : [];
			const more = count - names.length;
			let list = names.join(', ');
			if (more > 0) {
				list = sprintf(
					/* translators: 1: a list of site names, 2: how many more sites */
					_n('%1$s and %2$d more', '%1$s and %2$d more', more, 'daymark'),
					list,
					more
				);
			}
			const body = `
				<p class="daymark-notif__summary">${esc(
					sprintf(
						/* translators: %d: number of followed sites that aren't updating */
						_n("%d site you follow isn't updating.", "%d sites you follow aren't updating.", count, 'daymark'),
						count
					)
				)}</p>
				${list ? `<p class="daymark-note-card__text">${esc(list)}</p>` : ''}
				${this.renderMeta(item)}`;
			const links = item.manage_url
				? `<a class="daymark-note-card__link daymark-notif__open" href="${esc(item.manage_url)}">${esc(__('→ See which sites', 'daymark'))}</a>`
				: '';
			return this.renderShell(item, { figure: this.renderFigure(item), body, links });
		},

		// A passive, informational item (issue #346): something the site
		// owner may want to know about their own active-plugin setup and
		// decide on. Stays until archived.
		renderPluginOverlapItem(item) {
			const body = `<p class="daymark-notif__summary">${esc(item.message || '')}</p>`;
			const links = `<a class="daymark-note-card__link daymark-notif__open" href="${esc(config.pluginsUrl || '#')}">${esc(
				__('→ Manage plugins', 'daymark')
			)}</a>`;
			return this.renderShell(item, { figure: this.renderFigure(item), body, links });
		},

		bindShowMore(list) {
			list.querySelectorAll('[data-showmore]').forEach((button) => {
				button.addEventListener('click', () => {
					const text = button.parentElement.querySelector('.daymark-note-card__text');
					const expanded = text.classList.toggle('is-expanded');
					button.textContent = expanded ? __('Show less', 'daymark') : __('Show more', 'daymark');
					button.setAttribute('aria-expanded', expanded ? 'true' : 'false');
				});
			});
		},

		// Collapse every open reply box (one open at a time).
		closeAllReplies(list) {
			list.querySelectorAll('[data-reply-form]').forEach((form) => {
				form.hidden = true;
			});
			list.querySelectorAll('[data-reply-toggle]').forEach((toggle) => {
				toggle.setAttribute('aria-expanded', 'false');
			});
		},

		// Every notification a card stands for: one item, or every like in a
		// grouped likes row (data-notif-ids).
		itemsFor(card) {
			if (!card) {
				return [];
			}
			const ids = (card.getAttribute('data-notif-ids') || card.getAttribute('data-notif-id') || '')
				.split(',')
				.filter(Boolean);
			return this.items.filter((item) => ids.includes(item.id));
		},

		onListClick(event) {
			const list = event.currentTarget;
			const target = event.target;

			const readBtn = target.closest('[data-notif-read]');
			if (readBtn) {
				const items = this.itemsFor(readBtn.closest('[data-notif-id]'));
				if (items.length) {
					// A group is read only once every like in it is.
					this.setRead(items, !items.every((item) => item.read), readBtn);
				}
				return;
			}

			const archiveBtn = target.closest('[data-notif-archive]');
			if (archiveBtn) {
				const items = this.itemsFor(archiveBtn.closest('[data-notif-id]'));
				if (items.length) {
					this.archive(items, archiveBtn);
				}
				return;
			}

			const whoToggle = target.closest('[data-notif-who]');
			if (whoToggle) {
				const panel = document.getElementById(whoToggle.getAttribute('aria-controls'));
				const opening = 'true' !== whoToggle.getAttribute('aria-expanded');
				whoToggle.setAttribute('aria-expanded', opening ? 'true' : 'false');
				whoToggle.textContent = opening ? __('Hide names', 'daymark') : __('See who', 'daymark');
				if (panel) {
					panel.hidden = !opening;
				}
				return;
			}

			// Opening the Mark or the other person's post counts as reading
			// the notification. Fire and forget: the link still opens.
			const open = target.closest('[data-notif-open]');
			if (open) {
				const unread = this.itemsFor(open.closest('[data-notif-id]')).filter((item) => !item.read);
				if (unread.length) {
					unread.forEach((item) => {
						item.read = true;
					});
					apiPost('notifications/read', { ids: unread.map((item) => item.id) }).catch(() => {});
					this.updateCard(unread);
				}
				// A followed post opens in Daymark, unless the reader asked
				// for a new tab or window.
				const subId = Number(open.getAttribute('data-notif-subpost') || 0);
				if (subId > 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
					event.preventDefault();
					this.openFollowedPost(subId, open);
				}
				return;
			}

			const toggle = target.closest('[data-reply-toggle]');
			if (toggle) {
				const card = toggle.closest('.daymark-note-card');
				const form = card.querySelector('[data-reply-form]');
				const wasOpen = form && !form.hidden;
				this.closeAllReplies(list);
				if (form && !wasOpen) {
					form.hidden = false;
					toggle.setAttribute('aria-expanded', 'true');
					const input = form.querySelector('[data-reply-input]');
					if (input) {
						input.focus();
					}
				}
				return;
			}

			const cancel = target.closest('[data-reply-cancel]');
			if (cancel) {
				const card = cancel.closest('.daymark-note-card');
				const commentId = card && card.getAttribute('data-comment-id');
				if (commentId) {
					delete replyDrafts[commentId]; // Explicit discard.
				}
				this.closeAllReplies(list);
				return;
			}

			const send = target.closest('[data-reply-send]');
			if (send) {
				this.submitReply(send);
			}
		},

		// The card holding a notification: its own, or the grouped likes row
		// it belongs to.
		cardFor(item) {
			return Array.from(root.querySelectorAll('[data-notif-id]')).find((card) =>
				(card.getAttribute('data-notif-ids') || card.getAttribute('data-notif-id')).split(',').includes(item.id)
			);
		},

		// Redraws a card's read state in place, without re-rendering the
		// list: on the Unread tab, a card just marked read stays where it is
		// until the tab changes, so nothing jumps out from under a finger.
		updateCard(items) {
			const card = this.cardFor(items[0]);
			if (card) {
				const read = this.itemsFor(card).every((item) => item.read);
				card.classList.toggle('daymark-note-card--unread', !read);
				const button = card.querySelector('[data-notif-read]');
				if (button) {
					const readLabel = read ? __('Mark as unread', 'daymark') : __('Mark as read', 'daymark');
					button.title = readLabel;
					button.innerHTML = `${notifGlyph(read ? UNREAD_GLYPH : CHECK_GLYPH)}<span class="daymark-visually-hidden">${esc(
						readLabel
					)}</span>`;
				}
				const hidden = card.querySelector('.daymark-notif__body > .daymark-visually-hidden');
				if (read && hidden) {
					hidden.remove();
				} else if (!read && !hidden) {
					card.querySelector('.daymark-notif__body').insertAdjacentHTML(
						'afterbegin',
						`<span class="daymark-visually-hidden">${esc(__('Unread:', 'daymark'))}</span>`
					);
				}
			}
			this.refreshCounts();
		},

		async setRead(items, read, button) {
			const previous = items.map((item) => item.read);
			items.forEach((item) => {
				item.read = read;
			});
			this.updateCard(items);
			announce(read ? __('Marked as read.', 'daymark') : __('Marked as unread.', 'daymark'));
			try {
				await apiPost(read ? 'notifications/read' : 'notifications/unread', { ids: items.map((item) => item.id) });
			} catch (err) {
				items.forEach((item, i) => {
					item.read = previous[i];
				});
				this.updateCard(items);
				if (button && button.isConnected) {
					showFlashBubble(button, __("Couldn't save. Try again.", 'daymark'));
				}
			}
		},

		async markAllRead(button) {
			const unread = this.items.filter((item) => !item.read);
			if (!unread.length) {
				return;
			}
			button.disabled = true;
			unread.forEach((item) => {
				item.read = true;
			});
			this.renderList(root.querySelector('[data-notification-list]'));
			try {
				await apiPost('notifications/read', { all: true });
				announce(__('All notifications marked as read.', 'daymark'));
			} catch (err) {
				unread.forEach((item) => {
					item.read = false;
				});
				this.renderList(root.querySelector('[data-notification-list]'));
				announce(__("Couldn't mark notifications as read.", 'daymark'));
			}
			this.refreshCounts();
		},

		// Archiving removes the notification (or every like in a grouped
		// row) from the list right away and offers Undo for a few seconds.
		// The comment or like itself stays.
		async archive(items, button) {
			const list = root.querySelector('[data-notification-list]');
			const card = button.closest('[data-notif-id]');
			// Where focus goes once the card is gone: the next card, else
			// the previous one, else the selected tab.
			const cards = Array.from(list.querySelectorAll('[data-notif-id]'));
			const position = cards.indexOf(card);
			const neighbor = cards[position + 1] || cards[position - 1];
			const neighborId = neighbor ? neighbor.getAttribute('data-notif-id') : '';

			const removed = items
				.map((item) => ({ item, index: this.items.indexOf(item) }))
				.filter((entry) => entry.index >= 0);
			this.items = this.items.filter((item) => !items.includes(item));
			this.renderList(list);
			this.lastArchived = removed;
			this.showUndo(removed.length);

			const next = neighborId ? list.querySelector(`[data-notif-id="${CSS.escape(neighborId)}"]`) : null;
			const focusTarget = next
				? next.querySelector('[data-notif-archive]')
				: root.querySelector('[data-notif-tab][aria-selected="true"]');
			if (focusTarget) {
				focusTarget.focus();
			}

			try {
				await apiPost('notifications/archive', { ids: items.map((item) => item.id) });
				items.forEach((item) => {
					item.read = true;
				});
			} catch (err) {
				this.restore(removed);
				this.hideUndo();
				announce(__("Couldn't archive that notification.", 'daymark'));
			}
		},

		// Put archived items back at their old places, lowest index first so
		// each index still points where it did.
		restore(removed) {
			removed
				.slice()
				.sort((a, b) => a.index - b.index)
				.forEach(({ item, index }) => {
					if (this.items.indexOf(item) < 0) {
						this.items.splice(Math.min(index, this.items.length), 0, item);
					}
				});
			this.renderList(root.querySelector('[data-notification-list]'));
		},

		showUndo(count) {
			const bar = root.querySelector('[data-notif-undo]');
			if (!bar) {
				return;
			}
			const text =
				count > 1
					? sprintf(
							/* translators: %d: number of notifications archived */
							_n('%d notification archived.', '%d notifications archived.', count, 'daymark'),
							count
					  )
					: __('Notification archived.', 'daymark');
			bar.querySelector('[data-notif-undo-text]').textContent = text;
			bar.hidden = false;
			announce(text + ' ' + __('Undo is available.', 'daymark'));
			clearTimeout(this.undoTimer);
			this.undoTimer = setTimeout(() => this.hideUndo(), 6000);
		},

		hideUndo() {
			clearTimeout(this.undoTimer);
			const bar = root.querySelector('[data-notif-undo]');
			if (bar) {
				bar.hidden = true;
			}
		},

		async undoArchive() {
			const removed = this.lastArchived;
			this.hideUndo();
			if (!removed || !removed.length) {
				return;
			}
			this.lastArchived = null;
			this.restore(removed);
			const card = this.cardFor(removed[0].item);
			const focusTarget = card && card.querySelector('[data-notif-archive]');
			if (focusTarget) {
				focusTarget.focus();
			}
			announce(__('Notification restored.', 'daymark'));
			try {
				await apiPost('notifications/unarchive', { ids: removed.map((entry) => entry.item.id) });
			} catch (err) {
				this.items = this.items.filter((item) => !removed.some((entry) => entry.item === item));
				this.renderList(root.querySelector('[data-notification-list]'));
				announce(__("Couldn't restore that notification.", 'daymark'));
			}
		},

		onReplyInput(event) {
			const field = event.target.closest('[data-reply-input]');
			if (!field) {
				return;
			}
			const card = field.closest('.daymark-note-card');
			const commentId = card && card.getAttribute('data-comment-id');
			if (!commentId) {
				return;
			}
			if (field.value) {
				replyDrafts[commentId] = field.value;
			} else {
				delete replyDrafts[commentId];
			}
		},

		async submitReply(sendBtn) {
			const card = sendBtn.closest('.daymark-note-card');
			const form = card.querySelector('[data-reply-form]');
			const input = form.querySelector('[data-reply-input]');
			const status = form.querySelector('[data-reply-status]');
			const cancelBtn = form.querySelector('[data-reply-cancel]');
			const commentId = card.getAttribute('data-comment-id');
			const content = (input.value || '').trim();
			if (!content) {
				status.textContent = __('Write a reply first.', 'daymark');
				input.focus();
				return;
			}
			sendBtn.disabled = true;
			if (cancelBtn) {
				cancelBtn.disabled = true;
			}
			sendBtn.textContent = __('Sending…', 'daymark');
			status.textContent = '';
			try {
				await apiPost('notifications/' + commentId + '/reply', { content });
				delete replyDrafts[commentId];
				input.value = '';
				form.hidden = true;
				const toggle = card.querySelector('[data-reply-toggle]');
				if (toggle) {
					toggle.setAttribute('aria-expanded', 'false');
				}
				const replied = card.querySelector('[data-replied]');
				if (replied) {
					replied.hidden = false;
				}
				// The server marks a replied-to notification read.
				const items = this.itemsFor(card).filter((item) => !item.read);
				if (items.length) {
					items.forEach((item) => {
						item.read = true;
					});
					this.updateCard(items);
				}
			} catch (err) {
				sendBtn.disabled = false;
				if (cancelBtn) {
					cancelBtn.disabled = false;
				}
				sendBtn.textContent = __('Send reply', 'daymark');
				status.textContent = sprintf(
					/* translators: %s: error message */
					__('Reply failed. %s', 'daymark'),
					err.message
				);
			}
		},
	};

	// --- Following: the sites you follow, a page under Me ---
	//
	// Opened by the Following row of Me's Connections card, with a Back
	// button to Me, or by "See all" on Explore's People row, with a Back
	// button to Explore. Every followed site, favorites first, then A to Z,
	// each with its star for someone who can manage follows, plus Follow a
	// site. Tapping a site shows its posts in Explore. This list used to
	// sit at the bottom of Explore, under a People row of the same sites.
	const FollowingScreen = {
		render() {
			// Where Back goes: Explore when its People row's "See all"
			// opened this page, Me otherwise. It is kept on the history
			// entry too (see init()), so returning to this page later, as
			// with Back from a site's posts, still knows. Drawn again after
			// following a site, it keeps what it had.
			const saved = window.history.state && window.history.state.daymarkFollowingFrom;
			if (followingReturnTo) {
				this.returnTo = followingReturnTo;
			} else if ('#following' !== currentScreen || !this.returnTo) {
				this.returnTo = '#explore' === saved ? '#explore' : '#me';
			}
			followingReturnTo = '';
			const fromExplore = '#explore' === this.returnTo;
			return `
			<header class="daymark-topbar">
				${backLinkWithIcon(this.returnTo, fromExplore ? __('Back to Explore', 'daymark') : __('Back to Me', 'daymark'))}
				<h1 class="daymark-topbar__title" tabindex="-1" data-daymark-focus>${esc(__('Following', 'daymark'))}</h1>
			</header>
			<section class="daymark-screen">
				<div class="daymark-following__top">
				<div class="daymark-follow__heading">
					<p class="daymark-following__count" data-following-count aria-live="polite"></p>
					${
						config.canManageSubscriptions
							? `<button type="button" class="daymark-btn daymark-btn--secondary daymark-follow__open" data-follow-site>${esc(
									__('+ Follow a site', 'daymark')
							  )}</button>`
							: ''
					}
				</div>
				<p class="daymark-following__alert" data-following-alert hidden></p>
				${
					config.canManageSubscriptions
						? `<p class="daymark-field__help">${esc(
								__('Star a site to check it every hour and get a notification when it posts.', 'daymark')
						  )}</p>`
						: ''
				}
				</div>
				<div class="daymark-recent__list" data-following-list>
					${skeletonRows(3, 'site')}
					<span class="daymark-visually-hidden">${esc(__('Loading', 'daymark'))}</span>
				</div>
			</section>
			${navFooterMarkup(fromExplore ? 'explore' : 'me')}`;
		},

		bindEvents() {
			const list = root.querySelector('[data-following-list]');
			if (list) {
				list.addEventListener('click', (event) => {
					const star = event.target.closest('[data-favorite-toggle]');
					if (star) {
						toggleFavoriteSite(star);
						return;
					}
					const site = event.target.closest('[data-following-site]');
					if (site) {
						applySourceFilter(site.getAttribute('data-following-site'));
					}
				});
			}
			bindDismissible(this, [navFooterDismissEntry(this)]);
			bindNavFooter(this);
		},

		async init() {
			// Before showScreen() stamps this history entry, which keeps
			// what is already on it.
			const state = window.history.state;
			window.history.replaceState(
				Object.assign({}, state && 'object' === typeof state ? state : {}, { daymarkFollowingFrom: this.returnTo }),
				''
			);
			const list = root.querySelector('[data-following-list]');
			if (!list) {
				return;
			}
			// The sites, and (from the Connections card's own answer) how
			// many of them can't be reached and where to fix that. The
			// second is an extra: without it the list still shows.
			const [subscriptions, connections] = await Promise.all([
				fetchSubscriptions(),
				apiGet('connections').catch(() => null),
			]);
			if (!list.isConnected) {
				return;
			}
			this.showSites(list, subscriptions);
			this.showFailing((connections && connections.following) || {});
		},

		showSites(list, subscriptions) {
			const count = root.querySelector('[data-following-count]');
			if (count) {
				count.textContent = subscriptions.length
					? sprintf(
							/* translators: %s: number of sites followed */
							_n('%s site', '%s sites', subscriptions.length, 'daymark'),
							subscriptions.length
					  )
					: '';
			}
			if (!subscriptions.length) {
				list.innerHTML = `<p class="daymark-empty">${esc(
					config.canManageSubscriptions
						? __("You're not following any sites yet. Tap Follow a site to add the first one.", 'daymark')
						: __("You're not following any sites yet.", 'daymark')
				)}</p>`;
				return;
			}
			const label = (sub) => (sub.site_title && sub.site_title.trim() ? sub.site_title : sub.site_url);
			list.innerHTML = subscriptions
				.slice()
				.sort(
					(a, b) =>
						Number(!!b.favorite) - Number(!!a.favorite) ||
						label(a).localeCompare(label(b), undefined, { sensitivity: 'base' })
				)
				.map((sub) => {
					const name = label(sub);
					const icon = sub.site_icon_url
						? `<img class="daymark-recent__thumb" src="${esc(sub.site_icon_url)}" alt="" />`
						: `<span class="daymark-recent__thumb daymark-recent__thumb--glyph" aria-hidden="true">${esc(
								name.charAt(0).toUpperCase()
						  )}</span>`;
					const open = `<button type="button" class="daymark-recent__item daymark-recent__item--button" data-following-site="${esc(
						String(sub.id)
					)}">${icon}<span class="daymark-recent__body"><span class="daymark-recent__title">${esc(
						name
					)}</span></span></button>`;
					if (!config.canManageSubscriptions) {
						return open;
					}
					return `<div class="daymark-follow__row">${open}${favoriteToggleMarkup(sub.id, name, !!sub.favorite)}</div>`;
				})
				.join('');
		},

		// "2 sites need a look", while any followed site can't be reached:
		// a link to them in WordPress for someone who can open that screen
		// (`following.url`), and plain words for anyone else.
		showFailing(following) {
			const alert = root.querySelector('[data-following-alert]');
			const failing = Number(following.failing) || 0;
			if (!alert || !failing) {
				return;
			}
			const text = sprintf(
				/* translators: %s: number of followed sites that can't be reached */
				_n("%s site can't be reached", "%s sites can't be reached", failing, 'daymark'),
				failing
			);
			alert.innerHTML = following.url
				? `<a class="daymark-following__alertlink" href="${esc(following.url)}"><span>${esc(
						text
				  )}</span>${leavesAppMarker()}</a>`
				: esc(text);
			alert.hidden = false;
		},
	};

	// --- Init ---

	SCREENS = {
		'#home': HomeScreen,
		'#create': CreateScreen,
		'#success': SuccessScreen,
		'#post': PostScreen,
		'#reblog': ReblogScreen,
		'#notifications': NotificationsScreen,
		'#explore': ExploreScreen,
		'#me': MeScreen,
		'#following': FollowingScreen,
	};

	window.addEventListener('hashchange', () => {
		showScreen(window.location.hash);
	});

	// "Follow a site" from anywhere it's offered (Me, its Following page, an
	// empty Timeline, a follow link). After following, the Following page,
	// Explore and Home reload so the new site and its posts appear.
	function reloadAfterFollowing() {
		const hash = window.location.hash || '#home';
		if ('#following' === hash || '#explore' === hash || '#home' === hash) {
			showScreen(hash);
		}
	}

	root.addEventListener('click', (event) => {
		const trigger = event.target.closest('[data-follow-site]');
		if (!trigger || !config.canManageSubscriptions) {
			return;
		}
		event.preventDefault();
		// A suggestion's Follow button carries the site's address.
		FollowSiteSheet.show(trigger, reloadAfterFollowing, trigger.getAttribute('data-follow-site') || '');
	});

	// A drop landing outside the composer's own picker zone (issue #260)
	// would otherwise fall through to the browser's default behavior —
	// navigating the whole app away to the dropped file's raw content,
	// losing whatever composer state was in progress. This permanent,
	// app-wide guard runs regardless of which screen is open (not just
	// Create), since the cost of getting it wrong (a lost draft) is the
	// same everywhere; the picker zone's own dragover/drop handlers
	// (CreateScreen.bindEvents()) still run first and do the real work.
	window.addEventListener('dragover', (event) => event.preventDefault());
	window.addEventListener('drop', (event) => event.preventDefault());

	// A .daymark-sheet (TextPromptSheet/AIAssistSheet/InteractionHintSheet/
	// CommentUndeliverableSheet — all `position: fixed; inset: 0`) is sized
	// off the CSS viewport, which iOS Safari's on-screen keyboard shrinks
	// visually without moving a fixed element to match — the keyboard covers
	// part of the page instead of the "fixed" sheet resizing to sit above
	// it. That left a gap between the sheet's own visible bottom and the top
	// of the keyboard where the real page underneath showed through, and
	// could leave a focused field's own caret rendering outside the sheet's
	// now-mismatched clipped bounds (reported directly against the Reblog
	// caption field). The Visual Viewport API reports the *actually*
	// visible area directly, keyboard included, so syncing every open
	// sheet's own height/top to it keeps the sheet exactly matched to what
	// the reader can actually see regardless of iOS version-specific `dvh`
	// behavior around the keyboard.
	if (window.visualViewport) {
		window.visualViewport.addEventListener('resize', syncSheetsToVisualViewport);
		window.visualViewport.addEventListener('scroll', syncSheetsToVisualViewport);
	}

	// The caption box's height depends on its width, so fit it again when
	// the window changes size (a phone turned sideways, a resized window).
	let captionFitFrame = 0;
	window.addEventListener('resize', () => {
		if (captionFitFrame) {
			return;
		}
		captionFitFrame = window.requestAnimationFrame(() => {
			captionFitFrame = 0;
			fitCaptionField(document.getElementById('daymark-caption'));
		});
	});

	// A broken `data-img-fallback`-carrying <img> (see imgWithFallback()
	// above) degrades to a glyph span in its place instead of the browser's
	// broken-image icon. One delegated listener for the whole app rather
	// than a per-screen binding, since the failure this guards against
	// (an unverified favicon guess 404ing) can happen on any screen that
	// renders a subscription's site icon or post thumbnail. The `error`
	// event doesn't bubble, so this has to listen on the capturing phase.
	window.addEventListener(
		'error',
		(event) => {
			const img = event.target;
			if (!(img instanceof HTMLImageElement) || !img.dataset.imgFallback) {
				return;
			}
			const span = document.createElement('span');
			span.className = img.dataset.imgFallbackClass || '';
			span.setAttribute('aria-hidden', 'true');
			span.textContent = img.dataset.imgFallback;
			img.replaceWith(span);
		},
		true
	);

	// Every lazy picture in the app (`loading="lazy"`: card pictures from
	// imgWithFallback(), pictures inside an opened post, avatars) is started
	// by the app itself once it is within PICTURE_LOOKAHEAD of the screen.
	// Left to the browser, how near "near" is varies a great deal, and some
	// wait until the picture is almost on screen, so it pops in late while
	// you scroll. Switching a waiting picture to `loading="eager"` makes the
	// browser fetch it at once, and it is still lazy for everything further
	// away, so a long Timeline doesn't fetch every picture on it.
	//
	// One observer for the whole app, fed by a MutationObserver, because
	// screens draw their markup as strings in many places. A picture in a
	// strip that scrolls sideways (Look back, People) stays with the
	// browser's own timing until it is scrolled to. Without either
	// observer, pictures simply stay lazy.
	function watchLazyPictures() {
		if (!('IntersectionObserver' in window) || !('MutationObserver' in window)) {
			return;
		}
		const ahead = new IntersectionObserver(
			(entries) => {
				for (const entry of entries) {
					if (entry.isIntersecting) {
						ahead.unobserve(entry.target);
						entry.target.loading = 'eager';
					}
				}
			},
			{ rootMargin: PICTURE_LOOKAHEAD }
		);
		const watch = (node) => {
			if (!(node instanceof Element)) {
				return;
			}
			if (node.matches('img[loading="lazy"]')) {
				ahead.observe(node);
			}
			node.querySelectorAll('img[loading="lazy"]').forEach((img) => ahead.observe(img));
		};
		new MutationObserver((records) => {
			for (const record of records) {
				record.addedNodes.forEach(watch);
			}
		}).observe(document.body, { childList: true, subtree: true });
		watch(document.body);
	}
	watchLazyPictures();

	// Explore/Search/Me are real server routes (Daymark_Routes), same as
	// notifications already was — a direct load or refresh at
	// /daymark/{screen} arrives here via window.daymarkApp.screen so the
	// SPA boots straight into the right tab instead of always landing on
	// Timeline first.
	const SERVER_ROUTED_SCREENS = ['notifications', 'explore', 'search', 'me'];
	const initialHash =
		window.location.hash ||
		(SERVER_ROUTED_SCREENS.includes(config.screen) ? '#' + config.screen : '#home');
	// A share-sheet draft (Daymark_Share_Target) redirects here with
	// pendingDraftId set — open straight into that draft's composer instead
	// of rendering the normal initial screen first and only then swapping
	// it out once the fetch resolves (which would flash an empty composer
	// in between). A failed fetch (tampered id, network hiccup) falls back
	// to the ordinary boot instead of leaving the shell blank.
	if (config.pendingDraftId) {
		openDraft(config.pendingDraftId).catch(() => showScreen(initialHash));
	} else if (config.pendingPostId && !window.location.hash) {
		// Tapped a push about a favorite site's new post, or about a reply
		// to your comment on a followed post (daymark_replies=1, which also
		// opens the post's replies): open that post, with Back going to the
		// Timeline. Drop the parameters so a reload lands on the Timeline
		// instead of opening the post again.
		let showReplies = false;
		try {
			const clean = new URL(window.location.href);
			showReplies = '1' === clean.searchParams.get('daymark_replies');
			clean.searchParams.delete('daymark_post');
			clean.searchParams.delete('daymark_replies');
			window.history.replaceState(window.history.state, '', clean.pathname + clean.search);
		} catch (err) {
			// Leave the address as it is.
		}
		apiGet('subscription-posts/' + Number(config.pendingPostId))
			.then((item) => {
				if (!item || !item.id) {
					throw new Error('missing');
				}
				pendingPostView = {
					kind: 'sub',
					item,
					returnTo: '#home',
					showReplies,
					list: { items: [], pager: null },
				};
				navigate('#post');
			})
			.catch(() => showScreen(initialHash));
	} else if (config.pendingFollowUrl) {
		// A follow link (Daymark_Follow_Link), most often from a "Follow me
		// with Daymark" block on someone else's site: open the usual screen
		// with Follow a site on top and that site's address filled in.
		// Nothing is looked up until the person taps Find feeds. Drop the
		// parameter so a reload doesn't open it again.
		try {
			const clean = new URL(window.location.href);
			clean.searchParams.delete('daymark_follow_site');
			window.history.replaceState(window.history.state, '', clean.pathname + clean.search + clean.hash);
		} catch (err) {
			// Leave the address as it is.
		}
		showScreen(initialHash);
		// No button opened the sheet, so closing it hands focus back to the
		// screen's heading, where showScreen() just put it, not to the page.
		const heading = root.querySelector('[data-daymark-focus]');
		if (config.canManageSubscriptions) {
			FollowSiteSheet.show(heading, reloadAfterFollowing, config.pendingFollowUrl);
		} else {
			InteractionHintSheet.show(
				{
					glyph: FOLLOW_GLYPH,
					title: __('Ask an administrator to follow this site', 'daymark'),
					body: sprintf(
						/* translators: %s: the address of the site someone asked to follow */
						__(
							'Only this site\'s administrators can follow sites with Daymark. Ask one of them to follow %s.',
							'daymark'
						),
						config.pendingFollowUrl
					),
				},
				heading
			);
		}
	} else if (config.pendingType) {
		// An external launcher (wp-admin's "+New -> Daymark" item,
		// Daymark_Admin_Bar) wants the composer to open pre-set to a
		// specific type — the same one-shot state.pendingType mechanism the
		// in-app Home launcher already uses when a bubble is tapped, just
		// seeded here from window.daymarkApp.pendingType instead.
		resetComposer();
		state.pendingType = config.pendingType;
		showScreen('#create');
	} else {
		showScreen(initialHash);
	}

	// --- Offline queue: sync triggers ---
	//
	// Catches connectivity returning while the app is already open (the
	// composer's own submitOrQueue()/runAutosave() calls handle the moment
	// a save is attempted while offline; this is the other half — actually
	// sending what's queued once there's a network again). Also flushed
	// once at boot, in case items are still pending from a previous
	// offline session and connectivity is already back by the time this
	// load happens.
	//
	// A session that booted from the offline-fallback shell (issue #126;
	// assets/offline-boot.js sets config.offlineShell) reloads instead of
	// flushing in place — that config is deliberately nonce-less and
	// connector/category-empty (see build_app_config()'s own docblock), so
	// the only way back to a fully real session is the same fresh
	// /daymark navigation any other cold load gets. Nothing already queued
	// is lost: IndexedDB survives the reload and flushes again on the very
	// next boot, same as this listener already does below.
	// A home-screen app often resumes from the background instead of
	// reloading, and the browser only looks for a new service worker on a
	// page load. Asking on return to the foreground means a plugin update
	// installs in the background and is used from the next launch, rather
	// than waiting until the phone happens to close the app. At most once
	// an hour, since each check is a request for /daymark/sw.js.
	let lastAppUpdateCheck = Date.now();
	function checkForAppUpdate() {
		if (!('serviceWorker' in navigator) || config.offlineShell || !navigator.onLine) {
			return;
		}
		if (Date.now() - lastAppUpdateCheck < 60 * 60 * 1000) {
			return;
		}
		lastAppUpdateCheck = Date.now();
		navigator.serviceWorker
			.getRegistration(config.appUrl)
			.then((registration) => (registration ? registration.update() : null))
			.catch(() => {});
	}

	// Set the app badge from the boot config. The offline-fallback shell's
	// cached config can be stale, so it leaves the badge as it was.
	if (!config.offlineShell) {
		updateAppBadge(config.notifications ? config.notifications.unreadCount : 0);
	}

	// Save the newest Timeline card seen before the app is hidden or
	// closed, rather than losing the last debounced save.
	document.addEventListener('visibilitychange', () => {
		if ('hidden' === document.visibilityState) {
			flushLastSeenSave(true);
			flushPositionSave(true);
		} else {
			checkUnreadNotifications();
			// iOS drops a backgrounded app's requests; retry uploads now.
			wakeUploads();
			checkForAppUpdate();
		}
	});

	window.addEventListener('online', () => {
		if (config.offlineShell) {
			window.location.reload();
			return;
		}
		wakeUploads();
		flushOfflineQueue().catch(() => {});
		syncInteractionHints();
		refreshPendingSection();
	});

	// A pending card being sent shows "waiting" rather than "uploading"
	// while the device is offline.
	window.addEventListener('offline', () => {
		refreshPendingSection();
		state.files.forEach((entry) => CreateScreen.refreshUploadStatus(entry));
	});

	// Progress records for uploads the site has long since discarded.
	pruneUploadProgress(UPLOAD_PROGRESS_MAX_AGE_MS);
	// Send any interaction hint this device saw while it couldn't reach
	// the server, and claim pre-#322 device-wide hint keys.
	syncInteractionHints();
	// A record still marked 'uploading' at boot means the page that started
	// it was closed or reloaded before the request finished — nothing is
	// actually in flight anymore, so it's downgraded to plain 'queued'
	// before the first flush, rather than showing a stale "Uploading" chip
	// for a request that isn't running.
	getAllPendingMarks()
		.then((pending) =>
			Promise.all(
				pending
					.filter((record) => record.status === 'uploading')
					.map((record) => updatePendingMark(record.id, record.targetId, record.payload, 'queued'))
			)
		)
		.catch(() => {})
		.then(() => flushOfflineQueue().catch(() => {}));

	// --- Bookmarks: refresh the offline content cache at boot ---
	//
	// issue #193's own explicit requirement: opening Daymark on a new
	// device (or any fresh app-shell load) should make sure every
	// currently-bookmarked item's full content is cached for offline
	// viewing, not just whatever happened to already be cached on this
	// device. Never awaited — a slow or offline sync attempt must never
	// delay the app shell's own first render; syncBookmarkCache() itself
	// is already best-effort end to end (see its own docblock).
	syncBookmarkCache().catch(() => {});

	// --- Push notifications: re-sync push subscription at boot (issue #530) ---
	//
	// Fallback for browsers that don't fire pushsubscriptionchange (Safari
	// on iOS/iPadOS) or if the push address was changed while the app was
	// closed. Re-sending is idempotent.
	syncPushSubscription().catch(() => {});

	// --- Service worker (PWA; cold-offline-load support, issue #126) ---
	//
	// Registered at /daymark/sw.js (a plain templated echo of
	// assets/daymark-sw.js — see Daymark_Routes::maybe_load_app_shell()),
	// not the static file under the plugin's own assets/ directory, and
	// with an explicit scope covering the app's own base (config.appUrl,
	// e.g. /daymark/) — this is what lets the worker actually control
	// /daymark* navigations, unlike the narrower, effectively-inert
	// assets-directory-only scope this registration used before. See
	// assets/daymark-sw.js's own docblock for exactly what that worker
	// does and doesn't cache under this wider scope.
	//
	// A stale registration at the old, narrower scope (assetsUrl) is
	// explicitly unregistered first — it never controlled any real page
	// anyway (see daymark-sw.js's own history), so this is just cleanup,
	// not a behavior change for anyone already running it.
	//
	// Feature-detected and failure-tolerant throughout: if registration
	// fails (HTTP-only local sites, older browsers), the app works
	// unchanged, exactly as before this feature existed.
	if ('serviceWorker' in navigator) {
		navigator.serviceWorker.addEventListener('message', (event) => {
			if (event.data && 'daymark-push-subscription-change' === event.data.type) {
				syncPushSubscription().catch(() => {});
			}
		});
	}

	if ('serviceWorker' in navigator && config.appUrl) {
		navigator.serviceWorker
			.getRegistrations()
			.then((registrations) => {
				registrations.forEach((registration) => {
					if (config.assetsUrl && registration.scope === config.assetsUrl) {
						registration.unregister().catch(() => {});
					}
				});
			})
			.catch(() => {})
			.then(() =>
				navigator.serviceWorker.register(config.appUrl + 'sw.js', { scope: config.appUrl }).catch(() => {
					/* Never let SW registration break the app. */
				})
			)
			.then(() => {
				// Warms the service worker's own redacted config.json cache
				// (issue #126) — this normal, inline-configured boot path
				// never otherwise has a reason to fetch that endpoint (it
				// already has window.daymarkApp), but without this, a
				// device's very first-ever cold-offline load would find
				// nothing cached there at all: assets/offline-boot.js is the
				// only other caller, and it only ever runs on the
				// offline-fallback shell itself.
				//
				// Deliberately gated on navigator.serviceWorker.ready, and
				// posted as a message to registration.active rather than
				// issued as a plain page-side fetch() for the service
				// worker's own fetch handler to intercept — CI investigation
				// (issue #126) found that a runtime fetch dispatched
				// immediately after .ready resolves on a registration that
				// only just finished activating is not reliably routed
				// through that worker's fetch handler yet, even though
				// .ready has already resolved: the page's own fetch settled
				// fine (a live 200 reached it in well under a second) while
				// the redact+cache.put side effect the fetch handler is
				// supposed to trigger never ran. A message posted directly
				// to the active worker has no such dependency on
				// fetch-interception timing — see assets/daymark-sw.js's
				// 'daymark-warm-config-cache' handler, which does the
				// identical fetch-and-cache work from inside the worker
				// itself instead. Fire-and-forget beyond that, like every
				// other best-effort boot task above. Skipped on the offline
				// shell itself (config.offlineShell), which already made
				// this exact fetch moments ago during its own boot.
				if (config.appUrl && !config.offlineShell) {
					navigator.serviceWorker.ready
						.then((registration) => {
							if (registration.active) {
								registration.active.postMessage({
									type: 'daymark-warm-config-cache',
									url: config.appUrl + 'config.json',
								});
							}
						})
						.catch(() => {});
				}
			})
			.catch(() => {});
	}
})();

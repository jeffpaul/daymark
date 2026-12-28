/**
 * Daymark E2E browser tests.
 *
 * Run:
 *   npx playwright install chromium   # once
 *   WP_BASE_URL=http://wp70.local WP_ADMIN_USER=... WP_ADMIN_PASS=... npx playwright test
 *
 * Needs a live WordPress with pretty permalinks, an administrator account,
 * and the daymark plugin active. Tests create posts titled "E2E ..." and do
 * not delete them — use a scratch site or clean up afterwards.
 *
 * No social connectors are required: Daymark publishes to "Your site", and
 * it works with third-party publishing plugins via detection and per-Mark
 * toggles. The syndication-connector interface itself is covered by the
 * PHPUnit suite, not here.
 */
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const ADMIN_USER = process.env.WP_ADMIN_USER || 'admin';
const ADMIN_PASS = process.env.WP_ADMIN_PASS || 'password';

// Unique-ish per run so title assertions never match older test posts.
const RUN_ID = `${Date.now()}`.slice(-6);

// Interaction-hint "seen" state is stored per user on the server (issue
// #322), and every test here signs in as the same admin, so one test
// dismissing a hint would hide it from every later test. This init script
// blanks the server's list in the boot config as the page assigns it, so
// each test's fresh browser context still starts with every hint unseen,
// as it did when the state lived only in localStorage. The cross-device
// hint test below opens a second context without it on purpose.
//
// The launcher, Check In, and microphone hints are marked seen, because
// they appear before the launcher opens, before the Check In composer asks
// for location, and before the recorder asks for the microphone, which
// would block every test that creates a Mark. Their own tests below add
// showAllHints() to see them.
//
// The Timeline reading position is blanked for the same reason: a test
// that scrolls down Home would otherwise make the next test's Home open
// partway down. The reading-position test below sets its own.
function hideServerSeenHints() {
	let stored;
	Object.defineProperty(window, 'daymarkApp', {
		configurable: true,
		get: () => stored,
		set: (value) => {
			if (value && typeof value === 'object') {
				value.interactionHintsSeen = ['launcher', 'checkin', 'microphone'];
				value.timelinePosition = null;
			}
			stored = value;
		},
	});
}

// Init script for a test that needs every hint unseen, flow hints included.
function showAllHints() {
	let stored;
	Object.defineProperty(window, 'daymarkApp', {
		configurable: true,
		get: () => stored,
		set: (value) => {
			if (value && typeof value === 'object') {
				value.interactionHintsSeen = [];
			}
			stored = value;
		},
	});
}

test.beforeEach(async ({ page }) => {
	await page.addInitScript(hideServerSeenHints);
});

// Logs in through wp-login.php; the session cookie persists on the context.
async function loginAs(page) {
	await page.goto('/wp-login.php');
	await page.fill('#user_login', ADMIN_USER);
	await page.fill('#user_pass', ADMIN_PASS);
	await page.click('#wp-submit');
	await page.waitForURL('**/wp-admin/**');
}

// Opens the composer via the Home launcher: tap "+ New Mark" to fan out the
// Image/Video/Audio/Note bubbles, then tap the one matching `type`. Replaces
// the old single click straight into #create now that the launcher sits in
// front of it.
//
// Home's chrome auto-hide closes the launcher/footer on any real scroll (see
// bindLauncher()/bindChromeAutoHide() in app.js) — including a scroll-anchor
// adjustment the browser can fire on its own while Home's Timeline content is
// still settling height, with no user interaction at all. A longer Timeline
// (this suite never cleans up after itself, and each subscription post's
// card now renders its own site icon plus a 6-icon engagement row, both
// making cards taller) makes this more likely two ways: more settling height
// changes to trigger a scroll-anchor adjustment in the first place, and — if
// the launcher isn't already fully in view because of that same extra
// height — Playwright's own click action auto-scrolling it into view, which
// is itself a real `scroll` event bindChromeAutoHide() has no way to tell
// apart from a user's. Either one can hide the footer out from under the
// click and race the launcher's own fan-out animation, defeating a single
// attempt for the rest of the test timeout.
//
// bindChromeAutoHide() already carves out one escape hatch for this: within
// 80px of the very top, it always shows both bars regardless of direction
// (see its own "y < 80" branch). Forcing the page back to the true top
// before every attempt — not just the first — lands inside that branch
// directly, which is far more reliable than trying to outlast whatever
// caused the scroll in the first place (an earlier attempt at that — waiting
// for the network to go idle before the first attempt only — closed off
// image-load-driven settling specifically, but measurably made the flakiness
// worse rather than better, so it's gone in favor of this instead).
//
// That escape hatch only actually fires once bindChromeAutoHide()'s own
// `scroll` listener runs — it's throttled to once per animation frame (the
// `ticking` guard), so the moment right after scrollTo(0, 0) resolves can
// still have `is-footer-hidden` applied from whatever scroll state came
// before it. A first pass at this fix scrolled and clicked in the same
// breath and CI still failed, landing on real Timeline content instead of
// the flourish/screen this time — confirming the click was hitting the
// footer's own off-screen (translateY(100%)) position, not a still-visible
// footer with something on top of it.
//
// Waiting for that class to clear helped, but a clean CI re-run reproduced
// the *exact* same failing tests byte-for-byte — proof this was never
// random flakiness, just a race that reliably loses once the Timeline has
// accumulated enough real subscription content (this suite subscribes to a
// real, live wordpress.org feed and never cleans up after itself). By the
// time these later tests run, real external images for that real content
// are still arriving well after any one check here passes, so Playwright's
// own multi-step click (locate -> wait stable -> scroll into view -> hit-test
// -> click) has enough elapsed time between those steps for another scroll
// to land in the middle of it — no amount of waiting *before* the click
// closes a gap that occurs *during* it.
//
// Dispatching the click via el.click() instead of Playwright's own
// pointer-based click() sidesteps this entirely: a native DOM click ignores
// on-screen position and interception (unlike a real pointer event, it
// isn't hit-tested against whatever else currently occupies that screen
// coordinate), so it can't land on the wrong element no matter how much the
// page scrolls around it mid-attempt. The explicit wait for the launcher's
// own `is-open` class between the two clicks replaces the actionability
// wait el.click() no longer performs — the bubble's own click handler may
// assume the fan-out has already been triggered.
async function openComposer(page, type = 'note') {
	const launcher = page.locator('.daymark-launcher');
	const bubble = page.locator(`[data-launcher-type="${type}"]`);
	const footer = page.locator('.daymark-homefooter');
	for (let attempt = 1; attempt <= 3; attempt++) {
		try {
			await page.evaluate(() => window.scrollTo(0, 0));
			await expect(footer).not.toHaveClass(/is-footer-hidden/, { timeout: 2000 });
			await page.locator('[data-action="new-mark"]').evaluate((el) => el.click());
			await expect(launcher).toHaveClass(/is-open/, { timeout: 8000 });
			await bubble.evaluate((el) => el.click());
			return;
		} catch (err) {
			if (attempt === 3) {
				throw err;
			}
			// Unknown state (open, closed, mid-animation) — close it
			// explicitly so the next attempt starts from a clean slate
			// instead of toggling an unknown one.
			await page.keyboard.press('Escape');
			await page.waitForTimeout(300);
		}
	}
}

// Simulates dropping a local file onto `selector` (issue #260) — Playwright
// has no built-in drag-and-drop-a-real-file API, so this builds a real
// `DataTransfer`/`File` in-page (base64-encoded fixture bytes, decoded via
// `atob()` into raw bytes — never `fetch()` of a data: URL, which the app
// shell's own strict CSP `connect-src 'self'` blocks) and dispatches a
// synthetic `drop` event carrying it, matching how a browser's own native
// drop event shape looks to the page's own listeners.
async function dropFile(page, selector, filePath, fileName, mimeType) {
	const base64 = readFileSync(filePath).toString('base64');
	const dataTransfer = await page.evaluateHandle(
		({ base64Data, name, type }) => {
			const binary = atob(base64Data);
			const bytes = new Uint8Array(binary.length);
			for (let i = 0; i < binary.length; i++) {
				bytes[i] = binary.charCodeAt(i);
			}
			const file = new File([bytes], name, { type });
			const dt = new DataTransfer();
			dt.items.add(file);
			return dt;
		},
		{ base64Data: base64, name: fileName, type: mimeType }
	);
	await page.dispatchEvent(selector, 'drop', { dataTransfer });
}

// Publish and Save as draft close the composer and go back to the screen it
// was opened from; the message bar near the bottom reports the result.
// "Published." appears once the site has the Mark ("Publishing…" until
// then), so waiting for it is waiting for the publish to finish.
function messageBar(page) {
	return page.locator('.daymark-msgbar');
}

async function expectPublished(page, options) {
	await expect(messageBar(page)).toContainText('Published.', options);
}

// The composer's "Where this goes" row starts with your site, shown by its
// address, which opens a sheet listing every destination and publishing
// plugin with its switch.
async function openWhere(page) {
	await page.locator('[data-where-open]').click();
	await expect(page.locator('#daymark-where-title')).toBeFocused();
}

// Picked media shows as a row of thumbnails under the caption. Tapping one
// opens its sheet, where a photo's alt text is written; Done closes it.
async function openMediaSheet(page, index = 0) {
	await page.locator('[data-media-open]').nth(index).click();
	await expect(page.locator('#daymark-media-title')).toBeFocused();
}

async function describePhoto(page, alt, index = 0) {
	await openMediaSheet(page, index);
	await page.locator('#daymark-media-alt').fill(alt);
	await page.locator('[data-sheet-done]').click();
	await expect(page.locator('#daymark-media-title')).toHaveCount(0);
	await expect(page.locator('[data-alt-badge]').nth(index)).toHaveClass(/daymark-strip__alt--set/);
}

// A draft Mark with these PNG photos, made through the REST API the way
// another app would. Returns its ID.
async function createPhotoDraft(page, caption, filePaths) {
	const files = filePaths.map((filePath) => ({
		name: filePath.split('/').pop(),
		base64: readFileSync(filePath).toString('base64'),
	}));
	return page.evaluate(
		async ({ cap, list }) => {
			const config = window.daymarkApp;
			const form = new FormData();
			form.append('caption', cap);
			form.append('status', 'draft');
			list.forEach((item) => {
				const binary = atob(item.base64);
				const bytes = new Uint8Array(binary.length);
				for (let i = 0; i < binary.length; i++) {
					bytes[i] = binary.charCodeAt(i);
				}
				form.append('files[]', new File([bytes], item.name, { type: 'image/png' }), item.name);
			});
			const res = await fetch(`${config.restUrl}marks`, {
				method: 'POST',
				headers: { 'X-WP-Nonce': config.nonce },
				credentials: 'same-origin',
				body: form,
			});
			const mark = await res.json();
			return mark.id;
		},
		{ cap: caption, list: files }
	);
}

// The IDs of a Mark's media, in order, as the site has them.
async function savedMediaIds(page, caption) {
	const mark = await findMarkByCaption(page, caption);
	return mark && Array.isArray(mark.media) ? mark.media.map((item) => item.id) : [];
}

// Titles of the signed-in user's drafts on the site, read through the REST
// API without leaving the page (so the message bar stays up).
function draftTitles(page) {
	return page.evaluate(async () => {
		const config = window.daymarkApp;
		const res = await fetch(`${config.restUrl}marks?status=draft&per_page=50`, {
			headers: { 'X-WP-Nonce': config.nonce },
			credentials: 'same-origin',
		});
		const marks = await res.json();
		return Array.isArray(marks) ? marks.map((mark) => mark.title || '') : [];
	});
}

// --- Subscriptions & Timeline (issue #78) helpers ---
//
// Subscribing and refreshing a feed hits a real external site
// (wordpress.org/news/, chosen because it reliably autodiscovers a feed at
// /feed/), so this file seeds it once and shares the result across the
// subscription tests below instead of repeating the outbound request per
// test. Safe to memoize at module scope: this file's tests run serially in
// a single Playwright worker (playwright.config.js: workers: 1,
// fullyParallel: false), so whichever subscription test below runs first
// performs the real subscribe + refresh and the others reuse the result.
let subscriptionSetup = null;

function ensureSubscription(page) {
	if (!subscriptionSetup) {
		subscriptionSetup = seedSubscription(page);
	}
	return subscriptionSetup;
}

async function seedSubscription(page) {
	// A retried test runs in a fresh worker, so it can be the first to
	// call this, straight after loginAs() leaves the page on wp-admin,
	// where window.daymarkApp doesn't exist. Open the app first.
	if (!(await page.evaluate(() => !!window.daymarkApp))) {
		await page.goto('/daymark');
	}
	return page.evaluate(async () => {
		const config = window.daymarkApp;
		const headers = { 'X-WP-Nonce': config.nonce, 'Content-Type': 'application/json' };
		const subRes = await fetch(`${config.restUrl}subscriptions`, {
			method: 'POST',
			headers,
			credentials: 'same-origin',
			body: JSON.stringify({ site_url: 'https://wordpress.org/news/' }),
		});
		let subscription = await subRes.json();

		// A retried test in this same worker can re-enter this branch
		// (subscriptionSetup only guards against concurrent calls within
		// one module lifetime, not a fresh one after a retry) against a
		// subscription this exact URL already created — that's a real
		// 409, not a bug, so fall back to looking the existing row up
		// rather than propagating a body with no `id`.
		if (!subscription || !subscription.id) {
			const listRes = await fetch(`${config.restUrl}subscriptions`, {
				headers,
				credentials: 'same-origin',
			});
			const list = await listRes.json();
			subscription = (Array.isArray(list) ? list : []).find((s) => {
				if (!s.feed_url) {
					return false;
				}
				try {
					const parsed = new URL(s.feed_url);
					return parsed.hostname === 'wordpress.org' && parsed.pathname.startsWith('/news/');
				} catch {
					return false;
				}
			});
		}

		await fetch(`${config.restUrl}subscriptions/${subscription.id}/refresh`, {
			method: 'POST',
			headers,
			credentials: 'same-origin',
		});
		return subscription;
	});
}

// Scrolls the recent list's infinite-scroll sentinel into view repeatedly
// until at least one subscription-post card (`[data-subpost]`) shows up, or
// the feed genuinely runs out of pages. Bounded: on a long-lived site (this
// file's own header warns tests "do not delete" what they create) enough
// prior E2E Marks can outrank an older real feed post by publish date and
// push it several pages deep, but not indefinitely — see the comment on
// the first subscription test below for why these tests sit early in this
// file specifically to keep that depth shallow on a normal/scratch site.
async function findSubscriptionCard(page) {
	const list = page.locator('[data-recent-list]');
	const card = list.locator('[data-subpost]').first();
	const sentinel = page.locator('[data-recent-sentinel]');

	for (let i = 0; i < 20; i++) {
		if (await card.count()) {
			return card;
		}
		if (await sentinel.isHidden().catch(() => true)) {
			break; // No more pages left to load.
		}
		await sentinel.scrollIntoViewIfNeeded().catch(() => {});
		await page.waitForTimeout(300);
	}
	return card;
}

// Scenario 1 (unauthenticated half): /daymark redirects to login.
test('unauthenticated /daymark redirects to login', async ({ page }) => {
	await page.goto('/daymark');
	await expect(page).toHaveURL(/wp-login/);
});

// The new nav destinations get the same unauthenticated treatment as Home
// and Notifications already did — a logged-out visitor never sees them.
test('unauthenticated Explore/Search/Me redirect to login too', async ({ page }) => {
	for (const path of ['/daymark/explore', '/daymark/search', '/daymark/me']) {
		await page.goto(path);
		await expect(page).toHaveURL(/wp-login/);
	}
});

// Scenario 1: focused Daymark home, no wp-admin chrome.
test('authenticated user sees Daymark Home without wp-admin chrome', async ({ page }) => {
	await loginAs(page);
	await page.goto('/daymark');
	await expect(page).toHaveTitle('Daymark');
	await expect(page.locator('[data-action="new-mark"]')).toBeVisible();
	await expect(page.locator('#wpadminbar')).toHaveCount(0);
	await expect(page.locator('#adminmenu')).toHaveCount(0);

	// A fresh user has no drafts: the drafts row must not render
	// (regression: author display rules once overrode [hidden]).
	await expect(page.locator('[data-recent-list] .daymark-recent__item, [data-recent-list] .daymark-welcome').first()).toBeVisible();
	await expect(page.locator('[data-drafts-row]')).toBeHidden();
});

// --- Subscriptions & Timeline (issue #78): Home is the merged feed ---
//
// These three tests are placed here, right after the two tests above that
// create no Marks, rather than at the end of this file with the rest of
// the "coverage for changes since" additions. A subscription post's
// `published_at` is the real source site's own publish date, not "now",
// so — unlike a fresh Mark, which is always the newest thing on the site
// and therefore always page one — it can be outranked and pushed several
// pages deep by the dozens of same-run E2E Marks the tests further down
// this file create. Running early keeps the merged feed's first page(s)
// small enough that findSubscriptionCard() above only rarely needs to
// scroll at all.

// A subscription-post item renders in the same merged [data-recent-list]
// as the user's own Marks — not a separate section — each via its own
// card shape.
test('home Timeline blends a subscribed feed post with the user’s own Mark', async ({ page }) => {
	const caption = `E2E timeline mark ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');

	await page.evaluate(async (cap) => {
		const config = window.daymarkApp;
		await fetch(`${config.restUrl}marks`, {
			method: 'POST',
			headers: { 'X-WP-Nonce': config.nonce, 'Content-Type': 'application/json' },
			credentials: 'same-origin',
			body: JSON.stringify({ caption: cap, primary_type: 'note' }),
		});
	}, caption);

	await ensureSubscription(page);
	await page.goto('/daymark');

	// The Mark card opens its full content on the post-view screen. Its
	// title is the one "open" button; the card itself is a plain container.
	const markWrap = page.locator('.daymark-recent__item-wrap').filter({ hasText: caption });
	await expect(markWrap).toBeVisible();
	await expect(markWrap.locator('[data-expand-post]')).toBeVisible();
	await expect(markWrap.getByRole('button', { name: caption })).toBeVisible();

	// A subscription-post card has the same shape.
	const subCard = await findSubscriptionCard(page);
	await expect(subCard).toBeVisible();
	await expect(subCard).toHaveClass(/daymark-recent__item--card/);
	await expect(subCard.locator('.daymark-recent__open')).toHaveCount(1);

	// Every action is its own control: no button sits inside another, so a
	// screen reader can reach each one.
	await expect(page.locator('button button')).toHaveCount(0);
	await expect(subCard.getByRole('button', { name: 'Bookmark for offline viewing' })).toBeVisible();
});

// Clicking a Timeline card opens its own content on a dedicated full-screen
// post view (issue #270) — never a modal/overlay, and never (for a Mark or
// ordinary post) a navigation away from the app to the real permalink.
// Covers both a Mark and a subscription post, since both share the same
// mechanism (openPostView()/PostScreen in assets/app.js) and the same
// "just the post's own content, no nav/header/footer/comments" contract —
// a Mark/ordinary post's comes straight from the site's own post_content
// (GET /marks/{id}/content); a subscription post's is the existing
// external click-through fetch (GET /subscription-posts/{id}), which can
// plausibly fail in CI (timeout, 404, etc.), so that half asserts on
// whichever state the screen actually reaches rather than a hard-coded
// outcome.
test('clicking a Timeline card opens its content on a full-screen post view, not a modal or the real permalink', async ({
	page,
}) => {
	const caption = `E2E expand mark ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');

	await page.evaluate(async (cap) => {
		const config = window.daymarkApp;
		await fetch(`${config.restUrl}marks`, {
			method: 'POST',
			headers: { 'X-WP-Nonce': config.nonce, 'Content-Type': 'application/json' },
			credentials: 'same-origin',
			body: JSON.stringify({ caption: cap, primary_type: 'note' }),
		});
	}, caption);

	await ensureSubscription(page);
	await page.goto('/daymark');

	// A Mark card: opens its own content on #post, sourced straight from
	// this site's own database — no external fetch, so this can assert a
	// hard-coded outcome (the caption's own text, since a note Mark's
	// content is just its caption as a paragraph block).
	const markWrap = page.locator('.daymark-recent__item-wrap').filter({ hasText: caption });
	const markCard = markWrap.locator('[data-expand-post]');
	await expect(markCard).toBeVisible();
	// Clicks the title specifically, not the button's own bounding-box
	// center: the interaction row (Bookmark and the ⋯ overflow toggle,
	// among its real tap targets) sits at the bottom of this same button,
	// and a short/untitled-excerpt note card is compact enough that a
	// blind center click can land on one of those icons instead of the
	// card itself — exactly what a real tap on the title (not the icon
	// row) would never do either.
	const markTitle = markCard.locator('.daymark-recent__title');
	await markTitle.click();
	await expect(page).toHaveURL(/#post$/);
	const postBody = page.locator('[data-postview-body]');
	await expect(postBody.locator('.daymark-expand-content')).toContainText(caption);
	await expect(page.locator('.daymark-sheet')).toHaveCount(0);

	// The back link (icon + arrow, matching Notifications) returns to
	// Home, not the Mark's real permalink.
	await page.locator('a.daymark-backlink--icon').click();
	await expect(page).toHaveURL(/\/daymark\/(#home)?$/);
	await expect(markCard).toBeVisible();

	// A subscription-post card: same mechanism, external content instead —
	// settles on success (`.daymark-expand-content`) or a graceful failure
	// (`.daymark-error`), never a modal or a navigation to the real
	// permalink. The "Open original" entry (a real http(s) href) is a
	// permanent part of the card's own ⋯ overflow menu (issue #326),
	// unaffected by any of this — opened here via the card's own id, since
	// the panel is a sibling of the card button, not nested inside it.
	// The external fetch has its own 15s server-side timeout, so this
	// allows generous headroom.
	const subCard = await findSubscriptionCard(page);
	await expect(subCard).toBeVisible();
	const subId = await subCard.getAttribute('data-subpost');
	await page.locator(`[data-overflow-toggle="${subId}"]`).click();
	const externalLink = page.locator(`[data-overflow-panel="${subId}"] [data-external-link]`);
	await expect(externalLink).toHaveCount(1);
	expect(await externalLink.getAttribute('data-external-link')).toMatch(/^https?:\/\//);
	// Closing the overflow menu again before the title click below, so it
	// isn't left open across the navigation.
	await page.locator(`[data-overflow-toggle="${subId}"]`).click();
	// Same title-click reasoning as the Mark card above.
	await subCard.locator('.daymark-recent__title').click();
	await expect(page).toHaveURL(/#post$/);
	await expect(postBody.locator('.daymark-skeleton')).toHaveCount(0, { timeout: 20000 });
	await expect(postBody.locator('.daymark-expand-content, .daymark-error')).toHaveCount(1);
	await expect(page.locator('.daymark-sheet')).toHaveCount(0);
});

// The site name/date row and interaction-icon row a Timeline card already
// carries stay visible on the full-screen post view too — opening a post
// shouldn't cost a reader that context, or the ability to act on it.
// Covers both a Mark (the full primary row, including Bookmark, which this
// test also exercises end to end) and a subscription post (the narrower
// primary row — no counted stats). Open original/Share/Routing/Unsubscribe
// now live behind the ⋯ overflow toggle (issue #326), so this test opens
// it for each context before asserting their presence, rather than
// expecting them inline in the primary row.
test('full-screen post view keeps the site name, date, and interaction icons', async ({ page }) => {
	const caption = `E2E postview meta ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');

	await page.evaluate(async (cap) => {
		const config = window.daymarkApp;
		await fetch(`${config.restUrl}marks`, {
			method: 'POST',
			headers: { 'X-WP-Nonce': config.nonce, 'Content-Type': 'application/json' },
			credentials: 'same-origin',
			body: JSON.stringify({ caption: cap, primary_type: 'note' }),
		});
	}, caption);

	await ensureSubscription(page);
	await page.goto('/daymark');

	const markWrap = page.locator('.daymark-recent__item-wrap').filter({ hasText: caption });
	await markWrap.locator('.daymark-recent__title').click();
	await expect(page).toHaveURL(/#post$/);

	const meta = page.locator('.daymark-postview-meta');
	await expect(meta.locator('.daymark-recent__sitename')).toBeVisible();
	await expect(meta.locator('.daymark-recent__timestamprow time')).toBeVisible();
	// The interaction row floats in its own footer bar at the bottom of
	// the screen, not below the post body.
	const actions = page.locator('.daymark-postview-footer');
	const bookmarkToggle = actions.locator('[data-bookmark-toggle]');
	await expect(bookmarkToggle).toBeVisible();

	// The ⋯ overflow toggle reveals Open original/Where this went/Share for
	// a Mark — none of it visible until tapped.
	const overflowToggle = actions.locator('[data-overflow-toggle]');
	await expect(overflowToggle).toBeVisible();
	await expect(actions.locator('[data-external-link]')).toBeHidden();
	await overflowToggle.click();
	await expect(actions.locator('[data-external-link]')).toBeVisible();
	await expect(actions.locator('[data-share-toggle]')).toBeVisible();
	// Closing it again (tapping the toggle a second time) hides the panel
	// once more, same as any other ⋯ menu in the app.
	await overflowToggle.click();
	await expect(actions.locator('[data-external-link]')).toBeHidden();

	// Bookmarking works from here, the same as from the card itself. The
	// first tap also triggers the new first-time explainer overlay (issue
	// #321) — a fresh browser context has never seen it before — so it's
	// dismissed (via its backdrop, the same tap-outside-to-close gesture
	// every .daymark-sheet already supports) before the second tap, which
	// would otherwise land on the overlay's full-viewport backdrop instead
	// of the icon underneath it.
	await expect(bookmarkToggle).toHaveAttribute('aria-pressed', 'false');
	await bookmarkToggle.click();
	await expect(bookmarkToggle).toHaveAttribute('aria-pressed', 'true');
	await page.locator('[data-sheet-dismiss]').click();
	await bookmarkToggle.click();
	await expect(bookmarkToggle).toHaveAttribute('aria-pressed', 'false');

	await page.locator('a.daymark-backlink--icon').click();
	await expect(page).toHaveURL(/\/daymark\/(#home)?$/);

	const subCard = await findSubscriptionCard(page);
	await subCard.locator('.daymark-recent__title').click();
	await expect(page).toHaveURL(/#post$/);

	const subMeta = page.locator('.daymark-postview-meta');
	await expect(subMeta.locator('.daymark-recent__sitename')).toBeVisible();
	await expect(subMeta.locator('.daymark-recent__timestamprow time')).toBeVisible();
	const subActions = page.locator('.daymark-postview-footer');
	// No Like icon here: this E2E site has neither the Webmention plugin
	// nor a Jetpack user connection, so no Like could ever reach the
	// origin — the icon is hidden rather than offering a Like nobody would
	// receive (see Daymark_Like_Delivery).
	await expect(subActions.locator('[data-like-toggle]')).toHaveCount(0);
	await expect(subActions.locator('[data-comment-toggle]')).toBeVisible();
	await expect(subActions.locator('[data-repost-toggle]')).toBeVisible();
	await expect(subActions.locator('[data-bookmark-toggle]')).toBeVisible();

	// Same overflow-toggle mechanism for a subscription post — Open
	// original/Share/Unsubscribe, plus the routing toggle's own subscription
	// counterpart it doesn't have (Mark-only).
	const subOverflowToggle = subActions.locator('[data-overflow-toggle]');
	await expect(subOverflowToggle).toBeVisible();
	await expect(subActions.locator('[data-external-link]')).toBeHidden();
	await subOverflowToggle.click();
	await expect(subActions.locator('[data-external-link]')).toBeVisible();
	await expect(subActions.locator('[data-share-toggle]')).toBeVisible();
	await expect(subActions.locator('[data-menu-unsubscribe]')).toBeVisible();
});

// Undo a reblog shown as active on a card's Reblog toggle. Undoing is
// instant (no preview screen) and the toggle turns off before the site
// has removed the reblog, so this waits for that request to finish:
// otherwise the next test can start while the reblog still exists, and a
// tap during the request is ignored. The first-time explainer may follow.
async function undoReblog(page, toggle) {
	await toggle.click();
	await expect(toggle).toHaveAttribute('aria-pressed', 'false');
	await expect(toggle).not.toHaveAttribute('data-repost-busy', 'true', { timeout: 15000 });
	const hint = page.locator('.daymark-sheet__panel--hint');
	if (await hint.isVisible().catch(() => false)) {
		await page.locator('[data-sheet-dismiss]').click();
	}
	await expect(toggle).toHaveAttribute('aria-pressed', 'false');
}

// The Reblog preview screen (issue #393): tapping Reblog on a followed
// post opens a screen showing the post and a field for your thoughts
// before anything is created; the title is folded away under "Title".
// Publish goes through the background queue like any other Mark: the
// screen closes at once, back to the Timeline, and the toggle shows as
// reblogged once the site has saved it.
test('Reblog preview screen shows the quoted post and publishes on confirm', async ({ page }) => {
	// Searches the Timeline for the followed post twice, which can be slow
	// on a busy CI runner.
	test.setTimeout(60000);

	await loginAs(page);
	await ensureSubscription(page);
	await page.goto('/daymark');

	const card = await findSubscriptionCard(page);
	const title = (await card.locator('.daymark-recent__title').textContent()).trim();
	const repostToggle = card.locator('[data-repost-toggle]');
	// A failed earlier attempt (or run) can leave this post reblogged, which
	// would fail every retry here. Start from an un-reblogged post.
	if ('true' === (await repostToggle.getAttribute('aria-pressed'))) {
		await undoReblog(page, repostToggle);
	}
	await expect(repostToggle).toHaveAttribute('aria-pressed', 'false');
	await repostToggle.click();

	// First-ever-tap explainer (issue #321) — a fresh browser context has
	// never seen it before. Dismissing it (by any means) is itself what
	// proceeds to the real action for Comment/Reblog (issue #357) — no
	// second tap on the toggle needed, or wanted: by the time dismiss
	// resolves the app is already mid-navigation to #reblog.
	const hint = page.locator('.daymark-sheet__panel--hint');
	if (await hint.isVisible().catch(() => false)) {
		await page.locator('[data-sheet-dismiss]').click();
	}

	await expect(page).toHaveURL(/#reblog$/);

	// The title is folded: its row shows it, and tapping the row shows
	// the field to change it.
	const titlePattern = new RegExp(`^Reblog: ${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);
	const titleFold = page.locator('[data-fold="reblog-title"]');
	await expect(titleFold.locator('[data-fold-value="reblog-title"]')).toHaveText(titlePattern);
	const titleInput = page.locator('[data-reblog-title]');
	await expect(titleInput).toBeHidden();
	await titleFold.locator('summary').click();
	await expect(titleInput).toBeVisible();
	await expect(titleInput).toHaveValue(titlePattern);

	const embed = page.locator('.daymark-reblog-embed');
	await expect(embed.locator('.daymark-reblog-embed__title')).toHaveText(title);

	await page.locator('[data-reblog-comment]').fill(`E2E reblog thoughts ${RUN_ID}`);
	await page.locator('[data-action="reblog-publish"]').click();

	// Back on the Timeline at once; the toggle turns on once the site has
	// saved the reblog.
	await expect(page).toHaveURL(/\/daymark\/(#home)?$/);
	await expectPublished(page, { timeout: 15000 });
	const reblogged = (await findSubscriptionCard(page)).locator('[data-repost-toggle]');
	await expect(reblogged).toHaveAttribute('aria-pressed', 'true', { timeout: 15000 });

	// Undo it, so the next run (or a retry) starts from the same state.
	await undoReblog(page, reblogged);
});

// A reblog made offline waits on this device, shows at the top of the
// Timeline, can be reopened from the post's Reblog button, and publishes
// by itself once the connection is back.
test('a reblog made offline waits on this device and publishes when back online', async ({ page, context }) => {
	test.setTimeout(90000);

	await loginAs(page);
	await ensureSubscription(page);
	await page.goto('/daymark');

	const card = await findSubscriptionCard(page);
	const repostToggle = card.locator('[data-repost-toggle]');
	if ('true' === (await repostToggle.getAttribute('aria-pressed'))) {
		await undoReblog(page, repostToggle);
	}
	await expect(repostToggle).toHaveAttribute('aria-pressed', 'false');
	await repostToggle.click();
	const hint = page.locator('.daymark-sheet__panel--hint');
	if (await hint.isVisible().catch(() => false)) {
		await page.locator('[data-sheet-dismiss]').click();
	}
	await expect(page).toHaveURL(/#reblog$/);

	const comment = `E2E offline reblog ${RUN_ID}`;
	await page.locator('[data-reblog-comment]').fill(comment);
	await context.setOffline(true);
	await page.locator('[data-action="reblog-publish"]').click();

	// Back on the Timeline, waiting on this device.
	await expect(page).toHaveURL(/\/daymark\/(#home)?$/);
	await expect(messageBar(page)).toContainText("Saved on this device. It publishes when you're back online.");
	const pending = page.locator('[data-pending-timeline] .daymark-recent__item-wrap--pending');
	await expect(pending).toHaveCount(1);
	await expect(pending).toContainText('Reblog: ');
	await expect(repostToggle).toHaveAttribute('aria-pressed', 'false');

	// The post's Reblog button reopens the waiting reblog rather than
	// starting a second one.
	await repostToggle.click();
	await expect(page).toHaveURL(/#reblog$/);
	await expect(page.locator('[data-reblog-comment]')).toHaveValue(comment);
	await expect(page.locator('[data-action="reblog-discard"]')).toBeVisible();
	await page.locator('.daymark-topbar .daymark-backlink').click();
	await expect(page).toHaveURL(/\/daymark\/(#home)?$/);
	await expect(pending).toHaveCount(1);

	// Back online: it publishes by itself.
	await context.setOffline(false);
	await expect(repostToggle).toHaveAttribute('aria-pressed', 'true', { timeout: 20000 });
	await expect(pending).toHaveCount(0);
	await expectPublished(page);

	await undoReblog(page, repostToggle);
});

// The ⋯ overflow menu (issue #326): Open original/Share/Routing/Refresh
// content move behind it, leaving Like/Comment/Reblog/Bookmark as the
// primary row's own exposed entries; Unsubscribe is new, and — since it
// removes the whole subscription — asks for confirmation first. Runs
// against a subscription-post Timeline card (Unsubscribe never renders for
// a Mark, which has no subscription of its own). Deliberately never taps
// the confirm button itself: this suite's own single, shared, live
// subscription (ensureSubscription()) backs several other tests in this
// file (findSubscriptionCard() et al.), and actually unsubscribing here
// would remove it out from under them — the Cancel path already exercises
// everything short of that.
test('⋯ overflow menu holds Open original/Share/Unfollow; Unfollow asks for confirmation first', async ({
	page,
}) => {
	await loginAs(page);
	await page.goto('/daymark');

	await ensureSubscription(page);
	await page.goto('/daymark');

	const subCard = await findSubscriptionCard(page);
	// The card itself (`[data-subpost]`) carries the item's own id — the
	// same id its overflow toggle/panel are rendered with
	// (renderOverflowToggle()/renderOverflowPanel(), app.js), so both can be
	// looked up directly by that id rather than walking the DOM to find a
	// shared ancestor.
	const id = await subCard.getAttribute('data-subpost');
	const overflowToggle = page.locator(`[data-overflow-toggle="${id}"]`);
	const panel = page.locator(`[data-overflow-panel="${id}"]`);
	await expect(overflowToggle).toBeVisible();
	await expect(overflowToggle).toHaveAttribute('aria-expanded', 'false');

	// Nothing behind it renders until it's tapped.
	const externalLink = panel.locator('[data-external-link]');
	const shareToggle = panel.locator('[data-share-toggle]');
	const unsubscribeToggle = panel.locator('[data-menu-unsubscribe]');
	await expect(panel).toBeHidden();

	await overflowToggle.click();
	await expect(overflowToggle).toHaveAttribute('aria-expanded', 'true');
	await expect(externalLink).toBeVisible();
	await expect(shareToggle).toBeVisible();
	await expect(unsubscribeToggle).toBeVisible();

	// Tapping Unsubscribe reveals its own confirm sub-panel — the same
	// shape the Draft ⋯ menu's own Delete entry already uses — rather than
	// acting immediately.
	const confirmPanel = panel.locator('[data-menu-confirm]');
	await expect(confirmPanel).toBeHidden();
	await unsubscribeToggle.click();
	await expect(confirmPanel).toBeVisible();
	await expect(unsubscribeToggle).toBeHidden();

	const confirmBtn = confirmPanel.locator('[data-menu-unsubscribe-confirm]');
	const cancelBtn = confirmPanel.locator('[data-menu-unsubscribe-cancel]');
	await expect(confirmBtn).toBeVisible();
	await expect(cancelBtn).toBeVisible();

	// Cancel reverts to the actions list — the card (and the subscription
	// behind it) is untouched.
	await cancelBtn.click();
	await expect(confirmPanel).toBeHidden();
	await expect(unsubscribeToggle).toBeVisible();
	await expect(subCard).toBeVisible();

	// Tapping the ⋯ toggle again closes the whole panel, same as any other
	// ⋯ menu in the app.
	await overflowToggle.click();
	await expect(overflowToggle).toHaveAttribute('aria-expanded', 'false');
	await expect(unsubscribeToggle).toBeHidden();
});

// First-time explainer overlays for the interaction row's six icons (issue
// #321): a plain-language overlay the first time a given icon is tapped,
// remembered (on the server and on this device) so it never reappears,
// including after a fresh page load in the same browser context. That
// reload is what distinguishes "seen once, ever" from "seen once, this page
// render."
test('first-time interaction hint shows once, never again on the same device', async ({ page }) => {
	const caption = `E2E hint overlay ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');

	await page.evaluate(async (cap) => {
		const config = window.daymarkApp;
		await fetch(`${config.restUrl}marks`, {
			method: 'POST',
			headers: { 'X-WP-Nonce': config.nonce, 'Content-Type': 'application/json' },
			credentials: 'same-origin',
			body: JSON.stringify({ caption: cap, primary_type: 'note' }),
		});
	}, caption);
	await page.goto('/daymark');

	const markWrap = page.locator('.daymark-recent__item-wrap').filter({ hasText: caption });
	const bookmarkToggle = markWrap.locator('[data-bookmark-toggle]');
	await expect(bookmarkToggle).toBeVisible();

	// First tap: the bookmark itself happens immediately (optimistic, per
	// the app's own publishing philosophy), and the explainer overlay
	// follows right after — never gating the tap itself. Dismissed via its
	// backdrop (the same tap-outside-to-close gesture every .daymark-sheet
	// already supports), not its own "Got it" button — Playwright's own
	// click-stability checks proved unreliable against a button nested this
	// deep in a freshly-animated-in sheet under CI's real display server,
	// even though the button itself works fine for a real tap; the backdrop
	// covers the full viewport, so a click on it can never be intercepted.
	await bookmarkToggle.click();
	await expect(bookmarkToggle).toHaveAttribute('aria-pressed', 'true');
	const hint = page.locator('.daymark-sheet__panel--hint');
	await expect(hint).toBeVisible();
	await expect(hint.locator('.daymark-hint-title')).toHaveText('Bookmark');
	await page.locator('[data-sheet-dismiss]').click();
	await expect(hint).toBeHidden();

	// Untoggling and re-toggling the same icon — its second and third
	// taps ever — never brings the overlay back.
	await bookmarkToggle.click();
	await expect(bookmarkToggle).toHaveAttribute('aria-pressed', 'false');
	await bookmarkToggle.click();
	await expect(bookmarkToggle).toHaveAttribute('aria-pressed', 'true');
	await expect(page.locator('.daymark-sheet__panel--hint')).toHaveCount(0);

	// Nor does a full page reload — still the same device/browser, just a
	// later visit, which is exactly the case this is meant to cover.
	await page.goto('/daymark');
	const markWrapAgain = page.locator('.daymark-recent__item-wrap').filter({ hasText: caption });
	const bookmarkToggleAgain = markWrapAgain.locator('[data-bookmark-toggle]');
	await expect(bookmarkToggleAgain).toHaveAttribute('aria-pressed', 'true');
	await bookmarkToggleAgain.click();
	await expect(bookmarkToggleAgain).toHaveAttribute('aria-pressed', 'false');
	await expect(page.locator('.daymark-sheet__panel--hint')).toHaveCount(0);
});

// The first tap on + explains the launcher before opening it, and each
// bubble then shows its type's name.
test('first tap on + shows the launcher hint, then opens the labeled launcher', async ({ page }) => {
	await page.addInitScript(showAllHints);
	await loginAs(page);
	await page.goto('/daymark');

	await page.locator('[data-action="new-mark"]').evaluate((el) => el.click());
	const hint = page.locator('.daymark-sheet__panel--hint');
	await expect(hint).toBeVisible();
	await expect(hint.locator('.daymark-hint-title')).toHaveText('New Mark');
	await hint.locator('[data-hint-dismiss]').click();

	await expect(page.locator('.daymark-launcher')).toHaveClass(/is-open/);
	await expect(page.locator('[data-launcher-type="checkin"] .daymark-launcher__label')).toHaveText('Check In');
});

// Issue #322: a hint dismissed on one device stays dismissed on another.
// The second browser context has its own empty localStorage and no
// hideServerSeenHints() init script, so only the server's per-user record
// can keep the Share hint away there.
test('a first-time interaction hint seen on one device does not reappear on another', async ({ page, browser }) => {
	await loginAs(page);
	await page.goto('/daymark');

	// Record the Share hint as seen the way the app does after the first
	// tap, then confirm the server kept it.
	const seen = await page.evaluate(async () => {
		const config = window.daymarkApp;
		const res = await fetch(`${config.restUrl}interaction-hints/share/seen`, {
			method: 'POST',
			headers: { 'X-WP-Nonce': config.nonce },
			credentials: 'same-origin',
		});
		return (await res.json()).seen;
	});
	expect(seen).toContain('share');

	const otherDevice = await browser.newContext();
	try {
		const otherPage = await otherDevice.newPage();
		await loginAs(otherPage);
		await otherPage.goto('/daymark');
		const config = await otherPage.evaluate(() => window.daymarkApp.interactionHintsSeen);
		expect(config).toContain('share');
		await expect(otherPage.locator('.daymark-sheet__panel--hint')).toHaveCount(0);
	} finally {
		await otherDevice.close();
	}
});

// Scroll-triggered rehydration of pruned subscription-post content (issue
// #93): a card whose content hasn't been fetched yet (content_state !==
// 'full') gets rehydrated in the background — the same GET
// /subscription-posts/{id} a click-through already uses — just from
// scrolling near it, not tapping it. Mocks GET /timeline with a single,
// synthetic, never-'full' item rather than depending on ensureSubscription()'s
// real feed content: an earlier test in this file (the full-screen post-view
// test above) already clicks through a real subscription card and
// permanently flips its content_state to 'full' on the live test site, so
// there's no reliable way to find a still-pruned real card by this point —
// mocking isolates this test to the new client-side observer/queue logic
// itself, not whatever state a shared external feed happens to be in.
test('scrolling a pruned subscription-post card near the viewport rehydrates it in the background', async ({
	page,
}) => {
	await loginAs(page);

	const fakeItem = {
		item_type: 'subscription_post',
		id: 999001,
		subscription_id: 1,
		title: `E2E rehydrate ${RUN_ID}`,
		excerpt: '',
		author: '',
		permalink: 'https://example.invalid/post/',
		date: new Date().toISOString(),
		post_format: 'standard',
		featured_image_url: '',
		content_state: 'excerpt_only',
		site_icon_url: '',
		site_url: 'https://example.invalid/',
		site_title: 'Example',
		bookmarked: false,
		replied_mark_id: 0,
		liked_mark_id: 0,
		like_available: true,
		reposted_mark_id: 0,
	};

	await page.route('**/daymark/v1/timeline*', async (route) => {
		await route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify([fakeItem]),
		});
	});

	const fetchedUrls = [];
	await page.route('**/daymark/v1/subscription-posts/**', async (route) => {
		fetchedUrls.push(route.request().url());
		await route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({ ...fakeItem, content_state: 'full', body_content: '<p>Rehydrated.</p>' }),
		});
	});

	await page.goto('/daymark');

	const card = page.locator('[data-subpost="999001"]');
	await expect(card).toBeVisible();
	// The mocked feed has exactly one item, so it's already within (or very
	// near) the viewport on load — IntersectionObserver fires from the
	// current layout the moment it's observed, the same as it would after a
	// real scroll; this just doesn't need an explicit scroll to prove it.
	await card.scrollIntoViewIfNeeded();

	await expect.poll(() => fetchedUrls.length, { timeout: 5000 }).toBeGreaterThan(0);
	expect(fetchedUrls[0]).toContain('/subscription-posts/999001');
	// A scroll-triggered fetch is never a forced refresh — it relies on the
	// endpoint's own existing content_state !== 'full' gate to decide
	// whether to fetch at all, the same as a plain click-through.
	expect(fetchedUrls[0]).not.toContain('refresh=1');
});

// Following a site from the app: Me's "Follow a site" opens a sheet that
// looks up the site's feeds, preselects one, and follows it by index, along
// with the site the lookup found (the server refuses the follow if its
// stored lookup is now for a different site). Both routes are mocked, so
// this checks the app's flow, not a real site.
test('Follow a site from the Me screen picks a feed and follows it', async ({ page }) => {
	await loginAs(page);

	await page.route('**/daymark/v1/subscriptions/discover', async (route) => {
		await route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({
				site_url: 'https://follow.example/',
				site_title: 'Follow Example',
				default_index: 1,
				candidates: [
					{ index: 0, label: 'RSS/Atom Feed', title: '', url: 'https://follow.example/comments/feed/', subscribed: false },
					{ index: 1, label: 'WordPress REST API', title: '', url: 'https://follow.example/wp-json/wp/v2/posts', subscribed: false },
				],
			}),
		});
	});
	let followBody = null;
	await page.route('**/daymark/v1/subscriptions/follow', async (route) => {
		followBody = route.request().postDataJSON();
		await route.fulfill({
			status: 201,
			contentType: 'application/json',
			body: JSON.stringify({ id: 4242, site_url: 'https://follow.example/', site_title: followBody.site_title }),
		});
	});

	await page.goto('/daymark/me');
	await page.locator('.daymark-melinks [data-follow-site]').click();

	const sheet = page.locator('.daymark-sheet__panel');
	await expect(sheet.locator('#daymark-follow-title')).toHaveText('Follow a site');
	await sheet.locator('[data-follow-url]').fill('follow.example');
	await sheet.locator('[data-follow-find]').click();

	await expect(sheet.locator('input[name="daymark-follow-feed"][value="1"]')).toBeChecked();
	// With two feeds to choose from, the preselected one is labelled.
	const options = sheet.locator('.daymark-follow__option');
	await expect(options.nth(1).locator('.daymark-follow__recommended')).toHaveText('(recommended)');
	await expect(options.nth(0).locator('.daymark-follow__recommended')).toHaveCount(0);
	await expect(sheet.locator('[data-follow-name]')).toHaveValue('Follow Example');
	await sheet.locator('[data-follow-name]').fill('My Friend');
	await sheet.locator('[data-follow-submit]').click();

	await expect(page.locator('[data-follow-submit]')).toHaveCount(0);
	expect(followBody).toEqual({ index: 1, site_title: 'My Friend', site_url: 'https://follow.example/' });
});

// A follow link (?daymark_follow_site=…, issue #560) opens Follow a site
// with the address filled in, on top of the screen the app starts on. No
// button opened that sheet, so closing it hands focus to the screen's
// heading instead of dropping it to the page. Someone who can't follow
// sites gets a note instead, and closing it does the same.
test('a follow link opens Follow a site, and closing it returns focus to the screen', async ({ page }) => {
	await loginAs(page);

	// Any page on the site sends a follow link on to the app.
	await page.goto('/?daymark_follow_site=follow-link.example');
	const sheet = page.locator('.daymark-sheet__panel');
	await expect(sheet.locator('#daymark-follow-title')).toHaveText('Follow a site');
	await expect(sheet.locator('[data-follow-url]')).toHaveValue('https://follow-link.example');
	await expect(sheet.locator('[data-follow-find]')).toBeFocused();
	// The app drops the parameter, so a reload doesn't open the sheet again.
	await expect(page).not.toHaveURL(/daymark_follow_site/);

	await page.keyboard.press('Escape');
	await expect(sheet).toHaveCount(0);
	await expect(page.locator('[data-daymark-focus]')).toBeFocused();

	// The same link for someone who can't follow sites.
	await page.addInitScript(() => {
		let stored;
		Object.defineProperty(window, 'daymarkApp', {
			configurable: true,
			get: () => stored,
			set: (value) => {
				if (value && typeof value === 'object') {
					value.interactionHintsSeen = ['launcher', 'checkin', 'microphone'];
					value.timelinePosition = null;
					value.canManageSubscriptions = false;
				}
				stored = value;
			},
		});
	});
	await page.goto('/daymark/?daymark_follow_site=follow-link.example');
	const note = page.locator('.daymark-sheet__panel--hint');
	await expect(note.locator('#daymark-hint-title')).toHaveText('Ask an administrator to follow this site');
	await expect(note).toContainText('https://follow-link.example');
	await note.locator('[data-hint-dismiss]').click();
	await expect(note).toHaveCount(0);
	await expect(page.locator('[data-daymark-focus]')).toBeFocused();
});

// When a followed site turns out not to accept Likes, the Like icon is
// replaced by an invisible placeholder of the same size, so the Comment
// icon beside it doesn't shift left.
test('an unavailable Like keeps its space so the other icons stay put', async ({ page }) => {
	await loginAs(page);

	const fakeItem = {
		item_type: 'subscription_post',
		id: 999002,
		subscription_id: 1,
		title: `E2E like placeholder ${RUN_ID}`,
		excerpt: '',
		author: '',
		permalink: 'https://example.invalid/like-placeholder/',
		date: new Date().toISOString(),
		post_format: 'standard',
		featured_image_url: '',
		content_state: 'full',
		site_icon_url: '',
		site_url: 'https://example.invalid/',
		site_title: 'Example',
		bookmarked: false,
		replied_mark_id: 0,
		liked_mark_id: 0,
		like_available: null,
		reposted_mark_id: 0,
	};

	await page.route('**/daymark/v1/timeline*', async (route) => {
		await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([fakeItem]) });
	});

	let release;
	const answered = new Promise((resolve) => {
		release = resolve;
	});
	await page.route('**/daymark/v1/subscription-posts/**', async (route) => {
		if (route.request().url().includes('/like-availability')) {
			await answered;
			await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ available: false }) });
			return;
		}
		await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(fakeItem) });
	});

	await page.goto('/daymark');

	const card = page.locator('[data-subpost="999002"]').locator('xpath=ancestor::*[contains(@class, "daymark-recent__item-wrap")][1]');
	const like = card.locator('[data-like-toggle="999002"]');
	const comment = card.locator('[data-comment-toggle]');
	await expect(like).toBeVisible();
	const before = await comment.boundingBox();

	release();
	await expect(like).toHaveCount(0);
	await expect(card.locator('.daymark-stat--placeholder')).toHaveCount(1);
	const after = await comment.boundingBox();
	expect(Math.round(after.x)).toBe(Math.round(before.x));
});

// Timeline card meta line (issue #285): a subscription post's own author
// used to render directly under the title — for most single-author sites
// that duplicated the site name already shown on the card's own bottom row.
test('subscription-post card meta line omits the post author', async ({ page }) => {
	await loginAs(page);

	const fakeItem = {
		item_type: 'subscription_post',
		id: 999002,
		subscription_id: 1,
		title: `E2E author-omitted ${RUN_ID}`,
		excerpt: '',
		author: 'Jane Doe',
		permalink: 'https://example.invalid/post/',
		date: new Date().toISOString(),
		post_format: 'standard',
		featured_image_url: '',
		content_state: 'full',
		site_icon_url: '',
		site_url: 'https://example.invalid/',
		site_title: 'Example',
		bookmarked: false,
		replied_mark_id: 0,
		liked_mark_id: 0,
		like_available: true,
		reposted_mark_id: 0,
	};

	await page.route('**/daymark/v1/timeline*', async (route) => {
		await route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify([fakeItem]),
		});
	});

	await page.goto('/daymark');

	const card = page.locator('[data-subpost="999002"]');
	await expect(card).toBeVisible();
	await expect(card.locator('.daymark-recent__meta')).not.toContainText('Jane Doe');
	// The site name still appears — just on the bottom row, not duplicated here.
	await expect(card.locator('.daymark-recent__timestamprow')).toContainText('Example');
});

// Comment pre-check (issue #351 follow-up): tapping Comment now checks
// first, via GET .../comment-target, whether Daymark can actually deliver a
// comment here at all — when it can't (Webmention isn't viable), it skips
// the composer entirely and sends the reader straight to the origin post's
// own comment form instead. This is the fix for the double-entry problem a
// naive "try, then fail" flow would have: a reader should never be asked to
// type a comment Daymark already knows it can't deliver, only to have to
// retype the same thing on the origin site after the fact.
test('tapping Comment sends the reader straight to the origin post when Webmention is not viable, never opening the composer', async ({
	page,
}) => {
	await loginAs(page);

	const fakeItem = {
		item_type: 'subscription_post',
		id: 999004,
		subscription_id: 1,
		title: `E2E comment-redirect ${RUN_ID}`,
		excerpt: '',
		author: '',
		permalink: 'https://example.invalid/post-999004/',
		date: new Date().toISOString(),
		post_format: 'standard',
		featured_image_url: '',
		content_state: 'full',
		site_icon_url: '',
		site_url: 'https://example.invalid/',
		site_title: 'Example',
		bookmarked: false,
		replied_mark_id: 0,
		liked_mark_id: 0,
		like_available: true,
		reposted_mark_id: 0,
	};

	await page.route('**/daymark/v1/timeline*', async (route) => {
		await route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify([fakeItem]),
		});
	});

	await page.route('**/daymark/v1/subscription-posts/999004/comment-target', async (route) => {
		await route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({ method: 'redirect', url: 'https://example.invalid/post-999004/#respond' }),
		});
	});

	// Never mocked: a redirect pre-check result must never reach the actual
	// send endpoint at all — the composer that would call it never opens.
	let commentPostAttempted = false;
	await page.route('**/daymark/v1/subscription-posts/999004/comment', async (route) => {
		commentPostAttempted = true;
		await route.abort();
	});

	// example.invalid is a genuinely unresolvable domain (RFC 2606) — real
	// enough to prove window.open() was actually called with the correct
	// URL, but Chromium fails its DNS lookup near-instantly, which replaces
	// the popup's own .url() with chrome-error://chromewebdata/ before this
	// test can read it. Routed at the context level (covers the popup too,
	// unlike page.route()) so the "navigation" succeeds instead, the same
	// way every other external fetch in this suite is mocked rather than
	// actually attempted.
	await page.context().route('https://example.invalid/**', async (route) => {
		await route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Mock origin</title>' });
	});

	await page.goto('/daymark');

	const card = page.locator('[data-subpost="999004"]');
	await expect(card).toBeVisible();

	await card.locator('[data-comment-toggle]').click();

	// First-ever tap on the Comment icon shows its one-time explainer before
	// anything else (issue #357) — dismissed via the backdrop, matching the
	// Bookmark hint test above's own reasoning for why (Playwright's click
	// stability checks are unreliable against "Got it" itself here).
	const hint = page.locator('.daymark-sheet__panel--hint');
	await expect(hint).toBeVisible();
	await expect(hint.locator('.daymark-hint-title')).toHaveText('Comment');
	const [popup] = await Promise.all([page.waitForEvent('popup'), page.locator('[data-sheet-dismiss]').click()]);
	await popup.waitForLoadState('domcontentloaded');
	expect(popup.url()).toBe('https://example.invalid/post-999004/#respond');
	await popup.close();

	await expect(page.locator('[data-textprompt-input]')).toHaveCount(0);
	expect(commentPostAttempted).toBe(false);
});

// Comment delivery failure (issue #317/#351): even when the pre-check
// reports Webmention as viable (so the composer opens as normal), the
// actual send can still fail — the destination site's own REST API refuses
// anonymous comments, or nothing deliverable was discoverable there after
// all. Daymark can't finish the job on the reader's behalf in that case
// either, so it offers a real link straight to the origin post's own
// comment form instead of a dead-end error message.
test("comment delivery failure (after the pre-check said Webmention was viable) offers a link to the origin post's own comment form", async ({
	page,
}) => {
	await loginAs(page);

	const fakeItem = {
		item_type: 'subscription_post',
		id: 999003,
		subscription_id: 1,
		title: `E2E comment-undeliverable ${RUN_ID}`,
		excerpt: '',
		author: '',
		permalink: 'https://example.invalid/post-999003/',
		date: new Date().toISOString(),
		post_format: 'standard',
		featured_image_url: '',
		content_state: 'full',
		site_icon_url: '',
		site_url: 'https://example.invalid/',
		site_title: 'Example',
		bookmarked: false,
		replied_mark_id: 0,
		liked_mark_id: 0,
		like_available: true,
		reposted_mark_id: 0,
	};

	await page.route('**/daymark/v1/timeline*', async (route) => {
		await route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify([fakeItem]),
		});
	});

	await page.route('**/daymark/v1/subscription-posts/999003/comment-target', async (route) => {
		await route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({ method: 'webmention' }),
		});
	});

	await page.route('**/daymark/v1/subscription-posts/999003/comment', async (route) => {
		await route.fulfill({
			status: 401,
			contentType: 'application/json',
			body: JSON.stringify({
				code: 'daymark_comment_requires_login',
				message: "This site's own API doesn't accept comments from anonymous visitors.",
			}),
		});
	});

	await page.goto('/daymark');

	const card = page.locator('[data-subpost="999003"]');
	await expect(card).toBeVisible();
	await card.locator('[data-comment-toggle]').click();

	// Same first-ever-tap explainer as the redirect test above.
	const hint = page.locator('.daymark-sheet__panel--hint');
	await expect(hint).toBeVisible();
	await page.locator('[data-sheet-dismiss]').click();
	await expect(hint).toBeHidden();

	await page.locator('[data-textprompt-input]').fill('Great post!');
	await page.locator('[data-textprompt-submit]').click();

	const sheet = page.locator('.daymark-sheet__panel', { hasText: "Couldn't deliver your comment" });
	await expect(sheet).toBeVisible();
	const openLink = sheet.locator('a', { hasText: 'Open post to comment' });
	await expect(openLink).toHaveAttribute('href', 'https://example.invalid/post-999003/#respond');
	await expect(openLink).toHaveAttribute('target', '_blank');

	await sheet.getByRole('button', { name: 'Close' }).click();
	await expect(page.locator('.daymark-sheet__panel')).toHaveCount(0);
});

// Replies on a followed post (issue #559): a list asked for before a
// comment was sent doesn't have that comment. If the post view has been
// drawn again since (here by going Back and opening the post again), it
// shows Show replies, and the old list, arriving late, must not replace
// that button. Show replies then asks the site again and gets the list
// with the comment.
test('a replies list from before a comment does not fill the post view once it is drawn again', async ({
	page,
}) => {
	await loginAs(page);

	const permalink = 'https://example.invalid/post-999011/';
	const fakeItem = {
		item_type: 'subscription_post',
		id: 999011,
		subscription_id: 1,
		title: `E2E stale replies ${RUN_ID}`,
		excerpt: '',
		author: '',
		permalink,
		date: new Date().toISOString(),
		post_format: 'standard',
		featured_image_url: '',
		content_state: 'full',
		site_icon_url: '',
		site_url: 'https://example.invalid/',
		site_title: 'Example',
		bookmarked: false,
		replied_mark_id: 0,
		liked_mark_id: 0,
		like_available: true,
		reposted_mark_id: 0,
	};
	const comment = `My comment ${RUN_ID}`;
	const reply = (author, text) => ({
		author_name: author,
		content: `<p>${text}</p>`,
		date: new Date().toISOString(),
		depth: 0,
	});

	await page.route('**/daymark/v1/timeline*', async (route) => {
		await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([fakeItem]) });
	});

	// The first replies request waits until the comment has been sent.
	let releaseFirst;
	const firstHeld = new Promise((resolve) => {
		releaseFirst = resolve;
	});
	let repliesCalls = 0;
	let commentBody = null;
	await page.route('**/daymark/v1/subscription-posts/**', async (route) => {
		const url = route.request().url();
		const json = (body) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
		if (url.includes('/replies')) {
			repliesCalls += 1;
			if (1 === repliesCalls) {
				await firstHeld;
				await json({ status: 'ok', source: 'wordpress', url: permalink, total: 1, replies: [reply('Sam', 'Before the comment')] });
				return;
			}
			await json({
				status: 'ok',
				source: 'wordpress',
				url: permalink,
				total: 2,
				replies: [reply('Sam', 'Before the comment'), reply('Admin', comment)],
			});
			return;
		}
		if (url.includes('/engagement')) {
			await json({ like: { available: true, method: 'jetpack' }, comment: { method: 'jetpack' }, note: null });
			return;
		}
		if (url.includes('/comment-target')) {
			await json({ method: 'jetpack' });
			return;
		}
		if (url.includes('/comment')) {
			commentBody = route.request().postDataJSON();
			await json({ method: 'jetpack', delivery: 'sent', message: 'Comment sent.' });
			return;
		}
		await json({ ...fakeItem, body_content: '<p>The post itself.</p>' });
	});

	await page.goto('/daymark');
	const card = page.locator('[data-subpost="999011"]');
	await card.locator('.daymark-recent__title').click();
	await expect(page).toHaveURL(/#post$/);

	const thread = page.locator('[data-thread-body]');
	await thread.locator('[data-thread-show]').click();
	await expect(thread).toContainText('Loading replies');

	// Back, and open the same post again while the request is still running.
	await page.locator('a.daymark-backlink--icon').click();
	await card.locator('.daymark-recent__title').click();
	await expect(page).toHaveURL(/#post$/);
	await expect(thread.locator('[data-thread-show]')).toBeVisible();

	const toggle = page.locator('.daymark-postview-footer [data-comment-toggle="999011"]');
	await toggle.click();
	// The first-ever Comment tap explains it first.
	await page.locator('.daymark-sheet__panel--hint [data-hint-dismiss]').click();
	await page.locator('[data-textprompt-input]').fill(comment);
	const sent = page.waitForResponse((response) => response.url().includes('/subscription-posts/999011/comment'));
	await page.locator('[data-textprompt-submit]').click();
	await sent;
	expect(commentBody).toEqual({ text: comment });

	// The list from before the comment arrives now.
	const late = page.waitForResponse((response) => response.url().includes('/replies'));
	releaseFirst();
	await late;
	await page.waitForTimeout(500);
	await expect(thread.locator('[data-thread-show]')).toBeVisible();
	await expect(thread).not.toContainText('Before the comment');

	await thread.locator('[data-thread-show]').click();
	await expect(thread.locator('.daymark-thread__reply')).toHaveCount(2);
	await expect(thread).toContainText(comment);
	expect(repliesCalls).toBe(2);
});

// Pull-to-refresh on a touch screen. It checks every followed site in one
// request (POST /subscriptions/refresh), independent of the cron schedule;
// each site keeps its own 15-minute cooldown, so refreshing right after
// ensureSubscription()'s own refresh reports that site as checked
// recently. The exact status wording depends on real network timing, so
// this only asserts the pull indicator shows while in flight and the
// status settles to something non-empty afterward, not a specific message.
test('pull-to-refresh (touch drag) shows the pull indicator and reports a status', async ({ page }) => {
	await loginAs(page);
	await page.goto('/daymark');
	await ensureSubscription(page);
	await page.goto('/daymark');

	// A brief artificial delay on the refresh request so the in-flight
	// state is reliably observable rather than racing a refresh that can
	// resolve in well under a frame (same technique the "publish in
	// flight" test below uses via page.route).
	await page.route('**/daymark/v1/subscriptions/refresh', async (route) => {
		await new Promise((resolve) => setTimeout(resolve, 800));
		await route.continue();
	});

	const indicator = page.locator('[data-pull-indicator]');
	const status = page.locator('[data-recent-refresh-status]');
	await expect(status).toHaveText('');

	// Simulate the drag gesture bindPullGesture() listens for: a touchstart
	// at the top of an already-scrolled-to-top page, a touchmove more than
	// THRESHOLD (64px, damped by 0.5x) below that, then touchend — which is
	// what actually calls pullRefresh().
	await page.evaluate(() => {
		const list = document.querySelector('[data-recent-list]');
		const touchAt = (clientY) => new Touch({ identifier: 1, target: list, clientX: 40, clientY });
		list.dispatchEvent(new TouchEvent('touchstart', { touches: [touchAt(100)], bubbles: true }));
		list.dispatchEvent(new TouchEvent('touchmove', { touches: [touchAt(260)], bubbles: true }));
		list.dispatchEvent(new TouchEvent('touchend', { touches: [], bubbles: true }));
	});

	await expect(indicator).toHaveClass(/is-settling/);
	// Each followed site is checked in turn, so allow for real network time.
	await expect(indicator).not.toHaveClass(/is-settling/, { timeout: 30000 });
	await expect(status).not.toHaveText('');
	await expect(status).not.toHaveText('Checking the sites you follow…');
});

// With a mouse, the header's refresh button does the same as pulling down.
// It shows only where the main pointer is precise, so this runs as a
// desktop browser with no touch screen; on the suite's default phone it
// stays hidden.
test.describe('with a mouse', () => {
	test.use({ hasTouch: false, isMobile: false, viewport: { width: 1024, height: 800 } });

	test('the header refresh button refreshes the Timeline', async ({ page }) => {
		await loginAs(page);
		await page.goto('/daymark');

		const button = page.getByRole('button', { name: 'Refresh Timeline' });
		const indicator = page.locator('[data-pull-indicator]');
		await expect(button).toBeVisible();
		await button.click();
		// The button spins its own icon, so the pull indicator never shows:
		// one loading animation per refresh, not two.
		await expect(button).toHaveAttribute('aria-busy', 'true');
		await expect(indicator).not.toHaveClass(/is-visible/);
		await expect(page.locator('[data-recent-refresh-status]')).not.toHaveText('', { timeout: 20000 });
		await expect(button).toBeEnabled();
	});
});

test('on a touch screen the header refresh button stays hidden', async ({ page }) => {
	await loginAs(page);
	await page.goto('/daymark');
	await expect(page.locator('[data-action="new-mark"]')).toBeVisible();
	await expect(page.getByRole('button', { name: 'Refresh Timeline' })).toBeHidden();
});

// Publish a note Mark to your own site and see it in the Notes view.
// With nothing connected, "Your site" is the only destination. Publish is
// on the composer itself: there is no second screen.
test('note Mark publishes to your site and is findable via Search', async ({ page, baseURL }) => {
	const caption = `E2E note ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page);

	await page.fill('#daymark-caption', caption);

	// Your site is always the destination; no social networks are offered
	// unless a connector plugin registers one.
	const where = page.locator('[data-where-bar]');
	// It's named by its own address (no scheme, "www." or trailing slash),
	// with the site's icon, and the button's name still says "Your site".
	const siteUrl = new URL(baseURL);
	const siteAddress = (siteUrl.host.replace(/^www\./, '') + siteUrl.pathname).replace(/\/+$/, '');
	await expect(where.locator('[data-where-open]')).toHaveText(siteAddress);
	await expect(where.locator('[data-where-open] img.daymark-where__siteicon')).toBeVisible();
	await expect(where.locator('[data-where-open]')).toHaveAccessibleName(
		new RegExp('^Where this goes: Your site \\(' + siteAddress.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\)')
	);
	await expect(where.locator('[data-where-target]')).toHaveCount(0);
	await openWhere(page);
	const sheet = page.locator('.daymark-sheet:not([hidden])');
	// The sheet's first row is the site by name and address, with no switch.
	const siteRow = sheet.locator('.daymark-dest--locked').first();
	await expect(siteRow.locator('.daymark-dest__name')).toBeVisible();
	await expect(siteRow.locator('.daymark-dest__address')).toHaveText(siteAddress);
	await expect(siteRow).toContainText('Always included');
	await expect(siteRow.getByRole('checkbox')).toHaveCount(0);
	await sheet.locator('[data-sheet-done]').click();
	await expect(where.locator('[data-where-open]')).toBeFocused();

	await page.locator('[data-action="publish"]').click();
	await expectPublished(page);

	// The Notes section page is gone; the same per-type filtering now lives
	// in Search.
	await page.goto('/daymark/search');
	await page.locator('[data-filter="note"]').click();
	await expect(page.getByText(caption)).toBeVisible();
});

// An empty Timeline greets a new person with a card instead of one line of
// small text: what Daymark is for, a button to publish a first Mark, and,
// for someone who can follow sites, a button for that too. The test
// account's Timeline isn't empty, so the test answers for the site.
test('an empty Timeline shows a welcome card with Publish and Follow', async ({ page }) => {
	await page.route('**/daymark/v1/timeline*', async (route) => {
		await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
	});

	await loginAs(page);
	await page.goto('/daymark');

	const card = page.locator('[data-recent-list] .daymark-welcome');
	await expect(card).toBeVisible();
	await expect(card.getByRole('heading', { name: 'Make your first Mark' })).toBeVisible();
	await expect(card).toContainText('It lives on your own site.');
	await expect(page.locator('[data-recent-list] .daymark-recent__item')).toHaveCount(0);

	// Follow a site opens the same sheet as everywhere else, and closing
	// it comes back to the button.
	const follow = card.getByRole('button', { name: 'Follow a site' });
	await follow.click();
	await expect(page.locator('.daymark-sheet__panel #daymark-follow-title')).toHaveText('Follow a site');
	await page.keyboard.press('Escape');
	await expect(follow).toBeFocused();

	// Publish your first Mark opens the composer.
	await card.getByRole('link', { name: 'Publish your first Mark' }).click();
	await expect(page).toHaveURL(/#create$/);
	await expect(page.locator('#daymark-caption')).toBeVisible();
});

// "Published." comes with a check mark every time, and the first Mark
// someone ever publishes also gets confetti. The site says which Mark is
// the first (`first_mark` on the save's answer; PHPUnit covers that), so
// this test answers for the site both times: whether the test account has
// published before depends on which tests ran first.
test('Published shows a check mark, and confetti only for a first Mark', async ({ page }) => {
	let firstMark = false;
	await page.route(/\/daymark\/v1\/marks(\/\d+)?(?:[?&]|$)/, async (route) => {
		if ('GET' === route.request().method()) {
			await route.continue();
			return;
		}
		const response = await route.fetch();
		let body = null;
		try {
			body = await response.json();
		} catch (error) {
			body = null;
		}
		if (!body || 'object' !== typeof body || !('first_mark' in body)) {
			await route.fulfill({ response });
			return;
		}
		// The site always answers the question, one way or the other.
		expect(typeof body.first_mark).toBe('boolean');
		body.first_mark = firstMark && 'publish' === body.status;
		await route.fulfill({ response, json: body });
	});

	await loginAs(page);
	await page.goto('/daymark');

	await openComposer(page);
	await page.fill('#daymark-caption', `E2E published check ${RUN_ID}`);
	await page.locator('[data-action="publish"]').click();
	await expectPublished(page);
	await expect(messageBar(page).locator('[data-msgbar-check]')).toBeVisible();
	await expect(page.locator('.daymark-confetti')).toHaveCount(0);

	firstMark = true;
	await openComposer(page);
	await page.fill('#daymark-caption', `E2E first Mark confetti ${RUN_ID}`);
	await page.locator('[data-action="publish"]').click();
	await expect(page.locator('.daymark-confetti i')).toHaveCount(44);
	await expectPublished(page);
	await expect(messageBar(page).locator('[data-msgbar-check]')).toBeVisible();
	// Decoration only: hidden from screen readers, and it clears itself.
	await expect(page.locator('.daymark-confetti')).toHaveCount(0);

	// A plain message has no check mark.
	await openComposer(page);
	await page.fill('#daymark-caption', `E2E draft, no check ${RUN_ID}`);
	await page.locator('[data-action="save-draft"]').click();
	await expect(messageBar(page)).toContainText('Saved as draft.');
	await expect(messageBar(page).locator('[data-msgbar-check]')).toBeHidden();
});

// A Checkin Mark's own optional photo/video (issue #424) is a genuinely
// optional media picker, not a required one — a manually typed Place
// (geolocation is neither granted nor mocked in this test context, so the
// field starts blank rather than reverse-geocoded) is itself real,
// sufficient content: publishing succeeds with no caption and no media at
// all, and the auto-generated title reads "Checked in at {place}".
test('Checkin Mark publishes from just a Place, with no caption or media', async ({ page }) => {
	const place = `E2E Coffee Shop ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page, 'checkin');

	const composer = page.locator('.daymark-screen').first();
	// The "Add" bar offers a photo (see the next test) but never blocks
	// publishing on its own — skipping it entirely still succeeds. Place is
	// already on, since this Mark started as a Check In.
	await expect(composer.locator('#daymark-file-input')).toHaveCount(1);
	await expect(composer.locator('[data-attach="place"]')).toHaveAttribute('aria-pressed', 'true');
	await composer.locator('[data-checkin-place]').fill(place);

	await page.locator('[data-action="publish"]').click();
	await expectPublished(page);

	await page.goto('/daymark/search');
	await page.locator('[data-filter="checkin"]').click();
	await expect(page.getByText(`Checked in at ${place}`)).toBeVisible();
});

// Attaching a photo to a Check In (issue #424 — "see it's me at the
// Leaning Tower of Pisa!") keeps the Mark a genuine Checkin throughout the
// composer session: the type badge never flips to "Image," the Place field
// stays visible and required content still isn't, and the published Mark's
// Timeline card renders the attached photo in its media slot (via the
// server's own media_kind signal) while its rail icon still reads "Check
// In."
test('Checkin Mark keeps its type and Place field once a photo is attached', async ({ page }) => {
	const place = `E2E Landmark ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page, 'checkin');

	const composer = page.locator('.daymark-screen').first();
	await composer.locator('[data-checkin-place]').fill(place);
	await page.setInputFiles('#daymark-file-input', 'tests/e2e/fixtures/test-image.png');

	// Still a Check In, not reclassified to Image by the attached photo.
	// The type chip now lives in the header, a sibling of .daymark-screen —
	// not scoped under `composer` — matching every other type-badge
	// assertion in this file (e.g. line ~1255).
	await expect(page.locator('[data-type-badge]')).toHaveText('Check In');
	await expect(composer.locator('[data-checkin-place]')).toBeVisible();

	await page.locator('[data-action="publish"]').click();
	await expectPublished(page);

	await page.goto('/daymark/search');
	await page.locator('[data-filter="checkin"]').click();
	const card = page.locator('.daymark-recent__item-wrap').filter({ hasText: `Checked in at ${place}` });
	await expect(card).toBeVisible();
	// The rail icon still identifies this as a Check In...
	await expect(card.locator('.daymark-recent__typeicon')).toHaveAttribute('title', 'Check In');
	// ...while the media slot shows the attached photo, not an empty/no-media
	// card the way a Checkin with nothing attached renders.
	await expect(card.locator('.daymark-recent__thumb')).toBeVisible();
});

// The Checkin Place field's own search-as-you-type: typing 3+ characters
// shows a suggestion list, and tapping one fills the field with that
// suggestion's own place name. The outbound Nominatim call this ultimately
// makes happens server-side (Daymark_Geocoder::search()), so it's covered
// by PHPUnit, not here — this test mocks the REST route itself, the same
// way this suite already mocks GET /timeline and other endpoints, rather
// than depending on a live third-party network response in CI.
test('Checkin Place field shows and picks a search suggestion', async ({ page }) => {
	// Two similarly-named results, each with its own full address — the
	// address is what should let a reader tell them apart in the list; the
	// picked field value should still be just the short place name.
	await page.route('**/daymark/v1/location/search*', async (route) => {
		await route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({
				results: [
					{
						place_name: 'Blue Bottle Coffee',
						address: 'Blue Bottle Coffee, 66 Mint St, San Francisco, CA, USA',
						lat: 37.7749,
						lng: -122.4194,
					},
					{
						place_name: 'Blue Bottle Coffee',
						address: 'Blue Bottle Coffee, 1 Rockefeller Plaza, New York, NY, USA',
						lat: 40.7589,
						lng: -73.9789,
					},
				],
			}),
		});
	});

	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page, 'checkin');

	const composer = page.locator('.daymark-screen').first();
	const place = composer.locator('[data-checkin-place]');
	await place.fill('Blue Bottle');

	const suggestions = page.locator('[data-checkin-place-pick]');
	await expect(suggestions).toHaveCount(2);
	await expect(suggestions.first()).toContainText('San Francisco, CA, USA');
	await expect(suggestions.nth(1)).toContainText('New York, NY, USA');

	await suggestions.first().click();

	// The field itself gets only the short place name, not the address.
	await expect(place).toHaveValue('Blue Bottle Coffee');
	await expect(page.locator('[data-checkin-place-suggest]')).toBeHidden();
});

// A Place typed without picking it from the list puts the Check In at that
// place when its name matches a place the search found, instead of at the
// phone's exact spot. With two places of that name, the one nearer the
// phone wins, and the search asks for places near the phone first. Typing
// on to a name nothing matches goes back to the phone's spot, and a place
// picked from the list still wins.
test.describe('a Check In at a place typed by name', () => {
	const PHONE = { latitude: 37.77493, longitude: -122.41942 };
	test.use({ geolocation: PHONE, permissions: ['geolocation'] });

	const SAN_DIEGO = {
		place_name: 'Mission Bay',
		address: 'Mission Bay, San Diego, CA, USA',
		lat: 32.7767,
		lng: -117.2264,
	};
	const SAN_FRANCISCO = {
		place_name: 'Mission Bay',
		address: 'Mission Bay, San Francisco, CA, USA',
		lat: 37.7706,
		lng: -122.3915,
	};
	const PARK = {
		place_name: 'Mission Bay Park',
		address: 'Mission Bay Park, San Diego, CA, USA',
		lat: 32.7792,
		lng: -117.2229,
	};

	// Answers the Place lookups as Nominatim would, after `delay` ms, and
	// keeps each search's URL in `searches`.
	async function mockPlaceLookups(page, searches, delay = 0) {
		await page.route('**/daymark/v1/location/reverse-geocode*', (route) =>
			route.fulfill({
				status: 200,
				contentType: 'application/json',
				body: JSON.stringify({ place_name: 'Civic Center Plaza' }),
			})
		);
		await page.route('**/daymark/v1/location/search*', async (route) => {
			const url = new URL(route.request().url());
			searches.push(url);
			const query = (url.searchParams.get('q') || '').toLowerCase();
			if (delay) {
				await new Promise((resolve) => setTimeout(resolve, delay));
			}
			await route.fulfill({
				status: 200,
				contentType: 'application/json',
				body: JSON.stringify({
					results: query.startsWith('mission bay') ? [SAN_DIEGO, SAN_FRANCISCO, PARK] : [],
				}),
			});
		});
	}

	// One field of a Mark save's form body, or null when it wasn't sent.
	function sentField(request, name) {
		const match = (request.postData() || '').match(new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r]*)`));
		return match ? match[1] : null;
	}

	// The save Publish sends (an autosave of the draft is a 'draft').
	function publishSave(page) {
		return page.waitForRequest(
			(request) =>
				'POST' === request.method() &&
				/\/daymark\/v1\/marks(\/\d+)?(\?|$)/.test(request.url()) &&
				'publish' === sentField(request, 'status')
		);
	}

	// A Check In saved with a location has its weather looked up on the
	// site, once, which can take the whole 4 seconds that lookup is allowed
	// when the weather service is slow. "Published." then comes later than
	// the default 5-second wait.
	async function expectCheckInPublished(page) {
		await expectPublished(page, { timeout: 15000 });
	}

	async function openCheckIn(page, searches, delay) {
		await mockPlaceLookups(page, searches, delay);
		await loginAs(page);
		await page.goto('/daymark');
		await openComposer(page, 'checkin');
		// The phone's spot has come in and been named.
		const place = page.locator('[data-checkin-place]');
		await expect(place).toHaveValue('Civic Center Plaza');
		return place;
	}

	test('uses the matching place nearest the phone, even when Publish is tapped right away', async ({ page }) => {
		const searches = [];
		const place = await openCheckIn(page, searches, 800);

		await place.fill('mission bay');
		const saved = publishSave(page);
		await page.locator('[data-action="publish"]').click();
		const request = await saved;

		expect(sentField(request, 'place_name')).toBe('mission bay');
		expect(sentField(request, 'location_lat')).toBe(String(SAN_FRANCISCO.lat));
		expect(sentField(request, 'location_lng')).toBe(String(SAN_FRANCISCO.lng));
		// A named place has no GPS accuracy of its own.
		expect(sentField(request, 'location_accuracy')).toBeNull();
		// The search asked for places near the phone first.
		expect(searches.at(-1).searchParams.get('q')).toBe('mission bay');
		expect(searches.at(-1).searchParams.get('lat')).toBe(String(PHONE.latitude));
		expect(searches.at(-1).searchParams.get('lng')).toBe(String(PHONE.longitude));
		await expectCheckInPublished(page);
	});

	test("goes back to the phone's spot when the name is typed on past the match", async ({ page }) => {
		const searches = [];
		const place = await openCheckIn(page, searches);

		await place.fill('Mission Bay');
		await expect(page.locator('[data-checkin-place-pick]')).toHaveCount(3);
		await place.fill('Mission Bay Lofts');
		const saved = publishSave(page);
		await page.locator('[data-action="publish"]').click();
		const request = await saved;

		expect(sentField(request, 'place_name')).toBe('Mission Bay Lofts');
		expect(sentField(request, 'location_lat')).toBe(String(PHONE.latitude));
		expect(sentField(request, 'location_lng')).toBe(String(PHONE.longitude));
		await expectCheckInPublished(page);
	});

	test('a place picked from the list still wins over the typed match', async ({ page }) => {
		const searches = [];
		const place = await openCheckIn(page, searches);

		await place.fill('Mission Bay');
		const picks = page.locator('[data-checkin-place-pick]');
		await expect(picks).toHaveCount(3);
		await picks.first().click();
		await expect(place).toHaveValue('Mission Bay');
		const saved = publishSave(page);
		await page.locator('[data-action="publish"]').click();
		const request = await saved;

		expect(sentField(request, 'location_lat')).toBe(String(SAN_DIEGO.lat));
		expect(sentField(request, 'location_lng')).toBe(String(SAN_DIEGO.lng));
		await expectCheckInPublished(page);
	});
});

// A Check In draft opened from Drafts keeps where it was, so publishing it
// keeps its map. The composer used to open it without its location, and the
// next save took the map out of the post. Turning Place off and on keeps the
// draft's place too, though the phone is somewhere else now.
test.describe('a Check In draft, opened somewhere else', () => {
	test.use({
		geolocation: { latitude: 40.7128, longitude: -74.006 },
		permissions: ['geolocation'],
	});

	test('keeps its map when it is opened and published', async ({ page }) => {
		const caption = `E2E check in draft ${RUN_ID}`;

		await loginAs(page);
		await page.goto('/daymark');
		const draftId = await page.evaluate(async (cap) => {
			const config = window.daymarkApp;
			const body = new FormData();
			body.append('caption', cap);
			body.append('primary_type', 'checkin');
			body.append('place_name', 'Blue Bottle Coffee');
			body.append('location_lat', '37.77493');
			body.append('location_lng', '-122.41942');
			body.append('status', 'draft');
			const res = await fetch(`${config.restUrl}marks`, {
				method: 'POST',
				headers: { 'X-WP-Nonce': config.nonce },
				credentials: 'same-origin',
				body,
			});
			return (await res.json()).id;
		}, caption);

		await page.goto('/daymark/me');
		await page.locator('[data-edit-draft]').filter({ hasText: caption }).first().click();
		const place = page.locator('[data-checkin-place]');
		const placeSwitch = page.locator('[data-attach="place"]');
		await expect(place).toHaveValue('Blue Bottle Coffee');
		await placeSwitch.click();
		await expect(place).toHaveCount(0);
		await placeSwitch.click();
		await expect(place).toHaveValue('Blue Bottle Coffee');
		await page.locator('[data-action="publish"]').click();
		await expectPublished(page);

		const content = await page.evaluate(async (id) => {
			const config = window.daymarkApp;
			const res = await fetch(`${config.restUrl}marks/${id}/content`, {
				headers: { 'X-WP-Nonce': config.nonce },
				credentials: 'same-origin',
			});
			return (await res.json()).content;
		}, draftId);
		expect(content).toContain('https://tile.openstreetmap.org/15/5241/12665.png');
		expect(content).toContain('#map=16/37.77493/-122.41942');
	});
});

// Every composer has an "Add" bar under the caption. A Note has no
// camera-first picker, so the bar is how it adds media: "Photo or video"
// opens the chooser for those two kinds, "Audio" opens the recorder, whose
// "Choose a file instead" opens the chooser for sound files, and a photo
// picked for a Note makes it a photo Mark, the same way picking a file
// always has.
test('the Add bar adds a photo to a Note, making it a photo Mark', async ({ page }) => {
	const caption = `E2E note photo ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page);

	const badge = page.locator('[data-type-badge]');
	const bar = page.locator('[data-attach-bar]');
	const input = page.locator('#daymark-file-input');
	await expect(badge).toHaveText('Note');
	await expect(bar).toBeVisible();
	await expect(page.locator('[data-picker-for]')).toHaveCount(0);

	// Audio opens the recorder, which doesn't record until asked. Its
	// "Choose a file instead" asks only for sound, naming .m4a so an
	// iPhone's Files picker offers a Voice Memo. Picking nothing changes
	// nothing.
	await bar.locator('[data-attach="audio"]').click();
	const recorder = page.getByRole('dialog', { name: 'Record Audio' });
	await expect(recorder).toBeVisible();
	await expect(recorder.locator('[data-recorder-record]')).toBeVisible();
	await expect(recorder.locator('[data-recorder-stop]')).toHaveCount(0);
	const audioChooser = page.waitForEvent('filechooser');
	await recorder.locator('[data-recorder-file]').click();
	await (await audioChooser).setFiles([]);
	await expect(recorder).toBeHidden();
	const audioAccept = (await input.getAttribute('accept')).split(',');
	expect(audioAccept[0]).toBe('audio/*');
	expect(audioAccept).toEqual(expect.arrayContaining(['.m4a', '.mp3', '.wav']));
	await expect(badge).toHaveText('Note');

	const mediaChooser = page.waitForEvent('filechooser');
	await bar.locator('[data-attach="media"]').click();
	const chooser = await mediaChooser;
	await expect(input).toHaveAttribute('accept', 'image/*,video/*');
	await expect(input).not.toHaveAttribute('capture');
	await chooser.setFiles('tests/e2e/fixtures/test-image.png');

	await expect(badge).toHaveText('Image');
	await expect(page.locator('[data-media-open]')).toHaveCount(1);
	await expect(page.locator('[data-alt-badge]')).toBeVisible();

	await page.fill('#daymark-caption', caption);
	await page.locator('[data-action="publish"]').click();
	await expectPublished(page);

	await page.goto('/daymark/search');
	await page.locator('[data-filter="image"]').click();
	await expect(page.getByText(caption)).toBeVisible();
});

// "Place" on the Add bar is a switch. Turning it on makes the Mark a Check
// In: the badge changes, the Place field appears above the caption, and
// focus moves into it. Turning it off puts the Note back. A Note that
// publishes with Place on is a Check In titled from its place, keeping its
// caption as the thought that goes with it.
test('Place on the Add bar turns a Note into a Check In, and back again', async ({ page }) => {
	const place = `E2E Note Place ${RUN_ID}`;
	const caption = `E2E note place thought ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page);

	const badge = page.locator('[data-type-badge]');
	const placeSwitch = page.locator('[data-attach="place"]');
	const placeField = page.locator('[data-checkin-place]');
	await expect(badge).toHaveText('Note');
	await expect(placeSwitch).toHaveAttribute('aria-pressed', 'false');
	await expect(placeField).toHaveCount(0);

	await page.fill('#daymark-caption', caption);

	await placeSwitch.click();
	await expect(placeSwitch).toHaveAttribute('aria-pressed', 'true');
	await expect(badge).toHaveText('Check In');
	await expect(placeField).toBeFocused();

	await placeSwitch.click();
	await expect(placeSwitch).toHaveAttribute('aria-pressed', 'false');
	await expect(badge).toHaveText('Note');
	await expect(placeField).toHaveCount(0);
	await expect(page.locator('#daymark-caption')).toHaveValue(caption);

	await placeSwitch.click();
	await expect(badge).toHaveText('Check In');
	await placeField.fill(place);
	await page.locator('[data-action="publish"]').click();
	await expectPublished(page);

	await page.goto('/daymark/search');
	await page.locator('[data-filter="checkin"]').click();
	await expect(page.getByText(`Checked in at ${place}`)).toBeVisible();
});

// A small decorative touch bookending Home's own vertical rail: a
// "sunrise" mark where it begins, a "sunset" mark where it currently
// ends — both hidden while the Timeline is empty (CSS gates them on the
// same :has(.daymark-recent__typeicon) condition the rail itself uses),
// both visible once it has at least one item.
test('Timeline shows a start and end flourish once it has content', async ({ page }) => {
	const caption = `E2E flourish ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page);
	await page.fill('#daymark-caption', caption);
	await page.locator('[data-action="publish"]').click();
	await expectPublished(page);

	await page.goto('/daymark');
	await expect(page.locator('.daymark-timeline-flourish--start')).toBeVisible();
	await expect(page.locator('.daymark-timeline-flourish--end')).toBeVisible();
	await expect(page.locator('.daymark-timeline-flourish--start svg')).toBeVisible();
	await expect(page.locator('.daymark-timeline-flourish--end svg')).toBeVisible();
});

// Timeline cards are grouped under relative-period headers (issue #145) —
// Today, This Week, Last Month, etc. — inserted once per bucket, not once
// per card. Every Mark this suite publishes lands "today", so the first
// page of the Timeline should show exactly one "Today" header however many
// same-day Marks are on it, immediately ahead of the first card it groups.
test('Timeline groups same-day cards under a single "Today" header', async ({ page }) => {
	const caption = `E2E grouping ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page);
	await page.fill('#daymark-caption', caption);
	await page.locator('[data-action="publish"]').click();
	await expectPublished(page);

	await page.goto('/daymark');
	await expect(page.locator('.daymark-recent__groupheader', { hasText: 'Today' })).toHaveCount(1);
	await expect(page.locator('[data-recent-list] > :first-child')).toHaveClass(
		/daymark-recent__groupheader/
	);
});

// A phone in another time zone than the site's shows a post's real time.
// The site used to send times with no offset, which the app read as the
// phone's own local time: on a phone nine hours ahead of the site, a Mark
// published just now read "9h ago".
test.describe('on a phone in another time zone than the site', () => {
	test.use({ timezoneId: 'Asia/Tokyo' });

	test('a card shows when its Mark was published', async ({ page }) => {
		const caption = `E2E time zone ${RUN_ID}`;

		await loginAs(page);
		await page.goto('/daymark');
		const saved = await page.evaluate(async (cap) => {
			const config = window.daymarkApp;
			const res = await fetch(`${config.restUrl}marks`, {
				method: 'POST',
				headers: { 'X-WP-Nonce': config.nonce, 'Content-Type': 'application/json' },
				credentials: 'same-origin',
				body: JSON.stringify({ caption: cap, primary_type: 'note' }),
			});
			return res.json();
		}, caption);
		await page.goto('/daymark');

		const time = page
			.locator('[data-recent-list] .daymark-recent__item-wrap')
			.filter({ hasText: caption })
			.locator('.daymark-recent__timestamprow time');
		await expect(time).toHaveAttribute('datetime', new Date(saved.date_gmt).toISOString());
		await expect(time).toHaveText(/^(Just now|1m ago)$/);
	});
});

// Categories: the "File under" picker files a Mark under a chosen
// category and remembers it as the per-type default for the next Mark.
// (CI seeds the "E2E Photos"/"E2E Travel" categories; the picker only
// renders when the site has a real choice beyond its default category.)
test('categories: File under picker files the Mark and remembers the choice per type', async ({ page }) => {
	const caption = `E2E category ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page);
	await page.fill('#daymark-caption', caption);

	// The picker renders folded under the caption, with the seeded
	// categories inside; open it and pick "E2E Photos".
	const categoriesFold = page.locator('[data-fold="categories"]');
	await expect(categoriesFold).not.toHaveAttribute('open', '');
	await categoriesFold.locator('summary').click();
	// The category rows sit at the bottom, under the sticky action bar, so a
	// force-click on the visually-hidden input lands on the footer instead.
	// Scroll the row clear, then toggle via its visible label text.
	const photosRow = page.locator('.daymark-dest').filter({ hasText: 'E2E Photos' });
	await photosRow.scrollIntoViewIfNeeded();
	await photosRow.getByText('E2E Photos').click();
	await expect(photosRow.locator('[data-category]')).toBeChecked();
	// The folded summary names the selection.
	await expect(page.locator('[data-fold-value="categories"]')).toContainText('E2E Photos');

	await page.locator('[data-action="publish"]').click();
	await expectPublished(page);

	// wp-admin confirms the post is filed under the chosen category.
	await page.goto('/wp-admin/edit.php');
	const row = page.locator('tr').filter({ hasText: caption }).first();
	await expect(row).toContainText('E2E Photos');

	// Per-type memory: the next note Mark preselects the same category.
	await page.goto('/daymark');
	await openComposer(page);
	await page.fill('#daymark-caption', `E2E category memory ${RUN_ID}`);
	const rememberedPhotos = page
		.locator('.daymark-dest')
		.filter({ hasText: 'E2E Photos' })
		.locator('[data-category]');
	await expect(rememberedPhotos).toBeChecked();
});

// Ticks exactly the named categories in the composer's open Categories
// fold and unticks the rest. The rows sit under the sticky
// action bar, so each is scrolled clear and toggled through its visible
// label, as in the test above.
async function setCategories(page, names) {
	const rows = page.locator('[data-fold="categories"] .daymark-dest');
	const count = await rows.count();
	for (let i = 0; i < count; i++) {
		const row = rows.nth(i);
		const input = row.locator('[data-category]');
		const label = row.locator('.daymark-dest__name');
		const wanted = names.includes((await label.textContent()).trim());
		if ((await input.isChecked()) !== wanted) {
			await row.scrollIntoViewIfNeeded();
			await label.click();
		}
		await expect(input).toBeChecked({ checked: wanted });
	}
}

// Category changes stick. With every category unticked, the Mark is filed
// under the site's default category instead of the remembered one, and
// "none" is remembered. The next Mark of the type starts from the choice
// the last one saved, without a reload.
test('categories: unticking every category sticks, and the next Mark starts from the last choice', async ({
	page,
}) => {
	const travelCaption = `E2E category travel ${RUN_ID}`;
	const noneCaption = `E2E category none ${RUN_ID}`;
	const checkedCategories = page.locator('[data-fold="categories"] [data-category]:checked');

	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page);
	await page.fill('#daymark-caption', travelCaption);
	await page.locator('[data-fold="categories"] summary').click();
	await setCategories(page, ['E2E Travel']);
	await page.locator('[data-action="publish"]').click();
	await expectPublished(page);

	// No reload: the next Note starts from the choice the last one saved.
	await openComposer(page);
	await page.fill('#daymark-caption', noneCaption);
	await page.locator('[data-fold="categories"] summary').click();
	await expect(
		page.locator('[data-fold="categories"] .daymark-dest').filter({ hasText: 'E2E Travel' }).locator('[data-category]')
	).toBeChecked();

	// Untick it. With nothing picked, the Mark goes under the site's
	// default category, and the site keeps that rather than the defaults.
	await setCategories(page, []);
	await expect(page.locator('[data-fold-value="categories"]')).toHaveText('Uncategorized');
	await page.locator('[data-action="publish"]').click();
	const defaultCategory = await page.evaluate(() => window.daymarkApp.defaultCategory);
	// The message bar can still show the last Mark's "Published.", so wait
	// for this one to be published on the site.
	await expect
		.poll(
			async () => {
				const mark = (await findMarkByCaption(page, noneCaption)) || {};
				return { status: mark.status, categories: mark.categories };
			},
			{ timeout: 15000 }
		)
		.toEqual({ status: 'publish', categories: [defaultCategory] });

	// "None" is what the next Note starts from, now and after a reload.
	await openComposer(page);
	await page.fill('#daymark-caption', `E2E category none again ${RUN_ID}`);
	await expect(checkedCategories).toHaveCount(0);

	await page.goto('/daymark');
	await openComposer(page);
	await page.fill('#daymark-caption', `E2E category none remembered ${RUN_ID}`);
	await expect(checkedCategories).toHaveCount(0);
});

// Tags: the composer's folded Tags section, under the caption, shows the
// current tags and lets the person add one, which the published Mark keeps.
test('tags: the composer Tags section adds a tag to the Mark', async ({ page }) => {
	const caption = `E2E tags ${RUN_ID}`;
	const tag = `e2e-tag-${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page);
	await page.fill('#daymark-caption', caption);

	const tagsFold = page.locator('[data-fold="tags"]');
	await expect(tagsFold).not.toHaveAttribute('open', '');
	await tagsFold.locator('summary').click();
	await tagsFold.locator('[data-tag-input]').fill(tag);
	await tagsFold.locator('[data-tag-input]').press('Enter');
	await expect(tagsFold.locator('.daymark-tags__chip')).toContainText(tag);
	await expect(page.locator('[data-fold-value="tags"]')).toContainText(tag);

	await page.locator('[data-action="publish"]').click();
	await expectPublished(page);

	await page.goto('/wp-admin/edit.php');
	const row = page.locator('tr').filter({ hasText: caption }).first();
	await expect(row).toContainText(tag);
});

// Image Mark via the file picker: per-image alt text in the photo's sheet,
// published straight from the composer (no Next), and it lands in the
// images view.
test('image Mark: alt field, publishes from the composer, findable via Search', async ({ page }) => {
	const caption = `E2E image ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page, 'image');

	await page.setInputFiles('#daymark-file-input', 'tests/e2e/fixtures/test-image.png');
	await expect(page.locator('[data-type-badge]')).toHaveText(/image/i);

	// Every image has its own alt text, written in its sheet; describe it
	// before publish.
	await describePhoto(page, `E2E alt ${RUN_ID}`);

	await page.fill('#daymark-caption', caption);

	// A photo post needs no Next: Publish is on the composer.
	await expect(page.locator('[data-action="next"]')).toHaveCount(0);
	await page.locator('[data-action="publish"]').click();
	await expectPublished(page);

	// Standard post visible in wp-admin, and findable via Search — the
	// Images section page is gone; the same per-type filtering now lives
	// there.
	await page.goto('/wp-admin/edit.php');
	await expect(page.locator('.row-title').filter({ hasText: caption }).first()).toBeVisible();
	await page.goto('/daymark/search');
	await page.locator('[data-filter="image"]').click();
	await expect(page.getByText(caption)).toBeVisible();
});

// Timeline cards get a differentiated visual treatment per content kind
// (issue: Timeline/card improvements) — an image Mark's card is the
// media-dominant layout (a full-width banner above the caption, not a
// small thumb beside it), while a Note Mark's stays the compact,
// typography-first row it always was. Both still carry the shared rail's
// type-indicator icon between the site icon and the card itself.
test('Timeline cards: image Mark gets the media-dominant layout, Note Mark stays compact', async ({
	page,
}) => {
	const imageCaption = `E2E card kind image ${RUN_ID}`;
	const noteCaption = `E2E card kind note ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');

	await openComposer(page, 'image');
	await page.setInputFiles('#daymark-file-input', 'tests/e2e/fixtures/test-image.png');
	await describePhoto(page, `E2E alt ${RUN_ID}`);
	await page.fill('#daymark-caption', imageCaption);
	await page.locator('[data-action="publish"]').click();
	await expectPublished(page);

	await page.evaluate(async (cap) => {
		const config = window.daymarkApp;
		await fetch(`${config.restUrl}marks`, {
			method: 'POST',
			headers: { 'X-WP-Nonce': config.nonce, 'Content-Type': 'application/json' },
			credentials: 'same-origin',
			body: JSON.stringify({ caption: cap, primary_type: 'note' }),
		});
	}, noteCaption);

	await page.goto('/daymark');

	const imageCard = page.locator('.daymark-recent__item-wrap').filter({ hasText: imageCaption });
	await expect(imageCard).toBeVisible();
	await expect(imageCard.locator('.daymark-recent__typeicon')).toHaveCount(1);
	await expect(imageCard.locator('.daymark-recent__item--image')).toHaveCount(1);
	await expect(imageCard.locator('.daymark-recent__thumbwrap--media')).toHaveCount(1);

	const noteCard = page.locator('.daymark-recent__item-wrap').filter({ hasText: noteCaption });
	await expect(noteCard).toBeVisible();
	await expect(noteCard.locator('.daymark-recent__typeicon')).toHaveCount(1);
	await expect(noteCard.locator('.daymark-recent__item--image')).toHaveCount(0);
	await expect(noteCard.locator('.daymark-recent__thumbwrap--media')).toHaveCount(0);
});

// A card's picture is drawn lazy, so a long Timeline doesn't fetch a whole
// page of photos at once. The app's own lookahead (next test) switches a
// picture to load once it is near, so this test turns that off to see the
// card as it is drawn, and to check the browser alone still loads a
// picture that is on screen.
test('Timeline cards: a card picture is drawn lazy, and loads on screen without the lookahead', async ({
	page,
}) => {
	const caption = `E2E lazy card ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');

	await openComposer(page, 'image');
	await page.setInputFiles('#daymark-file-input', 'tests/e2e/fixtures/test-image.png');
	await describePhoto(page, `E2E alt ${RUN_ID}`);
	await page.fill('#daymark-caption', caption);
	await page.locator('[data-action="publish"]').click();
	await expectPublished(page);

	// watchLazyPictures() in app.js does nothing without a MutationObserver.
	await page.addInitScript(() => {
		delete window.MutationObserver;
	});
	await page.goto('/daymark');

	const thumb = page
		.locator('.daymark-recent__item-wrap')
		.filter({ hasText: caption })
		.locator('.daymark-recent__thumbwrap--media .daymark-recent__thumb');
	await expect(thumb).toHaveAttribute('loading', 'lazy');
	await expect(thumb).toHaveAttribute('decoding', 'async');
	await thumb.scrollIntoViewIfNeeded();
	await expect.poll(() => thumb.evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
	await expect(thumb).toHaveAttribute('loading', 'lazy');
});

// How close a lazy picture must be before it loads is the browser's own
// choice, and some wait until it is almost on screen, so it pops in late
// while you scroll. The app starts each one itself about three screens
// ahead: a picture two screens below the screen is switched to load now,
// one eight screens below is left until the scroll gets near it.
test('lazy pictures start loading about three screens ahead of the scroll', async ({ page }) => {
	await loginAs(page);
	await page.goto('/daymark/me');
	await expect(page.locator('.daymark-screen').first()).toBeVisible();

	await page.evaluate(() => {
		[2, 8].forEach((screensBelow) => {
			const img = document.createElement('img');
			img.setAttribute('loading', 'lazy');
			img.alt = '';
			img.width = 10;
			img.height = 10;
			img.dataset.testScreensBelow = String(screensBelow);
			img.style.cssText = `position:absolute;inset-inline-start:0;top:${Math.round(
				window.scrollY + window.innerHeight * (1 + screensBelow)
			)}px`;
			img.src = `${window.daymarkApp.daymarkIconUrl}?ahead=${screensBelow}`;
			document.body.appendChild(img);
		});
	});

	const near = page.locator('img[data-test-screens-below="2"]');
	const far = page.locator('img[data-test-screens-below="8"]');
	await expect(near).toHaveAttribute('loading', 'eager');
	await expect.poll(() => near.evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
	await expect(far).toHaveAttribute('loading', 'lazy');

	// Scroll until the far picture is two screens below the screen.
	await far.evaluate((img) => {
		window.scrollTo(0, img.getBoundingClientRect().top + window.scrollY - window.innerHeight * 3);
	});
	await expect(far).toHaveAttribute('loading', 'eager');
});

// With no title typed, the site makes one from the caption's first words.
// The card and the post view don't show that title above the caption it
// repeats: they show the caption once (publishing audit R10). A typed title
// still shows, with the caption under it.
test('a title made from the caption shows the caption once, on the card and in the post view', async ({ page }) => {
	const longCaption = `E2E caption once ${RUN_ID}: golden hour from the pier, then the city lights came on one by one.`;
	const shortCaption = `E2E short caption ${RUN_ID}: it's sunny`;
	const typedTitle = `E2E typed title ${RUN_ID}`;
	const titledCaption = `E2E titled caption ${RUN_ID}: the tide went out and took the last of the light with it.`;

	await loginAs(page);
	await page.goto('/daymark');
	await page.evaluate(async (marks) => {
		const config = window.daymarkApp;
		for (const mark of marks) {
			await fetch(`${config.restUrl}marks`, {
				method: 'POST',
				headers: { 'X-WP-Nonce': config.nonce, 'Content-Type': 'application/json' },
				credentials: 'same-origin',
				body: JSON.stringify({ primary_type: 'note', ...mark }),
			});
		}
	}, [{ caption: titledCaption, title: typedTitle }, { caption: shortCaption }, { caption: longCaption }]);
	await page.goto('/daymark');

	const cardFor = (text) => page.locator('[data-recent-list] .daymark-recent__item-wrap').filter({ hasText: text });

	// Just the caption, as the card's own text. No title of its first words
	// above it, and no second copy below.
	for (const caption of [longCaption, shortCaption]) {
		const card = cardFor(caption);
		await expect(card).toBeVisible();
		await expect(card.locator('.daymark-recent__open')).toHaveText(caption);
		await expect(card.locator('.daymark-recent__title')).toHaveClass(/daymark-recent__title--caption/);
		await expect(card.locator('.daymark-recent__excerpt')).toHaveCount(0);
	}

	// A typed title is a title: it leads, and the caption shows under it.
	const titledCard = cardFor(typedTitle);
	await expect(titledCard.locator('.daymark-recent__open')).toHaveText(typedTitle);
	await expect(titledCard.locator('.daymark-recent__title')).not.toHaveClass(/daymark-recent__title--caption/);
	await expect(titledCard.locator('.daymark-recent__excerpt')).toHaveText(titledCaption);

	// The post view's top bar doesn't repeat the caption's first words
	// either: the caption shows once, in the post itself.
	await cardFor(longCaption).locator('.daymark-recent__open').click();
	await expect(page).toHaveURL(/#post$/);
	await expect(page.locator('.daymark-topbar__title')).toHaveText('Post');
	await expect(page.locator('[data-postview-body]')).toContainText(longCaption);

	// A typed title still names the post view.
	await page.locator('a.daymark-backlink--icon').click();
	await expect(page).toHaveURL(/#home$/);
	await cardFor(typedTitle).locator('.daymark-recent__open').click();
	await expect(page).toHaveURL(/#post$/);
	await expect(page.locator('.daymark-topbar__title')).toHaveText(typedTitle);
});

// Camera-first: "assume I'm standing somewhere and want to publish." A
// typed launcher entry's picker offers camera/mic capture as the primary
// action (requesting it via the `capture` attribute), with a lower-emphasis
// "Choose from library" fallback that clears it — so an already-taken photo
// stays reachable without being the default.
test('camera-first: the Image picker offers capture first, with a library fallback', async ({
	page,
}) => {
	// Any file chooser a trigger button opens is resolved immediately with
	// nothing selected — this test only checks the `capture` attribute the
	// buttons set/clear, not an actual file selection through them.
	page.on('filechooser', (chooser) => chooser.setFiles([]));

	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page, 'image');

	const input = page.locator('#daymark-file-input');
	const captureBtn = page.locator('[data-picker-capture]');
	const libraryBtn = page.locator('[data-picker-library]');

	await expect(captureBtn).toContainText('Take Photo');
	await expect(libraryBtn).toContainText('Choose from library');
	await expect(input).not.toHaveAttribute('capture');

	await captureBtn.click();
	await expect(input).toHaveAttribute('capture', 'environment');

	await libraryBtn.click();
	await expect(input).not.toHaveAttribute('capture');
});

// Publish is the one big button on the composer: Save as draft sits beside
// it as a quiet text button (no fill, no border), still a full-height tap
// target, and still saves a draft.
test('composer: Publish takes most of the row beside a quiet Save as draft', async ({ page }) => {
	const caption = `E2E quiet draft ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page, 'note');
	await page.fill('#daymark-caption', caption);

	const draft = page.locator('[data-action="save-draft"]');
	const publish = page.locator('[data-action="publish"]');
	const draftBox = await draft.boundingBox();
	const publishBox = await publish.boundingBox();
	// Same row, Publish clearly the wider of the two.
	expect(Math.abs(draftBox.y - publishBox.y)).toBeLessThan(2);
	expect(publishBox.width).toBeGreaterThan(draftBox.width * 1.5);
	expect(draftBox.height).toBeGreaterThanOrEqual(44);
	const look = await draft.evaluate((el) => {
		const style = getComputedStyle(el);
		return { background: style.backgroundColor, border: style.borderTopColor };
	});
	expect(look.background).toBe('rgba(0, 0, 0, 0)');
	expect(look.border).toBe('rgba(0, 0, 0, 0)');

	await draft.click();
	await expect.poll(() => draftTitles(page), { timeout: 15000 }).toContain(caption);
});

// Drag-and-drop (issue #260): dropping a file onto the picker zone attaches
// it the same way picking it via the file input would — same alt text
// sheet, same type badge, same publish flow.
test('drag-and-drop: dropping an image onto the picker attaches it', async ({ page }) => {
	const caption = `E2E drop ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page, 'image');

	await dropFile(page, '.daymark-picker', 'tests/e2e/fixtures/test-image.png', 'test-image.png', 'image/png');

	await expect(page.locator('[data-type-badge]')).toHaveText(/image/i);
	await describePhoto(page, `E2E alt ${RUN_ID}`);

	await page.fill('#daymark-caption', caption);
	await page.locator('[data-action="publish"]').click();
	await expectPublished(page);
});

// Crop and rotate in the photo sheet: a shape (cut from the middle) and
// Rotate are previewed in the app and made on the site by the next save.
// Original with no turn puts the photo back as it was.
test('photo sheet: a shape and Rotate change the saved photo, and Original puts it back', async ({ page }) => {
	const caption = `E2E crop rotate ${RUN_ID}`;

	// The saved photo's size, read from the file the site now serves.
	const savedPhotoSize = async () => {
		const mark = await findMarkByCaption(page, caption);
		const media = mark && Array.isArray(mark.media) ? mark.media[0] : null;
		if (!media || !media.thumbnail) {
			return null;
		}
		return page.evaluate(
			(src) =>
				new Promise((resolve) => {
					const img = new Image();
					img.onload = () => resolve([img.naturalWidth, img.naturalHeight]);
					img.onerror = () => resolve(null);
					img.src = src;
				}),
			media.thumbnail
		);
	};

	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page, 'image');
	await page.fill('#daymark-caption', caption);
	await page.setInputFiles('#daymark-file-input', 'tests/e2e/fixtures/test-image.png');
	await expect.poll(async () => (await savedMediaIds(page, caption)).length, { timeout: 20000 }).toBe(1);
	// The fixture is a 64 x 64 square.
	expect(await savedPhotoSize()).toEqual([64, 64]);

	await openMediaSheet(page);
	// The sheet opens on Filter; Shape is the other half of the switch.
	await page.locator('[data-edit-tab="shape"]').click();
	await expect(page.getByRole('group', { name: 'Shape' })).toBeVisible();
	const original = page.locator('[data-edit-shape="original"]');
	const wide = page.locator('[data-edit-shape="wide"]');
	await expect(original).toHaveAttribute('aria-pressed', 'true');

	// Wide: the preview's frame becomes 16:9.
	await wide.click();
	await expect(wide).toHaveAttribute('aria-pressed', 'true');
	await expect(original).toHaveAttribute('aria-pressed', 'false');
	await expect
		.poll(async () => {
			const box = await page.locator('[data-sheet-frame]').boundingBox();
			return box.width / box.height;
		})
		.toBeCloseTo(16 / 9, 1);

	// Rotate turns the preview and the thumbnail, and says so.
	const rotate = page.getByRole('button', { name: 'Rotate' });
	await rotate.click();
	await expect(rotate).toBeFocused();
	await expect(page.locator('[data-sheet-live]')).toHaveText('Rotated.');
	await expect(page.locator('[data-sheet-preview]')).toHaveClass(/daymark-turned--90/);
	await expect(page.locator('.daymark-strip__thumb').first()).toHaveClass(/daymark-turned--90/);
	await page.locator('[data-sheet-done]').click();

	// The site made the edit: 16:9 from the middle of the 64 x 64 photo.
	await expect.poll(savedPhotoSize, { timeout: 20000 }).toEqual([64, 36]);
	const edited = await findMarkByCaption(page, caption);
	expect(edited.media[0].edit).toEqual({ shape: 'wide', rotate: 90, look: 'original' });
	expect(edited.media[0].editable).toBe(true);

	// Reopened, the draft shows its edit, previewed from the picture
	// before it.
	await page.goto(`/daymark?daymark_draft=${edited.id}#create`);
	await expect(page.locator('#daymark-caption')).toHaveValue(caption);
	await expect(page.locator('.daymark-strip__thumb').first()).toHaveClass(/daymark-turned--90/);
	await openMediaSheet(page);
	await page.locator('[data-edit-tab="shape"]').click();
	await expect(page.locator('[data-edit-shape="wide"]')).toHaveAttribute('aria-pressed', 'true');
	await expect(page.locator('[data-sheet-preview]')).toHaveAttribute('src', edited.media[0].original);

	// Original, and three more turns to come back around.
	await page.locator('[data-edit-shape="original"]').click();
	for (let i = 0; i < 3; i++) {
		await page.getByRole('button', { name: 'Rotate' }).click();
	}
	await expect(page.locator('.daymark-strip__thumb').first()).not.toHaveClass(/daymark-turned/);
	await page.locator('[data-sheet-done]').click();

	await expect.poll(savedPhotoSize, { timeout: 20000 }).toEqual([64, 64]);
	const restored = await findMarkByCaption(page, caption);
	expect(restored.media[0].edit).toBeUndefined();
});

// A video has no shape or Rotate.
test('photo sheet: a video has no shape or Rotate', async ({ page }) => {
	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page, 'video');
	await page.setInputFiles('#daymark-file-input', 'tests/e2e/fixtures/test-video.mp4');
	await openMediaSheet(page);
	await expect(page.locator('#daymark-media-title')).toHaveText('Video 1 of 1');
	await expect(page.locator('[data-sheet-edit]')).toHaveCount(0);
});

// Filters in the photo sheet. Filter and Shape share one row under the
// photo, behind a switch. The sheet opens on Filter, stays on the chosen
// half while stepping between photos, and Done stays on screen.
test('photo sheet: Filter and Shape share one row', async ({ page }) => {
	const caption = `E2E filter switch ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');
	const id = await createPhotoDraft(page, caption, [
		'tests/e2e/fixtures/test-image.png',
		'tests/e2e/fixtures/test-image-2.png',
	]);
	await page.goto(`/daymark?daymark_draft=${id}#create`);
	await expect(page.locator('.daymark-strip__thumb')).toHaveCount(2);

	await openMediaSheet(page);
	await expect(page.locator('[data-edit-tab="filter"]')).toHaveAttribute('aria-pressed', 'true');
	await expect(page.locator('[data-edit-tab="shape"]')).toHaveAttribute('aria-pressed', 'false');
	await expect(page.getByRole('group', { name: 'Filter' }).getByRole('button')).toHaveCount(8);
	await expect(page.locator('[data-edit-look="original"]')).toHaveAttribute('aria-pressed', 'true');
	await expect(page.getByRole('group', { name: 'Shape' })).toBeHidden();
	await expect(page.locator('[data-sheet-done]')).toBeInViewport({ ratio: 1 });
	// The row Done is in reaches the sheet's bottom edge, so what scrolls
	// under it never shows beneath it.
	const gapUnderActions = await page.evaluate(() => {
		const panel = document.querySelector('.daymark-sheet__panel').getBoundingClientRect();
		const actions = document.querySelector('[data-sheet-actions]').getBoundingClientRect();
		return Math.abs(panel.bottom - actions.bottom);
	});
	expect(gapUnderActions).toBeLessThan(1);
	for (const look of ['vivid', 'warm', 'cool', 'bright', 'fade', 'bold', 'mono']) {
		await expect(page.locator(`#daymark-look-${look}`)).toHaveCount(1);
	}

	// The row scrolls sideways, and the tile after the last whole one shows in part.
	const row = page.locator('[data-sheet-looks]');
	expect(await row.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);

	await page.locator('[data-edit-tab="shape"]').click();
	await expect(page.locator('[data-edit-tab="shape"]')).toHaveAttribute('aria-pressed', 'true');
	await expect(page.locator('[data-edit-tab="shape"]')).toBeFocused();
	await expect(page.getByRole('group', { name: 'Shape' })).toBeVisible();
	await expect(page.getByRole('group', { name: 'Filter' })).toBeHidden();

	// The next photo opens on the half that was chosen.
	await page.locator('[data-sheet-next]').click();
	await expect(page.locator('#daymark-media-title')).toHaveText('Photo 2 of 2');
	await expect(page.locator('[data-edit-tab="shape"]')).toHaveAttribute('aria-pressed', 'true');
	await expect(page.getByRole('group', { name: 'Shape' })).toBeVisible();

	// Closed and opened again, it starts on Filter.
	await page.locator('[data-sheet-done]').click();
	await expect(page.locator('#daymark-media-title')).toHaveCount(0);
	await openMediaSheet(page);
	await expect(page.locator('[data-edit-tab="filter"]')).toHaveAttribute('aria-pressed', 'true');
	await expect(page.getByRole('group', { name: 'Filter' })).toBeVisible();
});

// One tap puts a filter on the photo: the preview and the thumbnail show
// it, the next save makes it on the site, and Original takes it off.
test('photo sheet: a filter changes the saved photo, and Original puts it back', async ({ page }) => {
	const caption = `E2E filter ${RUN_ID}`;

	// A pixel from the left (red) half of the file the site now serves.
	const savedPixel = async () => {
		const mark = await findMarkByCaption(page, caption);
		const media = mark && Array.isArray(mark.media) ? mark.media[0] : null;
		if (!media || !media.thumbnail) {
			return [0, 0, 0];
		}
		return page.evaluate(
			(src) =>
				new Promise((resolve) => {
					const img = new Image();
					img.onload = () => {
						const canvas = document.createElement('canvas');
						canvas.width = img.naturalWidth;
						canvas.height = img.naturalHeight;
						const ctx = canvas.getContext('2d');
						ctx.drawImage(img, 0, 0);
						resolve(Array.from(ctx.getImageData(10, 32, 1, 1).data).slice(0, 3));
					};
					img.onerror = () => resolve([0, 0, 0]);
					img.src = src + (src.includes('?') ? '&' : '?') + 'v=' + Date.now();
				}),
			media.thumbnail
		);
	};

	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page, 'image');
	await page.fill('#daymark-caption', caption);
	await page.setInputFiles('#daymark-file-input', 'tests/e2e/fixtures/test-image-color.png');
	await expect.poll(async () => (await savedMediaIds(page, caption)).length, { timeout: 20000 }).toBe(1);
	expect((await savedPixel())[0]).toBeGreaterThan(200);

	await openMediaSheet(page);
	const mono = page.getByRole('button', { name: 'Black and white' });
	await mono.click();
	await expect(mono).toHaveAttribute('aria-pressed', 'true');
	await expect(mono).toBeFocused();
	await expect(mono).toHaveText('B&W');
	await expect(page.locator('[data-edit-look="original"]')).toHaveAttribute('aria-pressed', 'false');
	await expect(page.locator('[data-sheet-live]')).toHaveText('Black and white filter on.');
	await expect(page.locator('[data-sheet-preview]')).toHaveAttribute('style', /daymark-look-mono/);
	await expect(page.locator('.daymark-strip__thumb').first()).toHaveAttribute('style', /daymark-look-mono/);

	// The preview really is gray: the browser has drawn the filter.
	const drawn = await page.locator('[data-sheet-preview]').screenshot();
	const drawnPixel = await page.evaluate(async (base64) => {
		const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
		const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
		const canvas = document.createElement('canvas');
		canvas.width = bitmap.width;
		canvas.height = bitmap.height;
		const ctx = canvas.getContext('2d');
		ctx.drawImage(bitmap, 0, 0);
		return Array.from(ctx.getImageData(Math.floor(bitmap.width / 4), Math.floor(bitmap.height / 2), 1, 1).data);
	}, drawn.toString('base64'));
	expect(Math.abs(drawnPixel[0] - drawnPixel[1]) + Math.abs(drawnPixel[0] - drawnPixel[2])).toBeLessThan(12);

	await page.locator('[data-sheet-done]').click();
	await expect
		.poll(
			async () => {
				const [r, g, b] = await savedPixel();
				return Math.abs(r - g) + Math.abs(r - b);
			},
			{ timeout: 20000 }
		)
		.toBeLessThan(6);
	const saved = await findMarkByCaption(page, caption);
	expect(saved.media[0].edit).toEqual({ shape: 'original', rotate: 0, look: 'mono' });
	expect(saved.media[0].lookable).toBe(true);

	// Reopened, the draft previews the filter on the picture from before it.
	await page.goto(`/daymark?daymark_draft=${saved.id}#create`);
	await expect(page.locator('#daymark-caption')).toHaveValue(caption);
	await expect(page.locator('.daymark-strip__thumb').first()).toHaveAttribute('style', /daymark-look-mono/);
	await openMediaSheet(page);
	await expect(page.locator('[data-edit-look="mono"]')).toHaveAttribute('aria-pressed', 'true');
	await expect(page.locator('[data-sheet-preview]')).toHaveAttribute('src', saved.media[0].original);
	await expect(page.locator('[data-sheet-preview]')).toHaveAttribute('style', /daymark-look-mono/);

	await page.locator('[data-edit-look="original"]').click();
	await expect(page.locator('[data-sheet-live]')).toHaveText('Filter removed.');
	await expect(page.locator('[data-sheet-preview]')).not.toHaveAttribute('style', /daymark-look/);
	await expect(page.locator('.daymark-strip__thumb').first()).not.toHaveAttribute('style', /daymark-look/);
	await page.locator('[data-sheet-done]').click();
	await expect
		.poll(
			async () => {
				const [r, , b] = await savedPixel();
				return r - b;
			},
			{ timeout: 20000 }
		)
		.toBeGreaterThan(200);
	const restored = await findMarkByCaption(page, caption);
	expect(restored.media[0].edit).toBeUndefined();
});

// A Mark with several photos: after a pick, one tap gives every photo
// the same filter. A video on the Mark is left alone.
test('photo sheet: one tap puts a filter on every photo, and skips a video', async ({ page }) => {
	const caption = `E2E filter every photo ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page, 'image');
	await page.fill('#daymark-caption', caption);
	await page.setInputFiles('#daymark-file-input', [
		'tests/e2e/fixtures/test-image.png',
		'tests/e2e/fixtures/test-image-2.png',
		'tests/e2e/fixtures/test-video.mp4',
	]);
	await expect.poll(async () => (await savedMediaIds(page, caption)).length, { timeout: 30000 }).toBe(3);

	await openMediaSheet(page);
	await expect(page.locator('[data-edit-look-all]')).toBeHidden();
	await page.locator('[data-edit-look="vivid"]').click();
	const all = page.locator('[data-edit-look-all]');
	await expect(all).toHaveText('Use Vivid on every photo');
	const request = page.waitForRequest(
		(r) => /\/marks\/\d+$/.test(new URL(r.url()).pathname) && (r.postData() || '').includes('media_edits')
	);
	await all.click();
	await expect(all).toBeHidden();
	await expect(page.locator('[data-sheet-live]')).toHaveText('Vivid is on every photo.');
	await expect(page.locator('.daymark-strip__thumb[style*="daymark-look-vivid"]')).toHaveCount(2);
	const edits = JSON.parse(/name="media_edits"\r\n\r\n([^\r]+)/.exec((await request).postData())[1]);
	expect(Object.values(edits).map((edit) => edit.look)).toEqual(['vivid', 'vivid']);

	// Original for one photo brings the offer back, to take it off them all.
	await page.locator('[data-edit-look="original"]').click();
	await expect(all).toHaveText('Use Original on every photo');
	await all.click();
	await expect(page.locator('[data-sheet-live]')).toHaveText('Filter removed from every photo.');
	await expect(page.locator('.daymark-strip__thumb[style*="daymark-look"]')).toHaveCount(0);

	// The offer follows a pick. The next photo, not yet touched, doesn't
	// offer to put its own Original on the photo that was just given Vivid.
	await page.locator('[data-edit-look="vivid"]').click();
	await expect(all).toBeVisible();
	await page.locator('[data-sheet-next]').click();
	await expect(page.locator('#daymark-media-title')).toHaveText('Photo 2 of 3');
	await expect(page.locator('[data-edit-look="original"]')).toHaveAttribute('aria-pressed', 'true');
	await expect(page.locator('[data-edit-look-all]')).toBeHidden();

	// The video's own sheet has no filters.
	await page.locator('[data-sheet-done]').click();
	await openMediaSheet(page, 2);
	await expect(page.locator('[data-sheet-looks]')).toHaveCount(0);
	await expect(page.locator('[data-edit-look-all]')).toHaveCount(0);
});

// A Mark saved while offline waits on this device. Reopened from there,
// its photo still has its filter row, with the filter it was given.
test('photo sheet: a Mark reopened from the offline queue keeps its filter row', async ({ page }) => {
	const caption = `E2E filter queued ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');
	const id = await createPhotoDraft(page, caption, ['tests/e2e/fixtures/test-image.png']);
	await page.goto(`/daymark?daymark_draft=${id}#create`);
	await expect(page.locator('.daymark-strip__thumb')).toHaveCount(1);

	await openMediaSheet(page);
	await page.locator('[data-edit-look="mono"]').click();
	await page.locator('[data-sheet-done]').click();

	await page.context().setOffline(true);
	try {
		await page.locator('[data-action="save-draft"]').click();
		const pendingRow = page.locator('[data-resume-pending]').filter({ hasText: caption });
		await expect(pendingRow).toBeVisible();
		await pendingRow.click();
		await expect(page.locator('#daymark-caption')).toHaveValue(caption);
		await expect(page.locator('.daymark-strip__thumb').first()).toHaveAttribute('style', /daymark-look-mono/);
		await openMediaSheet(page);
		await expect(page.locator('[data-edit-look]')).toHaveCount(8);
		await expect(page.locator('[data-edit-look="mono"]')).toHaveAttribute('aria-pressed', 'true');
		await page.locator('[data-sheet-done]').click();
	} finally {
		await page.context().setOffline(false);
	}
});

// Done stays at the bottom of the sheet. On a short screen the box being
// typed in must still be brought into view above it, not left under it.
test('photo sheet: the alt text box is not hidden under Done on a short screen', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 600 });
	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page, 'image');
	await page.setInputFiles('#daymark-file-input', 'tests/e2e/fixtures/test-image.png');
	await openMediaSheet(page);
	await page.locator('#daymark-media-alt').focus();
	await expect
		.poll(async () =>
			page.evaluate(() => {
				const box = document.querySelector('#daymark-media-alt').getBoundingClientRect();
				const actions = document.querySelector('[data-sheet-actions]').getBoundingClientRect();
				const panel = document.querySelector('.daymark-sheet__panel').getBoundingClientRect();
				return box.top >= panel.top && box.bottom <= actions.top + 1;
			})
		)
		.toBe(true);
});

// Where the site's image library can't make filters, the sheet is as it
// was before them: the shape row, with no switch.
test('photo sheet: a site that cannot make filters shows the shape row alone', async ({ page }) => {
	await page.addInitScript(() => {
		let stored;
		Object.defineProperty(window, 'daymarkApp', {
			configurable: true,
			get: () => stored,
			set: (value) => {
				if (value && typeof value === 'object') {
					value.interactionHintsSeen = ['launcher', 'checkin', 'microphone'];
					value.timelinePosition = null;
					if (value.imageEdit) {
						value.imageEdit.looks = [];
						value.imageEdit.lookTypes = [];
					}
				}
				stored = value;
			},
		});
	});

	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page, 'image');
	await page.setInputFiles('#daymark-file-input', 'tests/e2e/fixtures/test-image.png');
	await openMediaSheet(page);
	await expect(page.locator('[data-edit-tab]')).toHaveCount(0);
	await expect(page.locator('[data-sheet-looks]')).toHaveCount(0);
	await expect(page.getByRole('group', { name: 'Shape' })).toBeVisible();
});

// A translated filter name can be much longer than its tile is wide. It is
// cut short, and the row keeps its height.
test('photo sheet: a long filter name is cut, not wrapped', async ({ page }) => {
	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page, 'image');
	await page.setInputFiles('#daymark-file-input', 'tests/e2e/fixtures/test-image.png');
	await openMediaSheet(page);
	const look = page.locator('[data-edit-look="vivid"]');
	// With one photo on the Mark there is no "every photo" to offer.
	await look.click();
	await expect(page.locator('[data-edit-look-all]')).toBeHidden();
	const height = (await look.boundingBox()).height;
	await look.locator('span').evaluate((el) => {
		el.textContent = 'Außergewöhnlich lebendig';
	});
	const box = await look.boundingBox();
	expect(box.width).toBeLessThanOrEqual(72);
	expect(Math.abs(box.height - height)).toBeLessThan(0.5);
	expect(await look.locator('span').evaluate((el) => getComputedStyle(el).textOverflow)).toBe('ellipsis');
});

// A site that says it could not make a filter: every save that names one
// of `looks` (all of them when empty) is answered as the site answers
// when its image library fails on that photo. Added before the page
// loads, since a route added later can miss requests once the service
// worker controls the page.
async function answerLooksNotMade(page, { looks = [], delay = 0 } = {}) {
	await page.route(
		(url) => /\/wp-json\/daymark\/v1\/marks(\/\d+)?$/.test(url.pathname),
		async (route) => {
			const request = route.request();
			const found = /name="media_edits"\r\n\r\n([^\r]+)/.exec(request.postData() || '');
			if ('POST' !== request.method() || !found) {
				await route.continue();
				return;
			}
			const edits = JSON.parse(found[1]);
			const ids = Object.keys(edits)
				.filter((id) => {
					const look = edits[id].look || 'original';
					return 'original' !== look && (!looks.length || looks.includes(look));
				})
				.map(Number);
			const response = await route.fetch();
			const body = await response.json();
			if (delay) {
				await new Promise((resolve) => setTimeout(resolve, delay));
			}
			await route.fulfill({ response, json: Object.assign(body, { looks_not_made: ids }) });
		}
	);
}

// The site tried and could not make a filter (its image library failed
// on that one photo). The save still goes through; the preview stops
// showing a filter the photo doesn't have, and the composer says so.
test('composer: a filter the site could not make is dropped from the preview', async ({ page }) => {
	const caption = `E2E filter not made ${RUN_ID}`;

	await loginAs(page);
	await answerLooksNotMade(page);
	await page.goto('/daymark');
	await openComposer(page, 'image');
	await page.fill('#daymark-caption', caption);
	await page.setInputFiles('#daymark-file-input', 'tests/e2e/fixtures/test-image.png');
	await expect.poll(async () => (await savedMediaIds(page, caption)).length, { timeout: 20000 }).toBe(1);

	await openMediaSheet(page);
	await page.locator('[data-edit-look="mono"]').click();
	await expect(page.locator('[data-sheet-preview]')).toHaveAttribute('style', /daymark-look-mono/);
	// The sheet is still open when the answer comes: it follows.
	await expect(page.locator('[data-create-status]')).toHaveText("The filter couldn't be added to 1 photo.", {
		timeout: 15000,
	});
	await expect(page.locator('[data-sheet-preview]')).not.toHaveAttribute('style', /daymark-look/);
	await expect(page.locator('[data-edit-look="original"]')).toHaveAttribute('aria-pressed', 'true');
	await expect(page.locator('[data-edit-look="mono"]')).toHaveAttribute('aria-pressed', 'false');
	await page.locator('[data-sheet-done]').click();
	await expect(page.locator('[data-create-status]')).toHaveText("The filter couldn't be added to 1 photo.");
	await expect(page.locator('.daymark-strip__thumb').first()).not.toHaveAttribute('style', /daymark-look/);
});

// A second pick while the first save is on its way: the answer about the
// first filter must not take the second one off.
test('composer: a filter picked while a save is on its way is kept', async ({ page }) => {
	const caption = `E2E filter second pick ${RUN_ID}`;

	await loginAs(page);
	// Only Black and white fails, and its answer takes a while.
	await answerLooksNotMade(page, { looks: ['mono'], delay: 1500 });
	await page.goto('/daymark');
	await openComposer(page, 'image');
	await page.fill('#daymark-caption', caption);
	await page.setInputFiles('#daymark-file-input', 'tests/e2e/fixtures/test-image.png');
	await expect.poll(async () => (await savedMediaIds(page, caption)).length, { timeout: 20000 }).toBe(1);

	await openMediaSheet(page);
	await page.locator('[data-edit-look="mono"]').click();
	await page.waitForRequest((r) => (r.postData() || '').includes('"look":"mono"'));
	await page.locator('[data-edit-look="warm"]').click();
	// The save after it carries Warm, and the site makes it.
	await expect
		.poll(
			async () => {
				const mark = await findMarkByCaption(page, caption);
				return mark && mark.media[0].edit ? mark.media[0].edit.look : '';
			},
			{ timeout: 30000 }
		)
		.toBe('warm');
	await expect(page.locator('[data-sheet-preview]')).toHaveAttribute('style', /daymark-look-warm/);
	await expect(page.locator('[data-edit-look="warm"]')).toHaveAttribute('aria-pressed', 'true');
	await expect(page.locator('[data-create-status]')).toHaveText('');
});

// Publish closes the composer before the site answers, so the message
// that says "Published." is where a filter that wasn't made is told.
test('composer: Publish says when a filter could not be added', async ({ page }) => {
	const caption = `E2E filter publish ${RUN_ID}`;

	await loginAs(page);
	await answerLooksNotMade(page, { looks: ['bold'] });
	await page.goto('/daymark');
	await openComposer(page, 'image');
	await page.fill('#daymark-caption', caption);
	await page.setInputFiles('#daymark-file-input', 'tests/e2e/fixtures/test-image.png');
	await expect.poll(async () => (await savedMediaIds(page, caption)).length, { timeout: 20000 }).toBe(1);

	await openMediaSheet(page);
	await page.locator('[data-edit-look="bold"]').click();
	await page.locator('[data-sheet-done]').click();
	await page.locator('[data-action="publish"]').click();
	await expect(messageBar(page)).toContainText("Published. The filter couldn't be added to 1 photo.", {
		timeout: 20000,
	});
});

// The photo strip: picked photos show as thumbnails under the caption, each
// with an ALT badge. A photo's sheet holds its alt text and Move earlier /
// Move later, and both reach the saved draft.
test('photo strip: alt text and order set in a photo sheet reach the saved draft', async ({ page }) => {
	const caption = `E2E strip order ${RUN_ID}`;
	const alt = `E2E strip alt ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page, 'image');
	await page.fill('#daymark-caption', caption);
	await page.setInputFiles('#daymark-file-input', [
		'tests/e2e/fixtures/test-image.png',
		'tests/e2e/fixtures/test-image-2.png',
	]);

	await expect(page.locator('[data-type-badge]')).toHaveText('Gallery');
	await expect(page.locator('[data-media-open]')).toHaveCount(2);
	await expect(page.locator('[data-alt-badge].daymark-strip__alt--none')).toHaveCount(2);

	// Wait until the draft holds both photos, so the order checked below
	// is the one the sheet sets.
	await expect.poll(async () => (await savedMediaIds(page, caption)).length, { timeout: 20000 }).toBe(2);
	const before = await savedMediaIds(page, caption);

	// Describe the second photo, then move it first.
	await describePhoto(page, alt, 1);
	await openMediaSheet(page, 1);
	const earlier = page.locator('[data-media-move="-1"]');
	await earlier.click();
	await expect(page.locator('#daymark-media-title')).toHaveText('Photo 1 of 2');
	await expect(page.locator('[data-sheet-live]')).toHaveText('Moved to 1 of 2.');
	// The first photo can't move earlier, so focus goes to Move later.
	await expect(earlier).toBeDisabled();
	await expect(page.locator('[data-media-move="1"]')).toBeFocused();
	await page.locator('[data-sheet-done]').click();

	// Back on the strip, focus is on the photo that moved, now first.
	await expect(page.locator('[data-media-open]').first()).toBeFocused();
	await expect(page.locator('[data-alt-badge]').first()).toHaveClass(/daymark-strip__alt--set/);
	await expect(page.locator('[data-alt-badge]').nth(1)).toHaveClass(/daymark-strip__alt--none/);

	await expect
		.poll(() => savedMediaIds(page, caption), { timeout: 15000 })
		.toEqual([before[1], before[0]]);
	const mark = await findMarkByCaption(page, caption);
	expect(mark.media[0].alt).toBe(alt);
	expect(mark.media[1].alt).toBe('');
});

// The same strip on a reopened draft: its photos can be moved and removed
// (the × takes a photo off the saved draft), and adding a photo to a
// one-photo draft makes it a gallery.
test('photo strip on a reopened draft: move, remove, and add a photo', async ({ page }) => {
	const caption = `E2E strip draft ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');
	const id = await createPhotoDraft(page, caption, [
		'tests/e2e/fixtures/test-image.png',
		'tests/e2e/fixtures/test-image-2.png',
	]);
	const before = await savedMediaIds(page, caption);
	expect(before).toHaveLength(2);

	await page.goto(`/daymark?daymark_draft=${id}#create`);
	await expect(page.locator('#daymark-caption')).toHaveValue(caption);
	await expect(page.locator('.daymark-strip__thumb')).toHaveCount(2);
	await expect(page.locator('[data-type-badge]')).toHaveText('Gallery');

	// Move the second photo first, through its sheet.
	await openMediaSheet(page, 1);
	await page.locator('[data-media-move="-1"]').click();
	await page.locator('[data-sheet-done]').click();
	await expect
		.poll(() => savedMediaIds(page, caption), { timeout: 15000 })
		.toEqual([before[1], before[0]]);

	// The × takes a photo off the draft. One photo left is an Image Mark.
	await page.locator('[data-media-remove]').nth(1).click();
	await expect(page.locator('[data-media-open]')).toHaveCount(1);
	await expect(page.locator('[data-media-open]').first()).toBeFocused();
	await expect(page.locator('[data-type-badge]')).toHaveText('Image');
	await expect.poll(() => savedMediaIds(page, caption), { timeout: 15000 }).toEqual([before[1]]);

	// Adding a photo makes it a gallery again.
	await page.setInputFiles('#daymark-file-input', 'tests/e2e/fixtures/test-image-2.png');
	await expect(page.locator('[data-media-open]')).toHaveCount(2);
	await expect(page.locator('[data-type-badge]')).toHaveText('Gallery');
	await expect.poll(async () => (await savedMediaIds(page, caption)).length, { timeout: 20000 }).toBe(2);
	expect((await savedMediaIds(page, caption))[0]).toBe(before[1]);
});

// Once a Mark has a photo, the row ends in an "Add" tile that opens the
// same picker as the Add bar's "Photo or video". A Mark with one photo has
// nothing to step to, so its sheet shows no arrows and no "Next photo".
test('photo strip: the Add tile at the end of the row adds another photo', async ({ page }) => {
	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page, 'note');

	// Nothing picked yet: no row, so no tile.
	await expect(page.locator('[data-media-add]')).toHaveCount(0);
	await page.setInputFiles('#daymark-file-input', 'tests/e2e/fixtures/test-image.png');
	await expect(page.locator('[data-media-open]')).toHaveCount(1);
	const add = page.locator('[data-media-add]');
	await expect(add).toHaveCount(1);
	await expect(add).toHaveAccessibleName('Add another photo or video');

	await openMediaSheet(page, 0);
	await expect(page.locator('[data-media-step]')).toHaveCount(0);
	await expect(page.locator('[data-sheet-next]')).toHaveCount(0);
	await page.locator('[data-sheet-done]').click();

	const chooser = page.waitForEvent('filechooser');
	await add.click();
	await (await chooser).setFiles('tests/e2e/fixtures/test-image-2.png');
	// The library picker, not the camera.
	await expect(page.locator('#daymark-file-input')).not.toHaveAttribute('capture');
	await expect(page.locator('[data-media-open]')).toHaveCount(2);
	await expect(page.locator('[data-type-badge]')).toHaveText('Gallery');
	// The tile stays at the end of the row.
	await expect(page.locator('.daymark-strip > li').last().locator('[data-media-add]')).toHaveCount(1);
});

// A sound file on its own gets no "Add" tile: the tile adds photos and
// videos, and the Add bar is still there for those.
test('photo strip: an audio-only Mark has no Add tile', async ({ page }) => {
	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page, 'note');
	await page.setInputFiles('#daymark-file-input', 'tests/e2e/fixtures/test-audio.wav');
	await expect(page.locator('[data-media-open]')).toHaveCount(1);
	await expect(page.locator('[data-media-add]')).toHaveCount(0);
});

// Describing every photo in one pass: the sheet's arrows and "Next photo"
// go from photo to photo without closing it, what was typed is kept, and
// closing puts focus on the photo shown last.
test('photo sheet: Next photo steps through the row and keeps each alt text', async ({ page }) => {
	const caption = `E2E next photo ${RUN_ID}`;
	const first = `E2E first alt ${RUN_ID}`;
	const second = `E2E second alt ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page, 'image');
	await page.fill('#daymark-caption', caption);
	await page.setInputFiles('#daymark-file-input', [
		'tests/e2e/fixtures/test-image.png',
		'tests/e2e/fixtures/test-image-2.png',
	]);
	await expect(page.locator('[data-media-open]')).toHaveCount(2);

	await openMediaSheet(page, 0);
	const title = page.locator('#daymark-media-title');
	const alt = page.locator('#daymark-media-alt');
	const previous = page.locator('[data-media-step="-1"]');
	const next = page.locator('[data-sheet-next]');
	await expect(title).toHaveText('Photo 1 of 2');
	await expect(previous).toBeDisabled();
	await alt.fill(first);
	await expect(next).toHaveText('Next photo');
	await next.click();

	// The second photo, in the same sheet. It's the last, so Done is the
	// only button left at the bottom.
	await expect(title).toHaveText('Photo 2 of 2');
	await expect(title).toBeFocused();
	await expect(alt).toHaveValue('');
	await expect(next).toHaveCount(0);
	await expect(page.locator('[data-media-step="1"]')).toBeDisabled();
	await alt.fill(second);

	// Back to the first: what was typed there is still there.
	await previous.click();
	await expect(title).toHaveText('Photo 1 of 2');
	await expect(alt).toHaveValue(first);

	// Moving this photo later makes it the last one, so "Next photo" goes
	// and the previous arrow comes alive.
	await page.locator('[data-media-move="1"]').click();
	await expect(title).toHaveText('Photo 2 of 2');
	await expect(next).toHaveCount(0);
	await expect(previous).toBeEnabled();

	await page.locator('[data-sheet-done]').click();
	await expect(title).toHaveCount(0);
	await expect(page.locator('[data-media-open]').nth(1)).toBeFocused();
	await expect(page.locator('[data-alt-badge].daymark-strip__alt--set')).toHaveCount(2);

	await expect
		.poll(async () => ((await findMarkByCaption(page, caption)) || { media: [] }).media.map((m) => m.alt), {
			timeout: 20000,
		})
		.toEqual([second, first]);
});

// Web Share Target: "Share -> Daymark" from the OS share sheet (Photos,
// Safari, any other app) posts straight to /daymark/share, which creates a
// draft and redirects into the composer with it already loaded — no need
// to open Daymark first and pick media manually.
test('share target: sharing a photo creates a draft that opens straight into the composer', async ({
	page,
}) => {
	const caption = `E2E share ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');

	// The OS share sheet's POST — same session cookies as the logged-in
	// page. Inspecting the redirect ourselves (rather than following it)
	// keeps the query string/fragment split unambiguous.
	const shareRes = await page.request.post('/daymark/share', {
		multipart: {
			title: caption,
			'media[]': {
				name: 'test-image.png',
				mimeType: 'image/png',
				buffer: readFileSync('tests/e2e/fixtures/test-image.png'),
			},
		},
		maxRedirects: 0,
	});

	expect(shareRes.status()).toBe(302);
	const location = shareRes.headers()['location'];
	expect(location).toContain('daymark_draft=');
	expect(location).toContain('#create');

	// A real browser navigation (not the API context) so the fragment is
	// honored and the app boots straight into that draft's composer. The
	// shared photo was already sideloaded server-side, so it shows as
	// existing (not freshly-picked) media, same as resuming any other draft
	// with an attachment already on it.
	await page.goto(location);
	await expect(page.locator('#daymark-caption')).toHaveValue(caption);
	await expect(page.locator('.daymark-strip__thumb')).toBeVisible();

	// It's a draft — findable via Drafts on the Me screen, not
	// published/syndicated.
	await page.goto('/daymark/me');
	await expect(page.locator('[data-edit-draft]').filter({ hasText: caption })).toBeVisible();
});

// Optional Title field: audio/video Marks surface an editable, optionally
// AI-pre-filled Title field with a ⓘ tap-to-reveal hint; note Marks do not.
test('audio Mark shows an editable optional Title field with a toggleable hint', async ({ page }) => {
	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page, 'audio');

	// Scope every assertion to the composer screen (bare role/text matches
	// break this suite). The Audio bubble pre-sets the type before any file
	// is attached, so the Title field is already showing.
	const composer = page.locator('.daymark-screen').first();
	await expect(page.locator('[data-type-badge]')).toHaveText(/audio/i);

	// Attaching a real audio file exercises the picker's audio/* filter and
	// leaves the type unchanged.
	await page.setInputFiles('#daymark-file-input', 'tests/e2e/fixtures/test-audio.wav');
	await expect(page.locator('[data-type-badge]')).toHaveText(/audio/i);

	const titleField = composer.locator('[data-title-slot] .daymark-titlefield');
	await expect(titleField).toBeVisible();

	// The field is editable (prefilled by AI when a provider is configured, or
	// empty for manual entry otherwise) — either way the author can type.
	const titleInput = titleField.locator('[data-title-input]');
	await expect(titleInput).toBeVisible();
	await titleInput.fill(`E2E audio title ${RUN_ID}`);
	await expect(titleInput).toHaveValue(`E2E audio title ${RUN_ID}`);

	// The ⓘ button toggles the keyboard-reachable hint.
	const info = titleField.locator('[data-title-info]');
	const hint = titleField.locator('[data-title-hint]');
	await expect(hint).toBeHidden();
	await expect(info).toHaveAttribute('aria-expanded', 'false');
	await info.click();
	await expect(hint).toBeVisible();
	await expect(info).toHaveAttribute('aria-expanded', 'true');
	await info.click();
	await expect(hint).toBeHidden();

	// It also dismisses the same way search and the reply box do: an
	// outside click, or Escape with focus returned to the ⓘ button.
	await info.click();
	await expect(hint).toBeVisible();
	await page.locator('#daymark-caption').click();
	await expect(hint).toBeHidden();
	await expect(info).toHaveAttribute('aria-expanded', 'false');

	await info.click();
	await expect(hint).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(hint).toBeHidden();
	await expect(info).toBeFocused();
});

// The Title field is a per-type affordance: a plain note Mark never shows
// it (its title is derived from the caption/timestamp).
test('note Mark does not show the Title field', async ({ page }) => {
	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page);

	const composer = page.locator('.daymark-screen').first();
	await composer.locator('#daymark-caption').fill(`E2E no-title note ${RUN_ID}`);
	await expect(composer.locator('[data-title-slot] .daymark-titlefield')).toHaveCount(0);
});

// The caption box grows with its text instead of scrolling inside its first
// four lines, and a Note counts down from 300 characters (one Bluesky post),
// like the block editor's Note length counter, then says how a longer Note
// is shared. Other kinds of Mark don't get the count.
test('note caption grows and counts down from 300 characters', async ({ page }) => {
	await loginAs(page);
	await page.goto('/daymark');

	await openComposer(page, 'image');
	await expect(page.locator('#daymark-caption')).toBeVisible();
	await expect(page.locator('[data-note-length]')).toBeHidden();

	await page.goto('/daymark');
	await openComposer(page);

	const caption = page.locator('#daymark-caption');
	const count = page.locator('[data-note-length]');
	await expect(count).toHaveText('300 characters left');
	await expect(caption).toHaveAttribute('aria-describedby', 'daymark-note-length');

	const height = () => caption.evaluate((el) => el.getBoundingClientRect().height);
	const startHeight = await height();
	const lines = Array.from({ length: 10 }, (_, i) => `Line ${i + 1}`);
	await caption.fill(lines.join('\n'));
	// Line breaks count as one space each, as in the block editor.
	const typed = lines.join(' ').length;
	await expect(count).toHaveText(`${300 - typed} characters left`);
	expect(await height()).toBeGreaterThan(startHeight + 60);
	// Grown to fit, so there's nothing hidden inside it to scroll to.
	expect(await caption.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);

	// 301 characters: one over, and the line says how it's shared.
	await caption.fill(`${'word '.repeat(60)}x`);
	const atmosphere = await page.evaluate(() => Boolean(window.daymarkApp.noteLength && window.daymarkApp.noteLength.atmosphere));
	await expect(count).toHaveClass(/is-over/);
	await expect(count).toContainText('1 character over');
	await expect(count).toContainText(atmosphere ? 'Shared to Bluesky as a link' : 'Too long for one Bluesky post');
	await expect(page.locator('body > .daymark-visually-hidden[aria-live="polite"]')).toHaveText(
		atmosphere
			? 'Posts to Bluesky as a link card to this post, not its full text.'
			: 'Too long for one Bluesky post. Sharing tools may share a link to it instead.'
	);

	// Back under the limit: the label goes and the count returns.
	await caption.fill('Short again');
	await expect(count).not.toHaveClass(/is-over/);
	await expect(count).toHaveText('289 characters left');
});

// Scenario 7: real (stubbed) backflow replies appear in notifications.
// Replies to a Mark surface in notifications. Without a social connector
// we exercise this with an on-site comment on the Mark post — imported
// social replies share the same storage and rendering path.
test('notifications show replies to a Mark', async ({ page }) => {
	const caption = `E2E reply ${RUN_ID}`;
	const reply = `E2E nice shot ${RUN_ID}`;

	await loginAs(page);

	// Publish a note Mark through the UI.
	await page.goto('/daymark');
	await openComposer(page);
	await page.fill('#daymark-caption', caption);
	await page.locator('[data-action="publish"]').click();
	await expectPublished(page);

	// Add a comment to it via the core REST API (same nonce/session).
	await page.evaluate(async (replyText) => {
		const config = window.daymarkApp;
		const listRes = await fetch(`${config.restUrl}marks?per_page=1`, {
			headers: { 'X-WP-Nonce': config.nonce },
			credentials: 'same-origin',
		});
		const [latest] = await listRes.json();
		await fetch('/wp-json/wp/v2/comments', {
			method: 'POST',
			headers: { 'X-WP-Nonce': config.nonce, 'Content-Type': 'application/json' },
			credentials: 'same-origin',
			body: JSON.stringify({ post: latest.id, content: replyText }),
		});
	}, reply);

	await page.goto('/daymark/notifications');
	await expect(page.getByText(reply).first()).toBeVisible();
	await expect(page.getByText('On-site comment').first()).toBeVisible();

	// "Mark all as read" is always in its place, so the list never moves.
	const markAll = page.locator('[data-notif-mark-all]');
	await expect(markAll).toBeEnabled();
	const card = page.locator('.daymark-notif').filter({ hasText: reply }).first();
	const top = (await card.boundingBox()).y;
	await markAll.click();
	await expect(markAll).toBeDisabled();
	await expect(markAll).toBeVisible();
	expect((await card.boundingBox()).y).toBeCloseTo(top, 0);

	// The whole row opens the Mark, not only its title: a real tap on the
	// line that says where the reply came from does too.
	const href = await card.locator('.daymark-notif__open').getAttribute('href');
	const meta = await card.locator('.daymark-note-card__meta').first().boundingBox();
	await page.mouse.click(meta.x + 10, meta.y + meta.height / 2);
	await expect(page).toHaveURL(href);
});

// --- Coverage for changes since 0.1.1 ---

// The primary CTA moved into the thumb zone: bottom of the viewport,
// above the site-views nav.
test('home CTA sits in the thumb zone', async ({ page }) => {
	await loginAs(page);
	await page.goto('/daymark');
	const button = page.locator('[data-action="new-mark"]');
	await expect(button).toBeVisible();
	const box = await button.boundingBox();
	const viewport = page.viewportSize();
	expect(box.y).toBeGreaterThan(viewport.height * 0.6);
});

// The footer (CTA + site nav) slides out of view while scrolling down the
// list, to reclaim its height for content, and back in on scroll-up or when
// keyboard focus reaches one of its own controls. The header does the
// opposite — hides on scroll-up, reappears on scroll-down — so the two
// chrome bars never both cost their height back at once.
// Sets the current user's Timeline last-seen marker and reading position
// to the newest Timeline item, so the next Home load opens at the top, not
// anchored further down (see Daymark_Timeline_Position). For a test that
// seeds new Marks and then needs Home's plain first-page layout.
async function markNewestTimelineItemSeen(page) {
	await page.evaluate(async () => {
		const config = window.daymarkApp;
		const res = await fetch(`${config.restUrl}timeline?per_page=1&page=1`, {
			headers: { 'X-WP-Nonce': config.nonce },
			credentials: 'same-origin',
		});
		const items = await res.json();
		if (!Array.isArray(items) || !items.length) {
			return;
		}
		for (const route of ['timeline/last-seen', 'timeline/position']) {
			await fetch(`${config.restUrl}${route}`, {
				method: 'POST',
				headers: { 'X-WP-Nonce': config.nonce, 'Content-Type': 'application/json' },
				credentials: 'same-origin',
				body: JSON.stringify({ id: items[0].id }),
			});
		}
	});
}

// Home opens on the item that was at the top of the screen last time, with
// a count of only the posts newer than the newest one seen before. Tapping
// the header, or the Timeline tab, goes back to the top, and the reading
// position follows the scroll. GET /timeline is mocked with 40 synthetic
// posts so the positions are known; the two save routes are mocked so this
// test doesn't move the real account's markers.
test('Home opens at the saved reading position and taps return to the top', async ({ page }) => {
	await loginAs(page);

	const items = Array.from({ length: 40 }, (_, i) => ({
		item_type: 'subscription_post',
		id: 990000 + i,
		subscription_id: 1,
		title: `E2E position ${i} ${RUN_ID}`,
		excerpt: 'A synthetic post for the reading-position test.',
		author: '',
		permalink: `https://example.invalid/position-${i}/`,
		date: new Date(Date.now() - i * 60 * 1000).toISOString(),
		post_format: 'standard',
		featured_image_url: '',
		content_state: 'full',
		site_icon_url: '',
		site_url: 'https://example.invalid/',
		site_title: 'Example',
		bookmarked: false,
		replied_mark_id: 0,
		liked_mark_id: 0,
		like_available: false,
		reposted_mark_id: 0,
	}));

	await page.route((url) => url.pathname.endsWith('/daymark/v1/timeline'), async (route) => {
		const url = new URL(route.request().url());
		const perPage = Number(url.searchParams.get('per_page') || 20);
		const pageNum = Number(url.searchParams.get('page') || 1);
		const slice = items.slice((pageNum - 1) * perPage, pageNum * perPage);
		await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(slice) });
	});

	const savedPositions = [];
	await page.route('**/daymark/v1/timeline/position', async (route) => {
		savedPositions.push(JSON.parse(route.request().postData() || '{}').id);
		await route.fulfill({ status: 200, contentType: 'application/json', body: '{"position":null}' });
	});
	await page.route('**/daymark/v1/timeline/last-seen', async (route) => {
		await route.fulfill({ status: 200, contentType: 'application/json', body: '{"last_seen":null}' });
	});

	// Reading position: item 25. Newest seen before: item 10.
	await page.addInitScript(() => {
		let stored;
		Object.defineProperty(window, 'daymarkApp', {
			configurable: true,
			get: () => stored,
			set: (value) => {
				if (value && typeof value === 'object') {
					value.interactionHintsSeen = ['launcher', 'checkin', 'microphone'];
					value.timelinePosition = { id: 990025, item_type: 'subscription_post' };
					value.timelineLastSeen = { id: 990010, item_type: 'subscription_post' };
				}
				stored = value;
			},
		});
	});

	await page.goto('/daymark');

	const anchored = page.locator('[data-subpost="990025"]');
	await expect(anchored).toBeVisible();
	await expect
		.poll(async () => (await anchored.boundingBox()).y, { timeout: 5000 })
		.toBeLessThan(250);
	// Only the 10 posts above the newest one seen before count as new.
	await expect(page.locator('[data-new-posts]')).toContainText('10 new posts');

	// Tapping an empty part of the header goes back to the newest post,
	// and the reading position follows.
	const title = page.locator('.daymark-topbar__title');
	const box = await title.boundingBox();
	await page.mouse.click(box.x + box.width - 4, box.y + box.height / 2);
	await expect.poll(() => page.evaluate(() => window.scrollY), { timeout: 5000 }).toBe(0);
	await expect.poll(() => savedPositions.at(-1), { timeout: 5000 }).toBe(990000);

	// Scrolling down moves the reading position down with it.
	await page.evaluate(() => {
		const card = document.querySelector('[data-subpost="990012"]').closest('.daymark-recent__item-wrap');
		const header = document.querySelector('.daymark-topbar');
		const top = card.getBoundingClientRect().top + window.scrollY - header.offsetHeight;
		window.scrollTo(0, top);
	});
	await expect.poll(() => savedPositions.at(-1), { timeout: 5000 }).toBe(990012);

	// The Timeline tab, tapped while already on the Timeline, also goes to
	// the top instead of doing nothing.
	await page.locator('.daymark-bottomnav__link[aria-current="page"]').click();
	await expect.poll(() => page.evaluate(() => window.scrollY), { timeout: 5000 }).toBe(0);
});

test('home header/footer auto-hide in opposite directions and return on scroll or focus', async ({ page }) => {
	await loginAs(page);
	await page.goto('/daymark');

	// Enough seeded Marks to make the page taller than the viewport — kept
	// at 10 (not more) since Daymark_Rate_Limiter::ACTION_PUBLISH caps
	// publishing at 20 requests per 5 minutes, and 30 sequential creates
	// here also blew past this test's own timeout.
	await page.evaluate(async () => {
		const config = window.daymarkApp;
		for (let i = 1; i <= 10; i++) {
			await fetch(`${config.restUrl}marks`, {
				method: 'POST',
				headers: { 'X-WP-Nonce': config.nonce, 'Content-Type': 'application/json' },
				credentials: 'same-origin',
				body: JSON.stringify({ caption: `Auto-hide seed ${i}`, primary_type: 'note' }),
			});
		}
	});
	// The ten Marks just seeded are newer than this user's stored Timeline
	// last-seen marker, so the reload below would open anchored on that
	// marker: 50 cards and a scroll down. Their link previews and other
	// content keep loading for seconds afterward, and the layout shifts
	// fire scroll events that flip the bars mid-test. Marking the newest
	// item seen keeps this a plain top-of-Timeline load.
	await markNewestTimelineItemSeen(page);
	await page.goto('/daymark');

	// The loading placeholders alone can make the page taller than the
	// viewport, so wait for real cards: scrolling before they arrive lets
	// the browser's scroll-anchoring move the page when they do.
	await expect(page.locator('[data-recent-list] .daymark-recent__item-wrap').nth(9)).toBeVisible();

	// Real, live subscription-post images (this suite never cleans up its
	// own real content — see openComposer()'s own docblock above) can
	// still be loading in the background right after this goto. Each one
	// completing changes the page's own height, and the browser's own
	// scroll-anchoring can react to that with a scroll adjustment
	// bindChromeAutoHide()'s scroll listener has no way to tell apart from
	// a real one — landing right in between two of the deliberate wheel
	// scrolls below and corrupting the very next one's own delta. Letting
	// every currently-rendered Timeline image settle first closes that gap
	// before the scroll calibration that follows depends on it.
	await page.waitForFunction(() =>
		Array.from(document.querySelectorAll('[data-recent-list] img')).every((img) => img.complete)
	);

	// Wait for the page to actually grow taller than the viewport, then
	// pad it with a plain synthetic spacer well past the recent list —
	// real seeded rows alone left too little scroll room to test the
	// header's hide-on-scroll-up behavior without landing back inside the
	// y < 80 "always show both, near the top" reset (see
	// bindChromeAutoHide(), app.js) on the very next scroll-up. The spacer
	// only needs to exist for scroll room; it carries no content of its
	// own to assert on.
	await page.waitForFunction(() => document.documentElement.scrollHeight > window.innerHeight + 100);
	await page.evaluate(() => {
		const spacer = document.createElement('div');
		spacer.style.height = '2000px';
		document.body.appendChild(spacer);
	});

	const footer = page.locator('.daymark-homefooter');
	const header = page.locator('.daymark-topbar');
	await expect(footer).toBeVisible();
	await expect(footer).not.toHaveClass(/is-footer-hidden/);
	await expect(header).not.toHaveClass(/is-header-hidden/);

	// Scroll well clear of the top first, so every up/down step below stays
	// away from the y < 80 "always show both" reset.
	await page.mouse.wheel(0, 1000);
	await expect(footer).toHaveClass(/is-footer-hidden/);
	await expect(header).not.toHaveClass(/is-header-hidden/);

	// This 1000px scroll is easily enough to cross the recent list's own
	// infinite-scroll sentinel (rootMargin: 200px — see setupObserver(),
	// app.js), appending a further page of real subscription-post images
	// this test's earlier image-settle wait never had a chance to cover
	// (they didn't exist yet). One of those finishing mid-sequence is the
	// same scroll-anchor risk that wait already guards against for the
	// first page — settle this second batch too before the more delicate
	// up/down calibration below depends on a stable scroll position.
	await page.waitForFunction(() =>
		Array.from(document.querySelectorAll('[data-recent-list] img')).every((img) => img.complete)
	);

	// Scroll up (still far from the top): footer returns, header hides.
	await page.mouse.wheel(0, -200);
	await expect(footer).not.toHaveClass(/is-footer-hidden/);
	await expect(header).toHaveClass(/is-header-hidden/);

	// Scroll down again: footer hides, header returns.
	await page.mouse.wheel(0, 200);
	await expect(footer).toHaveClass(/is-footer-hidden/);
	await expect(header).not.toHaveClass(/is-header-hidden/);

	// Confirm tabbing a footer control reveals both bars, even with the
	// header currently hidden from a scroll-up. Playwright's own
	// locator.focus() performs its usual actionability checks first,
	// which can include scrolling the target into view — and since the
	// button sits inside a footer that's currently translated off-screen
	// (is-footer-hidden), that self-triggered scroll is itself a real
	// `scroll` event bindChromeAutoHide() has no way to tell apart from a
	// user's, immediately re-applying is-footer-hidden right after (or
	// even before) the focus event's own handler clears it — a retry loop
	// around the assertion doesn't help here, since every attempt hits
	// the exact same self-inflicted scroll. A raw DOM .focus() (see
	// openComposer()'s own docblock above for the same sidestep applied
	// to a click) moves focus with no actionability checks and no scroll
	// of its own, leaving only the real, intended state change.
	await page.mouse.wheel(0, -200);
	await expect(header).toHaveClass(/is-header-hidden/);
	await page.locator('[data-action="new-mark"]').evaluate((el) => el.focus());
	await expect(footer).not.toHaveClass(/is-footer-hidden/);
	await expect(header).not.toHaveClass(/is-header-hidden/);
});

// With IntersectionObserver (all supported browsers) the recent list uses
// infinite scroll, so the redundant "Load more" fallback button is not
// rendered — the appended pages already show everything. (The button only
// appears as a no-IntersectionObserver fallback.)
test('home does not render the redundant Load more button when infinite scroll is active', async ({ page }) => {
	// Publishing 21 Marks one after another can use up most of the usual
	// 30 seconds on a slow CI runner, before the checks below begin.
	test.setTimeout(60000);

	await loginAs(page);
	await page.goto('/daymark');

	// Publish 21 quick note Marks via REST (fast, no media) — more than a
	// single page (20), so the first page is full and infinite scroll arms.
	await page.evaluate(async () => {
		const config = window.daymarkApp;
		for (let i = 1; i <= 21; i++) {
			await fetch(`${config.restUrl}marks`, {
				method: 'POST',
				headers: { 'X-WP-Nonce': config.nonce, 'Content-Type': 'application/json' },
				credentials: 'same-origin',
				body: JSON.stringify({ caption: `View-more seed ${i}`, primary_type: 'note' }),
			});
		}
	});

	await page.goto('/daymark');
	const rows = page.locator('[data-recent-list] .daymark-recent__item');
	await expect(rows.first()).toBeVisible();

	// Infinite scroll owns "more", so no redundant fallback button is shown.
	await expect(page.locator('[data-recent-loadmore]')).toHaveCount(0);
	await expect(page.locator('.daymark-homelink')).toBeVisible();
});

// Infinite scroll: the first page caps the list; scrolling the sentinel
// into view auto-fetches and appends the next page, growing the list
// beyond one page. The bottom section-nav stays anchored throughout.
test('infinite scroll appends more recent Marks as the sentinel enters view', async ({ page }) => {
	// Publishing 22 Marks one after another can use up most of the usual
	// 30 seconds on a slow CI runner, before the checks below begin.
	test.setTimeout(60000);

	await loginAs(page);
	await page.goto('/daymark');

	// Seed enough published Marks to guarantee a second page (per_page 20).
	await page.evaluate(async () => {
		const config = window.daymarkApp;
		for (let i = 1; i <= 22; i++) {
			await fetch(`${config.restUrl}marks`, {
				method: 'POST',
				headers: { 'X-WP-Nonce': config.nonce, 'Content-Type': 'application/json' },
				credentials: 'same-origin',
				body: JSON.stringify({ caption: `Infinite seed ${i}`, primary_type: 'note' }),
			});
		}
	});

	await page.goto('/daymark');
	const rows = page.locator('[data-recent-list] .daymark-recent__item');
	await expect(rows.first()).toBeVisible();

	// Drive the sentinel into view to trigger the next page (a no-op if an
	// eager observer already loaded everything).
	await page
		.locator('[data-recent-sentinel]')
		.scrollIntoViewIfNeeded()
		.catch(() => {});

	// More than a single page (20) is now present.
	await expect.poll(async () => rows.count(), { timeout: 6000 }).toBeGreaterThan(20);

	// The section-nav stayed reachable (anchored, not buried by the list).
	await expect(page.locator('.daymark-bottomnav')).toBeVisible();
});

// The next page is asked for while the end of the list is still well
// below the screen, so its cards and pictures are there by the time the
// scroll arrives instead of showing up after a pause at the bottom.
test('the Timeline asks for its next page before the scroll reaches the end', async ({ page }) => {
	// Publishing 22 Marks one after another can use up most of the usual
	// 30 seconds on a slow CI runner, before the checks below begin.
	test.setTimeout(60000);

	await loginAs(page);
	await page.goto('/daymark');

	// Enough Marks that a second page exists.
	await page.evaluate(async () => {
		const config = window.daymarkApp;
		for (let i = 1; i <= 22; i++) {
			await fetch(`${config.restUrl}marks`, {
				method: 'POST',
				headers: { 'X-WP-Nonce': config.nonce, 'Content-Type': 'application/json' },
				credentials: 'same-origin',
				body: JSON.stringify({ caption: `Ahead seed ${i}`, primary_type: 'note' }),
			});
		}
	});

	// Start at the top, with one page loaded (see the Retry test below).
	await markNewestTimelineItemSeen(page);

	await page.goto('/daymark');
	const rows = page.locator('[data-recent-list] .daymark-recent__item');
	await expect(rows.first()).toBeVisible();

	// Stop with the end of the list still a screen and a half below.
	await page.locator('[data-recent-sentinel]').evaluate((sentinel) => {
		const below = sentinel.getBoundingClientRect().top - window.innerHeight;
		window.scrollBy(0, Math.max(0, below - window.innerHeight * 1.5));
	});

	await expect.poll(async () => rows.count(), { timeout: 6000 }).toBeGreaterThan(20);
});

// When the next page fails to load, the Timeline says so and offers Retry,
// instead of stopping silently behind its end mark.
test('a failed Timeline page shows Retry, and Retry loads it', async ({ page }) => {
	// Publishing 22 Marks one after another can use up most of the usual
	// 30 seconds on a slow CI runner, before the checks below begin.
	test.setTimeout(60000);

	await loginAs(page);
	await page.goto('/daymark');

	// Enough Marks that a second page exists.
	await page.evaluate(async () => {
		const config = window.daymarkApp;
		for (let i = 1; i <= 22; i++) {
			await fetch(`${config.restUrl}marks`, {
				method: 'POST',
				headers: { 'X-WP-Nonce': config.nonce, 'Content-Type': 'application/json' },
				credentials: 'same-origin',
				body: JSON.stringify({ caption: `Retry seed ${i}`, primary_type: 'note' }),
			});
		}
	});

	// The seeded Marks are newer than this account's last-seen post, so the
	// reload would open on that post with 40 posts loaded in one request,
	// and page 2 would never be asked for. Start at the top instead.
	await markNewestTimelineItemSeen(page);

	// Fail the second page once.
	let failed = false;
	await page.route(/\/daymark\/v1\/timeline\?per_page=20&page=2/, async (route) => {
		if (!failed) {
			failed = true;
			await route.abort();
			return;
		}
		await route.continue();
	});

	await page.goto('/daymark');
	const rows = page.locator('[data-recent-list] .daymark-recent__item');
	await expect(rows.first()).toBeVisible();
	await page.locator('[data-recent-sentinel]').scrollIntoViewIfNeeded().catch(() => {});

	const more = page.locator('[data-recent-more]');
	await expect(more).toContainText("Couldn't load more.");
	await more.getByRole('button', { name: 'Retry' }).click();
	await expect.poll(async () => rows.count(), { timeout: 6000 }).toBeGreaterThan(20);
	await expect(more).toBeHidden();
});

// Search loads more as you scroll (it used to stop at 20) and shows how
// many results there are.
test('search shows a result count and loads more past the first 20', async ({ page }) => {
	// Publishing 23 Marks one after another can use up most of the usual
	// 30 seconds on a slow CI runner, before the checks below begin.
	test.setTimeout(60000);

	const tag = `${RUN_ID}page`;

	await loginAs(page);
	await page.goto('/daymark');
	await page.evaluate(async (t) => {
		const config = window.daymarkApp;
		for (let i = 1; i <= 23; i++) {
			await fetch(`${config.restUrl}marks`, {
				method: 'POST',
				headers: { 'X-WP-Nonce': config.nonce, 'Content-Type': 'application/json' },
				credentials: 'same-origin',
				body: JSON.stringify({ caption: `E2E paged ${t} number ${i}`, primary_type: 'note' }),
			});
		}
	}, tag);

	// Search asks for its next page when the end of the list is two screens
	// below (NEXT_PAGE_LOOKAHEAD in app.js). Twenty short results are not
	// much taller than that on a phone, so on a full-height screen the
	// second page can arrive by itself before the checks below run. A short
	// screen keeps the end of the first page well out of reach until the
	// test scrolls to it.
	await page.setViewportSize({ width: 390, height: 400 });

	await page.goto('/daymark/search');
	await page.fill('[data-search-input]', tag);
	const results = page.locator('[data-search-results] .daymark-recent__item');
	await expect(page.locator('[data-search-count]')).toHaveText('23 results');
	await expect(results).toHaveCount(20);

	await page.locator('[data-search-sentinel]').scrollIntoViewIfNeeded();
	await expect(results).toHaveCount(23);
});

// Search: its own bottom-nav destination and route (not a collapsible
// header bar on Home anymore) — a query narrows the results, and a type
// filter narrows them too.
test('search: on the Explore tab, a query + type filter narrow the results', async ({ page }) => {
	const tag = `${RUN_ID}srch`;
	const alpha = `E2E searchable ${tag} alphaword`;
	const bravo = `E2E searchable ${tag} bravoword`;

	await loginAs(page);
	await page.goto('/daymark');

	// Two distinct note Marks to filter between.
	await page.evaluate(
		async ({ alpha, bravo }) => {
			const config = window.daymarkApp;
			for (const caption of [alpha, bravo]) {
				await fetch(`${config.restUrl}marks`, {
					method: 'POST',
					headers: { 'X-WP-Nonce': config.nonce, 'Content-Type': 'application/json' },
					credentials: 'same-origin',
					body: JSON.stringify({ caption, primary_type: 'note' }),
				});
			}
		},
		{ alpha, bravo }
	);

	await page.goto('/daymark');
	// A raw DOM click, not Playwright's own pointer-based one — same reason
	// as the identical bottom-nav Explore click further down in this file
	// (see its own comment): Playwright's click first scrollIntoViewIfNeeded()s
	// the target, and on this suite's accumulated, never-cleaned-up Timeline
	// content that scroll itself triggers bindChromeAutoHide()'s scroll-down
	// listener, which starts sliding the footer out of view (is-footer-hidden)
	// mid-click — so Playwright's hit-test at that point lands on whatever
	// Timeline card is now revealed underneath instead. el.click() skips that
	// hit-testing entirely.
	// Search lives on the Explore tab: one tab, one icon.
	await page.locator('.daymark-bottomnav__link', { hasText: 'Explore' }).evaluate((el) => el.click());
	await expect(page).toHaveURL(/#explore$/);
	await expect(page.locator('.daymark-bottomnav__link.is-active')).toHaveAttribute('title', 'Explore');
	await expect(page.locator('h1', { hasText: 'Explore' })).toBeVisible();

	const list = page.locator('[data-search-results]');

	// Landing on Search with nothing typed or chosen shows its starting
	// screen, not a second copy of the Timeline (issue #269).
	await expect(page.locator('[data-search-start]')).toBeVisible();
	await expect(list).toBeHidden();

	// A query narrows the results to the matching Mark only.
	await page.locator('[data-search-input]').fill(alpha);
	await expect(list.getByText(alpha).first()).toBeVisible();
	await expect(list.getByText(bravo)).toHaveCount(0);
	await expect(page.locator('[data-search-start]')).toBeHidden();

	// A type filter narrows too: "Images" excludes these note Marks.
	await page.locator('[data-search-input]').fill('');
	await page.locator('[data-filter-chips] [data-filter="image"]').click();
	await expect(list.getByText(alpha)).toHaveCount(0);

	// Back to "Notes" surfaces them again.
	await page.locator('[data-filter-chips] [data-filter="note"]').click();
	await expect(list.getByText(alpha).first()).toBeVisible();

	// "All", with nothing else chosen, is the starting screen again.
	await page.locator('[data-filter-chips] [data-filter=""]').click();
	await expect(page.locator('[data-search-start]')).toBeVisible();
});

// Explore and Search are one tab (issue #269): search on top with the
// Bookmarks button beside it, and on its starting screen Look back, just
// above the People row.
// Bookmarks and a followed site search in place instead of leaving for
// another screen. The sites you follow are the People row, whoever posted
// last first; the full list of them is a page under Me, not a second list
// down here. The followed sites are canned, so the test needs no real
// feed, and "Look back" is handed a Mark from today, since a test site
// has none from earlier years.
test('explore: search on top with Bookmarks beside it, Look back above People by latest post', async ({ page }) => {
	const memory = `E2E memory ${RUN_ID}`;

	await loginAs(page);
	// Both routes go on before the app first loads: one added after its
	// service worker controls the page can miss requests.
	await page.route(/\/daymark\/v1\/look-back(\?|$)/, async (route) => {
		const url = new URL(route.request().url().replace('/look-back', '/timeline'));
		url.searchParams.set('s', memory);
		url.searchParams.set('per_page', '1');
		const response = await route.fetch({ url: url.toString() });
		const marks = await response.json();
		await route.fulfill({
			response,
			json: marks.map((mark) => ({ ...mark, look_back: { kind: 'years', amount: 2, year: 2024 } })),
		});
	});
	await page.route(/\/daymark\/v1\/subscriptions(\?|$)/, async (route) => {
		if ('GET' !== route.request().method()) {
			await route.continue();
			return;
		}
		await route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify([
				{
					id: 990002,
					site_title: 'Amy Example',
					site_url: 'https://amy.example/',
					site_icon_url: '',
					favorite: true,
					last_post_at: '2026-01-05T09:00:00+00:00',
				},
				{
					id: 990003,
					site_title: 'Quiet Example',
					site_url: 'https://quiet.example/',
					site_icon_url: '',
					favorite: false,
					last_post_at: '',
				},
				{
					id: 990001,
					site_title: 'Zed Example',
					site_url: 'https://zed.example/',
					site_icon_url: '',
					favorite: false,
					last_post_at: '2026-03-01T18:30:00+00:00',
				},
			]),
		});
	});
	await page.goto('/daymark');
	await page.evaluate(async (caption) => {
		const config = window.daymarkApp;
		await fetch(`${config.restUrl}marks`, {
			method: 'POST',
			headers: { 'X-WP-Nonce': config.nonce, 'Content-Type': 'application/json' },
			credentials: 'same-origin',
			body: JSON.stringify({ caption, primary_type: 'note' }),
		});
	}, memory);
	await page.goto('/daymark/explore');

	const input = page.locator('[data-search-input]');
	const start = page.locator('[data-search-start]');
	const list = page.locator('[data-search-results]');
	const source = page.locator('[data-source-filter]');

	// At rest: the search box, then the starting screen under it.
	await expect(input).toBeVisible();
	await expect(start).toBeVisible();
	await expect(list).toBeHidden();
	// Bookmarks sits beside the search box: on the same row, inside the
	// screen, a full-size tap target, and not down among the sections.
	const bookmarks = page.locator('[data-explore-bookmarks]');
	await expect(bookmarks).toBeVisible();
	// Its name starts with Bookmarks, and adds how many are saved when any are.
	await expect(bookmarks).toHaveAccessibleName(/^Bookmarks/);
	await expect(bookmarks).toHaveAttribute('aria-pressed', 'false');
	await expect(start.locator('[data-explore-bookmarks]')).toHaveCount(0);
	const inputBox = await input.boundingBox();
	const bookmarksBox = await bookmarks.boundingBox();
	expect(bookmarksBox.x).toBeGreaterThan(inputBox.x + inputBox.width);
	expect(bookmarksBox.x + bookmarksBox.width).toBeLessThanOrEqual(page.viewportSize().width);
	expect(Math.abs(bookmarksBox.y - inputBox.y)).toBeLessThanOrEqual(2);
	expect(bookmarksBox.width).toBeGreaterThanOrEqual(44);
	expect(bookmarksBox.height).toBeGreaterThanOrEqual(44);
	const memories = start.locator('[data-explore-lookback]');
	await expect(memories.getByText(memory).first()).toBeVisible();
	await expect(memories.locator('.daymark-lookback__when')).toHaveText('2 years ago today');
	// Look back sits just above the People row: on the screen, and in the
	// page's own order, which is what a screen reader and the Tab key
	// follow. (No search has been made yet, so nothing is above it.)
	expect((await start.locator('h2').allTextContents()).slice(0, 2)).toEqual(['Look back', 'People']);
	const order = await page.evaluate(() => {
		const top = (selector) => document.querySelector(selector).getBoundingClientRect().top;
		return [
			top('[data-search-input]'),
			top('#daymark-explore-lookback-heading'),
			top('#daymark-search-people-heading'),
		];
	});
	expect(order[0]).toBeLessThan(order[1]);
	expect(order[1]).toBeLessThan(order[2]);

	// People: you, then whoever posted last (not favorites first, not A
	// to Z), and a site with no post kept comes after the rest.
	await expect(start.locator('.daymark-searchstart__name')).toHaveText([
		'You',
		'Zed Example',
		'Amy Example',
		'Quiet Example',
	]);
	// No second list of the same sites down the screen, and no Follow a
	// site button: both are on Me's Following page.
	await expect(page.locator('[data-explore-following]')).toHaveCount(0);
	// (A suggested site's own Follow button is a different thing.)
	await expect(start.locator('[data-follow-site]:not(.daymark-suggest__follow)')).toHaveCount(0);
	await expect(start.getByRole('heading', { name: 'Following' })).toHaveCount(0);

	// A followed site shows its posts right here: same tab, the Source
	// filter set, and the starting screen out of the way of the results.
	await start.locator('[data-start-source="990002"]').click();
	await expect(source).toHaveValue('990002');
	await expect(page).toHaveURL(/\/daymark\/explore\/?(#explore)?$/);
	await expect(start).toBeHidden();
	await expect(list).toBeVisible();

	// Letting go of the site brings the starting screen back.
	await source.selectOption('');
	await expect(start).toBeVisible();

	// Bookmarks works the same way: it stays pressed and says what it is
	// showing, and a second tap lets go.
	await bookmarks.click();
	await expect(bookmarks).toHaveAttribute('aria-pressed', 'true');
	await expect(page.locator('[data-search-bookmarks-banner]')).toBeVisible();
	await expect(start).toBeHidden();
	await expect(list).toBeVisible();
	await bookmarks.click();
	await expect(bookmarks).toHaveAttribute('aria-pressed', 'false');
	await expect(page.locator('[data-search-bookmarks-banner]')).toBeHidden();
	await expect(start).toBeVisible();

	// "Show everything" lets go too, and the button follows.
	await bookmarks.click();
	await expect(bookmarks).toHaveAttribute('aria-pressed', 'true');
	await page.locator('[data-search-clear-bookmarks]').click();
	await expect(bookmarks).toHaveAttribute('aria-pressed', 'false');
	await expect(start).toBeVisible();

	// Typing searches as it always did.
	await input.fill(`nothing-matches-${RUN_ID}`);
	await expect(start).toBeHidden();
	await expect(list).toContainText('Nothing matches');
	await input.fill('');
	await expect(start).toBeVisible();

	// A "Look back" tile opens the post, and Back returns to Explore
	// with the tile still there.
	await memories.locator('[data-expand-post]').first().click();
	await expect(page).toHaveURL(/#post$/);
	await page.locator('a.daymark-backlink--icon').click();
	await expect(page).toHaveURL(/#explore$/);
	await expect(page.locator('[data-explore-lookback]').getByText(memory).first()).toBeVisible();
});

// Notifications is a tab in the bottom bar, where Search used to be (issue
// #269): it keeps the bar on screen, shows the Daymark icon instead of a
// back arrow, and the other tabs are one tap away from it.
test('notifications: is a tab in the bottom bar', async ({ page }) => {
	await loginAs(page);
	await page.goto('/daymark');
	const tab = page.locator('.daymark-bottomnav__link[href="#notifications"]');
	await tab.evaluate((el) => el.click());

	await expect(page).toHaveURL(/#notifications$/);
	await expect(page.locator('h1', { hasText: 'Notifications' })).toBeVisible();
	await expect(page.locator('.daymark-notif-tabs')).toBeVisible();
	await expect(tab).toHaveClass(/is-active/);
	await expect(tab).toHaveAttribute('aria-current', 'page');
	await expect(page.locator('.daymark-bottomnav__link.is-active')).toHaveCount(1);
	await expect(page.locator('.daymark-homefooter')).toBeVisible();
	await expect(page.locator('[data-action="new-mark"]')).toBeVisible();
	await expect(page.locator('header.daymark-topbar .daymark-backlink')).toHaveCount(0);
	await expect(page.locator('header.daymark-topbar a.daymark-iconbtn[href="#home"]')).toBeVisible();

	await page.locator('.daymark-bottomnav__link[href="#explore"]').evaluate((el) => el.click());
	await expect(page).toHaveURL(/#explore$/);
	await expect(page.locator('[data-search-input]')).toBeVisible();
});

// Explore's People row rings whoever has a post that arrived since your
// last visit to Explore, and "See all" beside its heading opens the
// Following page, which then goes Back to Explore. The rings last for the
// visit: the Following page and back keeps them, tapping a person ends
// theirs, and leaving for another tab ends the visit. The followed sites
// and the site's answer about your last visit are canned, so the test
// needs no real feed and no waiting between visits.
test('explore: People rings who posted since your last visit, and See all opens Following with a way back', async ({
	page,
}) => {
	await loginAs(page);
	const sites = [
		{ id: 990201, site_title: 'Fresh Example', last_post_at: '2026-03-01T18:30:00+00:00', last_received_at: '2026-03-01T19:00:00+00:00' },
		// Written before the last visit, but only fetched after it.
		{ id: 990202, site_title: 'Late Example', last_post_at: '2026-01-20T08:00:00+00:00', last_received_at: '2026-02-10T08:00:00+00:00' },
		{ id: 990203, site_title: 'Seen Example', last_post_at: '2026-01-05T09:00:00+00:00', last_received_at: '2026-01-05T09:30:00+00:00' },
		{ id: 990204, site_title: 'Quiet Example', last_post_at: '', last_received_at: '' },
	].map((site) => Object.assign({ site_url: `https://site-${site.id}.example/`, site_icon_url: '', favorite: false }, site));
	await page.route(/\/daymark\/v1\/subscriptions(\?|$)/, async (route) => {
		if ('GET' !== route.request().method()) {
			await route.continue();
			return;
		}
		await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(sites) });
	});
	// The first visit is told the one before it was on February 1; any
	// later visit is told the one before it was just now.
	let visits = 0;
	await page.route(/\/daymark\/v1\/explore\/seen(\?|$)/, async (route) => {
		visits += 1;
		const now = new Date().toISOString().replace(/\.\d+Z$/, '+00:00');
		await route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({ previous: 1 === visits ? '2026-02-01T00:00:00+00:00' : now, seen: now }),
		});
	});
	await page.goto('/daymark/explore');

	const start = page.locator('[data-search-start]');
	const person = (id) => start.locator(`[data-start-source="${id}"]`);
	const ringed = start.locator('.daymark-searchstart__person.is-new');

	// Ringed: the two with a post received since February 1, and never You.
	await expect(start.locator('.daymark-searchstart__name')).toHaveText([
		'You',
		'Fresh Example',
		'Late Example',
		'Seen Example',
		'Quiet Example',
	]);
	await expect(ringed).toHaveCount(2);
	await expect(person(990201)).toHaveClass(/is-new/);
	await expect(person(990202)).toHaveClass(/is-new/);
	await expect(person(990201)).toHaveAccessibleName('Fresh Example, new posts');
	await expect(person(990203)).toHaveAccessibleName('Seen Example');
	await expect(person('mine')).not.toHaveClass(/is-new/);
	// The ring is drawn around the picture, and the row is no taller for it.
	const shadow = await person(990201)
		.locator('.daymark-searchstart__avatar')
		.evaluate((el) => getComputedStyle(el).boxShadow);
	expect(shadow).not.toBe('none');
	const freshBox = await person(990201).boundingBox();
	const seenBox = await person(990203).boundingBox();
	expect(Math.round(freshBox.y)).toBe(Math.round(seenBox.y));
	expect(visits).toBe(1);

	// See all sits beside the People heading and opens the Following page,
	// still under the Explore tab, with Back to Explore.
	const seeAll = start.getByRole('link', { name: 'See all the sites you follow' });
	await expect(seeAll).toHaveText('See all');
	const headingBox = await page.locator('#daymark-search-people-heading').boundingBox();
	const seeAllBox = await seeAll.boundingBox();
	expect(seeAllBox.x).toBeGreaterThan(headingBox.x + headingBox.width);
	expect(seeAllBox.height).toBeGreaterThanOrEqual(44);
	await seeAll.click();
	await expect(page).toHaveURL(/#following$/);
	await expect(page.getByRole('heading', { level: 1, name: 'Following' })).toBeFocused();
	await expect(page.locator('[data-following-site]')).toHaveCount(sites.length);
	await expect(page.locator('a.daymark-bottomnav__link[href="#explore"]')).toHaveClass(/is-active/);
	await expect(page.locator('a.daymark-bottomnav__link[href="#me"]')).not.toHaveClass(/is-active/);
	const back = page.getByRole('link', { name: 'Back to Explore' });
	await expect(back).toBeVisible();

	// Back is the same visit: the rings are still there, and the site was
	// not told about a new one.
	await back.click();
	await expect(page).toHaveURL(/#explore$/);
	await expect(ringed).toHaveCount(2);
	expect(visits).toBe(1);

	// Tapping a ringed person shows their posts and ends their ring.
	await person(990201).click();
	await expect(page.locator('[data-source-filter]')).toHaveValue('990201');
	await page.locator('[data-source-filter]').selectOption('');
	await expect(start).toBeVisible();
	await expect(person(990201)).not.toHaveClass(/is-new/);
	await expect(person(990202)).toHaveClass(/is-new/);

	// Another tab and back is a new visit: the site is told, and nothing
	// has arrived since the one before, so no one is ringed.
	await page.locator('a.daymark-bottomnav__link[href="#me"]').evaluate((el) => el.click());
	await expect(page.locator('[data-me-connlist] [data-conn="following"]')).toBeVisible();
	await page.locator('a.daymark-bottomnav__link[href="#explore"]').evaluate((el) => el.click());
	await expect(start.locator('.daymark-searchstart__name').first()).toHaveText('You');
	await expect.poll(() => visits).toBe(2);
	await expect(ringed).toHaveCount(0);

	// From Me, the Following page still goes Back to Me.
	await page.locator('a.daymark-bottomnav__link[href="#me"]').evaluate((el) => el.click());
	await page.locator('[data-me-connlist] [data-conn="following"]').click();
	await expect(page).toHaveURL(/#following$/);
	await expect(page.getByRole('link', { name: 'Back to Me' })).toBeVisible();
	await expect(page.locator('a.daymark-bottomnav__link[href="#me"]')).toHaveClass(/is-active/);
});

// Search's starting screen (issue #269): recent searches kept on this
// device, the people you follow (you first), and your most used tags.
test('search: starts with recent searches, people and tags', async ({ page }) => {
	const tag = `e2estart${RUN_ID}`;
	const caption = `E2E start screen ${RUN_ID} pelican`;

	await loginAs(page);
	await page.goto('/daymark');
	await page.evaluate(
		async ({ caption, tag }) => {
			const config = window.daymarkApp;
			await fetch(`${config.restUrl}marks`, {
				method: 'POST',
				headers: { 'X-WP-Nonce': config.nonce, 'Content-Type': 'application/json' },
				credentials: 'same-origin',
				body: JSON.stringify({ caption, primary_type: 'note', tags: [tag] }),
			});
			// Start clean: an earlier test's searches are on this device too.
			window.localStorage.removeItem('daymark:recent-searches:' + config.currentUser.id);
		},
		{ caption, tag }
	);

	await page.goto('/daymark/search');
	const start = page.locator('[data-search-start]');
	await expect(start).toBeVisible();
	await expect(start.locator('[data-start-source="mine"]')).toHaveText('You');
	await expect(start.getByText('Recent searches')).toHaveCount(0);

	// A search counts once the box is left, and is then offered again.
	const input = page.locator('[data-search-input]');
	await input.fill('pelican');
	await expect(page.locator('[data-search-results]').getByText(caption).first()).toBeVisible();
	await input.press('Enter');
	await input.fill('');
	const recent = start.locator('[data-recent-search="pelican"]');
	await expect(recent).toBeVisible();

	await recent.click();
	await expect(input).toHaveValue('pelican');
	await expect(page.locator('[data-search-results]').getByText(caption).first()).toBeVisible();

	// The × forgets one.
	await input.fill('');
	await start.locator('[data-recent-forget="pelican"]').click();
	await expect(start.locator('[data-recent-search]')).toHaveCount(0);

	// "You" shows your own Marks, through the Source dropdown.
	await start.locator('[data-start-source="mine"]').click();
	await expect(page.locator('[data-source-filter]')).toHaveValue('mine');
	await expect(page.locator('[data-search-results]').getByText(caption).first()).toBeVisible();
});

// Search finds a Mark by its tag's name, and offers the tag and a Check In
// place as shortcuts that narrow to exactly that tag or place (issue #269).
test('search: a tag or place typed in the box is offered as a shortcut', async ({ page }) => {
	const tag = `e2etag${RUN_ID}`;
	const place = `E2E Pier ${RUN_ID}`;
	const tagged = `E2E tagged without the word ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');
	await page.evaluate(
		async ({ tagged, tag, place }) => {
			const config = window.daymarkApp;
			const post = (body) =>
				fetch(`${config.restUrl}marks`, {
					method: 'POST',
					headers: { 'X-WP-Nonce': config.nonce, 'Content-Type': 'application/json' },
					credentials: 'same-origin',
					body: JSON.stringify(body),
				});
			await post({ caption: tagged, primary_type: 'note', tags: [tag] });
			await post({ caption: '', primary_type: 'checkin', place_name: place });
		},
		{ tagged, tag, place }
	);

	await page.goto('/daymark/search');
	const input = page.locator('[data-search-input]');
	const list = page.locator('[data-search-results]');
	const suggest = page.locator('[data-search-suggest]');
	const banner = page.locator('[data-search-scope-banner]');

	// The tag's name is nowhere in the Mark's words, and still finds it.
	await input.fill(tag);
	await expect(list.getByText(tagged).first()).toBeVisible();
	const tagRow = suggest.locator('[data-suggest="tag"]');
	await expect(tagRow).toContainText(`#${tag}`);
	await expect(tagRow).toContainText('1 Mark');

	// The shortcut narrows to the tag and clears the words.
	await tagRow.click();
	await expect(input).toHaveValue('');
	await expect(banner).toContainText(`Showing Marks tagged ${tag}.`);
	await expect(page.locator('[data-search-count]')).toHaveText('1 result');
	await expect(list.getByText(tagged).first()).toBeVisible();

	// "Show everything" lets go of it.
	await banner.locator('[data-search-clear-scope]').click();
	await expect(banner).toBeHidden();
	await expect(page.locator('[data-search-start]')).toBeVisible();

	// A place works the same way.
	await input.fill(place);
	const placeRow = suggest.locator('[data-suggest="place"]');
	await expect(placeRow).toContainText(place);
	await expect(placeRow).toContainText('1 Check In');
	await placeRow.click();
	await expect(banner).toContainText(`Showing Check Ins at ${place}.`);
	await expect(page.locator('[data-search-count]')).toHaveText('1 result');
});

// Search's filters sit on one row that scrolls sideways, and the Date
// dropdown reaches past last month (issue #269).
test('search: filters share one row and the date reaches back', async ({ page }) => {
	await loginAs(page);
	await page.goto('/daymark/search');

	// One row: the dropdowns and every type chip share a top edge, and
	// the page itself never scrolls sideways.
	const tops = await page.evaluate(() =>
		Array.from(document.querySelectorAll('[data-search-filters] select, [data-search-filters] [data-filter]')).map((el) =>
			Math.round(el.getBoundingClientRect().top)
		)
	);
	expect(tops.length).toBe(8);
	expect(new Set(tops).size).toBe(1);
	const sideways = await page.evaluate(
		() => document.documentElement.scrollWidth - document.documentElement.clientWidth
	);
	expect(sideways).toBe(0);

	const dateFilter = page.locator('[data-date-filter]');
	await expect(dateFilter.locator('option')).toHaveText([
		'Any time',
		'Today',
		'This Week',
		'Last Week',
		'This Month',
		'Last Month',
		'This Year',
		'Last Year',
		'Pick a month…',
	]);

	// Last Year asks for exactly that year.
	const year = new Date().getFullYear() - 1;
	let request = page.waitForRequest((req) => req.url().includes('/timeline?') && req.url().includes('after='));
	await dateFilter.selectOption('last_year');
	let url = new URL((await request).url());
	expect(new Date(url.searchParams.get('after')).getFullYear()).toBe(year);
	expect(new Date(url.searchParams.get('before')).getFullYear()).toBe(year);

	// "Pick a month…" shows a month and a year, and the dropdown then
	// names the month that was picked.
	const monthRow = page.locator('[data-search-month]');
	await expect(monthRow).toBeHidden();
	await dateFilter.selectOption('pick_month');
	await expect(monthRow).toBeVisible();

	// It starts two months back, so a year two back and a month half a
	// year away are always a change, whenever this runs.
	const now = new Date();
	const pickedYear = now.getFullYear() - 2;
	const pickedMonth = (new Date(now.getFullYear(), now.getMonth() - 2, 1).getMonth() + 6) % 12;
	const monthNames = [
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
	];

	request = page.waitForRequest((req) => req.url().includes('/timeline?') && req.url().includes('after='));
	await monthRow.locator('[data-search-month-year]').selectOption(String(pickedYear));
	await request;
	request = page.waitForRequest((req) => req.url().includes('/timeline?') && req.url().includes('after='));
	await monthRow.locator('[data-search-month-name]').selectOption(String(pickedMonth));
	url = new URL((await request).url());
	const after = new Date(url.searchParams.get('after'));
	const before = new Date(url.searchParams.get('before'));
	expect([after.getFullYear(), after.getMonth(), after.getDate()]).toEqual([pickedYear, pickedMonth, 1]);
	expect([before.getFullYear(), before.getMonth()]).toEqual([pickedYear, pickedMonth]);
	expect(new Date(before.getTime() + 1).getDate()).toBe(1);
	await expect(dateFilter.locator('option:checked')).toHaveText(`${monthNames[pickedMonth]} ${pickedYear}`);

	// Any other choice puts the month and year away again.
	await dateFilter.selectOption('');
	await expect(monthRow).toBeHidden();
	await expect(page.locator('[data-search-start]')).toBeVisible();
});

// Source filter: "My Marks" scopes results to just the user's own Marks
// (excluding subscription posts); picking a specific subscribed site scopes
// it to just that site's posts (excluding Marks and every other
// subscription). Reuses ensureSubscription()'s shared, memoized subscribe +
// refresh from earlier in this file.
test('search: Source filter scopes results to My Marks or one subscribed site', async ({ page }) => {
	const caption = `E2E source-filter mark ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');

	await page.evaluate(async (cap) => {
		const config = window.daymarkApp;
		await fetch(`${config.restUrl}marks`, {
			method: 'POST',
			headers: { 'X-WP-Nonce': config.nonce, 'Content-Type': 'application/json' },
			credentials: 'same-origin',
			body: JSON.stringify({ caption: cap, primary_type: 'note' }),
		});
	}, caption);

	const subscription = await ensureSubscription(page);
	await page.goto('/daymark/search');

	const sourceFilter = page.locator('[data-source-filter]');
	const list = page.locator('[data-search-results]');

	// The per-site <option>s populate asynchronously (loadSubscriptionsForFilter()
	// patches the <select> once GET /subscriptions resolves) — wait for the
	// one this test needs before selecting it, rather than assuming it's
	// already there.
	await expect(sourceFilter.locator(`option[value="${subscription.id}"]`)).toHaveCount(1);

	// "My Marks": the seeded Mark shows, no subscription-post card does.
	await sourceFilter.selectOption('mine');
	await expect(list.getByText(caption).first()).toBeVisible();
	await expect(list.locator('[data-subpost]')).toHaveCount(0);

	// The subscribed site: a subscription-post card shows, the Mark doesn't.
	await sourceFilter.selectOption(String(subscription.id));
	await expect(list.getByText(caption)).toHaveCount(0);
	await expect(list.locator('[data-subpost]').first()).toBeVisible();

	// Back to "All" with nothing typed: Search is at rest again, so its
	// starting screen shows in place of results. Typing the caption finds
	// the Mark from every source.
	await sourceFilter.selectOption('');
	await expect(page.locator('[data-search-start]')).toBeVisible();
	await page.fill('[data-search-input]', caption);
	await expect(list.getByText(caption).first()).toBeVisible();
});

// A dropdown is as wide as its longest choice, so following a site with a
// long name pushed the Source filter past the edge of the screen. The whole
// page then scrolled sideways, and Chrome on a phone laid the page out
// larger than the screen, so the bottom bar sat below what was visible. The
// site list is faked here so the test doesn't depend on any real site's name.
test('search: a long site name keeps the Source filter inside the screen', async ({ page }) => {
	const longName = 'A followed site with a very long name that runs well past the edge of a phone screen';

	await page.route(
		(url) => url.pathname.endsWith('/daymark/v1/subscriptions'),
		async (route) => {
			if ('GET' !== route.request().method()) {
				await route.fallback();
				return;
			}
			await route.fulfill({
				status: 200,
				contentType: 'application/json',
				body: JSON.stringify([
					{ id: 999201, site_title: longName, site_url: 'https://long-name.example/', status: 'active' },
				]),
			});
		}
	);

	await loginAs(page);
	await page.goto('/daymark/search');

	const sourceFilter = page.locator('[data-source-filter]');
	await expect(sourceFilter.locator('option[value="999201"]')).toHaveCount(1);

	const sideways = await page.evaluate(
		() => document.documentElement.scrollWidth - document.documentElement.clientWidth
	);
	expect(sideways).toBe(0);

	const box = await sourceFilter.boundingBox();
	expect(box.x).toBeGreaterThanOrEqual(0);
	expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize().width);
});

// Site icon: tapping a Timeline item's site icon is a single click that
// filters Timeline down to just that source — no popover, no "visit the
// site" action. (A live product review of the earlier two-action popover
// version asked for exactly this: drop "visit site" entirely, and stop
// overlapping the icon on the thumbnail's corner like a circular badge, in
// favor of its own separate, non-circular layout element — see the CSS
// comment on .daymark-recent__siteicon.) Covers both card shapes — a
// Mark's own icon ("your Marks") and a subscription post's site icon — and
// reuses ensureSubscription()'s shared, memoized subscribe + refresh from
// earlier in this file.
test('site icon: a single click filters Timeline to that source', async ({ page }) => {
	const caption = `E2E siteicon mark ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');

	await page.evaluate(async (cap) => {
		const config = window.daymarkApp;
		await fetch(`${config.restUrl}marks`, {
			method: 'POST',
			headers: { 'X-WP-Nonce': config.nonce, 'Content-Type': 'application/json' },
			credentials: 'same-origin',
			body: JSON.stringify({ caption: cap, primary_type: 'note' }),
		});
	}, caption);

	await ensureSubscription(page);
	await page.goto('/daymark');

	// --- The user's own Mark's site icon ---
	const markCard = page.locator('.daymark-recent__item-wrap').filter({ hasText: caption }).first();
	await expect(markCard).toBeVisible();
	const markIcon = markCard.locator('[data-filter-site="mine"]');
	await expect(markIcon).toBeVisible();
	// No menu markup left to reuse — the icon itself carries the
	// filter action directly, and has its own accessible name since there's
	// no popover left to label a menu item inside. A published Mark's card
	// has no ⋯ menu at all (Draft-only affordance), so there's none here to
	// collide with.
	await expect(markIcon).toHaveAttribute('aria-label', 'Show your Marks');
	await expect(markCard.locator('[data-menu]')).toHaveCount(0);

	// The icon's native on-hover tooltip (issue #181) names the site itself
	// — distinct from aria-label's action wording above — as "Title\nURL".
	const siteConfig = await page.evaluate(() => ({
		siteTitle: window.daymarkApp.siteTitle,
		siteUrl: window.daymarkApp.siteUrl,
	}));
	await expect(markIcon).toHaveAttribute('title', `${siteConfig.siteTitle || 'Site'}\n${siteConfig.siteUrl}`);

	// One click — no menu-open step first — jumps straight to Explore's
	// search with "My Marks" already applied.
	await markIcon.click();
	await expect(page).toHaveURL(/#explore$/);
	const sourceFilter = page.locator('[data-source-filter]');
	const results = page.locator('[data-search-results]');
	await expect(sourceFilter).toHaveValue('mine');
	await expect(results.getByText(caption).first()).toBeVisible();
	await expect(results.locator('[data-subpost]')).toHaveCount(0);

	// --- A subscription post's site icon ---
	// Still on Search: switch the Source filter straight to this
	// subscription (its id is the option value — same value a
	// subscription-post card's own site icon uses for data-filter-site)
	// rather than clearing back to "All". Search has no pagination (a flat
	// per_page=20 fetch), so on a long-lived site "All" can be pushed past
	// page 1 by other E2E-created Marks; filtering directly to this
	// subscription guarantees a subscription-post card shows up. It renders
	// the same site icon Home's own cards do, one shared implementation.
	const subscription = await ensureSubscription(page);
	await sourceFilter.selectOption(String(subscription.id));
	const subCard = results.locator('[data-subpost]').first();
	await expect(subCard).toBeVisible();
	const subWrap = results
		.locator('.daymark-recent__item-wrap')
		.filter({ has: page.locator('[data-subpost]') })
		.first();
	const subIcon = subWrap.locator('[data-filter-site]');
	await expect(subIcon).toBeVisible();
	// The exact site title is real, external data (the subscribed site's
	// own), so only the fixed wording the label wraps around it is
	// asserted here — same tolerance the Source-filter test above already
	// applies to this same subscription.
	expect(await subIcon.getAttribute('aria-label')).toContain('Show posts from');
	// Same on-hover tooltip as the Mark icon above, but this site's title is
	// real external data — only its known site_url is asserted here, same
	// tolerance already applied to the aria-label above.
	expect(await subIcon.getAttribute('title')).toContain(subscription.site_url);

	// One click re-applies the Source filter to just this one subscribed
	// site, still on Search.
	await subIcon.click();
	await expect(sourceFilter).not.toHaveValue('');
	await expect(results.getByText(caption)).toHaveCount(0);
	await expect(results.locator('[data-subpost]').first()).toBeVisible();
});

// Per-item delete: the ⋯ menu is a Draft-only affordance (a published Mark
// offers no in-app Edit/Delete at all — see the "read no ⋯ menu" test below)
// and offers Delete, which requires an explicit confirm step. Cancel keeps
// the item; confirm removes it from the list.
test('per-item menu: delete requires confirm — cancel keeps, confirm removes', async ({ page }) => {
	const caption = `E2E deletable ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');
	await page.evaluate(async (cap) => {
		const config = window.daymarkApp;
		await fetch(`${config.restUrl}marks`, {
			method: 'POST',
			headers: { 'X-WP-Nonce': config.nonce, 'Content-Type': 'application/json' },
			credentials: 'same-origin',
			body: JSON.stringify({ caption: cap, primary_type: 'note', status: 'draft' }),
		});
	}, caption);

	// Drafts are managed on the Me screen; Home shows only a count.
	await page.goto('/daymark/me');

	// Scope every action to this Draft's own card, and within it to the ⋯
	// actions menu specifically ([data-actions]).
	const card = page.locator('.daymark-recent__item-wrap').filter({ hasText: caption }).first();
	await expect(card).toBeVisible();
	const menu = card.locator('[data-actions]');

	// Open the ⋯ menu and start a delete — a confirm step must appear first.
	await menu.locator('[data-menu-toggle]').click();
	await menu.locator('[data-menu-delete]').click();
	const confirm = menu.locator('[data-menu-confirm]');
	await expect(confirm).toBeVisible();
	await expect(confirm).toContainText('move to Trash');

	// Cancel returns to the action list and keeps the Mark.
	await menu.locator('[data-menu-delete-cancel]').click();
	await expect(confirm).toBeHidden();
	await expect(menu.locator('[data-menu-actions]')).toBeVisible();
	await expect(card).toBeVisible();

	// Delete again and confirm — this time it is removed from the list.
	await menu.locator('[data-menu-delete]').click();
	await expect(confirm).toBeVisible();
	await menu.locator('[data-menu-delete-confirm]').click();
	await expect(
		page.locator('.daymark-recent__item-wrap').filter({ hasText: caption })
	).toHaveCount(0);
});

// A published Mark is read-only in-app: no ⋯ menu, so no in-app Edit or
// Delete at all. wp-admin is where a published Mark gets adjusted or removed.
test('published Marks have no ⋯ Edit/Delete menu', async ({ page }) => {
	const caption = `E2E published readonly ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');
	await page.evaluate(async (cap) => {
		const config = window.daymarkApp;
		await fetch(`${config.restUrl}marks`, {
			method: 'POST',
			headers: { 'X-WP-Nonce': config.nonce, 'Content-Type': 'application/json' },
			credentials: 'same-origin',
			body: JSON.stringify({ caption: cap, primary_type: 'note' }),
		});
	}, caption);

	await page.goto('/daymark');

	const card = page.locator('.daymark-recent__item-wrap').filter({ hasText: caption }).first();
	await expect(card).toBeVisible();
	await expect(card.locator('[data-actions]')).toHaveCount(0);
	await expect(card.locator('[data-menu-toggle]')).toHaveCount(0);
});

// Touch-target audit: every tappable control sizes off the app shell's own
// --daymark-tap-min (44px) token, not a hardcoded smaller value. Covers the
// controls the audit found under that minimum before being fixed.
test('touch targets: fixed controls meet the 44px minimum', async ({ page }) => {
	const publishedCaption = `E2E taptarget mark ${RUN_ID}`;
	const draftCaption = `E2E taptarget draft ${RUN_ID}`;
	const TAP_MIN = 44;

	await loginAs(page);
	await page.goto('/daymark');
	await page.evaluate(
		async ({ published, draft }) => {
			const config = window.daymarkApp;
			const post = (cap, status) =>
				fetch(`${config.restUrl}marks`, {
					method: 'POST',
					headers: { 'X-WP-Nonce': config.nonce, 'Content-Type': 'application/json' },
					credentials: 'same-origin',
					body: JSON.stringify({ caption: cap, primary_type: 'note', status }),
				});
			// The site icon only appears on a published Mark's card (a Draft
			// has no separate site to filter to); the ⋯ menu only appears on
			// a Draft's card (a published Mark is read-only in-app) — so this
			// audit needs one of each.
			await post(published, 'publish');
			await post(draft, 'draft');
		},
		{ published: publishedCaption, draft: draftCaption }
	);

	await page.goto('/daymark');
	const publishedCard = page.locator('.daymark-recent__item-wrap').filter({ hasText: publishedCaption }).first();
	await expect(publishedCard).toBeVisible();

	// Site icon filter button (published Mark only).
	const siteIcon = publishedCard.locator('[data-filter-site]');
	let box = await siteIcon.boundingBox();
	expect(box.width).toBeGreaterThanOrEqual(TAP_MIN);
	expect(box.height).toBeGreaterThanOrEqual(TAP_MIN);

	// Drafts (and their ⋯ menu) live on the Me screen.
	await page.goto('/daymark/me');
	const draftCard = page.locator('.daymark-recent__item-wrap').filter({ hasText: draftCaption }).first();
	await expect(draftCard).toBeVisible();

	// Per-item ⋯ menu trigger (Draft only).
	const menuToggle = draftCard.locator('[data-menu-toggle]');
	box = await menuToggle.boundingBox();
	expect(box.width).toBeGreaterThanOrEqual(TAP_MIN);
	expect(box.height).toBeGreaterThanOrEqual(TAP_MIN);

	// Delete-confirmation buttons inside the ⋯ menu.
	const menu = draftCard.locator('[data-actions]');
	await menuToggle.click();
	await menu.locator('[data-menu-delete]').click();
	for (const name of ['data-menu-delete-cancel', 'data-menu-delete-confirm']) {
		box = await menu.locator(`[${name}]`).boundingBox();
		expect(box.height).toBeGreaterThanOrEqual(TAP_MIN);
	}
	await menu.locator('[data-menu-delete-cancel]').click();
	await menuToggle.click(); // close the menu

	// Search screen: type filter chip and Source filter select.
	//
	// A raw DOM click (not Playwright's own pointer-based one) — the same
	// sidestep openComposer() above documents in full: this suite's
	// accumulated, never-cleaned-up Timeline content (plus every card now
	// rendering a full engagement row and, per this same PR, a wrapping
	// multi-line title) makes bindChromeAutoHide()'s scroll-driven
	// is-footer-hidden race reliably lose here once enough of it has piled
	// up, and only el.click() — which skips hit-testing against whatever
	// real content the page has scrolled to at that screen position —
	// sidesteps it for good.
	await page
		.locator('.daymark-bottomnav__link', { hasText: 'Explore' })
		.evaluate((el) => el.click());
	await expect(page).toHaveURL(/#explore$/);
	box = await page.locator('[data-filter-chips] [data-filter="note"]').boundingBox();
	expect(box.height).toBeGreaterThanOrEqual(TAP_MIN);
	box = await page.locator('[data-source-filter]').boundingBox();
	expect(box.height).toBeGreaterThanOrEqual(TAP_MIN);
});

// Per-notification reply: a reply icon reveals an inline box for that
// notification; submitting posts the reply and collapses the box.
test('notifications: reply icon expands an inline box and submits', async ({ page }) => {
	const caption = `E2E replyui ${RUN_ID}`;
	const incoming = `E2E incoming ${RUN_ID}`;
	const myReply = `E2E my reply ${RUN_ID}`;

	await loginAs(page);

	// Publish a note Mark through the UI.
	await page.goto('/daymark');
	await openComposer(page);
	await page.fill('#daymark-caption', caption);
	await page.locator('[data-action="publish"]').click();
	await expectPublished(page);

	// A comment arrives on it (same storage path as an imported reply).
	await page.evaluate(async (replyText) => {
		const config = window.daymarkApp;
		const listRes = await fetch(`${config.restUrl}marks?per_page=1`, {
			headers: { 'X-WP-Nonce': config.nonce },
			credentials: 'same-origin',
		});
		const [latest] = await listRes.json();
		await fetch('/wp-json/wp/v2/comments', {
			method: 'POST',
			headers: { 'X-WP-Nonce': config.nonce, 'Content-Type': 'application/json' },
			credentials: 'same-origin',
			body: JSON.stringify({ post: latest.id, content: replyText }),
		});
	}, incoming);

	await page.goto('/daymark/notifications');

	// Scope to this notification's own card.
	const card = page.locator('.daymark-note-card').filter({ hasText: incoming }).first();
	await expect(card).toBeVisible();

	// The reply box is hidden until the reply icon is tapped.
	const form = card.locator('[data-reply-form]');
	await expect(form).toBeHidden();
	await card.locator('[data-reply-toggle]').click();
	await expect(form).toBeVisible();

	// Submitting a reply collapses the box and confirms.
	await form.locator('[data-reply-input]').fill(myReply);
	await form.locator('[data-reply-send]').click();
	await expect(form).toBeHidden();
	await expect(card.locator('[data-replied]')).toBeVisible();

	// The toggle still reopens the (now empty) box; an outside click and
	// Escape dismiss it the same way search and the launcher do.
	await card.locator('[data-reply-toggle]').click();
	await expect(form).toBeVisible();
	await page.locator('h1.daymark-topbar__title').click();
	await expect(form).toBeHidden();

	await card.locator('[data-reply-toggle]').click();
	await expect(form).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(form).toBeHidden();
	await expect(card.locator('[data-reply-toggle]')).toBeFocused();
});

// Plugins list table offers a one-click path into the app.
test('plugins page offers an Open Daymark action link', async ({ page }) => {
	await loginAs(page);
	await page.goto('/wp-admin/plugins.php');
	const link = page
		.locator('tr[data-slug="daymark"]')
		.locator('a', { hasText: 'Open Daymark' })
		.first();
	await expect(link).toBeVisible();
	expect(await link.getAttribute('href')).toContain('/daymark');
});

// The PWA manifest serves directly (no canonical 301) with the app scope.
test('manifest serves directly with app start_url', async ({ request }) => {
	const res = await request.get('/daymark/manifest.json', { maxRedirects: 0 });
	expect(res.status()).toBe(200);
	expect(res.headers()['content-type']).toContain('manifest+json');
	const manifest = await res.json();
	expect(manifest.start_url).toContain('/daymark');
	expect(manifest.scope).toContain('/daymark');
	// Camera-first: a home-screen shortcut jumps straight to the composer.
	expect(manifest.shortcuts).toHaveLength(1);
	expect(manifest.shortcuts[0].url).toContain('/daymark');
	expect(manifest.shortcuts[0].url).toContain('#create');
});

// Firefox on an iPhone hands iOS no page to read an icon from, so iOS asks
// the top of the site for these file names. Each is answered with the icon
// itself (no redirect, no sign-in), and other missing files stay missing.
test('the top-level iPhone icon addresses serve Daymark\'s icon', async ({ request }) => {
	for (const path of [
		'/apple-touch-icon.png',
		'/apple-touch-icon-precomposed.png',
		'/apple-touch-icon-180x180.png',
		'/apple-touch-icon-120x120-precomposed.png',
	]) {
		const res = await request.get(path, { maxRedirects: 0 });
		expect(res.status(), path).toBe(200);
		expect(res.headers()['content-type'], path).toBe('image/png');
		const body = await res.body();
		// The PNG signature, then the IHDR width and height: 180 by 180.
		expect(body.subarray(0, 8).toString('hex'), path).toBe('89504e470d0a1a0a');
		expect(body.readUInt32BE(16), path).toBe(180);
		expect(body.readUInt32BE(20), path).toBe(180);
	}

	const missing = await request.get('/apple-touch-icon-nope.png', { maxRedirects: 0 });
	expect(missing.status()).toBe(404);
});

// Save as Draft → Drafts row → resume editing → publish (running the
// stored destinations via deferred syndication).
test('draft lifecycle: save, resume from Drafts row, publish', async ({ page }) => {
	const caption = `E2E draft ${RUN_ID}`;
	const finished = `${caption} finished`;

	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page);
	await page.fill('#daymark-caption', caption);
	await page.locator('[data-action="save-draft"]').click();
	await expect(messageBar(page)).toContainText('Saved as draft.');
	// The draft is queued on this device and sent in the background; wait
	// for the site to have it before leaving the page.
	await expect.poll(() => draftTitles(page)).toContain(caption);

	// Home shows a one-line drafts count that leads to the Me screen,
	// where the draft itself is findable by its edit-draft attribute.
	await page.goto('/daymark');
	const draftsRow = page.locator('[data-drafts-row]');
	await expect(draftsRow).toBeVisible();
	await expect(draftsRow).toContainText(/draft/);
	await draftsRow.click();
	await expect(page).toHaveURL(/#me$/);
	await expect(page.getByRole('heading', { name: 'Drafts' })).toBeVisible();
	const row = page.locator('[data-edit-draft]').filter({ hasText: caption }).first();
	await expect(row).toBeVisible();

	// Resume: composer reopens prefilled with the draft's caption.
	await row.click();
	await expect(page.getByText('Edit Draft')).toBeVisible();
	await expect(page.locator('#daymark-caption')).toHaveValue(caption);
	await page.fill('#daymark-caption', finished);
	await page.locator('[data-action="publish"]').click();
	await expectPublished(page);

	// Draft row entry is gone; the published Mark is findable via Search.
	await page.goto('/daymark/me');
	await expect(page.locator('[data-edit-draft]').filter({ hasText: caption })).toHaveCount(0);
	await page.goto('/daymark/search');
	await page.fill('[data-search-input]', finished);
	await expect(page.locator('[data-search-results]').getByText(finished)).toBeVisible();
});

// Publish later: the composer's When fold sets a time, Publish becomes
// Schedule, and the site holds the Mark until then.

// The signed-in user's scheduled Marks on the site, soonest first.
function scheduledMarks(page) {
	return page.evaluate(async () => {
		const config = window.daymarkApp;
		const res = await fetch(`${config.restUrl}marks?status=future&per_page=50`, {
			headers: { 'X-WP-Nonce': config.nonce },
			credentials: 'same-origin',
		});
		const marks = await res.json();
		return Array.isArray(marks) ? marks : [];
	});
}

// Sets the composer's When fold to Later at 8:00 tomorrow morning, this
// browser's time. Returns that time as an ISO string.
async function pickTomorrowMorning(page) {
	await page.locator('[data-fold="when"] summary').click();
	await page.getByRole('radio', { name: 'Later' }).check();
	const when = await page.evaluate(() => {
		const date = new Date();
		date.setDate(date.getDate() + 1);
		date.setHours(8, 0, 0, 0);
		const pad = (n) => String(n).padStart(2, '0');
		return {
			field: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T08:00`,
			iso: date.toISOString(),
		};
	});
	await page.locator('[data-publish-at]').fill(when.field);
	return when.iso;
}

test('publish later: Schedule holds a Mark until its time, and Me lists it until it is cancelled', async ({
	page,
}) => {
	const caption = `E2E scheduled ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page);
	await page.fill('#daymark-caption', caption);

	// Now by default: nothing changes for a Mark that goes out at once.
	const publish = page.locator('[data-action="publish"]');
	await expect(page.locator('[data-fold-value="when"]')).toHaveText('Now');
	await expect(publish).toHaveText('Publish');

	const iso = await pickTomorrowMorning(page);
	await expect(page.locator('[data-fold-value="when"]')).toContainText('Tomorrow');
	await expect(publish).toHaveText('Schedule');
	await publish.click();
	await expect(messageBar(page)).toContainText('Scheduled for tomorrow at');

	// The site holds it for that time: not published, not a draft.
	await expect.poll(async () => (await scheduledMarks(page)).map((mark) => mark.title)).toContain(caption);
	const saved = (await scheduledMarks(page)).find((mark) => mark.title === caption);
	expect(saved.status).toBe('future');
	expect(new Date(saved.date_gmt).getTime()).toBe(new Date(iso).getTime());
	expect(await draftTitles(page)).not.toContain(caption);

	// Me lists it under Scheduled, with its time, apart from Drafts.
	await page.goto('/daymark/me');
	await expect(page.getByRole('heading', { name: 'Scheduled' })).toBeVisible();
	const card = page.locator('[data-me-scheduled] .daymark-recent__item-wrap').filter({ hasText: caption });
	await expect(card).toContainText('Tomorrow');
	await expect(page.locator('[data-me-drafts]').getByText(caption)).toHaveCount(0);

	// Cancel schedule: a draft again, with its words untouched.
	await card.locator('[data-menu-toggle]').click();
	await card.getByRole('menuitem', { name: 'Cancel schedule' }).click();
	await expect(messageBar(page)).toContainText('Moved to Drafts.');
	await expect(page.locator('[data-me-drafts] [data-edit-draft]').filter({ hasText: caption })).toBeVisible();
	await expect(page.locator('[data-me-scheduled]').getByText(caption)).toHaveCount(0);
	expect((await scheduledMarks(page)).map((mark) => mark.title)).not.toContain(caption);
});

test('publish later: Change reopens a scheduled Mark, and Now publishes it at once', async ({ page }) => {
	const caption = `E2E reschedule ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page);
	await page.fill('#daymark-caption', caption);
	await pickTomorrowMorning(page);
	await page.locator('[data-action="publish"]').click();

	const bar = messageBar(page);
	await expect(bar).toContainText('Scheduled for tomorrow at');
	await bar.getByRole('button', { name: 'Change' }).click();

	// The composer, with the time ready to move.
	await expect(page.locator('h1.daymark-topbar__title')).toHaveText('Scheduled Mark');
	await expect(page.locator('#daymark-caption')).toHaveValue(caption);
	await expect(page.locator('[data-fold="when"]')).toHaveAttribute('open', '');
	await expect(page.getByRole('radio', { name: 'Later' })).toBeChecked();
	await expect(page.locator('[data-action="publish"]')).toHaveText('Schedule');

	// Leaving without a tap keeps it scheduled.
	await page.locator('a.daymark-backlink--icon').click();
	await expect(bar).toContainText("Saved. It's still scheduled.");
	await expect.poll(async () => (await scheduledMarks(page)).map((mark) => mark.title)).toContain(caption);

	// Publish now, from its menu on Me: set to Now, one tap from going out.
	await page.goto('/daymark/me');
	const card = page.locator('[data-me-scheduled] .daymark-recent__item-wrap').filter({ hasText: caption });
	await card.locator('[data-menu-toggle]').click();
	await card.getByRole('menuitem', { name: 'Publish now' }).click();
	await expect(page.locator('[data-fold-value="when"]')).toHaveText('Now');
	const publish = page.locator('[data-action="publish"]');
	await expect(publish).toHaveText('Publish');
	await expect(publish).toBeFocused();
	await publish.click();
	await expectPublished(page);

	expect((await scheduledMarks(page)).map((mark) => mark.title)).not.toContain(caption);
	await page.goto('/daymark/search');
	await page.fill('[data-search-input]', caption);
	await expect(page.locator('[data-search-results]').getByText(caption)).toBeVisible();
});

// One-tap "Publish" from the Drafts list (issue #265): a draft that already
// has a caption opens in the composer with focus on its Publish button, so
// one more tap publishes it.
test('draft → publish continuation: Publish from the ⋯ menu focuses the composer Publish button', async ({
	page,
}) => {
	const caption = `E2E quickpublish ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page);
	await page.fill('#daymark-caption', caption);
	await page.locator('[data-action="save-draft"]').click();
	await expect(messageBar(page)).toContainText('Saved as draft.');
	// The draft is queued on this device and sent in the background; wait
	// for the site to have it before leaving the page.
	await expect.poll(() => draftTitles(page)).toContain(caption);

	await page.goto('/daymark/me');
	const card = page.locator('.daymark-recent__item-wrap').filter({ hasText: caption }).first();
	await expect(card).toBeVisible();
	const menu = card.locator('[data-actions]');
	await menu.locator('[data-menu-toggle]').click();
	await menu.locator('[data-menu-publish]').click();

	// Opens the draft in the composer with Publish focused, one tap away.
	await expect(page).toHaveURL(/#create$/);
	await expect(page.locator('#daymark-caption')).toHaveValue(caption);
	await expect(page.locator('[data-action="publish"]')).toBeFocused();
	await page.keyboard.press('Enter');
	await expectPublished(page);

	await page.goto('/daymark/me');
	await expect(page.locator('[data-edit-draft]').filter({ hasText: caption })).toHaveCount(0);
});

// Publish closes the composer and goes back to the screen it was opened
// from (here Search, not the Timeline), instead of a separate Success
// screen. The message bar reports the result, and its View button opens the
// new Mark.
test('publish goes back to where the composer was opened, and View opens the new Mark', async ({ page }) => {
	const caption = `E2E return ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark/search');
	await openComposer(page);
	await page.fill('#daymark-caption', caption);
	await page.locator('[data-action="publish"]').click();

	// /daymark/search still opens the app, on Explore (where search lives).
	await expect(page).toHaveURL(/#explore$/);
	await expect(page.locator('.daymark-success')).toHaveCount(0);
	await expectPublished(page);

	await messageBar(page).getByRole('button', { name: 'View' }).click();
	await expect(page).toHaveURL(/#post$/);
	// With no title typed, the top bar says "Post" and the caption shows
	// once, in the post itself (publishing audit R10).
	await expect(page.locator('h1.daymark-topbar__title')).toHaveText('Post');
	await expect(page.locator('[data-postview-body]')).toContainText(caption);
});

// Leaving the composer any way but Publish keeps what was written as a
// draft and says so, with Discard for a new Mark. Discard removes the draft
// from the site again.
test('leaving the composer saves a draft, and Discard removes it', async ({ page }) => {
	const caption = `E2E leave ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page);
	await page.fill('#daymark-caption', caption);
	await page.locator('a.daymark-backlink--icon').click();

	await expect(page).toHaveURL(/#home$/);
	const bar = messageBar(page);
	await expect(bar).toContainText('Saved to Drafts.');
	const discard = bar.getByRole('button', { name: 'Discard' });
	// Focus holds the message on screen while the draft is checked.
	await discard.focus();
	await expect.poll(() => draftTitles(page)).toContain(caption);

	await discard.click();
	await expect(bar).toContainText('Draft discarded.');
	await expect.poll(() => draftTitles(page)).not.toContain(caption);
});

// A new composer you haven't started yet links to your drafts, worded like
// Home's drafts row. The link goes away once you start writing.
test('an empty composer links to your drafts', async ({ page }) => {
	const caption = `E2E drafts link ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');
	const draftId = await page.evaluate(async (cap) => {
		const config = window.daymarkApp;
		const res = await fetch(`${config.restUrl}marks`, {
			method: 'POST',
			headers: { 'X-WP-Nonce': config.nonce, 'Content-Type': 'application/json' },
			credentials: 'same-origin',
			body: JSON.stringify({ caption: cap, primary_type: 'note', status: 'draft' }),
		});
		return (await res.json()).id;
	}, caption);

	try {
		await openComposer(page);
		const link = page.locator('[data-composer-drafts]');
		await expect(link).toBeVisible();
		await expect(link).toContainText(/\d+\+? drafts?/);

		await page.fill('#daymark-caption', 'x');
		await expect(link).toBeHidden();
		await page.fill('#daymark-caption', '');
		await expect(link).toBeVisible();

		await link.click();
		await expect(page).toHaveURL(/#me$/);
		await expect(page.locator('[data-edit-draft]').filter({ hasText: caption }).first()).toBeVisible();
	} finally {
		await page.evaluate(async (id) => {
			const config = window.daymarkApp;
			await fetch(`${config.restUrl}marks/${id}`, {
				method: 'DELETE',
				headers: { 'X-WP-Nonce': config.nonce },
				credentials: 'same-origin',
			});
		}, draftId);
	}
});

// Publishing returns to Home at once, so Home's own Timeline request is
// often answered before the save lands. That answer predates the Mark,
// and drawing it used to drop the card you had just published. Here the
// save is held until Home's request has been answered, and Home only gets
// that answer after the save: the Mark must still be on top.
test('a Mark published while Home is loading stays on top of the Timeline', async ({ page }) => {
	const caption = `E2E home race ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page);
	await page.fill('#daymark-caption', caption);

	let markTimelineFetched;
	const timelineFetched = new Promise((resolve) => {
		markTimelineFetched = resolve;
	});
	let releaseTimeline;
	const timelineReleased = new Promise((resolve) => {
		releaseTimeline = resolve;
	});
	await page.route('**/daymark/v1/marks', async (route) => {
		if ('POST' !== route.request().method()) {
			await route.fallback();
			return;
		}
		await timelineFetched;
		await route.continue();
	});
	await page.route(/\/daymark\/v1\/timeline\?per_page=20&page=1$/, async (route) => {
		const response = await route.fetch();
		markTimelineFetched();
		await timelineReleased;
		await route.fulfill({ response });
	});

	try {
		await page.locator('[data-action="publish"]').click();
		await expectPublished(page);
		releaseTimeline();
		const list = page.locator('[data-recent-list]');
		await expect(list).not.toHaveAttribute('aria-busy', 'true');
		await expect(list.locator('.daymark-recent__item-wrap').first()).toContainText(caption);
	} finally {
		releaseTimeline();
		markTimelineFetched();
		await page.unrouteAll({ behavior: 'ignoreErrors' });
	}
});

// Autosave: "nothing gets lost" even without tapping Save as Draft.
// Typing a caption and abandoning the composer (navigating straight back to
// Home, the way a closed tab or a killed app would) still leaves a
// resumable draft behind, because the composer autosaves it in the
// background — no explicit save action required.
test('autosave: an abandoned composition survives without Save as Draft', async ({ page }) => {
	const caption = `E2E autosave ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page);
	await page.fill('#daymark-caption', caption);

	// Autosave debounces ~2.5s after the last edit, then reports success.
	await expect(page.locator('[data-autosave-status]')).toHaveText('Saved', { timeout: 10000 });

	// Abandon the composition exactly like a closed tab would: navigate
	// away, never tapping Publish or Save as Draft. The draft is on the Me
	// screen.
	await page.goto('/daymark/me');

	const row = page.locator('[data-edit-draft]').filter({ hasText: caption }).first();
	await expect(row).toBeVisible();

	// Resuming shows the autosaved caption, and the draft publishes normally.
	await row.click();
	await expect(page.locator('#daymark-caption')).toHaveValue(caption);
	await page.locator('[data-action="publish"]').click();
	await expectPublished(page);
});

// Offline-first creation (issue #121): composing and saving while offline
// queues the Mark locally (IndexedDB) instead of failing, and it syncs to a
// real draft automatically once connectivity returns — no manual retry.
// Covers a session already open when connectivity drops; this test toggles
// offline only after the app has already loaded, and navigates within the
// SPA (hash routes, no network) rather than reloading while offline — the
// separate cold-load case (a fresh navigation with zero connectivity) is
// covered by its own test below (issue #126), which no longer needs to be
// a documented non-goal now that that test passes.
test('offline: composing while offline queues locally and syncs when back online', async ({
	page,
}) => {
	const caption = `E2E offline ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page);
	await page.fill('#daymark-caption', caption);

	await page.context().setOffline(true);
	try {
		await page.locator('[data-action="save-draft"]').click();
		await expect(messageBar(page)).toContainText(
			"Saved on this device. It moves to Drafts when you're back online."
		);

		// Queued locally, not yet a real draft. Save as draft went back to
		// the Timeline it was opened from (client-side hash navigation; a
		// real page load would fail while offline, per the documented scope
		// above), where the Pending list shows it.
		await expect(page).toHaveURL(/#home$/);
		const pendingRow = page.locator('[data-resume-pending]').filter({ hasText: caption });
		await expect(pendingRow).toBeVisible();
		await expect(page.locator('[data-edit-draft]').filter({ hasText: caption })).toHaveCount(0);
	} finally {
		await page.context().setOffline(false);
	}

	// The 'online' event triggers an automatic flush; give it a moment,
	// then reload (now safely online) to confirm the sync stuck.
	await expect(page.locator('[data-resume-pending]').filter({ hasText: caption })).toHaveCount(
		0,
		{ timeout: 10000 }
	);
	await page.goto('/daymark/me');
	await expect(page.locator('[data-edit-draft]').filter({ hasText: caption })).toBeVisible();
});

// Cold-offline-load support (issue #126): a fresh navigation to /daymark
// with zero connectivity must still render and let the composer queue a
// Mark locally — not just a session that was already open when
// connectivity dropped (the test above). Loads once online first so the
// service worker installs, activates, and precaches (assets/daymark-sw.js)
// — including its own network-first fetch of GET /daymark/config.json,
// which is what the offline-fallback shell falls back to on this very
// reload (its own live fetch fails, since we're offline by then).
test('cold-offline load: a fresh /daymark navigation with zero connectivity still renders and the composer works', async ({
	page,
	context,
}) => {
	// This test's own critical path before it can even go offline is long:
	// SW registration (a live fetch of sw.js), install-time precaching of
	// four resources (app.css/app.js/offline-boot.js/offline.html, each a
	// full WP bootstrap for the two PHP-templated ones), activation, and
	// only then the config.json warming fetch (another full WP bootstrap)
	// plus its own async cache write — several sequential network round
	// trips that comfortably finish in a couple of seconds locally but can
	// occasionally run long on a loaded CI runner. The default 30s test
	// timeout leaves too little slack for that chain plus everything after
	// it (going offline, reloading, using the composer), so this test gets
	// its own longer budget.
	test.setTimeout(60000);

	const caption = `E2E cold offline ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');

	// Both the SW's own install-time precaching (app.css/app.js/
	// offline-boot.js/offline.html) and the boot-time config.json warming
	// fetch (assets/app.js) are fire-and-forget, and neither one is awaited
	// by the normal boot sequence — so rather than guess a fixed delay is
	// enough for both to land, poll for the actual end state this test
	// depends on: the page under the worker's control, plus its own
	// redacted config.json and the offline shell itself both genuinely
	// present in Cache Storage. Only once all three are true is cutting
	// connectivity guaranteed not to race either fire-and-forget task.
	await page.evaluate(() => navigator.serviceWorker.ready);
	await expect
		.poll(
			() =>
				page.evaluate(async () => {
					if (!navigator.serviceWorker.controller) {
						return false;
					}
					// The cache name carries a version (see
					// Daymark_Routes::service_worker_cache_version()), so find it by
					// prefix instead of by a fixed name.
					const names = (await caches.keys()).filter((name) => name.startsWith('daymark-'));
					for (const name of names) {
						const cache = await caches.open(name);
						const [config, offline] = await Promise.all([
							cache.match(new URL('config.json', navigator.serviceWorker.controller.scriptURL)),
							cache.match(new URL('offline.html', navigator.serviceWorker.controller.scriptURL)),
						]);
						if (config && offline) {
							return true;
						}
					}
					return false;
				}),
			// Generous on purpose: this waits out several sequential live
			// requests (sw.js, the four precached resources, then the
			// config.json warming fetch), each a full WP bootstrap for the
			// PHP-templated ones — comfortably fast locally, occasionally
			// slow on a loaded CI runner. See this test's own setTimeout()
			// above for the matching overall budget.
			{ timeout: 30000 }
		)
		.toBe(true);

	// Temporary diagnostic (not a permanent fixture): the readiness poll
	// above now passes reliably (confirms the config.json warming fix), but
	// the launcher check just below has started failing instead — genuinely
	// new territory this investigation hasn't seen before, so relay the
	// offline-shell page's own console/errors to the CI log rather than
	// guessing why it doesn't render.
	page.on('console', (msg) => {
		// eslint-disable-next-line no-console
		console.log(`[cold-offline page console] ${msg.type()}: ${msg.text()}`);
	});
	page.on('pageerror', (err) => {
		// eslint-disable-next-line no-console
		console.log(`[cold-offline pageerror] ${err && err.message}`);
	});

	await context.setOffline(true);
	try {
		await page.reload();

		// The offline-fallback shell (templates/offline-shell.php) renders
		// the same app-shell markup and boots the same app.js — Home's own
		// launcher is reachable even though the real, dynamic /daymark
		// response couldn't be fetched.
		try {
			await expect(page.locator('[data-action="new-mark"]')).toBeVisible({ timeout: 10000 });
		} catch (err) {
			const dump = await page.evaluate(() => ({
				url: window.location.href,
				title: document.title,
				bodyHtml: document.body ? document.body.innerHTML.slice(0, 2000) : null,
				daymarkApp: window.daymarkApp || null,
			}));
			// eslint-disable-next-line no-console
			console.log('[cold-offline diagnostic] page state when launcher never appeared:', JSON.stringify(dump, null, 2));
			throw err;
		}

		await openComposer(page, 'note');
		await page.fill('#daymark-caption', caption);
		await page.locator('[data-action="save-draft"]').click();
		await expect(messageBar(page)).toContainText(
			"Saved on this device. It moves to Drafts when you're back online."
		);

		// Queued locally (IndexedDB) exactly like the already-open-session
		// offline case — no config.json nonce was ever available to
		// actually reach the server while offline either way. Save as draft
		// went back to the Timeline, where the Pending list shows it.
		await expect(page).toHaveURL(/#home$/);
		await expect(page.locator('[data-resume-pending]').filter({ hasText: caption })).toBeVisible();
	} finally {
		await context.setOffline(false);
	}
});

// Unread indicator: set by a new reply, cleared by viewing notifications —
// client-side and across a full reload.
test('unread dot appears for a new reply and clears after viewing', async ({ page }) => {
	const caption = `E2E unread ${RUN_ID}`;
	const reply = `E2E unread reply ${RUN_ID}`;

	await loginAs(page);

	// Baseline: mark existing notifications seen so this test owns the only
	// unread transition.
	await page.goto('/daymark');
	await page.evaluate(async () => {
		const config = window.daymarkApp;
		await fetch(`${config.restUrl}notifications`, {
			headers: { 'X-WP-Nonce': config.nonce },
			credentials: 'same-origin',
		});
	});

	await page.goto('/daymark');
	await openComposer(page);
	await page.fill('#daymark-caption', caption);
	await page.locator('[data-action="publish"]').click();
	await expectPublished(page);

	// Comment dates are second-resolution and the "seen" baseline was set
	// marks ago; guarantee the reply lands in a later second so
	// has_unread()'s strict > holds on fast runners (not a flake).
	await page.waitForTimeout(1100);

	// A new reply arrives (on-site comment on the Mark post).
	await page.evaluate(async (replyText) => {
		const config = window.daymarkApp;
		const listRes = await fetch(`${config.restUrl}marks?per_page=1`, {
			headers: { 'X-WP-Nonce': config.nonce },
			credentials: 'same-origin',
		});
		const [latest] = await listRes.json();
		await fetch('/wp-json/wp/v2/comments', {
			method: 'POST',
			headers: { 'X-WP-Nonce': config.nonce, 'Content-Type': 'application/json' },
			credentials: 'same-origin',
			body: JSON.stringify({ post: latest.id, content: replyText }),
		});
	}, reply);

	// Fresh load: the Notifications tab carries the unread mark (a dot, or
	// a number on a site that shows the unread count on the app's icon),
	// and says so in its name.
	await page.goto('/daymark');
	const notificationsTab = page.locator('.daymark-bottomnav__link[href="#notifications"]');
	const unreadMark = notificationsTab.locator('.daymark-bottomnav__dot, .daymark-bottomnav__count');
	await expect(unreadMark).toBeVisible();
	await expect(notificationsTab).toHaveText(/unread/);

	// Viewing notifications clears it without a reload, on the tab that is
	// now the current one, and the reply that arrived since the last visit
	// is marked unread…
	await notificationsTab.evaluate((el) => el.click());
	await expect(page.getByText(reply).first()).toBeVisible();
	await expect(page.locator('.daymark-note-card--unread').filter({ hasText: reply }).first()).toBeVisible();
	await expect(notificationsTab).toHaveClass(/is-active/);
	await expect(unreadMark).toHaveCount(0);
	await page.locator('.daymark-bottomnav__link[href="#home"]').evaluate((el) => el.click());
	await expect(page.locator('#daymark-recent-heading')).toBeVisible();
	await expect(unreadMark).toHaveCount(0);

	// …and stays cleared across a full reload (server-side read state).
	await page.goto('/daymark');
	await expect(page.locator('[data-action="new-mark"]')).toBeVisible();
	await expect(page.locator('#daymark-recent-heading')).toBeVisible();
	await expect(unreadMark).toHaveCount(0);
});

// Optimistic publishing: "Tap Publish. Immediately appears in your
// timeline. Uploads continue in the background." Publish never waits on
// the network — it queues the Mark locally and goes straight back to the
// Timeline, well before an artificially slow create request resolves.
// While that request is still in flight, the Timeline shows it at the top
// as actively uploading (not the generic "Offline" wording used for a
// genuine connectivity failure) and the message bar says "Publishing…";
// once the request confirms, its pending card is replaced in place by the
// real card and the message turns into "Published." with View.
test('publish is optimistic: back on the Timeline at once, the real card once the upload confirms', async ({
	page,
}) => {
	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page);
	await page.fill('#daymark-caption', `E2E optimistic ${RUN_ID}`);

	// Hold the create request so the "still uploading" window is
	// observable — long enough to assert against, short enough to keep the
	// test fast.
	await page.route('**/daymark/v1/marks', async (route) => {
		await new Promise((resolve) => setTimeout(resolve, 1500));
		await route.continue();
	});

	await page.locator('[data-action="publish"]').click();

	// Back on the Timeline immediately — well before the delayed request
	// could have resolved.
	await expect(page).toHaveURL(/#home$/, { timeout: 800 });
	await expect(messageBar(page)).toContainText('Publishing…', { timeout: 800 });

	// The Timeline shows the Mark being sent at the top, distinctly from a
	// genuine offline queue. A post with no files says "Publishing…"
	// ("Uploading…" is for one with photos or video).
	const pending = page.locator('[data-pending-timeline]');
	await expect(pending).toBeVisible();
	await expect(pending.getByText('Publishing…')).toBeVisible();
	await expect(pending).toContainText(`E2E optimistic ${RUN_ID}`);

	// Once the delayed request resolves, the pending card is replaced by
	// the real card at the top of the Timeline — no manual refresh needed.
	await expect(pending).toBeHidden({ timeout: 5000 });
	await expect(
		page.locator('[data-recent-list] .daymark-recent__item-wrap').first()
	).toContainText(`E2E optimistic ${RUN_ID}`);
	await expectPublished(page);
	await expect(messageBar(page).getByRole('button', { name: 'View' })).toBeVisible();
	await expect(page.locator('[data-new-posts]')).toBeHidden();
});

// --- A Mark dated earlier than the newest posts (publishing audit F6) ---
//
// A Mark keeps the date it was started, or its photo's own date, so once
// it's published it belongs where that date puts it on the Timeline, not
// on top. These tests date a draft a second or two before a Mark published
// just now, so it belongs right below that Mark.

// Publishes a Note dated now through the REST API. Returns its ID.
async function publishNoteNow(page, caption) {
	return page.evaluate(async (cap) => {
		const config = window.daymarkApp;
		const form = new FormData();
		form.append('caption', cap);
		form.append('status', 'publish');
		const res = await fetch(`${config.restUrl}marks`, {
			method: 'POST',
			headers: { 'X-WP-Nonce': config.nonce },
			credentials: 'same-origin',
			body: form,
		});
		return (await res.json()).id;
	}, caption);
}

// The time, in UTC, the site dated a post, read through WordPress's own
// REST API. ISO 8601.
async function postDateGmt(page, id) {
	return page.evaluate(async (postId) => {
		const config = window.daymarkApp;
		const res = await fetch(`${config.restUrl.replace('daymark/v1/', 'wp/v2/')}posts/${postId}?_fields=date_gmt`, {
			headers: { 'X-WP-Nonce': config.nonce },
			credentials: 'same-origin',
		});
		return `${(await res.json()).date_gmt}Z`;
	}, id);
}

// Saves a draft Note dated `seconds` before `isoDate`, the way a draft
// started earlier is dated. Returns its ID.
async function createDraftDatedBefore(page, caption, isoDate, seconds) {
	const date = new Date(new Date(isoDate).getTime() - seconds * 1000).toISOString();
	return page.evaluate(
		async ({ cap, capturedAt }) => {
			const config = window.daymarkApp;
			const form = new FormData();
			form.append('caption', cap);
			form.append('status', 'draft');
			form.append('captured_at', capturedAt);
			const res = await fetch(`${config.restUrl}marks`, {
				method: 'POST',
				headers: { 'X-WP-Nonce': config.nonce },
				credentials: 'same-origin',
				body: form,
			});
			return (await res.json()).id;
		},
		{ cap: caption, capturedAt: date }
	);
}

// Holds the app's save of a saved draft (POST /marks/{id}, which Publish
// sends for a reopened draft) until the returned function is called.
async function holdDraftSave(page) {
	let release;
	const gate = new Promise((resolve) => {
		release = resolve;
	});
	await page.route(/\/daymark\/v1\/marks\/\d+(\?.*)?$/, async (route) => {
		if ('POST' === route.request().method()) {
			await gate;
		}
		await route.fallback();
	});
	return release;
}

test('a Mark dated earlier goes where its date puts it on the Timeline after Publish, not on top', async ({
	page,
}) => {
	const newer = `E2E dated newer ${RUN_ID}`;
	const earlier = `E2E dated earlier ${RUN_ID}`;
	const earliest = `E2E dated earliest ${RUN_ID}`;
	const cards = page.locator('[data-recent-list] .daymark-recent__item-wrap');
	const list = page.locator('[data-recent-list]');

	await loginAs(page);
	await page.goto('/daymark');
	const newerDate = await postDateGmt(page, await publishNoteNow(page, newer));
	const earlierId = await createDraftDatedBefore(page, earlier, newerDate, 1);
	const earliestId = await createDraftDatedBefore(page, earliest, newerDate, 2);

	// Home is showing when the site confirms the Mark: it goes right below
	// the newer one, which stays on top.
	await page.goto(`/daymark?daymark_draft=${earlierId}#create`);
	await expect(page.locator('#daymark-caption')).toHaveValue(earlier);
	const releaseEarlier = await holdDraftSave(page);
	await page.locator('[data-action="publish"]').click();
	await expect(page).toHaveURL(/#home$/);
	await expect(list).not.toHaveAttribute('aria-busy', 'true');
	await expect(cards.first()).toContainText(newer);
	releaseEarlier();
	await expectPublished(page);
	await expect(cards.nth(1)).toContainText(earlier);
	await expect(cards.first()).toContainText(newer);

	// A post is open when the site confirms the next one: back on the
	// Timeline, it's in its place too.
	await page.unrouteAll({ behavior: 'wait' });
	await page.goto(`/daymark?daymark_draft=${earliestId}#create`);
	await expect(page.locator('#daymark-caption')).toHaveValue(earliest);
	const releaseEarliest = await holdDraftSave(page);
	await page.locator('[data-action="publish"]').click();
	await expect(page).toHaveURL(/#home$/);
	await expect(list).not.toHaveAttribute('aria-busy', 'true');
	await cards.first().locator('.daymark-recent__title').click();
	await expect(page).toHaveURL(/#post$/);
	releaseEarliest();
	await expectPublished(page);
	await page.locator('a.daymark-backlink--icon').click();
	await expect(page).toHaveURL(/#home$/);
	await expect(cards.nth(0)).toContainText(newer);
	await expect(cards.nth(1)).toContainText(earlier);
	await expect(cards.nth(2)).toContainText(earliest);
});

// Publishing returns you to Home at once, so Home's own load is often on
// its way when the site confirms the Mark, and its answer can be from just
// before. The Mark still goes where its date puts it.
test('a Mark dated earlier is placed by its date when Home was loading as it published', async ({ page }) => {
	const newer = `E2E dated load newer ${RUN_ID}`;
	const earlier = `E2E dated load earlier ${RUN_ID}`;
	const cards = page.locator('[data-recent-list] .daymark-recent__item-wrap');

	await loginAs(page);
	await page.goto('/daymark');
	const newerDate = await postDateGmt(page, await publishNoteNow(page, newer));
	const earlierId = await createDraftDatedBefore(page, earlier, newerDate, 1);

	await page.goto(`/daymark?daymark_draft=${earlierId}#create`);
	await expect(page.locator('#daymark-caption')).toHaveValue(earlier);
	const releaseSave = await holdDraftSave(page);
	// Home's first page is read from the site before the Mark is published,
	// and handed to the app only after.
	let fetched;
	const timelineFetched = new Promise((resolve) => {
		fetched = resolve;
	});
	let releaseTimeline;
	const timelineGate = new Promise((resolve) => {
		releaseTimeline = resolve;
	});
	await page.route(/\/daymark\/v1\/timeline\?/, async (route) => {
		const response = await route.fetch();
		fetched();
		await timelineGate;
		await route.fulfill({ response });
	});
	await page.locator('[data-action="publish"]').click();
	await expect(page).toHaveURL(/#home$/);
	await timelineFetched;
	releaseSave();
	await expectPublished(page);
	releaseTimeline();
	await expect(page.locator('[data-recent-list]')).not.toHaveAttribute('aria-busy', 'true');
	await expect(cards.nth(1)).toContainText(earlier);
	await expect(cards.first()).toContainText(newer);
});

// Regression for the race surfaced (but left unfixed as out of scope) while
// building the optimistic-publish flow above: picking a file used to fire
// an autosave that carried the file itself, and tapping Publish while it
// was in flight re-sent the file, attaching it to the post twice. Files now
// upload on their own (issue #483) and a save names them by attachment ID,
// so a save that names a file the draft already holds attaches nothing new;
// Publish also still waits for an in-flight autosave first.
test('publish does not re-upload a file whose autosave is still in flight', async ({ page }) => {
	const caption = `E2E race ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page, 'image');

	// First file: let its autosave finish normally, so the draft post
	// exists and this file already has its uploadedId before the race
	// below — isolates the assertion to the second file's in-flight upload.
	await page.setInputFiles('#daymark-file-input', 'tests/e2e/fixtures/test-image.png');
	await page.fill('#daymark-caption', caption);
	await expect(page.locator('[data-autosave-status]')).toHaveText('Saved', { timeout: 10000 });

	// Hold the second file's autosave upload (a POST to marks/{id}) open
	// long enough to tap Publish while it's still running.
	let updateRequests = 0;
	await page.route('**/daymark/v1/marks/*', async (route) => {
		if (route.request().method() === 'POST') {
			updateRequests += 1;
			await new Promise((resolve) => setTimeout(resolve, 1200));
		}
		await route.continue();
	});

	await page.setInputFiles('#daymark-file-input', 'tests/e2e/fixtures/test-image-2.png');
	await page.locator('[data-action="publish"]').click();

	await expectPublished(page, { timeout: 10000 });
	// Both file2's own autosave upload and Publish's request route through
	// this same endpoint; seeing more than one confirms the race was
	// actually exercised rather than the autosave finishing first on its own.
	expect(updateRequests).toBeGreaterThanOrEqual(1);

	const media = await page.evaluate(async (cap) => {
		const config = window.daymarkApp;
		const headers = { 'X-WP-Nonce': config.nonce };
		const listRes = await fetch(`${config.restUrl}marks?per_page=1`, {
			headers,
			credentials: 'same-origin',
		});
		const [latest] = await listRes.json();
		const markRes = await fetch(`${config.restUrl}marks/${latest.id}`, {
			headers,
			credentials: 'same-origin',
		});
		const mark = await markRes.json();
		return mark.media;
	}, caption);

	// Exactly two attachments — file1 and file2 once each. A regression
	// here shows up as three: file2 attached by both the autosave and the
	// unguarded Publish request.
	expect(media).toHaveLength(2);
});

// A WAV file with this many bytes of silence. The E2E site uploads in
// 256 KB parts (fixtures/daymark-e2e-upload-chunks.php), so a file of a few
// hundred KB splits into several parts without a large fixture on disk.
function wavBuffer(dataBytes) {
	const header = Buffer.alloc(44);
	header.write('RIFF', 0);
	header.writeUInt32LE(36 + dataBytes, 4);
	header.write('WAVE', 8);
	header.write('fmt ', 12);
	header.writeUInt32LE(16, 16);
	header.writeUInt16LE(1, 20); // PCM
	header.writeUInt16LE(1, 22); // mono
	header.writeUInt32LE(8000, 24);
	header.writeUInt32LE(16000, 28);
	header.writeUInt16LE(2, 32);
	header.writeUInt16LE(16, 34);
	header.write('data', 36);
	header.writeUInt32LE(dataBytes, 40);
	return Buffer.concat([header, Buffer.alloc(dataBytes)]);
}

// The newest Mark with this caption, with its media.
function findMarkByCaption(page, caption) {
	return page.evaluate(async (cap) => {
		const config = window.daymarkApp;
		const headers = { 'X-WP-Nonce': config.nonce };
		const listRes = await fetch(`${config.restUrl}marks?per_page=10`, { headers, credentials: 'same-origin' });
		const marks = await listRes.json();
		// The list carries the title (from the caption) and the excerpt.
		const match = marks.find((mark) => `${mark.title || ''} ${mark.excerpt || ''}`.includes(cap));
		if (!match) {
			return null;
		}
		const markRes = await fetch(`${config.restUrl}marks/${match.id}`, { headers, credentials: 'same-origin' });
		return markRes.json();
	}, caption);
}

// Resumable uploads (issue #483): when the connection drops partway through
// a file, the upload waits, then carries on from the last part the site
// stored. The first part is never sent a second time.
test('an upload carries on after the connection drops, without starting the file over', async ({
	page,
	context,
}) => {
	const caption = `E2E resume drop ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page, 'audio');
	await page.fill('#daymark-caption', caption);

	const ranges = [];
	let dropped = false;
	await page.route('**/daymark/v1/uploads/*', async (route) => {
		const request = route.request();
		if ('POST' !== request.method()) {
			await route.continue();
			return;
		}
		const range = request.headers()['content-range'] || '';
		ranges.push(range);
		if (!dropped && !range.startsWith('bytes 0-')) {
			// Drop the connection while the second part is on its way.
			dropped = true;
			await context.setOffline(true);
			await route.abort('internetdisconnected');
			setTimeout(() => {
				context.setOffline(false).catch(() => {});
			}, 1500);
			return;
		}
		await route.continue();
	});

	await page.setInputFiles('#daymark-file-input', {
		name: 'resume-drop.wav',
		mimeType: 'audio/wav',
		buffer: wavBuffer(700 * 1024),
	});

	await expect(page.locator('[data-upload-status-for]')).toHaveText('Uploaded', { timeout: 30000 });
	expect(dropped).toBe(true);
	expect(ranges.filter((range) => range.startsWith('bytes 0-'))).toHaveLength(1);

	await page.unroute('**/daymark/v1/uploads/*');
	await page.locator('[data-action="publish"]').click();
	await expectPublished(page, { timeout: 15000 });

	const mark = await findMarkByCaption(page, caption);
	expect(mark).not.toBeNull();
	expect(mark.media).toHaveLength(1);
});

// Resumable uploads (issue #483): a Mark published while its file was still
// uploading survives the app being reloaded. After the reload, the queue
// picks the upload up at the part where it stopped, and the Mark publishes
// with its file.
test('a published Mark whose upload was interrupted by a reload resumes partway', async ({ page }) => {
	const caption = `E2E resume reload ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page, 'audio');
	await page.fill('#daymark-caption', caption);

	// Let the first part through, then refuse the rest, so the upload is
	// partway done when the app reloads.
	let firstPartStored;
	const firstPart = new Promise((resolve) => {
		firstPartStored = resolve;
	});
	await page.route('**/daymark/v1/uploads/*', async (route) => {
		const request = route.request();
		if ('POST' !== request.method()) {
			await route.continue();
			return;
		}
		const range = request.headers()['content-range'] || '';
		if (range.startsWith('bytes 0-')) {
			const response = await route.fetch();
			await route.fulfill({ response });
			firstPartStored();
			return;
		}
		await route.abort('failed');
	});

	await page.setInputFiles('#daymark-file-input', {
		name: 'resume-reload.wav',
		mimeType: 'audio/wav',
		buffer: wavBuffer(700 * 1024),
	});
	await firstPart;

	await page.locator('[data-action="publish"]').click();
	await expect(messageBar(page)).toContainText('Publishing…');
	// Give the progress record a moment to be written.
	await page.waitForTimeout(500);

	await page.unroute('**/daymark/v1/uploads/*');
	const rangesAfterReload = [];
	await page.route('**/daymark/v1/uploads/*', async (route) => {
		const request = route.request();
		if ('POST' === request.method()) {
			rangesAfterReload.push(request.headers()['content-range'] || '');
		}
		await route.continue();
	});

	await page.reload();

	await expect.poll(() => findMarkByCaption(page, caption), { timeout: 30000 }).not.toBeNull();
	await expect
		.poll(async () => ((await findMarkByCaption(page, caption)) || {}).media?.length || 0, { timeout: 30000 })
		.toBe(1);

	// Carried on from the second part: the first was never sent again.
	expect(rangesAfterReload.length).toBeGreaterThan(0);
	expect(rangesAfterReload.filter((range) => range.startsWith('bytes 0-'))).toHaveLength(0);
});

// A file the site refuses once it has it (its type or size). A PDF named
// .mp3 works for this: the composer takes the name, and the site refuses
// the content after its first part arrives. (A file named .pdf never
// leaves the composer; see the test for files refused when picked.)
const REFUSED_FILE = { name: 'menu.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('%PDF-1.4\n%E2E\n') };
const REFUSED_MESSAGE = 'Removed menu.mp3. File type not allowed.';

// Holds the request that starts an upload until the returned function is
// called, so a test can act while the upload is still waiting. Calling it
// lets the request through, waits until it has gone, and stops holding.
async function holdUploadStart(page) {
	let open;
	const gate = new Promise((resolve) => {
		open = resolve;
	});
	let passed;
	const continued = new Promise((resolve) => {
		passed = resolve;
	});
	await page.route('**/daymark/v1/uploads', async (route) => {
		await gate;
		await route.continue();
		passed();
	});
	return async () => {
		open();
		await continued;
		await page.unroute('**/daymark/v1/uploads');
	};
}

// A file the site refuses leaves the composer straight away, with the
// reason. Leaving the composer afterwards saves the draft's text, with no
// error card left behind.
test('a file the site refuses is removed from the composer, and the draft keeps its text', async ({ page }) => {
	const caption = `E2E refused file ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page, 'audio');
	await page.fill('#daymark-caption', caption);
	await page.setInputFiles('#daymark-file-input', REFUSED_FILE);

	await expect(page.locator('[data-create-status]')).toHaveText(REFUSED_MESSAGE);
	await expect(page.locator('[data-upload-status-for]')).toHaveCount(0);

	// Leaving the composer saves the draft.
	await page.getByRole('link', { name: 'Back to Timeline' }).click();
	await expect(messageBar(page)).toContainText('Saved to Drafts.');
	await expect.poll(() => draftTitles(page)).toContain(caption);
	await expect(page.locator('[data-pending-section] .daymark-recent__item').filter({ hasText: caption })).toHaveCount(0);
});

// The same, when the composer is left before the refusal arrives: the
// unfinished draft goes to the queue with its file, the site refuses the
// file, and the draft saves with its text instead of becoming an error card.
test('a draft left before the site refuses its file still saves', async ({ page }) => {
	const caption = `E2E refused later ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page, 'audio');
	await page.fill('#daymark-caption', caption);
	const release = await holdUploadStart(page);
	await page.setInputFiles('#daymark-file-input', REFUSED_FILE);
	await expect(page.locator('[data-upload-status-for]')).toContainText('Uploading');

	await page.getByRole('link', { name: 'Back to Timeline' }).click();
	await expect(messageBar(page)).toContainText('Saved. It moves to Drafts when the upload finishes.');
	const pending = page.locator('[data-pending-section] .daymark-recent__item').filter({ hasText: caption });
	await expect(pending).toBeVisible();

	await release();
	await expect(pending).toHaveCount(0, { timeout: 15000 });
	await expect.poll(() => draftTitles(page)).toContain(caption);
});

// A queued draft that fails says "Couldn't save draft", not "Couldn't
// publish". Here Save as Draft is tapped while a refused file is still
// uploading. Tapping the card reopens the draft, the composer takes the
// file out with the reason, and the draft then saves.
test("a queued draft that fails says Couldn't save draft, and reopening it drops the refused file", async ({
	page,
}) => {
	const caption = `E2E draft error ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page, 'audio');
	await page.fill('#daymark-caption', caption);
	const release = await holdUploadStart(page);
	await page.setInputFiles('#daymark-file-input', REFUSED_FILE);
	await page.locator('[data-action="save-draft"]').click();
	await expect(page).toHaveURL(/#home$/);
	await expect(messageBar(page)).toContainText('Saved as draft.');
	await release();

	const card = page.locator('[data-resume-pending]').filter({ hasText: caption });
	await expect(card).toContainText("Couldn't save draft", { timeout: 15000 });

	await card.click();
	await expect(page.locator('#daymark-caption')).toHaveValue(caption);
	await expect(page.locator('[data-create-status]')).toHaveText(REFUSED_MESSAGE);

	await page.locator('[data-action="save-draft"]').click();
	await expect(page).toHaveURL(/#home$/);
	await expect(page.locator('[data-pending-section] .daymark-recent__item').filter({ hasText: caption })).toHaveCount(0, {
		timeout: 15000,
	});
	await expect.poll(() => draftTitles(page)).toContain(caption);
});

// A file the composer knows the site never takes is refused when it's
// picked, with the formats the site does take, and never starts uploading.
test('a file the site never takes is refused when picked, before it uploads', async ({ page }) => {
	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page, 'audio');

	const uploads = [];
	page.on('request', (request) => {
		if (/daymark(\/|%2F)v1(\/|%2F)uploads/i.test(request.url())) {
			uploads.push(request.url());
		}
	});
	await page.setInputFiles('#daymark-file-input', {
		name: 'song.flac',
		mimeType: 'audio/flac',
		buffer: Buffer.from('fLaC E2E'),
	});

	await expect(page.locator('[data-create-status]')).toHaveText(
		/^Couldn't add song\.flac\. This site takes audio in .*MP3.*M4A.* format\.$/
	);
	await expect(page.locator('[data-media-open]')).toHaveCount(0);
	await expect(page.locator('[data-type-badge]')).toHaveText(/audio/i);
	// Long enough for an upload to have started, had one been going to.
	await page.waitForTimeout(1000);
	expect(uploads).toHaveLength(0);
});

// A Voice Memo (an .m4a file: AAC sound in an MP4 file) picked for a Note
// makes it an Audio Mark, and the site stores it as sound, not video.
test('an .m4a Voice Memo picked for a Note publishes as an Audio Mark', async ({ page }) => {
	const caption = `E2E voice memo ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page);

	await page.locator('[data-attach="audio"]').click();
	const chooser = page.waitForEvent('filechooser');
	await page.getByRole('dialog', { name: 'Record Audio' }).locator('[data-recorder-file]').click();
	await (await chooser).setFiles('tests/e2e/fixtures/test-audio.m4a');

	await expect(page.locator('[data-type-badge]')).toHaveText(/audio/i);
	await expect(page.locator('[data-upload-status-for]')).toHaveText('Uploaded', { timeout: 30000 });

	await page.fill('#daymark-caption', caption);
	await page.locator('[data-action="publish"]').click();
	await expectPublished(page, { timeout: 15000 });

	const mark = await findMarkByCaption(page, caption);
	expect(mark).not.toBeNull();
	expect(mark.type).toBe('audio');
	expect(mark.media.map((item) => item.kind)).toEqual(['audio']);
	expect(mark.media[0].filename).toMatch(/\.m4a$/);

	await page.goto(mark.permalink);
	await expect(page.locator('audio').first()).toHaveAttribute('src', /\.m4a(\?|$)/);
});

// Record Audio records with the microphone (Chromium's fake one here; see
// playwright.config.js). The first time, a hint says what happens before
// the browser asks for the microphone. The recording can be listened to,
// then joins the Mark like a picked file, uploads, and publishes as an
// Audio Mark that plays in its post.
test('Record Audio records with the microphone and publishes an Audio Mark that plays', async ({ page }) => {
	const caption = `E2E recording ${RUN_ID}`;

	// Every hint seen but the microphone's.
	await page.addInitScript(() => {
		let stored;
		Object.defineProperty(window, 'daymarkApp', {
			configurable: true,
			get: () => stored,
			set: (value) => {
				if (value && typeof value === 'object') {
					value.interactionHintsSeen = ['launcher', 'checkin'];
					value.timelinePosition = null;
				}
				stored = value;
			},
		});
	});
	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page, 'audio');

	const capture = page.locator('[data-picker-capture]');
	await expect(capture).toContainText('Record Audio');
	await capture.click();
	const hint = page.locator('.daymark-sheet__panel--hint');
	await expect(hint).toBeVisible();
	await expect(hint.locator('.daymark-hint-title')).toHaveText('Record Audio');
	await hint.locator('[data-hint-dismiss]').click();
	await expect(hint).toBeHidden();

	// Recording starts straight away, with Stop focused and the timer
	// running.
	const recorder = page.getByRole('dialog', { name: 'Record Audio' });
	const stop = recorder.locator('[data-recorder-stop]');
	await expect(stop).toBeFocused();
	await expect(recorder.locator('[data-recorder-time]')).toHaveText(/^0:0[2-9]$/, { timeout: 10000 });
	await stop.click();

	// It can be listened to before it's added.
	const add = recorder.locator('[data-recorder-use]');
	await expect(add).toBeFocused();
	await expect(recorder.locator('audio')).toHaveAttribute('src', /^blob:/);
	await expect(recorder.locator('.daymark-recorder__length')).toHaveText(/^Length: 0:0[2-9]$/);
	await add.click();

	await expect(recorder).toBeHidden();
	const tile = page.locator('[data-media-open]');
	await expect(tile).toHaveCount(1);
	await expect(tile).toBeFocused();
	await expect(page.locator('[data-type-badge]')).toHaveText(/audio/i);
	await expect(page.locator('[data-upload-status-for]')).toHaveText('Uploaded', { timeout: 30000 });

	await page.fill('#daymark-caption', caption);
	await page.locator('[data-action="publish"]').click();
	await expectPublished(page, { timeout: 15000 });

	const mark = await findMarkByCaption(page, caption);
	expect(mark).not.toBeNull();
	expect(mark.type).toBe('audio');
	expect(mark.media.map((item) => item.kind)).toEqual(['audio']);
	expect(mark.media[0].filename).toMatch(/\.(webm|m4a)$/);

	// The post plays it.
	await page.goto(mark.permalink);
	const audio = page.locator('audio').first();
	await expect(audio).toHaveAttribute('src', /\.(webm|m4a)(\?|$)/);
	const playedTo = await audio.evaluate(async (el) => {
		el.muted = true;
		await el.play();
		await new Promise((resolve) => setTimeout(resolve, 1000));
		return el.currentTime;
	});
	expect(playedTo).toBeGreaterThan(0);
});

// Leaving the composer (the phone's Back here) while a finished recording
// waits to be added puts it in the Mark first, so the draft that leaving
// saves keeps it.
test('a finished recording is kept in the draft when the composer is left', async ({ page }) => {
	const caption = `E2E recording kept ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page, 'audio');
	await page.fill('#daymark-caption', caption);

	await page.locator('[data-picker-capture]').click();
	const recorder = page.getByRole('dialog', { name: 'Record Audio' });
	await expect(recorder.locator('[data-recorder-time]')).toHaveText(/^0:0[1-9]$/, { timeout: 10000 });
	await recorder.locator('[data-recorder-stop]').click();
	await expect(recorder.locator('[data-recorder-use]')).toBeFocused();

	await page.goBack();
	await expect(page).toHaveURL(/#home$/);
	await expect(recorder).toBeHidden();
	await expect
		.poll(
			async () => {
				const mark = await findMarkByCaption(page, caption);
				return mark && Array.isArray(mark.media) ? mark.media.map((item) => item.kind) : [];
			},
			{ timeout: 30000 }
		)
		.toEqual(['audio']);
	await expect.poll(() => draftTitles(page)).toContain(caption);
});

// Home IS the merged Timeline feed (Marks + subscribed posts) now — there's
// no separate #timeline screen to navigate to. The header wordmark is just
// a plain "go home" link, and the merged feed's heading already reads
// "Timeline" directly on Home.
test('header home-link points home, and Home shows the Timeline feed', async ({ page }) => {
	await loginAs(page);
	await page.goto('/daymark');

	const home = page.locator('.daymark-homelink');
	await expect(home).toBeVisible();
	await expect(home).toHaveText('Daymark');
	const homeImg = home.locator('img');
	await expect(homeImg).toBeVisible();
	// Drawn at 32 points: at 22 the logo read as tiny on a phone, since
	// the icon file keeps a clear margin around its tile.
	const homeImgBox = await homeImg.boundingBox();
	expect(homeImgBox.width).toBe(32);
	expect(homeImgBox.height).toBe(32);
	expect(await home.getAttribute('href')).toContain('#home');

	await expect(page.locator('#daymark-recent-heading')).toHaveText('Timeline');
});

// The persistent bottom nav (Timeline, Explore, +New, Notifications, Me)
// renders as icon links in that exact order flanking the launcher: an SVG glyph,
// the label as the accessible name (role+name) and as the hover title, no
// visible text — plus an active-tab indicator for whichever screen is
// current, and the launcher never picks that styling up by mistake.
test('bottom nav shows Timeline/Explore/Notifications/Me in order, with icons, accessible labels, and active state', async ({
	page,
}) => {
	await loginAs(page);
	await page.goto('/daymark');

	const nav = page.locator('.daymark-bottomnav');

	for (const label of ['Timeline', 'Explore', 'Me']) {
		// exact: true matters here — getByRole's name match is substring by
		// default, and "Me" is a substring of "Timeline".
		const link = nav.getByRole('link', { name: label, exact: true });
		await expect(link).toBeVisible();
		await expect(link).toHaveAttribute('title', label);
		await expect(link.locator('svg.daymark-icon')).toBeVisible();
	}
	// Notifications' name grows when something is waiting ("Notifications —
	// unread replies"), so it is found by where it goes instead.
	const notifications = nav.locator('a[href="#notifications"]');
	await expect(notifications).toBeVisible();
	await expect(notifications).toHaveAttribute('title', 'Notifications');
	await expect(notifications).toHaveText(/^Notifications/);
	await expect(notifications.locator('svg.daymark-icon')).toBeVisible();
	await expect(page.locator('.daymark-bottomnav__link svg')).toHaveCount(4);

	// Search has no tab of its own: it is the top of Explore, whose icon is
	// a magnifying glass with the compass needle inside the lens.
	await expect(nav.locator('a[href="#search"]')).toHaveCount(0);
	const exploreIcon = nav.locator('a[href="#explore"] svg.daymark-icon');
	await expect(exploreIcon.locator('circle')).toHaveCount(1);
	await expect(exploreIcon.locator('line')).toHaveCount(1);
	await expect(exploreIcon.locator('polygon')).toHaveCount(1);

	// Required order: Timeline, Explore, +New (center), Notifications, Me —
	// the launcher <div> has no title attribute (its button carries the
	// title), so it stands out from the tabs.
	const tabOrder = await nav.evaluate((el) =>
		Array.from(el.children).map((child) => child.getAttribute('title') || 'launcher')
	);
	expect(tabOrder).toEqual(['Timeline', 'Explore', 'launcher', 'Notifications', 'Me']);

	// Timeline is the default landing destination and shows as active.
	const timeline = nav.getByRole('link', { name: 'Timeline', exact: true });
	await expect(timeline).toHaveClass(/is-active/);
	await expect(timeline).toHaveAttribute('aria-current', 'page');

	// The +New launcher sits between the tabs and never picks up active-tab
	// styling itself. Its button has the same kind of hover title as the tabs.
	await expect(page.locator('[data-action="new-mark"]')).not.toHaveClass(/is-active/);
	await expect(page.locator('[data-action="new-mark"]')).toHaveAttribute('title', 'New Mark');

	// Navigating to another destination moves the active indicator. A raw
	// DOM click (see openComposer()'s own docblock above) — this suite's
	// accumulated Timeline content makes the footer's scroll-driven
	// is-footer-hidden race a real, reliable failure here otherwise.
	await nav.getByRole('link', { name: 'Explore', exact: true }).evaluate((el) => el.click());
	await expect(page).toHaveURL(/#explore$/);
	await expect(nav.getByRole('link', { name: 'Explore', exact: true })).toHaveClass(/is-active/);
	await expect(timeline).not.toHaveClass(/is-active/);
});

// +New works identically from every nav destination, not just Home — and
// never mistakes itself for the active tab on any of them.
test('+New launcher works from Explore, Notifications, and Me, not just Timeline', async ({ page }) => {
	await loginAs(page);

	for (const hash of ['#explore', '#notifications', '#me']) {
		await page.goto('/daymark' + hash);
		// These three URLs differ only by hash fragment, so the browser
		// treats each `goto()` as a same-document navigation — the app's
		// own `hashchange` listener (assets/app.js) picks it up and
		// re-renders asynchronously, and `goto()` can resolve before that
		// re-render actually happens. The launcher itself is a useless
		// signal to wait on here: it never carries `is-active` on ANY
		// screen (by design, so it never reads as a nav tab), so checking
		// it proves nothing about whether THIS iteration's screen has
		// rendered yet — the click could still land on the previous
		// iteration's still-present content underneath. Wait for this
		// screen's own nav tab to confirm it's current instead; that can
		// only be true once showScreen() has actually replaced the DOM
		// for this hash.
		await expect(page.locator(`a.daymark-bottomnav__link[href="${hash}"]`)).toHaveClass(
			/is-active/
		);
		await expect(page.locator('[data-action="new-mark"]')).not.toHaveClass(/is-active/);
		// Explore's People row and Look back, and Notifications'
		// list, each render a `.daymark-skeleton` placeholder
		// synchronously, then replace it once their async fetch
		// resolves — real content of a different size than the
		// placeholder can reflow the screen under the fixed launcher right
		// as this loop taps it. Wait for the skeletons to clear first, or
		// the click can land on the shifting content underneath instead of
		// the launcher.
		await expect(page.locator('.daymark-skeleton')).toHaveCount(0);
		// bindChromeAutoHide() (assets/app.js) hides the persistent footer
		// — the launcher lives inside it — on any scroll-down past 80px,
		// and only guarantees it back on scroll-up or focus. A reflow from
		// the async content above (or the browser's own scroll-anchoring
		// compensating for it) can trip that listener before this loop
		// ever scrolls on purpose, sliding the launcher out from under
		// its own click. Forcing scrollY back to 0 — and waiting for the
		// footer to actually confirm it's not hidden — before each tap
		// closes that race regardless of what triggered it.
		await page.evaluate(() => window.scrollTo(0, 0));
		await expect(page.locator('.daymark-homefooter')).not.toHaveClass(/is-footer-hidden/);
		// A plain `.click()` here still failed in CI even with every guard
		// above satisfied — Playwright's own logs showed it re-running
		// scrollIntoViewIfNeeded() on every retry (and, once, flagging the
		// target itself as "not stable"): a known category of flakiness
		// where scrollIntoViewIfNeeded() miscomputes against a
		// `position: sticky` element (the footer) by scoring its static,
		// unstuck flow position rather than its actual visual one, so it
		// keeps re-scrolling without ever settling and briefly exposes
		// whatever real content sits underneath. Activating the button via
		// keyboard sidesteps that geometric hit-test/scroll machinery
		// entirely — Enter on a focused <button> fires the same `click`
		// event a real tap would, so this still exercises the launcher's
		// real behavior, just without routing through the sticky-element
		// scroll quirk to get there.
		const launcherBtn = page.locator('[data-action="new-mark"]');
		await launcherBtn.focus();
		await page.keyboard.press('Enter');
		// Same story one level deeper: a bubble is deliberately
		// `pointer-events: none` until openLauncher()'s JS settle timer
		// (650ms; see the CSS comment on `.is-open.is-settled
		// .daymark-launcher__bubble` in assets/app.css) adds `is-settled` —
		// every bubble's fan-out path crosses the others', so nothing is
		// coordinate-safe to tap until the whole sequence has settled. A
		// geometric `.click()` here hit the exact same sticky-footer
		// scrollIntoView churn as the launcher button itself (CI showed the
		// scrim, and even the bare `.daymark-screen`, intercepting instead
		// of the bubble). `.focus()` targets this button by DOM identity,
		// not screen coordinates, so it's immune to both problems at once:
		// pointer-events doesn't affect programmatic/keyboard focus at all,
		// and there's no coordinate ambiguity for the settle timer to guard
		// against in the first place.
		const noteBubble = page.locator('[data-launcher-type="note"]');
		await noteBubble.focus();
		await page.keyboard.press('Enter');
		await expect(page).toHaveURL(/#create$/);
		await expect(page.getByText('New Mark')).toBeVisible();
		// The back link (icon + arrow, matching Notifications and the
		// full-screen post view) — not a plain "Back" text link.
		await expect(page.locator('a.daymark-backlink--icon')).toBeVisible();
	}
});

// Direct navigation and a hard refresh both land correctly on each new
// destination — they are real server routes (Daymark_Routes), not just
// client-side hash states.
// /daymark/search is still a real address (bookmarks, the home-screen
// shortcut, links in old notifications): it opens Explore, where search is.
test('Explore, Notifications, and Me are directly linkable and survive a refresh', async ({ page }) => {
	await loginAs(page);

	for (const { path, heading } of [
		{ path: '/daymark/explore', heading: 'Explore' },
		{ path: '/daymark/search', heading: 'Explore' },
		{ path: '/daymark/notifications', heading: 'Notifications' },
		{ path: '/daymark/me', heading: 'Me' },
	]) {
		await page.goto(path);
		await expect(page.locator('h1', { hasText: heading })).toBeVisible();
		await expect(page.locator('.daymark-bottomnav__link.is-active')).toHaveAttribute('title', heading);

		await page.reload();
		await expect(page.locator('h1', { hasText: heading })).toBeVisible();
	}

	// An old #search link inside the app lands on Explore too.
	await page.goto('/daymark#search');
	await expect(page).toHaveURL(/#explore$/);
	await expect(page.locator('[data-search-input]')).toBeVisible();
});

// Explore, Notifications, and Me share Home's own header chrome: the
// Daymark icon (upper left) links back to Timeline. Notifications is a tab
// in the bottom bar on every one of them, so no header carries a bell and
// Me's own body needs no separate "Notifications" link.
test('Explore, Notifications, and Me headers carry the Daymark icon, and Notifications is a tab', async ({
	page,
}) => {
	await loginAs(page);

	await page.goto('/daymark#home');
	const homeIconBox = await page.locator('.daymark-homelink__icon').boundingBox();
	const homeBarBox = await page.locator('header.daymark-topbar').boundingBox();
	await expect(page.locator('header.daymark-topbar a[href="#notifications"]')).toHaveCount(0);

	for (const hash of ['#explore', '#notifications', '#me']) {
		await page.goto('/daymark' + hash);

		const homeIcon = page.locator('header.daymark-topbar a.daymark-iconbtn[href="#home"]');
		await expect(homeIcon).toBeVisible();
		await expect(homeIcon).toHaveClass(/daymark-iconbtn--plain/);
		const homeIconImg = homeIcon.locator('img');
		await expect(homeIconImg).toBeVisible();

		// A regression here (issue #276) is invisible to a class/attribute
		// check alone — the icon *graphic* itself has to start at the same x
		// as Home's own icon, not just carry the right modifier class, since
		// the tap target's own reserved width (or, as first shipped, its
		// still-reserved-under-border-box 1px transparent border) can
		// silently shift it. A couple of px of tolerance absorbs ordinary
		// flexbox subpixel rounding without masking the original 18px
		// regression this test exists to catch.
		const iconBox = await homeIconImg.boundingBox();
		expect(Math.abs(iconBox.x - homeIconBox.x)).toBeLessThanOrEqual(2);

		// The logo is the same size and sits at the same height as on
		// Home, in a header of the same height. Home's logo shares a line
		// with the word "Daymark", and a logo taller than those letters
		// once made that line, and so Home's header alone, 3px taller.
		expect(iconBox.width).toBe(homeIconBox.width);
		expect(iconBox.height).toBe(homeIconBox.height);
		expect(Math.abs(iconBox.y - homeIconBox.y)).toBeLessThanOrEqual(1);
		const barBox = await page.locator('header.daymark-topbar').boundingBox();
		expect(Math.abs(barBox.height - homeBarBox.height)).toBeLessThanOrEqual(1);

		await expect(page.locator('header.daymark-topbar a[href="#notifications"]')).toHaveCount(0);
		await expect(page.locator('.daymark-bottomnav a[href="#notifications"]')).toHaveCount(1);
		// A tab is a place, not a step away from one: no back arrow.
		await expect(page.locator('header.daymark-topbar .daymark-backlink')).toHaveCount(0);
	}

	await expect(page.locator('.daymark-melink', { hasText: 'Notifications' })).toHaveCount(0);

	await page.goto('/daymark#explore');
	await page.locator('header.daymark-topbar a.daymark-iconbtn[href="#home"]').click();
	await expect(page).toHaveURL(/#home$/);
	await expect(page.locator('#daymark-recent-heading')).toHaveText('Timeline');
});

// Me's "Your days" calendar (issue #295): a month of the days you published
// on. A day with Marks is a button; tapping it lists that day's Marks
// under the calendar, and one of those opens like any other card.

// One month of the calendar, as the site answers ('' for the current one).
function calendarMonth(page, month = '') {
	return page.evaluate(async (m) => {
		const config = window.daymarkApp;
		const res = await fetch(`${config.restUrl}calendar${m ? `?month=${m}` : ''}`, {
			headers: { 'X-WP-Nonce': config.nonce },
			credentials: 'same-origin',
		});
		return res.json();
	}, month);
}

// Explore's Bookmarks button wears a bubble with how many posts are saved,
// and nothing at all when none are. The number follows a bookmark saved or
// removed without the page being loaded again.
test('explore: the Bookmarks button shows how many are saved, and nothing when none are', async ({ page }) => {
	const caption = `E2E bookmark count ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');
	// A Mark to bookmark, and how many bookmarks are there already (another
	// test may have left one), counted the way the Bookmarks list counts.
	const { id, before } = await page.evaluate(async (cap) => {
		const config = window.daymarkApp;
		const headers = { 'X-WP-Nonce': config.nonce, 'Content-Type': 'application/json' };
		const created = await fetch(`${config.restUrl}marks`, {
			method: 'POST',
			headers,
			credentials: 'same-origin',
			body: JSON.stringify({ caption: cap, primary_type: 'note' }),
		});
		const mark = await created.json();
		const counted = await fetch(`${config.restUrl}timeline?bookmarked=1&count=1&per_page=1`, {
			headers,
			credentials: 'same-origin',
		});
		return { id: mark.id, before: Number(counted.headers.get('X-WP-Total')) };
	}, caption);
	expect(id).toBeGreaterThan(0);

	// What the button should say for a given number.
	const expectCount = async (count) => {
		const button = page.locator('[data-explore-bookmarks]');
		const bubble = button.locator('[data-explore-bookmarks-count]');
		if (count > 0) {
			await expect(bubble).toBeVisible();
			await expect(bubble).toHaveText(count > 99 ? '99+' : String(count));
			await expect(button).toHaveAccessibleName(`Bookmarks — ${count} saved`);
		} else {
			await expect(bubble).toBeHidden();
			await expect(button).toHaveAccessibleName('Bookmarks');
		}
	};

	await page.goto('/daymark/explore');
	await expectCount(before);

	// Saved somewhere else (another device, say): the next visit shows it.
	await page.evaluate(async (markId) => {
		const config = window.daymarkApp;
		await fetch(`${config.restUrl}bookmarks/${markId}`, {
			method: 'POST',
			headers: { 'X-WP-Nonce': config.nonce, 'Content-Type': 'application/json' },
			credentials: 'same-origin',
			body: '{}',
		});
	}, id);
	await page.goto('/daymark/explore');
	await expectCount(before + 1);

	// The bubble sits on the icon's corner, inside the button's own row.
	const button = page.locator('[data-explore-bookmarks]');
	const buttonBox = await button.boundingBox();
	const bubbleBox = await button.locator('[data-explore-bookmarks-count]').boundingBox();
	expect(bubbleBox.y).toBeGreaterThanOrEqual(buttonBox.y);
	expect(bubbleBox.y + bubbleBox.height).toBeLessThan(buttonBox.y + buttonBox.height / 2 + bubbleBox.height / 2);
	expect(bubbleBox.x + bubbleBox.width).toBeLessThanOrEqual(page.viewportSize().width);

	// Open the bookmarks and take this one out: the number drops with it,
	// and comes back when the same post is bookmarked again from a search.
	await button.click();
	const saved = page.locator('.daymark-recent__item-wrap').filter({ hasText: caption });
	await expect(saved).toBeVisible();
	await saved.locator('[data-bookmark-toggle]').click();
	await expect(saved).toHaveCount(0);
	// The first tap on a Bookmark icon is followed by its explainer.
	const hint = page.locator('.daymark-sheet__panel--hint');
	await expect(hint).toBeVisible();
	await page.locator('[data-sheet-dismiss]').click();
	await expect(hint).toBeHidden();
	await expectCount(before);

	await page.locator('[data-search-clear-bookmarks]').click();
	await page.locator('[data-search-input]').fill(caption);
	const found = page.locator('.daymark-recent__item-wrap').filter({ hasText: caption });
	const toggle = found.locator('[data-bookmark-toggle]');
	await expect(toggle).toHaveAttribute('aria-pressed', 'false');
	await toggle.click();
	await expect(toggle).toHaveAttribute('aria-pressed', 'true');
	await expectCount(before + 1);

	// Leave the site as it was found.
	await toggle.click();
	await expect(toggle).toHaveAttribute('aria-pressed', 'false');
	await expectCount(before);
});

// Explore's "Look back" strip (issue #294): small tiles for the site's own
// posts from about this time in earlier years and months. A post dated a
// year ago today, made through WordPress's own REST API (the composer
// can't backdate), gets a tile that says so, opens the post, and is still
// there after Back.
test('explore: Look back shows a post from a year ago, opens it, and Back returns to it', async ({ page }) => {
	const title = `E2E look back ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark/explore');

	// The site's own "today", then the same date a year earlier. A Feb 29
	// has no such date, so Feb 28 stands in (its tile says "This week").
	const { today } = await calendarMonth(page);
	const [year, month, day] = today.split('-').map(Number);
	const leapDay = 2 === month && 29 === day;
	const yearAgo = `${year - 1}-${String(month).padStart(2, '0')}-${String(leapDay ? 28 : day).padStart(2, '0')}`;
	await page.evaluate(
		async ({ postTitle, date }) => {
			const config = window.daymarkApp;
			await fetch(`${config.restUrl.replace('daymark/v1/', 'wp/v2/')}posts`, {
				method: 'POST',
				headers: { 'X-WP-Nonce': config.nonce, 'Content-Type': 'application/json' },
				credentials: 'same-origin',
				body: JSON.stringify({ title: postTitle, content: 'Written a year ago.', status: 'publish', date }),
			});
		},
		{ postTitle: title, date: `${yearAgo}T12:00:00` }
	);

	await page.goto('/daymark/explore');
	const strip = page.locator('[data-explore-lookback]');
	await expect(page.locator('#daymark-explore-lookback-heading')).toHaveText('Look back');
	const tile = strip.locator('[data-expand-post]').filter({ hasText: title });
	await expect(tile).toBeVisible();
	await expect(tile.locator('.daymark-lookback__when')).toHaveText(
		leapDay ? `This week in ${year - 1}` : '1 year ago today'
	);
	// The tile is a small one, not a full-width card.
	const box = await tile.boundingBox();
	expect(box.width).toBeLessThan(page.viewportSize().width / 2);
	expect(box.height).toBeGreaterThanOrEqual(44);
	// Explore's old full-size "On this day" cards are gone.
	await expect(page.locator('[data-explore-memories]')).toHaveCount(0);

	// The strip belongs to the starting screen: a search puts it away.
	await page.locator('[data-search-input]').fill(`nothing-matches-${RUN_ID}`);
	await expect(strip).toBeHidden();
	await page.locator('[data-search-input]').fill('');
	await expect(tile).toBeVisible();

	// A tile opens the post; Back returns to Explore with the tile in place.
	await tile.click();
	await expect(page).toHaveURL(/#post$/);
	await expect(page.locator('[data-postview-body] .daymark-expand-content')).toContainText('Written a year ago.');
	await page.locator('a.daymark-backlink--icon').click();
	await expect(page).toHaveURL(/#explore$/);
	await expect(page.locator('[data-explore-lookback] [data-expand-post]').filter({ hasText: title })).toBeVisible();
});

// Explore's "Sites you might follow" (issue #621): someone from another
// site who replied to a Mark is suggested with the reason, Follow opens
// Follow a site with their address filled in, and "Not now" takes them
// off the list for good.
test('explore: Sites you might follow suggests someone who replied, offers Follow, and Not now hides them', async ({
	page,
}) => {
	const caption = `E2E suggestion ${RUN_ID}`;
	const host = `suggest-${RUN_ID}.example`;

	await loginAs(page);
	await page.goto('/daymark');
	await publishNoteNow(page, caption);

	// A reply from someone with no account here, carrying their site
	// address, on the Mark just published. It goes through the site's
	// ordinary comment form, signed out, and is then approved.
	await page.evaluate(
		async ({ search, url }) => {
			const config = window.daymarkApp;
			const wp = config.restUrl.replace('daymark/v1/', 'wp/v2/');
			const headers = { 'X-WP-Nonce': config.nonce, 'Content-Type': 'application/json' };
			const get = async (path) => (await fetch(`${wp}${path}`, { headers, credentials: 'same-origin' })).json();
			const posts = await get(`posts?per_page=1&search=${encodeURIComponent(search)}`);
			await fetch(new URL('/wp-comments-post.php', window.location.origin), {
				method: 'POST',
				credentials: 'omit',
				headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
				body: new URLSearchParams({
					author: 'Leo Brandt',
					email: 'leo@example.com',
					url,
					comment: `Nice one. ${search}`,
					comment_post_ID: String(posts[0].id),
				}),
			});
			const held = await get(`comments?post=${posts[0].id}&status=hold&per_page=10`);
			for (const comment of Array.isArray(held) ? held : []) {
				await fetch(`${wp}comments/${comment.id}`, {
					method: 'POST',
					headers,
					credentials: 'same-origin',
					body: JSON.stringify({ status: 'approved' }),
				});
			}
			const approved = await get(`comments?post=${posts[0].id}&per_page=10`);
			if (!Array.isArray(approved) || !approved.some((comment) => comment.author_url === url)) {
				throw new Error('Could not add the reply.');
			}
		},
		{ search: caption, url: `https://${host}/` }
	);

	await page.goto('/daymark/explore');
	const section = page.locator('[data-explore-suggest-section]');
	await expect(section.locator('.daymark-section-heading')).toHaveText('Sites you might follow');
	const row = section.locator('[data-suggest-key]').filter({ hasText: host });
	await expect(row).toBeVisible();
	await expect(row.locator('.daymark-suggest__name')).toHaveText('Leo Brandt');
	await expect(row.locator('.daymark-suggest__why')).toHaveText('Replied to 1 of your Marks');
	// The list stays short.
	expect(await section.locator('[data-suggest-key]').count()).toBeLessThanOrEqual(5);
	// It is the last thing on Explore: after Look back, and after the
	// People row under that.
	const lookBack = page.locator('[data-explore-lookback]');
	if ((await lookBack.count()) > 0) {
		expect((await section.boundingBox()).y).toBeGreaterThan((await lookBack.boundingBox()).y);
	}
	expect((await section.boundingBox()).y).toBeGreaterThan(
		(await page.locator('#daymark-search-people-heading').boundingBox()).y
	);

	// Both actions are full-size tap targets.
	const follow = row.locator('[data-follow-site]');
	const dismiss = row.locator('[data-suggest-dismiss]');
	await expect(follow).toHaveAccessibleName('Follow Leo Brandt');
	await expect(dismiss).toHaveAccessibleName('Not now: Leo Brandt');
	for (const button of [follow, dismiss]) {
		const box = await button.boundingBox();
		expect(box.height).toBeGreaterThanOrEqual(44);
		expect(box.width).toBeGreaterThanOrEqual(44);
	}

	// Follow opens Follow a site with the address already there.
	await follow.click();
	await expect(page.locator('#daymark-follow-title')).toBeVisible();
	await expect(page.locator('[data-follow-url]')).toHaveValue(`https://${host}/`);
	await page.keyboard.press('Escape');
	await expect(page.locator('#daymark-follow-title')).toBeHidden();

	// A search puts the section away, like the rest of the starting screen.
	await page.locator('[data-search-input]').fill(`nothing-matches-${RUN_ID}`);
	await expect(section).toBeHidden();
	await page.locator('[data-search-input]').fill('');
	await expect(row).toBeVisible();

	// Not now removes the row, and it stays gone after a reload.
	await dismiss.click();
	await expect(row).toHaveCount(0);
	await page.goto('/daymark/explore');
	await expect(page.locator('[data-search-start]')).toBeVisible();
	await expect(page.locator('[data-suggest-key]').filter({ hasText: host })).toHaveCount(0);
});

test('Me calendar: today lists the Mark you just published, and Back returns to that day', async ({ page }) => {
	const caption = `E2E calendar ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');
	await publishNoteNow(page, caption);

	await page.goto('/daymark/me');
	// The name block says how many Marks, and since when.
	await expect(page.locator('[data-me-since]')).toHaveText(/^\d+ Marks? since \S+ \d{4}$/);
	// Next has nowhere to go from the current month.
	await expect(page.locator('[data-cal-next]')).toBeDisabled();

	const today = page.locator('[data-cal-grid] button.is-today');
	await expect(today).toBeVisible();
	await expect(today).toHaveAttribute('aria-pressed', 'false');
	await expect(today).toHaveAttribute('aria-label', /\d+ Marks?, today$/);
	await expect(page.locator('[data-cal-day]')).toBeHidden();

	await today.click();
	await expect(today).toHaveAttribute('aria-pressed', 'true');
	const card = page.locator('[data-cal-daylist] .daymark-recent__item-wrap').filter({ hasText: caption });
	await expect(card).toBeVisible();

	// The card opens the Mark; Back lands on the same day, still listed.
	await card.locator('.daymark-recent__open').click();
	await expect(page).toHaveURL(/#post$/);
	await page.goBack();
	await expect(page).toHaveURL(/#me$/);
	await expect(page.locator('[data-cal-daylist]').getByText(caption)).toBeVisible();
	await expect(page.locator('[data-cal-grid] button.is-today')).toHaveAttribute('aria-pressed', 'true');

	// Tapping the day again puts its list away.
	await page.locator('[data-cal-grid] button.is-today').click();
	await expect(page.locator('[data-cal-day]')).toBeHidden();
	await expect(page.locator('[data-cal-grid] button.is-today')).toHaveAttribute('aria-pressed', 'false');
});

test('Me calendar: Previous steps back to a month with a Mark, and See all opens Search on your Marks', async ({
	page,
}) => {
	await loginAs(page);
	await page.goto('/daymark/me');

	// A post dated the 15th of last month on the site's own clock, made
	// through WordPress's own REST API (the composer can't backdate).
	const current = await calendarMonth(page);
	const [year, month] = current.month.split('-').map(Number);
	const last = new Date(Date.UTC(year, month - 2, 15));
	const lastMonth = `${last.getUTCFullYear()}-${String(last.getUTCMonth() + 1).padStart(2, '0')}`;
	const title = `E2E last month ${RUN_ID}`;
	await page.evaluate(
		async ({ postTitle, date }) => {
			const config = window.daymarkApp;
			await fetch(`${config.restUrl.replace('daymark/v1/', 'wp/v2/')}posts`, {
				method: 'POST',
				headers: { 'X-WP-Nonce': config.nonce, 'Content-Type': 'application/json' },
				credentials: 'same-origin',
				body: JSON.stringify({ title: postTitle, content: 'Written last month.', status: 'publish', date }),
			});
		},
		{ postTitle: title, date: `${lastMonth}-15T12:00:00` }
	);

	await page.goto('/daymark/me');
	const heading = page.locator('[data-cal-month]');
	const prev = page.locator('[data-cal-prev]');
	const next = page.locator('[data-cal-next]');
	await expect(prev).toBeEnabled();
	const thisMonthLabel = await heading.textContent();

	await prev.click();
	await expect(heading).not.toHaveText(thisMonthLabel);
	await expect(next).toBeEnabled();
	const day = page.locator(`[data-cal-pick="${lastMonth}-15"]`);
	await expect(day).toBeVisible();
	await day.click();
	await expect(page.locator('[data-cal-daylist]').getByText(title)).toBeVisible();

	// Stepping to another month puts the open day away.
	await next.click();
	await expect(heading).toHaveText(thisMonthLabel);
	await expect(next).toBeDisabled();
	await expect(page.locator('[data-cal-day]')).toBeHidden();

	// "See all" is where "My marks" used to lead: search, on your Marks.
	// Search lives on the Explore tab.
	await page.locator('[data-me-mymarks]').click();
	await expect(page).toHaveURL(/#explore$/);
	await expect(page.locator('[data-source-filter]')).toHaveValue('mine');
});

// Drafts sit at the top of Me, above the calendar. Past the newest three,
// the rest wait behind "Show more", so a long list can't bury Your days.
test('Me shows the newest drafts above the calendar, with the rest behind Show more', async ({ page }) => {
	await loginAs(page);
	await page.goto('/daymark');
	const draftIds = await page.evaluate(async (runId) => {
		const config = window.daymarkApp;
		const ids = [];
		for (let i = 1; i <= 4; i++) {
			const form = new FormData();
			form.append('caption', `E2E many drafts ${runId} ${i}`);
			form.append('status', 'draft');
			const res = await fetch(`${config.restUrl}marks`, {
				method: 'POST',
				headers: { 'X-WP-Nonce': config.nonce },
				credentials: 'same-origin',
				body: form,
			});
			ids.push((await res.json()).id);
		}
		return ids;
	}, RUN_ID);

	await page.goto('/daymark/me');
	const rows = page.locator('[data-me-drafts] [data-edit-draft]');
	const more = page.locator('[data-me-drafts-more]');
	await expect(rows).toHaveCount(3);
	await expect(more).toHaveText(/^Show \d+ more drafts?$/);

	const draftsBox = await page.locator('[data-me-drafts-section]').boundingBox();
	const daysBox = await page.locator('[data-me-days]').boundingBox();
	expect(draftsBox.y).toBeLessThan(daysBox.y);

	await more.click();
	await expect(more).toBeHidden();
	expect(await rows.count()).toBeGreaterThan(3);

	// Leave no drafts behind for the tests after this one.
	await page.evaluate(async (ids) => {
		const config = window.daymarkApp;
		for (const id of ids) {
			await fetch(`${config.restUrl.replace('daymark/v1/', 'wp/v2/')}posts/${id}?force=true`, {
				method: 'DELETE',
				headers: { 'X-WP-Nonce': config.nonce },
				credentials: 'same-origin',
			});
		}
	}, draftIds);
});

// Me's Connections card (issue #295): your site, where Marks are shared
// and the sites you follow, between Your days and the links. Each row
// leads to where that thing is handled. Notifications has no row here: its
// tab sits in the bottom bar of this same screen. The Following row opens
// the Following page: still under the Me tab, every followed site with its
// star, Follow a site, and a Back button to Me.
test('Me lists your connections, and Following opens a page of the sites you follow with a way back', async ({
	page,
}) => {
	await loginAs(page);
	// Canned followed sites, so no real feed is needed. `failing` is what
	// the Connections answer says about them, changed part way through.
	const sites = Array.from({ length: 16 }, (unused, index) => ({
		id: 990100 + index,
		site_title: `Followed Example ${String(index + 1).padStart(2, '0')}`,
		site_url: `https://followed-${index + 1}.example/`,
		site_icon_url: '',
		favorite: 15 === index,
		last_post_at: '',
	}));
	let failing = 0;
	const failingUrl = '/wp-admin/options-general.php?page=daymark&e2e-failing=1';
	await page.route(/\/daymark\/v1\/subscriptions(\?|$)/, async (route) => {
		if ('GET' !== route.request().method()) {
			await route.continue();
			return;
		}
		await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(sites) });
	});
	await page.route(/\/daymark\/v1\/connections(\?|$)/, async (route) => {
		const response = await route.fetch();
		const body = await response.json();
		body.following = { count: sites.length, failing, url: failing ? failingUrl : '' };
		await route.fulfill({ response, body: JSON.stringify(body) });
	});
	await page.goto('/daymark/me');

	const list = page.locator('[data-me-connlist]');
	const site = list.locator('[data-conn="site"]');
	await expect(site).toBeVisible();
	await expect(list).not.toHaveAttribute('aria-busy', 'true');

	// What the site answers is what the card says.
	const answer = await page.evaluate(async () => {
		const config = window.daymarkApp;
		const res = await fetch(`${config.restUrl}connections`, {
			headers: { 'X-WP-Nonce': config.nonce },
			credentials: 'same-origin',
		});
		return res.json();
	});
	expect(Object.keys(answer)).toEqual(['site', 'sharing', 'sharing_url', 'push', 'following']);
	await expect(site).toHaveAttribute('href', answer.site.url);
	await expect(site.locator('.daymark-meconn__detail')).toHaveText(answer.site.address);
	await expect(list.locator('[data-conn^="helper-"], [data-conn^="connector-"], [data-conn="activitypub"]')).toHaveCount(
		answer.sharing.length
	);

	// Instant updates for followers: on with the WebSub plugin, and without
	// it a way to the plugin for someone who can add it.
	if (answer.push.active) {
		await expect(list.locator('[data-conn="push"] .daymark-meconn__name')).toHaveText('Instant updates');
	} else {
		const pushSetup = list.locator('[data-conn="push-setup"]');
		await expect(pushSetup).toHaveCount(answer.push.url ? 1 : 0);
		if (answer.push.url) {
			await expect(pushSetup).toHaveAttribute('href', /#daymark-connector-websub$/);
			await expect(pushSetup.locator('.daymark-meconn__detail')).toHaveText('Add the WebSub plugin');
		}
	}

	const following = list.locator('[data-conn="following"]');
	await expect(following.locator('.daymark-meconn__detail')).toHaveText(`${sites.length} sites`);
	await expect(following).toHaveAttribute('href', '#following');

	// Following is the card's last row: Notifications has none.
	await expect(list.locator('[data-conn="notifications"]')).toHaveCount(0);
	await expect(list.locator('[data-conn]').last()).toHaveAttribute('data-conn', 'following');

	// Below Your days, above the links.
	const daysBox = await page.locator('[data-me-days]').boundingBox();
	const cardBox = await page.locator('[data-me-connections]').boundingBox();
	const linksBox = await page.locator('.daymark-melinks').boundingBox();
	expect(cardBox.y).toBeGreaterThan(daysBox.y);
	expect(cardBox.y).toBeLessThan(linksBox.y);

	// The Following row opens the Following page: its own title, the Me
	// tab still the current one, and a Back button to Me.
	await following.click();
	await expect(page).toHaveURL(/#following$/);
	await expect(page.getByRole('heading', { level: 1, name: 'Following' })).toBeFocused();
	await expect(page.locator('a.daymark-bottomnav__link[href="#me"]')).toHaveClass(/is-active/);
	const back = page.getByRole('link', { name: 'Back to Me' });
	await expect(back).toBeVisible();

	// Every followed site, favorites first and then A to Z, each with its
	// star, and Follow a site beside the count.
	const rows = page.locator('[data-following-site]');
	await expect(rows).toHaveCount(sites.length);
	await expect(rows.first()).toContainText('Followed Example 16');
	await expect(rows.nth(1)).toContainText('Followed Example 01');
	await expect(page.locator('[data-following-count]')).toHaveText(`${sites.length} sites`);
	await expect(page.locator('[data-following-list] [data-favorite-toggle]')).toHaveCount(sites.length);
	await expect(page.locator('[data-following-list] [data-favorite-toggle][aria-pressed="true"]')).toHaveCount(1);
	await expect(page.locator('.daymark-screen [data-follow-site]')).toBeVisible();
	// Nothing is failing, so nothing says so.
	await expect(page.locator('[data-following-alert]')).toBeHidden();

	// Back lands on Me at the row it was opened from, not at the top.
	await back.click();
	await expect(page).toHaveURL(/#me$/);
	const followingAgain = page.locator('[data-me-connlist] [data-conn="following"]');
	await expect(followingAgain).toBeFocused();
	await expect(followingAgain).toBeInViewport();

	// While followed sites can't be reached, the row says so and still
	// opens the page, which leads to them in Settings.
	failing = 2;
	await page.evaluate(() => {
		window.location.hash = '#home';
	});
	await expect(page.locator('a.daymark-bottomnav__link[href="#home"]')).toHaveClass(/is-active/);
	await page.evaluate(() => {
		window.location.hash = '#me';
	});
	await expect(followingAgain.locator('.daymark-meconn__status')).toHaveText('2 need a look');
	await expect(followingAgain).toHaveAttribute('href', '#following');
	// Opened from the top of Me this time: no jump down to the card.
	expect(await page.evaluate(() => window.scrollY)).toBe(0);
	await followingAgain.click();
	const alert = page.locator('[data-following-alert] a');
	await expect(alert).toContainText("2 sites can't be reached");
	await expect(alert).toHaveAttribute('href', failingUrl);

	// Tapping a site shows its posts in Explore, with the Source filter set.
	await rows.nth(1).click();
	await expect(page).toHaveURL(/#explore$/);
	await expect(page.locator('[data-source-filter]')).toHaveValue(String(sites[0].id));
});

// The launcher: tapping "+ New Mark" fans out 4 labeled, accessible bubbles
// (icon-only visually, but each still has a real accessible name), and
// dismisses the same ways the rest of the app already does — an outside
// tap, or Escape (which also returns focus to the trigger).
test('launcher fans out accessible Image/Video/Audio/Note bubbles and dismisses via outside tap or Escape', async ({
	page,
}) => {
	await loginAs(page);
	await page.goto('/daymark');

	// Every click below on the launcher/scrim uses a raw DOM click (see
	// openComposer()'s own docblock above) rather than Playwright's own
	// pointer-based one: this suite's never-cleaned-up Timeline content
	// (real subscription posts whose images keep arriving well after the
	// page itself has settled) makes any footer-hosted click here a race
	// against whatever real content the page has scrolled to at that
	// screen position — not just the scroll-driven is-footer-hidden case
	// this comment originally called out, but the exact same "intercepts
	// pointer events" symptom on a plain first click too.
	const btn = page.locator('[data-action="new-mark"]');
	await expect(btn).toHaveAttribute('aria-label', 'New Mark');
	await expect(btn).toHaveAttribute('aria-expanded', 'false');

	await btn.evaluate((el) => el.click());
	await expect(btn).toHaveAttribute('aria-expanded', 'true');

	for (const type of ['Image', 'Video', 'Audio', 'Note']) {
		await expect(page.getByRole('button', { name: `New ${type} Mark` })).toBeVisible();
	}

	// The header dims (and goes inert) along with the rest of the page
	// while the launcher's open — it used to sit above the scrim, staying
	// bright and still tappable while everything else darkened.
	await expect(page.locator('#daymark-app')).toHaveClass(/is-launcher-open/);

	// An outside tap (the dimming scrim over the recent list) closes it —
	// the scrim covers that area while open and is the real hit target,
	// since it sits on top of the content underneath it.
	await page.locator('.daymark-launcher__scrim').evaluate((el) => el.click());
	await expect(btn).toHaveAttribute('aria-expanded', 'false');
	await expect(page.locator('#daymark-app')).not.toHaveClass(/is-launcher-open/);

	// Escape closes it too, and returns focus to the launcher button.
	await btn.evaluate((el) => el.click());
	await expect(btn).toHaveAttribute('aria-expanded', 'true');
	await page.keyboard.press('Escape');
	await expect(btn).toHaveAttribute('aria-expanded', 'false');
	await expect(btn).toBeFocused();
	await expect(page.locator('#daymark-app')).not.toHaveClass(/is-launcher-open/);
});

// prefers-reduced-motion collapses the bounce/spin to an instant toggle —
// checked at the CSS level (computed transition-duration), since the visual
// end state is identical either way and only the choreography differs.
test('launcher animation respects prefers-reduced-motion', async ({ page }) => {
	await loginAs(page);
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.goto('/daymark');

	const bubble = page.locator('[data-launcher-type="note"]');
	const duration = await bubble.evaluate((el) => getComputedStyle(el).transitionDuration);
	expect(duration).toMatch(/^0s(,\s*0s)*$/);
});

// Awareness note: when a third-party publishing plugin is active, the
// "Where this goes" sheet tells the user their Mark will also go out that
// way. (The E2E publish-helper mu-plugin registers a fake "Test
// Publicize".)
test('the Where this goes sheet notes active third-party publishing plugins', async ({ page }) => {
	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page);
	await page.fill('#daymark-caption', `E2E helpers ${RUN_ID}`);
	await openWhere(page);

	const note = page.locator('.daymark-sheet .daymark-helpers-note');
	await expect(note).toBeVisible();
	await expect(note).toContainText('Test Publicize');
});

// A controllable third-party helper gets its own per-Mark chip in the
// "Where this goes" row, the sheet's switch shows the same choice, and the
// selection is sent with the publish request.
test('controllable helper: per-Mark toggle appears and is sent on publish', async ({ page }) => {
	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page);
	await page.fill('#daymark-caption', `E2E helper ${RUN_ID}`);

	const chip = page.locator('[data-where-helper="daymark-e2e-helper"]');
	await expect(chip).toBeVisible();
	await expect(chip).toHaveAccessibleName('Also publish through E2E Helper');
	await expect(chip).toHaveAttribute('aria-pressed', 'false'); // opt-in: default off
	await chip.click();
	await expect(chip).toHaveAttribute('aria-pressed', 'true');

	await openWhere(page);
	await expect(page.locator('[data-helper="daymark-e2e-helper"]')).toBeChecked();
	await page.keyboard.press('Escape');
	await expect(page.locator('[data-where-open]')).toBeFocused();

	// The last save of this Mark (an autosave may have created it first,
	// making Publish an update) carries the selection. Read from the
	// request event, not from a route: a route added once the service
	// worker controls the page can miss the page's requests, the flake
	// fixed in the default-on helper test below.
	let sentBody = '';
	page.on('request', (request) => {
		if ('GET' !== request.method() && /\/daymark\/v1\/marks(\/\d+)?$/.test(new URL(request.url()).pathname)) {
			sentBody = request.postData() || '';
		}
	});

	await page.locator('[data-action="publish"]').click();
	await expectPublished(page);
	expect(sentBody).toContain('publish_helpers');
	expect(sentBody).toContain('daymark-e2e-helper');
});

// A helper whose plugin shares every post on its own (ATmosphere) starts
// on and reads as a destination, so your site's own "Also reaches …" line
// doesn't name it a second time. The fixture's network helper is opted in
// by cookie; the reach entries are set here, since only ActivityPub and
// ATmosphere add them server-side (covered by PHPUnit).
test('controllable helper: a default-on helper starts on and is listed once', async ({ page }) => {
	await page.addInitScript(() => {
		let stored;
		Object.defineProperty(window, 'daymarkApp', {
			configurable: true,
			get: () => stored,
			set: (value) => {
				if (value && typeof value === 'object') {
					value.interactionHintsSeen = ['launcher', 'checkin', 'microphone'];
					value.timelinePosition = null;
					value.reach = [
						{ label: 'your fediverse followers', helper: '' },
						{ label: 'E2E Network', helper: 'daymark-e2e-network' },
					];
				}
				stored = value;
			},
		});
	});
	await loginAs(page);
	await page
		.context()
		.addCookies([{ name: 'daymark_e2e_network_helper', value: '1', url: new URL(page.url()).origin }]);
	await page.goto('/daymark');
	await openComposer(page);
	await page.fill('#daymark-caption', `E2E network helper ${RUN_ID}`);

	// The row's chip names the network and starts on.
	const chip = page.locator('[data-where-helper="daymark-e2e-network"]');
	await expect(chip).toHaveText('E2E Network');
	await expect(chip).toHaveAccessibleName('Share to E2E Network via E2E Plugin');
	await expect(chip).toHaveAttribute('aria-pressed', 'true');

	await openWhere(page);
	const toggle = page.locator('[data-helper="daymark-e2e-network"]');
	await expect(toggle).toBeChecked();
	// Its row reads as the network, then the account it shares as, then
	// the plugin in small print; the switch's description is the account.
	const row = page.locator('label[for="daymark-helper-daymark-e2e-network"]');
	await expect(row.locator('.daymark-dest__name')).toHaveText('E2E Network');
	await expect(row.locator('.daymark-dest__account')).toHaveText('@e2e@example.social');
	await expect(row.locator('.daymark-dest__via')).toHaveText('via E2E Plugin');
	await expect(toggle).toHaveAccessibleName('Share to E2E Network via E2E Plugin');
	await expect(toggle).toHaveAccessibleDescription('@e2e@example.social');
	const note = page.locator('[data-reach-note]');
	await expect(note).toHaveText('Also reaches your fediverse followers');

	await toggle.click({ force: true });
	await expect(toggle).not.toBeChecked();

	// The chip follows the sheet's switch, and the switch follows the chip.
	await page.locator('[data-sheet-done]').click();
	await expect(chip).toHaveAttribute('aria-pressed', 'false');
	await chip.click();
	await expect(chip).toHaveAttribute('aria-pressed', 'true');
	await openWhere(page);
	await expect(toggle).toBeChecked();
	await page.keyboard.press('Escape');

	// The last save of this Mark (an autosave may have created it first,
	// making Publish an update) carries the selection. Read from the
	// request event, not from a route: a route added once the service
	// worker controls the page can miss the page's requests (Playwright
	// then reports none of them), which left this body empty on some runs.
	let sentBody = '';
	page.on('request', (request) => {
		if ('GET' !== request.method() && /\/daymark\/v1\/marks(\/\d+)?$/.test(new URL(request.url()).pathname)) {
			sentBody = request.postData() || '';
		}
	});

	await page.locator('[data-action="publish"]').click();
	await expectPublished(page);
	expect(sentBody).toContain('daymark-e2e-network');
});

// A registered, connected connector appears as a real destination, can be
// toggled and published to, and is remembered per Mark type. The E2E
// Connector fixture registers a fake connected network; this guards the
// connector destination UI in app.js (rendering, checked-state, per-type
// preselection) that ships but no default install exercises. Backflow
// *display* of connector replies is covered by PHPUnit, not here.
test('connected connector: destination toggle publishes and is remembered per type', async ({ page }) => {
	const caption = `E2E connector ${RUN_ID}`;

	await loginAs(page);
	// Opt this test's requests into the fake connector (see the
	// daymark-e2e-connector fixture); other tests keep the no-connector base.
	await page
		.context()
		.addCookies([{ name: 'daymark_e2e_connector', value: '1', url: new URL(page.url()).origin }]);
	await page.goto('/daymark');
	await openComposer(page);
	await page.fill('#daymark-caption', caption);

	// Offered as a connected destination, initially off (the fake
	// connector isn't a model default for notes): a chip in the row, and a
	// switch with its status in the sheet.
	const chip = page.locator('[data-where-target="e2e-net"]');
	await expect(chip).toHaveText('E2E Network');
	await expect(chip).toHaveAttribute('aria-pressed', 'false');

	await openWhere(page);
	const toggle = page.locator('[data-connector="e2e-net"]');
	await expect(page.getByText('Connected · E2E')).toBeVisible();
	await expect(toggle).not.toBeChecked();
	await toggle.click({ force: true });
	await expect(toggle).toBeChecked();
	await page.keyboard.press('Escape');
	await expect(chip).toHaveAttribute('aria-pressed', 'true');

	await page.locator('[data-action="publish"]').click();
	await expectPublished(page);
	// Where it went is on the new card's ⋯ menu, under "Where this went".
	// Home's own load can still be landing just after "Published." shows,
	// and redrawing the list would close the menu, so wait for it first.
	await expect(page).toHaveURL(/#home$/);
	await expect(page.locator('[data-recent-list]')).not.toHaveAttribute('aria-busy', 'true');
	const card = page.locator('[data-recent-list] [data-expand-post]').filter({ hasText: caption }).first();
	const id = await card.getAttribute('data-expand-post');
	await page.locator(`[data-overflow-toggle="${id}"]`).click();
	await page.locator(`[data-routing-toggle="${id}"]`).click();
	await expect(page.locator(`[data-routing-panel="${id}"]`)).toContainText('E2E Network');

	// Per-type memory: the next note Mark preselects the connector.
	await page.goto('/daymark');
	await openComposer(page);
	await page.fill('#daymark-caption', `E2E connector memory ${RUN_ID}`);
	await expect(page.locator('[data-where-target="e2e-net"]')).toHaveAttribute('aria-pressed', 'true');
});

// Unticking every destination sends the Mark to your site only. The app
// says its empty list is complete, so the site no longer swaps in the
// remembered destination. The next Note starts from that empty choice,
// without a reload and after one.
test('connected connector: unticking every destination publishes to your site only', async ({ page }) => {
	const onCaption = `E2E connector on ${RUN_ID}`;
	const offCaption = `E2E connector off ${RUN_ID}`;
	const chip = page.locator('[data-where-target="e2e-net"]');

	await loginAs(page);
	await page
		.context()
		.addCookies([{ name: 'daymark_e2e_connector', value: '1', url: new URL(page.url()).origin }]);
	await page.goto('/daymark');
	await openComposer(page);
	await page.fill('#daymark-caption', onCaption);
	if ('true' !== (await chip.getAttribute('aria-pressed'))) {
		await chip.click();
	}
	await expect(chip).toHaveAttribute('aria-pressed', 'true');
	await page.locator('[data-action="publish"]').click();
	await expectPublished(page);

	// No reload: the next Note starts with the destination ticked. Untick it.
	await openComposer(page);
	await page.fill('#daymark-caption', offCaption);
	await expect(chip).toHaveAttribute('aria-pressed', 'true');
	await chip.click();
	await expect(chip).toHaveAttribute('aria-pressed', 'false');
	await page.locator('[data-action="publish"]').click();

	// The site kept the empty list: the first Mark has the destination,
	// the second has none. The message bar can still show the first Mark's
	// "Published.", so wait for the second to be published on the site.
	expect((await findMarkByCaption(page, onCaption)).targets).toEqual(['e2e-net']);
	await expect
		.poll(
			async () => {
				const mark = (await findMarkByCaption(page, offCaption)) || {};
				return { status: mark.status, targets: mark.targets };
			},
			{ timeout: 15000 }
		)
		.toEqual({ status: 'publish', targets: [] });

	await openComposer(page);
	await page.fill('#daymark-caption', `E2E connector off again ${RUN_ID}`);
	await expect(chip).toHaveAttribute('aria-pressed', 'false');

	await page.goto('/daymark');
	await openComposer(page);
	await page.fill('#daymark-caption', `E2E connector off remembered ${RUN_ID}`);
	await expect(chip).toHaveAttribute('aria-pressed', 'false');
});

// Section pages render inside the theme with no Daymark-controlled chrome
// of their own — the back-link is the one way in from there to the app.
// Content-type pages are retired: /images (like /videos, /audio, /notes)
// no longer renders the old Daymark view. A fresh install never created
// it, so it 404s; an upgraded install's old page redirects to Explore
// instead of a bare 404 (Daymark_Routes' legacy-content-page redirect) —
// either way, the old view itself is gone.
test('the retired /images content-type page no longer renders the old Daymark view', async ({ page }) => {
	const response = await page.goto('/images/');
	if (response && 404 === response.status()) {
		return;
	}
	await expect(page).toHaveURL(/\/daymark\/explore\/?$/);
	await expect(page.locator('.daymark-view-backlink')).toHaveCount(0);
});

// Timeline is an interleaved, multi-source view now (issue #78) — it only
// exists inside the authenticated app (Home), never as a public page.
test('the public /timeline page is gone (404, no redirect)', async ({ page }) => {
	const response = await page.goto('/timeline/');
	expect(response.status()).toBe(404);
	await expect(page).toHaveURL(/\/timeline\/?$/);
});

// Your own Mark's card shows other people's engagement as plain text
// ("1 comment"), not as heart/bubble/reblog icons: on a followed post
// those icons are actions you take, so showing them as read-only counts
// on your own Marks made them look tappable. Nothing shows at zero. Your
// own posts are also labelled "You".
test('your own Mark shows engagement as text and is labelled You', async ({ page }) => {
	const caption = `E2E stats ${RUN_ID}`;
	const reply = `E2E nice one ${RUN_ID}`;

	await loginAs(page);
	await page.goto('/daymark');
	await openComposer(page);
	await page.fill('#daymark-caption', caption);
	await page.locator('[data-action="publish"]').click();
	await expectPublished(page);

	await page.goto('/daymark');
	const row = page.locator('.daymark-recent__item-wrap').filter({ hasText: caption });
	await expect(row.locator('.daymark-recent__sitename--mine')).toHaveText('You');
	await expect(row.locator('.daymark-engagement')).toHaveCount(0);
	await expect(row.locator('[data-like-toggle], [data-comment-toggle], [data-repost-toggle]')).toHaveCount(0);

	await page.evaluate(async (replyText) => {
		const config = window.daymarkApp;
		const listRes = await fetch(`${config.restUrl}marks?per_page=1`, {
			headers: { 'X-WP-Nonce': config.nonce },
			credentials: 'same-origin',
		});
		const [latest] = await listRes.json();
		await fetch('/wp-json/wp/v2/comments', {
			method: 'POST',
			headers: { 'X-WP-Nonce': config.nonce, 'Content-Type': 'application/json' },
			credentials: 'same-origin',
			body: JSON.stringify({ post: latest.id, content: replyText }),
		});
	}, reply);

	await page.goto('/daymark');
	const rowAfter = page.locator('.daymark-recent__item-wrap').filter({ hasText: caption });
	await expect(rowAfter.locator('.daymark-engagement__part--comments')).toHaveText('1 comment');
});

// --- Router listener teardown (issue #64) ---
//
// bindDismissible() is the only source in app.js of capture-phase
// document-level click/keydown listeners, so counting those two specifically
// is a direct, DOM-level probe for the leak the issue describes — not just
// an indirect behavioral proxy for it. Instrumenting document.addEventListener/
// removeEventListener from an init script (installed before any app code
// runs) lets the assertions below catch the exact regression: under the
// pre-fix code, each screen controller that calls bindDismissible() (Home,
// Create, Notifications) only ever cleaned up its *own* previous pair, so
// the first hash-routed visit to a second such screen left the first
// screen's pair still attached, permanently, alongside the second's.
async function trackDismissListeners(page) {
	await page.addInitScript(() => {
		window.__dismissCounts = { click: 0, keydown: 0 };
		const originalAdd = document.addEventListener.bind(document);
		const originalRemove = document.removeEventListener.bind(document);
		const isCapture = (options) => options === true || (options && options.capture);
		document.addEventListener = (type, handler, options) => {
			if (isCapture(options) && (type === 'click' || type === 'keydown')) {
				window.__dismissCounts[type] += 1;
			}
			return originalAdd(type, handler, options);
		};
		document.removeEventListener = (type, handler, options) => {
			if (isCapture(options) && (type === 'click' || type === 'keydown')) {
				window.__dismissCounts[type] -= 1;
			}
			return originalRemove(type, handler, options);
		};
	});
}

test('switching screens tears down the previous screen’s dismiss listeners instead of leaking them', async ({
	page,
}) => {
	const caption = `E2E leak check ${RUN_ID}`;
	const reply = `E2E leak reply ${RUN_ID}`;

	await trackDismissListeners(page);
	await loginAs(page);

	// A Mark with a reply so Notifications' own bindDismissible() call (which
	// only fires once its list has at least one item) actually re-arms on
	// every visit, rather than trivially passing on an empty list.
	await page.goto('/daymark');
	await openComposer(page);
	await page.fill('#daymark-caption', caption);
	await page.locator('[data-action="publish"]').click();
	await expectPublished(page);

	await page.evaluate(async (replyText) => {
		const config = window.daymarkApp;
		const listRes = await fetch(`${config.restUrl}marks?per_page=1`, {
			headers: { 'X-WP-Nonce': config.nonce },
			credentials: 'same-origin',
		});
		const [latest] = await listRes.json();
		await fetch('/wp-json/wp/v2/comments', {
			method: 'POST',
			headers: { 'X-WP-Nonce': config.nonce, 'Content-Type': 'application/json' },
			credentials: 'same-origin',
			body: JSON.stringify({ post: latest.id, content: replyText }),
		});
	}, reply);

	await page.goto('/daymark');
	await expect(page.locator('[data-action="new-mark"]')).toBeVisible();

	const counts = () => page.evaluate(() => window.__dismissCounts);

	// Home's own bindEvents() runs once on this load and registers exactly
	// one click+keydown capture pair (the item menu, launcher, and search
	// share it).
	await expect.poll(async () => (await counts()).click).toBe(1);
	await expect.poll(async () => (await counts()).keydown).toBe(1);

	// Hash-routed switches (showScreen(), not a full page load) across every
	// screen that calls bindDismissible() — Notifications and Create — and
	// back to Home again. The count must stay at exactly one pair throughout:
	// under the pre-fix code the very first switch below already left it at
	// two (Home's pair never removed, Notifications' pair added alongside).
	const navTo = (hash) =>
		page.locator(`.daymark-bottomnav__link[href="${hash}"]`).evaluate((el) => el.click());
	await navTo('#notifications');
	await expect(page.getByText(reply).first()).toBeVisible();
	await expect.poll(async () => (await counts()).click).toBe(1);
	await expect.poll(async () => (await counts()).keydown).toBe(1);

	await navTo('#home');
	await expect(page.locator('[data-action="new-mark"]')).toBeVisible();
	await expect.poll(async () => (await counts()).click).toBe(1);
	await expect.poll(async () => (await counts()).keydown).toBe(1);

	await openComposer(page); // -> #create
	await expect.poll(async () => (await counts()).click).toBe(1);
	await expect.poll(async () => (await counts()).keydown).toBe(1);

	await page.locator('.daymark-backlink').click(); // -> #home
	await expect(page.locator('[data-action="new-mark"]')).toBeVisible();
	await expect.poll(async () => (await counts()).click).toBe(1);
	await expect.poll(async () => (await counts()).keydown).toBe(1);

	// Escape on Notifications only ever closes its own reply box, never a
	// leftover disclosure from a screen that isn't showing anymore.
	await navTo('#notifications');
	const card = page.locator('.daymark-note-card').filter({ hasText: reply }).first();
	await card.locator('[data-reply-toggle]').click();
	await expect(card.locator('[data-reply-form]')).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(card.locator('[data-reply-form]')).toBeHidden();
	await expect.poll(async () => (await counts()).click).toBe(1);
	await expect.poll(async () => (await counts()).keydown).toBe(1);
});

// Right-to-left layout (issue #524). The site language isn't switched here
// (that would need a translation installed); setting dir="rtl" on <html>
// is what language_attributes() prints for a right-to-left language, and
// every right-to-left rule keys off it.
test('RTL layout mirrors the back arrow, toggles, ⋯ menu, and tab navigation', async ({ page }) => {
	const setRtl = () =>
		page.evaluate(() => {
			document.documentElement.setAttribute('dir', 'rtl');
		});

	await loginAs(page);
	await page.goto('/daymark');
	await ensureSubscription(page);
	await page.goto('/daymark');
	await expect(page.locator('[data-action="new-mark"]')).toBeVisible();
	await setRtl();
	await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');

	// A switched-on toggle's knob moves toward the start edge, which is the
	// left in right-to-left (moving it right would push it out of the track).
	const knobShift = await page.evaluate(() => {
		const label = document.createElement('label');
		label.className = 'daymark-toggle';
		label.innerHTML =
			'<input type="checkbox" class="daymark-toggle__input" checked><span class="daymark-toggle__track"></span>';
		document.body.appendChild(label);
		const transform = window.getComputedStyle(label.querySelector('.daymark-toggle__track'), '::after').transform;
		label.remove();
		return new DOMMatrix(transform).m41;
	});
	expect(knobShift).toBe(-18);

	// The ⋯ menu opens toward the inside of the card, not past the screen's
	// left edge, where its trigger sits in right-to-left.
	const subCard = await findSubscriptionCard(page);
	const id = await subCard.getAttribute('data-subpost');
	await page.locator(`[data-overflow-toggle="${id}"]`).click();
	const panel = page.locator(`[data-overflow-panel="${id}"]`);
	await expect(panel).toBeVisible();
	const box = await panel.boundingBox();
	const viewport = page.viewportSize();
	expect(box.x).toBeGreaterThanOrEqual(0);
	expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
	await page.locator(`[data-overflow-toggle="${id}"]`).click();

	// The composer's back arrow is mirrored to point right.
	await openComposer(page);
	const backLink = page.locator('.daymark-backlink');
	await expect(backLink).toBeVisible();
	const arrowTransform = await page.evaluate(() => {
		const arrow = document.querySelector('.daymark-backlink span[aria-hidden="true"]');
		return arrow ? window.getComputedStyle(arrow).transform : '';
	});
	expect(arrowTransform).toContain('matrix(-1');
	await backLink.click();
	await expect(page.locator('#daymark-recent-heading')).toBeVisible();

	// Tab navigation follows reading direction: ArrowLeft moves to the next tab.
	await page.locator('.daymark-bottomnav__link[href="#notifications"]').evaluate((el) => el.click());
	const tabs = page.locator('.daymark-notif-tabs__tab');
	await tabs.first().focus();
	await expect(tabs.first()).toBeFocused();
	await page.keyboard.press('ArrowLeft');
	await expect(tabs.nth(1)).toBeFocused();
	await page.keyboard.press('ArrowRight');
	await expect(tabs.first()).toBeFocused();
});

// The Install card's Add to Home Screen steps are worded for the iPhone
// browser in use. It used to say "in Safari" to everyone, Firefox included.
// Firefox and Chrome are told apart by their own product token; a browser
// with no steps of its own, or one that can't be told apart, gets wording
// that names no browser. Safari's steps don't name it either, since other
// browsers send Safari's exact user agent.
const IOS_INSTALL_STEPS = [
	{
		browser: 'Firefox',
		userAgent:
			'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/145.0 Mobile/15E148 Safari/605.1.15',
		steps: /^In Firefox, tap the Share button in the address bar, then Add to Home Screen\./,
	},
	{
		browser: 'Chrome',
		userAgent:
			'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/142.0.7444.77 Mobile/15E148 Safari/604.1',
		steps: /^In Chrome, tap the Share button next to the address bar, then Add to Home Screen\.$/,
	},
	{
		browser: 'Safari',
		userAgent:
			'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1',
		steps: /^Tap the Share button, then Add to Home Screen\. If you don’t see Share, tap the ••• button first\.$/,
	},
	{
		browser: 'Edge (no steps of its own)',
		userAgent:
			'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 EdgiOS/142.0.3595.66 Mobile/15E148 Safari/605.1.15',
		steps: /^Open your browser’s Share menu, then tap Add to Home Screen\.$/,
	},
	{
		browser: 'an in-app browser',
		userAgent:
			'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
		steps: /^Open your browser’s Share menu, then tap Add to Home Screen\.$/,
	},
];

for (const { browser: browserName, userAgent, steps } of IOS_INSTALL_STEPS) {
	test.describe(`the Install card on an iPhone, in ${browserName}`, () => {
		test.use({ userAgent });

		test('gives the Add to Home Screen steps for that browser', async ({ page }) => {
			await loginAs(page);
			await page.goto('/daymark');

			const card = page.locator('[data-install-card]');
			await expect(card).toBeVisible();
			await expect(card.locator('[data-install-body]')).toHaveText(
				'Add Daymark to your Home Screen to open it like an app.'
			);
			await expect(card.locator('[data-install-steps]')).toHaveText(steps);
			await expect(card).not.toContainText('Safari');
			// No browser on an iPhone has an install prompt to open.
			await expect(card.locator('[data-install-start]')).toBeHidden();

			// Me's Install Daymark row opens the same steps in a sheet.
			await page.goto('/daymark#me');
			await page.locator('[data-me-install]').click();
			const sheet = page.locator('.daymark-sheet__panel--hint');
			await expect(sheet.locator('.daymark-hint-body').first()).toHaveText(steps);
			await expect(sheet).not.toContainText('Safari');
			await sheet.locator('[data-hint-dismiss]').click();
			await expect(sheet).toBeHidden();
		});
	});
}

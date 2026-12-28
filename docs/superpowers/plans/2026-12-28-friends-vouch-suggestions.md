# Friends' follows and links on "Sites you might follow" Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Suggest a site on Explore's "Sites you might follow" when at least two followed sites vouch for it, by following it or by linking to it (issue #623).

**Architecture:** Four small classes gather and judge the signal in the background, and write one summary option. `Daymark_Link_Notes` records which sites each followed post links to. `Daymark_Friend_Follow_Lists` reads each followed site's published follow list. `Daymark_Suggested_Site_Check` checks a candidate once (working feed, not a firehose, not many authors). `Daymark_Friend_Vouches` counts friends per site and writes the summary. `Daymark_Site_Suggestions` only reads that summary, so `GET /suggestions/sites` stays a local read.

**Tech Stack:** PHP 8.2+, WordPress 7.0+ (WP-Cron, `WP_HTML_Tag_Processor`, options, post meta), vanilla ES2020 in `assets/app.js`, PHPUnit (`WP_UnitTestCase`, HTTP mocked with `pre_http_request`), Playwright.

**Spec:** `docs/superpowers/specs/2026-12-28-friends-vouch-suggestions-design.md`. Read it first; this plan argues from it.

## Global Constraints

- The bar is **two different friends**, in any mix of follow and link. Never show a site on the strength of one friend.
- A friend is an **active** followed site (`Daymark_Subscriptions::get_active()`). Two follows on the same host (lower case, `www.` removed) are one friend.
- A link counts for **one year** from the post's `published_at`.
- Every outbound request goes through `Daymark_Subscription_Url_Guard::check()` and `Daymark_Outbound_Guard`, with a size limit, and only from WP-Cron or WP-CLI. Nothing is fetched while `GET /suggestions/sites` runs.
- No hand-kept list of platforms. No new setting. One filter, `daymark_site_suggestions_from_friends` (default `true`), turns everything in this plan off: no notes, no requests, no rows.
- Prefix `Daymark_` / `daymark_`, text domain `daymark`. Every user-facing string is translatable with placeholders and a `/* translators: */` comment; counts use `_n()`; name lists are whole sentences, never joined pieces. CSS uses logical properties.
- Run `composer phpcs`, `composer phpcs-tests`, `bin/check-i18n.sh` and `bin/check-rtl-css.sh` before each push.
- Every commit ends with the trailers `CLAUDE.md` requires: `Co-authored-by: jeffpaul <jeffpaul@hotmail.com>` and `Co-authored-by: Claude Code (<model>) <noreply@anthropic.com>`, plus any the harness adds.
- Work on branch `claude/project-thread-r7uixi`, draft PR #673. Never merge. **Nothing is marked ready before the trial in Task 7 and Jeff's answer.**
- PHPUnit: `WP_TESTS_DIR=/tmp/wordpress-tests-lib composer test -- --filter <Class>`. Options added here are stored with autoload `false`.

## Review Focus

Each line has its test in the task named.

1. A friend's follow-list address returns HTML, broken XML, or a file at the 1 MB limit: the cron run must not fatal, and the list kept from the last good read stays. (Task 3)
2. A followed post with hundreds of links, or HTML that makes the tag processor throw: at most 50 sites are noted and the poll goes on. (Task 1)
3. A candidate whose address or feed resolves to a private network address: refused, recorded as turned down, never retried inside 90 days. (Task 4)
4. The blog feed and the notes feed of one person are both followed and both link to a site: that is one friend, so no suggestion. (Task 5)
5. A suggested site is followed, or its friend unfollowed, before the summary is rebuilt: the row must already be gone on the next `GET /suggestions/sites`. (Tasks 5 and 8)

---

## File map

| File | Responsibility |
|------|----------------|
| `includes/class-link-notes.php` (new) | Which sites a followed post links to: read from HTML, kept as post meta, catch-up for saved posts |
| `includes/class-friend-follow-lists.php` (new) | Find, fetch, parse and keep each friend's published follow list |
| `includes/class-suggested-site-check.php` (new) | The one-time check of a candidate and its kept answers |
| `includes/class-friend-vouches.php` (new) | Count friends per site, write the summary, print the report |
| `includes/class-site-suggestions.php` | Read the summary, add the two reasons, the Not now rule |
| `includes/sources/class-subscription-source-*.php` (5) | Hand a post's linked sites on in `normalize()` |
| `includes/class-subscription-poller.php` | Store the note at arrival and again at a full fetch |
| `includes/class-subscription-post-type.php` | Register the `linked_sites` meta |
| `includes/class-rest-controller.php` | Follow a site falls back to the kept feed |
| `daymark.php`, `includes/class-plugin.php`, `uninstall.php` | Load, register, unschedule, remove |
| `assets/app.js`, `assets/app.css` | Row reasons, the address link, the note under the heading |
| `readme.txt`, `CHANGELOG.md`, `docs/architecture-decisions.md`, `CLAUDE.md` | Records |

Each new class is `require_once`d in `daymark.php` beside `class-site-suggestions.php`, registered from `Daymark_Plugin` beside `$this->followers->register()` (static `register()` is fine, as `Daymark_Followers` does), unscheduled in `Daymark_Plugin::deactivate()`, and cleaned up in `uninstall.php`. Do that wiring in the task that creates the class.

---

### Task 1: Note the sites a post links to

**Files:**
- Create: `includes/class-link-notes.php`, `tests/test-link-notes.php`
- Modify: `includes/class-subscription-post-type.php` (`register_meta()`), `daymark.php`, `uninstall.php`

**Interfaces:**
- Produces:
  - `Daymark_Link_Notes::META = 'linked_sites'` (post meta on `daymark_subscription_post`: JSON array of hosts)
  - `Daymark_Link_Notes::MAX_SITES = 50`
  - `Daymark_Link_Notes::host( string $url ): string` — lower-case host without `www.`, `''` when not `http`/`https`
  - `Daymark_Link_Notes::sites_in( string $html, string $own_host ): string[]`
  - `Daymark_Link_Notes::store( int $post_id, array $hosts ): void` — always writes, `[]` included, so "never read" and "read, none" differ
  - `Daymark_Link_Notes::for_post( int $post_id ): ?array` — `null` when never noted

- [ ] **Step 1: Write the failing tests** in `tests/test-link-notes.php` (`class Test_Link_Notes extends WP_UnitTestCase`):

```php
public function test_sites_in_keeps_other_peoples_hosts_once(): void {
	$html = '<p><a href="https://www.Elena.example/2026/hello/">a</a> <a href="http://elena.example/about">b</a>'
		. ' <a href="https://ana.example/older-post/">mine</a> <a href="mailto:x@y.example">m</a>'
		. ' <a href="https://cdn.example/pic.JPG">img</a> <a href="https://files.example/talk.pdf">pdf</a>'
		. ' <a href="/relative">r</a> <a href="https://sam.example/">c</a></p>';

	$this->assertSame( array( 'elena.example', 'sam.example' ), Daymark_Link_Notes::sites_in( $html, 'www.ana.example' ) );
}

public function test_sites_in_stops_at_fifty(): void {
	$html = '';
	for ( $i = 0; $i < 300; $i++ ) {
		$html .= '<a href="https://site' . $i . '.example/">x</a>';
	}
	$this->assertCount( 50, Daymark_Link_Notes::sites_in( $html, 'ana.example' ) );
}

public function test_sites_in_survives_broken_html(): void {
	$this->assertSame( array(), Daymark_Link_Notes::sites_in( '<a href="https://[bad', 'ana.example' ) );
	$this->assertSame( array(), Daymark_Link_Notes::sites_in( '', 'ana.example' ) );
}

public function test_store_and_read_back(): void {
	$post_id = self::factory()->post->create( array( 'post_type' => Daymark_Subscription_Post_Type::POST_TYPE ) );
	$this->assertNull( Daymark_Link_Notes::for_post( $post_id ) );
	Daymark_Link_Notes::store( $post_id, array() );
	$this->assertSame( array(), Daymark_Link_Notes::for_post( $post_id ) );
	Daymark_Link_Notes::store( $post_id, array( 'Elena.example', 'elena.example', 'not a host' ) );
	$this->assertSame( array( 'elena.example' ), Daymark_Link_Notes::for_post( $post_id ) );
}
```

- [ ] **Step 2: Run** `composer test -- --filter Test_Link_Notes`. Expected: FAIL, class not found.
- [ ] **Step 3: Implement `Daymark_Link_Notes`.** `sites_in()` walks `A` tags with `WP_HTML_Tag_Processor` inside `try`/`catch ( Throwable )` returning `array()` on a throw, the same way `Daymark_Subscription_Content_Sniffer::sniff()` does. A link straight to a file is skipped when its path ends in one of: `jpg jpeg png gif webp avif svg heic mp4 mov webm m4v mp3 m4a wav ogg flac pdf zip doc docx xls xlsx ppt pptx epub`. `store()` keeps only strings that are valid hosts after `host( 'https://' . $value )`.
- [ ] **Step 4: Register the meta** in `Daymark_Subscription_Post_Type::register_meta()`: key `linked_sites`, type `string`, single, default `''`, `show_in_rest` `false`, same `auth_callback`. Add `require_once` in `daymark.php` and `delete_post_meta_by_key( 'linked_sites' )` in `uninstall.php` beside the other meta removals.
- [ ] **Step 5: Run** the filter again. Expected: PASS (4 tests).
- [ ] **Step 6: Commit** `feat: note the sites a followed post links to (#623)`.

### Task 2: Hand the links on at arrival and at a full fetch

**Files:**
- Modify: the five `includes/sources/class-subscription-source-*.php`, `includes/class-subscription-poller.php`, `includes/class-link-notes.php`, `includes/class-plugin.php`, `uninstall.php`
- Test: one test added to each of `tests/test-subscription-source-{feed,jsonfeed,microformats,wordpress,friends}.php`; `tests/test-subscription-poller.php`; `tests/test-link-notes.php`

**Interfaces:**
- Consumes: Task 1.
- Produces:
  - Every source's `normalize()` result gains `'linked_sites' => string[]`.
  - `Daymark_Link_Notes::note_from_body( int $post_id ): void` — reads `body_content`, own host from the post's `permalink`, stores.
  - `Daymark_Link_Notes::CRON_CATCH_UP = 'daymark_link_notes_catch_up'`, option `daymark_link_notes_caught_up`, `Daymark_Link_Notes::register(): void`, `Daymark_Link_Notes::catch_up(): int` (posts handled this run), `Daymark_Link_Notes::unschedule(): void`.
  - Action `daymark_link_notes_changed` (no arguments), fired whenever a stored note changes.

- [ ] **Step 1: Write the failing source tests.** In each source's test file, one test named `test_normalize_hands_on_linked_sites` that normalizes an item whose body is `<p>See <a href="https://elena.example/post/">this</a> and <a href="{the item's own site}/other/">mine</a>.</p>` and asserts `$normalized['linked_sites'] === array( 'elena.example' )`. Use the HTML field each source already reads: `content` (falling back to `description`) for `feed`, `content_html` for `jsonfeed` and `microformats`, `content.rendered` for `wordpress`, `content` for `friends`. Own host is the host of the item's permalink.
- [ ] **Step 2: Write the failing poller tests** in `tests/test-subscription-poller.php`:

```php
public function test_ingest_stores_linked_sites_and_the_interaction_target(): void {
	$post_id = $this->poller->maybe_ingest_item(
		$this->subscription_id,
		array(
			'permalink'       => 'https://ana.example/reply-1/',
			'title'           => 'A reply',
			'linked_sites'    => array( 'elena.example' ),
			'interaction'     => 'reply',
			'interaction_url' => 'https://www.sam.example/notes/42',
		)
	);
	$this->assertSame( array( 'elena.example', 'sam.example' ), Daymark_Link_Notes::for_post( $post_id ) );
}

public function test_ingest_does_not_count_an_rsvp_target(): void { /* interaction 'rsvp' → only linked_sites kept */ }

public function test_full_fetch_replaces_the_note(): void {
	/* ingest with linked_sites [], mock the permalink's page to an <article> linking to
	   https://elena.example/x and to a link inside <div class="sharedaddy">https://share.example/</div>,
	   call fetch_full_content(), assert for_post() === [ 'elena.example' ]. */
}
```

Use whatever names the file's existing set-up gives the poller and the followed site.

- [ ] **Step 3: Write the failing catch-up test** in `tests/test-link-notes.php`: three followed posts; A has `content_state` `full`, `body_content` linking to `https://elena.example/` and no `linked_sites` meta; B is `full` and already noted; C is `excerpt_only`. `Daymark_Link_Notes::catch_up()` returns `1`, A's note is `array( 'elena.example' )`, B and C are untouched, and a second call returns `0` and sets option `daymark_link_notes_caught_up` to `1`.
- [ ] **Step 4: Run** `composer test -- --filter 'Test_Link_Notes|Test_Subscription_Poller|Test_Subscription_Source'`. Expected: the new tests FAIL.
- [ ] **Step 5: Implement.**
  - Each `normalize()` adds `'linked_sites' => Daymark_Link_Notes::sites_in( $html, $own_host )`.
  - `maybe_ingest_item()`: for a new post only, store `linked_sites` plus `Daymark_Link_Notes::host( interaction_url )` when `interaction` is `reply`, `repost`, `like` or `bookmark`. Skip all of it when the feature filter is off.
  - `fetch_full_content()`: after `body_content` is saved, call `Daymark_Link_Notes::note_from_body( $post_id )`. It keeps the interaction target already noted.
  - `catch_up()`: up to 50 `publish` followed posts with `content_state` `full`, no `linked_sites` meta, `published_at` within a year; calls `note_from_body()` on each; when none are left sets the option and stops. `register()` hooks the cron action and, on `init` priority 30, schedules a single event when the option is unset and the feature is on; a run that handled 50 schedules the next one a minute later.
  - Fire `daymark_link_notes_changed` from `store()` when the value changed.
  - Wire `register()`, `unschedule()` in `deactivate()`, and in `uninstall.php` `wp_unschedule_hook( 'daymark_link_notes_catch_up' )` and `delete_option( 'daymark_link_notes_caught_up' )`.
- [ ] **Step 6: Run** the same filter. Expected: PASS.
- [ ] **Step 7: Commit** `feat: keep linked sites at arrival and at a full fetch (#623)`.

### Task 3: Read friends' published follow lists

**Files:**
- Create: `includes/class-friend-follow-lists.php`, `tests/test-friend-follow-lists.php`
- Modify: `daymark.php`, `includes/class-plugin.php`, `uninstall.php`

**Interfaces:**
- Produces:
  - Option `daymark_friend_follow_lists`: `array<int subscription_id, array{checked_at: int, entries: array<int, array{name: string, site_url: string, feed_url: string, first_seen: int}>}>`
  - `Daymark_Friend_Follow_Lists::CRON = 'daymark_friend_follow_lists'` (hourly), `PER_RUN = 5`, `RECHECK_AFTER = WEEK_IN_SECONDS`, `MAX_BYTES = MB_IN_BYTES`, `MAX_ENTRIES = 500`
  - `::parse( string $xml ): array<int, array{name: string, site_url: string, feed_url: string}>`
  - `::refresh( int $subscription_id ): true|WP_Error`
  - `::run(): int` (friends checked), `::all(): array` (the option), `::forget( int $subscription_id ): void`, `::register(): void`, `::unschedule(): void`
  - Action `daymark_friend_follow_lists_changed`.

- [ ] **Step 1: Write the failing tests.**

```php
public function test_parse_flattens_groups_and_skips_empty_rows(): void {
	$xml = '<?xml version="1.0"?><opml version="2.0"><body>'
		. '<outline text="Friends"><outline type="rss" text="Elena Marsh" xmlUrl="https://elena.example/feed/" htmlUrl="https://elena.example/"/></outline>'
		. '<outline text="Feed only" xmlUrl="https://sam.example/feed.xml"/>'
		. '<outline text="A heading with nothing"/></body></opml>';

	$this->assertSame(
		array(
			array( 'name' => 'Elena Marsh', 'site_url' => 'https://elena.example/', 'feed_url' => 'https://elena.example/feed/' ),
			array( 'name' => 'Feed only', 'site_url' => '', 'feed_url' => 'https://sam.example/feed.xml' ),
		),
		Daymark_Friend_Follow_Lists::parse( $xml )
	);
}

public function test_parse_gives_nothing_for_html_or_broken_xml(): void {
	$this->assertSame( array(), Daymark_Friend_Follow_Lists::parse( '<!doctype html><html><body>Not found</body></html>' ) );
	$this->assertSame( array(), Daymark_Friend_Follow_Lists::parse( '<opml><body><outline' ) );
}

public function test_parse_stops_at_five_hundred(): void { /* 600 outlines → 500 */ }

public function test_refresh_finds_the_list_from_the_home_page(): void {
	/* home page mocked with <link rel="blogroll" href="/?daymark_blogroll=opml">, that address mocked with the OPML above.
	   refresh() === true; all()[ $id ]['entries'][0]['name'] === 'Elena Marsh'; first_seen is set. */
}

public function test_refresh_keeps_first_seen_and_the_last_good_list(): void {
	/* refresh once; then mock the list address to return 1 MB of bytes → refresh() is a WP_Error,
	   entries unchanged. Then mock a good list again an hour later → first_seen of Elena unchanged. */
}

public function test_a_site_with_no_list_is_marked_checked(): void { /* no <link rel="blogroll"> → true, entries [], checked_at set */ }

public function test_run_checks_five_stale_friends_and_forget_drops_one(): void { /* 7 active follows → run() === 5; forget( $id ) removes the key */ }
```

- [ ] **Step 2: Run** `composer test -- --filter Test_Friend_Follow_Lists`. Expected: FAIL, class not found.
- [ ] **Step 3: Implement.** `refresh()`: guard-check and fetch the friend's `site_url` (`Daymark_Outbound_Guard::get()` with `limit_response_size`), read `<link>` tags with `Daymark_Subscription_Link_Tags::read()`, take the first whose `rel` holds the token `blogroll`, resolve its `href` against the page, guard-check and fetch it, and treat a body at or over `MAX_BYTES` as a failure. `parse()` uses `DOMDocument` with errors suppressed, as `Daymark_Subscription_OPML::import()` does, keeps outlines that have `xmlUrl` or `htmlUrl`, and cleans values with `esc_url_raw()` and `sanitize_text_field()`. An entry is the same entry across refreshes when its `feed_url`, else its `site_url`, matches. `register()` hooks the cron action, schedules it hourly from `init` priority 30 when the feature is on, hooks `daymark_subscription_deleted` to `forget()`, and fires `daymark_friend_follow_lists_changed` when a stored list changed.
- [ ] **Step 4: Wire up** the load, `register()`, `unschedule()`, and in `uninstall.php` the option and the hook.
- [ ] **Step 5: Run** the filter. Expected: PASS.
- [ ] **Step 6: Commit** `feat: read followed sites' published follow lists (#623)`.

### Task 4: The check before a site is shown

**Files:**
- Create: `includes/class-suggested-site-check.php`, `tests/test-suggested-site-check.php`
- Modify: `daymark.php`, `includes/class-plugin.php`, `uninstall.php`

**Interfaces:**
- Produces:
  - Option `daymark_suggested_site_checks`: `array<string site_id, array{status: 'ok'|'turned_down', reason: string, feed_url: string, name: string, checked_at: int}>`
  - Constants `SAMPLE = 10`, `MIN_SPAN = 3 * DAY_IN_SECONDS`, `MAX_AUTHORS = 3`, `RECHECK_AFTER = 90 * DAY_IN_SECONDS`, `PER_RUN = 3`, `CRON = 'daymark_suggested_site_check'`
  - `::judge( array $items ): string` — `$items` are `normalize()` results; returns `''` (fine), `'no_posts'`, `'too_busy'` or `'many_authors'`
  - `::check( array $candidate ): array` — `$candidate` is `array{id: string, url: string, feed_url: string, name: string}`; returns and stores the option entry
  - `::status( string $site_id ): string` — `'ok'`, `'turned_down'`, or `'unknown'` (never checked, or turned down more than 90 days ago)
  - `::get( string $site_id ): ?array`, `::feed_for( string $url ): string` (the kept feed of an `ok` site whose id matches the address, else `''`)
  - `::queue( array $candidates ): void`, `::run( int $limit = self::PER_RUN ): int`, `::register()`, `::unschedule()`
  - Action `daymark_suggested_site_checked`.

- [ ] **Step 1: Write the failing tests.**

```php
private function items( int $count, int $hours_apart, array $authors = array( 'Elena' ) ): array { /* newest first, published_at as 'Y-m-d H:i:s' UTC, author cycling through $authors */ }

public function test_judge(): void {
	$this->assertSame( 'no_posts', Daymark_Suggested_Site_Check::judge( array() ) );
	$this->assertSame( '', Daymark_Suggested_Site_Check::judge( $this->items( 10, 48 ) ) );
	$this->assertSame( 'too_busy', Daymark_Suggested_Site_Check::judge( $this->items( 10, 7 ) ) );      // ten posts in 63 hours
	$this->assertSame( '', Daymark_Suggested_Site_Check::judge( $this->items( 4, 1 ) ) );               // a new blog, not a firehose
	$this->assertSame( 'many_authors', Daymark_Suggested_Site_Check::judge( $this->items( 10, 48, array( 'A', 'B', 'C', 'D' ) ) ) );
	$this->assertSame( '', Daymark_Suggested_Site_Check::judge( $this->items( 10, 48, array( 'A', 'B', 'C' ) ) ) );
}

public function test_judge_ignores_posts_with_no_date_for_the_span(): void { /* 12 items, 4 undated, 8 dated an hour apart → '' */ }

public function test_check_uses_the_list_feed_then_falls_back_to_the_page(): void {
	/* feed_url mocked 404, front page mocked with a <link rel="alternate" type="application/rss+xml">, that feed mocked calm.
	   check() → status 'ok', feed_url is the discovered one, name kept from the candidate. */
}

public function test_check_turns_down_a_site_with_no_feed(): void { /* reason 'no_feed' */ }

public function test_check_refuses_a_private_address_and_is_not_retried(): void {
	/* candidate url http://192.168.1.10/ → status 'turned_down', no HTTP request recorded;
	   status() is 'turned_down' now and 'unknown' once checked_at is 91 days old. */
}

public function test_run_checks_three_and_keeps_the_rest_queued(): void { /* queue 5 → run() === 3, then 2 */ }
```

- [ ] **Step 2: Run** `composer test -- --filter Test_Suggested_Site_Check`. Expected: FAIL.
- [ ] **Step 3: Implement.** `check()`: resolve a feed with `Daymark_Plugin::instance()->subscriptions->discover_candidates()`, first on `feed_url` when given, then on `url`; pick `Daymark_Subscriptions::most_optimal_candidate_index()`; `fetch()` through that candidate's source from the registry and `normalize()` the items; wrap it in `try`/`catch ( Throwable )` so one bad site never stops the run. Reasons: `no_feed`, `no_posts`, `too_busy`, `many_authors`. `judge()` looks at the `SAMPLE` newest dated items; the span rule applies only when there are `SAMPLE` of them. When the candidate has no name, ask `Daymark_Subscription_Source_Feed::get_site_title()`. The queue is option `daymark_suggested_site_check_queue`; `queue()` adds only candidates whose `status()` is `unknown` and schedules a single event; `run()` reschedules itself five minutes later while the queue is not empty.
- [ ] **Step 4: Wire up**, including both options and the hook in `uninstall.php`.
- [ ] **Step 5: Run** the filter. Expected: PASS.
- [ ] **Step 6: Commit** `feat: check a suggested site once before it can show (#623)`.

### Task 5: Count friends and write the summary

**Files:**
- Create: `includes/class-friend-vouches.php`, `tests/test-friend-vouches.php`
- Modify: `includes/class-site-suggestions.php` (make `address()` public, add `is_followed_address()`), `daymark.php`, `includes/class-plugin.php`, `uninstall.php`

**Interfaces:**
- Consumes: `Daymark_Link_Notes`, `Daymark_Friend_Follow_Lists::all()`, `Daymark_Suggested_Site_Check::status()/get()/queue()`.
- Produces:
  - `Daymark_Site_Suggestions::address( string $url ): ?array` (now public), `Daymark_Site_Suggestions::is_followed_address( array $address ): bool`
  - `Daymark_Friend_Vouches::MIN_FRIENDS = 2` (filter `daymark_site_suggestions_min_friends`), `LINK_WINDOW = YEAR_IN_SECONDS`
  - `::enabled(): bool` (filter `daymark_site_suggestions_from_friends`)
  - `::candidates(): array` — every site at the bar, checked or not:
    `array<int, array{id: string, url: string, name: string, feed_url: string, latest: int, follows: string[], links: string[]}>` (`follows` and `links` are friends' names, sorted; a friend who both follows and links is in `follows` only)
  - `::rebuild(): void` — writes option `daymark_friend_vouches` with the candidates whose check is `ok`, and queues the `unknown` ones
  - `::suggestions(): array` — the option, or `array()` when the feature is off
  - `::mark_dirty(): void` — schedules `daymark_friend_vouches_rebuild` one minute out unless already scheduled
  - `::report(): string`, `::run_all_now(): void` (WP-CLI only)
  - `::register()`, `::unschedule()`

- [ ] **Step 1: Write the failing tests.** Helpers: `follow( $site_url, $title )` creates an active follow; `linked( $subscription_id, $hosts, $days_ago = 1 )` creates a published followed post with `subscription_id`, `published_at` and a stored note; `lists( $subscription_id, $entries )` writes that friend's follow list; `passed( $site_id )` stores an `ok` check.

```php
public function test_two_friends_linking_is_a_candidate_and_one_is_not(): void {
	$ana = $this->follow( 'https://ana.example/', 'Ana Ruiz' );
	$sam = $this->follow( 'https://sam.example/', 'Sam Okafor' );
	$this->linked( $ana, array( 'elena.example', 'lonely.example' ) );
	$this->linked( $sam, array( 'elena.example' ) );

	$found = Daymark_Friend_Vouches::candidates();
	$this->assertCount( 1, $found );
	$this->assertSame( 'elena.example', $found[0]['id'] );
	$this->assertSame( array( 'Ana Ruiz', 'Sam Okafor' ), $found[0]['links'] );
	$this->assertSame( array(), $found[0]['follows'] );
}

public function test_two_feeds_on_one_host_are_one_friend(): void {
	/* follow https://ana.example/ and https://www.ana.example/notes/ (different feed_url); both link elena.example → no candidate */
}

public function test_a_follow_and_a_link_from_different_friends_count(): void { /* follows [Ana Ruiz], links [Sam Okafor] */ }
public function test_one_friend_following_and_linking_is_still_one(): void { /* no candidate */ }
public function test_two_friends_following_use_the_lists_name_and_feed(): void { /* name 'Elena Marsh', feed_url from the list, id 'elena.example' for site_url https://elena.example/ */ }
public function test_links_older_than_a_year_and_trashed_posts_do_not_count(): void {}
public function test_paused_or_unfollowed_friends_do_not_count(): void {}
public function test_this_site_and_followed_sites_are_never_candidates(): void {}
public function test_a_listed_address_on_a_linked_host_is_one_site(): void {
	/* Ana's list has https://elena.example/blog/, Sam links elena.example → one candidate, id 'elena.example/blog', follows [Ana], links [Sam] */
}
public function test_rebuild_keeps_only_checked_sites_and_queues_the_rest(): void {
	/* two candidates, one passed(): suggestions() has that one; the queue option holds the other's id */
}
public function test_latest_is_the_newest_link_or_first_seen(): void {}
public function test_unfollowing_a_friend_rebuilds_at_once(): void {
	/* Ana and Sam link elena.example, passed(), rebuild() → 1 suggestion. unsubscribe( $sam ) → suggestions() === [] with no cron run. */
}
public function test_feature_filter_off_gives_nothing(): void { /* add_filter( 'daymark_site_suggestions_from_friends', '__return_false' ) → suggestions() === [] and rebuild() makes no queue */ }
public function test_report_names_shown_waiting_and_turned_down_sites(): void {
	/* report() contains "elena.example", "Linked by Ana Ruiz, Sam Okafor", "shown";
	   a turned-down one with "turned down: too_busy"; a third with "waiting for its check" */
}
```

- [ ] **Step 2: Run** `composer test -- --filter Test_Friend_Vouches`. Expected: FAIL.
- [ ] **Step 3: Implement.** A friend's key is `Daymark_Link_Notes::host( site_url )` and its name is `Daymark_Blogroll::label()`. A linked site's id is its host. A listed site's id comes from `Daymark_Site_Suggestions::address()` on its `site_url`, or on its `feed_url` itself when the list gave no site address (never the feed's host alone: many people's feeds share one feed host). Two ids are one site by the existing rule (same host, and one is the front page or sits above the other); the deeper, listed address is the one kept. Read notes with one query over published followed posts whose `published_at` is inside the window. `rebuild()` fills an empty `name` and `feed_url` from the check's kept answer. `register()` hooks `mark_dirty()` to `daymark_link_notes_changed`, `daymark_friend_follow_lists_changed` and `daymark_suggested_site_checked`; it hooks `rebuild()` itself to the cron action and to `daymark_subscription_created` and `daymark_subscription_deleted`, so a follow or an unfollow shows at once (it is a local read). `report()` is plain text, one site per line, for `wp eval`. `run_all_now()` returns at once unless `defined( 'WP_CLI' ) && WP_CLI`; it refreshes every friend's list, runs the catch-up to the end, rebuilds, runs every queued check with no per-run limit, and rebuilds again.
- [ ] **Step 4: Wire up**, including option `daymark_friend_vouches` and hook `daymark_friend_vouches_rebuild` in `uninstall.php`.
- [ ] **Step 5: Run** the filter, then `composer test -- --filter Test_Site_Suggestions` (the visibility change must not break it). Expected: PASS.
- [ ] **Step 6: Commit** `feat: count the friends who vouch for a site (#623)`.

### Task 6: Push and bring CI to green

- [ ] **Step 1:** Run `composer phpcs`, `composer phpcs-tests`, `composer phpcompat`, `bin/check-i18n.sh`, and the whole PHPUnit suite once. Expected: all pass.
- [ ] **Step 2:** Push. Update PR #673's description: the engine is in, no screen change yet, the trial is next. Keep it a draft.
- [ ] **Step 3:** Fix anything CI reports before going on.

### Task 7: The trial (gate, needs Jeff)

Nothing after this task is built until Jeff has read the report and said the results meet his bar.

- [ ] **Step 1:** Ask Jeff for his follow-list export (Settings -> Daymark -> Import / Export) and for a Remote Control session on the Mac with the Local site `wp71` running, or for him to run the two commands himself.
- [ ] **Step 2:** On the Local site, with this branch checked out: import the export on the Import / Export tab, let the first poll finish, then run from `~/Local Sites/wp71/app/public`:

```bash
wp eval 'Daymark_Friend_Vouches::run_all_now(); echo Daymark_Friend_Vouches::report();'
```

- [ ] **Step 3:** Give Jeff the report: what would be shown and why, what was turned down and why, and how many sites had one friend only. Say plainly that a feed holds only a site's latest posts, so the link side undercounts.
- [ ] **Step 4:** Act on his answer. If a number must change (`MIN_FRIENDS`, `MIN_SPAN`, `MAX_AUTHORS`), change the constant and its tests, rerun, and show him again. If the results cannot meet the bar, stop and say so.

### Task 8: Show friends' reasons on the list

**Files:**
- Modify: `includes/class-site-suggestions.php`, `includes/class-rest-controller.php` (doc comment of `get_site_suggestions()`)
- Test: `tests/test-site-suggestions.php`

**Interfaces:**
- Consumes: `Daymark_Friend_Vouches::suggestions()`.
- Produces: `for_user()` reasons gain `array{kind: 'friends_follow'|'friends_link', count: int, names: string[]}` where `count` is how many friends and `names` is the first two. Reason order on a row: `follows_you`, `friends_follow`, `friends_link`, then the response reasons. Existing reasons keep their shape.

- [ ] **Step 1: Write the failing tests** (set option `daymark_friend_vouches` directly):

```php
public function test_a_friends_site_is_listed_with_its_reasons(): void {
	update_option( 'daymark_friend_vouches', array( array(
		'id' => 'elena.example', 'url' => 'https://elena.example/', 'name' => 'Elena Marsh', 'feed_url' => 'https://elena.example/feed/',
		'latest' => time() - 60, 'follows' => array( 'Ana Ruiz' ), 'links' => array( 'Kit Lee', 'Mo Diaz', 'Sam Okafor' ),
	) ), false );

	$list = Daymark_Site_Suggestions::for_user( $this->admin_id );
	$this->assertSame( 'Elena Marsh', $list[0]['name'] );
	$this->assertSame(
		array(
			array( 'kind' => 'friends_follow', 'count' => 1, 'names' => array( 'Ana Ruiz' ) ),
			array( 'kind' => 'friends_link', 'count' => 3, 'names' => array( 'Kit Lee', 'Mo Diaz' ) ),
		),
		$list[0]['reasons']
	);
}

public function test_a_follower_and_a_friends_site_share_one_row(): void { /* follower at https://elena.example/blog/ + summary id elena.example → one row, follows_you first */ }
public function test_a_site_followed_since_the_rebuild_is_left_out(): void { /* summary has elena.example; then follow it → not listed */ }
public function test_order_is_newest_first_across_all_reasons_and_capped_at_five(): void {}
public function test_feature_filter_off_shows_only_the_old_reasons(): void {}
```

- [ ] **Step 2: Run** `composer test -- --filter Test_Site_Suggestions`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement** in `for_user()`: after followers and responses, fold in each summary entry, joining an existing row by the same-site rule and otherwise starting one with `blank()`. The followed, own-site and dismissed filters already run after this, which is what covers Review Focus 5.
- [ ] **Step 4: Run** the filter. Expected: PASS.
- [ ] **Step 5: Commit** `feat: list sites friends follow or link to (#623)`.

### Task 9: Not now holds across addresses

**Files:**
- Modify: `includes/class-site-suggestions.php`, `uninstall.php`
- Test: `tests/test-site-suggestions.php`

**Interfaces:**
- Produces: user meta `daymark_site_suggestions_dismissed_hosts` (`Daymark_Site_Suggestions::HOSTS_META_KEY`): keys of host front pages hidden because a deeper address on that host was dismissed. `dismiss( int $user_id, string $key ): void` keeps its signature.

- [ ] **Step 1: Write the failing tests.**

```php
public function test_dismissing_a_deeper_address_hides_the_hosts_front_page(): void {
	/* follower at https://elena.example/blog/ → dismiss its key. Then summary gives id 'elena.example' → not listed. */
}
public function test_dismissing_a_front_page_hides_every_address_on_the_host(): void {
	/* summary id 'elena.example' → dismiss. Then a follower at https://elena.example/blog/ → not listed. */
}
public function test_dismissing_one_profile_keeps_another_on_a_shared_host(): void {
	/* followers at https://social.example/@a and https://social.example/@b → dismiss @a → @b still listed. */
}
public function test_old_dismissals_still_work(): void { /* only the old meta set, with one key → that site stays hidden */ }
```

- [ ] **Step 2: Run** the filter. Expected: the first two FAIL.
- [ ] **Step 3: Implement.** `dismiss()` finds the row the key names among the current undismissed rows; when its path is not empty it also adds the key of that host's front page to `HOSTS_META_KEY` (same 300 limit). A row is hidden when its own key is in the old list; or it is a front page and its key is in the hosts list; or it is a deeper address and its host's front-page key is in the old list. Add `delete_metadata( 'user', 0, 'daymark_site_suggestions_dismissed_hosts', '', true )` to `uninstall.php`.
- [ ] **Step 4: Run** the filter. Expected: PASS.
- [ ] **Step 5: Commit** `fix: Not now holds when a site returns under another address (#623)`.

### Task 10: Follow falls back to the kept feed

**Files:**
- Modify: `includes/class-rest-controller.php` (`discover_subscription()`)
- Test: `tests/test-rest-subscriptions.php`

**Interfaces:**
- Consumes: `Daymark_Suggested_Site_Check::feed_for( string $url ): string`.

- [ ] **Step 1: Write the failing test** `test_discover_falls_back_to_the_feed_kept_by_the_check`: store an `ok` check for `elena.example` with `feed_url` `https://elena.example/hidden-feed.xml`; mock the front page with no feed links and the usual guessed feed paths as 404; mock the kept feed with a valid RSS document. `POST /daymark/v1/subscriptions/discover` with `site_url` `https://elena.example/` answers 200 with one candidate whose `url` is the kept feed. A second test: with no kept feed the answer is still 422 `daymark_subscription_no_feed_found`.
- [ ] **Step 2: Run** `composer test -- --filter Test_Rest_Subscriptions`. Expected: the first new test FAILS.
- [ ] **Step 3: Implement.** Only when `discover_candidates()` returns `daymark_subscription_no_feed_found` and `feed_for()` is not empty, call `discover_candidates()` again with the kept feed. The kept feed passes the same URL guard as a typed address, because it goes through the same method. The transient keeps the original `site_url`.
- [ ] **Step 4: Run** the filter. Expected: PASS.
- [ ] **Step 5: Commit** `feat: Follow a site uses the feed the check found (#623)`.

### Task 11: The rows in the app

**Files:**
- Modify: `assets/app.js` (`siteSuggestionReason()`, `renderSiteSuggestion()`, the note in `ExploreScreen`), `assets/app.css`
- Test: `tests/e2e/daymark.spec.js`

- [ ] **Step 1: Write the failing browser test** `Explore lists sites friends follow or link to`: `page.route( '**/daymark/v1/suggestions/sites', … )` answers with three sites (made-up names only):
  1. Elena Marsh, `https://elena.example/`, reasons `friends_follow` count 2 names `['Ana Ruiz', 'Sam Okafor']`
  2. Kitchen Notes, `https://kitchennotes.example/`, reasons `friends_link` count 3 names `['Ana Ruiz', 'Sam Okafor']`
  3. Tomas Lindqvist, `https://tomas.example/`, reasons `friends_follow` count 1 names `['Ana Ruiz']` and `friends_link` count 1 names `['Sam Okafor']`

  Open Explore and assert, inside `[data-explore-suggest]`: row 1 contains `Followed by Ana Ruiz and Sam Okafor`; row 2 contains `Linked by Ana Ruiz, Sam Okafor and 1 other`; row 3 contains `Followed by Ana Ruiz` and `Linked by Sam Okafor`; row 1's `a.daymark-suggest__host` has `href` `https://elena.example/`, `target` `_blank` and `rel` `noopener noreferrer`; the section's note reads `From people around your site and the sites you follow. Nothing here is ranked.`
- [ ] **Step 2: Run** `npx playwright test -g "friends follow or link" --trace off`. Expected: FAIL.
- [ ] **Step 3: Implement.** Exact strings, each with a translators comment:
  - `Followed by %s` / `Linked by %s`
  - `Followed by %1$s and %2$s` / `Linked by %1$s and %2$s`
  - `_n( 'Followed by %1$s, %2$s and %3$d other', 'Followed by %1$s, %2$s and %3$d others', n )` and the same for `Linked by`, where `n` is `count - 2`
  - the note above.

  The address becomes a link only when `site.url` starts with `http://` or `https://`; otherwise it stays a `<span>`. Style the link to look like the address does today, with a visible focus ring and logical properties only.
- [ ] **Step 4: Run** the test, then `bin/check-i18n.sh` and `bin/check-rtl-css.sh`. Expected: PASS.
- [ ] **Step 5: Take before and after pictures** of the section (light and dark, a phone width) with made-up friends, save them under `.github/pr-media/` as the repo's other PR pictures are, and under `/mnt/project-files/site-suggestions-623/`.
- [ ] **Step 6: Commit** `feat: show who follows or links to a suggested site (#623)`.

### Task 12: Records

**Files:**
- Modify: `readme.txt`, `CHANGELOG.md`, `docs/architecture-decisions.md`, `CLAUDE.md`, `docs/roadmap.md` if it lists #623

- [ ] **Step 1: `readme.txt`.** In the FAQ entry "What does my site send to the sites I follow?", add to **Sites you follow** that about once a week your site also looks on a followed site's home page for a published list of the sites it follows and reads that list. Add to **Link previews and embeds** that when two or more of the sites you follow link to or follow the same site, your site reads that site's feed, and its home page if needed, once, to see whether it can be suggested on Explore. Keep both to one sentence each. Run the Plugin Check word count the CI job uses and confirm both sections are under the limit; trim elsewhere in the same entry if not.
- [ ] **Step 2: `CHANGELOG.md`**, under `## [Unreleased]` -> `### Added`, with the PR link:
  `- Explore's "Sites you might follow" now also suggests a site when two or more of the sites you follow also follow it or have linked to it, and says who: "Followed by Ana and Sam". A site is checked once before it appears, so the Follow button always works, and the address on each row opens the site so you can look first.`
- [ ] **Step 3: `docs/architecture-decisions.md`.** One new row, "Explore: sites friends follow or link to (issue #623, Unreleased)", in the Decision | Value | Rationale shape: the bar and the mix, both sources and their limits, the check and its numbers, where the notes live, the three cron hooks, the feature filter, the Not now rule, the Follow fallback, and Jeff's reason (strong suggestions, an empty list over a weak one). Point the #621 row at it.
- [ ] **Step 4: `CLAUDE.md`.** Update the `GET /daymark/v1/suggestions/sites` line (also sites two followed sites follow or link to) and the Non-goals bullet about "Sites you might follow" (the owner's own circle now includes what the sites they follow vouch for; one friend alone, popularity and anything from outside stay out).
- [ ] **Step 5:** Run every check in Global Constraints and the whole PHPUnit suite once. Expected: all pass.
- [ ] **Step 6: Commit** `docs: record suggestions from friends' follows and links (#623)`, push, and rewrite PR #673's description from the template: Summary, Details, `Fixes #623`, the changelog entry verbatim, the trial's outcome, and the pictures. Leave it a draft for Jeff.

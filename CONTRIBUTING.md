# Contributing to Daymark

Thanks for your interest in improving Mark — a phone-first publishing
experience for WordPress. Contributions of all kinds are welcome: bug
reports, fixes, tests, docs, and new connectors.

This project follows a [Code of Conduct](CODE_OF_CONDUCT.md); by
participating, you are expected to uphold it.

## Product principles

Daymark is built around eight product principles — the authoritative,
implication-mapped list is in
[CLAUDE.md → Product principles](CLAUDE.md#product-principles). Read them
before proposing a feature or a connector; in short, for anyone extending the
plugin:

1. Publishing comes before editing.
2. Your site is the source of truth.
3. Mobile is the primary creation experience.
4. Media is first-class.
5. Everything should be publishable in under 30 seconds.
6. AI assists the creator, never replaces them.
7. Progressive disclosure: simple by default, powerful when needed.
8. Every daymark is portable and future-proof.

In practice this means: don't add a step or required field to the publish
flow without weighing it against principle 5; a connector or AI integration
must never block or gate publishing (principles 1 and 6); new configuration
that isn't touched often belongs in wp-admin, not the app shell (principle
7); and a Mark stays a standard `post` — no custom post type, no proprietary
format (principle 8). A PR that trades one of these off should say so
explicitly in its description.

Before proposing a new screen, extension point, or UI direction, also read
**[docs/design-principles.md](docs/design-principles.md)** — the rubric for
what Daymark should *feel* like (borrowing from Path, Day One, WordPress, and
modern PWAs, while deliberately leaving the rest of each behind). Where the
eight principles above decide *what wins*, this rubric decides *what it
should feel like while winning*. A PR that drifts toward social-feed
mechanics, native app chrome, or wp-admin chrome inside the app shell is
likely to be asked to change direction even if it works correctly.

## Ways to contribute

- **Report a bug or request a feature** via
  [GitHub issues](https://github.com/jeffpaul/daymark/issues). Include your
  WordPress and PHP versions, the steps to reproduce, and what you expected
  to happen. Start it with a short plain-language summary (see
  [Start with a plain-language summary](#start-with-a-plain-language-summary)).
  Search existing and closed issues first — with this many past
  reports, a duplicate is likely. **Found a security vulnerability?** Do not
  open a public issue — see [SECURITY.md](SECURITY.md) for private
  reporting instead.
- **General support question, not a bug?** Once Daymark is published on
  wordpress.org, use the plugin's own
  [support forum](https://wordpress.org/support/plugin/daymark/) there for
  "how do I…" questions from site owners — GitHub issues are for bugs,
  feature requests, and development work on the code itself.
- **Claim an issue before starting significant work.** A short comment ("I'd
  like to work on this") avoids two people building the same fix in
  parallel; a maintainer will confirm or point out if someone's already on
  it. For a small, obvious fix (a typo, a one-line bug), just open the PR —
  no need to claim it first.
- **Open a pull request** for fixes and improvements (see
  [Pull requests](#pull-requests) below).
- **Build a connector.** Daymark's adapter layer
  (`daymark_register_connectors` + `daymark_import_network_responses`) is open
  to any network — a companion plugin can register a real destination
  without changing Daymark core.

## Start with a plain-language summary

Every issue and every pull request opens with a short **Summary**: two to
four sentences that a middle-school student could follow. Say what is
wrong or what changes, who notices it, and why it matters. Leave out class
names, file paths, and jargon. The detailed write-up goes below it.

The summary is how a maintainer decides, in one read, what a report or a
change is about. This matters most when an AI coding agent wrote most of
the issue or PR. Agent-written text is often long and dense, and the
summary is the part a person must be able to check quickly. If you can't
explain the change simply, it is probably not ready to submit yet.

A good PR summary:

> When you liked a post twice, Daymark saved two copies of your like.
> This change makes Daymark notice the first like and reuse it, so you
> only ever get one.

A summary that is too technical:

> Adds server-side idempotency to `Daymark_Publisher::publish()` keyed on
> `_daymark_like_of` and fixes stale `liked_mark_id` state in `_bySubId`.

Both issue forms and the PR template have a Summary section for this.

## Repository layout

This repository **is** the plugin: `daymark.php` lives at the repo root and
the repo is symlinked into a WordPress install as `wp-content/plugins/daymark`.

| Path | What it is |
|---|---|
| `daymark.php`, `includes/`, `templates/`, `assets/` | The Daymark plugin itself |
| `tests/` | PHPUnit tests, the WP-CLI smoke suite (`tests/smoke.sh`), and Playwright E2E (`tests/e2e/`) |
| `wp-hooks-docs/` | Docusaurus site for the generated hook reference |
| `docs/` | Product/spec documents (excluded from the distributed plugin) |

`.distignore` controls what is excluded from the built plugin zip (tests,
tooling, and docs are all excluded). `.gitattributes` does the same for the
"Source code" archives GitHub builds for each tag. A new development-only file
at the repo root goes in both lists; `bin/check-dist.sh` fails when the two
would ship different files, or when a Markdown file would ship at the top of
the plugin, and CI runs it.

## Development setup

### Requirements

- **WordPress 7.1+** (Daymark uses the Connectors API and AI Client that arrived in 7.0)
- **PHP 8.2+**
- **Composer** (PHP dependencies, PHPUnit, and coding standards)
- **Node.js 18+** (for the Playwright E2E suite)
- A local WordPress site. [Local by Flywheel](https://localwp.com/) is what
  the plugin is developed against, but any local WP 7.1 or later works.

### Install

Symlink the repo into your site's plugins directory and activate:

```bash
ln -s /path/to/daymark /path/to/wp/wp-content/plugins/daymark
wp plugin activate daymark
```

Then visit `/daymark` on a phone-sized viewport while logged in.

## Testing

All changes should keep the suites green and add coverage for new behavior.

### PHPUnit

```bash
composer install

# Once per machine — installs the WordPress test library:
bash bin/install-wp-tests.sh wordpress_test root '' 127.0.0.1 7.0

# Run the suite (macOS uses $TMPDIR; Linux/CI use /tmp):
WP_TESTS_DIR=$TMPDIR/wordpress-tests-lib composer test
```

### Coding standards (PHPCS / WordPress Coding Standards)

```bash
composer phpcs        # report violations
composer phpcs:fix    # auto-fix what phpcbf can
composer phpcs-tests  # the same standards against the test suite
composer phpcompat    # PHP 8.2+ compatibility (PHPCompatibility standard)
```

The ruleset is `phpcs.xml.dist`; the test-suite run uses `phpcs-tests.xml.dist`,
which keeps the same baseline while dropping docblock checks and global-prefix
rules that the WordPress test harness requires. A clean PHPCS run across both is
required to merge, and CI runs `composer phpcs` and `composer phpcs-tests` on
every PR.

### WP-CLI smoke suite

Runs a broad set of assertions against a live site with the plugin active:

```bash
WP=/path/to/wp-cli-wrapper bash tests/smoke.sh
```

### Browser E2E (Playwright)

```bash
npm ci && npx playwright install chromium   # once per machine

WP_BASE_URL=http://yoursite.local \
WP_ADMIN_USER=admin WP_ADMIN_PASS=password \
npx playwright test
```

The E2E suite needs a live WordPress with pretty permalinks and an admin
account. Some scenarios exercise the *connected* connector path against a
stubbed AT Protocol API — see the setup notes at the top of
`tests/e2e/daymark.spec.js` for the fixtures and options involved.

If the site is served by `wp server` (as CI does), copy the plugin into
`wp-content/plugins/daymark` rather than symlinking it. Since WP-CLI 3.0,
`wp server` answers 404 for a file whose real path is outside the site's
folder, so a symlinked plugin's scripts and styles never load.

## Coding standards and conventions

- **WordPress Coding Standards** for all PHP (enforced via PHPCS).
- **Naming is strict.** Use the plugin's own identifiers everywhere:
  - Slug / text domain: `daymark`
  - REST namespace: `/wp-json/daymark/v1/`
  - Block namespace: `daymark/*`
  - PHP class prefix: `Daymark_` · Action/filter/shortcode prefix: `daymark_`
  - **Never** use `project-daymark`, `project_daymark`, or `projectdaymark` —
    and never reintroduce any `moment`-based identifier (the plugin's pre-0.6.0
    name; it also collides with the Moment.js library bundled in core).
- **Content model:** every Mark is a standard `post` with `_daymark_*` post
  meta — never a custom post type. Portability is a core promise.
- **The app shell is vanilla ES2020**, no build step, no framework.
- **Security checklist** for every REST endpoint and form handler:
  capability check before any write, nonce verified via the `X-WP-Nonce`
  header, inputs sanitized, output escaped, MIME validated from file content
  (not the extension), and no unauthenticated publishing endpoints.
- **Send outside data through the outbound guard, and list it.** Every request
  Daymark makes to another server goes through `Daymark_Outbound_Guard`
  (`get()`, `post()`, or `run()`), which checks the address and every
  redirect; a test fails on any call that doesn't. A new outbound call, or new
  data sent on an existing one, also needs an entry in `readme.txt` saying
  what is sent, when, and where its terms and privacy policy are. A service
  someone else runs (maps, weather, push, AI, WordPress.com, an embed
  provider) goes under "External services" in the Description. A request to a
  site or server the person chose to follow or respond to goes in the FAQ
  entry "What does my site send to the sites I follow?". They are split
  because wordpress.org shows only 2,500 words of the Description; the
  Plugin Check job fails when either section outgrows its limit.
- **Don't let other code's mistakes become Daymark's fatal error.** WordPress
  emails the site owner about a fatal error and names the plugin whose file
  it happened in. Two rules keep that from being Daymark for something
  another plugin or theme did:
  - A callback on a filter that other code also applies (`the_content`,
    `the_title`, `template_include`, and so on) takes its values without
    parameter or return types, gives each later argument a default, and hands
    back unchanged anything it can't use. A strict type turns another
    plugin's `null`, or a filter applied with fewer arguments, into a
    `TypeError` on a public page.
  - A call into another plugin sits behind a `function_exists()` or
    `class_exists()` check **and** inside `try`/`catch ( \Throwable )`, with a
    sensible "not available" result. The existence check alone doesn't cover
    a plugin that is mid-update or broken inside.

  The same goes for a background job that works through a list: one item
  that throws is that item's failure, recorded where the person can see it,
  and the rest of the list still runs. See the "Fatal-error containment"
  decision row.
- **Rate-limit expensive endpoints.** AI calls, publish, autosave, and manual
  sync actions go through `Daymark_Rate_Limiter` (see `rate_limit()` in the
  REST controller); a new expensive endpoint should, too. Composer autosave
  uses its own bucket (`Daymark_Rate_Limiter::ACTION_AUTOSAVE`), separate
  from a real Publish/Save as Draft, so frequent background autosave activity
  can never exhaust the budget for the user's own deliberate action — follow
  that pattern for any other automatic/background write. Uploads carry a
  per-file and a per-request total byte budget
  (`Daymark_Publisher::validate_file_list()`).
- **A write the composer makes should degrade to the offline queue, not an
  error.** `submitOrQueue()` in `assets/app.js` is the pattern: try the real
  request, and only on a connectivity-shaped failure (`navigator.onLine`
  false, or `fetch()`'s `TypeError`) fall back to IndexedDB instead of
  surfacing a "failed" message — a genuine server/validation error still
  throws and surfaces normally. `buildMarkPayload()`/`payloadToFormData()`
  are the one shared field-mapping a live request, autosave, and a queued
  replay all use; a new composer field belongs in that mapping, not
  duplicated into a second one. See CLAUDE.md's "Offline-first creation"
  decision row for the full design.
- **Every tappable element is sized off `var(--daymark-tap-min)`** (44px, in
  `assets/app.css`), never a hardcoded pixel value — a new button, icon
  button, chip, or menu item should use the token even where the visual
  glyph inside it stays smaller. Gestures are additive, never the only path
  to an action: pull-to-refresh (`bindPullGesture()` on Home) is the one
  deliberate exception, and a new gesture should keep an equivalent tap
  affordance rather than replace one — see CLAUDE.md's "Touch-target /
  thumb-reach / gesture / text-entry audit" decision row.
- **The deliberate Publish/Save-as-Draft tap never waits on the network.**
  `publishInBackground()`/`syncPendingMark()` in `assets/app.js` queue the
  Mark locally first (fast, local IndexedDB) and run the real request
  afterward, in the background — the composer's `PublishControls.publish()`
  closes the composer without awaiting it. This is deliberately queue-first, unlike
  `submitOrQueue()` (network-first, offline-only fallback), which stays the
  right pattern for a background save nothing is waiting on — autosave and
  `flushOfflineQueue()`'s own retries keep using it unchanged. See CLAUDE.md's
  "Optimistic publishing" decision row for the full design.
- **Assume "I'm standing somewhere and want to publish," not "sitting at a
  desktop."** A new media-capable Mark type's picker should default to
  requesting the device's camera/mic directly (the HTML `capture`
  attribute) rather than a generic file chooser — camera-*first*, not
  camera-*only*: keep an equally-reachable "choose from library" action
  alongside it, following the pattern in `CreateScreen` (`assets/app.js`).
  See CLAUDE.md's "Camera-first capture" decision row.
- **A route the OS itself POSTs to (no page of Daymark's own involved)
  can't carry a REST nonce.** `Daymark_Share_Target` is the example: it
  leans on WordPress's SameSite=Lax auth cookie (never attached to a
  cross-site POST) plus a `Sec-Fetch-Site` check that only rejects
  `cross-site`/`same-site` values, not `same-origin`/`none`/absent — a
  same-origin browser-initiated delivery is not reliably `same-origin`
  itself. A future endpoint in the same shape (no page to embed a nonce
  into) should follow this pattern rather than skipping nonce
  verification with no replacement. See CLAUDE.md's "Share sheet
  integration" decision row.
- **Every user-facing string needs a translation function, text domain
  `daymark`.** PHP: `__()`/`_e()`/`esc_html__()`/`esc_attr__()`/`_n()`/`_x()`
  as appropriate — the `WordPress.WP.I18n` PHPCS sniff (already configured
  for this domain) catches a wrong or missing domain on what's already
  wrapped, but not a string that was never wrapped at all, so check by hand
  too. JS (`assets/app.js`): `wp.i18n.__()`/`_x()`/`_n()` (aliased once near
  the top of the file's IIFE as `__`/`_x`/`_n`/`sprintf`), with
  `wp.i18n.sprintf()` for a placeholder rather than string concatenation, so
  a translation can reorder around an inserted value. Precede a `sprintf()`
  call with a `/* translators: ... */` comment whenever its placeholder's
  meaning isn't self-evident from the string alone, matching the PHP-side
  convention. The comment has to sit on its own line directly above the
  statement, argument or array item that holds the `__()` call. Never put
  it before a `?`, `:` or `.` in the middle of a statement: WP-CLI 3.0's
  extractor drops a comment there, so the string reaches translators with
  no note. Two strings in one ternary each need their own statement (an
  `if`/`else`, or a variable per string). A string used in several places
  needs the same comment in each.
  Every other script with strings works the same way, and its PHP
  enqueue must call `wp_set_script_translations( '<handle>', 'daymark' )`,
  or its strings stay in English even with a language pack installed
  (`tests/test-i18n.php` fails if one is missing). Month and weekday
  names come from core (`Daymark_Routes::date_names()`), so don't add
  your own. A label stored in the database, such as a weather condition,
  is translated when it's saved. Run `bin/check-i18n.sh` (needs WP-CLI)
  before opening a PR: it extracts every string the way wordpress.org
  does and fails on any warning, and CI runs it too.
  **One word for following a site.** Daymark says "follow" wherever a
  person reads it: Following (the list and its settings tab), Follow,
  Unfollow, a followed site or post, the sites you follow. Don't write
  "subscribe" or "subscription" for it, in the app, in wp-admin, in
  `readme.txt` or in a translator comment. `bin/check-i18n.sh` fails on
  a string that does. The word stays where it means something else: a
  paid subscription, Jetpack's email subscribers, a browser's push
  subscription, and WebSub's own "subscription request". Names in code
  (`Daymark_Subscriptions`, the `daymark_subscriptions` table, the
  `/subscriptions` routes, `?tab=subscriptions`) keep the older word, so
  nothing stored or linked breaks.
  Leave untranslated: AI prompt strings sent to a provider in
  `Daymark_AI_Assist` (translating these changes model behavior, not
  user-facing text) and third-party plugin/service names (e.g. "Jetpack
  Social", "ATmosphere") — proper nouns stay as-is across locales. This
  plugin relies entirely on wp.org's own GlotPress/language-pack system
  once published there — never add a bundled `languages/` folder, `.pot`/
  `.mo`/`.json` file, or a `Domain Path` header. See CLAUDE.md's "i18n
  readiness" decision row.
- **Write CSS that mirrors for right-to-left languages.** Arabic, Hebrew,
  and other right-to-left languages flip the whole layout, so use logical
  properties: `margin-inline-start` instead of `margin-left`,
  `inset-inline-end` instead of `right`, `padding-inline`/`padding-block`
  instead of a four-value `padding` with different sides, `text-align:
  start`, and so on. A horizontal `translateX()` offset should be multiplied
  by `var(--daymark-dir)` (1 left-to-right, -1 right-to-left). Centering with
  `left: 50%` and `translateX(-50%)` already works both ways, so keep it
  physical and mark the line `/* rtl:ignore */` with the reason. JS that
  reads arrow keys, swipes, or sets `style.left`/`style.right` must check
  the direction too. `bin/check-rtl-css.sh` checks every stylesheet in
  `assets/`, and CI runs it. See CLAUDE.md's "Right-to-left layout"
  decision row.

## Hook documentation

Public hooks are documented from their docblocks and rendered by the
Docusaurus site in `wp-hooks-docs/`, published at
<https://jeffpaul.github.io/daymark/>. When adding or changing a hook, write a
clear docblock — and **avoid curly braces `{ }` in hook docblock prose**, as
MDX parses them as JavaScript and will break the docs build. (Describe array
shapes in words rather than `array{...}` syntax in hook docblocks.)

The Hooks Docs workflow builds and deploys the site on push to `main` only —
not on pull requests. It's a publishing step, not a per-commit correctness
check, so a docblock mistake here won't fail your PR's CI; it'll surface
after merge, as a red Hooks Docs run on `main` to fix in a follow-up commit.

## Pull requests

1. **Branch off `main`** and open your PR against `main`. If you don't have
   push access to this repository, [fork it](https://github.com/jeffpaul/daymark/fork)
   first and branch off your fork's `main` instead — everything else below
   works the same way from a fork.
2. **Keep CI green.** Every PR runs CI, Tests, and Plugin Check; all must
   pass before merge. (Hooks Docs runs after merge — see above.) On a PR
   from a first-time contributor, GitHub holds workflow runs for maintainer
   approval before they start — if CI doesn't appear to run right away,
   that's why; a maintainer will approve it, not ignore it. A PR that
   changes only documentation (Markdown files, `readme.txt`, `docs/`, or
   `LICENSE`) skips the heavy Tests steps and reports the same required
   checks within seconds; anything else runs the full suite. A newer push
   to the same PR cancels the run still going for the previous commit.
3. **Add or update tests** alongside behavior changes (PHPUnit for
   PHP/REST, Playwright for user-facing flows).
4. **Write clear commit messages** with an imperative subject line
   (e.g. "Add per-image alt text"), and a body explaining the why when it
   isn't obvious.
5. **Update docs** (`README.md`, `readme.txt`, and this file) when you
   change user-facing behavior or the development workflow.
   If you add a new Mark type or Featured Content kind, also add a sample
   of it to `.github/blueprints/seed-sample-content.php` so reviewers can
   try it in the pull request's Playground preview (sample photos live in
   `.github/blueprints/sample-images/`). Every preview shows the same demo,
   set up by `.github/blueprints/set-up-demo.php`. That includes the Live
   Preview on wordpress.org and the README's "Try it" link, which run it
   against the last *released* Daymark, so keep it working there too: see
   [The Live Preview on wordpress.org](#the-live-preview-on-wordpressorg).
6. **Write the description as the commit message.** Merges here are squashed
   using the PR title and description verbatim, so that text becomes
   permanent git history. Open it with the plain-language summary described
   in [Start with a plain-language summary](#start-with-a-plain-language-summary),
   then say what changed and why in detail, and delete the
   template's HTML comment (and the `Fixes #` line if there is no issue).
   The PR template is deliberately almost empty for this reason — the
   review checklist, the Playground preview button, and contributor credit
   are all posted or maintained automatically, so review scaffolding never
   reaches the commit message. A test plan checklist belongs the same way —
   post it as a PR comment, not in the description, once tests have run.
7. **Paste the changelog entry into the description too.** If you added a
   `CHANGELOG.md` entry (see the Changelog section below), copy that same
   entry verbatim into the template's `## Changelog` section. Since the
   description becomes the squash-merge commit message, this keeps `git log`
   on `main` as scannable as the changelog itself — a sentence or two per
   change — instead of relying on whatever length of prose the rest of the
   description happens to be. Delete the whole section for a PR with no
   user-facing change.

### Crediting contributors

We credit everyone who helps — code, testing, review, or ideas — not just the
person who wrote the commits. This repository squash-merges with the **PR title
and description** as the commit message, so list contributors as
`Co-authored-by:` trailers at the **end of the PR description**. They then land in
the merge commit and on the GitHub contributor graph:

```
Co-authored-by: Ada Lovelace <12345+ada@users.noreply.github.com>
```

Use each person's GitHub no-reply email — `https://api.github.com/users/USERNAME`
gives their numeric ID. Keep these lines last, with nothing after them.

This includes AI assistance: if Claude Code wrote or materially helped write the
change, credit it the same way, using whichever model actually did the work:

```
Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
```

Most of this is automated: the **Credit contributors** workflow
(`.github/workflows/credit-contributors.yml`) maintains a `Co-authored-by:` block at
the end of the PR description covering everyone who commits to, reviews, or comments
on the PR — plus the authors and commenters of its linked issues. You only need to
add someone by hand when they can't be detected (for example, off-GitHub help).

## Changelog

Also paste this same entry into the PR description's `## Changelog` section —
see step 7 under [Pull requests](#pull-requests) for why.

`CHANGELOG.md` is the source of truth for what changed, and it follows
[Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/). Add an entry
under `## [Unreleased]` in the same PR as your change, grouped under one of the
standard headings — **Added**, **Changed**, **Deprecated**, **Removed**,
**Fixed**, **Security** — plus this project's own **Developer** heading for
changes with no end-user-visible effect (internal refactors, CI, dev tooling).
Whichever of these a released version's section actually uses, they always
appear in that same order — Added, Changed, Deprecated, Removed, Fixed,
Security, Developer — never a different order per release:

```markdown
## [Unreleased]

### Added

- Optional Title field for audio and video Marks… ([#28](https://github.com/jeffpaul/daymark/pull/28))
```

Write for the person using Daymark, not for the repository. "You can now search
your Marks from Home" beats "implement search endpoint" — no commit hashes and
no internal file names.

Keep each entry to a sentence or two. The linked PR is where full implementation
detail lives — a changelog entry says what changed and, briefly, why it matters;
it isn't the place to re-explain the design.

End each entry with a link to its pull request, for traceability. Use an explicit
markdown link rather than a bare `#28`, which does not autolink in a rendered
file, and list more than one where a change genuinely spanned PRs. These links
are stripped automatically when `readme.txt` is generated, so keep them here.

`readme.txt`'s `== Changelog ==` section is **generated** from `CHANGELOG.md` —
never edit it by hand. wordpress.org's readme format has no `###` headings, so
the generator renders each category as a bold label instead:

```bash
bin/sync-changelog.sh           # regenerate readme.txt from CHANGELOG.md
bin/sync-changelog.sh --check   # what CI runs; fails with a diff if stale
```

The generated section only ever keeps the most recent `MAX_VERSIONS` releases
(currently 5, set at the top of `bin/sync-changelog.sh`) — a growing release
history shouldn't reprint every past version on the plugin page and update
screen forever. It keeps fewer when five would not fit: wordpress.org shows
only 5,000 words of the changelog and cuts the rest off mid-entry, so the
script drops the oldest release until the section is within `MAX_WORDS`
(4,800), and always keeps the newest. It ends with a link to `CHANGELOG.md` on
GitHub for the full history. `CHANGELOG.md` itself is never trimmed; only what
gets mirrored into `readme.txt` is.

wordpress.org has a word limit for every readme section, not only the
changelog: 2,500 words for the Description (which also takes any section it
has no place for), and 5,000 for the FAQ. An upgrade notice can be at most 300
characters. Plugin Check reads the readme the way the plugin directory does,
and its CI job runs in strict mode, so a section or notice that is over fails
the pull request. To see a section's size before pushing, count the words
between its heading and the next one with `wc -w`.

CI fails if the two have drifted, so wordpress.org can't end up showing a stale
changelog.

## Releasing

Releases are tag-driven: pushing a version tag builds the distribution zip,
publishes the GitHub release, and then sends that version to the wordpress.org
plugin directory (`.github/workflows/release.yml`, whose last job calls
`.github/workflows/wporg-plugin-deploy.yml`).

1. **Dependency update check (pre-release).** Before running the test suite,
   check for outdated npm and Composer dependencies:
   - `npm outdated` and `composer outdated` — review what's behind, distinguish
     patch/minor (generally safe) from major (review changelogs for breaking
     changes).
   - `npm audit` and `composer audit` — flag any known security advisories;
     prioritize resolving these over general version bumps.
   - Update patch/minor versions routinely; hold major bumps for a deliberate
     look at breaking changes and a compatibility check against the plugin's
     minimum supported WP/PHP versions (`Requires at least`/`Requires PHP` in
     `daymark.php` and `readme.txt`).
   - Re-run the full [test suite](#testing) after updating.
   - Note any held-back updates (and why) in the release notes or a
     `DEPENDENCIES.md` so it is not re-litigated next release.
2. **Open a release PR** that bumps the version in all of these places — the
   `Version:` header and `DAYMARK_VERSION` in `daymark.php`, `Stable tag:` in
   `readme.txt`, `version` in `package.json`, and both `version` fields at the
   top of `package-lock.json` (the top-level one and the one under
   `packages[""]`). The release workflow fails the build if any of these
   disagree with the tag. Also update `SECURITY.md`'s supported-versions
   table to the new version — this one is not build-enforced, so it drifts
   silently if skipped (it sat at `0.6.x` for several releases before this
   note was added).
3. **Close out the changelog.** Rename `## [Unreleased]` to
   `## [X.Y.Z] - YYYY-MM-DD` (ISO 8601), add the version's compare link to the
   reference block at the bottom of the file, start a fresh empty
   `## [Unreleased]`, then run `bin/sync-changelog.sh` and commit the
   regenerated `readme.txt`. Add the `readme.txt` upgrade notice too — that one
   is hand-written, since it is a short wordpress.org-specific summary rather
   than a changelog. Keep it to 300 characters or fewer (Plugin Check fails a
   longer one), and drop the oldest notice so the section holds the five most
   recent releases; WordPress only ever shows the notice for the version
   being installed.
4. **Keep the release PR description short.** It becomes the commit message the
   tag points at, which is what anyone browsing the tag list reads first. Put
   post-merge steps in a PR comment rather than the description — or pass an
   explicit message at merge time:
   ```bash
   gh pr merge <n> --squash --subject "Release X.Y.Z (#<n>)" --body-file notes.md
   ```
5. **Tag the merge commit lightweight** — `git tag X.Y.Z <sha>`, never
   `git tag -a`. GitHub shows a lightweight tag's verification from the
   underlying commit, and squash merges here are GitHub-signed, so the tag reads
   as Verified. An unsigned annotated tag reads as Unverified instead.
6. **Push the tag.** The workflow verifies the version, builds the zip, checks
   that nothing untracked or dev-only leaked into it, and creates the release
   with notes from the changelog. It is safe to re-run against an existing
   release: the zip is re-uploaded and hand-written notes are left alone.
7. **Check wordpress.org.** Once the release is published, the workflow's
   `Deploy to wordpress.org` job commits the tag to the plugin directory's
   SVN: `trunk` and `tags/X.Y.Z` get the same files as the zip, and `assets`
   gets the files at the top level of `.wordpress-org/` (banner, icon,
   screenshots). Open the
   [plugin page](https://wordpress.org/plugins/daymark/) and confirm the new
   version. wordpress.org may take a few minutes to rebuild the zip and the
   page.

### Deploying to wordpress.org

The deploy uses
[10up/action-wordpress-plugin-deploy](https://github.com/10up/action-wordpress-plugin-deploy)
and needs two repository secrets (Settings -> Secrets and variables ->
Actions):

- `SVN_USERNAME`: the wordpress.org username of a committer on the plugin. It
  is case-sensitive, and it is the username, not the email address.
- `SVN_PASSWORD`: that account's SVN password, which is set on the
  wordpress.org profile under Account & Security. It is not the password used
  to log in to wordpress.org.

Things to know:

- **Only a pushed tag deploys.** Publishing a release from GitHub's web page
  does not, and neither does "Run workflow".
- **Preview first.** "Run workflow" on the *Deploy to WordPress.org* workflow
  is always a dry run. It does everything except the SVN commit and prints
  `svn status`, so the log lists what a deploy of that branch or tag would
  add, change and delete. It does not need the secrets.
- **The directory mirrors the repository.** Files in SVN `trunk` or `assets`
  that are not in the repository are deleted by the deploy, so add a banner,
  icon or screenshot to `.wordpress-org/` instead of uploading it by hand.
  Folders inside `.wordpress-org/` (such as `src/`, the originals the assets
  are made from) are not uploaded. The one exception is `blueprints/`, which
  wordpress.org reads for the Live Preview (see below).
- **A version is sent once.** If `tags/X.Y.Z` already exists in SVN the deploy
  stops without changing anything, so a re-run is safe, and a fix after a
  deploy needs a new version.
- **If the deploy job fails** (a missing secret, wordpress.org being down),
  fix the cause and use "Re-run failed jobs" on the Release run. The GitHub
  release is already published and is left alone.

### The Live Preview on wordpress.org

The "Live Preview" button on the
[plugin page](https://wordpress.org/plugins/daymark/) opens Daymark in
[WordPress Playground](https://wordpress.org/playground/), a throwaway
WordPress that runs in the visitor's browser. What it sets up comes from
`.wordpress-org/blueprints/blueprint.json`, which the deploy copies to SVN as
`assets/blueprints/blueprint.json`, the one place wordpress.org looks.

The README's "Try it" link and its Playground badge open the same file,
straight from `main`. There is one blueprint for both, so the README shows
the released Daymark too, with the same content.

The preview:

- **Installs the released Daymark from wordpress.org**, so a visitor tries
  what they would download. To try unreleased code, use the preview button
  on a pull request, which installs that pull request's branch.
- **Copies `.github/blueprints/` from `main`** into the preview site, because
  the released plugin does not carry that folder.
- **Runs `set-up-demo.php` from that copy**, the same script each pull
  request's preview runs. It removes WordPress's "Hello world!" post, follows
  four sites and publishes the sample Marks. To change what any preview
  shows, change that script (or `seed-sample-content.php`, which it runs for
  the Marks). The blueprint and the pull request previews differ only in
  which Daymark they install.

A pull request's preview installs GitHub's zip of the branch, which leaves
out everything `.gitattributes` marks `export-ignore`, so it runs what would
ship. It copies `.github/blueprints/` from the branch the same way. Keep it
that way: Playground holds every installed file in the reviewer's browser
memory, and the whole repository is many times the size of the plugin.

Things to know:

- **A change to a demo file is public as soon as it merges**, because the
  preview reads `main`, and it runs against the last release, which may be
  older than your change. The *Live Preview blueprint* workflow runs exactly
  that combination in Playground on any pull request that touches these
  files, and fails if the preview would come up without its sample Marks.
  It only warns when one of the four followed sites did not answer, since a
  pull request cannot fix someone else's site.
- **A change to `blueprint.json` itself reaches the README link on merge, and
  wordpress.org at the next release**, like any other wordpress.org asset. To
  publish one to wordpress.org sooner, commit that one file to SVN
  `assets/blueprints/` by hand.
- **wordpress.org accepts one file, named `blueprint.json`, under 100 KB.**
  The step that installs Daymark names it under both `pluginData` and the
  older `pluginZipFile`. wordpress.org's importer adds an install step of
  its own when it does not recognise one; it looked for the older key until
  late 2025 and was then moved to the newer one, so the file carries both
  and is found either way.
- **The button is switched on by hand**, once: on the plugin page's Advanced
  View, under "Toggle Live Preview". A committer can use "Test Preview" there
  before making it public.

## License

Daymark is licensed under **GPL-2.0-or-later**
([GPL-2.0-or-later](https://spdx.org/licenses/GPL-2.0-or-later.html)). By
contributing, you agree that your contributions are licensed under the
same terms.

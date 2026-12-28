# Changelog

All notable changes to Daymark are documented in this file. Through 0.5.0
the plugin was named Moment; those entries are kept as shipped.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

This file is the source of truth for the changelog: the `== Changelog ==` section
of `readme.txt` is generated from it by `bin/sync-changelog.sh`, and the GitHub
release notes for a tag are its section here. Add entries under
[Unreleased](#unreleased) as you go, then rename that heading to the new version
at release time.

Entries link to the pull request that made the change. Releases before 0.5.0
have no links because they predate this project's pull-request workflow — their
history is reachable through the compare links at the bottom of this file. The
links are stripped when `readme.txt` is generated, since wordpress.org readers
can't act on them.

## [Unreleased]

### Added

- A Check In now shows the weather Daymark saved with it, and a photo shows its camera details, such as "iPhone 16 Pro · f/1.8 · 1/120s". Both appear when you open the post in the app and in a small line under the post on your site. A new switch in Settings -> Daymark -> Data & privacy keeps them off your site, so they show in the app only. ([#666](https://github.com/jeffpaul/daymark/pull/666))
- You can now give a photo a filter before you post it. Open a photo in the composer and choose Filter: Vivid, Warm, Cool, Bright, Fade, Bold, or Black and white, each shown on your own photo. Original puts it back, and your site keeps the untouched photo. ([#674](https://github.com/jeffpaul/daymark/pull/674))

### Changed

- Daymark's screens are calmer and hold still. While a screen loads you see the outline of what is coming, so posts and buttons no longer jump as they arrive. Tapping anywhere on a notification opens it, not only its title. A quote card loses its colored side bar, "Where this went" shows a badge only when something didn't work, and a few lines of text that repeated what was already on the screen are gone. ([#670](https://github.com/jeffpaul/daymark/pull/670))
- Daymark's screens carry less decoration and say each thing once. Headings are in normal type instead of capitals, lists of sites, categories and destinations are one simple list instead of a stack of boxes, and a followed site's icon no longer shows twice on a post without a picture. In wp-admin, the Connectors tab points to the one plugin to start with. ([#671](https://github.com/jeffpaul/daymark/pull/671))
- Daymark now says "follow" everywhere. Settings -> Daymark -> Subscriptions is now the Following tab, and Subscribe and Unsubscribe are Follow and Unfollow, in the app and in settings alike. Nothing about the sites you follow changes, and old links to the tab still work. ([#672](https://github.com/jeffpaul/daymark/pull/672))

### Fixed

- Moving to a button in the top or bottom bar with the keyboard keeps both bars on screen. Before, the page could scroll slightly and hide one again. ([#670](https://github.com/jeffpaul/daymark/pull/670))

## [0.24.0] - 2026-12-15

Daymark 0.24.0 makes room for bigger screens and for help from an AI agent, while everything you post still lives on your own site first. On an iPad, a laptop or an open foldable phone, the tabs move to a rail down the side and the column of posts is wider. An AI agent you connect to your site can post a Mark, catch you up on the sites you follow, and tell you who responded. Following friends' own sites gets quicker: pictures load as you scroll and at a size that fits your screen, and push updates from the sites you follow now arrive. You can also try Daymark from its wordpress.org page before installing it, and show the app in any font from your site's Font Library.

### Added

- The New Mark button in the bottom bar now shows "New Mark" when you hover over it with a mouse, the same way the Timeline, Explore, Notifications and Me tabs show their names. ([#634](https://github.com/jeffpaul/daymark/pull/634))
- On Posts -> All Posts in wp-admin, the small icon to the left of each post's title now says what it means when you hover over it with a mouse, such as "Format: Image" or "Format: Standard". ([#657](https://github.com/jeffpaul/daymark/pull/657))
- The Bookmarks button on Explore now shows how many posts you have saved, in a small bubble on its corner, so you can tell at a glance there is something to come back to. With nothing saved, it shows nothing. ([#636](https://github.com/jeffpaul/daymark/pull/636))
- The Connections card on the Me screen has a new row about instant updates. With the WebSub plugin active, it says the people who follow your site get your Marks right away. Without it, the row leads to the plugin's new card on Settings -> Daymark -> Connectors, so they don't have to wait for their reader's next check. ([#653](https://github.com/jeffpaul/daymark/pull/653))
- You can try Daymark before installing it: the Live Preview button on its wordpress.org page opens a throwaway site in your browser, with sample Marks already posted and four sites already followed. ([#633](https://github.com/jeffpaul/daymark/pull/633))
- An AI agent you connect to your site can now use Daymark for you. You can ask it to post a Mark (saved as a draft unless you ask it to publish), catch you up on what the sites you follow have posted, tell you who responded to your Marks, or follow a site. It works through WordPress's Abilities API, with your own sign-in, and can do no more than you can. ([#643](https://github.com/jeffpaul/daymark/pull/643))
- The FAQ has a new entry, "Does Daymark label what AI writes?". It says what Daymark shows you about AI suggestions, that it adds no AI label to your published posts, and that labeling them where a law such as the EU AI Act asks for it is up to you as the publisher. ([#646](https://github.com/jeffpaul/daymark/pull/646))
- Daymark now uses more of a bigger screen. On an iPad, in a laptop or desktop window, and on an open iPhone Duo, the tabs move from the bottom bar to a rail down the side with their names under the icons, and the column of posts is wider. A phone turned sideways gets a slimmer rail too, so the tabs stop taking height from a short screen. A phone held upright looks the same as before. ([#641](https://github.com/jeffpaul/daymark/pull/641))

### Changed

- Settings -> Daymark -> General now has one "Save changes" button at the bottom, in place of a Save button in each of its eight sections. One press saves everything on the page, so a change in one section is no longer lost by pressing Save in another. ([#635](https://github.com/jeffpaul/daymark/pull/635))
- The font setting in Settings -> Daymark -> General now lists every font in your site's Font Library, both the ones you added and the ones your theme brings. Pick one and the Daymark app shows its text in it. ([#638](https://github.com/jeffpaul/daymark/pull/638))
- On Explore, Look back now sits just above the People row, so your own memories are the first thing under the search box (and under your recent searches, when you have any) without scrolling past People and Your tags. ([#637](https://github.com/jeffpaul/daymark/pull/637))
- Pictures on Timeline, Search and Bookmarks cards, and pictures inside a post you open, now load as you scroll toward them instead of all at once, so a long feed opens faster and uses less mobile data. They start loading about three screens ahead of where you are, and the next page of the Timeline is fetched before you reach the end, so scrolling stays smooth. ([#644](https://github.com/jeffpaul/daymark/pull/644))
- Pictures from the WordPress sites you follow now load at a size that fits your screen instead of the full-size original. A photo straight off a camera took over 100 MB of memory to show on one card, enough for a few of them to slow a phone or a laptop down. Posts already on your Timeline keep the picture they have. ([#648](https://github.com/jeffpaul/daymark/pull/648))
- With the IndieWeb plugin active, Daymark now publishes every profile link you keep in that plugin's fields as rel="me" next to your Marks, not only the one link from Daymark's own field. Daymark's field leaves your profile screen unless it holds a link the IndieWeb plugin doesn't. ([#653](https://github.com/jeffpaul/daymark/pull/653))
- When a site you follow names its feed's own address, Daymark now asks the site's hub for push updates under that address, as the WebSub standard says to. Some hubs turn away any other address. ([#653](https://github.com/jeffpaul/daymark/pull/653))

### Removed

- The Bionic Reading font setting is gone, along with its web font file address. A site that was showing a Bionic Reading family from its Font Library keeps it as its chosen font, and any other site goes back to Daymark's usual font. For developers, the `daymark_bionic_reading_font`, `daymark_bionic_reading_font_url`, and `daymark_bionic_reading_font_family` filters are replaced by `daymark_app_font`. ([#638](https://github.com/jeffpaul/daymark/pull/638))

### Fixed

- Daymark is now harder for another plugin, a theme or one bad feed to knock over. A wrong value handed to Daymark on a public page no longer stops the page with an error. A followed site whose feed can't be read no longer stops the background check for every site after it, and is flagged like any other failing site. An error inside the Webmention, ATmosphere or IndieWeb plugin no longer becomes a Daymark error. ([#656](https://github.com/jeffpaul/daymark/pull/656))
- A page or post with the Blogroll block no longer sends a Webmention to every site you follow each time you save it. The Webmention plugin (5.12.0 and later) reads the links inside blocks, so the block now marks its links as ones not to notify. ([#651](https://github.com/jeffpaul/daymark/pull/651))
- Push updates (WebSub) from the sites you follow now arrive. Daymark was looking for the hub's signature under the wrong header name, so it turned every push away and new posts only showed up at the next scheduled check. ([#652](https://github.com/jeffpaul/daymark/pull/652))
- On WordPress 7.2, which redesigns the block editor's Post sidebar, "Set featured content" and the Note length row now look like the controls around them again: the button gets the same dashed blue outline as "Set featured image", and the row gets the same grey label and bold value as Status and Format. Nothing changes on WordPress 7.0 or 7.1. ([#647](https://github.com/jeffpaul/daymark/pull/647))
- With Jetpack Boost's Critical CSS turned on, the Daymark app, its offline page and the bookmarklet popup could open as plain, unstyled text. Daymark now tells Boost to leave the styles on those pages alone, so they load as they should. ([#645](https://github.com/jeffpaul/daymark/pull/645), [#649](https://github.com/jeffpaul/daymark/pull/649))
- Daymark's page on wordpress.org no longer cuts off its description and its changelog. Both were longer than wordpress.org shows, so the list of outside services stopped partway through and the changelog stopped inside an older release. The details of what your site sends to sites you follow now sit in the FAQ, and the changelog lists the three most recent releases. ([#630](https://github.com/jeffpaul/daymark/pull/630))
- Following a site now finds its feed when the page writes its feed link without quotes, as many speed-optimized sites do. Before, Daymark could miss it. A feed link the site has commented out is no longer offered. ([#644](https://github.com/jeffpaul/daymark/pull/644))
- The Daymark logo at the top of Timeline, Explore, Notifications and Me is bigger. It was drawn so small that it looked tiny on a phone, next to a screen name set much larger. The header stays the same height, so nothing below it moves. ([#654](https://github.com/jeffpaul/daymark/pull/654))

### Developer

- Plugin Check warnings now fail a pull request, where before only its errors did. The 25 warnings it had were cleared first, among them upgrade notices over 300 characters, and the readme changelog now keeps only the recent releases that fit. ([#630](https://github.com/jeffpaul/daymark/pull/630))
- The release step that sends a new version to wordpress.org now waits up to an hour for wordpress.org to finish saving it, in place of ten minutes. The 0.23.0 upload stopped at the ten-minute mark twice and had to be sent by hand. ([#665](https://github.com/jeffpaul/daymark/pull/665))
- The translation check and the browser tests on pull requests pass again. Both began failing on every pull request with WP-CLI 3.0: it stopped reading twelve of the notes that explain a placeholder to translators, and its test web server stopped serving a plugin that is linked into the site. Each note now sits directly above its text, and the browser tests copy the plugin in. ([#655](https://github.com/jeffpaul/daymark/pull/655))
- The library Daymark uses to build push notification requests is updated to its newest release, which refuses a line break hidden in a request's headers or address. Daymark never sends one, so push notifications work as before. ([#661](https://github.com/jeffpaul/daymark/pull/661))
- The library Daymark uses to send push notifications, web-push-php, is updated to 11.0.1, along with the signing and key libraries beneath it. Push notifications are made and sent the same way as before. ([#663](https://github.com/jeffpaul/daymark/pull/663))
- The post editor and the offline page no longer log two harmless messages in the browser console, and the test suite's coding standards now check against WordPress 7.1, the same minimum as the plugin. ([#659](https://github.com/jeffpaul/daymark/pull/659))

## [0.23.0] - 2026-11-19

Daymark 0.23.0 makes the app feel more like the social apps you already know, while everything you post still lives on your own site first. You can crop or turn a photo and set a Mark to publish later, and Publish is now the composer's one big button. Explore and Search are one tab that finds people, tags and places, Notifications has its own tab in the bottom bar, and Me opens with a calendar of the days you published on and a card of the places your Marks are shared. Following friends' own sites gets easier too: Explore suggests sites from people already around yours, and a reading list kept on a Microsub server can be brought in.

### Added

- Tap a photo while you write a Mark to give it a shape (Original, Square, Tall or Wide, cut from the middle) or turn it with Rotate, so a sideways or badly framed photo no longer means a trip to the Photos app first. Your site makes the edit and keeps the original, and Original puts it back. ([#612](https://github.com/jeffpaul/daymark/pull/612))
- Publish later: under Tags, a new "When" line lets you pick a date and time for a Mark to go out. Publish then reads "Schedule", your site publishes the Mark at that time and sends it to the same places, and the Me screen lists scheduled Marks so you can change the time, publish now, or cancel. ([#613](https://github.com/jeffpaul/daymark/pull/613))
- If you keep your reading list on a Microsub server such as Aperture, Settings -> Daymark -> Import/Export can now bring those sites into Daymark. You sign in once with your web address, pick sites from a checklist grouped by your channels, and each one becomes an ordinary followed site. Daymark reads the list once and keeps no sign-in. ([#611](https://github.com/jeffpaul/daymark/pull/611))
- Search now finds people, tags and places. As you type, matching sites you follow, your tags and your Check In places appear above the results as shortcuts, and the words you type also match tag names and the names of sites you follow. The Date filter gains This Year, Last Year and "Pick a month". ([#615](https://github.com/jeffpaul/daymark/pull/615))
- The Me screen now opens with your drafts and "Your days", a month calendar of the days you published on. Tap a day to see that day's Marks. Your name now shows your site and how many Marks you have published, and the links sit below under "App and account". Builds on the Me screen yusuf-saif proposed in [#432](https://github.com/jeffpaul/daymark/pull/432). ([#616](https://github.com/jeffpaul/daymark/pull/616))
- The Me screen has a new Connections card: your site, each place your Marks are also shared, and how many sites you follow (with a flag when one can't be reached). Tapping a row opens the place to act on it. Following opens a page of every site you follow, with the favorite stars and Follow a site, and a Back button to Me. Builds on the Connections tab yusuf-saif proposed in [#432](https://github.com/jeffpaul/daymark/pull/432). ([#617](https://github.com/jeffpaul/daymark/pull/617), [#618](https://github.com/jeffpaul/daymark/pull/618))
- On Explore, the People row now rings anyone whose posts have arrived since you last opened Explore, so you can see who is new at a glance. A new "See all" link beside it opens the full list of sites you follow. ([#619](https://github.com/jeffpaul/daymark/pull/619))
- Explore has a new section, "Sites you might follow": a short list of sites you don't follow yet, taken only from people already around your site. Each one says why it is there (it follows you, or its owner replied to or liked your Marks), Follow opens Follow a site with the address filled in, and "Not now" hides it for good. Nothing is ranked and nothing leaves your site. ([#622](https://github.com/jeffpaul/daymark/pull/622))

### Changed

- Daymark's wordpress.org page has eight new screenshots in place of four that showed screens the app no longer has: the Timeline with friends' posts, the composer, an open post, Explore, Notifications, Me, Follow a site, and the settings page. The README now shows three of them too. ([#625](https://github.com/jeffpaul/daymark/pull/625))
- Explore and Search are now one tab. Search sits at the top with a Bookmarks button beside it, and under it are your recent searches, the people you follow (whoever posted last comes first), your most-used tags and Look back. The tab's icon is a magnifying glass with the compass needle inside. ([#615](https://github.com/jeffpaul/daymark/pull/615), [#618](https://github.com/jeffpaul/daymark/pull/618))
- On Explore, "On this day" is now "Look back": a strip of small tiles you swipe through. It still shows your posts from this date in earlier years, and now adds one from the same week in a year that has none on the date itself, one from six months ago and one from a month ago, so there is something to find on most days. Tap a tile to open the post. Builds on the "On this day" section yusuf-saif added in [#413](https://github.com/jeffpaul/daymark/pull/413). ([#620](https://github.com/jeffpaul/daymark/pull/620))
- Notifications is now a tab in the bottom bar, where Search used to be, and it shows a mark when something new is waiting. The bell is gone from the top of each screen. ([#615](https://github.com/jeffpaul/daymark/pull/615))
- With nothing typed, search shows a quiet starting screen where it used to show a copy of the Timeline. Its filters now sit in one row that slides sideways, so results start higher on the screen. ([#615](https://github.com/jeffpaul/daymark/pull/615))
- While you write a Mark, the first destination now shows your site's own icon and address (such as "example.com") where it used to say "Your site", and the "Where this goes" list shows your site's name and address. It's a small reminder that every Mark lives on your own site first. ([#595](https://github.com/jeffpaul/daymark/pull/595))
- The "Where this goes" sheet now shows each network's icon and the account your Mark will be posted as: your Bluesky handle from ATmosphere, your Mastodon address from Share on Mastodon, or your X account from Autopost for X, with the sharing plugin named in small print. The network's chip on the composer carries its icon too. ([#596](https://github.com/jeffpaul/daymark/pull/596))
- "Published." now comes with a small check mark that pops in, and the first Mark you ever publish gets a short burst of confetti. Both stay still when your device asks for reduced motion. ([#597](https://github.com/jeffpaul/daymark/pull/597))
- On the composer, Publish is now the one big button. "Save as draft" sits beside it as a quiet text button, since Daymark already saves a draft as you type and when you leave. ([#610](https://github.com/jeffpaul/daymark/pull/610))
- Daymark's plugin description and README now use six lines from the original planning notes, such as "Publish once. Own it forever. Share everywhere.", to say in everyday words why posting on your own site first matters. ([#600](https://github.com/jeffpaul/daymark/pull/600))
- A Timeline with nothing on it yet now greets you with a welcome card: what Daymark is for, a big "Publish your first Mark" button, and "Follow a site" beside it. Before, it was one line of small text. ([#598](https://github.com/jeffpaul/daymark/pull/598))
- A Mark with several photos is quicker to finish. The photo row now ends in an "Add" tile, so another photo or video can be added right where the photos are. Each photo's sheet has previous and next arrows and a "Next photo" button, so you can describe every photo in one pass without closing the sheet in between. ([#609](https://github.com/jeffpaul/daymark/pull/609))
- Daymark's banner on wordpress.org is calmer: a sunrise with the five kinds of Mark (photo, video, check-in, audio, note) in an arc above it, the way they fan out from the + button in the app. It replaces the crowded artwork of glass cards and light trails. ([#626](https://github.com/jeffpaul/daymark/pull/626))

### Fixed

- On an iPhone or iPad, the Install card no longer tells everyone to look "in Safari". Firefox and Chrome each get their own Add to Home Screen steps, Safari's steps say where Share is hiding on newer iPhones, and any other browser gets steps that name no browser. ([#605](https://github.com/jeffpaul/daymark/pull/605))
- Adding Daymark to an iPhone's home screen from Firefox now shows the Daymark icon instead of a blank tile. Firefox doesn't pass the page's own icon along, so iOS looks for one at the top of your site (`/apple-touch-icon.png`), and Daymark now answers there. That address stands for your whole site, so a site that wants its own picture there can put a file at that address or use the `daymark_root_touch_icon_file` filter. ([#606](https://github.com/jeffpaul/daymark/pull/606))
- Opening a post from a followed site that uses a newer WordPress block theme now shows that post's own text. Some of these sites list other stories lower on the page, and Daymark could show one of those under the post's title. For a post you already opened, use "Refresh content" to fetch it again. ([#607](https://github.com/jeffpaul/daymark/pull/607))

### Developer

- The sound-file tests now pass on WordPress 7.2, which accepts a browser's MP4 recording named .m4a on its own and stores it as audio/mpeg, like any .m4a file. Daymark keeps that type; older WordPress still gets audio/mp4. ([#599](https://github.com/jeffpaul/daymark/pull/599))
- The browser tests for a Check In at a typed place now wait long enough for the weather lookup on the site, which may take 4 seconds when the weather service is slow. They failed whenever it did. ([#603](https://github.com/jeffpaul/daymark/pull/603))
- The browser test for a per-Mark sharing switch now reads the publish request in a way that can't miss it. The old check could come up empty and fail the test even though the Mark was published correctly. ([#604](https://github.com/jeffpaul/daymark/pull/604))
- A release now goes to the wordpress.org plugin directory by itself. Pushing a version tag still builds the zip and publishes the GitHub release, and the same run then sends that version, with the banner, icon and screenshots, to wordpress.org. ([#628](https://github.com/jeffpaul/daymark/pull/628))
- The plugin no longer carries RECOVERY.md, an old project note that had shipped in every release since August, and the file is gone from the repository. GitHub's source downloads now leave out DEPENDENCIES.md, as the plugin zip already did, and a new check fails when the two would ship different files or a stray Markdown file. ([#627](https://github.com/jeffpaul/daymark/pull/627))

## [0.22.0] - 2026-11-05

Daymark 0.22.0 makes posting from your phone to your own site feel more like a social app: Publish now sits on the composer, you can record sound right there, and photos show as a tidy strip with alt-text badges. Your site keeps the original, and each Mark now lists the copies your sharing plugins posted to other networks, so replies there can find their way back home (what the IndieWeb calls POSSE). Following friends' own sites gets easier too, with a "Follow me with Daymark" block, replies on posts you follow, and a plain reason whenever a Like or Comment can't reach a site. This release also includes five security fixes, so update when you can.

### Added

- You can now record sound right in the composer: Record Audio, or Audio under the caption, records with your microphone, and you can listen back before adding it to your Mark. Daymark also takes M4A files, such as an iPhone's Voice Memos, plus AAC, Ogg, and WebM, and turns down a file it can't take as soon as you pick it, naming the formats it does take. ([#577](https://github.com/jeffpaul/daymark/pull/577))
- Writing a Note in the app now shows how many of the 300 characters that fit in one Bluesky post are left, and says when a longer Note will be shared as a link instead, like the block editor's Note count. The caption box also grows as you type instead of scrolling inside itself. ([#573](https://github.com/jeffpaul/daymark/pull/573))
- Leaving the composer with something written now says "Saved to Drafts," with Discard if you'd rather throw it away. A new, empty composer also links to your drafts. ([#571](https://github.com/jeffpaul/daymark/pull/571))
- You can now star and unstar favorite sites directly from the Settings -> Daymark Subscriptions table, including bulk actions and a Favorites filter view. ([#556](https://github.com/jeffpaul/daymark/pull/556))
- A Mark's "Where this went" view now lists the copies your publishing plugins made (Jetpack Social, Share on Mastodon, XPoster, Autopost for X, ATmosphere, Autoblue, and ActivityPub), and the Mark's page links to them, so Bridgy can bring replies from those copies back to your site. Bridgy is now on the Connectors tab. ([#562](https://github.com/jeffpaul/daymark/pull/562))
- On a post from a site you follow, tap Show replies to read the replies on it, from a WordPress site or a Mastodon-style server. After you comment on a WordPress site through Daymark, Daymark checks that site for replies to your comment for 30 days and tells you when someone answers (not yet for comments sent through WordPress.com). ([#562](https://github.com/jeffpaul/daymark/pull/562), [#565](https://github.com/jeffpaul/daymark/pull/565))
- Follow a site from wherever you find it. The bookmarklet can now follow the site of the post you're reading, and the new "Follow me with Daymark" block lets visitors type their own site's address to open their Daymark ready to follow yours. The block also shows your feed's address for any other feed reader. ([#562](https://github.com/jeffpaul/daymark/pull/562), [#565](https://github.com/jeffpaul/daymark/pull/565))
- When Like is missing or Comment opens the post on its own site, the full post view now says why under the post, such as "This is a Bluesky post. Daymark can like it once your site is connected to Bridgy Fed." When something on your site would fix it, an administrator also gets a link to it. ([#562](https://github.com/jeffpaul/daymark/pull/562), [#565](https://github.com/jeffpaul/daymark/pull/565))
- Right-to-left (RTL) layout support for Arabic, Hebrew, Persian, Urdu, and other right-to-left languages. Daymark's layout, menus, arrows, Timeline spine, and gallery sliders now mirror to match reading direction when WordPress uses an RTL language. Keys and swipe gestures in the gallery slider and tab list follow reading direction, and CI enforces logical CSS properties. ([#537](https://github.com/jeffpaul/daymark/pull/537))

### Changed

- Daymark's plugin description and README now explain the idea behind it: post on your own site first and share copies to other networks (what the IndieWeb calls POSSE), follow friends' own sites the way you'd follow them on a social app, and rely less on walled-garden social networks. ([#588](https://github.com/jeffpaul/daymark/pull/588))
- A Check In now goes where the place you type in Place is, when its name matches a place the search found, instead of your phone's exact spot, so naming a neighborhood or city maps that area. Place search also lists places near you first, and now finds a name with an & in it. ([#587](https://github.com/jeffpaul/daymark/pull/587))
- A Mark with no title now shows its caption once, on its card and in the post view, instead of a bold title made of the caption's first words with the same words again under it. That made-up title is still used for feeds, browser tabs, and link previews. ([#583](https://github.com/jeffpaul/daymark/pull/583))
- Photos and files on a Mark now show as a row of thumbnails under the caption, instead of a large block each that pushed the caption off the screen. Each photo has an ALT badge that fills in once it's described; tap a thumbnail to write its alt text or move it, and tap its × to remove it, now also from a draft you reopened. ([#576](https://github.com/jeffpaul/daymark/pull/576))
- Every Mark you write now has a small "Add" bar under the caption: Photo or video, Audio, and Place. A Note can take a photo or a place without starting over. Turning Place on makes the Mark a Check In, and turning it off again removes the place and location it saved. ([#575](https://github.com/jeffpaul/daymark/pull/575))
- Publish now sits on the composer itself, so a Mark no longer needs a second "Where should this go?" screen. A "Where this goes" row shows your site and each destination as a switch you tap on or off, with the full list one tap away, and categories and tags are folded under the caption. ([#574](https://github.com/jeffpaul/daymark/pull/574))
- Reblogs no longer wait for the connection: Publish takes you straight back to where you were, and a reblog made offline waits on this device and publishes once you're back online. The title, which most people leave as it is, is now folded under "Title". ([#572](https://github.com/jeffpaul/daymark/pull/572))
- Publish and Save as draft now take you straight back to where you started, usually the Timeline with your new Mark on top, and a short message says "Published" (with View) or "Saved as draft." This replaces the separate Success screen; where a Mark went is still on its card's "Where this went" menu. ([#571](https://github.com/jeffpaul/daymark/pull/571))
- Daymark's description on its plugin page and in the Plugins list now leads with what it's for: following your friends' sites in one calm, chronological feed, then posting from your phone to your site and the networks you use.
- With Simple Location 6.1.0 or later, a Check In's weather now shows Simple Location's weather icon and Open-Meteo credit, not just the temperature and a text summary. Simple Location 6.1.0 can read the weather codes from Open-Meteo, the service Daymark uses, so Daymark now passes them along. ([#552](https://github.com/jeffpaul/daymark/pull/552))
- The Publish screen now shows categories and tags as two folded sections. Folded, each shows the current choice (your usual categories, or the tags AI suggested); tap to change it. Before, tags could only be changed inside AI Assist, so suggested tags were added with nowhere to see or remove them, and a tag removed from a draft came back.
- On a site that also runs Post Kinds 4.0, Daymark now files each Mark under the matching kind (Photo, Video, Audio, Note, Check-in, Repost, Reply) instead of leaving every Mark as a Note, and keeps Post Kinds' empty reply/repost box off Marks. Followed WordPress sites that run Post Kinds now show replies, reposts, likes, bookmarks, RSVPs, and check-ins as such on their cards. ([#542](https://github.com/jeffpaul/daymark/pull/542))
- With Post Kinds 4.0.1 or later, Daymark tells Post Kinds not to build its reply/repost box for Marks at all, instead of building it and then hiding it, so Mark pages do a little less work. Nothing on the page looks different. ([#563](https://github.com/jeffpaul/daymark/pull/563))
- With ActivityPub 9.4.0 or later, Daymark looks up fediverse posts for Likes and Reblogs the way the plugin now asks, so sites with debugging turned on no longer log a deprecation notice each time. Likes and Reblogs work the same as before. ([#564](https://github.com/jeffpaul/daymark/pull/564))
- With the Syndication Links plugin active, a Mark's links to its copies on other sites now appear in that plugin's own list, following its display settings, instead of in a separate "Also on" line from Daymark. Notifications no longer suggests turning Syndication Links off. ([#562](https://github.com/jeffpaul/daymark/pull/562))

### Fixed

- Names now show in the app as you typed them. A site title with an apostrophe read `JP&#039;s Daymark` on your Marks and in the post view, and an & in a category, tag, or author name read `&amp;`. ([#586](https://github.com/jeffpaul/daymark/pull/586))
- A Check In draft opened from Drafts keeps its map when you publish it. Before, the map was left out of the post. ([#585](https://github.com/jeffpaul/daymark/pull/585))
- Times in the app are now right wherever your phone is: a post from a site you follow could read "Just now" for hours on a phone outside UTC, and your own Marks and "Replies last checked" were off when your phone and site were in different time zones. Search's date filters, like Today, also no longer miss or add hours of Marks on a site outside UTC. ([#584](https://github.com/jeffpaul/daymark/pull/584))
- A Mark dated before your newest posts, by its photo or by when you started its draft, now appears where that date puts it on your Timeline right after you publish it, instead of on top until the Timeline reloads. ([#582](https://github.com/jeffpaul/daymark/pull/582))
- Share on Mastodon and Autopost for X now share a Mark you publish from the app when its Mastodon or X switch is on, including a Mark dated by an older photo. Before, both waited for a step only the block editor takes, so neither shared Marks from the app. ([#581](https://github.com/jeffpaul/daymark/pull/581))
- A photo you remove from a Mark that has already saved now comes off the saved draft too. A photo Mark's featured image is now always its first photo; before, a photo that finished uploading later could take its place. ([#576](https://github.com/jeffpaul/daymark/pull/576))
- Emptying a Mark that has already saved no longer shows "Not saved yet — will retry" or leaves a "Couldn't save draft" card. A new Mark you empty is discarded when you leave, and a draft you reopened keeps what it last saved. ([#576](https://github.com/jeffpaul/daymark/pull/576))
- Adding a photo to a photo draft you reopened now makes it a gallery, not a mixed-media Mark. ([#576](https://github.com/jeffpaul/daymark/pull/576))
- A Check In saved on this device while offline now reopens as a Check In with its place, instead of as a Note. A Check In whose location arrives after it was first saved now gets its weather too. ([#575](https://github.com/jeffpaul/daymark/pull/575))
- A file the site won't take (the wrong type, or too large) now leaves the composer right away, with the reason. Before, leaving the composer with that file in it turned your unsent draft into a "Couldn't publish" card; now the draft saves its text. A draft that fails to save now says "Couldn't save draft" instead of "Couldn't publish". ([#570](https://github.com/jeffpaul/daymark/pull/570))
- Unticking every destination or category on the Publish screen is now kept. Before, the site treated an empty choice as no choice and used your usual destinations and categories anyway. And the next Mark of the same type now starts from the choice you just saved, instead of the one from when you opened the app. ([#569](https://github.com/jeffpaul/daymark/pull/569))
- The Publish screen now shows a "Bluesky via ATmosphere" switch wherever ATmosphere shares your posts, and it starts on, so a Mark goes to Bluesky unless you turn it off for that Mark. Before, the switch was missing when ATmosphere came from wordpress.org, and where it did show, it started off and kept that Mark off Bluesky. ([#568](https://github.com/jeffpaul/daymark/pull/568))
- Posts published in the same second now always appear in the same order on the Timeline and in Search. Before, scrolling could show one of them twice and skip another, and the new-posts count could include one you had already seen. ([#578](https://github.com/jeffpaul/daymark/pull/578))
- Push notifications keep arriving after the browser changes or rotates a device's push address, saving the new address right away through the service worker and re-syncing on app start. ([#536](https://github.com/jeffpaul/daymark/pull/536), [#567](https://github.com/jeffpaul/daymark/pull/567))
- Adding Daymark to your phone's home screen now shows the Daymark icon instead of a blank square. The icon had see-through corners, which iPhones won't use for a home-screen icon; Daymark now gives iPhones a solid square icon and gives Android an icon it can shape like other apps. ([#554](https://github.com/jeffpaul/daymark/pull/554))
- Importing your WordPress.com Reader follows now works. Daymark asked WordPress.com for the list in a way it doesn't answer for Jetpack sites, so the import found no sites. It now uses the request Jetpack's own Blogroll block uses, also brings in feeds you follow that aren't WordPress sites, and subscribes to each site's feed directly, so a long list imports quickly. ([#541](https://github.com/jeffpaul/daymark/pull/541), [#553](https://github.com/jeffpaul/daymark/pull/553))
- The public blogroll no longer lists a feed whose address might hold a private key, such as a paid podcast feed. Those feeds are still followed; they're just left out of the public list. ([#553](https://github.com/jeffpaul/daymark/pull/553))
- A site using the Webmention plugin now hears when another Daymark site follows it. That plugin refused a follow, because a follow points at your home page rather than at a post, so you never got the new-follower notification. Daymark now picks up follows sent to the plugin's endpoint too. ([#539](https://github.com/jeffpaul/daymark/pull/539))
- Following a site with a long name no longer makes the Search screen wider than your phone's screen. The site filter grew to fit the name and ran off the edge, which also pushed the bottom bar out of view. ([#579](https://github.com/jeffpaul/daymark/pull/579))

### Security

- Comments that other sites send to yours by Webmention can no longer carry hidden code. Daymark undid a site's disguised markup after its safety check instead of before, so a crafted reply could run code when you opened your comments screen. ([#545](https://github.com/jeffpaul/daymark/pull/545))
- Anyone on the internet could flood a site's Webmention endpoint with made-up web addresses, piling up background jobs that slow every page. Daymark now refuses senders whose address doesn't exist and caps how many Webmentions all senders together can queue each hour. ([#549](https://github.com/jeffpaul/daymark/pull/549))
- Password-protected posts no longer give away what they protect. Someone signed in who couldn't open such a post could still see its excerpt, photos, and featured content on the Timeline, and could find words from it by searching; they now see only its title and date. ([#546](https://github.com/jeffpaul/daymark/pull/546))
- Logging out of the app on a shared browser now turns off that browser's push notifications, so the next person to sign in no longer gets the previous person's reply notifications. A logout from the WordPress login screen can't do this, so turn push off in Me first if you use that. ([#544](https://github.com/jeffpaul/daymark/pull/544))
- A preview of a followed site's post can no longer show a page from your own site inside the app, which would have let that page run with your login. Daymark's outbound-request test now covers more ways of making a request, and the daily cleanup now removes every old unused upload rather than 100 a day. ([#548](https://github.com/jeffpaul/daymark/pull/548))

### Developer

- Brought docs/roadmap.md up to date: it now lists what shipped since its last update (web push, Check Ins, Featured Content, following and engagement work, the publishing audit), drops items that are done, and links each open item to its issue, including new issues #589 to #592.
- CI now pins its third-party actions and tools to exact versions, Dependabot watches the libraries shipped in `lib/`, and a new check fails when `lib/vendor-prefixed/` doesn't match `lib/composer.lock`. ([#547](https://github.com/jeffpaul/daymark/pull/547))
- Moved CLAUDE.md's architectural decisions table into its own file, docs/architecture-decisions.md, leaving a short pointer, and dropped the finished phased-build checklists. CLAUDE.md is read at the start of every Claude Code session, and the table had grown to about 600,000 characters; sessions now start with about 32,000. ([#580](https://github.com/jeffpaul/daymark/pull/580))

## [0.21.0] - 2026-10-13

### Added

- New "Read to me" setting (Settings -> Daymark -> Data & privacy, off by default). When it's on and your AI provider can turn text into speech, a post in the app's full post view shows a Listen button at the top. The first tap makes an audio version, and Daymark saves it so the post is only sent to your provider once. ([#522](https://github.com/jeffpaul/daymark/pull/522))
- The full post view now has Previous and Next buttons at the top. They move to the post above or below on the Timeline, Search results, or On this day list you opened it from, without going back to the list first. At the last post loaded so far, Next loads the next batch of posts, so you can keep reading to the end of the list. Back then returns to the list at the last post you read. ([#521](https://github.com/jeffpaul/daymark/pull/521))
- You can now get push notifications on your phone or computer when someone comments on one of your Marks. Turn them on per device on the Me screen in the app. On iPhone and iPad, add Daymark to your Home Screen first. ([#525](https://github.com/jeffpaul/daymark/pull/525))
- Star a site you follow in Explore to make it a favorite. Daymark checks favorites every hour, and with push notifications on, sends one when a favorite site publishes. Tapping it opens the new post. ([#526](https://github.com/jeffpaul/daymark/pull/526))
- Push notifications now also tell you when you gain a follower: another Daymark or IndieWeb site, someone on the fediverse (through the ActivityPub plugin, which the Friends plugin also uses), or a Jetpack email or WordPress.com subscriber. Following a site now tells that site, which you can turn off in Settings -> Daymark -> General. ([#527](https://github.com/jeffpaul/daymark/pull/527))
- A new setting shows the Timeline, Search, and Explore as a compact list: each post becomes one row with its title and a small thumbnail, so more posts fit on the screen. It's off by default; turn it on under Settings -> Daymark -> General. ([#520](https://github.com/jeffpaul/daymark/pull/520))
- A new setting in Settings -> Daymark -> General shows the number of unread notifications on Daymark's app icon once the app is installed. It is off by default. ([#519](https://github.com/jeffpaul/daymark/pull/519))
- A new Reading setting in Settings -> Daymark -> General shows the Daymark app's text in the [Bionic Reading](https://bionic-reading.com/) font. It is off by default. Daymark can't include the font, so it uses a Bionic Reading family from the site's Font Library, a web font file you host, or a copy installed on the reader's device. ([#533](https://github.com/jeffpaul/daymark/pull/533))

### Changed

- The "Try Daymark" Playground demo now also follows xkcd, so its Timeline shows comic image posts next to the sample blogs. ([#517](https://github.com/jeffpaul/daymark/pull/517))

### Fixed

- The Parse This card on Settings -> Daymark -> Connectors now links to Parse This on GitHub, where it's published, and no longer shows an Install button that couldn't work. Parse This isn't in the WordPress.org plugin directory. The readme's Parse This answer says so too. ([#516](https://github.com/jeffpaul/daymark/pull/516))
- More of Daymark now appears in your language once translations for it exist on translate.wordpress.org: the Featured Content control in the block editor, the offline version of the app, weather labels, and the fallback suggestions shown when an AI provider can't answer. Dates in the app now use WordPress's own translated month and day names. ([#523](https://github.com/jeffpaul/daymark/pull/523))
- After a Daymark update, the app saved to your home screen now runs the new version the first time you open it. Before, it kept running the old version for one more launch, and on iPhone that could last until the phone fully closed the app. ([#518](https://github.com/jeffpaul/daymark/pull/518))

### Developer

- `bin/check-i18n.sh` checks every translatable string the way wordpress.org extracts them, and CI now runs it. ([#523](https://github.com/jeffpaul/daymark/pull/523))

## [0.20.0] - 2026-10-09

### Added

- Connector plugins can now report how many likes and reblogs a Mark got on their network, on the same hourly check that brings back replies. Daymark adds those counts to the Mark's like and reblog counts on the Timeline. Before, likes and reblogs on a network Daymark checks for replies were never counted.
- The Posts list in wp-admin has a new Reblogs column, next to the comment count. It shows the same reblog count as the post's card in the Daymark app.
- If you write short notes with the Shortnotes plugin, or with the Notes option in IndieBlocks, those notes now show in Daymark's Timeline, Search, On this day, and Bookmarks as Note cards. Daymark only reads them; it never changes or deletes them. ([#512](https://github.com/jeffpaul/daymark/pull/512))
- Daymark now sends and receives Webmentions itself when the Webmention plugin isn't installed, for every public post. Likes, Reblogs, and comments now reach another Daymark site with nothing else to install, and arrive there as likes, reblog counts, and replies in Notifications.
- A Daymark site now tells the Daymark sites that follow it what each post is: a Check In, a Reblog or reply and what it points to, and its Featured Content. Their Timeline shows the post the way its own site does, where before a Check In looked like a Note and a Reblog had no "Reblogged from" line.
- You can now follow sites that publish a JSON Feed, the format Micro.blog and many static sites use. Daymark finds it from the site's page, or you can paste the feed's own address. A site that offers RSS as well is still followed through RSS, and the subscribe picker lists both. ([#479](https://github.com/jeffpaul/daymark/pull/479))
- Daymark now works with the optional Parse This plugin (2.0.0 or later), listed on Settings -> Daymark -> Connectors. With it, link previews also show the page's author and use its microformats and JSON-LD, and sites you follow through their microformats are read by Parse This's complete parser. Daymark only gives Parse This pages it already fetched, and works as before without it. ([#479](https://github.com/jeffpaul/daymark/pull/479))
- A post from a site you follow that replies to, reblogs, bookmarks, or RSVPs to another post now says so in a line at the top of its Timeline card, and the full post view shows a preview of that post. Likes from sites you follow stay out of the Timeline, the same way your own Likes do. ([#479](https://github.com/jeffpaul/daymark/pull/479), [#480](https://github.com/jeffpaul/daymark/pull/480))
- Posts from WordPress sites you follow keep more of their post format: an aside shows as a Note, a link post as a Link card with a preview of the linked page, and a quote post with its quote across the top of its card. ([#480](https://github.com/jeffpaul/daymark/pull/480))
- With Jetpack active and your WordPress.com account linked, Settings -> Daymark -> Import/Export can now import the sites you follow in the WordPress.com Reader. You pick from a checklist first, and each site is imported the same way as an OPML entry, so it looks exactly like a subscription added by hand. ([#478](https://github.com/jeffpaul/daymark/pull/478))
- You can now add AVIF photos to a Mark, and HEIC/HEIF photos where your server can convert them to JPEG. Where it can't, the composer says so when you pick the photo and asks for a JPEG. iPhone already sends photos as JPEG. ([#484](https://github.com/jeffpaul/daymark/pull/484))
- Daymark now has a dark theme that follows your device setting. ([#485](https://github.com/jeffpaul/daymark/pull/485))
- With a mouse or keyboard, a refresh button in the Timeline's header does what pulling down does on a phone. ([#485](https://github.com/jeffpaul/daymark/pull/485))
- Notifications marks the replies that arrived since your last visit as New, and the bell's dot now appears during a visit instead of only after a reload. ([#485](https://github.com/jeffpaul/daymark/pull/485))
- Settings -> Daymark has a new General tab, shown first, with how often Daymark checks the sites you follow and a new option to share them as a public blogroll. Sharing publishes an OPML file that feed readers can import and links to it from your site's pages. A new Blogroll block lists the sites you follow on any page. ([#487](https://github.com/jeffpaul/daymark/pull/487))
- Import / Export can now import your site's old Links Manager list, the classic WordPress blogroll, when it has one. ([#487](https://github.com/jeffpaul/daymark/pull/487))
- The Subscriptions table has a Failing view, pages of 50 sites, and bulk Refresh and Unsubscribe. ([#487](https://github.com/jeffpaul/daymark/pull/487))
- The Privacy tab, now called Data & privacy, adds two settings: hold replies Daymark imports for moderation, and stop automatic AI suggestions so nothing goes to your AI provider until you tap an AI button. ([#487](https://github.com/jeffpaul/daymark/pull/487))
- Settings -> Daymark -> General can now set which destinations and categories each type of Mark starts with. Before, destinations could only be changed in code, and categories had no site default. ([#488](https://github.com/jeffpaul/daymark/pull/488))
- When you write a Note (an Aside post), or a Standard post with no title, in the block editor, the Post sidebar now counts down from 300 characters and says whether it will be shared as a short social post without a title, or as a link card to the post. ([#496](https://github.com/jeffpaul/daymark/pull/496))
- If you liked posts with the IndieBlocks plugin's Likes before using Daymark, Daymark now shows those posts as liked in your Timeline and doesn't send the site a second Like. Daymark only reads IndieBlocks Likes; to remove one, delete it in WordPress. ([#505](https://github.com/jeffpaul/daymark/pull/505))
- After you first activate Daymark, a notice in wp-admin links to the app and lists three first steps: open it on your phone, follow a few sites, and review Connectors. A QR code in the notice, and on Settings -> Daymark -> General, opens the app when you point your phone's camera at it. ([#489](https://github.com/jeffpaul/daymark/pull/489))
- Home shows an Install card until Daymark is on your home screen, and Me has an Install Daymark row. On Android, and in desktop Chrome or Edge, it opens the browser's install prompt; on an iPhone or iPad it shows the Add to Home Screen steps. ([#489](https://github.com/jeffpaul/daymark/pull/489))
- The + launcher's bubbles now show their names while it's open, and first-time hints explain the launcher and the Check In composer. The Check In hint appears before your browser asks for your location. ([#489](https://github.com/jeffpaul/daymark/pull/489))
- You can now follow a site from the app: tap "+ Follow a site" in Explore's Following section or on the Me screen, paste the address, pick a feed, and tap Follow. Before, following a site was only possible in wp-admin. Like Settings -> Daymark, it's for administrators. ([#497](https://github.com/jeffpaul/daymark/pull/497))
- Videos and audio now upload in small parts, so a weak or dropped connection no longer starts the file over. The upload carries on from where it stopped, even after you close the app once you've tapped Publish, and the Timeline card shows how far along it is. Videos and audio can now be up to 500 MB each; photos stay at 50 MB. ([#494](https://github.com/jeffpaul/daymark/pull/494))
- A new Daymark bookmarklet lets you Reblog or Like a post while you read it anywhere on the web. It opens a small window on your own site with the post at the top, then your thoughts and an editable title. The Reblog is published on your site, with the post embedded the same way as a Reblog from the app. Find it on your profile page, in Settings -> Daymark -> General, in the welcome notice, or under Me -> Reblog from anywhere. ([#502](https://github.com/jeffpaul/daymark/pull/502))
- Settings -> Daymark -> General can now keep Notes off your blog's home page and main feed. A Note is any post with the Aside format, from Daymark or the block editor, and it still has its own page and appears in archives, search, and the Timeline. An Aside post published without a title now gets one from its first words, as Notes from the app already do. ([#493](https://github.com/jeffpaul/daymark/pull/493))

### Changed

- Notifications now has tabs for All, Unread, Comments, Likes, Reblogs, and Mentions, and lists everything newest first under Today, Yesterday, and older date headings. You can mark each notification read or unread, mark all as read, and archive one to remove it from the list (with Undo). Likes, reblogs, and mentions from other sites now show up here too, and several likes on one Mark are grouped into one row, such as "Ana and 3 others liked". ([#514](https://github.com/jeffpaul/daymark/pull/514))
- The full post view now shows Like, Comment, Reblog, Bookmark, and the ⋯ menu in a bar that floats at the bottom of the screen, so you can act on a post without scrolling to its end. The ⋯ menu opens upward from the bar. ([#511](https://github.com/jeffpaul/daymark/pull/511))
- On the Me screen, the Subscriptions and Edit profile rows now show an "opens outside" icon, since both open a WordPress admin screen instead of a Daymark one. Screen readers hear that too. The "My Marks" row, and the same choice in Search's Source filter, now read "My marks" to match the other rows. ([#509](https://github.com/jeffpaul/daymark/pull/509))
- A Timeline card for a post with no excerpt now shows the first words of the post's text, instead of nothing. This covers posts written in the block editor and followed posts whose feed carried no summary. A post with no title shows that text as its title, and an untitled post with no image, or an Aside, Status, or Chat post, now shows as a Note card. A Mark with no caption, such as a photo, still shows no text. ([#503](https://github.com/jeffpaul/daymark/pull/503))
- A Reblog now shows the reblogged post as an embed of the original, the same card WordPress shows when you paste a link into a post, instead of a quote. The Reblog screen previews it as a card, and a caption credits the author and site. A site that can't be embedded shows a link. ([#500](https://github.com/jeffpaul/daymark/pull/500))
- The Timeline now opens on the post that was at the top of your screen when you last left it, even if you had scrolled down into older posts. Newer posts are above it, and the "new posts" button counts only the ones you haven't seen. To jump back to the newest post, tap an empty part of the header, the Daymark name, or the Timeline tab. Refreshing the Timeline also starts you at the top. ([#501](https://github.com/jeffpaul/daymark/pull/501))
- Explore hides the "On this day" section when there are no Marks from this date in a prior year. ([#499](https://github.com/jeffpaul/daymark/pull/499))
- The one-time explainer for each interaction icon (Like, Comment, Reblog, Bookmark, Open original, Share) is now remembered on your account instead of only in one browser. Dismissing it on your phone also keeps it away on your laptop. ([#477](https://github.com/jeffpaul/daymark/pull/477))
- A Mark you publish now shows at the top of your Timeline right away, marked "Uploading…", and turns into the finished post when the upload ends. Before, it sat in a separate Pending box and then seemed to vanish, and the Timeline could open below it. ([#485](https://github.com/jeffpaul/daymark/pull/485))
- Your own posts are labelled "You", and other people's likes, comments, and reblogs on them show as text ("1 comment") instead of the same icons that are buttons on posts you follow. ([#485](https://github.com/jeffpaul/daymark/pull/485))
- Home shows your drafts as one line ("3 drafts"). The drafts themselves, with Edit, Publish, and Delete, are on the Me screen, so a few photo drafts no longer push the Timeline down. ([#485](https://github.com/jeffpaul/daymark/pull/485))
- Screen readers can now reach each button on a Timeline card (Like, Comment, Reblog, Bookmark, More actions) on its own, and the Timeline no longer reads every card aloud each time it loads more posts. ([#485](https://github.com/jeffpaul/daymark/pull/485))
- Timestamps, site names, and the card icons have higher contrast, so they're easier to read outdoors. ([#485](https://github.com/jeffpaul/daymark/pull/485))
- Search now loads more results as you scroll, instead of stopping at 20, and shows how many there are. Bookmarks and My Marks, which open in Search, load more too. A site's icon on a Timeline card now says "Show posts from" that site, which is what it does. ([#486](https://github.com/jeffpaul/daymark/pull/486))
- The Timeline loads 20 posts at a time instead of 5, so scrolling makes fewer requests. ([#486](https://github.com/jeffpaul/daymark/pull/486))
- Daymark now captures a location only for Check Ins. Other Marks no longer ask your browser for your location or store one. Turning off Check In location also stops the place lookup. ([#487](https://github.com/jeffpaul/daymark/pull/487))
- A setting that code on your site overrides now shows its real value, greyed out, with a note. Before, its checkbox seemed to do nothing. ([#487](https://github.com/jeffpaul/daymark/pull/487))
- The Connectors tab now starts with the two plugins most sites need, Webmention and ActivityPub, and lists the others under Optional. Each card has a short summary, with details under More. ([#487](https://github.com/jeffpaul/daymark/pull/487))
- With no social destination connected, the Publish screen now says your site is the destination and where the Mark also reaches through an active fediverse or Bluesky plugin. Before, it said "No social networks connected yet". ([#487](https://github.com/jeffpaul/daymark/pull/487))
- When several followed sites fail, Notifications shows one item that links to the Failing view, instead of one item for each site. ([#487](https://github.com/jeffpaul/daymark/pull/487))
- When a new Mark starts from your last choices for its type and they differ from the site's defaults, the Publish screen says so and offers "Use site defaults", so a one-off change no longer sticks without you knowing. ([#488](https://github.com/jeffpaul/daymark/pull/488))
- The Like and Comment hints no longer promise that the other site always receives your like or comment, and say what happens when it can't. The readme now explains how to follow a site, and that sharing to Daymark from other apps works on Android only, since iPhone and iPad don't support it for web apps. ([#489](https://github.com/jeffpaul/daymark/pull/489))
- The Connectors tab now says when Jetpack is active but your WordPress.com account isn't linked, or the site isn't connected to WordPress.com, with a link to fix it. Before, it said "Active" either way, though liking and commenting through WordPress.com need the link. ([#495](https://github.com/jeffpaul/daymark/pull/495))
- Notifications about plugins that overlap with Daymark now go only to people who can deactivate plugins, since that's what they suggest. ([#495](https://github.com/jeffpaul/daymark/pull/495))

### Fixed

- With Jetpack, likes from WordPress.com now reach the like count on every post's Timeline card, including posts older than two weeks and posts you wrote in the block editor. Before, Daymark only copied them for Marks from the last 14 days, so the Posts list's star column could show likes the app didn't. Daymark checks older posts in small batches each hour, so a large site takes a while to catch up.
- In the full post view, the back arrow and Daymark icon now line up with the top of the title's letters. They sat a few pixels higher before. ([#508](https://github.com/jeffpaul/daymark/pull/508))
- Your Reblogs now show on your Timeline. They were left out by an old rule from when a Reblog had no content of its own. ([#502](https://github.com/jeffpaul/daymark/pull/502))
- "Reblog without comment" failed with "A Mark needs media or text". It now publishes the reblogged post on its own. Backslashes typed in a caption are also kept now, where they used to be dropped. ([#500](https://github.com/jeffpaul/daymark/pull/500))
- A Reblog's quote of the reblogged post was never published: the app sent the quote's title, but the server dropped it. The quote now appears, crediting the post's author as well as its site. ([#479](https://github.com/jeffpaul/daymark/pull/479))
- Animated GIFs now stay animated on Timeline cards, in the post view, and on the post's page. WordPress keeps only the first frame in its resized copies, so Daymark now shows GIFs at full size. ([#484](https://github.com/jeffpaul/daymark/pull/484))
- The ⋯ menu on a Timeline card now shows each action's name (Open original, Share, Unsubscribe) next to its icon. The names were meant to show there but never did. ([#485](https://github.com/jeffpaul/daymark/pull/485))
- Pulling down to refresh with more than about ten followed sites reported most of them as "checked too recently" when they were never checked. The Timeline now checks every site in one request, says how many it checked, and hands any it runs out of time for to a background check. A pull that starts above the Timeline, on the drafts line, now works too, and the result message clears after a few seconds. ([#485](https://github.com/jeffpaul/daymark/pull/485))
- After a long scroll through the Timeline, opening a post from a site you follow could fail with "Couldn't load full content." Background work while scrolling used up the same request allowance that opening a post needs. Opening a post now has its own allowance, and a post that's already saved on your site opens without using any. ([#486](https://github.com/jeffpaul/daymark/pull/486))
- When the next page of the Timeline fails to load, it now says "Couldn't load more" with a Retry button, instead of stopping silently. ([#486](https://github.com/jeffpaul/daymark/pull/486))
- Unchecking a feed in "Choose from available feeds" no longer unfollows it unless you also tick "Also unfollow the feeds I unchecked". Before, one stray click could unfollow a site and move its saved posts to Trash. ([#487](https://github.com/jeffpaul/daymark/pull/487))
- Error messages on Settings -> Daymark no longer come from text in the page address, so a crafted link can't show made-up text there. Reloading the page no longer repeats the message. ([#487](https://github.com/jeffpaul/daymark/pull/487))
- If the composer autosaved before you tapped Next, the Publish screen showed no destinations or categories ticked, although the Mark was still filed with its defaults. It now shows them. Check Ins also start from your last choices now, like other types. ([#488](https://github.com/jeffpaul/daymark/pull/488))
- Refreshing the Timeline with the header button now shows one loading animation, the spinning button, instead of also showing the pull-down spinner below it. ([#490](https://github.com/jeffpaul/daymark/pull/490))
- When a followed site can't receive Likes, the Like icon now leaves an empty space instead of disappearing, so the icons beside it no longer jump left as you scroll. ([#495](https://github.com/jeffpaul/daymark/pull/495))
- Someone who can't publish on the site (a Contributor) no longer sees "Published to your site" for a Mark the site saved as a draft. The Success screen now follows what the site actually did, and explains that an editor needs to publish it. ([#495](https://github.com/jeffpaul/daymark/pull/495))
- Tapping Publish right after picking a video no longer waits for the video to finish uploading, and a file picked while autosave was running can no longer be attached twice. ([#494](https://github.com/jeffpaul/daymark/pull/494))

### Developer

- New `/daymark/v1/uploads` routes upload one file in parts and resume it, and `POST /marks` and `PUT /marks/{id}` accept the finished files as `media_ids[]`. Each ID must be the current user's own unused upload, or a file already on the Mark. `files[]` still works. New filters: `daymark_upload_chunk_bytes`, `daymark_upload_session_ttl`, `daymark_staged_upload_ttl`; `daymark_upload_max_bytes` now also receives the file's MIME type. ([#494](https://github.com/jeffpaul/daymark/pull/494))

## [0.19.0] - 2026-10-02

### Added

- The Timeline now remembers the newest post you've seen, on your account, so it follows you across devices. When you come back, it opens at that post instead of the top, with newer posts above it. A "new posts" button shows how many there are and jumps to the newest one. ([#472](https://github.com/jeffpaul/daymark/pull/472))
- The Search screen gained a **Date** dropdown beside the existing keyword/type/source filters, reusing the same buckets the Timeline itself groups its items into (Today / This Week / Last Week / This Month / Last Month) so a label means the same thing in both places. It combines with the other filters and covers both your Marks and subscription posts, backed by the same merged `GET /timeline` endpoint. ([#413](https://github.com/jeffpaul/daymark/pull/413))
- Explore's Timeline gained an **On this day** section showing the Marks you published on this calendar date in past years — last year's memory, the year before's, and so on, newest first — sitting between Bookmarks and Following. Backed by the same merged `GET /timeline` endpoint the rest of Explore and Timeline already use, filtered to your own Marks from prior years (nothing from today itself), so the section shares every card behavior the others already have: open the full post view, bookmark, like, comment, share. Marks you publish today won't appear here until next year. ([#294](https://github.com/jeffpaul/daymark/issues/294), [#413](https://github.com/jeffpaul/daymark/pull/413))
- Publishing a Mark with a captured location and weather while the Simple Location plugin is active now also bridges the temperature and a human-readable condition text into Simple Location's own post-meta at publish time, so that plugin's weather display extends to the Mark for free — no duplicate weather fetch or storage inside Daymark. The weather code itself is deliberately not bridged, since Simple Location's icon/code vocabulary is OpenWeatherMap-derived and can't map Daymark's Open-Meteo codes; a bridged-but-wrong code would render worse than no code at all. ([#397](https://github.com/jeffpaul/daymark/issues/397))
- Featured Content now supports a Gallery type: choose "Set featured content", pick several images in the media picker (tap each to select), and they show as an accessible carousel (swipe or click-drag, arrow keys, dots) in place of the featured image on the post's page. On the home page, archives, and search a gallery shows only its first image, and a Timeline card shows the first four as a small 2x2 grid. ([#406](https://github.com/jeffpaul/daymark/issues/406))
- The Featured Content sidebar control (block editor) now supports two more kinds alongside audio, video, and gallery: a **quote** (text with an optional author and an http(s) source link, shown as a real `<blockquote>` with attribution in place of your featured image) and a **link** (a readable link out to a web page, available only when the post's own Format is set to Link). Add them with the "Add a quote" and "Add a link" links beside "Set featured content". ([#407](https://github.com/jeffpaul/daymark/issues/407))
- A post whose Featured Content is a gallery, a video or audio, a quote, or a link now shares well: its image (the gallery's first photo, the video's thumbnail or cover art, or the linked page's image) becomes the post's oEmbed thumbnail and its Open Graph and Twitter Card image, and a quote becomes the share description. With Yoast SEO, Rank Math, All in One SEO, or Jetpack's sharing tags active, Daymark hands the image to that plugin instead of printing its own tags. ([#408](https://github.com/jeffpaul/daymark/issues/408))
- You can now put a Featured Content gallery's images in the order you want. After you pick images, WordPress's own gallery editor opens, where you drag them into order (mouse or touch), remove or caption one, or add more. Replace on a gallery opens that editor with its images in their saved order. The post's carousel, its Timeline card, and the sidebar preview all follow that order. ([#461](https://github.com/jeffpaul/daymark/issues/461))
- Opening a post from the Timeline now shows its Featured Content (a video, audio, gallery, quote, or link) or its featured image at the top of the full post view. A photo that's already in the post isn't shown twice. Posts from sites you follow show their featured image the same way. A gallery in the post itself, such as a Mark with several photos, also shows as a slider there instead of stacked photos. Gallery sliders show each photo's caption under it. A bookmarked post's gallery works as a slider offline too.
- Gallery cards on the Timeline now show up to four photos as a 2x2 grid of rounded tiles, with "+N" when there are more. This covers gallery Marks, Check Ins with several photos, posts whose Featured Content is a gallery, and gallery posts from sites you follow, which previously showed a single photo or a short strip.
- A post with a featured image, from a site you follow or an ordinary post on your own site, now shows it as a full-width photo at the top of its Timeline card, the same way your own photo Marks do, instead of a small thumbnail beside the text. The excerpt still shows below it.
- If your site reaches the fediverse through Bridgy Fed instead of the ActivityPub plugin, you can now like and reblog fediverse and Bluesky posts you follow. Check "This site is bridged with Bridgy Fed" on Settings -> Daymark -> Connectors; Daymark then sends those Likes and Reblogs through Bridgy Fed with the Webmention plugin. Posts on sites that accept Webmentions still get them directly. ([#441](https://github.com/jeffpaul/daymark/issues/441))
- Notifications now show quote posts: when someone on the fediverse reblogs one of your Marks with their own comment, it appears in that Mark's conversation as "Quoted your Mark on the Fediverse", with their words, a link to their post, and a Reply button, and it marks Notifications as unread. ([#396](https://github.com/jeffpaul/daymark/issues/396))
- A post whose Featured Content is a quote now shows the quote on its Timeline card, where a featured image would go, with its credit below it. Before, the quote only appeared once the post was opened. ([#473](https://github.com/jeffpaul/daymark/pull/473))
- A post whose Featured Content is a video or audio now shows the video's real thumbnail (or the file's cover art) on its Timeline card, with a play button, instead of a placeholder. A thumbnail that was never fetched is looked up the first time the card is shown. ([#473](https://github.com/jeffpaul/daymark/pull/473))
- A post whose Featured Content is a link now shows a preview of the linked page, with its image, title, and site, on its Timeline card and at the top of the full post view, instead of a bare link. In the post view the preview opens the page. ([#473](https://github.com/jeffpaul/daymark/pull/473))
- A post whose Featured Content is a link now shows a preview of the linked page on its own page too, not just in the Daymark app: the page's image, title, description, and site, as one link. The preview is saved when the Featured Content is saved, so a visitor never causes a fetch of the linked page. ([#475](https://github.com/jeffpaul/daymark/pull/475))

### Changed

- The Reblog screen now asks for your own words first: it opens with the cursor in "Your thoughts", says why a line of commentary helps, and if you leave it empty asks once before reblogging anyway. ([#396](https://github.com/jeffpaul/daymark/issues/396))

### Fixed

- The Timeline no longer jumps to the last post you saw if you have already started scrolling while it loads.
- Going back from a post you opened on the Timeline, in Search, or from Explore's "On this day" now returns you to that post's place in the list instead of the top. The Timeline keeps every page you had scrolled through, and Search keeps your search text, filters, and results. If you unsubscribe, reblog, or comment from the post view, the list reloads instead so it shows the change. ([#471](https://github.com/jeffpaul/daymark/pull/471))
- The Playground preview and the public "Try Daymark" demo no longer stop with a critical error while adding sample content, and the sample Marks are now published to the Timeline instead of saved as drafts.
- A Timeline card with a small thumbnail (most subscribed posts, plus article and audio Marks) now shows its title on its own line above the thumbnail, so it lines up with the title of a card that has no thumbnail.
- The Timeline's sunrise and sunset marks and the line through each date heading now sit on the same vertical line as the rest of the rail, after the type icons moved under the site icon. With drafts showing, the sunrise now sits above them and the line runs on through to the Timeline.
- When Featured Content has no preview, Replace and Remove now show as always-visible buttons below the message instead of faint hover-only ones.
- A Mark's reblog count now includes reblogs that add commentary (quote posts from the fediverse) and reblogs by other authors on your own site, not only plain boosts. ([#396](https://github.com/jeffpaul/daymark/issues/396))
- The app's security policy no longer blocks the small script WordPress adds to set up the language's text direction. The browser console no longer shows a Content Security Policy error when the app loads. ([#470](https://github.com/jeffpaul/daymark/pull/470))
- Bookmarked posts now keep their images offline even when the images are hosted on another site, which is most posts from sites you follow. Before, only images on your own site were saved and the rest showed as broken offline. ([#455](https://github.com/jeffpaul/daymark/issues/455))

### Developer

- The WordPress Playground previews (the public "Try Daymark" link and each pull request's preview button) now open with sample Marks for each type and Featured Content kind: a single photo, a photo gallery, two Check Ins (one with a photo), and Featured Content notes using a gallery, a quote, a link, and a YouTube video. The sample photos are small images checked into the repository, so nothing is downloaded or generated while the preview loads.
- CI's smoke and browser test jobs now install WP-CLI with their own script (`bin/install-wp-cli.sh`: retries, then a SHA-512 check) instead of `setup-php`'s `tools: wp-cli`, whose download failed intermittently and stopped those jobs before any test ran. ([#473](https://github.com/jeffpaul/daymark/pull/473))

## [0.18.0] - 2026-09-30

### Added

- Liking a Mastodon post, or a post from any site running the ActivityPub plugin, now sends it a real ActivityPub Like through the ActivityPub plugin (8.1.0 or later, with your user enabled as an author); unliking sends an Undo. Reblogging one also sends a boost, undone when you unreblog. The origin gets one Like, not a second one by Webmention. ([#439](https://github.com/jeffpaul/daymark/issues/439))
- A Like or Comment you've sent on a subscribed post now says, in its icon's hover text and screen-reader label, whether it actually reached the original site — delivered, pending, or not delivered.
- With Jetpack connected, WordPress.com likes on your own Marks now count toward each Mark's like total and show up in Notifications ("Ada liked this"). Jetpack stores these likes on WordPress.com instead of on your site, so Daymark now fetches them in the background.
- A Checkin Mark with a resolved location now shows a small map preview — a single OpenStreetMap tile with a pin at your captured spot — leading its Timeline card and its full post view, above the place name. A Checkin published before this change doesn't gain one retroactively; only a newly published Checkin's content includes it.
- A Check In can now carry an optional photo or video ("see it's me at the Leaning Tower of Pisa!") — the composer's picker, previously hidden for Check In entirely, now shows a small, plain "+ Add a photo or video" text link, deliberately understated next to the Place field; attaching one never reclassifies the Mark away from Check In, and its Timeline card now shows the attached media instead of no media slot at all. ([#424](https://github.com/jeffpaul/daymark/issues/424))

### Changed

- The Like icon on a subscribed post now also appears when the ActivityPub plugin can deliver the Like, and the readme, README, and Connectors tab list ActivityPub as a third way to like subscribed posts, alongside Webmention and Jetpack. ([#439](https://github.com/jeffpaul/daymark/issues/439))
- The Like icon on a subscribed post now only appears when a Like can actually reach that post's site — through your linked WordPress.com account (Jetpack), or the Webmention plugin plus a site that accepts Webmentions — instead of creating a Like nobody would ever receive. A post you've already liked keeps its icon so you can unlike it.
- The readme, README, and the Webmention and Jetpack entries on Settings -> Daymark -> Connectors now say plainly that liking a subscribed post needs one of those two plugins; without either, subscribed posts show no Like icon.
- A Timeline card's leading site icon and type icon are now stacked in one column instead of sitting side by side, reclaiming that horizontal space for the card's own title, excerpt, and media.
- That leading column now top-aligns with each card instead of sitting centered against it — the site icon's top edge lines up with the card's own title/content, and the type icon still follows directly underneath, instead of drifting toward the card's vertical midpoint on a taller card (a long excerpt, a photo banner).
- The composer's "Mark type: {Type}" line — previously its own paragraph below the media picker — is now a chip in the header, next to "New Mark"/"Edit Draft", for every Mark type.
- Explore's Following list is now sorted alphabetically by site name instead of subscribe order.
- The Me screen's "Your Marks" link is now labeled "My Marks", matching the same wording Search's own Source filter already uses for the identical scope.
- Search's Source filter dropdown default option is now labeled "All sites" instead of "All", to distinguish it from the type-filter chips' own "All" option just above it. ([#420](https://github.com/jeffpaul/daymark/issues/420))
- The Timeline's Reblog icon now says "Reblog"/"Undo reblog" on hover and to screen readers, instead of "Repost"/"Undo repost" — matching the name this action has used everywhere else (the dedicated Reblog screen, its "Reblog: {title}" published title) since it gained its own preview step. Every other user-facing "Repost" string (the stat row's screen-reader count, a subscribed post's fallback title for someone else's own repost-type entry, and the plugin-overlap notification) was updated to match. Internal names — the `_daymark_repost_of` post meta key, the `repost_of` REST field, and the microformats2 `u-repost-of` markup (an IndieWeb spec-mandated property name) — are unchanged.
- The Reblog screen's top-left "Cancel" is now the same Daymark-icon-plus-arrow back link every other screen (Notifications, the full-screen post view) already uses, instead of plain text — the accessible name ("Cancel") is unchanged, only its visual presentation.
- The Success screen's footer no longer repeats a second "View Timeline" link below "Create Another" — the same link already appears right above it, next to the confirmation message.
- A Checkin Mark's title now always says where you checked in (e.g. "Checked in at Wildcat Stadium"), even when you also typed a comment — a typed comment used to become the title instead, pushing the place name down into the body text. The comment itself still publishes in full as body text either way.
- Settings → Daymark now needs the Administrator role (`manage_options`) instead of any role that can edit posts, because it changes site-wide settings and the shared subscription list; Authors, Contributors and Editors no longer see it or the in-app Unsubscribe, and the app no longer links to it for them. ([#447](https://github.com/jeffpaul/daymark/pull/447))
- The plugin's readme now lists every outside service Daymark can contact, what each one receives and when, and where to read its terms, including the map images Check In posts load for your visitors and the limits on Open-Meteo's free weather service. ([#451](https://github.com/jeffpaul/daymark/pull/451))

### Fixed

- Likes and comments on subscribed posts now actually reach the original post. The Webmention plugin never saw the liked or replied-to link (it only reads a post's saved content), so nothing was sent; and the WordPress.com (Jetpack) like and comment route was calling the wrong API address, so it silently fell back to a local Like.
- Liking or commenting through WordPress.com (Jetpack) no longer falls back to the slower path just because the post's own site refused Daymark's page fetch.
- Likes no longer show up as ordinary posts — in wp-admin's Posts list, on your site's home page and archives (including block-theme Query Loops), in its RSS feed, the REST API, or anywhere a social-sharing plugin picks up new posts. A Like now lives on its own hidden post type whose only public presence is its own permalink (kept so Webmention likes still verify); existing Likes are moved over automatically, and their old URLs redirect.
- The composer's empty existing-media and preview slots no longer reserve a full row of blank vertical space when nothing is attached — most noticeable around Check In's own small "+ Add a photo or video" text link, which previously sat with a disproportionate amount of whitespace above and below it.
- Scrolling past the top or bottom of the Timeline in an ordinary mobile browser tab (Safari/Chrome) no longer lets the page's native overscroll bounce slide content up past the header before snapping back — matching how the installed app already behaves, since it has no browser chrome to bounce past. Home's own pull-to-refresh gesture is unaffected; it never relied on this native bounce.
- Saving Daymark to your phone's home screen now always uses Daymark's own icon, even when your site has its own Site Icon configured (Settings -> General) — previously the home-screen icon used your Site Icon instead, and could show a blank icon if it failed to load. Your browser tab's own favicon is unaffected and still shows your Site Icon. ([#414](https://github.com/jeffpaul/daymark/issues/414))
- A Timeline card's title or excerpt containing a long unbroken run of characters — most commonly a bare URL pulled in verbatim from a subscribed post — no longer overflows past the card's own edge; it now wraps like the rest of the card's text. ([#417](https://github.com/jeffpaul/daymark/issues/417))
- The Check In composer's Place field search results are now height-capped and independently scrollable, and each result's address line is clipped to one line instead of wrapping across two or three — on iOS, with the on-screen keyboard covering the bottom half of the screen, more than one search result could previously render entirely behind the keyboard with no way to scroll down and pick it.
- An installed Daymark now picks up new versions of its own scripts and styles after a plugin update instead of keeping the ones it first installed with. ([#449](https://github.com/jeffpaul/daymark/pull/449))
- A site's push-update subscription (WebSub) that its hub never confirmed is now retried after ten minutes, up to three tries, instead of staying stuck until it was replaced; posts still arrive by polling in the meantime. ([#454](https://github.com/jeffpaul/daymark/pull/454))

### Security

- Daymark now checks every address it fetches for a subscribed site, a link or feed preview, a comment delivery, a Like, or a location lookup, including each redirect and any address a remote page points it at, and refuses any that is private, link-local, or a cloud-metadata address. WordPress 7.0.0 through 7.0.2 did not do this on their own. ([#445](https://github.com/jeffpaul/daymark/pull/445))
- A subscribed site's inline styles, and any classes borrowed from Daymark's own interface, are now removed from posts you open in the app, including posts you bookmarked earlier, so a hostile site can't lay its own content over Daymark's controls. ([#445](https://github.com/jeffpaul/daymark/pull/445))
- The subscription post routes now answer only for real subscription posts. Before, an Author-level user could read the title and excerpt of another user's draft or private post by ID. ([#445](https://github.com/jeffpaul/daymark/pull/445))
- A password-protected post's content is no longer shown in the app to someone who can't edit that post. ([#446](https://github.com/jeffpaul/daymark/pull/446))
- Another user's exact captured location is no longer sent to every Author; only someone who can edit a Mark receives it, apart from a Check In's chosen place. ([#446](https://github.com/jeffpaul/daymark/pull/446))
- Sharing files to Daymark from your phone's share sheet now needs the same upload permission as adding them in the app, so a Contributor can't add media that way. ([#446](https://github.com/jeffpaul/daymark/pull/446))
- A WebSub hub's verification request now has to present a token Daymark put in the callback address, so no one else can answer a subscription's pending verification. ([#448](https://github.com/jeffpaul/daymark/pull/448))
- Opening Notifications no longer loads images embedded in a federated reply, which told the reply's author when you viewed it. ([#449](https://github.com/jeffpaul/daymark/pull/449))
- Other Authors' posts can no longer carry Daymark's own interface classes into the app to cover it with a fake screen, and the Friends source no longer matches an ordinary user account that sets its website to a friend's address. ([#449](https://github.com/jeffpaul/daymark/pull/449))
- The offline copy of the app's settings no longer includes the Log out link's one-time code. ([#449](https://github.com/jeffpaul/daymark/pull/449))
- Featured Content links from Authors and Contributors now use only the video and audio providers WordPress already trusts, so a remote page can no longer choose the player shown on a published post. Nothing changes on a one-person site. ([#450](https://github.com/jeffpaul/daymark/pull/450))
- Marks you haven't sent yet and bookmarks saved for offline reading now stay with the person who made them on a shared browser, instead of being sent from (or shown to) whoever logs in next. Anything already waiting when you update goes to the first person who opens Daymark afterward. ([#452](https://github.com/jeffpaul/daymark/pull/452))

### Developer

- Continuous integration is faster and cheaper to run: a pull request that changes only documentation now skips the heavy test steps, a new push to a pull request cancels the run still going for the previous commit, and the test jobs use the runner's own MySQL instead of starting a container, which removes about half a minute from each job. ([#453](https://github.com/jeffpaul/daymark/pull/453))

## [0.17.0] - 2026-09-17

### Added

- A new Check In Mark type: tap the launcher's Check In bubble, and Daymark quietly reverse-geocodes your captured location into an editable Place field — no media, no caption required, though you can add your own thoughts too. The Place field also searches as you type, so you can pick a real venue instead of only editing the reverse-geocoded guess — each suggestion also shows its full address alongside the name, so you can tell apart two similarly-named places. The launcher's 5 type bubbles are also spaced further apart now, so a thumb tap is less likely to land on the wrong one. Publishes as a real post leading with the place name (linking out to a map when a location resolved), auto-titled "Checked in at {place}" when there's no caption. Once the Simple Location plugin is active, a Mark's captured coordinates (and a Checkin's own place name) are additionally bridged into its own data at publish time — reverse-geocoding, a "posted from" display, and a map/archive view all become available for free, with no duplicate location code inside Daymark. The Connectors tab (Settings -> Daymark) now recommends Simple Location for this. ([#143](https://github.com/jeffpaul/daymark/issues/143), [#345](https://github.com/jeffpaul/daymark/issues/345))
- Subscribing to a site running the MF2 Feed WordPress plugin now reads its structured JSON feed instead of scraping h-entry HTML markup, when a live check confirms it's actually available — more reliable parsing of the same content.
- A "link"-kind subscription post's Timeline card now shows the same best-effort link preview (image, title, description) the full post view already did — previously only plain excerpt text. ([#386](https://github.com/jeffpaul/daymark/pull/386))
- Liking or commenting on a subscribed post whose own site is WordPress.com-hosted or Jetpack-connected now goes straight to WordPress.com's real Like/Comment API — the same one the official Jetpack app uses — once you've personally linked your own WordPress.com account through Jetpack (Jetpack -> My Connection). No local Mark is published and no browser redirect is needed for those sites; every other subscribed site is unaffected and keeps working exactly as before. The Connectors tab (Settings -> Daymark) now also recommends the full Jetpack plugin for this. ([#392](https://github.com/jeffpaul/daymark/pull/392))
- The Posts list in wp-admin now shows a small icon next to a post's title indicating its post format (Aside, Image, Video, Standard, etc.); WordPress core's own "All formats" dropdown, which already appears on this screen once any post uses a non-Standard format, remains the way to filter by format. Quick Edit also gained its own Format field — core's Quick Edit row has never exposed post format at all, only the classic editor and block editor sidebar could set one.
- A new **"Set featured content"** button in the block editor sidebar, right below "Set featured image" in the same Featured Image panel, for any post type that already shows one (not just Marks): opens the same media modal overlay as "Set featured image," titled "Featured content," with a third "Add by URL" tab alongside "Upload files"/"Media Library" for pasting a YouTube/Vimeo/podcast-episode link with a live preview — audio vs. video is detected automatically rather than asked up front. Once set, a small preview (the audio/video file itself, or a resolved oEmbed preview for a pasted URL) shows in the sidebar with Replace/Remove overlaid on it, revealed on hover/focus — matching how core's own "Set featured image" thumbnail shows its own Replace/Remove, rather than a separate row below the preview — and it's shown in place of your Featured Image everywhere your theme already renders one, with no theme changes needed; a theme that wants it to render somewhere different instead can opt out and use the new `daymark_the_featured_content()`/`daymark_has_featured_content()`/`daymark_get_featured_content()` template tags directly. A pasted provider link (e.g. a private/unlisted video) that oEmbed can't resolve now shows a plain "No preview available" message instead of a broken player, both in the sidebar and on the front end. The modal's own "Media Library" tab also gained a Video/Audio content-type filter, so a library mixing both isn't one long scroll to find the file you actually want. Gallery, quote, and a link-format-specific link field are planned as follow-up phases of the same feature. ([#401](https://github.com/jeffpaul/daymark/issues/401))
- The WordPress Playground preview (both the per-PR preview button and the public "Try Daymark" blueprint) now also seeds a sample Mark that uses a YouTube video as its Featured Content, so a reviewer sees that feature already working without setting it up themselves. Published as a plain text Mark with no picked/generated media of its own — unlike an earlier, now-removed demo-Mark seeding step that used to generate a JPEG and could crash a Playground instance whose GD extension couldn't produce one, this reuses the exact same publisher call the subscription-seeding step above already makes. ([#402](https://github.com/jeffpaul/daymark/pull/402))

### Changed

- Settings -> Daymark's "Choose from available feeds" action no longer reloads the whole page — clicking it now loads that site's discovered feeds directly into its own row, so you stay right where you were instead of the page jumping back to the top of the subscriptions table. ([#378](https://github.com/jeffpaul/daymark/pull/378))
- Made the "plugin overlap" notification's own text clearer about what it's flagging and what to do about it — each message now names specifically what Daymark already renders that the other plugin might duplicate, and always suggests deactivating whichever one you don't need. Also fixes the IndieBlocks message, which previously referred to "the above" even when shown on its own with no other overlap notification alongside it.
- Reblogging now opens a dedicated preview screen — the reblogged post as a real quote, an editable title, and a field for your own thoughts — instead of publishing straight away from a small caption sheet. Nothing is created until you tap Publish. ([#394](https://github.com/jeffpaul/daymark/pull/394))

### Fixed

- Home's Drafts row no longer shows its leading icon misaligned against the Timeline rows and rail beneath it — a Draft has no leading site icon, so its type icon now lands on the same shared rail position every other row's type icon already sits at, instead of flush against the screen edge. ([#403](https://github.com/jeffpaul/daymark/issues/403))
- A Draft's own card no longer shows a "Draft" chip — Home's Drafts row and Me's own Drafts list already group it under a "Drafts" section heading, so the chip only ever repeated what that heading already said. ([#405](https://github.com/jeffpaul/daymark/issues/405))
- A Mark with Featured Content set (audio or video, for now) now shows it on the Timeline card — previously the card showed nothing at all for a Note or Checkin Mark whose only visual content was its Featured Content. ([#409](https://github.com/jeffpaul/daymark/issues/409))
- A YouTube/Vimeo/podcast link pasted into the new Featured Content "Add by URL" tab — or any subscription oEmbed/link preview — inside a WordPress Playground preview would wrongly show "No preview available" for every URL, even a fully public, working one. The SSRF safety check that runs before any of these fetches was mistaking WordPress Playground's own simulated DNS lookups for a real, private/internal address; it now also recognizes Playground's php-wasm runtime directly, rather than relying only on a SAPI name that isn't consistent across every Playground build/version. Real self-hosted sites are unaffected either way. ([#402](https://github.com/jeffpaul/daymark/pull/402))
- A subscribed site's own long name (its plain `<title>` tag can carry a full tagline, not just a short name) no longer overflows and widens a Timeline card — the displayed name is now shortened with an ellipsis, with the full name still available as a hover tooltip. ([#384](https://github.com/jeffpaul/daymark/pull/384))
- The full-screen post view's back arrow/Daymark icon now genuinely top-align against the post title — a follow-up fix layered on top of an earlier attempt (#315) that only top-aligned the back link's own box, not its arrow/icon content. ([#388](https://github.com/jeffpaul/daymark/pull/388))
- Tapping Like on the same subscribed post twice no longer creates two identical Like Marks — a stale like-state on another screen (or a rapid double-tap) is now recognized and reused instead. Also adds defense-in-depth against an independent plugin like Jetpack Social auto-sharing a Like Mark externally, on top of Daymark's own "Like Marks never syndicate" guarantee. ([#390](https://github.com/jeffpaul/daymark/pull/390))
- The composer's own header (New Mark / Edit Draft) still showed a plain "Back" text link instead of the arrow-plus-Daymark-icon chrome every other screen with a back destination already uses — now matches Notifications and the full-screen post view.
- Opening the "+ New Mark" launcher now dims the header along with the rest of the Timeline, instead of leaving it the one bright, still-tappable thing on an otherwise darkened screen.

### Developer

- Fixed the release workflow's tag/version guard, which was comparing the plugin header's `Version:` and readme.txt's `Stable tag:` fields against the pushed tag using a whitespace-sensitive match — both fields are column-aligned with padding, so the extracted value silently carried that padding and never matched, failing the 0.16.0 tag push before it built or published anything. The guard now strips all whitespace from every value before comparing.

## [0.16.0] - 2026-09-12

### Added

- Subscribing to a new site now shows every feed Daymark found for it up front, with the one most likely to capture the full post and its metadata (WordPress REST API, then Friends, then RSS/Atom, then microformats2) checked for you by default — pick any others you'd also like to follow before confirming. ([#334](https://github.com/jeffpaul/daymark/issues/334))
- Subscribing to (or "Choose from available feeds" on) a multilingual site — Polylang, WPML, MultilingualPress, and similar — now shows a separate feed candidate for each language it advertises, labeled by language, so you can follow the one you actually read instead of an unfiltered, every-language feed. ([#336](https://github.com/jeffpaul/daymark/issues/336))
- A "link"-kind subscription post's own detected link now shows a clickable preview — title, excerpt, and featured/Open Graph image — when the linked page has Open Graph or Twitter Card tags, closing the gap the existing oEmbed-only preview left for an ordinary article link. ([#349](https://github.com/jeffpaul/daymark/issues/349))
- Notifications now flags when Post Kinds, the Microformats 2 plugin, Syndication Links, or IndieBlocks is active alongside Daymark — each duplicates something Daymark already renders natively on your Marks (Like/Repost/Comment markup, h-entry/h-card output, or syndication links). Daymark never suppresses the other plugin's own behavior; the notice just lets you know, with a link to Plugins, and stays until you dismiss it. ([#346](https://github.com/jeffpaul/daymark/issues/346))

### Changed

- Settings -> Daymark's "Check for other feeds" action is now "Choose from available feeds", and lets you check as many of the discovered feeds as you like — each one you check becomes its own new subscription, so you can follow more than one feed from the same site instead of only switching between them. ([#334](https://github.com/jeffpaul/daymark/issues/334))
- The picker's default-checked candidate now prefers a feed matching your site's own Settings -> General -> Site Language, falling back to English and then today's richness ranking — rather than always defaulting to the richest source regardless of language. ([#336](https://github.com/jeffpaul/daymark/issues/336))
- On a Timeline card and the full-screen post view, the Like/Comment/Reblog/Bookmark/... interaction row now sits below the site name and date instead of above it. ([#338](https://github.com/jeffpaul/daymark/issues/338))
- Settings -> Daymark's "Choose from available feeds" picker no longer locks an already-subscribed candidate's checkbox — unchecking one (your current feed, or another feed you also follow from the same site) and submitting now unsubscribes it, immediately removing its previously-loaded posts, while any newly-checked candidate is subscribed to as before. This is what lets you actually switch a site's feed in one submit — e.g. swapping an unscoped WordPress REST API feed that mixed every language together for a correctly language-scoped RSS/Atom feed — instead of only ever adding feeds. The button is renamed "Update feeds". ([#363](https://github.com/jeffpaul/daymark/issues/363))
- Subscribing to a brand-new site now shows its discovered feeds inline, directly below the Subscribe button, instead of after a full page reload — the button's loading label reads "Loading feed details…" while discovery runs. The picker is now a single-select list (pick exactly one feed to follow) with an editable site name (a pencil icon next to the discovered title, matching the existing per-subscription name editor) and a "Save Subscription" button that saves the feed and the (optionally edited) name together. ([#368](https://github.com/jeffpaul/daymark/issues/368))
- README.md and readme.txt now lead with plain-language reasons to publish with Daymark instead of a technical feature list, aimed at a non-technical site owner deciding whether to install it. README.md's developer/extender detail (architecture, hooks, connectors, contributing) moved below a clear divider instead of being interleaved with the pitch. ([#370](https://github.com/jeffpaul/daymark/pull/370))
- readme.txt's generated Changelog section now only lists the 5 most recent releases, ending with a link to the full history on GitHub, instead of growing to list every release forever. ([#370](https://github.com/jeffpaul/daymark/pull/370))

### Developer

- Extracted CLAUDE.md's ~31 narrow UI/UX visual-polish decision rows into a new docs/ui-polish-history.md (grouped by theme) and consolidated its 4 subscription content-type/post_format-mapping rows into docs/subscription-type-mapping.md, replacing each with a one-line pointer — CLAUDE.md is auto-loaded as project memory for every session on this repo, so trimming it to load-bearing architectural decisions is a direct cost saving with no loss of the underlying reasoning. ([#370](https://github.com/jeffpaul/daymark/pull/370))
- CONTRIBUTING.md gained guidance aimed at a wider contributor base ahead of a wordpress.org launch: forking instructions for contributors without push access, a pointer to SECURITY.md for vulnerability reports, guidance on claiming an issue before starting significant work, and a note that a first-time contributor's CI runs need maintainer approval before they start. ([#370](https://github.com/jeffpaul/daymark/pull/370))

### Fixed

- The public "Try Daymark right now in your browser" Playground preview now uses the same install-and-subscriptions-only blueprint as the PR preview button, dropping the extra demo-Mark seeding step that could still crash inside WordPress Playground. ([#381](https://github.com/jeffpaul/daymark/issues/381))
- The "Try Daymark right now in your browser" Playground preview no longer crashes with a critical-error screen while seeding its demo Marks — the demo-image generation helper now guards against a Playground environment whose GD extension can't produce a JPEG, and each demo Mark's publish is now isolated so one failing to seed can't take the rest of the preview down with it. ([#372](https://github.com/jeffpaul/daymark/issues/372))
- The Comment icon in the interaction row no longer shows a visible break in its speech-bubble outline — its icon data was a mangled copy of the intended glyph. ([#340](https://github.com/jeffpaul/daymark/issues/340))
- The Connectors settings tab now correctly recognizes ATmosphere as active even when it's installed under a different folder than its historical `wordpress-atmosphere` name (e.g. a republished build) — it now falls back to detecting the plugin's own defining class/constant, the same way Daymark's publish-side ATmosphere detection already does, instead of relying on a single folder-name check. ([#342](https://github.com/jeffpaul/daymark/issues/342))
- The ⋯ overflow menu (Open original/Share/Routing/Refresh content/Unsubscribe) now opens as a small floating overlay anchored off the ⋯ icon, the same simple-dropdown treatment the old Draft ⋯ menu used, instead of growing the card's own frame open and pushing the rest of the post down the screen. ([#347](https://github.com/jeffpaul/daymark/issues/347))
- Tightened the gap between the header and the top of the Timeline, removed the Notifications icon's bordered-box outline (the footer nav icons never had one), and resized the header's Daymark icon and the Notifications icon to match the footer nav icons' own size. ([#347](https://github.com/jeffpaul/daymark/issues/347))
- Tapping Comment on a subscribed post now checks first whether Daymark can actually deliver a comment there at all — when it can't (most sites, since Webmention is the only delivery path Daymark can guarantee), it skips its own composer entirely and sends you straight to the original post's own comment form, instead of letting you type a comment only to discover afterward that it couldn't be delivered and you'd need to retype it there yourself. When the pre-check does look deliverable but the actual send still fails, the previous raw rejection text ("Sorry, you must be logged in to comment") is now a clear explanation instead — plus the same link straight to the post's own comment form. Settings -> Daymark's Connectors tab now also explains this benefit directly in the Webmention entry's own description: having it active lets other Daymark users comment on your posts from within their own Daymark app instead of being redirected to your site. ([#351](https://github.com/jeffpaul/daymark/issues/351))
- The Reblog/Comment caption sheet's text cursor no longer renders in the wrong place — floating below the visible textarea, overlapping the sheet's own buttons and the page underneath — when the on-screen keyboard is open on iOS Safari. The sheet now tracks the keyboard using the Visual Viewport API instead of a plain CSS viewport unit, which iOS never shrinks to account for the keyboard. ([#353](https://github.com/jeffpaul/daymark/issues/353))
- Reblogging a subscribed post now publishes a Mark titled "Reblog: {origin title}" whose content is a real link to the origin post (its own title as the link text) — previously the Mark's title and content were both just the caption text ("Reposted \"...\"" or whatever you typed), with no link to what you'd actually reblogged anywhere in it. Typing a comment in the Reblog sheet now adds it as its own paragraph below that link, instead of replacing a caption that never linked anywhere. ([#355](https://github.com/jeffpaul/daymark/issues/355))
- Every Mark's permalink page no longer visibly shows Daymark's own machine-readable metadata (its permalink repeated as text, publish date, a reply/repost/like target as a bare out-of-context URL, and your avatar/name) below the actual content — that block is now visually hidden, since it duplicated information the theme's own template already shows a human reader. It's unaffected for the IndieWeb tooling (Webmention, ActivityPub, Bridgy, feed readers) it's actually for, since that reads the page's raw HTML regardless of what's visually hidden. ([#355](https://github.com/jeffpaul/daymark/issues/355))
- The first-time explainer overlay for Comment and Reblog now appears before you start typing, not after you've already sent a comment or published a reblog — dismissing it takes you straight into the compose step it was meant to introduce. Like, Bookmark, "Open original", and Share are unchanged; their overlay still appears right after the (instant) tap, since there's no compose step for it to sit ahead of. ([#357](https://github.com/jeffpaul/daymark/issues/357))
- A subscription post whose own excerpt field was left as a leftover placeholder value (e.g. just the word "Excerpt", never replaced before publishing) no longer shows that literal placeholder text on its Timeline card — it now falls back to real content, the same way an entirely empty excerpt already did. A genuinely short manual excerpt is unaffected. ([#359](https://github.com/jeffpaul/daymark/issues/359))
- Tapping Like on a subscription post no longer creates a post that can show up on your own site's home page, archives, search, RSS/Atom feed, REST API, or XML sitemap — it stays visible only at its own direct permalink, which is what lets your Webmention plugin still verify and deliver the outbound Like to the original post. It also never syndicates to a real destination, whatever your remembered Note-type preference is. Reblog is unaffected — it's still real, visible, publishable content, exactly as before. ([#361](https://github.com/jeffpaul/daymark/issues/361))
- Subscribing to a site inside WordPress Playground previews no longer fails with "Please enter a valid site URL." for every URL, including well-known real sites — Playground's own sandboxed PHP runtime doesn't genuinely support DNS lookups, which was making Daymark's own SSRF safety check wrongly treat every site as unsafe. ([#365](https://github.com/jeffpaul/daymark/issues/365))

## [0.15.0] - 2026-09-10

### Added

- Settings -> Daymark's subscriptions table now has a "Check for other feeds" action per row — useful when Daymark picked the wrong source for a site (e.g. a WordPress REST API that mixes every language together on a multilingual site). It lists every feed/source discovered for that site and lets you switch to a different one without unsubscribing and resubscribing. ([#307](https://github.com/jeffpaul/daymark/issues/307))
- The first time you tap Like, Comment, Reblog, Bookmark, "Open original", or Share, a short overlay explains what that icon does — shown once per icon, right after the tap, never again after that. ([#321](https://github.com/jeffpaul/daymark/issues/321))

### Changed

- Subscription posts get a new Comment action, replacing the old "Reply" button that opened the full composer — tap it, type your comment, and it's delivered straight to the original post: via Webmention when both your site and the source support it (behind the scenes this still publishes a small Mark on your own site so your Webmention plugin can deliver it, same as before), or posted directly to the source site otherwise. Reblog now asks for an optional comment of your own before publishing, instead of always using a generic "Reposted ..." caption. ([#317](https://github.com/jeffpaul/daymark/issues/317))
- The full-screen post view's standalone "Refresh content" text link is now an icon at the end of the interaction row (after Share), instead of its own row below the post — a shorter, less tall screen with one consistent set of icons for everything you can do with a post. ([#319](https://github.com/jeffpaul/daymark/issues/319))
- The Timeline interaction row's "Open original", Share, Routing (on your own Marks), and "Refresh content" (on the full post view) actions now live behind a new ⋯ overflow menu, keeping Like, Comment, Reblog, and Bookmark as the primary row's exposed icons. A subscription post's overflow menu also gains a new Unsubscribe action — unsubscribe from a site directly from its card or full post view, with a confirmation step first, instead of needing a trip to Settings -> Daymark. ([#326](https://github.com/jeffpaul/daymark/issues/326))

### Fixed

- Timeline cards whose kind shows a small thumbnail beside the title (an article with a featured image, an audio/podcast post, a subscription post falling back to its site icon) had their interaction icons and site-name/date row indented under that thumbnail, reading as shifted right compared to a thumbnail-less card (note, link). Both rows now line up flush with the card's own left edge on every kind. ([#309](https://github.com/jeffpaul/daymark/issues/309))
- Subscribing to an ordinary, valid site could fail with "Please enter a valid site URL." inside WordPress Playground, including the sites this plugin's own Playground previews try to preset automatically. Root cause: a DNS-resolution function returning something other than a real IP address or a clean failure was wrongly trusted as a "resolved" (and then judged unsafe) address. ([#311](https://github.com/jeffpaul/daymark/issues/311))
- A subscribed WordPress or Friends post with a confirmed Image/Video/Audio/Gallery post format but no explicit featured image (common for themes that show a post's own first inline image instead) showed the subscription's site icon blown up in the card's media banner instead of that image. ([#313](https://github.com/jeffpaul/daymark/issues/313))
- The full-screen post view's back arrow and Daymark icon were vertically centered against the post title's full height, so a long title that wrapped to two or three lines left them floating in the middle of the block instead of level with its first line. ([#315](https://github.com/jeffpaul/daymark/issues/315))
- A plain, no-image subscription post could show a small thumbnail duplicating its own site icon — an author-bio box's avatar photo, embedded in the post's own content by the theme, was being picked up as the card's featured image. Avatar images are no longer treated as post content. ([#324](https://github.com/jeffpaul/daymark/issues/324))
- A Mark's own like/comment/repost counts on its Timeline card no longer show Daymark's orange "active" accent color just because the count is 1 or more — that color is reserved for your own action (a genuine Like/Repost/Comment/Bookmark toggle); these three are always other people's engagement with your Mark, so they now stay a plain, muted count regardless of how high it is. ([#328](https://github.com/jeffpaul/daymark/issues/328))
- A Timeline card's trailing whitespace below its own site-name/date row — before the next card begins — is now identical across every Mark type and post format. Media-dominant cards (image, gallery, video, mixed media) previously had roughly double the trailing space of every other kind (audio, note, article, link, standard), a real inconsistency visible scrolling down a mixed Timeline. ([#330](https://github.com/jeffpaul/daymark/issues/330))

## [0.14.0] - 2026-09-09

### Added

- Settings -> Daymark now has a Privacy section with a checkbox each for location, weather, and camera-metadata capture, plus whether a Mark's location is published publicly — previously these were only reachable by adding a filter in code. A filter still overrides its matching checkbox, so nothing already using one changes behavior. ([#289](https://github.com/jeffpaul/daymark/issues/289))
- Settings -> Daymark's Subscriptions section now has a "Check for new posts" dropdown (Hourly / Every 6 hours / Every 12 hours / Daily, the previous default) controlling how often Daymark checks your subscriptions for new content — previously only changeable via a filter in code. A filter still overrides it. ([#291](https://github.com/jeffpaul/daymark/issues/291))
- Settings -> Daymark's subscriptions table now has a search box that filters the list by site name, site URL, or feed URL — useful once you have more than a handful of subscriptions. ([#281](https://github.com/jeffpaul/daymark/issues/281))
- Settings -> Daymark has a new Connectors tab recommending IndieWeb plugins that pair well with Daymark — Webmention, ActivityPub, and ATmosphere — each with a plain-language description of what it adds, a link to its WordPress.org page, and an inline Install/Activate button reflecting whether it's already installed or active. None of these is required. ([#86](https://github.com/jeffpaul/daymark/issues/86))
- The Connectors tab also lists [Bridgy Fed](https://fed.brid.gy/), a free hosted bridge (not a plugin) that gives your site a fediverse and Bluesky presence through the Webmention support above, with no ActivityPub or AT Protocol plugin needed — an alternative to the ActivityPub plugin above, not an addition to it, since it bridges you in under an auto-generated handle rather than your own domain's native identity. ([#91](https://github.com/jeffpaul/daymark/issues/91))

### Changed

- **Breaking (for anything targeting the old URL directly): Settings -> Daymark's page slug got shorter and the page was reorganized into tabs.** It's now at `/wp-admin/options-general.php?page=daymark` (was `options-general.php?page=daymark-subscriptions`), split into Subscriptions, Connectors, Import/Export, and Privacy tabs instead of one long page. A plain visit to the old URL redirects automatically, so a browser bookmark still works — but the page's hook suffix changed too, from `settings_page_daymark-subscriptions` to `settings_page_daymark`, along with the matching `settings_page_daymark-subscriptions` admin body class WordPress adds automatically. Anything keyed to either of those directly (a custom `admin_enqueue_scripts`/`admin_head` hook, hand-written CSS/JS targeting the old body class) needs updating to the new slug — the redirect only covers a plain page load. ([#86](https://github.com/jeffpaul/daymark/issues/86))

- Settings -> Daymark's subscriptions table now defaults to A-to-Z order by site name (falling back to the site URL only when there's no name) instead of raw subscribe order — the Site, Status, and Last fetched column headers remain independently sortable as before. ([#303](https://github.com/jeffpaul/daymark/issues/303))
- A subscription post's Timeline card no longer shows its author's name directly under the title — for most single-author sites that read the same as, or very close to, the site name already shown on the card's bottom row, so it was dropped as redundant. ([#285](https://github.com/jeffpaul/daymark/issues/285))
- Search's Source filter dropdown now lists subscribed sites alphabetically by name, with "All" and "My Marks" pinned first — previously they appeared in subscribe order. ([#283](https://github.com/jeffpaul/daymark/issues/283))
- A "link"-format Timeline card no longer stands out with its own orange-tinted background — it now reads like a plain Note/Article card, matching the rest of the Timeline. Its full-screen post view also shows a best-effort oEmbed preview of the post's own detected outbound link (e.g. an embedded Mastodon post, a video player) when one is available. ([#279](https://github.com/jeffpaul/daymark/issues/279))
- A microformats2-subscribed site's reply or RSVP posts now render as Notes on the Timeline instead of plain, undifferentiated articles — matching how status/chat-format posts already do. Reposts, likes, and bookmarks are unchanged for now. ([#292](https://github.com/jeffpaul/daymark/issues/292))

### Fixed

- A bookmark on a Mark or subscription post no longer outlives it — unsubscribing from a site, deleting a Mark, or WordPress's own trash-retention eventually purging either one now also clears any bookmark pointing at it, instead of leaving a permanently orphaned entry behind. ([#301](https://github.com/jeffpaul/daymark/issues/301))
- The full-screen post view lost the site title, date, and interaction icons (Like through Share) a Timeline card already shows once opened — they're now kept visible below the post's own content. ([#287](https://github.com/jeffpaul/daymark/issues/287))
- Explore/Search/Me's header Daymark icon and title still sat farther right than Home's own icon and wordmark, even after a prior pass matched their icon-to-title gap — the tap target's own leading overhang (44px box, 26px icon) was shifting the icon itself, not just the gap. ([#276](https://github.com/jeffpaul/daymark/issues/276))

## [0.13.0] - 2026-09-08

### Added

- Gallery Marks can now be manually reordered in the composer — up/down buttons next to each image (both newly picked files and media already attached to a resumed draft) let you set the order the published gallery renders in. ([#250](https://github.com/jeffpaul/daymark/issues/250))
- A published Mark's Timeline card now has a routing icon showing exactly where it was sent — your own site plus every syndication target attempted, each with its own status (published/mocked, failed, or unsupported) and a link out where one exists. ([#255](https://github.com/jeffpaul/daymark/issues/255))
- Notifications now groups a Mark's replies into one conversation card instead of scattering them as separate flat cards, and adds a source filter (once you have more than one) so you can narrow the list to just one reply origin. The per-Mark routing popover also now shows when a real syndicated target's replies were last checked. ([#258](https://github.com/jeffpaul/daymark/issues/258))
- The composer's picker now accepts a dragged-and-dropped file on desktop, attaching it the same way picking it via the file input would. ([#260](https://github.com/jeffpaul/daymark/issues/260))
- A Draft's ⋯ menu now has a "Publish" action, alongside Edit and Delete, that skips straight to the Publish screen for a draft that's already ready — no need to reopen the full composer first. ([#265](https://github.com/jeffpaul/daymark/issues/265))
- A Mark's own card now shows your site's name on the same row as its timestamp, left-aligned — matching how a subscription post's card already shows its source site there. ([#267](https://github.com/jeffpaul/daymark/issues/267))
- A subscription post's own full-screen view now has a "Refresh content" action that forces a fresh live re-fetch, instead of the cached content being stuck at whatever it looked like the first time it was fetched. ([#267](https://github.com/jeffpaul/daymark/issues/267))
- A subscribed feed post whose content hasn't been fetched yet now rehydrates automatically as its Timeline card scrolls near the viewport, instead of waiting for you to tap it — the same background fetch a click-through already used, just triggered earlier so opening it moments later is instant. ([#93](https://github.com/jeffpaul/daymark/issues/93))
- `/daymark` now loads and the composer works even on a cold, zero-connectivity load — open it once online, then a later relaunch with no signal at all (a subway, a flight, a dead zone) still gets you a working composer that queues locally, instead of a browser error page. ([#126](https://github.com/jeffpaul/daymark/issues/126))

### Changed

- Tapping a Timeline card (a Mark, an ordinary post, or a subscription post) now opens its full content on a dedicated full-screen post view instead of expanding it in place below the card — the same full-screen pattern Notifications already uses, with a back arrow next to the Daymark icon in the upper-left. Notifications' own back link now shares that same treatment (previously its own separate markup). ([#270](https://github.com/jeffpaul/daymark/issues/270))

### Fixed

- A syndication target that couldn't represent a Mark's type (e.g. selecting YouTube for a note) was silently dropped instead of being recorded as failed — `_daymark_syndication_status` could never actually show `failed` in practice. Every attempted target is now recorded with its own outcome, whether it succeeded or not. ([#255](https://github.com/jeffpaul/daymark/issues/255))
- A syndication target whose connector plugin had been deactivated or uninstalled after it was selected was also silently dropped instead of recorded — the routing popover now shows it as "Not available" instead of it just vanishing. ([#263](https://github.com/jeffpaul/daymark/issues/263))
- A resumed draft with existing media but no caption could get silently bounced back to the composer instead of reaching the Publish screen — the readiness check only ever looked at newly picked files, never a draft's own already-attached media. ([#265](https://github.com/jeffpaul/daymark/issues/265))
- The Like/Repost toggle's own auto-published Mark (used to carry an outbound `u-like-of`/`u-repost-of` link) no longer shows up as its own card on the Timeline — it was never meant to be read as content. ([#267](https://github.com/jeffpaul/daymark/issues/267))
- A long Timeline card title no longer gets cut off with an ellipsis — it now wraps onto as many lines as it needs, matching how the excerpt already displays in full. ([#267](https://github.com/jeffpaul/daymark/issues/267))
- The Like-through-Share stat-row icons are now evenly spaced again — a read-only stat (a plain count, or the "Replied" indicator) previously had no minimum width of its own, throwing off the row's rhythm next to the interactive icons that did. ([#267](https://github.com/jeffpaul/daymark/issues/267))
- The Timeline's vertical rail line no longer visibly breaks at a relative-date group header ("Today", "Last Week", ...), and now connects cleanly to the sunrise/sunset flourishes that bookend it. ([#267](https://github.com/jeffpaul/daymark/issues/267))
- Explore/Search/Me's header icon and title no longer sit farther apart than Home's own icon and "Daymark" wordmark do. ([#267](https://github.com/jeffpaul/daymark/issues/267))
- Broadened the "Skip to content"/post-navigation stripping in a subscription post's expanded content to catch a few more common theme/framework conventions (additional skip-link targets, a wider set of wrapper elements for the previous/next post links). ([#267](https://github.com/jeffpaul/daymark/issues/267))
- A Jetpack Tiled Gallery's images could overlap each other and surrounding text in a subscription post's expanded content, since the layout CSS that positions them never loads here — they now fall back to a plain stacked layout instead. ([#267](https://github.com/jeffpaul/daymark/issues/267))

### Developer

- Every user-facing PHP string now uses a WordPress translation function under the `daymark` text domain, and the app shell's script registers `wp-i18n` + `wp_set_script_translations()` — laying the groundwork for wordpress.org's own GlotPress translation system once the plugin ships there. No bundled translation files, no behavior change for an English-language site. ([#252](https://github.com/jeffpaul/daymark/issues/252))
- Every user-facing string in the app shell's own JavaScript (`assets/app.js`) now uses `wp.i18n.__()`/`_n()`/`sprintf()` under the `daymark` text domain, completing the JS half of i18n readiness started in #252 — no wording or behavior change for an English-language site. ([#253](https://github.com/jeffpaul/daymark/issues/253))
- The hooks reference site (<https://jeffpaul.github.io/daymark/>) now shows Daymark's own icon as its browser tab favicon instead of the Docusaurus generator's default.
- The hooks reference site now includes a "Writing a Connector" guide — a complete, minimal `Daymark_Syndication_Connector` example (the interface, the `publish()` payload/result shapes, and the relevant hooks) for anyone building a real syndication destination. ([#263](https://github.com/jeffpaul/daymark/issues/263))

## [0.12.0] - 2026-09-07

### Added

- A subscribed post's Timeline card now has a "Replied" indicator plus real Like and Repost toggles — Like/Repost publish a small Mark of your own, letting an already-installed federation plugin (ActivityPub/Webmention/ATmosphere) send the actual outbound like/reblog, the same way the existing Reply action already works. Full engagement counts from the origin site aren't obtainable in general, so this shows your own engagement instead. ([#232](https://github.com/jeffpaul/daymark/issues/232))

### Changed

- An expanded Timeline card now gives the borrowed post content its own light gray background, distinct from the card's own white chrome — so a subscription post's "Reply" action reads clearly as Daymark's own UI rather than part of the quoted page. ([#222](https://github.com/jeffpaul/daymark/pull/222))
- A Timeline card's excerpt no longer gets clamped to a fixed 1-2 lines — it now shows in full whenever the server provides one (up to ~40 words for a subscription post), instead of cutting off real content at an arbitrary card-height cap. ([#225](https://github.com/jeffpaul/daymark/pull/225))
- The Settings -> Daymark subscriptions table's "Edit name" text link is now a pencil icon next to the site name — clicking it makes the name editable inline, saving on Enter, Tab, or clicking away instead of a separate Save button. ([#242](https://github.com/jeffpaul/daymark/issues/242))
- The Settings -> Daymark subscriptions table's Refresh action is now a circular-arrows icon next to "Last fetched" instead of a labeled button in the Actions column — clicking it spins the icon while the refresh is in flight. ([#245](https://github.com/jeffpaul/daymark/issues/245))

### Fixed

- Reduced the empty vertical space between the header and the first Timeline item — the pull-to-refresh indicator's collapsed box and the empty refresh-status message were each still costing a full flex gap even though neither had any visible content. ([#215](https://github.com/jeffpaul/daymark/pull/215))
- A subscription post's expanded content could show a Jetpack "Share this:" block, a Jetpack "Related" posts block, floated images overlapping surrounding text, a "Skip to content" link the existing stripping didn't catch, a theme's own publish-date/category markup nested alongside the real post body, and a "Previous:"/"Next:" post-navigation link — none of that is part of the post content from an RSS-feed point of view. ([#218](https://github.com/jeffpaul/daymark/pull/218))
- A Timeline card for a post with no featured image and no cached site icon no longer shows a manufactured placeholder icon — the title/excerpt/date now use the card's full width instead. ([#220](https://github.com/jeffpaul/daymark/pull/220))
- The Timeline could show a raw WordPress error ("Could not load your timeline. Cookie check failed") when the app-shell page's nonce went stale — most commonly a home-screen-installed PWA session resumed after a long background suspension. It now shows "Your session has expired" with a Reload button. ([#223](https://github.com/jeffpaul/daymark/pull/223))
- A subscription post whose only image was lazy-loaded (a placeholder `src` with the real URL in `data-src`/`data-lazy-src`/`srcset`) previously showed no Timeline card thumbnail at all — the content sniffer now falls back through those common lazy-load attributes when `src` itself is empty or a placeholder. ([#227](https://github.com/jeffpaul/daymark/pull/227))
- The Home/Explore/Search/Me header now always shows Daymark's own icon instead of the site's configured Site Icon, tightens Explore/Search/Me's header title spacing to match Home's, and replaces the Notifications page's "Back" text with the Daymark icon (keeping the arrow). ([#230](https://github.com/jeffpaul/daymark/issues/230))
- Search's "Showing your bookmarks." banner text now matches the size of its "Show everything" link — they previously rendered at two different sizes. ([#229](https://github.com/jeffpaul/daymark/pull/229))
- The Share icon's clipboard-copy fallback (used on any browser without a native share sheet, e.g. Firefox) now shows a visible on-screen "Link copied" confirmation instead of only a subtle color change — it previously looked like nothing had happened. ([#234](https://github.com/jeffpaul/daymark/issues/234))
- A Timeline card's date, once shown as an actual date rather than a relative "Xd ago" reading, now formats it using the site's own Settings -> General -> Date Format instead of the browser's locale default (previously always MM/DD/YYYY-style). ([#238](https://github.com/jeffpaul/daymark/issues/238))
- A bookmarked post's images now render correctly when viewed offline — its cached content markup displayed fine with no connectivity, but its `<img>` tags still pointed at the live origin site, so images showed as broken links. Images are now cached alongside the content and swapped in from that local copy when offline. ([#236](https://github.com/jeffpaul/daymark/issues/236))
- The Settings -> Daymark subscriptions table's site icon now renders inline, just to the left of the site title, instead of in its own dedicated column. ([#240](https://github.com/jeffpaul/daymark/issues/240))
- On a screen with very little content (e.g. a near-empty Timeline), the bottom nav and the floating "+New" launcher no longer float mid-page instead of pinned to the bottom — the screen itself now always claims the full available height it's meant to. ([#244](https://github.com/jeffpaul/daymark/issues/244))
- A subscription post's Timeline stat row (Like, Comment, Repost, Bookmark, "open original", Share) now spaces every icon evenly instead of splitting into two unevenly-spaced clusters. ([#247](https://github.com/jeffpaul/daymark/issues/247))

## [0.11.0] - 2026-09-05

### Added

- The Settings -> Daymark subscriptions table now shows each site's cached icon in its own column, between Site and Status. ([#171](https://github.com/jeffpaul/daymark/pull/171))
- The Settings -> Daymark subscriptions table's Site, Status, and Last fetched column headers are now clickable to sort the table ascending or descending. ([#179](https://github.com/jeffpaul/daymark/pull/179))
- A subscription's Site name can now be edited directly in Settings -> Daymark, for when the auto-derived name (especially a Friends-plugin-sourced one) isn't obviously who or what it is. ([#179](https://github.com/jeffpaul/daymark/pull/179))
- A Timeline card's site icon now shows the site's name and URL as a native tooltip on hover. ([#179](https://github.com/jeffpaul/daymark/pull/179))
- A subscription that's failing to fetch new posts now shows a "Recent fetch issue" message in Settings -> Daymark well before it's flagged fully dead, and a dismissible wp-admin notice links back to the table when at least one subscription has a problem. ([#182](https://github.com/jeffpaul/daymark/issues/182))
- The Timeline's own vertical rail now gets a small "sunrise" flourish where it begins and a "sunset" flourish where it currently ends, in the app's own sunset-gradient palette. ([#192](https://github.com/jeffpaul/daymark/pull/192))
- A Timeline card (Mark or subscribed post) can now be bookmarked directly from its stat row for offline viewing — a new "Bookmarks" section on Explore shows just what you've saved, and its full content is cached for offline viewing automatically, including on a new device the moment you open Daymark. ([#194](https://github.com/jeffpaul/daymark/pull/194))
- A Timeline card's stat row now has a Share icon — it opens your device's native share menu when available, or copies the post's link to your clipboard otherwise. ([#197](https://github.com/jeffpaul/daymark/pull/197))
- The Timeline now groups cards under relative-period headers — Today, This Week, Last Week, This Month, Last Month, This Year, or a bare year for anything older — so a long scroll back through older content reads by chronological chunk instead of a wall of individual per-card timestamps. ([#199](https://github.com/jeffpaul/daymark/pull/199))

### Changed

- A Timeline card's date now sits on its own row, right-aligned at the bottom of the card, instead of sharing the meta line with the chip/author/reading-time text above it — a quieter, corner-anchored placement that reads more like a timestamp and less like one more label in a list. ([#173](https://github.com/jeffpaul/daymark/pull/173))
- Clicking "Refresh" on a subscription in Settings -> Daymark now updates that row's Status and Last fetched values in place instead of reloading the whole page. ([#177](https://github.com/jeffpaul/daymark/pull/177))
- A subscription post's Timeline card no longer shows a "Subscribed" chip — its site icon already makes clear it isn't one of your own Marks, so the chip was just taking up space. ([#179](https://github.com/jeffpaul/daymark/pull/179))
- A Timeline card's comment/like/repost stat row is now ordered like, comment, reblog (was comment, like, repost). ([#186](https://github.com/jeffpaul/daymark/pull/186))
- The header now shows the Daymark icon in the upper left on every screen (Home, Explore, Search, Me) instead of just the Timeline icon on Home — tapping it from Explore, Search, or Me takes you back to the Timeline. Explore, Search, and Me also now show the Notifications icon in the upper right, so it's been removed as a separate link on the Me page. ([#188](https://github.com/jeffpaul/daymark/pull/188))
- A subscription having trouble fetching new posts (or fully dead) now shows up right in your Notifications, with a link back to Settings -> Daymark — no more separate wp-admin notice to check. ([#190](https://github.com/jeffpaul/daymark/pull/190))
- The Daymark icon in the header is a bit bigger now (closer to the size of the bottom nav's own icons), and on Explore/Search/Me it no longer sits inside a bordered square button. ([#192](https://github.com/jeffpaul/daymark/pull/192))
- Expanding a Timeline card's content now grows the card's own bordered frame instead of inserting content below it that could look like it overlapped other Timeline elements. The "View full post"/"View original" link is now a permanent icon in the stat row (between Bookmark and Share) instead of only appearing once a card is expanded, and every icon in the row now shows a hover tooltip. ([#198](https://github.com/jeffpaul/daymark/pull/198))

### Fixed

- Importing an OPML file could leave every newly subscribed site showing zero posts on the Timeline until the next scheduled poll (up to a day away by default) — subscribing to a single site by URL already fetches its content right away, but import never did. A successful import now triggers an immediate background poll. ([#175](https://github.com/jeffpaul/daymark/pull/175))
- Subscribing to a second feed on an already-subscribed WordPress site (e.g. a friend publishing both a Posts archive and a separate Notes archive on one install) previously failed as a duplicate, since the site's REST API always resolves to the same site-wide feed regardless of which page you subscribed from. You can now paste a specific feed URL directly to subscribe to exactly that feed, and subscribing to a second page on the same site now falls back to that page's own RSS/Atom feed instead of failing. ([#184](https://github.com/jeffpaul/daymark/pull/184))
- A subscribed post's expanded content could show a stray "Skip to content" accessibility link from the source site's own theme, when that site had no `<article>` element for Daymark to narrow down to. ([#198](https://github.com/jeffpaul/daymark/pull/198))

## [0.10.0] - 2026-09-04

### Added

- wp-admin now offers two quick ways into Daymark: an "Open Daymark" link next to "Visit Site" under the site name in the admin bar, and a "Daymark" item in the "+New" menu that jumps straight into the composer pre-set to an Image Mark. ([#158](https://github.com/jeffpaul/daymark/pull/158))
- Subscriptions can now be exported to and imported from a standard OPML file — Settings -> Daymark gets Export/Import controls (`GET`/`POST /daymark/v1/subscriptions/export`/`import` back them). Import reports a per-entry result (subscribed, already subscribed, or failed) rather than failing the whole file on one bad entry, and a dead-flagged subscription is included in the export since it's still a follow worth backing up. ([#80](https://github.com/jeffpaul/daymark/issues/80))
- A subscription's cached site icon can now be refreshed on demand from Settings -> Daymark's "Refresh icon" action, instead of only ever being resolved once at subscribe time — useful when a site rebrands its favicon, or for a subscription imported via OPML from another reader with no cached icon at all. ([#94](https://github.com/jeffpaul/daymark/issues/94))
- A Mark now quietly picks up capture date/time, optional location, weather, camera EXIF metadata, an estimated reading time, and AI-suggested tags — none of it requires filling anything in, and none of it can block or delay publishing. Location, weather, and camera metadata capture can each be disabled with a filter (`daymark_capture_location`/`daymark_capture_weather`/`daymark_capture_camera_metadata`) — see the readme.txt/README.md FAQ for what's captured and why, ahead of planned future Timeline display work. ([#157](https://github.com/jeffpaul/daymark/pull/157))
- A subscribed feed that advertises WebSub (PubSubHubbub) support now delivers its updates by push instead of waiting for the next scheduled poll, so new posts from a supporting site can show up on your Timeline within moments of being published. Purely additive: the existing polling schedule keeps running unchanged for every subscription regardless of WebSub support, so nothing changes for a feed that doesn't advertise a hub. ([#161](https://github.com/jeffpaul/daymark/pull/161))
- Expanding a subscribed post's Timeline card now offers a "Reply" action that opens the composer seeded to that post. Publishing sends a normal Mark whose permalink carries a `u-in-reply-to` link to the source — install the [Webmention plugin](https://wordpress.org/plugins/webmention/) and it notifies the source automatically the moment your reply goes live. ([#162](https://github.com/jeffpaul/daymark/pull/162))
- You can now subscribe to IndieWeb sites that publish microformats2 (h-entry/h-card) markup but have no traditional RSS/Atom feed at all — a new parser discovers and reads that markup directly, mapping richer post types (reply/like/repost/bookmark/RSVP) and author info onto your Timeline the same way a feed-based subscription would. When a site has both a feed and h-feed markup, the feed is always used. ([#163](https://github.com/jeffpaul/daymark/pull/163))
- Subscribing to another WordPress site now prefers its real REST API over its RSS/Atom feed when both are reachable, so Timeline cards for that subscription's posts get the site's actual post format (image/video/audio/gallery/standard) instead of a guess from feed content. Any other site — including a WordPress site with the REST API disabled — subscribes exactly as before. ([#164](https://github.com/jeffpaul/daymark/pull/164))
- If you already follow someone through the [Friends plugin](https://wordpress.org/plugins/friends/), subscribing to their site in Daymark now reads their posts straight from Friends' own already-fetched cache instead of independently re-polling their site — no extra setup, and it only ever applies to a friend you've already added there. ([#165](https://github.com/jeffpaul/daymark/pull/165))
- A Mark's Timeline card now shows a repost count alongside its existing comment and like counts, the same quiet, zero-hides-itself treatment as those two — reposts delivered as replies/reactions from the ActivityPub, ATmosphere, or Webmention plugins now show up on the stat row too, not just in Notifications. ([#166](https://github.com/jeffpaul/daymark/pull/166))
- Subscribing to a WordPress site (directly, or to a friend through the Friends plugin) now shows a "Status" or "Chat" formatted post as a Note on your Timeline, with its own icon, instead of a generic "Standard"/article card. ([#167](https://github.com/jeffpaul/daymark/pull/167))

### Changed

- A published Mark's Timeline card no longer offers in-app Edit or Delete — the ⋯ actions menu is now a Draft-only affordance. To edit or delete a published Mark, use wp-admin directly. ([#153](https://github.com/jeffpaul/daymark/pull/153))

### Fixed

- Subscribing to a site could fail with "This subscription could not be saved. It may already exist." on a site where Daymark was already active before updating to 0.9.0 — the `daymark_subscriptions` table is created on plugin activation, which WordPress doesn't re-run on a plain file update. `Daymark_Subscriptions::install()` now self-heals on `init`, matching the pattern already used for the backflow and subscription-polling cron schedules. ([#149](https://github.com/jeffpaul/daymark/pull/149))
- A Timeline card for your own Mark showed your WordPress user avatar/Gravatar as its leading site icon, not your site's actual Site Icon — often just a plain letter glyph, since a self-hosted site's admin rarely has a Gravatar set. It now shows the site's Site Icon (or Daymark's own bundled icon if none is set), the same source resolution `Daymark_Routes::icon_url()` already uses for the browser favicon and PWA icons, and consistent with how a subscribed site's posts already show that site's own icon rather than its author's. ([#149](https://github.com/jeffpaul/daymark/pull/149))
- Timeline's connecting line between type icons only reached a few px above and below each icon, never actually touching the next or previous item's icon — visibly broken on any row taller than a compact one, which is most of them. It's now drawn once per list rather than per item, so it runs continuously from the first icon to the last regardless of how tall an individual card is, still behind every icon rather than over it. ([#149](https://github.com/jeffpaul/daymark/pull/149))
- An ordinary "Standard"-format post with a featured image rendered with the same full-bleed banner treatment a real Image Mark gets, since Timeline only ever checked whether a thumbnail existed, never the post's own WordPress post format. It now reports that format to the app shell, so a Standard post reads as a smaller thumbnail beside its title and excerpt (an Article card), and only a post whose actual format is Image/Gallery/Video gets the full banner. ([#149](https://github.com/jeffpaul/daymark/pull/149))
- A Timeline card's image showed an empty placeholder instead of the real photo whenever that image was served from a different host than the site itself — a CDN or offload plugin (Jetpack's Photon, S3, Cloudflare, ...), or a subscribed site's own thumbnail/favicon. The app shell's Content-Security-Policy only allowed images from `'self'`, silently blocking every one of those; `img-src`/`media-src` now also allow `https:` sources. ([#149](https://github.com/jeffpaul/daymark/pull/149))
- The header never hid on scroll the way the footer already did, so it was always taking up space the footer's own auto-hide was reclaiming. It now hides on scroll-up and reappears on scroll-down — the opposite direction from the footer — so the two never both cost their height back at the same time. ([#149](https://github.com/jeffpaul/daymark/pull/149))
- An empty Timeline's "Nothing here yet. Publish a Mark or subscribe to a site to fill your timeline." only ever linked "Publish a Mark" — "subscribe to a site" was plain text with nowhere to go. It now links to the Settings -> Daymark subscribe screen, the same destination Explore's own "Following" empty state already links to. ([#159](https://github.com/jeffpaul/daymark/pull/159))
- Subscribing to a WordPress site with the REST API reachable (Daymark's own preferred source for it) could classify every one of its posts as a plain "Standard" card, even an image/video/audio-only one, on any site that never assigns WordPress post formats — the common case, especially with a block theme. Subscribing to that same site's RSS/Atom feed instead already detected inline media correctly; the REST connector now falls back to the same content-sniffing when the site's own `format` field is `standard`. A friend followed through the Friends plugin gets the same, richer fallback (video/audio/gallery, not just a single image as before). ([#167](https://github.com/jeffpaul/daymark/pull/167))

### Security

- Feed and subscription fetches (feed content, site-HTML autodiscovery/favicon/title, and the click-through full-content fetch) now enforce filterable response size caps (2 MB / 1 MB / 4 MB respectively) — a response at or beyond the cap is rejected outright rather than parsed or cached as if it were complete. ([#81](https://github.com/jeffpaul/daymark/issues/81))
- Added `Daymark_Subscription_Url_Guard`, a shared SSRF defense-in-depth check applied to every subscription/feed/site URL before it's fetched — on top of the IPv4 protection WordPress core's `wp_http_validate_url()` already provides, it also rejects IPv6 loopback/unique-local/link-local addresses, IPv4-mapped IPv6 literals, the IPv4 CGNAT range, embedded userinfo, and non-standard ports. ([#81](https://github.com/jeffpaul/daymark/issues/81))
- A subscription now records a human-readable `last_error` reason for its most recent failed check (surfaced in the wp-admin Subscriptions screen, notifications, and the REST API), instead of only a status flag and a failure count with no explanation of why. ([#81](https://github.com/jeffpaul/daymark/issues/81))
- Feed, site-HTML, and click-through fetch timeouts are now filterable instead of hardcoded. ([#81](https://github.com/jeffpaul/daymark/issues/81))

### Developer

- `SECURITY.md`'s supported-versions table had sat at `0.6.x` since that release, several versions stale — bumped to `0.9.x`, the actual current release, and added a reminder to the release checklist in CONTRIBUTING.md so this doesn't silently drift again (this table isn't build-enforced the way the four version-number locations are).
- The changelog-entry expectation is now called out in CLAUDE.md and the PR template, not just CONTRIBUTING.md, with explicit guidance to keep entries short. ([#156](https://github.com/jeffpaul/daymark/pull/156))
- The "Preview in WordPress Playground" PR comment now also posts on a PR's first `synchronize` (push), not only `opened`/`reopened` — a PR opened via the GitHub API (rather than a person pushing through the web UI) doesn't reliably deliver a plain `pull_request` `opened` event, so an `opened`-only trigger could silently never post the button at all. ([#158](https://github.com/jeffpaul/daymark/pull/158))
- The PR template now has its own `## Changelog` section, for pasting in the same entry you added to `CHANGELOG.md`. Since this repo squash-merges using the PR title and description as the commit message, this keeps `git log` on `main` as scannable as the changelog itself instead of only as concise as the rest of a given PR's description happens to be. ([#160](https://github.com/jeffpaul/daymark/pull/160))

## [0.9.0] - 2026-09-02

### Added

- Replaced the Images/Videos/Audio/Notes links flanking +New with a persistent bottom nav: **Timeline, Explore, +New, Search, Me**. Explore, Search, and Me are real routes (`/daymark/explore`, `/daymark/search`, `/daymark/me`), so a direct link or refresh lands correctly, and the active tab shows via `aria-current="page"`. ([#123](https://github.com/jeffpaul/daymark/pull/123))
- **Explore**: a non-chronological browsing destination — "Browse by type" (Image/Video/Audio/Note) and "Following" (your subscriptions) hand a preset off to Search rather than duplicating it. Memories, collections, and suggested content are future sections. ([#123](https://github.com/jeffpaul/daymark/pull/123))
- **Search**: promoted out of Home's collapsible header search bar into its own screen and nav destination, reusing the same keyword/type/source query — Home no longer has an inline search UI. ([#123](https://github.com/jeffpaul/daymark/pull/123))
- **Me**: a minimal personal-identity screen — avatar/display name, a link into Search scoped to your own Marks, a view-only Drafts list (tap to resume editing), and links to Notifications, the wp-admin Subscriptions screen, and WordPress's own profile/logout. ([#123](https://github.com/jeffpaul/daymark/pull/123))
- Composer autosave: your in-progress Mark (caption, media, alt text, destination, category) now saves automatically to a real draft as you compose — no manual save step, though it still requires a connection like the existing manual Save as Draft. ([#122](https://github.com/jeffpaul/daymark/pull/122))
- A typed-but-unsent Notifications reply is similarly protected against being lost when you switch to another reply or navigate back to Notifications. ([#122](https://github.com/jeffpaul/daymark/pull/122))
- Every Timeline item now shows its own site icon (a Mark's own avatar, or a subscribed site's icon) as its own leading element, separate from the item's thumbnail — a single click filters Timeline to that source, the same Source filter Search already offers. ([#120](https://github.com/jeffpaul/daymark/pull/120), [#125](https://github.com/jeffpaul/daymark/pull/125))
- A site icon degrades gracefully to a plain letter glyph if it fails to load — a subscription's icon is sometimes an unverified guess at the site's `/favicon.ico`, which doesn't always resolve. ([#144](https://github.com/jeffpaul/daymark/pull/144))
- Timeline cards now render by content kind instead of one uniform row, inspired by (not copied from) Path's own timeline: a type-indicator icon sits beside the site icon, threaded to the item above/below by a connecting line. ([#144](https://github.com/jeffpaul/daymark/pull/144))
- Image, gallery, video, and mixed-media Marks get a media-dominant card (full-width photo banner, secondary caption, a play button for video, a format badge for gallery/video/mixed); audio gets a compact artwork-and-metadata row; a Note Mark stays a lightweight typography-first row and now shows its own caption text when it carries more than the title alone does. ([#144](https://github.com/jeffpaul/daymark/pull/144))
- A subscription post's plain-text posts split into Article (longer excerpt, optional thumbnail) and Link (compact bordered mini-card, no image) — an approximation, since the feed source doesn't yet preserve real content length to tell a genuinely short post from a truncated one. ([#144](https://github.com/jeffpaul/daymark/pull/144))
- Every media-dominant kind falls back to a branded placeholder panel, not a blank space, when there's no real photo to show — the common case for a video or audio Mark. ([#144](https://github.com/jeffpaul/daymark/pull/144))
- Timeline now includes every published post on your site, not just ones created through Daymark's own composer — a real featured image gets the same media-dominant treatment an Image Mark gets, real body text reads as an Article card, and anything else falls back to a plain row. It carries no ⋯ Edit/Delete menu, since Daymark's composer isn't the right tool for editing block-editor content — use wp-admin for that. ([#144](https://github.com/jeffpaul/daymark/pull/144))
- Filtering Search or Explore to one specific type (Image, Video, …) still only ever matches true Marks, since an ordinary post has no such type of its own to filter by. ([#144](https://github.com/jeffpaul/daymark/pull/144))
- A Timeline card's relative timestamp ("Just now", "12m ago", shifting to a plain date after a week) is now a real `<time>` element carrying the exact date and time as its title — hover it, or have a screen reader announce it, for precision at any age. ([#144](https://github.com/jeffpaul/daymark/pull/144))
- A single-image or gallery Mark's card now gets a noticeably taller photo banner (320px, up from 176px) than the other media-dominant kinds — the photo is the content for these two types, so it gets more room instead of being cropped to a modest strip. ([#144](https://github.com/jeffpaul/daymark/pull/144))
- Tapping a Timeline card now expands its content right in place, below the card, instead of navigating you away (a Mark or your own ordinary post) or opening an overlay (a subscription post). Tap again to collapse; only one card is expanded at a time. ([#144](https://github.com/jeffpaul/daymark/pull/144))
- What you see is just that post's own content — no comments, navigation, header, or footer pulled in along with it, whether it's a Mark, an outside post, or a subscribed site's post. A "View full post ↗"/"View original ↗" link is still there for the real page. ([#144](https://github.com/jeffpaul/daymark/pull/144))
- Offline-first creation: compose, publish, or save a draft with no connection at all — Daymark saves it on your device and shows the same success screen as if you were online, then publishes or syncs automatically the moment you're back online. A new Pending section on Home shows what's still waiting. ([#127](https://github.com/jeffpaul/daymark/pull/127))
- Composer autosave now falls back to the same offline saving. Covers a session already open when you go offline (or start one offline) — loading `/daymark` itself for the very first time still needs a connection. ([#127](https://github.com/jeffpaul/daymark/pull/127))
- The AI Assist sheet's "Add a tag" field now suggests matching tags already used on your site as you type — tap one instead of typing the full name. ([#128](https://github.com/jeffpaul/daymark/pull/128))
- Optimistic publishing: tapping Publish or Save as Draft no longer waits for the upload to finish — you're back on the confirmation screen immediately, and the Mark uploads and syndicates in the background, which matters most for a large video, a podcast episode, or a big gallery. ([#130](https://github.com/jeffpaul/daymark/pull/130))
- A Pending row on Home shows it in progress and clears once it's done; the confirmation screen fills in the permalink and syndication status once the background upload confirms. ([#130](https://github.com/jeffpaul/daymark/pull/130))
- Camera-first capture: tapping Image, Video, or Audio now opens your device's camera or microphone directly, ready to capture — "Choose from library instead" is still right there, just not the default. ([#132](https://github.com/jeffpaul/daymark/pull/132))
- A new home-screen shortcut (long-press the installed icon) jumps straight into the composer, skipping Home and the +New tap. ([#132](https://github.com/jeffpaul/daymark/pull/132))
- Share sheet integration: share a photo, link, or text to Daymark from any app on your phone — it creates a draft and opens straight into the composer with it already loaded, ready for a caption. Requires having added Daymark to your home screen. ([#133](https://github.com/jeffpaul/daymark/pull/133))
- AI Assist can now generate a transcript for an audio or video Mark — tap "Generate transcript" in the composer. Once a Mark has a transcript, its AI-suggested caption and title are grounded in what's actually said, so "summarize podcast" falls out of the existing suggestions rather than being a separate feature. ([#135](https://github.com/jeffpaul/daymark/pull/135))
- AI Assist can also improve, not just regenerate, an image's alt text via a new "Improve with AI"/"Suggest with AI" button. Both are exactly as optional and non-blocking as the rest of AI Assist: no configured provider means no button, and a failed request just leaves the field for manual entry. ([#135](https://github.com/jeffpaul/daymark/pull/135))

### Changed

- For developers: the four wordpress.org screenshots (`.wordpress-org/screenshot-*.png`) still showed the plugin's previous identity, Moment. Regenerated against a live 0.9.0 build with current Daymark branding and content. ([#117](https://github.com/jeffpaul/daymark/pull/117))

### Removed

- `Daymark_Migration`, the one-time storage conversion from the plugin's previous identity, Moment (≤ 0.5.0), to Daymark, deprecated since 0.7.0. **If your site still runs Moment (≤ 0.5.0), you must upgrade through an intermediate 0.6.x–0.8.x release first — jumping straight to this version will not convert your old Moment data.** ([#36](https://github.com/jeffpaul/daymark/issues/36), [#117](https://github.com/jeffpaul/daymark/pull/117))
- The Images, Videos, Audio, and Notes section pages, their `daymark/*` blocks, `[daymark_*]` shortcodes, `Daymark_Renderer`, and the `@wordpress/scripts` block-editor build that existed only to power them — superseded by Explore's "Browse by type" section. **Existing pages move to Trash (not hard-deleted) on upgrade**, and old URLs 301 to `/daymark/explore` instead of a bare 404. ([#123](https://github.com/jeffpaul/daymark/pull/123))

### Fixed

- For developers: `uninstall.php` now cleans up everything the Subscriptions feature and the POSSE microformats2 work added — the `daymark_subscriptions` table, cached content, the poller's cron event, related options/user meta, and rate-limiter transients. ([#116](https://github.com/jeffpaul/daymark/pull/116))
- For developers: the SPA router now tears down the previous screen's outside-click/Escape dismiss listeners before rendering the next one, instead of leaving them attached to `document`. Not user-visible today, but closes off a failure mode for a future screen. ([#64](https://github.com/jeffpaul/daymark/issues/64), [#115](https://github.com/jeffpaul/daymark/pull/115))
- Several tappable controls were sized below the app shell's own documented 44px minimum tap target: the Timeline item's ⋯ menu trigger, the site icon filter button, the tag remove ("×") button, the Notifications reply screen's Send button, the ⋯ menu's delete-confirmation buttons, and the Search screen's filter chips. All now size off the shared `--daymark-tap-min` token. ([#128](https://github.com/jeffpaul/daymark/pull/128))
- Subscribing to a site captured its feed `<link>` tag's own title — commonly WordPress's default `"{Site Name} » Feed"` convention — instead of the plain site name. Now reads the site's own `<title>` tag; the old value is kept as a new `feed_title` column for a future multi-feed subscription. ([#140](https://github.com/jeffpaul/daymark/pull/140))

### Developer

- Added product principles documentation. ([#118](https://github.com/jeffpaul/daymark/pull/118))
- Added design principles documentation. ([#119](https://github.com/jeffpaul/daymark/pull/119))
- Added a Mission statement as the authoritative lens above the product principles, in CLAUDE.md, README.md, and readme.txt. ([#136](https://github.com/jeffpaul/daymark/pull/136))
- Composer autosave requests (`autosave=1`) use a new, independent `Daymark_Rate_Limiter::ACTION_AUTOSAVE` bucket rather than `ACTION_PUBLISH`, so background autosave activity can never exhaust the budget for a real Publish/Save as Draft tap. ([#122](https://github.com/jeffpaul/daymark/pull/122))
- Audited the app shell against "gesture-friendly, large touch targets, comfortable thumb reach, minimal text entry" and documented it as a named commitment. ([#128](https://github.com/jeffpaul/daymark/pull/128))
- Added `GET /daymark/v1/tags` (existing `post_tag` terms matching a search string) backing the new tag autocomplete. ([#128](https://github.com/jeffpaul/daymark/pull/128))
- `publishInBackground()`/`syncPendingMark()` extend the offline-first-creation IndexedDB pending queue to a queue-first, always-on mechanism for a deliberate Publish/Save-as-Draft tap, rather than only a connectivity-failure fallback. ([#130](https://github.com/jeffpaul/daymark/pull/130))
- The pending-record schema gained a `status` field (`uploading`/`queued`/`error`) so `renderPendingItem()` can show which is true instead of every pending item saying "Offline". ([#130](https://github.com/jeffpaul/daymark/pull/130))
- Added a `shortcuts` entry to the PWA manifest pointing at `#create`. `share_target` was considered and deliberately deferred — tracked in [#131](https://github.com/jeffpaul/daymark/issues/131) — since it needs its own service-worker scope decision. ([#132](https://github.com/jeffpaul/daymark/pull/132))
- Added `share_target` to the PWA manifest and a new `{base}/share` route (`Daymark_Share_Target`) receiving the OS share-sheet POST directly — no service-worker involvement needed, since a share-target delivery is a real top-level navigation the server can handle like any other form submission. ([#133](https://github.com/jeffpaul/daymark/pull/133))
- No REST nonce is possible from an OS-originated request; relies on WordPress's SameSite=Lax auth cookie plus a `Sec-Fetch-Site` check as defense in depth. ([#133](https://github.com/jeffpaul/daymark/pull/133))
- `Daymark_AI_Assist::get_transcript_suggestion()`/`generate_transcript()` add audio transcription, mirroring the existing vision alt-text pattern; new `POST /daymark/v1/ai/transcript` endpoint, manual/author-triggered only. A mocked transcript is an empty string rather than a fabricated placeholder. ([#135](https://github.com/jeffpaul/daymark/pull/135))
- `get_image_alt_suggestion()`/`generate_vision_alt()` accept an `existing_alt` value so "Improve with AI" refines existing text rather than describing from scratch. ([#135](https://github.com/jeffpaul/daymark/pull/135))
- AI-organized galleries were considered and deliberately deferred: no manual gallery-reorder UI exists yet for an AI ordering to sit on top of — tracked in [#134](https://github.com/jeffpaul/daymark/issues/134). ([#135](https://github.com/jeffpaul/daymark/pull/135))
- `Daymark_Subscription_Source_Feed::normalize()` now also sniffs a subscribed post's content/description HTML for media (`sniff_content_media()`) when RSS enclosures carry no format signal — closing the gap where an inline `<img>`/`<video>`/`<audio>` with no `<enclosure>` always fell through to `standard`. ([#138](https://github.com/jeffpaul/daymark/pull/138))
- A microformats2 `u-photo`/`u-video`/`u-audio` class counts regardless of surrounding text length; a bare `<img>` only counts when the accompanying text is short. A full mf2 h-entry connector ([#84](https://github.com/jeffpaul/daymark/issues/84)), the WP REST API's `format` field for WP-to-WP subscriptions ([#137](https://github.com/jeffpaul/daymark/issues/137)), and ActivityPub/Microsub following ([#88](https://github.com/jeffpaul/daymark/issues/88)) are tracked separately. ([#138](https://github.com/jeffpaul/daymark/pull/138))
- CI: the Hooks Docs workflow now runs on push to `main` only, not on pull requests. The PR Playground Preview workflow no longer re-runs on every push to an open PR. ([#139](https://github.com/jeffpaul/daymark/pull/139))
- Added `GET /daymark/v1/marks/{id}/content` backing the Timeline's inline-expand panel: renders `post_content` via `apply_filters( 'the_content', ... )` in isolation, so the response is just that post's own content, never the page a permalink visit would render around it. Not gated on `_daymark_is_mark`, matching `GET /timeline`'s own inclusive query. ([#144](https://github.com/jeffpaul/daymark/pull/144))
- `Daymark_Subscription_Poller::extract_body_html()` is hardened alongside it: `<nav>`/`<header>`/`<footer>`/`<aside>` elements are stripped wherever they appear, and the fetched page's `<article>` element is preferred over its whole `<body>` when present, with a defensive pass dropping a trailing `id="comments"`/`id="respond"` container. ([#144](https://github.com/jeffpaul/daymark/pull/144))
- Reordered every changelog section (0.1.0 through 0.9.0) to a consistent category order — Added, Changed, Deprecated, Removed, Fixed, Security, Developer — content unchanged, documented in CONTRIBUTING.md. ([#147](https://github.com/jeffpaul/daymark/pull/147))

## [0.8.0] - 2026-08-31

### Added

- Home is now the merged Timeline feed: the user's own Marks interleaved with cached posts from subscribed sites, replacing what was a Recent Marks list of only their own Marks. Opening a subscribed post fetches and shows its full content in place; pulling down from the top of the list refreshes every active subscription. ([#102](https://github.com/jeffpaul/daymark/pull/102), part of [#78](https://github.com/jeffpaul/daymark/issues/78))
- Search now covers the whole Timeline (Marks and subscription posts) instead of only the user's own Marks, with a new Source filter next to the existing type chips to narrow it back down to "My Marks" or one specific subscribed site. ([#103](https://github.com/jeffpaul/daymark/pull/103), part of [#78](https://github.com/jeffpaul/daymark/issues/78))
- A Settings → Daymark screen for managing subscriptions: subscribe to a site by URL, see its status and when it was last fetched, refresh it on demand, and unsubscribe. Also reachable via a new "Subscriptions" action link on the Plugins list screen. The Subscribe button shows a loading state while the request is in flight. ([#104](https://github.com/jeffpaul/daymark/pull/104), part of [#78](https://github.com/jeffpaul/daymark/issues/78))
- Home's Recent Marks list now shows the same comment/like stat row as the public Timeline card — a zero count stays a dimmed icon-only, a real count shows next to a bolder icon. Resolves the compactness side of [#42](https://github.com/jeffpaul/daymark/issues/42) in favor of the shared visual language. ([#72](https://github.com/jeffpaul/daymark/pull/72))
- A Mark's own permalink page now carries outbound POSSE-quality microformats2 markup: `h-entry` (with `e-content`, `p-name`/`p-summary`, `dt-published`, `u-url`, and `u-photo`/`u-video`/`u-audio` for attached media) and an author `h-card` (`p-author`, `p-name`, `u-photo`). A new `rel=me` field on the native Users → Your Profile screen renders as a `rel="me"` link next to the h-card when set. Deliberately leaves out `u-email` — a WordPress account email isn't meant to be public, and it's optional in the h-card spec. (part of [#78](https://github.com/jeffpaul/daymark/issues/78))

### Changed

- For developers: `Requires PHP` is now 8.2 (was 8.1) — PHP 8.1 stopped receiving security fixes. `phpunit/phpunit` stays on `^9.6` rather than moving to 11.x: WordPress core's own PHPUnit test scaffold still calls a method PHPUnit 10 removed, so every test run under PHPUnit 10+ fails regardless of anything in this plugin. Tracked in [#106](https://github.com/jeffpaul/daymark/issues/106) for whenever core fixes it.
- For developers: `CONTRIBUTING.md`'s crediting-contributors section now says explicitly that Claude Code gets a `Co-Authored-By:` trailer too, alongside human contributors, when it wrote or materially helped write a change. ([#108](https://github.com/jeffpaul/daymark/pull/108))
- For developers: `CONTRIBUTING.md`'s release checklist now opens with a dependency update check (`npm`/`composer outdated` and `audit`, patch/minor routinely, majors held for a deliberate compatibility review) and a bundle size/tree-shaking check, before opening the release PR. ([#105](https://github.com/jeffpaul/daymark/pull/105))
- For developers: this release's dependency check found nothing to update — `npm outdated` and `composer outdated --direct` are clean apart from the already-tracked `phpunit/phpunit` hold-back (see above). `npm audit` reports 32 advisories, all in `webpack-dev-server`'s transitive chain under the `@wordpress/scripts` devDependency (local build/watch tooling only — the plugin ships no npm `dependencies` and none of this reaches the distribution zip); `composer audit` is clean. Bundle size unchanged at 778 bytes.

### Deprecated

- `Daymark_Migration` (the one-time Moment → Daymark storage conversion) is soft-deprecated ahead of removal in 0.9.0. No behavior change for anyone still upgrading from Moment (≤ 0.5.0) — sites with real legacy data to convert now also get a logged `_deprecated_function()` notice (visible under `WP_DEBUG`) at the moment the conversion runs, as a heads-up before it's removed. ([#69](https://github.com/jeffpaul/daymark/pull/69))

### Removed

- The public `/timeline` page, the `daymark/timeline` block, and the `[daymark_timeline]` shortcode. Timeline is now an interleaved, multi-source view (your own Marks plus subscribed sites' posts, via Home) that only makes sense inside the authenticated app — a public page under the same name showing something narrower was confusing and redundant. An existing install's `/timeline` page is hard-deleted on upgrade (real 404, no redirect); individual Mark permalinks, your site's RSS/Atom feed, and the other four section pages (`/images`, `/videos`, `/audio`, `/notes`) are unaffected. (part of [#78](https://github.com/jeffpaul/daymark/issues/78))

### Fixed

- A subscribed post's fetched full content no longer leaks the raw page's `<script>`/`<style>` source as visible text in the click-through detail view. `wp_kses_post()` only strips those tags, not their enclosed text, so a fetched page's tracking scripts and print styles were showing up as plain text; the fetch now narrows to the page's `<body>` and drops script/style elements entirely (tag and content) before sanitizing. ([#102](https://github.com/jeffpaul/daymark/pull/102))
- The app now only ever lives at `/daymark` even on an install that migrated from Moment *before* the 0.7.0 fix shipped. That fix only stopped a *future* migration from carrying the old base forward — a site that had already migrated kept it stuck at e.g. `/moment` forever, since that setting is deliberately never re-checked once resolved. It's now self-corrected on first use: the old value moves to the redirect (same as a fresh migration), and the "Open Daymark" link on the Installed Plugins screen and every other app URL correctly point at `/daymark`. ([#71](https://github.com/jeffpaul/daymark/pull/71))
- A Mark migrated from Moment (which never set a featured image) now shows its thumbnail in Home's Recent Marks list, the same way it already did on the public Timeline: the list reads the featured image first, then falls back to the Mark's own first image attachment, instead of only ever checking the featured image. ([#72](https://github.com/jeffpaul/daymark/pull/72))
- A generated title for a long caption with no spaces (e.g. Japanese, which `wp_trim_words()` only shortens on a CJK-translated locale) is now trimmed to a character-count backstop instead of used in full. The limit is filterable via `daymark_title_max_chars`. ([#75](https://github.com/jeffpaul/daymark/pull/75), fixes [#74](https://github.com/jeffpaul/daymark/issues/74))
- The "+ New Mark" launcher's Image/Video/Audio/Note bubbles now genuinely burst outward from the button and settle back into it, instead of mostly fading in near their own final position with a slight scale. A scroll that happens while a bubble is still mid fan-out (including one an automated click's own scroll-into-view step can trigger) no longer closes the launcher out from under itself before it's had a chance to become tappable. ([#72](https://github.com/jeffpaul/daymark/pull/72))

### Security

- A cached subscription post could previously be edited or deleted through WordPress's own generic REST API (`wp/v2/subscription-posts`), auto-registered because the post type was `show_in_rest => true` and gated only by ordinary edit/delete-post capabilities — entirely separate from, and bypassing, Daymark's own read-only routes. Nothing in the app ever used that generic endpoint; it's now disabled, so a cached copy of someone else's content can only ever be written by the subscription poller itself. ([#103](https://github.com/jeffpaul/daymark/pull/103))
- For developers: bumped `nanoid`, a transitive devDependency of `@wordpress/scripts`' bundled Lighthouse tooling, to resolve a high-severity advisory. Dev-tooling only — never invoked by this project's own build/test scripts and never shipped in the plugin zip. ([#105](https://github.com/jeffpaul/daymark/pull/105))

## [0.7.0] - 2026-08-07

### Added

- The five `daymark/*` blocks (Timeline, Images, Videos, Audio, Notes) now expose how many recent Marks they show as a setting in the block editor, instead of requiring a hand-edit of the block markup. The count control appears under Block tab → "Number of Marks" (1–50) and the editor preview updates as you drag it. ([#56](https://github.com/jeffpaul/daymark/pull/56))

### Changed

- Tapping "+ New Mark" now fans out into Image/Video/Audio/Note bubbles, Path-app style, instead of always landing on a generic composer — pick a type and the composer opens pre-set to it. The button itself shrank to a plain "+" circle, and Timeline moved from the bottom nav up into the header as a combined icon + "Daymark" home-link, freeing a slot for the new launcher among the remaining Images/Video/Audio/Notes icons. Every public view now also carries a small "← Daymark" link back into the app, since section pages render inside your theme with no app chrome of their own. The animation respects `prefers-reduced-motion`, and every icon — the launcher and its four bubbles — has a real accessible name. ([#53](https://github.com/jeffpaul/daymark/pull/53))
- For developers: the coding-standards suite now covers the test files (`composer phpcs-tests`) and checks PHP 8.1+ compatibility with the PHPCompatibility standard (`composer phpcompat`); CI runs both.

### Fixed

- The app now only ever lives at `/daymark` (or `/daymark-app` when that slug is already taken by real site content), even on an install migrated from Moment. Since 0.6.1, a migrated install kept serving the app at its old `/moment` URL, with `/daymark` merely redirecting there — now it's the other way around: `/daymark` is the real app, and `/moment` (and any home-screen icon already pointing at it) 301s to it instead. ([#62](https://github.com/jeffpaul/daymark/pull/62))
- Search and a notification's reply box now dismiss the same way the per-item menu and the "+ New Mark" launcher already do: tapping outside them, or pressing Escape, closes them and returns keyboard focus to their own toggle. Escape now works no matter which control inside search has focus, not only the text field itself. ([#63](https://github.com/jeffpaul/daymark/pull/63))
- The composer's title-field "ⓘ" hint follows suit too: an outside tap or Escape closes it and returns focus to the ⓘ button. ([#65](https://github.com/jeffpaul/daymark/pull/65))

### Security

- Editing a Mark's alt text is now scoped to that Mark's own media — an ID-mapped alt edit can no longer be aimed at an image that belongs to a different post.
- Expensive actions are now rate limited per user: AI Assist requests, publishing, and manual response syncs. Over the limit, Daymark asks you to wait a moment instead of processing (limits are configurable via the `daymark_rate_limits` filter).
- Uploads are now capped per request as well as per file, so many files can't be combined to bypass the 50 MB per-file cap (itself now filterable via `daymark_upload_max_bytes`). The combined upload limit is 200 MB, filterable via `daymark_upload_total_max_bytes`.
- Manual response syncs for real connector references now honor the same per-post cooldown as automatic backflow (with an atomic lock so overlapping syncs can't double-poll), while mocked demo syncs stay instant and repeat-safe.
- The app shell now sends a conservative Content-Security-Policy header, filterable via `daymark_app_content_security_policy`. Its inline bootstrap script is nonce-scoped rather than relying on `'unsafe-inline'`, so an injected `<script>` tag has no way to execute even if something else on the page were compromised. ([#60](https://github.com/jeffpaul/daymark/pull/60))
- Imported social replies can be routed through moderation: the `daymark_comment_import_approved` filter decides whether an imported reply is approved.
- AI Assist now treats your draft text strictly as data — instructions hidden inside a caption or filename can't redirect the model. Draft text and filenames are wrapped in an explicit data boundary in the prompt itself, and AI-generated captions, titles, and alt text are now hard-capped server-side rather than only requested via the prompt. ([#60](https://github.com/jeffpaul/daymark/pull/60))

## [0.6.1] - 2026-08-05

### Changed

- The five `daymark/*` blocks (Timeline, Images, Videos, Audio, Notes) now support color, typography, and spacing from your theme's Global Styles, and sit under their own "Daymark" category in the block inserter instead of the generic "Widgets" bucket. The inserter's hover preview now shows the block rendered against your actual content. ([#39](https://github.com/jeffpaul/daymark/pull/39))
- Each Mark on the public views now shows a comment count and a like count (from replies and reactions the ActivityPub, ATmosphere, or Webmention plugins deliver, plus your own on-site comments). A count of zero stays quiet — just a dimmed icon, no "0" — and steps up in weight and color as soon as there's something to report. ([#43](https://github.com/jeffpaul/daymark/pull/43))
- Audio and video Marks on the public views now play inline, right in the card, instead of showing only a badge and caption; note Marks get a larger, pull-quoted caption since the text is the whole Mark. ([#44](https://github.com/jeffpaul/daymark/pull/44))
- The Home footer (New Mark button + site nav) slides out of the way while you scroll down the recent list, reclaiming its height for content, and slides back on scroll-up or when keyboard focus reaches it. The top bar is a touch more compact too. ([#50](https://github.com/jeffpaul/daymark/pull/50))

### Fixed

- `/daymark` no longer 404s on an install migrated from Moment. The app deliberately keeps its persisted URL (e.g. `/moment`) so a home-screen icon never breaks, but the new brand's own URL had nothing registered at all — it now redirects to wherever the app actually lives. ([#49](https://github.com/jeffpaul/daymark/pull/49))

## [0.6.0] - 2026-08-04

### Changed

- Moment is now **Daymark**, and your posts are now called **Marks** — the wordpress.org plugin review team did not approve the name "Moment" and approved "Daymark". The app lives at `/daymark` on new installs; existing installs keep their current app URL, so a home-screen icon keeps working. ([#35](https://github.com/jeffpaul/daymark/pull/35))
- Existing installs are converted automatically: a one-time migration renames the stored options, per-user preferences, post and comment meta, and the section pages' blocks/shortcodes in place. Nothing is lost and nothing needs to be done by hand. (The migration will be retired in a later release.) ([#35](https://github.com/jeffpaul/daymark/pull/35))
- For developers: every public identifier is renamed with no back-compat bridges — REST is `daymark/v1` with a `marks` resource, blocks are `daymark/*`, shortcodes `[daymark_*]`, hooks and meta use the `daymark_`/`_daymark_*` prefixes (the post marker is `_daymark_is_mark`), and PHP classes are `Daymark_*`. ([#35](https://github.com/jeffpaul/daymark/pull/35))

## [0.5.0] - 2026-08-03

### Added

- Optional Title field for audio and video Moments: those types read well with a title, so the composer offers one — pre-filled by AI from your caption when a provider is connected, editable, and optional (leave it blank and Moment derives the title from your text, as before). Which types show the field is filterable via the `moment_title_field_policy` filter. ([#28](https://github.com/jeffpaul/daymark/pull/28))
- Search and filter your Moments from Home: a search icon in the header expands a search box, with type-filter chips for Images, Videos, Audio, and Notes; the list heading reads "Results" while you search. ([#23](https://github.com/jeffpaul/daymark/pull/23), [#25](https://github.com/jeffpaul/daymark/pull/25))
- Manage a Moment straight from the list: a per-item menu edits a published Moment in the composer or deletes it (with a confirmation step; delete moves the Moment to Trash). ([#23](https://github.com/jeffpaul/daymark/pull/23), [#25](https://github.com/jeffpaul/daymark/pull/25))
- Reply to a notification inline: each notification has a reply icon that opens a reply box and posts your reply as a comment on the Moment. ([#23](https://github.com/jeffpaul/daymark/pull/23), [#25](https://github.com/jeffpaul/daymark/pull/25))
- A 50 MB per-file upload cap, with a clear message when a file is too large. ([#22](https://github.com/jeffpaul/daymark/pull/22))
- For developers: new REST endpoints (`DELETE /moments/{id}`, `POST /notifications/{id}/reply`, `type`/`s` filters on `GET /moments`, and `POST /ai/title`), the `moment_title_field_policy` filter, and `backflow_supported` documented on the connector interface. ([#22](https://github.com/jeffpaul/daymark/pull/22), [#23](https://github.com/jeffpaul/daymark/pull/23), [#28](https://github.com/jeffpaul/daymark/pull/28))

### Changed

- Infinite scroll on the recent Moments list replaces the manual "view more" step, and the site-views navigation stays anchored at the bottom. ([#25](https://github.com/jeffpaul/daymark/pull/25))
- The app, PWA, and browser-tab icons now use Moment's designed brand mark. ([#21](https://github.com/jeffpaul/daymark/pull/21))

### Removed

- The `podcast` Moment type: a podcast is simply an audio (or video) Moment. Use a Category if you want to label one as a podcast. ([#27](https://github.com/jeffpaul/daymark/pull/27))

## [0.4.0] - 2026-07-29

### Added

- Per-image alt text: every image in an image, gallery, or mixed Moment gets its own alt field in the composer. When an AI provider is connected, each image's alt is generated from the image itself (vision) and pre-filled for you to edit before publishing.
- Categories: a "File under" picker on the publish screen files a Moment under your existing categories, remembers the choice per Moment type, and lets you change it per Moment. Shown only when your site has categories beyond its default.
- ATmosphere joins the third-party publishing toggles, giving Bluesky a per-Moment on/off control alongside Share on Mastodon and Autoshare for Twitter.
- Success screen: an inline "(view)" link next to "Published to your site" and a "View all moments" link back home.
- Project health: LICENSE (GPL-2.0-or-later), contributing guide, code of conduct, issue and pull-request templates, and a dependency license-review check.

### Changed

- iOS home-screen polish: the app now uses your Site Icon (or Moment's) as its home-screen icon, the bottom navigation sits flush with the bottom of the screen, and the Publish and Save as Draft buttons are spaced apart.

### Removed

- The bundled Bluesky and Mastodon connector plugins. Moment now works with your existing publishing plugins — detected on the publish screen, with per-Moment toggles where a plugin supports it — and replies still flow back via ActivityPub, ATmosphere, and Webmention. The `moment_register_connectors` hook remains for any plugin that wants to add a first-class destination.

## [0.3.0] - 2026-07-22

### Added

- Awareness for other publishing plugins: when Jetpack Social, ATmosphere, Autoblue, Share on Mastodon, XPoster, Autoshare for Twitter, Blog2Social, Social Networks Auto-Poster (SNAP), or Revive Old Posts is active, the publish screen notes that your Moment will also go out through it. Detection only — Moment never drives or configures them — and it is extensible via the `moment_publish_helper_plugins` filter.

### Changed

- Site-views nav (Timeline/Images/Videos/Audio/Notes) now uses icons, with each label kept as the hover tooltip and the accessible name.
- Recent Moments caps at five, with a "View more" link to your timeline once there are more.
- Each Moment now gets a post format matching its type (image → Image, note → Aside, …) instead of inheriting the site's default format.
- Publishing shows the loading state on the button itself; both Publish and Save as Draft disable while a publish is in flight.
- The Drafts section is hidden when there are no drafts.

### Fixed

- "Publishing a Image Moment" now reads "Publishing an Image Moment".

## [0.2.0] - 2026-07-16

### Added

- Save as Draft: start a Moment now, finish it later. Drafts store your selected destinations and never syndicate until published.
- Continue editing: tap a draft on Home to reopen the composer with its caption, media, and destinations restored; publishing an edited draft (from the app or wp-admin) runs the stored destinations.
- Drafts row on Home keeps drafts reachable no matter how many Moments publish after them; draft rows carry a Draft chip.
- Unread indicator on the notifications bell — a simple dot, cleared by viewing notifications.
- "Open Moment" action link on the Plugins screen for a one-click path into the app.

### Changed

- The + New Moment button moved to the bottom of the screen for one-handed reach.
- Section pages are created with Moment blocks, so block themes edit them natively; shortcodes remain fully supported.

### Fixed

- Slug collisions are handled instead of silently shadowed: existing pages keep /timeline (etc.) while Moment views fall back to prefixed slugs, and a site with content at /moment gets the app at /moment-app — app links always point at the real locations.
- The PWA manifest is served dynamically for the resolved app path, without a redirect hop, and no longer hardcodes the wp-content path.

## [0.1.1] - 2026-07-15

### Changed

- App shell CSS/JS now load through the WordPress enqueue API (registered handles, inline bootstrap config via `wp_add_inline_script`, defer strategy).
- Reworded the plugin description per wordpress.org review guidelines.

### Security

- Tightened REST API capability checks: draft Moments list only for users who can edit them, notifications are scoped to Moments the current user can edit, syncing responses requires `edit_post` on the target, and attaching media requires `upload_files`.

## [0.1.0] - 2026-07-10

### Added

- Initial release.
- Phone-first `/moment` app shell with Home, Create, Publish, and Notifications screens; PWA manifest and home-screen support.
- Publishing pipeline creating standard WordPress posts with block markup for image, video, audio, note, gallery, and mixed Moments.
- REST API under `/wp-json/moment/v1/` (moments, AI suggestions, response sync, notifications).
- Syndication connector registry with per-type routing defaults, per-user destination memory, and connected-only destination visibility.
- Automatic conversation backflow: hourly sync plus on-view freshen, importing replies as native WordPress comments.
- Federation integration: labeled backflow from the ActivityPub, ATmosphere, and Webmention plugins; IndieWeb u-syndication markup for Bridgy backfeed.
- Optional AI Assist (captions, alt text, tags) via the WordPress 7.0 AI Client.
- Timeline and per-type views as both shortcodes and dynamic blocks.

[unreleased]: https://github.com/jeffpaul/daymark/compare/0.24.0...HEAD
[0.24.0]: https://github.com/jeffpaul/daymark/compare/0.23.0...0.24.0
[0.23.0]: https://github.com/jeffpaul/daymark/compare/0.22.0...0.23.0
[0.22.0]: https://github.com/jeffpaul/daymark/compare/0.21.0...0.22.0
[0.21.0]: https://github.com/jeffpaul/daymark/compare/0.20.0...0.21.0
[0.20.0]: https://github.com/jeffpaul/daymark/compare/0.19.0...0.20.0
[0.19.0]: https://github.com/jeffpaul/daymark/compare/0.18.0...0.19.0
[0.18.0]: https://github.com/jeffpaul/daymark/compare/0.17.0...0.18.0
[0.17.0]: https://github.com/jeffpaul/daymark/compare/0.16.0...0.17.0
[0.16.0]: https://github.com/jeffpaul/daymark/compare/0.15.0...0.16.0
[0.15.0]: https://github.com/jeffpaul/daymark/compare/0.14.0...0.15.0
[0.14.0]: https://github.com/jeffpaul/daymark/compare/0.13.0...0.14.0
[0.13.0]: https://github.com/jeffpaul/daymark/compare/0.12.0...0.13.0
[0.12.0]: https://github.com/jeffpaul/daymark/compare/0.11.0...0.12.0
[0.11.0]: https://github.com/jeffpaul/daymark/compare/0.10.0...0.11.0
[0.10.0]: https://github.com/jeffpaul/daymark/compare/0.9.0...0.10.0
[0.9.0]: https://github.com/jeffpaul/daymark/compare/0.8.0...0.9.0
[0.8.0]: https://github.com/jeffpaul/daymark/compare/0.7.0...0.8.0
[0.7.0]: https://github.com/jeffpaul/daymark/compare/0.6.1...0.7.0
[0.6.1]: https://github.com/jeffpaul/daymark/compare/0.6.0...0.6.1
[0.6.0]: https://github.com/jeffpaul/daymark/compare/0.5.0...0.6.0
[0.5.0]: https://github.com/jeffpaul/daymark/compare/0.4.0...0.5.0
[0.4.0]: https://github.com/jeffpaul/daymark/compare/0.3.0...0.4.0
[0.3.0]: https://github.com/jeffpaul/daymark/compare/0.2.0...0.3.0
[0.2.0]: https://github.com/jeffpaul/daymark/compare/0.1.1...0.2.0
[0.1.1]: https://github.com/jeffpaul/daymark/compare/0.1.0...0.1.1
[0.1.0]: https://github.com/jeffpaul/daymark/releases/tag/0.1.0

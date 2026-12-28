# Suggest sites your friends follow or link to (issue #623)

Design, 2026-12-28. Status: waiting for Jeff's approval. Nothing is built.

## Summary

Explore's "Sites you might follow" list only knows about people who have
already reached out to your site. This adds two new reasons a site can be on
that list: two or more of the sites you follow also follow it, or two or more
of them have linked to it. That is how people find new blogs by word of
mouth. The bar is set high on purpose, so that a suggestion that does appear
is one you would almost certainly follow.

## Intent and why

Daymark's mission is to get more people reading and publishing on their own
sites. A reader's circle only grows if they hear about sites they don't know
yet, and today Daymark has no way to tell them. The posts and follow lists of
the sites they already follow are full of that signal.

Jeff's bar, in his words: "I'd prefer the recommendations to be strong, so
the looser the connection the worse." Two friends is the minimum, stricter is
welcome, and an empty list is better than a weak one. Success is that the
owner follows one more good site now and then, not that the list is full.

## What Jeff decided

- Build both sources: sites your friends **follow** and sites your friends
  **link to**.
- A site does **not** need to show up in both. Either source can qualify it.
- At least two friends, never one. One friend's reply or reblog on its own
  does not count (turned down on 2026-12-24).
- It stays on the existing "Sites you might follow" list on Explore, with the
  same Follow and "Not now" buttons, the same cap of five, and nothing ranked
  by popularity (the issue, and the #621 decision row).

Everything else below is the designer's call, marked "my call" where it is a
choice Jeff may want to change.

## Words used here

- **Friend**: a site this one follows that is active. Two followed feeds on
  the same host count as one friend.
- **Vouch**: one friend either follows a site or links to it.
- **Candidate**: a site that is not followed, is not this site, and has not
  been dismissed with "Not now".

## The rule

A candidate is suggested when **at least two different friends vouch for
it**, in any mix: two follow it, two link to it, or one follows it and one
links to it. (The mix counting is my call. Jeff's words were that a site need
not be in both sources. A follow is a tighter tie than a link, so a follow
plus a link is at least as strong as two links.)

The number two is a named constant with a filter, so the trial below can
raise it to three without a redesign.

### Source A: sites your friends follow

Some sites publish the list of sites they follow. Daymark does when "public
blogroll" is on (`Daymark_Blogroll`, `<link rel="blogroll">` pointing at an
OPML file), and other tools use the same link.

- For each friend, look on its home page for `<link rel="blogroll">`, fetch
  that file, and keep its entries: name, site address, feed address.
- Check a friend's list soon after the site is followed and then about once
  a week, a few friends per cron run, never while a screen loads.
- A friend with no published list simply vouches for nothing here.
- Only friends' own lists are read. Never the list of a site that isn't
  followed (no friends of friends of friends).
- A site from a friend's list still has to pass the check below before it
  is shown. Follow lists hold news sites, video channels and feeds that
  have since died, and the bar is the same whichever way a site got here.
- Limits (my calls): 1 MB per file, 500 entries per friend, nested groups
  flattened.

### Source B: sites your friends link to

- Note which sites a friend's post links to at the two moments Daymark
  already has the post's text in hand, so nothing extra is fetched:
  - **when the post arrives.** Today only a plain-text summary is kept and
    the links are thrown away
    (`Daymark_Subscription_Poller::maybe_ingest_item()`). Each source
    (`feed`, `jsonfeed`, `microformats`, `wordpress`, `friends`) has the
    post's HTML when it normalizes an item, whether or not it runs it
    through `Daymark_Subscription_Content_Sniffer::sniff()` today (the
    `microformats` source never does, and `feed` only without an
    enclosure), so every source has to hand the links on.
  - **when the full page is fetched** because the owner opened the post or
    scrolled near it (`fetch_full_content()`). Many feeds carry only a
    summary, so this is where those friends' links come from. The fuller
    set replaces the note made at arrival.
  No page is ever fetched just to read its links. (My call: this means a
  summary-only friend's links count only for posts the owner got near,
  which is an acceptable lean toward the friends they read.)
- The post a friend replies to, reblogs, likes or bookmarks
  (`interaction_url`) counts as a link to that site too.
- A link counts for one year from the post's date. A friend counts once per
  site however many times they link to it.
- **A link is to a page; the suggestion is the site.** The site is the
  link's host with any `www.` removed, at its front page. Nothing deeper.
  This is strict on purpose: a person who lives at a path on a shared host
  (a profile on a social server) is not suggested from links, because the
  host is not them.
- Links that never count:
  - to the friend's own host, to this site, or to a site already followed;
  - anything that is not `http` or `https`;
  - a link straight to a picture, video, audio or document file;
  - links inside the share, related-posts and post-navigation blocks. A
    fetched page already has these cut before its text is saved
    (`extract_body_html()`), so links are read from the text after that
    cut; a feed's own text does not carry them.
- Limit (my call): at most 50 different sites noted per post.

### The check before any site is shown

Most links go to YouTube, GitHub, Wikipedia, news sites and shops, and
follow lists hold some of the same. With no hand-kept list of platforms (the
issue rules that out), every candidate from either source must pass a
one-time check, run in the background the first time it reaches the bar:

1. Find its feed. A site from a friend's list uses the feed address the list
   gave; otherwise, or if that feed fails, look on the site's front page the
   same way "Find feeds" does in Follow a site. No working feed means the
   site is never shown. This removes most platforms and dead sites, and it
   is what lets the Follow button always work.
2. Read that feed once and turn the site down when it looks like a
   publication or a platform and not a person's site: its ten newest posts
   span less than three days, or they carry more than three different
   author names. (Both numbers are my calls, to be set by the trial.)
3. Keep the answer, the feed address and the site's name. A site turned
   down is not checked again for 90 days. At most three checks per cron
   run.

### Day one

- Source A works once the first weekly pass and the checks it leads to have
  run. That first pass starts within a day of updating.
- Source B starts from the day it ships. As a head start, a one-time
  catch-up reads the links from followed posts whose full text Daymark has
  already saved (those the owner opened or scrolled past), in small batches
  on cron.

## What the owner sees

The same section, last on Explore, shown only to someone who can follow
sites and only when there is something to suggest.

```
Sites you might follow
From people around your site and the sites you follow. Nothing here is ranked.

(E)  Elena Marsh
     elenamarsh.example
     Followed by Ana Ruiz and Sam Okafor
     [ Follow ]   Not now

(K)  Kitchen Notes
     kitchennotes.example
     Linked by Ana Ruiz, Sam Okafor and 1 other
     [ Follow ]   Not now

(T)  Tomas Lindqvist
     tomaslindqvist.example
     Followed by Ana Ruiz · Linked by Sam Okafor
     [ Follow ]   Not now
```

- **Reasons.** "Followed by …" and "Linked by …", each naming up to two
  friends by the name the People row uses, then "and N others". Existing
  reasons ("Follows you", "Replied to 3 of your Marks") share the row as
  they do today, in this order: Follows you, Followed by, Linked by, then
  the response reasons.
- A friend reason is shown only when the two-friend bar is met. A site that
  is on the list because it follows you does not also say "Linked by Ana"
  on the strength of one friend. (My call: one friend's name on a row would
  look like the looser rule Jeff turned down.)
- **The address opens the site** in a new tab (my call). These are sites
  the owner has never seen, and looking first is the natural step before
  following. It applies to every row.
- **Follow** opens the Follow a site sheet with the site's address filled
  in, as today. It must not end at "no feed found": when looking on the
  site's page finds nothing, the lookup falls back to the feed address the
  check kept. That address goes through the same safety checks as one a
  person typed.
- **Not now** hides the site for that person for good, as today, whatever
  the reason it was there and however it is identified later. Links know a
  site by its host, while followers and friends' lists know it by its full
  address, so: saying Not now to a row at a deeper address
  (`example.com/blog`) also hides that host's front page, and saying Not
  now to a front page hides every address on that host. It must not work
  the other way round on a shared host: hiding one person's profile must
  not hide another person on the same host. Dismissals already stored keep
  working, with no migration.
- **Order** stays "most recent first": the date is the newest link, or
  when the site first appeared in a friend's list. No ordering by how many
  friends vouch. The cap stays at five.
- The line under the heading changes from "From people already around your
  site." to "From people around your site and the sites you follow." (my
  wording). "Nothing here is ranked." stays.
- No new setting and no new screen.

## Goals

- A suggestion from these sources is one the owner would almost certainly
  follow.
- The Follow button on a suggested site never ends at "no feed found".
- Explore stays a local read: nothing is fetched from another site while it
  loads, and opening it costs one cheap read.
- Each row says plainly why it is there, with real names.

## Non-goals

- Suggestions from one friend alone, in any form.
- Ranking or ordering by popularity, trending, or anything from outside the
  owner's circle; a central service; a hand-kept list of platforms.
- A screen that shows which posts linked to a site.
- A Follow button on a friend's post that mentions a site.
- Pictures fetched for the rows (an initial is used, as today).
- A setting to tune any of this. One filter turns the whole feature off (no
  notes kept, no requests made).
- Anything in the Timeline, Notifications or push about suggestions.
- Showing the list to people who cannot follow sites.

## Anti-goals

Any of these makes it a failure even if it works:

- YouTube, a shop, a social network, a news firehose or Wikipedia showing
  up as a suggestion.
- A dismissed site coming back.
- Slower polling or a slower Explore.
- A request to another site that skips `Daymark_Subscription_Url_Guard` and
  `Daymark_Outbound_Guard`, or that isn't described in `readme.txt`.

## Constraints

- **Outbound requests.** Two new kinds, both from cron, both through the
  two guards with size limits: a friend's home page and follow-list file
  (weekly), and a candidate site's feed and, when needed, front page (once,
  when it reaches the bar). `readme.txt` must describe them: the first
  under "Sites you follow" in the FAQ entry "What does my site send to the
  sites I follow?", the second beside "Link previews and embeds", which
  already covers fetching a page a followed post links to. The FAQ is close to
  wordpress.org's word limit and the Plugin Check job fails when it is
  over, so the wording has to be short.
- **Unfollowing a friend** removes their vouches: their follow list is
  dropped and their posts' link notes go with the posts.
- **Following a suggested site** removes it from the list (already true).
- **Uninstall** removes everything this adds.
- **Translations.** Every new string is translatable with placeholders. The
  name lists are whole sentences per case (one name, two names, two names
  and a count with `_n()`), never joined pieces.
- **Records.** A new row in `docs/architecture-decisions.md`; the
  `GET /suggestions/sites` line and the Non-goals bullet about "Sites you
  might follow" in `CLAUDE.md` updated (friends' follows and links are
  still the owner's own circle, one step out); a changelog entry;
  before and after pictures on the PR.
- **Rate limits.** `GET /suggestions/sites` stays unlimited because it
  stays a local read.

## Approaches considered

1. **Links in friends' posts** (the issue as written, made strict). Most
   volume, since every post has links, but it starts empty and needs rules
   to keep platforms out.
2. **Sites friends follow** (published follow lists). The tightest tie, no
   platform noise, works on day one, but few sites publish a list.
3. **Both on one list.**

I recommended 1 with 2 to follow later. Jeff chose both, with either able to
qualify a site on its own. That is this design.

Dropped earlier: letting one friend's reply or reblog count alone (Jeff
turned it down as too loose), and counting any single link (the issue
already rules it out as noisy).

## Trial first

The issue asks for this, and Jeff's bar makes it a gate: **before any screen
work, run the rules against Jeff's real follows and show him what would be
suggested and what was turned down and why.** If the results don't meet the
bar, adjust the numbers (three friends, a tighter feed check) or stop.

How (my call): with the plugin's own code, not a separate script, so what
Jeff judges is what ships. The counting, the follow-list reader and the
check are built first with no screen, plus a way to print the outcome from
the command line: every site that would be suggested with its reasons, and
every site turned down with why. Jeff's follow-list export (Settings ->
Daymark -> Import / Export) is imported into his Local site (`wp71`), which
can reach those sites where the cloud sandbox cannot, the catch-up and the
checks are run, and the printout is what he reads. A feed carries only a
site's latest posts, so the trial shows how good the results are but
undercounts how many there would be after a year.

## Suggested order of work (my call)

1. The counting for both sources, the check, and the printout. No screen.
2. The trial on Jeff's Local site. Stop here, or change the numbers, if the
   results don't meet the bar.
3. The row reasons, the address link, the Not now and Follow changes, the
   readme and the records.

One draft PR, or two split after step 1, is the plan's choice. Nothing is
marked ready before the trial.

## Left to the builder

- Where the notes live. My suggestion: the linked sites as meta on the
  followed post (it survives pruning, which only clears the body, and goes
  when the post does); each friend's follow list keyed by its follow ID;
  and one small summary, rebuilt after a poll run and after a follow or
  unfollow, that `GET /suggestions/sites` reads.
- The exact merge of a site known by host (links) with one known by address
  (a friend's list). Use the existing rule in `Daymark_Site_Suggestions`:
  same host, and either is the front page or one sits above the other.
- The shape of the new reasons in the REST answer. Suggested:
  `{ kind: 'friends_follow' | 'friends_link', count, names: [up to two] }`.
- Cron hook names, batch sizes, and whether the weekly follow-list check
  shares a hook with the existing poller.
- Class and file layout, how each source hands the links on, and the form
  of the printout (a WP-CLI command or a function for `wp eval`).
- How the Not now rule above is stored.
- Tests: the counting rules, the follow-list reader, the feed check, the
  never-count list, unfollow and uninstall clean-up, and a browser test for
  the new row reasons.

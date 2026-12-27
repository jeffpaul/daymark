#!/usr/bin/env bash
#
# Checks that Daymark's strings are ready for translate.wordpress.org.
#
# Runs WP-CLI's string extractor (`wp i18n make-pot`, the same extractor
# wordpress.org uses to build the plugin's translation template) over the
# plugin's PHP and JavaScript, then fails when:
#
#   - the extractor prints any warning, such as a placeholder with no
#     "translators:" comment, or one string with two different comments;
#   - any translation call uses a text domain other than `daymark`, or none,
#     since those strings would never pick up Daymark's translations;
#   - any string says "subscribe" or "subscription" for following a site.
#     Daymark's word is "follow" everywhere (see CONTRIBUTING.md's "One
#     word for following a site"). ALLOWED_SUBSCRIBE below lists the few
#     strings that mean something else.
#
# Needs WP-CLI on PATH (or WP=/path/to/wp). Writes nothing to the repo.
#
# Usage: bin/check-i18n.sh

set -euo pipefail

cd "$(dirname "$0")/.."

WP="${WP:-wp}"
EXCLUDE="vendor,tests,docs,node_modules,bin,test-results,wp-hooks-docs"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

make_pot() {
	# PHP deprecation notices from WP-CLI's own bundled libraries are noise
	# on newer PHP versions, so only the extractor's own lines are kept.
	"$WP" i18n make-pot . "$1" --exclude="$EXCLUDE" "${@:2}" 2>&1 \
		| grep -v -e '^PHP Deprecated' -e '^Deprecated' -e '^$' || true
}

output="$(make_pot "$TMP/daymark.pot" --domain=daymark)"
echo "$output"

status=0

if grep -q '^Warning:' <<<"$output"; then
	echo "::error::The string extractor printed warnings (above). Fix them so translators see one clear comment per string."
	status=1
fi

make_pot "$TMP/all.pot" --ignore-domain >/dev/null

daymark_count="$(grep -c '^msgid "' "$TMP/daymark.pot" || true)"
all_count="$(grep -c '^msgid "' "$TMP/all.pot" || true)"

if [ "$daymark_count" != "$all_count" ]; then
	echo "::error::$((all_count - daymark_count)) string(s) use a text domain other than 'daymark' (or none):"
	diff <(grep '^msgid "' "$TMP/daymark.pot" | sort -u) <(grep '^msgid "' "$TMP/all.pot" | sort -u) | grep '^>' || true
	status=1
fi

# Strings that say "subscribe" and don't mean following a site: Jetpack's
# email subscribers, a browser's push subscription, a block search keyword,
# and a description that names a `daymark_subscription` row.
ALLOWED_SUBSCRIBE='subscriber|subscribed to your site|push subscription|daymark_subscription|^msgid "subscribe"$'

# A long string is wrapped onto lines that start with a quote, so those
# lines are read too. A .pot file's msgstr lines are all empty.
subscribe_strings="$(grep -E '^(msgid|msgid_plural) "|^"' "$TMP/daymark.pot" | grep -i 'subscri' | grep -Eiv "$ALLOWED_SUBSCRIBE" || true)"

if [ -n "$subscribe_strings" ]; then
	echo "::error::These strings say \"subscribe\" or \"subscription\". Daymark says \"follow\" (Following, Follow, Unfollow, a followed site, the sites you follow):"
	echo "$subscribe_strings"
	status=1
fi

echo "Found $daymark_count translatable strings."
exit "$status"

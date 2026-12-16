#!/usr/bin/env bash
# Build an installable plugin without committing generated runtime libraries.
# Usage: bash bin/build-dist.sh /tmp/daymark-dist
set -euo pipefail
cd "$(dirname "$0")/.."
destination=${1:?Usage: bash bin/build-dist.sh /tmp/daymark-dist}
if [ -d "$destination" ] && [ -n "$(ls -A "$destination")" ]; then
    echo "Distribution destination must be empty: $destination" >&2
    exit 1
fi
workdir=$(mktemp -d)
trap 'rm -rf "$workdir"' EXIT
mkdir -p "$workdir/daymark" "$workdir/runtime"
# Never copy a developer's possibly stale runtime into the release.
rsync -a --exclude-from=.distignore --exclude='.git' --exclude='/vendor/' ./ "$workdir/daymark/"
cp composer.json composer.lock "$workdir/runtime/"
composer install --working-dir="$workdir/runtime" --no-dev --no-interaction --prefer-dist --no-progress --no-scripts --no-plugins
# Package repository notes are not runtime files.
rm -f "$workdir/runtime/vendor/akirk/wp-app/AGENTS.md" "$workdir/runtime/vendor/akirk/wp-app/.gitattributes" "$workdir/runtime/vendor/akirk/wp-app/README.md"
mv "$workdir/runtime/vendor" "$workdir/daymark/vendor"
mkdir -p "$destination"
rsync -a "$workdir/daymark/" "$destination/"

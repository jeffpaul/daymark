# Dependencies held back

Updates deliberately not taken, and why, so the question isn't reopened
every release. Checked at each release (see CONTRIBUTING.md, "Releasing").

| Package | Current | Available | Why it's held back | Since |
|---------|---------|-----------|--------------------|-------|
| `phpunit/phpunit` (dev) | 9.6 | 13.x | WordPress's own PHPUnit test library (`wp-phpunit`, used through `bin/install-wp-tests.sh` and `yoast/phpunit-polyfills`) supports PHPUnit up to 9.x. A newer major would break the whole test suite until WordPress core supports it. | 0.19.0 |

Daymark bundles `akirk/wp-app` (^2.4) without namespace prefixing so WP Apps
share the framework registry and launcher integration across plugins. Its
runtime requirement lives in the root `composer.json`, with the exact
version recorded in `composer.lock`. Run `composer install` for development,
or `composer install --no-dev` for a source installation. Generated `vendor/`
files are ignored. `bin/build-dist.sh` installs production dependencies in a
temporary directory and includes that `vendor/` in the release ZIP.

wp-app owns the offline document, safe bootstrap, exact asset precaching, and
navigation fallback. Daymark adds push handlers through `worker_scripts` and
passes its REST URL through `worker_data`. Its extension preserves device push
tokens when retiring old Daymark caches and clears the current shell and token
at logout. Existing IndexedDB storage, uploads, and publishing queues remain
Daymark-owned.

Daymark registers screens and extensionless endpoints within one WpApp
namespace. Screen routes require `edit_posts`; the manifest is public, and
machine-fetched endpoints enforce their own JSON authentication responses.
No old endpoint aliases or legacy route redirects are registered.

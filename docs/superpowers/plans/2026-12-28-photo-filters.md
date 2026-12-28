# Photo Filters Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A person can give a photo one of eight looks from the composer's photo sheet, previewed on the phone and made on the site from the kept original.

**Architecture:** Each look is one recipe of GD-native steps, defined once in PHP. GD runs the steps; Imagick and the phone use the same recipe folded into colour matrices, which the app receives in its config. The look rides the existing crop and rotate path: the edit grows a `look` field, `media_edits` carries it on every save, and `Daymark_Image_Edit` makes it with two small subclasses of WordPress's image editors.

**Tech Stack:** PHP 8.2+, WordPress 7.1 (`WP_Image_Editor_GD`, `WP_Image_Editor_Imagick`), vanilla ES2020 in `assets/app.js` with `wp.i18n`, SVG colour filters, PHPUnit (`WP_UnitTestCase`), Playwright.

**Spec:** `docs/superpowers/specs/2026-12-28-photo-filters-design.md`. Read it first. Throwaway scripts that proved the approach are in `/mnt/project-files/photo-filters/harness/` (`looks.py` folds a recipe into matrices; `render.php` is a GD and Imagick sketch; `alpha.php` is the transparency sketch).

## Global Constraints

- Look ids, in display order: `original`, `vivid`, `warm`, `cool`, `bright`, `fade`, `bold`, `mono`. An edit with no `look`, or an unknown one, means `original`.
- Recipes are copied verbatim from the spec. Changing how a look looks is Jeff's call, not the builder's.
- Every renderer agrees with the recipe's own maths within 4 of 255 per channel.
- In code a look is a "look". The person-facing word is "Filter". Never name a symbol `filter` for this feature.
- A look that can't be made leaves the photo as it was and never blocks or delays a save.
- A see-through photo keeps every pixel's transparency and still takes the look, with GD and with Imagick.
- Text domain `daymark`, a `/* translators: */` comment before every string with a placeholder, `_n()` for counts, no joined strings. `bin/check-i18n.sh` passes.
- Logical CSS only (`inset-block-end`, `margin-inline`, never left/right). `bin/check-rtl-css.sh` passes.
- `assets/app.js` stays vanilla ES2020 with no build step. PHP follows WordPress Coding Standards (`composer phpcs`, `composer phpcs-tests`, `composer phpcompat`).
- Every commit ends with the trailers in CLAUDE.md's "commit attribution" section. Work stays on `claude/project-thread-7edjmz` (draft PR #674). Never merge.
- Running tests: CONTRIBUTING.md's Testing section. In the cloud sandbox, the project memory note `sandbox-browser-tests.md` has the working recipe, and `apt-get install -y php8.3-imagick` adds Imagick.

## Review Focus

1. **A second pick while a save is on its way.** The person picks Black and white, then Warm before the save answers, and the answer says Black and white was not made. Warm must stay. (Task 8.)
2. **An unknown or missing look.** An older queued save with no `look`, a photo cropped before this release, or an id this site doesn't know. All read as `original`, with no error and the crop kept. (Task 5.)
3. **A grayscale or 8-bit palette photo given a colour look.** It comes out tinted, never corrupted and never a fatal error. (Tasks 3 and 4.)
4. **A long translated name under a 56 point tile.** It is cut with an ellipsis and the row keeps its height. (Task 6.)
5. **"Use on every photo" on a Mark that also has a video.** The video is skipped, and the button is offered only for photos that can take a look. (Task 7.)

## File Structure

| File | Responsibility |
|------|----------------|
| `includes/class-image-looks.php` (new) | The recipes, tidying a look id, folding a recipe into matrices, the app's copy of them. No image work. |
| `includes/class-image-editor-gd.php` (new) | `WP_Image_Editor_GD` plus one method that runs a recipe, keeping transparency. |
| `includes/class-image-editor-imagick.php` (new) | `WP_Image_Editor_Imagick` plus the same method, using matrices. |
| `includes/class-image-edit.php` | The edit gains `look`; picks a look-capable editor; reports looks it could not make. |
| `includes/class-rest-controller.php` | A save's answer says which looks were not made. |
| `daymark.php` | Requires `class-image-looks.php`. The two editor files load only inside the `wp_image_editors` callback, after core's own editor classes. |
| `assets/app.js`, `assets/app.css` | The switch, the filter row, the preview, "every photo", dropping a look the site didn't make. |
| `tests/test-image-looks.php`, `tests/test-image-editor-looks.php` (new), `tests/test-image-edit.php`, `tests/e2e/daymark.spec.js` | Tests. |

Reference values used by several tasks, for the stronger recipes Jeff picked on 2026-12-28 (see the spec). Input pixels `A (200,120,40)`, `B (10,10,10)`, `C (250,250,250)`, `D (30,90,200)`; expected output per look:

| Look | A | B | C | D |
|------|---|---|---|---|
| vivid | 236,117,0 | 6,6,6 | 255,255,255 | 5,94,255 |
| warm | 225,117,24 | 11,6,0 | 255,249,198 | 34,87,157 |
| cool | 165,113,44 | 2,6,11 | 208,240,255 | 19,84,221 |
| bright | 224,151,61 | 27,27,27 | 255,255,255 | 52,125,229 |
| fade | 187,149,112 | 72,72,72 | 234,234,234 | 97,125,177 |
| bold | 202,101,9 | 0,0,0 | 255,255,255 | 0,55,191 |
| mono | 137,137,137 | 0,0,0 | 255,255,255 | 74,74,74 |

---

### Task 1: A page to check the preview in Safari on an iPhone

Not product code and not in the repository. It answers the spec's open risk before any app work.

**Files:**
- Create: `/mnt/project-files/photo-filters/iphone-check/index.html`
- Create: `/mnt/project-files/photo-filters/iphone-check/check.js`

**Interfaces:**
- Produces: Jeff's answer, "the pairs match" or not. Tasks 6 to 8 wait for it. Tasks 2 to 5 do not.

- [ ] **Step 1: Write `index.html`**, one self-contained file. It holds the seven looks' `segments` from `harness/looks.json`, one built-in sample photo as a data URL (`harness/coffee.jpg`), and a "Try one of your own photos" file input. For each look it shows a labelled pair: on the left an `<img>` whose **inline** `style.filter` is `url(#look-<id>)`, pointing at an `<svg>` in the page with one `<filter color-interpolation-filters="sRGB" x="0" y="0" width="100%" height="100%">` per look (`feColorMatrix type="matrix"` for a matrix segment, with alpha row `0 0 0 1 0`; `feComponentTransfer` with `feFuncR/G/B type="gamma"` for a gamma segment). On the right a `<canvas>` with the same segments applied to the pixels in JavaScript, clamping after each segment. The filter is set inline, not from a stylesheet, because that is how the app will set it (Task 6). Handlers use `addEventListener`.
- [ ] **Step 2: Write `check.js`**, a Playwright script that opens the page in headless Chromium, screenshots each pair's two tiles at device scale 1, and prints the largest per-channel difference per look.
- [ ] **Step 3: Run it.** `NODE_PATH=/opt/node-tools/node_modules node check.js`. Expected: every look reports a difference of 4 or less.
- [ ] **Step 4: Publish the page as an artifact** (read the artifact tool's `pages` guide first) and give Jeff the link with one ask: open it on the iPhone, and say whether each left and right picture match, with the built-in photo and with one of his own.
- [ ] **Step 5: Gate.** If Jeff reports a mismatch or a blank picture, stop the app tasks and bring the canvas fallback to him as the spec says. Do not swap quietly.

### Task 2: The recipes

**Files:**
- Create: `includes/class-image-looks.php`
- Modify: `daymark.php` (require it beside `class-image-edit.php`)
- Test: `tests/test-image-looks.php`

**Interfaces:**
- Produces:
  - `Daymark_Image_Looks::NONE = 'original'`
  - `Daymark_Image_Looks::RECIPES`: `array<string, array<int, array>>`, keys in display order `vivid, warm, cool, bright, fade, bold, mono`, each step an array such as `array( 'vivid', 14, -20 )`, values from the spec's table.
  - `sanitize( $raw ): string`, a known id or `'original'`.
  - `steps( string $look ): array`, the recipe, `array()` for `original` or unknown.
  - `fold( array $steps ): array`, a list of `array( 'matrix', float[3][4] )` and `array( 'gamma', float $exponent )` where the exponent is `1 / g`. Values rounded to 6 places.
  - `segments( string $look ): array`, which is `fold( steps( $look ) )`.
  - `app_config(): array`, a list of `array( 'id' => string, 'segments' => array )` for the seven looks.

- [ ] **Step 1: Write the failing tests**

```php
public function test_a_look_is_tidied_to_a_known_id(): void {
	$this->assertSame( 'vivid', Daymark_Image_Looks::sanitize( 'vivid' ) );
	$this->assertSame( 'original', Daymark_Image_Looks::sanitize( 'sepia' ) );
	$this->assertSame( 'original', Daymark_Image_Looks::sanitize( array( 'vivid' ) ) );
	$this->assertSame( 'original', Daymark_Image_Looks::sanitize( null ) );
}

public function test_looks_are_listed_in_display_order(): void {
	$this->assertSame( array( 'vivid', 'warm', 'cool', 'bright', 'fade', 'bold', 'mono' ), array_keys( Daymark_Image_Looks::RECIPES ) );
	$this->assertSame( array(), Daymark_Image_Looks::steps( 'original' ) );
	$this->assertSame( array( array( 'gray', 100 ), array( 'contrast', -12 ) ), Daymark_Image_Looks::steps( 'mono' ) );
}

public function test_a_recipe_folds_into_matrices(): void {
	$vivid = Daymark_Image_Looks::segments( 'vivid' );
	$this->assertCount( 1, $vivid );
	$this->assertSame( 'matrix', $vivid[0][0] );
	$this->assertEqualsWithDelta( array( 1.360161, -0.245934, -0.047762, -0.017546 ), $vivid[0][1][0], 0.00001 );
	$this->assertEqualsWithDelta( array( -0.125271, -0.245934, 1.43767, -0.017546 ), $vivid[0][1][2], 0.00001 );

	$bright = Daymark_Image_Looks::segments( 'bright' );
	$this->assertSame( array( 'gamma', 'matrix' ), array_column( $bright, 0 ) );
	$this->assertEqualsWithDelta( 1 / 1.4, $bright[0][1], 0.00001 );
	$this->assertSame( array(), Daymark_Image_Looks::segments( 'original' ) );
	$this->assertSame( $vivid, Daymark_Image_Looks::fold( Daymark_Image_Looks::steps( 'vivid' ) ) );
}

public function test_the_app_gets_every_look(): void {
	$config = Daymark_Image_Looks::app_config();
	$this->assertSame( array_keys( Daymark_Image_Looks::RECIPES ), array_column( $config, 'id' ) );
	$this->assertSame( Daymark_Image_Looks::segments( 'fade' ), $config[4]['segments'] );
}
```

- [ ] **Step 2: Run them.** `composer test -- --filter Test_Image_Looks`. Expected: FAIL, class not found.
- [ ] **Step 3: Implement the class.** Folding: each step is `c' = A·c + o` with `L = (0.299, 0.587, 0.114)`, `p = pct / 100`, `K = ((100 - k) / 100)²`. `gray`: `A = (1-p)·I + p·[L;L;L]`, `o = 0`. `vivid(pct, k)`: `A = K·((1-p)·I - p·[L;L;L])`, `o = K·p + 0.5·(1-K)`. `tint`: `A = diag(R,G,B)/255`, `o = 0`. `contrast`: `A = K·I`, `o = 0.5·(1-K)`. `offset`: `A = I`, `o = (R,G,B)/255`. Compose a run of steps as `A = A_step·A`, `o = A_step·o + o_step`. A `gamma` step closes the current matrix and adds `array( 'gamma', 1 / g )`.
- [ ] **Step 4: Run them.** Expected: PASS.
- [ ] **Step 5: Commit.** `git add includes/class-image-looks.php daymark.php tests/test-image-looks.php` and commit "Add the photo look recipes".

### Task 3: Making a look with GD

**Files:**
- Create: `includes/class-image-editor-gd.php`
- Test: `tests/test-image-editor-looks.php`

**Interfaces:**
- Consumes: `Daymark_Image_Looks::steps()`.
- Produces: `class Daymark_Image_Editor_GD extends WP_Image_Editor_GD` with
  - `public static function test( $args = array() )`: the parent's test, and `imagefilter`, `imagecopymerge`, `imagegammacorrect`, `imagelayereffect` exist and `IMG_EFFECT_MULTIPLY` is defined.
  - `public function daymark_look( array $steps )`: `true`, or a `WP_Error` (code `daymark_look_failed`) with the image left as it was.

- [ ] **Step 1: Write the failing tests.** The test file requires core's `class-wp-image-editor.php` and `class-wp-image-editor-gd.php` from `ABSPATH . WPINC`, then the new file. `const INPUT` is the four input pixels of the reference table, `array( array( 200, 120, 40 ), array( 10, 10, 10 ), array( 250, 250, 250 ), array( 30, 90, 200 ) )`. Helpers: `strip_png( array $colors, array $alphas = array() ): string` writes a true-colour PNG of 8 by 8 blocks, one per colour, with GD alpha 0 to 127 per block; `palette_png( int $gray ): string` writes an 8-bit palette PNG of one gray; `temp_png(): string` returns a fresh temp path ending `.png`; `pixels( string $path ): array` returns each block's centre as `array( r, g, b, alpha )`. A data provider `looks()` yields each row of the reference table.

```php
/** @dataProvider looks */
public function test_gd_makes_each_look( string $look, array $expected ): void {
	$editor = new Daymark_Image_Editor_GD( $this->strip_png( self::INPUT ) );
	$this->assertTrue( $editor->load() );
	$this->assertTrue( $editor->daymark_look( Daymark_Image_Looks::steps( $look ) ) );
	$saved = $editor->save( $this->temp_png() );
	foreach ( $this->pixels( $saved['path'] ) as $i => $pixel ) {
		$this->assertEqualsWithDelta( $expected[ $i ], array_slice( $pixel, 0, 3 ), 4, "$look block $i" );
	}
}

public function test_gd_keeps_transparency(): void {
	$editor = new Daymark_Image_Editor_GD( $this->strip_png( self::INPUT, array( 0, 127, 64, 0 ) ) );
	$editor->load();
	$this->assertTrue( $editor->daymark_look( Daymark_Image_Looks::steps( 'vivid' ) ) );
	$saved  = $editor->save( $this->temp_png() );
	$pixels = $this->pixels( $saved['path'] );
	$this->assertEqualsWithDelta( array( 0, 127, 64, 0 ), array_column( $pixels, 3 ), 1 );
	$this->assertEqualsWithDelta( array( 219, 120, 21 ), array_slice( $pixels[0], 0, 3 ), 4 );
	$this->assertEqualsWithDelta( array( 18, 93, 229 ), array_slice( $pixels[3], 0, 3 ), 4 );
}

public function test_gd_tints_a_palette_photo(): void {
	// An 8-bit palette PNG of one mid gray, (128,128,128).
	$editor = new Daymark_Image_Editor_GD( $this->palette_png( 128 ) );
	$editor->load();
	$this->assertTrue( $editor->daymark_look( Daymark_Image_Looks::steps( 'warm' ) ) );
	$pixel = $this->pixels( $editor->save( $this->temp_png() )['path'] )[0];
	$this->assertGreaterThan( $pixel[2] + 10, $pixel[0] ); // Red above blue: it is tinted.
}

public function test_gd_refuses_a_step_it_does_not_know(): void {
	$editor = new Daymark_Image_Editor_GD( $this->strip_png( self::INPUT ) );
	$editor->load();
	$this->assertWPError( $editor->daymark_look( array( array( 'blur', 3 ) ) ) );
	$this->assertSame( array( 200, 120, 40 ), array_slice( $this->pixels( $editor->save( $this->temp_png() )['path'] )[0], 0, 3 ) );
}
```

- [ ] **Step 2: Run them.** `composer test -- --filter Test_Image_Editor_Looks`. Expected: FAIL, class not found.
- [ ] **Step 3: Implement the class.** Validate every step before touching the image. Convert a palette image to true colour first. Steps: `gray` blends a grayscale copy with `imagecopymerge` at `pct`; `vivid` blends a grayscale then negated copy at `pct`, then `IMG_FILTER_CONTRAST` with `k`; `tint` fills the image with the colour under `IMG_EFFECT_MULTIPLY`; `contrast` and `offset` are `IMG_FILTER_CONTRAST` and `IMG_FILTER_COLORIZE`; `gamma` is `imagegammacorrect( $image, 1.0, $g )`. Transparency: when the image has any, run the steps on a copy with the transparency dropped, then write each pixel's original alpha back (`harness/alpha.php` shows both the exact test and the write-back). Leave alpha blending off and alpha saving on afterwards, as the parent's `load()` does.
- [ ] **Step 4: Run them.** Expected: PASS.
- [ ] **Step 5: Commit** "Make a photo look with GD".

### Task 4: Making a look with Imagick

**Files:**
- Create: `includes/class-image-editor-imagick.php`
- Modify: `.github/workflows/tests.yml` (the PHPUnit matrix job's `extensions: mysqli, gd` becomes `mysqli, gd, imagick`; leave the other three jobs alone)
- Test: `tests/test-image-editor-looks.php`

**Interfaces:**
- Consumes: `Daymark_Image_Looks::fold( array $steps ): array` (Task 2), since the method is handed steps.
- Produces: `class Daymark_Image_Editor_Imagick extends WP_Image_Editor_Imagick` with the same `test()` (parent's test, and `Imagick::colorMatrixImage` and `gammaImage` exist) and `daymark_look( array $steps )` contract as Task 3.

- [ ] **Step 1: Write the failing tests.** The same three behaviours as Task 3 through this class: `test_imagick_makes_each_look` (same provider, same delta of 4), `test_imagick_keeps_transparency` (alphas compared within 1, since Imagick stores 16 bits), and `test_imagick_tints_a_grayscale_photo` (a grayscale JPEG of mid gray given `warm` comes out with red above blue by more than 10). Each starts with `if ( ! extension_loaded( 'imagick' ) ) { $this->markTestSkipped( 'Imagick is not loaded.' ); }`.
- [ ] **Step 2: Run them** with Imagick loaded. Expected: FAIL, class not found.
- [ ] **Step 3: Implement the class.** Convert a grayscale or CMYK image to sRGB first. A matrix segment is `colorMatrixImage` with a 6 by 6 matrix: rows red, green, blue carry the three coefficients in columns 0 to 2 and the offset in column 5; the other rows are identity. A gamma segment is `gammaImage( 1 / $exponent )`. On any `ImagickException`, return the `WP_Error` and leave the image as it was (work on a clone and swap it in on success).
- [ ] **Step 4: Run them**, then the whole PHPUnit suite with Imagick loaded. Expected: PASS. If an existing test fails only because Imagick is now loaded, fix the test so it states its own precondition. Do not skip it.
- [ ] **Step 5: Commit** "Make a photo look with Imagick".

### Task 5: The edit carries a look

**Files:**
- Modify: `includes/class-image-edit.php`, `includes/class-rest-controller.php` (`create_mark()`, `update_mark()`)
- Test: `tests/test-image-edit.php`

**Interfaces:**
- Consumes: Tasks 2 to 4.
- Produces:
  - `Daymark_Image_Edit::sanitize( $raw ): array{shape: string, rotate: int, look: string}`
  - `Daymark_Image_Edit::look_editors( array $editors ): array`, the `wp_image_editors` callback. It requires the two editor files, then maps each class in the site's list: a class that is or extends `WP_Image_Editor_Imagick` becomes `Daymark_Image_Editor_Imagick`, one that is or extends `WP_Image_Editor_GD` becomes `Daymark_Image_Editor_GD`, anything else is dropped. Added only around Daymark's own editor calls and removed straight after.
  - `Daymark_Image_Edit::lookable_types(): string[]`, the editable types whose editor, chosen through `look_editors()`, supports `rotate`, `crop`, `save` and `daymark_look`.
  - `Daymark_Image_Edit::can_look( int $attachment_id ): bool`
  - `Daymark_Image_Edit::app_config(): array{types: string[], lookTypes: string[], looks: array}`; `looks` is `Daymark_Image_Looks::app_config()` when `lookTypes` is not empty, else `array()`.
  - `Daymark_Image_Edit::describe()` gains `'lookable' => bool`, and its `edit` gains `look`.
  - `Daymark_Image_Edit::looks_not_made(): int[]`, the attachment ids from the last `apply_map()` whose look afterwards is not the look that was asked for. `apply_map()` empties it first.
  - Save answers (`POST /marks`, `POST/PUT /marks/{id}`) gain `looks_not_made`: `int[]`.
  - `_daymark_image_edit` gains `look`.

Behaviour to build: the edit order is rotate, crop, look, one save. "No edit" now also needs `look === 'original'`, and "same edit" also compares the look. A look asked of a photo that can't take one: make the shape and turn, store `look => 'original'`, and report the id. A look that fails inside the editor fails the whole edit and reports the id.

- [ ] **Step 1: Update the existing tests** that compare a tidied edit or a described edit so they expect `'look' => 'original'`.
- [ ] **Step 2: Write the failing tests** (helpers `draft_with_photo()`, `save_with_edit()`, `size_of()` and `color_at()` exist; add `rgb_at( int $attachment_id, int $x, int $y ): array`).

```php
public function test_an_edit_is_tidied_to_a_known_look(): void {
	$this->assertSame( 'vivid', Daymark_Image_Edit::sanitize( array( 'look' => 'vivid' ) )['look'] );
	$this->assertSame( 'original', Daymark_Image_Edit::sanitize( array( 'look' => 'sepia' ) )['look'] );
	$this->assertSame( 'original', Daymark_Image_Edit::sanitize( array( 'shape' => 'square' ) )['look'] );
}

public function test_a_look_changes_the_photo_and_original_puts_it_back(): void {
	list( $post_id, $photo ) = $this->draft_with_photo();
	$before                  = get_attached_file( $photo );

	$this->save_with_edit( $post_id, $photo, array( 'look' => 'mono' ) );
	list( $r, $g, $b ) = $this->rgb_at( $photo, 100, 100 ); // Was pure red.
	$this->assertEqualsWithDelta( $r, $g, 2 );
	$this->assertEqualsWithDelta( $r, $b, 2 );
	$this->assertSame( array( 400, 200 ), $this->size_of( $photo ) );
	$this->assertSame( array(), Daymark_Image_Edit::looks_not_made() );

	$this->save_with_edit( $post_id, $photo, array( 'look' => 'original' ) );
	$this->assertSame( $before, get_attached_file( $photo ) );
	$this->assertSame( 'red', $this->color_at( $photo, 100, 100 ) );
}

public function test_a_look_is_made_after_the_crop(): void {
	list( $post_id, $photo ) = $this->draft_with_photo();
	$this->save_with_edit( $post_id, $photo, array( 'shape' => 'square', 'look' => 'mono' ) );
	$this->assertSame( array( 200, 200 ), $this->size_of( $photo ) );
	list( $r, $g ) = $this->rgb_at( $photo, 50, 100 );
	$this->assertEqualsWithDelta( $r, $g, 2 );
}

public function test_a_second_look_starts_from_the_original(): void {
	list( $post_id, $photo ) = $this->draft_with_photo();
	$this->save_with_edit( $post_id, $photo, array( 'look' => 'mono' ) );
	$this->save_with_edit( $post_id, $photo, array( 'look' => 'warm' ) );
	list( $r, , $b ) = $this->rgb_at( $photo, 100, 100 );
	$this->assertGreaterThan( $b + 100, $r ); // Red again, not gray made warm.
}

public function test_same_look_again_leaves_the_file_alone(): void {
	list( $post_id, $photo ) = $this->draft_with_photo();
	$this->save_with_edit( $post_id, $photo, array( 'look' => 'mono' ) );
	$file = get_attached_file( $photo );
	$this->save_with_edit( $post_id, $photo, array( 'look' => 'mono' ) );
	$this->assertSame( $file, get_attached_file( $photo ) );
}

public function test_a_sites_choice_of_image_library_is_respected(): void {
	$this->assertSame( array( 'Daymark_Image_Editor_GD' ), Daymark_Image_Edit::look_editors( array( 'WP_Image_Editor_GD' ) ) );
	$this->assertSame( array(), Daymark_Image_Edit::look_editors( array( 'Some_Other_Editor' ) ) );
}

public function test_a_photo_cropped_before_looks_existed_keeps_its_crop(): void {
	list( $post_id, $photo ) = $this->draft_with_photo();
	$this->save_with_edit( $post_id, $photo, array( 'shape' => 'square' ) );
	$stored = get_post_meta( $photo, Daymark_Image_Edit::META, true );
	unset( $stored['look'] );
	update_post_meta( $photo, Daymark_Image_Edit::META, wp_slash( $stored ) );

	$this->assertSame( array( 'shape' => 'square', 'rotate' => 0, 'look' => 'original' ), Daymark_Image_Edit::describe( $photo )['edit'] );
	$this->save_with_edit( $post_id, $photo, array( 'shape' => 'square', 'look' => 'nonsense' ) );
	$this->assertSame( array( 200, 200 ), $this->size_of( $photo ) );
	$this->assertSame( array(), Daymark_Image_Edit::looks_not_made() );
}

public function test_a_look_the_site_cannot_make_is_reported(): void {
	list( $post_id, $photo ) = $this->draft_with_photo();
	$before                  = get_attached_file( $photo );
	add_filter( 'wp_image_editors', '__return_empty_array' );
	$this->save_with_edit( $post_id, $photo, array( 'look' => 'mono' ) );
	remove_filter( 'wp_image_editors', '__return_empty_array' );

	$this->assertSame( array( $photo ), Daymark_Image_Edit::looks_not_made() );
	$this->assertSame( $before, get_attached_file( $photo ) );
}

public function test_the_app_is_told_what_can_take_a_look(): void {
	$config = Daymark_Image_Edit::app_config();
	$this->assertContains( 'image/png', $config['lookTypes'] );
	$this->assertSame( array( 'vivid', 'warm', 'cool', 'bright', 'fade', 'bold', 'mono' ), array_column( $config['looks'], 'id' ) );

	list( , $photo ) = $this->draft_with_photo();
	$this->assertTrue( Daymark_Image_Edit::describe( $photo )['lookable'] );
}
```

Also: `test_a_save_answers_with_looks_not_made` dispatches `POST /daymark/v1/marks/{id}` as the author with `media_edits` naming `mono` and asserts the answer's `looks_not_made` is `array()`, then `array( $photo )` with editors emptied as above. Extend the existing camera-details test and the GIF test with a look (`details survive`, `can_look()` is false for a GIF).

- [ ] **Step 3: Run them.** `composer test -- --filter Test_Image_Edit`. Expected: the new tests FAIL.
- [ ] **Step 4: Implement** the Produces list and the behaviour paragraph above.
- [ ] **Step 5: Run** `composer test -- --filter 'Test_Image'`, then the whole suite. Expected: PASS.
- [ ] **Step 6: Commit** "Carry a look through the photo edit".

### Task 6: The Filter / Shape switch, the filter row and the preview

Starts once Jeff has confirmed Task 1.

**Files:**
- Modify: `assets/app.js` (`mediaEditOf()`, `turnedClass()`'s neighbours, `CreateScreen.canEditPhoto()`'s neighbours, `stripItemMarkup()`, `patchTile()`, `MediaSheet`), `assets/app.css`
- Create: `tests/e2e/fixtures/test-image-color.png` (64 by 64, left half `255,0,0`, right half `0,0,255`)
- Test: `tests/e2e/daymark.spec.js`

**Interfaces:**
- Consumes: `config.imageEdit.looks`, `config.imageEdit.lookTypes`, a media item's `lookable` and `edit.look` (Task 5).
- Produces:
  - `mediaEditOf( ref )` returns `{ shape, rotate, look }`; `look` is an id present in `config.imageEdit.looks`, else `'original'`.
  - `lookStyle( ref ): string`, `'url(#daymark-look-<id>)'` or `''`. Always set as an **inline** `filter` style (in markup and through `element.style.filter`), never from `app.css`, so the reference resolves against the page in every browser.
  - `ensureLookFilters(): void`, which adds one hidden `<svg id="daymark-look-filters">` to `document.body` the first time, with a `<filter id="daymark-look-<id>">` per look built from its segments as in Task 1.
  - `lookName( id )` and `lookShortName( id )`: Original, Vivid, Warm, Cool, Bright, Fade, Bold, Black and white; the short name differs only for `mono`, "B&W". Each through `_x()` with the context "photo filter name".
  - `CreateScreen.canFilterPhoto( item ): boolean`: an image, `config.imageEdit.looks` is not empty, and `item.ref.lookable === true` for a photo already on the Mark or the file's type is in `lookTypes` for a new pick.
  - `MediaSheet.tab`: `'filter'` or `'shape'`. `MediaSheet.show( key, opener, keepTab = false )` sets it to `'filter'` unless `keepTab`; `step()` and `refresh()` keep it.
  - Markup the tests rely on: the switch's two buttons `[data-edit-tab="filter"]` and `[data-edit-tab="shape"]` with `aria-pressed`; the filter row `[data-sheet-looks]` with `role="group"` and the accessible name "Filter"; one `button[data-edit-look="<id>"]` per look with `aria-pressed`, the full name as its accessible name, an `<img alt="">` tile and the short name as visible text; the shape row keeps `[data-sheet-edit]` and everything inside it.
  - Announcements through `MediaSheet.say()`: `"%s filter on."` with the look's name, and `"Filter removed."` for Original.

Layout: the switch sits where the shape row is. The inactive row has the `hidden` attribute. A photo that passes `canEditPhoto()` but not `canFilterPhoto()` gets today's shape row and no switch. Tiles are 56 points square with the name under them at 13 points, the row scrolls sideways with part of the next tile showing, the pressed tile has an accent outline, and a name is cut with an ellipsis at the tile's width. Tiles and the preview follow the photo's rotation. `.daymark-mediasheet__actions` is pinned to the bottom of the sheet.

- [ ] **Step 1: Write the failing browser tests** in `tests/e2e/daymark.spec.js`, beside the crop and rotate test. Update that test to tap `[data-edit-tab="shape"]` before it uses the shape row, and to expect `look: 'original'` in the saved edit.

```js
test('photo sheet: Filter and Shape share one row', async ({ page }) => {
	// Two photos on a draft, then:
	await openMediaSheet(page);
	await expect(page.locator('[data-edit-tab="filter"]')).toHaveAttribute('aria-pressed', 'true');
	await expect(page.getByRole('group', { name: 'Filter' }).getByRole('button')).toHaveCount(8);
	await expect(page.getByRole('group', { name: 'Shape' })).toBeHidden();
	await expect(page.locator('[data-sheet-done]')).toBeInViewport({ ratio: 1 });
	for (const id of ['vivid', 'warm', 'cool', 'bright', 'fade', 'bold', 'mono']) {
		await expect(page.locator(`#daymark-look-${id}`)).toHaveCount(1);
	}
	await page.locator('[data-edit-tab="shape"]').click();
	await expect(page.getByRole('group', { name: 'Shape' })).toBeVisible();
	await expect(page.getByRole('group', { name: 'Filter' })).toBeHidden();
	await page.locator('[data-sheet-next]').click();
	await expect(page.locator('[data-edit-tab="shape"]')).toHaveAttribute('aria-pressed', 'true');
	await page.locator('[data-sheet-done]').click();
	await openMediaSheet(page);
	await expect(page.locator('[data-edit-tab="filter"]')).toHaveAttribute('aria-pressed', 'true');
});

test('photo sheet: a filter changes the saved photo, and Original puts it back', async ({ page }) => {
	// One photo, tests/e2e/fixtures/test-image-color.png, saved on a draft. savedPixel()
	// reads the centre-left pixel of the file the site serves, through a canvas.
	await openMediaSheet(page);
	const mono = page.getByRole('button', { name: 'Black and white' });
	await mono.click();
	await expect(mono).toHaveAttribute('aria-pressed', 'true');
	await expect(mono).toHaveText('B&W');
	await expect(page.locator('[data-sheet-live]')).toHaveText('Black and white filter on.');
	await expect(page.locator('[data-sheet-preview]')).toHaveAttribute('style', /daymark-look-mono/);
	await expect(page.locator('.daymark-strip__thumb').first()).toHaveAttribute('style', /daymark-look-mono/);
	await page.locator('[data-sheet-done]').click();
	await expect.poll(async () => { const [r, g, b] = await savedPixel(); return Math.abs(r - g) + Math.abs(r - b); }, { timeout: 20000 }).toBeLessThan(6);
	const saved = await findMarkByCaption(page, caption);
	expect(saved.media[0].edit).toEqual({ shape: 'original', rotate: 0, look: 'mono' });

	await page.goto(`/daymark?daymark_draft=${saved.id}#create`);
	await expect(page.locator('.daymark-strip__thumb').first()).toHaveAttribute('style', /daymark-look-mono/);
	await openMediaSheet(page);
	await expect(page.locator('[data-edit-look="mono"]')).toHaveAttribute('aria-pressed', 'true');
	await page.locator('[data-edit-look="original"]').click();
	await expect(page.locator('[data-sheet-live]')).toHaveText('Filter removed.');
	await page.locator('[data-sheet-done]').click();
	await expect.poll(async () => (await savedPixel())[0] - (await savedPixel())[2], { timeout: 20000 }).toBeGreaterThan(200);
});

test('photo sheet: a site that cannot make filters shows the shape row alone', async ({ page }) => {
	// An init script, added before the page loads, sets imageEdit.looks and imageEdit.lookTypes to [].
	await openMediaSheet(page);
	await expect(page.locator('[data-edit-tab]')).toHaveCount(0);
	await expect(page.getByRole('group', { name: 'Shape' })).toBeVisible();
});

test('photo sheet: a long filter name is cut, not wrapped', async ({ page }) => {
	await openMediaSheet(page);
	const look = page.locator('[data-edit-look="vivid"]');
	const height = (await look.boundingBox()).height;
	await look.locator('span').evaluate((el) => { el.textContent = 'Außergewöhnlich lebendig'; });
	const box = await look.boundingBox();
	expect(box.width).toBeLessThanOrEqual(72);
	expect(box.height).toBe(height);
});
```

- [ ] **Step 2: Run them.** Expected: FAIL (no `[data-edit-tab]`).
- [ ] **Step 3: Implement** the Produces list and the layout paragraph.
- [ ] **Step 4: Run** the four tests and the crop and rotate test. Expected: PASS. Run `bin/check-i18n.sh` and `bin/check-rtl-css.sh`. Expected: both pass.
- [ ] **Step 5: Commit** "Add the Filter / Shape switch and the filter row".

### Task 7: "Use on every photo"

**Files:**
- Modify: `assets/app.js` (`MediaSheet`), `assets/app.css`
- Test: `tests/e2e/daymark.spec.js`

**Interfaces:**
- Consumes: `CreateScreen.canFilterPhoto()`, `mediaEditOf()`, `lookName()` (Task 6).
- Produces: a text button `[data-edit-look-all]` under the filter row, labelled `"Use %s on every photo"` with this photo's look name. It is shown only when another item on the Mark passes `canFilterPhoto()` and has a different look. Tapping it gives every such photo this photo's look, updates their thumbnails, schedules an autosave, hides the button, and announces `"%s is on every photo."`, or `"Filter removed from every photo."` for Original.

- [ ] **Step 1: Write the failing test.**

```js
test('photo sheet: one tap puts a filter on every photo, and skips a video', async ({ page }) => {
	// Two photos and tests/e2e/fixtures/test-video.mp4 on a draft; all three saved.
	await openMediaSheet(page);
	await expect(page.locator('[data-edit-look-all]')).toBeHidden();
	await page.locator('[data-edit-look="vivid"]').click();
	const all = page.locator('[data-edit-look-all]');
	await expect(all).toHaveText('Use Vivid on every photo');
	const request = page.waitForRequest((r) => /\/marks\/\d+$/.test(new URL(r.url()).pathname) && (r.postData() || '').includes('media_edits'));
	await all.click();
	await expect(all).toBeHidden();
	await expect(page.locator('[data-sheet-live]')).toHaveText('Vivid is on every photo.');
	await expect(page.locator('.daymark-strip__thumb[style*="daymark-look-vivid"]')).toHaveCount(2);
	const edits = JSON.parse(/name="media_edits"\r\n\r\n([^\r]+)/.exec((await request).postData())[1]);
	expect(Object.values(edits).map((edit) => edit.look)).toEqual(['vivid', 'vivid']);
});
```

Add to the first test of Task 6 one line: with a single photo, `[data-edit-look-all]` stays hidden after a pick.

- [ ] **Step 2: Run it.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run it.** Expected: PASS.
- [ ] **Step 5: Commit** "Offer a filter for every photo on a Mark".

### Task 8: Dropping a look the site did not make

**Files:**
- Modify: `assets/app.js` (`runAutosave()`, `notePublishSaved()`)
- Test: `tests/e2e/daymark.spec.js`

**Interfaces:**
- Consumes: a save answer's `looks_not_made` (Task 5); the payload that was sent (`payload.existingEdits`, `payload.newFiles[].edit` with `attachmentId`).
- Produces: `dropLooksNotMade( ids: number[], payload ): number`. For each id it finds the composer's photo (a Mark photo by `id`, a new pick by `uploadedId`). If that photo's look is still the look the payload sent, it sets the look to `'original'`, updates the thumbnail and an open sheet, and counts it. A photo whose look has changed since is left alone. `runAutosave()` calls it for an answer that was not queued, and when the count is above zero adds `_n( "The filter couldn't be added to %d photo.", "The filter couldn't be added to %d photos.", count )` to `[data-create-status]`, joined to what is there as `removeRefusedFile()` does. `notePublishSaved()` appends the same sentence to "Published." from `response.looks_not_made.length`.

- [ ] **Step 1: Write the failing tests.** Both add a `page.route()` for `**/wp-json/daymark/v1/marks/*` **before** the page loads (a late route can miss requests once the service worker controls the page). The route fetches the real answer and, when the request carries `media_edits` with a look, adds every such id to `looks_not_made`.

```js
test('composer: a filter the site could not make is dropped from the preview', async ({ page }) => {
	await openMediaSheet(page);
	await page.locator('[data-edit-look="mono"]').click();
	await page.locator('[data-sheet-done]').click();
	await expect(page.locator('[data-create-status]')).toHaveText("The filter couldn't be added to 1 photo.");
	await expect(page.locator('.daymark-strip__thumb').first()).not.toHaveAttribute('style', /daymark-look/);
});

test('composer: a filter picked while a save is on its way is kept', async ({ page }) => {
	// The route also waits 1500 ms before answering.
	await openMediaSheet(page);
	await page.locator('[data-edit-look="mono"]').click();
	await page.waitForRequest((r) => (r.postData() || '').includes('"look":"mono"'));
	await page.locator('[data-edit-look="warm"]').click();
	await page.waitForResponse((r) => /\/marks\/\d+$/.test(new URL(r.url()).pathname));
	await expect(page.locator('[data-sheet-preview]')).toHaveAttribute('style', /daymark-look-warm/);
});
```

- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run them.** Expected: PASS.
- [ ] **Step 5: Commit** "Drop a filter from the preview when the site could not make it".

### Task 9: Measure, document, and ready the pull request

**Files:**
- Modify: `CHANGELOG.md`, `readme.txt` (through `bin/sync-changelog.sh`, plus the feature list near line 28), `README.md` (the matching list near line 95), `docs/architecture-decisions.md`, `CLAUDE.md` (the `_daymark_image_edit` line of the content model)
- Create: `.github/pr-media/pr674/` screenshots

- [ ] **Step 1: Measure a ten-photo save.** On the scratch site, make a draft with ten 2560 by 1920 JPEGs, then one save that names `vivid` for all ten. Time it with GD only and with Imagick. Expected: under 20 seconds each on the sandbox. If either is over, stop and report the numbers; how to spread the work is a design change, not a builder's tweak.
- [ ] **Step 2: Changelog.** Under `## [Unreleased]`, `### Added`:

```markdown
- You can now give a photo a filter before you post it. Open a photo in the composer and choose Filter: Vivid, Warm, Cool, Bright, Fade, Bold, or Black and white, each shown on your own photo. Original puts it back, and your site keeps the untouched photo. ([#674](https://github.com/jeffpaul/daymark/pull/674))
```

Run `bin/sync-changelog.sh`, then `bin/sync-changelog.sh --check`. Expected: in sync.
- [ ] **Step 3: Decision row** "Photo filters in the photo sheet (issue #608)" in `docs/architecture-decisions.md`, in the Decision | Value | Rationale shape: what was built, the three approaches and why the first, the recipe steps and why they are GD-native, the tolerance, transparency, the not-made report, and the measured timings. Update the "Crop and rotate" row's mention of `{ shape, rotate }` only where it would now mislead.
- [ ] **Step 4: Readme and CLAUDE.md.** Add filters where each readme lists crop and rotate. The content model line becomes `array {shape, rotate, look, file, mime, before}`.
- [ ] **Step 5: Screenshots.** Before and after of the photo sheet, light and dark, at 390 by 844, device scale 2, with made-up content.
- [ ] **Step 6: Run every gate.** `composer phpcs`, `composer phpcs-tests`, `composer phpcompat`, `bin/check-i18n.sh`, `bin/check-rtl-css.sh`, the whole PHPUnit suite, and the browser tests touched here. Expected: all pass.
- [ ] **Step 7: Commit and push**, then rewrite PR #674's description from the template: the two attribution lines, a plain `## Summary`, `## Details` with the screenshots and what was and wasn't checked on a real iPhone, `Fixes #608`, and `## Changelog` with the entry above verbatim. Retitle it "Add filters for photos in the composer". Leave it a draft until Jeff has tried it.

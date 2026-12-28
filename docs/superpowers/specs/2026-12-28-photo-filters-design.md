# Photo filters in the composer (issue #608)

Design, 28 December 2026. Status: approved by Jeff on 28 December 2026 and built in pull request #674.

## Summary

A person posting a photo can give it a look with one tap, without leaving Daymark. The photo sheet gets a switch under the photo, Filter or Shape. Filter shows eight small previews of the photo itself: Original, Vivid, Warm, Cool, Bright, Fade, Bold, and Black and white. Tapping one changes the photo at once, and Original puts it back. The site keeps the untouched photo, so a look can always be removed later.

## Why

Today Daymark posts every photo exactly as the phone took it. Changing its look means opening another app, saving, coming back, and picking the photo again, in a flow meant to take under 30 seconds. Filters are part of what makes posting a photo fun in a social app, and the mission is for posting to your own site to feel that good. The set stays small and calm on purpose. Daymark is not copying a network's look.

## Goals

- One tap to apply a look, one tap on Original to remove it.
- The preview on the phone is what gets published, on every host.
- The original file, the date taken, and the camera details are kept.
- No new step between picking a photo and Publish. A person who never opens the photo sheet notices nothing.
- Works on a Mark with several photos, with a quick way to give them all the same look.

## Non-goals

- Sliders, strength, brightness or contrast controls.
- Film-style looks that need more than colour and light: vignettes, grain, blur, light leaks.
- Remembering a look for the next Mark. Every photo starts as it was taken.
- Looks for video, for GIFs, or for photos in the block editor.
- Letting other plugins add looks.
- Press and hold to compare with the original. Original is one tap away.

## Anti-goals

These would make it a failure even if it works.

- A published photo that looks different from its preview.
- Losing the original, or the date and camera details Daymark reads from it.
- A look that fails or is slow and so blocks or delays Publish. A look that can't be made leaves the photo as it was, as crop and rotate do today.
- The photo sheet getting so tall that Done is hard to reach.

## What Jeff decided

- **The set**: Original, Vivid, Warm, Cool, Bright, Fade, Bold, Black and white, as pictured in `/mnt/project-files/photo-filters/01-candidate-looks.png`. Golden, Sepia and Noir were shown and left out.
- **The layout**: a Filter / Shape switch under the photo, the two sharing one row ("U2" in `02-photo-sheet-layouts.png`). Not an always-shown strip above the shape row, and not name pills without previews.
- From the issue: plain names, no sliders in the first version, keep the original, keep the photo's details, an "apply to all" choice, video out of scope.

## Approaches

1. **Preview on the phone, make on the site (chosen).** The phone shows the look with a colour filter. The save names the look, and the site makes it from the kept original, on the path crop and rotate already use. No second upload, the original and its details are kept, and it works offline until the next save. The cost: a look must be something both of WordPress's image libraries can make, so the set is colour and light only.
2. **Make it on the phone and upload a second copy.** Any look becomes possible and the preview is the result. But every filtered photo uploads twice, the phone's copy loses its date and camera details, large iPhone photos hit canvas limits, and crop and rotate would have to start from a phone-made file.
3. **Make it on the site only and show that as the preview.** Always exact. But every tap waits on the network, eight small previews need eight renders per photo, and nothing works offline.

Jeff left the how to me; 1 is my call. A simpler version of 1 using the browser's ready-made `brightness()` and `contrast()` filters was dropped because the site could not match them exactly.

## What the person sees

```
Photo 1 of 2                          <  >
+--------------------------------------+
|            the photo                 |
+--------------------------------------+
[     Filter     |      Shape      ]

Filter:  [Original][Vivid][Warm][Cool][Bright][Fade][Bo…   (scrolls sideways)
              Use Vivid on every photo

Shape:   [Original | Square | Tall | Wide]  [Rotate]       (today's row)

Alt text …
Photo order …
[ Done ]  [ Next photo ]
```

- **The switch** sits where the shape row is today. Only one of the two rows shows at a time. It opens on Filter. While the sheet stays open and the person steps to another photo, it stays on the row they last chose. (My call.)
- **The filter row** is a sideways-scrolling row of small square previews of this photo, one per look, each with its name under it. The chosen one is outlined. A part of the next tile shows at the edge so it reads as scrollable. The last tile's visible label is "B&W", and its spoken name is "Black and white". (My call, for width.)
- **Tapping a look** changes the big preview and the photo's thumbnail on the Mark at once, and is saved with the next save like a shape is. Tapping Original removes it.
- **Several photos.** After a pick, when the Mark has another photo that can take a look and doesn't have this one, a quiet text button appears under the row: "Use Vivid on every photo". It also appears for Original, which removes the look from every photo. Photos that can't take a look are skipped. The wording avoids "both" and a count so it translates cleanly. (My call.)
- **Done stays reachable.** The switch makes the sheet a little taller than today. The Done / Next photo row is pinned to the bottom of the sheet. (My call.)
- **Where there is no filter row.** A photo that can be cropped but not filtered shows today's shape row with no switch. A photo that can be neither shows nothing, as today. A freshly picked HEIC photo gets the switch once it is saved on a draft, as crop and rotate do.
- **Screen readers and keyboards.** The switch and each look are real buttons that say whether they are chosen. Picking a look is announced ("Vivid filter on.", "Filter removed.", "Vivid is on every photo."). The small previews are decorative.
- Every label is translatable with a translator comment, and the row uses logical CSS so it runs from the right in right-to-left languages.

## How it works

### A look is one recipe, used three ways

Each look is a short list of steps, defined once on the site. In code a look is called a "look", not a "filter", because WordPress already uses "filter" for hooks. The person-facing word stays "Filter".

Steps, on colour values from 0 to 1 per channel, with `L = 0.299 r + 0.587 g + 0.114 b`:

| Step | What it does |
|------|--------------|
| `gray(p)` | `c = (1 - p/100) c + (p/100) L` |
| `vivid(p, k)` | `x = (1 - p/100) c + (p/100)(1 - L)`, then `contrast(k)` on `x` |
| `tint(R, G, B)` | `c = c × (R, G, B) / 255` |
| `contrast(k)` | `c = K (c - 0.5) + 0.5`, with `K = ((100 - k) / 100)²` |
| `offset(R, G, B)` | `c = c + (R, G, B) / 255` |
| `gamma(g)` | `c = c ^ (1 / g)` |

Every setting is a whole number except `gamma`. They are chosen that way because these are exactly what PHP's GD does natively and fast: blend with a grayscale copy (`imagecopymerge`), blend with a negated grayscale copy, a multiply fill (`IMG_EFFECT_MULTIPLY`), `IMG_FILTER_CONTRAST`, `IMG_FILTER_COLORIZE`, and `imagegammacorrect`. GD has no saturation filter; `vivid` is how more colour is made from what it has.

The first set. Jeff approved the looks as first pictured, then tried them on the test page, found some rows "not dramatically different", and on 2026-12-28 picked "Stronger for all seven" from a side-by-side picture (`04-stronger-filters.png`). These are the stronger recipes:

| Look | Recipe |
|------|--------|
| Original | none |
| Vivid | `vivid(22, -38)`, `offset(4, 4, 4)` |
| Warm | `tint(255, 230, 188)`, `offset(14, 10, 6)`, `contrast(-6)` |
| Cool | `tint(198, 226, 255)`, `offset(6, 8, 12)`, `contrast(-5)` |
| Bright | `gamma(1.4)`, `vivid(8, -10)`, `offset(3, 3, 3)` |
| Fade | `gray(30)`, `contrast(18)`, `offset(24, 24, 24)` |
| Bold | `gray(15)`, `gamma(0.86)`, `contrast(-18)` |
| Black and white (`mono`) | `gray(100)`, `contrast(-12)` |

The three places a recipe is used:

- **GD** runs the steps as written.
- **Imagick** uses the same recipe folded into colour matrices (`colorMatrixImage`, a 6 by 6 matrix with the offset in the last column on ImageMagick 6) with `gammaImage` between them.
- **The phone** gets the folded matrices in the app's config and previews with an SVG colour filter on the picture (`feColorMatrix`, and `feComponentTransfer` for gamma, with `color-interpolation-filters="sRGB"`). The recipes are not written a second time in JavaScript.

Checked on 25 December with throwaway scripts (`/mnt/project-files/photo-filters/harness/`): GD, Imagick, and headless Chromium agreed within 4 of 255 per channel on every look, and a 4.4 megapixel photo took under a second with either library. One lesson: a step that clips (contrast) should come late in a recipe, or GD drifts from the others.

### The edit rides the crop and rotate path

- A photo's edit grows from `{ shape, rotate }` to `{ shape, rotate, look }`. `look` is one of `original`, `vivid`, `warm`, `cool`, `bright`, `fade`, `bold`, `mono`. An edit with no `look` means `original`.
- The app sends it in `media_edits` on every save, as today, so Publish, autosave, and an offline replay all carry it.
- `Daymark_Image_Edit` makes it: rotate, crop, then the look, on one open image, saved once, always starting from the photo as it was before Daymark's first edit. The existing rules stay: same edit again is a no-op, a failed edit leaves the photo alone, Original with no shape and no turn restores the original files, the date taken and camera details are carried over, and the Media Library's "Restore original image" keeps working. `_daymark_image_edit` gains `look`.
- WordPress's image editor has no method for this. My call: two small subclasses of WordPress's GD and Imagick editors, each adding one method that applies a recipe, offered to WordPress only while Daymark makes an edit. They must respect a site's own choice of image library (if a site has removed Imagick from its editors, don't bring it back). Where a site's editor is something else, or lacks what a recipe needs, looks are not offered there.
- The site tells the app whether it can make looks, which photo types can take one, and for a photo already on a Mark whether that photo can, alongside what it already says for crop and rotate. No support means no switch.
- A reopened draft already previews an edited photo from its pre-edit picture, so the look is previewed on top of that, never on an already filtered file.

### See-through photos

A PNG, WebP or AVIF photo can have transparency, and the phone decides which photos get the filter row from the file type alone, before the site has seen the file. So the site must be able to make a look on a see-through photo, or the preview would promise something the site won't do. (My call, after the reviewer's question: offering looks on JPEG only where a host has just GD would have narrowed "on every host".)

- Imagick keeps transparency through its colour matrix.
- GD's blend and multiply steps turn every pixel opaque. So on GD a photo that has any transparency takes a slower path: the look is made on an opaque copy of the colours, then each pixel's transparency is put back. A photo with no transparency takes the fast path.
- Checked on 28 December (`harness/alpha.php`): on a 4.4 megapixel photo, an exact test for "any transparency at all" took about half a second, and putting the transparency back took well under a second with none lost. The builder may find a cheaper test, as long as it is never wrong in the direction of flattening.
- The pixel tests must include a see-through fixture, with both libraries.

### When the site can't make a look

Rare, but it can happen (memory, a host quirk). Today a crop that fails is silent. For a look that would leave the composer showing something the Mark doesn't have, so (my call):

- After each save, the app takes the site's word for every photo's edit. If the site did not make the look that was asked for, the preview and the thumbnail drop it, and the composer's status line says so in plain words, for example "The filter couldn't be added to 1 photo."
- It never blocks or delays a save or Publish, and it is not retried on its own. Picking the look again asks again.
- A look is picked before Publish and autosave runs right after a pick, so in the usual case the person sees this before they publish.

## Constraints

- Translation-ready: every string wrapped, placeholders not joined strings, `bin/check-i18n.sh` passes. Logical CSS only (`bin/check-rtl-css.sh`).
- The app shell is vanilla JavaScript with no build step, and its content security policy allows inline styles and same-page SVG, so the preview needs no policy change.
- A see-through photo keeps its transparency and still takes the look, on every host. See "See-through photos" above.
- A Mark with ten photos, each given a look, must still save on a host with a 30 second limit. Measure it. Each edited photo also has its sizes remade, which costs more than the look.
- The pixel check covered ordinary sRGB photos. iPhone photos in a wider colour space will be close but not identical between preview and result, because the browser converts colours before filtering and the site does not. Accepted for the first version.
- Not checked: Safari on a real iPhone drawing an SVG filter on a photo. See the open risk.
- CI's PHP has GD only. Add Imagick to the test jobs so both paths run.

## Open risk: Safari

The preview depends on Safari applying an SVG colour filter to a picture. That is long-supported but untested here, since the sandbox has only Chromium. The first build step is a way for Jeff to check the preview on his iPhone, before the site work. If Safari gets it wrong, the fallback is to draw the preview and the tiles on a canvas with the same matrices. That has its own limit (a photo served from another address, such as an image CDN, can't be read by a canvas), so falling back is a change to bring to Jeff, not a quiet swap.

## Testing

- PHPUnit: tidying an edit with a look; a see-through photo keeps its transparency with each library; each look made with GD matches the recipe's own maths within a small tolerance on a tiny fixture, and the same for Imagick when it is loaded; look with crop and rotate together; same edit twice is a no-op; a second look starts from the original; Original restores; details survive; a GIF and another Mark's photo are left alone; the config and the composer's media carry the new fields.
- Browser tests: the switch shows and swaps rows; picking a look marks the preview and the thumbnail and sends `look` in `media_edits`; the saved photo's pixels change and Original puts them back; "Use … on every photo"; a look the site reports it did not make is dropped from the preview with its message; a reopened draft shows its look; a site without look support shows today's row.
- Before and after screenshots on the PR, in light and dark.

## Also in the same PR

- A `CHANGELOG.md` entry under Unreleased, repeated in the PR description.
- A row in `docs/architecture-decisions.md`, and the `_daymark_image_edit` line in CLAUDE.md's content model.
- A line for filters wherever `readme.txt` and `README.md` list what the composer can do.
- The PR closes #608.

## Left to the builder

- The exact markup and class names, and whether the switch is a pair of pressed-or-not buttons or tabs, as long as it is accessible.
- Whether Imagick and the phone fold a recipe into matrices or run it step by step, as long as the tolerance tests pass.
- The names of the new config and media fields.
- How to keep a ten-photo save inside the time limit if measuring shows a problem.
- Small tuning of spacing and tile size from the mockup (56 point tiles, 13 point labels).
- The recipes stay as approved. Changing how a look looks is Jeff's call.

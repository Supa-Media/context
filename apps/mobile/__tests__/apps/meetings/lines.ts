/** A drawn page as text two versions of it can be compared by (`rebuilt.test.ts`, `hosted.test.ts`). It goes with the old pages. */

/**
 * Said another way on purpose: a length read aloud in the words it is written in, one box round
 * the meter and not two, the recorder's strip placed by a class, a
 * shadow and a quiet colour set where the old page set the other way round, and the meter's bars rounded by the shared token, which looks the same at their width.
 */
const inOldWords = (html: string) => html
  .replace(/<div class="css-view-g5y9jx" data-testid="([a-z-]+-level)">(<div[^>]*) data-testid="\1-you">((?:<div[^>]*><\/div>)*)<\/div><\/div>/g, '$2 data-testid="$1">$3</div>').replace(/(aria-label="Open the note for [^"]*?, \d+) min/g, "$1m")
  .replace('class="css-view-g5y9jx r-marginTop-7bp80j r-pointerEvents-12vffkv r-zIndex-136ojw6"', 'class="css-view-g5y9jx" style="margin-top: -88px; z-index: 2; pointer-events: box-none;"')
  .replaceAll(/class="([^"]*)" style="box-shadow: 0 6px 20px -6px rgba\(16,16,28,0\.18\), 0 1px 3px rgba\(16,16,28,0\.10\);"/g, 'class="$1 r-boxShadow-1rmb0z6"').replaceAll(/class="([^"]*)" style="color: rgb\(99, 92, 82\);"/g, 'class="$1 r-color-kkvf2t"').replaceAll("r-borderRadius-cpet4d r-width-utjkjw", "r-borderRadius-1jkafct r-width-utjkjw");

/** One element a line, so a failure names the one that differs. React's own ids count what was drawn before. */
export const lines = (parts: readonly Element[]) => inOldWords(parts.map((each) => each.outerHTML).join("\n")).replaceAll("><", ">\n<").replaceAll(/[:«]r[0-9a-z]+[:»]/g, "id").replaceAll(/class="([^"]*)"/g, (_all, names: string) => `class="${names.split(" ").sort().join(" ")}"`).split("\n");

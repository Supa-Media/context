/**
 * A PHONE'S SCREEN READER CAN GET INSIDE A DIALOG.
 *
 * On iOS and Android an accessible view is one element and everything in it is skipped. A backdrop that closes on
 * press is a `Pressable`, accessible unless told otherwise, and it wraps the whole card, so VoiceOver read the share
 * dialog as "Close" and nothing else (SUPA-344, heard in an iOS 27 simulator).
 *
 * A card that swallows presses (`onPress={() => {}}`) sits inside such a backdrop. Both must say they are not
 * elements themselves. The card also takes VoiceOver's close gesture (a two-finger Z), because a backdrop that is not
 * an element is no longer something VoiceOver can press, and some sheets have no close button. This reads the source because the suite draws through react-native-web, where nothing is
 * hidden.
 *
 * Sabotage: take `accessible={HOLDS}` off `Dialog`'s card or its backdrop, or its `onAccessibilityEscape`, and this
 * fails.
 */
const fs = require("fs");
const path = require("path");

const FEATURES = path.join(__dirname, "..", "features");
const sources = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const at = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "e2e" ? [] : sources(at);
    return /\.tsx$/.test(entry.name) && !/\.web\.tsx$/.test(entry.name) ? [at] : [];
  });

/** The opening tags of every Pressable in a file, up to the line that closes each. */
const pressables = (source) => source.match(/<Pressable\b(?:[^\n]*[^=\n]>$|[\s\S]*?^\s*>$)/gm) ?? [];

test("a backdrop and its card are not elements of their own on a phone", () => {
  const hiding = [];
  let cards = 0;
  for (const file of sources(FEATURES)) {
    const tags = pressables(fs.readFileSync(file, "utf8"));
    tags.forEach((tag, i) => {
      if (!/onPress=\{\(\) => \{\}\}/.test(tag)) return;
      cards += 1;
      if (!/\bonAccessibilityEscape=/.test(tag)) hiding.push(`${path.relative(FEATURES, file)}: no way out for VoiceOver`);
      for (const each of [tags[i - 1], tag]) {
        if (!/\baccessible=\{(HOLDS|false)\}/.test(each ?? "")) hiding.push(`${path.relative(FEATURES, file)}: ${each?.split("\n")[0].trim()}`);
      }
    });
  }
  expect(cards).toBeGreaterThanOrEqual(9);
  expect(hiding).toEqual([]);
});

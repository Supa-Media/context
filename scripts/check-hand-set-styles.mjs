#!/usr/bin/env node
/**
 * Standardized UI step 1 (Dec 4, 2026): screens set sizes, colours, corners and
 * shadows by hand beside the named tokens in apps/mobile/features/design/tokens.
 * A font size, a hex colour, a corner radius or a shadow written inline on a
 * screen is a value the tokens cannot change, so a redesign has to find it by
 * hand. This check stops the count growing while step 2's codemod moves the
 * screens onto the tokens. A new value goes in the tokens, never inline.
 *
 * The rule: in source under apps/mobile/features and apps/mobile/app (not tests,
 * generated files or the token folder itself), a code line counts each of four
 * kinds:
 *
 *   type     `fontSize:` followed by a numeric literal
 *   colour   a hex colour literal inside a string, or rgb( / rgba( inside a string
 *   radius   a `...Radius...:` key with a non-zero numeric literal, or a CSS
 *            `border-radius:` with a non-zero px value
 *   shadow   `boxShadow:`, `shadowColor:` or `textShadow:` with a string literal,
 *            or a CSS `box-shadow:` inside a string whose value is not `none`,
 *            a `var(...)` or a `${...}` interpolation (Dec 6, step 2)
 *
 * UI/UX guide check 4 (approved Dec 9, 2026; docs/design/ui-guide/, section 9) adds five
 * more kinds, held by the same ratchet:
 *
 *   pill      a status drawn as a pill, badge or dot: `<Pill`, `<StatusPill` or
 *             `<Dot` on a screen, or a pill-shaped corner written out
 *             (`...Radius: 999`, `border-radius: 999px`). Status is plain words
 *             with a pencil mark (StatusWords), never a capsule (section 2).
 *   modal     a raw `<Modal` outside apps/mobile/features/design/: dialogs and
 *             sheets come from the design system's Dialog and Overlay (section 3).
 *   icon      an `<Icon ... size={n}>` with n not 12, 16, 20 or 24 (section 2).
 *   duration  a `duration:` written as a number instead of a motion token
 *             (tokens/motion.ts, section 6).
 *   motion    a screen moving something itself: `Animated.timing`, `withTiming`, `LayoutAnimation`,
 *             `.animate(`, an `animationType` or a CSS transition or animation outside the design
 *             system. What moves, and how, is the SDK's: Page, Reveal, Settle (section 6).
 *
 * No file may count more than scripts/hand-set-styles-baseline.json allows for
 * any kind; a file not in it allows zero. A file that counts fewer passes, and
 * `--update` writes the lower counts back so the baseline only shrinks. The first
 * `--update`, with no baseline file yet, writes the initial one.
 *
 *   node scripts/check-hand-set-styles.mjs
 *   node scripts/check-hand-set-styles.mjs --update
 *   node scripts/check-hand-set-styles.mjs --self-test
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { APP_SCREENS } from "./app-screens.cjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const BASELINE = join(ROOT, "scripts/hand-set-styles-baseline.json");
const ROOTS = ["apps/mobile/features", "apps/mobile/app", ...APP_SCREENS];
const TOKEN_DIR = "apps/mobile/features/design/tokens/";
const TOKEN_FILE = "apps/mobile/features/design/tokens.ts";
const SOURCE = /\.(?:ts|tsx|js)$/;
const SKIP_DIR = new Set(["node_modules", "dist", "build", ".expo", ".wrangler", "test", "tests", "__tests__", "e2e", "_generated"]);
const SKIP_FILE = /\.(?:test|spec|shots)\.|\.generated\.|\.d\.ts$/;
const KINDS = ["type", "colour", "radius", "shadow", "pill", "modal", "icon", "duration", "motion"];

const HEX = "#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})(?![0-9a-zA-Z])";
/**
 * A hex colour after a quote, a space, a colon or a bracket: a JS string, or a
 * declaration inside a CSS template that spans many lines (so a quote opened on
 * an earlier line is not required).
 */
const HEX_IN_STRING = new RegExp(`(?<=["'\`\\s:(,])${HEX}`, "g");
/** rgb( or rgba( in a string or a CSS declaration. */
const RGB_IN_STRING = /(?<=["'`\s:(,])rgba?\(/g;
/** A numeric fontSize in a style object, or a CSS font-size in a template. */
const FONT_SIZE = /\bfontSize:\s*\d|\bfont-size\s*:\s*\d/g;
const RADIUS_KEY = /\b\w*Radius\w*\s*:\s*(\d+(?:\.\d+)?)\b/g;
const CSS_RADIUS = /border(?:-[a-z]+)*-radius\s*:\s*(\d+(?:\.\d+)?)px/g;
const SHADOW_KEY = /\b(?:boxShadow|shadowColor|textShadow)\s*:\s*["'`]/g;
/**
 * A CSS shadow written out. One that is only a variable (`var(--shadow)`) or a
 * template interpolation (`${shadow.window}`, `${ring(...)}`) is a token, as a
 * `boxShadow: shadows.card` key is.
 */
const CSS_SHADOW = /\b(?:box|text)-shadow\s*:\s*(?!none\b|var\(|\$\{)[^\s"'`;]/g;

/** A status as a pill, badge or dot component, or a pill-shaped corner written out (UI/UX guide, section 2). */
const PILL_TAG = /<(?:Status)?Pill\b|<Dot\b/g;
const PILL_RADIUS = /\b\w*Radius\w*\s*:\s*(?:99\d|9999)\b|border(?:-[a-z]+)*-radius\s*:\s*(?:99\d|9999)px/g;
/** A raw react-native Modal: dialogs come from the design system (UI/UX guide, section 3). */
const MODAL_TAG = /<Modal\b/g;
/** An icon size off the four the guide allows (UI/UX guide, section 2). */
const ICON_SIZE = /<Icon\b[^>]*?\bsize=\{(\d+(?:\.\d+)?)\}/g;
export const ICON_SIZES = new Set([12, 16, 20, 24]);
/** A duration written as a number instead of a motion token (UI/UX guide, section 6). */
const DURATION = /\bduration\s*:\s*\d/g;
/** Something moved by hand on a screen (UI/UX guide, section 6). */
const MOTION = /\bAnimated\.(?:timing|spring|decay)\(|\bwith(?:Timing|Spring|Decay)\(|\bLayoutAnimation\.(?:configureNext|create|spring|linear|easeInEaseOut)\(|\.animate\(|\banimationType=(?!"none")|\b(?:transition|animation)(?:Duration)?: *(?!"?none\b)["'`$\d]|(?<![\w-])(?:transition|animation): *(?!none\b)[a-z-]/g;
const DESIGN_DIR = "apps/mobile/features/design/";

/** Code lines, so a comment explaining a check is not one. */
export function codeLines(text) {
  return text.split("\n").filter((line) => {
    const t = line.trim();
    return !t.startsWith("//") && !t.startsWith("*") && !t.startsWith("/*");
  });
}

function matchCount(line, pattern) {
  return (line.match(pattern) ?? []).length;
}

function nonZeroCount(line, pattern) {
  let count = 0;
  for (const match of line.matchAll(pattern)) if (Number(match[1]) !== 0) count += 1;
  return count;
}

/** The counts for one line of code; `path` lets the design system itself hold a Modal. */
export function countLine(line, path = "") {
  let icon = 0;
  for (const match of line.matchAll(ICON_SIZE)) if (!ICON_SIZES.has(Number(match[1]))) icon += 1;
  return {
    pill: matchCount(line, PILL_TAG) + matchCount(line, PILL_RADIUS),
    modal: path.startsWith(DESIGN_DIR) ? 0 : matchCount(line, MODAL_TAG),
    icon,
    duration: matchCount(line, DURATION),
    motion: path.startsWith(DESIGN_DIR) ? 0 : matchCount(line, MOTION),
    type: matchCount(line, FONT_SIZE),
    colour: matchCount(line, HEX_IN_STRING) + matchCount(line, RGB_IN_STRING),
    radius: nonZeroCount(line, RADIUS_KEY) + nonZeroCount(line, CSS_RADIUS),
    shadow: matchCount(line, SHADOW_KEY) + matchCount(line, CSS_SHADOW),
  };
}

/** The counts for a file's text, with zero kinds left out. */
export function countFile(text, path = "") {
  const total = Object.fromEntries(KINDS.map((kind) => [kind, 0]));
  for (const line of codeLines(text)) {
    const counts = countLine(line, path);
    for (const kind of KINDS) total[kind] += counts[kind];
  }
  return Object.fromEntries(KINDS.filter((kind) => total[kind] > 0).map((kind) => [kind, total[kind]]));
}

function walk(dir, out = []) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of entries) {
    const full = join(dir, name);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      if (!SKIP_DIR.has(name) && !name.startsWith(".")) walk(full, out);
    } else if (SOURCE.test(name) && !SKIP_FILE.test(name)) {
      out.push(full);
    }
  }
  return out;
}

/** Every counted file and its counts, keyed by repository path, sorted. */
export function survey() {
  const counts = {};
  for (const root of ROOTS) {
    for (const file of walk(join(ROOT, root))) {
      const path = relative(ROOT, file).split("\\").join("/");
      if (path.startsWith(TOKEN_DIR) || path === TOKEN_FILE) continue;
      const count = countFile(readFileSync(file, "utf8"), path);
      if (Object.keys(count).length > 0) counts[path] = count;
    }
  }
  return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)));
}

/** The file-and-kind pairs over their allowance, and the ones now under it. */
export function compare(counts, baseline) {
  const over = [];
  const under = [];
  for (const [path, kinds] of Object.entries(counts)) {
    for (const kind of KINDS) {
      const count = kinds[kind] ?? 0;
      const allowed = baseline[path]?.[kind] ?? 0;
      if (count > allowed) over.push({ path, kind, count, allowed });
    }
  }
  for (const [path, kinds] of Object.entries(baseline)) {
    for (const kind of KINDS) {
      const count = counts[path]?.[kind] ?? 0;
      const allowed = kinds[kind] ?? 0;
      if (count < allowed) under.push({ path, kind, count, allowed });
    }
  }
  return { over, under };
}

/** Totals per kind across every file. */
export function totals(counts) {
  const sum = Object.fromEntries(KINDS.map((kind) => [kind, 0]));
  for (const kinds of Object.values(counts)) for (const kind of KINDS) sum[kind] += kinds[kind] ?? 0;
  return sum;
}

function selfTest() {
  const typeHits = ["  fontSize: 14,", "style={{ fontSize: 12.5 }}", "fontSize:16", "  font-size: 13px;"];
  const typeMisses = ["  fontSize: type.ui,", "fontSize: size(14)", "// fontSize: 14", "  fontSize: 0.5 * scale"];
  for (const line of typeHits) if (countLine(line).type !== 1) throw new Error(`self-test: type should count ${line}`);
  for (const line of typeMisses.slice(0, 2)) if (countLine(line).type !== 0) throw new Error(`self-test: type should not count ${line}`);
  if (countFile("// fontSize: 14\n * fontSize: 15\n").type !== undefined) throw new Error("self-test: comment lines are not code");
  if (countLine("  fontSize: 0.5 * scale").type !== 1) throw new Error("self-test: a literal start is counted");

  const colourHits = [
    'const c = "#abc";',
    "const c = '#AABBCC';",
    "const c = `#aabbccdd`;",
    'const c = "#abcd";',
    'border: "1px solid #123456";',
    "shadow: 'color: #fff'",
    'const c = "rgba(0, 0, 0, 0.5)";',
  ];
  const colourMisses = [
    "const c = colors.ink;",
    "const c = '#abcde';",
    "const c = tokens.hover;",
  ];
  // A declaration inside a CSS template that opened lines earlier.
  colourHits.push("  color: #1a1714;", "  background: rgba(0,0,0,0.4);");
  for (const line of colourHits) if (countLine(line).colour < 1) throw new Error(`self-test: colour should count ${line}`);
  for (const line of colourMisses) if (countLine(line).colour !== 0) throw new Error(`self-test: colour should not count ${line}`);

  const radiusHits = ["  borderRadius: 14,", "borderTopLeftRadius: 8,", "  cardRadius: 12.5,", "border-radius: 8px;"];
  const radiusMisses = ["  borderRadius: 0,", "  borderRadius: radii.card,", "  border-radius: 0px;", "  borderWidth: 2,"];
  for (const line of radiusHits) if (countLine(line).radius !== 1) throw new Error(`self-test: radius should count ${line}`);
  for (const line of radiusMisses) if (countLine(line).radius !== 0) throw new Error(`self-test: radius should not count ${line}`);

  const shadowHits = ['  boxShadow: "0 1px 2px #000",', "  shadowColor: '#000',", "  textShadow: `0 0 2px red`,", '  css: "box-shadow: 0 1px 2px red;",', "  box-shadow: 0 6px 20px -6px black;"];
  const shadowMisses = ["  boxShadow: shadows.card,", "  shadowOpacity: 0.2,", '  css: "box-shadow: none;",', "  textShadow: tokens.glow,", ".a{box-shadow:var(--shadow)}", ".a{box-shadow:${ring(\"var(--line2)\")}}"];
  for (const line of shadowHits) if (countLine(line).shadow !== 1) throw new Error(`self-test: shadow should count ${line}`);
  for (const line of shadowMisses) if (countLine(line).shadow !== 0) throw new Error(`self-test: shadow should not count ${line}`);

  const pillHits = ["<Pill tone=\"waiting\">Waiting</Pill>", "<StatusPill status={s} />", "  <Dot color={c} />", "  borderRadius: 999,", "  border-radius: 9999px;"];
  const pillMisses = ["<StatusWords status={s} />", "  borderRadius: radii.card,", "  borderRadius: 99,", "<Dotted />", "<PillowIcon />"];
  for (const line of pillHits) if (countLine(line).pill !== 1) throw new Error(`self-test: pill should count ${line}`);
  for (const line of pillMisses) if (countLine(line).pill !== 0) throw new Error(`self-test: pill should not count ${line}`);
  if (countLine("<Modal visible={open}>", "apps/mobile/features/x/A.tsx").modal !== 1) throw new Error("self-test: a raw Modal on a screen counts");
  if (countLine("<Modal visible={open}>", "apps/mobile/features/design/components/Dialog.tsx").modal !== 0) throw new Error("self-test: the design system may hold a Modal");
  if (countLine("<ModalHeader />").modal !== 0) throw new Error("self-test: a ModalHeader is not a Modal");
  for (const [line, n] of [["<Icon name=\"x\" size={14} />", 1], ["<Icon name=\"x\" size={16} />", 0], ["<Icon name=\"x\" size={24} color={c} />", 0], ["<Icon name=\"x\" size={size} />", 0], ["<Icon size={13} /><Icon size={20} />", 1]]) {
    if (countLine(line).icon !== n) throw new Error(`self-test: icon should count ${n} in ${line}`);
  }
  if (countLine("  duration: 300,").duration !== 1 || countLine("  duration: motion.base,").duration !== 0) throw new Error("self-test: a literal duration counts, a token does not");
  for (const [line, n] of [["Animated.timing(x, {", 1], ["x.value = withTiming(0, timing);", 1], ["LayoutAnimation.configureNext(a)", 1], ['<Modal animationType="slide"', 1], ['animationType="none"', 0], ["  transition: `opacity ${ms}`,", 1], ["  .a { transition: opacity 1s; }", 1], [".a { transition: none; }", 0], ["<Reveal open={x}>", 0]]) {
    if (countLine(line, "apps/mobile/features/x/A.tsx").motion !== n) throw new Error(`self-test: motion should count ${n} in ${line}`);
  }
  if (countLine("Animated.timing(x, {", "apps/mobile/features/design/components/Reveal.tsx").motion !== 0) throw new Error("self-test: the design system moves things");
  if (countFile("// <Pill>\n * <Dot />\n").pill !== undefined) throw new Error("self-test: a comment is not a pill");

  const { over, under } = compare(
    { "a.tsx": { type: 2, colour: 1 }, "new.tsx": { radius: 1 } },
    { "a.tsx": { type: 2, colour: 3 }, "old.tsx": { shadow: 3 } },
  );
  if (over.length !== 1 || over[0].path !== "new.tsx" || over[0].kind !== "radius" || over[0].allowed !== 0) {
    throw new Error("self-test: a file not in the baseline allows none");
  }
  if (under.length !== 2) throw new Error("self-test: a count that went down is under its allowance");
  if (compare({ "a.tsx": { type: 3 } }, { "a.tsx": { type: 2 } }).over.length !== 1) throw new Error("self-test: a higher count is over");
  const sample = { "a.tsx": { colour: 2, shadow: 1 }, "b.ts": { radius: 4 } };
  if (JSON.stringify(JSON.parse(formatBaseline(sample))) !== JSON.stringify(sample)) throw new Error("self-test: the baseline reads back as written");
  console.log("check-hand-set-styles self-test passed");
}

/** One line per file, as scripts/file-kinds-baseline.json keeps it, so the review threshold on file length holds. */
export function formatBaseline(counts) {
  const lines = Object.entries(counts).map(([path, kinds]) => `  ${JSON.stringify(path)}: ${JSON.stringify(kinds)}`);
  return lines.length === 0 ? "{}\n" : `{\n${lines.join(",\n")}\n}\n`;
}

function summary(counts, baseline) {
  const sum = totals(counts);
  return KINDS.map((kind) => `${kind} ${sum[kind]}`).join(", ");
}

function main() {
  const args = new Set(process.argv.slice(2));
  if (args.has("--self-test")) return selfTest();
  const counts = survey();
  const initial = !existsSync(BASELINE);
  const baseline = initial ? {} : JSON.parse(readFileSync(BASELINE, "utf8"));
  const { over, under } = compare(counts, baseline);
  if (args.has("--update")) {
    if (!initial && over.length > 0) {
      for (const { path, kind, count, allowed } of over) console.error(`${path}: ${kind} ${count}, ${allowed} allowed`);
      console.error("--update only lowers the baseline. Move the value into apps/mobile/features/design/tokens instead of adding it inline.");
      process.exit(1);
    }
    writeFileSync(BASELINE, formatBaseline(counts));
    console.log(`hand-set styles baseline: ${summary(counts)} in ${Object.keys(counts).length} files`);
    return;
  }
  if (over.length > 0) {
    for (const { path, kind, count, allowed } of over) {
      console.error(`${path}: ${kind} ${count}, ${allowed} allowed.`);
    }
    console.error(
      "A value set by hand on a screen belongs in apps/mobile/features/design/tokens (docs: scripts/check-hand-set-styles.mjs). Use a named token instead. For motion: say what changed with Page, Reveal or Settle from the SDK, which move it. For pill, modal, icon and duration: no status pills or dots (plain words with StatusWords), dialogs from the design system, icons at 12/16/20/24, durations from tokens/motion.ts (docs/design/ui-guide/).",
    );
    process.exit(1);
  }
  console.log(`hand-set styles: ${summary(counts)} (baseline holds)`);
  if (under.length > 0) console.log(`${under.length} allowances are above the count now: node scripts/check-hand-set-styles.mjs --update lowers them`);
}

main();

#!/usr/bin/env node
/**
 * A pull request that changes the app's look names the UI/UX guide sections it follows (docs/design/ui-guide/,
 * section 9, check 3; Steve Jobs, 2026-12-09):
 *
 *   UI guide: 3-components, 7-patterns-and-states   the sections followed, by file name or number ("3", "README")
 *   Mock: <link or note path to the approved mock>
 *   Verifier: 91                                    the Mock Verifier's score on the head commit, 85 or more
 *
 *   UI guide: none (why, 10+ characters)            the change touches UI files but nothing a person sees
 *
 * Only a pull request whose diff (since BASE_SHA) touches UI paths needs the line: the app's screens and
 * components (`.tsx`/`.css` under apps/mobile, apps/desktop and an app package's screens/) and the design system (apps/mobile/features/design/).
 * Tests, e2e fixtures and stories never count. A "none" on a change to the design system itself is false (its
 * components and tokens are what every screen draws with) and fails. Format only: CI cannot read the mock or the
 * score, so the Mock Verifier's thread is still the gate on those; this makes forgetting impossible.
 *
 *   BASE_SHA=... TEX_PR_BODY=... node scripts/pr-ui-guide.mjs
 *   node scripts/pr-ui-guide.mjs --self-test
 */
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const UI_GUIDE_LINE = "UI guide:";
export const MOCK_LINE = "Mock:";
export const VERIFIER_LINE = "Verifier:";

/** The lowest Mock Verifier score a UI pull request ships at (rubric: Design/UI/mock-verify-rubric.md, Dev2 2026-12-06). */
export const MIN_SCORE = 85;
export const MIN_REASON = 10;

const GUIDE_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "docs", "design", "ui-guide");

/** The guide's sections by file name without `.md` (`3-components`, `README`). */
export function guideSections(dir = GUIDE_DIR) {
  try {
    return readdirSync(dir)
      .filter((name) => name.endsWith(".md"))
      .map((name) => name.slice(0, -3));
  } catch {
    return [];
  }
}

const TEST_PATH = /(^|\/)(__tests__|__mocks__|e2e|fixtures?)\/|\.(test|spec|stories)\.[cm]?[jt]sx?$/;

/** A file whose change can change what a person sees. */
export function isUiPath(path) {
  if (TEST_PATH.test(path)) return false;
  if (isDesignSystemPath(path)) return true;
  return /^(apps\/(mobile|desktop)|packages\/[^/]+\/screens)\/.*\.(tsx|css)$/.test(path);
}

/** The design system itself: shared components and tokens, which every screen draws with. */
export function isDesignSystemPath(path) {
  return !TEST_PATH.test(path) && /^apps\/mobile\/features\/design\/.+\.(tsx?|css)$/.test(path);
}

function findLine(body, start) {
  return String(body ?? "")
    .split(/\r?\n/)
    .map((text) => text.trim().replace(/^[-*]\s+/, "").replace(/\*\*/g, ""))
    .find((text) => text.toLowerCase().startsWith(start.toLowerCase()));
}

/** Resolve one named section ("3", "3-components", "readme") to its file name, or undefined. */
function resolveSection(word, sections) {
  const w = word.toLowerCase().replace(/\.md$/, "");
  const exact = sections.find((s) => s.toLowerCase() === w);
  if (exact) return exact;
  if (/^\d{1,2}$/.test(w)) return sections.find((s) => s.startsWith(`${w}-`));
  return undefined;
}

/** The description's verdict: `{ kind: "sections", sections }`, `{ kind: "none", reason }`, or `{ problem }`. */
export function readUiGuide(body, sections = guideSections()) {
  const line = findLine(body, UI_GUIDE_LINE);
  if (line === undefined) return { problem: "missing" };
  const rest = line.slice(UI_GUIDE_LINE.length).trim().replace(/`/g, "");
  const none = /^none\b\s*(.*)$/i.exec(rest);
  if (none) {
    const reason = none[1].replace(/^[\s(:,.;—–-]+|[\s)]+$/g, "").trim();
    if (reason.length < MIN_REASON) return { problem: `"${line}" says none but gives no reason of ${MIN_REASON}+ characters` };
    return { kind: "none", reason };
  }
  // A note in brackets after a section says what was followed there ("3 (components: main button)"); only the
  // sections themselves are named (Bug Basher, 2026-12-09: Urkel's notes failed the guard on #605 and #611).
  const words = rest.replace(/\([^)]*\)?/g, " ").split(/[\s,;]+/).filter(Boolean);
  if (words.length === 0) return { problem: `"${line}" names no section` };
  const named = [];
  for (const word of words) {
    const found = resolveSection(word, sections);
    if (!found) return { problem: `"${word}" is not a section of docs/design/ui-guide/ (${sections.join(", ")})` };
    named.push(found);
  }
  const mock = findLine(body, MOCK_LINE);
  const mockText = mock?.slice(MOCK_LINE.length).trim() ?? "";
  if (mockText.length < 5) return { problem: `no "${MOCK_LINE}" line naming the approved mock` };
  const verifier = findLine(body, VERIFIER_LINE);
  const score = verifier ? Number(/(\d{1,3})/.exec(verifier.slice(VERIFIER_LINE.length))?.[1]) : Number.NaN;
  if (!Number.isFinite(score)) return { problem: `no "${VERIFIER_LINE} <score>" line with the Mock Verifier's score on the head commit` };
  if (score < MIN_SCORE) return { problem: `the Mock Verifier scored ${score}; a UI change ships at ${MIN_SCORE} or more` };
  return { kind: "sections", sections: [...new Set(named)], mock: mockText, score };
}

/** The guard: what is wrong with this description for these changed paths, or "" when it passes. */
export function uiGuideProblem(body, paths, sections = guideSections()) {
  const ui = paths.filter(isUiPath);
  if (ui.length === 0) return "";
  const read = readUiGuide(body, sections);
  if (read.problem) return read.problem === "missing" ? `no "${UI_GUIDE_LINE}" line` : read.problem;
  if (read.kind === "none") {
    const design = ui.filter(isDesignSystemPath);
    if (design.length > 0) return `"none" is false: this changes the design system (${design.slice(0, 3).join(", ")}${design.length > 3 ? ", ..." : ""})`;
  }
  return "";
}

function changedSince(base) {
  return execFileSync("git", ["diff", "--name-only", "--diff-filter=AMRD", base, "HEAD"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
    .split("\n")
    .filter(Boolean);
}

function selfTest() {
  const S = ["README", "1-foundations", "3-components", "7-patterns-and-states", "12-writing-notes"];
  const good = "UI guide: 3-components, 7\nMock: projects/x/brief.md#mocks\nVerifier: 91";
  const screen = ["apps/mobile/features/projects/ProjectRow.tsx"];
  const design = ["apps/mobile/features/design/components/Button.tsx"];
  const cases = [
    ["no UI path needs no line", uiGuideProblem("", ["apps/mcp/src/x.ts", "docs/a.md"], S) === ""],
    ["a test file needs no line", uiGuideProblem("", ["apps/mobile/features/x/__tests__/a.test.tsx", "apps/mobile/features/x/a.test.tsx"], S) === ""],
    ["an e2e fixture needs no line", uiGuideProblem("", ["apps/mobile/e2e/fixture.tsx"], S) === ""],
    ["a screen with no line fails", uiGuideProblem("Follows: none", screen, S).includes("no \"UI guide:\" line")],
    ["a token file with no line fails", uiGuideProblem("", ["apps/mobile/features/design/tokens/radii.ts"], S) !== ""],
    ["sections, mock and score pass", uiGuideProblem(good, screen, S) === ""],
    ["a number names its section", readUiGuide(good, S).sections?.join() === "3-components,7-patterns-and-states"],
    ["README is a section", readUiGuide("UI guide: README\nMock: brief.md mock\nVerifier: 88", S).kind === "sections"],
    ["bold, bullet and code pass", uiGuideProblem("- **UI guide:** `3-components`\n- **Mock:** brief.md\n- **Verifier:** 90%", screen, S) === ""],
    ["an unknown section fails", uiGuideProblem("UI guide: 99-nothing\nMock: brief.md\nVerifier: 90", screen, S).includes("not a section")],
    ["a note in brackets after a section passes", uiGuideProblem("UI guide: 3 (components: main button, no pill), 7 (states), 12 (writing notes)\nMock: brief.md\nVerifier: 90", screen, S) === ""],
    ["a bracket note names no section by itself", readUiGuide("UI guide: 3 (see 7)\nMock: brief.md\nVerifier: 90", S).sections?.join() === "3-components"],
    ["only a bracket note names no section", uiGuideProblem("UI guide: (components)\nMock: brief.md\nVerifier: 90", screen, S) !== ""],
    ["an unknown section beside a note fails", uiGuideProblem("UI guide: 99 (nothing)\nMock: brief.md\nVerifier: 90", screen, S).includes("not a section")],
    ["an empty line fails", uiGuideProblem("UI guide:\nMock: brief.md\nVerifier: 90", screen, S) !== ""],
    ["no mock fails", uiGuideProblem("UI guide: 3\nVerifier: 90", screen, S).includes("Mock:")],
    ["no score fails", uiGuideProblem("UI guide: 3\nMock: brief.md", screen, S).includes("Verifier:")],
    ["a low score fails", uiGuideProblem("UI guide: 3\nMock: brief.md\nVerifier: 84", screen, S).includes("84")],
    ["none with a reason passes on a screen", uiGuideProblem("UI guide: none (renames a prop, no visible change)", screen, S) === ""],
    ["none with no reason fails", uiGuideProblem("UI guide: none", screen, S) !== ""],
    ["none on the design system is false", uiGuideProblem("UI guide: none (refactor only, nothing moves)", design, S).includes("false")],
    ["sections on the design system pass", uiGuideProblem(good, design, S) === ""],
    ["a desktop css file counts", isUiPath("apps/desktop/src/renderer/app.css")],
    ["an app package's screen counts, and its rules do not", isUiPath("packages/projects/screens/old/RankedList.tsx") && !isUiPath("packages/projects/rules/a.tsx")],
    ["the gateway does not count", !isUiPath("apps/mcp/src/index.tsx")],
    ["the real guide lists its sections", guideSections().length === 0 || (guideSections().includes("3-components") && guideSections().includes("README"))],
  ];
  const failed = cases.filter(([, ok]) => !ok).map(([name]) => name);
  if (failed.length > 0) {
    console.error(`pr-ui-guide self-test failed: ${failed.join(", ")}`);
    process.exit(1);
  }
  console.log(`pr-ui-guide: self-test passed (${cases.length} cases).`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (process.argv.includes("--self-test")) {
    selfTest();
  } else {
    const { BASE_SHA, TEX_PR_BODY = "" } = process.env;
    if (!BASE_SHA) {
      console.log("pr-ui-guide: not a pull request (no BASE_SHA); nothing to check.");
      process.exit(0);
    }
    if (TEX_PR_BODY.trim() === "" && process.env.GITHUB_ACTIONS !== "true") {
      console.log("pr-ui-guide: no description yet; the line is checked on the pull request.");
      process.exit(0);
    }
    const problem = uiGuideProblem(TEX_PR_BODY, changedSince(BASE_SHA));
    if (problem) {
      console.error(`::error::This pull request changes UI files but does not say which UI/UX guide sections it follows: ${problem}.`);
      console.error(
        [
          'Add description lines: "UI guide: 3-components, 7-patterns-and-states" (file names or numbers in docs/design/ui-guide/),',
          '"Mock: <the approved mock>" and "Verifier: <the Mock Verifier\'s score on the head commit, 85+>";',
          'or "UI guide: none (<why, 10+ characters>)" when nothing a person sees changes (never on apps/mobile/features/design/).',
          "A description edit re-runs this guard.",
          "Why: no UI change ships without the guide sections it follows (docs/design/ui-guide/9-how-agents-use-this.md).",
        ].join("\n"),
      );
      process.exit(1);
    }
    console.log("pr-ui-guide: the UI guide line is in order (or no UI path changed).");
  }
}

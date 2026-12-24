/**
 * Path arithmetic, name validation, move refusal and duplicate naming — the
 * pure path rules the console leans on before it ever talks to the bucket.
 *
 * Split out of `fileEditor.test.ts`; see `fixtures.ts` in this folder for
 * why this suite exists as pure modules in the first place.
 */

import { describe, expect, test } from "@jest/globals";
import {
  ancestorsOf,
  baseName,
  describeMoveProblem,
  describeNameProblem,
  duplicateName,
  ensureMarkdown,
  formatBytes,
  joinPath,
  moveTargetFor,
  parentPath,
  restoreTargetFor,
} from "../../features/console/files/paths";

describe("path arithmetic", () => {
  test("parent and base, including at the root", () => {
    expect(parentPath("1-projects/foo.md")).toBe("1-projects");
    expect(parentPath("index.md")).toBe("");
    expect(baseName("1-projects/foo.md")).toBe("foo.md");
    expect(baseName("index.md")).toBe("index.md");
    expect(joinPath("", "index.md")).toBe("index.md");
    expect(joinPath("1-projects", "foo.md")).toBe("1-projects/foo.md");
  });

  test("ancestors, root first, so the tree can expand to a selection", () => {
    expect(ancestorsOf("1-projects/plans/q3.md")).toEqual(["1-projects", "1-projects/plans"]);
    expect(ancestorsOf("index.md")).toEqual([]);
  });

  test("a new note becomes markdown whether or not you typed the extension", () => {
    expect(ensureMarkdown("plan")).toBe("plan.md");
    expect(ensureMarkdown("plan.md")).toBe("plan.md");
    expect(ensureMarkdown("  plan  ")).toBe("plan.md");
    expect(ensureMarkdown("plan.MD")).toBe("plan.MD");
  });

  test("bytes read as a glance, not an audit", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(900)).toBe("900 B");
    expect(formatBytes(2048)).toBe("2.0 KB");
    expect(formatBytes(2_500_000)).toBe("2.4 MB");
    expect(formatBytes(undefined)).toBe("");
  });

  test("an archived path knows where it came from", () => {
    expect(restoreTargetFor("4-archive/2026-08-26T09-14-02-113Z/1-projects/foo.md")).toBe(
      "1-projects/foo.md",
    );
    expect(restoreTargetFor("1-projects/foo.md")).toBeNull();
  });

  test("an archive that keeps the workspace's shape restores by taking its own name off", () => {
    expect(restoreTargetFor("9-archive/1-projects/launch/plan.md")).toBe("1-projects/launch/plan.md");
    expect(restoreTargetFor("Archive/Work/Projects/launch", "Archive")).toBe("Work/Projects/launch");
  });

  test("every archive-role folder restores, whatever its number", () => {
    // A new workspace archives into `9-archive`; an older PARA one into
    // `4-archive`, or a preset's `5-archive`. The word decides the role, so
    // all three restore the same way and none needs renaming first.
    expect(restoreTargetFor("9-archive/2026-10-08T09-14-02-113Z/1-projects/foo.md")).toBe(
      "1-projects/foo.md",
    );
    expect(restoreTargetFor("5-archive/2026-10-08T09-14-02-113Z/2-areas/bar.md")).toBe(
      "2-areas/bar.md",
    );
    expect(restoreTargetFor("archive/2026-10-08T09-14-02-113Z/3-resources/baz.md")).toBe(
      "3-resources/baz.md",
    );
  });

  test("a folder that only looks like an archive does not restore", () => {
    expect(restoreTargetFor("old-archive/2026-10-08T09-14-02-113Z/1-projects/foo.md")).toBeNull();
    expect(restoreTargetFor("1-projects/2026-10-08/archive/foo.md")).toBeNull();
    expect(restoreTargetFor("9-archive")).toBeNull();
  });
});

describe("names the bucket would refuse", () => {
  test("an empty name", () => {
    expect(describeNameProblem("   ")).toMatch(/Give it a name/);
  });

  test("a slash, with the alternative offered", () => {
    expect(describeNameProblem("a/b.md")).toMatch(/Use Move/);
  });

  /** `.history/` and `.audit/` are real folders they can see from Obsidian. */
  test("a leading dot, explained rather than just refused", () => {
    expect(describeNameProblem(".secret.md")).toMatch(/history and audit/);
  });

  test("privacy.md, because it is generated", () => {
    expect(describeNameProblem("privacy.md")).toMatch(/generated from your visibility settings/);
  });

  test("a control character", () => {
    expect(describeNameProblem("a\u0000b.md")).toMatch(/cannot store/);
    expect(describeNameProblem("a\\b.md")).toMatch(/cannot store/);
  });

  test("an ordinary name is fine", () => {
    expect(describeNameProblem("Q3 plan.md")).toBeNull();
  });
});

describe("moves that cannot work are refused before the round trip", () => {
  test("into itself", () => {
    expect(describeMoveProblem("1-projects", "1-projects/plans")).toMatch(/inside itself/);
    expect(describeMoveProblem("1-projects", "1-projects")).toMatch(/folder you are moving/);
  });

  test("to where it already is", () => {
    expect(describeMoveProblem("1-projects/a.md", "1-projects")).toMatch(/already there/);
  });

  test("a legal move says nothing and lands where you would expect", () => {
    expect(describeMoveProblem("1-projects/a.md", "2-areas")).toBeNull();
    expect(moveTargetFor("1-projects/a.md", "2-areas")).toBe("2-areas/a.md");
    expect(moveTargetFor("1-projects/a.md", "")).toBe("a.md");
  });

  /** Sayo, 2026-12-14: a clash resolves on its own. It was a refusal naming the path it clashed with. */
  test("onto a name already there, it takes the next free one and never overwrites", () => {
    const into = (from: string, ...taken: string[]) => moveTargetFor(from, "2-areas", new Set(taken));
    expect(into("1-projects/a.md", "a.md")).toBe("2-areas/a-2.md");
    expect(into("1-projects/a.md", "a.md", "a-2.md")).toBe("2-areas/a-3.md");
    // The two-part extensions decide what a file opens as, so the number never splits one.
    expect(into("1-projects/map.excalidraw.md", "map.excalidraw.md")).toBe("2-areas/map-2.excalidraw.md");
    expect(into("1-projects/home.page.md", "home.page.md")).toBe("2-areas/home-2.page.md");
    // A folder has no extension, whatever its name holds.
    expect(into("1-projects/v1.2", "v1.2")).toBe("2-areas/v1.2-2");
  });
});

describe("duplicate naming matches the server's", () => {
  test("Obsidian's convention", () => {
    expect(duplicateName("foo.md", new Set())).toBe("foo copy.md");
    expect(duplicateName("foo.md", new Set(["foo copy.md"]))).toBe("foo copy 2.md");
  });

  test("a folder keeps its whole name", () => {
    expect(duplicateName("plans", new Set())).toBe("plans copy");
  });
});

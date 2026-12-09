import { describe, expect, test } from "vitest";
import { DEVELOPER_WORDS, renderIndex } from "../../functions/lib/scaffold/readmes";

/**
 * SUPA-199 step 1: the first note a new person opens speaks plainly. The
 * Dec 1 onboarding audit found it "full of dev words (rclone, .context/,
 * PARA)"; Sayo's sign-in redo drops them. Every shape `renderIndex` draws is
 * held to the same list, so a word added back fails here.
 */
describe("a new workspace's front page uses no developer words", () => {
  const shapes = [
    ["personal, starting folders", renderIndex("para", [], "personal")],
    ["shared, starting folders", renderIndex("para", [], "shared")],
    ["personal, own folders", renderIndex("custom", [{ folder: "clients", description: "One folder per client." }], "personal")],
    ["shared, own folders", renderIndex("custom", [{ folder: "clients", description: "One folder per client." }], "shared")],
    ["personal, no folders", renderIndex("custom", [], "personal")],
  ] as const;

  for (const [name, body] of shapes) {
    test(name, () => {
      // The front matter is the manifest marker tools read, not prose.
      const prose = body.split("\n---\n").slice(1).join("\n");
      for (const word of DEVELOPER_WORDS) expect(prose).not.toContain(word);
      expect(body.startsWith("---\nrole: context-manifest\n")).toBe(true);
    });
  }

  test("still says what each starting folder is for, one line each", () => {
    const body = renderIndex("para", [], "personal");
    expect(body).toContain("## Folders");
    expect(body).toContain("`inbox/` —");
  });
});

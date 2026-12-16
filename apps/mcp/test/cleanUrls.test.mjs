import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { withAppLink } from "../src/notes/appLink.js";
import cleanUrlsModule from "../../../packages/shared/src/cleanUrls.cjs";

const {
  CLEAN_URLS_FLAG,
  buildCleanPathIndex,
  cleanNotePathFor,
  consolePathWithoutIndex,
  resolveCleanNotePath,
  cleanConsolePath,
  cleanConsoleUrl,
  cleanSitePath,
  hasPercentEncoding,
  normalizeNotePath,
  normalizeWorkspaceSlug,
} = cleanUrlsModule;

describe("MCP Clean URLs (SUPA-233 Option A)", () => {
  const origin = "https://context.lc";

  it("keeps legacy /note/@slug/<encoded> link format when cleanUrls flag is OFF (default)", () => {
    const readResult = {
      content: [{ type: "text", text: "etag: abc123\npath: 1-projects/My Note.md\n\nHello" }],
    };
    const out = withAppLink("read_note", { path: "1-projects/My Note.md" }, readResult, {
      origin,
      slug: "supa",
    });
    assert.match(out.content[0].text, /link: https:\/\/context\.lc\/note\/@supa\/1-projects\/My%20Note\.md/);
  });

  it("names the stored path verbatim in a clean console URL when it needs no percent-encoding (flag ON)", () => {
    const readResult = {
      content: [{ type: "text", text: "etag: abc123\npath: 1-Projects/Brief.md\n\nHello" }],
    };
    const outRead = withAppLink("read_note", { path: "1-Projects/Brief.md" }, readResult, {
      origin,
      slug: "Supa",
      cleanUrls: true,
    });
    const readLink = outRead.content[0].text.match(/link: (\S+)/)?.[1];
    // Case kept: the app resolves the stored path and moves to its clean path.
    assert.equal(readLink, "https://context.lc/console/supa/1-Projects/Brief.md");
    assert.equal(hasPercentEncoding(readLink), false);

    const writeResult = {
      content: [{ type: "text", text: "written: organization (etag xyz)" }],
    };
    const outWrite = withAppLink("write_note", { path: "organization" }, writeResult, {
      origin,
      slug: "@supa",
      cleanUrls: true,
    });
    const writeLink = outWrite.content[0].text.match(/link: (\S+)/)?.[1];
    assert.equal(writeLink, "https://context.lc/console/supa/organization");
    assert.equal(hasPercentEncoding(writeLink), false);
  });

  it("never guesses a normalized path for a stored path that would need encoding (flag ON)", () => {
    // "Notes/A B.md" and "notes/a-b.md" normalize alike; a guessed clean link could open the other.
    const readResult = {
      content: [{ type: "text", text: "etag: abc123\npath: Notes/A B.md\n\nHello" }],
    };
    const out = withAppLink("read_note", { path: "Notes/A B.md" }, readResult, {
      origin,
      slug: "supa",
      cleanUrls: true,
    });
    assert.match(out.content[0].text, /link: https:\/\/context\.lc\/note\/@supa\/Notes\/A%20B\.md/);
    // A page keeps its viewer link, whose grammar needs the @.
    const pageResult = { content: [{ type: "text", text: "etag: e\npath: website/home.page.md\n\nHi" }] };
    const page = withAppLink("read_note", { path: "website/home.page.md" }, pageResult, {
      origin,
      slug: "supa",
      cleanUrls: true,
    });
    assert.match(page.content[0].text, /link: https:\/\/context\.lc\/p\/@supa\/website\/home\.page\.md/);
  });

  it("normalizes workspace handles and note paths with zero percent-encoding", () => {
    assert.equal(CLEAN_URLS_FLAG, "urls.clean-urls");
    assert.equal(normalizeWorkspaceSlug("@KingdomCity-NYC"), "kingdomcity-nyc");
    assert.equal(normalizeWorkspaceSlug("%40Supa"), "supa");
    assert.equal(normalizeNotePath("Projects/Clean URLs/Brief.md"), "projects/clean-urls/brief.md");
    assert.equal(cleanSitePath("@KingdomCity-NYC"), "/kingdomcity-nyc");
    assert.equal(cleanSitePath("@KingdomCity-NYC", "/About/Team"), "/kingdomcity-nyc/about/team");
    assert.equal(cleanConsolePath("@Supa"), "/console/supa");
    assert.equal(cleanConsolePath("@Supa", "organization"), "/console/supa/organization");
    assert.equal(
      cleanConsoleUrl("https://context.lc", "@Supa", "1-Projects/My Note.md"),
      "https://context.lc/console/supa/1-projects/my-note.md",
    );
    assert.equal(
      hasPercentEncoding(cleanConsoleUrl("https://context.lc", "@Supa", "1-Projects/My Note.md")),
      false,
    );
  });

  describe("clean path index (stored <-> clean, SUPA-233)", () => {
    const tree = [
      "Notes/A B.md",
      "notes/a-b.md",
      "Notes/a&b.md",
      "Projects/Clean URLs/Brief.md",
      "Café & Résumé/Plan (v2).md",
      "organization.md",
      "settings",
      "Settings/inside.md",
      { path: "projects", kind: "folder" },
      "projects",
      "Plan Q1.md",
      "plan-q1.md",
    ];

    it("gives every stored path one clean path and resolves each back to it", () => {
      const index = buildCleanPathIndex(tree);
      const seen = new Set();
      for (const [stored, clean] of index.toClean) {
        assert.equal(seen.has(clean), false, `duplicate clean path ${clean}`);
        seen.add(clean);
        assert.equal(hasPercentEncoding(clean), false);
        assert.match(clean, /^[a-z0-9._\/-]+$/);
        assert.equal(resolveCleanNotePath(index, clean), stored);
      }
    });

    it("mixed case, spaces and punctuation open the stored note", () => {
      const index = buildCleanPathIndex(tree);
      assert.equal(cleanNotePathFor(index, "Projects/Clean URLs/Brief.md"), "projects-2/clean-urls/brief.md");
      assert.equal(resolveCleanNotePath(index, "projects-2/clean-urls/brief.md"), "Projects/Clean URLs/Brief.md");
      assert.equal(cleanNotePathFor(index, "Café & Résumé/Plan (v2).md"), "cafe-resume/plan-v2.md");
      assert.equal(resolveCleanNotePath(index, "cafe-resume/plan-v2.md"), "Café & Résumé/Plan (v2).md");
      // An old link naming the stored path literally resolves to itself.
      assert.equal(resolveCleanNotePath(index, "Notes/A B.md"), "Notes/A B.md");
      assert.equal(resolveCleanNotePath(index, "nowhere/missing.md"), null);
    });

    it("collisions: an already-clean name keeps its path, the others take -2, -3", () => {
      const index = buildCleanPathIndex(tree);
      assert.equal(cleanNotePathFor(index, "notes/a-b.md"), "notes/a-b.md");
      assert.equal(cleanNotePathFor(index, "Notes/A B.md"), "notes-2/a-b.md");
      assert.equal(cleanNotePathFor(index, "Notes/a&b.md"), "notes-2/a-b-2.md");
      assert.equal(cleanNotePathFor(index, "plan-q1.md"), "plan-q1.md");
      assert.equal(cleanNotePathFor(index, "Plan Q1.md"), "plan-q1-2.md");
    });

    it("a folder owns its name over a clashing note", () => {
      const index = buildCleanPathIndex([{ path: "projects", kind: "folder" }, "Projects"]);
      assert.equal(cleanNotePathFor(index, "projects"), "projects");
      assert.equal(cleanNotePathFor(index, "Projects"), "projects-2");
    });

    it("never hands out /console/<ws>/settings, which is the Settings route", () => {
      const index = buildCleanPathIndex(tree);
      assert.equal(cleanNotePathFor(index, "settings"), "settings-3");
      assert.equal(cleanNotePathFor(index, "Settings/inside.md"), "settings-2/inside.md");
      assert.equal(resolveCleanNotePath(index, "settings"), "settings");
      assert.equal(cleanNotePathFor(null, "settings"), null);
      assert.equal(cleanNotePathFor(null, "settings/x.md"), null);
      assert.equal(consolePathWithoutIndex("supa", "Settings/x.md"), null);
    });

    it("the same tree in any order gives the same answer", () => {
      const forward = buildCleanPathIndex(tree);
      const backward = buildCleanPathIndex([...tree].reverse());
      assert.deepEqual([...forward.toClean].sort(), [...backward.toClean].sort());
    });

    it("without an index, only an already-clean path gets a clean link", () => {
      assert.equal(cleanNotePathFor(null, "projects/foo.md"), "projects/foo.md");
      assert.equal(cleanNotePathFor(null, "Projects/Foo.md"), null);
      assert.equal(cleanNotePathFor(null, "notes/A B.md"), null);
      assert.equal(consolePathWithoutIndex("@Supa", "Projects/Foo.md"), "/console/supa/Projects/Foo.md");
      assert.equal(consolePathWithoutIndex("supa", "Notes/A B.md"), null);
      assert.equal(consolePathWithoutIndex("supa", "../secret.md"), null);
      assert.equal(consolePathWithoutIndex("supa", ".hidden/x.md"), null);
    });
  });
});

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { withAppLink } from "../src/notes/appLink.js";
import cleanUrlsModule from "../../../packages/shared/src/cleanUrls.cjs";

const {
  CLEAN_URLS_FLAG,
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

  it("emits clean zero-percent-encoding console URLs for read_note and write_note when cleanUrls flag is ON", () => {
    const readResult = {
      content: [{ type: "text", text: "etag: abc123\npath: 1-Projects/My Note.md\n\nHello" }],
    };
    const outRead = withAppLink("read_note", { path: "1-Projects/My Note.md" }, readResult, {
      origin,
      slug: "Supa",
      cleanUrls: true,
    });
    const readLink = outRead.content[0].text.match(/link: (\S+)/)?.[1];
    assert.equal(readLink, "https://context.lc/console/supa/1-projects/my-note.md");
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
});

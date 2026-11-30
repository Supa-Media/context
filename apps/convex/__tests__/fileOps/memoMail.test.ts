import { describe, expect, test } from "vitest";
import { clearanceOf } from "../../functions/lib/clearance";
import { writeFile } from "../../functions/lib/fileOps";
import { NOW, capture } from "./fixtures.helpers";
import { keyedBucket, PARA_SEEDS, textAt } from "./keyedFixture.fileops1.helpers";

/**
 * A read-only mail note, a memo, saved through the control plane (`functions/lib/fileOps/memoMail.ts`; Dev,
 * 2026-11-30: "only the area owner or the delegate can post"). The app's save that goes this way is held to the rule
 * the gateway's saves are (`apps/mcp/test/mailMemo.test.mjs`).
 *
 * ## Sabotage record
 *
 * Dropping `assertMemoAllows` from `writeFile` failed "a line from anyone else is refused" and "only the owner turns it off".
 */
describe("a memo saved through the control plane", () => {
  const owner = clearanceOf("private");
  const AREA = '---\nowner: "@shyoh"\ndelegate: billy\n---\n\n# Product\n';
  const MEMO = "---\nread_only: true\n---\n\n# Memo\n\n```mail\n- 2026-11-30T10:00:00.000Z billy to everyone: Launch is Monday.\n```\n";
  const withLine = MEMO.replace(/```\n$/, "- 2026-11-30T11:00:00.000Z @kim to everyone: Tuesday?\n```\n");

  async function seeded() {
    const f = await keyedBucket(PARA_SEEDS);
    await writeFile(f.store, { path: "2-areas/product/about.md", text: AREA, clearance: owner, now: NOW });
    const made = await writeFile(f.store, { path: "2-areas/product/mail/memo.md", text: MEMO, clearance: owner, now: NOW, actorName: "shyoh" });
    return { f, etag: made.etag };
  }

  test("a line from anyone else is refused, naming who can post, and nothing lands", async () => {
    const { f, etag } = await seeded();
    const error = await capture(() =>
      writeFile(f.store, { path: "2-areas/product/mail/memo.md", text: withLine, expectedEtag: etag, clearance: owner, now: NOW, actorName: "kim" }),
    );
    expect(error.code).toBe("MAIL_READ_ONLY");
    expect(error.message).toMatch(/only @shyoh and billy can post here/);
    expect(await textAt(f, "2-areas/product/mail/memo.md")).toBe(MEMO);
  });

  test("the area's owner posts", async () => {
    const { f, etag } = await seeded();
    await writeFile(f.store, { path: "2-areas/product/mail/memo.md", text: withLine, expectedEtag: etag, clearance: owner, now: NOW, actorName: "shyoh" });
    expect(await textAt(f, "2-areas/product/mail/memo.md")).toBe(withLine);
  });

  test("only the owner turns it off; anyone edits its words", async () => {
    const { f, etag } = await seeded();
    const error = await capture(() =>
      writeFile(f.store, { path: "2-areas/product/mail/memo.md", text: MEMO.replace("read_only: true\n", ""), expectedEtag: etag, clearance: owner, now: NOW, actorName: "kim" }),
    );
    expect(error.code).toBe("MAIL_READ_ONLY");
    const words = await writeFile(f.store, { path: "2-areas/product/mail/memo.md", text: MEMO.replace("# Memo", "# Memo v2"), expectedEtag: etag, clearance: owner, now: NOW, actorName: "kim" });
    expect(words.path).toBe("2-areas/product/mail/memo.md");
  });
});

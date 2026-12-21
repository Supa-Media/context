// The mail footer's fallback count, for a mailbox whose workspace object did not count it (`mail/footer.js`
// `markdownOf`, flag `mcp.mail-footer-markdown`): the mail note's Markdown alone, never `read_note`, whose read in an
// object-home workspace replays the note's editing history (`ws.collab.read`, orient's slowest step: p50 2.9 s on 18%
// of orients, MCP step trace, production, 2026-12-19). What a reader may see is decided as `read_note` decides it.
//
// Sabotage record (applied, run, named test observed failing, reverted; 2026-12-21):
//  1. `markdownOf` without its `canSee` check
//     → "a mail note this connection may not see counts nothing" fails.
//  2. The flag check dropped, so the Markdown path always runs
//     → "with the flag off, the footer reads the note as read_note does" fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FOOTER_MARKDOWN_FLAG, mailFooter, withMailFooter } from "../src/mail/footer.js";
import { PRE_PARSED_RULES, PRIVACY_KEY, PrivacyOverrides } from "../src/privacy/engine.js";
import { isFlagId } from "../../../packages/shared/src/flags.cjs";

const PATH = "projects/plan/about.md";
const HIDDEN = "private/notes.md";
const RULES = [{ prefix: "projects", vis: "team" }, { prefix: "private", vis: "private" }];
const MAIL = (lines) => `---\ntitle: Plan\n---\n# Plan\n\n\`\`\`mail\n${lines.join("\n")}\n\`\`\`\n`;
const TEXT = MAIL([
  "- 2026-11-06T06:00:00.000Z lead (Claude) joined",
  "- 2026-11-06T06:00:01.000Z builder (Codex) joined",
  "- 2026-11-06T06:01:00.000Z lead (Claude) to builder [ask]: Is pricing done?",
]);

function world({ flags = [FOOTER_MARKDOWN_FLAG] } = {}) {
  const asked = { readInObject: 0, gets: [] };
  const boxes = {
    mb1: { mailboxId: "mb1", workspaceId: "ws", path: PATH, name: "builder", readThrough: null },
    mb2: { mailboxId: "mb2", workspaceId: "ws", path: HIDDEN, name: "builder", readThrough: null },
    mb3: { mailboxId: "mb3", workspaceId: "ws", path: "projects/gone.md", name: "builder", readThrough: null },
  };
  const bodies = { [PATH]: TEXT, [HIDDEN]: TEXT };
  const store = {
    mail: { workspaceId: "ws", get: async (id) => boxes[id] ?? null },
    // No `objectMail`: a store whose object does not count mail, so the footer reads the note itself.
    get: async (key) => {
      if (key === PRIVACY_KEY) return { [PRE_PARSED_RULES]: { rules: RULES, overrides: new PrivacyOverrides() }, etag: "e" };
      asked.gets.push(key);
      return key in bodies ? { key, etag: "n1", text: async () => bodies[key] } : null;
    },
    readInObject: async () => {
      asked.readInObject += 1;
      throw new Error("the editing history was read");
    },
  };
  const session = { scope: "team", flags };
  return { store, session, asked };
}

test("the flag is a known flag", () => {
  assert.equal(isFlagId(FOOTER_MARKDOWN_FLAG), true);
});

test("the footer counts new mail from the note's Markdown, without reading its editing history", async () => {
  const { store, session, asked } = world();
  const line = await mailFooter("mb1", { store, session });
  assert.match(line, /^mail: 1 new for builder in projects\/plan\/about\.md \(1 to you\), from lead\./);
  assert.equal(asked.readInObject, 0);
  assert.deepEqual(asked.gets, [PATH]);
});

test("a mail note this connection may not see counts nothing", async () => {
  const { store, session, asked } = world();
  assert.equal(await mailFooter("mb2", { store, session }), null);
  assert.deepEqual(asked.gets, [], "a note held back is never read");
});

test("a mail note that is not there counts nothing", async () => {
  const { store, session } = world();
  assert.equal(await mailFooter("mb3", { store, session }), null);
});

test("with the flag off, the footer reads the note as read_note does", async () => {
  const { store, session, asked } = world({ flags: [] });
  const result = { content: [{ type: "text", text: "answer" }] };
  await withMailFooter(result, { mailbox: "mb1" }, "orient", { store, session });
  assert.equal(asked.readInObject, 1, "read_note asked the object for the note and its editing history");
});

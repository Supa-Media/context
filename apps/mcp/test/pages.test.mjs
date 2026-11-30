/**
 * PAGES IN THE GATEWAY (Dev2, 2026-10-27: "lets do blocks and code at the same
 * time, i want extensibility, job results become pages"): a `.page.md` write
 * is checked like a form (`src/pages.js`), agents are given the format
 * (`orient about: "pages"`), and a page's cover is kept on the control plane
 * for its link card (`src/controlPlane/tree.js`). The format itself is proven
 * where it lives, `packages/shared/src/pages/`; these check what the gateway
 * does with it. Drawing the cover and telling a background job to deliver a
 * page are Tex's, and are proven in Tex's repo.
 *
 * ## Sabotage record
 *
 * Applied, suite run, named check observed failing, reverted.
 *
 *   the `isPagePath` check removed from `toolWriteNote` → "a page with a block
 *     that cannot be drawn is refused" fails.
 *   `pageSkillMissing` dropped from `toolWriteNote` → "a page is written only
 *     by a caller who read the page design skill" fails.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { PAGE_GUIDE, pageProblems, pageSkillMissing, repairPage } from "../src/pages.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { PrivacyOverrides } from "../src/privacy/engine.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";
import { PAGE_SKILL, PAGE_SKILL_STAMP } from "../src/pageSkill.js";
import { toolWriteNote } from "../src/tools/notes/write.js";
import { createTreeMethods, MAX_COVER_CHARS } from "../src/controlPlane/tree.js";
import { BLOCK_KINDS } from "../../../packages/shared/src/pages/blocks.cjs";

const GOOD = [
  "---",
  `skill: ${PAGE_SKILL_STAMP}`,
  "title: Dinner for 40",
  "kicker: Caterers",
  "---",
  "",
  "Three caterers can do **Nov 8**; Casa Lola is cheapest.",
  "",
  "```compare Quotes per head",
  "limit: 35",
  "- Casa Lola: $29 | Family style",
  "- Ember & Oak: $33 | Plated",
  "```",
  "",
  "## Next",
  "",
  "- [ ] Book the caterer",
  "",
].join("\n");

/** GOOD with Tex's drawing already in it, so its cover is drawn without being sent back for one (`pageDrawings.test.mjs`). */
const BROKEN = ["---", `skill: ${PAGE_SKILL_STAMP}`, "---", "# Sales", "", "```chart By month", "- Jan", "```", "", "```choose", "- Only one", "```", ""].join("\n");

test("a page whose blocks can be drawn passes; one that cannot names each line to fix", () => {
  assert.equal(pageProblems(GOOD), null);
  const refusal = pageProblems(BROKEN);
  assert.match(refusal, /not saved/);
  assert.match(refusal, /line 6: chart "By month": "Jan" needs a label first/);
  assert.match(refusal, /line 6: chart "By month": A chart needs at least two numbers/);
  assert.match(refusal, /line 10: choose: A choice needs at least two options/);
  assert.match(refusal, /orient about: "pages"/);
});

test("a page with a block that cannot be drawn is refused, before anything is looked up", async () => {
  // The store answers nothing: the refusal comes before the first lookup, as a broken form's does.
  const store = new Proxy({}, { get: (_, key) => (key === "then" ? undefined : () => assert.fail(`store.${String(key)} was used`)) });
  const result = await toolWriteNote(store, { kind: "private" }, {}, {}, { path: "projects/sales.page.md", content: BROKEN });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /chart "By month"/);
  // The same words in an ordinary note are just Markdown: the check is for pages only.
  const plain = await toolWriteNote({}, { kind: "private" }, {}, {}, { path: "projects/sales.md", content: BROKEN }).catch((error) => ({ thrown: error }));
  assert.doesNotMatch(JSON.stringify(plain), /needs a label first/);
});

test("a page is written only by a caller who read the page design skill as it is now", async () => {
  // The skill is what orient about: "pages" answers, and it ends with the stamp a page must carry.
  assert.equal(PAGE_GUIDE, PAGE_SKILL);
  assert.match(PAGE_SKILL, /^# Page design skill/);
  assert.ok(PAGE_SKILL.trimEnd().endsWith(`skill: ${PAGE_SKILL_STAMP}\``));
  assert.match(PAGE_SKILL_STAMP, /^pages-[0-9a-f]{8}$/);
  assert.equal(pageSkillMissing(GOOD), null);
  const unread = GOOD.replace(`skill: ${PAGE_SKILL_STAMP}\n`, "");
  assert.match(pageSkillMissing(unread), /read the page design skill first/);
  assert.match(pageSkillMissing(unread), /orient about: "pages"/);
  assert.match(pageSkillMissing(GOOD.replace(PAGE_SKILL_STAMP, "pages-00000000")), /older page design skill/);
  // The refusal is the read: it carries the whole skill and its stamp, and says to write the page again, never a plain
  // note (2026-10-27: refused in a WhatsApp group, Tex saved a plain note and said pages "wouldn't save from this chat").
  assert.ok(pageSkillMissing(unread).includes(PAGE_SKILL));
  assert.ok(pageSkillMissing(unread).includes(`skill: ${PAGE_SKILL_STAMP} in its front matter`));
  assert.match(pageSkillMissing(unread), /Never save it as a plain note instead/);
  // Refused before anything is looked up, and only for pages.
  const store = new Proxy({}, { get: (_, key) => (key === "then" ? undefined : () => assert.fail(`store.${String(key)} was used`)) });
  const refused = await toolWriteNote(store, { kind: "private" }, {}, {}, { path: "projects/dinner.page.md", content: unread });
  assert.equal(refused.isError, true);
  assert.match(refused.content[0].text, /page design skill/);
  assert.ok(refused.content[0].text.includes(PAGE_SKILL_STAMP), "the refused writer is handed the stamp with the skill");
  const plain = await toolWriteNote({}, { kind: "private" }, {}, {}, { path: "projects/dinner.md", content: unread }).catch((error) => ({ thrown: error }));
  assert.doesNotMatch(JSON.stringify(plain), /page design skill/);
});

test("the format guide lists every block kind the checks know", () => {
  for (const kind of Object.keys(BLOCK_KINDS)) assert.match(PAGE_GUIDE, new RegExp(`\`${kind}\`: `), kind);
  assert.match(PAGE_GUIDE, /```` ```box height=320 ````/);
});

test("a cover goes to the control plane with the person's own token, and a huge one does not go", async () => {
  const posts = [];
  const tree = createTreeMethods({ post: async (path, body) => (posts.push([path, body]), { recorded: true }) });
  assert.equal(await tree.recordPageCover("tok", "ws1", "projects/dinner.page.md", "iVBORw0KGgo="), true);
  assert.deepEqual(posts, [["/gateway/page-cover", { path: "projects/dinner.page.md", png: "iVBORw0KGgo=", accessToken: "tok", expectedWorkspaceId: "ws1" }]]);
  assert.equal(await tree.recordPageCover("tok", "ws1", "projects/dinner.page.md", "A".repeat(MAX_COVER_CHARS + 1)), false);
  assert.equal(posts.length, 1);
});

/*
  The Nov Babies job (2026-11-12) wrote four places rows as "- Name | detail"
  and the page was refused ("needs a label first"). That slip has one reading,
  so the saver fixes it and says so. Sabotage: `repairPage` returning its
  input unchanged fails both tests below.
*/
const SLIPPED = ["---", `skill: ${PAGE_SKILL_STAMP}`, "---", "# Fun for 20", "", "```places Escape Room Madness", "need: 20 players", "- Escape Room Madness | Team puzzle rooms, book two rooms for 20", "  price: $40 a person", "```", ""].join("\n");

test("a row written '- Name | detail' where a label is needed is fixed, not refused; a slip with no single reading is still refused", () => {
  assert.match(pageProblems(SLIPPED), /needs a label first, a name and a colon/);
  const { content, fixed } = repairPage(SLIPPED);
  assert.equal(pageProblems(content), null);
  assert.match(content, /^- Escape Room Madness: Team puzzle rooms, book two rooms for 20$/m);
  assert.match(content, /^  price: \$40 a person$/m, "the fields under it are untouched");
  assert.equal(fixed.length, 1);
  assert.deepEqual(repairPage(GOOD), { content: GOOD, fixed: [] }, "a page with nothing to fix is left as it is");
  const still = repairPage(BROKEN);
  assert.equal(still.content, BROKEN, "'- Jan' alone has no second part to make a value of");
  assert.match(pageProblems(still.content), /needs a label first/);
});

test("the write saves the fixed page and its answer says what was fixed", async () => {
  const store = withPrivacyAuthority(withServedTree(createMemoryStore()), {
    rules: { etag: "rows-v1", accessVersion: 1, folders: [{ prefix: "notes", visibility: "team" }], notes: [] },
    async setAccess(change) {
      return { ok: true, version: (change.expectedVersion ?? 1) + 1 };
    },
  });
  const result = await toolWriteNote(store, "private", [{ prefix: "notes", vis: "team" }], new PrivacyOverrides(), { path: "notes/fun.page.md", content: SLIPPED });
  assert.notEqual(result.isError, true, result.content?.[0]?.text);
  assert.match(result.content[0].text, /page: fixed 1 row so it could be drawn: "- Escape Room Madness \| …" written as "- Escape Room Madness: …"/);
  const saved = await store.get("notes/fun.page.md");
  assert.match(await saved.text(), /- Escape Room Madness: Team puzzle rooms/);
});

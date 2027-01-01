// A row a group chat holds only to view is read by it and never changed: the workspace object, which alone renders a
// chat's rules (`src/workspaceStore/chatRules.js`), names it in the rules' `readOnly`, and the store refuses the change
// (`src/store/readOnlyRows.js`). Every value is fake.
//
// Sabotage: leave `readOnly` out of `chatRulesFrom` → every test here fails.
import { test } from "node:test";
import assert from "node:assert/strict";

import { chatRulesFrom, chatTokens } from "../src/workspaceStore/chatRules.js";
import { readOnlyAt } from "../src/store/readOnlyRows.js";

const GUEST = {
  accessVersion: 4,
  folders: [
    { prefix: "home", visibility: "@#home" },
    { prefix: "guides", visibility: "@#guides" },
    { prefix: "guides/drafts", visibility: "@#drafts" },
    { prefix: "staff", visibility: "@#staff" },
  ],
  notes: [
    { path: "home/fixed.md", visibility: "@#fixed" },
    { path: "guides/open.md", visibility: "@#open" },
    { path: "staff/own.md", visibility: "private" },
  ],
};
// Names as a grant holds them: an edit grant carries both, with or without the `@`.
const NAMES = ["#home", "#home!edit", "@#guides", "#drafts", "#drafts!edit", "#fixed", "#open", "#open!edit"];

test("the rules name what the chat holds only to view", () => {
  const rules = chatRulesFrom(GUEST, chatTokens(NAMES));
  assert.deepEqual(rules.readOnly, { folders: ["guides"], notes: ["home/fixed.md"] });
  assert.equal(rules.folders.find(({ prefix }) => prefix === "guides").visibility, "team", "still read");
  assert.equal(rules.folders.find(({ prefix }) => prefix === "staff").visibility, "private", "what it does not hold is closed, not view-only");
});

test("the nearest setting decides what it may change", () => {
  const rules = chatRulesFrom(GUEST, chatTokens(NAMES));
  const closed = ["home/fixed.md", "guides/a.md", "Guides/A.md", "guides/b.md", "guides"];
  const open = ["home/a.md", "guides/drafts/a.md", "guides/open.md"];
  assert.deepEqual([...closed, ...open].filter((path) => readOnlyAt(rules, path)), closed);
});

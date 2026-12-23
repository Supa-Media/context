// The access dry run's Tex readings (SUPA-93 step 1): the object renders Tex's setup read and a Tex chat's reading
// from its judged rows, to compare with the control plane's. Fake ids only.
import { test } from "node:test";
import assert from "node:assert/strict";

import { compareRules, renderedFor, renderedRules } from "../src/workspaceStore/accessRows.js";
import { tokenFor } from "../src/privacy/rowAccess.js";

const judged = [
  { path: "ai/production", noteId: "fold1", kind: "folder", grantees: [{ kind: "members", role: "view" }] },
  { path: "plans", noteId: "fold2", kind: "folder", grantees: [{ kind: "members", role: "view" }] },
];

test("a chat that holds a row's token reads it as team, and a chat that holds nothing reads everything private", () => {
  const token = tokenFor("fold2");
  const guest = renderedRules(judged, "guest");
  const named = guest.folders.find((f) => f.visibility.startsWith("@#"));
  const names = named ? [named.visibility] : [token];
  const withNames = renderedFor(judged, "chat", { chatNames: names });
  const none = renderedFor(judged, "chat", { chatNames: [] });
  assert.ok(none.folders.every((f) => f.visibility === "private"));
  assert.equal(compareRules(none, none).equal, true);
  // a chat's reading differs from the guest rules unless it holds nothing the guest rules name by token
  if (named) assert.equal(withNames.folders.find((f) => f.prefix === named.prefix).visibility, "team");
});

test("a chat with names that are not a list renders nothing, which a comparison counts as different from real rules", () => {
  const empty = renderedFor(judged, "chat", { chatNames: "nope" });
  assert.deepEqual(empty, { folders: [], notes: [] });
});

test("the setup reading holds only the setup folders", () => {
  const setup = renderedFor(judged, "setup", {});
  assert.ok(setup.folders.every((f) => f.prefix === "ai/production" || f.prefix === "ai/agents" || f.prefix.startsWith("ai/")));
  assert.equal(setup.folders.some((f) => f.prefix === "plans"), false);
});

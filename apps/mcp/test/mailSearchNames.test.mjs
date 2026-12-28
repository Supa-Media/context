// Mail search rechecks each hit's note with the reader's names (`tools/notes/mailSearch.js`). A session can carry those
// names as an array, and `canSee` needs a Set: with hits found, an array threw `grantedGroups.has is not a function`
// (Torvalds's review of #1796, cde43f98). Made-up mail only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { toolSearchMail } from "../src/tools/notes/mailSearch.js";

const said = (result) => result.content.map((part) => part.text).join("\n");

function store(names) {
  return {
    env: {},
    actor: { workspaceId: "ws_fake", userId: "u-mira", grantId: "g-1", name: "@mira", formerNames: [] },
    objectReading: {
      client: {
        facts: async () => ({
          served: true,
          hits: [{ at: "2026-12-24T20:06:00.000Z", from: "mira", path: "hr/mail/pay-thread.md", text: "Is the bonus approved?" }],
        }),
      },
      home: "object",
      behind: false,
      scope: "team",
      names,
      workspaceId: "ws_fake",
      userId: "u-mira",
    },
  };
}
const rules = [{ prefix: "hr", vis: "@hr" }];

for (const [label, names] of [["an array", ["@hr"]], ["a Set", new Set(["@hr"])]]) {
  test(`mail search answers its hits when the reader's names are ${label}`, async () => {
    const answer = said(await toolSearchMail(store(names), "team", rules, undefined, { query: "bonus" }));
    assert.match(answer, /hr\/mail\/pay-thread\.md/, answer);
    assert.match(answer, /bonus approved/, answer);
  });
}

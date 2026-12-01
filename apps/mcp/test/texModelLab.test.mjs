/**
 * `tex_model` purpose `lab-note-run` (`src/tools/texModel.js` `labAction`): only a Tex developer's grant runs a Lab
 * round, asked of the control plane's `/gateway/tex/lab-developer` on every call. The Lab test chats' `who`, asked
 * here before, left with them on 2026-11-30, so every developer was refused until this asked the live route.
 *
 * Sabotage (temporary local edit, reverted, 2026-12-01): asking `labSandbox(token, "who")` again, as before
 *   → "a developer's grant goes on to its start" fails.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { texModelAction } from "../src/tools/texModel.js";

const SESSION = { accessToken: `cat_lab_example_${"0".repeat(24)}`, workspaceId: "ws_example_dev" };

function plane(developer) {
  const asked = [];
  return {
    asked,
    controlPlane: {
      async texLabDeveloper(token) {
        asked.push(["developer", token]);
        if (developer instanceof Error) throw developer;
        return developer;
      },
      async recordBuiltinUsage() {},
      async startBuiltinTurn(token, workspaceId, options) {
        asked.push(["start", token, workspaceId, options]);
        return { allowed: true };
      },
    },
  };
}

const text = (result) => JSON.stringify(result);

test("a developer's grant goes on to its start, counted as a Lab run on that grant", async () => {
  const p = plane(true);
  const result = await texModelAction({ purpose: "lab-note-run", op: "start" }, SESSION, { env: {}, controlPlane: p.controlPlane });
  assert.deepEqual(p.asked[0], ["developer", SESSION.accessToken], "the developer check is asked first, on this very grant");
  assert.deepEqual(p.asked[1], ["start", SESSION.accessToken, SESSION.workspaceId, { labRun: true }]);
  assert.match(text(result), /"allowed":true/);
});

test("a grant that is not a developer's, or a control plane that fails, runs nothing", async () => {
  for (const answer of [false, new Error("unreachable")]) {
    const p = plane(answer);
    const result = await texModelAction({ purpose: "lab-note-run", op: "start" }, SESSION, { env: {}, controlPlane: p.controlPlane });
    assert.match(text(result), /Only Tex developers run Lab rounds/);
    assert.equal(p.asked.filter(([kind]) => kind === "start").length, 0, "no round is started");
  }
});

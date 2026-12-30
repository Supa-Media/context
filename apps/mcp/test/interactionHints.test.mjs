import assert from "node:assert/strict";
import test from "node:test";
import { labelOwnRequests } from "../src/asks/interactionHints.js";
import { interactionOf } from "../../../packages/sdk/interactions.js";

const ask = (body, extra = {}) => {
  const row = { ask: "ob-2", source: "comment", request: body, ...extra };
  return { ...row, interaction: interactionOf(row) };
};
const session = { workspaceId: "test", actorUserId: "ada" };
test("labels are advisory, scoped to the request, and never settle anything", async () => {
  let calls = 0;
  const model = async words => {
    assert.deepEqual(words, ["Good to go?"]);
    calls++;
    return ["approval"];
  };
  const read = async () => {
    const row = ask("Good to go?");
    await labelOwnRequests({}, session, [row, ask("Closed", {answer: "done"}), ask("Private", {with_tex: true}),
      ask("Formal", {approval: true}), ask("Explicit", {expects:"response"}), ask("None", {key:"assignee"})], model);
    assert.equal(row.interaction.expects, "approval");
    assert.equal(row.interaction.next, "answer");
    assert.equal(row.approval, undefined);
  };
  await read();
  await read();
  assert.equal(calls, 1);
});
test("unavailable or invalid classification cannot break an inbox", async () => {
  for (const request of ["uncertain", "unknown"]) {
    const row = ask(request);
    await labelOwnRequests({}, session, [row], async () => {
      if (request === "uncertain") throw Error();
      return ["accept"];
    });
    assert.equal(row.interaction.expects, "response");
  }
});

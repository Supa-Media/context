// Who still signs in through the control plane is counted by kind of client, and the line says nothing else
// (src/controlPlane/session.js `kindOfClient`). Sabotage: the runner's id, the token or the person in the line.
import { test } from "node:test";
import assert from "node:assert/strict";

import { createSessionMethods } from "../src/controlPlane/session.js";

const lineFor = async (session) => {
  const said = [];
  const log = console.log;
  console.log = (line) => said.push(line);
  try {
    const answer = await createSessionMethods({ post: async () => session, required: (value) => value }).resolveSession("cat_made_up");
    assert.equal(answer, session);
  } finally {
    console.log = log;
  }
  assert.equal(said.length, 1);
  return JSON.parse(said[0]);
};

test("a session the control plane answers is counted by its kind of client alone", async () => {
  const who = { actorUserId: "u_made_up", grantId: "g_made_up", clientName: "Made up" };
  for (const [session, client] of [
    [{ ...who, clientId: "context_texts" }, "context_texts"],
    [{ ...who, clientId: "context_texts", seatRun: { note: "a.md" } }, "seat_run"],
    [{ ...who, clientId: "mcp_client_1", helper: { name: "made-up" } }, "helper"],
    [{ ...who, clientId: "context_bot_runner_abc" }, "bot_runner"],
    [{ ...who, clientId: "mcp_client_abc" }, "app"],
    [{ ...who, clientId: "context_u_made_up_9" }, "app"],
    [null, "none"],
  ]) assert.deepEqual(await lineFor(session), { event: "session_from_convex", client });
});

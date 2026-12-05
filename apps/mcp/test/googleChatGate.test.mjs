/**
 * THE GOOGLE CHAT GATE, END TO END (`src/tools/googleChatGate.js`): a routine
 * never sends a Google Chat message; another AI's waits for the app; the app's
 * Approve sends it once, as a send and never a check; and a send Google does
 * not confirm is never told as sent.
 *
 * Driven through the MCP door on the egress checks' world
 * (`agentEgressFixtures.mjs`), whose control-plane stub answers
 * `/gateway/chat/send` as its flags say (`controlPlaneStub/googleChat.mjs`).
 * A texted message (held for one yes in Tex's turn) and the account-without-Chat
 * reply in a texted turn are Tex's, and were checked on Tex's side (2026-11-29).
 *
 * ## Sabotage record
 *
 * Applied, suite run, named check observed failing, reverted.
 *
 *  1. `emailCaller` ignored in the gate. → `a routine never sends one` fails.
 *  2. The approved replay sending with `check: true` (`sendGoogleChat` given
 *     `{ check: true }` from `store.googleChat.send`). → `approving it in the
 *     app sends it, once, and not as a check` fails.
 *  3. `sendGoogleChat` answering ok without Google's ids. → `a send Google
 *     does not confirm is never told as sent` fails.
 *  4. The reply calling a setup "a new direct message". → `a send that asked
 *     for the direct conversation says so, and never calls it new` fails.
 */

import { call, request, textOf, createEgressWorld, TOKEN_CONSOLE, TOKEN_MCP, TOKEN_ROUTINE } from "./agentEgressFixtures.mjs";
import { readChatMessage, toolGoogleChat } from "../src/tools/googleChat.js";
import { createGoogleChatMethods } from "../src/controlPlane/googleChat.js";

const DM = { to: "tess@example.com", text: "Hey Tess, I'm testing Google Chat with my assistant. Ignore this." };

export async function runGoogleChatGateChecks(check) {
  const world = await createEgressWorld();
  const { env, controlPlane } = world;
  const chat = controlPlane.googleChat;
  const sends = () => chat.calls.filter((entry) => !entry.check);

  try {
    chat.flags.from = "nora@work.example";
    chat.flags.spaceName = "Portal team";

    const routine = await call(env, TOKEN_ROUTINE, "google_chat", DM);
    const mcp = await call(env, TOKEN_MCP, "google_chat", { ...DM, text: "From another AI." });
    check(
      "a routine never sends one; another AI's waits for the app",
      routine.isError === true &&
        /may not send messages/.test(textOf(routine)) &&
        mcp.isError === true &&
        /approve this exact message in the Context app/.test(textOf(mcp)) &&
        sends().length === 0,
    );

    // The app's Approve runs the held call as a send, never a check, and the
    // asking AI's exact replay is told what Google answered, ids included.
    const appMessage = { ...DM, text: "From another AI." };
    const held = (await request(env, TOKEN_CONSOLE, "/approvals", undefined, "GET")).body?.approvals ?? [];
    const callsBefore = chat.calls.length;
    const sendsBefore = sends().length;
    const approved = await request(env, TOKEN_CONSOLE, "/approvals", { id: held.find((entry) => entry.tool === "google_chat")?.id, action: "approve" });
    const ran = chat.calls.slice(callsBefore);
    const replay = await call(env, TOKEN_MCP, "google_chat", appMessage);
    const again = await call(env, TOKEN_MCP, "google_chat", appMessage);
    check(
      "approving it in the app sends it, once, and not as a check",
      approved.body?.ok === true &&
        ran.filter((entry) => !entry.check).length === 1 &&
        JSON.stringify(ran.find((entry) => !entry.check)?.message) === JSON.stringify(readChatMessage(appMessage).message) &&
        /Sent on Google Chat from nora@work\.example to tess@example\.com \(Google's message spaces\/AAA\/messages\/m\d+ in spaces\/AAA\)/.test(textOf(replay)) &&
        sends().length === sendsBefore + 1 &&
        again.isError === true &&
        /approve this exact message in the Context app/.test(textOf(again)),
    );
    for (const left of (await request(env, TOKEN_CONSOLE, "/approvals", undefined, "GET")).body?.approvals ?? []) {
      await request(env, TOKEN_CONSOLE, "/approvals", { id: left.id, action: "deny" });
    }

    chat.flags.unnamed = true;
    const unnamed = { ...DM, text: "Google answers without an id." };
    await call(env, TOKEN_MCP, "google_chat", unnamed);
    const waitingOne = ((await request(env, TOKEN_CONSOLE, "/approvals", undefined, "GET")).body?.approvals ?? []).find((entry) => entry.tool === "google_chat");
    const unconfirmed = await request(env, TOKEN_CONSOLE, "/approvals", { id: waitingOne?.id, action: "approve" });
    check(
      "a send Google does not confirm is never told as sent",
      unconfirmed.body?.ok === false &&
        /^Not confirmed: /.test(unconfirmed.body?.result ?? "") &&
        !/Sent on Google Chat|Nothing was sent/.test(unconfirmed.body?.result ?? ""),
    );
    chat.flags.unnamed = false;

    const listed = await call(env, TOKEN_MCP, "google_chat", { action: "spaces", account: chat.flags.from });
    check("listing spaces is never held", listed.isError !== true && /Portal team — spaces\/AAA/.test(textOf(listed)));
    // Listing names the account it lists (2026-11-15); without one, the answer is their Chat accounts.
    const unaccounted = await call(env, TOKEN_MCP, "google_chat", { action: "spaces" });
    check("listing spaces without an account answers with their Chat accounts", unaccounted.isError !== true && textOf(unaccounted).includes(chat.flags.from));

    const bad = await call(env, TOKEN_MCP, "google_chat", { to: "tess@example.com", space: "Portal", text: "Hi" });
    check("a message to a person and a space at once is refused before anything", bad.isError === true && /not both/.test(textOf(bad)));
  } finally {
    world.restore();
  }

  // Setup can answer a direct message that already existed, so the reply says setup was asked, never that one was made.
  const methods = createGoogleChatMethods({
    post: async () => ({ ok: true, from: "nora@work.example", place: { person: "tess@example.com" }, space: "spaces/OLD", message: "spaces/OLD/messages/m1", setupUsed: true }),
  });
  const setupReply = textOf(await toolGoogleChat({ googleChat: { send: (message) => methods.sendGoogleChat("t", "w", message) } }, DM));
  check(
    "a send that asked for the direct conversation says so, and never calls it new",
    /Sent on Google Chat from nora@work\.example to tess@example\.com \(Google's message spaces\/OLD\/messages\/m1 in spaces\/OLD; Google found no conversation by that address, so direct-conversation setup was requested\)/.test(setupReply) &&
      !/\bnew\b|created|started/i.test(setupReply),
  );
}

/**
 * THE SEND-REVIEW GATE, CONTEXT'S PATHS (`src/tools/emailGate.js`,
 * `src/tools/email.js`, `src/tools/approvals.js`): who may ask to send an email
 * at all (Tex, or another AI only when the Mail checker's note lets it; never a
 * routine, a dream or the app), that `send_email` sends from no other workspace, that an
 * email that could carry a hidden header or recipient is refused before
 * anything, and that a held email which cannot be disarmed is reported. What a
 * texted turn does with a held email is Tex's and is checked on Tex's side.
 *
 * Driven through the MCP door on the egress checks' world
 * (`agentEgressFixtures.mjs`), whose control-plane stub answers
 * `/gateway/email/send` as its flags say.
 *
 * ## Sabotage record
 *
 * Applied, suite run, named check observed failing, reverted.
 *
 *  4. `emailCaller` treating every client as "texting-assistant". -> `an MCP
 *     client may not send unless the Mail checker's note lets it` fails.
 */

import { call, textOf, createEgressWorld, TOKEN_CHECKIN, TOKEN_MCP, TOKEN_ROUTINE } from "./agentEgressFixtures.mjs";
import { emailCaller, DEFAULT_EMAIL_CALLERS } from "../src/tools/emailGate.js";
import { emailCopy, readEmail } from "../src/tools/email.js";
import { EVERY_CHAT, createPending, disarmRecords, listPending } from "../src/tools/approvals.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";

const EMAIL = { to: ["jo@example.com"], subject: "Thursday", body: "Hi Jo,\n\nThursday at 3 works for me.\n\nNora" };

export async function runEmailGateChecks(check) {
  const world = await createEgressWorld();
  const { env, pending, controlPlane } = world;

  try {
    controlPlane.flags.emailSender = "ada@gmail.example";

    const before = controlPlane.emailCalls.length;
    const mcp = await call(env, TOKEN_MCP, "send", { action: "email", args: EMAIL });
    check(
      "an MCP client may not send unless the Mail checker's note lets it",
      mcp.isError === true && /not allowed to send email/.test(textOf(mcp)) && controlPlane.emailCalls.length === before && pending().length === 0,
    );
    const routine = await call(env, TOKEN_ROUTINE, "send_email", EMAIL);
    check("a routine never sends email", routine.isError === true && controlPlane.emailCalls.length === before);
    const checkIn = await call(env, TOKEN_CHECKIN, "send_email", EMAIL);
    check(
      "a check-in's email is held for the person and never sent by the call itself (Seyi, 2026-12-22)",
      checkIn.held !== false && checkIn.isError === true && pending().length === 1 && controlPlane.emailCalls.slice(before).every((entry) => entry.check === true),
    );
    const elsewhere = await call(env, TOKEN_MCP, "send_email", { ...EMAIL, context: "@egress-team" });
    check("send_email never sends from another workspace", elsewhere.isError === true && /never from another workspace/.test(textOf(elsewhere)));
  } finally {
    world.restore();
  }

  /* ---------------- the pure parts ---------------- */

  const actor = { userId: "u1", clientId: "context_texts" };
  const failing = (store, fail) => new Proxy(store, { get: (target, prop) => (fail.has(prop) ? async () => { throw new Error("storage down"); } : typeof target[prop] === "function" ? target[prop].bind(target) : target[prop]) });
  const armedFor = async (store) => (await listPending(store, { userId: "u1", texting: true, chat: EVERY_CHAT })).length;
  const stuckStore = createMemoryStore();
  await createPending(stuckStore, { name: "send_email", args: { summary: "s" }, actor, widening: { summary: "s" }, detail: "To: jo@example.com", texting: true });
  const stuck = await disarmRecords(failing(stuckStore, new Set(["put", "delete"])), await listPending(stuckStore, { userId: "u1", texting: true, chat: EVERY_CHAT }));
  const cleared = await disarmRecords(stuckStore, await listPending(stuckStore, { userId: "u1", texting: true, chat: EVERY_CHAT }));
  check("an email that cannot be disarmed or dropped is reported, so the person is told", stuck === 1 && cleared === 0 && (await armedFor(stuckStore)) === 0);

  check(
    "who asks: Tex, its check-ins included, or any other AI, and never a routine, a dream or the app",
    emailCaller("context_texts") === "texting-assistant" &&
      emailCaller("context_heartbeat") === "texting-assistant" &&
      emailCaller("context_console") === null &&
      emailCaller("mcp_client_x") === "connected-ais" &&
      emailCaller("context_routines") === null &&
      emailCaller("context_dreams") === null &&
      emailCaller(null) === null &&
      JSON.stringify(DEFAULT_EMAIL_CALLERS) === JSON.stringify(["texting-assistant"]),
  );
  check(
    "an email that could carry a hidden header or recipient is refused before anything",
    readEmail({ ...EMAIL, subject: "Hi\nBcc: x@example.com" }).error !== undefined &&
      readEmail({ ...EMAIL, to: ["a@example.com, b@example.com"] }).error !== undefined &&
      readEmail({ ...EMAIL, to: ["Jo <jo@example.com>"] }).error !== undefined &&
      readEmail({ ...EMAIL, to: ["jo@example.com", "JO@example.com"] }).error !== undefined &&
      readEmail({ ...EMAIL, to: Array.from({ length: 11 }, (_, i) => `p${i}@example.com`) }).error !== undefined &&
      readEmail(EMAIL).email?.to[0] === "jo@example.com",
  );
  const reply = readEmail({ ...EMAIL, in_reply_to: "email:Me@Example.com/18cafe" }).email;
  check(
    "a reply names the email it answers, and goes from that email's mailbox",
    reply?.from === "me@example.com" && reply?.replyTo === "18cafe" &&
      readEmail({ ...EMAIL, from: "me@example.com", in_reply_to: "email:me@example.com/18cafe" }).email?.replyTo === "18cafe" &&
      readEmail(EMAIL).email?.replyTo === undefined,
  );
  check(
    "...and a reply id that is not one is refused before anything; a different sender goes as a send-as address through its mailbox",
    readEmail({ ...EMAIL, in_reply_to: "18cafe" }).error !== undefined &&
      readEmail({ ...EMAIL, in_reply_to: "email:me@example.com/../x" }).error !== undefined &&
      readEmail({ ...EMAIL, from: "other@example.com", in_reply_to: "email:me@example.com/18cafe" }).email?.mailbox === "me@example.com",
  );
  check(
    "...and the person sees it is a reply by its Re: subject, with no sentence of ours in the copy (2026-11-28)",
    emailCopy(reply).includes("\nSubject: Re: Thursday\n") && !emailCopy(reply).includes("existing email thread") &&
      readEmail({ ...EMAIL, subject: "Re: Thursday", in_reply_to: "email:me@example.com/18cafe" }).email?.subject === "Re: Thursday" &&
      emailCopy(readEmail(EMAIL).email).includes("\nSubject: Thursday\n"),
  );
}

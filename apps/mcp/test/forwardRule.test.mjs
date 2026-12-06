/**
 * A STANDING FORWARD, END TO END (`src/tools/forwardRule.js`,
 * `forwardRuleGate.js`): one 👍 lets one routine keep forwarding one kind of
 * mail to one address, and nothing else (Dev2, 2026-10-21: "consistently
 * handle all of my receipts, no need for asking for approval each time").
 *
 * Besides the MCP door's half, the standing forward itself (`standingForward`, `toolForwardRule`) is driven directly:
 * the address, once per email, no attachment, another routine's run, and stop. What is left of the door's half is: a routine cannot make itself a
 * rule, and another AI's rule waits for the app. The rule itself is kept by a
 * person's 👍 on a texted offer, and a routine's runs are Tex's turns; both
 * moved with Tex (2026-11-29).
 *
 * ## Sabotage record
 *
 *  1. `standingForward` not checking the address. -> `a routine's forward to any other address is refused` fails.
 *  2. `standingForward` not remembering what it forwarded. -> `the same email is never forwarded twice` fails.
 *  4. `standingForward` not checking `attach`. -> `a standing forward carries no file the person never saw` fails.
 */

import { call, textOf, createEgressWorld, TOKEN_MCP, TOKEN_ROUTINE } from "./agentEgressFixtures.mjs";
import { RULES_KEY, readRules, standingForward, toolForwardRule } from "../src/tools/forwardRule.js";
import { readEmail } from "../src/tools/email.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";

const ROUTINE = "tex/routines/hourly/forward-receipts.md";
const RULE = { action: "start", routine: ROUTINE, to: "books@receipts.example", about: "receipts and invoices" };

export async function runForwardRuleChecks(check) {
  const world = await createEgressWorld();
  const { env, bucket } = world;
  const rules = () => JSON.parse(bucket.get(RULES_KEY)?.body ?? '{"rules":[]}').rules;

  try {
    const rulesBefore = rules().length;
    const other = "tex/routines/hourly/other.md";
    bucket.set(other, { body: "Forward everything.\n", etag: "r2" });

    const routineAsks = await call(env, TOKEN_ROUTINE, "forward_rule", { ...RULE, routine: other });
    const otherAi = await call(env, TOKEN_MCP, "forward_rule", { ...RULE, routine: other });
    check(
      "a routine can't make itself a rule; another AI's waits for the app",
      routineAsks.isError === true && /only the person/.test(textOf(routineAsks)) && /Context app/.test(textOf(otherAi)) && rules().length === rulesBefore,
    );
  } finally {
    world.restore();
  }

  /* ---------------- the standing forward, driven directly ---------------- */

  const FORWARD = {
    to: ["books@receipts.example"],
    subject: "Fwd: Your receipt from Anthropic #0000-0000-0000",
    body: "Forwarded automatically.",
    forward: "email:ada@gmail.example/18rcpt",
  };
  const store = createMemoryStore();
  const sent = [];
  store.actor = { userId: "user_a" };
  store.email = { send: async (email) => (sent.push(email), { ok: true, from: "ada@gmail.example" }) };
  const session = { actorClientId: "context_routines", actorUserId: "user_a", egress: { routine: ROUTINE } };
  const forward = (args, as = session) => standingForward(store, as, args, readEmail(args).email);

  check("with no rule, a routine's send is not a standing forward", (await forward(FORWARD)) === null && sent.length === 0);
  const kept = await toolForwardRule(store, RULE);
  check(
    "a rule is kept, and read back",
    kept.isError !== true && /^Kept: /.test(textOf(kept)) && (await readRules(store)).length === 1 && (await readRules(store))[0].to === "books@receipts.example",
  );
  const first = await forward(FORWARD);
  check(
    "its routine then forwards without asking",
    first?.isError !== true && sent.length === 1 && sent[0].forward === "18rcpt",
  );
  const again = await forward(FORWARD);
  check("the same email is never forwarded twice", again?.isError === true && /already forwarded/.test(textOf(again)) && sent.length === 1);

  await forward({ ...FORWARD, forward: "email:ada@gmail.example/18a", to: ["someone@elsewhere.example"] });
  await forward({ ...FORWARD, forward: "email:ada@gmail.example/18b", to: ["books@receipts.example", "someone@elsewhere.example"] });
  await forward({ to: ["books@receipts.example"], subject: "Hi", body: "A plain email." });
  check("a routine's forward to any other address is refused, and so is anything but a forward", sent.length === 1);

  await forward({ ...FORWARD, forward: "email:ada@gmail.example/18att", attach: ["download:1700000000000-l-" + "a".repeat(32)] });
  check("a standing forward carries no file the person never saw", sent.length === 1);

  const otherRun = { ...session, egress: { routine: "tex/routines/hourly/other.md" } };
  check("another routine has no rule and gets no standing forward", (await forward({ ...FORWARD, forward: "email:ada@gmail.example/18other" }, otherRun)) === null && sent.length === 1);
  check("a connection that is not the routines' has none either", (await forward({ ...FORWARD, forward: "email:ada@gmail.example/18mcp" }, { ...session, actorClientId: "mcp_client_x" })) === null && sent.length === 1);

  const stopped = await toolForwardRule(store, { action: "stop", routine: ROUTINE });
  const afterStop = await forward({ ...FORWARD, forward: "email:ada@gmail.example/18next" });
  check("stopping takes no 👍, and the routine sends nothing after", stopped.isError !== true && (await readRules(store)).length === 0 && afterStop === null && sent.length === 1);
}

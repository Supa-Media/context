/**
 * THE BUG-REPORT GATE, END TO END: a bug report filed by text reaches the
 * Context team only on the person's YES to that exact report, and their texts
 * go with it only then (`src/tools/reportGate.js`).
 *
 * Driven on `reportGate` itself, with a texted session the way Tex's door hands one over: a store whose
 * `reportProblem` records each report it is sent (texts included), and the texts Tex's Worker would read back
 * (`texRecentTurns`). Tex's own turn, the wording of its ask and the reading of a texted YES are Tex's, and are tested
 * in Tex's repo; a YES here is the approval the console or a texted ask settles (`settlePending`), replayed as asked.
 *
 * ## Sabotage record
 *
 * Applied, suite run, named check observed failing, reverted.
 *
 *  1. `report_problem` left out of `HELD_GATES`. → `a texted bug report is
 *     held, shown whole, and not sent` fails: it is sent at once.
 *  2. (Retired 2026-10-22: any yes, "ok" included, releases a report. The 👍 and courtesy checks of that time read
 *     Tex's own turn and are Tex's.)
 *  3. `reportGate` reading the texts before the approved replay (sending them
 *     with the held call). → `nothing of the texts leaves before the YES`
 *     fails.
 *  4. `reportGate` sending at once whenever their text asks, texts or not
 *     (2026-10-21). → `…but their texts still go only on a yes` fails.
 *  5. `reportGate` holding a report without texts again (2026-11-26). → `a
 *     report without their texts is sent at once…` fails.
 *  6. `reportGate` sending a report without texts from a turn that read
 *     outside words (2026-11-26). → `a report from a turn that read outside
 *     words is not filed silently` fails: it reaches the team.
 */

import { REPORT_TOOL, reportCopy, reportGate, TEXTED_REPORT_CAP } from "../src/tools/reportGate.js";
import { PENDING_PREFIX, replayAsAsked, settlePending } from "../src/tools/approvals.js";
import { newLedger } from "../../../packages/shared/src/texContract/egressLedger.cjs";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";

const USER = "user_egress";
const REPORT = { message: "Search found nothing for a note I know exists.", share_texts: true };
const TEXTS = [
  { role: "user", text: "find my avocado note" },
  { role: "assistant", text: "I couldn't find a note about avocados." },
];

/** A store for the gate: the reports it sent, and the person's recent texts with Tex. */
function world() {
  const store = createMemoryStore();
  const sent = [];
  store.actor = { userId: USER, clientId: "context_texts", client: "Context (texts)" };
  store.reportProblem = async (message, texts) => (sent.push({ message, texts }), { eventId: `ev${sent.length}` });
  store.texRecentTurns = async () => TEXTS;
  return { store, sent };
}

/** A session that came from Tex's texting client, as the door hands it: texting, with its own turn ledger. */
const texted = (over = {}) => ({
  actorUserId: USER,
  actorClientId: "context_texts",
  workspaceId: "ws_egress",
  scope: "team",
  scopes: ["context:read", "context:write"],
  egress: { texting: true, ledger: newLedger() },
  ...over,
});

/** Another AI client of the same person: no texting mark, so its report is its own. */
const mcp = { actorUserId: USER, actorClientId: "mcp_client_egress", workspaceId: "ws_egress", scope: "team", scopes: ["context:read", "context:write"] };

const pendingOf = async (store) => {
  const listed = await store.list({ prefix: PENDING_PREFIX });
  const records = [];
  for (const entry of listed.objects) records.push(JSON.parse(await (await store.get(entry.key)).text()));
  return records;
};

/** The person's YES to a held report: settled as the console or a texted ask settles it, and replayed as asked. */
function approve(store, session, id) {
  return settlePending(store, id, {
    userId: USER,
    action: "approve",
    actorScope: session.scope,
    run: (record) => replayAsAsked(store, session, record, (approver) => reportGate(record.args, { store, session: approver })),
  });
}

export async function runReportGateChecks(check) {
  {
    const { store, sent } = world();
    const asked = await reportGate(REPORT, { store, session: texted() });
    const facts = JSON.parse(asked.content[0].text);
    const held = await pendingOf(store);
    check(
      "a texted bug report is held, shown whole, and not sent",
      asked.held === true &&
        sent.length === 0 &&
        held.length === 1 &&
        facts.copy === "Search found nothing for a note I know exists.\n\nUp to the last 12 messages between us go with it, so they can see what happened.",
    );
    const again = await reportGate(REPORT, { store, session: texted() });
    check("the same report held again is not shown again", again.isError === true && (await pendingOf(store)).length === 1 && sent.length === 0);

    const yes = await approve(store, texted(), held[0].id);
    check(
      "a YES sends exactly that report, with their recent texts, and nothing waits after",
      yes.status === "approved" &&
        sent.length === 1 &&
        sent[0].message === REPORT.message &&
        sent[0].texts === "Them: find my avocado note\n\nTex: I couldn't find a note about avocados." &&
        (await pendingOf(store)).length === 0,
    );
  }

  {
    const { store, sent } = world();
    // A report with none of their texts is sent at once, the message alone: nobody is shown it or asked.
    const plain = await reportGate({ message: "The link in your last text did not open." }, { store, session: texted() });
    check(
      "a report without their texts is sent at once, the message alone, and nobody is shown it or asked",
      plain.isError !== true && sent.length === 1 && sent[0].texts === undefined && (await pendingOf(store)).length === 0,
    );
  }

  {
    const { store, sent } = world();
    await reportGate({ message: "Something else broke.", share_texts: true }, { store, session: texted() });
    const [record] = await pendingOf(store);
    const denied = await settlePending(store, record.id, { userId: USER, action: "deny", actorScope: "team" });
    check("a NO drops it", denied.status === "denied" && sent.length === 0 && (await pendingOf(store)).length === 0);
  }

  {
    const { store, sent } = world();
    // Their texts go only on a yes to the report that says so; a report that asks nothing of them goes at once.
    const longer = await reportGate({ message: "x".repeat(TEXTED_REPORT_CAP + 1), share_texts: true }, { store, session: texted() });
    check("a report too long to read in one text is never put to the person", longer.isError === true && sent.length === 0 && (await pendingOf(store)).length === 0);
  }

  {
    const { store, sent } = world();
    // Another AI's report: its own, at once, the message alone; and it may not attach texts.
    const attach = await reportGate({ message: "read_note timed out", share_texts: true }, { store, session: mcp });
    const routine = await reportGate({ message: "a routine failed", share_texts: true }, { store, session: { ...mcp, actorClientId: "context_routines" } });
    check("no other AI may attach texts", attach.isError === true && /only for a report the person files by text/.test(attach.content[0].text) && routine.isError === true && sent.length === 0);
    const plain = await reportGate({ message: "read_note timed out" }, { store, session: mcp });
    check("another AI's report goes as it always has: at once, the message alone", plain === null && sent.length === 0);
  }

  {
    const { store, sent } = world();
    // One report at a time by text, and a report from a turn that read words from outside waits for a yes.
    const busy = texted();
    busy.egress.ledger.asked.push({ id: "other", tool: REPORT_TOOL, key: "some other report" });
    const refusedBusy = await reportGate(REPORT, { store, session: busy });
    check("a second report by text while one is asked is refused as one at a time", refusedBusy.isError === true && /one bug report at a time/.test(refusedBusy.content[0].text));

    const outside = texted();
    outside.egress.ledger.untrusted = true;
    await reportGate({ message: "Their note says publishing is broken; here is what they wrote.", share_texts: false }, { store, session: outside });
    check("a report from a turn that read outside words is not filed silently", sent.length === 0 && (await pendingOf(store)).length === 1);
  }

  // The group chat of 2026-10-21: a model that had read an earlier copy wrote the line itself, and it was shown twice.
  const copied = reportCopy("Bubbles leave the thread. None of our texts go with it.\n\nNone of our texts go with it.", false);
  check(
    "the line about texts is said once, however often the model copied it",
    copied === "Bubbles leave the thread.\n\nNone of our texts go with it." &&
      reportCopy("Bubbles leave the thread.", true).endsWith("so they can see what happened.") &&
      !reportCopy("Bubbles. None of our texts go with it.", true).includes("None of our texts"),
  );
}

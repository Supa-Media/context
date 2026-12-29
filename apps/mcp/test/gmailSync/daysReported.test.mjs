// Gmail sync: an incremental pass says, per rebuilt day, how many messages
// Gmail listed and where the note went, so a day that came back empty or was
// filed flat is visible to the control plane (`gmail.lastPassNote`) instead of
// a pass that "succeeded" with no note where the person looks.
//
// Sabotage (each confirmed failing):
//   syncOneDay reports `flat: false` unconditionally         -> the flat-day check fails
//   every rebuilt day reported `named: true`                 -> the reconciled-day check fails
//   `query` dropped from a rebuilt day                        -> the query checks fail
//   `resolveDayAttachments` not counting a budget skip        -> the byte-cap check fails

import { runIncrementalSync } from "../../src/communications/gmailSync.js";
import { buildDayQuery } from "../../src/communications/gmail/api.js";
import { createFixtureGmail, createMemoryStore, fixtureMessage } from "./fixtures.mjs";
import { withServedTree } from "../servedTree.mjs";

const ROOT = "inbox/email/p-at-example-invalid";

export async function runGmailDaysReportedChecks(check) {
  const messages = [
    // Named by history, and its own day query lists nothing (as when the day
    // query and history disagree on folders): an empty day.
    fixtureMessage({ id: "e1", threadId: "t1", date: "2026-09-05T09:00:00.000Z", from: "a@example.invalid", to: "p@example.invalid", subject: "Lost", text: "x" }),
    // A day the bucket already holds flat: it is written flat.
    fixtureMessage({ id: "f1", threadId: "t2", date: "2026-09-06T09:00:00.000Z", from: "a@example.invalid", to: "p@example.invalid", subject: "Flat", text: "x" }),
    // An ordinary day: filed in the dated tree.
    fixtureMessage({ id: "d1", threadId: "t3", date: "2026-09-07T09:00:00.000Z", from: "a@example.invalid", to: "p@example.invalid", subject: "Dated", text: "x" }),
  ];
  const gmail = createFixtureGmail({
    messages,
    history: {
      pages: [{ history: [{ messagesAdded: ["e1", "f1", "d1"].map((id) => ({ message: { id } })) }], historyId: "2000" }],
    },
  });
  const emptyDayStart = Date.parse("2026-09-05T00:00:00.000Z") / 1000;
  const fetchImpl = async (url, init) => {
    const parsed = new URL(url);
    if (parsed.pathname === "/gmail/v1/users/me/messages" && (parsed.searchParams.get("q") ?? "").includes(`after:${emptyDayStart}`)) {
      return new Response(JSON.stringify({ resultSizeEstimate: 0 }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return gmail.fetchImpl(url, init);
  };
  const store = withServedTree(createMemoryStore({ conditionalCreate: true }));
  await store.put(`${ROOT}/2026-09-06.md`, "---\ntype: channel-day\n---\n\n# 2026-09-06\n");

  const result = await runIncrementalSync({
    store,
    fetchImpl,
    accessToken: "tok",
    mailboxSlug: "p-at-example-invalid",
    address: "p@example.invalid",
    folders: ["inbox", "sent"],
    startHistoryId: "1000",
    nonce: "n",
    quotaBytes: 1_000_000,
    // Today, as the pass reconciles it: no mail, not named, so not an empty day to report.
    reconcileDates: ["2026-09-08"],
  });
  const byDate = Object.fromEntries((result.days ?? []).map((day) => [day.date, day]));
  check(
    "every rebuilt day is reported, named or reconciled",
    JSON.stringify(Object.keys(byDate)) === JSON.stringify(["2026-09-05", "2026-09-06", "2026-09-07", "2026-09-08"]),
  );
  check(
    "a day history named whose own query lists nothing reports 0 messages and no note",
    byDate["2026-09-05"]?.named === true && byDate["2026-09-05"].messageCount === 0 && byDate["2026-09-05"].path === null,
  );
  check(
    "a day placed onto an existing flat note reports the flat path and flat: true",
    byDate["2026-09-06"]?.flat === true && byDate["2026-09-06"].path === `${ROOT}/2026-09-06.md` && byDate["2026-09-06"].messageCount === 1,
  );
  check(
    "an ordinary day reports its dated path, its count, and flat: false",
    byDate["2026-09-07"]?.flat === false && byDate["2026-09-07"].path === `${ROOT}/2026/09/2026-09-07.md` && byDate["2026-09-07"].messageCount === 1,
  );
  check(
    "...and the reported path is where the note really is",
    (await store.get(`${ROOT}/2026/09/2026-09-07.md`)) !== null && (await store.get(`${ROOT}/2026/09/2026-09-06.md`)) === null,
  );
  check(
    "a reconciled day with no mail is reported but not named, so it is not an empty day",
    byDate["2026-09-08"]?.named === false && byDate["2026-09-08"].messageCount === 0,
  );
  check(
    "each rebuilt day reports the exact Gmail query it was listed with",
    (result.days ?? []).every((day) => day.query === buildDayQuery({ folders: ["inbox", "sent"], date: day.date })),
  );
  check(
    "...and the empty day's query is the one that listed nothing",
    byDate["2026-09-05"]?.query.includes(`after:${emptyDayStart}`) === true && byDate["2026-09-05"].messageCount === 0,
  );
  check("no attachment was held back by the byte budget", (result.days ?? []).every((day) => day.attachmentsCapped === 0));

  await runByteCapChecks(check);
}

// The byte budget runs out on an attachment: the note is still written, and the
// day says the cap held the attachment back instead of returning quietly.
async function runByteCapChecks(check) {
  const message = fixtureMessage({
    id: "a1",
    threadId: "t9",
    date: "2026-09-10T09:00:00.000Z",
    from: "a@example.invalid",
    to: "p@example.invalid",
    subject: "Photo",
    text: "see attached",
    attachments: [{ filename: "big.bin", contentType: "application/octet-stream", size: 50_000, attachmentId: "att1" }],
  });
  const gmail = createFixtureGmail({
    messages: [message],
    history: { pages: [{ history: [{ messagesAdded: [{ message: { id: "a1" } }] }], historyId: "2000" }] },
    attachmentContents: { "a1/att1": "x".repeat(50_000) },
  });
  const store = withServedTree(createMemoryStore({ conditionalCreate: true }));
  const result = await runIncrementalSync({
    store,
    fetchImpl: gmail.fetchImpl,
    accessToken: "tok",
    mailboxSlug: "p-at-example-invalid",
    address: "p@example.invalid",
    folders: ["inbox", "sent"],
    startHistoryId: "1000",
    nonce: "n",
    quotaBytes: 20_000,
    attachmentMode: "store",
  });
  const day = (result.days ?? []).find((each) => each.date === "2026-09-10");
  check(
    "an attachment the byte budget held back is counted on its day",
    day?.attachmentsCapped === 1 && result.quotaExceeded === false,
  );
  check("...and the day's note is still written", (await store.get(`${ROOT}/2026/09/2026-09-10.md`)) !== null);
}

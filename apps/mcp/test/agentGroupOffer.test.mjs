/**
 * An email offered for somebody else in a group chat (the owner, 2026-10-24):
 * it goes from one person's own account and only that person's 👍 or yes
 * sends it. `src/tools/offerFor.js` names who a call is for (`offerTarget`),
 * keeps one offer per answer (`offerFor`), and reads whether a yes is from the
 * person the words ask by name (`addressedTo`). Driven directly, on a literal
 * session as the gate sees one.
 *
 * Sabotage record (2026-10-24): dropping the `people` check in `offerTarget`
 * fails "only someone in the chat"; dropping the `group === null` check fails
 * "only for a group".
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { addressedTo, offerFor, offerTarget, withoutAs } from "../src/tools/offerFor.js";

const EMAIL = { to: ["jo@example.com"], subject: "Thursday", body: "Hi Jo,\n\nThursday at 7 at Bo's.\n\nCy" };
const COPY = "To: jo@example.com\nSubject: Thursday\n\nHi Jo,\n\nThursday at 7 at Bo's.\n\nCy";
const OFFER = `Drafted it for @cy, your 👍 sends it.\n\n${COPY}`;
const group = (from = "ada") => ({ egress: { group: { from, people: ["ada", "cy"] }, ledger: { asked: [], offered: null } } });

test("only someone in the chat, and only for a group", () => {
  assert.deepEqual(offerTarget(group(), { ...EMAIL, as: "@cy" }, "email"), { who: "cy" });
  assert.match(offerTarget(group(), { ...EMAIL, as: "bo" }, "email").error, /@bo isn't in this chat/);
  assert.match(offerTarget({ egress: {} }, { ...EMAIL, as: "cy" }, "email").error, /as is only for a group chat/);
  assert.match(offerTarget(group(), { ...EMAIL, as: "not a handle" }, "email").error, /handle of somebody in this chat/);
  assert.equal(offerTarget(group(), EMAIL, "email"), null, "no `as`: the tagger's own");
  assert.equal(offerTarget(group(), { ...EMAIL, as: "ada" }, "email"), null, "`as` the tagger: their own");
  assert.deepEqual(withoutAs({ ...EMAIL, as: "@cy" }), EMAIL);
});

test("an offer is kept for the end of the answer, never held, one per answer", () => {
  const session = group();
  assert.equal(session.egress.ledger.offered, null);
  offerFor(session, { who: "cy", tool: "send", detail: COPY, noun: "email" });
  assert.deepEqual(session.egress.ledger.offered, { who: "cy", tool: "send", detail: COPY });
  assert.equal(session.egress.ledger.asked.length, 0, "nothing is held: a hold would be the tagger's");

  const second = offerFor(session, { who: "cy", tool: "send", detail: COPY, noun: "email" });
  assert.equal(second.isError, true);
  assert.match(JSON.stringify(second), /already offers one thing to @cy/);

  const asked = group();
  asked.egress.ledger.asked.push({});
  assert.match(JSON.stringify(offerFor(asked, { who: "cy", tool: "send", detail: COPY, noun: "email" })), /already asks for a yes/);
  assert.equal(asked.egress.ledger.offered, null);

  assert.match(JSON.stringify(offerFor({ egress: {} }, { who: "cy", tool: "send", detail: COPY, noun: "email" })), /offered in a group chat only/);
});

test("a yes counts only from the person the words ask by name", () => {
  assert.equal(addressedTo(OFFER, "cy"), true);
  assert.equal(addressedTo(OFFER, "ada"), false);
  assert.equal(addressedTo("Give it a 👍 and I'll send it.", "cy"), false);
  assert.equal(addressedTo("Drafted it for @cyrus.", "cy"), false, "a handle is read whole");
  assert.equal(addressedTo("cy@gmail.example sends it", "cy"), false, "an address is not a handle");
  assert.equal(addressedTo(OFFER, "not a handle"), false);
});

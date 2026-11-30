/**
 * A turn's record over the door is read once per call, and written only when the call marked something
 * (`tools/texTurn.js` `saveTurn`).
 *
 * Tex's Worker reaches every read over the `TexMcp` door, each naming its turn, so a texted turn made a read and a
 * write of its record for every one of them, before its model, when only a mark or an ask ever changes it
 * (the warm-text budget). These hold the cheaper save and what it must not lose: a mark is still kept, a race
 * with another call of the turn still merges both, and a record near its end is still carried on.
 *
 * Sabotage: with the skip taken out, "a call that marked nothing ... writes nothing" fails; with the skip ignoring the
 * marks, "a call that marks is kept" and the race check fail; with every try writing over the record the open read
 * (never reading again after a race), the race check fails.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { openTurnFor, TURN_PREFIX, TURN_TTL_MS } from "../src/tools/texTurn.js";

const TURN = "turn-save-000001";
const KEY = `${TURN_PREFIX}${TURN}.json`;
const session = { actorUserId: "user_save", grantId: "grant_save", workspaceId: "ws_save" };

/** A store holding records as the person's object does: conditional writes on an etag, every call counted. */
function memoryStore() {
  const records = new Map();
  let etags = 0;
  const calls = [];
  return {
    calls,
    records,
    async get(key) {
      calls.push(`get ${key}`);
      const kept = records.get(key);
      return kept === undefined ? null : { etag: kept.etag, text: async () => kept.body };
    },
    async put(key, body, { onlyIf } = {}) {
      calls.push(`put ${key}`);
      const kept = records.get(key);
      if (onlyIf?.absent === true && kept !== undefined) return null;
      if (onlyIf?.etagMatches !== undefined && kept?.etag !== onlyIf.etagMatches) return null;
      const etag = `e${(etags += 1)}`;
      records.set(key, { body, etag });
      return { etag };
    },
  };
}

const record = (store) => JSON.parse(store.records.get(KEY).body);

/** A turn opened as the handoff opens it, with nothing marked. */
async function opened(store, expires = Date.now() + TURN_TTL_MS) {
  const owner = { user: session.actorUserId, grant: session.grantId, workspace: session.workspaceId };
  await store.put(KEY, JSON.stringify({ v: 1, owner, expires, complete: false, ledger: { untrusted: false, outside: false, asked: [], offered: null }, words: { text: "hi" } }), { onlyIf: { absent: true } });
  store.calls.length = 0;
}

test("a call that marked nothing reads its turn's record once and writes nothing", async () => {
  const store = memoryStore();
  await opened(store);
  const turn = await openTurnFor(store, session, { turn: TURN });
  await turn.save();
  assert.deepEqual(store.calls, [`get ${KEY}`]);
  assert.equal(record(store).words.text, "hi", "the words stay as the handoff kept them");
});

test("a call that marks is kept, on the etag its open read", async () => {
  const store = memoryStore();
  await opened(store);
  const turn = await openTurnFor(store, session, { turn: TURN });
  turn.egress.ledger.untrusted = true;
  await turn.save();
  assert.deepEqual(store.calls, [`get ${KEY}`, `put ${KEY}`]);
  assert.equal(record(store).ledger.untrusted, true);
  assert.equal(record(store).words.text, "hi");
  // And the next call of the turn is dispatched with it.
  assert.equal((await openTurnFor(store, session, { turn: TURN })).egress.ledger.untrusted, true);
});

test("two calls of one turn side by side keep both their marks", async () => {
  const store = memoryStore();
  await opened(store);
  const first = await openTurnFor(store, session, { turn: TURN });
  const second = await openTurnFor(store, session, { turn: TURN });
  first.egress.ledger.untrusted = true;
  second.egress.ledger.outside = true;
  await first.save();
  await second.save();
  assert.equal(record(store).ledger.untrusted, true, "the first call's mark survives the second's write");
  assert.equal(record(store).ledger.outside, true);
});

test("a call that marked nothing on a record past half its time still carries it on", async () => {
  const store = memoryStore();
  await opened(store, Date.now() + TURN_TTL_MS / 4);
  const turn = await openTurnFor(store, session, { turn: TURN });
  await turn.save();
  assert.deepEqual(store.calls, [`get ${KEY}`, `put ${KEY}`]);
  assert.ok(record(store).expires > Date.now() + TURN_TTL_MS / 2);
});

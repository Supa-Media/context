/**
 * Who a window saving the old way may leave the saving to.
 *
 * A live-sync window in the same room is never sent an old-way window's
 * typing, so it must not be offered as the one who saves it: chosen, it left
 * those words on one screen and stored nowhere (SUPA-383). Both ways round,
 * since either window can be the first one in.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { PresenceRoom, fakeRoomRuntime, withFakeWebSocketPair } from "./fixtures.mjs";

async function seat(room, runtime, { live, canWrite = true, person }) {
  try {
    await room.fetch(
      new Request(`https://gateway.invalid/presence${live ? "?collaboration=2" : ""}`, {
        headers: {
          Upgrade: "websocket",
          "x-presence-member": JSON.stringify({
            name: person, colorSeed: null, canWrite, accountKey: person,
            ...(live ? { grantId: "g", workspaceId: "w1", path: "1-projects/a.md", documentId: "doc-1" } : {}),
          }),
        },
      }),
    );
  } catch (error) {
    // Node refuses to build the 101 the Workers runtime answers with; the socket is already seated.
    if (!(error instanceof RangeError)) throw error;
  }
  const socket = runtime.open.at(-1);
  return { socket, id: socket.deserializeAttachment().id };
}

const inRoom = (body) =>
  withFakeWebSocketPair(async () => {
    const runtime = fakeRoomRuntime();
    await body(new PresenceRoom(runtime.state, {}), runtime);
  });
const welcomed = (reader, id) =>
  reader.socket.frames().find((frame) => frame.t === "welcome").members.find((one) => one.id === id);
const joined = (reader, id) =>
  reader.socket.frames().find((frame) => frame.t === "join" && frame.member.id === id)?.member;

test("an old-way window is told a live-sync one can't save for it, on the roster and on a join", () =>
  inRoom(async (room, runtime) => {
    const liveFirst = await seat(room, runtime, { live: true, person: "bo" });
    const old = await seat(room, runtime, { live: false, person: "ana" });
    const liveAfter = await seat(room, runtime, { live: true, person: "ana" });
    assert.equal(welcomed(old, liveFirst.id).w, false);
    assert.equal(welcomed(old, old.id).w, true, "it can still save its own words");
    assert.equal(joined(old, liveAfter.id).w, false);
    assert.equal(joined(old, liveAfter.id).me, true, "and still knows its own other window");
  }));

test("a live-sync window is told the plain answer about everybody", () =>
  inRoom(async (room, runtime) => {
    const old = await seat(room, runtime, { live: false, person: "ana" });
    const live = await seat(room, runtime, { live: true, person: "bo" });
    const other = await seat(room, runtime, { live: true, person: "cy" });
    assert.equal(welcomed(live, old.id).w, true);
    assert.equal(welcomed(live, live.id).w, true);
    assert.equal(joined(live, other.id).w, true);
  }));

test("two old-way windows can each save, and a reader can't", () =>
  inRoom(async (room, runtime) => {
    const first = await seat(room, runtime, { live: false, person: "ana" });
    const second = await seat(room, runtime, { live: false, person: "bo" });
    const reader = await seat(room, runtime, { live: false, canWrite: false, person: "cy" });
    assert.equal(welcomed(second, first.id).w, true);
    assert.equal(joined(first, second.id).w, true);
    assert.equal(joined(first, reader.id).w, false);
  }));

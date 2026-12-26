/**
 * @jest-environment node
 */

/**
 * A window still saving the old way, in a room with a window on live sync
 * (SUPA-383).
 *
 * The room never relays the first window's typing to the second: a live-sync
 * window takes its text from the bucket. So the second can't save the first
 * one's words, and must never be the one chosen to. Real room, real client
 * decoder, real election; only the socket is a stand-in.
 */

import { describe, expect, jest, test } from "@jest/globals";
import { PresenceRoom } from "../../../mcp/src/presenceRoom.js";
import { decodeServerFrame, syncFrame } from "../../features/console/presence/protocol";
import { initialPresenceState, presenceReducer, savesToBucket } from "../../features/console/presence/session";
import { createSharedDoc, seedSharedDoc, mayPersist } from "../../features/console/presence/sharedDoc";
import { encodeUpdate } from "../../features/console/presence/sync";

const NOTE = "1-projects/untitled-2026-12-24.md";
const LOW = "00000000-0000-4000-8000-000000000000";
const HIGH = "ffffffff-ffff-4fff-bfff-ffffffffffff";

function fakeSocket() {
  const sent: string[] = [];
  let attachment: unknown = null;
  return {
    sent,
    readyState: 1,
    frames: () => sent.map((text) => JSON.parse(text) as { t: string }),
    send: (text: string) => void sent.push(text),
    close: () => {},
    serializeAttachment: (value: unknown) => { attachment = value; },
    deserializeAttachment: () => attachment,
  };
}
type Socket = ReturnType<typeof fakeSocket>;

/** The Durable Object's sockets and storage, as much as a join and a keystroke use. */
function fakeRuntime() {
  const open: Socket[] = [];
  const stored = new Map<string, unknown>();
  let alarm: number | null = null;
  return {
    acceptWebSocket: (ws: Socket) => void open.push(ws),
    getWebSockets: () => [...open],
    storage: {
      get: async (key: string) => stored.get(key),
      put: async (entries: Record<string, unknown>) => { for (const [k, v] of Object.entries(entries)) stored.set(k, v); },
      list: async ({ prefix = "" } = {}) => new Map([...stored].filter(([key]) => key.startsWith(prefix))),
      delete: async (keys: string[]) => { for (const key of keys) stored.delete(key); },
      deleteAll: async () => stored.clear(),
      setAlarm: async (at: number) => { alarm = at; },
      getAlarm: async () => alarm,
    },
    open,
  };
}

async function join(room: InstanceType<typeof PresenceRoom>, id: string, who: string, live: boolean) {
  const minted = jest.spyOn(globalThis.crypto, "randomUUID").mockReturnValue(id as never);
  const intent = {
    name: who, colorSeed: null, canWrite: true, clientKey: who, accountKey: who,
    ...(live ? { grantId: `grant-${who}`, workspaceId: "w1", path: NOTE, documentId: "doc-1" } : {}),
  };
  try {
    await room.fetch(new Request(`https://gateway.invalid/presence${live ? "?collaboration=2" : ""}`, {
      headers: { Upgrade: "websocket", "x-presence-member": JSON.stringify(intent) },
    }));
  } catch (error) {
    // Node refuses to build the 101 the Workers runtime answers with; the socket is already seated.
    if ((error as Error).name !== "RangeError") throw error;
  } finally {
    minted.mockRestore();
  }
}

/** What this window believes after every frame the room sent it. */
function windowOn(socket: Socket) {
  let state = presenceReducer(initialPresenceState, { type: "open", notePath: NOTE });
  state = presenceReducer(state, { type: "connected" });
  for (const raw of socket.sent) {
    const frame = decodeServerFrame(raw);
    if (frame !== null) state = presenceReducer(state, { type: "frame", notePath: NOTE, frame });
  }
  return state;
}

async function anaTypesBeside(peer: { live: boolean }, ids: { ana: string; bo: string }) {
  const scope = globalThis as { WebSocketPair?: unknown };
  scope.WebSocketPair = function FakePair() { return [fakeSocket(), fakeSocket()]; };
  try {
    const runtime = fakeRuntime();
    const room = new PresenceRoom(runtime as never, {} as never);
    await join(room, ids.ana, "ana", false);
    await join(room, ids.bo, "bo", peer.live);
    const [ana, bo] = runtime.open as [Socket, Socket];

    const doc = createSharedDoc({});
    seedSharedDoc(doc, "# Shared list\nMilk.\n");
    const updates: Uint8Array[] = [];
    doc.doc.on("update", (update: Uint8Array) => updates.push(update));
    doc.text.insert(doc.text.length, "Line from Ana.");
    const before = bo.sent.length;
    await room.webSocketMessage(ana as never, syncFrame(encodeUpdate(updates[0]!)));

    return {
      reachedBo: bo.frames().slice(before).some((frame) => frame.t === "y"),
      anaSaves: mayPersist({ bound: doc, canWrite: savesToBucket(windowOn(ana)) }),
      boSaves: savesToBucket(windowOn(bo)),
    };
  } finally {
    delete scope.WebSocketPair;
  }
}

describe("Ana saves the old way, Bo is on live sync", () => {
  test.each([
    ["Ana's window has the lower id", { ana: LOW, bo: HIGH }],
    ["Bo's window has the lower id", { ana: HIGH, bo: LOW }],
  ])("%s: Bo never hears Ana's words, so Ana saves them", async (_name, ids) => {
    const { reachedBo, anaSaves } = await anaTypesBeside({ live: true }, ids);
    expect(reachedBo).toBe(false);
    expect(anaSaves).toBe(true);
  });

  test("two windows both saving the old way still choose exactly one", async () => {
    const { reachedBo, anaSaves, boSaves } = await anaTypesBeside({ live: false }, { ana: HIGH, bo: LOW });
    expect(reachedBo).toBe(true);
    expect([anaSaves, boSaves]).toEqual([false, true]);
  });
});

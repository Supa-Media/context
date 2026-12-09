/**
 * `tex_setup` (`src/tools/texSetup.js`): a note of Tex's setup in the pinned workspace is read by Context through the
 * Tex service's door (`callTexAction`), never by Tex opening the pin's store. These prove: only a note under `ai/` is
 * read, refused before any store is opened otherwise; the note is read as orient's global note reads it, through Tex's
 * setup door first and the person's own reach after (`orient/globalNote.js` `readPinnedSetupNote`); a missing note is
 * `text: null`; and a model's call never reaches the action. `agentSetupDoor.test.mjs` and `agentProduction.test.mjs`
 * hold the reads end to end through Tex's `production.js`.
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted (2026-11-29):
 *
 * 1. `setupPath` answering true for every string: "only a note under ai/ is read" fails.
 */

import "./gatewayConnected.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

import { callTexAction, callToolForSession } from "../src/tools/session.js";
import { PRE_PARSED_RULES, PRIVACY_KEY, PrivacyOverrides } from "../src/privacy/engine.js";

const session = () => ({ scope: "private", scopes: ["context:read", "context:write", "context:private"], workspaceId: "ws_1", actorClientId: "context_texts", role: "owner" });

/** A store whose setup door opens a pin holding `notes`, recording each open. */
function pinned(notes) {
  const opened = [];
  const pin = {
    get: async (key) =>
      key === PRIVACY_KEY ? { etag: "r", [PRE_PARSED_RULES]: { rules: [], overrides: new PrivacyOverrides() } } : key in notes ? { etag: "e", text: async () => notes[key] } : null,
    head: async () => null,
    list: async () => ({ objects: [] }),
  };
  return {
    opened,
    store: {
      contexts: [],
      openPinnedSetup: async () => (opened.push("setup"), { store: pin, session: { scope: "private" } }),
      get: async () => null,
      put: async () => ({}),
      list: async () => ({ objects: [] }),
    },
  };
}

const read = (store, args) => callTexAction({ name: "tex_setup", arguments: args }, store, session());

test("only a note under ai/ is read: anything else is refused before any store is opened", async () => {
  for (const args of [{}, { op: "write", path: "ai/production/texting-assistant.md" }, { op: "read" }, { op: "read", path: "people/boss.md" }, { op: "read", path: "ai/../people/boss.md" }, { op: "read", path: "ai/production/../x.md" }, { op: "read", path: "/ai/production/x.md" }, { op: "read", path: "ai/.context/x.md" }, { op: "read", path: "@band/ai/production/x.md" }, { op: "read", path: "ai/production/x.md", context: "@band" }]) {
    const { store, opened } = pinned({});
    const result = await read(store, args);
    assert.equal(result.isError, true, JSON.stringify(args));
    assert.deepEqual(opened, [], JSON.stringify(args));
  }
});

test("a setup note's words come back as stored, and a missing one is null", async () => {
  const { store, opened } = pinned({ "ai/production/texting-assistant.md": "# Setup\n\nwords" });
  const found = await read(store, { op: "read", path: "ai/production/texting-assistant.md" });
  assert.notEqual(found.isError, true);
  assert.deepEqual(found.structuredContent, { text: "# Setup\n\nwords" });
  assert.deepEqual(opened, ["setup"], "read through Tex's setup door");
  const missing = await read(pinned({}).store, { op: "read", path: "ai/production/none.md" });
  assert.deepEqual(missing.structuredContent, { text: null });
});

test("a model's tool call never reaches the action", async () => {
  const { store, opened } = pinned({ "ai/production/texting-assistant.md": "words" });
  const result = await callToolForSession({ name: "tex_setup", arguments: { op: "read", path: "ai/production/texting-assistant.md" } }, store, session());
  assert.equal(result.isError, true);
  assert.deepEqual(opened, []);
});

test("a miss says which step came back empty and which setup note it was, never another path", async () => {
  const lines = [];
  const log = console.log;
  console.log = (line) => lines.push(line);
  try {
    await read(pinned({}).store, { op: "read", path: "ai/production/skills/none.md" });
    const held = pinned({});
    held.store.openPinnedSetup = async () => ({ store: { get: async () => ({ etag: "r", [PRE_PARSED_RULES]: { rules: [{ prefix: "ai", vis: "private" }], overrides: new PrivacyOverrides() } }) }, session: { scope: "team" } });
    await read(held.store, { op: "read", path: "ai/production/texting-assistant.md" });
    const broken = pinned({});
    broken.store.openPinnedSetup = async () => {
      throw new Error("door refused");
    };
    await read(broken.store, { op: "read", path: "ai/production/texting-assistant.md" });
  } finally {
    console.log = log;
  }
  const misses = lines.map((line) => JSON.parse(line)).filter((line) => line.event === "tex_setup_door_missed");
  assert.deepEqual(
    misses.map(({ step, path }) => [step, path]),
    [
      ["absent", "ai/production/skills/none.md"],
      ["hidden", "ai/production/texting-assistant.md"],
      ["open", "ai/production/texting-assistant.md"],
    ],
  );
  assert.deepEqual(misses[1].judged, { scope: "team", folders: ["ai=private"], own: null, notes: 0 }, "a hidden read says what it was judged by");
  assert.equal(misses[0].judged, undefined);
});

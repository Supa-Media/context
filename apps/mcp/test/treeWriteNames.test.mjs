/**
 * A gateway write learns whether a name is taken from the workspace's object
 * (`src/tree/names.js`), and the object's own conditional write is the truth
 * for a name taken since.
 *
 * Sabotage, each confirmed to fail a case here:
 *  - `move_note`, `archive_note` or `move_folder` moving without asking: the
 *    taken-destination cases move onto another note;
 *  - `destinationRefusal` treating an object that cannot answer as "free":
 *    the unreachable case moves the note;
 *  - `write_note`'s create without `onlyIf: { absent: true }`: the "written a
 *    moment ago" case overwrites the note;
 *  - the status list not reading the front note's statuses: the status case
 *    is told nothing.
 */

import assert from "node:assert/strict";
import test from "node:test";
import worker from "../src/index.js";
import { R2Store } from "../src/store/r2.js";
import { CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createControlPlaneStub } from "./controlPlaneStub.mjs";
import { texStoreNamespace } from "./texStoreFixture.mjs";
import { notesOnObjects } from "./objectHomes.mjs";

const OWNER = "cat_test_treenames_owner_000000000000";
const WS = "ws_treenames";
const PRIVACY =
  "---\nrole: privacy-manifest\nversion: 1\n---\n\n<!-- BEGIN BRAIN PRIVACY RULES -->\n\n" +
  "```yaml\ndefault_visibility: private\n\nfolder_defaults:\n  1-projects: team\n  2-areas: private\n  4-archive: private\n```\n\n" +
  "<!-- END BRAIN PRIVACY RULES -->\n";

function memoryBucket() {
  const objects = new Map();
  let etags = 0;
  const encoder = new TextEncoder();
  return {
    objects,
    async get(key) {
      if (!objects.has(key)) return null;
      const { bytes, etag } = objects.get(key);
      return { etag, size: bytes.length, text: async () => new TextDecoder().decode(bytes), arrayBuffer: async () => bytes.slice().buffer };
    },
    async head(key) {
      if (!objects.has(key)) return null;
      const { bytes, etag } = objects.get(key);
      return { etag, size: bytes.length };
    },
    async put(key, value, options = {}) {
      const current = objects.get(key);
      if (options.onlyIf?.etagMatches && current?.etag !== options.onlyIf.etagMatches) return null;
      // R2's own "only if absent" (`R2Store` translates `{ absent: true }` to it).
      if (options.onlyIf?.etagDoesNotMatch === "*" && current) return null;
      const bytes = typeof value === "string" ? encoder.encode(value) : new Uint8Array(value);
      const etag = `e${++etags}`;
      objects.set(key, { bytes, etag });
      return { etag };
    },
    async delete(key) {
      objects.delete(key);
    },
    async list({ prefix } = {}) {
      const listed = [...objects.keys()]
        .filter((key) => !prefix || key.startsWith(prefix))
        .sort()
        .map((key) => ({ key, size: objects.get(key).bytes.length, uploaded: new Date(), etag: objects.get(key).etag }));
      return { objects: listed, truncated: false };
    },
  };
}

async function scenario() {
  const bucket = memoryBucket();
  const store = new R2Store(bucket);
  const controlPlane = createControlPlaneStub();
  const restore = controlPlane.install();
  controlPlane.addWorkspace(WS, "treenames", {
    provider: "r2-binding",
    bindingName: "CONTEXT_BUCKET",
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true },
    status: "active",
  });
  await controlPlane.addGrant({
    accessToken: OWNER,
    workspaceId: WS,
    role: "owner",
    scopes: ["context:read", "context:write", "context:private"],
    clientId: "mcp_client_treenames",
    clientName: "Claude Code",
    userId: "user_treenames_owner",
  });
  const env = { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: texStoreNamespace().namespace, GATEWAY_SECRET, NATIVE_BINDINGS: "CONTEXT_BUCKET", CONTEXT_BUCKET: bucket };
  controlPlane.serveTreesFrom(env);
  const homes = notesOnObjects(controlPlane, env);
  const reachable = env.WORKSPACE_STORE;
  await store.put("privacy.md", PRIVACY);
  await store.put("1-projects/plan.md", "# Plan\n");
  let id = 0;
  async function call(name, args) {
    const deferred = [];
    const response = await worker.fetch(
      new Request("https://x/mcp", {
        method: "POST",
        headers: { Authorization: `Bearer ${OWNER}`, "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method: "tools/call", params: { name, arguments: args } }),
      }),
      env,
      { waitUntil: (work) => deferred.push(work) },
    );
    const result = (await response.json()).result;
    await Promise.allSettled(deferred);
    return { error: result?.isError === true, text: result?.content?.[0]?.text ?? "" };
  }
  /** The workspace's object stops answering. */
  const unreachable = () => {
    env.WORKSPACE_STORE = { ...reachable, get: () => ({ fetch: async () => { throw new Error("unreachable"); } }) };
  };
  const textAt = (path) => new TextDecoder().decode(bucket.objects.get(path).bytes);
  return { bucket, store, homes, call, textAt, unreachable, restore };
}

test("move_note refuses a destination that is taken, for a note and for a drawing", async () => {
  const s = await scenario();
  try {
    await s.store.put("1-projects/taken.md", "# Written a second ago\n");
    const moved = await s.call("move_note", { source: "1-projects/plan.md", destination: "1-projects/taken.md" });
    assert.equal(moved.error, true);
    assert.match(moved.text, /destination already exists/);
    assert.match(s.textAt("1-projects/taken.md"), /a second ago/);
    assert.ok(s.bucket.objects.has("1-projects/plan.md"), "nothing moved");

    // A drawing is not collaboratively edited, so it takes the plain put.
    await s.store.put("1-projects/sketch.excalidraw.md", "# Sketch\n");
    await s.store.put("1-projects/fresh.excalidraw.md", "# Drawn a second ago\n");
    const drawing = await s.call("move_note", { source: "1-projects/sketch.excalidraw.md", destination: "1-projects/fresh.excalidraw.md" });
    assert.equal(drawing.error, true, drawing.text);
    assert.match(drawing.text, /destination already exists/);
    assert.match(s.textAt("1-projects/fresh.excalidraw.md"), /a second ago/);
  } finally {
    s.restore();
  }
});

test("move_folder refuses a taken destination, and archive_note never lands on another archived note", async () => {
  const s = await scenario();
  const now = Date.now;
  try {
    await s.store.put("1-projects/launch/brief.md", "# Brief\n");
    await s.store.put("1-projects/next/brief.md", "# Someone else's\n");
    const folder = await s.call("move_folder", { source: "1-projects/launch", destination: "1-projects/next" });
    assert.equal(folder.error, true);
    assert.match(folder.text, /destination already exists/);
    assert.ok(s.bucket.objects.has("1-projects/launch/brief.md"));
    assert.match(s.textAt("1-projects/next/brief.md"), /Someone else's/);

    // An archive destination can be stamped with the time, so the clock is held: both would land at one name.
    const at = now();
    const RealDate = globalThis.Date;
    globalThis.Date = class extends RealDate {
      constructor(...args) { super(...(args.length ? args : [at])); }
      static now() { return at; }
    };
    try {
      const first = await s.call("archive_note", { path: "1-projects/plan.md" });
      assert.equal(first.error, false, first.text);
      await s.store.put("1-projects/plan.md", "# Another plan\n");
      const second = await s.call("archive_note", { path: "1-projects/plan.md" });
      // The name is taken, so the second is kept beside the first under a name of its own.
      assert.equal(second.error, false, second.text);
    } finally {
      globalThis.Date = RealDate;
    }
    assert.match(s.textAt("4-archive/1-projects/plan.md"), /# Plan/);
    assert.match(s.textAt("4-archive/1-projects/plan (2).md"), /Another plan/);
  } finally {
    s.restore();
  }
});

test("a workspace whose object does not answer is told so, and nothing is moved or written on a guess", async () => {
  const s = await scenario();
  try {
    await s.call("read_note", { path: "1-projects/plan.md" });
    s.unreachable();
    const moved = await s.call("move_note", { source: "1-projects/plan.md", destination: "1-projects/renamed.md" });
    assert.equal(moved.error, true);
    assert.ok(s.bucket.objects.has("1-projects/plan.md"));
    assert.ok(!s.bucket.objects.has("1-projects/renamed.md"));
    const refused = await s.call("write_note", { path: "1-projects/new.md", content: "# New\n" });
    assert.equal(refused.error, true);
    assert.ok(!s.bucket.objects.has("1-projects/new.md"));
    assert.equal(s.homes.open(WS).store.rows.byPath("1-projects/new.md"), null);
  } finally {
    s.restore();
  }
});

test("set_folder_visibility counts the notes it reaches", async () => {
  const s = await scenario();
  try {
    for (const name of ["a", "b", "c"]) await s.store.put(`2-areas/${name}.md`, `# ${name}\n`);
    const dry = await s.call("set_folder_visibility", { path: "2-areas", visibility: "team", dry_run: true });
    assert.equal(dry.error, false, dry.text);
    assert.match(dry.text, /notes_scanned: 3/);
  } finally {
    s.restore();
  }
});

test("write_note creates a free name, and over a taken one says what is there, so the edit can merge", async () => {
  const s = await scenario();
  try {
    const created = await s.call("write_note", { path: "1-projects/new.md", content: "# New\n" });
    assert.equal(created.error, false, created.text);
    const edited = await s.call("write_note", { path: "1-projects/plan.md", content: "# Plan, edited\n" });
    assert.match(edited.text, /collaboratively edited note already exists/);
    // It says what is there and its version, so the edit can merge and write again without a read in between.
    const etag = /current etag (\S+?)\)/.exec(edited.text)?.[1];
    assert.ok(etag, edited.text);
    assert.match(edited.text, /\n\n# Plan/);
    const again = await s.call("write_note", { path: "1-projects/plan.md", content: "# Plan, edited\n", expected_etag: etag });
    assert.equal(again.error, false, again.text);
  } finally {
    s.restore();
  }
});

test("write_note over a note written a moment ago never overwrites it as new", async () => {
  const s = await scenario();
  try {
    await s.store.put("1-projects/twice.md", "# Written a moment ago\n");
    const again = await s.call("write_note", { path: "1-projects/twice.md", content: "# Written again\n" });
    assert.equal(again.error, true);
    assert.match(s.textAt("1-projects/twice.md"), /a moment ago/);
    const etag = /current etag (\S+?)\)/.exec(again.text)?.[1];
    const edited = await s.call("write_note", { path: "1-projects/twice.md", content: "# Written again\n", expected_etag: etag });
    assert.equal(edited.error, false, edited.text);
    assert.match(s.textAt("1-projects/twice.md"), /again/);
  } finally {
    s.restore();
  }
});

test("a folder's statuses come from its front note's front matter", async () => {
  const s = await scenario();
  try {
    await s.store.put("1-projects/about.md", "---\nstatuses-in-progress: [drafting]\n---\n# Projects\n");
    const written = await s.call("write_note", { path: "1-projects/idea.md", content: "---\nstatus: brewing\n---\n# Idea\n" });
    assert.equal(written.error, false, written.text);
    assert.match(written.text, /not one of the statuses for 1-projects\//);
    assert.match(written.text, /drafting/);
  } finally {
    s.restore();
  }
});

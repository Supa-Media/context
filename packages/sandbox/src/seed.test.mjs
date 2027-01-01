import test from "node:test";
import assert from "node:assert/strict";

import { getFunctionName } from "convex/server";

import { cliFailureReason, hasSetup, isSetupPath, issuePersonaCode, parseSetupFile, probeCloudflare, publicRefusal, runConvexSeed, seedPlan, setSetupFolders, sharedKeyAnswer, storageFailure, storeStorageToken, writeFixtureNote, writeSetupNotes } from "./seed.mjs";

test("a failed CLI run names its cause from stderr", () => {
  const reason = cliFailureReason(
    "noise\n✖ Error: Uncaught Error: staging personas are issued codes only on staging\n",
    1,
  );
  assert.match(reason, /staging personas/);
});

test("digit runs and preview deploy keys never reach the failure reason", () => {
  const reason = cliFailureReason("Error: bad key preview:team|abc123 for code 123456\n", 1);
  assert.doesNotMatch(reason, /123456/);
  assert.doesNotMatch(reason, /abc123/);
  assert.doesNotMatch(reason, /team\|abc123/);
  assert.match(reason, /preview:…/);
});

test("with no stderr the reason falls back to the exit status", () => {
  assert.equal(cliFailureReason("", 2), "exit 2");
});

test("a failed run throws with the redacted reason and never the stdout", () => {
  const run = () => ({
    status: 1,
    error: undefined,
    stdout: '{"code":"493817"}',
    stderr: "Error: Uncaught Error: not found for preview:team|abc123\n",
  });
  assert.throws(
    () => issuePersonaCode("alpha@supa.media", { deployment: "pr1-ctx", deployKey: "preview:team|abc123", run }),
    (error) => {
      assert.match(error.message, /^Issuing a preview code failed: /);
      assert.match(error.message, /not found/);
      assert.doesNotMatch(error.message, /493817/);
      assert.doesNotMatch(error.message, /abc123/);
      return true;
    },
  );
});

test("the Convex seed runs functions/seed:preview on the named deployment with the deploy key", () => {
  let captured;
  const run = (command, args, options) => {
    captured = { command, args, options };
    return { status: 0, error: undefined, stdout: "", stderr: "" };
  };
  runConvexSeed({ deployment: "example-preview-123", deployKey: "preview:team|key456", run });
  assert.deepEqual(captured.args.slice(1), ["run", "--deployment", "example-preview-123", "functions/seed:preview", "{}"]);
  assert.equal(captured.options.env.CONVEX_DEPLOY_KEY, "preview:team|key456");
  assert.equal(captured.options.env.CONVEX_DEPLOYMENT, "");
});

test("a failed Convex seed throws with the redacted reason", () => {
  const run = () => ({
    status: 1,
    error: undefined,
    stdout: "",
    stderr: "Uncaught Error: Preview seed: alpha's account is missing.\n",
  });
  assert.throws(
    () => runConvexSeed({ deployment: "example-preview-123", deployKey: "preview:team|key456", run }),
    /Seeding the preview deployment failed: .*account is missing/,
  );
});

test("the storage token is stored through the seed action, with the minimal environment", () => {
  let captured;
  const run = (command, args, options) => {
    captured = { command, args, options };
    return { status: 0, error: undefined, stdout: "", stderr: "" };
  };
  storeStorageToken({ deployment: "example-preview-123", deployKey: "preview:team|key456", token: "cf-token-fixture", run });
  assert.deepEqual(captured.args.slice(1), [
    "run",
    "--deployment",
    "example-preview-123",
    "functions/seed:previewStorageToken",
    JSON.stringify({ token: "cf-token-fixture" }),
  ]);
  assert.equal(captured.options.env.CONVEX_DEPLOY_KEY, "preview:team|key456");
  assert.equal(captured.options.env.CONVEX_DEPLOYMENT, "");
  for (const name of Object.keys(captured.options.env)) {
    assert.ok(["PATH", "HOME", "CONVEX_DEPLOY_KEY", "CONVEX_DEPLOYMENT", "NO_COLOR"].includes(name), `${name} must not be passed`);
  }
});

test("storing the storage token refuses a missing or blank token without running anything", () => {
  let called = false;
  const run = () => {
    called = true;
    return { status: 0 };
  };
  for (const token of [undefined, "", "   "]) {
    assert.throws(
      () => storeStorageToken({ deployment: "example-preview-123", deployKey: "preview:team|key456", token, run }),
      /PREVIEW_R2_API_TOKEN is not set: the preview cannot create its storage\./,
    );
  }
  assert.equal(called, false);
});

test("a failed storage token store names the exit status, never stderr or the token", () => {
  const token = "cf-token-secret-fixture";
  const run = () => ({
    status: 1,
    error: undefined,
    stdout: "",
    stderr: `Uncaught Error: rejected ${token} in account text\n`,
  });
  assert.throws(
    () => storeStorageToken({ deployment: "example-preview-123", deployKey: "preview:team|key456", token, run }),
    (error) => {
      assert.equal(error.message, "Storing the preview's storage token failed (exit 1).");
      assert.doesNotMatch(error.message, /cf-token-secret-fixture/);
      assert.doesNotMatch(error.message, /rejected/);
      return true;
    },
  );
});

test("a refused shared key fails the seed naming the call, and keeps every other word of the answer back", () => {
  const run = () => ({
    status: 0,
    stdout: JSON.stringify({ outcome: "refused", stage: "mint-token", errorCode: "PROVISION_FAILED", status: 400, codes: [1234], detail: "account text" }),
  });
  assert.throws(
    () => storeStorageToken({ deployment: "example-preview-123", deployKey: "preview:team|key456", token: "cf-token-fixture", run }),
    { message: "Cloudflare refused the preview's shared storage key at mint-token (PROVISION_FAILED, HTTP 400, codes 1234)." },
  );
  // What Cloudflare said follows, scrubbed.
  assert.equal(
    sharedKeyAnswer(JSON.stringify({ outcome: "refused", stage: "mint-token", errorCode: "PROVISION_FAILED", status: 400, codes: [1234], said: "HTTP 400: 1234 no more tokens for pr7-ctx-abc" })).reason,
    "mint-token (PROVISION_FAILED, HTTP 400, codes 1234). Cloudflare said: HTTP 400: 1234 no more tokens for …",
  );
  assert.equal(sharedKeyAnswer(JSON.stringify({ outcome: "made" })).outcome, "made");
  // A branch cut before the shared key: the function answers null.
  assert.equal(sharedKeyAnswer("null\n").outcome, "one per workspace");
  assert.equal(sharedKeyAnswer(JSON.stringify({ outcome: "cf-token secret 123" })).outcome, "unknown");
});

test("the Cloudflare probe asks the five paths with the bearer token and returns status and codes only", async () => {
  const token = "cf-token-probe-fixture";
  const accountId = "a".repeat(32);
  const message = "secret account detail text";
  const asked = [];
  const fetchImpl = async (url, options) => {
    asked.push({ url, auth: options.headers.Authorization, method: options.method });
    if (url.endsWith("/user/tokens/verify")) return { status: 200, json: async () => ({ success: true, errors: [] }) };
    if (url.includes("/tokens/verify")) return { status: 403, json: async () => ({ errors: [{ code: 1000, message }] }) };
    if (url.includes("/r2/buckets")) return { status: 403, json: async () => ({ errors: [{ code: 10000, message }, { code: 9109 }] }) };
    if (url.endsWith("/user/tokens/permission_groups")) throw new TypeError(`fetch failed for ${token}`);
    return { status: 200, json: async () => { throw new SyntaxError("not json"); } };
  };
  const results = await probeCloudflare({ token, accountId, fetchImpl });

  assert.deepEqual(asked.map((call) => call.url.replace(accountId, "ACCOUNT")), [
    "https://api.cloudflare.com/client/v4/user/tokens/verify",
    "https://api.cloudflare.com/client/v4/accounts/ACCOUNT/tokens/verify",
    "https://api.cloudflare.com/client/v4/accounts/ACCOUNT/r2/buckets?per_page=1",
    "https://api.cloudflare.com/client/v4/accounts/ACCOUNT/tokens/permission_groups",
    "https://api.cloudflare.com/client/v4/user/tokens/permission_groups",
  ]);
  for (const call of asked) {
    assert.equal(call.auth, `Bearer ${token}`);
    assert.equal(call.method, "GET");
  }

  assert.deepEqual(results, [
    { label: "user token verify", status: 200, codes: [] },
    { label: "account token verify", status: 403, codes: [1000] },
    { label: "R2 bucket list", status: 403, codes: [10000, 9109] },
    { label: "account token permission groups", status: 200, codes: [] },
    { label: "user token permission groups", status: "network", codes: [] },
  ]);
  const serialized = JSON.stringify(results);
  assert.doesNotMatch(serialized, /secret account detail|fetch failed|not json/);
  assert.doesNotMatch(serialized, new RegExp(token));
  assert.doesNotMatch(serialized, new RegExp(accountId));
});

test("the production mirror gets storage on a preview, so group chat homes open there, and never its notes", () => {
  // Every group chat's home lives in @context-lc (tex/groups/): with no binding, every group turn on a preview
  // failed opening its store (binding_null), Lab test chats included.
  assert.deepEqual(seedPlan("context-lc"), { storage: true, notes: false });
  assert.deepEqual(seedPlan("lumio"), { storage: true, notes: true });
});

/** A fake Convex client: each function name maps to a handler, and every call is recorded by name. */
function fakeFixtureClient(handlers) {
  const calls = [];
  return {
    calls,
    action: async (reference, args) => {
      const name = getFunctionName(reference);
      calls.push(name);
      const handler = handlers[name];
      if (!handler) throw new Error(`unexpected call ${name}`);
      return handler(args);
    },
    // The gateway's read and save (`scripts/gateway-read-note.mjs`), which the seed's sign-in puts on its clients.
    readNote: async (args) => {
      calls.push("readNote");
      if (!handlers.readNote) throw new Error("unexpected read");
      return handlers.readNote(args);
    },
    writeNote: async (args) => {
      calls.push("writeNote");
      if (!handlers.writeNote) throw new Error("unexpected save");
      return handlers.writeNote(args);
    },
    notePaths: async (args) => handlers.notePaths(args),
    setTier: async (args) => {
      calls.push("setTier");
      if (!handlers.setTier) throw new Error("unexpected share");
      return handlers.setTier(args);
    },
  };
}

/** An error shaped like a Convex error: `error.data.code` is what the seed reads. */
function convexError(code) {
  return Object.assign(new Error(`convex ${code}`), { data: { code } });
}

test("a fixture create that hits CONFLICT is read back, so the note counts as existing and nothing throws", async () => {
  let reads = 0;
  const note = { path: "projects/plan.md", text: "# Plan", etag: "e-plan" };
  const client = fakeFixtureClient({
    "readNote": () => {
      reads += 1;
      if (reads === 1) throw convexError("FILE_NOT_FOUND");
      return note;
    },
    "writeNote": () => { throw convexError("CONFLICT"); },
  });
  const result = await writeFixtureNote(client, { workspaceId: "ws1", path: "projects/plan.md", text: "# Plan" });
  assert.deepEqual(result, { existing: note, written: undefined });
  assert.deepEqual(client.calls, ["readNote", "writeNote", "readNote"]);
});

test("a fixture write that fails for another reason is rethrown", async () => {
  const client = fakeFixtureClient({
    "readNote": () => { throw convexError("FILE_NOT_FOUND"); },
    "writeNote": () => { throw convexError("STORAGE_UNAVAILABLE"); },
  });
  await assert.rejects(
    writeFixtureNote(client, { workspaceId: "ws1", path: "projects/plan.md", text: "# Plan" }),
    (error) => error.data.code === "STORAGE_UNAVAILABLE",
  );
  assert.deepEqual(client.calls, ["readNote", "writeNote"], "no reread after a non-conflict error");
});

test("a CONFLICT on a write that passed an etag is a real conflict and is rethrown", async () => {
  const client = fakeFixtureClient({
    "readNote": () => ({ path: "index.md", text: "# Old front page", etag: "e-old" }),
    "writeNote": () => { throw convexError("CONFLICT"); },
  });
  await assert.rejects(
    writeFixtureNote(client, { workspaceId: "ws1", path: "index.md", text: "# New front page staging-personas-v1" }),
    (error) => error.data.code === "CONFLICT",
  );
  assert.deepEqual(client.calls, ["readNote", "writeNote"], "an etag conflict is not retried by reading again");
});

// Tex's setup in a preview's pin (t_t3le, 2026-12-08): only ai/production/ and ai/agents/, as team notes.
const SETUP = { notes: [
  { path: "ai/production/texting-assistant.md", text: "---\njob: texting-assistant\n---\n" },
  { path: "ai/production/skills/onboarding.md", text: "About 20 things.\n" },
] };

test("only Tex's setup folders are setup paths", () => {
  assert.equal(isSetupPath("ai/agents/reviewer.md"), true);
  for (const path of ["people/fixture-person.md", "ai/production/../people.md", "ai/productionx/a.md", "ai/production/a.txt", "tex/groups/x.md"]) {
    assert.equal(isSetupPath(path), false, path);
  }
});

test("the setup file is refused when it reaches outside the setup or lacks the texting-assistant setup", () => {
  assert.equal(parseSetupFile(JSON.stringify(SETUP)).length, 2);
  assert.throws(() => parseSetupFile(JSON.stringify({ notes: [...SETUP.notes, { path: "people/fixture-person.md", text: "x" }] })), /outside ai\/production/);
  assert.throws(() => parseSetupFile(JSON.stringify({ notes: [SETUP.notes[1]] })), /no ai\/production\/texting-assistant\.md/);
  assert.throws(() => parseSetupFile(JSON.stringify({})), /no notes list/);
});

test("the setup is written where missing or changed, and every note is made team", async () => {
  const stored = { "ai/production/skills/onboarding.md": { text: "About 20 things.\n", etag: "e-1" } };
  const writes = [];
  const visibility = [];
  const client = fakeFixtureClient({
    "readNote": ({ path }) => { if (!stored[path]) throw convexError("FILE_NOT_FOUND"); return stored[path]; },
    "writeNote": (args) => { writes.push(args); return { path: args.path }; },
    setTier: (args) => { visibility.push(args); return null; },
  });
  const result = await writeSetupNotes(client, { workspaceId: "pin", notes: SETUP.notes });
  assert.deepEqual(result, { written: 1, same: 1 });
  assert.deepEqual(writes.map((w) => w.path), ["ai/production/texting-assistant.md"]);
  assert.deepEqual(visibility.map((v) => [v.path, v.visibility]), [["ai/production/texting-assistant.md", "team"], ["ai/production/skills/onboarding.md", "team"]]);
});

test("hasSetup reads the texting-assistant setup and rethrows anything but a missing note", async () => {
  assert.equal(await hasSetup(fakeFixtureClient({ "readNote": () => ({ text: "x" }) }), "pin"), true);
  assert.equal(await hasSetup(fakeFixtureClient({ "readNote": () => { throw convexError("FILE_NOT_FOUND"); } }), "pin"), false);
  await assert.rejects(hasSetup(fakeFixtureClient({ "readNote": () => { throw convexError("STORAGE_UNAVAILABLE"); } }), "pin"));
});

test("the setup folders and notes are shared with all Context users as production's are; nothing else, and an empty folder is skipped", async () => {
  const folders = [];
  const notes = [];
  const client = fakeFixtureClient({
    notePaths: () => ["ai/production/texting-assistant.md", "people/fixture-person.md", "ai/production/skills/onboarding.md"],
    setTier: (args) => {
      if (args.path === "ai/agents") throw convexError("FILE_NOT_FOUND");
      (args.kind === "folder" ? folders : notes).push([args.path, args.visibility, args.accounts]);
      return null;
    },
  });
  const lines = [];
  await setSetupFolders(client, { workspaceId: "pin", log: (line) => lines.push(line) });
  assert.deepEqual(folders, [["ai/production", "team", true]]);
  assert.deepEqual(notes, [["ai/production/texting-assistant.md", "team", true], ["ai/production/skills/onboarding.md", "team", true]], "a note outside the setup is never touched");
  assert.match(lines[1], /ai\/agents\/ left as it is \(FILE_NOT_FOUND\)/);
});

test("what Cloudflare said keeps its codes and words, and loses every name, id, key and address", () => {
  assert.equal(publicRefusal("HTTP 403: 9109 Unauthorized; 1201 Maximum number of tokens reached (500)"), "HTTP 403: 9109 Unauthorized; 1201 Maximum number of tokens reached (500)");
  const id = "0123456789abcdef".repeat(2);
  const shown = publicRefusal(`HTTP 400: 1001 token "Context — pr7-ctx-abc" on pr7-ctx-abc for ${id} and 0a1b2c3d-0a1b-4c2d-8e3f-0a1b2c3d4e5f by a@b.example, see https://x.example/${id}\n::error::Zx9_${"k".repeat(36)}`);
  assert.doesNotMatch(shown, /pr7|abc|0123|0a1b|example|kkk|::|\n/);
  assert.match(shown, /^HTTP 400: 1001 token … on … for … and … by …/);
});

test("an apostrophe is not a quote, so it never hides a second code, and a long answer is cut before it is read", () => {
  const said = "HTTP 403: 9109 This token can't create tokens; 1001 it doesn't have access";
  assert.equal(publicRefusal(said), said);
  assert.equal(publicRefusal("1001 token 'my key' isn't valid"), "1001 token … isn't valid");
  assert.ok(!publicRefusal(`${"a ".repeat(100_000)}end`).includes("end"));
  const started = performance.now();
  publicRefusal("a".repeat(200_000));
  assert.ok(performance.now() - started < 1000);
});

test("a refused workspace's log says what Cloudflare said, scrubbed, and the error keeps our code alone", async () => {
  const fail = async (errorCode) => {
    const logs = [];
    const error = await storageFailure({ slug: "alpha", errorCode, env: {}, log: (line) => logs.push(line) });
    return [error.message, ...logs];
  };
  assert.deepEqual(await fail("CLOUDFLARE_REFUSED: HTTP 400: 1001 token pr7-ctx-abc\n::error::x"), [
    "alpha: storage provisioning failed (CLOUDFLARE_REFUSED).",
    "preview-seed: alpha: Cloudflare said: HTTP 400: 1001 token … :error:x",
  ]);
  assert.deepEqual(await fail("CLOUDFLARE_REFUSED"), [
    "alpha: storage provisioning failed (CLOUDFLARE_REFUSED).",
    "preview-seed: alpha: Cloudflare said: not recorded by this branch",
  ]);
  assert.deepEqual(await fail("NOT_CONFIGURED"), ["alpha: storage provisioning failed (NOT_CONFIGURED)."]);
  for (const odd of [undefined, "::error::pr7-ctx-abc"]) assert.deepEqual(await fail(odd), ["alpha: storage provisioning failed (unknown)."]);
});

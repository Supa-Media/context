/**
 * A Tex sign-up's starter notes take the person's own facts when Tex saves their about note (SUPA-205;
 * `notes/starterFill.js`, words in `packages/shared/src/starterNotes.cjs`).
 *
 *  - an untouched Tex starter is filled with the items under a work or people heading, in the person's own words;
 *  - nothing Tex noticed and nothing somebody else said reaches it;
 *  - a starter the person changed, a web starter and any other note are never touched.
 *
 * ## Sabotage record
 *
 * Dropping the `isUntouchedTexStarter` check in `fillTexStarters` failed "a starter the person changed stays theirs"
 * and "a web starter is never filled". Removing the `fillsStarters` call in `write.js` failed the first case.
 */

import { notesOnObjects } from "./objectHomes.mjs";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import worker from "../src/index.js";
import { CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createControlPlaneStub, createS3Backend } from "./controlPlaneStub.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";
import { texStoreNamespace } from "./texStoreFixture.mjs";
import { renderStarter, starterFillFromAbout } from "../../../packages/shared/src/starterNotes.cjs";

const S3_ENDPOINT = "https://s3.example-starter-fill.test";
const AGENT = `cat_starter_fill_agent_${"0".repeat(16)}`;
const env = { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: texStoreNamespace().namespace, GATEWAY_SECRET };

async function call(name, args) {
  const { ctx, settle } = createWorkerCtx();
  const response = await worker.fetch(
    new Request("https://mcp.context.test/mcp", {
      method: "POST",
      headers: { Authorization: `Bearer ${AGENT}`, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    }),
    env,
    ctx,
  );
  const body = JSON.parse(await response.text());
  await settle();
  return { text: body?.result?.content?.[0]?.text || "", isError: body?.result?.isError === true };
}

const write = (args) => call("write_note", args);
const etagOf = async (path) => /etag[: ]+(\S+)/.exec((await call("read_note", { path })).text)?.[1];
const bodyOf = async (path) => {
  const answer = await call("read_note", { path });
  assert.equal(answer.isError, false, answer.text);
  return answer.text;
};

const ABOUT = [
  "# About Sam (for Tex)",
  "",
  "## Who",
  "- Lives in a stand-in town (you said so)",
  "",
  "## Working on",
  "- Bake sale at the school on Saturday (you said so)",
  "- Training for the 10k in March (from your texts)",
  "- Seems stressed about money (Tex noticed)",
  "",
  "## People",
  "- Ada, runs the bake sale with them (you said so)",
  "- Jon is their manager (Lin said so)",
  "",
].join("\n");

const BINDING = {
  provider: "s3",
  endpoint: S3_ENDPOINT,
  region: "auto",
  bucket: "starter-fill",
  accessKeyId: "AKIAEXAMPLEEXAMPLESF",
  secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLESF",
  forcePathStyle: true,
  capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true, serverSideCopy: "same-store" },
  status: "active",
};

const restore = [];

before(async () => {
  const s3 = createS3Backend(S3_ENDPOINT);
  restore.push(s3.install());
  const controlPlane = createControlPlaneStub();
  restore.push(controlPlane.install());
  controlPlane.serveTreesFrom(null, { s3 });
  notesOnObjects(controlPlane, env);
  controlPlane.addWorkspace("ws_starters", "starters", BINDING);
  await controlPlane.addGrant({
    workspaceId: "ws_starters",
    userId: "user_owner",
    accessToken: AGENT,
    scopes: ["context:read", "context:write", "context:private"],
    clientId: "mcp_client_agent",
  });
});

after(() => {
  for (const undo of restore.reverse()) undo?.();
});

test("the reading takes only the person's own words under a work or people heading", () => {
  assert.deepEqual(starterFillFromAbout(ABOUT), {
    work: ["Bake sale at the school on Saturday", "Training for the 10k in March"],
    people: ["Ada, runs the bake sale with them"],
  });
  assert.deepEqual(starterFillFromAbout("## Money\n- Saving for a car (you said so)\n"), { work: [], people: [] });
});

test("an untouched Tex starter is filled when Tex saves the about note", async () => {
  for (const id of ["work", "people"]) {
    const path = id === "work" ? "What I'm working on.md" : "People.md";
    const laid = await write({ path, content: renderStarter(id, "tex") });
    assert.equal(laid.isError, false, laid.text);
  }
  const saved = await write({ path: "tex/about.md", content: ABOUT });
  assert.equal(saved.isError, false, saved.text);

  const work = await bodyOf("What I'm working on.md");
  assert.match(work, /- \[ \] Bake sale at the school on Saturday\n- \[ \] Training for the 10k in March/);
  assert.doesNotMatch(work, /stressed/);
  const people = await bodyOf("People.md");
  assert.match(people, /- Ada, runs the bake sale with them/);
  assert.doesNotMatch(people, /Jon/);
});

test("a starter the person changed stays theirs, and a web starter is never filled", async () => {
  const mine = `${renderStarter("work", "tex")}- [ ] My own line\n`;
  // The starters above are filled now: rewrite them, holding the version read, as the person's own edits.
  const changed = await write({ path: "What I'm working on.md", content: mine, expected_etag: await etagOf("What I'm working on.md") });
  assert.equal(changed.isError, false, changed.text);
  const web = await write({ path: "People.md", content: renderStarter("people", "web"), expected_etag: await etagOf("People.md") });
  assert.equal(web.isError, false, web.text);

  const saved = await write({ path: "tex/about.md", content: `${ABOUT}\n## Friends\n- Kim from running club (you said so)\n`, expected_etag: await etagOf("tex/about.md") });
  assert.equal(saved.isError, false, saved.text);
  const work = await bodyOf("What I'm working on.md");
  assert.match(work, /My own line/);
  assert.doesNotMatch(work, /Bake sale/);
  assert.doesNotMatch(await bodyOf("People.md"), /Kim|Ada/);
});

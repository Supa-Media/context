/**
 * Note links Tex texts are signed at Context's door (`src/http/texDoorPreview.js`), since Tex's Worker holds no
 * gateway secret. The attacks on the door: a grant that is not Tex's gets no key; a failed call, a mail read or a call
 * with no note gets none. Tex's own use of the key (its link, and that it never reaches what the model reads) is
 * tested in Tex's repo.
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted (2026-11-29):
 *
 * 1. `previewMarkFor` without its `isTexOwnClient` check: "a grant that is not Tex's gets no key" fails.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { previewMarkFor } from "../src/http/texDoorPreview.js";
import { isPreviewKey, previewSigningKey } from "../../../packages/shared/src/texShared/notePreview.cjs";

const env = { GATEWAY_SECRET: "fixture-gateway-secret-not-real-0000" };
const contexts = [{ name: "@ana", current: true }];
const tex = { actorClientId: "context_texts" };
const read = (path, body) => ({ content: [{ type: "text", text: `etag: e1\npath: ${path}\nvisibility: private\n\n${body}` }] });

test("a Tex grant's read of a note answers with that note's key, signed under the gateway's secret", async () => {
  const mark = await previewMarkFor({ name: "read_note", args: { path: "projects/plan.md" } }, read("projects/plan.md", "# Launch plan\n\nSteps."), tex, { env, contexts });
  assert.equal(mark.slug, "ana");
  assert.equal(mark.path, "projects/plan.md");
  assert.equal(mark.title, "Launch plan");
  assert.equal(await isPreviewKey(await previewSigningKey(env.GATEWAY_SECRET), { slug: "ana", path: "projects/plan.md", title: "Launch plan", key: mark.k }), true);
  const written = await previewMarkFor({ name: "write_note", args: { path: "a/b.md", content: "# Packing list\n" } }, { content: [{ type: "text", text: "written: a/b.md (etag e2)" }] }, { actorClientId: "context_texts_group" }, { env, contexts });
  assert.equal(written?.title, "Packing list");
});

test("a grant that is not Tex's, a failed call, a mail read, another tool or no secret gets no key", async () => {
  const ok = read("projects/plan.md", "# Launch plan\n");
  for (const session of [{ actorClientId: "context_console" }, { actorClientId: "some_client" }, {}, null]) {
    assert.equal(await previewMarkFor({ name: "read_note", args: {} }, ok, session, { env, contexts }), null);
  }
  assert.equal(await previewMarkFor({ name: "read_note", args: {} }, { ...ok, isError: true }, tex, { env, contexts }), null);
  assert.equal(await previewMarkFor({ name: "read_note", args: { mail: true } }, ok, tex, { env, contexts }), null);
  assert.equal(await previewMarkFor({ name: "search", args: {} }, ok, tex, { env, contexts }), null);
  assert.equal(await previewMarkFor({ name: "read_note", args: {} }, ok, tex, { env: {}, contexts }), null);
});

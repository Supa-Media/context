/**
 * `write_note` `site: { action: "on", form }` — FORMS CUT B2: AN AGENT TURNS
 * THE WEBSITE ON FOR ONE FORM, AND ONLY FOR A FORM, AND ONLY WHERE IT IS ON.
 *
 * B2 was approved (Sayo, 2026-12-04): `projects/forms-and-tables/b-security-review.md`.
 * The control plane decides who may and whether the website folder holds
 * anything else (`apps/convex/__tests__/controlPlane/siteOn.test.ts`). The
 * gateway's half, proved here:
 *
 *  1. Off unless the deployment set `CONTEXT_FORMS_SITE_SWITCH = "on"`: the
 *     control plane is never asked.
 *  2. The page is one the caller can read, under `website/`, with a form
 *     block on it; anything else is refused before the control plane is asked.
 *  3. The call carries the form's path, and the answer names the address.
 *  4. It widens to anyone, so the sharing judge is shown it in plain words.
 *
 * ## Sabotage record
 *
 *   the `store.siteSwitch !== true` check removed → "off unless the deployment turns it on" fails
 *   the `parseFormBlocks` check removed → "a page with no form is refused" fails
 *   the `canSee` check removed → "a page the caller can't read is refused" fails
 *   the widening facet removed → "turning the site on is judged as publishing to anyone" fails
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { toolSiteAction } from "../src/tools/notes/site.js";
import { wideningOf } from "../src/privacy/widening.js";

const FORM = ["# Serve", "", "```form", "id: serve", "responses: forms/serve/serve.csv", "layout: table", "submit: member", "fields:", "  - { name: name, type: line, max: 120, required: true }", "```", ""].join("\n");

function storeWith(notes, { on = true, answer } = {}) {
  const calls = [];
  const store = {
    async head(key) {
      return notes[key] === undefined ? null : { etag: "e1" };
    },
    async get(key) {
      return notes[key] === undefined ? null : { etag: "e1", text: async () => notes[key] };
    },
    async list() {
      return { objects: [], truncated: false };
    },
    async site(request) {
      calls.push(request);
      return answer ?? { action: "on", turnedOn: true, addresses: ["https://studio.ctxlc.site"], settingsUrl: null };
    },
  };
  if (on) Object.defineProperty(store, "siteSwitch", { value: true, enumerable: false });
  return { store, calls };
}

const TEAM = { scope: "team", rules: [{ prefix: "website", vis: "team" }, { prefix: "", vis: "private" }], overrides: new Map() };
const call = (store, site, access = TEAM) => toolSiteAction(store, { path: "website/index.md", site }, access);
const text = (result) => result.content.map((part) => part.text).join("\n");

test("off unless the deployment turns it on: the control plane is never asked", async () => {
  const { store, calls } = storeWith({ "website/serve.md": FORM }, { on: false });
  const result = await call(store, { action: "on", form: "website/serve.md" });
  assert.equal(result.isError, true);
  assert.match(text(result), /only the workspace's owner can, in the app/);
  assert.equal(calls.length, 0);
});

test("a form's page turns the site on, and the answer names the address", async () => {
  const { store, calls } = storeWith({ "website/serve.md": FORM });
  const result = await call(store, { action: "on", form: "website/serve.md" });
  assert.notEqual(result.isError, true);
  assert.deepEqual(calls, [{ action: "on", form: "website/serve.md" }]);
  assert.match(text(result), /the website is on: https:\/\/studio\.ctxlc\.site/);
  assert.match(text(result), /take the site down/);
});

test("a page with no form is refused", async () => {
  const { store, calls } = storeWith({ "website/about.md": "# About\n" });
  const result = await call(store, { action: "on", form: "website/about.md" });
  assert.equal(result.isError, true);
  assert.match(text(result), /carries no form/);
  assert.equal(calls.length, 0);
});

test("a page the caller can't read is refused as missing", async () => {
  const { store, calls } = storeWith({ "website/serve.md": FORM });
  const held = { ...TEAM, overrides: new Map([["website/serve.md", "private"]]) };
  const result = await call(store, { action: "on", form: "website/serve.md" }, held);
  assert.equal(result.isError, true);
  assert.match(text(result), /no page at website\/serve\.md you can read/);
  assert.equal(calls.length, 0);
});

test("a form outside website/, or none named, is refused", async () => {
  const { store, calls } = storeWith({ "forms/serve.md": FORM });
  for (const form of ["forms/serve.md", undefined, "website/../forms/serve.md"]) {
    const result = await call(store, { action: "on", ...(form === undefined ? {} : { form }) });
    assert.equal(result.isError, true, String(form));
  }
  assert.equal(calls.length, 0);
});

test("form goes only with on", async () => {
  const { store, calls } = storeWith({ "website/serve.md": FORM });
  const result = await call(store, { action: "status", form: "website/serve.md" });
  assert.equal(result.isError, true);
  assert.equal(calls.length, 0);
});

test("the control plane's refusal is said with its reason", async () => {
  const { store } = storeWith(
    { "website/serve.md": FORM },
    { answer: { action: "on", turnedOn: false, addresses: [], settingsUrl: null, message: "the website folder already holds other notes" } },
  );
  const result = await call(store, { action: "on", form: "website/serve.md" });
  assert.equal(result.isError, true);
  assert.match(text(result), /already holds other notes/);
});

test("turning the site on is judged as publishing to anyone", async () => {
  const privacy = async () => ({ rules: [{ prefix: "", vis: "private" }], overrides: new Map() });
  const widening = await wideningOf("write_note", { path: "website/index.md", site: { action: "on", form: "website/serve.md" } }, { privacy, writes: true });
  assert.equal(widening.audience, "anyone");
  assert.equal(widening.summary, "turn on the website and publish it with the page website/serve.md");
});

const FOLDER_PAGE = ["---", "title: Serve", "folder: 2-areas", "---", "", FORM].join("\n");
const PLAIN_PAGE = ["---", "title: Serve", "nav: 1", "---", "", FORM].join("\n");
const BODY_FOLDER = ["---", "title: Serve", "---", "", FORM, "", "folder: 2-areas is where we keep these", ""].join("\n");

test("a form's page that names a folder is refused: the folder would publish too", async () => {
  const { store, calls } = storeWith({ "website/serve.md": FOLDER_PAGE });
  const result = await call(store, { action: "on", form: "website/serve.md" });
  assert.equal(result.isError, true);
  assert.match(text(result), /names a folder/);
  assert.equal(calls.length, 0);
});

test("a page with frontmatter and no folder line still turns the site on", async () => {
  const { store, calls } = storeWith({ "website/serve.md": PLAIN_PAGE });
  const result = await call(store, { action: "on", form: "website/serve.md" });
  assert.notEqual(result.isError, true);
  assert.deepEqual(calls, [{ action: "on", form: "website/serve.md" }]);
});

test("a folder line below the frontmatter is not the site's folder line", async () => {
  const { store, calls } = storeWith({ "website/serve.md": BODY_FOLDER });
  const result = await call(store, { action: "on", form: "website/serve.md" });
  assert.notEqual(result.isError, true);
  assert.deepEqual(calls, [{ action: "on", form: "website/serve.md" }]);
});

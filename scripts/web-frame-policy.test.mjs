import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { buildGraph, selectComponents, TARGETS } from "./deploy-plan.mjs";
import { framePolicy, framedOrigin, withFramePolicy } from "./web-frame-policy.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const SANDBOX = "https://context-embed.example.workers.dev";
const BASE = "frame-src 'self' https://challenges.cloudflare.com https://*.ctxlc.site/_page/ https://open.spotify.com/embed/ https://www.instagram.com/p/ https://www.instagram.com/reel/ https://www.instagram.com/tv/";

test("the rule names the app's own frames and this build's sandbox, exactly", () => {
  assert.equal(framePolicy(SANDBOX), `${BASE} ${SANDBOX}`);
  assert.equal(framePolicy(`${SANDBOX}/v1/frame?x=1`), `${BASE} ${SANDBOX}`);
  assert.equal(framePolicy("http://localhost:8787"), `${BASE} http://localhost:8787`);
});

test("a build that names no sandbox, or a bad one, allows none", () => {
  for (const bad of [undefined, "", "nope", "http://example.com", "https://*.workers.dev", "data:text/html,x", "javascript:0"]) {
    assert.equal(framedOrigin(bad), null, String(bad));
    assert.equal(framePolicy(bad), BASE);
  }
});

test("a preview's separate HTML block address is named beside the sandbox, once", () => {
  const BLOCK = "https://context-emulators-pr1.example.workers.dev";
  assert.equal(framePolicy(undefined, BLOCK), `${BASE} ${BLOCK}`);
  assert.equal(framePolicy(SANDBOX, BLOCK), `${BASE} ${SANDBOX} ${BLOCK}`);
  assert.equal(framePolicy(SANDBOX, SANDBOX), `${BASE} ${SANDBOX}`);
  assert.equal(framePolicy(SANDBOX, "https://*.workers.dev"), `${BASE} ${SANDBOX}`);
  assert.ok(withFramePolicy(read("apps/mobile/public/index.html"), undefined, BLOCK).includes(`content="${BASE} ${BLOCK}"`));
});

test("the shipped page takes it once, before its first script, style and link", () => {
  const page = withFramePolicy(read("apps/mobile/public/index.html"), SANDBOX);
  const at = page.indexOf(`<meta http-equiv="Content-Security-Policy" content="${BASE} ${SANDBOX}" />`);
  assert.ok(at > 0);
  for (const tag of ["<script", "<style", "<link"]) assert.ok(at < page.search(new RegExp(`^\\s*${tag}`, "m")), tag);
  assert.throws(() => withFramePolicy(page, SANDBOX), /already has a policy/);
  assert.throws(() => withFramePolicy("<html></html>", SANDBOX), /no single charset/);
});

test("every deployed web export is given it, after the export and before it is kept", () => {
  for (const [file, exported, kept] of [
    ["build-web.yml", "expo export --platform web", "name: production-web"],
    ["deploy-staging.yml", "expo export --platform web", "name: staging-web"],
    ["preview-build.yml", "expo export --platform web", "cp -R dist"],
  ]) {
    const workflow = read(`.github/workflows/${file}`);
    const step = workflow.indexOf("scripts/web-frame-policy.mjs");
    assert.ok(step > workflow.lastIndexOf(exported) && step < workflow.indexOf(kept, workflow.lastIndexOf(exported)), file);
  }
});

test("a change to the list alone deploys the app that carries it", () => {
  const change = ["scripts/web-frame-policy.mjs"];
  const chosen = (target) => Object.entries(selectComponents(change, buildGraph(target), { target }).selected).filter(([, on]) => on).map(([name]) => name);
  for (const target of Object.keys(TARGETS)) assert.notDeepEqual(chosen(target), [], target);
});

/**
 * A PICTURE OF AN APP PAGE (`src/tools/renderPage.js`, `src/http/renderApp.js`; Dev2, 2026-11-29).
 *
 * `fetch` with `args: { render: true }` is the way in, never a tool of its own. What must hold:
 *
 *  - the page's app address is built here from a checked path and the workspace name the control plane answers,
 *    never taken from the caller, and nothing in the id can leave the console;
 *  - the one-time pass goes from the control plane to the browser and to nothing else: not the tool's answer;
 *  - a refusal by the control plane takes no picture.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { appPathFor, toolRenderPage } from "../src/tools/renderPage.js";
import { renderAppFor } from "../src/http/renderApp.js";
import { translateFetch } from "../src/tools/v2/searchFetch.js";

const PASS = "c".repeat(64);

test("fetch with render: true is a picture of that page; width and height pass through, anything else is refused", () => {
  assert.deepEqual(translateFetch({ id: "map:", args: { render: true } }), { name: "render_page", arguments: { page: "map:" }, action: "render" });
  assert.deepEqual(translateFetch({ id: "projects/", args: { render: true, width: 390 } }), { name: "render_page", arguments: { page: "projects/", width: 390 }, action: "render" });
  assert.match(translateFetch({ id: "map:", args: { render: true, zoom: 2 } }).error, /takes args: width, height/);
  // Without render, an id reads as before.
  assert.equal(translateFetch({ id: "projects/" }).name, "list_notes");
});

test("the app address: the map, mail, the front page, a note or a folder, in the named workspace", () => {
  assert.equal(appPathFor("map:", "supa"), "/console/@supa?map=1");
  assert.equal(appPathFor("mail:", "supa"), "/console/@supa?mail=1");
  assert.equal(appPathFor("home:", "supa"), "/console/@supa");
  assert.equal(appPathFor("", "supa"), "/console/@supa");
  assert.equal(appPathFor("projects/", "supa"), "/console/@supa?note=projects");
  assert.equal(appPathFor("areas/growth/about.md", "supa"), "/console/@supa?note=areas%2Fgrowth%2Fabout.md");
});

test("nothing in the id leaves the console", () => {
  for (const bad of ["https://evil.example/", "javascript:alert(1)", "../../signin", "a/../b.md", "a\nb.md", "x:"]) {
    assert.equal(appPathFor(bad, "supa"), null, bad);
  }
  // The slug is the control plane's, and is encoded all the same.
  assert.equal(appPathFor("map:", "a/b"), "/console/@a%2Fb?map=1");
});

test("the tool refuses a bad page or size before any browser, and answers the picture without the pass", async () => {
  const asked = [];
  const store = {
    renderApp: async (request) => {
      asked.push({ ...request, path: request.path("supa") });
      return { png: "UE5H", width: 1440, height: 900, settled: true, slug: "supa" };
    },
  };
  assert.equal((await toolRenderPage(store, { page: "https://evil.example/" })).isError, true);
  assert.equal((await toolRenderPage(store, { page: "map:", width: 100 })).isError, true);
  assert.equal((await toolRenderPage(store, { page: "map:", height: 5000 })).isError, true);
  assert.equal(asked.length, 0);
  const answer = await toolRenderPage(store, { page: "map:" });
  assert.deepEqual(asked, [{ path: "/console/@supa?map=1", width: undefined, height: undefined }]);
  assert.deepEqual(answer.content[1], { type: "image", data: "UE5H", mimeType: "image/png" });
  assert.deepEqual(JSON.parse(answer.content[0].text), { page: "map:", workspace: "@supa", width: 1440, height: 900, settled: true });
});

function world({ minted = { pass: PASS, slug: "supa" }, shot = { png: "UE5H", width: 1440, height: 900, settled: true } } = {}) {
  const sent = [];
  const env = {
    APP_ORIGIN: "https://app.example.com",
    SITE_SHOTS: {
      fetch: async (url, init) => {
        sent.push({ url, body: JSON.parse(init.body) });
        return new Response(JSON.stringify(shot), { status: "png" in shot ? 200 : 502 });
      },
    },
  };
  const controlPlane = { renderPass: async (token, workspaceId) => (token === "tok" && workspaceId === "ws1" ? minted : null) };
  return { sent, renderApp: renderAppFor({ session: { accessToken: "tok", workspaceId: "ws1" }, controlPlane, env }) };
}

test("the pass goes to the browser with the app's origin and the page, and not into the answer", async () => {
  const { sent, renderApp } = world();
  const result = await renderApp({ path: (slug) => appPathFor("map:", slug), width: 390, height: undefined });
  assert.deepEqual(sent, [{ url: "https://site-shots/app-shot", body: { origin: "https://app.example.com", pass: PASS, to: "/console/@supa?map=1", width: 390 } }]);
  assert.deepEqual(result, { png: "UE5H", width: 1440, height: 900, settled: true, slug: "supa" });
  assert.ok(!JSON.stringify(result).includes(PASS));
  // Through the tool, too.
  const answer = await toolRenderPage({ renderApp }, { page: "map:" });
  assert.ok(!JSON.stringify(answer).includes(PASS));
});

test("a refused pass takes no picture; a browser that fails says so", async () => {
  const refused = world({ minted: null });
  const answer = await refused.renderApp({ path: () => "/console/@supa" });
  assert.match(answer.error, /cannot have the app opened/);
  assert.equal(refused.sent.length, 0);
  const failing = world({ shot: { error: "the app did not sign in in time" } });
  assert.deepEqual(await failing.renderApp({ path: () => "/console/@supa" }), { error: "the app did not sign in in time" });
});

test("no browser or no app origin: not set up, and no pass is asked for", async () => {
  let asked = 0;
  const renderApp = renderAppFor({ session: { accessToken: "tok", workspaceId: "ws1" }, controlPlane: { renderPass: async () => (asked++, null) }, env: {} });
  assert.match((await renderApp({ path: () => "/console/@x" })).error, /not set up/);
  assert.equal(asked, 0);
});

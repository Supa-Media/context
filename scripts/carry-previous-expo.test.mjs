import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { carryPreviousExpo, expoNames, MANIFEST } from "./carry-previous-expo.mjs";

const WEB = "/_expo/static/js/web";

/** A dist folder holding one generation: index.html naming `entry`, and the files given. */
function dist(files) {
  const root = mkdtempSync(join(tmpdir(), "carry-"));
  mkdirSync(join(root, WEB), { recursive: true });
  for (const [path, body] of Object.entries(files)) writeFileSync(join(root, path), body);
  return root;
}

/** A fake production origin: path → { status, type, body }. */
function origin(files) {
  const asked = [];
  const fetchImpl = async (url) => {
    const path = new URL(url).pathname;
    asked.push(path);
    const file = files[path];
    if (!file) return new Response("<!doctype html>", { status: 404, headers: { "Content-Type": "text/html" } });
    return new Response(file.body, { status: file.status ?? 200, headers: { "Content-Type": file.type } });
  };
  return { fetchImpl, asked };
}

const js = (body) => ({ type: "text/javascript", body });
const quiet = () => {};

test("expoNames finds every /_expo/ file a page or a chunk names, once", () => {
  const text = `<script src="${WEB}/entry-aa.js"></script> "${WEB}/views-bb.js" '/_expo/static/css/x-cc.css' ${WEB}/entry-aa.js`;
  assert.deepEqual(expoNames(text), [`${WEB}/entry-aa.js`, `${WEB}/views-bb.js`, "/_expo/static/css/x-cc.css"]);
  assert.deepEqual(expoNames("_expo/static/js/web/no-slash.js"), [`${WEB}/no-slash.js`], "a chunk names its siblings without the leading slash");
});

test("first run (no manifest live): the live page's files and the chunks they name are carried in", async () => {
  const root = dist({
    "index.html": `<script src="${WEB}/entry-new.js"></script>`,
    [`${WEB}/entry-new.js`]: `"${WEB}/views-new.js"`,
    [`${WEB}/views-new.js`]: "new views",
  });
  const live = origin({
    "/login": { type: "text/html", body: `<script src="${WEB}/entry-old.js"></script><script src="${WEB}/__vendor-same.js"></script>` },
    [`${WEB}/entry-old.js`]: js(`"_expo/static/js/web/views-old.js"`),
    [`${WEB}/views-old.js`]: js(`"${WEB}/deep-old.js"`),
    [`${WEB}/deep-old.js`]: js("deep"),
    [`${WEB}/__vendor-same.js`]: js("vendor"),
  });
  const result = await carryPreviousExpo({ dist: root, origin: "https://context.lc", fetchImpl: live.fetchImpl, log: quiet });
  for (const name of ["entry-old.js", "views-old.js", "deep-old.js", "__vendor-same.js"]) {
    assert.ok(existsSync(join(root, WEB, name)), `${name} carried`);
  }
  assert.equal(readFileSync(join(root, WEB, "views-old.js"), "utf8"), `"${WEB}/deep-old.js"`);
  assert.equal(result.failed.length, 0);
  const manifest = JSON.parse(readFileSync(join(root, MANIFEST), "utf8"));
  assert.equal(manifest.generations.length, 2, "this build plus the live one");
  assert.deepEqual(manifest.generations[0].files.sort(), [`${WEB}/entry-new.js`, `${WEB}/views-new.js`]);
  assert.ok(manifest.generations[1].files.includes(`${WEB}/deep-old.js`));
});

test("with a manifest live, earlier generations are carried too, up to keep", async () => {
  const root = dist({ "index.html": `<script src="${WEB}/entry-4.js"></script>`, [`${WEB}/entry-4.js`]: "4" });
  const manifest = {
    generations: [
      { at: "t3", files: [`${WEB}/entry-3.js`] },
      { at: "t2", files: [`${WEB}/entry-2.js`] },
      { at: "t1", files: [`${WEB}/entry-1.js`] },
    ],
  };
  const live = origin({
    [`/${MANIFEST}`]: { type: "application/json", body: JSON.stringify(manifest) },
    [`${WEB}/entry-3.js`]: js("3"),
    [`${WEB}/entry-2.js`]: js("2"),
    [`${WEB}/entry-1.js`]: js("1"),
  });
  await carryPreviousExpo({ dist: root, origin: "https://context.lc", keep: 2, fetchImpl: live.fetchImpl, log: quiet });
  assert.ok(existsSync(join(root, WEB, "entry-3.js")));
  assert.ok(existsSync(join(root, WEB, "entry-2.js")));
  assert.ok(!existsSync(join(root, WEB, "entry-1.js")), "older than keep is dropped");
  assert.ok(!live.asked.includes(`${WEB}/entry-1.js`));
  const written = JSON.parse(readFileSync(join(root, MANIFEST), "utf8"));
  assert.deepEqual(written.generations.map((g) => g.files[0]), [`${WEB}/entry-4.js`, `${WEB}/entry-3.js`, `${WEB}/entry-2.js`]);
});

test("by default a build from eight deploys back is still carried, the ninth is dropped (a busy day has 16 to 20 deploys)", async () => {
  // Forge's qa-d retest (t_0it1): with only two kept, a page opened under an hour earlier lost its entry three deploys later.
  const root = dist({ "index.html": `<script src="${WEB}/entry-new.js"></script>`, [`${WEB}/entry-new.js`]: "new" });
  const generations = Array.from({ length: 9 }, (_, i) => ({ at: `t${9 - i}`, files: [`${WEB}/entry-${9 - i}.js`] }));
  const files = { [`/${MANIFEST}`]: { type: "application/json", body: JSON.stringify({ generations }) } };
  for (let n = 1; n <= 9; n++) files[`${WEB}/entry-${n}.js`] = js(String(n));
  const live = origin(files);
  await carryPreviousExpo({ dist: root, origin: "https://context.lc", fetchImpl: live.fetchImpl, log: quiet });
  for (let n = 2; n <= 9; n++) assert.ok(existsSync(join(root, WEB, `entry-${n}.js`)), `entry-${n}.js carried`);
  assert.ok(!existsSync(join(root, WEB, "entry-1.js")), "the ninth build back is dropped");
});

test("a file this build already has is never fetched or overwritten", async () => {
  const root = dist({ "index.html": `<script src="${WEB}/__vendor-same.js"></script>`, [`${WEB}/__vendor-same.js`]: "built" });
  const live = origin({
    "/login": { type: "text/html", body: `<script src="${WEB}/__vendor-same.js"></script>` },
    [`${WEB}/__vendor-same.js`]: js("live"),
  });
  await carryPreviousExpo({ dist: root, origin: "https://context.lc", fetchImpl: live.fetchImpl, log: quiet });
  assert.equal(readFileSync(join(root, WEB, "__vendor-same.js"), "utf8"), "built");
  assert.ok(!live.asked.includes(`${WEB}/__vendor-same.js`));
});

test("the shell answering for a missing file, a 404 or a network error is skipped, never written, never fatal", async () => {
  const root = dist({ "index.html": `<script src="${WEB}/entry-new.js"></script>`, [`${WEB}/entry-new.js`]: "n" });
  const live = origin({
    "/login": { type: "text/html", body: `"${WEB}/shell.js" "${WEB}/gone.js" "${WEB}/boom.js" "${WEB}/ok.js"` },
    [`${WEB}/shell.js`]: { type: "text/html; charset=utf-8", body: "<!doctype html>" },
    [`${WEB}/ok.js`]: js("ok"),
  });
  const fetchImpl = async (url) => {
    if (url.includes("boom")) throw new Error("socket hang up");
    return live.fetchImpl(url);
  };
  const result = await carryPreviousExpo({ dist: root, origin: "https://context.lc", fetchImpl, log: quiet });
  assert.ok(existsSync(join(root, WEB, "ok.js")));
  for (const name of ["shell.js", "gone.js", "boom.js"]) assert.ok(!existsSync(join(root, WEB, name)), `${name} not written`);
  assert.deepEqual(result.failed.sort(), [`${WEB}/boom.js`, `${WEB}/gone.js`, `${WEB}/shell.js`]);
  const manifest = JSON.parse(readFileSync(join(root, MANIFEST), "utf8"));
  assert.deepEqual(manifest.generations[1].files, [`${WEB}/ok.js`], "only files actually carried are listed");
});

test("production down entirely: the build ships as built, with a manifest of its own", async () => {
  const root = dist({ "index.html": `<script src="${WEB}/entry-new.js"></script>`, [`${WEB}/entry-new.js`]: "n" });
  const result = await carryPreviousExpo({
    dist: root,
    origin: "https://context.lc",
    fetchImpl: async () => {
      throw new Error("offline");
    },
    log: quiet,
  });
  assert.equal(result.carried.length, 0);
  const manifest = JSON.parse(readFileSync(join(root, MANIFEST), "utf8"));
  assert.equal(manifest.generations.length, 1);
});

test("a name that tries to leave /_expo/ is refused", async () => {
  const root = dist({ "index.html": "" });
  const live = origin({
    [`/${MANIFEST}`]: { type: "application/json", body: JSON.stringify({ generations: [{ files: ["/_expo/../../index.html", "/etc/passwd"] }] }) },
  });
  const result = await carryPreviousExpo({ dist: root, origin: "https://context.lc", fetchImpl: live.fetchImpl, log: quiet });
  assert.equal(result.carried.length, 0);
  assert.equal(readFileSync(join(root, "index.html"), "utf8"), "");
});

// SUPA-272: an `if:` of `vars.WEB_CARRY_PREVIOUS != '0'` skipped the carry
// whenever the variable was unset, because GitHub compares null equal to '0'.
// The switch must be read in the shell, so an unset variable carries.
test("the production carry step is not guarded by an if: on the variable", () => {
  const workflow = readFileSync(new URL("../.github/workflows/deploy-router.yml", import.meta.url), "utf8");
  const step = workflow.slice(workflow.indexOf("- name: Keep the previous builds' code reachable"));
  const body = step.slice(0, step.indexOf("# Scoped to infra/router"));
  assert.ok(body.includes("carry-previous-expo.mjs"), "the step runs the carry script");
  assert.ok(!/if:\s*\$\{\{[^}]*WEB_CARRY_PREVIOUS/.test(body), "no if: on WEB_CARRY_PREVIOUS");
  assert.match(body, /\[ "\$\{WEB_CARRY_PREVIOUS:-\}" = "0" \]/, "only the value 0 turns the carry off");
});

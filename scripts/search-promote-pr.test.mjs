import assert from "node:assert/strict";
import { test } from "node:test";
import { FILES, REPO, bodyFor, github, openSearchPr } from "./search-promote-pr.mjs";

const [CONFIG, PAGE, COPY] = FILES;
const pin = "a3c749c636149624f7635a9088f5371c3d4ac264";
const b64 = (s) => Buffer.from(s).toString("base64");

/** A fake GitHub: main holds `onMain`, and every call is recorded. */
function fakeGithub(onMain) {
  const calls = [];
  const call = async (method, path, body) => {
    calls.push({ method, path, body });
    if (method === "GET" && path.endsWith("/git/ref/heads/main")) return { object: { sha: "mainsha" } };
    if (method === "GET" && path.includes("/contents/")) {
      const file = path.split("/contents/")[1].split("?")[0];
      return { content: b64(onMain[file]), sha: `blob-${file}` };
    }
    if (method === "POST" && path.endsWith("/pulls")) return { html_url: `https://github.com/${REPO}/pull/9`, number: 9, node_id: "PR_1" };
    return {};
  };
  return { call, calls };
}

const pinned = { [CONFIG]: '{"hits":5}\n', [PAGE]: "# Search\n", [COPY]: '{"hits":5}\n' };

test("no search change opens nothing", async () => {
  const gh = fakeGithub(pinned);
  assert.deepEqual(await openSearchPr({ call: gh.call, made: { ...pinned }, pinned, name: "v", by: "Dev", pin }), { unchanged: true });
  assert.equal(gh.calls.length, 0);
});

test("a search change opens one pull request on Context with the changed files and Tex's copy of the config", async () => {
  const gh = fakeGithub(pinned);
  const made = { ...pinned, [CONFIG]: '{"hits":8}\n' };
  const result = await openSearchPr({ call: gh.call, made, pinned, name: "More hits", by: "Dev", pin, id: "abc 1" });
  assert.equal(result.number, 9);
  assert.equal(result.branch, "tex-lab/search-abc-1");
  const puts = gh.calls.filter((c) => c.method === "PUT");
  assert.equal(puts.length, 2, "the config and Tex's copy of it");
  assert.deepEqual(puts.map((c) => c.path), [`/repos/${REPO}/contents/${CONFIG}`, `/repos/${REPO}/contents/${COPY}`]);
  assert.equal(Buffer.from(puts[1].body.content, "base64").toString(), made[CONFIG], "the copy is byte-equal to the config");
  assert.equal(Buffer.from(puts[0].body.content, "base64").toString(), made[CONFIG]);
  assert.equal(puts[0].body.sha, `blob-${CONFIG}`, "the write is conditional on main's blob");
  assert.equal(puts[0].body.branch, result.branch);
  const ref = gh.calls.find((c) => c.path.endsWith("/git/refs"));
  assert.deepEqual(ref.body, { ref: "refs/heads/tex-lab/search-abc-1", sha: "mainsha" });
  const pr = gh.calls.find((c) => c.path.endsWith("/pulls"));
  assert.equal(pr.body.base, "main");
  assert.match(pr.body.body, /^Follows: none$/m);
  assert.ok(gh.calls.some((c) => c.path === "/graphql"), "auto-merge is asked for");
  assert.ok(gh.calls.every((c) => c.path === "/graphql" || c.path.startsWith(`/repos/${REPO}/`)), "only Context is touched");
});

test("a main that moved since the pin is refused before anything is written", async () => {
  const gh = fakeGithub({ ...pinned, [CONFIG]: '{"hits":6}\n' });
  const result = await openSearchPr({ call: gh.call, made: { ...pinned, [CONFIG]: '{"hits":8}\n' }, pinned, name: "v", by: "Dev", pin });
  assert.match(result.refused, /changed since the pin a3c749c63614/);
  assert.ok(gh.calls.every((c) => c.method === "GET"), "nothing written");
});

test("the token goes in a header to api.github.com only, and a refusal names the status", async () => {
  let seen;
  const call = github("tok", async (url, init) => {
    seen = { url, init };
    return new Response(JSON.stringify({ message: "Bad credentials" }), { status: 401 });
  });
  await assert.rejects(call("GET", "/repos/x/y"), /answered 401: Bad credentials/);
  assert.equal(new URL(seen.url).origin, "https://api.github.com");
  assert.equal(seen.init.headers.authorization, "Bearer tok");
  assert.ok(!seen.url.includes("tok"));
  assert.throws(() => github(""), /GH_TOKEN is not set/);
});

test("the body names the version, who asked, and the pin", () => {
  const body = bodyFor({ name: "More hits", by: "Dev", pin });
  assert.match(body, /"More hits", asked for by Dev/);
  assert.match(body, /a3c749c63614/);
});

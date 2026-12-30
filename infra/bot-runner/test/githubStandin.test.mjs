/**
 * SUPA-432 route 2 wiring tests shared by P and N (brief sections 4, 6 and 7; T6):
 * - preview githubFetch uses the GITHUB_STANDIN binding and never falls back to api.github.com;
 * - a preview without GITHUB_STANDIN returns 403 and makes no upstream call (T6);
 * - production/staging without a binding keeps using fetch as before;
 * - the /__qa/githubCall driver exists only behind QA_DRIVER=1, requires the per-run secret, and calls the real
 *   InjectSecrets -> githubCall -> githubFetch path with dummy credentials.
 *
 * Fake values throughout. No live GitHub traffic, no real token.
 */
import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

register("./stubs/loader.mjs", import.meta.url);
const { createGithubState, githubFetch } = await import("../src/githubCalls.js");
const { qaGithubCall } = await import("../src/qaDriver.js");
const { default: worker } = await import("../src/index.js");

const OWNER = "acme";
const REPO = "app";

function standinBinding() {
  const seen = [];
  return {
    seen,
    binding: {
      async fetch(request) {
        seen.push(request);
        const call = seen.length;
        return Response.json({ standin: true, call, path: new URL(request.url).pathname }, {
          headers: {
            "x-ratelimit-remaining": request.headers.get("x-standin-remaining") ?? "5000",
            "x-ratelimit-reset": String(Math.floor(Date.now() / 1000) + 3600),
          },
        });
      },
    },
  };
}

test("T6: a preview without GITHUB_STANDIN returns 403 and makes no upstream call", async () => {
  let upstream = 0;
  const fetcher = async () => { upstream += 1; return new Response("upstream"); };
  const response = await githubFetch(new Request(`https://api.github.com/repos/${OWNER}/${REPO}/issues/1`), {
    state: createGithubState(), runKey: "run", cacheEnabled: true, reserveMode: "log", preview: true, standin: null,
  }, fetcher);
  assert.equal(response.status, 403);
  assert.equal(upstream, 0);
});

test("a preview uses GITHUB_STANDIN and never calls the default fetcher; non-preview keeps calling api.github.com", async () => {
  const standin = standinBinding();
  let upstream = 0;
  const fetcher = async () => { upstream += 1; return new Response("real"); };
  const preview = await githubFetch(new Request("https://api.github.com/repos/acme/app"), {
    state: createGithubState(), runKey: "run", cacheEnabled: false, reserveMode: "off", preview: true, standin: standin.binding,
  }, fetcher);
  assert.equal(preview.status, 200);
  assert.equal((await preview.json()).standin, true);
  assert.equal(standin.seen.length, 1);
  assert.equal(upstream, 0);
  const prod = await githubFetch(new Request("https://api.github.com/repos/acme/app"), {
    state: createGithubState(), runKey: "run", cacheEnabled: false, reserveMode: "off", preview: false, standin: null,
  }, fetcher);
  assert.equal(await prod.text(), "real");
  assert.equal(upstream, 1);
});

function runnerNamespace(runner) {
  const names = new Map();
  const known = (text) => [...names.values()].find((id) => id === text);
  const invalid = () => new TypeError("Invalid Durable Object ID. The ID does not match this Durable Object class.");
  return {
    idFromName(name) {
      if (typeof name !== "string" || name === "") throw new TypeError("Invalid Durable Object name");
      if (!names.has(name)) names.set(name, `valid-object-id-${names.size + 1}`);
      const id = names.get(name);
      return { toString: () => id };
    },
    idFromString(text) {
      if (!known(text)) throw invalid();
      return { id: text };
    },
    get(id, options) {
      if (!known(id?.id)) throw invalid();
      if (options?.locationHint !== "enam") throw new TypeError("Invalid Durable Object stub location");
      return runner;
    },
  };
}

function driverEnv(standin) {
  const runner = {
    githubCall(request, props) {
      return githubFetch(request, { ...props, state: createGithubState() });
    },
  };
  return {
    QA_DRIVER: "1",
    QA_DRIVER_SECRET: "per-run-secret-0123456789",
    GITHUB_READ_CACHE: "1",
    GITHUB_CALL_RESERVE: "log",
    GITHUB_STANDIN: standin?.binding ?? null,
    BOT_RUNNER_DO: runnerNamespace(runner),
  };
}

const driverRequest = (secret, body) => new Request("https://runner.invalid/__qa/githubCall", {
  method: "POST",
  headers: { "content-type": "application/json", ...(secret === undefined ? {} : { "x-qa-secret": secret }) },
  body: JSON.stringify(body),
});

test("the QA driver uses a valid Durable Object id for the runner", async () => {
  const standin = standinBinding();
  const env = driverEnv(standin);
  assert.throws(() => env.BOT_RUNNER_DO.idFromString("a".repeat(64)), /Invalid Durable Object ID/);
  const response = await qaGithubCall(driverRequest(env.QA_DRIVER_SECRET, {
    url: "https://api.github.com/repos/acme/app", method: "GET", runKey: "qa-id", cacheEnabled: false,
  }), env);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).standin, true);
});

test("the QA driver requires the per-run secret and fails closed without the stand-in binding", async () => {
  const standin = standinBinding();
  const env = driverEnv(standin);
  const body = { url: "https://api.github.com/repos/acme/app/issues/1", method: "GET", headers: { accept: "application/vnd.github+json" } };
  const missing = await qaGithubCall(driverRequest(undefined, body), env);
  assert.equal(missing.status, 403);
  const wrong = await qaGithubCall(driverRequest("wrong-secret", body), env);
  assert.equal(wrong.status, 403);
  assert.equal(standin.seen.length, 0);
  const noStandin = await qaGithubCall(driverRequest(env.QA_DRIVER_SECRET, body), driverEnv(null));
  assert.equal(noStandin.status, 403);
  assert.equal((await noStandin.json()).error, "standin_missing");
});

test("QA_DRIVER=1 call inside the driver calls InjectSecrets -> githubCall -> githubFetch -> GITHUB_STANDIN with a dummy credential", async () => {
  const standin = standinBinding();
  const env = driverEnv(standin);
  const body = {
    url: "https://api.github.com/repos/acme/app/issues/1",
    method: "GET",
    headers: { accept: "application/vnd.github+json", "x-standin-remaining": "25" },
    runKey: "qa-a",
    reserveMode: "log",
    cacheEnabled: false,
  };
  const response = await qaGithubCall(driverRequest(env.QA_DRIVER_SECRET, body), env);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("x-qa-reserve"), "log");
  assert.equal(response.headers.get("x-qa-standin"), "present");
  const answer = await response.json();
  assert.equal(answer.standin, true);
  assert.equal(standin.seen.length, 1);
  assert.equal(standin.seen[0].headers.get("authorization"), "Bearer qa-dummy-token", "InjectSecrets set the dummy header");
  assert.equal(standin.seen[0].headers.get("x-qa-secret"), null, "the QA header never reaches the stand-in");
  assert.equal(standin.seen[0].headers.get("x-standin-remaining"), "25");
});

test("the /__qa/githubCall route does not exist unless QA_DRIVER=1", async () => {
  const standin = standinBinding();
  const env = driverEnv(standin);
  env.QA_DRIVER = undefined;
  const hidden = await worker.fetch(driverRequest(env.QA_DRIVER_SECRET, { url: "https://api.github.com/repos/acme/app" }), env, {});
  assert.equal(hidden.status, 404);
  assert.equal(standin.seen.length, 0);
  env.QA_DRIVER = "1";
  const visible = await worker.fetch(driverRequest(env.QA_DRIVER_SECRET, {
    url: "https://api.github.com/repos/acme/app", method: "GET", runKey: "qa-route", cacheEnabled: false,
  }), env, {});
  assert.equal(visible.status, 200);
  assert.equal(standin.seen.length, 1);
});

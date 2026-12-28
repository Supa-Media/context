import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { allowedOrigins, originIsAllowed } from "../../../apps/mcp/src/origin.js";
import { gatewayBootstrap } from "./bootstrap.mjs";
import { SOURCES, renderSource, renderedProblems } from "./config.mjs";
import { poolConfig, provisionLocal, sharedObjectsConfig } from "./pool/config.mjs";

// A preview's second address, `https://pr<N>.preview.context.lc` (SUPA-423): the trusted render adds it to the
// gateway's accepted origins after the branch's own config has passed every check.
const source = SOURCES.find(({ id }) => id === "mcp");
const committed = readFileSync(new URL(`../../../${source.source}`, import.meta.url), "utf8");
const pr = 42;
const options = { pr, subdomain: "fake-sub" };
const render = (text) => renderSource(source, text, options);

const placeholderLine = 'ALLOWED_ORIGINS = "https://context-router-__PREVIEW__.__WORKERS_DEV__"';
const workersDev = "https://context-router-pr42.fake-sub.workers.dev";
const address = "https://pr42.preview.context.lc";
const branchLine = `ALLOWED_ORIGINS = "${workersDev}"`;
const finishedLine = `ALLOWED_ORIGINS = "${workersDev} ${address}"`;

const replaceOnce = (text, from, to) => {
  assert.equal(text.split(from).length, 2, `expected exactly one ${from}`);
  return text.replace(from, () => to);
};
const finished = () => {
  const { text, problems } = render(committed);
  assert.deepEqual(problems, []);
  return text;
};
/** The origins a deployed gateway would read from one section of a config. */
const originsIn = (text, header) => {
  const table = text.split(`\n${header}\n`)[1].split(/\n\[/)[0];
  const value = (name) => new RegExp(`^${name} = "([^"]*)"$`, "m").exec(table)?.[1];
  return allowedOrigins({ ALLOWED_ORIGINS: value("ALLOWED_ORIGINS"), PUBLIC_ORIGIN: value("PUBLIC_ORIGIN") });
};

test("the finished gateway accepts this preview's own two addresses and no other", () => {
  const allowed = originsIn(finished(), "[env.preview.vars]");
  for (const origin of [workersDev, address]) assert.equal(originIsAllowed(origin, allowed), true, origin);
  for (const origin of [
    "https://pr43.preview.context.lc",
    "https://pr4.preview.context.lc",
    "https://x.pr42.preview.context.lc",
    "https://preview.context.lc",
    "https://context.lc",
    "https://staging.context.lc",
    "http://pr42.preview.context.lc",
    "https://context-router-pr43.fake-sub.workers.dev",
  ]) assert.equal(originIsAllowed(origin, allowed), false, origin);
});

test("that line is the only difference, so production's and staging's lists are unchanged", () => {
  const text = finished();
  const before = replaceOnce(text, finishedLine, branchLine).split("\n");
  const after = text.split("\n");
  assert.equal(after.filter((line, index) => line !== before[index]).length, 1);
  assert.equal(text.includes("https://pr42.preview.context.lc"), true);
  assert.equal(text.split(address).length, 2);
  for (const header of ["[vars]", "[env.staging.vars]"]) {
    assert.deepEqual(originsIn(text, header), originsIn(committed, header));
  }
});

test("a branch that writes the address itself is still refused", () => {
  for (const line of [
    'ALLOWED_ORIGINS = "https://context-router-__PREVIEW__.__WORKERS_DEV__ https://__PREVIEW__.preview.context.lc"',
    'ALLOWED_ORIGINS = "https://context-router-__PREVIEW__.__WORKERS_DEV__ https://pr42.preview.context.lc"',
    'ALLOWED_ORIGINS = "https://context-router-__PREVIEW__.__WORKERS_DEV__ https://pr43.preview.context.lc"',
    'ALLOWED_ORIGINS = "https://*.preview.context.lc"',
    'ALLOWED_ORIGINS = "https://context.lc"',
  ]) {
    assert.match(render(replaceOnce(committed, placeholderLine, line)).problems.join("\n"), /production host/, line);
  }
  assert.match(renderedProblems(finished(), "toml", { pr }).join("\n"), /production host/, "the default check has no exception");
});

test("nothing is added when the branch's own list is anything but its workers.dev address", () => {
  for (const line of [
    'ALLOWED_ORIGINS = "https://context-router-__PREVIEW__.__WORKERS_DEV__ https://example.test"',
    'ALLOWED_ORIGINS = "https://example.test"',
    'ALLOWED_ORIGINS = ""',
    `${placeholderLine}\n${placeholderLine}`,
    "",
  ]) {
    const { text } = render(replaceOnce(committed, placeholderLine, line));
    assert.equal(text.includes("preview.context.lc"), false, line);
  }
});

test("only the line in the preview's variables changes, wherever else a branch copies it", () => {
  for (const header of ["[env.staging.vars]", "[env.preview]"]) {
    const { text, problems } = render(replaceOnce(committed, `\n${header}\n`, `\n${header}\n${placeholderLine}\n`));
    assert.deepEqual(problems, []);
    assert.equal(text.split(address).length, 2);
    assert.equal(text.split(`\n${header}\n${branchLine}\n`).length, 2, "the copy is left alone");
    assert.ok(originsIn(text, "[env.preview.vars]").includes(address));
  }
});

test("the finished-file check allows that one whole line and still runs every other check", () => {
  const text = finished();
  const check = (config) => renderedProblems(config, "toml", { pr, finished: true });
  assert.deepEqual(check(text), []);
  assert.deepEqual(check(replaceOnce(text, finishedLine, branchLine)), [], "a preview with nothing added passes too");
  for (const line of [
    `ALLOWED_ORIGINS = "${workersDev} https://pr43.preview.context.lc"`,
    `ALLOWED_ORIGINS = "https://context-router-pr43.fake-sub.workers.dev ${address}"`,
    `ALLOWED_ORIGINS = "${workersDev} ${address} https://context.lc"`,
    `ALLOWED_ORIGINS = "${workersDev} ${address} ${address}"`,
    `ALLOWED_ORIGINS = "${address} ${workersDev}"`,
    `ALLOWED_ORIGINS = "${address}"`,
    `${branchLine}\nOTHER = "${address}"`,
    `${finishedLine}\nOTHER = "${address}"`,
    `${finishedLine}\n${finishedLine}`,
  ]) assert.match(check(replaceOnce(text, finishedLine, line)).join("\n"), /production host/, line);
  const moved = replaceOnce(replaceOnce(text, finishedLine, branchLine), "\n[env.preview]\n", `\n[env.preview]\n${finishedLine}\n`);
  assert.match(check(moved).join("\n"), /production host/, "the same line in another preview table");
  assert.match(check(`${text}\n[[env.preview.services]]\nbinding = "X"\nservice = "context-mcp"\n`).join("\n"), /service binding/);
  assert.notDeepEqual(renderedProblems(text, "toml", { pr: 43, finished: true }), [], "another preview's file");
});

test("every later deploy step takes the finished file and keeps the line", () => {
  const text = finished();
  const steps = {
    pool: poolConfig(text, pr, "fake-sub"),
    local: provisionLocal(text, pr),
    ownFour: sharedObjectsConfig(text, pr, "v1"),
    ownAll: sharedObjectsConfig(text, pr, "v2"),
    pooledOwnFour: sharedObjectsConfig(poolConfig(text, pr, "fake-sub"), pr, "v1"),
  };
  for (const [name, config] of Object.entries(steps)) {
    for (const [stage, out] of [["config", config], ["bootstrap", gatewayBootstrap(config, { pr })]]) {
      assert.equal(out.split("\n").filter((line) => line === finishedLine).length, 1, `${name} ${stage}`);
    }
  }
});

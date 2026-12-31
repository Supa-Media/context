import assert from "node:assert/strict";
import { test } from "node:test";
import { unreached } from "../unreached.js";

const FOUND = [
  { path: "projects/harbor/lifecycle.csv", step: "brief", stepName: "Write the brief", name: "Grace" },
  { path: "projects/newsletter/lifecycle.csv", step: "qa", stepName: "QA", name: "Lin" },
];

test("one sheet's steps, each by its id and the name it waits on", async () => {
  assert.deepEqual(await unreached({ path: FOUND[0].path }, async () => FOUND), { known: true, steps: [{ step: "brief", name: "Grace" }] });
});

test("a sheet the reader may not open answers as one with nothing waiting", async () => {
  const none = { known: true, steps: [] };
  assert.deepEqual(await unreached({ path: "projects/hidden/lifecycle.csv" }, async () => FOUND), none);
  assert.deepEqual(await unreached({ path: "projects/never-made/lifecycle.csv" }, async () => []), none);
});

test("a list that can't be read is not an empty one", async () => {
  assert.deepEqual(await unreached({ path: FOUND[0].path }, async () => null), { known: false, steps: [] });
});

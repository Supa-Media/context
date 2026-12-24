/**
 * The registry step of `.github/workflows/deploy-egress-service.yml`, run as the workflow runs it. The step's own shell
 * is extracted and run on a copy of the real Dockerfile with a stub `docker` on PATH.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const at = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const AMAZON = "FROM public.ecr.aws/docker/library/node:22-alpine";
const GOOGLE = "FROM mirror.gcr.io/library/node:22-alpine";

function stepScript() {
  const text = readFileSync(at(".github/workflows/deploy-egress-service.yml"), "utf8");
  const step = text.indexOf("- name: Choose a base image registry that answers");
  assert.notEqual(step, -1, "the registry step must exist");
  const lines = text.slice(text.indexOf("\n", text.indexOf("run: |", step)) + 1).split("\n");
  const indent = lines[0].length - lines[0].trimStart().length;
  const end = lines.findIndex((line) => line.trim() !== "" && line.length - line.trimStart().length < indent);
  return lines.slice(0, end).map((line) => line.slice(indent)).join("\n");
}

/** Runs the step where only the named registries answer; returns its exit code and the Dockerfile's FROM line. */
function choose(...answering) {
  const dir = mkdtempSync(join(tmpdir(), "egress-image-"));
  copyFileSync(at("infra/egress-service/Dockerfile"), join(dir, "Dockerfile"));
  const cases = answering.map((host) => `  ${host}/*) exit 0;;`);
  writeFileSync(join(dir, "docker"), ["#!/bin/sh", '[ "$1" = pull ] || exit 9', 'case "$2" in', ...cases, "esac", "exit 1", ""].join("\n"), { mode: 0o755 });
  const run = spawnSync("bash", ["-e", "-c", stepScript()], { cwd: dir, env: { ...process.env, PATH: `${dir}:${process.env.PATH}` }, encoding: "utf8" });
  return { code: run.status, from: readFileSync(join(dir, "Dockerfile"), "utf8").split("\n").find((line) => line.startsWith("FROM ")) };
}

test("Amazon's registry is used when it answers", () => {
  assert.deepEqual(choose("public.ecr.aws", "mirror.gcr.io"), { code: 0, from: AMAZON });
});

test("a refusal from Amazon's registry builds from Google's mirror", () => {
  assert.deepEqual(choose("mirror.gcr.io"), { code: 0, from: GOOGLE });
});

test("the step fails when neither registry answers", () => {
  const { code, from } = choose();
  assert.notEqual(code, 0);
  assert.equal(from, AMAZON);
});

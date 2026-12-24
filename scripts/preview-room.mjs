#!/usr/bin/env node
/**
 * Whether a preview deploy must wait for its turn to add Durable Object namespaces.
 *
 *   node scripts/preview-room.mjs sharing              prints `shared=true|false`
 *   node scripts/preview-room.mjs place < pull.json    prints `place=true|false`
 *
 * Why (2026-12-24): packages/sandbox/src/namespaces.mjs counts the free namespaces before a preview deploys, but a
 * count holds nothing. Two new previews each read the same 41 free within a minute, both deployed, and the account
 * reached 503 of its 500, with the 20 kept for production and staging gone. So a run that will add namespaces takes
 * the one place first: the `preview-namespace-place` concurrency group on deploy-preview.yml's deploy job. GitHub
 * holds it while that job runs and gives it back however the job ends, so nothing here has to be released.
 *
 * `place` asks what the deploy itself will ask (`readRoute`, `headroomFor`). Any question it cannot answer is
 * `place=true`: a run that waits for nothing is slow, one that skips its turn is this bug again. If the answer
 * changes before the deploy, `namespaces.mjs check` refuses a run that would add namespaces without the place.
 *
 * Environment: CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, PR; for `place` also HEAD_SHA, GITHUB_REPOSITORY and
 * RECREATE_PREVIEW. Tests: `node --test scripts/preview-room.test.mjs`.
 */
import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { cloudflareApi } from "../packages/sandbox/src/cleanup.mjs";
import { headroomFor, listNamespaces, summarize } from "../packages/sandbox/src/namespaces.mjs";
import { HOST, deployedObjects, readRoute, settings } from "./preview-do-route.mjs";
import { wantsTex } from "./tex-preview-ref.mjs";

/** Whether this preview's gateway keeps objects in the shared host. */
export function usesHost(existing) {
  return Boolean(existing?.bindings.some((b) => b.name === "PREVIEW_POOL" && b.type === "service" && b.service === HOST));
}

/** `{ place, why }`: whether this deploy adds namespaces. Every failure to find out answers true. */
export async function needsPlace({ pull, head, repository, pr, recreate = false, env = {}, read = settings, namespaces, classify }) {
  if (recreate) return { place: true, why: "it is made again from scratch" };
  try {
    if (String(pull?.number) !== String(pr)) throw new Error("GitHub did not return the pull request");
    const { existing, route } = await readRoute({ pull, head, repository, pr, env, read, classify });
    if (existing === null) return { place: true, why: "it is a new preview" };
    if (route.mode === "skip") throw new Error("the pull request moved on");
    const { adds, needed } = headroomFor(summarize(await namespaces()), pr, { shared: route.mode === "shared", tex: wantsTex(pull.body), objects: deployedObjects(existing) });
    return adds
      ? { place: true, why: `it may add ${needed} namespaces` }
      : { place: false, why: "it already has its namespaces" };
  } catch (error) {
    return { place: true, why: `it could not be shown to add none (${error.message})` };
  }
}

async function main(command, env) {
  if (!/^[1-9][0-9]{0,6}$/.test(env.PR ?? "")) throw new Error("PR must be a pull request number");
  if (command === "sharing") {
    const existing = await settings(`context-mcp-pr${env.PR}`, env).catch(() => null);
    console.log(`shared=${usesHost(existing)}`);
    return;
  }
  if (command !== "place") throw new Error("usage: preview-room.mjs sharing | place < pull.json");
  const { place, why } = await needsPlace({
    pull: JSON.parse(readFileSync(0, "utf8")),
    head: env.HEAD_SHA,
    repository: env.GITHUB_REPOSITORY,
    pr: env.PR,
    recreate: env.RECREATE_PREVIEW === "true",
    env,
    namespaces: () => listNamespaces(cloudflareApi(env.CLOUDFLARE_API_TOKEN), env.CLOUDFLARE_ACCOUNT_ID),
  });
  const line = place
    ? `This preview takes its turn, because ${why}. One at a time adds Durable Objects, so the deploy job may wait for others first.`
    : `This preview does not wait for a turn: ${why}.`;
  console.error(line);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${line}\n`);
  console.log(`place=${place}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main(process.argv[2], process.env);

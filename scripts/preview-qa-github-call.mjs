#!/usr/bin/env node
/**
 * QA job script for SUPA-432 route 2 (brief sections 1b, 6 and 7). Run by the QA reviewer, never by the builder.
 *
 * It drives the preview-only `/__qa/githubCall` route through the labelled pull request's emulators Worker, which
 * holds the generated preview-only service binding to the runner. It uses dummy credentials and the synthetic
 * stand-in only; no live GitHub traffic and no model or GitHub sign-in.
 *
 *   node scripts/preview-qa-github-call.mjs check-a --url <emulators-origin> --secret <per-run-secret> [--reserve on|log]
 *   node scripts/preview-qa-github-call.mjs check-b --url <emulators-origin> --secret <per-run-secret> [--label P|N]
 *
 * --url may instead be built from --pr <N> --subdomain <workers.dev subdomain>; the subdomain is treated as an
 * account identifier and never printed. The secret is never printed either.
 */
const REPO = "acme/app";

function args(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i].startsWith("--")) {
      out[argv[i].slice(2)] = argv[i + 1];
      i += 1;
    } else {
      out._.push(argv[i]);
    }
  }
  return out;
}

function originOf(a) {
  if (a.url) return a.url.replace(/\/$/, "");
  if (!a.pr || !a.subdomain) throw new Error("pass --url or both --pr and --subdomain");
  return `https://context-emulators-pr${a.pr}.${a.subdomain}.workers.dev`;
}

async function callGithub(base, secret, { path, method = "GET", headers = {}, runKey = "qa-run", reserveMode, cacheEnabled }) {
  const response = await fetch(`${base}/__qa/githubCall`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-qa-secret": secret },
    body: JSON.stringify({
      url: `https://api.github.com${path}`,
      method,
      headers,
      runKey,
      ...(reserveMode ? { reserveMode } : {}),
      ...(typeof cacheEnabled === "boolean" ? { cacheEnabled } : {}),
    }),
  });
  const text = await response.text();
  let body = text;
  try { body = JSON.parse(text); } catch { /* not JSON */ }
  return {
    status: response.status,
    reserve: response.headers.get("x-qa-reserve"),
    cache: response.headers.get("x-qa-cache"),
    standin: response.headers.get("x-qa-standin"),
    body,
  };
}

async function checkA(base, secret, reserve = "on") {
  const runKey = `qa-a-${reserve}-${Date.now()}`;
  // First nonessential read establishes the rate counter at a low remaining value from the synthetic stand-in.
  const low = { "x-standin-remaining": "25", "x-standin-reset": String(Math.floor(Date.now() / 1000) + 3600) };
  const first = await callGithub(base, secret, { path: `/repos/${REPO}/issues/1`, headers: low, runKey, reserveMode: reserve, cacheEnabled: false });
  const second = await callGithub(base, secret, { path: `/repos/${REPO}/issues/1`, runKey, reserveMode: reserve, cacheEnabled: false });
  const essential = await callGithub(base, secret, { path: `/repos/${REPO}/branches/main`, runKey, reserveMode: reserve, cacheEnabled: false });
  const pass = reserve === "on"
    ? first.status === 200 && second.status === 429 && essential.status === 200
    : first.status === 200 && second.status === 200 && essential.status === 200;
  console.log(JSON.stringify({ check: "A", reserve, pass, first: first.status, nonessential: second.status, essential: essential.status, effectiveReserve: second.reserve }, null, 2));
  return pass;
}

/** Whether check B's four reads prove the cache behaviour: every read must reach the stand-in through the driver. */
export function checkBPass(label, { first, second, control1, control2 }) {
  const answered = [first, second, control1, control2].every((read) => read.status === 200 && read.standin === "present");
  if (!answered) return false;
  const sameLog = JSON.stringify(first.body) === JSON.stringify(second.body);
  const sameControl = JSON.stringify(control1.body) === JSON.stringify(control2.body);
  // P (fixed): logs bypass the cache -> two stand-in calls, different bodies; control cached -> one body.
  // N (negative control, old cacheTtl): logs cached -> same body; control also cached -> same body.
  return label === "N" ? sameLog && sameControl : !sameLog && sameControl;
}

async function checkB(base, secret, label = "P") {
  const runKey = `qa-b-${label}-${Date.now()}`;
  const logPath = `/repos/${REPO}/actions/runs/1/logs`;
  const first = await callGithub(base, secret, { path: logPath, runKey, reserveMode: "log", cacheEnabled: true });
  const second = await callGithub(base, secret, { path: logPath, runKey, reserveMode: "log", cacheEnabled: true });
  const control1 = await callGithub(base, secret, { path: `/repos/${REPO}`, runKey, reserveMode: "log", cacheEnabled: true });
  const control2 = await callGithub(base, secret, { path: `/repos/${REPO}`, runKey, reserveMode: "log", cacheEnabled: true });
  const sameLog = JSON.stringify(first.body) === JSON.stringify(second.body);
  const sameControl = JSON.stringify(control1.body) === JSON.stringify(control2.body);
  const pass = checkBPass(label, { first, second, control1, control2 });
  console.log(JSON.stringify({
    check: "B",
    label,
    pass,
    logs: { first: first.status, second: second.status, same: sameLog, calls: [first.body?.entry, second.body?.entry] },
    control: { first: control1.status, second: control2.status, same: sameControl, calls: [control1.body?.entry, control2.body?.entry] },
    reserve: first.reserve,
    cache: first.cache,
    standin: first.standin,
  }, null, 2));
  return pass;
}

async function main() {
  const a = args(process.argv.slice(2));
  const command = a._[0];
  const secret = a.secret ?? process.env.QA_DRIVER_SECRET;
  if (!secret) throw new Error("a per-run secret is required (--secret or QA_DRIVER_SECRET)");
  const base = originOf(a);
  let pass;
  if (command === "check-a") pass = await checkA(base, secret, a.reserve ?? "on");
  else if (command === "check-b") pass = await checkB(base, secret, a.label ?? "P");
  else throw new Error("usage: preview-qa-github-call.mjs check-a|check-b --url <origin> --secret <secret>");
  process.exitCode = pass ? 0 : 1;
}

if (process.argv[1]?.endsWith("preview-qa-github-call.mjs")) {
  main().catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}

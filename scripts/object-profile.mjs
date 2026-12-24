#!/usr/bin/env node
/**
 * What the busiest workspace object spends its computing time on right now (SUPA-292), as Cloudflare's own profiler
 * samples it: one object answers one thing at a time, and its clock stands still while it computes, so no log of ours
 * can say which code held the others up (`scripts/object-load.mjs` counts calls and rows). It profiles the object that
 * answered most calls in the last ten minutes, for up to 50 seconds, while it goes on answering.
 *
 * It prints the names of functions and files of this public repository, and milliseconds: these logs are public too, so
 * the object is "the busiest one" and is never named, and any name of another shape is printed as `other`. Read-only.
 *
 *   CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... SAMPLE_SECONDS=30 node scripts/object-profile.mjs
 */
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";
import { busiestQuery } from "./object-load.mjs";
import { listNamespaces } from "./wait-durable-object-home.mjs";

/** The Workers that can own the workspace objects, the one they moved to first (`workspace-store-worker.mjs`). */
export const WORKERS = Object.freeze(["context-workspace-store", "context-mcp"]);
export const CLASS = "WorkspaceStore";
const TOP = 45;
const NAME = /^(\([a-z ]{1,40}\)|((get|set|async|static) )?[\w$.#<>-]{1,80})$/;
const OBJECT = /^[0-9a-f]{64}$/;

/** A protobuf message's fields as `[number, value]`: a number for a varint, bytes for anything with a length. */
function* fields(bytes) {
  let at = 0;
  const varint = () => {
    let value = 0n;
    for (let shift = 0n; ; shift += 7n) {
      if (at >= bytes.length) throw new Error("the profile is cut short");
      const byte = bytes[at++];
      value |= BigInt(byte & 0x7f) << shift;
      if (byte < 0x80) return Number(value);
    }
  };
  while (at < bytes.length) {
    const key = varint();
    const kind = key & 7;
    if (kind === 0) yield [key >>> 3, varint()];
    else if (kind === 2) {
      const length = varint();
      if (at + length > bytes.length) throw new Error("the profile is cut short");
      yield [key >>> 3, bytes.subarray(at, (at += length))];
    } else if (kind === 1 || kind === 5) at += kind === 1 ? 8 : 4;
    else throw new Error("not a profile");
  }
}
/** A repeated number, packed or one at a time. */
function numbers(value) {
  if (typeof value === "number") return [value];
  const out = [];
  let number = 0n;
  let shift = 0n;
  for (const byte of value) {
    number |= BigInt(byte & 0x7f) << shift;
    shift += 7n;
    if (byte < 0x80) {
      out.push(Number(number));
      number = 0n;
      shift = 0n;
    }
  }
  return out;
}

/** A pprof profile as `{ total, functions: [{ name, file, self, total }] }`, in the profile's own unit made ms. */
export function readProfile(bytes) {
  const strings = [];
  const types = [];
  const samples = [];
  const places = new Map();
  const functions = new Map();
  for (const [field, value] of fields(bytes)) {
    if (field === 6) strings.push(new TextDecoder().decode(value));
    else if (field === 1) types.push(Object.fromEntries(fields(value)));
    else if (field === 2) {
      const sample = { places: [], values: [] };
      for (const [part, held] of fields(value)) if (part === 1 || part === 2) sample[part === 1 ? "places" : "values"].push(...numbers(held));
      samples.push(sample);
    } else if (field === 4) {
      let id = 0;
      const lines = [];
      for (const [part, held] of fields(value)) {
        if (part === 1) id = held;
        else if (part === 4) lines.push(Object.fromEntries(fields(held))[1]);
      }
      places.set(id, lines);
    } else if (field === 5) {
      const { 1: id, 2: name, 4: file } = Object.fromEntries(fields(value));
      functions.set(id, { name: name ?? 0, file: file ?? 0 });
    }
  }
  const units = types.map((type) => strings[type[2] ?? 0]);
  const per = { nanoseconds: 1e-6, microseconds: 1e-3, milliseconds: 1 };
  const which = units.findIndex((unit) => per[unit] !== undefined);
  if (which === -1) throw new Error("the profile carries no time");
  const said = (id) => {
    const { name = 0, file = 0 } = functions.get(id) ?? {};
    return `${strings[name] || "(anonymous)"}\n${(strings[file] ?? "").split(/[\\/]/).pop().split("?")[0]}`;
  };
  const spent = new Map();
  let total = 0;
  for (const sample of samples) {
    const ms = (sample.values[which] ?? 0) * per[units[which]];
    // Leaf first; a function that calls itself counts once.
    const stack = sample.places.flatMap((id) => places.get(id) ?? []).map(said);
    total += ms;
    const add = (key, part) => {
      const row = spent.get(key) ?? { self: 0, total: 0 };
      row[part] += ms;
      spent.set(key, row);
    };
    if (stack.length > 0) add(stack[0], "self");
    for (const key of new Set(stack)) add(key, "total");
  }
  return { total, functions: [...spent].map(([key, row]) => ({ name: key.split("\n")[0], file: key.split("\n")[1], ...row })) };
}

const safe = (word) => (NAME.test(word) ? word : "other");
export function report({ total, functions }, seconds) {
  const rows = (by) => [...functions].sort((a, b) => b[by] - a[by]).slice(0, TOP).map((each) => `| ${safe(each.name)} | ${each.file === "" ? "" : safe(each.file)} | ${Math.round(each.self)} | ${Math.round(each.total)} |`);
  const head = ["| function | file | own ms | with what it calls, ms |", "| --- | --- | ---: | ---: |"];
  return [`### What the busiest workspace object computed in ${seconds} seconds`, "", `${Math.round(total)} ms sampled.`, "", "By what each took itself:", "", ...head, ...rows("self"), "", "By what each took with what it calls:", "", ...head, ...rows("total")].join("\n");
}

export function secondsOf(value) {
  const seconds = Number(value);
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > 50) throw new Error("SAMPLE_SECONDS must be 1 to 50");
  return seconds;
}

/** The object to profile and its namespace, found and used but never printed. */
export async function capture({ accountId, token, seconds, now = Date.now(), fetchImpl = fetch }) {
  const base = `https://api.cloudflare.com/client/v4/accounts/${accountId}`;
  const headers = { authorization: `Bearer ${token}` };
  // What Cloudflare answers may name the object: only the step and the status are said.
  const ask = async (step, path, init = {}) => {
    const answer = await fetchImpl(`${base}${path}`, { ...init, headers: { ...headers, ...init.headers } });
    if (!answer.ok) throw new Error(`${step} was refused (${answer.status})`);
    return answer;
  };
  const busiest = await (await ask("the analytics query", "/analytics_engine/sql", { method: "POST", body: busiestQuery({ from: now - 10 * 60_000, to: now }) })).json();
  const object = busiest.data?.[0]?.object;
  if (!OBJECT.test(object ?? "")) throw new Error("no object calls were recorded in the last ten minutes");
  const held = (await listNamespaces({ token, account: accountId, fetchImpl })).filter((each) => each.class === CLASS);
  const namespace = WORKERS.map((worker) => held.find((each) => each.script === worker)).find((each) => each !== undefined);
  if (namespace === undefined) throw new Error("the workspace objects' namespace was not found");
  const profile = await ask("the profile", `/workers/workers/${namespace.script}/versions/latest-deployed/profile`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ duration_ms: seconds * 1000, profile_type: "cpu", namespace_id: namespace.id, actor_id: object }),
  });
  const bytes = new Uint8Array(await profile.arrayBuffer());
  return bytes[0] === 0x1f && bytes[1] === 0x8b ? new Uint8Array(gunzipSync(bytes)) : bytes;
}

async function main(env) {
  const seconds = secondsOf(env.SAMPLE_SECONDS || 30);
  const out = `${report(readProfile(await capture({ accountId: env.CLOUDFLARE_ACCOUNT_ID, token: env.CLOUDFLARE_API_TOKEN, seconds })), seconds)}\n`;
  console.log(out);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, out);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.env).catch((error) => {
    console.error(`object-profile: ${error.message}`);
    process.exitCode = 1;
  });
}

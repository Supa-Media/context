#!/usr/bin/env node
/**
 * Reads `npx convex logs` output on stdin and prints only the Google connect events
 * (`google.connect_refused`, `google.agent_connect_refused`, `google.reconnect_narrower_kept`, ...), each as its
 * log time, event and reason words. Ids, addresses, scopes and anything else on the line are dropped, because the
 * workflow that runs this (`staging-google-events.yml`) prints to a public log.
 *
 *   npx convex logs --history 500 | node scripts/google-connect-events.mjs
 */
import { createInterface } from "node:readline";

const WORD = /^[a-z0-9_.]{1,60}$/;
const KEPT = ["event", "reason", "errorCode", "outcome"];

export function eventLine(line) {
  const at = line.indexOf('{"event":"google.');
  if (at === -1) return null;
  const end = line.indexOf("}", at);
  if (end === -1) return null;
  let parsed;
  try {
    parsed = JSON.parse(line.slice(at, end + 1));
  } catch {
    return null;
  }
  const words = KEPT.filter((key) => typeof parsed[key] === "string" && WORD.test(parsed[key])).map((key) => `${key}=${parsed[key]}`);
  if (Array.isArray(parsed.products)) words.push(`products=${parsed.products.filter((p) => typeof p === "string" && WORD.test(p)).join(",")}`);
  const time = line.slice(0, at).match(/\d{1,2}\/\d{1,2}\/\d{4},? \d{1,2}:\d{2}:\d{2}(?:\s?[AP]M)?|\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/)?.[0] ?? "";
  return `${time} ${words.join(" ")}`.trim();
}

if (import.meta.url === `file://${process.argv[1]}`) {
  let count = 0;
  for await (const line of createInterface({ input: process.stdin })) {
    const out = eventLine(line);
    if (out !== null) {
      console.log(out);
      count += 1;
    }
  }
  console.log(`${count} Google connect event(s).`);
}

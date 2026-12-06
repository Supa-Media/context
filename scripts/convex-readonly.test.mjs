/**
 * The redactor behind the two dispatch-only Convex workflows (`.github/scripts/convex-readonly.mjs`).
 *
 * THIS REPOSITORY IS PUBLIC, AND SO IS EVERY WORKFLOW LOG, which the script's own header says. What it prints is a
 * line per log event and, for an error, a scrubbed first line — so the scrubber is the whole of the boundary between
 * production and the world, and these are the values this product is about: a note path, a phone number, an
 * identifier and a handle.
 *
 * Fake values only.
 *
 * Sabotage record (each applied, the named test seen failing, then reverted): the path rule dropped; the id rule's
 * value kept; the `event.message` fallback restored in `errorSnippet`.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { errorSnippet, formatLogLine, scrub } from "../.github/scripts/convex-readonly.mjs";

const KEY = "prod:example-deployment|0123456789abcdef";

test("the deploy key never survives, whole or in a line", () => {
  assert.equal(scrub(KEY, KEY), "***");
  assert.equal(scrub(`convex failed for ${KEY} at once`, KEY), "convex failed for *** at once");
});

test("a note path, a phone, an identifier and a handle do not reach a public log", () => {
  assert.doesNotMatch(scrub("no note at projects/acquisition/term-sheet.md", KEY), /term-sheet/);
  assert.doesNotMatch(scrub("@ada may not open 2-areas/people/kim.md", KEY), /kim\.md/);
  assert.doesNotMatch(scrub("@ada may not open 2-areas/people/kim.md", KEY), /@ada/);
  assert.doesNotMatch(scrub("no link for +12025550123", KEY), /2025550123/);
  assert.doesNotMatch(scrub('tex_store_wipe_failed {"workspaceId":"kg27dhqs8m3v4example","scope":"all"}', KEY), /kg27dhqs8m3v4example/);
  assert.doesNotMatch(scrub("tex_person_merge_sweep_failed workspaceId=kg27dhqs8m3v4example", KEY), /kg27dhqs8m3v4example/);
});

test("what the workflows exist to show is left alone", () => {
  // The error codes these logs are read for, and ordinary prose with a slash in it.
  for (const kept of ["CLOUDFLARE_REFUSED", "PROVISION_FAILED", "managed_storage.provision_failed", "pass read/write and/or owner", "functions/texStoreWipe:wipe"]) {
    assert.equal(scrub(kept, KEY), kept, kept);
  }
});

test("an error line is printed as the function, the status and a scrubbed first line", () => {
  const line = formatLogLine(
    { timestamp: "2026-12-06T07:00:00.000Z", kind: "Completion", function: { identifier: "functions/notes:save", type: "mutation" }, outcome: { status: "error", errorMessage: "no note at projects/acquisition/term-sheet.md\nat handler" }, executionTimeMs: 42 },
    KEY,
  );
  assert.match(line, /functions\/notes:save/, line);
  assert.match(line, /error/, line);
  assert.doesNotMatch(line, /term-sheet/, line);
  assert.doesNotMatch(line, /at handler/, "only the first line");
});

/*
  A `console.error` from one of our own Convex functions arrives as a log event whose own `message` is the structured
  line we wrote — `{"event":"…","workspaceId":"…"}`. `statusOf` reads such an event's `level`, so it was printed as an
  error, and `errorSnippet`'s last fallback was that `message`: our own log lines, identifiers and all, in a public
  log. The snippet is for a *function's* error, which the other fields carry; the console line is not its own error.
*/
test("a log event's own message is not published, however its level reads", () => {
  const consoleLine = { timestamp: "2026-12-06T07:00:00.000Z", kind: "Log", level: "error", udfPath: "functions/texStoreWipe:wipe", message: '{"event":"tex_store_wipe_failed","workspaceId":"kg27dhqs8m3v4example","scope":"all"}' };
  assert.equal(errorSnippet(consoleLine, KEY), "", "nothing of a console line is taken as an error's own message");
  const printed = formatLogLine(consoleLine, KEY);
  assert.match(printed, /functions\/texStoreWipe:wipe/, "the function is still named");
  assert.doesNotMatch(printed, /kg27dhqs8m3v4example/, printed);
  assert.doesNotMatch(printed, /tex_store_wipe_failed/, printed);
});

// The meetings suite. `node test/test.mjs` — no framework, no dependencies,
// nothing to install. Same house style as the gateway's suite: one `check`
// counter, one `runXChecks(check)` per module in a sibling `*.test.mjs`.
//
// A meeting recorder is a piece of software people point at their own
// conversations, and the note it produces lands in a bucket they own and sync
// to their vault. So the checks that matter here are not "does it render" —
// they are the ones a wrong answer would quietly cost somebody:
//
//   replay        an offline phone re-sends its whole log; twice must equal once
//   tenancy       no `tenants/<id>/` may ever appear in a customer's bucket
//   their notes   `## My notes` is theirs, verbatim, whatever they typed in it
//   flicker       one bad poll must not start or stop a recording
//
// Each sibling file carries its own sabotage record: what was deliberately
// broken and how many checks noticed. A guard nobody has checked is not a
// guard.

import { runChunkChecks } from "./chunks.test.mjs";
import { runContinuationChecks } from "./continuation.test.mjs";
import { runDetectChecks } from "./detect.test.mjs";
import { runEnhanceChecks } from "./enhance.test.mjs";
import { runMissingPartChecks } from "./missingPart.test.mjs";
import { runNoteChecks } from "./note.test.mjs";
import { runPathChecks } from "./paths.test.mjs";
import { runProjectChecks } from "./project.test.mjs";
import { runRecorderChecks } from "./recorder.test.mjs";
import { runRecoveryChecks } from "./recovery.test.mjs";
import { runScheduledChecks } from "./scheduled.test.mjs";
import { run as runFilterChecks } from "./filter.test.mjs";
import { run as runManifestChecks } from "./manifest.test.mjs";
import { runSessionChecks } from "./session.test.mjs";
import { runSummaryChecks } from "./summary.test.mjs";
import { runTranscriptChecks } from "./transcript.test.mjs";

import * as index from "../src/index.js";
import * as recordingSDK from "../../recordings/index.js";
import { readFileSync } from "node:fs";

import {
  CLIENT_EVENT_TYPES,
  DEVICE_PLATFORMS,
  ERRORS,
  GATEWAY_EVENT_TYPES,
  MEETING_SOURCE_KINDS,
  MEETING_TRANSITIONS,
  PROTOCOL_VERSION,
  ROUTES,
  TRANSCRIPT_CHANNELS,
  isMeetingId,
} from "../src/protocol.js";

let failures = 0;
function check(label, cond) {
  if (!cond) failures++;
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
}

// -- the contract
//
// protocol.js is the single source of truth and this package does not edit it.
// These checks assert that the implementation still agrees with it, so a change
// to the contract fails here rather than three surfaces later.
check("the protocol version is a number", typeof PROTOCOL_VERSION === "number");
check("every state in the transition table can be reached or is terminal", (() => {
  const states = Object.keys(MEETING_TRANSITIONS);
  const reachable = new Set(["idle"]);
  for (const from of states) for (const to of MEETING_TRANSITIONS[from]) reachable.add(to);
  return states.every((state) => reachable.has(state));
})());
check("every transition target is itself a known state", Object.values(MEETING_TRANSITIONS).every((targets) => targets.every((target) => target in MEETING_TRANSITIONS)));
check("complete is terminal", MEETING_TRANSITIONS.complete.length === 0);
check(
  "a failed recording can be restarted, or written out with what it captured",
  MEETING_TRANSITIONS.failed.join(",") === "recording,finalizing"
);
check(
  "a meeting nobody recorded can still be finalized, so typed notes are never stranded",
  MEETING_TRANSITIONS.idle.includes("finalizing")
);
check(
  "and a finalize the gateway has not answered can be taken back to recording",
  MEETING_TRANSITIONS.finalizing.includes("recording")
);
check("every wire error is a distinct string", new Set(Object.values(ERRORS)).size === Object.keys(ERRORS).length);
check(
  "`written` is the gateway's own event and is not one a client may send",
  !CLIENT_EVENT_TYPES.includes("written") && GATEWAY_EVENT_TYPES.includes("written")
);
check(
  "`empty` is the gateway's own event too — a client's claim would not be checked",
  !CLIENT_EVENT_TYPES.includes("empty") && GATEWAY_EVENT_TYPES.includes("empty")
);
check(
  "...and the two lists together are the whole union, so nothing is unclassified",
  [...CLIENT_EVENT_TYPES, ...GATEWAY_EVENT_TYPES].sort().join(",") ===
    [
      "attendee",
      "empty",
      "end",
      "enhanced",
      "fail",
      "flag",
      "notes",
      "pause",
      "project",
      "resume",
      "segment",
      "segments",
      "source",
      "start",
      "title",
      "written",
    ].join(",")
);
check("the collection route is a path", ROUTES.sessions.startsWith("/meetings/"));
check("reading one session puts the id in the path", ROUTES.session("mtg_x") === `${ROUTES.sessions}/mtg_x`);
check(
  "...so the collection and one session are not the same route",
  ROUTES.session("mtg_x") !== ROUTES.sessions
);
check("the per-session routes are built from the id", ROUTES.segments("mtg_x").endsWith("/mtg_x/segments"));

/*
  AN ID IN A URL IS A ROUTE, NOT A NAME.

  These builders are string interpolation, and their output is concatenated onto
  a base URL and fetched with a bearer credential by `apps/desktop`. `fetch`
  normalises what it is given, so an id carrying `..` or `#` moves the request:
  MEASURED with `new URL`, `a/../../../inbox#` under `.../finalize` resolves to
  `POST /inbox`, and `a#frag` truncates the path so `/finalize` is dropped
  entirely.

  Callers validate — the gateway runs `isMeetingId` at `matchMeetingRoute`, and
  `apps/desktop`'s bridge does the same on the id a page mints. This is the
  other half: **encode here, so a traversal cannot be spelled even by a caller
  that forgets to ask.** A validator protects one caller; an encoder protects
  the shape.
*/
for (const [name, build] of [
  ["session", ROUTES.session],
  ["segments", ROUTES.segments],
  ["notes", ROUTES.notes],
  ["finalize", ROUTES.finalize],
  ["transcribe", ROUTES.transcribe],
]) {
  /*
    `..` AND `.` ARE THE CASES `encodeURIComponent` DOES NOT COVER, and the
    first version of this loop probed only `a/../../../inbox#` — which is the
    case that passes. MEASURED against encoding alone:

        ROUTES.finalize("..")  ->  /meetings/sessions/../finalize  =>  /meetings/finalize
        ROUTES.session("..")   ->  /meetings/sessions/..           =>  /meetings/
        ROUTES.finalize(".")   ->  /meetings/sessions/./finalize   =>  /meetings/sessions/finalize

    One level, and unreachable while both callers validate — but the docblock
    said "a traversal cannot be spelled", and a dot segment is a traversal that
    could be spelled. A guard whose name is stronger than the guard is the
    thing this repository keeps paying for, so the name is kept and the guard
    is made to match.
  */
  /*
    `"."` is in this list and proves nothing here — `finalize(".")` was already
    `/meetings/sessions/finalize`, which satisfies `startsWith`. It is pinned
    properly by the block below, which asserts what a dot segment actually
    produces. Kept in the list so the two forms are read together, and named as
    inert so nobody counts it as coverage.
  */
  for (const id of ["a/../../../inbox#", "..", ".", "a/b", "%2e%2e", "....//"]) {
    const moved = new URL(build(id), "https://gateway.invalid").pathname;
    check(
      `ROUTES.${name} cannot be walked out of /meetings/sessions with ${JSON.stringify(id)}`,
      moved.startsWith("/meetings/sessions/"),
    );
  }
}
/*
  A DOT SEGMENT ADDRESSES NO SESSION, which is the other half of staying under
  the prefix: `/meetings/sessions/` and `/meetings/sessions//finalize` are both
  inside it and neither names an id, so `matchMeetingRoute` answers 404 the same
  way it does for any other malformed id.

  It cannot be fixed by encoding, and that is why `segment` refuses instead:
  WHATWG URL decodes `%2E` BEFORE removing dot segments, so emitting `%2E%2E`
  would collapse exactly as `..` does. Measured — `new URL` turns
  `/meetings/sessions/%2E%2E/finalize` into `/meetings/finalize`.
*/
for (const id of ["..", "."]) {
  check(
    `a ${JSON.stringify(id)} id addresses no session rather than a shorter path`,
    ROUTES.finalize(id) === "/meetings/sessions//finalize" &&
      ROUTES.session(id) === "/meetings/sessions/",
  );
}
check(
  "...and encoding a dot segment would NOT have been enough, which is why it is refused",
  new URL("/meetings/sessions/%2E%2E/finalize", "https://gateway.invalid").pathname ===
    "/meetings/finalize",
);

check(
  "...and a well-formed id still round-trips unchanged, so the encoding costs nothing",
  ROUTES.finalize("mtg_abcdefghjkmnpqrstvwx") === "/meetings/sessions/mtg_abcdefghjkmnpqrstvwx/finalize",
);
check(
  "...and hang off the one-session route rather than restating it",
  ["segments", "notes", "finalize", "transcribe"].every((name) =>
    ROUTES[name]("mtg_x").startsWith(`${ROUTES.session("mtg_x")}/`)
  )
);
check(
  "transcribing is a route of its own, not something finalize also does",
  ROUTES.transcribe("mtg_x") !== ROUTES.finalize("mtg_x") &&
    ROUTES.transcribe("mtg_x").endsWith("/transcribe")
);
check(
  "...and it is scoped to one session, so a chunk is always charged to a meeting",
  ROUTES.transcribe("mtg_x").includes("mtg_x")
);
/*
  The runtime lists and the JSDoc unions are two statements of one fact, and the
  whole reason the lists exist is that three consumers were each keeping a third
  copy. So this reads the union out of protocol.js's own source and compares it
  to what the module exports: a union member added without touching the array —
  or the other way round — fails here rather than as a segment quietly relabelled
  `mixed` on somebody's phone.
*/
const PROTOCOL_SOURCE = readFileSync(new URL("../src/protocol.js", import.meta.url), "utf8");

/** The `"a"|"b"|"c"` union declared for `@property ... <name>`, as an array. */
function unionFor(property) {
  const declaration = new RegExp(`@property \\{([^}]*)\\} ${property}\\b`).exec(PROTOCOL_SOURCE);
  if (declaration === null) return [];
  return [...declaration[1].matchAll(/"([^"]+)"/g)].map((match) => match[1]);
}

for (const [property, exported] of [
  ["kind", MEETING_SOURCE_KINDS],
  ["channel", TRANSCRIPT_CHANNELS],
  ["platform", DEVICE_PLATFORMS],
]) {
  const declared = unionFor(property);
  check(`the ${property} union is not empty, so this check is checking something`, declared.length > 0);
  check(
    `...and the exported list is exactly the ${property} union, in order`,
    declared.join(",") === [...exported].join(",")
  );
  check(`...frozen, so a consumer cannot edit the contract's list`, Object.isFrozen(exported));
}

check("isMeetingId refuses the ambiguous letters", !isMeetingId(`mtg_${"i".repeat(20)}`) && !isMeetingId(`mtg_${"l".repeat(20)}`));
check("...and anything of the wrong length", !isMeetingId(`mtg_${"a".repeat(19)}`) && !isMeetingId(`mtg_${"a".repeat(21)}`));

for (const name of ["nextRecorderState", "isRecorderCapturing", "RECORDER_TRANSITIONS", "chunkIdFor", "segmentIdFor"]) {
  check(`recording SDK exports ${name}`, recordingSDK[name] !== undefined);
  check(`recording callers use the SDK for ${name}`, !(name in index));
}

// -- the public surface
//
// One import for the Worker, for Metro and for Electron; anything missing here
// is a consumer that has to reach into a file path instead.
for (const name of [
  "createSession",
  "applyEvent",
  "applyLog",
  "newMeetingId",
  "mergeSegments",
  "groupIntoTurns",
  "slugifyTitle",
  "meetingNotePath",
  "renderMeetingNote",
  "parseMeetingNote",
  "splitTranscript",
  "detect",
  "nextDetectorState",
  "buildEnhancementRequest",
  "applyEnhancement",
  "PROTOCOL_VERSION",
  "MEETING_TRANSITIONS",
  "ROUTES",
  "hasNothingCaptured",
  "checkFinalizeTimeout",
  "FINALIZE_TIMEOUT_MS",
]) {
  check(`index re-exports ${name}`, index[name] !== undefined);
}
check(
  "index does not export a transcript path helper — one meeting is one file",
  !Object.keys(index).some((name) => /transcriptPath|transcriptFile|sidecar/i.test(name))
);

// -- the modules, in dependency order
runTranscriptChecks(check);
runSessionChecks(check);
runSummaryChecks(check);
runPathChecks(check);
runNoteChecks(check);
runContinuationChecks(check);
runMissingPartChecks(check);
runDetectChecks(check);
runProjectChecks(check);
runRecorderChecks(check);
runEnhanceChecks(check);
runChunkChecks(check);
runRecoveryChecks(check);
runScheduledChecks(check);
runFilterChecks(check);
runManifestChecks(check);

console.log(failures ? `\n${failures} FAILURES` : "\nALL PASS");
process.exit(failures ? 1 : 0);

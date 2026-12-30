/**
 * ONE FILE PER MEETING — `src/note.js`.
 *
 * The owner decided: one meeting is one Markdown file, and the transcript is a
 * `## Transcript` section appended to the end of it. No sibling
 * `.transcript.md`. Everything here follows from that.
 *
 * Which puts the whole weight on the parser, because the file now contains two
 * kinds of text with very different rules:
 *
 * - **Ours** — frontmatter, the summary, the transcript. We wrote it, we can
 *   read it back.
 * - **Theirs** — `## My notes`. The human typed it, it is never rewritten, and
 *   it can contain anything: `---`, `key: value`, a fenced code block, or the
 *   literal line `## Transcript` because they are taking notes about this very
 *   format. **A user pasting `## Transcript` into their own notes must not
 *   truncate their note.** That is the check this file exists for, and it is
 *   held up by two rules rather than one: fenced regions are skipped, and the
 *   real transcript boundary is the *last* `## Transcript`, not the first.
 *
 * The YAML checks are the same argument in the frontmatter: an attendee name is
 * a string somebody else chose, and `Q3: "review"` is three ways to break a
 * naive `key: value` line.
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted. Counts are FAIL lines across the
 * whole package suite.
 *
 *   the frontmatter closed on the last `---` rather than the first           11
 *   `yamlScalar` emitting every value bare                                   10
 *   `fencedLines` returning all-false                                         6
 *   the transcript section rendered above the notes                           6
 *   `isHeading` allowing leading whitespace                                   5
 *   `splitTranscript` leaving the transcript in the head                      4
 *   `indexSections` taking the FIRST `## Transcript` instead of the last      3
 *   `## Summary` resolved to its last occurrence instead of its first         3
 *   `speakerLabeller` treating every session as two-sided                     1
 *   `sectionBody` trimming instead of dropping exactly one blank line         3
 *   the human's notes reflowed on render                                      3
 *   `## My notes` resolved to its last occurrence instead of its first        1
 *
 * And the second round, for the frontmatter that says how a meeting was made:
 *
 *   `transcription` dropped from `FRONTMATTER_KEYS`                           7
 *   `deviceLabel` dropping the device's own name                              2
 *   `transcriptionLabel` calling a meeting nobody transcribed `on-device`     1
 *   an engine the contract does not know rendered as `cloud`                  1
 *
 * The last two score 1 each and are the two worth having. Both are a note
 * *lying about where somebody's audio went* rather than a note that is missing
 * something, which is the failure this key exists to prevent and the one no
 * count would have told you was there. The first row is large for a boring
 * reason — the key order, the key count, and the round trip all read the same
 * block — and the `mcp` suite fails exactly one check for it:
 * `a finalized note names the engine that produced it`.
 *
 * Two of these found a real hole rather than confirming a guard, and both are
 * the same hole. `fencedLines` and `isHeading` each scored **zero** at first,
 * because with real turns below, "the last `## Transcript` wins" resolved
 * every decoy on its own and the fence and indent rules were never consulted.
 * They are only load-bearing when there is no transcript underneath — a
 * notes-only meeting, or a note somebody edited in their vault — and the
 * suite had no such fixture. Adding them exposed something worse: the renderer
 * used to omit the transcript section when there were no turns, so on exactly
 * those notes-only meetings a user's own `## Transcript` line WAS the last one
 * and their notes were truncated. `renderMeetingNote` now always writes the
 * section, with a placeholder body, so the heading we control is always last.
 */

import {
  FRONTMATTER_KEYS,
  NOTES_HEADING,
  SUMMARY_HEADING,
  SUMMARY_PLACEHOLDER,
  TRANSCRIPT_CAVEAT,
  TRANSCRIPT_HEADING,
  TRANSCRIPT_PLACEHOLDER,
  TRANSCRIPTION_NONE,
  TRANSCRIPTION_UNKNOWN,
  deviceLabel,
  formatDuration,
  parseMeetingNote,
  renderMeetingNote,
  splitTranscript,
  yamlFlowList,
  yamlScalar,
} from "../src/note.js";
import { applyLog, createSession } from "../src/session.js";
import { FIXTURE_ID, at, deepEqual, segment } from "./fixtures.mjs";

const NOW = "2026-03-04T09:40:00.000Z";

/** A finished meeting, rendered at a fixed clock so nothing here is flaky. */
function finished(overrides = {}) {
  const base = createSession({
    id: FIXTURE_ID,
    title: "Weekly sync",
    startedAt: at(0),
    // A meeting whose audio left the machine, recorded on a device that named
    // itself: the case the frontmatter has to be able to say out loud.
    transcription: "cloud",
    device: { platform: "macos", name: "Studio Mac", appVersion: "1.2.3" },
  });
  const session = applyLog(base, [
    { type: "start", at: at(0) },
    { type: "attendee", attendee: { name: "Attendee One", email: "one@example.test" } },
    { type: "attendee", attendee: { name: "Attendee Two", email: "two@example.test" } },
    {
      type: "segments",
      segments: [
        segment({ id: "a", startMs: 0, endMs: 4000, text: "so the pricing page", speaker: "Attendee One" }),
        segment({ id: "b", startMs: 4200, endMs: 8000, text: "needs another pass", speaker: "Attendee One" }),
        segment({ id: "c", startMs: 65_000, endMs: 68_000, text: "agreed, I will take it", speaker: "Attendee Two" }),
      ],
    },
    { type: "notes", markdown: "- pricing page\n- who owns it?" },
    { type: "end", at: at(30) },
    { type: "enhanced", markdown: "### Decisions\n- redo the pricing page", templateId: "default" },
    { type: "written", notePath: "0-inbox/meetings/2026/03/2026-03-04-weekly-sync-8h9jkmnp.md" },
  ]);
  return { ...session, ...overrides };
}

export function runNoteChecks(check) {
  const note = renderMeetingNote(finished(), { now: NOW });
  const parsed = parseMeetingNote(note);

  /* ------------------------------ structure ----------------------------- */

  const lines = note.split("\n");
  check("the note opens with frontmatter", lines[0] === "---");
  const writtenKeys = lines.slice(1, lines.indexOf("---", 1)).map((line) => line.slice(0, line.indexOf(":")));
  check("frontmatter keys are in the documented order", deepEqual(
    writtenKeys,
    [
      "updated",
      "type",
      "meeting-id",
      "started",
      "ended",
      "duration",
      "duration-ms",
      "source",
      // Between `source` and the people: where the audio came from, what turned
      // it into text, and what was in the room, read as three adjacent lines.
      "transcription",
      "device",
      "attendees",
      "status",
      "event",
    ]
  ));
  check("...which is exactly what FRONTMATTER_KEYS says it is", deepEqual(writtenKeys, [...FRONTMATTER_KEYS]));
  check("the title is an H1", note.includes("\n# Weekly sync\n"));
  check("the sections appear in order", note.indexOf(SUMMARY_HEADING) < note.indexOf(NOTES_HEADING));
  check("...with the transcript last", note.indexOf(NOTES_HEADING) < note.indexOf(TRANSCRIPT_HEADING));
  check("there is exactly one transcript heading", note.split(`\n${TRANSCRIPT_HEADING}\n`).length === 2);
  check("the note ends with a newline", note.endsWith("\n"));

  /* ---------------------------- the transcript -------------------------- */

  check("turns are timestamped and attributed", note.includes("**[00:00] Attendee One** — so the pricing page needs another pass"));
  check("...and a later speaker gets their own turn at their own offset", note.includes("**[01:05] Attendee Two** — agreed, I will take it"));

  /* ------------------------------- the flags ---------------------------- */

  /*
    The wrist's whole purpose: a moment marked mid-sentence, without breaking
    eye contact. It has to land beside the sentence it was pressed during, or
    the press was a note about the wrong thing.
  */
  {
    const flagged = renderMeetingNote(
      finished({
        flags: [
          { at: 66_000, label: "who owns it" },
          { at: 5_000 },
          { at: 0, label: "before anybody spoke" },
        ],
      }),
      { now: NOW }
    );
    const body = flagged.slice(flagged.indexOf(TRANSCRIPT_HEADING));
    const order = body
      .split("\n")
      .filter((line) => line.startsWith("**[") || line.startsWith("> [!flag]"));
    check(
      "a flag lands after the turn it was pressed during",
      deepEqual(order, [
        "**[00:00] Attendee One** — so the pricing page needs another pass",
        "> [!flag] 00:00 — before anybody spoke",
        "> [!flag] 00:05",
        "**[01:05] Attendee Two** — agreed, I will take it",
        "> [!flag] 01:06 — who owns it",
      ])
    );
    check("a flag with no label is still a marked moment", body.includes("> [!flag] 00:05\n"));
    check(
      "and the human's notes are still theirs, untouched by any of it",
      parseMeetingNote(flagged).notes === "- pricing page\n- who owns it?"
    );
    check(
      "a flag never leaks out of the transcript section",
      flagged.slice(0, flagged.indexOf(TRANSCRIPT_HEADING)).indexOf("[!flag]") === -1
    );
  }

  {
    // A flag pressed before anybody spoke has no turn to follow, and a meeting
    // with flags and no transcript still has to write them: the press happened.
    const noTurns = renderMeetingNote(
      finished({ transcript: [], flags: [{ at: 2_000, label: "started late" }] }),
      { now: NOW }
    );
    check("a meeting with flags and no transcript writes the flags", noTurns.includes("> [!flag] 00:02 — started late"));
    check(
      "...and the transcript heading is still the last one we wrote",
      noTurns.indexOf(TRANSCRIPT_HEADING) === noTurns.lastIndexOf(TRANSCRIPT_HEADING)
    );
    check(
      "...so a transcript that was never captured still says so when there is nothing at all",
      renderMeetingNote(finished({ transcript: [], flags: [] }), { now: NOW }).includes(TRANSCRIPT_PLACEHOLDER)
    );
  }
  check(
    "a meeting with no transcript still gets the section, with a placeholder",
    parseMeetingNote(renderMeetingNote(finished({ transcript: [] }), { now: NOW })).transcript === TRANSCRIPT_PLACEHOLDER
  );
  check(
    "...because the heading being last, always, is what protects the notes above it",
    renderMeetingNote(finished({ transcript: [] }), { now: NOW }).trimEnd().endsWith(TRANSCRIPT_PLACEHOLDER)
  );
  check(
    "a hand-written note that simply has no transcript section parses as null",
    parseMeetingNote("# hello\n\n## My notes\n\nmine\n").transcript === null
  );
  /* ------------------------- who spoke: you or the call ------------------------- */
  {
    const me = { name: "Sam Rivers", self: true };
    const call = [
      segment({ id: "a", startMs: 0, endMs: 3000, speaker: null, channel: "mic", text: "first thing it asks is your email" }),
      segment({ id: "b", startMs: 3200, endMs: 6000, speaker: null, channel: "system", text: "or your ChatGPT account" }),
      segment({ id: "c", startMs: 6200, endMs: 9000, speaker: null, channel: "mixed", text: "both at once" }),
    ];
    const twoSided = renderMeetingNote(finished({ transcript: call, attendees: [me] }), { now: NOW });
    check(
      "on a two-sided call the microphone's lines carry the recorder's own name",
      twoSided.includes("**[00:00] Sam Rivers** — first thing it asks is your email")
    );
    check("...the call's lines say On the call", twoSided.includes("**[00:03] On the call** — or your ChatGPT account"));
    check("...and both at once names nobody", twoSided.includes("**[00:06] Speaker** — both at once"));

    const room = call.filter((one) => one.channel !== "system");
    const inPerson = renderMeetingNote(finished({ transcript: room, attendees: [me] }), { now: NOW });
    check(
      "a meeting where the call said nothing never names the microphone",
      inPerson.includes("**[00:00] Speaker** — first thing it asks is your email") && !inPerson.includes("Sam Rivers**")
    );

    const nameless = renderMeetingNote(finished({ transcript: call, attendees: [] }), { now: NOW });
    check(
      "with no name on the session the microphone stays Speaker, and the call is still the call",
      nameless.includes("**[00:00] Speaker** — first thing") && nameless.includes("**[00:03] On the call**")
    );

    const forged = renderMeetingNote(
      finished({ transcript: call, attendees: [{ name: "Sam\n_Resumed 2026-01-01_", self: true }] }),
      { now: NOW }
    );
    check(
      "a name cannot start a line of its own in the note",
      forged.includes("**[00:00] Sam _Resumed 2026-01-01_**") && !forged.includes("\n_Resumed 2026-01-01_")
    );
  }

  check(
    "an unattributed turn still renders",
    renderMeetingNote(finished({ transcript: [segment({ id: "a", speaker: null, text: "someone said this" })] }), { now: NOW }).includes("**[00:00] Speaker** — someone said this")
  );

  /* ------------------------------- summary ------------------------------ */

  check("the generated note lands under Summary", parsed.summary === "### Decisions\n- redo the pricing page");
  check(
    "a meeting nobody enhanced still has a Summary section",
    parseMeetingNote(renderMeetingNote(finished({ enhanced: null }), { now: NOW })).summary === SUMMARY_PLACEHOLDER
  );

  /* ----------------------------- frontmatter ---------------------------- */

  check("updated is the clock we were given, not the wall clock", parsed.frontmatter.updated === NOW);
  check("type says what this file is", parsed.frontmatter.type === "meeting");
  check("the session id is recoverable from the file alone", parsed.frontmatter["meeting-id"] === FIXTURE_ID);
  check("started and ended round-trip", parsed.frontmatter.started === at(0) && parsed.frontmatter.ended === at(30));
  check("duration-ms supports numeric Data API filters", parsed.frontmatter["duration-ms"] === "1800000");
  check("duration is the audio, in words", parsed.frontmatter.duration === "30m");
  check("source is the detected kind", parsed.frontmatter.source === "unknown");

  /*
    HOW THIS NOTE WAS MADE.

    The decision: "Every note records how it was made ... A person reading a
    meeting from eight months ago can tell whether its audio ever left their
    laptop, which is not a question they should have to reconstruct from their
    billing history." So the key is written on every note, including — and
    especially — the ones nothing transcribed, because an absent key and a
    meeting nobody recorded look identical to a reader.
  */
  check("the note names the engine that produced it", parsed.frontmatter.transcription === "cloud");
  check(
    "...and says so plainly for the other tier too",
    parseMeetingNote(renderMeetingNote(finished({ transcription: "on-device" }), { now: NOW }))
      .frontmatter.transcription === "on-device"
  );
  check(
    "a meeting nothing transcribed says none, rather than leaving the key out",
    parseMeetingNote(renderMeetingNote(finished({ transcription: null }), { now: NOW }))
      .frontmatter.transcription === TRANSCRIPTION_NONE
  );
  check(
    "...and a value this contract does not know is named as unknown, never guessed as an engine",
    parseMeetingNote(renderMeetingNote(finished({ transcription: "quantum" }), { now: NOW }))
      .frontmatter.transcription === TRANSCRIPTION_UNKNOWN
  );
  check(
    "...which is a note that still gets written, because a field may not cost a meeting",
    renderMeetingNote(finished({ transcription: "quantum" }), { now: NOW }).includes("- pricing page")
  );
  check(
    "the device that recorded it is named beside it",
    parsed.frontmatter.device === "Studio Mac (macos)"
  );
  check(
    "...falling back to the platform when the device never named itself",
    parseMeetingNote(renderMeetingNote(finished({ device: { platform: "ios" } }), { now: NOW }))
      .frontmatter.device === "ios"
  );
  check("deviceLabel keeps the platform as the floor", deviceLabel({ platform: "web" }) === "web");
  check("...and the name as the useful half", deviceLabel({ platform: "ios", name: "a phone" }) === "a phone (ios)");
  check(
    "...but never the build version, which is not a device",
    !deviceLabel({ platform: "ios", name: "a phone", appVersion: "9.9.9" }).includes("9.9.9")
  );
  check(
    "a device that says nothing at all still leaves a readable line",
    deviceLabel(undefined) === "unknown"
  );
  check("status is the session state", parsed.frontmatter.status === "complete");
  check("attendees come back as a list", deepEqual(parsed.frontmatter.attendees, ["Attendee One", "Attendee Two"]));
  check("...and an empty list stays a list", deepEqual(parseMeetingNote(renderMeetingNote(finished({ attendees: [] }), { now: NOW })).frontmatter.attendees, []));
  check("a meeting that never ended writes an empty ended", parseMeetingNote(renderMeetingNote(finished({ endedAt: null }), { now: NOW })).frontmatter.ended === "");

  check("formatDuration counts seconds under a minute", formatDuration(42_000) === "42s");
  check("...minutes under an hour", formatDuration(31 * 60_000) === "31m");
  check("...and hours past one", formatDuration(3_900_000) === "1h 05m");
  check("...and does not render a negative", formatDuration(-1) === "0s");

  /* ------------------------------ YAML safety --------------------------- */

  check("a plain word is left bare", yamlScalar("meeting") === "meeting");
  check("a value with a colon is quoted", yamlScalar("Q3: review") === '"Q3: review"');
  check("a value with a quote is escaped", yamlScalar('say "hi"') === '"say \\"hi\\""');
  check("a backslash is escaped before the quotes are", yamlScalar('a\\"b') === '"a\\\\\\"b"');
  check("a newline never breaks out of the scalar", !yamlScalar("a\nb").includes("\n"));
  check("a leading # is quoted, or it would read as a comment", yamlScalar("#1") === '"#1"');
  check("a leading dash is quoted, or it would read as a list item", yamlScalar("- item") === '"- item"');
  check("`no` is quoted, or a YAML 1.1 reader makes it false", yamlScalar("no") === '"no"');
  check("an empty value is quoted rather than omitted", yamlScalar("") === '""');
  check("a flow list quotes each item", yamlFlowList(['a, b', 'c "d"']) === '["a, b", "c \\"d\\""]');
  check("an empty flow list is []", yamlFlowList([]) === "[]");

  // The one the brief names: a title with a colon, quotes, an em dash and a
  // hash, plus attendees carrying the same characters.
  const hostile = finished({
    title: 'Q3: "review" — #1',
    attendees: [
      { name: 'Attendee, "One"', email: "one@example.test" },
      { name: "- Attendee: Two #2", email: "two@example.test" },
    ],
  });
  const hostileNote = renderMeetingNote(hostile, { now: NOW });
  const hostileParsed = parseMeetingNote(hostileNote);
  check("a hostile title does not break the frontmatter", hostileParsed.frontmatter["meeting-id"] === FIXTURE_ID);
  check("...the frontmatter still closes where it should", hostileNote.split("\n").indexOf("---", 1) === FRONTMATTER_KEYS.length + 1);
  check("...the title survives as the H1, verbatim", hostileParsed.title === 'Q3: "review" — #1');
  check("...and hostile attendee names round-trip exactly", deepEqual(hostileParsed.frontmatter.attendees, ['Attendee, "One"', "- Attendee: Two #2"]));
  check("...with every frontmatter key still readable", deepEqual(Object.keys(hostileParsed.frontmatter).length, FRONTMATTER_KEYS.length));

  /* --------------------- the human's notes are theirs ------------------- */

  const NASTY_NOTES = [
    "- they want it by Q3",
    "",
    "---",
    "",
    "updated: not really",
    "status: definitely not",
    "",
    "```yaml",
    "---",
    "type: meeting",
    "---",
    "```",
    "",
    "```",
    "## Transcript",
    "",
    "**[00:00] Nobody** — this is pasted, not recorded",
    "```",
    "",
    "## Summary",
    "",
    "and a heading of my own",
  ].join("\n");

  const nasty = renderMeetingNote(finished({ notes: NASTY_NOTES }), { now: NOW });
  const nastyParsed = parseMeetingNote(nasty);
  check("notes containing --- round-trip exactly", nastyParsed.notes === NASTY_NOTES);
  check("...including a fenced `## Transcript`", nastyParsed.notes.includes("```\n## Transcript\n"));
  check("...and their own `## Summary` heading", nastyParsed.notes.includes("## Summary\n\nand a heading of my own"));
  check(
    "the real transcript is still found",
    nastyParsed.transcript?.includes("**[00:00] Attendee One**") === true &&
      nastyParsed.transcript?.includes("this is pasted, not recorded") === false
  );
  check("...and their pasted turn is not in it", nastyParsed.transcript?.includes("**[00:00] Nobody**") === false);
  check("...and is not the pasted one", nastyParsed.transcript?.includes("this is pasted") === false);
  check("the real summary is still the generated one", nastyParsed.summary === "### Decisions\n- redo the pricing page");
  check("the frontmatter is not the one in their code fence", nastyParsed.frontmatter.status === "complete");

  // Unfenced, which is the harder case: the boundary rule is "the last one",
  // and the renderer always writes ours after theirs.
  const UNFENCED = "I keep notes about this format:\n\n## Transcript\n\nthat heading above is mine, not the recorder's";
  const unfencedNote = renderMeetingNote(finished({ notes: UNFENCED }), { now: NOW });
  const unfenced = parseMeetingNote(unfencedNote);
  check("an unfenced `## Transcript` in someone's notes does not truncate them", unfenced.notes === UNFENCED);
  check("...and the real transcript is still the one below it", unfenced.transcript?.includes("Attendee One") === true);
  check("...and does not swallow their sentence into the transcript", unfenced.transcript?.includes("that heading above is mine") === false);
  check(
    "...nor does splitTranscript drop their sentence from the head",
    splitTranscript(unfencedNote).head.includes("that heading above is mine")
  );
  check(
    "...while still leaving the recorded turns behind",
    splitTranscript(unfencedNote).head.includes("**[00:00] Attendee One**") === false
  );

  const NOTES_HEADING_IN_NOTES = "## My notes\n\nyes, I wrote that heading myself";
  const doubled = parseMeetingNote(renderMeetingNote(finished({ notes: NOTES_HEADING_IN_NOTES }), { now: NOW }));
  check("their own `## My notes` heading survives too", doubled.notes === NOTES_HEADING_IN_NOTES);

  check("empty notes round-trip as empty", parseMeetingNote(renderMeetingNote(finished({ notes: "" }), { now: NOW })).notes === "");
  check(
    "notes that end in blank lines keep them, exactly",
    parseMeetingNote(renderMeetingNote(finished({ notes: "a\n\n" }), { now: NOW })).notes === "a\n\n"
  );
  check(
    "notes that are only whitespace are not tidied away",
    parseMeetingNote(renderMeetingNote(finished({ notes: "   " }), { now: NOW })).notes === "   "
  );
  // The decoys below run against a meeting whose own transcript is EMPTY. That
  // is the shape where the fence and indent rules carry the whole weight: with
  // real turns below, "the last heading wins" would resolve it anyway, and a
  // broken fence scanner would sail through.
  const decoy = (text) => parseMeetingNote(renderMeetingNote(finished({ transcript: [], notes: text }), { now: NOW }));
  const FENCED = "```\n## Transcript\n```";
  const TILDE_FENCED = "~~~\n## Transcript\n~~~";
  const INDENTED = "    ## Transcript\n    still mine";
  check("a backtick fence hides a heading, even with no real transcript below", decoy(FENCED).notes === FENCED);
  check("...and no transcript is invented out of it", decoy(FENCED).transcript === TRANSCRIPT_PLACEHOLDER);
  check("a tilde fence hides one too", decoy(TILDE_FENCED).notes === TILDE_FENCED);
  check("an indented code block is not a section break either", decoy(INDENTED).notes === INDENTED);
  check("...nor is it one to splitTranscript", splitTranscript(renderMeetingNote(finished({ transcript: [], notes: INDENTED }), { now: NOW })).head.includes("still mine"));
  check("a fenced `## My notes` in the notes is not a boundary", decoy("```\n## My notes\n```").notes === "```\n## My notes\n```");

  // And the same rule on the other side of the file: a generated summary that
  // talks about this format must not eat the section below it.
  const chatty = parseMeetingNote(renderMeetingNote(finished({ enhanced: "### Format\n\n```\n## My notes\n## Transcript\n---\n```" }), { now: NOW }));
  check("a fenced heading inside the generated summary is not a boundary", chatty.summary.includes("## My notes"));
  check("...and the human's notes are still found below it", chatty.notes === "- pricing page\n- who owns it?");

  /* ---------------------------- splitTranscript ------------------------- */

  const split = splitTranscript(note);
  check("splitTranscript returns the note without its transcript", !split.head.includes(TRANSCRIPT_HEADING));
  check("...keeping the frontmatter, summary and notes", split.head.includes(SUMMARY_HEADING) && split.head.includes(NOTES_HEADING));
  check("...and the transcript separately", split.transcript?.includes("Attendee Two") === true);
  check("...which is what the caller saves by not sending", split.head.length < note.length);
  check("head ends with a newline, so it is a whole document", split.head.endsWith("\n"));
  check(
    "a hand-written note with no transcript section comes back whole and unsplit",
    (() => {
      const plain = "# hello\n\n## My notes\n\nmine\n";
      const result = splitTranscript(plain);
      return result.transcript === null && result.head === plain;
    })()
  );
  check(
    "splitTranscript honours the fence rule as well",
    splitTranscript(nasty).head.includes("**[00:00] Attendee One**") === false
  );
  check(
    "...keeping the fenced text that only looks like a transcript",
    splitTranscript(nasty).head.includes("this is pasted, not recorded")
  );
  check(
    "the split head and the transcript together still hold everything",
    splitTranscript(note).head.length + (splitTranscript(note).transcript?.length ?? 0) > note.length - 40
  );
  check("splitting is stable: doing it twice changes nothing", splitTranscript(splitTranscript(note).head).head === splitTranscript(note).head);
  check("an empty document does not throw", deepEqual(splitTranscript(""), { head: "", transcript: null }));
  check("a non-string does not throw", splitTranscript(undefined).transcript === null);

  /* ------------------------------ round trip ---------------------------- */

  const reparsed = parseMeetingNote(renderMeetingNote(finished(), { now: NOW }));
  check("frontmatter round-trips key for key", deepEqual(reparsed.frontmatter, parsed.frontmatter));
  check("notes round-trip byte for byte", reparsed.notes === finished().notes);
  check("rendering is deterministic given the same clock", renderMeetingNote(finished(), { now: NOW }) === note);
  // Notes come back out of a bucket the customer owns and edits in Obsidian, so
  // the parser has to survive documents this package did not render — including
  // one where somebody deleted the transcript section but kept a lookalike in
  // their own prose.
  const HAND_WRITTEN = [
    "# Weekly sync",
    "",
    "## My notes",
    "",
    "reminder of the format:",
    "",
    "    ## Transcript",
    "    (indented, so it is mine)",
    "",
    "```",
    "## Transcript",
    "```",
    "",
    "and that is the end of my notes",
    "",
  ].join("\n");
  const handParsed = parseMeetingNote(HAND_WRITTEN);
  check("a hand-edited note with no transcript section keeps every line of the notes", handParsed.notes.includes("and that is the end of my notes"));
  check("...including the indented lookalike", handParsed.notes.includes("    ## Transcript"));
  check("...and the fenced one", handParsed.notes.includes("```\n## Transcript\n```"));
  check("...and reports no transcript at all", handParsed.transcript === null);
  check("splitTranscript leaves such a note whole", splitTranscript(HAND_WRITTEN).head === HAND_WRITTEN);

  check("parsing a hand-written note without frontmatter does not throw", deepEqual(parseMeetingNote("# hello\n").frontmatter, {}));
  check("...and still finds the title", parseMeetingNote("# hello\n").title === "hello");
  check("parsing an empty string does not throw", parseMeetingNote("").notes === "");

  /* ------------------------- the `event` key ---------------------------- */
  //
  // Added for the calendar-link half of `docs/decisions/communications.md`'s
  // "A captured meeting can gain a link to its calendar event" — a meeting
  // this product has always been able to render, before any calendar was
  // ever connected, must render identically once the key exists.
  check(
    "a session with no event link renders an empty event key, the same way `ended` is empty until a meeting finishes",
    parseMeetingNote(renderMeetingNote(finished(), { now: NOW })).frontmatter.event === ""
  );
  const linked = renderMeetingNote(finished({ event: "[[0-inbox/calendar/2026-03-04#evt-0123456789abcdef]]" }), { now: NOW });
  check(
    "a session carrying an event link writes it verbatim as an ordinary wikilink",
    parseMeetingNote(linked).frontmatter.event === "[[0-inbox/calendar/2026-03-04#evt-0123456789abcdef]]"
  );
  check(
    "the event key never displaces or reorders any other key",
    deepEqual(
      linked.split("\n").slice(1, linked.split("\n").indexOf("---", 1)).map((line) => line.slice(0, line.indexOf(":"))),
      [...FRONTMATTER_KEYS]
    )
  );

  /*
    ── THE TRANSCRIPT SAYS WHAT MADE IT ──────────────────────────────────────

    Two measurements, both on the owner's own machine. Ninety seconds of a quiet
    room produced 166 words and filed them as a note. And parked batches from
    audio that was a synthesised counting script carried sentences nobody said
    at all — "I'm going to put it in another room.", "I'm sorry."

    The second is the one this line exists for. Hallucination is NOT confined to
    silence: it happens over real audio, in the middle of real speech, and there
    is no signal there anybody can filter on, because a confidently decoded
    invention looks exactly like a correctly heard sentence. The transcription
    service refuses what the engine's own evidence marks as silence, which is
    the whole of what can be ruled out; the rest is disclosed instead of being
    presented as certain.

    What is checked is the discrimination, because a caveat on everything is a
    caveat nobody reads:

      words from an engine    -> the line, once, leading the section
      a notes-only meeting    -> nothing, and the placeholder is untouched
      no engine named         -> nothing, because a note that cannot say what
                                 produced its words must not claim one did
      flags but no turns      -> nothing; the presses happened, no engine spoke

    SABOTAGE, each one edit to `src/note.js`:
      the caveat dropped                                          3 FAIL
      written unconditionally, whatever the session says          6 FAIL
      keyed on `body.length` rather than `turns.length`           1 FAIL
      keyed on the field being truthy rather than a known engine  1 FAIL
  */
  {
    const cloud = renderMeetingNote(finished({ transcription: "cloud" }), { now: NOW });
    const section = parseMeetingNote(cloud).transcript ?? "";
    check("a machine transcript says so, above the words", section.startsWith(TRANSCRIPT_CAVEAT));
    check("...once", section.split(TRANSCRIPT_CAVEAT).length === 2);
    check("...and the words are still there under it", section.includes("**[00:00] Attendee One**"));
    check(
      "...and it names what a reader has to be careful of, not merely that a machine did it",
      /nobody said/i.test(TRANSCRIPT_CAVEAT)
    );

    const onDevice = parseMeetingNote(
      renderMeetingNote(finished({ transcription: "on-device" }), { now: NOW })
    ).transcript;
    check("an on-device engine is a machine too", onDevice?.startsWith(TRANSCRIPT_CAVEAT) === true);

    const typed = parseMeetingNote(
      renderMeetingNote(finished({ transcript: [], transcription: null }), { now: NOW })
    ).transcript;
    check("a meeting nothing transcribed is not caveated", typed === TRANSCRIPT_PLACEHOLDER);

    const unknownEngine = parseMeetingNote(
      renderMeetingNote(finished({ transcription: "quantum" }), { now: NOW })
    ).transcript;
    check(
      "an engine nobody recognises does not earn the claim that a machine wrote this",
      unknownEngine?.includes(TRANSCRIPT_CAVEAT) === false
    );

    const noEngine = parseMeetingNote(
      renderMeetingNote(finished({ transcription: null }), { now: NOW })
    ).transcript;
    check(
      "...nor does a session that names no engine at all",
      noEngine?.includes(TRANSCRIPT_CAVEAT) === false
    );

    const flaggedOnly = parseMeetingNote(
      renderMeetingNote(
        finished({ transcript: [], transcription: "cloud", flags: [{ at: 0, kind: "mark" }] }),
        { now: NOW }
      )
    ).transcript;
    check(
      "a meeting with flags and no words has nothing an engine produced to caveat",
      flaggedOnly?.includes(TRANSCRIPT_CAVEAT) === false
    );
  }
}

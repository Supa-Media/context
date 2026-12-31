/**
 * The project a meeting belongs to — `src/project.js`.
 *
 * Sabotage, confirmed: `untouched` always true in `projectSince`, its `isLive` check dropped, the
 * meeting-id check dropped from `keepProject`, `projectLines` always empty.
 */

import { foldMetadata } from "../server/wire.js";
import { FRONTMATTER_KEYS, parseMeetingNote, renderMeetingNote } from "../src/note.js";
import { keepProject, normalizeProject, projectSince, withProject } from "../src/project.js";
import { applyEvent, createSession } from "../src/session.js";
import { FIXTURE_ID, OTHER_ID, at, deepEqual } from "./fixtures.mjs";

const NOW = "2026-03-04T10:00:00.000Z";
const session = (more = {}) => applyEvent(createSession({
  id: FIXTURE_ID, title: "Weekly", startedAt: at(0), transcription: "cloud",
  device: { platform: "web", name: "Browser" }, ...more,
}), { type: "start", at: at(0) });
const note = (more) => renderMeetingNote(session(more), { now: NOW });
const of = (markdown) => parseMeetingNote(markdown).frontmatter.project;

/** @param {(label: string, ok: boolean) => void} check */
export function runProjectChecks(check) {
  check("project: an ID is one, spaces around it or not", normalizeProject(" SUPA-12 ") === "SUPA-12" && normalizeProject("my-team-3") === "my-team-3");
  check("project: anything else is none",
    ["SUPA", "12", "SUPA-", "SUPA-1\nstatus: x", "a b-1", "[[x-1]]", "", null, undefined, 7].every((value) => normalizeProject(value) === null));

  const plain = note();
  const filed = note({ project: "SUPA-12" });
  check("project: a meeting without one is written as it always was", !/^project:/m.test(plain) && Object.keys(parseMeetingNote(plain).frontmatter).length === FRONTMATTER_KEYS.length);
  check("project: a meeting with one says so in its front matter", of(filed) === "SUPA-12");
  check("project: nothing else in the note changes", filed.replace("project: SUPA-12\n", "") === plain);

  check("project: set, changed and taken off a note", withProject(plain, "SUPA-12") === filed && of(withProject(filed, "SUPA-9")) === "SUPA-9" && withProject(filed, null) === plain);
  check("project: text with no front matter is left alone", withProject("# A page\nproject: x\n", "SUPA-1") === "# A page\nproject: x\n");
  const typed = `${plain}\nproject: ours\n`;
  check("project: a line like it in the body is not the property", withProject(typed, null) === typed && withProject(typed, "SUPA-1").endsWith("\nproject: ours\n"));

  const finished = (text) => text.replace(/^status: .*$/m, "status: complete").replace(/^ended:.*$/m, `ended: "${NOW}"`);
  check("project: a note written again keeps the one set in it", keepProject(plain, filed) === filed);
  check("project: ...a finished one over the meeting's own", of(keepProject(filed, finished(note({ project: "SUPA-9" })), "SUPA-12")) === "SUPA-9");
  check("project: ...while one still recording takes the meeting's own", keepProject(filed, note({ project: "SUPA-9" }), "SUPA-12") === filed && keepProject(plain, filed, null) === plain);
  const forms = ["project: 'SUPA-9'", "project: SUPA-9 # ours", "project: Roadmap", "project: [SUPA-9]", 'project: "[[Launch]]"', "project:\n  - SUPA-9\n  - SUPA-10", "project:\n- SUPA-9", "project:\n\n# ours\n  - SUPA-9\n\n  - SUPA-10"];
  const given = (form) => plain.replace(/^status:/m, `${form}\nstatus:`);
  check("project: whatever form somebody wrote it in is kept whole", forms.every((form) => keepProject(plain, given(form)).includes(`\n${form}\n---\n`)));
  check("project: ...and never taken for none, or cut in two", forms.every((form) => projectSince(given(form), given(form), undefined, "SUPA-12") === given(form)));
  check("project: an empty value is none", ['""', "[]", "null"].every((none) => projectSince(given(`project: ${none}`), given(`project: ${none}`), undefined, "SUPA-12") === given("project: SUPA-12")));
  check("project: an empty line is none", projectSince(given("project:"), given("project:"), undefined, "SUPA-12") === given("project: SUPA-12") && keepProject(plain, given("project:")) === plain);
  check("project: another meeting's note gives none", keepProject(plain, note({ id: OTHER_ID, project: "SUPA-9" })) === plain);
  check("project: nothing to read gives none", keepProject(plain, null) === plain && keepProject(plain, "") === plain);

  check("project: set since the note's first save, it is written at the end", projectSince(plain, plain, undefined, "SUPA-12") === filed);
  check("project: taken off since, it goes", projectSince(filed, filed, "SUPA-12", null) === plain);
  check("project: one set in the note itself stays", of(projectSince(filed, filed, undefined, "SUPA-9")) === "SUPA-12");
  const done = finished(plain);
  check("project: a finished note keeps what it says", projectSince(done, done, undefined, "SUPA-12") === done);

  const set = applyEvent(session(), { type: "project", project: "SUPA-12" });
  check("project: an event sets it, twice the same as once", set.project === "SUPA-12" && deepEqual(applyEvent(set, { type: "project", project: "SUPA-12" }), set));
  check("project: null takes it off", applyEvent(set, { type: "project", project: null }).project === null);
  check("project: what is not an ID changes nothing", applyEvent(set, { type: "project", project: "the big one" }) === set);

  check("project: sent with a meeting, it is kept", foldMetadata(session(), { project: "SUPA-12" }).project === "SUPA-12");
  check("project: a body that says nothing leaves it alone", foldMetadata(set, { title: "Named" }).project === "SUPA-12");
  check("project: one that is not an ID never refuses a meeting", foldMetadata(set, { project: { id: 4 } }).project === "SUPA-12" && foldMetadata(set, { project: "nope" }).project === "SUPA-12");
}

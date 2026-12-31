/**
 * Close a project's planning step once its note has the facts. The host binds every capability to one saver and one
 * project. No store, session, routing or transport here.
 */
import { noteProperties } from "../sdk/properties.js";
import { closingChange, factsOf, missingFact, ownersProblem, planningRow, wordsOf } from "./rules/planning.js";

/** Whether a note saved as `text` could close the step: most saves can't, and those never wait or read. */
export const planningFactsReady = (text) => missingFact(noteProperties(text)) === null;

/** Whether two versions of the note hold the same facts, whatever else changed. */
export const samePlanningFacts = (a, b) => factsOf(a) === factsOf(b);

/**
 * `about` is the note's path. `host` hands in `isProject()`, `readSheet()` and `readNote()` (`{text, etag}` as the saver
 * may read it, or null), `reader` (`rules/planning.js`), `isOn()`, `stillCurrent(text)`, `now()`, and `save(rows, etag)`,
 * an ordinary guarded save answering `closed`, `changed` or `refused`. The sheet is read first and the note after it,
 * just before the write. Answers `closed`, `nothing` (no open planning row here) or the reason the row was left open.
 */
export async function closePlanning(about, host) {
  if (!(await host.isProject())) return "nothing";
  const sheet = await host.readSheet();
  if (sheet === null) return "nothing";
  const planning = planningRow(sheet.text, host.reader);
  if (planning.closed) return "nothing";
  if (planning.reason) return planning.reason;
  const note = await host.readNote();
  if (note === null) return "no_note";
  if (!host.stillCurrent(note.text)) return "typing";
  const properties = noteProperties(note.text);
  const problem = missingFact(properties) ?? ownersProblem(planning.steps, wordsOf(properties.builder), host.reader);
  if (problem !== null) return problem;
  if (!(await host.isOn())) return "app_off";
  return host.save(closingChange(planning, about, host.now()), sheet.etag);
}

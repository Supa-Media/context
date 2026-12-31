/**
 * Which notes get a project's id, when one is kept or replaced, and the pass that numbers the projects made before
 * (`docs/decisions/app-and-console/project-ids.md`).
 *
 * `shape` is the host's reading of ids and folders, the one its lists and lookups use: `{roots, projectPlace,
 * placeIsProject, frontNoteCandidates, frontNoteOf, projectIdIn, projectIdNumber, projectIdLabel, asksForProjectId,
 * formatProjectId, sealed}`. Every call then takes a `host` bound to one store: its counter, facts, reads and guarded
 * writes. Nothing here decides who may write.
 */
import { noteProperties } from "../sdk/properties.js";
import { setNoteProperty } from "../sdk/setProperty.js";
import { settleRepeat } from "./repeats.js";
import { projectFieldsApply, withOwner } from "./rules/newProject.js";

const ID_KEY = "id";
/** How deep the cause of an error is looked for: a shared editor wraps the host's own error once or twice. */
const CAUSES = 5;

/** `text` with its id line set to `id`, or null where the front matter cannot take it safely. */
function withId(text, id) {
  const set = setNoteProperty(text, ID_KEY, id);
  return "error" in set ? null : set.text;
}

/** Whether a failed save says this call's limit is reached, itself or as its cause. */
export function limitReached(error) {
  for (let each = error, depth = 0; each && depth < CAUSES; each = each.cause, depth += 1) {
    if (each.code === "WRITE_BUDGET_EXCEEDED") return true;
  }
  return false;
}

export function projectNumbering(shape) {
  /**
   * Whether `path` could hold a project's id, before the folder jobs are asked: under the usual projects folders, or
   * under a folder whose name says projects (`Work/Projects/`, `2 - Projects/`). Asking the jobs on every other save
   * would add a round trip to nearly every save for the rare projects folder named otherwise; its projects still get
   * their ids from the backfill, which asks.
   */
  function mayBeProjectNote(path) {
    if (shape.projectPlace(path, shape.roots) !== null) return true;
    const depth = path.replace(/^archive\//i, "").split("/").length;
    return depth >= 2 && depth <= 6 && /project/i.test(path.slice(0, path.lastIndexOf("/")));
  }

  /**
   * Whether the note at `path`, saved as `text`, is a project whose id lives in it: in a projects folder's shape, a
   * status where one is needed, and (for a folder) the first front note it holds, with no other front note there
   * holding an id already.
   */
  async function holdsProjectId(path, text, host) {
    if (!mayBeProjectNote(path)) return false;
    const place = shape.projectPlace(path, await host.roots());
    if (!shape.placeIsProject(place, noteProperties(text))) return false;
    if (place.kind === "note") return true;
    const siblings = shape.frontNoteCandidates(place.folder).filter((candidate) => candidate.toLowerCase() !== path.toLowerCase());
    const present = await host.noteFacts(siblings);
    if (present === null) return false;
    if (present.some((entry) => shape.projectIdNumber(entry.properties[ID_KEY]) !== null)) return false;
    return shape.frontNoteOf([path, ...present.map((entry) => entry.path)]) === path;
  }

  /**
   * Whether `text`, saved at `path` on a note that had no id, brings one for Context to number: an `id:` line left
   * blank, anywhere (the ask), or a typed or copied id that could be one of this workspace's own, which is replaced with
   * the next number so no duplicate lands: one under this workspace's label, wherever it sits, or any in a projects
   * folder. Another label outside one (`id: ENG-42` from a ticket import, a template, an agent's issue) is somebody
   * else's field, and is left as written (Bug Basher's review of context#474).
   */
  function bringsId(path, text, label) {
    const properties = noteProperties(text);
    if (shape.asksForProjectId(properties)) return true;
    const typed = shape.projectIdLabel(properties[ID_KEY]);
    return typed !== null && (typed === label || mayBeProjectNote(path));
  }

  /**
   * A note's text with the project's id kept or given, before it is stored. `stored` is the note now (null for a new
   * note). Unchanged wherever it is no project's note, it is sealed, or no number is given. A new number is given only
   * where Projects `isOn`, asked last; a kept one is put back either way.
   */
  async function onWrite({ path, content, stored }, host) {
    if (typeof content !== "string" || shape.sealed(content) || (typeof stored === "string" && shape.sealed(stored))) return content;
    try {
      const kept = stored === null ? null : shape.projectIdIn(stored);
      if (kept !== null) {
        // The number is the project's identity: a rewrite that dropped or changed it gets it back.
        return shape.projectIdIn(content) === kept ? content : (withId(content, kept) ?? content);
      }
      if (!bringsId(path, content, host.label) && !(await holdsProjectId(path, content, host))) return content;
      if (!(await host.isOn())) return content;
      const n = await host.next();
      if (n === null) return content;
      const next = withId(content, shape.formatProjectId(host.label, n));
      if (next === null) return content;
      host.said("project_id_given", { by: "write", n });
      return next;
    } catch {
      // An id is never worth a failed save: the backfill gives it later.
      return content;
    }
  }

  /**
   * What an app save already stored as `text` still needs: null for nothing, else what `stamp` finishes. Reads nothing,
   * so most saves end here. `before` is the note's text before the save (null for a new note).
   */
  function afterSave({ path, text, before }, label) {
    if (typeof text !== "string" || shape.sealed(text)) return null;
    const kept = typeof before === "string" && !shape.sealed(before) ? shape.projectIdIn(before) : null;
    const now = shape.projectIdIn(text);
    if (kept !== null && now === kept) return null;
    // A note that had none: an id line it brings (blank, or typed or copied under this workspace's label) is numbered.
    const brought = kept === null && bringsId(path, text, label);
    if (kept === null && !brought && (now !== null || !mayBeProjectNote(path))) return null;
    return { path, text, kept, brought };
  }

  /** Gives a saved project its id, or puts back the one the save dropped, as a merge on the saved version. */
  async function stamp({ path, text, kept, brought }, host) {
    try {
      if (kept === null && !brought && !(await holdsProjectId(path, text, host))) return "not_project";
      if (kept === null && !(await host.isOn())) return "app_off";
      // Read as the editing history has it: a later save waiting its turn gets the id on its own.
      const current = await host.read(path);
      if (current === null || current.text !== text) return "superseded";
      const n = kept === null ? await host.next() : null;
      const id = kept ?? (n === null ? null : shape.formatProjectId(host.label, n));
      if (id === null) return "no_number";
      const numbered = withId(current.text, id);
      if (numbered === null) return "skipped";
      // A new project: a blank owner is the person saving, in the same merge.
      const fresh = kept === null && projectFieldsApply(path);
      const next = fresh ? withOwner(numbered, host.writer) : numbered;
      await host.replace(path, current.etag, next);
      host.said("project_id_given", { by: kept === null ? "app" : "app_kept", ...(n === null ? {} : { n }) });
      if (fresh) await host.newProject(path, next);
      return "stamped";
    } catch (error) {
      // A later save landed first: it gets the id on its own save.
      host.said("project_id_skipped", { by: "app", code: String(error?.code ?? "error").slice(0, 40) });
      return "skipped";
    }
  }

  /**
   * One pass over `projects` (`[{path, id}]`, the host's order), from `start`: each with no id is given the next number.
   * `top` is the highest number the host knows of outside them. `dryRun` counts and writes nothing. Answers the counts,
   * and `at`, the first project not reached (`projects.length` when all were).
   */
  async function fill({ projects, top, start, dryRun, maxWrites }, host) {
    const numbers = projects.map((project) => shape.projectIdNumber(project.id)).filter((n) => n !== null);
    const counts = new Map();
    for (const n of numbers) counts.set(n, (counts.get(n) ?? 0) + 1);
    const duplicates = [...counts.values()].filter((count) => count > 1).length;
    const missing = projects.filter((project) => project.id === null);
    const result = { total: projects.length, had: numbers.length, numbered: 0, skipped: 0, left: missing.length, duplicates, first: null, last: null };
    if (dryRun) return { result, at: projects.length };
    // Above every number already written, by hand or by an earlier counter, so none is handed out twice.
    // `top` counts the ids outside the projects folders too (one a person asked for, in an area).
    const floor = numbers.reduce((most, n) => Math.max(most, n), Number.isSafeInteger(top) ? top : 0);
    const { budget } = host;
    let attempts = 0;
    let at = start;
    for (; at < projects.length; at++) {
      const project = projects[at];
      if (project.id !== null) continue;
      if (attempts++ >= maxWrites || !budget.read()) break;
      try {
        const current = await host.read(project.path);
        if (current === null || shape.sealed(current.text) || shape.projectIdIn(current.text) !== null) {
          result.skipped += 1;
          continue;
        }
        if (!budget.consume(current.text) || !budget.read()) break;
        const n = await host.next(floor);
        if (n === null || !budget.live()) break;
        const id = shape.formatProjectId(host.label, n);
        const text = withId(current.text, id);
        if (text === null) {
          result.skipped += 1;
          continue;
        }
        await host.replace(project.path, current.etag, text);
        result.numbered += 1;
        // Its lifecycle too, the id-giving save's copy.
        if ((await host.numbered(project.path)) === "budget") result.deferredLifecycle = true;
        result.first ??= id;
        result.last = id;
      } catch (error) {
        // Out of room, not a note at fault: the next pass starts here.
        if (limitReached(error)) break;
        // A note somebody is saving right now: the next pass gives it its id.
        result.skipped += 1;
      }
    }
    result.left -= result.numbered + result.skipped;
    return { result, at };
  }

  /**
   * Numbers held by more than one note (`repeats`, `[{id, notes}]`): each copy that is certain to be one is given the
   * next number, above `top`. Answers `renumbered` (`[{path, from, to}]`), `unsettled` (`[{id, notes}]`, left as they
   * are for the owner) and `more`, whether the call ran out before the end.
   */
  async function settle({ repeats, off, top, maxWrites }, host) {
    const done = { renumbered: [], unsettled: [], more: false };
    const { budget } = host;
    let attempts = 0;
    for (const { id, notes } of repeats) {
      const told = settleRepeat(shape.projectIdNumber(id), notes, off);
      if (told === null) {
        done.unsettled.push({ id, notes: notes.map(({ path }) => path) });
        continue;
      }
      for (const path of told.copies) {
        if (attempts++ >= maxWrites || !budget.read()) return { ...done, more: true };
        try {
          const current = await host.read(path);
          // Changed since it was listed, or held in a note this can't rewrite: looked at again by the next pass.
          const held = current === null || shape.sealed(current.text) ? null : shape.projectIdIn(current.text);
          if (held === null || shape.projectIdNumber(held) !== shape.projectIdNumber(id)) continue;
          if (!budget.consume(current.text) || !budget.read()) return { ...done, more: true };
          const n = await host.next(top);
          if (n === null || !budget.live()) return { ...done, more: true };
          const to = shape.formatProjectId(host.label, n);
          const text = withId(current.text, to);
          if (text === null) {
            // Front matter no line can safely be set in: the owner's to put right.
            if (done.unsettled.at(-1)?.id !== id) done.unsettled.push({ id, notes: notes.map((note) => note.path) });
            continue;
          }
          await host.replace(path, current.etag, text);
          done.renumbered.push({ path, from: held, to });
        } catch (error) {
          if (limitReached(error)) return { ...done, more: true };
          // Somebody is saving it right now: the next pass takes it.
          done.more = true;
        }
      }
    }
    return done;
  }

  return Object.freeze({ onWrite, afterSave, stamp, fill, settle });
}

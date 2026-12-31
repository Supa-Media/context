/**
 * A project's lifecycle sheet when the project is made: where it goes, which template it copies, what the save answers,
 * and the pass over projects made before (`docs/decisions/app-and-console/project-ids.md`).
 *
 * `shape` is the host's reading of ids and folders: `{roots, projectPlace, projectIdIn, sealed}`. Every call then takes
 * a `host` bound to one store and one writer. Who may see a template, and how widely a copy is seen, are the host's to
 * say, never this file's.
 */
import { noteProperties } from "../sdk/properties.js";
import { LIFECYCLE_FILE, lifecycleCopy, templateCandidates } from "./rules/newLifecycle.js";
import { archived, lifecycleLine, missingFields, missingFieldsLine, ownerIn, projectFieldsApply, withOwner } from "./rules/newProject.js";

export function projectLifecycles(shape) {
  /**
   * Where the lifecycle of the project whose note is `path` goes, or null: beside a project folder's or sub-project
   * folder's front note, or beside a single-note project as `<name>.lifecycle.csv`; never under `archive/` or a `_` folder.
   */
  function pathFor(path, roots = shape.roots) {
    if (typeof path !== "string" || archived(path)) return null;
    const place = shape.projectPlace(path, roots);
    if (place === null) return null;
    // A single-note project's own copy sits beside it as `projects/x.lifecycle.csv`, never on the folder's shared
    // `projects/lifecycle.csv` (Steve Jobs, t_r6vo, matching the app's `lifecyclePathOf`, context#513).
    if (place.kind === "note") return `${path.replace(/\.[^./]+$/, "")}.${LIFECYCLE_FILE}`;
    return `${place.folder}/${LIFECYCLE_FILE}`;
  }

  /** The nearest template above `target` that the host lets this copy use, as the copy's text: `{text}` or `{skipped}`. */
  async function templateFor(target, { owner, builder }, mayCopy, host) {
    const { budget } = host;
    // Above the copy: a folder's own file is the copy, so its search starts one folder up; a single note's starts beside it.
    const dir = target.slice(0, target.lastIndexOf("/"));
    const above = target.endsWith(`/${LIFECYCLE_FILE}`) ? templateCandidates(dir) : [`${dir}/${LIFECYCLE_FILE}`, ...templateCandidates(dir)];
    for (const candidate of above) {
      if (!mayCopy(candidate)) continue;
      if (!budget.read()) return { skipped: "budget" };
      const found = await host.get(candidate);
      if (found === null) continue;
      if (!budget.live() || !budget.fits(found.size)) return { skipped: "budget" };
      const text = await found.text();
      if (!budget.consume(text)) return { skipped: "budget" };
      if (shape.sealed(text)) continue;
      const copy = lifecycleCopy(text, { owner, builder });
      if (copy !== null) return { text: copy };
    }
    return { skipped: "no_template" };
  }

  /**
   * Write the lifecycle beside a project's front note `path`, where none is there. `host.audience(target)` answers null
   * where the copy would not be seen as the note is, else `{mayCopy(candidate), create(text)}`; `create` is conditional
   * on nothing being there, and answers false where a concurrent save made one first.
   *
   * @returns {Promise<{wrote: string} | {skipped: string, path?: string} | null>} null where `path` gets none at all
   */
  async function writeBeside(path, { owner = null, builder = null, roots } = {}, host) {
    const target = pathFor(path, roots);
    if (target === null) return null;
    const skip = (reason) => {
      host.said("lifecycle_skipped", { reason });
      return { skipped: reason, path: target };
    };
    try {
      if (!host.budget.read()) return { skipped: "budget" };
      if ((await host.get(target)) !== null) return { skipped: "exists", path: target };
      const audience = host.audience(target);
      if (audience === null) return skip("visibility");
      const template = await templateFor(target, { owner, builder }, audience.mayCopy, host);
      if (template.skipped === "no_template") return skip("no_template");
      if (template.skipped || !host.budget.live()) return { skipped: "budget" };
      if (!(await audience.create(template.text))) return { skipped: "exists", path: target };
      host.said("lifecycle_written");
      return { wrote: target };
    } catch (error) {
      // A lifecycle is never worth a failed save: the backfill writes it later.
      host.said("lifecycle_skipped", { reason: String(error?.code ?? "error").slice(0, 40) });
      return { skipped: "error", path: target };
    }
  }

  /**
   * One pass over `projects` (`[{path}]`, the host's order, each with a place for a lifecycle) from `start`: every one
   * with none gets the copy. `dryRun` counts and writes nothing. Answers `{result, at}`, `at` the first not reached, or
   * `{failed: true}` where a dry run could not look: a failed look is never evidence that none is there.
   */
  async function fill({ projects, roots, start, dryRun, maxChecks, maxWrites }, host) {
    const { budget } = host;
    const result = { total: 0, had: 0, written: 0, skipped: 0, left: 0 };
    let attempts = 0;
    let at = start;
    for (; at < projects.length; at++) {
      if (at - start >= maxChecks || attempts >= maxWrites || !budget.read()) break;
      const { path } = projects[at];
      try {
        if (await host.get(pathFor(path, roots))) {
          result.had++;
          continue;
        }
        if (dryRun) {
          result.left++;
          continue;
        }
        if (!budget.read()) break;
        attempts++;
        const front = await host.get(path);
        if (!front) {
          result.skipped++;
          continue;
        }
        if (!budget.live() || !budget.fits(front.size)) break;
        const text = await front.text();
        if (!budget.consume(text)) break;
        const properties = shape.sealed(text) ? null : noteProperties(text);
        const done = await host.writeBeside(path, { owner: ownerIn(properties), builder: ownerIn(properties, "builder"), roots });
        if (done?.skipped === "budget") break;
        if (done?.wrote) result.written++;
        else if (done?.skipped === "exists") result.had++;
        else result.skipped++;
      } catch {
        if (dryRun) return { failed: true };
        result.skipped++;
      }
    }
    result.total = at - start;
    return { result, at };
  }

  /**
   * Whether this save is the one that gave a project its id, and its text with a blank `owner:` filled by the writer.
   * `before` is the note now (null when new), `asked` the text the writer sent, `content` the text after its id. A
   * project is new here when the note held no id and the save handed it one (a typed id Context left as written,
   * another tracker's, is no project of this workspace's).
   *
   * @returns {Promise<{content: string, newProject: boolean}>}
   */
  async function newFields({ path, before, asked, content }, host) {
    const kept = { content, newProject: false };
    if (typeof content !== "string" || shape.sealed(content) || (typeof before === "string" && shape.sealed(before))) return kept;
    if (!projectFieldsApply(path) || (typeof before === "string" && shape.projectIdIn(before) !== null)) return kept;
    const id = shape.projectIdIn(content);
    if (id === null || id === shape.projectIdIn(asked)) return kept;
    try {
      const owner = ownerIn(noteProperties(content)) === null ? await host.writerName() : null;
      return { content: owner === null ? content : withOwner(content, owner), newProject: true };
    } catch {
      return { content, newProject: true };
    }
  }

  /**
   * After a new project's save: its lifecycle written where none is, and the answer's lines for that and for the fields
   * it leaves out. `sealed` is a chat home's note, which gets no copy.
   */
  async function newLines({ path, content, sealed = false }, host) {
    const lines = [];
    try {
      const properties = noteProperties(content);
      if (!sealed) {
        const roots = await host.roots();
        const line = lifecycleLine(await host.writeBeside(path, { owner: ownerIn(properties), builder: ownerIn(properties, "builder"), roots }));
        if (line !== null) lines.push(line);
      }
      const missing = missingFieldsLine(missingFields(properties));
      if (missing !== null) lines.push(missing);
    } catch {
      // Lines are advice: the save already stands.
    }
    return lines;
  }

  return Object.freeze({ pathFor, writeBeside, fill, newFields, newLines });
}

/** Of `[{path, sealed, properties}]`, the ones that leave out owner, priority or builder: `[{path, missing}]`. */
export function projectsLeavingOut(notes) {
  return notes
    .filter(({ sealed }) => !sealed)
    .map(({ path, properties }) => ({ path, missing: missingFields(properties) }))
    .filter(({ missing }) => missing.length > 0);
}

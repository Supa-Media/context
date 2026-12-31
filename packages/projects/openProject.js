/**
 * `write { action: "open_project", args: { slug, title, priority, builder, owner?, area?, status?, goal? } }`
 * (projects/project-tracking-gate): opens a tracked project in one call.
 *
 * Every new workstream starts as a `@supa` project so every bot and person in the org sees it (Seyi, 2026-12-17).
 * Writing `projects/<slug>/about.md` by hand meant knowing the path, the front-matter fields and the exact status
 * words, so bots tracked work in private lists instead. This builds that front note from the fields and saves it as any
 * note is saved, so the project gets its `SUPA-NNN` id and its `lifecycle.csv` exactly as a hand-written project does.
 *
 * It never overwrites: a project already at `projects/<slug>/about.md` (or the single note `projects/<slug>.md`) is
 * answered with its path and id, and nothing is written. A single-note project archived earlier is answered the same.
 */
import { noteProperties } from "../sdk/properties.js";
import { projectAboutNote, projectPaths, readOpenProject } from "./create.js";

/** The project's id as a kept note says it, or null. */
function idOf(kept) {
  const id = noteProperties(String(kept?.text ?? ""))?.id;
  return typeof id === "string" && id.trim() !== "" ? id.trim() : null;
}

/**
 * @param {any} notes the caller's own notes (the gateway's `apps/callerNotes.js`)
 * @param {any} args the call's `open_project`
 * @param {{hasNoInbox: (name: string) => Promise<boolean>}} host
 */
export async function openProject(notes, args, { hasNoInbox }) {
  const { error, fields } = readOpenProject(args);
  if (error) return notes.refuse(error);
  const { folder, path, candidates } = projectPaths(fields.slug);
  // Check the bounded set of names together, including alternate front notes.
  // The final write must still be conditional because the tree can lag a save.
  const unavailable = "Could not check for an existing project. Nothing was written. Try again.";
  let candidate;
  try {
    const taken = await notes.taken(candidates);
    candidate = candidates.find((name) => taken.has(name));
  } catch {
    return notes.refuse(unavailable);
  }
  if (candidate) {
    if (!notes.sees(candidate)) return notes.refuse("Cannot open a project here.");
    const kept = await notes.stored(candidate).catch(() => null);
    if (kept === null) return notes.refuse(unavailable);
    const id = idOf(kept);
    return notes.answer(
      `already exists: ${candidate}${id ? ` (${id})` : ""}\nproject: ${folder}\n` +
        "Nothing was written: open_project never overwrites a project. Read it, and change it with write on that path.",
    );
  }
  const reached = !(await hasNoInbox(fields.builder));
  const text = projectAboutNote({ ...fields, held: reached });
  const saved = await notes.save({ path, text, create: true, exists: "conflict: the project was created while opening it. Read it before making changes." });
  if (saved.problem !== undefined) return notes.refuse(saved.problem);
  // A failed read after a confirmed save may omit the id, but must never invite another write.
  const id = idOf(await notes.stored(path).catch(() => null));
  const [first, ...others] = saved.answer.content ?? [];
  const [head = `written: ${path}`, ...rest] = typeof first?.text === "string" ? first.text.split("\n") : [];
  const lines = [
    `opened project: ${path}${id ? ` (${id})` : ""}`,
    `project: ${folder}${id ? ` · ${id}` : ""}`,
    `Link pull requests to it: put "${id ?? folder}" in the PR title or body.`,
    ...(reached ? [] : [`No assignee was set: ${fields.builder} has no mailbox here, so its nearest owner is asked to assign it. Set assignee to the bot that will carry it on.`]),
    ...rest.filter((line) => !line.startsWith("written: ")),
  ];
  // Kept as a `written: <path>` first line so the app link is added exactly as for a save (`notes/appLink.js`).
  return { ...saved.answer, content: [{ ...first, text: [head, ...lines].join("\n") }, ...others] };
}

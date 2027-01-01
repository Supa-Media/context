/**
 * The MCP tools over a workspace kept on its owner's Mac (SUPA-544; `docs/decisions/gateway-protocol/local-workspace-reach.md`).
 *
 * `routeToolCall` comes here in place of opening a store. The Mac answers the same small commands the app asks it
 * (`workspaceStore/ownMac.js` `validOwnCommand`), and this builds the tools' ordinary answers from them, so a client
 * reads `orient`, `search`, `fetch` and `write` here as it does anywhere. No text, name or path is kept or logged: the
 * activity log, search index, mail and usage figures of a workspace in the cloud have no part in it.
 *
 * Who may ask is decided in `http/ownMac.js`, and what each of them may open by the workspace object with every command.
 * A person who isn't its owner gets the same tools over what they may open, and nothing that says there is more.
 *
 * An etag is `<row id>-<version>`, as the app's own is, so a write names the row it was read from and never lands on
 * another note that has taken the path since.
 */
import { isNotePath, withoutTextExtension } from "../../../../packages/shared/src/fileKinds.cjs";
import { DEFAULT_FOLDER, folderRole } from "../../../../packages/shared/src/folderRoles.cjs";
import { actorFor } from "../context/identity.js";
import { macWords, onMacWords } from "../http/ownMac.js";
import { isPlumbing, overrideFor } from "../privacy/engine.js";
import { renderStructure } from "../orient/render.js";
import { normalizePath, noteUrl } from "../notes/paths.js";
import { loadPrivacyState } from "../privacy/state.js";
import { hasScope, SCOPE_WRITE, writesAnywhere } from "../session.js";
import { macStore } from "../store/macStore.js";
import { MAC_ASLEEP, MAC_UNCERTAIN } from "../workspaceStore/ownMac.js";
import { toolArgumentRefusal } from "./advertised.js";
import { answerForm, answersFor, formLines, formProblem, newForm } from "./localForms.js";
import { checkEtagPlaces, bareEtag, placeAnswerEtags, placeEtag } from "./etagPlace.js";
import { toolCommentNote } from "./notes/comment.js";
import { addsToBody, checkShape, partEdit, withoutBlankPart, writesPart } from "./notes/writePart.js";
import { capBatch, capWhole } from "./notes/readCapped.js";
import { cutPart, partArgsRefusal, wantsPart } from "./notes/readPart.js";
import { toolListNoteVersions, toolReadNoteVersion, toolRestoreNoteVersion } from "./notes/versions.js";
import { shrinkRefusal, takePartialEtags } from "./partialEtag.js";
import { toolIsWriting } from "./registry.js";
import { toolError, toolText } from "./results.js";

const NOTES_AT_ONCE = 20;
const SNIPPETS = 5;
const HITS = 25;
const WORDS = 5;
/** Where the app's own Delete puts things on a computer (`deviceFiles.ts`). */
const TRASH = "trash";
/** Commands in flight for one call: the relay holds few, and another call may be running. */
const WIDTH = 6;

/** A refusal in words, thrown out of a handler. */
class Refused extends Error {}
/** The Mac did not do it, by the relay's own code. */
class MacSaidNo extends Error {
  constructor(code, detail) {
    super(code);
    this.code = code;
    this.detail = detail;
  }
}

const refuse = (words) => { throw new Refused(words); };
const nameOf = (path) => path.slice(path.lastIndexOf("/") + 1);
const parentOf = (path) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const etagOf = (node) => `${node.id}-${node.version}`;

function versionIn(etag) {
  const bare = bareEtag(etag);
  const cut = bare.lastIndexOf("-");
  const expected = Number(bare.slice(cut + 1));
  return cut > 0 && Number.isSafeInteger(expected) && expected > 0 ? { id: bare.slice(0, cut), expected } : null;
}

async function inTurns(items, run) {
  const answers = [];
  for (let at = 0; at < items.length; at += WIDTH) answers.push(...await Promise.all(items.slice(at, at + WIDTH).map(run)));
  return answers;
}

/** `path` as a tool names it, made plain; refused where no row could have it. */
function pathIn(value, what = "path") {
  const path = typeof value === "string" ? normalizePath(value) : null;
  if (!path || isPlumbing(path)) refuse(`invalid ${what}: pass the full path inside the workspace`);
  return path.replace(/\/+$/, "");
}

function notePath(value, what) {
  const path = pathIn(value, what);
  if (!isNotePath(path)) refuse(`invalid ${what ?? "path"}: only Markdown notes (.md) are kept on a computer`);
  return path;
}

const askBy = (run) => async (command) => {
  const response = await run(command);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new MacSaidNo(String(body?.error ?? "failed"), body ?? {});
  return body.result;
};

/** The Mac as rows: every answer is asked again, so nothing here can be stale. */
function rowsOn(hosted) {
  const { role } = hosted.target;
  const ask = askBy(hosted.run);
  const find = (path) => ask({ op: "find", path });
  const open = (id) => ask({ op: "read", id });
  const inside = (folder) => (folder === undefined ? {} : { folder });

  /** A folder's id, made with every folder above it that is missing. `undefined` is the top. */
  async function folder(path) {
    if (path === "") return undefined;
    const names = path.split("/");
    const ways = names.map((_, at) => names.slice(0, at + 1).join("/"));
    const held = await inTurns(ways, find);
    let parent;
    for (const [at, node] of held.entries()) {
      if (node !== null && node.kind !== "folder") refuse(`invalid path: ${ways[at]} is a note, not a folder`);
      parent = (node ?? await create(parent, names[at], "folder")).id;
    }
    return parent;
  }

  /** Private wherever it is made, as the Mac makes it. */
  const create = (parent, name, kind, markdown) => ask({
    op: "create", kind, name, private: true,
    ...(parent === undefined ? {} : { parent }), ...(kind === "note" ? { markdown } : {}),
  });

  /** As the app's own Delete: into the trash at the top, or, for an owner whose computer it isn't, by a command of its own. */
  async function discard(node) {
    try {
      const trash = await folder(TRASH);
      const held = (await ask({ op: "list", parent: trash })).map((row) => row.name);
      await ask({ op: "move", id: node.id, expected: node.version, parent: trash, name: freeName(node.path, held) });
    } catch (error) {
      if (!(error instanceof MacSaidNo) || error.code !== "forbidden") throw error;
      await ask({ op: "trash", id: node.id, expected: node.version });
    }
  }

  return {
    role, ask, answers: askBy(hosted.answers), close: askBy(hosted.close), find, open, folder, create, discard,
    notes: (text, under) => ask({ op: "query", ...(text === undefined ? {} : { text }), ...inside(under) }),
    top: () => ask({ op: "list" }),
  };
}

/** Who reads it once the workspace is in the cloud. An older Mac app doesn't say, and made everything private. */
const reachOf = (node) => (node.team === true ? "team" : "private");

/** One note as `read_note` answers it, `opened` beside it for the parts and etags cut from it. */
function asRead({ node, markdown }) {
  const result = toolText(`etag: ${etagOf(node)}\npath: ${node.path}\nvisibility: ${reachOf(node)}\n\n${markdown}`);
  return Object.defineProperty(result, "opened", { value: { path: node.path, text: markdown, noteId: node.id }, enumerable: false });
}

async function readAt(mac, value) {
  const node = await mac.find(pathIn(value));
  return node === null || node.kind !== "note" ? null : asRead(await mac.open(node.id));
}

/** One of the ordinary tools over the computer's notes. What the computer refused is thrown in its own terms. */
async function overStore(mac, target, about, run) {
  const store = macStore(mac, { actor: actorFor(target), about: normalizePath(about) });
  const { rules, overrides } = await loadPrivacyState(store);
  const answer = await run(store, "private", rules, overrides).catch((error) => {
    if (store.landed === null) throw store.failure ?? error;
    return null;
  });
  if (store.landed === null && store.failure !== null) throw store.failure;
  return { answer, landed: store.landed, overrides };
}

const visibilityLine = (overrides, path) => `visibility: ${overrideFor(overrides, path)}`;

/** A note's earlier saves, by the tools every workspace uses. */
async function versionsOf(mac, target, about, run) {
  // They may be from before the note was opened to anybody else, so the computer tells them to its owner alone.
  if (mac.role !== "owner") refuse("only the owner can see or restore a note's earlier versions in a workspace kept on a computer. Nothing was changed.");
  const versions = async (which) => await mac.ask({ op: "versions", ...which }).catch((error) => {
    // An older app, a second owner whose computer it isn't, or a connection without the private notes: all one answer.
    if (error instanceof MacSaidNo && error.code === "invalid_request") refuse("earlier versions are shown only to the person whose computer this is, over a connection that reaches their private notes, and need the newest Context app on that computer. Nothing was changed.");
    throw error;
  });
  return await overStore({ ...mac, versions }, target, about, run);
}

async function restoreNote(mac, args, { target }) {
  notePath(args.path);
  if (args.comment !== undefined || args.insert !== undefined || args.properties !== undefined) return toolError("restore takes only path: leave the rest out.");
  const { answer, landed, overrides } = await versionsOf(mac, target, args.path, (...over) => toolRestoreNoteVersion(...over, args));
  if (landed === null) return answer;
  return toolText([
    `restored ${bareEtag(args.restore)} as a new version.`, `written: ${landed.path} (etag ${landed.etag})`, visibilityLine(overrides, landed.path),
  ].join("\n"));
}

async function readNote(mac, args, { fetchCap, target }) {
  if (args.versions === true || given(args.version)) {
    const run = args.versions === true ? toolListNoteVersions : toolReadNoteVersion;
    return (await versionsOf(mac, target, pathIn(args.path), (...over) => run(...over, { ...args, path: pathIn(args.path) }))).answer;
  }
  const tooMany = partArgsRefusal(args);
  if (tooMany) return toolError(tooMany);
  const read = await readAt(mac, args.path);
  if (read === null) return toolError("not found");
  if (wantsPart(args)) return cutPart(read, args);
  return fetchCap && args.full !== true ? capWhole(read) : read;
}

async function readNotes(mac, { paths }, { fetchCap }) {
  if (!Array.isArray(paths) || paths.length === 0) return toolError("paths needs at least one note path: pass a list of note paths");
  if (paths.length > NOTES_AT_ONCE) return toolError(`a workspace on a computer opens at most ${NOTES_AT_ONCE} notes at a time; split them into smaller calls`);
  const asked = [...new Set(paths)];
  const reads = await inTurns(asked, async (path) => await readAt(mac, path));
  const content = reads.map((read, at) => ({ type: "text", text: read?.content[0].text ?? `path: ${asked[at]}\nerror: not found` }));
  const answer = reads.every((read) => read === null) ? { content, isError: true } : { content };
  Object.defineProperty(answer, "notesOpened", { value: reads.filter(Boolean).map((read) => read.opened), enumerable: false });
  return fetchCap ? capBatch(answer) : answer;
}

/** `fetch`, in OpenAI's answer shape. */
async function fetchNote(mac, { id }, { workspace }) {
  const read = await readAt(mac, id);
  if (read === null) return toolError("not found");
  const { path, text, noteId } = read.opened;
  const etag = placeEtag(/^etag: (.+)$/m.exec(read.content[0].text)[1], workspace, noteId);
  return toolText(JSON.stringify({ id: path, title: titleOf(path), text, url: noteUrl(path), metadata: { etag } }));
}

const titleOf = (path) => withoutTextExtension(nameOf(path));

async function underPrefix(mac, prefix) {
  if (prefix === undefined || prefix === "") return undefined;
  const node = await mac.find(pathIn(prefix, "prefix"));
  return node?.kind === "folder" ? node.id : null;
}

async function listNotes(mac, { prefix }) {
  const under = await underPrefix(mac, prefix);
  const notes = under === null ? [] : await mac.notes(undefined, under);
  return toolText(notes.length === 0 ? "(no visible notes under that prefix)" : notes.map((node) => node.path).sort((a, b) => a.localeCompare(b)).join("\n"));
}

/**
 * The best notes for `query`. The Mac finds a phrase, so several words are also asked one by one and a note holding
 * more of them comes first. A name counts as much as the whole phrase.
 */
async function findNotes(mac, query, prefix) {
  const phrase = query.trim();
  const under = await underPrefix(mac, prefix);
  if (phrase === "" || under === null) return [];
  const all = [...new Set(phrase.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean))];
  const telling = all.filter((word) => word.length > 2);
  const words = (telling.length > 0 ? telling : all).slice(0, WORDS);
  const [named, whole, ...each] = await inTurns([undefined, phrase, ...(all.length > 1 ? words : [])], (text) => mac.notes(text, under));
  const scored = new Map();
  const add = (node, points) => scored.set(node.id, { node, points: (scored.get(node.id)?.points ?? 0) + points });
  for (const node of named) {
    const name = nameOf(node.path).toLowerCase();
    const inName = words.filter((word) => name.includes(word)).length;
    if (inName > 0) add(node, inName === words.length ? WORDS + 1 : inName);
  }
  for (const node of whole) add(node, WORDS + 1);
  for (const found of each) for (const node of found) add(node, 1);
  const hits = [...scored.values()].sort((a, b) => b.points - a.points || a.node.path.localeCompare(b.node.path)).map(({ node }) => node);
  const bodies = await inTurns(hits.slice(0, SNIPPETS), (node) => mac.open(node.id).catch((error) => {
    // A note moved or removed since it was found has no snippet; a Mac that has gone has no answer.
    if (error instanceof MacSaidNo && error.code === "not_found") return null;
    throw error;
  }));
  return hits.map((node, at) => ({ path: node.path, snippets: snippetsOf(bodies[at]?.markdown ?? "", phrase, words) }));
}

function snippetsOf(text, phrase, words) {
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
  const holding = (wanted) => lines.filter((line) => line.toLowerCase().includes(wanted));
  const found = [...holding(phrase.toLowerCase()), ...words.flatMap(holding)];
  return [...new Set(found)].slice(0, 2).map((line) => line.slice(0, 200));
}

async function searchNotes(mac, { query, prefix }) {
  if (typeof query !== "string" || query === "") return toolError("query required");
  const hits = await findNotes(mac, query, prefix);
  if (hits.length === 0) {
    return toolText("(no matches)\n\nThis searched the words in the notes, not their meaning. Try the term the person would have typed, or call orient to see which folders exist.");
  }
  const shown = hits.slice(0, HITS);
  return toolText(
    `${hits.length} matching note${hits.length === 1 ? "" : "s"}${shown.length < hits.length ? ` — the ${shown.length} best shown` : ""}\n\n` +
      shown.map(({ path, snippets }) => `${path}\n${(snippets.length > 0 ? snippets : [titleOf(path)]).map((line) => `    ${line}`).join("\n")}`).join("\n\n"),
  );
}

async function searchForOpenAi(mac, { query, args }) {
  if (typeof query !== "string" || query === "") return toolError("query required");
  const hits = (await findNotes(mac, query, args?.prefix)).slice(0, HITS);
  return toolText(JSON.stringify({
    results: hits.map(({ path, snippets }) => ({ id: path, title: titleOf(path), text: (snippets.join(" … ") || titleOf(path)).slice(0, 400), url: noteUrl(path) })),
  }));
}

/** The folder map `orient` draws, from the rows at the top and every note's path. */
function surveyOf(top, notes) {
  const folders = new Map(top.filter((node) => node.kind === "folder").map((node) => [node.name, { prefix: `${node.name}/`, count: 0, children: new Map() }]));
  for (const { path } of notes) {
    const [first, second, ...rest] = path.split("/");
    const folder = folders.get(first);
    if (folder === undefined) continue;
    folder.count += 1;
    if (rest.length > 0) folder.children.set(second, (folder.children.get(second) ?? 0) + 1);
  }
  return {
    rootNotes: top.filter((node) => node.kind === "note").map((node) => ({ key: node.name })),
    folders: [...folders.values()].map(({ prefix, count, children }) => ({
      prefix, count, children: [...children].sort(([a], [b]) => a.localeCompare(b)).map(([name, held]) => ({ prefix: `${prefix}${name}/`, count: held })),
    })),
  };
}

async function orient(mac, args, { workspace, whose }) {
  const [top, notes] = await Promise.all([mac.top(), mac.notes()]);
  const front = top.find((node) => node.kind === "note" && node.name === "index.md");
  const page = front === undefined ? null : capWhole(asRead(await mac.open(front.id)));
  return toolText([
    `# ${workspace}, kept on ${whose}`,
    `${notes.length === 1 ? "1 note" : `${notes.length} notes`}. They live on that computer and answer while it is on and online.`,
    page === null ? "No front page here yet. `index.md` is where the person's own conventions go; offer to write one." : `## Front page (index.md)\n\n${page.content[0].text}`,
    `## Folders\n\n${renderStructure(surveyOf(top, notes))}`,
    `## What works here\n\n${WORKS} Pass context: "${workspace}" on every call.` +
      (args.about === undefined ? "" : ` There is no guide about "${String(args.about).slice(0, 60)}" for a workspace on a computer.`),
  ].join("\n\n"));
}

const conflict = (etag) => `conflict: note changed since you read it (current etag ${etag}); re-read and retry`;
const written = (path, node) => toolText(`written: ${path} (etag ${etagOf(node)})\nvisibility: ${reachOf(node)}`);

async function createNote(mac, path, content) {
  const parent = await mac.folder(parentOf(path));
  return written(path, await mac.create(parent, nameOf(path), "note", content));
}

const COMMENTED_ON = ["add", "reply", "resolve", "reopen", "delete"];

/**
 * A comment, by the tool every workspace uses, over the computer's notes (`store/macStore.js`). A comment is part of
 * its note's text, so it needs nothing the computer doesn't keep. Who follows a note and who was mentioned does.
 */
async function commentNote(mac, args, { target }) {
  notePath(args.path);
  const { action, mention } = args.comment ?? {};
  if (!COMMENTED_ON.includes(action)) refuse(`comment.action must be ${COMMENTED_ON.join(", ")} for a note on a computer. Following and muting don't work here yet.`);
  if (given(mention)) refuse("nobody is told about a comment on a note kept on a computer yet, so mention doesn't work here. Leave it out and tell them yourself.");
  const { answer, landed, overrides } = await overStore(mac, target, args.path, (...over) => toolCommentNote(...over, args));
  if (landed === null) return answer;
  // What the cloud says after a save (publishing, a form's answers file, a folder's statuses) isn't done here, so it isn't said.
  const { path, etag } = landed;
  const said = answer?.isError === true ? "" : (answer?.content[0].text ?? "");
  const about = said.split("\n").filter((line) => line.startsWith("comment: "));
  return toolText([
    `written: ${path} (etag ${etag})`, `visibility: ${overrideFor(overrides, path)}`,
    ...(about.length > 0 ? about : ["comment: saved; read the note for its thread"]),
    ...(action === "add" || action === "reply" ? ["Nobody is told about a comment on a note kept on a computer yet, even one it names."] : []),
  ].join("\n"));
}

/** A save, and then the answers file of each form in what was saved. That one failing never makes the save a failure. */
async function savedWithForms(mac, { target }, path, markdown, run) {
  const problem = formProblem(markdown);
  if (problem) return toolError(problem);
  const answer = await run();
  const saved = await mac.find(path);
  // Only an answer to somebody whose computer it isn't says `editable`. Gone again, nobody knows whose it is.
  const own = saved !== null && saved.editable === undefined;
  const store = macStore(mac, { actor: actorFor(target), makes: true, own });
  const { rules, overrides } = await loadPrivacyState(store);
  const lines = await formLines(store, rules, overrides, markdown, path, own);
  return lines.length === 0 ? answer : toolText([answer.content[0].text, ...lines].join("\n"));
}

async function createForm(mac, args, about) {
  const form = newForm(args);
  if (form.refusal) return form.refusal;
  const path = notePath(form.path);
  if (await mac.find(path) !== null) return toolError(`conflict: ${path} already exists; pick another path for the form.`);
  return await savedWithForms(mac, about, path, form.content, () => createNote(mac, path, form.content));
}

/** An answer, a change to one or a vote: by the tool every workspace uses, over the answers file on the computer. */
const formChange = (name) => async (mac, args, { target }) => {
  const path = notePath(args.path);
  const form = await mac.find(path);
  // Only an answer to somebody whose computer it isn't says `editable`. Its own owner opens and edits every note.
  const reader = form?.editable !== undefined;
  const { answer, landed } = await overStore(mac, target, args.path, async (store, scope, rules, overrides) => {
    if (reader) await answersFor(mac, store, overrides, { id: form.id, path });
    return await answerForm(name, store, reader ? "team" : scope, rules, overrides, args);
  }).catch((error) => {
    // An app from before it kept answers for somebody who can't open them.
    if (reader && error instanceof MacSaidNo && error.code === "invalid_request") refuse(NEEDS_NEWER);
    throw error;
  });
  if (landed === null) return answer;
  return answer === null || answer.isError ? toolText("saved. Nothing more could be said about it: read the form before answering again") : answer;
};
const NEEDS_NEWER = "this form can't take your answer yet: the computer that keeps it needs the newest Context app. Nothing was written; ask its owner to update it, or to share the form's answers file with you to edit.";

async function writeNote(mac, raw, about) {
  if (raw.restore !== undefined) return await restoreNote(mac, raw, about);
  if (raw.comment !== undefined) return await commentNote(mac, raw, about);
  const args = withoutBlankPart(raw);
  const path = notePath(args.path);
  const part = args.properties !== undefined || writesPart(args);
  if (args.summary !== undefined) return toolError("summary goes with comment here: a computer keeps no activity line. Nothing was written; leave it out.");
  const shape = part ? checkShape(args) : typeof args.content === "string" ? null : "content must be a string: call it again with the note's Markdown as text.";
  if (shape) return toolError(shape);
  const asked = args.expected_etag === undefined ? null : versionIn(args.expected_etag);
  // An etag names its row, so the note is opened by it: one question, and never another note at the same path.
  const id = asked?.id ?? (await mac.find(path))?.id;
  if (id === undefined) {
    if (args.expected_etag !== undefined) return toolError("conflict: note no longer exists; write again without expected_etag to recreate it");
    if (part && !addsToBody(args)) return toolError("not found");
    return await savedWithForms(mac, about, path, args.content, () => createNote(mac, path, args.content));
  }
  const held = await mac.open(id).catch((error) => {
    if (error instanceof MacSaidNo && ["not_found", "invalid_request"].includes(error.code)) return null;
    throw error;
  });
  if (held === null) return toolError("conflict: note no longer exists; write again without expected_etag to recreate it");
  const { node, markdown } = held;
  if (node.path !== path) return toolError(`conflict: the note you read is not at ${path} any more; read it again before you write`);
  if (node.kind !== "note") return toolError(`invalid path: that is a ${node.kind === "folder" ? "folder" : "file, not a note"}`);
  const current = etagOf(node);
  if (!part) {
    if (args.expected_etag === undefined) return toolError(`conflict: ${path} already exists (current etag ${current}); read it, then write with its etag as expected_etag`);
    if (asked === null || asked.expected !== node.version) return toolError(conflict(current));
    const shrunk = shrinkRefusal(path, markdown, args.content, args);
    if (shrunk) return toolError(shrunk);
    return await savedWithForms(mac, about, path, args.content, () => save(mac, path, node, args.content));
  }
  if (args.properties !== undefined && asked?.expected !== node.version) return toolError(conflict(current));
  const built = partEdit(markdown, { ...args, ...(args.expected_etag === undefined ? {} : { expected_etag: bareEtag(args.expected_etag) }) }, current);
  if (built.error) return toolError(built.error);
  if (built.unchanged) return toolText(built.unchanged);
  return await savedWithForms(mac, about, path, built.text, () => save(mac, path, node, built.text));
}

async function save(mac, path, node, markdown) {
  const saved = await mac.ask({ op: "save", id: node.id, expected: node.version, markdown }).catch((error) => {
    if (error instanceof MacSaidNo && error.code === "conflict") refuse("conflict: the note changed while this was being saved. Nothing was written; call it again.");
    throw error;
  });
  return written(path, { ...node, version: saved.version });
}

const NOT_RELINKED = "\nLinks to it in other notes were not changed.";

/** One move checked: the row, or the words that refuse it. Nothing has moved yet. */
async function checkMove(mac, { source, destination, expected_source_etag: etag }, kind) {
  const read = kind === "note" ? notePath : pathIn;
  const from = read(source, "source");
  const to = read(destination, "destination");
  if (from === to) refuse("source and destination are the same");
  if (to.startsWith(`${from}/`)) refuse("a folder can't be moved into itself");
  const [node, taken] = await Promise.all([mac.find(from), mac.find(to)]);
  if (node === null || node.kind !== kind) refuse(`not found: ${from}`);
  if (etag !== undefined && bareEtag(etag) !== etagOf(node)) refuse(conflict(etagOf(node)));
  if (taken !== null) refuse(`conflict: destination already exists: ${to}`);
  return { from, to, node };
}

async function relocate(mac, { from, to, node }) {
  const parent = await mac.folder(parentOf(to));
  return await mac.ask({ op: "move", id: node.id, expected: node.version, parent: parent ?? null, name: nameOf(to) });
}

async function moveOne(mac, args, kind) {
  const move = await checkMove(mac, args, kind);
  const end = kind === "folder" ? "/" : "";
  const line = `${move.from}${end} → ${move.to}${end}`;
  if (args.dry_run === true) return toolText(`preflight ok: 1 moves\n- ${line}`);
  const node = await relocate(mac, move);
  return toolText((kind === "folder" ? `moved folder: ${line}` : `moved: ${line} (etag ${etagOf(node)})\nvisibility: ${reachOf(node)}`) + NOT_RELINKED);
}

/** Several moves: all of them checked before the first one, then one by one. */
async function moveSeveral(mac, args, kind) {
  if (!Array.isArray(args.moves) || args.moves.length === 0) return toolError("moves needs at least one source and destination");
  const checked = await inTurns(args.moves, (move) => checkMove(mac, move ?? {}, kind));
  if (new Set(checked.map(({ to }) => to)).size !== checked.length) return toolError("conflict: two of those moves have the same destination");
  const lines = checked.map(({ from, to }) => `- ${from}${kind === "folder" ? "/" : ""} → ${to}${kind === "folder" ? "/" : ""}`);
  if (args.dry_run === true) return toolText(`preflight ok: ${checked.length} moves\n${lines.join("\n")}`);
  for (const [at, move] of checked.entries()) {
    try {
      await relocate(mac, move);
    } catch (error) {
      if (at === 0) throw error;
      refuse(`${wordsFor(error, "That workspace", mac.role)} ${at} of ${checked.length} had already moved:\n${lines.slice(0, at).join("\n")}`);
    }
  }
  return toolText(`moved ${kind}s: ${checked.length}\n${lines.join("\n")}${NOT_RELINKED}`);
}

/** The name `path` takes in a folder holding `taken`: its own, or the next numbered one. */
function freeName(path, taken) {
  let name = nameOf(path);
  for (let next = 2; taken.includes(name); next += 1) name = `${titleOf(path)} ${next}.md`;
  return name;
}

async function archiveNote(mac, args) {
  const top = await mac.top();
  const root = top.find((node) => node.kind === "folder" && folderRole(node.name) === "archive")?.name ?? DEFAULT_FOLDER.archive;
  const from = notePath(args.path);
  if (from.startsWith(`${root}/`)) return toolText("already archived");
  const folder = top.find((node) => node.name === root);
  const taken = (folder === undefined ? [] : await mac.ask({ op: "list", parent: folder.id })).map((node) => node.name);
  const name = freeName(from, taken);
  const move = await checkMove(mac, { source: from, destination: `${root}/${name}`, expected_source_etag: args.expected_etag }, "note");
  const node = await relocate(mac, move);
  return toolText(`archived: ${from} → ${move.to}\nvisibility: ${reachOf(node)}${NOT_RELINKED}`);
}

const PLACE = ["person_said", "mailbox", "context"];
const TOOLS = {
  orient: { run: orient, takes: null },
  search_notes: { run: searchNotes, takes: ["query", "prefix"], ignores: ["boost", "asker_text"] },
  search: { run: searchForOpenAi, takes: ["query", "args"] },
  list_notes: { run: listNotes, takes: ["prefix"] },
  read_note: { run: readNote, takes: ["path", "outline", "section", "lines", "full", "versions", "version"] },
  read_notes: { run: readNotes, takes: ["paths"] },
  fetch: { run: fetchNote, takes: ["id"] },
  write_note: { run: writeNote, takes: ["path", "content", "expected_etag", "expected_part_hash", "section", "edits", "insert", "properties", "replace", "comment", "summary", "restore"] },
  create_form: { run: createForm, takes: ["path", "responses", "id", "layout", "submit", "edit_own", "show_responses", "votes", "notify", "fields", "title", "intro"], ignores: ["summary"] },
  submit_form: { run: formChange("submit_form"), takes: ["path", "form_id", "values"] },
  update_submission: { run: formChange("update_submission"), takes: ["path", "form_id", "response_id", "values"] },
  retract_submission: { run: formChange("retract_submission"), takes: ["path", "form_id", "response_id"] },
  vote_form: { run: formChange("vote_form"), takes: ["path", "form_id", "response_id", "vote"] },
  move_note: { run: (mac, args) => moveOne(mac, args, "note"), takes: ["source", "destination", "expected_source_etag", "kind", "dry_run"] },
  move_folder: { run: (mac, args) => moveOne(mac, args, "folder"), takes: ["source", "destination", "kind", "dry_run"] },
  move_notes: { run: (mac, args) => moveSeveral(mac, args, "note"), takes: ["moves", "dry_run"] },
  move_folders: { run: (mac, args) => moveSeveral(mac, args, "folder"), takes: ["moves", "dry_run"] },
  archive_note: { run: archiveNote, takes: ["path", "expected_etag"] },
};

const WORKS = "orient, search, and reading, writing, commenting on, restoring, moving and archiving notes, and forms, work here. Sharing, mail and other apps don't.";

const given = (value) => value !== undefined && value !== null && value !== false;

export async function callOnMac(hosted, { name, args: raw, supplied, fetchCap }) {
  const { target } = hosted;
  const workspace = `@${String(target.workspaceSlug).toLowerCase()}`;
  if (!hosted.reachable) return toolError(onMacWords(workspace));
  const whose = target.role === "owner" ? "your computer" : "its owner's computer";
  // Somebody shared one note to edit in a workspace they otherwise read: the Mac says which that is.
  const mayEdit = hasScope(target, SCOPE_WRITE) || (target.role === "member" && target.grantScopes?.includes(SCOPE_WRITE));
  if (toolIsWriting(name) && !mayEdit) {
    return toolError(writesAnywhere(target)
      ? `permission denied: you have read-only access to ${workspace}.`
      : "permission denied: this connection holds a read-only grant. Reconnect the client with write access from the Context dashboard.");
  }
  const tool = Object.hasOwn(TOOLS, name) ? TOOLS[name] : null;
  if (tool === null) return toolError(`${workspace} is on ${whose}, and that isn't available there. ${WORKS}`);
  const badArguments = toolArgumentRefusal(name, supplied, target.scope);
  if (badArguments) return toolError(badArguments);
  const { args, refusal } = takePartialEtags(name, Object.fromEntries(Object.entries(raw).filter(([key]) => !PLACE.includes(key))));
  if (refusal) return toolError(refusal);
  const extra = tool.takes === null ? undefined : Object.keys(args).find((key) => given(args[key]) && !tool.takes.includes(key) && !tool.ignores?.includes(key));
  if (extra !== undefined) return toolError(`${workspace} is on ${whose}, where ${name} doesn't take "${extra}". Nothing was done. ${WORKS}`);
  // The version names its own row, so no lookup is needed to place it.
  const wrongPlace = await checkEtagPlaces(args, { workspace, store: null });
  if (wrongPlace) return toolError(wrongPlace);
  try {
    return placeAnswerEtags(await tool.run(rowsOn(hosted), args, { workspace, whose, fetchCap, target }), workspace);
  } catch (error) {
    if (!(error instanceof Refused) && !(error instanceof MacSaidNo)) throw error;
    return toolError(wordsFor(error, workspace, target.role));
  }
}

const FORM_ACTIONS = { submit: "submit_form", update: "update_submission", retract: "retract_submission", vote: "vote_form" };

/** Somebody answering a form in the app, by the tool an AI app would call: `{ ok, text }`, or null for no such action. */
export async function formFromApp(hosted, { action, args }) {
  if (!Object.hasOwn(FORM_ACTIONS, action ?? "") || args === null || typeof args !== "object" || Array.isArray(args)) return null;
  const answer = await callOnMac(hosted, { name: FORM_ACTIONS[action], args, supplied: args, fetchCap: false });
  return { ok: answer.isError !== true, text: answer.content[0].text };
}

function wordsFor(error, workspace, role) {
  if (error instanceof Refused) return error.message;
  if (!(error instanceof MacSaidNo)) throw error;
  switch (error.code) {
    case "conflict": return "conflict: something with that name is already there, or the note changed since it was read. Nothing was changed by this step; read it again and retry.";
    case "not_found": return "not found";
    case "forbidden": return "permission denied: you can't change that here. Nothing was changed by this step.";
    case "invalid_request": return "invalid path or text: the computer couldn't save that. Check the name, and the properties at the top of the note.";
    default: return macWords(workspace, error.code, { mac: error.detail.mac ?? null, seen: error.code !== MAC_ASLEEP || error.detail.seen === true }, role);
  }
}

/** What a move between workspaces refuses in, thrown by either end: `uncertain` is a step nobody can say happened. */
export class MoveRefused extends Error {
  constructor(words, { uncertain = false } = {}) {
    super(words);
    this.uncertain = uncertain;
  }
}

/** A computer's workspace as one end of a move to or from another (`moves/acrossComputer.js`). */
export function computerEnd(hosted) {
  const { target } = hosted;
  const name = `@${String(target.workspaceSlug).toLowerCase()}`;
  const mac = rowsOn(hosted);
  const step = (run) => async (...given) => {
    try {
      return await run(...given);
    } catch (error) {
      if (!(error instanceof Refused) && !(error instanceof MacSaidNo)) throw error;
      throw new MoveRefused(wordsFor(error, name, target.role), { uncertain: error.code === MAC_UNCERTAIN });
    }
  };
  return {
    name,
    read: step(async (path) => {
      const node = await mac.find(path);
      if (node === null || node.kind !== "note") refuse("not found");
      const held = await mac.open(node.id);
      return { node: held.node, text: held.markdown, etag: etagOf(held.node), tier: reachOf(held.node) };
    }),
    taken: step(async (path) => await mac.find(path) !== null),
    /**
     * Refuses what would be read by more people there. A note is private when its own owner makes it. What anybody else
     * makes is as open as the folder it goes in (`engine/src/people.rs` `Create`), and only the computer knows who that
     * is, so a private note doesn't go that way. Only an answer to somebody else says `editable`, and nobody else makes
     * anything at the top.
     */
    accepts: step(async (path, tier) => {
      const top = path.includes("/") ? await mac.find(path.split("/", 1)[0]) : null;
      if (tier !== "team" && top?.editable !== undefined) {
        refuse(`the note is private, and what you make in ${name} is open to everybody its folder is open to. Ask the person whose computer it is to move it`);
      }
    }),
    create: step(async (path, text) => {
      const node = await mac.create(await mac.folder(parentOf(path)), nameOf(path), "note", text);
      return { path, etag: etagOf(node), tier: reachOf(node) };
    }),
    trash: step(async ({ node }) => await mac.discard(node)),
  };
}

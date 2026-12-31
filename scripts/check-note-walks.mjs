#!/usr/bin/env node
/**
 * Nothing that answers a person or a bot goes through every note or file to find what it wants: it asks a table or an
 * index (Dev2, 2026-12-26: "should any part of the app every be scanning through notes not using a table?";
 * docs/decisions/observability/note-reads.md). What a project says (its status, owner, assignee, next step) comes from
 * the projects table.
 *
 * On 2026-12-25 a bot's check-in read about a million rows. `check-do-sqlite-scans.mjs` finds a statement that walks a
 * whole table, but not a walk of a partial index, and the index of live files is every note there is.
 *
 * A finding, in `apps/mcp/src` (comments left out):
 *
 *   - `files`: SQL that walks every live file (a plan step `SCAN ws_rows` on one of the live-file indexes);
 *   - `every`: a call that lists or loads the whole workspace: `filesUnder("")`, `listAllNoteKeys(…)`,
 *     `listAllKeys(store, "")`, `visibleEntries(…)` with no folders named, and the facts' own `notes()`;
 *   - `folder`: a listing of the files under the projects folder (`rows.filesUnder(`${root}/`)` where `root` is the
 *     workspace's projects folder, or a literal `projects/`);
 *   - `filter`: a whole file list narrowed to the projects folder (`.filter((key) => key.startsWith(`${projectsRoot}/`)`);
 *   - `sheets`: SQL that looks for `lifecycle.csv` among all file rows without their own index (`ws_rows_sheets`);
 *   - `facts`: SQL that looks for a front matter key in every note's facts (`FROM ws_facts … props LIKE`);
 *   - `list`: `projectList` asked without `index: "serve"`, which reads every note's facts.
 *
 * The walks already there are counted per file in `apps/mcp/note-walks-baseline.json`, which only shrinks: a new one
 * fails, and removing one fails until `--write` lowers the count. A job that does need every note (building the search
 * index, an export) carries `// note-walk-ok: <reason>` on its line or the line before. The project kinds leave out the
 * files that build the projects table.
 *
 * It reads source, so a walk written some other way gets past it. `apps/mcp/test/requestRows.workerd.test.mjs` counts
 * what the common requests really read, whatever the code looks like.
 *
 *   node scripts/check-note-walks.mjs
 *   node scripts/check-note-walks.mjs --list
 *   node scripts/check-note-walks.mjs --write
 *   node scripts/check-note-walks.mjs --self-test
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { scanRepo, scanSource } from "./check-do-sqlite-scans.mjs";
import { gatewayFolders } from "./gatewayFolders.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const BASELINE = join(ROOT, "apps/mcp/note-walks-baseline.json");
/** What runs inside the workspace object: its own files, and Projects' (`packages/projects/object/`). */
const PROJECTS = "packages/projects/object";
/** What builds the table reads the notes, so nothing else has to. */
const BUILDS_THE_TABLE = new Set(["projectIndex.js", "projectIdFacts.js", "projectSheets.js", "projectColumns.js", "projectRows.js"].map((name) => `${PROJECTS}/${name}`));
const MEANT = /\/\/\s*note-walk-ok\s*:\s*\S+/i;

/** The indexes that hold every live file, so a scan of one is a scan of every note. */
const EVERY_FILE = /^SCAN .*INDEX ws_rows_live_files(?:_at|_id)?\b/;

const LISTING = /\b(?:filesUnder|filesWithin)\s*\(/g;
/** The projects folder by its name, as the whole argument: a folder inside it is one project's, and fine. */
const PROJECTS_LITERAL = /^\s*(["'`])(?:1-)?projects\/?\1$/;
/** A name as the whole argument: `name`, `name + "/"`, `${name}/`. */
const WHOLE_NAME = /^\s*(?:`\$\{\s*([A-Za-z_$][\w$]*)\s*\}\/?`|([A-Za-z_$][\w$]*)(?:\s*\+\s*(["'`])\/\3)?)$/;
/** What gives a name the workspace's projects folder. */
const GIVES_ROOT = /projectsRoot|jobs\b[^;\n]*\bprojects\b/;

/** Where the bracket opened at `open` closes, in `code` (comments and strings blanked). */
function closing(code, open) {
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    if (code[i] === "(") depth++;
    else if (code[i] === ")" && --depth === 0) return i;
  }
  return code.length;
}

/** Whether `name`, as last given a value before `at`, is the projects folder. */
function isProjectsRoot(name, src, at) {
  if (/^projects?Root$/i.test(name)) return true;
  let given = null;
  for (const match of src.slice(0, at).matchAll(new RegExp(`\\b(?:const|let)\\s+${name.replace(/\$/g, "\\$&")}\\s*=([^;\\n]*)`, "g"))) given = match[1];
  return given !== null && GIVES_ROOT.test(given);
}

/** The first of a call's arguments, without brackets around it or an empty string joined to it: the same folder either way. */
function firstArgument(words) {
  const { code } = scanSource(words);
  let depth = 0;
  let end = 0;
  for (; end < code.length; end++) {
    if ("([{".includes(code[end])) depth++;
    else if (")]}".includes(code[end])) depth--;
    else if (code[end] === "," && depth === 0) break;
  }
  let first = words.slice(0, end).trim();
  for (let before = null; before !== first; ) {
    before = first;
    first = first.replace(/^(["'`])\1\s*\+\s*|\s*\+\s*(["'`])\2$/g, "").trim();
    if (first.startsWith("(") && closing(scanSource(first).code, 0) === first.length - 1) first = first.slice(1, -1).trim();
  }
  return first;
}

/** Whether `words`, a call's arguments that start at `at`, name the projects folder itself: `${root}/`, `projectsRoot`, or "projects/". */
function namesProjects(words, src, at) {
  const first = firstArgument(words);
  if (PROJECTS_LITERAL.test(first)) return true;
  const whole = WHOLE_NAME.exec(first);
  return whole !== null && isProjectsRoot(whole[1] ?? whole[2], src, at);
}

/**
 * Whether these fields ask for the project list from its index: `index: "serve"`, or a value worked out elsewhere (the
 * rollback switch, `projectIndexMode`). "off", "shadow" and nothing at all read every note's facts (`projectIdFacts.js`).
 */
function fromIndex(words) {
  const given = /\bindex\b\s*(?::\s*(?:(["'`])([^"'`]*)\1|([\w$.]+)))?/.exec(words);
  if (given === null) return false;
  if (given[1] !== undefined) return given[2] === "serve";
  return !["undefined", "null", "false"].includes(given[3]);
}

/** The findings not marked as meant, in line order. */
function notMeant(found, src) {
  const lines = src.split("\n");
  return found.filter(({ line }) => !MEANT.test(lines[line - 1] ?? "") && !MEANT.test(lines[line - 2] ?? "")).sort((a, b) => a.line - b.line);
}

/** Whether these arguments of `name` ask for the whole workspace. */
function asksForEverything(name, words) {
  if (name === "listAllNoteKeys") return true;
  if (name === "filesUnder") return /^\s*(?:$|(["'`])\1\s*(?:,|$))/.test(words);
  if (name === "listAllKeys") return /,\s*(["'`])\1\s*$/.test(words);
  // `visibleEntries(store, scope, rules, overrides, folders)`.
  return scanSource(words).code.split(",").length < 5;
}

/** Whether the plan step of a statement walks every live file. */
export const walksEveryFile = (steps) => steps.some((step) => EVERY_FILE.test(step));

/** Every walk in one file's text: `[{line, kind}]`. */
export function walksIn(src) {
  const { literals, code } = scanSource(src);
  const found = [];
  const add = (at, kind) => found.push({ line: src.slice(0, at).split("\n").length, kind });
  /** The words a call was passed, from the source; `match` ends at its opening bracket. */
  const passed = (match) => {
    const open = match.index + match[0].length - 1;
    return { from: open + 1, words: src.slice(open + 1, closing(code, open)) };
  };

  for (const match of code.matchAll(/(?<!function\s+)\b(filesUnder|listAllNoteKeys|listAllKeys|visibleEntries)\s*\(/g)) {
    const { words } = passed(match);
    // A method's own definition: its arguments are followed by a body.
    const after = code.slice(match.index + match[0].length + words.length + 1);
    if (!/^\s*\{/.test(after) && asksForEverything(match[1], words)) add(match.index, "every");
  }
  for (const match of code.matchAll(/(?<![.\w$])(?<!function\s+)notes\(\)/g)) add(match.index, "every");
  for (const match of code.matchAll(LISTING)) {
    const { from, words } = passed(match);
    // Its own definition takes a parameter named as it likes; only a call names a folder.
    if (namesProjects(words, src, from)) add(match.index, "folder");
  }
  for (const match of code.matchAll(/\.filter\s*\(/g)) {
    const { from, words } = passed(match);
    const starts = /\.startsWith\s*\(([^)]*)\)/.exec(words);
    if (starts !== null && namesProjects(starts[1], src, from)) add(match.index, "filter");
  }
  for (const match of code.matchAll(/\.projectList\s*(?:\?\.\s*)?\(/g)) {
    if (!fromIndex(passed(match).words)) add(match.index, "list");
  }
  for (const { index, end, parts } of literals) {
    const text = parts.join(" ");
    if (/\bask\s*:\s*$/.test(src.slice(Math.max(0, index - 12), index)) && text === "projectList") {
      if (!fromIndex(src.slice(code.lastIndexOf("{", index), index) + src.slice(end, end + code.slice(end).indexOf("}") + 1))) add(index, "list");
    }
    if (!/^\s*(?:SELECT|WITH)\b/i.test(text)) continue;
    if (/\bws_rows\b/.test(text) && /lifecycle\.csv/i.test(text) && !/INDEXED BY ws_rows_sheets/.test(text)) add(index, "sheets");
    if (/\bFROM\s+ws_facts\b/i.test(text) && /\bprops\s+LIKE\b/i.test(text)) add(index, "facts");
  }
  return notMeant(found, src);
}

function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(join(dir, entry.name)) : /\.(?:js|mjs)$/.test(entry.name) ? [join(dir, entry.name)] : []));
}

function survey() {
  const found = {};
  const statements = scanRepo(ROOT).partials.filter(({ steps }) => walksEveryFile(steps));
  for (const file of gatewayFolders(ROOT).flatMap((folder) => files(join(ROOT, folder)))) {
    const path = relative(ROOT, file).split("\\").join("/");
    const src = readFileSync(file, "utf8");
    const sql = statements.filter((each) => each.file === path).map(({ line }) => ({ line, kind: "files" }));
    const walks = notMeant([...walksIn(src).filter(({ kind }) => kind === "every" || !BUILDS_THE_TABLE.has(path)), ...sql], src);
    if (walks.length > 0) found[path] = walks;
  }
  return found;
}

/** What is wrong with these walks, held to that baseline: `{over: [path], under: [path]}`. */
export function compare(found, allowed) {
  const paths = [...new Set([...Object.keys(found), ...Object.keys(allowed)])].sort();
  const count = (path) => found[path]?.length ?? 0;
  return { over: paths.filter((path) => count(path) > (allowed[path] ?? 0)), under: paths.filter((path) => count(path) < (allowed[path] ?? 0)) };
}

const INSTEAD = `Ask a table or an index for just the rows wanted. A partial index holds only the notes of one kind (ws_rows_abouts,
ws_rows_sheets), and ws_links holds what links where. What a project says is in the projects table, in the workspace object:
  store.facts.projectRows({ open }, sees)               every project, or the unfinished ones
  store.facts.projectRowsFor({ ids, paths }, sees)      named projects
A row has the project's status, owner, assignee, builder, area, priority, due, look_again, ask, next step and more.
Both answer null while the table can't be sure; docs/decisions/observability/note-reads.md says what to do then.
A job that needs every note carries "// note-walk-ok: <reason>" on the line before it.`;

function selfTest() {
  const kinds = (src) => walksIn(src).map(({ kind }) => kind).join();
  const cases = [
    ["the check-in's own walk", "const root = projectsRoot();\nconst listed = rows.filesUnder(`${root}/`).filter((row) => isAbout(row.path));", "folder"],
    ["the folder by its job", "const home = store.facts.jobs({}).jobs.projects;\nrows.filesUnder(home + '/');", "folder"],
    ["the folder by name", 'rows.filesUnder("projects/")', "folder"],
    ["the area page's walk", "const fronts = entries.filter(({ key }) => key.startsWith(`${projectsRoot}/`) && front(key));", "filter"],
    ["every path, for the sheets", `sql.exec("SELECT path FROM ws_rows WHERE gone = 0 AND path LIKE '%/lifecycle.csv'")`, "sheets"],
    ["every note's facts", "sql.exec(`SELECT key FROM ws_facts WHERE props LIKE '%\"assignee\":%'`)", "facts"],
    ["the project list the old way", "store.facts.projectList({}, sees).projects", "list"],
    ["the same from the gateway", 'client.facts({ ask: "projectList", label, ...judged })', "list"],
    ["the list with its index off", 'facts.projectList({ index: "off" }, sees);\nfacts.projectList({ index: "shadow" }, sees);\nfacts.projectList({ index: undefined }, sees);\nclient.facts({ ask: "projectList", index: "off" });', "list,list,list,list"],
    ["one project's own folder", 'rows.filesUnder("projects/one/");\nrows.filesUnder(`${projectsRoot}/one/`);\nrows.filesUnder(projectsRoot + "/" + name);\nkeys.filter((key) => key.startsWith(`${projectsRoot}/${name}/`));', ""],
    ["the folder and where to start", 'rows.filesUnder(`${projectsRoot}/`, cursor);\nrows.filesUnder(projectsRoot);\nrows.filesUnder("projects/", cursor);', "folder,folder,folder"],
    ["the folder dressed up", 'rows.filesUnder(("projects/"));\nrows.filesUnder("projects/" + "");\nrows.filesUnder((`${projectsRoot}/`), cursor);\nrows.filesUnder("" + (projectsRoot + "/"));', "folder,folder,folder,folder"],
    ["one project's folder, dressed up", 'rows.filesUnder(("projects/one/"));\nrows.filesUnder(("projects/") + name);\nrows.filesUnder((projectsRoot + "/") + (name));', ""],
    ["two in one file", 'rows.filesUnder("projects/");\nfacts.projectList({ label }, sees);', "folder,list"],
    ["the whole tree", 'rows.filesUnder("", cursor);\nrows.filesUnder();\nawait listAllKeys(store, "");\nawait listAllNoteKeys(store)', "every,every,every,every"],
    ["every entry a reader sees", "const entries = await visibleEntries(store, scope, rules, overrides);", "every"],
    ["the entries of some folders", "await visibleEntries(store, scope, rules, overrides, [areasRoot]);", ""],
    ["every note's facts row", "function notes() { return 1; }\nconst byPath = notes();\nthing.notes();", "every"],
    ["one folder of keys", "await listAllKeys(store, `${folder}/`);\nexport async function listAllKeys(store, prefix) {}", ""],
    ["another folder", "const root = areasRoot();\nrows.filesUnder(`${root}/people/`)", ""],
    ["the same name for another folder later", "const root = projectsRoot();\nuse(root);\nfunction b() {\n  const root = areasRoot();\n  rows.filesUnder(`${root}/`);\n}", ""],
    ["the sheets' own index", `sql.exec("SELECT path FROM ws_rows INDEXED BY ws_rows_sheets WHERE lower(substr(path, -13)) = 'lifecycle.csv'")`, ""],
    ["the list from the index", 'facts.projectList({ index: "serve", sheets: false }, sees); client.facts({ ask: "projectList", index: mode }); client.facts({ index: "serve", ask: "projectList" })', ""],
    ["the table", "facts.projectRows({ open: true }, sees)", ""],
    ["a comment", "// rows.filesUnder(\"projects/\") read every note\nconst a = 1;", ""],
    ["one that is meant", '// note-walk-ok: the export copies every file\nrows.filesUnder("projects/");', ""],
    ["no reason given", '// note-walk-ok:\nrows.filesUnder("projects/");', "folder"],
  ];
  const wrong = cases.filter(([, src, want]) => kinds(src) !== want).map(([name, src, want]) => `${name}: found "${kinds(src)}", not "${want}"`);
  const plans = [["SCAN ws_rows USING INDEX ws_rows_live_files"], ["SCAN r USING COVERING INDEX ws_rows_live_files_id (ws_rows)"], ["SCAN ws_rows USING INDEX ws_rows_sheets"], ["SEARCH ws_rows USING INDEX ws_rows_live_files (path>?)"]].map(walksEveryFile).join();
  if (plans !== "true,true,false,false") wrong.push(`the plans: ${plans}`);
  const one = { "a.js": [{ line: 1, kind: "folder" }] };
  const held = [compare(one, {}).over, compare(one, { "a.js": 1 }).over, compare({}, { "a.js": 1 }).under].map((paths) => paths.length).join();
  if (held !== "1,0,1") wrong.push(`the baseline: ${held}, not 1,0,1`);
  if (wrong.length > 0) {
    console.error(`check-note-walks self-test: FAIL\n  ${wrong.join("\n  ")}`);
    process.exit(1);
  }
  console.log("check-note-walks self-test: PASS");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const flags = new Set(process.argv.slice(2));
  if (flags.has("--self-test")) {
    selfTest();
  } else {
    const found = survey();
    const baseline = JSON.parse(readFileSync(BASELINE, "utf8"));
    const { over, under } = compare(found, baseline.walks);
    const shown = (path) => (found[path] ?? []).map(({ line, kind }) => `  ${path}:${line} (${kind})`).join("\n");
    if (flags.has("--list")) {
      for (const path of Object.keys(found).sort()) console.log(shown(path));
      process.exit(0);
    }
    if (over.length > 0) {
      console.error(`check-note-walks: FAIL\nMore code goes through the workspace's notes than before:\n${over.map((path) => `${shown(path)}\n  allowed in this file: ${baseline.walks[path] ?? 0}`).join("\n")}\n\n${INSTEAD}`);
      process.exit(1);
    }
    if (under.length > 0 && flags.has("--write")) {
      baseline.walks = Object.fromEntries(Object.keys(found).sort().map((path) => [path, found[path].length]));
      writeFileSync(BASELINE, `${JSON.stringify(baseline, null, 2)}\n`);
    } else if (under.length > 0) {
      console.error(`check-note-walks: FAIL\nFewer walks than the baseline allows, which is good. Lower it: node scripts/check-note-walks.mjs --write\n  ${under.join("\n  ")}`);
      process.exit(1);
    }
    console.log(`check-note-walks: PASS (${Object.values(found).flat().length} left in ${Object.keys(found).length} files)`);
  }
}

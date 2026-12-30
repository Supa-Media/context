"use strict";

/**
 * The one starter note a new personal workspace opens with: "Start here", which says what the space and its five
 * folders are for (Dev2, 2026-12-29: "the only note that should be here is the guide").
 *
 * From 2026-12-10 to 2026-12-29 a new workspace also opened with three notes to write in: "What I'm working on",
 * "People" and "Ask Tex" (SUPA-205). Nobody is given those any more. Whoever has them keeps them, working as they
 * did, so their words stay here: the app knows them by these paths, and the gateway still fills an untouched pair
 * from the person's own about note (`apps/mcp/src/notes/starterFill.js`).
 *
 * Each starter is a regular note at the workspace's root: the person may edit, move or delete it like any other.
 * Its front matter names it a starter and which words it carries (`starter: web` or `starter: tex`), which is what
 * the app reads to show the plain status line under the title, and what the fill reads to know a note is still a
 * starter. Nothing else marks it.
 *
 * Read by the control plane (laying the notes down), the gateway (the Tex fill) and the app (the status line), so it
 * is CommonJS with its types beside it, as `flags.cjs` is.
 */

const { bodyStart, itemOf } = require("./texContract/aboutLines.cjs");

const STARTER_FLAG = "notes.starter-notes";

/** The front matter key, and its two values. */
const STARTER_KEY = "starter";
const STARTER_KINDS = Object.freeze(["web", "tex"]);

const WELCOME = "Start here";
const WORK = "What I'm working on";
const PEOPLE = "People";
const ASK = "Ask Tex";

/** Every starter there has been; only the first is laid now (`starterFiles`). `path` is its key at the workspace's root. */
const STARTERS = Object.freeze([
  Object.freeze({ id: "welcome", title: WELCOME, path: `${WELCOME}.md` }),
  Object.freeze({ id: "work", title: WORK, path: `${WORK}.md` }),
  Object.freeze({ id: "people", title: PEOPLE, path: `${PEOPLE}.md` }),
  Object.freeze({ id: "ask", title: ASK, path: `${ASK}.md` }),
]);

/** The status line under each starter's title. */
const STATUS = Object.freeze({
  web: Object.freeze({ welcome: "Starter note", work: "Starter note", people: "Starter note", ask: "Starter note" }),
  tex: Object.freeze({
    welcome: "Starter note",
    work: "Starter note · from your chats with Tex",
    people: "Starter note · from your chats with Tex",
    ask: "Starter note",
  }),
});

/**
 * "Start here", the same for every sign-up. It names the five standard folders as the sidebar draws them, so it is
 * laid only beside that layout (`starterFiles`). Short on purpose: a new person reads it once and trashes it.
 */
const WELCOME_BODY = `This is your space for notes: what you're working on, the people you know, and anything you want to remember. The AI apps you connect can read them, so you don't have to repeat yourself. Notes are private until you share them.

## Your folders

- **Inbox**: anything you haven't sorted yet.
- **Projects**: things with a finish line, like a trip or a launch.
- **Areas**: things you keep up, like health, family or money.
- **Resources**: things to look up later, like recipes or guides.
- **Archive**: what you've finished.

## Where to begin

Make a note with what's on your plate this week, one line each. Then ask Tex, your built-in assistant, about it.

## When you're done

This note is only here to help you start. Edit it or move it to trash any time.
`;

/** The first line of each of the older three, exactly as they were laid. Links name the other starters by title. */
const FIRST_LINE = Object.freeze({
  web: Object.freeze({
    work: "Put what is on your plate this week here, one line each. Tex reads this note when you ask it something.",
    people: "The people you work with, one line each: who they are and what you do together.",
    ask: `Ask Tex anything about your notes. It reads [[${WORK}]] and [[${PEOPLE}]] first, so the more they hold, the better it answers.`,
  }),
  tex: Object.freeze({
    work: "What you have told Tex so far. Change anything that is wrong.",
    people: "The people you have mentioned to Tex.",
    ask: `Ask Tex anything about your notes. It already knows what is in [[${WORK}]] and [[${PEOPLE}]].`,
  }),
});

/** The web starters' empty-line hints, which the app shows in place of an empty item. */
const PLACEHOLDER = Object.freeze({ work: "Something you are working on", people: "A name, and what you do together" });

/** The button the Ask Tex starter carries. */
const ASK_BUTTON = "Ask Tex";

/** At most this many lines a fill puts in one starter. */
const MAX_FILL_LINES = 12;

function frontMatter(kind) {
  return `---\n${STARTER_KEY}: ${kind}\n---\n`;
}

/** One line of a list item, made safe to sit in Markdown: one line, no leading list or heading marks, bounded. */
function cleanItem(text) {
  if (typeof text !== "string") return "";
  let one = text.replace(/[\u0000-\u001F\u007F]+/g, " ").replace(/\s+/g, " ").trim();
  // Leading list, task, heading and quote marks, however many are stacked.
  for (let before = ""; before !== one; ) {
    before = one;
    one = one.replace(/^(?:[-*+]\s+(?:\[[ xX]\]\s*)?|\d+[.)]\s+|#+\s+|>\s*)/, "").trim();
  }
  return one.length > 200 ? `${one.slice(0, 199)}…` : one;
}

/**
 * One starter's Markdown. `items` fills the list (a Tex sign-up's own facts); without any, the list has one empty
 * line for the person to type into.
 */
function renderStarter(id, kind, items = []) {
  if (!STARTER_KINDS.includes(kind)) throw new Error(`unknown starter kind: ${kind}`);
  if (id === "welcome") return `${frontMatter(kind)}${WELCOME_BODY}`;
  const first = FIRST_LINE[kind][id];
  if (first === undefined) throw new Error(`unknown starter: ${id}`);
  const lines = items.map(cleanItem).filter((line) => line !== "").slice(0, MAX_FILL_LINES);
  const body = [first, ""];
  if (id === "work") body.push(...(lines.length > 0 ? lines.map((line) => `- [ ] ${line}`) : ["- [ ] "]));
  if (id === "people") body.push(...(lines.length > 0 ? lines.map((line) => `- ${line}`) : ["- "]));
  return `${frontMatter(kind)}${body.join("\n").replace(/\n+$/, "")}\n`;
}

/**
 * What a new workspace is laid out with: "Start here", and nothing else. A layout of the person's own folders gets
 * no note, because this one would describe folders that are not there.
 */
function starterFiles(kind, { standardFolders }) {
  return STARTERS.filter((starter) => standardFolders && starter.id === "welcome").map((starter) => ({ key: starter.path, body: renderStarter(starter.id, kind) }));
}

/** The starter kind a note's text carries in its front matter (`web` or `tex`), or null for any other note. Any line ends. */
function starterKindOf(raw) {
  if (typeof raw !== "string") return null;
  const text = raw.replace(/\r\n?/g, "\n");
  if (!text.startsWith("---\n")) return null;
  const end = text.indexOf("\n---", 4);
  if (end === -1) return null;
  const match = new RegExp(`^${STARTER_KEY}:\\s*(\\w+)\\s*$`, "m").exec(text.slice(4, end));
  const kind = match?.[1];
  return kind !== undefined && STARTER_KINDS.includes(kind) ? kind : null;
}

/** Which starter `path` is (`welcome`, `work`, `people`, `ask`), or null. Only the root paths count. */
function starterIdOf(path) {
  return STARTERS.find((starter) => starter.path === path)?.id ?? null;
}

/** A note's text split at its front matter: the block (with its closing line) and the body after it. */
function splitFrontMatter(text) {
  const normal = String(text).replace(/\r\n?/g, "\n");
  if (!normal.startsWith("---\n")) return { head: "", body: normal };
  const end = normal.indexOf("\n---", 4);
  if (end === -1) return { head: "", body: normal };
  const close = normal.indexOf("\n", end + 4);
  const cut = close === -1 ? normal.length : close + 1;
  return { head: normal.slice(0, cut), body: normal.slice(cut) };
}

/** Line ends and trailing blank space are the store's, not the person's: an editor may drop them. */
const plainBody = (value) => value.replace(/[ \t]+$/gm, "").replace(/\s+$/, "");

/**
 * Whether `text` is a Tex starter still as it was laid down: `starter: tex` in its front matter, and a body that is
 * still the first line and the one empty item. The store may add front matter of its own (the note's dates), which
 * is not the person's edit; any change to the body is. Only such a note is ever filled, so a fill never touches a
 * word the person wrote.
 */
function isUntouchedTexStarter(id, text) {
  if ((id !== "work" && id !== "people") || typeof text !== "string") return false;
  if (starterKindOf(text) !== "tex") return false;
  return plainBody(splitFrontMatter(text).body) === plainBody(splitFrontMatter(renderStarter(id, "tex")).body);
}

/** `current` (an untouched Tex starter) filled with `items`: its own front matter kept, the body rewritten. */
function filledStarter(id, current, items) {
  const { head } = splitFrontMatter(current);
  const { body } = splitFrontMatter(renderStarter(id, "tex", items));
  return `${head || frontMatter("tex")}${body}`;
}

/**
 * Which starter an about note's section feeds, by its heading: what the person is working on, or the people in
 * their life. Any other section (who they are, money, food, how Tex should answer) feeds neither.
 */
const WORK_HEADING = /^(?:work|working on|projects?|goals?|plans?|this week|to ?dos?|tasks?|school|studies)\b/i;
const PEOPLE_HEADING = /^(?:people|family|friends|contacts|relationships?|team|colleagues|kids|children)\b/i;

/** Sources that are the person's own words. "Tex noticed" and "<someone> said so" are not, and never fill a starter. */
const OWN_WORDS = new Set(["You said so", "From your texts"]);

/**
 * The lines a Tex sign-up's starters are filled with, from that person's own about note (`tex/about.md`): each
 * item under a work heading or a people heading, in the person's own words only, without its source marker.
 */
function starterFillFromAbout(aboutText) {
  const fill = { work: [], people: [] };
  if (typeof aboutText !== "string") return fill;
  const lines = aboutText.replace(/^\uFEFF/, "").split("\n");
  let section = null;
  for (let i = bodyStart(lines); i < lines.length; i++) {
    const heading = /^#{2,6}\s+(.+?)\s*#*\s*$/.exec(lines[i].trim());
    if (heading) {
      section = WORK_HEADING.test(heading[1]) ? "work" : PEOPLE_HEADING.test(heading[1]) ? "people" : null;
      continue;
    }
    if (section === null) continue;
    const item = itemOf(lines[i]);
    if (item === null || item.bullet === "" || !OWN_WORDS.has(item.source)) continue;
    const text = cleanItem(item.text);
    if (text !== "" && fill[section].length < MAX_FILL_LINES) fill[section].push(text);
  }
  return fill;
}

module.exports = {
  starterFillFromAbout,
  STARTER_FLAG,
  STARTER_KEY,
  STARTER_KINDS,
  STARTERS,
  STATUS,
  FIRST_LINE,
  PLACEHOLDER,
  ASK_BUTTON,
  MAX_FILL_LINES,
  renderStarter,
  starterFiles,
  starterKindOf,
  starterIdOf,
  isUntouchedTexStarter,
  filledStarter,
};

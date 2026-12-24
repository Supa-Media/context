/**
 * Mail between three or more, bots and people alike, one named group note each (Dev2, 2026-12-16: "groups should just be created when
 * there's three or more ... force the bots to name the group before sending a first message ... we still store the ID
 * in the front matter somewhere. But the name of ... the note should be the group name"; `docs/decisions/note-mail.md`).
 *
 * Two bots keep their pair note (`botPairs.js`). Three or more write in `inbox/mail/groups/<group-name>.md`, named by
 * whoever starts it, with the group's id and members in its front matter. A member is a bot, by its mail name, or a
 * person, by their `@handle` (Seyi, 2026-12-24: people as well as bots; `docs/decisions/note-mail-groups.md`):
 *
 *   ---
 *   group: g-1a2b3c4d
 *   name: CI fallback while Actions is blocked
 *   members: ["@ada", antigravity, grok-bot]
 *   ---
 *
 * Pure: paths, names and the note's text. Nothing here reads or writes a note.
 */

import mail from "../../../../packages/shared/src/mail.cjs";

const { mailName } = mail;

/** The folder group notes live in. */
export const GROUP_FOLDER = "inbox/mail/groups";
/** The fewest a group is started with: two is a pair note. */
export const GROUP_MIN = 3;
/** The most members one group names. */
export const GROUP_MAX = 12;
/** The longest group name, in characters. */
export const GROUP_NAME_MAX = 80;
const SLUG_MAX = 60;
const GROUP_NOTE = /^inbox\/mail\/groups\/([a-z0-9]+(?:-[a-z0-9]+)*)\.md$/;

/** The note name for a group's name: lower case words joined by dashes, or null when nothing usable is left. */
export function groupSlug(name) {
  if (typeof name !== "string") return null;
  const slug = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SLUG_MAX)
    .replace(/-+$/g, "");
  return slug === "" ? null : slug;
}

const folded = (name) => name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
/** Whether a name loses letters when it is made a note's name: one in another alphabet, whole or in part. */
export const losesLetters = (name) => /[^\u0000-\u007f]/.test(folded(name).replace(/[^\p{L}\p{N}]/gu, ""));
/** Whether two groups' names are one name. What the note's name keeps settles it, unless either loses letters there. */
export const sameGroupName = (one, other) => (losesLetters(one) || losesLetters(other) ? folded(one) === folded(other) : groupSlug(one) === groupSlug(other));

/** The group note for a slug. */
export const groupPath = (slug) => `${GROUP_FOLDER}/${slug}.md`;

/** Whether `path` is a group note. */
export const isGroupNote = (path) => typeof path === "string" && GROUP_NOTE.test(path);

/** Whether a member is a person, by their `@handle`. */
export const isPersonMember = (name) => /^@[a-z0-9][a-z0-9._-]{0,63}$/.test(name);

/** One member as a group keeps it: a person's `@handle` in lower case, or a bot's mail name; null for a role, everyone or no name. */
export function groupMember(name) {
  const raw = typeof name === "string" ? name.trim() : "";
  if (raw.startsWith("@")) return isPersonMember(raw.toLowerCase()) ? raw.toLowerCase() : null;
  if (/^role\s*:/i.test(raw)) return null;
  const each = mailName(raw);
  return !each || each === mail.EVERYONE ? null : each;
}

/** A group's members, sorted and distinct, or null when any is neither a bot's mail name nor a person's handle. */
export function groupMembers(names) {
  if (!Array.isArray(names)) return null;
  const out = new Set();
  for (const name of names) {
    const each = groupMember(name);
    if (each === null) return null;
    out.add(each);
  }
  return [...out].sort();
}

const FRONT = /^---\n([\s\S]*?)\n---(?:\n|$)/;
const frontOf = (text) => (typeof text === "string" ? (FRONT.exec(text)?.[1] ?? "") : "");

/** Whether a note's text is a group's: its front matter gives it a group id. */
export const isGroupText = (text) => /^group:[ \t]*g-/m.test(frontOf(text));

/** The name a group note's front matter gives it, or null. */
export function groupNameOf(text) {
  const raw = /^name:[ \t]*(\S.*?)[ \t]*$/m.exec(frontOf(text))?.[1];
  if (raw === undefined) return null;
  if (!raw.startsWith('"')) return raw.replace(/^'(.*)'$/, "$1");
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/** The members a group note's front matter names, sorted; [] when it names none. */
export function groupMembersOf(text) {
  const front = frontOf(text);
  const flow = /^members:[ \t]*\[([^\]\n]*)\][ \t]*$/m.exec(front);
  if (flow) return groupMembers(flow[1].split(",").map((each) => each.trim().replace(/^["']|["']$/g, "")).filter(Boolean)) ?? [];
  const block = /^members:[ \t]*\n((?:[ \t]*-[ \t]*\S.*\n?)+)/m.exec(front);
  if (block) return groupMembers(block[1].split("\n").map((line) => line.replace(/^[ \t]*-[ \t]*/, "").trim().replace(/^["']|["']$/g, "")).filter(Boolean)) ?? [];
  return [];
}

/** A group id: `g-` and eight hex digits, from a seed when one is given (a migrated thread's id), else random. */
export function groupId(seed = null) {
  if (typeof seed === "string" && seed !== "") {
    let hash = 2166136261;
    for (let index = 0; index < seed.length; index += 1) hash = Math.imul(hash ^ seed.charCodeAt(index), 16777619);
    return `g-${(hash >>> 0).toString(16).padStart(8, "0")}`;
  }
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  return `g-${[...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

const listed = (members) => (members.length <= 2 ? members.join(" and ") : `${members.slice(0, -1).join(", ")} and ${members[members.length - 1]}`);
const quoted = (text) => JSON.stringify(text);
/** A handle is quoted: YAML reads a bare `@` as an error. */
const membersLine = (members) => `members: [${members.map((each) => (each.startsWith("@") ? quoted(each) : each)).join(", ")}]`;
const between = (members) => `Mail between ${listed(members)}.`;

/** A name made from who is in the group, for one nobody named: "Marlow, Quill and @ada", cut to the longest a name may be. */
export function groupNameFrom(shown) {
  const name = listed(shown);
  if (name.length <= GROUP_NAME_MAX) return name;
  let kept = shown.length - 1;
  while (kept > 1 && `${shown.slice(0, kept).join(", ")} and ${shown.length - kept} more`.length > GROUP_NAME_MAX) kept -= 1;
  return `${shown.slice(0, kept).join(", ")} and ${shown.length - kept} more`.slice(0, GROUP_NAME_MAX);
}

/** A new group note's text: its front matter, heading and who is in it, and the mail lines when there are any. */
export function groupNoteText({ id, name, members, lines = [], from = [], on = null }) {
  const head = `---\ngroup: ${id}\nname: ${quoted(name)}\n${membersLine(members)}\n---\n# ${name}\n\n${between(members)}\n`;
  const said = from.length ? `\nMoved${on ? ` on ${on}` : ""} from ${from.map((path) => `[[${path}]]`).join(" and ")}.\n` : "";
  return lines.length ? `${head}${said}\n\`\`\`mail\n${lines.join("\n")}\n\`\`\`\n` : `${head}${said}`;
}

/**
 * A group note's text with another name or other members: its front matter, and the heading and "Mail between" line
 * where they still say what the front matter did. Its mail and anything else written in it stay as they are. Null for
 * a note whose front matter names no group's members.
 */
export function regrouped(text, { name, members }) {
  const front = FRONT.exec(text ?? "");
  const was = { name: groupNameOf(text), members: groupMembersOf(text) };
  if (front === null || was.members.length === 0) return null;
  let head = front[1].replace(/^members:[ \t]*(?:\[[^\]\n]*\][ \t]*$|\n(?:[ \t]*-[ \t]*\S.*(?:\n|$))+)/m, (held) => `${membersLine(members)}${held.endsWith("\n") ? "\n" : ""}`);
  head = was.name === null ? `name: ${quoted(name)}\n${head}` : head.replace(/^name:.*$/m, () => `name: ${quoted(name)}`);
  const rest = text.slice(front.index + front[0].length);
  // Only above the mail: a message may say the same words.
  const mailAt = rest.search(/^```mail/m);
  const above = (mailAt === -1 ? rest : rest.slice(0, mailAt)).replace(`# ${was.name}\n`, () => `# ${name}\n`).replace(between(was.members), () => between(members));
  return `---\n${head}\n---\n${above}${mailAt === -1 ? "" : rest.slice(mailAt)}`;
}

/**
 * Mail between three or more bots, one named group note each (Dev2, 2026-12-16: "groups should just be created when
 * there's three or more ... force the bots to name the group before sending a first message ... we still store the ID
 * in the front matter somewhere. But the name of ... the note should be the group name"; `docs/decisions/note-mail.md`).
 *
 * Two bots keep their pair note (`botPairs.js`). Three or more write in `inbox/mail/groups/<group-name>.md`, named by
 * the bot that starts it, with the group's id and members in its front matter:
 *
 *   ---
 *   group: g-1a2b3c4d
 *   name: CI fallback while Actions is blocked
 *   members: [antigravity, grok-bot, workhorse]
 *   ---
 *
 * Pure: paths, names and the note's text. Nothing here reads or writes a note.
 */

import mail from "../../../../packages/shared/src/mail.cjs";

const { mailName } = mail;

/** The folder group notes live in. */
export const GROUP_FOLDER = "inbox/mail/groups";
/** The fewest bots a group has: two is a pair note. */
export const GROUP_MIN = 3;
/** The most bots one group names. */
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

/** The group note for a slug. */
export const groupPath = (slug) => `${GROUP_FOLDER}/${slug}.md`;

/** Whether `path` is a group note. */
export const isGroupNote = (path) => typeof path === "string" && GROUP_NOTE.test(path);

/** A group's members as sorted, distinct mail names, or null when any is no mail name. */
export function groupMembers(names) {
  if (!Array.isArray(names)) return null;
  const out = new Set();
  for (const name of names) {
    const raw = typeof name === "string" ? name.trim() : "";
    if (raw.startsWith("@") || /^role\s*:/i.test(raw)) return null;
    const each = mailName(raw);
    if (!each || each === mail.EVERYONE) return null;
    out.add(each);
  }
  return [...out].sort();
}

/** The members a group note's front matter names, sorted; [] when it names none. */
export function groupMembersOf(text) {
  const front = typeof text === "string" ? /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(text)?.[1] ?? "" : "";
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

/** A new group note's text: its front matter, heading and who is in it, and the mail lines when there are any. */
export function groupNoteText({ id, name, members, lines = [], from = [], on = null }) {
  const head = `---\ngroup: ${id}\nname: ${quoted(name)}\nmembers: [${members.join(", ")}]\n---\n# ${name}\n\nMail between ${listed(members)}.\n`;
  const said = from.length ? `\nMoved${on ? ` on ${on}` : ""} from ${from.map((path) => `[[${path}]]`).join(" and ")}.\n` : "";
  return lines.length ? `${head}${said}\n\`\`\`mail\n${lines.join("\n")}\n\`\`\`\n` : `${head}${said}`;
}
